import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { calculateHandScore, GameEngine } from '../core/GameEngine.ts';
import {
  ITEM_CATALOG,
  type Card,
  type GameStateDTO,
  type ItemId,
  type PlayerState,
  type ShellType,
} from '../core/Types.ts';
import { CameraDirector, type CameraMode } from './CameraDirector.ts';
import { CrtPostShader } from './CrtPostShader.ts';
import {
  createBotMonitorSurface,
  createCardBackTexture,
  createCardFaceTexture,
  createFloatingLabelSprite,
  createTableFeltTexture,
  renderBotMonitor,
  updateFloatingLabel,
  type BotMonitorSurface,
  type LabelSpriteSurface,
} from './ProceduralAssets.ts';

interface FlyingCard {
  mesh: THREE.Mesh;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  endRotY: number;
  progress: number;
}

interface EjectedShell {
  mesh: THREE.Group;
  velocity: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
}

type BotAnimState = 'idle' | 'cower' | 'celebrate' | 'hit';

interface SeatRig {
  playerId: string;
  seatIndex: number;
  angle: number;
  worldPos: THREE.Vector3;
  cardAnchor: THREE.Vector3;
  group: THREE.Group;
  avatarGroup: THREE.Group;
  monitorSurface: BotMonitorSurface;
  targetRing: THREE.Mesh;
  armorHalo: THREE.Mesh;
  magnetProp: THREE.Group;
  cuffProp: THREE.Group;
  hitCollider: THREE.Mesh;
  eyeLeft: THREE.Mesh;
  eyeRight: THREE.Mesh;
  animState: BotAnimState;
  animTimer: number;
}

interface ItemTotem {
  itemIndex: number;
  itemId: ItemId;
  group: THREE.Group;
  baseY: number;
  collider: THREE.Mesh;
}

export interface SceneInteractionCallbacks {
  onClickDeal: () => void;
  onClickHit: () => void;
  onClickStand: () => void;
  onClickItem: (itemIndex: number) => void;
  onClickTarget: (playerId: string) => void;
  onHoverHint: (hint: string | null) => void;
}

const TABLE_Y = 0.92;
const TABLE_RADIUS = 3.05;

export class BlackRoomScene3D {
  private container: HTMLElement;
  private engine: GameEngine;
  private callbacks: SceneInteractionCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  readonly cameraDirector: CameraDirector;
  private composer: EffectComposer;
  private crtPass: ShaderPass;
  private bloomPass: UnrealBloomPass;

  private clock = new THREE.Clock();
  private animFrameId = 0;
  private unsubs: (() => void)[] = [];

  // Lighting & Atmosphere
  private pendantPivot = new THREE.Group();
  private mainSpotLight!: THREE.SpotLight;
  private muzzleLight!: THREE.PointLight;
  private emergencyLight!: THREE.PointLight;
  private dustPoints!: THREE.Points;
  private muzzleFlashLife = 0;
  private emergencyPulse = 0;

  // Automated Center Turret Rig
  private turretRing!: THREE.Mesh;
  private revolverPivot = new THREE.Group();
  private revolverBody = new THREE.Group();
  private cylinderGroup = new THREE.Group();
  private barrelExtension!: THREE.Mesh;
  private hammerMesh!: THREE.Mesh;
  private muzzleCone!: THREE.Mesh;
  private laserBeam!: THREE.Mesh;
  private revolverTargetYaw = 0;
  private revolverCurrentYaw = 0;
  private revolverTargetLift = 0.08;
  private revolverCurrentLift = 0.08;
  private revolverRecoil = 0;
  private cylinderSpinVel = 0;
  private hammerCockAmount = 0;
  private laserActive = false;

  // Shell inspection display tray
  private shellDisplayGroup = new THREE.Group();
  private shellDisplayTimer = 0;

  // Diegetic 3D Table Props & Floating Labels
  private dealPlaqueGroup = new THREE.Group();
  private dealPlaqueCollider!: THREE.Mesh;
  private dealPlaqueLabel!: LabelSpriteSurface;

  private cardShoeCollider!: THREE.Mesh;
  private cardShoeGlow!: THREE.Mesh;
  private hitLabel!: LabelSpriteSurface;

  private standBellCollider!: THREE.Mesh;
  private standBellGlow!: THREE.Mesh;
  private standLabel!: LabelSpriteSurface;

  private selfShotGroup = new THREE.Group();
  private selfShotCollider!: THREE.Mesh;
  private selfShotLabel!: LabelSpriteSurface;
  private canShootSelf = false;

  // Diegetic 3D Player Vitals (on Player 1's table rail)
  private playerVitalsGroup = new THREE.Group();
  private playerScoreLabel!: LabelSpriteSurface;
  private playerMagnetProp!: THREE.Group;

  // Dynamic entities
  private seatRigs = new Map<string, SeatRig>();
  private seatContainer = new THREE.Group();
  private cardContainer = new THREE.Group();
  private itemContainer = new THREE.Group();
  private fxContainer = new THREE.Group();

  private flyingCards: FlyingCard[] = [];
  private itemTotems: ItemTotem[] = [];
  private ejectedShells: EjectedShell[] = [];
  private sparks: SparkParticle[] = [];

  // Raycasting & Touch/Drag Look
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = new THREE.Vector2();
  private isDragging = false;
  private dragMoved = false;

  private hoveredSeatId: string | null = null;
  private hoveredItemIndex: number | null = null;
  private hoveredAction: 'DEAL' | 'HIT' | 'STAND' | 'SELF_SHOT' | null = null;
  private validTargetIds = new Set<string>();
  private lastState: GameStateDTO | null = null;
  private monitorTimer = 0;

