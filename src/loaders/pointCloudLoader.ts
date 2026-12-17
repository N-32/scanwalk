import * as THREE from 'three';
import { parse } from '@loaders.gl/core';
import { LASLoader } from '@loaders.gl/las';

export interface ParsedPointCloud {
  geometry: THREE.BufferGeometry;
  pointCount: number;
  originalCount: number;
  decimatedFrom?: number;
  georefOffset: [number, number, number];
  samplePoints: Float32Array;
  hasRgb: boolean;
}

const MAX_RENDER_POINTS = 4_000_000;
const MAX_SAMPLE_POINTS = 24_000;

/**
 * Perceptually legible studio turbo-like elevation ramp for uncolored LiDAR scans.
 */
function elevationColor(t: number, out: THREE.Color): void {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.25) {
    const k = clamped / 0.25;
    out.setRGB(0.14 + k * 0.06, 0.25 + k * 0.42, 0.56 + k * 0.34);
  } else if (clamped < 0.5) {
    const k = (clamped - 0.25) / 0.25;
    out.setRGB(0.2 + k * 0.12, 0.67 + k * 0.21, 0.9 - k * 0.28);
  } else if (clamped < 0.75) {
    const k = (clamped - 0.5) / 0.25;
    out.setRGB(0.32 + k * 0.58, 0.88 - k * 0.14, 0.62 - k * 0.46);
  } else {
    const k = (clamped - 0.75) / 0.25;
    out.setRGB(0.9 + k * 0.08, 0.74 - k * 0.42, 0.16 + k * 0.08);
  }
}

function buildSamplePoints(positions: Float32Array): Float32Array {
  const count = Math.floor(positions.length / 3);
  if (count <= MAX_SAMPLE_POINTS) {
    return new Float32Array(positions);
  }
  const stride = Math.ceil(count / MAX_SAMPLE_POINTS);
  const sampleCount = Math.ceil(count / stride);
  const out = new Float32Array(sampleCount * 3);
  let w = 0;
  for (let i = 0; i < count; i += stride) {
    const base = i * 3;
    out[w++] = positions[base];
    out[w++] = positions[base + 1];
    out[w++] = positions[base + 2];
  }
  return out.subarray(0, w);
}

function applyElevationColors(positions: Float32Array, count: number): Float32Array {
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < count; i++) {
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  // Use whichever axis spans height cleanly (Z for typical LAS, Y otherwise)
  const useY = maxY - minY >= maxZ - minZ * 0.35;
  const lo = useY ? minY : minZ;
  const span = Math.max((useY ? maxY : maxZ) - lo, 1e-4);

  const colors = new Float32Array(count * 3);
  const tmp = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const h = useY ? positions[i * 3 + 1] : positions[i * 3 + 2];
    elevationColor((h - lo) / span, tmp);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  return colors;
}

/**
 * Parses ASCII XYZ / PTS / ASC point cloud text with Float64 origin centering.
 * Supports:
 * - x y z
 * - x y z r g b (0-255 or 0-1)
 * - x y z intensity r g b (PTS convention)
 * - space, tab, comma, or semicolon delimiters
 */
export function parseXyzText(text: string): ParsedPointCloud {
  const lines = text.split(/\r?\n/);
  const rawX: number[] = [];
  const rawY: number[] = [];
  const rawZ: number[] = [];
  const rawR: number[] = [];
  const rawG: number[] = [];
  const rawB: number[] = [];

  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let maxColorVal = 0;
  let hasRgb = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx].trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    const parts = line.split(/[\s,;]+/);
    // PTS files often have a single integer point count on line 1
    if (parts.length < 3) continue;

    const x = Number.parseFloat(parts[0]);
    const y = Number.parseFloat(parts[1]);
    const z = Number.parseFloat(parts[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;

    rawX.push(x);
    rawY.push(y);
    rawZ.push(z);
    sumX += x;
    sumY += y;
    sumZ += z;

    if (parts.length >= 6) {
      // Handle `x y z i r g b` (7 cols) vs `x y z r g b` (6 cols)
      const offset = parts.length >= 7 ? 4 : 3;
      const r = Number.parseFloat(parts[offset]);
      const g = Number.parseFloat(parts[offset + 1]);
      const b = Number.parseFloat(parts[offset + 2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        hasRgb = true;
        if (r > maxColorVal) maxColorVal = r;
        if (g > maxColorVal) maxColorVal = g;
        if (b > maxColorVal) maxColorVal = b;
        rawR.push(r);
        rawG.push(g);
        rawB.push(b);
      } else {
        rawR.push(200);
        rawG.push(210);
        rawB.push(220);
      }
    }
  }

  const originalCount = rawX.length;
  if (originalCount === 0) {
    throw new Error('No valid 3D points found in XYZ/PTS file.');
  }

  const cx = sumX / originalCount;
  const cy = sumY / originalCount;
  const cz = sumZ / originalCount;

  const stride = originalCount > MAX_RENDER_POINTS ? Math.ceil(originalCount / MAX_RENDER_POINTS) : 1;
  const count = Math.ceil(originalCount / stride);
  const positions = new Float32Array(count * 3);
  const colorScale = maxColorVal > 1.001 ? 1 / 255 : 1;

  let colors: Float32Array | null = hasRgb ? new Float32Array(count * 3) : null;
  let w = 0;

  for (let i = 0; i < originalCount; i += stride) {
    positions[w * 3] = rawX[i] - cx;
    positions[w * 3 + 1] = rawY[i] - cy;
    positions[w * 3 + 2] = rawZ[i] - cz;

    if (colors && i < rawR.length) {
      colors[w * 3] = Math.max(0, Math.min(1, rawR[i] * colorScale));
      colors[w * 3 + 1] = Math.max(0, Math.min(1, rawG[i] * colorScale));
      colors[w * 3 + 2] = Math.max(0, Math.min(1, rawB[i] * colorScale));
    }
    w++;
  }

  if (!colors) {
    colors = applyElevationColors(positions, w);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, w * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, w * 3), 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    pointCount: w,
    originalCount,
    decimatedFrom: stride > 1 ? originalCount : undefined,
    georefOffset: [cx, cy, cz],
    samplePoints: buildSamplePoints(positions.subarray(0, w * 3)),
    hasRgb,
  };
}

