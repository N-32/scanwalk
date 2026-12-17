import * as THREE from 'three';
import { computeRobustBounds } from '../orientation/OrientationSolver.ts';

export interface MinimapSnapshot {
  imageDataUrl: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  sizePx: number;
}

/**
 * Generates a fast, crisp top-down orthographic 2D footprint image of any 3D capture
 * (Gaussian Splat, Mesh, or Point Cloud) by projecting transformed spatial samples
 * into a height-tinted density buffer. Works cleanly without allocating a second WebGL context.
 */
export class MinimapRenderer {
  private readonly sizePx: number;

  constructor(sizePx = 280) {
    this.sizePx = sizePx;
  }

  public generate(samplePoints: Float32Array, orientationQuat: THREE.Quaternion): MinimapSnapshot {
    const bounds = computeRobustBounds(samplePoints, orientationQuat);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    bounds.getSize(size);
    bounds.getCenter(center);

    // Square orthographic extents with 14% breathing room around the capture
    const span = Math.max(size.x, size.z, 2.5) * 1.14;
    const half = span * 0.5;
    const minX = center.x - half;
    const maxX = center.x + half;
    const minZ = center.z - half;
    const maxZ = center.z + half;
    const minY = bounds.min.y;
    const spanY = Math.max(bounds.max.y - bounds.min.y, 0.5);

    const N = this.sizePx;
    const density = new Uint16Array(N * N);
    const maxHeight = new Float32Array(N * N).fill(-Infinity);
    let maxDensity = 1;

    const count = Math.floor(samplePoints.length / 3);
    const v = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      v.set(samplePoints[i * 3], samplePoints[i * 3 + 1], samplePoints[i * 3 + 2]).applyQuaternion(
        orientationQuat
      );
      const u = (v.x - minX) / span;
      const w = (v.z - minZ) / span;
      if (u < 0 || u >= 1 || w < 0 || w >= 1) continue;
      const px = Math.floor(u * N);
      const py = Math.floor(w * N);
      const idx = py * N + px;
      const nextD = density[idx] + 1;
      density[idx] = nextD;
      if (nextD > maxDensity) maxDensity = nextD;
      if (v.y > maxHeight[idx]) maxHeight[idx] = v.y;
    }

    const canvas = document.createElement('canvas');
    canvas.width = N;
    canvas.height = N;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { imageDataUrl: '', minX, maxX, minZ, maxZ, sizePx: N };
    }

    // Subtle dark architectural radar grid background
    ctx.fillStyle = '#0d1118';
    ctx.fillRect(0, 0, N, N);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    const step = N / 8;
    for (let i = 1; i < 8; i++) {
      const p = Math.round(i * step) + 0.5;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, N);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(N, p);
      ctx.stroke();
    }

    // Render height-tinted occupancy splat onto pixel buffer (with subtle 3x3 thickening for crisp walls)
    const img = ctx.getImageData(0, 0, N, N);
    const data = img.data;
    const logMax = Math.log1p(maxDensity);

    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const idx = y * N + x;
        const d = density[idx];
        if (d === 0) continue;

        const normD = Math.min(1, Math.log1p(d) / Math.max(logMax, 1));
        const normH = Math.max(0, Math.min(1, (maxHeight[idx] - minY) / spanY));

        // Cool slate-cyan for floor, brighter sky-amber highlights for taller walls/columns
        const r = Math.round(32 + normD * 58 + normH * 110);
        const g = Math.round(92 + normD * 86 + normH * 55);
        const b = Math.round(138 + normD * 78 - normH * 28);
        const a = Math.round(115 + normD * 140);

        // Stamp center + soft neighbors so sparse clouds/meshes stay cleanly legible
        for (let oy = -1; oy <= 1; oy++) {
          const ny = y + oy;
          if (ny < 0 || ny >= N) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = x + ox;
            if (nx < 0 || nx >= N) continue;
            const pOff = (ny * N + nx) * 4;
            const weight = ox === 0 && oy === 0 ? 1.0 : 0.42;
            const alpha = (a / 255) * weight;
            data[pOff] = Math.min(255, Math.round(data[pOff] * (1 - alpha) + r * alpha));
            data[pOff + 1] = Math.min(255, Math.round(data[pOff + 1] * (1 - alpha) + g * alpha));
            data[pOff + 2] = Math.min(255, Math.round(data[pOff + 2] * (1 - alpha) + b * alpha));
            data[pOff + 3] = 255;
          }
        }
      }
    }

    ctx.putImageData(img, 0, 0);

    return {
      imageDataUrl: canvas.toDataURL('image/png'),
      minX,
      maxX,
      minZ,
      maxZ,
      sizePx: N,
    };
  }
}

export function worldXZToMinimapUV(
  snapshot: MinimapSnapshot,
  x: number,
  z: number
): [number, number] {
  const spanX = Math.max(snapshot.maxX - snapshot.minX, 1e-4);
  const spanZ = Math.max(snapshot.maxZ - snapshot.minZ, 1e-4);
  return [(x - snapshot.minX) / spanX, (z - snapshot.minZ) / spanZ];
}

export function minimapUVToWorldXZ(
  snapshot: MinimapSnapshot,
  u: number,
  v: number
): [number, number] {
  return [
    snapshot.minX + u * (snapshot.maxX - snapshot.minX),
    snapshot.minZ + v * (snapshot.maxZ - snapshot.minZ),
  ];
}
