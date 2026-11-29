import * as THREE from 'three';

export type CameraMode = 'TABLE_OVERVIEW' | 'FOCUS_REVOLVER' | 'FOCUS_SEAT' | 'TACTICAL_TOP';

export class CameraDirector {
  readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'TABLE_OVERVIEW';
  private targetPos = new THREE.Vector3(0, 3.65, 5.45);
  private targetLookAt = new THREE.Vector3(0, 0.95, -0.35);
  private currentLookAt = new THREE.Vector3(0, 0.95, -0.35);

  private mouseNdc = new THREE.Vector2(0, 0);
  private trauma = 0;
  private focusSeatPoint = new THREE.Vector3(0, 1.3, -2.8);

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(48, aspect, 0.1, 80);
    this.camera.position.copy(this.targetPos);
    this.camera.lookAt(this.targetLookAt);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setMouseNdc(x: number, y: number): void {
    this.mouseNdc.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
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

  setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'TABLE_OVERVIEW') {
      this.targetPos.set(0, 3.65, 5.45);
      this.targetLookAt.set(0, 0.95, -0.35);
    } else if (mode === 'FOCUS_REVOLVER') {
      this.targetPos.set(0.35, 2.25, 2.75);
      this.targetLookAt.set(0, 1.02, 0);
    } else if (mode === 'TACTICAL_TOP') {
      this.targetPos.set(0, 7.6, 3.6);
      this.targetLookAt.set(0, 0.9, -0.2);
    }
  }

  focusOnPoint(point: THREE.Vector3): void {
    this.mode = 'FOCUS_SEAT';
    this.focusSeatPoint.copy(point);
    // Keep player seated perspective while leaning toward the target seat
    this.targetPos.set(point.x * 0.28, 3.3, 4.95);
    this.targetLookAt.set(point.x * 0.72, 1.25, point.z * 0.65);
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
    // Decay trauma smoothly
    this.trauma = Math.max(0, this.trauma - dt * 1.45);
    const shakeMag = this.trauma * this.trauma;

    // Gentle parallax from mouse position
    const parallaxScale = this.mode === 'TACTICAL_TOP' ? 0.18 : 0.42;
    const desiredPos = this.targetPos.clone();
    desiredPos.x += this.mouseNdc.x * parallaxScale;
    desiredPos.y += this.mouseNdc.y * (parallaxScale * 0.42);
    // Subtle breathing idle motion
    desiredPos.y += Math.sin(elapsedSec * 1.35) * 0.025;

    const desiredLook = this.targetLookAt.clone();
    if (this.mode === 'FOCUS_SEAT') {
      desiredLook.lerp(this.focusSeatPoint, 0.25);
    }
    desiredLook.x += this.mouseNdc.x * 0.22;
    desiredLook.y += this.mouseNdc.y * 0.14;

    const lerpFactor = 1 - Math.exp(-dt * 4.5);
    this.camera.position.lerp(desiredPos, lerpFactor);
    this.currentLookAt.lerp(desiredLook, lerpFactor);

    // Apply trauma recoil shake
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
