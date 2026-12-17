import * as THREE from 'three';
import type { OrientationPreset, OrientationTransform } from '../../types/capture.ts';

const UP = new THREE.Vector3(0, 1, 0);

export function getPresetQuaternion(preset: OrientationPreset): THREE.Quaternion {
  const q = new THREE.Quaternion();
  switch (preset) {
    case 'y-down':
      // OpenCV camera convention (Y-down, Z-forward) -> OpenGL Y-up
      q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
      break;
    case 'z-up':
      // Geospatial LAS / Blender Z-up -> Three.js Y-up
      q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
      break;
    case 'z-down':
      q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
      break;
    case 'y-up':
    case 'auto':
    case 'custom':
    default:
      q.identity();
      break;
  }
  return q;
}

export function composeOrientation(
  baseQuaternion: [number, number, number, number],
  pitchDeg: number,
  rollDeg: number,
  yawDeg: number
): [number, number, number, number] {
  const base = new THREE.Quaternion(...baseQuaternion).normalize();
  const fineEuler = new THREE.Euler(
    THREE.MathUtils.degToRad(pitchDeg),
    THREE.MathUtils.degToRad(yawDeg),
    THREE.MathUtils.degToRad(rollDeg),
    'YXZ'
  );
  const fine = new THREE.Quaternion().setFromEuler(fineEuler);
  // Apply fine world-space horizon adjustments on top of the base orientation
  const combined = fine.multiply(base).normalize();
  return [combined.x, combined.y, combined.z, combined.w];
}

export function rotateOrientationByStep(
  current: OrientationTransform,
  axis: 'x' | 'y' | 'z',
  angleDeg: number
): OrientationTransform {
  const stepAxis =
    axis === 'x'
      ? new THREE.Vector3(1, 0, 0)
      : axis === 'y'
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(0, 0, 1);
  const stepQ = new THREE.Quaternion().setFromAxisAngle(
    stepAxis,
    THREE.MathUtils.degToRad(angleDeg)
  );
  const curQ = new THREE.Quaternion(...current.quaternion).normalize();
  const nextQ = stepQ.multiply(curQ).normalize();
  return {
    preset: 'custom',
    quaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    baseQuaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    pitchDeg: 0,
    rollDeg: 0,
    yawDeg: 0,
    floorY: current.floorY,
  };
}

/**
 * Computes a trimmed (2nd–98th percentile) bounding box to ignore stray LiDAR/3DGS outlier floaters.
 */
export function computeRobustBounds(
  samplePoints: Float32Array,
  quaternion?: THREE.Quaternion
): THREE.Box3 {
  const count = Math.floor(samplePoints.length / 3);
  if (count === 0) {
    return new THREE.Box3(new THREE.Vector3(-2, 0, -2), new THREE.Vector3(2, 2.5, 2));
  }

  const xs = new Float32Array(count);
  const ys = new Float32Array(count);
  const zs = new Float32Array(count);
  const v = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    v.set(samplePoints[i * 3], samplePoints[i * 3 + 1], samplePoints[i * 3 + 2]);
    if (quaternion) v.applyQuaternion(quaternion);
    xs[i] = v.x;
    ys[i] = v.y;
    zs[i] = v.z;
  }

  xs.sort();
  ys.sort();
  zs.sort();

  const loIdx = count > 50 ? Math.floor(count * 0.02) : 0;
  const hiIdx = count > 50 ? Math.min(count - 1, Math.ceil(count * 0.98)) : count - 1;

  return new THREE.Box3(
    new THREE.Vector3(xs[loIdx], ys[loIdx], zs[loIdx]),
    new THREE.Vector3(xs[hiIdx], ys[hiIdx], zs[hiIdx])
  );
}

function createDeterministicRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Estimates the floor plane normal via seeded RANSAC on the lower elevation band of sampled points,
 * returning an updated OrientationTransform that aligns that floor normal to +Y and snaps floorY.
 */
