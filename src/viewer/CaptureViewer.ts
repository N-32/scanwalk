import * as THREE from 'three';
import { SparkRenderer } from '@sparkjsdev/spark';
import type {
  BackdropTheme,
  CameraTelemetry,
  CameraViewpoint,
  CaptureItem,
  NavMode,
  OrientationPreset,
  OrientationTransform,
  ViewerSettings,
} from '../types/capture.ts';
import { IDENTITY_ORIENTATION } from '../types/capture.ts';
import { loadCaptureItem, type LoadedCapture } from '../loaders/captureLoader.ts';
import { NavigationController } from './navigation/NavigationController.ts';
import {
  autoLevelFromMeshNormals,
  autoLevelFromPointsRansac,
  composeOrientation,
  computeRobustBounds,
  getPresetQuaternion,
  levelFromThreeFloorPoints,
  rotateOrientationByStep,
} from './orientation/OrientationSolver.ts';
import { TourController } from './tour/TourController.ts';
import { MinimapRenderer, type MinimapSnapshot } from './minimap/MinimapRenderer.ts';

export interface CaptureViewerCallbacks {
  onTelemetry?: (telemetry: CameraTelemetry) => void;
  onOrientationChange?: (orientation: OrientationTransform) => void;
  onMinimapReady?: (snapshot: MinimapSnapshot) => void;
  onFloorPickProgress?: (pickedCount: number) => void;
  onTourStateChange?: (isPlaying: boolean, activeIndex: number) => void;
}

const BACKDROP_COLORS: Record<BackdropTheme, number> = {
  obsidian: 0x0b0d11,
  slate: 0x1e2530,
  daylight: 0xdce4ee,
};

export class CaptureViewer {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sparkRenderer: SparkRenderer;
  private readonly nav: NavigationController;
  private readonly tour: TourController;
  private readonly minimap: MinimapRenderer;
  private readonly callbacks: CaptureViewerCallbacks;

  private readonly capturePivot = new THREE.Group();
  private readonly floorGrid: THREE.GridHelper;
  private readonly levelingGrid: THREE.GridHelper;
  private readonly teleportReticle: THREE.Group;
  private readonly pickMarkersGroup = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private loaded: LoadedCapture | null = null;
  private orientation: OrientationTransform = { ...IDENTITY_ORIENTATION };
  private floorPickPoints: THREE.Vector3[] = [];
  private isLevelingOpen = false;
  private showFloorGrid = true;

  private rafId = 0;
  private lastTime = performance.now();
  private lastTelemetryEmit = 0;
  private resizeObserver: ResizeObserver;
  private needsRender = true;
  private sparkAttached = false;
  private readonly lastCamPos = new THREE.Vector3(NaN, NaN, NaN);
  private readonly lastCamQuat = new THREE.Quaternion(NaN, NaN, NaN, NaN);
  private lastCamFov = NaN;

