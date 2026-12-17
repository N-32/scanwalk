import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { IDENTITY_ORIENTATION } from '../src/types/capture.ts';
import {
  autoLevelFromMeshNormals,
  autoLevelFromPointsRansac,
  computeRobustBounds,
  getPresetQuaternion,
  levelFromThreeFloorPoints,
} from '../src/viewer/orientation/OrientationSolver.ts';

describe('OrientationSolver', () => {
  it('produces exact up-axis preset rotations', () => {
    const up = new THREE.Vector3(0, 1, 0);
    const zUp = new THREE.Vector3(0, 0, 1).applyQuaternion(getPresetQuaternion('z-up'));
    expect(zUp.distanceTo(up)).toBeLessThan(1e-5);

    const yDown = new THREE.Vector3(0, -1, 0).applyQuaternion(getPresetQuaternion('y-down'));
    expect(yDown.distanceTo(up)).toBeLessThan(1e-5);
  });

  it('rejects extreme outlier floaters in computeRobustBounds', () => {
    const pts: number[] = [];
    for (let i = 0; i < 400; i++) {
      pts.push((i % 20) * 0.5 - 5, (i % 5) * 0.5, Math.floor(i / 20) * 0.5 - 5);
    }
    // Inject two stray 1000m LiDAR floaters
    pts.push(1200, 900, -1500);
    pts.push(-1100, -800, 1400);

    const box = computeRobustBounds(new Float32Array(pts));
    expect(box.max.x).toBeLessThan(10);
    expect(box.min.x).toBeGreaterThan(-10);
    expect(box.max.y).toBeLessThan(10);
  });

  it('recovers a tilted floor plane within 0.5 degrees using RANSAC + OLS', () => {
    const tilt = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(THREE.MathUtils.degToRad(11), 0, THREE.MathUtils.degToRad(-9), 'YXZ')
    );

    const coords: number[] = [];
    const v = new THREE.Vector3();

    // Dense floor at Y = 0 (with tiny noise) + vertical walls
    for (let ix = -15; ix <= 15; ix++) {
      for (let iz = -15; iz <= 15; iz++) {
        v.set(ix * 0.4, Math.sin(ix * 3 + iz) * 0.008, iz * 0.4).applyQuaternion(tilt);
        coords.push(v.x, v.y, v.z);
      }
    }
    // Add vertical wall points up to Y = 3.2m
    for (let i = 0; i < 250; i++) {
      v.set(-6, (i % 25) * 0.13, ((i * 7) % 30 - 15) * 0.4).applyQuaternion(tilt);
      coords.push(v.x, v.y, v.z);
    }

    const samplePoints = new Float32Array(coords);
    const solved = autoLevelFromPointsRansac(samplePoints, IDENTITY_ORIENTATION);
    const solvedQ = new THREE.Quaternion(...solved.quaternion);

    // The true tilted floor normal (0,1,0) rotated by `tilt`, after applying `solvedQ`, should point straight to +Y
    const residualUp = new THREE.Vector3(0, 1, 0).applyQuaternion(tilt).applyQuaternion(solvedQ);
    const angleErrDeg = THREE.MathUtils.radToDeg(residualUp.angleTo(new THREE.Vector3(0, 1, 0)));
    expect(angleErrDeg).toBeLessThan(0.5);
    expect(Math.abs(solved.floorY)).toBeLessThan(0.1);
  });

  it('aligns tilted mesh normals via area-weighted autoLevelFromMeshNormals', () => {
    const tilt = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(THREE.MathUtils.degToRad(-8), 0, THREE.MathUtils.degToRad(6), 'YXZ')
    );
    const floorN = new THREE.Vector3(0, 1, 0).applyQuaternion(tilt);
    const wallN = new THREE.Vector3(1, 0, 0).applyQuaternion(tilt);

    const normals: number[] = [];
    const areas: number[] = [];
    const pts: number[] = [];

    for (let i = 0; i < 12; i++) {
      normals.push(floorN.x, floorN.y, floorN.z);
      areas.push(4.0);
      const p = new THREE.Vector3(i - 6, 0, (i % 3) - 1).applyQuaternion(tilt);
      pts.push(p.x, p.y, p.z);
    }
    for (let i = 0; i < 6; i++) {
      normals.push(wallN.x, wallN.y, wallN.z);
      areas.push(2.0);
    }

    const solved = autoLevelFromMeshNormals(
      new Float32Array(normals),
      new Float32Array(areas),
      new Float32Array(pts),
      IDENTITY_ORIENTATION
    );
    const q = new THREE.Quaternion(...solved.quaternion);
    const aligned = floorN.clone().applyQuaternion(q);
    expect(THREE.MathUtils.radToDeg(aligned.angleTo(new THREE.Vector3(0, 1, 0)))).toBeLessThan(0.1);
  });

  it('levels three clicked floor points to an exact horizontal plane facing the camera', () => {
    const tilt = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(THREE.MathUtils.degToRad(14), 0, THREE.MathUtils.degToRad(-12), 'YXZ')
    );
    const p1 = new THREE.Vector3(0, 0.5, 0).applyQuaternion(tilt);
    const p2 = new THREE.Vector3(4, 0.5, 0).applyQuaternion(tilt);
    const p3 = new THREE.Vector3(0, 0.5, 4).applyQuaternion(tilt);
    const camPos = new THREE.Vector3(1, 3, 1);

    const result = levelFromThreeFloorPoints(p1, p2, p3, camPos, IDENTITY_ORIENTATION);
    expect(result).not.toBeNull();
    const q = new THREE.Quaternion(...result!.quaternion);

    const y1 = p1.clone().applyQuaternion(q).y;
    const y2 = p2.clone().applyQuaternion(q).y;
    const y3 = p3.clone().applyQuaternion(q).y;
    expect(Math.abs(y1 - y2)).toBeLessThan(1e-4);
    expect(Math.abs(y2 - y3)).toBeLessThan(1e-4);
    expect(Math.abs(y1 - result!.floorY)).toBeLessThan(1e-2);
  });
});
