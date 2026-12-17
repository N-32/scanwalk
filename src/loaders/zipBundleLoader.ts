import JSZip from 'jszip';
import type { CameraViewpoint } from '../types/capture.ts';
import { parseCameraManifestJson } from './cameraPoseImporter.ts';
import { getExtension, isSupportedCaptureFile } from './formatDetector.ts';

export interface UnpackedZipBundle {
  primaryName: string;
  primaryPath: string;
  primaryBytes: Uint8Array;
  companionBlobs: Map<string, Blob>;
  importedCameras: CameraViewpoint[];
  appHint?: string;
}

const FORMAT_PRIORITY: Record<string, number> = {
  spz: 100,
  splat: 96,
  ksplat: 94,
  sog: 92,
  glb: 90,
  gltf: 88,
  usdz: 84,
  obj: 80,
  fbx: 76,
  ply: 72,
  laz: 68,
  las: 66,
  xyz: 60,
  pts: 58,
  asc: 55,
};

function isIgnoredZipPath(path: string): boolean {
  const lower = path.toLowerCase();
  return (
    lower.startsWith('__macosx/') ||
    lower.includes('/__macosx/') ||
    lower.endsWith('.ds_store') ||
    lower.endsWith('thumbs.db')
  );
}

/**
 * Unpacks a 3D capture `.zip` archive in memory:
 * - Selects the best primary 3D asset (Gaussian splat, mesh, or point cloud)
 * - Maps sibling `.mtl`, `.bin`, and texture blobs by both relative path and basename
 * - Extracts camera poses from `transforms.json` / `cameras.json` / Polycam camera JSONs
 */
export async function unpackZipCapture(data: ArrayBuffer | Uint8Array): Promise<UnpackedZipBundle> {
  const zip = await JSZip.loadAsync(data);
  const candidates: Array<{ path: string; entry: JSZip.JSZipObject; score: number }> = [];
  const allEntries: Array<{ path: string; entry: JSZip.JSZipObject }> = [];
  const cameraJsonEntries: Array<{ path: string; entry: JSZip.JSZipObject }> = [];
  let appHint: string | undefined;

  zip.forEach((relativePath, entry) => {
    if (entry.dir || isIgnoredZipPath(relativePath)) return;
    allEntries.push({ path: relativePath, entry });

    const lower = relativePath.toLowerCase();
    if (lower.includes('polycam') || lower.endsWith('mesh_info.json')) {
      appHint = 'Polycam';
    } else if (lower.includes('nerfstudio') || lower.endsWith('transforms.json')) {
      appHint = appHint ?? 'Nerfstudio';
    } else if (lower.includes('luma')) {
      appHint = appHint ?? 'Luma AI';
    }

    const base = relativePath.split('/').pop()?.toLowerCase() ?? '';
    if (
      base === 'transforms.json' ||
      base === 'transforms_train.json' ||
      base === 'cameras.json' ||
      (lower.includes('/cameras/') && base.endsWith('.json'))
    ) {
      cameraJsonEntries.push({ path: relativePath, entry });
    }

    const ext = getExtension(relativePath);
    if (ext !== 'zip' && isSupportedCaptureFile(relativePath)) {
      const score = FORMAT_PRIORITY[ext] ?? 10;
      candidates.push({ path: relativePath, entry, score });
    }
  });

  if (candidates.length === 0) {
    throw new Error(
      'No supported 3D capture file (.spz, .splat, .ply, .glb, .gltf, .obj, .usdz, .fbx, .las, .laz, .xyz) was found inside this ZIP.'
    );
  }

  candidates.sort((a, b) => b.score - a.score);
  const chosen = candidates[0];
  const primaryBytes = await chosen.entry.async('uint8array');
  const primaryName = chosen.path.split('/').pop() ?? chosen.path;

  const companionBlobs = new Map<string, Blob>();
  for (const item of allEntries) {
    if (item.path === chosen.path) continue;
    const ext = getExtension(item.path);
    if (ext === 'zip') continue;
    const blob = await item.entry.async('blob');
    const normalized = item.path.replace(/^\/+/, '');
    companionBlobs.set(normalized, blob);
    companionBlobs.set(normalized.toLowerCase(), blob);
    const basename = normalized.split('/').pop();
    if (basename) {
      companionBlobs.set(basename, blob);
      companionBlobs.set(basename.toLowerCase(), blob);
    }
  }

  // Parse camera manifests if present (prefer transforms.json / cameras.json first)
  let importedCameras: CameraViewpoint[] = [];
  const manifestEntry = cameraJsonEntries.find((c) => {
    const base = c.path.split('/').pop()?.toLowerCase() ?? '';
    return base === 'transforms.json' || base === 'transforms_train.json' || base === 'cameras.json';
  });

  if (manifestEntry) {
    const text = await manifestEntry.entry.async('string');
    importedCameras = parseCameraManifestJson(text, 12);
  } else if (cameraJsonEntries.length > 0) {
    // Polycam individual camera frames under cameras/*.json — sample up to 10
    const stride = Math.max(1, Math.floor(cameraJsonEntries.length / 10));
    for (let i = 0; i < cameraJsonEntries.length && importedCameras.length < 10; i += stride) {
      const text = await cameraJsonEntries[i].entry.async('string');
      const poses = parseCameraManifestJson(text, 1);
      if (poses.length > 0) {
        poses[0].name = `Capture ${importedCameras.length + 1}`;
        importedCameras.push(poses[0]);
      }
    }
  }

  return {
    primaryName,
    primaryPath: chosen.path,
    primaryBytes,
    companionBlobs,
    importedCameras,
    appHint,
  };
}
