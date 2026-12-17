import { describe, expect, it } from 'vitest';
import type { CameraViewpoint } from '../src/types/capture.ts';
import { IDENTITY_ORIENTATION } from '../src/types/capture.ts';
import {
  TourController,
  parseTourSidecar,
  serializeTourSidecar,
} from '../src/viewer/tour/TourController.ts';

const SAMPLE_VPS: CameraViewpoint[] = [
  {
    id: 'vp-1',
    name: 'Entrance',
    position: [0, 1.65, 5],
    quaternion: [0, 0, 0, 1],
    fov: 60,
    navMode: 'walk',
    durationSec: 2,
    dwellSec: 0,
  },
  {
    id: 'vp-2',
    name: 'Center',
    position: [0, 1.65, 0],
    quaternion: [0, 0.7071, 0, 0.7071],
    fov: 55,
    navMode: 'walk',
    durationSec: 2,
    dwellSec: 0,
  },
  {
    id: 'vp-3',
    name: 'Gallery East',
    position: [5, 2.2, 0],
    quaternion: [0, 1, 0, 0],
    fov: 65,
    navMode: 'fly',
    durationSec: 2,
    dwellSec: 0,
  },
];

describe('TourController & sidecar JSON round-trip', () => {
  it('interpolates smoothly along Catmull-Rom spline endpoints and midpoint', () => {
    const tour = new TourController(() => {});
    tour.setViewpoints(SAMPLE_VPS);
    tour.setLoop(false);

    const start = tour.evaluateSegment(0, 1, 0);
    expect(start.position.x).toBeCloseTo(0, 4);
    expect(start.position.z).toBeCloseTo(5, 4);
    expect(start.fov).toBeCloseTo(60, 4);

    const mid = tour.evaluateSegment(0, 1, 0.5);
    expect(mid.position.z).toBeGreaterThan(0);
    expect(mid.position.z).toBeLessThan(5);
    expect(mid.fov).toBeCloseTo(57.5, 3);
    expect(mid.quaternion.length()).toBeCloseTo(1, 5);

    const end = tour.evaluateSegment(0, 1, 1);
    expect(end.position.z).toBeCloseTo(0, 4);
    expect(end.fov).toBeCloseTo(55, 4);
  });

  it('advances segments and stops cleanly when loop is disabled', () => {
    let lastActive = 0;
    let playingState = false;
    const tour = new TourController(
      () => {},
      (playing, idx) => {
        playingState = playing;
        lastActive = idx;
      }
    );
    tour.setViewpoints(SAMPLE_VPS);
    tour.setLoop(false);
    tour.play();
    expect(playingState).toBe(true);

    // Step through 2 segments (2s each)
    for (let i = 0; i < 60; i++) {
      tour.update(0.1);
    }
    expect(playingState).toBe(false);
    expect(lastActive).toBe(2);
  });

  it('round-trips tour & orientation sidecar JSON cleanly', () => {
    const json = serializeTourSidecar('Atelier Loft', IDENTITY_ORIENTATION, SAMPLE_VPS);
    const parsed = parseTourSidecar(json);
    expect(parsed.version).toBe(1);
    expect(parsed.captureName).toBe('Atelier Loft');
    expect(parsed.viewpoints).toHaveLength(3);
    expect(parsed.viewpoints[2].name).toBe('Gallery East');
    expect(parsed.viewpoints[2].navMode).toBe('fly');
  });
});
