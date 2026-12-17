import * as THREE from 'three';
import type { CameraTelemetry, NavMode } from '../../types/capture.ts';

export interface NavigationCallbacks {
  onTeleportHover: (point: THREE.Vector3 | null) => void;
  onUserInteraction: () => void;
  onFloorPointPicked?: (point: THREE.Vector3) => void;
  raycastScene: (ndc: THREE.Vector2) => THREE.Vector3 | null;
  raycastFloorBelow: (position: THREE.Vector3) => number | null;
  intersectFloorPlane: (ndc: THREE.Vector2, floorY: number) => THREE.Vector3 | null;
}

interface TeleportTween {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  elapsed: number;
  duration: number;
}

const PITCH_LIMIT = Math.PI * 0.485;

export class NavigationController {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;
  private readonly callbacks: NavigationCallbacks;

  private mode: NavMode = 'walk';
  private floorY = 0;
  private eyeHeight = 1.65;
  private floorLock = true;
  private moveSpeed = 3.2;
  private pickMode = false;

  // Euler angles in YXZ order for FPS Walk/Fly
  private yaw = 0;
  private pitch = 0;

  // Orbit state
  private orbitTarget = new THREE.Vector3(0, 1, 0);
  private orbitDistance = 6;
  private orbitTheta = 0.5;
  private orbitPhi = 1.2;

  // Input state
  private readonly keys = new Set<string>();
  private isPointerDown = false;
  private pointerButton = 0;
  private pointerDownPos = new THREE.Vector2();
  private lastPointerPos = new THREE.Vector2();
  private pointerMoved = 0;
  private pointerLocked = false;

  // Touch virtual joystick inputs
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchVertical = 0;

  // Smooth teleport transition
  private teleportTween: TeleportTween | null = null;

