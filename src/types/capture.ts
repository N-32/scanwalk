export type CaptureKind = 'splat' | 'mesh' | 'pointcloud' | 'bundle';

export type CaptureFormat =
  | 'spz'
  | 'splat'
  | 'ksplat'
  | 'sog'
  | 'ply-splat'
  | 'glb'
  | 'gltf'
  | 'obj'
  | 'usdz'
  | 'fbx'
  | 'ply-mesh'
  | 'las'
  | 'laz'
  | 'xyz'
  | 'ply-cloud'
  | 'zip'
  | 'demo';

export type NavMode = 'walk' | 'fly' | 'orbit';

export type BackdropTheme = 'obsidian' | 'slate' | 'daylight';

export type OrientationPreset =
  | 'auto'
  | 'y-up'
  | 'y-down'
  | 'z-up'
  | 'z-down'
  | 'custom';

export interface OrientationTransform {
  preset: OrientationPreset;
  /** Base axis rotation + fine pitch/roll/yaw stored as unit quaternion [x, y, z, w] */
  quaternion: [number, number, number, number];
  /** Base axis preset quaternion before user fine sliders [x, y, z, w] */
  baseQuaternion: [number, number, number, number];
  /** Fine user adjustments in degrees */
  pitchDeg: number;
  rollDeg: number;
  yawDeg: number;
  /** Calibrated walkable floor elevation in post-transform Y-up meters */
  floorY: number;
}

export interface CameraViewpoint {
  id: string;
  name: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  fov: number;
  navMode: NavMode;
  durationSec: number;
  dwellSec: number;
  thumbnailDataUrl?: string;
  source?: 'user' | 'imported-camera';
}

export interface CaptureStats {
  elementCount: number;
  elementLabel: 'splats' | 'triangles' | 'points';
  dimensionsMeters: [number, number, number];
  cameraPoseCount?: number;
  decimatedFrom?: number;
  georefOffset?: [number, number, number];
}

export type DemoCaptureId = 'loft-mesh' | 'courtyard-cloud' | 'atelier-splat';

export interface CaptureItem {
  id: string;
  name: string;
  relativePath: string;
  kind: CaptureKind;
  format: CaptureFormat;
  sizeBytes: number;
  lastModified: number;
  companionCount: number;
  appHint?: string;
  primaryFile?: File;
  primaryHandle?: FileSystemFileHandle;
  companionFiles?: Map<string, File>;
  companionHandles?: Map<string, FileSystemFileHandle>;
  demoId?: DemoCaptureId;
  stats?: CaptureStats;
  thumbnailDataUrl?: string;
}

export interface ViewerSettings {
  moveSpeed: number;
  eyeHeight: number;
  pointSize: number;
  backdrop: BackdropTheme;
  showFloorGrid: boolean;
  showTouchControls: boolean;
  floorLock: boolean;
}

export interface PersistedCaptureMeta {
  id: string;
  thumbnailDataUrl?: string;
  orientation?: OrientationTransform;
  viewpoints?: CameraViewpoint[];
  stats?: CaptureStats;
  updatedAt: number;
}

export interface ScanWalkTourSidecar {
  version: 1;
  captureName: string;
  exportedAt: string;
  orientation: OrientationTransform;
  viewpoints: CameraViewpoint[];
}

export interface CameraTelemetry {
  position: [number, number, number];
  yawRad: number;
  pitchRad: number;
  fovDeg: number;
  speed: number;
  navMode: NavMode;
}

export const DEFAULT_VIEWER_SETTINGS: ViewerSettings = {
  moveSpeed: 3.2,
  eyeHeight: 1.65,
  pointSize: 2.6,
  backdrop: 'obsidian',
  showFloorGrid: true,
  showTouchControls: false,
  floorLock: true,
};

export const IDENTITY_ORIENTATION: OrientationTransform = {
  preset: 'y-up',
  quaternion: [0, 0, 0, 1],
  baseQuaternion: [0, 0, 0, 1],
  pitchDeg: 0,
  rollDeg: 0,
  yawDeg: 0,
  floorY: 0,
};