/**
 * Pure TypeScript reader for uncompressed ASPRS LAS 1.2–1.4 binary files.
 * Acts as a zero-worker fallback and guarantees fast offline unit-testable LAS decoding.
 */
export function parseUncompressedLasBuffer(buffer: ArrayBuffer): ParsedPointCloud {
  if (buffer.byteLength < 227) {
    throw new Error('LAS file header is truncated.');
  }

  const view = new DataView(buffer);
  const sig = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3)
  );
  if (sig !== 'LASF') {
    throw new Error(`Invalid LAS signature "${sig}".`);
  }

  const versionMajor = view.getUint8(24);
  const versionMinor = view.getUint8(25);
  const offsetToPointData = view.getUint32(96, true);
  const rawPointFormat = view.getUint8(104);
  const isCompressed = (rawPointFormat & 0x80) !== 0 || (rawPointFormat & 0x40) !== 0;
  if (isCompressed) {
    throw new Error('Compressed LAZ detected — requires LAZ decoder.');
  }
  const pointFormat = rawPointFormat & 0x3f;
  const recordLength = view.getUint16(105, true);
  const legacyPointCount = view.getUint32(107, true);

  const scaleX = view.getFloat64(131, true);
  const scaleY = view.getFloat64(139, true);
  const scaleZ = view.getFloat64(147, true);
  const offsetX = view.getFloat64(155, true);
  const offsetY = view.getFloat64(163, true);
  const offsetZ = view.getFloat64(171, true);

  const maxX = view.getFloat64(179, true);
  const minX = view.getFloat64(187, true);
  const maxY = view.getFloat64(195, true);
  const minY = view.getFloat64(203, true);
  const maxZ = view.getFloat64(211, true);
  const minZ = view.getFloat64(219, true);

  let totalPoints = legacyPointCount;
  if (versionMajor === 1 && versionMinor >= 4 && buffer.byteLength >= 255 && totalPoints === 0) {
    totalPoints = Number(view.getBigUint64(247, true));
  }

  const availablePoints = Math.floor((buffer.byteLength - offsetToPointData) / Math.max(recordLength, 1));
  const originalCount = Math.min(totalPoints || availablePoints, availablePoints);
  if (originalCount <= 0) {
    throw new Error('LAS file contains zero points.');
  }

  // Float64 origin centering using header bbox center (avoids WebGL precision jitter on UTM coords)
  const cx = Number.isFinite(minX) && Number.isFinite(maxX) ? (minX + maxX) * 0.5 : offsetX;
  const cy = Number.isFinite(minY) && Number.isFinite(maxY) ? (minY + maxY) * 0.5 : offsetY;
  const cz = Number.isFinite(minZ) && Number.isFinite(maxZ) ? (minZ + maxZ) * 0.5 : offsetZ;

  // RGB offset depends on ASPRS Point Data Record Format (PDRF)
  let rgbOffset = -1;
  if (pointFormat === 2) rgbOffset = 20;
  else if (pointFormat === 3 || pointFormat === 5) rgbOffset = 28;
  else if (pointFormat === 7 || pointFormat === 8 || pointFormat === 10) rgbOffset = 30;
  const hasRgbLayout = rgbOffset >= 0 && rgbOffset + 6 <= recordLength;

  const stride = originalCount > MAX_RENDER_POINTS ? Math.ceil(originalCount / MAX_RENDER_POINTS) : 1;
  const count = Math.ceil(originalCount / stride);
  const positions = new Float32Array(count * 3);
  const rawRgb = hasRgbLayout ? new Float32Array(count * 3) : null;

  let hasNonZeroRgb = false;
  let w = 0;

  for (let i = 0; i < originalCount; i += stride) {
    const off = offsetToPointData + i * recordLength;
    const x = view.getInt32(off, true) * scaleX + offsetX;
    const y = view.getInt32(off + 4, true) * scaleY + offsetY;
    const z = view.getInt32(off + 8, true) * scaleZ + offsetZ;

    positions[w * 3] = x - cx;
    positions[w * 3 + 1] = y - cy;
    positions[w * 3 + 2] = z - cz;

    if (rawRgb) {
      const r16 = view.getUint16(off + rgbOffset, true);
      const g16 = view.getUint16(off + rgbOffset + 2, true);
      const b16 = view.getUint16(off + rgbOffset + 4, true);
      if (r16 > 0 || g16 > 0 || b16 > 0) hasNonZeroRgb = true;
      const denom = r16 > 255 || g16 > 255 || b16 > 255 ? 65535 : 255;
      rawRgb[w * 3] = r16 / denom;
      rawRgb[w * 3 + 1] = g16 / denom;
      rawRgb[w * 3 + 2] = b16 / denom;
    }
    w++;
  }

  const colors = rawRgb && hasNonZeroRgb ? rawRgb : applyElevationColors(positions, w);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, w * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, w * 3), 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    pointCount: w,
    originalCount,
    decimatedFrom: stride > 1 ? originalCount : undefined,
    georefOffset: [cx, cy, cz],
    samplePoints: buildSamplePoints(positions.subarray(0, w * 3)),
    hasRgb: Boolean(rawRgb && hasNonZeroRgb),
  };
}