  // Multi-touch pinch state
  private readonly activePointers = new Map<number, THREE.Vector2>();
  private lastPinchDist = 0;

  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpMove = new THREE.Vector3();
  private readonly tmpNdc = new THREE.Vector2();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    callbacks: NavigationCallbacks
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.callbacks = callbacks;
    this.syncAnglesFromCamera();
    this.bindEvents();
  }

  public getMode(): NavMode {
    return this.mode;
  }

  public setMode(mode: NavMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.teleportTween = null;

    if (mode === 'orbit') {
      this.exitPointerLock();
      this.callbacks.onTeleportHover(null);
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      this.orbitDistance = Math.max(1.5, Math.min(14, this.orbitDistance));
      this.orbitTarget.copy(this.camera.position).addScaledVector(forward, this.orbitDistance);
      this.syncOrbitFromCamera();
    } else {
      this.syncAnglesFromCamera();
      if (mode === 'walk' && this.floorLock) {
        this.camera.position.y = this.floorY + this.eyeHeight;
      }
    }
  }

  public setFloorY(floorY: number): void {
    this.floorY = floorY;
    if (this.mode === 'walk' && this.floorLock) {
      this.camera.position.y = this.floorY + this.eyeHeight;
    }
  }

  public setEyeHeight(eyeHeight: number): void {
    this.eyeHeight = eyeHeight;
    if (this.mode === 'walk' && this.floorLock) {
      this.camera.position.y = this.floorY + this.eyeHeight;
    }
  }

  public setFloorLock(locked: boolean): void {
    this.floorLock = locked;
    if (this.mode === 'walk' && locked) {
      this.camera.position.y = this.floorY + this.eyeHeight;
    }
  }

  public setMoveSpeed(speed: number): void {
    this.moveSpeed = THREE.MathUtils.clamp(speed, 0.3, 25);
  }

  public setPickMode(enabled: boolean): void {
    this.pickMode = enabled;
    if (enabled) {
      this.exitPointerLock();
      this.callbacks.onTeleportHover(null);
    }
  }

  public setTouchStick(moveX: number, moveY: number): void {
    this.touchMoveX = moveX;
    this.touchMoveY = moveY;
    if (Math.abs(moveX) > 0.05 || Math.abs(moveY) > 0.05) {
      this.teleportTween = null;
      this.callbacks.onUserInteraction();
    }
  }

  public setTouchVertical(vertical: number): void {
    this.touchVertical = vertical;
  }

  public applyTouchLook(deltaX: number, deltaY: number): void {
    this.callbacks.onUserInteraction();
    if (this.mode === 'orbit') {
      this.orbitTheta -= deltaX * 0.0055;
      this.orbitPhi = THREE.MathUtils.clamp(this.orbitPhi - deltaY * 0.0055, 0.08, Math.PI - 0.08);
      this.applyOrbitToCamera();
    } else {
      this.yaw -= deltaX * 0.0042;
      this.pitch = THREE.MathUtils.clamp(this.pitch - deltaY * 0.0042, -PITCH_LIMIT, PITCH_LIMIT);
      this.applyAnglesToCamera();
    }
  }

  public requestPointerLock(): void {
    if (this.mode === 'orbit' || this.pickMode) return;
    if (typeof this.domElement.requestPointerLock === 'function') {
      this.domElement.requestPointerLock();
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement === this.domElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public setPose(
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    fov?: number
  ): void {
    this.teleportTween = null;
    this.camera.position.copy(position);
    this.camera.quaternion.copy(quaternion).normalize();
    if (fov && Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.syncAnglesFromCamera();
    this.syncOrbitFromCamera();
  }

  public frameBounds(box: THREE.Box3, floorY: number): void {
    this.floorY = floorY;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const maxHoriz = Math.max(size.x, size.z, 3);
    const radius = Math.max(size.length() * 0.5, 2.5);

    this.orbitTarget.set(center.x, floorY + Math.min(size.y * 0.4, 1.5), center.z);
    this.orbitDistance = Math.min(Math.max(radius * 1.1, 3.2), 30);

    // Place camera inside/near edge looking across center at human eye height
    const camZ = center.z + Math.min(maxHoriz * 0.42, 7.5);
    const camY = floorY + this.eyeHeight;
    this.camera.position.set(center.x, camY, camZ);
    this.camera.lookAt(center.x, floorY + Math.min(size.y * 0.38, 1.5), center.z);
    this.syncAnglesFromCamera();
    this.syncOrbitFromCamera();
  }

  public teleportToXZ(x: number, z: number, instant = false): void {
    this.callbacks.onUserInteraction();
    const targetY =
      this.mode === 'walk' && this.floorLock
        ? this.floorY + this.eyeHeight
        : this.camera.position.y;
    const endPos = new THREE.Vector3(x, targetY, z);

    if (this.mode === 'orbit') {
      const offset = this.camera.position.clone().sub(this.orbitTarget);
      this.orbitTarget.set(x, this.floorY + 1.0, z);
      this.camera.position.copy(this.orbitTarget).add(offset);
      return;
    }

    if (instant) {
      this.teleportTween = null;
      this.camera.position.copy(endPos);
      return;
    }

    this.teleportTween = {
      startPos: this.camera.position.clone(),
      endPos,
      elapsed: 0,
      duration: 0.42,
    };
  }

  public getTelemetry(): CameraTelemetry {
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const yawRad = Math.atan2(-forward.x, -forward.z);
    const pitchRad = Math.asin(THREE.MathUtils.clamp(forward.y, -1, 1));
    return {
      position: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      yawRad,
      pitchRad,
      fovDeg: this.camera.fov,
      speed: this.moveSpeed,
      navMode: this.mode,
    };
  }

  public update(dt: number): void {
    const clampedDt = Math.min(dt, 0.1);

    // Smooth click-to-teleport animation
    if (this.teleportTween) {
      this.teleportTween.elapsed += clampedDt;
      const rawT = Math.min(1, this.teleportTween.elapsed / this.teleportTween.duration);
      // Cubic ease-in-out
      const t = rawT < 0.5 ? 4 * rawT * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 3) / 2;
      this.camera.position.lerpVectors(
        this.teleportTween.startPos,
        this.teleportTween.endPos,
        t
      );
      if (rawT >= 1) {
        this.teleportTween = null;
      }
      return;
    }

    if (this.mode === 'orbit') {
      return;
    }

    // Gather keyboard + touch stick movement vector
    let forwardInput = -this.touchMoveY;
    let rightInput = this.touchMoveX;
    let upInput = this.touchVertical;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forwardInput += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forwardInput -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rightInput += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rightInput -= 1;
    if (this.keys.has('KeyE') || this.keys.has('Space')) upInput += 1;
    if (this.keys.has('KeyQ') || this.keys.has('KeyC')) upInput -= 1;

    const hasInput =
      Math.abs(forwardInput) > 0.001 ||
      Math.abs(rightInput) > 0.001 ||
      Math.abs(upInput) > 0.001;

    if (!hasInput) return;

    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 2.4 : 1.0;
    const speed = this.moveSpeed * sprint;

    if (this.mode === 'walk') {
      this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
      this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).normalize();
      this.tmpMove
        .set(0, 0, 0)
        .addScaledVector(this.tmpForward, forwardInput)
        .addScaledVector(this.tmpRight, rightInput);
      if (this.tmpMove.lengthSq() > 1) this.tmpMove.normalize();
      this.camera.position.addScaledVector(this.tmpMove, speed * clampedDt);

      if (Math.abs(upInput) > 0.001) {
        if (this.floorLock) {
          this.eyeHeight = THREE.MathUtils.clamp(
            this.eyeHeight + upInput * 1.4 * clampedDt,
            0.35,
            4.5
          );
        } else {
          this.camera.position.y += upInput * speed * clampedDt;
        }
      }

      if (this.floorLock) {
        const hitFloor = this.callbacks.raycastFloorBelow(this.camera.position);
        const targetFloor =
          hitFloor !== null && Math.abs(hitFloor - this.floorY) <= 1.2 ? hitFloor : this.floorY;
        const desiredY = targetFloor + this.eyeHeight;
        this.camera.position.y = THREE.MathUtils.lerp(
          this.camera.position.y,
          desiredY,
          Math.min(1, clampedDt * 12)
        );
      }
    } else {
      // 6-DOF Fly mode
      this.tmpForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.tmpRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
      this.tmpMove
        .set(0, 0, 0)
        .addScaledVector(this.tmpForward, forwardInput)
        .addScaledVector(this.tmpRight, rightInput);
      this.tmpMove.y += upInput;
      if (this.tmpMove.lengthSq() > 1) this.tmpMove.normalize();
      this.camera.position.addScaledVector(this.tmpMove, speed * clampedDt);
    }
  }

  private syncAnglesFromCamera(): void {
    this.tmpEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.yaw = this.tmpEuler.y;
    this.pitch = THREE.MathUtils.clamp(this.tmpEuler.x, -PITCH_LIMIT, PITCH_LIMIT);
  }

  private applyAnglesToCamera(): void {
    this.tmpEuler.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.tmpEuler);
  }

  private syncOrbitFromCamera(): void {
    const offset = this.camera.position.clone().sub(this.orbitTarget);
    const dist = offset.length();
    if (dist > 0.05) {
      this.orbitDistance = dist;
      this.orbitTheta = Math.atan2(offset.x, offset.z);
      this.orbitPhi = Math.acos(THREE.MathUtils.clamp(offset.y / dist, -1, 1));
    }
  }

  private applyOrbitToCamera(): void {
    const sinPhi = Math.sin(this.orbitPhi);
    this.camera.position.set(
      this.orbitTarget.x + this.orbitDistance * sinPhi * Math.sin(this.orbitTheta),
      this.orbitTarget.y + this.orbitDistance * Math.cos(this.orbitPhi),
      this.orbitTarget.z + this.orbitDistance * sinPhi * Math.cos(this.orbitTheta)
    );
    this.camera.lookAt(this.orbitTarget);
    this.syncAnglesFromCamera();
  }

  private getNdc(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.domElement.getBoundingClientRect();
    this.tmpNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    return this.tmpNdc;
  }

  private resolveSurfaceHit(ndc: THREE.Vector2): THREE.Vector3 | null {
    const hit = this.callbacks.raycastScene(ndc);
    if (hit) return hit;
    return this.callbacks.intersectFloorPlane(ndc, this.floorY);
  }

  private readonly handleKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    this.keys.add(e.code);
    if (
      ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
        e.code
      )
    ) {
      this.teleportTween = null;
      this.callbacks.onUserInteraction();
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly handlePointerDown = (e: PointerEvent) => {
    this.activePointers.set(e.pointerId, new THREE.Vector2(e.clientX, e.clientY));
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = pts[0].distanceTo(pts[1]);
      return;
    }

    this.isPointerDown = true;
    this.pointerButton = e.button;
    this.pointerDownPos.set(e.clientX, e.clientY);
    this.lastPointerPos.set(e.clientX, e.clientY);
    this.pointerMoved = 0;
    this.domElement.setPointerCapture?.(e.pointerId);
  };

  private readonly handlePointerMove = (e: PointerEvent) => {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, new THREE.Vector2(e.clientX, e.clientY));
    }

    // Pinch zoom / dolly on touch screens
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = pts[0].distanceTo(pts[1]);
      const delta = dist - this.lastPinchDist;
      this.lastPinchDist = dist;
      this.callbacks.onUserInteraction();
      if (this.mode === 'orbit') {
        this.orbitDistance = THREE.MathUtils.clamp(this.orbitDistance * (1 - delta * 0.004), 0.5, 80);
        this.applyOrbitToCamera();
      } else {
        const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
        if (this.mode === 'walk' && this.floorLock) fwd.y = 0;
        fwd.normalize();
        this.camera.position.addScaledVector(fwd, delta * 0.02);
      }
      return;
    }

    // Pointer-lock FPS mouse look
    if (this.pointerLocked) {
      this.callbacks.onUserInteraction();
      this.yaw -= e.movementX * 0.0024;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0024, -PITCH_LIMIT, PITCH_LIMIT);
      this.applyAnglesToCamera();
      return;
    }

    if (this.isPointerDown) {
      const dx = e.clientX - this.lastPointerPos.x;
      const dy = e.clientY - this.lastPointerPos.y;
      this.lastPointerPos.set(e.clientX, e.clientY);
      this.pointerMoved += Math.hypot(dx, dy);

      if (this.pointerMoved > 3) {
        this.callbacks.onUserInteraction();
        this.callbacks.onTeleportHover(null);
      }

      if (this.mode === 'orbit') {
        if (this.pointerButton === 2 || e.shiftKey) {
          // Pan orbit target
          const panScale = this.orbitDistance * 0.0016;
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
          const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
          this.orbitTarget.addScaledVector(right, -dx * panScale);
          this.orbitTarget.addScaledVector(up, dy * panScale);
          this.applyOrbitToCamera();
        } else {
          this.orbitTheta -= dx * 0.0055;
          this.orbitPhi = THREE.MathUtils.clamp(this.orbitPhi - dy * 0.0055, 0.08, Math.PI - 0.08);
          this.applyOrbitToCamera();
        }
      } else if (this.pointerButton === 2) {
        // Right-drag strafe/pan in Walk or Fly
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
        this.camera.position.addScaledVector(right, -dx * 0.012);
        if (!this.floorLock || this.mode === 'fly') {
          this.camera.position.addScaledVector(up, dy * 0.012);
        }
      } else {
        // Left-drag look around
        this.yaw -= dx * 0.0038;
        this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0038, -PITCH_LIMIT, PITCH_LIMIT);
        this.applyAnglesToCamera();
      }
      return;
    }

    // Hover teleport reticle in Walk mode (when not dragging or picking)
    if (this.mode === 'walk' && !this.pickMode) {
      const hit = this.resolveSurfaceHit(this.getNdc(e.clientX, e.clientY));
      if (hit && hit.distanceTo(this.camera.position) < 45) {
        this.callbacks.onTeleportHover(hit);
      } else {
        this.callbacks.onTeleportHover(null);
      }
    } else {
      this.callbacks.onTeleportHover(null);
    }
  };

  private readonly handlePointerUp = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
    if (!this.isPointerDown) return;
    this.isPointerDown = false;
    try {
      this.domElement.releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignore if not captured
    }

    // Short click (< 6px travel) triggers 3-point floor pick or click-to-teleport
    if (this.pointerMoved < 6 && this.pointerButton === 0) {
      const ndc = this.getNdc(e.clientX, e.clientY);
      if (this.pickMode) {
        const hit = this.resolveSurfaceHit(ndc);
        if (hit) {
          this.callbacks.onFloorPointPicked?.(hit);
        }
        return;
      }

      if (this.mode === 'walk') {
        const hit = this.resolveSurfaceHit(ndc);
        if (hit && hit.distanceTo(this.camera.position) < 45) {
          this.callbacks.onUserInteraction();
          const endPos = new THREE.Vector3(
            hit.x,
            this.floorLock ? hit.y + this.eyeHeight : this.camera.position.y,
            hit.z
          );
          this.teleportTween = {
            startPos: this.camera.position.clone(),
            endPos,
            elapsed: 0,
            duration: 0.45,
          };
        }
      }
    }
  };

  private readonly handleDoubleClick = (e: MouseEvent) => {
    if (this.pickMode) return;
    if (this.mode === 'orbit') {
      const hit = this.resolveSurfaceHit(this.getNdc(e.clientX, e.clientY));
      if (hit) {
        this.callbacks.onUserInteraction();
        this.orbitTarget.copy(hit);
        this.orbitDistance = Math.min(this.orbitDistance, 6);
        this.applyOrbitToCamera();
      }
    }
  };

  private readonly handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.callbacks.onUserInteraction();
    if (this.mode === 'orbit') {
      const factor = Math.exp(e.deltaY * 0.0012);
      this.orbitDistance = THREE.MathUtils.clamp(this.orbitDistance * factor, 0.4, 120);
      this.applyOrbitToCamera();
    } else {
      // Smoothly move forward/backward on scroll or adjust speed with Alt
      if (e.altKey) {
        this.moveSpeed = THREE.MathUtils.clamp(
          this.moveSpeed * Math.exp(-e.deltaY * 0.0015),
          0.3,
          25
        );
      } else {
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
        if (this.mode === 'walk' && this.floorLock) forward.y = 0;
        if (forward.lengthSq() > 1e-4) {
          forward.normalize();
          this.camera.position.addScaledVector(forward, -e.deltaY * 0.003 * Math.max(this.moveSpeed * 0.4, 0.5));
        }
      }
    }
  };

  private readonly handleContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private readonly handlePointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.domElement;
  };

  private readonly handleBlur = () => {
    this.keys.clear();
    this.isPointerDown = false;
    this.activePointers.clear();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('pointercancel', this.handlePointerUp);
    this.domElement.addEventListener('dblclick', this.handleDoubleClick);
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.handleContextMenu);
  }

  public dispose(): void {
    this.exitPointerLock();
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('pointercancel', this.handlePointerUp);
    this.domElement.removeEventListener('dblclick', this.handleDoubleClick);
    this.domElement.removeEventListener('wheel', this.handleWheel);
    this.domElement.removeEventListener('contextmenu', this.handleContextMenu);
  }
}
