import * as THREE from 'three';

export type UserCameraPreference = 'SEATED_POV' | 'THIRD_PERSON' | 'ACTION_CAM' | 'OVERHEAD';
export type CameraMode = UserCameraPreference | 'AIM_FOCUS' | 'FOCUS_SEAT';

const CAMERA_CYCLE: UserCameraPreference[] = ['SEATED_POV', 'THIRD_PERSON', 'ACTION_CAM', 'OVERHEAD'];

export class CameraDirector {
  readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'SEATED_POV';
  private preference: UserCameraPreference = 'SEATED_POV';
  private aspect: number;
  private activeSeatAngle = Math.PI / 2;

  private targetPos = new THREE.Vector3(0, 2.38, 3.72);
  private targetLookAt = new THREE.Vector3(0, 1.06, -0.35);
  private currentLookAt = new THREE.Vector3(0, 1.06, -0.35);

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

  setActiveSeatAngle(angle: number): void {
    if (Math.abs(this.activeSeatAngle - angle) < 0.001) return;
    this.activeSeatAngle = angle;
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

  getPreference(): UserCameraPreference {
    return this.preference;
  }

  getTrauma(): number {
    return this.trauma;
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1.0, this.trauma + amount);
  }

  private seatVector(radius: number, y: number, lateral = 0, angleOverride?: number): THREE.Vector3 {
    const a = angleOverride ?? this.activeSeatAngle;
    const rx = Math.cos(a);
    const rz = Math.sin(a);
    // Rightward tangent when facing table center
    const tx = Math.sin(a);
    const tz = -Math.cos(a);
    return new THREE.Vector3(rx * radius + tx * lateral, y, rz * radius + tz * lateral);
  }