/**
 * Loads `.las` or compressed `.laz` via @loaders.gl/las, falling back to pure-TS LAS parser
 * for uncompressed files when workers are unavailable.
 */
export async function parseLasOrLazBuffer(
  buffer: ArrayBuffer,
  isLaz: boolean
): Promise<ParsedPointCloud> {
  if (!isLaz) {
    try {
      return parseUncompressedLasBuffer(buffer);
    } catch {
      // Fall through to loaders.gl (handles compressed LAS disguised with .las ext)
    }
  }

  const mesh = (await parse(buffer, LASLoader, {
    las: { colorDepth: 8, fp64: false },
    worker: false,
  })) as {
    attributes?: {
      POSITION?: { value: Float32Array | Float64Array; size?: number };
      COLOR_0?: { value: Uint8Array | Float32Array; size?: number };
    };
    header?: { vertexCount?: number };
  };

  const posAttr = mesh?.attributes?.POSITION?.value;
  if (!posAttr || posAttr.length < 3) {
    throw new Error('LAS/LAZ decoder returned no points.');
  }

  const originalCount = Math.floor(posAttr.length / 3);
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  for (let i = 0; i < originalCount; i++) {
    sumX += posAttr[i * 3];
    sumY += posAttr[i * 3 + 1];
    sumZ += posAttr[i * 3 + 2];
  }
  const cx = sumX / originalCount;
  const cy = sumY / originalCount;
  const cz = sumZ / originalCount;

  const stride = originalCount > MAX_RENDER_POINTS ? Math.ceil(originalCount / MAX_RENDER_POINTS) : 1;
  const count = Math.ceil(originalCount / stride);
  const positions = new Float32Array(count * 3);

  const colorAttr = mesh.attributes?.COLOR_0;
  const colorSize = colorAttr?.size ?? 4;
  const colorVal = colorAttr?.value;
  const hasRgb = Boolean(colorVal && colorVal.length >= originalCount * 3);
  const rgbOut = hasRgb ? new Float32Array(count * 3) : null;
  let nonZeroColor = false;

  let w = 0;
  for (let i = 0; i < originalCount; i += stride) {
    positions[w * 3] = posAttr[i * 3] - cx;
    positions[w * 3 + 1] = posAttr[i * 3 + 1] - cy;
    positions[w * 3 + 2] = posAttr[i * 3 + 2] - cz;

    if (rgbOut && colorVal) {
      const cOff = i * colorSize;
      const scale = colorVal instanceof Uint8Array ? 1 / 255 : 1;
      const r = colorVal[cOff] * scale;
      const g = colorVal[cOff + 1] * scale;
      const b = colorVal[cOff + 2] * scale;
      if (r > 0 || g > 0 || b > 0) nonZeroColor = true;
      rgbOut[w * 3] = r;
      rgbOut[w * 3 + 1] = g;
      rgbOut[w * 3 + 2] = b;
    }
    w++;
  }

  const colors = rgbOut && nonZeroColor ? rgbOut : applyElevationColors(positions, w);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, w * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, w * 3), 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    pointCount: w,
    originalCount,
    decimatedFrom: stride > 1 ? originalCount : undefined,
    georefOffset: [cx, cy, cz],
    samplePoints: buildSamplePoints(positions.subarray(0, w * 3)),
    hasRgb: Boolean(rgbOut && nonZeroColor),
  };
}