  constructor(container: HTMLElement, callbacks: CaptureViewerCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKDROP_COLORS.obsidian);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.05, 500);
    this.camera.position.set(0, 1.65, 5);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    // Spark Gaussian Splat renderer — attached dynamically when viewing splat captures
    this.sparkRenderer = new SparkRenderer({
      renderer: this.renderer,
      maxStdDev: Math.sqrt(5),
      onDirty: () => this.markDirty(),
    });

    // Balanced studio lighting for meshes (does not affect unlit splats/points)
    const hemi = new THREE.HemisphereLight(0xf3f6fc, 0x262c38, 1.35);
    hemi.position.set(0, 20, 0);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7eb, 1.35);
    keyLight.position.set(9, 16, 10);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x9ec5fe, 0.55);
    fillLight.position.set(-10, 8, -9);
    this.scene.add(fillLight);

    // Subtle spatial reference floor grid
    this.floorGrid = new THREE.GridHelper(40, 40, 0x38bdf8, 0x242b38);
    (this.floorGrid.material as THREE.Material).transparent = true;
    (this.floorGrid.material as THREE.Material).opacity = 0.28;
    this.scene.add(this.floorGrid);

    // Brighter precision horizon grid shown while leveling panel is active
    this.levelingGrid = new THREE.GridHelper(32, 64, 0xf59e0b, 0x38bdf8);
    (this.levelingGrid.material as THREE.Material).transparent = true;
    (this.levelingGrid.material as THREE.Material).opacity = 0.48;
    this.levelingGrid.visible = false;
    this.scene.add(this.levelingGrid);

    // Click-to-teleport hover floor ring
    this.teleportReticle = this.createTeleportReticle();
    this.teleportReticle.visible = false;
    this.scene.add(this.teleportReticle);

    this.scene.add(this.pickMarkersGroup);
    this.scene.add(this.capturePivot);

    this.raycaster.params.Points = { threshold: 0.12 };

    this.minimap = new MinimapRenderer();
    this.tour = new TourController((pose) => {
      this.nav.setPose(pose.position, pose.quaternion, pose.fov);
      this.markDirty();
    }, (playing, idx) => {
      this.callbacks.onTourStateChange?.(playing, idx);
      this.markDirty();
    });

    this.nav = new NavigationController(this.camera, this.renderer.domElement, {
      onTeleportHover: (point) => {
        if (point) {
          this.teleportReticle.position.set(point.x, point.y + 0.025, point.z);
          this.teleportReticle.visible = true;
          this.markDirty();
        } else if (this.teleportReticle.visible) {
          this.teleportReticle.visible = false;
          this.markDirty();
        }
      },
      onUserInteraction: () => {
        if (this.tour.isPlaying()) {
          this.tour.pause();
        }
        this.markDirty();
      },
      onFloorPointPicked: (point) => {
        this.handleFloorPointPicked(point);
      },
      raycastScene: (ndc) => this.raycastLoadedCapture(ndc),
      raycastFloorBelow: (pos) => this.raycastDownwardFloor(pos),
      intersectFloorPlane: (ndc, floorY) => this.intersectVirtualFloor(ndc, floorY),
    });

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.animate();
  }

  private markDirty(): void {
    this.needsRender = true;
  }

  private createTeleportReticle(): THREE.Group {
    const g = new THREE.Group();
    const outer = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.31, 32),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      })
    );
    outer.rotation.x = -Math.PI / 2;
    const inner = new THREE.Mesh(
      new THREE.CircleGeometry(0.08, 20),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      })
    );
    inner.rotation.x = -Math.PI / 2;
    g.add(outer, inner);
    return g;
  }

  private raycastLoadedCapture(ndc: THREE.Vector2): THREE.Vector3 | null {
    if (!this.loaded) return null;
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.capturePivot, true);
    if (hits.length > 0 && Number.isFinite(hits[0].distance)) {
      return hits[0].point.clone();
    }
    return null;
  }

  private raycastDownwardFloor(position: THREE.Vector3): number | null {
    if (!this.loaded || this.loaded.kind !== 'mesh') return null;
    const origin = new THREE.Vector3(position.x, position.y, position.z);
    this.raycaster.set(origin, new THREE.Vector3(0, -1, 0));
    this.raycaster.near = 0.05;
    this.raycaster.far = 4.0;
    const hits = this.raycaster.intersectObject(this.capturePivot, true);
    this.raycaster.near = 0;
    this.raycaster.far = Infinity;
    if (hits.length > 0) {
      return hits[0].point.y;
    }
    return null;
  }

  private intersectVirtualFloor(ndc: THREE.Vector2, floorY: number): THREE.Vector3 | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    this.floorPlane.set(new THREE.Vector3(0, 1, 0), -floorY);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.floorPlane, hit)) {
      return hit;
    }
    return null;
  }

  public async loadCapture(
    item: CaptureItem,
    savedOrientation?: OrientationTransform,
    settings?: ViewerSettings,
    onStatus?: (msg: string) => void
  ): Promise<LoadedCapture> {
    this.tour.pause();
    this.cancelFloorPicking();
    this.clearCurrentCapture();

    const loaded = await loadCaptureItem(item, settings?.pointSize ?? 2.6, onStatus);
    this.loaded = loaded;
    this.capturePivot.add(loaded.rootGroup);

    const hasSplats = loaded.splatMeshes.length > 0;
    if (hasSplats && !this.sparkAttached) {
      this.scene.add(this.sparkRenderer);
      this.sparkAttached = true;
    } else if (!hasSplats && this.sparkAttached) {
      this.scene.remove(this.sparkRenderer);
      this.sparkAttached = false;
    }

    // Apply saved orientation or format-aware default
    const initialOri = savedOrientation ?? loaded.defaultOrientation;
    this.applyOrientationInternal(initialOri, false);

    // Auto-detect sensible initial floorY from robust bounds if not restored from saved meta
    const q = new THREE.Quaternion(...this.orientation.quaternion);
    const bounds = computeRobustBounds(loaded.samplePoints, q);
    if (!savedOrientation) {
      const detectedFloorY = Number(bounds.min.y.toFixed(3));
      this.orientation = { ...this.orientation, floorY: detectedFloorY };
      this.floorGrid.position.y = detectedFloorY;
      this.levelingGrid.position.y = detectedFloorY;
      this.callbacks.onOrientationChange?.({ ...this.orientation });
    }

    this.nav.frameBounds(bounds, this.orientation.floorY);

    // If demo has a first starter viewpoint, land directly on it for an immediate great composition
    if (loaded.starterViewpoints && loaded.starterViewpoints.length > 0 && !savedOrientation) {
      const first = loaded.starterViewpoints[0];
      this.nav.setPose(
        new THREE.Vector3(...first.position),
        new THREE.Quaternion(...first.quaternion),
        first.fov
      );
    }

    this.rebuildMinimap();
    this.markDirty();
    return loaded;
  }

  private clearCurrentCapture(): void {
    if (this.loaded) {
      this.capturePivot.remove(this.loaded.rootGroup);
      this.loaded.dispose();
      this.loaded = null;
    }
    if (this.sparkAttached) {
      this.scene.remove(this.sparkRenderer);
      this.sparkAttached = false;
    }
    this.capturePivot.quaternion.identity();
    this.capturePivot.position.set(0, 0, 0);
    this.markDirty();
  }

  public applySettings(settings: ViewerSettings): void {
    this.scene.background = new THREE.Color(BACKDROP_COLORS[settings.backdrop]);
    this.showFloorGrid = settings.showFloorGrid;
    this.floorGrid.visible = settings.showFloorGrid;
    this.nav.setMoveSpeed(settings.moveSpeed);
    this.nav.setEyeHeight(settings.eyeHeight);
    this.nav.setFloorLock(settings.floorLock);

    if (this.loaded) {
      for (const mat of this.loaded.pointMaterials) {
        mat.size = Math.max(0.012, settings.pointSize * 0.022);
        mat.needsUpdate = true;
      }
    }
    this.markDirty();
  }

  public setNavMode(mode: NavMode): void {
    this.nav.setMode(mode);
  }

  public getNavMode(): NavMode {
    return this.nav.getMode();
  }

  public setTouchStick(moveX: number, moveY: number): void {
    this.nav.setTouchStick(moveX, moveY);
  }

  public setTouchVertical(v: number): void {
    this.nav.setTouchVertical(v);
  }

  public applyTouchLook(dx: number, dy: number): void {
    this.nav.applyTouchLook(dx, dy);
  }

  public togglePointerLock(): void {
    if (this.nav.isPointerLocked()) {
      this.nav.exitPointerLock();
    } else {
      this.nav.requestPointerLock();
    }
  }

  public setLevelingPanelOpen(open: boolean): void {
    this.isLevelingOpen = open;
    this.levelingGrid.visible = open;
    if (!open) {
      this.cancelFloorPicking();
    }
    this.markDirty();
  }

  public getOrientation(): OrientationTransform {
    return { ...this.orientation };
  }

  public setOrientationPreset(preset: OrientationPreset): OrientationTransform {
    const q = getPresetQuaternion(preset);
    const next: OrientationTransform = {
      preset,
      quaternion: [q.x, q.y, q.z, q.w],
      baseQuaternion: [q.x, q.y, q.z, q.w],
      pitchDeg: 0,
      rollDeg: 0,
      yawDeg: 0,
      floorY: this.orientation.floorY,
    };
    if (this.loaded) {
      const bounds = computeRobustBounds(this.loaded.samplePoints, q);
      next.floorY = Number(bounds.min.y.toFixed(3));
    }
    this.applyOrientationInternal(next, true);
    return next;
  }

  public rotateStep(axis: 'x' | 'y' | 'z', angleDeg: number): OrientationTransform {
    const next = rotateOrientationByStep(this.orientation, axis, angleDeg);
    if (this.loaded) {
      const q = new THREE.Quaternion(...next.quaternion);
      const bounds = computeRobustBounds(this.loaded.samplePoints, q);
      next.floorY = Number(bounds.min.y.toFixed(3));
    }
    this.applyOrientationInternal(next, true);
    return next;
  }

  public setFineOrientation(
    pitchDeg: number,
    rollDeg: number,
    yawDeg: number,
    floorY: number
  ): OrientationTransform {
    const quat = composeOrientation(this.orientation.baseQuaternion, pitchDeg, rollDeg, yawDeg);
    const next: OrientationTransform = {
      ...this.orientation,
      quaternion: quat,
      pitchDeg,
      rollDeg,
      yawDeg,
      floorY,
    };
    this.applyOrientationInternal(next, true);
    return next;
  }

  public runAutoLevel(): OrientationTransform {
    if (!this.loaded) return this.orientation;
    let next: OrientationTransform;
    if (this.loaded.meshNormals && this.loaded.meshNormals.areas.length > 8) {
      next = autoLevelFromMeshNormals(
        this.loaded.meshNormals.normals,
        this.loaded.meshNormals.areas,
        this.loaded.samplePoints,
        this.orientation
      );
    } else {
      next = autoLevelFromPointsRansac(this.loaded.samplePoints, this.orientation);
    }
    this.applyOrientationInternal(next, true);
    return next;
  }

  public resetOrientation(): OrientationTransform {
    const base = this.loaded?.defaultOrientation ?? { ...IDENTITY_ORIENTATION };
    const q = new THREE.Quaternion(...base.quaternion);
    const floorY = this.loaded
      ? Number(computeRobustBounds(this.loaded.samplePoints, q).min.y.toFixed(3))
      : 0;
    const next: OrientationTransform = { ...base, floorY };
    this.applyOrientationInternal(next, true);
    return next;
  }

  public startFloorPicking(): void {
    this.cancelFloorPicking();
    this.nav.setPickMode(true);
    this.callbacks.onFloorPickProgress?.(0);
  }

  public cancelFloorPicking(): void {
    this.floorPickPoints = [];
    this.nav.setPickMode(false);
    while (this.pickMarkersGroup.children.length > 0) {
      const child = this.pickMarkersGroup.children[0];
      this.pickMarkersGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    this.callbacks.onFloorPickProgress?.(-1);
  }

  private handleFloorPointPicked(point: THREE.Vector3): void {
    this.floorPickPoints.push(point.clone());
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b })
    );
    marker.position.copy(point);
    this.pickMarkersGroup.add(marker);

    this.callbacks.onFloorPickProgress?.(this.floorPickPoints.length);

    if (this.floorPickPoints.length >= 3) {
      const [p1, p2, p3] = this.floorPickPoints;
      const result = levelFromThreeFloorPoints(
        p1,
        p2,
        p3,
        this.camera.position,
        this.orientation
      );
      this.cancelFloorPicking();
      if (result) {
        this.applyOrientationInternal(result, true);
      }
    }
  }

  private applyOrientationInternal(next: OrientationTransform, notify: boolean): void {
    this.orientation = { ...next };
    this.capturePivot.quaternion.set(
      next.quaternion[0],
      next.quaternion[1],
      next.quaternion[2],
      next.quaternion[3]
    );
    this.capturePivot.updateMatrixWorld(true);
    this.floorGrid.position.y = next.floorY;
    this.levelingGrid.position.y = next.floorY;
    this.floorGrid.visible = this.showFloorGrid;
    this.levelingGrid.visible = this.isLevelingOpen;
    this.nav.setFloorY(next.floorY);
    this.rebuildMinimap();
    this.markDirty();
    if (notify) {
      this.callbacks.onOrientationChange?.({ ...this.orientation });
    }
  }

  public rebuildMinimap(): void {
    if (!this.loaded) return;
    const q = new THREE.Quaternion(...this.orientation.quaternion);
    const snapshot = this.minimap.generate(this.loaded.samplePoints, q);
    this.callbacks.onMinimapReady?.(snapshot);
  }

  public teleportToXZ(x: number, z: number): void {
    this.nav.teleportToXZ(x, z, false);
    this.markDirty();
  }

  public recenterView(): void {
    if (!this.loaded) return;
    const q = new THREE.Quaternion(...this.orientation.quaternion);
    const bounds = computeRobustBounds(this.loaded.samplePoints, q);
    this.nav.frameBounds(bounds, this.orientation.floorY);
    this.markDirty();
  }

  // --- Viewpoints & Guided Tour ---

  public setTourViewpoints(viewpoints: CameraViewpoint[]): void {
    this.tour.setViewpoints(viewpoints);
  }

  public setTourLoop(loop: boolean): void {
    this.tour.setLoop(loop);
  }

  public playTour(): void {
    this.tour.play();
    this.markDirty();
  }

  public pauseTour(): void {
    this.tour.pause();
  }

  public toggleTourPlayback(): void {
    if (this.tour.isPlaying()) {
      this.tour.pause();
    } else {
      this.tour.play();
      this.markDirty();
    }
  }

  public jumpToViewpoint(vp: CameraViewpoint): void {
    this.tour.pause();
    this.nav.setMode(vp.navMode);
    this.nav.setPose(
      new THREE.Vector3(...vp.position),
      new THREE.Quaternion(...vp.quaternion),
      vp.fov
    );
    this.markDirty();
  }

  public captureCurrentViewpoint(name: string): CameraViewpoint {
    return {
      id: `vp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      position: [
        Number(this.camera.position.x.toFixed(3)),
        Number(this.camera.position.y.toFixed(3)),
        Number(this.camera.position.z.toFixed(3)),
      ],
      quaternion: [
        Number(this.camera.quaternion.x.toFixed(5)),
        Number(this.camera.quaternion.y.toFixed(5)),
        Number(this.camera.quaternion.z.toFixed(5)),
        Number(this.camera.quaternion.w.toFixed(5)),
      ],
      fov: Math.round(this.camera.fov),
      navMode: this.nav.getMode(),
      durationSec: 2.8,
      dwellSec: 0.8,
      thumbnailDataUrl: this.captureThumbnail(220, 132),
      source: 'user',
    };
  }

  public captureThumbnail(width = 320, height = 192): string | undefined {
    try {
      this.renderer.render(this.scene, this.camera);
      const src = this.renderer.domElement;
      const out = document.createElement('canvas');
      out.width = width;
      out.height = height;
      const ctx = out.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(src, 0, 0, width, height);
      return out.toDataURL('image/webp', 0.82);
    } catch {
      return undefined;
    }
  }

  private handleResize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.markDirty();
  }

  private hasCameraChanged(): boolean {
    return (
      this.camera.position.distanceToSquared(this.lastCamPos) > 1e-8 ||
      Math.abs(this.camera.quaternion.dot(this.lastCamQuat)) < 1 - 1e-7 ||
      Math.abs(this.camera.fov - this.lastCamFov) > 1e-3 ||
      Number.isNaN(this.lastCamFov)
    );
  }

  private readonly animate = () => {
    this.rafId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    if (this.tour.isPlaying()) {
      this.tour.update(dt);
    } else {
      this.nav.update(dt);
    }

    const camChanged = this.hasCameraChanged();
    if (this.needsRender || camChanged) {
      this.needsRender = false;
      this.lastCamPos.copy(this.camera.position);
      this.lastCamQuat.copy(this.camera.quaternion);
      this.lastCamFov = this.camera.fov;
      this.renderer.render(this.scene, this.camera);

      if (now - this.lastTelemetryEmit >= 50) {
        this.lastTelemetryEmit = now;
        this.callbacks.onTelemetry?.(this.nav.getTelemetry());
      }
    }
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.tour.pause();
    this.nav.dispose();
    this.clearCurrentCapture();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
