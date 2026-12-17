import * as THREE from 'three';
import { PackedSplats, SplatMesh } from '@sparkjsdev/spark';
import type {
  CameraViewpoint,
  CaptureItem,
  DemoCaptureId,
  OrientationTransform,
} from '../types/capture.ts';
import { IDENTITY_ORIENTATION } from '../types/capture.ts';

export interface BuiltDemoScene {
  rootGroup: THREE.Group;
  samplePoints: Float32Array;
  meshNormals?: { normals: Float32Array; areas: Float32Array };
  elementCount: number;
  elementLabel: 'splats' | 'triangles' | 'points';
  defaultOrientation: OrientationTransform;
  starterViewpoints: CameraViewpoint[];
  dispose: () => void;
}

export const BUILT_IN_DEMOS: CaptureItem[] = [
  {
    id: 'demo:loft-mesh',
    name: 'Atelier Loft Gallery',
    relativePath: 'Built-in Demo / Atelier Loft Gallery',
    kind: 'mesh',
    format: 'glb',
    sizeBytes: 0,
    lastModified: Date.UTC(2026, 11, 1),
    companionCount: 0,
    appHint: 'Walkthrough Mesh Demo',
    demoId: 'loft-mesh',
  },
  {
    id: 'demo:courtyard-cloud',
    name: 'Terraced Courtyard LiDAR (Tilted 7°)',
    relativePath: 'Built-in Demo / Terraced Courtyard LiDAR',
    kind: 'pointcloud',
    format: 'las',
    sizeBytes: 0,
    lastModified: Date.UTC(2026, 11, 2),
    companionCount: 0,
    appHint: 'Auto-Level LiDAR Demo',
    demoId: 'courtyard-cloud',
  },
  {
    id: 'demo:atelier-splat',
    name: 'Sculpture Alcove 3DGS',
    relativePath: 'Built-in Demo / Sculpture Alcove 3DGS',
    kind: 'splat',
    format: 'spz',
    sizeBytes: 0,
    lastModified: Date.UTC(2026, 11, 3),
    companionCount: 0,
    appHint: 'Gaussian Splat Demo',
    demoId: 'atelier-splat',
  },
];

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function createProceduralFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#2d3138';
    ctx.fillRect(0, 0, 512, 512);
    const tileSize = 64;
    for (let y = 0; y < 512; y += tileSize) {
      for (let x = 0; x < 512; x += tileSize) {
        const shade = ((x / tileSize + y / tileSize) % 2 === 0 ? 48 : 42) + ((x * 7 + y * 3) % 7);
        ctx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 7})`;
        ctx.fillRect(x + 1, y + 1, tileSize - 2, tileSize - 2);
      }
    }
    ctx.strokeStyle = 'rgba(12, 15, 20, 0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += tileSize) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function lookQuat(from: [number, number, number], to: [number, number, number]): [number, number, number, number] {
  const m = new THREE.Matrix4().lookAt(
    new THREE.Vector3(...from),
    new THREE.Vector3(...to),
    new THREE.Vector3(0, 1, 0)
  );
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  return [q.x, q.y, q.z, q.w];
}

/**
 * Demo 1: Architectural Loft Gallery Mesh — showcases Walk mode, stairs, floor-following,
 * click-to-teleport, minimap, and guided tour playback.
 */
function buildAtelierLoftDemo(): BuiltDemoScene {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const floorTex = createProceduralFloorTexture();
  disposables.push(floorTex);

  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.72,
    metalness: 0.08,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xd9d5cc,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const warmWoodMat = new THREE.MeshStandardMaterial({
    color: 0x8f623d,
    roughness: 0.58,
    metalness: 0.05,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.35,
    metalness: 0.72,
  });
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0xe9e6df,
    roughness: 0.5,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0xd49b54,
    roughness: 0.28,
    metalness: 0.85,
  });
  const tealMat = new THREE.MeshStandardMaterial({
    color: 0x2aa8a0,
    roughness: 0.3,
    metalness: 0.25,
  });
  const terracottaMat = new THREE.MeshStandardMaterial({
    color: 0xc96244,
    roughness: 0.52,
    metalness: 0.1,
  });

  disposables.push(floorMat, wallMat, warmWoodMat, darkSteelMat, plinthMat, bronzeMat, tealMat, terracottaMat);

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material
  ) => {
    const geom = new THREE.BoxGeometry(w, h, d);
    disposables.push(geom);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  // Main gallery floor (16m x 12m, top surface at Y = 0)
  addBox(16, 0.2, 12, 0, -0.1, 0, floorMat);

  // Perimeter architectural walls with dramatic open-loft height (4.4m)
  addBox(16, 4.4, 0.25, 0, 2.2, -6, wallMat); // North gallery wall
  addBox(16, 4.4, 0.25, 0, 2.2, 6, wallMat); // South entrance wall
  addBox(0.25, 4.4, 12, -8, 2.2, 0, wallMat); // West wall
  addBox(0.25, 4.4, 12, 8, 2.2, 0, wallMat); // East wall

  // Interior partition wall creating two interconnected gallery bays
  addBox(0.22, 3.6, 4.6, -1.2, 1.8, -3.6, wallMat);
  addBox(0.22, 3.6, 3.4, -1.2, 1.8, 4.2, wallMat);

  // Timber ceiling beams + industrial skylight framing
  for (let x = -6.5; x <= 6.5; x += 2.6) {
    addBox(0.18, 0.28, 11.8, x, 4.25, 0, warmWoodMat);
  }
  addBox(15.6, 0.14, 0.18, 0, 4.12, -3.0, darkSteelMat);
  addBox(15.6, 0.14, 0.18, 0, 4.12, 3.0, darkSteelMat);

  // Structural columns
  for (const [cx, cz] of [
    [-4.5, -2.2],
    [-4.5, 2.2],
    [3.8, -2.2],
    [3.8, 2.2],
  ]) {
    const colGeom = new THREE.CylinderGeometry(0.16, 0.16, 4.2, 18);
    disposables.push(colGeom);
    const col = new THREE.Mesh(colGeom, darkSteelMat);
    col.position.set(cx, 2.1, cz);
    group.add(col);
  }

  // Raised viewing terrace on the East side + 4 walkable steps
  addBox(3.4, 0.64, 5.4, 6.15, 0.32, -0.4, warmWoodMat);
  for (let s = 0; s < 4; s++) {
    const stepH = (s + 1) * 0.16;
    addBox(0.38, stepH, 2.4, 4.26 - (3 - s) * 0.38, stepH * 0.5, -0.4, warmWoodMat);
  }

  // Gallery sculpture pedestals + hero artworks
  addBox(1.1, 1.0, 1.1, 1.2, 0.5, -2.5, plinthMat);
  const torusGeom = new THREE.TorusKnotGeometry(0.42, 0.13, 96, 18);
  disposables.push(torusGeom);
  const heroSculpture = new THREE.Mesh(torusGeom, bronzeMat);
  heroSculpture.position.set(1.2, 1.62, -2.5);
  group.add(heroSculpture);

  addBox(1.0, 0.9, 1.0, -4.8, 0.45, -3.5, plinthMat);
  const icoGeom = new THREE.IcosahedronGeometry(0.46, 1);
  disposables.push(icoGeom);
  const gemSculpture = new THREE.Mesh(icoGeom, tealMat);
  gemSculpture.position.set(-4.8, 1.48, -3.5);
  group.add(gemSculpture);

  addBox(1.0, 0.85, 1.0, 6.2, 0.64 + 0.425, -0.4, plinthMat);
  const vaseGeom = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(0.24, 0.04),
      new THREE.Vector2(0.34, 0.35),
      new THREE.Vector2(0.18, 0.7),
      new THREE.Vector2(0.25, 0.92),
    ],
    24
  );
  disposables.push(vaseGeom);
  const vase = new THREE.Mesh(vaseGeom, terracottaMat);
  vase.position.set(6.2, 0.64 + 0.85, -0.4);
  group.add(vase);

  // Lounge bench in center bay
  addBox(2.8, 0.12, 0.8, 1.4, 0.46, 2.8, warmWoodMat);
  addBox(0.1, 0.44, 0.68, 0.2, 0.22, 2.8, darkSteelMat);
  addBox(0.1, 0.44, 0.68, 2.6, 0.22, 2.8, darkSteelMat);

  // Framed wall artworks
  addBox(2.4, 1.4, 0.08, 1.2, 2.1, -5.82, darkSteelMat);
  addBox(2.22, 1.22, 0.09, 1.2, 2.1, -5.8, tealMat);
  addBox(0.08, 1.6, 2.6, -7.82, 2.1, 0.0, darkSteelMat);
  addBox(0.09, 1.42, 2.42, -7.8, 2.1, 0.0, terracottaMat);

  // Extract triangle count + sample points + face normals
  const { samplePoints, normals, areas, triCount } = extractMeshStats(group);

  const starterViewpoints: CameraViewpoint[] = [
    {
      id: 'demo-loft-1',
      name: 'Main Entrance',
      position: [-0.2, 1.65, 4.6],
      quaternion: lookQuat([-0.2, 1.65, 4.6], [1.2, 1.5, -2.5]),
      fov: 62,
      navMode: 'walk',
      durationSec: 3.0,
      dwellSec: 0.8,
      source: 'user',
    },
    {
      id: 'demo-loft-2',
      name: 'Bronze Centerpiece',
      position: [1.4, 1.65, 0.6],
      quaternion: lookQuat([1.4, 1.65, 0.6], [1.2, 1.55, -2.5]),
      fov: 58,
      navMode: 'walk',
      durationSec: 2.8,
      dwellSec: 0.8,
      source: 'user',
    },
    {
      id: 'demo-loft-3',
      name: 'Terrace Overlook',
      position: [5.6, 2.25, 1.6],
      quaternion: lookQuat([5.6, 2.25, 1.6], [-2.5, 1.4, -2.0]),
      fov: 64,
      navMode: 'walk',
      durationSec: 3.2,
      dwellSec: 0.8,
      source: 'user',
    },
    {
      id: 'demo-loft-4',
      name: 'West Sculpture Bay',
      position: [-3.2, 1.65, 1.5],
      quaternion: lookQuat([-3.2, 1.65, 1.5], [-4.8, 1.45, -3.5]),
      fov: 60,
      navMode: 'walk',
      durationSec: 3.0,
      dwellSec: 0.8,
      source: 'user',
    },
  ];

  return {
    rootGroup: group,
    samplePoints,
    meshNormals: { normals, areas },
    elementCount: triCount,
    elementLabel: 'triangles',
    defaultOrientation: { ...IDENTITY_ORIENTATION, floorY: 0 },
    starterViewpoints,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Demo 2: Terraced Courtyard LiDAR Point Cloud (~95k colored points) deliberately
 * tilted by ~7° roll + ~4° pitch to demonstrate one-click Auto-Level Horizon & 3-Point Floor Picker!
 */
function buildCourtyardCloudDemo(): BuiltDemoScene {
  const rand = createSeededRandom(4207);
  const positions: number[] = [];
  const colors: number[] = [];

  const tiltQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(THREE.MathUtils.degToRad(4.2), 0, THREE.MathUtils.degToRad(-6.8), 'YXZ')
  );
  const tmp = new THREE.Vector3();

  const pushPoint = (x: number, y: number, z: number, r: number, g: number, b: number) => {
    const jitter = 0.014;
    tmp.set(
      x + (rand() - 0.5) * jitter,
      y + (rand() - 0.5) * jitter,
      z + (rand() - 0.5) * jitter
    );
    tmp.applyQuaternion(tiltQuat);
    positions.push(tmp.x, tmp.y, tmp.z);
    colors.push(
      THREE.MathUtils.clamp(r + (rand() - 0.5) * 0.05, 0, 1),
      THREE.MathUtils.clamp(g + (rand() - 0.5) * 0.05, 0, 1),
      THREE.MathUtils.clamp(b + (rand() - 0.5) * 0.05, 0, 1)
    );
  };

  // Stone courtyard ground plane (18m x 16m)
  for (let i = 0; i < 42000; i++) {
    const x = (rand() - 0.5) * 18;
    const z = (rand() - 0.5) * 16;
    const distCenter = Math.hypot(x, z);
    if (distCenter < 2.1) {
      // Reflecting pool water surface
      pushPoint(x, -0.08, z, 0.14, 0.42, 0.56);
    } else if (distCenter < 2.55) {
      // Stone fountain rim
      pushPoint(x, rand() * 0.45, z, 0.78, 0.74, 0.67);
    } else {
      const tile = (Math.floor(x) + Math.floor(z)) % 2 === 0 ? 0.04 : 0;
      pushPoint(x, 0, z, 0.56 + tile, 0.54 + tile, 0.5 + tile);
    }
  }

  // Surrounding colonnade arches & low garden walls
  for (let i = 0; i < 24000; i++) {
    const side = Math.floor(rand() * 4);
    let x = 0;
    let z = 0;
    const y = rand() * 3.4;
    if (side === 0) {
      x = (rand() - 0.5) * 18;
      z = -8;
    } else if (side === 1) {
      x = (rand() - 0.5) * 18;
      z = 8;
      if (Math.abs(x) < 2.2 && y < 2.6) continue; // Entrance doorway
    } else if (side === 2) {
      x = -9;
      z = (rand() - 0.5) * 16;
    } else {
      x = 9;
      z = (rand() - 0.5) * 16;
    }
    const warmth = 0.76 - y * 0.03;
    pushPoint(x, y, z, warmth, warmth * 0.92, warmth * 0.8);
  }

  // Eight sandstone columns around the central courtyard
  const colPositions: Array<[number, number]> = [
    [-5.5, -4.5], [-1.8, -4.5], [1.8, -4.5], [5.5, -4.5],
    [-5.5, 4.5], [-1.8, 4.5], [1.8, 4.5], [5.5, 4.5],
  ];
  for (const [cx, cz] of colPositions) {
    for (let i = 0; i < 1400; i++) {
      const a = rand() * Math.PI * 2;
      const h = rand() * 3.6;
      const rad = h < 0.25 || h > 3.35 ? 0.34 : 0.24;
      pushPoint(cx + Math.cos(a) * rad, h, cz + Math.sin(a) * rad, 0.84, 0.78, 0.68);
    }
  }

  // Four ornamental olive/cypress courtyard trees
  const trees: Array<[number, number]> = [
    [-6.2, -1.6], [-6.2, 1.8], [6.2, -1.6], [6.2, 1.8],
  ];
  for (const [tx, tz] of trees) {
    // Trunk
    for (let i = 0; i < 600; i++) {
      const a = rand() * Math.PI * 2;
      const h = rand() * 1.9;
      pushPoint(tx + Math.cos(a) * 0.14, h, tz + Math.sin(a) * 0.14, 0.42, 0.3, 0.2);
    }
    // Leaf canopy
    for (let i = 0; i < 3600; i++) {
      const u = rand() * Math.PI * 2;
      const v = Math.acos(2 * rand() - 1);
      const r = 0.5 + Math.cbrt(rand()) * 1.15;
      const px = tx + Math.sin(v) * Math.cos(u) * r;
      const py = 2.6 + Math.cos(v) * r * 0.9;
      const pz = tz + Math.sin(v) * Math.sin(u) * r;
      pushPoint(px, py, pz, 0.2 + rand() * 0.16, 0.46 + rand() * 0.22, 0.22 + rand() * 0.1);
    }
  }

  const posArray = new Float32Array(positions);
  const colArray = new Float32Array(colors);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(posArray, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colArray, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const material = new THREE.PointsMaterial({
    size: 0.06,
    vertexColors: true,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geometry, material);
  const group = new THREE.Group();
  group.add(points);

  const count = Math.floor(posArray.length / 3);
  const sampleStride = Math.max(1, Math.ceil(count / 18000));
  const samplePoints = new Float32Array(Math.ceil(count / sampleStride) * 3);
  let w = 0;
  for (let i = 0; i < count; i += sampleStride) {
    samplePoints[w++] = posArray[i * 3];
    samplePoints[w++] = posArray[i * 3 + 1];
    samplePoints[w++] = posArray[i * 3 + 2];
  }

  const starterViewpoints: CameraViewpoint[] = [
    {
      id: 'demo-cloud-1',
      name: 'Courtyard Entry',
      position: [0.4, 1.75, 6.8],
      quaternion: lookQuat([0.4, 1.75, 6.8], [0, 1.2, -1.5]),
      fov: 62,
      navMode: 'walk',
      durationSec: 3.0,
      dwellSec: 0.8,
      source: 'user',
    },
    {
      id: 'demo-cloud-2',
      name: 'Colonnade Walk',
      position: [-4.2, 1.7, 2.8],
      quaternion: lookQuat([-4.2, 1.7, 2.8], [2.5, 1.5, -4.0]),
      fov: 60,
      navMode: 'walk',
      durationSec: 3.0,
      dwellSec: 0.8,
      source: 'user',
    },
    {
      id: 'demo-cloud-3',
      name: 'Aerial Survey',
      position: [7.5, 6.2, 7.2],
      quaternion: lookQuat([7.5, 6.2, 7.2], [0, 0.5, 0]),
      fov: 58,
      navMode: 'fly',
      durationSec: 3.5,
      dwellSec: 0.8,
      source: 'user',
    },
  ];

  return {
    rootGroup: group,
    samplePoints: samplePoints.subarray(0, w),
    elementCount: count,
    elementLabel: 'points',
    defaultOrientation: { ...IDENTITY_ORIENTATION, floorY: 0 },
    starterViewpoints,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

/**
 * Demo 3: Procedural 3D Gaussian Splat Room rendered natively through @sparkjsdev/spark.
 */
async function buildAtelierSplatDemo(): Promise<BuiltDemoScene> {
  const rand = createSeededRandom(9012);
  const sampleCoords: number[] = [];
  let splatCount = 0;

  const splatMesh = new SplatMesh({
    raycastable: true,
    constructSplats: (splats: PackedSplats) => {
      const center = new THREE.Vector3();
      const scales = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const color = new THREE.Color();

      const add = (
        x: number,
        y: number,
        z: number,
        sx: number,
        sy: number,
        sz: number,
        opacity: number,
        r: number,
        g: number,
        b: number
      ) => {
        center.set(x, y, z);
        scales.set(sx, sy, sz);
        color.setRGB(
          THREE.MathUtils.clamp(r, 0, 1),
          THREE.MathUtils.clamp(g, 0, 1),
          THREE.MathUtils.clamp(b, 0, 1)
        );
        splats.pushSplat(center, scales, quat, opacity, color);
        if (splatCount % 2 === 0) {
          sampleCoords.push(x, y, z);
        }
        splatCount++;
      };

      // Warm studio floor splats (10m x 10m)
      for (let i = 0; i < 6500; i++) {
        const x = (rand() - 0.5) * 10;
        const z = (rand() - 0.5) * 10;
        const radial = Math.hypot(x, z);
        const shade = 0.24 + Math.max(0, 1 - radial / 6.5) * 0.22 + (rand() - 0.5) * 0.05;
        add(x, 0, z, 0.14, 0.025, 0.14, 0.92, shade * 1.05, shade, shade * 0.96);
      }

      // Curved gallery alcove backdrop wall
      for (let i = 0; i < 5500; i++) {
        const angle = (rand() - 0.5) * Math.PI * 1.15;
        const radius = 4.6 + (rand() - 0.5) * 0.08;
        const y = rand() * 3.6;
        const x = Math.sin(angle) * radius;
        const z = -Math.cos(angle) * radius;
        const grad = 0.65 + (y / 3.6) * 0.22;
        add(x, y, z, 0.15, 0.15, 0.07, 0.88, grad * 0.95, grad * 0.92, grad * 0.88);
      }

      // Central illuminated pedestal
      for (let i = 0; i < 2000; i++) {
        const a = rand() * Math.PI * 2;
        const h = rand() * 1.05;
        const r = h > 0.98 ? rand() * 0.85 : 0.85;
        add(Math.cos(a) * r, h, Math.sin(a) * r, 0.08, 0.08, 0.08, 0.95, 0.88, 0.86, 0.82);
      }

      // Iridescent organic twisted sculpture floating above pedestal
      for (let i = 0; i < 5200; i++) {
        const t = rand() * Math.PI * 2;
        const u = rand() * Math.PI * 2;
        const R = 0.68 + 0.18 * Math.cos(3 * t);
        const tube = 0.2 + 0.05 * Math.sin(2 * t);
        const x = (R + tube * Math.cos(u)) * Math.cos(t);
        const y = 1.95 + tube * Math.sin(u) + 0.22 * Math.sin(3 * t);
        const z = (R + tube * Math.cos(u)) * Math.sin(t);
        const hue = (t / (Math.PI * 2) + 0.55) % 1;
        color.setHSL(hue, 0.68, 0.58);
        add(x, y, z, 0.055, 0.055, 0.055, 0.94, color.r, color.g, color.b);
      }

      // Flanking warm architectural light sconces
      for (const sx of [-2.8, 2.8]) {
        for (let i = 0; i < 900; i++) {
          const a = rand() * Math.PI * 2;
          const h = rand() * 2.2;
          const r = 0.22 + 0.04 * Math.sin(h * 3);
          const glow = h > 1.5 ? 1.0 : 0.4;
          add(
            sx + Math.cos(a) * r,
            h,
            -2.4 + Math.sin(a) * r,
            0.07,
            0.09,
            0.07,
            0.9,
            0.95 * glow + 0.22,
            0.72 * glow + 0.2,
            0.35 * glow + 0.18
          );
        }
      }
    },
  });

  await splatMesh.initialized;

  const group = new THREE.Group();
  group.add(splatMesh);

  const starterViewpoints: CameraViewpoint[] = [
    {
      id: 'demo-splat-1',
      name: 'Alcove Overview',
      position: [0, 1.65, 4.1],
      quaternion: lookQuat([0, 1.65, 4.1], [0, 1.75, 0]),
      fov: 60,
      navMode: 'walk',
      durationSec: 2.8,
      dwellSec: 0.8,
      source: 'user',
    },
    {
      id: 'demo-splat-2',
      name: 'Sculpture Close-Up',
      position: [1.85, 1.85, 1.85],
      quaternion: lookQuat([1.85, 1.85, 1.85], [0, 1.85, 0]),
      fov: 55,
      navMode: 'walk',
      durationSec: 2.8,
      dwellSec: 0.8,
      source: 'user',
    },
    {
      id: 'demo-splat-3',
      name: 'West Sconce Angle',
      position: [-3.1, 1.65, 1.8],
      quaternion: lookQuat([-3.1, 1.65, 1.8], [0.4, 1.7, -0.5]),
      fov: 60,
      navMode: 'walk',
      durationSec: 3.0,
      dwellSec: 0.8,
      source: 'user',
    },
  ];

  return {
    rootGroup: group,
    samplePoints: new Float32Array(sampleCoords),
    elementCount: splatCount,
    elementLabel: 'splats',
    defaultOrientation: { ...IDENTITY_ORIENTATION, floorY: 0 },
    starterViewpoints,
    dispose: () => {
      splatMesh.dispose();
    },
  };
}

export function extractMeshStats(root: THREE.Object3D): {
  samplePoints: Float32Array;
  normals: Float32Array;
  areas: Float32Array;
  triCount: number;
} {
  root.updateWorldMatrix(true, true);
  const sampleCoords: number[] = [];
  const normCoords: number[] = [];
  const areaList: number[] = [];
  let triCount = 0;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    const index = geom.getIndex();
    const count = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
    triCount += count;

    const stride = Math.max(1, Math.floor(count / 2500));
    const mat = obj.matrixWorld;

    for (let t = 0; t < count; t += stride) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(mat);

      // Triangle centroid as spatial sample
      sampleCoords.push((vA.x + vB.x + vC.x) / 3, (vA.y + vB.y + vC.y) / 3, (vA.z + vB.z + vC.z) / 3);

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      n.crossVectors(e1, e2);
      const area = n.length() * 0.5;
      if (area > 1e-6) {
        n.normalize();
        normCoords.push(n.x, n.y, n.z);
        areaList.push(area);
      }
    }
  });

  return {
    samplePoints: new Float32Array(sampleCoords),
    normals: new Float32Array(normCoords),
    areas: new Float32Array(areaList),
    triCount,
  };
}

export async function buildDemoScene(demoId: DemoCaptureId): Promise<BuiltDemoScene> {
  switch (demoId) {
    case 'loft-mesh':
      return buildAtelierLoftDemo();
    case 'courtyard-cloud':
      return buildCourtyardCloudDemo();
    case 'atelier-splat':
      return buildAtelierSplatDemo();
  }
}
