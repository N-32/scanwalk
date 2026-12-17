import * as THREE from 'three';
import { SplatFileType, SplatMesh } from '@sparkjsdev/spark';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { USDZLoader } from 'three/examples/jsm/loaders/USDZLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type {
  CameraViewpoint,
  CaptureFormat,
  CaptureItem,
  CaptureKind,
  CaptureStats,
  OrientationPreset,
  OrientationTransform,
} from '../types/capture.ts';
import { IDENTITY_ORIENTATION } from '../types/capture.ts';
import { buildDemoScene, extractMeshStats } from './demoScenes.ts';
import { getExtension, sniffCaptureBytes } from './formatDetector.ts';
import { parseLasOrLazBuffer, parseXyzText } from './pointCloudLoader.ts';
import { unpackZipCapture } from './zipBundleLoader.ts';
import { computeRobustBounds, getPresetQuaternion } from '../viewer/orientation/OrientationSolver.ts';

export interface LoadedCapture {
  rootGroup: THREE.Group;
  kind: CaptureKind;
  format: CaptureFormat;
  stats: CaptureStats;
  samplePoints: Float32Array;
  meshNormals?: { normals: Float32Array; areas: Float32Array };
  defaultOrientation: OrientationTransform;
  importedCameras: CameraViewpoint[];
  starterViewpoints?: CameraViewpoint[];
  pointMaterials: THREE.PointsMaterial[];
  splatMeshes: SplatMesh[];
  dispose: () => void;
}

function defaultOrientationForFormat(format: CaptureFormat): OrientationTransform {
  let preset: OrientationPreset = 'y-up';
  // OpenCV-convention 3DGS exports (.ply / .splat / .ksplat) are commonly Y-down
  if (format === 'ply-splat' || format === 'splat' || format === 'ksplat') {
    preset = 'y-down';
  } else if (format === 'las' || format === 'laz') {
    // Geospatial LiDAR exports are almost universally Z-up
    preset = 'z-up';
  }
  const q = getPresetQuaternion(preset);
  return {
    ...IDENTITY_ORIENTATION,
    preset,
    quaternion: [q.x, q.y, q.z, q.w],
    baseQuaternion: [q.x, q.y, q.z, q.w],
  };
}

function createCompanionLoadingManager(companionBlobs: Map<string, Blob>): {
  manager: THREE.LoadingManager;
  revokeAll: () => void;
} {
  const objectUrls: string[] = [];
  const urlByKey = new Map<string, string>();

  const getOrCreateUrl = (blob: Blob, key: string) => {
    const existing = urlByKey.get(key);
    if (existing) return existing;
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    urlByKey.set(key, url);
    return url;
  };

  const manager = new THREE.LoadingManager();
  manager.setURLModifier((requestedUrl) => {
    if (requestedUrl.startsWith('blob:') || requestedUrl.startsWith('data:')) {
      return requestedUrl;
    }
    const clean = decodeURIComponent(requestedUrl)
      .replace(/^(\.\/|\/)+/, '')
      .split('?')[0];
    const base = clean.split('/').pop() ?? clean;
    const candidates = [clean, clean.toLowerCase(), base, base.toLowerCase()];
    for (const key of candidates) {
      const blob = companionBlobs.get(key);
      if (blob) {
        return getOrCreateUrl(blob, key);
      }
    }
    return requestedUrl;
  });

  return {
    manager,
    revokeAll: () => {
      for (const u of objectUrls) URL.revokeObjectURL(u);
    },
  };
}

async function resolveFileFromItem(item: CaptureItem): Promise<{
  primaryName: string;
  primaryBytes: Uint8Array;
  companionBlobs: Map<string, Blob>;
}> {
  let primaryFile = item.primaryFile;
  if (!primaryFile && item.primaryHandle) {
    primaryFile = await item.primaryHandle.getFile();
  }
  if (!primaryFile) {
    throw new Error(`No file data available for "${item.name}".`);
  }

  const companionBlobs = new Map<string, Blob>();
  if (item.companionFiles) {
    for (const [k, f] of item.companionFiles.entries()) {
      companionBlobs.set(k, f);
      companionBlobs.set(k.toLowerCase(), f);
    }
  }
  if (item.companionHandles) {
    for (const [k, handle] of item.companionHandles.entries()) {
      try {
        const f = await handle.getFile();
        companionBlobs.set(k, f);
        companionBlobs.set(k.toLowerCase(), f);
      } catch {
        // Skip unreadable companion
      }
    }
  }

  const buffer = await primaryFile.arrayBuffer();
  return {
    primaryName: primaryFile.name,
    primaryBytes: new Uint8Array(buffer),
    companionBlobs,
  };
}