export function autoLevelFromPointsRansac(
  samplePoints: Float32Array,
  current: OrientationTransform
): OrientationTransform {
  const count = Math.floor(samplePoints.length / 3);
  if (count < 12) return current;

  const curQ = new THREE.Quaternion(...current.quaternion).normalize();
  const transformed = new Float32Array(count * 3);
  const ys = new Float32Array(count);
  const v = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    v.set(samplePoints[i * 3], samplePoints[i * 3 + 1], samplePoints[i * 3 + 2]).applyQuaternion(curQ);
    transformed[i * 3] = v.x;
    transformed[i * 3 + 1] = v.y;
    transformed[i * 3 + 2] = v.z;
    ys[i] = v.y;
  }

  const sortedY = new Float32Array(ys).sort();
  const yLow = sortedY[Math.floor(count * 0.02)];
  const yHigh = sortedY[Math.min(count - 1, Math.floor(count * 0.98))];
  const heightSpan = Math.max(yHigh - yLow, 0.25);

  // Focus RANSAC on the lower 38% elevation band where the ground/floor resides
  const bandThreshold = yLow + heightSpan * 0.38;
  const bandIndices: number[] = [];
  for (let i = 0; i < count; i++) {
    if (ys[i] <= bandThreshold) {
      bandIndices.push(i);
    }
  }
  const pool = bandIndices.length >= 24 ? bandIndices : Array.from({ length: count }, (_, i) => i);
  const poolLen = pool.length;

  // Subsample verification set to keep RANSAC sub-10ms
  const evalStride = Math.max(1, Math.floor(poolLen / 1800));
  const evalIndices: number[] = [];
  for (let i = 0; i < poolLen; i += evalStride) {
    evalIndices.push(pool[i]);
  }

  const inlierDist = Math.max(0.03, Math.min(0.18, heightSpan * 0.022));
  const rand = createDeterministicRng(20261216);

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const normal = new THREE.Vector3();

  let bestNormal = new THREE.Vector3(0, 1, 0);
  let bestD = 0;
  let bestScore = -1;

  const iterations = 260;
  for (let iter = 0; iter < iterations; iter++) {
    const i0 = pool[Math.floor(rand() * poolLen)];
    const i1 = pool[Math.floor(rand() * poolLen)];
    const i2 = pool[Math.floor(rand() * poolLen)];
    if (i0 === i1 || i1 === i2 || i0 === i2) continue;

    p0.set(transformed[i0 * 3], transformed[i0 * 3 + 1], transformed[i0 * 3 + 2]);
    p1.set(transformed[i1 * 3], transformed[i1 * 3 + 1], transformed[i1 * 3 + 2]);
    p2.set(transformed[i2 * 3], transformed[i2 * 3 + 1], transformed[i2 * 3 + 2]);

    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    normal.crossVectors(e1, e2);
    const len = normal.length();
    if (len < 1e-4) continue;
    normal.divideScalar(len);
    if (normal.y < 0) normal.negate();

    // Only consider plausible near-horizontal floor planes (within ~35° of current vertical)
    if (normal.y < 0.8) continue;

    const d = -normal.dot(p0);
    let inliers = 0;
    for (let k = 0; k < evalIndices.length; k++) {
      const idx = evalIndices[k] * 3;
      const dist = Math.abs(
        normal.x * transformed[idx] +
          normal.y * transformed[idx + 1] +
          normal.z * transformed[idx + 2] +
          d
      );
      if (dist <= inlierDist) inliers++;
    }

    if (inliers > bestScore) {
      bestScore = inliers;
      bestNormal.copy(normal);
      bestD = d;
    }
  }

  if (bestScore < 10) {
    return { ...current, floorY: yLow };
  }

  // Refine plane normal with least-squares covariance of all inliers (PCA smallest eigenvector via Jacobi)
  const inlierPts: number[] = [];
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let k = 0; k < evalIndices.length; k++) {
    const idx = evalIndices[k] * 3;
    const x = transformed[idx];
    const y = transformed[idx + 1];
    const z = transformed[idx + 2];
    const dist = Math.abs(bestNormal.x * x + bestNormal.y * y + bestNormal.z * z + bestD);
    if (dist <= inlierDist * 1.25) {
      inlierPts.push(x, y, z);
      mx += x;
      my += y;
      mz += z;
    }
  }

  const nInliers = inlierPts.length / 3;
  if (nInliers >= 12) {
    mx /= nInliers;
    my /= nInliers;
    mz /= nInliers;

    // Fit plane y = a*x + b*z + c in centered coords (exact OLS for near-horizontal planes!)
    let sxx = 0, sxz = 0, szz = 0, sxy = 0, szy = 0;
    for (let i = 0; i < nInliers; i++) {
      const dx = inlierPts[i * 3] - mx;
      const dy = inlierPts[i * 3 + 1] - my;
      const dz = inlierPts[i * 3 + 2] - mz;
      sxx += dx * dx;
      sxz += dx * dz;
      szz += dz * dz;
      sxy += dx * dy;
      szy += dz * dy;
    }
    const det = sxx * szz - sxz * sxz;
    if (Math.abs(det) > 1e-8) {
      const a = (szz * sxy - sxz * szy) / det;
      const b = (sxx * szy - sxz * sxy) / det;
      bestNormal.set(-a, 1, -b).normalize();
    }
  }

  const alignQ = new THREE.Quaternion().setFromUnitVectors(bestNormal, UP);
  const nextQ = alignQ.clone().multiply(curQ).normalize();

  // Compute post-alignment floor elevation from the inlier centroid
  const floorCentroid = new THREE.Vector3(mx, my, mz).applyQuaternion(alignQ);
  const floorY = Number.isFinite(floorCentroid.y) ? Number(floorCentroid.y.toFixed(3)) : 0;

  return {
    preset: 'custom',
    quaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    baseQuaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    pitchDeg: 0,
    rollDeg: 0,
    yawDeg: 0,
    floorY,
  };
}

