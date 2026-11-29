import * as THREE from 'three';

export type CameraMode = 'SEATED_POV' | 'AIM_FOCUS' | 'FOCUS_SEAT' | 'OVERHEAD';

export class CameraDirector {
  readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'SEATED_POV';
  private aspect: number;

  // Buckshot-Roulette-style grounded seated eye-level POV looking across the heavy table
  private targetPos = new THREE.Vector3(0, 2.38, 3.65);
  private targetLookAt = new THREE.Vector3(0, 1.05, -0.35);
  private currentLookAt = new THREE.Vector3(0, 1.05, -0.35);

  private mouseNdc = new THREE.Vector2(0, 0);
  private dragOffset = new THREE.Vector2(0, 0);
  private trauma = 0;
  private focusSeatPoint = new THREE.Vector3(0, 1.45, -2.9);

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(this.computeFov(aspect), aspect, 0.1, 80);
    this.applyModeTargets();
    this.camera.position.copy(this.targetPos);
    this.camera.lookAt(this.targetLookAt);
  }

  private isPortrait(): boolean {
    return this.aspect < 0.92;
  }

  private computeFov(aspect: number): number {
    return aspect < 0.92 ? 60 : 46;
  }

  setAspect(aspect: number): void {
    this.aspect = aspect;
    this.camera.aspect = aspect;
    this.camera.fov = this.computeFov(aspect);
    this.camera.updateProjectionMatrix();
    this.applyModeTargets();
  }

  setMouseNdc(x: number, y: number): void {
    this.mouseNdc.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
  }

  addDragOffset(dx: number, dy: number): void {
    this.dragOffset.x = THREE.MathUtils.clamp(this.dragOffset.x + dx, -1.25, 1.25);
    this.dragOffset.y = THREE.MathUtils.clamp(this.dragOffset.y + dy, -0.45, 0.55);
  }

  getMode(): CameraMode {
    return this.mode;
  }

  getTrauma(): number {
    return this.trauma;
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  private applyModeTargets(): void {
    const portrait = this.isPortrait();
    if (this.mode === 'SEATED_POV') {
      if (portrait) {
        // Grounded seated POV on mobile portrait: close enough to feel real, wide enough to see table + gun + enforcers
        this.targetPos.set(0, 3.15, 4.75);
        this.targetLookAt.set(0, 1.0, -0.2);
      } else {
        // Buckshot Roulette immersive seated POV at eye level across the heavy table
        this.targetPos.set(0, 2.38, 3.72);
        this.targetLookAt.set(0, 1.06, -0.35);
      }
    } else if (this.mode === 'AIM_FOCUS') {
      // Subtle lean-in toward the center automated turret (never jarring!)
      if (portrait) {
        this.targetPos.set(0.12, 2.65, 3.75);
        this.targetLookAt.set(0, 1.08, 0.0);
      } else {
        this.targetPos.set(0.18, 2.02, 2.85);
        this.targetLookAt.set(0, 1.08, 0.0);
      }
    } else if (this.mode === 'OVERHEAD') {
      // Clean angled overhead tactical view — positioned completely clear of any ceiling geometry!
      if (portrait) {
        this.targetPos.set(0, 5.6, 2.75);
        this.targetLookAt.set(0, 0.92, -0.05);
      } else {
        this.targetPos.set(0, 4.95, 2.35);
        this.targetLookAt.set(0, 0.92, -0.15);
      }
    }
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.applyModeTargets();
  }

  focusOnPoint(point: THREE.Vector3): void {
    if (this.mode === 'OVERHEAD') return; // Respect user's overhead camera toggle!
    this.mode = 'FOCUS_SEAT';
    this.focusSeatPoint.copy(point);
    if (this.isPortrait()) {
      this.targetPos.set(point.x * 0.22, 2.95, 4.45);
      this.targetLookAt.set(point.x * 0.55, 1.32, point.z * 0.45);
    } else {
      this.targetPos.set(point.x * 0.18, 2.28, 3.52);
      this.targetLookAt.set(point.x * 0.62, 1.34, point.z * 0.52);
    }
  }

  toggleOverheadView(): CameraMode {
    if (this.mode === 'OVERHEAD') {
      this.setMode('SEATED_POV');
    } else {
      this.setMode('OVERHEAD');
    }
    return this.mode;
  }

  update(dt: number, elapsedSec: number): void {
    this.trauma = Math.max(0, this.trauma - dt * 1.35);
    const shakeMag = this.trauma * this.trauma;

    this.dragOffset.multiplyScalar(Math.exp(-dt * 1.4));

    const parallaxScale = this.mode === 'OVERHEAD' ? 0.1 : 0.22;
    const desiredPos = this.targetPos.clone();
    desiredPos.x += this.mouseNdc.x * parallaxScale + this.dragOffset.x;
    desiredPos.y += this.mouseNdc.y * (parallaxScale * 0.32) + this.dragOffset.y;
    desiredPos.y += Math.sin(elapsedSec * 1.15) * 0.015;

    const desiredLook = this.targetLookAt.clone();
    if (this.mode === 'FOCUS_SEAT') {
      desiredLook.lerp(this.focusSeatPoint, 0.28);
    }
    desiredLook.x += this.mouseNdc.x * 0.16 + this.dragOffset.x * 0.42;
    desiredLook.y += this.mouseNdc.y * 0.1;

    const lerpFactor = 1 - Math.exp(-dt * 3.4);
    this.camera.position.lerp(desiredPos, lerpFactor);
    this.currentLookAt.lerp(desiredLook, lerpFactor);

    if (shakeMag > 0.0005) {
      const rx = (Math.sin(elapsedSec * 73.1) * 0.24 + Math.cos(elapsedSec * 41.7) * 0.12) * shakeMag;
      const ry = (Math.cos(elapsedSec * 61.3) * 0.24 + Math.sin(elapsedSec * 37.9) * 0.1) * shakeMag;
      const rz = Math.sin(elapsedSec * 52.0) * 0.18 * shakeMag;
      this.camera.position.x += rx;
      this.camera.position.y += ry;
      this.camera.position.z += rz;
    }

    this.camera.lookAt(this.currentLookAt);
  }
}
