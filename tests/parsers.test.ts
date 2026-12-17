import { describe, expect, it } from 'vitest';
import { groupScannedEntries } from '../src/library/folderScanner.ts';
import { parseCameraManifestJson } from '../src/loaders/cameraPoseImporter.ts';
import {
  parseUncompressedLasBuffer,
  parseXyzText,
} from '../src/loaders/pointCloudLoader.ts';

function buildSyntheticLas12Buffer(): ArrayBuffer {
  // Minimal valid ASPRS LAS 1.2 binary buffer with 3 points in PDRF 2 (26 bytes/point with RGB)
  const headerSize = 227;
  const recordLen = 26;
  const pointCount = 3;
  const buf = new ArrayBuffer(headerSize + recordLen * pointCount);
  const view = new DataView(buf);

  // "LASF"
  view.setUint8(0, 76);
  view.setUint8(1, 65);
  view.setUint8(2, 83);
  view.setUint8(3, 70);
  view.setUint8(24, 1); // version major
  view.setUint8(25, 2); // version minor
  view.setUint16(94, headerSize, true);
  view.setUint32(96, headerSize, true); // offset to point data
  view.setUint8(104, 2); // PDRF 2 (XYZ + RGB)
  view.setUint16(105, recordLen, true);
  view.setUint32(107, pointCount, true);

  // Scale factors = 0.01, large UTM-like offset
  view.setFloat64(131, 0.01, true);
  view.setFloat64(139, 0.01, true);
  view.setFloat64(147, 0.01, true);
  view.setFloat64(155, 540000, true);
  view.setFloat64(163, 4180000, true);
  view.setFloat64(171, 100, true);

  // Header bbox min/max
  view.setFloat64(179, 540002, true); // maxX
  view.setFloat64(187, 540000, true); // minX
  view.setFloat64(195, 4180002, true); // maxY
  view.setFloat64(203, 4180000, true); // minY
  view.setFloat64(211, 102, true); // maxZ
  view.setFloat64(219, 100, true); // minZ

  const pts = [
    [0, 0, 0, 65535, 0, 0],
    [100, 100, 100, 0, 65535, 0],
    [200, 200, 200, 0, 0, 65535],
  ];
  pts.forEach(([ix, iy, iz, r, g, b], idx) => {
    const off = headerSize + idx * recordLen;
    view.setInt32(off, ix, true);
    view.setInt32(off + 4, iy, true);
    view.setInt32(off + 8, iz, true);
    view.setUint16(off + 20, r, true);
    view.setUint16(off + 22, g, true);
    view.setUint16(off + 24, b, true);
  });

  return buf;
}

describe('Point cloud, folder scanner, and camera manifest parsers', () => {
  it('parses XYZ text with large coordinates centered in Float64 and normalizes 0-255 RGB', () => {
    const xyz = [
      '# synthetic utm point cloud',
      '500000.0, 4200000.0, 50.0, 255, 128, 0',
      '500002.0, 4200000.0, 52.0, 0, 255, 128',
      '500004.0, 4200004.0, 54.0, 64, 64, 255',
    ].join('\n');

    const parsed = parseXyzText(xyz);
    expect(parsed.pointCount).toBe(3);
    expect(parsed.hasRgb).toBe(true);
    expect(parsed.georefOffset[0]).toBeCloseTo(500002, 2);

    const pos = parsed.geometry.getAttribute('position');
    expect(pos.getX(0)).toBeCloseTo(-2, 3);
    expect(pos.getX(2)).toBeCloseTo(2, 3);

    const col = parsed.geometry.getAttribute('color');
    expect(col.getX(0)).toBeCloseTo(1.0, 2);
    expect(col.getY(0)).toBeCloseTo(128 / 255, 2);
  });

  it('decodes uncompressed ASPRS LAS 1.2 binary buffers with Float64 origin centering', () => {
    const buf = buildSyntheticLas12Buffer();
    const parsed = parseUncompressedLasBuffer(buf);
    expect(parsed.pointCount).toBe(3);
    expect(parsed.hasRgb).toBe(true);
    expect(parsed.georefOffset[0]).toBeCloseTo(540001, 2);

    const pos = parsed.geometry.getAttribute('position');
    expect(pos.getX(0)).toBeCloseTo(-1, 3);
    expect(pos.getX(1)).toBeCloseTo(0, 3);
    expect(pos.getX(2)).toBeCloseTo(1, 3);
  });

  it('groups sibling companion files (.obj + .mtl + textures) into a single CaptureItem', async () => {
    const mockFile = (name: string) => new File(['data'], name);
    const items = await groupScannedEntries([
      { relativePath: 'scans/kitchen/kitchen.obj', name: 'kitchen.obj', size: 5000, lastModified: 100, file: mockFile('kitchen.obj') },
      { relativePath: 'scans/kitchen/kitchen.mtl', name: 'kitchen.mtl', size: 200, lastModified: 100, file: mockFile('kitchen.mtl') },
      { relativePath: 'scans/kitchen/albedo.jpg', name: 'albedo.jpg', size: 12000, lastModified: 100, file: mockFile('albedo.jpg') },
      { relativePath: 'scans/patio/patio.spz', name: 'patio.spz', size: 8000, lastModified: 200, file: mockFile('patio.spz') },
      { relativePath: 'scans/.DS_Store', name: '.DS_Store', size: 12, lastModified: 50, file: mockFile('.DS_Store') },
    ]);

    expect(items).toHaveLength(2);
    const objItem = items.find((i) => i.format === 'obj');
    expect(objItem).toBeDefined();
    expect(objItem!.companionCount).toBe(2);
    expect(objItem!.companionFiles?.has('kitchen.mtl')).toBe(true);
    expect(objItem!.companionFiles?.has('albedo.jpg')).toBe(true);
  });

  it('parses Nerfstudio transforms.json and subsamples to maxStops', () => {
    const frames = Array.from({ length: 30 }, (_, i) => ({
      file_path: `images/frame_${i}.jpg`,
      transform_matrix: [
        [1, 0, 0, i * 0.5],
        [0, 1, 0, 1.6],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
      ],
    }));

    const vps = parseCameraManifestJson(
      JSON.stringify({ camera_angle_x: 1.1, frames }),
      8
    );
    expect(vps).toHaveLength(8);
    expect(vps[0].position[0]).toBeCloseTo(0, 3);
    expect(vps[7].position[0]).toBeCloseTo(14.5, 3);
  });
});
