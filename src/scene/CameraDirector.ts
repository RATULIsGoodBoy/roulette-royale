import * as THREE from 'three';

export type CameraMode = 'TABLE_OVERVIEW' | 'FOCUS_REVOLVER' | 'FOCUS_SEAT' | 'TACTICAL_TOP';

export class CameraDirector {
  readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'TABLE_OVERVIEW';
  private aspect: number;
  private targetPos = new THREE.Vector3(0, 3.85, 5.65);
  private targetLookAt = new THREE.Vector3(0, 0.88, -0.15);
  private currentLookAt = new THREE.Vector3(0, 0.88, -0.15);

  private mouseNdc = new THREE.Vector2(0, 0);
  private dragOffset = new THREE.Vector2(0, 0);
  private trauma = 0;
  private focusSeatPoint = new THREE.Vector3(0, 1.3, -2.8);

  constructor(aspect: number) {
    this.aspect = aspect;
    this.camera = new THREE.PerspectiveCamera(this.computeFov(aspect), aspect, 0.1, 80);
    this.applyModeTargets();
    this.camera.position.copy(this.targetPos);
    this.camera.lookAt(this.targetLookAt);
  }

  private isPortrait(): boolean {
    return this.aspect < 0.95;
  }

  private computeFov(aspect: number): number {
    // Wider vertical FOV on mobile portrait so the full 3D table, props, & opponents fit cleanly!
    return aspect < 0.95 ? 64 : 48;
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
    this.dragOffset.x = THREE.MathUtils.clamp(this.dragOffset.x + dx, -1.6, 1.6);
    this.dragOffset.y = THREE.MathUtils.clamp(this.dragOffset.y + dy, -0.75, 0.75);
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
    if (this.mode === 'TABLE_OVERVIEW') {
      if (portrait) {
        this.targetPos.set(0, 5.75, 8.05);
        this.targetLookAt.set(0, 0.72, 0.15);
      } else {
        this.targetPos.set(0, 3.8, 5.65);
        this.targetLookAt.set(0, 0.88, -0.15);
      }
    } else if (this.mode === 'FOCUS_REVOLVER') {
      if (portrait) {
        this.targetPos.set(0.25, 3.2, 4.1);
        this.targetLookAt.set(0, 1.0, 0);
      } else {
        this.targetPos.set(0.35, 2.35, 2.95);
        this.targetLookAt.set(0, 1.02, 0);
      }
    } else if (this.mode === 'TACTICAL_TOP') {
      if (portrait) {
        this.targetPos.set(0, 9.8, 3.2);
        this.targetLookAt.set(0, 0.85, 0.1);
      } else {
        this.targetPos.set(0, 7.6, 3.6);
        this.targetLookAt.set(0, 0.9, -0.2);
      }
    }
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    this.applyModeTargets();
  }

  focusOnPoint(point: THREE.Vector3): void {
    this.mode = 'FOCUS_SEAT';
    this.focusSeatPoint.copy(point);
    if (this.isPortrait()) {
      this.targetPos.set(point.x * 0.35, 4.8, 6.55);
      this.targetLookAt.set(point.x * 0.65, 1.15, point.z * 0.55);
    } else {
      this.targetPos.set(point.x * 0.28, 3.4, 5.1);
      this.targetLookAt.set(point.x * 0.72, 1.25, point.z * 0.65);
    }
  }

  toggleTacticalView(): CameraMode {
    if (this.mode === 'TACTICAL_TOP') {
      this.setMode('TABLE_OVERVIEW');
    } else {
      this.setMode('TACTICAL_TOP');
    }
    return this.mode;
  }

  update(dt: number, elapsedSec: number): void {
    this.trauma = Math.max(0, this.trauma - dt * 1.45);
    const shakeMag = this.trauma * this.trauma;

    // Gentle decay on manual drag offset so camera smoothly re-centers
    this.dragOffset.multiplyScalar(Math.exp(-dt * 1.6));

    const parallaxScale = this.mode === 'TACTICAL_TOP' ? 0.16 : 0.36;
    const desiredPos = this.targetPos.clone();
    desiredPos.x += this.mouseNdc.x * parallaxScale + this.dragOffset.x;
    desiredPos.y += this.mouseNdc.y * (parallaxScale * 0.38) + this.dragOffset.y;
    desiredPos.y += Math.sin(elapsedSec * 1.35) * 0.02;

    const desiredLook = this.targetLookAt.clone();
    if (this.mode === 'FOCUS_SEAT') {
      desiredLook.lerp(this.focusSeatPoint, 0.25);
    }
    desiredLook.x += this.mouseNdc.x * 0.2 + this.dragOffset.x * 0.45;
    desiredLook.y += this.mouseNdc.y * 0.12;

    const lerpFactor = 1 - Math.exp(-dt * 4.8);
    this.camera.position.lerp(desiredPos, lerpFactor);
    this.currentLookAt.lerp(desiredLook, lerpFactor);

    if (shakeMag > 0.0005) {
      const rx = (Math.sin(elapsedSec * 73.1) * 0.28 + Math.cos(elapsedSec * 41.7) * 0.14) * shakeMag;
      const ry = (Math.cos(elapsedSec * 61.3) * 0.28 + Math.sin(elapsedSec * 37.9) * 0.12) * shakeMag;
      const rz = Math.sin(elapsedSec * 52.0) * 0.22 * shakeMag;
      this.camera.position.x += rx;
      this.camera.position.y += ry;
      this.camera.position.z += rz;
    }

    this.camera.lookAt(this.currentLookAt);
  }
}
