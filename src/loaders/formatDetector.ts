import type { CaptureFormat, CaptureKind } from '../types/capture.ts';

export interface FormatClassification {
  kind: CaptureKind;
  format: CaptureFormat;
  appHint?: string;
  vertexCountHint?: number;
  faceCountHint?: number;
}

const SUPPORTED_EXTENSIONS = new Set([
  'spz',
  'splat',
  'ksplat',
  'sog',
  'ply',
  'glb',
  'gltf',
  'obj',
  'usdz',
  'fbx',
  'las',
  'laz',
  'xyz',
  'pts',
  'asc',
  'zip',
]);

export const COMPANION_EXTENSIONS = new Set([
  'mtl',
  'bin',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'ktx2',
  'tga',
  'bmp',
  'tif',
  'tiff',
  'json',
]);

export function getExtension(filename: string): string {
  const clean = filename.split(/[\\/]/).pop() ?? filename;
  const dot = clean.lastIndexOf('.');
  if (dot <= 0) return '';
  return clean.slice(dot + 1).toLowerCase();
}

export function isSupportedCaptureFile(filename: string): boolean {
  return SUPPORTED_EXTENSIONS.has(getExtension(filename));
}

export function isCompanionFile(filename: string): boolean {
  return COMPANION_EXTENSIONS.has(getExtension(filename));
}

export function detectAppHintFromText(text: string): string | undefined {
  const lower = text.toLowerCase();
  if (lower.includes('polycam')) return 'Polycam';
  if (lower.includes('scaniverse')) return 'Scaniverse';
  if (lower.includes('luma')) return 'Luma AI';
  if (lower.includes('kiri')) return 'KIRI Engine';
  if (lower.includes('nerfstudio')) return 'Nerfstudio';
  if (lower.includes('realityscan') || lower.includes('realitycapture')) return 'RealityScan';
  if (lower.includes('supersplat') || lower.includes('playcanvas')) return 'SuperSplat';
  if (lower.includes('world labs') || lower.includes('marble')) return 'Marble';
  if (lower.includes('metashape') || lower.includes('agisoft')) return 'Metashape';
  if (lower.includes('cloudcompare')) return 'CloudCompare';
  return undefined;
}

/**
 * Inspects the first ~8 KB of a PLY header to distinguish:
 * 1. 3D Gaussian Splat (.ply with f_dc_0 / opacity / scale_0 / rot_0 or compressed chunk)
 * 2. Triangle Mesh (.ply with element face N > 0)
 * 3. Point Cloud (.ply with vertices only)
 */
export function classifyPlyHeaderText(
  headerText: string,
  filename = ''
): FormatClassification {
  const endIdx = headerText.indexOf('end_header');
  const header = endIdx >= 0 ? headerText.slice(0, endIdx) : headerText;
  const lines = header.split(/\r?\n/);

  let vertexCount = 0;
  let faceCount = 0;
  let hasChunkElement = false;
  const properties = new Set<string>();
  const comments: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('comment ')) {
      comments.push(line.slice(8));
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts[0] === 'element' && parts.length >= 3) {
      const elemName = parts[1].toLowerCase();
      const count = Number.parseInt(parts[2], 10);
      if (elemName === 'vertex' && Number.isFinite(count)) {
        vertexCount = count;
      } else if (elemName === 'face' && Number.isFinite(count)) {
        faceCount = count;
      } else if (elemName === 'chunk') {
        hasChunkElement = true;
      }
    } else if (parts[0] === 'property' && parts.length >= 3) {
      const propName = parts[parts.length - 1].toLowerCase();
      properties.add(propName);
    }
  }

  const appHint = detectAppHintFromText(`${comments.join(' ')} ${filename}`);

  // Standard 3DGS PLY (INRIA / Polycam / Luma / Scaniverse / Nerfstudio)
  const hasStandardSplatProps =
    (properties.has('f_dc_0') && properties.has('opacity')) ||
    (properties.has('scale_0') && properties.has('rot_0'));

  // SuperSplat / PlayCanvas compressed PLY
  const hasCompressedSplatProps =
    hasChunkElement &&
    (properties.has('packed_position') || properties.has('packed_rotation'));

  if (hasStandardSplatProps || hasCompressedSplatProps) {
    return {
      kind: 'splat',
      format: 'ply-splat',
      appHint,
      vertexCountHint: vertexCount || undefined,
    };
  }

  if (faceCount > 0) {
    return {
      kind: 'mesh',
      format: 'ply-mesh',
      appHint,
      vertexCountHint: vertexCount || undefined,
      faceCountHint: faceCount,
    };
  }

  return {
    kind: 'pointcloud',
    format: 'ply-cloud',
    appHint,
    vertexCountHint: vertexCount || undefined,
  };
}