function mapFormatToSparkType(format: CaptureFormat): SplatFileType | undefined {
  switch (format) {
    case 'spz':
      return SplatFileType.SPZ;
    case 'splat':
      return SplatFileType.SPLAT;
    case 'ksplat':
      return SplatFileType.KSPLAT;
    case 'ply-splat':
      return SplatFileType.PLY;
    case 'sog':
      return SplatFileType.PCSOGSZIP;
    default:
      return undefined;
  }
}

function prepareMeshGroup(object: THREE.Object3D): void {
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (child.geometry && !child.geometry.getAttribute('normal')) {
      child.geometry.computeVertexNormals();
    }
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      if (mat && 'side' in mat) {
        // Photogrammetry / LiDAR meshes often have single-sided open shells
        (mat as THREE.Material).side = THREE.DoubleSide;
      }
    }
  });
}

function disposeThreeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        for (const val of Object.values(m)) {
          if (val && typeof val === 'object' && 'isTexture' in val) {
            (val as THREE.Texture).dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

function computeDimensions(samplePoints: Float32Array, fallbackRoot: THREE.Object3D): [number, number, number] {
  if (samplePoints.length >= 9) {
    const box = computeRobustBounds(samplePoints);
    const size = new THREE.Vector3();
    box.getSize(size);
    return [
      Number(size.x.toFixed(2)),
      Number(size.y.toFixed(2)),
      Number(size.z.toFixed(2)),
    ];
  }
  const box = new THREE.Box3().setFromObject(fallbackRoot);
  if (box.isEmpty()) return [0, 0, 0];
  const size = new THREE.Vector3();
  box.getSize(size);
  return [
    Number(size.x.toFixed(2)),
    Number(size.y.toFixed(2)),
    Number(size.z.toFixed(2)),
  ];
}

export async function loadCaptureItem(
  item: CaptureItem,
  pointSize = 2.6,
  onStatus?: (msg: string) => void
): Promise<LoadedCapture> {
  // 1. Built-in demo scenes
  if (item.demoId) {
    onStatus?.(`Generating ${item.name}...`);
    const built = await buildDemoScene(item.demoId);
    const pointMaterials: THREE.PointsMaterial[] = [];
    const splatMeshes: SplatMesh[] = [];
    built.rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Points && obj.material instanceof THREE.PointsMaterial) {
        pointMaterials.push(obj.material);
      }
      if (obj instanceof SplatMesh) {
        splatMeshes.push(obj);
      }
    });
    const dimensionsMeters = computeDimensions(built.samplePoints, built.rootGroup);
    return {
      rootGroup: built.rootGroup,
      kind: item.kind,
      format: item.format,
      stats: {
        elementCount: built.elementCount,
        elementLabel: built.elementLabel,
        dimensionsMeters,
      },
      samplePoints: built.samplePoints,
      meshNormals: built.meshNormals,
      defaultOrientation: built.defaultOrientation,
      importedCameras: [],
      starterViewpoints: built.starterViewpoints,
      pointMaterials,
      splatMeshes,
      dispose: built.dispose,
    };
  }

  onStatus?.(`Reading ${item.name}...`);
  const resolved = await resolveFileFromItem(item);
  let primaryName = resolved.primaryName;
  let primaryBytes = resolved.primaryBytes;
  let companionBlobs = resolved.companionBlobs;
  let importedCameras: CameraViewpoint[] = [];

  // 2. Unpack ZIP capture bundle if applicable
  if (getExtension(primaryName) === 'zip') {
    onStatus?.('Unpacking ZIP capture bundle...');
    const unpacked = await unpackZipCapture(primaryBytes);
    primaryName = unpacked.primaryName;
    primaryBytes = unpacked.primaryBytes;
    companionBlobs = unpacked.companionBlobs;
    importedCameras = unpacked.importedCameras;
  }

  // 3. Sniff actual format (especially PLY disambiguation!)
  const classified = sniffCaptureBytes(primaryName, primaryBytes);
  if (!classified) {
    throw new Error(`Unsupported file format for "${primaryName}".`);
  }

  const { kind, format } = classified;
  const defaultOrientation = defaultOrientationForFormat(format);

  // 4. Gaussian Splats via @sparkjsdev/spark
  if (kind === 'splat') {
    onStatus?.(`Decoding Gaussian Splat (${format.toUpperCase()})...`);
    const fileType = mapFormatToSparkType(format);
    const splatMesh = new SplatMesh({
      fileBytes: primaryBytes,
      fileType,
      fileName: primaryName,
      raycastable: true,
    });
    await splatMesh.initialized;

    // Extract stratified spatial sample of splat centers for bounds, auto-leveling & minimap
    const totalSplats = splatMesh.packedSplats?.getNumSplats() ?? splatMesh.splats?.getNumSplats() ?? 0;
    const stride = Math.max(1, Math.ceil(totalSplats / 22000));
    const sampleCoords: number[] = [];
    splatMesh.forEachSplat((index, center, _scales, _quat, opacity) => {
      if (index % stride !== 0) return;
      if (opacity < 0.08) return;
      if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(center.z)) return;
      sampleCoords.push(center.x, center.y, center.z);
    });

    const samplePoints = new Float32Array(sampleCoords);
    const rootGroup = new THREE.Group();
    rootGroup.add(splatMesh);

    const dimensionsMeters = computeDimensions(samplePoints, rootGroup);
    return {
      rootGroup,
      kind,
      format,
      stats: {
        elementCount: totalSplats || Math.floor(samplePoints.length / 3),
        elementLabel: 'splats',
        dimensionsMeters,
        cameraPoseCount: importedCameras.length || undefined,
      },
      samplePoints,
      defaultOrientation,
      importedCameras,
      pointMaterials: [],
      splatMeshes: [splatMesh],
      dispose: () => {
        splatMesh.dispose();
      },
    };
  }

  // 5. Point Clouds (.las, .laz, .xyz, .pts, .ply point cloud)
  if (kind === 'pointcloud') {
    onStatus?.(`Parsing point cloud (${format.toUpperCase()})...`);
    const arrayBuffer = primaryBytes.buffer.slice(
      primaryBytes.byteOffset,
      primaryBytes.byteOffset + primaryBytes.byteLength
    ) as ArrayBuffer;

    let geometry: THREE.BufferGeometry;
    let pointCount = 0;
    let samplePoints: Float32Array;
    let decimatedFrom: number | undefined;
    let georefOffset: [number, number, number] | undefined;

    if (format === 'las' || format === 'laz') {
      const parsed = await parseLasOrLazBuffer(arrayBuffer, format === 'laz');
      geometry = parsed.geometry;
      pointCount = parsed.pointCount;
      samplePoints = parsed.samplePoints;
      decimatedFrom = parsed.decimatedFrom;
      georefOffset = parsed.georefOffset;
    } else if (format === 'xyz') {
      const text = new TextDecoder('utf-8').decode(primaryBytes);
      const parsed = parseXyzText(text);
      geometry = parsed.geometry;
      pointCount = parsed.pointCount;
      samplePoints = parsed.samplePoints;
      decimatedFrom = parsed.decimatedFrom;
      georefOffset = parsed.georefOffset;
    } else {
      // PLY point cloud
      const plyLoader = new PLYLoader();
      geometry = plyLoader.parse(arrayBuffer);
      const posAttr = geometry.getAttribute('position');
      pointCount = posAttr ? posAttr.count : 0;
      const stride = Math.max(1, Math.ceil(pointCount / 22000));
      const coords: number[] = [];
      for (let i = 0; i < pointCount; i += stride) {
        coords.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      }
      samplePoints = new Float32Array(coords);
    }

    const hasColors = Boolean(geometry.getAttribute('color'));
    const material = new THREE.PointsMaterial({
      size: Math.max(0.015, pointSize * 0.022),
      vertexColors: hasColors,
      color: hasColors ? 0xffffff : 0x7dd3fc,
      sizeAttenuation: true,
    });
    const pointsObj = new THREE.Points(geometry, material);
    const rootGroup = new THREE.Group();
    rootGroup.add(pointsObj);

    const dimensionsMeters = computeDimensions(samplePoints, rootGroup);
    return {
      rootGroup,
      kind,
      format,
      stats: {
        elementCount: pointCount,
        elementLabel: 'points',
        dimensionsMeters,
        cameraPoseCount: importedCameras.length || undefined,
        decimatedFrom,
        georefOffset,
      },
      samplePoints,
      defaultOrientation,
      importedCameras,
      pointMaterials: [material],
      splatMeshes: [],
      dispose: () => {
        geometry.dispose();
        material.dispose();
      },
    };
  }

  // 6. Textured 3D Meshes (.glb, .gltf, .obj, .usdz, .fbx, .ply-mesh)
  onStatus?.(`Loading 3D mesh (${format.toUpperCase()})...`);
  const { manager, revokeAll } = createCompanionLoadingManager(companionBlobs);
  const arrayBuffer = primaryBytes.buffer.slice(
    primaryBytes.byteOffset,
    primaryBytes.byteOffset + primaryBytes.byteLength
  ) as ArrayBuffer;

  const rootGroup = new THREE.Group();
  try {
    if (format === 'glb' || format === 'gltf') {
      const loader = new GLTFLoader(manager);
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.parseAsync(arrayBuffer, '');
      rootGroup.add(gltf.scene);
    } else if (format === 'obj') {
      const text = new TextDecoder('utf-8').decode(primaryBytes);
      const objLoader = new OBJLoader(manager);

      // Pair companion .mtl if referenced or present in same folder/ZIP
      const mtlMatch = text.match(/^\s*mtllib\s+(.+)$/im);
      let mtlBlob: Blob | undefined;
      if (mtlMatch) {
        const mtlName = mtlMatch[1].trim().split(/[\\/]/).pop() ?? mtlMatch[1].trim();
        mtlBlob = companionBlobs.get(mtlName) ?? companionBlobs.get(mtlName.toLowerCase());
      }
      if (!mtlBlob) {
        for (const [k, blob] of companionBlobs.entries()) {
          if (k.toLowerCase().endsWith('.mtl')) {
            mtlBlob = blob;
            break;
          }
        }
      }
      if (mtlBlob) {
        const mtlText = await mtlBlob.text();
        const mtlLoader = new MTLLoader(manager);
        const materials = mtlLoader.parse(mtlText, '');
        materials.preload();
        objLoader.setMaterials(materials);
      }

      const obj = objLoader.parse(text);
      rootGroup.add(obj);
    } else if (format === 'usdz') {
      const loader = new USDZLoader(manager);
      const group = loader.parse(arrayBuffer);
      rootGroup.add(group);
    } else if (format === 'fbx') {
      const loader = new FBXLoader(manager);
      const group = loader.parse(arrayBuffer, '');
      rootGroup.add(group);
    } else if (format === 'ply-mesh') {
      const loader = new PLYLoader(manager);
      const geom = loader.parse(arrayBuffer);
      geom.computeVertexNormals();
      const hasColor = Boolean(geom.getAttribute('color'));
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: hasColor,
        color: hasColor ? 0xffffff : 0xd4d8e0,
        roughness: 0.65,
        metalness: 0.08,
        side: THREE.DoubleSide,
      });
      rootGroup.add(new THREE.Mesh(geom, mat));
    }
  } finally {
    // Allow textures a brief tick to finish decoding before revoking blob URLs
    setTimeout(revokeAll, 4000);
  }

  prepareMeshGroup(rootGroup);
  const { samplePoints, normals, areas, triCount } = extractMeshStats(rootGroup);
  const dimensionsMeters = computeDimensions(samplePoints, rootGroup);

  return {
    rootGroup,
    kind,
    format,
    stats: {
      elementCount: triCount,
      elementLabel: 'triangles',
      dimensionsMeters,
      cameraPoseCount: importedCameras.length || undefined,
    },
    samplePoints,
    meshNormals: { normals, areas },
    defaultOrientation,
    importedCameras,
    pointMaterials: [],
    splatMeshes: [],
    dispose: () => {
      disposeThreeObject(rootGroup);
    },
  };
}