  constructor(container: HTMLElement, engine: GameEngine, callbacks: SceneInteractionCallbacks) {
    this.container = container;
    this.engine = engine;
    this.callbacks = callbacks;

    const width = Math.max(container.clientWidth, window.innerWidth);
    const height = Math.max(container.clientHeight, window.innerHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#040507');
    this.scene.fog = new THREE.FogExp2('#050609', 0.056);

    this.cameraDirector = new CameraDirector(width / height);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.cameraDirector.camera));

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.24, 0.45, 0.96);
    this.composer.addPass(this.bloomPass);

    this.crtPass = new ShaderPass(CrtPostShader);
    this.composer.addPass(this.crtPass);

    this.composer.addPass(new OutputPass());

    this.buildBunkerEnvironment();
    this.buildCasinoTable();
    this.buildAutomatedTurretRig();
    this.buildTableInteractiveProps();
    this.buildAtmosphericDust();

    this.scene.add(this.seatContainer);
    this.scene.add(this.cardContainer);
    this.scene.add(this.itemContainer);
    this.scene.add(this.fxContainer);
    this.scene.add(this.shellDisplayGroup);
    this.scene.add(this.playerVitalsGroup);

    // Show 3 preview rival silhouettes at the table right away in Lobby!
    this.buildPreviewSeats();

    this.bindEngineEvents();
    this.bindDomEvents();
    this.startLoop();
  }

  setCrtEnabled(enabled: boolean): void {
    this.crtPass.uniforms.uCrtEnabled.value = enabled ? 1.0 : 0.0;
  }

  toggleCameraView(): CameraMode {
    return this.cameraDirector.toggleTacticalView();
  }

  setDealPlaqueText(title: string, subtitle: string, visible: boolean): void {
    this.dealPlaqueGroup.visible = visible;
    if (visible) {
      updateFloatingLabel(this.dealPlaqueLabel, title, subtitle, '#facc15');
    }
  }

  private buildBunkerEnvironment(): void {
    const hemi = new THREE.HemisphereLight('#4f6d94', '#16100d', 0.72);
    this.scene.add(hemi);
    const ambient = new THREE.AmbientLight('#1d2738', 0.48);
    this.scene.add(ambient);

    const keyDir = new THREE.DirectionalLight('#ffdfb0', 0.58);
    keyDir.position.set(2.5, 6.2, 4.5);
    this.scene.add(keyDir);

    const rimDir = new THREE.DirectionalLight('#60a5fa', 0.65);
    rimDir.position.set(-4.5, 4.8, -5.5);
    this.scene.add(rimDir);

    const wallMat = new THREE.MeshStandardMaterial({
      color: '#111419',
      roughness: 0.92,
      metalness: 0.08,
      side: THREE.BackSide,
    });
    const room = new THREE.Mesh(new THREE.CylinderGeometry(12.2, 12.2, 9.5, 8, 1, false), wallMat);
    room.position.y = 4.4;
    room.receiveShadow = true;
    this.scene.add(room);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(12.5, 16),
      new THREE.MeshStandardMaterial({ color: '#090a0d', roughness: 0.85, metalness: 0.15 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const pillarMat = new THREE.MeshStandardMaterial({ color: '#161a22', roughness: 0.75, metalness: 0.35 });
    const redStripMat = new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#ef4444',
      emissiveIntensity: 1.8,
    });
    const cyanStripMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: '#38bdf8',
      emissiveIntensity: 1.4,
    });

    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const px = Math.cos(a) * 10.2;
      const pz = Math.sin(a) * 10.2;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.85, 8.8, 0.85), pillarMat);
      pillar.position.set(px, 4.4, pz);
      pillar.lookAt(0, 4.4, 0);
      this.scene.add(pillar);

      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 4.2, 0.06),
        i % 2 === 0 ? redStripMat : cyanStripMat,
      );
      strip.position.set(Math.cos(a) * 9.7, 3.6, Math.sin(a) * 9.7);
      strip.lookAt(0, 3.6, 0);
      this.scene.add(strip);
    }

    // Swinging industrial overhead pendant lamp
    this.pendantPivot.position.set(0, 7.6, 0);
    this.scene.add(this.pendantPivot);

    const cable = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 2.7, 8),
      new THREE.MeshStandardMaterial({ color: '#111111', metalness: 0.7, roughness: 0.4 }),
    );
    cable.position.y = -1.35;
    this.pendantPivot.add(cable);

    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(0.85, 0.55, 16, 1, true),
      new THREE.MeshStandardMaterial({
        color: '#1b1d22',
        metalness: 0.75,
        roughness: 0.35,
        side: THREE.DoubleSide,
      }),
    );
    shade.position.y = -2.75;
    this.pendantPivot.add(shade);

    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 12, 12),
      new THREE.MeshStandardMaterial({
        color: '#fff4d6',
        emissive: '#ffcf7d',
        emissiveIntensity: 3.2,
      }),
    );
    bulb.position.y = -2.92;
    this.pendantPivot.add(bulb);

    this.mainSpotLight = new THREE.SpotLight('#ffdfa8', 46, 22, Math.PI / 2.35, 0.65, 1.15);
    this.mainSpotLight.position.set(0, -2.95, 0);
    this.mainSpotLight.castShadow = true;
    this.mainSpotLight.shadow.mapSize.set(2048, 2048);
    this.mainSpotLight.shadow.bias = -0.0005;
    this.mainSpotLight.target.position.set(0, -6.8, 0);
    this.pendantPivot.add(this.mainSpotLight);
    this.pendantPivot.add(this.mainSpotLight.target);

    const tablePool = new THREE.PointLight('#ffd89b', 7.5, 14, 1.25);
    tablePool.position.set(0, 3.6, 0.45);
    this.scene.add(tablePool);

    const rimBack = new THREE.PointLight('#38bdf8', 11, 16, 1.2);
    rimBack.position.set(0, 3.6, -5.2);
    this.scene.add(rimBack);

    this.emergencyLight = new THREE.PointLight('#ff1e38', 0, 14);
    this.emergencyLight.position.set(0, 4.4, 0.5);
    this.scene.add(this.emergencyLight);

    this.muzzleLight = new THREE.PointLight('#ffaa33', 0, 12);
    this.muzzleLight.position.set(0, TABLE_Y + 0.5, 0);
    this.scene.add(this.muzzleLight);
  }

  private buildCasinoTable(): void {
    const tableGroup = new THREE.Group();

    const baseMat = new THREE.MeshStandardMaterial({ color: '#141518', metalness: 0.72, roughness: 0.4 });
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.35, TABLE_Y - 0.12, 8), baseMat);
    ped.position.y = (TABLE_Y - 0.12) / 2;
    ped.castShadow = true;
    ped.receiveShadow = true;
    tableGroup.add(ped);

    const woodMat = new THREE.MeshStandardMaterial({ color: '#2b1410', roughness: 0.42, metalness: 0.18 });
    const rimOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(TABLE_RADIUS + 0.32, TABLE_RADIUS + 0.24, 0.22, 8),
      woodMat,
    );
    rimOuter.position.y = TABLE_Y - 0.08;
    rimOuter.receiveShadow = true;
    rimOuter.castShadow = true;
    tableGroup.add(rimOuter);

    const goldMat = new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.85, roughness: 0.28 });
    const trim = new THREE.Mesh(new THREE.TorusGeometry(TABLE_RADIUS - 0.02, 0.045, 10, 48), goldMat);
    trim.rotation.x = Math.PI / 2;
    trim.position.y = TABLE_Y + 0.045;
    tableGroup.add(trim);

    const feltTex = createTableFeltTexture();
    const feltMat = new THREE.MeshStandardMaterial({ map: feltTex, roughness: 0.92, metalness: 0.02 });
    const felt = new THREE.Mesh(
      new THREE.CylinderGeometry(TABLE_RADIUS - 0.03, TABLE_RADIUS - 0.03, 0.06, 48),
      feltMat,
    );
    felt.position.y = TABLE_Y + 0.018;
    felt.receiveShadow = true;
    tableGroup.add(felt);

    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const stud = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.06, 12), goldMat);
      stud.position.set(
        Math.cos(a) * (TABLE_RADIUS + 0.14),
        TABLE_Y + 0.045,
        Math.sin(a) * (TABLE_RADIUS + 0.14),
      );
      tableGroup.add(stud);
    }

    // Motorized Automated Center Turret Base Plate + Glowing Servo Ring
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(0.74, 0.82, 0.06, 32),
      new THREE.MeshStandardMaterial({ color: '#1b1f27', metalness: 0.85, roughness: 0.3 }),
    );
    plate.position.y = TABLE_Y + 0.065;
    plate.receiveShadow = true;
    tableGroup.add(plate);

    this.turretRing = new THREE.Mesh(
      new THREE.RingGeometry(0.76, 0.83, 32),
      new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
    );
    this.turretRing.rotation.x = -Math.PI / 2;
    this.turretRing.position.y = TABLE_Y + 0.098;
    tableGroup.add(this.turretRing);

    this.scene.add(tableGroup);
  }

  private buildAutomatedTurretRig(): void {
    this.revolverPivot.position.set(0, TABLE_Y + 0.18, 0);
    this.revolverPivot.scale.setScalar(1.36);
    this.scene.add(this.revolverPivot);

    // Automated servo pedestal stem holding the gun so nobody picks it up — it rotates automatically!
    const servoStem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.16, 0.22, 12),
      new THREE.MeshStandardMaterial({ color: '#262b34', metalness: 0.85, roughness: 0.3 }),
    );
    servoStem.position.set(0, -0.02, -0.06);
    this.revolverPivot.add(servoStem);

    this.revolverPivot.add(this.revolverBody);

    const gunmetal = new THREE.MeshStandardMaterial({ color: '#2c313a', metalness: 0.88, roughness: 0.28 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: '#181b21', metalness: 0.82, roughness: 0.38 });
    const walnut = new THREE.MeshStandardMaterial({ color: '#4c2516', roughness: 0.55, metalness: 0.08 });
    const brass = new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.9, roughness: 0.22 });

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.32, 0.16), walnut);
    grip.position.set(0, -0.06, -0.34);
    grip.rotation.x = 0.42;
    grip.castShadow = true;
    this.revolverBody.add(grip);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, 0.44), darkSteel);
    frame.position.set(0, 0.08, -0.06);
    frame.castShadow = true;
    this.revolverBody.add(frame);

    // Motorized top rail + laser sight housing
    const laserPod = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.055, 0.18), darkSteel);
    laserPod.position.set(0, 0.23, 0.22);
    this.revolverBody.add(laserPod);

    const laserDiode = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 8, 8),
      new THREE.MeshBasicMaterial({ color: '#ff1e38' }),
    );
    laserDiode.position.set(0, 0.23, 0.31);
    this.revolverBody.add(laserDiode);

    // Glowing 3D Red Laser Sight Beam extending downrange
    const beamGeo = new THREE.CylinderGeometry(0.008, 0.008, 3.2, 8);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, 1.6);
    this.laserBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: '#ff1e38',
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.laserBeam.position.set(0, 0.23, 0.32);
    this.revolverBody.add(this.laserBeam);

    // 6-chamber rotating cylinder
    this.cylinderGroup.position.set(0, 0.12, -0.02);
    const cylCore = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.24, 18), gunmetal);
    cylCore.rotation.x = Math.PI / 2;
    cylCore.castShadow = true;
    this.cylinderGroup.add(cylCore);

    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const chamber = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.248, 10), brass);
      chamber.rotation.x = Math.PI / 2;
      chamber.position.set(Math.cos(a) * 0.068, Math.sin(a) * 0.068, 0);
      this.cylinderGroup.add(chamber);
    }
    this.revolverBody.add(this.cylinderGroup);

    const baseBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.36, 14), gunmetal);
    baseBarrel.rotation.x = Math.PI / 2;
    baseBarrel.position.set(0, 0.155, 0.3);
    baseBarrel.castShadow = true;
    this.revolverBody.add(baseBarrel);

    this.barrelExtension = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.42, 14), gunmetal);
    this.barrelExtension.rotation.x = Math.PI / 2;
    this.barrelExtension.position.set(0, 0.155, 0.68);
    this.barrelExtension.castShadow = true;
    this.revolverBody.add(this.barrelExtension);

    this.hammerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.08), brass);
    this.hammerMesh.position.set(0, 0.21, -0.25);
    this.revolverBody.add(this.hammerMesh);

    this.muzzleCone = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.95, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: '#ffb74d',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.muzzleCone.rotation.x = Math.PI / 2;
    this.muzzleCone.position.set(0, 0.155, 1.32);
    this.revolverBody.add(this.muzzleCone);
  }

  private buildTableInteractiveProps(): void {
    // 1. 3D Deal Contract Plaque (visible on the front felt in LOBBY / GAME_OVER -> tap to start!)
    this.dealPlaqueGroup.position.set(0, TABLE_Y + 0.1, 1.45);
    const plaqueBoard = new THREE.Mesh(
      new THREE.BoxGeometry(1.38, 0.07, 0.82),
      new THREE.MeshStandardMaterial({ color: '#1b1410', roughness: 0.45, metalness: 0.35 }),
    );
    plaqueBoard.castShadow = true;
    this.dealPlaqueGroup.add(plaqueBoard);

    const plaqueTrim = new THREE.Mesh(
      new THREE.BoxGeometry(1.44, 0.05, 0.88),
      new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.85, roughness: 0.25 }),
    );
    plaqueTrim.position.y = -0.015;
    this.dealPlaqueGroup.add(plaqueTrim);

    this.dealPlaqueLabel = createFloatingLabelSprite('BLACK ROOM v2.5', 'TAP HERE TO DEAL IN', '#facc15', 1.95, 0.68);
    this.dealPlaqueLabel.sprite.position.set(0, 0.46, 0);
    this.dealPlaqueGroup.add(this.dealPlaqueLabel.sprite);

    this.dealPlaqueCollider = new THREE.Mesh(
      new THREE.BoxGeometry(1.85, 0.9, 1.25),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.dealPlaqueCollider.position.y = 0.25;
    this.dealPlaqueGroup.add(this.dealPlaqueCollider);
    this.scene.add(this.dealPlaqueGroup);

    // 2. 3D Dealer Card Shoe (Left-front -> tap to HIT)
    const shoeGroup = new THREE.Group();
    shoeGroup.position.set(-1.38, TABLE_Y + 0.15, 1.28);
    shoeGroup.rotation.y = 0.52;

    const shoeMat = new THREE.MeshStandardMaterial({ color: '#17191f', metalness: 0.65, roughness: 0.3 });
    const shoeBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.72), shoeMat);
    shoeBody.castShadow = true;
    shoeGroup.add(shoeBody);

    const deckCard = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.12, 0.52),
      new THREE.MeshStandardMaterial({ map: createCardBackTexture(), roughness: 0.55 }),
    );
    deckCard.position.set(0, 0.11, 0.04);
    shoeGroup.add(deckCard);

    this.cardShoeGlow = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.5, 24),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.2, side: THREE.DoubleSide }),
    );
    this.cardShoeGlow.rotation.x = -Math.PI / 2;
    this.cardShoeGlow.position.y = -0.08;
    shoeGroup.add(this.cardShoeGlow);

    this.hitLabel = createFloatingLabelSprite('HIT', 'TAP DECK', '#38bdf8', 0.96, 0.36);
    this.hitLabel.sprite.position.set(0, 0.48, 0);
    this.hitLabel.sprite.visible = false;
    shoeGroup.add(this.hitLabel.sprite);

    this.cardShoeCollider = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 0.72, 1.05),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.cardShoeCollider.position.y = 0.18;
    shoeGroup.add(this.cardShoeCollider);
    this.scene.add(shoeGroup);

    // 3. 3D Brass Stand Bell (Right-front -> tap to STAND)
    const bellGroup = new THREE.Group();
    bellGroup.position.set(1.38, TABLE_Y + 0.08, 1.28);

    const brassMat = new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.9, roughness: 0.2 });
    const bellBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.28, 0.06, 20),
      new THREE.MeshStandardMaterial({ color: '#111115', roughness: 0.5 }),
    );
    bellGroup.add(bellBase);

    const bellDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.21, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      brassMat,
    );
    bellDome.position.y = 0.02;
    bellDome.castShadow = true;
    bellGroup.add(bellDome);

    const bellBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.07, 12), brassMat);
    bellBtn.position.y = 0.24;
    bellGroup.add(bellBtn);

    this.standBellGlow = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.39, 24),
      new THREE.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0.2, side: THREE.DoubleSide }),
    );
    this.standBellGlow.rotation.x = -Math.PI / 2;
    this.standBellGlow.position.y = -0.01;
    bellGroup.add(this.standBellGlow);

    this.standLabel = createFloatingLabelSprite('STAND', 'TAP BELL', '#facc15', 0.96, 0.36);
    this.standLabel.sprite.position.set(0, 0.54, 0);
    this.standLabel.sprite.visible = false;
    bellGroup.add(this.standLabel.sprite);

    this.standBellCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.46, 0.65, 12),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.standBellCollider.position.y = 0.22;
    bellGroup.add(this.standBellCollider);
    this.scene.add(bellGroup);

    // 4. 3D Self-Shot Gamble Token (appears in front of player ONLY when you win round & can shoot self!)
    this.selfShotGroup.position.set(0, TABLE_Y + 0.1, 1.38);
    this.selfShotGroup.visible = false;

    const tokenCoin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.34, 0.36, 0.08, 24),
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#991b1b',
        emissiveIntensity: 0.85,
        metalness: 0.75,
        roughness: 0.22,
      }),
    );
    tokenCoin.castShadow = true;
    this.selfShotGroup.add(tokenCoin);

    const tokenRing = new THREE.Mesh(
      new THREE.RingGeometry(0.4, 0.47, 24),
      new THREE.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    );
    tokenRing.rotation.x = -Math.PI / 2;
    tokenRing.position.y = -0.02;
    this.selfShotGroup.add(tokenRing);

    this.selfShotLabel = createFloatingLabelSprite('SHOOT SELF', 'BLANK = EXTRA SHOT!', '#facc15', 1.55, 0.52);
    this.selfShotLabel.sprite.position.set(0, 0.48, 0);
    this.selfShotGroup.add(this.selfShotLabel.sprite);

    this.selfShotCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.55, 0.75, 14),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.selfShotCollider.position.y = 0.25;
    this.selfShotGroup.add(this.selfShotCollider);
    this.scene.add(this.selfShotGroup);

    // 5. Diegetic 3D Player Score Badge & Uno-Reverse Magnet on Player 1's table rail
    this.playerScoreLabel = createFloatingLabelSprite('HAND: —', 'HP 3/3', '#38bdf8', 1.05, 0.36);
    this.playerScoreLabel.sprite.position.set(0, TABLE_Y + 0.42, 1.88);
    this.playerScoreLabel.sprite.visible = false;
    this.playerVitalsGroup.add(this.playerScoreLabel.sprite);

    this.playerMagnetProp = this.createMagnetMesh();
    this.playerMagnetProp.position.set(1.25, TABLE_Y + 0.14, 2.38);
    this.playerMagnetProp.visible = false;
    this.playerVitalsGroup.add(this.playerMagnetProp);
  }

  private createMagnetMesh(): THREE.Group {
    const g = new THREE.Group();
    const redMat = new THREE.MeshStandardMaterial({
      color: '#f43f5e',
      emissive: '#e11d48',
      emissiveIntensity: 0.65,
      metalness: 0.7,
      roughness: 0.25,
    });
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.032, 10, 20, Math.PI), redMat);
    arc.rotation.x = Math.PI / 2;
    const tipMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.9, roughness: 0.15 });
    const t1 = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, 0.08), tipMat);
    t1.position.set(-0.13, 0, 0.04);
    const t2 = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, 0.08), tipMat);
    t2.position.set(0.13, 0, 0.04);
    g.add(arc, t1, t2);
    return g;
  }

  private buildAtmosphericDust(): void {
    const count = 220;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 9.5;
      positions[i * 3 + 1] = 1.0 + Math.random() * 5.2;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 9.5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#ffdfaa',
      size: 0.022,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(geo, mat);
    this.scene.add(this.dustPoints);
  }

  private buildPreviewSeats(): void {
    // Give the lobby table immediate life with 3 idle hooded opponents sitting across the table
    const previewPlayers: PlayerState[] = [
      {
        id: 'human',
        name: 'YOU',
        seatIndex: 0,
        isBot: false,
        archetype: 'TACTICAL',
        accentColor: '#38bdf8',
        hp: 3,
        maxHp: 3,
        cards: [],
        inventory: [],
        itemsUsedThisTurn: 0,
        stood: false,
        busted: false,
        eliminated: false,
        handcuffed: false,
        armor: false,
        sawed: false,
        reverseMagnet: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
      },
      {
        id: 'preview-1',
        name: 'VIKTOR // BUTCHER',
        seatIndex: 1,
        isBot: true,
        archetype: 'AGGRESSIVE',
        accentColor: '#ef4444',
        hp: 3,
        maxHp: 3,
        cards: [],
        inventory: [],
        itemsUsedThisTurn: 0,
        stood: false,
        busted: false,
        eliminated: false,
        handcuffed: false,
        armor: false,
        sawed: false,
        reverseMagnet: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
      },
      {
        id: 'preview-2',
        name: 'SORA // ACTUARY',
        seatIndex: 2,
        isBot: true,
        archetype: 'TACTICAL',
        accentColor: '#38bdf8',
        hp: 3,
        maxHp: 3,
        cards: [],
        inventory: [],
        itemsUsedThisTurn: 0,
        stood: false,
        busted: false,
        eliminated: false,
        handcuffed: false,
        armor: false,
        sawed: false,
        reverseMagnet: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
      },
      {
        id: 'preview-3',
        name: 'MAREK // THE RAT',
        seatIndex: 3,
        isBot: true,
        archetype: 'CAUTIOUS',
        accentColor: '#22c55e',
        hp: 3,
        maxHp: 3,
        cards: [],
        inventory: [],
        itemsUsedThisTurn: 0,
        stood: false,
        busted: false,
        eliminated: false,
        handcuffed: false,
        armor: false,
        sawed: false,
        reverseMagnet: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
      },
    ];
    this.rebuildSeats(previewPlayers);
    for (const p of previewPlayers) {
      const rig = this.seatRigs.get(p.id);
      if (rig) {
        renderBotMonitor(rig.monitorSurface, p, false, false, false, false, 0);
      }
    }
  }

  private getSeatPosition(
    seatIndex: number,
    totalPlayers: number,
  ): { angle: number; worldPos: THREE.Vector3; cardAnchor: THREE.Vector3 } {
    let angle = Math.PI / 2;
    if (seatIndex > 0) {
      const botCount = Math.max(1, totalPlayers - 1);
      const span = Math.min(Math.PI * 1.18, botCount * 0.6);
      const startAngle = -Math.PI / 2 - span / 2;
      const t = botCount === 1 ? 0.5 : (seatIndex - 1) / (botCount - 1);
      angle = startAngle + t * span;
    }
    const worldPos = new THREE.Vector3(
      Math.cos(angle) * (TABLE_RADIUS + 0.92),
      TABLE_Y,
      Math.sin(angle) * (TABLE_RADIUS + 0.92),
    );
    const cardAnchor = new THREE.Vector3(
      Math.cos(angle) * (TABLE_RADIUS - 0.84),
      TABLE_Y + 0.068,
      Math.sin(angle) * (TABLE_RADIUS - 0.84),
    );
    return { angle, worldPos, cardAnchor };
  }

  private rebuildSeats(players: PlayerState[]): void {
    this.seatContainer.clear();
    this.seatRigs.clear();

    const total = players.length;
    for (const player of players) {
      if (!player.isBot) continue;

      const { angle, worldPos, cardAnchor } = this.getSeatPosition(player.seatIndex, total);
      const group = new THREE.Group();
      group.position.copy(worldPos);
      group.lookAt(0, TABLE_Y, 0);

      const avatarGroup = new THREE.Group();
      const coatMat = new THREE.MeshStandardMaterial({ color: '#12141a', roughness: 0.82, metalness: 0.14 });
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.52, 1.05, 10), coatMat);
      torso.position.y = 0.35;
      torso.castShadow = true;
      avatarGroup.add(torso);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 14, 14),
        new THREE.MeshStandardMaterial({ color: '#0c0d11', roughness: 0.9 }),
      );
      head.position.y = 1.08;
      head.castShadow = true;
      avatarGroup.add(head);

      const hood = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.48, 12), coatMat);
      hood.position.set(0, 1.2, -0.05);
      hood.rotation.x = -0.22;
      avatarGroup.add(hood);

      const eyeMat = new THREE.MeshBasicMaterial({ color: player.accentColor });
      const eyeLeft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.025, 0.03), eyeMat);
      eyeLeft.position.set(-0.085, 1.1, 0.23);
      avatarGroup.add(eyeLeft);

      const eyeRight = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.025, 0.03), eyeMat);
      eyeRight.position.set(0.085, 1.1, 0.23);
      avatarGroup.add(eyeRight);

      group.add(avatarGroup);

      const monitorSurface = createBotMonitorSurface();
      const monFrame = new THREE.Mesh(
        new THREE.BoxGeometry(1.16, 0.74, 0.08),
        new THREE.MeshStandardMaterial({ color: '#1b1f28', metalness: 0.7, roughness: 0.35 }),
      );
      monFrame.position.set(0, 0.58, 0.62);
      monFrame.rotation.x = -0.28;
      monFrame.castShadow = true;
      group.add(monFrame);

      const monScreen = new THREE.Mesh(
        new THREE.PlaneGeometry(1.06, 0.65),
        new THREE.MeshBasicMaterial({ map: monitorSurface.texture }),
      );
      monScreen.position.set(0, 0.58, 0.665);
      monScreen.rotation.x = -0.28;
      group.add(monScreen);

      const targetRing = new THREE.Mesh(
        new THREE.RingGeometry(0.55, 0.68, 28),
        new THREE.MeshBasicMaterial({
          color: '#ef4444',
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
        }),
      );
      targetRing.rotation.x = -Math.PI / 2;
      targetRing.position.set(0, 0.08, 0.88);
      group.add(targetRing);

      const armorHalo = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.035, 10, 32),
        new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.75 }),
      );
      armorHalo.rotation.x = Math.PI / 2;
      armorHalo.position.set(0, 0.55, 0);
      armorHalo.visible = false;
      group.add(armorHalo);

      const magnetProp = this.createMagnetMesh();
      magnetProp.position.set(0.42, 0.14, 0.95);
      magnetProp.visible = false;
      group.add(magnetProp);

      const cuffProp = new THREE.Group();
      const cuffMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.9, roughness: 0.2 });
      const c1 = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 8, 16), cuffMat);
      c1.position.x = -0.14;
      c1.rotation.x = Math.PI / 2;
      const c2 = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 8, 16), cuffMat);
      c2.position.x = 0.14;
      c2.rotation.x = Math.PI / 2;
      cuffProp.add(c1, c2);
      cuffProp.position.set(-0.32, 0.14, 0.98);
      cuffProp.visible = false;
      group.add(cuffProp);

      const hitCollider = new THREE.Mesh(
        new THREE.BoxGeometry(1.65, 2.0, 1.55),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitCollider.position.set(0, 0.85, 0.35);
      group.add(hitCollider);

      this.seatContainer.add(group);
      this.seatRigs.set(player.id, {
        playerId: player.id,
        seatIndex: player.seatIndex,
        angle,
        worldPos,
        cardAnchor,
        group,
        avatarGroup,
        monitorSurface,
        targetRing,
        armorHalo,
        magnetProp,
        cuffProp,
        hitCollider,
        eyeLeft,
        eyeRight,
        animState: 'idle',
        animTimer: 0,
      });
    }
  }

  private triggerBotAnim(playerId: string, state: BotAnimState, durationSec = 1.4): void {
    const rig = this.seatRigs.get(playerId);
    if (!rig) return;
    rig.animState = state;
    rig.animTimer = durationSec;
  }

  private clearAllCards(): void {
    this.cardContainer.clear();
    this.flyingCards = [];
  }

  private spawnDealtCard(playerId: string, card: Card, cardIndex: number, totalPlayers: number): void {
    const player = this.engine.getPlayerById(playerId);
    if (!player) return;

    const { angle, cardAnchor } = this.getSeatPosition(player.seatIndex, totalPlayers);
    const faceTex = createCardFaceTexture(card);
    const backTex = createCardBackTexture();

    const edgeMat = new THREE.MeshStandardMaterial({ color: '#d5cbb5', roughness: 0.8 });
    const faceMat = new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.85, metalness: 0.0 });
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.65, metalness: 0.05 });

    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.012, 0.62),
      [edgeMat, edgeMat, faceMat, backMat, edgeMat, edgeMat],
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const startPos = new THREE.Vector3(-1.38, TABLE_Y + 0.25, 1.28);
    mesh.position.copy(startPos);

    const tangent = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle));
    const offset = (cardIndex - 0.6) * 0.34;
    const endPos = cardAnchor.clone().addScaledVector(tangent, offset);
    endPos.y += cardIndex * 0.008;

    const endRotY = player.isBot ? -angle + Math.PI / 2 : 0;

    this.cardContainer.add(mesh);
    this.flyingCards.push({ mesh, startPos, endPos, endRotY, progress: 0 });
  }

  private rebuildPlayerItemTotems(human: PlayerState): void {
    this.itemContainer.clear();
    this.itemTotems = [];

    const count = human.inventory.length;
    if (count === 0) return;

    // Place items visibly along Player 1's mahogany table edge so they are easy to tap on both PC & Mobile!
    const spacing = 0.64;
    const startX = -((count - 1) * spacing) / 2;
    for (let i = 0; i < count; i += 1) {
      const itemId = human.inventory[i];
      const meta = ITEM_CATALOG[itemId];
      const group = new THREE.Group();

      const x = startX + i * spacing;
      const z = 2.74;
      const baseY = TABLE_Y + 0.16;
      group.position.set(x, baseY, z);

      const accentMat = new THREE.MeshStandardMaterial({
        color: meta.color,
        emissive: meta.color,
        emissiveIntensity: 0.45,
        metalness: 0.65,
        roughness: 0.25,
      });
      const steelMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.88, roughness: 0.25 });

      const propMesh = this.createItemPropMesh(itemId, accentMat, steelMat);
      propMesh.scale.setScalar(1.18);
      group.add(propMesh);

      const baseDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.2, 0.23, 0.04, 16),
        new THREE.MeshStandardMaterial({
          color: '#111827',
          emissive: meta.color,
          emissiveIntensity: 0.3,
          metalness: 0.5,
          roughness: 0.4,
        }),
      );
      baseDisc.position.y = -0.09;
      group.add(baseDisc);

      // Tiny crisp diegetic 3D tag floating over each 3D item on the table!
      const tag = createFloatingLabelSprite(meta.shortCode, `[${i + 1}]`, meta.color, 0.58, 0.24);
      tag.sprite.position.set(0, 0.34, 0);
      group.add(tag.sprite);

      const collider = new THREE.Mesh(
        new THREE.BoxGeometry(0.54, 0.62, 0.54),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      collider.position.y = 0.12;
      group.add(collider);

      this.itemContainer.add(group);
      this.itemTotems.push({ itemIndex: i, itemId, group, baseY, collider });
    }
  }

  private createItemPropMesh(itemId: ItemId, accentMat: THREE.Material, steelMat: THREE.Material): THREE.Object3D {
    const g = new THREE.Group();
    switch (itemId) {
      case 'MAGNIFIER': {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.022, 8, 20), steelMat);
        ring.position.y = 0.08;
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.09, 16), accentMat);
        lens.position.y = 0.08;
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.16, 8), steelMat);
        handle.position.set(0.09, -0.03, 0);
        handle.rotation.z = 0.7;
        g.add(ring, lens, handle);
        break;
      }
      case 'BEER': {
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.18, 12), accentMat);
        const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.12, 12), accentMat);
        neck.position.y = 0.14;
        g.add(body, neck);
        break;
      }
      case 'SAW': {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.02), steelMat);
        blade.position.y = 0.06;
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.13, 0.045), accentMat);
        handle.position.set(-0.14, 0.04, 0);
        g.add(blade, handle);
        break;
      }
      case 'INVERTER': {
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), accentMat);
        core.position.y = 0.07;
        const coil = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.016, 8, 18), steelMat);
        coil.position.y = 0.07;
        coil.rotation.x = Math.PI / 3;
        g.add(core, coil);
        break;
      }
      case 'HANDCUFFS': {
        const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 8, 16), steelMat);
        r1.position.set(-0.08, 0.06, 0);
        const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 8, 16), steelMat);
        r2.position.set(0.08, 0.06, 0);
        g.add(r1, r2);
        break;
      }
      case 'KEVLAR': {
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.09, 0.2, 6), accentMat);
        plate.scale.set(1, 1, 0.35);
        plate.position.y = 0.06;
        g.add(plate);
        break;
      }
      case 'REVERSE_MAGNET': {
        const mag = this.createMagnetMesh();
        mag.position.y = 0.06;
        g.add(mag);
        break;
      }
      case 'FAKE_PAINT': {
        const can = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.2, 12), accentMat);
        can.position.y = 0.05;
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.065, 0.06, 12), steelMat);
        cap.position.y = 0.17;
        g.add(can, cap);
        break;
      }
      case 'RIGGED_DICE': {
        const die1 = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.13), accentMat);
        die1.position.set(-0.06, 0.06, 0);
        die1.rotation.set(0.4, 0.5, 0.2);
        const die2 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), steelMat);
        die2.position.set(0.09, 0.04, 0.04);
        die2.rotation.set(0.2, 0.9, 0.5);
        g.add(die1, die2);
        break;
      }
      case 'PANIC_BUTTON': {
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.07, 0.2), steelMat);
        base.position.y = 0.01;
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(0.09, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
          accentMat,
        );
        dome.position.y = 0.045;
        g.add(base, dome);
        break;
      }
    }
    return g;
  }

  private showShellInspectionTray(batch: ShellType[]): void {
    this.shellDisplayGroup.clear();
    this.shellDisplayTimer = 1.9;

    const sorted = [...batch].sort((a, b) => (a === b ? 0 : a === 'LIVE' ? -1 : 1));
    const spacing = 0.24;
    const startX = -((sorted.length - 1) * spacing) / 2;

    for (let i = 0; i < sorted.length; i += 1) {
      const shell = sorted[i];
      const casing = this.createShellMesh(shell);
      casing.position.set(startX + i * spacing, TABLE_Y + 0.34, 0.85);
      casing.rotation.x = 0.25;
      this.shellDisplayGroup.add(casing);
    }
  }

  private createShellMesh(shell: ShellType): THREE.Group {
    const g = new THREE.Group();
    const brass = new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.9, roughness: 0.2 });
    const hull = new THREE.MeshStandardMaterial({
      color: shell === 'LIVE' ? '#dc2626' : '#2563eb',
      emissive: shell === 'LIVE' ? '#991b1b' : '#1d4ed8',
      emissiveIntensity: 0.75,
      roughness: 0.35,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.07, 12), brass);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.17, 12), hull);
    body.position.y = 0.12;
    g.add(base, body);
    return g;
  }

  private spawnEjectedShell(shell: ShellType): void {
    const mesh = this.createShellMesh(shell);
    mesh.position.set(0, TABLE_Y + 0.36, 0);
    this.fxContainer.add(mesh);

    const angle = this.revolverCurrentYaw + Math.PI / 2 + (Math.random() - 0.5) * 0.5;
    this.ejectedShells.push({
      mesh,
      velocity: new THREE.Vector3(Math.sin(angle) * 2.1, 2.2 + Math.random() * 0.6, Math.cos(angle) * 2.1),
      rotVel: new THREE.Vector3(9 + Math.random() * 6, 6, 8),
      life: 2.8,
    });
  }

  private spawnSparks(origin: THREE.Vector3, colorHex: string, count = 18): void {
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    const geo = new THREE.BoxGeometry(0.035, 0.035, 0.035);
    for (let i = 0; i < count; i += 1) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      this.fxContainer.add(mesh);
      this.sparks.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 4.2,
          1.2 + Math.random() * 2.6,
          (Math.random() - 0.5) * 4.2,
        ),
        life: 0.45 + Math.random() * 0.35,
      });
    }
  }

  private aimRevolverAtPlayer(targetId: string): void {
    const target = this.engine.getPlayerById(targetId);
    if (!target || !this.lastState) return;

    const { worldPos } = this.getSeatPosition(target.seatIndex, this.lastState.players.length);
    const yaw = Math.atan2(worldPos.x, worldPos.z);
    this.revolverTargetYaw = yaw;
    this.revolverTargetLift = 0.32;
    this.hammerCockAmount = 1.0;
    this.laserActive = true;

    if (target.isBot) {
      this.triggerBotAnim(target.id, 'cower', 1.6);
      this.cameraDirector.focusOnPoint(worldPos);
    } else {
      this.cameraDirector.setMode('FOCUS_REVOLVER');
    }
  }

  private syncStateVisuals(state: GameStateDTO): void {
    this.lastState = state;
    const botCount = state.players.filter((p) => p.isBot).length;
    if (this.seatRigs.size !== botCount || this.seatRigs.has('preview-1')) {
      this.rebuildSeats(state.players);
    }

    const inLobbyOrOver = state.phase === 'LOBBY' || state.phase === 'GAME_OVER';
    this.dealPlaqueGroup.visible = inLobbyOrOver;

    const human = state.players[0];
    if (human) {
      this.rebuildPlayerItemTotems(human);
      this.playerMagnetProp.visible = human.reverseMagnet && !human.eliminated;

      // Update Diegetic 3D Player Score & HP Badge right on the felt!
      if (!inLobbyOrOver) {
        const hs = calculateHandScore(human.cards);
        const hpHearts = '♥'.repeat(Math.max(0, human.hp)) + '♡'.repeat(Math.max(0, human.maxHp - human.hp));
        const scoreTitle = human.busted ? `BUST ${hs.total}` : hs.hasJoker ? 'JOKER 21' : `HAND ${hs.total}`;
        const badgeColor = human.busted ? '#ef4444' : hs.total === 21 ? '#22c55e' : '#38bdf8';
        updateFloatingLabel(this.playerScoreLabel, scoreTitle, `HP ${hpHearts}`, badgeColor);
        this.playerScoreLabel.sprite.visible = true;
      } else {
        this.playerScoreLabel.sprite.visible = false;
      }
    }

    const anySawed = state.players.some((p) => !p.eliminated && p.sawed);
    this.barrelExtension.visible = !anySawed;

    for (const player of state.players) {
      const rig = this.seatRigs.get(player.id);
      if (!rig) continue;
      rig.armorHalo.visible = player.armor && !player.eliminated;
      rig.magnetProp.visible = player.reverseMagnet && !player.eliminated;
      rig.cuffProp.visible = player.handcuffed && !player.eliminated;
      rig.eyeLeft.visible = !player.eliminated;
      rig.eyeRight.visible = !player.eliminated;
    }

    if (state.phase !== 'TARGET_SELECT') {
      this.validTargetIds.clear();
      this.canShootSelf = false;
      this.selfShotGroup.visible = false;
    }

    // Show 3D HIT / STAND floating labels ONLY during Player 1's active turn!
    const isHumanTurn =
      state.phase === 'PLAYER_TURN' &&
      state.players[state.currentTurnIndex]?.id === 'human' &&
      !human?.eliminated &&
      !human?.stood &&
      !human?.busted;
    this.hitLabel.sprite.visible = Boolean(isHumanTurn);
    this.standLabel.sprite.visible = Boolean(isHumanTurn);
  }

  private bindEngineEvents(): void {
    this.unsubs.push(
      this.engine.events.on('GAME_INITIALIZED', ({ state }) => {
        this.dealPlaqueGroup.visible = false;
        this.rebuildSeats(state.players);
        this.clearAllCards();
        this.syncStateVisuals(state);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('GAME_RESTORED', ({ state }) => {
        this.dealPlaqueGroup.visible = false;
        this.rebuildSeats(state.players);
        this.clearAllCards();
        for (const p of state.players) {
          p.cards.forEach((c, idx) => this.spawnDealtCard(p.id, c, idx, state.players.length));
        }
        this.syncStateVisuals(state);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('ROUND_STARTED', ({ state }) => {
        this.clearAllCards();
        this.revolverTargetLift = 0.08;
        this.hammerCockAmount = 0;
        this.laserActive = false;
        this.cameraDirector.setMode('FOCUS_REVOLVER');
        this.syncStateVisuals(state);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('SHELL_BATCH_REVEALED', ({ batch }) => {
        this.showShellInspectionTray(batch);
        this.cylinderSpinVel = 14.0;
      }),
    );

    this.unsubs.push(
      this.engine.events.on('CARD_DEALT', ({ playerId, card }) => {
        const player = this.engine.getPlayerById(playerId);
        if (!player) return;
        this.spawnDealtCard(playerId, card, Math.max(0, player.cards.length - 1), this.engine.players.length);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TURN_STARTED', ({ player }) => {
        this.shellDisplayGroup.clear();
        this.shellDisplayTimer = 0;
        this.revolverTargetLift = 0.08;
        this.hammerCockAmount = 0;
        this.laserActive = false;
        if (player.isBot) {
          const rig = this.seatRigs.get(player.id);
          if (rig) this.cameraDirector.focusOnPoint(rig.worldPos);
        } else if (this.cameraDirector.getMode() !== 'TACTICAL_TOP') {
          this.cameraDirector.setMode('TABLE_OVERVIEW');
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('ITEM_USED', ({ itemId, ejectedShell }) => {
        if (itemId === 'MAGNIFIER') {
          this.cameraDirector.setMode('FOCUS_REVOLVER');
        } else if (itemId === 'BEER' && ejectedShell) {
          this.spawnEjectedShell(ejectedShell);
        } else if (itemId === 'SAW') {
          this.barrelExtension.visible = false;
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.34, 0.3), '#f97316', 24);
          this.cameraDirector.addTrauma(0.22);
        } else if (itemId === 'INVERTER') {
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.28, 0), '#a855f7', 22);
        } else if (itemId === 'FAKE_PAINT') {
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.3, 0), '#ec4899', 22);
        } else if (itemId === 'RIGGED_DICE') {
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.28, 0.9), '#14b8a6', 20);
        } else if (itemId === 'PANIC_BUTTON') {
          this.cylinderSpinVel = 24.0;
          this.emergencyPulse = 0.85;
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVERSE_MAGNET_TRIGGERED', () => {
        this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.35, 0), '#f43f5e', 30);
        this.cameraDirector.addTrauma(0.32);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TARGET_SELECT_REQUIRED', ({ validTargetIds, canShootSelf, purpose }) => {
        this.validTargetIds = new Set(validTargetIds);
        this.canShootSelf = canShootSelf && purpose === 'TURRET_FIRE';
        this.selfShotGroup.visible = this.canShootSelf;
        this.revolverTargetLift = 0.28;
        this.laserActive = true;
        this.cameraDirector.setMode('TABLE_OVERVIEW');
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_AIMING', ({ targetId }) => {
        this.selfShotGroup.visible = false;
        this.aimRevolverAtPlayer(targetId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_FIRED', ({ shell, targetId, sawedBonus, eliminated }) => {
        this.hammerCockAmount = 0;
        this.laserActive = false;
        this.cylinderSpinVel = 7.0;
        this.spawnEjectedShell(shell);

        if (shell === 'LIVE') {
          this.revolverRecoil = sawedBonus ? 0.45 : 0.28;
          this.muzzleFlashLife = 0.18;
          this.emergencyPulse = 1.0;
          this.cameraDirector.addTrauma(targetId === 'human' ? 0.95 : sawedBonus ? 0.72 : 0.52);
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.44, 0), '#ffaa33', 28);
          this.triggerBotAnim(targetId, 'hit', 1.4);
        } else {
          this.revolverRecoil = 0.06;
          this.cameraDirector.addTrauma(0.12);
          if (!eliminated) {
            this.triggerBotAnim(targetId, 'celebrate', 1.6);
          }
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('GAME_OVER', ({ victory }) => {
        this.setDealPlaqueText(
          victory ? 'VICTORY · SURVIVOR' : 'ELIMINATED',
          'TAP HERE TO PLAY AGAIN',
          true,
        );
        this.cameraDirector.setMode('TABLE_OVERVIEW');
      }),
    );

    this.unsubs.push(
      this.engine.events.on('STATE_UPDATED', ({ state }) => {
        this.syncStateVisuals(state);
      }),
    );
  }

  private bindDomEvents(): void {
    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
  }

  private handleResize = (): void => {
    const w = Math.max(this.container.clientWidth, window.innerWidth);
    const h = Math.max(this.container.clientHeight, window.innerHeight);
    this.cameraDirector.setAspect(w / h);
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  };

  private updatePointerFromEvent(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this.isDragging = true;
    this.dragMoved = false;
    this.pointerDownPos.set(e.clientX, e.clientY);
    this.updatePointerFromEvent(e);
    this.updateRaycastHover();
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.isDragging) {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) > 10) {
        this.dragMoved = true;
        this.cameraDirector.addDragOffset(-e.movementX * 0.008, e.movementY * 0.006);
      }
    }
    this.updatePointerFromEvent(e);
    this.cameraDirector.setMouseNdc(this.pointer.x, this.pointer.y);
    this.updateRaycastHover();
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    if (this.dragMoved) return;

    this.updatePointerFromEvent(e);
    this.updateRaycastHover();

    if (this.hoveredAction === 'DEAL') {
      this.callbacks.onClickDeal();
      return;
    }
    if (this.hoveredAction === 'SELF_SHOT') {
      this.callbacks.onClickTarget('human');
      return;
    }
    if (this.hoveredSeatId && this.validTargetIds.has(this.hoveredSeatId)) {
      this.callbacks.onClickTarget(this.hoveredSeatId);
      return;
    }
    if (this.hoveredItemIndex !== null) {
      this.callbacks.onClickItem(this.hoveredItemIndex);
      return;
    }
    if (this.hoveredAction === 'HIT') {
      this.callbacks.onClickHit();
      return;
    }
    if (this.hoveredAction === 'STAND') {
      this.callbacks.onClickStand();
    }
  };

  private updateRaycastHover(): void {
    this.raycaster.setFromCamera(this.pointer, this.cameraDirector.camera);
    this.hoveredSeatId = null;
    this.hoveredItemIndex = null;
    this.hoveredAction = null;

    // 0. Deal Contract Plaque in Lobby / Game Over
    if (this.dealPlaqueGroup.visible) {
      const dealHits = this.raycaster.intersectObject(this.dealPlaqueCollider, false);
      if (dealHits.length > 0) {
        this.hoveredAction = 'DEAL';
        this.renderer.domElement.style.cursor = 'pointer';
        this.callbacks.onHoverHint('TAP TABLE CONTRACT TO DEAL IN');
        return;
      }
    }

    const state = this.lastState;
    if (!state) return;

    // 1. Target Selection (3D Self-Shot Token + 3D Opponent Silhouettes)
    if (state.phase === 'TARGET_SELECT') {
      if (this.canShootSelf && this.selfShotGroup.visible) {
        const selfHits = this.raycaster.intersectObject(this.selfShotCollider, false);
        if (selfHits.length > 0) {
          this.hoveredAction = 'SELF_SHOT';
          this.revolverTargetYaw = 0; // Point straight at player!
          this.renderer.domElement.style.cursor = 'crosshair';
          this.callbacks.onHoverHint('SELF-SHOT GAMBLE — BLANK GRANTS EXTRA SHOT + BONUS DAMAGE!');
          return;
        }
      }

      if (this.validTargetIds.size > 0) {
        const colliders: THREE.Object3D[] = [];
        const colliderMap = new Map<THREE.Object3D, SeatRig>();
        for (const id of this.validTargetIds) {
          const rig = this.seatRigs.get(id);
          if (rig) {
            colliders.push(rig.hitCollider);
            colliderMap.set(rig.hitCollider, rig);
          }
        }
        const hits = this.raycaster.intersectObjects(colliders, false);
        if (hits.length > 0) {
          const rig = colliderMap.get(hits[0].object);
          if (rig) {
            this.hoveredSeatId = rig.playerId;
            this.revolverTargetYaw = Math.atan2(rig.worldPos.x, rig.worldPos.z);
            this.renderer.domElement.style.cursor = 'crosshair';
            const player = this.engine.getPlayerById(rig.playerId);
            this.callbacks.onHoverHint(
              state.pendingTargetPurpose === 'HANDCUFFS'
                ? `TAP TO CUFF ${player?.name ?? ''}`
                : `TAP TO FIRE TURRET AT ${player?.name ?? ''}`,
            );
            return;
          }
        }
      }
    }

    // 2. Player 1's 3D Table Items (usable on Player Turn AND during Turret Target Select!)
    const canUseItems =
      (state.phase === 'PLAYER_TURN' && state.players[state.currentTurnIndex]?.id === 'human') ||
      (state.phase === 'TARGET_SELECT' && state.pendingTargetPurpose === 'TURRET_FIRE' && state.turretControllerId === 'human');

    if (canUseItems && this.itemTotems.length > 0) {
      const itemColliders = this.itemTotems.map((t) => t.collider);
      const itemHits = this.raycaster.intersectObjects(itemColliders, false);
      if (itemHits.length > 0) {
        const totem = this.itemTotems.find((t) => t.collider === itemHits[0].object);
        if (totem) {
          this.hoveredItemIndex = totem.itemIndex;
          this.renderer.domElement.style.cursor = 'pointer';
          const meta = ITEM_CATALOG[totem.itemId];
          this.callbacks.onHoverHint(`${meta.icon} ${meta.name.toUpperCase()} — ${meta.description}`);
          return;
        }
      }
    }

    // 3. 3D Card Shoe (HIT) & 3D Brass Bell (STAND) during human turn
    const isHumanTurn =
      state.phase === 'PLAYER_TURN' && state.players[state.currentTurnIndex]?.id === 'human';

    if (isHumanTurn) {
      const propHits = this.raycaster.intersectObjects(
        [this.cardShoeCollider, this.standBellCollider],
        false,
      );
      if (propHits.length > 0) {
        if (propHits[0].object === this.cardShoeCollider) {
          this.hoveredAction = 'HIT';
          this.renderer.domElement.style.cursor = 'pointer';
          this.callbacks.onHoverHint('HIT — DRAW NEXT CARD FROM THE 3D SHOE');
          return;
        }
        if (propHits[0].object === this.standBellCollider) {
          this.hoveredAction = 'STAND';
          this.renderer.domElement.style.cursor = 'pointer';
          this.callbacks.onHoverHint('STAND — LOCK IN YOUR HAND FOR TURRET CONTROL');
          return;
        }
      }
    }

    this.renderer.domElement.style.cursor = 'grab';
    this.callbacks.onHoverHint(null);
  }

  private startLoop(): void {
    const tick = (): void => {
      this.animFrameId = requestAnimationFrame(tick);
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const elapsed = this.clock.elapsedTime;
      this.updateScene(dt, elapsed);
      this.composer.render();
    };
    tick();
  }

  private updateScene(dt: number, elapsed: number): void {
    this.cameraDirector.update(dt, elapsed);
    this.crtPass.uniforms.uTime.value = elapsed;
    this.crtPass.uniforms.uTrauma.value = this.cameraDirector.getTrauma();

    // Swinging industrial lamp
    this.pendantPivot.rotation.z = Math.sin(elapsed * 0.85) * 0.055;
    this.pendantPivot.rotation.x = Math.cos(elapsed * 0.62) * 0.032;
    const flicker = Math.sin(elapsed * 31.0) > 0.96 ? 0.88 : 1.0;
    this.mainSpotLight.intensity = 46 * flicker;

    // Emergency crimson pulse & muzzle flash
    if (this.emergencyPulse > 0) {
      this.emergencyPulse = Math.max(0, this.emergencyPulse - dt * 1.6);
      this.emergencyLight.intensity = this.emergencyPulse * 14;
    } else {
      this.emergencyLight.intensity = 0;
    }

    if (this.muzzleFlashLife > 0) {
      this.muzzleFlashLife = Math.max(0, this.muzzleFlashLife - dt);
      const norm = this.muzzleFlashLife / 0.18;
      this.muzzleLight.intensity = norm * 35;
      (this.muzzleCone.material as THREE.MeshBasicMaterial).opacity = norm * 0.92;
      this.muzzleCone.scale.setScalar(0.8 + norm * 0.5);
    } else {
      this.muzzleLight.intensity = 0;
      (this.muzzleCone.material as THREE.MeshBasicMaterial).opacity = 0;
    }

    // Dust drift
    const dustPos = this.dustPoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dustPos.count; i += 1) {
      let y = dustPos.getY(i) + dt * 0.08;
      if (y > 6.2) y = 1.0;
      dustPos.setY(i, y);
    }
    dustPos.needsUpdate = true;

    // Automated turret idle sweep in lobby, or target lock during game
    if (!this.lastState || this.lastState.phase === 'LOBBY') {
      this.revolverTargetYaw = Math.sin(elapsed * 0.55) * 1.1;
      this.laserActive = true;
    }

    let yawDiff = this.revolverTargetYaw - this.revolverCurrentYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.revolverCurrentYaw += yawDiff * Math.min(1, dt * 8.5);
    this.revolverPivot.rotation.y = this.revolverCurrentYaw;

    this.revolverCurrentLift += (this.revolverTargetLift - this.revolverCurrentLift) * Math.min(1, dt * 6.5);
    this.revolverRecoil = Math.max(0, this.revolverRecoil - dt * 2.4);

    this.revolverPivot.position.y = TABLE_Y + 0.16 + this.revolverCurrentLift;
    this.revolverBody.position.z = -this.revolverRecoil * 0.35;
    this.revolverBody.rotation.x = -this.revolverRecoil * 0.85;

    // Turret base ring & laser sight glow
    const laserMat = this.laserBeam.material as THREE.MeshBasicMaterial;
    laserMat.opacity = this.laserActive ? 0.55 + Math.sin(elapsed * 18) * 0.2 : 0.0;
    (this.turretRing.material as THREE.MeshBasicMaterial).opacity = this.laserActive
      ? 0.65 + Math.sin(elapsed * 8) * 0.25
      : 0.22;

    if (this.cylinderSpinVel > 0.05) {
      this.cylinderGroup.rotation.z += this.cylinderSpinVel * dt;
      this.cylinderSpinVel *= Math.exp(-dt * 3.2);
    }
    this.hammerMesh.rotation.x = THREE.MathUtils.lerp(
      this.hammerMesh.rotation.x,
      -this.hammerCockAmount * 0.65,
      dt * 10,
    );

    // Floating 3D Deal Plaque & Self-Shot token gentle bob
    if (this.dealPlaqueGroup.visible) {
      this.dealPlaqueLabel.sprite.position.y = 0.46 + Math.sin(elapsed * 2.6) * 0.04;
    }
    if (this.selfShotGroup.visible) {
      this.selfShotGroup.position.y = TABLE_Y + 0.1 + Math.sin(elapsed * 4.0) * 0.035;
    }

    // Shell inspection tray
    if (this.shellDisplayTimer > 0) {
      this.shellDisplayTimer -= dt;
      this.shellDisplayGroup.children.forEach((child, i) => {
        child.rotation.y = elapsed * 2.2 + i * 0.5;
        child.position.y = TABLE_Y + 0.34 + Math.sin(elapsed * 4 + i) * 0.04;
      });
      if (this.shellDisplayTimer <= 0) {
        this.shellDisplayGroup.clear();
      }
    }

    // Flying 3D dealt cards
    for (let i = this.flyingCards.length - 1; i >= 0; i -= 1) {
      const fc = this.flyingCards[i];
      fc.progress = Math.min(1, fc.progress + dt * 3.4);
      const t = 1 - Math.pow(1 - fc.progress, 3);
      fc.mesh.position.lerpVectors(fc.startPos, fc.endPos, t);
      fc.mesh.position.y += Math.sin(t * Math.PI) * 0.42;
      fc.mesh.rotation.y = fc.endRotY * t;
      fc.mesh.rotation.z = Math.PI * (1 - t);
      if (fc.progress >= 1) {
        fc.mesh.rotation.z = 0;
        this.flyingCards.splice(i, 1);
      }
    }

    // Ejected shell casings
    for (let i = this.ejectedShells.length - 1; i >= 0; i -= 1) {
      const es = this.ejectedShells[i];
      es.life -= dt;
      es.velocity.y -= 9.8 * dt;
      es.mesh.position.addScaledVector(es.velocity, dt);
      es.mesh.rotation.x += es.rotVel.x * dt;
      es.mesh.rotation.y += es.rotVel.y * dt;
      es.mesh.rotation.z += es.rotVel.z * dt;
      if (es.mesh.position.y < TABLE_Y + 0.06) {
        es.mesh.position.y = TABLE_Y + 0.06;
        es.velocity.y *= -0.35;
        es.velocity.x *= 0.65;
        es.velocity.z *= 0.65;
        es.rotVel.multiplyScalar(0.6);
      }
      if (es.life <= 0) {
        this.fxContainer.remove(es.mesh);
        this.ejectedShells.splice(i, 1);
      }
    }

    // Sparks
    for (let i = this.sparks.length - 1; i >= 0; i -= 1) {
      const sp = this.sparks[i];
      sp.life -= dt;
      sp.velocity.y -= 8.0 * dt;
      sp.mesh.position.addScaledVector(sp.velocity, dt);
      sp.mesh.scale.setScalar(Math.max(0.01, sp.life * 1.5));
      if (sp.life <= 0) {
        this.fxContainer.remove(sp.mesh);
        this.sparks.splice(i, 1);
      }
    }

    // Interactive 3D Item Totems
    for (const totem of this.itemTotems) {
      const isHover = this.hoveredItemIndex === totem.itemIndex;
      const desiredY = totem.baseY + (isHover ? 0.14 : Math.sin(elapsed * 2.4 + totem.itemIndex) * 0.025);
      totem.group.position.y += (desiredY - totem.group.position.y) * Math.min(1, dt * 10);
      totem.group.children[0].rotation.y += dt * (isHover ? 2.8 : 0.75);
    }

    // Card Shoe & Stand Bell glow pulses
    const isHumanTurn =
      this.lastState?.phase === 'PLAYER_TURN' &&
      this.lastState.players[this.lastState.currentTurnIndex]?.id === 'human';
    (this.cardShoeGlow.material as THREE.MeshBasicMaterial).opacity = isHumanTurn
      ? this.hoveredAction === 'HIT'
        ? 0.95
        : 0.42 + Math.sin(elapsed * 3.8) * 0.18
      : 0.05;
    (this.standBellGlow.material as THREE.MeshBasicMaterial).opacity = isHumanTurn
      ? this.hoveredAction === 'STAND'
        ? 0.95
        : 0.42 + Math.sin(elapsed * 3.8 + 1.2) * 0.18
      : 0.05;

    // Reactive 3D Opponent Animations (cowering under table, celebrating, hit recoil) + Live CRT Monitors
    this.monitorTimer += dt;
    const shouldRefreshMonitors = this.monitorTimer >= 0.065;
    if (shouldRefreshMonitors) this.monitorTimer = 0;

    if (this.lastState) {
      const activeId = this.lastState.players[this.lastState.currentTurnIndex]?.id;
      for (const player of this.lastState.players) {
        const rig = this.seatRigs.get(player.id);
        if (!rig) continue;

        if (rig.animTimer > 0) {
          rig.animTimer -= dt;
          if (rig.animTimer <= 0) rig.animState = 'idle';
        }

        if (player.eliminated) {
          rig.avatarGroup.rotation.x = THREE.MathUtils.lerp(rig.avatarGroup.rotation.x, 0.92, dt * 5);
          rig.avatarGroup.position.y = THREE.MathUtils.lerp(rig.avatarGroup.position.y, -0.45, dt * 5);
          rig.avatarGroup.position.x = 0;
        } else if (rig.animState === 'cower') {
          // Funny duck behind the table rim while shaking!
          rig.avatarGroup.position.y = THREE.MathUtils.lerp(rig.avatarGroup.position.y, -0.52, dt * 9);
          rig.avatarGroup.position.x = Math.sin(elapsed * 54 + player.seatIndex) * 0.045;
          rig.avatarGroup.rotation.x = THREE.MathUtils.lerp(rig.avatarGroup.rotation.x, 0.25, dt * 8);
        } else if (rig.animState === 'celebrate') {
          // Happy bounce!
          rig.avatarGroup.position.y = Math.abs(Math.sin(elapsed * 11)) * 0.24;
          rig.avatarGroup.rotation.z = Math.sin(elapsed * 11) * 0.12;
          rig.avatarGroup.rotation.x = 0;
        } else if (rig.animState === 'hit') {
          // Violent backward slam!
          rig.avatarGroup.rotation.x = THREE.MathUtils.lerp(rig.avatarGroup.rotation.x, -0.48, dt * 10);
          rig.avatarGroup.position.x = Math.sin(elapsed * 60) * 0.06;
        } else {
          rig.avatarGroup.position.y = THREE.MathUtils.lerp(
            rig.avatarGroup.position.y,
            Math.sin(elapsed * 1.8 + player.seatIndex) * 0.025,
            dt * 6,
          );
          rig.avatarGroup.rotation.x = THREE.MathUtils.lerp(rig.avatarGroup.rotation.x, 0, dt * 6);
          rig.avatarGroup.rotation.z = THREE.MathUtils.lerp(rig.avatarGroup.rotation.z, 0, dt * 6);
          rig.avatarGroup.position.x = player.panic ? Math.sin(elapsed * 42 + player.seatIndex) * 0.025 : 0;
        }

        const isTargetable = this.validTargetIds.has(player.id);
        const isHover = this.hoveredSeatId === player.id;
        const ringMat = rig.targetRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = isTargetable ? (isHover ? 0.95 : 0.48 + Math.sin(elapsed * 6) * 0.28) : 0;
        rig.targetRing.scale.setScalar(isHover ? 1.18 : 1.0);

        if (rig.armorHalo.visible) {
          rig.armorHalo.rotation.z = elapsed * 1.4;
        }

        if (shouldRefreshMonitors) {
          renderBotMonitor(
            rig.monitorSurface,
            player,
            player.id === activeId && this.lastState.phase === 'PLAYER_TURN',
            player.id === this.lastState.turretControllerId &&
              (this.lastState.phase === 'TURRET_CONTROL' || this.lastState.phase === 'TARGET_SELECT'),
            isTargetable,
            isHover,
            elapsed,
          );
        }
      }
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.animFrameId);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    for (const unsub of this.unsubs) unsub();
    this.renderer.dispose();
  }
}