export function classifyByExtension(filename: string): FormatClassification | null {
  const ext = getExtension(filename);
  const appHint = detectAppHintFromText(filename);

  switch (ext) {
    case 'spz':
      return { kind: 'splat', format: 'spz', appHint: appHint ?? 'Niantic / Scaniverse' };
    case 'splat':
      return { kind: 'splat', format: 'splat', appHint };
    case 'ksplat':
      return { kind: 'splat', format: 'ksplat', appHint };
    case 'sog':
      return { kind: 'splat', format: 'sog', appHint: appHint ?? 'PlayCanvas SOG' };
    case 'glb':
      return { kind: 'mesh', format: 'glb', appHint };
    case 'gltf':
      return { kind: 'mesh', format: 'gltf', appHint };
    case 'obj':
      return { kind: 'mesh', format: 'obj', appHint };
    case 'usdz':
      return { kind: 'mesh', format: 'usdz', appHint: appHint ?? 'Apple USDZ' };
    case 'fbx':
      return { kind: 'mesh', format: 'fbx', appHint };
    case 'las':
      return { kind: 'pointcloud', format: 'las', appHint: appHint ?? 'LiDAR LAS' };
    case 'laz':
      return { kind: 'pointcloud', format: 'laz', appHint: appHint ?? 'LiDAR LAZ' };
    case 'xyz':
    case 'pts':
    case 'asc':
      return { kind: 'pointcloud', format: 'xyz', appHint };
    case 'zip':
      return { kind: 'bundle', format: 'zip', appHint };
    case 'ply':
      // Needs header sniffing for accurate classification; default conservative
      return { kind: 'pointcloud', format: 'ply-cloud', appHint };
    default:
      return null;
  }
}

export async function sniffCaptureFile(file: File): Promise<FormatClassification | null> {
  const ext = getExtension(file.name);
  if (ext === 'ply') {
    const slice = file.slice(0, 8192);
    const buffer = await slice.arrayBuffer();
    const headerText = new TextDecoder('latin1').decode(buffer);
    return classifyPlyHeaderText(headerText, file.name);
  }
  return classifyByExtension(file.name);
}

export function sniffCaptureBytes(
  filename: string,
  bytes: Uint8Array
): FormatClassification | null {
  const ext = getExtension(filename);
  if (ext === 'ply') {
    const head = bytes.subarray(0, Math.min(bytes.byteLength, 8192));
    const headerText = new TextDecoder('latin1').decode(head);
    return classifyPlyHeaderText(headerText, filename);
  }
  return classifyByExtension(filename);
}

export function formatBadgeLabel(format: CaptureFormat): string {
  switch (format) {
    case 'ply-splat':
      return 'PLY · 3DGS';
    case 'ply-mesh':
      return 'PLY · MESH';
    case 'ply-cloud':
      return 'PLY · CLOUD';
    case 'demo':
      return 'DEMO';
    default:
      return format.toUpperCase();
  }
}

export function formatKindLabel(kind: CaptureKind): string {
  switch (kind) {
    case 'splat':
      return 'Gaussian Splat';
    case 'mesh':
      return '3D Mesh';
    case 'pointcloud':
      return 'Point Cloud';
    case 'bundle':
      return 'ZIP Bundle';
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes <= 0) return 'Built-in';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