  private applyModeTargets(): void {
    const portrait = this.isPortrait();
    if (this.mode === 'SEATED_POV') {
      if (portrait) {
        this.targetPos.copy(this.seatVector(4.75, 3.15));
        this.targetLookAt.copy(this.seatVector(-0.2, 1.0));
      } else {
        this.targetPos.copy(this.seatVector(3.72, 2.38));
        this.targetLookAt.copy(this.seatVector(-0.35, 1.06));
      }
    } else if (this.mode === 'THIRD_PERSON') {
      // Clean over-the-shoulder 3rd-person view framing the player's generated character, mask & headgear cleanly!
      if (portrait) {
        this.targetPos.copy(this.seatVector(6.45, 3.65, 1.15));
        this.targetLookAt.copy(this.seatVector(0.25, 1.32, -0.15));
      } else {
        this.targetPos.copy(this.seatVector(6.1, 3.22, 1.55));
        this.targetLookAt.copy(this.seatVector(0.15, 1.34, -0.15));
      }
    } else if (this.mode === 'ACTION_CAM') {
      const a = this.activeSeatAngle + 0.55;
      if (portrait) {
        this.targetPos.copy(this.seatVector(5.1, 2.7, 0, a));
        this.targetLookAt.set(0, 1.15, 0);
      } else {
        this.targetPos.copy(this.seatVector(4.45, 2.28, 0, a));
        this.targetLookAt.set(0, 1.18, 0);
      }
    } else if (this.mode === 'AIM_FOCUS') {
      if (portrait) {
        this.targetPos.copy(this.seatVector(3.75, 2.65, 0.12));
        this.targetLookAt.set(0, 1.08, 0);
      } else {
        this.targetPos.copy(this.seatVector(2.85, 2.02, 0.18));
        this.targetLookAt.set(0, 1.08, 0);
      }
    } else if (this.mode === 'OVERHEAD') {
      if (portrait) {
        this.targetPos.copy(this.seatVector(2.75, 5.6));
        this.targetLookAt.copy(this.seatVector(-0.05, 0.92));
      } else {
        this.targetPos.copy(this.seatVector(2.35, 4.95));
        this.targetLookAt.copy(this.seatVector(-0.15, 0.92));
      }
    }
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'SEATED_POV' || mode === 'THIRD_PERSON' || mode === 'ACTION_CAM' || mode === 'OVERHEAD') {
      this.preference = mode;
    }
    this.applyModeTargets();
  }

  restorePreferredMode(): void {
    this.mode = this.preference;
    this.applyModeTargets();
  }

  focusOnPoint(point: THREE.Vector3): void {
    if (this.preference === 'OVERHEAD') return;
    if (this.preference === 'THIRD_PERSON') {
      // Keep 3rd-person shoulder framing while gently panning gaze toward the speaker/target!
      this.focusSeatPoint.copy(point);
      this.mode = 'THIRD_PERSON';
      this.applyModeTargets();
      this.targetLookAt.lerp(point, 0.32);
      return;
    }
    if (this.preference === 'ACTION_CAM') {
      this.focusSeatPoint.copy(point);
      this.mode = 'ACTION_CAM';
      const targetAngle = Math.atan2(point.z, point.x);
      this.targetPos.copy(this.seatVector(4.35, 2.25, 0, targetAngle + Math.PI * 0.68));
      this.targetLookAt.copy(point).lerp(new THREE.Vector3(0, 1.15, 0), 0.48);
      return;
    }

    this.mode = 'FOCUS_SEAT';
    this.focusSeatPoint.copy(point);
    if (this.isPortrait()) {
      this.targetPos.copy(this.seatVector(4.45, 2.95, 0)).lerp(point, 0.08);
      this.targetLookAt.set(point.x * 0.55, 1.32, point.z * 0.45);
    } else {
      this.targetPos.copy(this.seatVector(3.52, 2.28, 0)).lerp(point, 0.08);
      this.targetLookAt.set(point.x * 0.62, 1.34, point.z * 0.52);
    }
  }

  cycleCameraMode(): UserCameraPreference {
    const idx = CAMERA_CYCLE.indexOf(this.preference);
    const next = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length];
    this.setMode(next);
    return next;
  }

  toggleOverheadView(): CameraMode {
    return this.cycleCameraMode();
  }

  update(dt: number, elapsedSec: number): void {
    this.trauma = Math.max(0, this.trauma - dt * 1.35);
    const shakeMag = this.trauma * this.trauma;

    this.dragOffset.multiplyScalar(Math.exp(-dt * 1.4));

    const parallaxScale = this.mode === 'OVERHEAD' ? 0.1 : this.mode === 'THIRD_PERSON' ? 0.16 : 0.22;
    const desiredPos = this.targetPos.clone();

    if (this.mode === 'ACTION_CAM') {
      desiredPos.x += Math.sin(elapsedSec * 0.32) * 0.42;
      desiredPos.z += Math.cos(elapsedSec * 0.27) * 0.32;
    }

    const tx = Math.sin(this.activeSeatAngle);
    const tz = -Math.cos(this.activeSeatAngle);
    desiredPos.x += tx * (this.mouseNdc.x * parallaxScale + this.dragOffset.x);
    desiredPos.z += tz * (this.mouseNdc.x * parallaxScale + this.dragOffset.x);
    desiredPos.y += this.mouseNdc.y * (parallaxScale * 0.32) + this.dragOffset.y;
    desiredPos.y += Math.sin(elapsedSec * 1.15) * 0.014;

    const desiredLook = this.targetLookAt.clone();
    if (this.mode === 'FOCUS_SEAT') {
      desiredLook.lerp(this.focusSeatPoint, 0.28);
    }
    desiredLook.x += tx * (this.mouseNdc.x * 0.16 + this.dragOffset.x * 0.42);
    desiredLook.z += tz * (this.mouseNdc.x * 0.16 + this.dragOffset.x * 0.42);
    desiredLook.y += this.mouseNdc.y * 0.1;

    const lerpFactor = 1 - Math.exp(-dt * 3.8);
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
