import * as THREE from 'three';
import type { CameraViewpoint } from '../types/capture.ts';

interface NerfstudioFrame {
  file_path?: string;
  transform_matrix?: number[][];
}

interface NerfstudioTransforms {
  camera_angle_x?: number;
  fl_y?: number;
  h?: number;
  frames?: NerfstudioFrame[];
}

interface PolycamCameraRecord {
  t_00?: number;
  t_01?: number;
  t_02?: number;
  t_03?: number;
  t_10?: number;
  t_11?: number;
  t_12?: number;
  t_13?: number;
  t_20?: number;
  t_21?: number;
  t_22?: number;
  t_23?: number;
  fx?: number;
  fy?: number;
  width?: number;
  height?: number;
}

interface GenericCameraEntry {
  name?: string;
  id?: string | number;
  position?: [number, number, number];
  rotation?: number[][];
  transform_matrix?: number[][];
  fov?: number;
}

/**
 * Parses common 3D capture camera pose manifests:
 * - Nerfstudio / Instant-NGP / Luma `transforms.json`
 * - COLMAP-converted / 3DGS `cameras.json`
 * - Polycam camera JSON records (`t_00..t_23`)
 * Subsamples smoothly down to `maxStops` evenly spaced key viewpoints.
 */
export function parseCameraManifestJson(
  jsonText: string,
  maxStops = 12
): CameraViewpoint[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }

  const rawPoses: Array<{
    name: string;
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
    fov: number;
  }> = [];

  // Format 1: Nerfstudio / Instant-NGP transforms.json
  if (
    parsed &&
    typeof parsed === 'object' &&
    'frames' in parsed &&
    Array.isArray((parsed as NerfstudioTransforms).frames)
  ) {
    const data = parsed as NerfstudioTransforms;
    let fovDeg = 60;
    if (data.fl_y && data.h && data.fl_y > 0) {
      fovDeg = THREE.MathUtils.radToDeg(2 * Math.atan(data.h / (2 * data.fl_y)));
    } else if (data.camera_angle_x && data.camera_angle_x > 0) {
      fovDeg = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(data.camera_angle_x) * 0.72, 35, 95);
    }

    for (let i = 0; i < (data.frames?.length ?? 0); i++) {
      const frame = data.frames![i];
      const mat = frame.transform_matrix;
      if (!mat || mat.length < 3 || mat[0].length < 4) continue;
      const m4 = new THREE.Matrix4().set(
        mat[0][0], mat[0][1], mat[0][2], mat[0][3],
        mat[1][0], mat[1][1], mat[1][2], mat[1][3],
        mat[2][0], mat[2][1], mat[2][2], mat[2][3],
        0, 0, 0, 1
      );
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      m4.decompose(pos, quat, scale);
      if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) continue;
      const label = frame.file_path
        ? frame.file_path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? `Camera ${i + 1}`
        : `Camera ${i + 1}`;
      rawPoses.push({ name: label, position: pos, quaternion: quat.normalize(), fov: fovDeg });
    }
  }

  // Format 2: 3DGS / COLMAP cameras.json array
  else if (Array.isArray(parsed)) {
    for (let i = 0; i < parsed.length; i++) {
      const entry = parsed[i] as GenericCameraEntry;
      if (!entry || typeof entry !== 'object') continue;
      if (Array.isArray(entry.position) && entry.position.length === 3) {
        const pos = new THREE.Vector3(entry.position[0], entry.position[1], entry.position[2]);
        const quat = new THREE.Quaternion();
        if (Array.isArray(entry.rotation) && entry.rotation.length === 3) {
          const r = entry.rotation;
          const m4 = new THREE.Matrix4().set(
            r[0][0], r[0][1], r[0][2], 0,
            r[1][0], r[1][1], r[1][2], 0,
            r[2][0], r[2][1], r[2][2], 0,
            0, 0, 0, 1
          );
          quat.setFromRotationMatrix(m4).normalize();
        }
        rawPoses.push({
          name: entry.name ?? `Cam ${entry.id ?? i + 1}`,
          position: pos,
          quaternion: quat,
          fov: entry.fov ?? 60,
        });
      } else if (Array.isArray(entry.transform_matrix) && entry.transform_matrix.length >= 3) {
        const mat = entry.transform_matrix;
        const m4 = new THREE.Matrix4().set(
          mat[0][0], mat[0][1], mat[0][2], mat[0][3],
          mat[1][0], mat[1][1], mat[1][2], mat[1][3],
          mat[2][0], mat[2][1], mat[2][2], mat[2][3],
          0, 0, 0, 1
        );
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        m4.decompose(pos, quat, scale);
        rawPoses.push({
          name: entry.name ?? `Cam ${i + 1}`,
          position: pos,
          quaternion: quat.normalize(),
          fov: entry.fov ?? 60,
        });
      }
    }
  }

  // Format 3: Single Polycam camera JSON
  else if (
    parsed &&
    typeof parsed === 'object' &&
    't_00' in parsed &&
    't_03' in parsed
  ) {
    const p = parsed as PolycamCameraRecord;
    const m4 = new THREE.Matrix4().set(
      p.t_00 ?? 1, p.t_01 ?? 0, p.t_02 ?? 0, p.t_03 ?? 0,
      p.t_10 ?? 0, p.t_11 ?? 1, p.t_12 ?? 0, p.t_13 ?? 0,
      p.t_20 ?? 0, p.t_21 ?? 0, p.t_22 ?? 1, p.t_23 ?? 0,
      0, 0, 0, 1
    );
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    m4.decompose(pos, quat, scale);
    const fov =
      p.fy && p.height && p.fy > 0
        ? THREE.MathUtils.radToDeg(2 * Math.atan(p.height / (2 * p.fy)))
        : 60;
    rawPoses.push({ name: 'Capture Pose', position: pos, quaternion: quat.normalize(), fov });
  }

  if (rawPoses.length === 0) return [];

  // Evenly subsample if there are hundreds of training frames
  const selected: typeof rawPoses = [];
  if (rawPoses.length <= maxStops) {
    selected.push(...rawPoses);
  } else {
    for (let i = 0; i < maxStops; i++) {
      const idx = Math.round((i / (maxStops - 1)) * (rawPoses.length - 1));
      selected.push(rawPoses[idx]);
    }
  }

  return selected.map((pose, idx) => ({
    id: `cam-${idx + 1}-${Math.random().toString(36).slice(2, 7)}`,
    name: pose.name,
    position: [pose.position.x, pose.position.y, pose.position.z],
    quaternion: [pose.quaternion.x, pose.quaternion.y, pose.quaternion.z, pose.quaternion.w],
    fov: THREE.MathUtils.clamp(Math.round(pose.fov), 30, 100),
    navMode: 'fly',
    durationSec: 2.8,
    dwellSec: 0.6,
    source: 'imported-camera',
  }));
}
