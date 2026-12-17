import * as THREE from 'three';
import type {
  CameraViewpoint,
  OrientationTransform,
  ScanWalkTourSidecar,
} from '../../types/capture.ts';

export interface TourPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  fov: number;
}

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export class TourController {
  private viewpoints: CameraViewpoint[] = [];
  private playing = false;
  private loop = true;
  private segmentIndex = 0;
  private segmentElapsed = 0;
  private dwelling = false;

  private readonly onPose: (pose: TourPose) => void;
  private readonly onStateChange?: (playing: boolean, activeIndex: number) => void;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly qA = new THREE.Quaternion();
  private readonly qB = new THREE.Quaternion();

  constructor(
    onPose: (pose: TourPose) => void,
    onStateChange?: (playing: boolean, activeIndex: number) => void
  ) {
    this.onPose = onPose;
    this.onStateChange = onStateChange;
  }

  public setViewpoints(viewpoints: CameraViewpoint[]): void {
    this.viewpoints = viewpoints;
    if (this.segmentIndex >= viewpoints.length) {
      this.segmentIndex = 0;
      this.segmentElapsed = 0;
    }
    if (viewpoints.length < 2 && this.playing) {
      this.pause();
    }
  }

  public setLoop(loop: boolean): void {
    this.loop = loop;
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public getActiveIndex(): number {
    return this.segmentIndex;
  }

  public play(): void {
    if (this.viewpoints.length < 2) return;
    this.playing = true;
    this.dwelling = false;
    this.segmentElapsed = 0;
    if (this.segmentIndex >= this.viewpoints.length - 1 && !this.loop) {
      this.segmentIndex = 0;
    }
    this.onStateChange?.(true, this.segmentIndex);
  }

  public pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.onStateChange?.(false, this.segmentIndex);
  }

  public update(dt: number): void {
    if (!this.playing || this.viewpoints.length < 2) return;
    const count = this.viewpoints.length;
    const cur = this.viewpoints[this.segmentIndex];
    const nextIdx = (this.segmentIndex + 1) % count;

    if (!this.loop && this.segmentIndex >= count - 1) {
      this.pause();
      return;
    }

    this.segmentElapsed += Math.min(dt, 0.1);

    if (this.dwelling) {
      const dwellDuration = Math.max(0, cur.dwellSec ?? 0.6);
      if (this.segmentElapsed >= dwellDuration) {
        this.dwelling = false;
        this.segmentElapsed = 0;
        if (!this.loop && this.segmentIndex >= count - 1) {
          this.pause();
          return;
        }
      } else {
        return;
      }
    }

    const duration = Math.max(0.4, cur.durationSec || 2.8);
    const rawT = Math.min(1, this.segmentElapsed / duration);
    const pose = this.evaluateSegment(this.segmentIndex, nextIdx, easeInOutCubic(rawT));
    this.onPose(pose);

    if (rawT >= 1) {
      this.segmentIndex = nextIdx;
      this.segmentElapsed = 0;
      this.dwelling = true;
      this.onStateChange?.(true, this.segmentIndex);
      if (!this.loop && this.segmentIndex >= count - 1) {
        this.pause();
      }
    }
  }

  /**
   * Evaluates a smooth Catmull-Rom position curve across neighboring viewpoints + SLERP rotation.
   */
  public evaluateSegment(fromIdx: number, toIdx: number, t: number): TourPose {
    const count = this.viewpoints.length;
    const clampedT = Math.max(0, Math.min(1, t));

    const prevIdx = this.loop
      ? (fromIdx - 1 + count) % count
      : Math.max(0, fromIdx - 1);
    const afterIdx = this.loop
      ? (toIdx + 1) % count
      : Math.min(count - 1, toIdx + 1);

    const p0 = new THREE.Vector3(...this.viewpoints[prevIdx].position);
    const p1 = new THREE.Vector3(...this.viewpoints[fromIdx].position);
    const p2 = new THREE.Vector3(...this.viewpoints[toIdx].position);
    const p3 = new THREE.Vector3(...this.viewpoints[afterIdx].position);

    // Centripetal-like Catmull-Rom interpolation between p1 and p2
    const t2 = clampedT * clampedT;
    const t3 = t2 * clampedT;

    const evalAxis = (v0: number, v1: number, v2: number, v3: number) =>
      0.5 *
      (2 * v1 +
        (-v0 + v2) * clampedT +
        (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
        (-v0 + 3 * v1 - 3 * v2 + v3) * t3);

    this.tmpPos.set(
      evalAxis(p0.x, p1.x, p2.x, p3.x),
      evalAxis(p0.y, p1.y, p2.y, p3.y),
      evalAxis(p0.z, p1.z, p2.z, p3.z)
    );

    const vpA = this.viewpoints[fromIdx];
    const vpB = this.viewpoints[toIdx];
    this.qA.set(...vpA.quaternion).normalize();
    this.qB.set(...vpB.quaternion).normalize();
    this.tmpQuat.copy(this.qA).slerp(this.qB, clampedT).normalize();

    const fov = THREE.MathUtils.lerp(vpA.fov, vpB.fov, clampedT);

    return {
      position: this.tmpPos.clone(),
      quaternion: this.tmpQuat.clone(),
      fov,
    };
  }
}

export function serializeTourSidecar(
  captureName: string,
  orientation: OrientationTransform,
  viewpoints: CameraViewpoint[]
): string {
  const payload: ScanWalkTourSidecar = {
    version: 1,
    captureName,
    exportedAt: new Date().toISOString(),
    orientation,
    // Strip heavy base64 thumbnails on export if desired? Keep compact JSON readable
    viewpoints: viewpoints.map(({ thumbnailDataUrl: _thumb, ...rest }) => rest),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseTourSidecar(jsonText: string): ScanWalkTourSidecar {
  const raw = JSON.parse(jsonText) as Partial<ScanWalkTourSidecar>;
  if (raw.version !== 1 || !Array.isArray(raw.viewpoints)) {
    throw new Error('Invalid ScanWalk tour JSON file.');
  }
  const viewpoints: CameraViewpoint[] = raw.viewpoints
    .filter(
      (vp): vp is CameraViewpoint =>
        Boolean(vp) &&
        Array.isArray(vp.position) &&
        vp.position.length === 3 &&
        Array.isArray(vp.quaternion) &&
        vp.quaternion.length === 4
    )
    .map((vp, idx) => ({
      id: vp.id || `imported-${idx + 1}`,
      name: vp.name || `Stop ${idx + 1}`,
      position: vp.position,
      quaternion: vp.quaternion,
      fov: Number.isFinite(vp.fov) ? vp.fov : 60,
      navMode: vp.navMode === 'fly' || vp.navMode === 'orbit' ? vp.navMode : 'walk',
      durationSec: Number.isFinite(vp.durationSec) ? vp.durationSec : 2.8,
      dwellSec: Number.isFinite(vp.dwellSec) ? vp.dwellSec : 0.8,
      source: vp.source ?? 'user',
    }));

  const orientation: OrientationTransform = raw.orientation &&
    Array.isArray(raw.orientation.quaternion) &&
    raw.orientation.quaternion.length === 4
    ? raw.orientation
    : {
        preset: 'y-up',
        quaternion: [0, 0, 0, 1],
        baseQuaternion: [0, 0, 0, 1],
        pitchDeg: 0,
        rollDeg: 0,
        yawDeg: 0,
        floorY: 0,
      };

  return {
    version: 1,
    captureName: raw.captureName ?? 'Imported Tour',
    exportedAt: raw.exportedAt ?? new Date().toISOString(),
    orientation,
    viewpoints,
  };
}