/**
 * Area-weighted floor/ceiling normal alignment for triangle meshes.
 */
export function autoLevelFromMeshNormals(
  normals: Float32Array,
  areas: Float32Array,
  samplePoints: Float32Array,
  current: OrientationTransform
): OrientationTransform {
  const triCount = areas.length;
  if (triCount < 4) {
    return autoLevelFromPointsRansac(samplePoints, current);
  }

  const curQ = new THREE.Quaternion(...current.quaternion).normalize();
  const acc = new THREE.Vector3();
  const n = new THREE.Vector3();
  let weightSum = 0;

  for (let i = 0; i < triCount; i++) {
    n.set(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]).applyQuaternion(curQ).normalize();
    if (n.y < 0) n.negate();
    // Weight faces within ~32° of horizontal
    if (n.y >= 0.84) {
      const w = areas[i] * n.y;
      acc.addScaledVector(n, w);
      weightSum += w;
    }
  }

  if (weightSum <= 1e-5 || acc.lengthSq() < 1e-6) {
    return autoLevelFromPointsRansac(samplePoints, current);
  }

  acc.normalize();
  const alignQ = new THREE.Quaternion().setFromUnitVectors(acc, UP);
  const nextQ = alignQ.clone().multiply(curQ).normalize();

  const bounds = computeRobustBounds(samplePoints, nextQ);
  const floorY = Number(bounds.min.y.toFixed(3));

  return {
    preset: 'custom',
    quaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    baseQuaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    pitchDeg: 0,
    rollDeg: 0,
    yawDeg: 0,
    floorY,
  };
}

/**
 * Aligns the scene so that three user-picked world-space floor points lie flat on a horizontal
 * plane facing the camera, updating both quaternion and floorY.
 */
export function levelFromThreeFloorPoints(
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  cameraPosition: THREE.Vector3,
  current: OrientationTransform
): OrientationTransform | null {
  const e1 = new THREE.Vector3().subVectors(p2, p1);
  const e2 = new THREE.Vector3().subVectors(p3, p1);
  const normal = new THREE.Vector3().crossVectors(e1, e2);
  if (normal.lengthSq() < 1e-8) {
    return null; // Collinear points
  }
  normal.normalize();

  // Orient the floor normal toward the camera side
  const center = new THREE.Vector3().add(p1).add(p2).add(p3).multiplyScalar(1 / 3);
  const toCam = new THREE.Vector3().subVectors(cameraPosition, center);
  if (normal.dot(toCam) < 0) {
    normal.negate();
  }

  const alignQ = new THREE.Quaternion().setFromUnitVectors(normal, UP);
  const curQ = new THREE.Quaternion(...current.quaternion).normalize();
  const nextQ = alignQ.clone().multiply(curQ).normalize();

  const rotatedCenter = center.clone().applyQuaternion(alignQ);

  return {
    preset: 'custom',
    quaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    baseQuaternion: [nextQ.x, nextQ.y, nextQ.z, nextQ.w],
    pitchDeg: 0,
    rollDeg: 0,
    yawDeg: 0,
    floorY: Number(rotatedCenter.y.toFixed(3)),
  };
}
