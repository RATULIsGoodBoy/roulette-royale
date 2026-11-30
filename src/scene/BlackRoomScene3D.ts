import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { generateCharacterAppearance } from '../core/CharacterGenerator.ts';
import { calculateHandScore, GameEngine } from '../core/GameEngine.ts';
import {
  CARD_PHASE_ONLY_ITEMS,
  ITEM_CATALOG,
  type Card,
  type CharacterAppearance,
  type GameStateDTO,
  type ItemId,
  type PlayerState,
  type ShellType,
} from '../core/Types.ts';
import { CameraDirector, type CameraMode, type UserCameraPreference } from './CameraDirector.ts';
import { CrtPostShader } from './CrtPostShader.ts';
import {
  createBrushedSteelTexture,
  createCardBackTexture,
  createCardFaceTexture,
  createConcreteWallTexture,
  createFloorGrateTexture,
  createMicroTagSprite,
  createRailPlaqueSurface,
  createSpeechBubbleSprite,
  createTableFeltTexture,
  createWoodGrainTexture,
  renderRailPlaque,
  type RailPlaqueSurface,
} from './ProceduralAssets.ts';

interface FlyingCard {
  mesh: THREE.Mesh;
  playerId: string;
  cardIndex: number;
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  endRotY: number;
  faceDown: boolean;
  progress: number;
}

interface TableCard {
  mesh: THREE.Mesh;
  playerId: string;
  cardIndex: number;
  faceDown: boolean;
  targetRotX: number;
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

type BotAnimState = 'idle' | 'cower' | 'celebrate' | 'hit' | 'talk';

interface SeatRig {
  playerId: string;
  seatIndex: number;
  angle: number;
  worldPos: THREE.Vector3;
  cardAnchor: THREE.Vector3;
  group: THREE.Group;
  chairGroup: THREE.Group;
  upperBodyGroup: THREE.Group;
  headGroup: THREE.Group;
  plaqueGroup: THREE.Group;
  plaqueSurface: RailPlaqueSurface;
  targetRing: THREE.Mesh;
  armorHalo: THREE.Mesh;
  magnetProp: THREE.Group;
  cuffProp: THREE.Group;
  hitCollider: THREE.Mesh;
  eyeMeshes: THREE.Mesh[];
  speechSprite: THREE.Sprite | null;
  speechTimer: number;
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
const TABLE_RADIUS = 2.75;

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

  // Shared Gritty PBR Materials
  private gunmetalMat!: THREE.MeshStandardMaterial;
  private darkIronMat!: THREE.MeshStandardMaterial;
  private brassMat!: THREE.MeshStandardMaterial;
  private walnutMat!: THREE.MeshStandardMaterial;
  private leatherMat!: THREE.MeshStandardMaterial;

  // Lighting & Atmosphere (NO low hanging lamp geometry blocking camera!)
  private mainSpotLight!: THREE.SpotLight;
  private volumetricBeam!: THREE.Mesh;
  private muzzleLight!: THREE.PointLight;
  private emergencyLight!: THREE.PointLight;
  private dustPoints!: THREE.Points;
  private muzzleFlashLife = 0;
  private emergencyPulse = 0;

  // 30-Part Automated Tactical Shotgun/Revolver Turret Rig
  private turretRing!: THREE.Mesh;
  private revolverPivot = new THREE.Group();
  private revolverBody = new THREE.Group();
  private cylinderGroup = new THREE.Group();
  private boltCarrier!: THREE.Mesh;
  private barrelShroudExt!: THREE.Group;
  private hammerMesh!: THREE.Mesh;
  private muzzleCone!: THREE.Mesh;
  private laserBeam!: THREE.Mesh;
  private laserDot!: THREE.Mesh;

  private revolverTargetYaw = 0;
  private revolverCurrentYaw = 0;
  private revolverTargetPitch = 0;
  private revolverCurrentPitch = 0;
  private revolverRecoil = 0;
  private cylinderSpinVel = 0;
  private hammerCockAmount = 0;
  private laserActive = false;

  // Shell inspection display tray
  private shellDisplayGroup = new THREE.Group();
  private shellDisplayTimer = 0;

  // Interactive 3D Table Props (Grounded, gritty, no giant cartoon signs!)
  private cardShoeCollider!: THREE.Mesh;
  private cardShoeRing!: THREE.Mesh;
  private standBellCollider!: THREE.Mesh;
  private standBellRing!: THREE.Mesh;
  private selfShotGroup = new THREE.Group();
  private selfShotCollider!: THREE.Mesh;
  private canShootSelf = false;

  // Player 1 Rail Plaque (Diegetic HP + Hand Score embedded right in front of you!)
  private playerPlaqueSurface!: RailPlaqueSurface;
  private playerPlaqueMesh!: THREE.Mesh;
  private playerMagnetProp!: THREE.Group;
  private playerArmorProp!: THREE.Group;
  private playerCuffProp!: THREE.Group;

  // Dynamic entities
  private seatRigs = new Map<string, SeatRig>();
  private seatContainer = new THREE.Group();
  private cardContainer = new THREE.Group();
  private itemContainer = new THREE.Group();
  private fxContainer = new THREE.Group();
  private decalContainer = new THREE.Group();

  private flyingCards: FlyingCard[] = [];
  private tableCards: TableCard[] = [];
  private itemTotems: ItemTotem[] = [];
  private ejectedShells: EjectedShell[] = [];
  private sparks: SparkParticle[] = [];
  private previewSeed = 2026;
  private localViewerId = 'human';

  // Raycasting & Touch/Drag Look
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = new THREE.Vector2();
  private isDragging = false;
  private dragMoved = false;

  private hoveredSeatId: string | null = null;
  private hoveredItemIndex: number | null = null;
  private hoveredAction: 'HIT' | 'STAND' | 'SELF_SHOT' | null = null;
  private validTargetIds = new Set<string>();
  private lastState: GameStateDTO | null = null;
  private plaqueTimer = 0;

  constructor(container: HTMLElement, engine: GameEngine, callbacks: SceneInteractionCallbacks) {
    this.container = container;
    this.engine = engine;
    this.callbacks = callbacks;

    const width = Math.max(container.clientWidth, window.innerWidth);
    const height = Math.max(container.clientHeight, window.innerHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#07080a');
    this.scene.fog = new THREE.FogExp2('#07080a', 0.052);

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
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.cameraDirector.camera));

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.18, 0.35, 0.98);
    this.composer.addPass(this.bloomPass);

    this.crtPass = new ShaderPass(CrtPostShader);
    this.composer.addPass(this.crtPass);

    this.composer.addPass(new OutputPass());

    this.initSharedMaterials();
    this.buildGrittyBunkerEnvironment();
    this.buildIndustrialInterrogationTable();
    this.buildAutomatedTacticalTurret();
    this.buildTableInteractiveProps();
    this.buildAtmosphericDust();

    this.scene.add(this.seatContainer);
    this.scene.add(this.cardContainer);
    this.scene.add(this.itemContainer);
    this.scene.add(this.fxContainer);
    this.scene.add(this.decalContainer);
    this.scene.add(this.shellDisplayGroup);

    this.buildPreviewSeats();

    this.bindEngineEvents();
    this.bindDomEvents();
    this.startLoop();
  }

  private initSharedMaterials(): void {
    const steel = createBrushedSteelTexture();
    const wood = createWoodGrainTexture();

    this.gunmetalMat = new THREE.MeshStandardMaterial({
      color: '#464d57',
      map: steel.map,
      bumpMap: steel.bumpMap,
      bumpScale: 0.015,
      metalness: 0.86,
      roughness: 0.34,
    });

    this.darkIronMat = new THREE.MeshStandardMaterial({
      color: '#22262c',
      map: steel.map,
      bumpMap: steel.bumpMap,
      bumpScale: 0.02,
      metalness: 0.78,
      roughness: 0.48,
    });

    this.brassMat = new THREE.MeshStandardMaterial({
      color: '#b8943c',
      metalness: 0.88,
      roughness: 0.28,
    });

    this.walnutMat = new THREE.MeshStandardMaterial({
      color: '#3f2418',
      map: wood.map,
      bumpMap: wood.bumpMap,
      bumpScale: 0.02,
      roughness: 0.56,
      metalness: 0.1,
    });

    this.leatherMat = new THREE.MeshStandardMaterial({
      color: '#1b1a1c',
      roughness: 0.72,
      metalness: 0.12,
    });
  }

  setCrtEnabled(enabled: boolean): void {
    this.crtPass.uniforms.uCrtEnabled.value = enabled ? 1.0 : 0.0;
  }

  cycleCameraMode(): UserCameraPreference {
    return this.cameraDirector.cycleCameraMode();
  }

  toggleCameraView(): CameraMode {
    return this.cameraDirector.cycleCameraMode();
  }

  setLocalViewerId(playerId: string): void {
    this.localViewerId = playerId;
  }

  previewCharacterSeed(seed: number, seatCount = 4): void {
    this.previewSeed = seed;
    if (!this.lastState || this.lastState.phase === 'LOBBY' || this.lastState.phase === 'GAME_OVER') {
      this.buildPreviewSeats(seatCount);
      if (this.cameraDirector.getPreference() === 'SEATED_POV') {
        this.cameraDirector.setMode('THIRD_PERSON');
      }
    }
  }

  private buildGrittyBunkerEnvironment(): void {
    // Moody, realistic interrogation room lighting (sodium overhead key + cold industrial steel rim)
    const hemi = new THREE.HemisphereLight('#52647a', '#16110d', 0.65);
    this.scene.add(hemi);

    const keyDir = new THREE.DirectionalLight('#ffdfb8', 0.52);
    keyDir.position.set(2.2, 5.8, 3.8);
    this.scene.add(keyDir);

    const coldRim = new THREE.DirectionalLight('#5c82ad', 0.55);
    coldRim.position.set(-4.5, 4.5, -5.0);
    this.scene.add(coldRim);

    // Overhead spotlight positioned high at y=7.8 with NO hanging cone mesh inside camera sightlines!
    this.mainSpotLight = new THREE.SpotLight('#ffda9e', 56, 22, Math.PI / 2.5, 0.7, 1.15);
    this.mainSpotLight.position.set(0, 7.2, 0.1);
    this.mainSpotLight.castShadow = true;
    this.mainSpotLight.shadow.mapSize.set(2048, 2048);
    this.mainSpotLight.shadow.bias = -0.0004;
    this.mainSpotLight.target.position.set(0, TABLE_Y, 0);
    this.scene.add(this.mainSpotLight);
    this.scene.add(this.mainSpotLight.target);

    // Subtle volumetric sodium spotlight god-ray cone (never blocks raycasts or overhead view)
    const beamGeo = new THREE.ConeGeometry(3.65, 6.2, 24, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#ffdfaa',
      transparent: true,
      opacity: 0.036,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.volumetricBeam = new THREE.Mesh(beamGeo, beamMat);
    this.volumetricBeam.position.set(0, 4.1, 0.05);
    this.volumetricBeam.raycast = () => {};
    this.scene.add(this.volumetricBeam);

    const tableFill = new THREE.PointLight('#ffd299', 6.5, 11, 1.3);
    tableFill.position.set(0, 3.3, 0.35);
    this.scene.add(tableFill);

    this.emergencyLight = new THREE.PointLight('#dc2626', 0, 14);
    this.emergencyLight.position.set(0, 4.2, -1.5);
    this.scene.add(this.emergencyLight);

    this.muzzleLight = new THREE.PointLight('#ffaa33', 0, 12);
    this.muzzleLight.position.set(0, TABLE_Y + 0.55, 0);
    this.scene.add(this.muzzleLight);

    // Grimy Textured Concrete Bunker Chamber
    const concrete = createConcreteWallTexture();
    const wallMat = new THREE.MeshStandardMaterial({
      map: concrete.map,
      bumpMap: concrete.bumpMap,
      bumpScale: 0.05,
      roughness: 0.94,
      metalness: 0.06,
      side: THREE.BackSide,
    });
    const room = new THREE.Mesh(new THREE.CylinderGeometry(9.6, 9.6, 8.8, 8, 1, false), wallMat);
    room.position.y = 4.2;
    room.receiveShadow = true;
    this.scene.add(room);

    // Steel grating bunker floor
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(10.0, 16),
      new THREE.MeshStandardMaterial({
        map: createFloorGrateTexture(),
        roughness: 0.78,
        metalness: 0.42,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Heavy structural concrete pillars, rusted horizontal wall pipes, & caged red industrial bulkhead lights
    const pipeMat = new THREE.MeshStandardMaterial({ color: '#3b2b22', roughness: 0.68, metalness: 0.65 });
    const bulkheadGlassMat = new THREE.MeshStandardMaterial({
      color: '#dc2626',
      emissive: '#b91c1c',
      emissiveIntensity: 1.6,
    });
    const amberBulkheadMat = new THREE.MeshStandardMaterial({
      color: '#d97706',
      emissive: '#b45309',
      emissiveIntensity: 1.2,
    });

    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const r = 8.4;
      const px = Math.cos(a) * r;
      const pz = Math.sin(a) * r;

      // Steel I-beam column
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.68, 8.6, 0.68), this.darkIronMat);
      col.position.set(px, 4.2, pz);
      col.lookAt(0, 4.2, 0);
      this.scene.add(col);

      // Caged industrial bulkhead sconce mounted on pillar at eye height
      const sconceGroup = new THREE.Group();
      sconceGroup.position.set(Math.cos(a) * (r - 0.42), 2.85, Math.sin(a) * (r - 0.42));
      sconceGroup.lookAt(0, 2.85, 0);
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 0.14), this.darkIronMat);
      const bulb = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.075, 0.24, 10),
        i % 2 === 0 ? bulkheadGlassMat : amberBulkheadMat,
      );
      bulb.position.z = 0.08;
      sconceGroup.add(housing, bulb);
      this.scene.add(sconceGroup);
    }

    // Horizontal industrial utility pipes ringing the upper bunker wall
    for (const py of [2.1, 3.85, 4.15]) {
      const pipe = new THREE.Mesh(new THREE.TorusGeometry(8.85, 0.085, 10, 24), pipeMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.y = py;
      this.scene.add(pipe);
    }
  }

  private buildIndustrialInterrogationTable(): void {
    const tableGroup = new THREE.Group();

    // Heavy bolted steel pedestal & cross braces
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.25, TABLE_Y - 0.12, 8), this.darkIronMat);
    ped.position.y = (TABLE_Y - 0.12) / 2;
    ped.castShadow = true;
    ped.receiveShadow = true;
    tableGroup.add(ped);

    // Thick weathered dark walnut octagonal apron & padded rail
    const rimOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(TABLE_RADIUS + 0.34, TABLE_RADIUS + 0.24, 0.24, 8),
      this.walnutMat,
    );
    rimOuter.position.y = TABLE_Y - 0.08;
    rimOuter.receiveShadow = true;
    rimOuter.castShadow = true;
    tableGroup.add(rimOuter);

    // Dark leather padded bolster ring (realistic casino rail instead of bright yellow neon!)
    const leatherRail = new THREE.Mesh(
      new THREE.TorusGeometry(TABLE_RADIUS + 0.08, 0.085, 12, 48),
      this.leatherMat,
    );
    leatherRail.rotation.x = Math.PI / 2;
    leatherRail.position.y = TABLE_Y + 0.055;
    leatherRail.receiveShadow = true;
    tableGroup.add(leatherRail);

    // Riveted steel corner brackets around octagon
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.16), this.gunmetalMat);
      bracket.position.set(
        Math.cos(a) * (TABLE_RADIUS + 0.2),
        TABLE_Y + 0.03,
        Math.sin(a) * (TABLE_RADIUS + 0.2),
      );
      bracket.lookAt(0, TABLE_Y + 0.03, 0);
      tableGroup.add(bracket);
    }

    // Worn, stained dark emerald-charcoal felt surface (cleanly above rim -> zero Z-fighting!)
    const feltTex = createTableFeltTexture();
    const feltMat = new THREE.MeshStandardMaterial({
      map: feltTex.map,
      bumpMap: feltTex.bumpMap,
      bumpScale: 0.008,
      roughness: 0.94,
      metalness: 0.02,
    });
    const felt = new THREE.Mesh(
      new THREE.CylinderGeometry(TABLE_RADIUS - 0.01, TABLE_RADIUS - 0.01, 0.06, 48),
      feltMat,
    );
    felt.position.y = TABLE_Y + 0.022;
    felt.receiveShadow = true;
    tableGroup.add(felt);

    // Heavy cast-iron bolted circular turret plate in center (dark gritty steel, NO baby-blue disc!)
    const plateBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.78, 0.07, 16),
      this.darkIronMat,
    );
    plateBase.position.y = TABLE_Y + 0.068;
    plateBase.receiveShadow = true;
    plateBase.castShadow = true;
    tableGroup.add(plateBase);

    // 8 radial steel mounting bolts on turret plate
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 6), this.brassMat);
      bolt.position.set(Math.cos(a) * 0.62, TABLE_Y + 0.11, Math.sin(a) * 0.62);
      tableGroup.add(bolt);
    }

    this.turretRing = new THREE.Mesh(
      new THREE.RingGeometry(0.69, 0.73, 32),
      new THREE.MeshBasicMaterial({ color: '#dc2626', transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
    );
    this.turretRing.rotation.x = -Math.PI / 2;
    this.turretRing.position.y = TABLE_Y + 0.106;
    tableGroup.add(this.turretRing);

    this.scene.add(tableGroup);
  }

  private buildAutomatedTacticalTurret(): void {
    // 30-part detailed automated heavy tactical rotary shotgun/revolver turret!
    this.revolverPivot.position.set(0, TABLE_Y + 0.15, 0);
    this.revolverPivot.scale.setScalar(1.22);
    this.scene.add(this.revolverPivot);

    // 1. Motorized Gimbal Yoke & Hydraulic Pistons
    const gimbalBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.14, 16), this.darkIronMat);
    gimbalBase.position.y = 0.04;
    gimbalBase.castShadow = true;
    this.revolverPivot.add(gimbalBase);

    const copperMat = new THREE.MeshStandardMaterial({ color: '#b45309', metalness: 0.85, roughness: 0.3 });
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 8, 24), copperMat);
    coil.rotation.x = Math.PI / 2;
    coil.position.y = 0.08;
    this.revolverPivot.add(coil);

    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.28, 0.12), this.gunmetalMat);
      arm.position.set(side * 0.14, 0.21, -0.04);
      arm.castShadow = true;
      this.revolverPivot.add(arm);

      const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.22, 8), this.brassMat);
      piston.position.set(side * 0.17, 0.16, -0.14);
      piston.rotation.x = 0.35;
      this.revolverPivot.add(piston);
    }

    // Gun assembly mounted inside gimbal yoke at y = 0.30
    this.revolverBody.position.set(0, 0.3, 0);
    this.revolverPivot.add(this.revolverBody);

    // 2. Heavy Machined Upper & Lower Receiver
    const upperRec = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.13, 0.56), this.gunmetalMat);
    upperRec.position.set(0, 0.08, -0.02);
    upperRec.castShadow = true;
    this.revolverBody.add(upperRec);

    const lowerRec = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.44), this.darkIronMat);
    lowerRec.position.set(0, -0.02, -0.08);
    lowerRec.castShadow = true;
    this.revolverBody.add(lowerRec);

    // Top Picatinny tactical rail with 8 machined ridges
    for (let r = 0; r < 8; r += 1) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.022, 0.036), this.darkIronMat);
      rib.position.set(0, 0.155, -0.22 + r * 0.062);
      this.revolverBody.add(rib);
    }

    // Reciprocating steel bolt carrier (slams back on shot!)
    this.boltCarrier = new THREE.Mesh(new THREE.BoxGeometry(0.185, 0.055, 0.18), this.brassMat);
    this.boltCarrier.position.set(0, 0.09, -0.06);
    this.revolverBody.add(this.boltCarrier);

    // 3. Fluted 6-Chamber Heavy Rotary Drum Cylinder with Visible Brass Shell Bases
    this.cylinderGroup.position.set(0, 0.04, 0.08);
    const drumCore = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.24, 18), this.darkIronMat);
    drumCore.rotation.x = Math.PI / 2;
    drumCore.castShadow = true;
    this.cylinderGroup.add(drumCore);

    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const chamberSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.252, 10), this.gunmetalMat);
      chamberSleeve.rotation.x = Math.PI / 2;
      chamberSleeve.position.set(Math.cos(a) * 0.082, Math.sin(a) * 0.082, 0);
      this.cylinderGroup.add(chamberSleeve);

      const primer = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.258, 10), this.brassMat);
      primer.rotation.x = Math.PI / 2;
      primer.position.set(Math.cos(a) * 0.082, Math.sin(a) * 0.082, 0);
      this.cylinderGroup.add(primer);
    }
    this.revolverBody.add(this.cylinderGroup);

    // 4. Heavy Base Barrel + Under-Barrel Magazine Tube
    const innerBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.48, 16), this.gunmetalMat);
    innerBarrel.rotation.x = Math.PI / 2;
    innerBarrel.position.set(0, 0.095, 0.42);
    innerBarrel.castShadow = true;
    this.revolverBody.add(innerBarrel);

    const magTube = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.42, 12), this.darkIronMat);
    magTube.rotation.x = Math.PI / 2;
    magTube.position.set(0, 0.005, 0.39);
    this.revolverBody.add(magTube);

    // 5. Detachable Ventilated Barrel Shroud + Muzzle Brake (removed when Overcharge Saw is active!)
    this.barrelShroudExt = new THREE.Group();
    const extBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.46, 16), this.gunmetalMat);
    extBarrel.rotation.x = Math.PI / 2;
    extBarrel.position.set(0, 0.095, 0.85);
    extBarrel.castShadow = true;
    this.barrelShroudExt.add(extBarrel);

    // Perforated heat shield rings
    for (let s = 0; s < 5; s += 1) {
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.012, 8, 16), this.darkIronMat);
      collar.position.set(0, 0.095, 0.68 + s * 0.082);
      this.barrelShroudExt.add(collar);
    }

    // Aggressive slotted muzzle brake / compensator
    const muzzleBrake = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.14), this.darkIronMat);
    muzzleBrake.position.set(0, 0.095, 1.12);
    muzzleBrake.castShadow = true;
    this.barrelShroudExt.add(muzzleBrake);

    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.055, 0.05), this.brassMat);
    frontSight.position.set(0, 0.165, 1.12);
    this.barrelShroudExt.add(frontSight);
    this.revolverBody.add(this.barrelShroudExt);

    // 6. Side-Mounted Laser Sight Module + Volumetric Red Laser Beam + Red Target Dot
    const laserPod = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.065, 0.22), this.darkIronMat);
    laserPod.position.set(0.095, 0.05, 0.38);
    this.revolverBody.add(laserPod);

    const emitter = new THREE.Mesh(
      new THREE.SphereGeometry(0.02, 8, 8),
      new THREE.MeshBasicMaterial({ color: '#ff1e38' }),
    );
    emitter.position.set(0.095, 0.05, 0.495);
    this.revolverBody.add(emitter);

    const beamGeo = new THREE.CylinderGeometry(0.006, 0.006, 3.0, 8);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, 1.5);
    this.laserBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: '#ff1e38',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.laserBeam.position.set(0.095, 0.05, 0.5);
    this.revolverBody.add(this.laserBeam);

    this.laserDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 10, 10),
      new THREE.MeshBasicMaterial({ color: '#ff1e38', transparent: true, opacity: 0 }),
    );
    this.laserDot.position.set(0.095, 0.05, 2.75);
    this.revolverBody.add(this.laserDot);

    // 7. Heavy External Hammer + Rugged Walnut/Steel Grip & Stock Stub
    this.hammerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.14, 0.08), this.brassMat);
    this.hammerMesh.position.set(0, 0.16, -0.3);
    this.revolverBody.add(this.hammerMesh);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.32, 0.16), this.walnutMat);
    grip.position.set(0, -0.14, -0.38);
    grip.rotation.x = 0.48;
    grip.castShadow = true;
    this.revolverBody.add(grip);

    const stockPlate = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.18, 0.06), this.darkIronMat);
    stockPlate.position.set(0, 0.02, -0.34);
    this.revolverBody.add(stockPlate);

    // 8. Volumetric Muzzle Flash Cone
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
    this.muzzleCone.position.set(0, 0.095, 1.62);
    this.revolverBody.add(this.muzzleCone);
  }

  private buildTableInteractiveProps(): void {
    // 1. Gritty Weighted Steel Card Shoe (Left-front -> click to HIT)
    const shoeGroup = new THREE.Group();
    shoeGroup.position.set(-1.32, TABLE_Y + 0.14, 1.05);
    shoeGroup.rotation.y = 0.48;

    const shoeBody = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.68), this.darkIronMat);
    shoeBody.castShadow = true;
    shoeGroup.add(shoeBody);

    const deckCard = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.11, 0.5),
      new THREE.MeshStandardMaterial({ map: createCardBackTexture(), roughness: 0.65 }),
    );
    deckCard.position.set(0, 0.105, 0.04);
    shoeGroup.add(deckCard);

    this.cardShoeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.38, 0.44, 24),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.15, side: THREE.DoubleSide }),
    );
    this.cardShoeRing.rotation.x = -Math.PI / 2;
    this.cardShoeRing.position.y = -0.075;
    shoeGroup.add(this.cardShoeRing);

    this.cardShoeCollider = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.5, 0.95),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    shoeGroup.add(this.cardShoeCollider);
    this.scene.add(shoeGroup);

    // 2. Tarnished Brass Stand Bell (Right-front -> click to STAND)
    const bellGroup = new THREE.Group();
    bellGroup.position.set(1.32, TABLE_Y + 0.08, 1.05);

    const bellBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.06, 20), this.darkIronMat);
    bellGroup.add(bellBase);

    const bellDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      this.brassMat,
    );
    bellDome.position.y = 0.02;
    bellDome.castShadow = true;
    bellGroup.add(bellDome);

    const bellBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.065, 12), this.brassMat);
    bellBtn.position.y = 0.23;
    bellGroup.add(bellBtn);

    this.standBellRing = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.36, 24),
      new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.15, side: THREE.DoubleSide }),
    );
    this.standBellRing.rotation.x = -Math.PI / 2;
    this.standBellRing.position.y = -0.015;
    bellGroup.add(this.standBellRing);

    this.standBellCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.42, 0.55, 12),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    bellGroup.add(this.standBellCollider);
    this.scene.add(bellGroup);

    // 3. Heavy Brass Self-Shot Trigger Token (only visible when player wins round & can self-shot gamble!)
    this.selfShotGroup.position.set(0, TABLE_Y + 0.09, 1.15);
    this.selfShotGroup.visible = false;

    const tokenCoin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.3, 0.06, 24),
      new THREE.MeshStandardMaterial({
        color: '#b91c1c',
        emissive: '#7f1d1d',
        emissiveIntensity: 0.7,
        metalness: 0.75,
        roughness: 0.25,
      }),
    );
    this.selfShotGroup.add(tokenCoin);

    const selfTag = createMicroTagSprite('SELF-SHOT', '#facc15');
    selfTag.position.y = 0.26;
    this.selfShotGroup.add(selfTag);

    this.selfShotCollider = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.55, 12),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.selfShotGroup.add(this.selfShotCollider);
    this.scene.add(this.selfShotGroup);

    // 4. Player 1 Diegetic Recessed Rail Plaque (built physically onto the front mahogany rail!)
    this.playerPlaqueSurface = createRailPlaqueSurface();
    const pFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 0.34), this.darkIronMat);
    pFrame.position.set(-1.18, TABLE_Y + 0.09, 2.02);
    pFrame.rotation.y = 0.35;
    this.scene.add(pFrame);

    this.playerPlaqueMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.88, 0.29),
      new THREE.MeshBasicMaterial({ map: this.playerPlaqueSurface.texture }),
    );
    this.playerPlaqueMesh.position.set(-1.18, TABLE_Y + 0.123, 2.02);
    this.playerPlaqueMesh.rotation.order = 'YXZ';
    this.playerPlaqueMesh.rotation.y = 0.35;
    this.playerPlaqueMesh.rotation.x = -Math.PI / 2;
    this.playerPlaqueMesh.visible = false;
    this.scene.add(this.playerPlaqueMesh);

    this.playerMagnetProp = this.createMagnetMesh();
    this.playerMagnetProp.position.set(1.18, TABLE_Y + 0.12, 1.98);
    this.playerMagnetProp.visible = false;
    this.scene.add(this.playerMagnetProp);

    this.playerArmorProp = this.createPlayerRiotShieldMesh();
    this.playerArmorProp.position.set(0, TABLE_Y + 0.14, 1.88);
    this.playerArmorProp.visible = false;
    this.scene.add(this.playerArmorProp);

    this.playerCuffProp = this.createPlayerCuffMesh();
    this.playerCuffProp.position.set(-0.62, TABLE_Y + 0.1, 1.96);
    this.playerCuffProp.visible = false;
    this.scene.add(this.playerCuffProp);
  }

  private createPlayerRiotShieldMesh(): THREE.Group {
    const g = new THREE.Group();
    const plateMat = new THREE.MeshStandardMaterial({
      color: '#14532d',
      emissive: '#16a34a',
      emissiveIntensity: 0.48,
      metalness: 0.72,
      roughness: 0.25,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: '#86efac',
      emissive: '#22c55e',
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.75,
      metalness: 0.2,
      roughness: 0.15,
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 0.05), plateMat);
    body.rotation.x = -0.25;
    body.castShadow = true;

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.075, 0.062), visorMat);
    visor.position.y = 0.045;
    visor.rotation.x = -0.25;

    const trimTop = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.032, 0.068), this.gunmetalMat);
    trimTop.position.y = 0.11;
    trimTop.rotation.x = -0.25;

    const shieldTag = createMicroTagSprite('🛡 ARMOR ACTIVE', '#4ade80');
    shieldTag.position.set(0, 0.25, 0);

    g.add(body, visor, trimTop, shieldTag);
    return g;
  }

  private createPlayerCuffMesh(): THREE.Group {
    const g = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      emissive: '#475569',
      emissiveIntensity: 0.35,
      metalness: 0.9,
      roughness: 0.2,
    });
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 8, 18), steelMat);
    r1.rotation.x = Math.PI / 2;
    r1.position.x = -0.095;
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 8, 18), steelMat);
    r2.rotation.x = Math.PI / 2;
    r2.position.x = 0.095;
    const chain = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.025), steelMat);
    g.add(r1, r2, chain);
    return g;
  }

  private createMagnetMesh(): THREE.Group {
    const g = new THREE.Group();
    const redMat = new THREE.MeshStandardMaterial({
      color: '#dc2626',
      emissive: '#991b1b',
      emissiveIntensity: 0.45,
      metalness: 0.72,
      roughness: 0.28,
    });
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.028, 10, 20, Math.PI), redMat);
    arc.rotation.x = Math.PI / 2;
    const t1 = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.07), this.gunmetalMat);
    t1.position.set(-0.11, 0, 0.035);
    const t2 = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.07), this.gunmetalMat);
    t2.position.set(0.11, 0, 0.035);
    g.add(arc, t1, t2);
    return g;
  }

  private buildAtmosphericDust(): void {
    const count = 180;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 8.5;
      positions[i * 3 + 1] = 1.1 + Math.random() * 4.5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 8.5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: '#e6c99c',
      size: 0.018,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(geo, mat);
    this.scene.add(this.dustPoints);
  }

  private buildPreviewSeats(seatCount = 4): void {
    const previewPlayers: PlayerState[] = [];
    for (let i = 0; i < seatCount; i += 1) {
      const isBot = i > 0;
      const appearance = generateCharacterAppearance(this.previewSeed + (isBot ? 7919 : 0), i, isBot, isBot ? undefined : 'YOU');
      previewPlayers.push({
        id: isBot ? `preview-${i}` : 'human',
        name: isBot ? `${appearance.codename} ${appearance.title}` : `${appearance.codename} // YOU`,
        seatIndex: i,
        isBot,
        archetype: i % 4 === 1 ? 'AGGRESSIVE' : i % 4 === 2 ? 'TACTICAL' : i % 4 === 3 ? 'CAUTIOUS' : 'HIGH_ROLLER',
        accentColor: appearance.accentColor,
        appearance,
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
      });
    }
    this.rebuildSeats(previewPlayers);
    for (const p of previewPlayers) {
      const rig = this.seatRigs.get(p.id);
      if (rig) renderRailPlaque(rig.plaqueSurface, p, false, false, false, false, false);
    }
  }

  private getSeatPosition(
    seatIndex: number,
    totalPlayers: number,
  ): { angle: number; worldPos: THREE.Vector3; cardAnchor: THREE.Vector3 } {
    let angle = Math.PI / 2;
    if (seatIndex > 0) {
      const botCount = Math.max(1, totalPlayers - 1);
      const span = Math.min(Math.PI * 1.12, botCount * 0.58);
      const startAngle = -Math.PI / 2 - span / 2;
      const t = botCount === 1 ? 0.5 : (seatIndex - 1) / (botCount - 1);
      angle = startAngle + t * span;
    }
    const worldPos = new THREE.Vector3(
      Math.cos(angle) * (TABLE_RADIUS + 0.78),
      TABLE_Y,
      Math.sin(angle) * (TABLE_RADIUS + 0.78),
    );
    const cardAnchor = new THREE.Vector3(
      Math.cos(angle) * (TABLE_RADIUS - 0.88),
      TABLE_Y + 0.068,
      Math.sin(angle) * (TABLE_RADIUS - 0.88),
    );
    return { angle, worldPos, cardAnchor };
  }

  private buildProceduralMask(
    headGroup: THREE.Group,
    appearance: CharacterAppearance,
    metalMat: THREE.Material,
  ): THREE.Mesh[] {
    const eyeMat = new THREE.MeshBasicMaterial({ color: appearance.accentColor });
    const eyes: THREE.Mesh[] = [];

    switch (appearance.maskStyle) {
      case 'ONI_DEMON': {
        const face = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.14), metalMat);
        face.position.set(0, -0.02, 0.17);
        headGroup.add(face);
        for (const side of [-1, 1]) {
          const horn = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.24, 6), this.brassMat);
          horn.position.set(side * 0.13, 0.24, 0.14);
          horn.rotation.z = -side * 0.35;
          horn.rotation.x = 0.28;
          headGroup.add(horn);

          const eye = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.028, 0.03), eyeMat);
          eye.position.set(side * 0.085, 0.05, 0.245);
          eye.rotation.z = side * 0.26;
          headGroup.add(eye);
          eyes.push(eye);

          const fang = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.075, 5), this.brassMat);
          fang.position.set(side * 0.075, -0.14, 0.24);
          headGroup.add(fang);
        }
        break;
      }
      case 'GAS_RESPIRATOR': {
        const maskBody = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.13), this.darkIronMat);
        maskBody.position.set(0, -0.02, 0.17);
        headGroup.add(maskBody);
        for (const side of [-1, 1]) {
          const goggleRim = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.06, 12), this.brassMat);
          goggleRim.rotation.x = Math.PI / 2;
          goggleRim.position.set(side * 0.085, 0.055, 0.23);
          headGroup.add(goggleRim);

          const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.066, 12), eyeMat);
          lens.rotation.x = Math.PI / 2;
          lens.position.set(side * 0.085, 0.055, 0.232);
          headGroup.add(lens);
          eyes.push(lens);

          const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.07, 0.14, 10), metalMat);
          canister.rotation.z = side * 0.55;
          canister.rotation.x = Math.PI / 2 - 0.2;
          canister.position.set(side * 0.14, -0.13, 0.22);
          headGroup.add(canister);
        }
        break;
      }
      case 'CYBER_CYCLOPS': {
        const plate = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.34, 0.14), metalMat);
        plate.position.set(0, -0.01, 0.17);
        headGroup.add(plate);
        const visorBar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.048, 0.04), eyeMat);
        visorBar.position.set(0, 0.05, 0.245);
        headGroup.add(visorBar);
        eyes.push(visorBar);
        const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.34, 6), this.brassMat);
        antenna.position.set(0.2, 0.22, -0.04);
        headGroup.add(antenna);
        break;
      }
      case 'SKULL_PLATE': {
        const boneMat = new THREE.MeshStandardMaterial({
          color: '#cbd5e1',
          roughness: 0.45,
          metalness: 0.52,
        });
        const skullFace = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.13), boneMat);
        skullFace.position.set(0, -0.01, 0.17);
        headGroup.add(skullFace);
        for (const side of [-1, 1]) {
          const socket = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), eyeMat);
          socket.position.set(side * 0.08, 0.05, 0.23);
          headGroup.add(socket);
          eyes.push(socket);
        }
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.07, 4), this.darkIronMat);
        nose.position.set(0, -0.03, 0.24);
        headGroup.add(nose);
        for (let t = -2; t <= 2; t += 1) {
          const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.055, 0.03), this.darkIronMat);
          tooth.position.set(t * 0.045, -0.14, 0.235);
          headGroup.add(tooth);
        }
        break;
      }
      case 'WELDER_CAGE': {
        const shield = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.38, 0.15), metalMat);
        shield.position.set(0, -0.01, 0.17);
        headGroup.add(shield);
        const glowSlot = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.075, 0.03), eyeMat);
        glowSlot.position.set(0, 0.05, 0.245);
        headGroup.add(glowSlot);
        eyes.push(glowSlot);
        for (const bx of [-0.07, 0, 0.07]) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.11, 0.045), this.brassMat);
          bar.position.set(bx, 0.05, 0.255);
          headGroup.add(bar);
        }
        break;
      }
      case 'BALLISTIC_VISOR':
      default: {
        const faceplate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.12), metalMat);
        faceplate.position.set(0, -0.02, 0.17);
        faceplate.rotation.x = 0.12;
        headGroup.add(faceplate);
        const brow = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.09, 0.18), this.darkIronMat);
        brow.position.set(0, 0.12, 0.16);
        headGroup.add(brow);
        const respirator = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.14, 8), this.darkIronMat);
        respirator.rotation.x = Math.PI / 2;
        respirator.position.set(0, -0.14, 0.22);
        headGroup.add(respirator);
        for (const side of [-1, 1]) {
          const eye = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.026, 0.03), eyeMat);
          eye.position.set(side * 0.082, 0.04, 0.235);
          eye.rotation.z = side * 0.12;
          headGroup.add(eye);
          eyes.push(eye);
        }
        break;
      }
    }

    return eyes;
  }

  private buildProceduralHeadgear(
    headGroup: THREE.Group,
    appearance: CharacterAppearance,
    coatMat: THREE.Material,
  ): void {
    const bandMat = new THREE.MeshStandardMaterial({
      color: appearance.accentColor,
      emissive: appearance.accentColor,
      emissiveIntensity: 0.35,
      roughness: 0.4,
    });

    switch (appearance.headgear) {
      case 'FEDORA_NOIR': {
        const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.03, 18), coatMat);
        brim.position.set(0, 0.21, 0.02);
        brim.rotation.x = 0.08;
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, 0.22, 14), coatMat);
        crown.position.set(0, 0.32, 0.01);
        crown.rotation.x = 0.08;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.228, 0.232, 0.045, 14), bandMat);
        band.position.set(0, 0.24, 0.015);
        band.rotation.x = 0.08;
        headGroup.add(brim, crown, band);
        break;
      }
      case 'COMBAT_HOOD': {
        const cowl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.48, 0.46), coatMat);
        cowl.position.set(0, 0.04, -0.04);
        headGroup.add(cowl);
        break;
      }
      case 'SPIKED_CROWN': {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.028, 8, 18), this.brassMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, 0.22, 0);
        headGroup.add(ring);
        for (let i = 0; i < 6; i += 1) {
          const a = (i / 6) * Math.PI * 2;
          const spike = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.18, 5), this.brassMat);
          spike.position.set(Math.cos(a) * 0.2, 0.31, Math.sin(a) * 0.2);
          headGroup.add(spike);
        }
        break;
      }
      case 'OFFICER_CAP': {
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.2, 0.14, 14), coatMat);
        top.position.set(0, 0.25, 0);
        const peak = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 0.18), this.leatherMat);
        peak.position.set(0, 0.18, 0.21);
        peak.rotation.x = 0.22;
        const badge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.03), bandMat);
        badge.position.set(0, 0.25, 0.22);
        headGroup.add(top, peak, badge);
        break;
      }
      case 'NONE':
      default:
        break;
    }
  }

  private rebuildSeats(players: PlayerState[]): void {
    this.seatContainer.clear();
    this.seatRigs.clear();

    const total = players.length;
    for (const player of players) {
      const appearance =
        player.appearance ?? generateCharacterAppearance(this.previewSeed, player.seatIndex, player.isBot, player.name);

      const { angle, worldPos, cardAnchor } = this.getSeatPosition(player.seatIndex, total);
      const group = new THREE.Group();
      group.position.copy(worldPos);
      group.lookAt(0, TABLE_Y, 0);

      // 1. High-Back Riveted Steel Interrogation Chair (hidden in 1st-person for viewer seat!)
      const chairGroup = new THREE.Group();
      const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.35, 0.1), this.darkIronMat);
      chairBack.position.set(0, 0.78, -0.42);
      chairBack.castShadow = true;
      chairGroup.add(chairBack);

      const chairHeadrest = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.28, 0.14), this.leatherMat);
      chairHeadrest.position.set(0, 1.34, -0.36);
      chairGroup.add(chairHeadrest);
      group.add(chairGroup);

      // 2. Procedurally Generated Articulated Syndicate Character (for ALL seats including Seat 0!)
      const upperBodyGroup = new THREE.Group();
      const coatMat = new THREE.MeshStandardMaterial({
        color: appearance.coatColor,
        roughness: 0.84,
        metalness: 0.12,
      });
      const metalMat = new THREE.MeshStandardMaterial({
        color: appearance.metalColor,
        roughness: 0.36,
        metalness: 0.82,
      });

      const chest = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.82, 0.42), coatMat);
      chest.position.set(0, 0.42, -0.06);
      chest.castShadow = true;
      upperBodyGroup.add(chest);

      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.22, 8), this.leatherMat);
      collar.position.set(0, 0.84, -0.05);
      upperBodyGroup.add(collar);

      for (const side of [-1, 1]) {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.76, 0.44), this.leatherMat);
        strap.position.set(side * 0.18, 0.44, -0.05);
        strap.rotation.z = side * 0.14;
        upperBodyGroup.add(strap);

        const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.34), metalMat);
        shoulder.position.set(side * 0.46, 0.68, -0.02);
        shoulder.rotation.z = -side * 0.22;
        shoulder.castShadow = true;
        upperBodyGroup.add(shoulder);

        const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.095, 0.56, 8), coatMat);
        upperArm.position.set(side * 0.48, 0.4, 0.14);
        upperArm.rotation.x = 0.58;
        upperArm.castShadow = true;
        upperBodyGroup.add(upperArm);

        const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.48, 8), coatMat);
        forearm.position.set(side * 0.38, 0.16, 0.44);
        forearm.rotation.x = Math.PI / 2 - 0.12;
        forearm.rotation.z = side * 0.28;
        upperBodyGroup.add(forearm);

        const glove = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.16), this.leatherMat);
        glove.position.set(side * 0.28, 0.12, 0.66);
        upperBodyGroup.add(glove);
      }

      // 3. Procedural Head, Mask & Headgear
      const headGroup = new THREE.Group();
      headGroup.position.set(0, 1.12, -0.02);

      const cranium = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.38), this.darkIronMat);
      cranium.castShadow = true;
      headGroup.add(cranium);

      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.08, 10), this.brassMat);
        ear.rotation.z = Math.PI / 2;
        ear.position.set(side * 0.2, 0.02, 0.02);
        headGroup.add(ear);
      }

      const eyeMeshes = this.buildProceduralMask(headGroup, appearance, metalMat);
      this.buildProceduralHeadgear(headGroup, appearance, coatMat);

      upperBodyGroup.add(headGroup);
      group.add(upperBodyGroup);

      // 4. Compact Tabletop LED Rail Plaque (hidden on Seat 0 since Seat 0 uses recessed front rail plaque)
      const plaqueGroup = new THREE.Group();
      const plaqueSurface = createRailPlaqueSurface();
      const plaqueBase = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.36, 0.1), this.darkIronMat);
      plaqueBase.position.set(0, 0.24, 0.78);
      plaqueBase.rotation.x = -0.24;
      plaqueBase.castShadow = true;
      plaqueGroup.add(plaqueBase);

      const plaqueScreen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.94, 0.31),
        new THREE.MeshBasicMaterial({ map: plaqueSurface.texture }),
      );
      plaqueScreen.position.set(0, 0.245, 0.835);
      plaqueScreen.rotation.x = -0.24;
      plaqueGroup.add(plaqueScreen);
      plaqueGroup.visible = player.seatIndex !== 0;
      group.add(plaqueGroup);

      // 5. Target Reticle Ring on felt + Status Props
      const targetRing = new THREE.Mesh(
        new THREE.RingGeometry(0.52, 0.64, 28),
        new THREE.MeshBasicMaterial({
          color: '#dc2626',
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
        }),
      );
      targetRing.rotation.x = -Math.PI / 2;
      targetRing.position.set(0, 0.08, 1.02);
      group.add(targetRing);

      const armorHalo = new THREE.Mesh(
        new THREE.TorusGeometry(0.58, 0.028, 10, 32),
        new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.65 }),
      );
      armorHalo.rotation.x = Math.PI / 2;
      armorHalo.position.set(0, 0.45, 0);
      armorHalo.visible = false;
      group.add(armorHalo);

      const magnetProp = this.createMagnetMesh();
      magnetProp.position.set(0.42, 0.13, 0.96);
      magnetProp.visible = false;
      group.add(magnetProp);

      const cuffProp = new THREE.Group();
      const c1 = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.02, 8, 16), this.gunmetalMat);
      c1.position.x = -0.12;
      c1.rotation.x = Math.PI / 2;
      const c2 = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.02, 8, 16), this.gunmetalMat);
      c2.position.x = 0.12;
      c2.rotation.x = Math.PI / 2;
      cuffProp.add(c1, c2);
      cuffProp.position.set(-0.36, 0.13, 0.98);
      cuffProp.visible = false;
      group.add(cuffProp);

      const hitCollider = new THREE.Mesh(
        new THREE.BoxGeometry(1.55, 1.9, 1.45),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitCollider.position.set(0, 0.85, 0.3);
      group.add(hitCollider);

      this.seatContainer.add(group);
      this.seatRigs.set(player.id, {
        playerId: player.id,
        seatIndex: player.seatIndex,
        angle,
        worldPos,
        cardAnchor,
        group,
        chairGroup,
        upperBodyGroup,
        headGroup,
        plaqueGroup,
        plaqueSurface,
        targetRing,
        armorHalo,
        magnetProp,
        cuffProp,
        hitCollider,
        eyeMeshes,
        speechSprite: null,
        speechTimer: 0,
        animState: 'idle',
        animTimer: 0,
      });
    }
  }

  private triggerBotAnim(playerId: string, state: BotAnimState, durationSec = 1.8): void {
    const rig = this.seatRigs.get(playerId);
    if (!rig) return;
    rig.animState = state;
    rig.animTimer = durationSec;
  }

  private showSpeechBubble(playerId: string, text: string): void {
    const rig = this.seatRigs.get(playerId);
    const player = this.engine.getPlayerById(playerId);
    if (!rig || !player) return;

    if (rig.speechSprite) {
      rig.group.remove(rig.speechSprite);
      (rig.speechSprite.material as THREE.SpriteMaterial).map?.dispose();
      rig.speechSprite.material.dispose();
      rig.speechSprite = null;
    }

    const sprite = createSpeechBubbleSprite(player.name, text, player.accentColor);
    const isViewer = playerId === this.getEffectiveViewerId();
    if (isViewer) {
      sprite.scale.set(0.95, 0.33, 1);
      sprite.position.set(0.0, 1.82, 0.2);
    } else {
      sprite.scale.set(1.3, 0.45, 1);
      sprite.position.set(0, 1.88, 0.08);
    }
    rig.group.add(sprite);
    rig.speechSprite = sprite;
    rig.speechTimer = 2.8;
    if (rig.animState === 'idle') {
      this.triggerBotAnim(playerId, 'talk', 0.75);
    }
  }

  private spawnImpactDecal(targetId: string): void {
    const rig = this.seatRigs.get(targetId);
    const pos = rig
      ? rig.cardAnchor.clone().lerp(rig.worldPos, 0.25)
      : new THREE.Vector3(0, TABLE_Y + 0.056, 1.55);
    const decal = new THREE.Mesh(
      new THREE.CircleGeometry(0.18 + Math.random() * 0.14, 14),
      new THREE.MeshBasicMaterial({
        color: '#5c0c10',
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      }),
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(pos.x + (Math.random() - 0.5) * 0.25, TABLE_Y + 0.056, pos.z + (Math.random() - 0.5) * 0.25);
    this.decalContainer.add(decal);
  }

  private clearAllCards(): void {
    this.cardContainer.clear();
    this.flyingCards = [];
    this.tableCards = [];
  }

  private clearPlayerCards(playerId: string): void {
    for (let i = this.flyingCards.length - 1; i >= 0; i -= 1) {
      if (this.flyingCards[i].playerId === playerId) {
        this.cardContainer.remove(this.flyingCards[i].mesh);
        this.flyingCards.splice(i, 1);
      }
    }
    for (let i = this.tableCards.length - 1; i >= 0; i -= 1) {
      if (this.tableCards[i].playerId === playerId) {
        this.cardContainer.remove(this.tableCards[i].mesh);
        this.tableCards.splice(i, 1);
      }
    }
  }

  private getEffectiveViewerId(): string {
    const activeHuman = this.engine.getActiveHumanActorId();
    return activeHuman ?? this.localViewerId;
  }

  private spawnDealtCard(playerId: string, card: Card, cardIndex: number, totalPlayers: number): void {
    const player = this.engine.getPlayerById(playerId);
    if (!player) return;

    const { angle, cardAnchor } = this.getSeatPosition(player.seatIndex, totalPlayers);
    const faceTex = createCardFaceTexture(card);
    const backTex = createCardBackTexture();

    const edgeMat = new THREE.MeshStandardMaterial({ color: '#c8bea8', roughness: 0.85 });
    const faceMat = new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.9, metalness: 0.0 });
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.72, metalness: 0.04 });

    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.012, 0.58),
      [edgeMat, edgeMat, faceMat, backMat, edgeMat, edgeMat],
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const startPos = new THREE.Vector3(-1.32, TABLE_Y + 0.24, 1.05);
    mesh.position.copy(startPos);

    const tangent = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle));
    const offset = (cardIndex - 0.55) * 0.34;
    const endPos = cardAnchor.clone().addScaledVector(tangent, offset);
    endPos.y += cardIndex * 0.008;

    const endRotY = player.seatIndex === 0 ? 0 : -angle + Math.PI / 2;
    const viewerId = this.getEffectiveViewerId();
    const score = calculateHandScore(player.cards).total;
    const faceDown =
      cardIndex === 0 &&
      !this.engine.holeCardsRevealed &&
      player.id !== viewerId &&
      !player.busted &&
      score !== 21;

    this.cardContainer.add(mesh);
    this.flyingCards.push({ mesh, playerId, cardIndex, startPos, endPos, endRotY, faceDown, progress: 0 });
    this.tableCards.push({
      mesh,
      playerId,
      cardIndex,
      faceDown,
      targetRotX: faceDown ? Math.PI : 0,
    });
  }

  private revealHoleCards(onlyPlayerId?: string): void {
    for (const tc of this.tableCards) {
      if (!onlyPlayerId || tc.playerId === onlyPlayerId) {
        tc.faceDown = false;
        tc.targetRotX = 0;
      }
    }
    for (const fc of this.flyingCards) {
      if (!onlyPlayerId || fc.playerId === onlyPlayerId) {
        fc.faceDown = false;
      }
    }
  }

  private rebuildPlayerItemTotems(human: PlayerState): void {
    this.itemContainer.clear();
    this.itemTotems = [];

    const count = human.inventory.length;
    if (count === 0) return;

    const spacing = 0.52;
    const startX = -((count - 1) * spacing) / 2;
    for (let i = 0; i < count; i += 1) {
      const itemId = human.inventory[i];
      const meta = ITEM_CATALOG[itemId];
      const group = new THREE.Group();

      const x = startX + i * spacing;
      const z = 2.24;
      const baseY = TABLE_Y + 0.14;
      group.position.set(x, baseY, z);

      const accentMat = new THREE.MeshStandardMaterial({
        color: meta.color,
        emissive: meta.color,
        emissiveIntensity: 0.25,
        metalness: 0.55,
        roughness: 0.32,
      });

      const propMesh = this.createItemPropMesh(itemId, accentMat);
      group.add(propMesh);

      const baseDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.035, 16), this.darkIronMat);
      baseDisc.position.y = -0.075;
      group.add(baseDisc);

      const collider = new THREE.Mesh(
        new THREE.BoxGeometry(0.44, 0.45, 0.44),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      group.add(collider);

      this.itemContainer.add(group);
      this.itemTotems.push({ itemIndex: i, itemId, group, baseY, collider });
    }
  }

  private createItemPropMesh(itemId: ItemId, accentMat: THREE.Material): THREE.Object3D {
    const g = new THREE.Group();
    switch (itemId) {
      case 'MAGNIFIER': {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.02, 8, 20), this.brassMat);
        ring.position.y = 0.07;
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.08, 16), accentMat);
        lens.position.y = 0.07;
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.15, 8), this.walnutMat);
        handle.position.set(0.08, -0.03, 0);
        handle.rotation.z = 0.7;
        g.add(ring, lens, handle);
        break;
      }
      case 'BEER': {
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 0.17, 12), accentMat);
        const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.055, 0.11, 12), accentMat);
        neck.position.y = 0.13;
        g.add(body, neck);
        break;
      }
      case 'SAW': {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.018), this.gunmetalMat);
        blade.position.y = 0.06;
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.12, 0.04), this.walnutMat);
        handle.position.set(-0.13, 0.04, 0);
        g.add(blade, handle);
        break;
      }
      case 'INVERTER': {
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), accentMat);
        core.position.y = 0.06;
        const coil = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.014, 8, 18), this.brassMat);
        coil.position.y = 0.06;
        coil.rotation.x = Math.PI / 3;
        g.add(core, coil);
        break;
      }
      case 'HANDCUFFS': {
        const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.016, 8, 16), this.gunmetalMat);
        r1.position.set(-0.075, 0.05, 0);
        const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.016, 8, 16), this.gunmetalMat);
        r2.position.set(0.075, 0.05, 0);
        g.add(r1, r2);
        break;
      }
      case 'KEVLAR': {
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.085, 0.18, 6), this.darkIronMat);
        plate.scale.set(1, 1, 0.35);
        plate.position.y = 0.05;
        const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), accentMat);
        badge.position.y = 0.05;
        g.add(plate, badge);
        break;
      }
      case 'REVERSE_MAGNET': {
        const mag = this.createMagnetMesh();
        mag.position.y = 0.05;
        g.add(mag);
        break;
      }
      case 'FAKE_PAINT': {
        const can = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.18, 12), accentMat);
        can.position.y = 0.04;
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.058, 0.055, 12), this.gunmetalMat);
        cap.position.y = 0.15;
        g.add(can, cap);
        break;
      }
      case 'RIGGED_DICE': {
        const d1 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), accentMat);
        d1.position.set(-0.055, 0.05, 0);
        d1.rotation.set(0.4, 0.5, 0.2);
        const d2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), this.brassMat);
        d2.position.set(0.08, 0.04, 0.03);
        d2.rotation.set(0.2, 0.9, 0.5);
        g.add(d1, d2);
        break;
      }
      case 'PANIC_BUTTON': {
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.18), this.darkIronMat);
        base.position.y = 0.01;
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
          accentMat,
        );
        dome.position.y = 0.04;
        g.add(base, dome);
        break;
      }
      case 'ADRENALINE': {
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.2, 12), accentMat);
        barrel.position.y = 0.07;
        barrel.rotation.z = 0.45;
        const plunger = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.1, 8), this.brassMat);
        plunger.position.set(-0.07, 0.17, 0);
        plunger.rotation.z = 0.45;
        const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.009, 0.1, 6), this.gunmetalMat);
        needle.position.set(0.07, -0.04, 0);
        needle.rotation.z = 0.45;
        g.add(barrel, plunger, needle);
        break;
      }
    }
    return g;
  }

  private showShellInspectionTray(batch: ShellType[]): void {
    this.shellDisplayGroup.clear();
    this.shellDisplayTimer = 2.6;

    const sorted = [...batch].sort((a, b) => (a === b ? 0 : a === 'LIVE' ? -1 : 1));
    const spacing = 0.22;
    const startX = -((sorted.length - 1) * spacing) / 2;

    for (let i = 0; i < sorted.length; i += 1) {
      const shell = sorted[i];
      const casing = this.createShellMesh(shell);
      casing.position.set(startX + i * spacing, TABLE_Y + 0.24, 0.96);
      casing.rotation.x = 0.2;
      this.shellDisplayGroup.add(casing);
    }
  }

  private createShellMesh(shell: ShellType): THREE.Group {
    const g = new THREE.Group();
    const hull = new THREE.MeshStandardMaterial({
      color: shell === 'LIVE' ? '#b91c1c' : '#1d4ed8',
      emissive: shell === 'LIVE' ? '#7f1d1d' : '#1e3a8a',
      emissiveIntensity: 0.45,
      roughness: 0.4,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.065, 12), this.brassMat);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.16, 12), hull);
    body.position.y = 0.11;
    g.add(base, body);
    return g;
  }

  private spawnEjectedShell(shell: ShellType): void {
    const mesh = this.createShellMesh(shell);
    mesh.position.set(0, TABLE_Y + 0.55, 0);
    this.fxContainer.add(mesh);

    const angle = this.revolverCurrentYaw + Math.PI / 2 + (Math.random() - 0.5) * 0.5;
    this.ejectedShells.push({
      mesh,
      velocity: new THREE.Vector3(Math.sin(angle) * 1.9, 2.1 + Math.random() * 0.5, Math.cos(angle) * 1.9),
      rotVel: new THREE.Vector3(9 + Math.random() * 6, 6, 8),
      life: 2.8,
    });
  }

  private spawnSparks(origin: THREE.Vector3, colorHex: string, count = 20): void {
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    const geo = new THREE.BoxGeometry(0.03, 0.03, 0.03);
    for (let i = 0; i < count; i += 1) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      this.fxContainer.add(mesh);
      this.sparks.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 3.8,
          1.2 + Math.random() * 2.4,
          (Math.random() - 0.5) * 3.8,
        ),
        life: 0.45 + Math.random() * 0.35,
      });
    }
  }

  private aimRevolverAtPlayer(targetId: string): void {
    const target = this.engine.getPlayerById(targetId);
    if (!target || !this.lastState) return;

    const { worldPos } = this.getSeatPosition(target.seatIndex, this.lastState.players.length);
    this.revolverTargetYaw = Math.atan2(worldPos.x, worldPos.z);
    this.revolverTargetPitch = target.seatIndex === 0 ? -0.22 : -0.14;
    this.hammerCockAmount = 1.0;
    this.laserActive = true;

    this.triggerBotAnim(target.id, 'cower', 2.0);
    if (target.id !== this.getEffectiveViewerId()) {
      this.cameraDirector.focusOnPoint(worldPos);
    } else if (this.cameraDirector.getPreference() === 'SEATED_POV') {
      this.cameraDirector.setMode('AIM_FOCUS');
    }
  }

  private syncStateVisuals(state: GameStateDTO): void {
    this.lastState = state;
    const idsMatch =
      this.seatRigs.size === state.players.length &&
      state.players.every((p) => this.seatRigs.has(p.id));
    if (!idsMatch) {
      this.rebuildSeats(state.players);
    }

    const inLobbyOrOver = state.phase === 'LOBBY' || state.phase === 'GAME_OVER';
    const viewerId = this.getEffectiveViewerId();
    const viewer = state.players.find((p) => p.id === viewerId) ?? state.players[0];

    if (viewer) {
      const rig = this.seatRigs.get(viewer.id);
      if (rig && !inLobbyOrOver) {
        this.cameraDirector.setActiveSeatAngle(rig.angle);
      }
      this.rebuildPlayerItemTotems(viewer);
      this.playerMagnetProp.visible = viewer.reverseMagnet && !viewer.eliminated;
      this.playerArmorProp.visible = viewer.armor && !viewer.eliminated;
      this.playerCuffProp.visible = viewer.handcuffed && !viewer.eliminated;
      this.playerPlaqueMesh.visible = !inLobbyOrOver;
      if (!inLobbyOrOver) {
        const isViewerTurn =
          state.phase === 'PLAYER_TURN' && state.players[state.currentTurnIndex]?.id === viewer.id;
        renderRailPlaque(
          this.playerPlaqueSurface,
          viewer,
          isViewerTurn,
          state.turretControllerId === viewer.id &&
            (state.phase === 'TURRET_CONTROL' || state.phase === 'TARGET_SELECT'),
          false,
          false,
          false,
        );
      }
    }

    const anySawed = state.players.some((p) => !p.eliminated && p.sawed);
    this.barrelShroudExt.visible = !anySawed;

    for (const player of state.players) {
      const rig = this.seatRigs.get(player.id);
      if (!rig) continue;
      rig.armorHalo.visible = player.armor && !player.eliminated;
      rig.magnetProp.visible = player.reverseMagnet && !player.eliminated;
      rig.cuffProp.visible = player.handcuffed && !player.eliminated;
      for (const eye of rig.eyeMeshes) {
        eye.visible = !player.eliminated;
      }
    }

    if (state.holeCardsRevealed) {
      this.revealHoleCards();
    }

    if (state.phase !== 'TARGET_SELECT') {
      this.validTargetIds.clear();
      this.canShootSelf = false;
      this.selfShotGroup.visible = false;
    }
  }

  private bindEngineEvents(): void {
    this.unsubs.push(
      this.engine.events.on('GAME_INITIALIZED', ({ state }) => {
        this.decalContainer.clear();
        this.rebuildSeats(state.players);
        this.clearAllCards();
        this.syncStateVisuals(state);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('GAME_RESTORED', ({ state }) => {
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
        this.revolverTargetPitch = 0;
        this.hammerCockAmount = 0;
        this.laserActive = false;
        this.cameraDirector.restorePreferredMode();
        this.syncStateVisuals(state);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('EXTRA_ROUND_BOSS_ENTERED', () => {
        this.emergencyPulse = 1.0;
        this.cameraDirector.addTrauma(0.5);
        this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.65, -2.5), '#dc2626', 40);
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
      this.engine.events.on('CARDS_SYNCHRONIZED', ({ playerId, cards }) => {
        this.clearPlayerCards(playerId);
        cards.forEach((c, idx) => this.spawnDealtCard(playerId, c, idx, this.engine.players.length));
      }),
    );

    this.unsubs.push(
      this.engine.events.on('PLAYER_BUSTED', ({ playerId }) => {
        this.revealHoleCards(playerId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('PERFECT_21', ({ playerId }) => {
        this.revealHoleCards(playerId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TURRET_WINNER_CROWNED', () => {
        this.revealHoleCards();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('BOT_DIALOGUE', ({ playerId, text }) => {
        this.showSpeechBubble(playerId, text);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TURN_STARTED', ({ player }) => {
        this.shellDisplayGroup.clear();
        this.shellDisplayTimer = 0;
        this.revolverTargetPitch = 0;
        this.hammerCockAmount = 0;
        this.laserActive = false;
        const rig = this.seatRigs.get(player.id);
        if (!player.isBot && rig) {
          this.cameraDirector.setActiveSeatAngle(rig.angle);
          this.cameraDirector.restorePreferredMode();
        } else if (rig) {
          this.cameraDirector.focusOnPoint(rig.worldPos);
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('ITEM_USED', ({ itemId, targetId, ejectedShell }) => {
        if (itemId === 'BEER' && ejectedShell) {
          this.spawnEjectedShell(ejectedShell);
        } else if (itemId === 'SAW') {
          this.barrelShroudExt.visible = false;
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.55, 0.35), '#f97316', 24);
          this.cameraDirector.addTrauma(0.2);
        } else if (itemId === 'KEVLAR') {
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.25, 1.85), '#22c55e', 24);
        } else if (itemId === 'HANDCUFFS' || itemId === 'ADRENALINE') {
          const rig = targetId ? this.seatRigs.get(targetId) : undefined;
          const pos = rig ? rig.worldPos.clone().add(new THREE.Vector3(0, 0.65, 0)) : new THREE.Vector3(0, TABLE_Y + 0.4, 0);
          this.spawnSparks(pos, itemId === 'ADRENALINE' ? '#10b981' : '#cbd5e1', 22);
        } else if (itemId === 'INVERTER') {
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.5, 0), '#a855f7', 20);
        } else if (itemId === 'FAKE_PAINT') {
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.5, 0), '#ec4899', 20);
        } else if (itemId === 'RIGGED_DICE') {
          this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.3, 0.9), '#14b8a6', 18);
        } else if (itemId === 'PANIC_BUTTON') {
          this.cylinderSpinVel = 24.0;
          this.emergencyPulse = 0.85;
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVERSE_MAGNET_TRIGGERED', () => {
        this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.55, 0), '#dc2626', 28);
        this.cameraDirector.addTrauma(0.3);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TARGET_SELECT_REQUIRED', ({ shooterId, validTargetIds, canShootSelf, purpose }) => {
        this.validTargetIds = new Set(validTargetIds);
        this.canShootSelf = canShootSelf && purpose === 'TURRET_FIRE';
        this.selfShotGroup.visible = this.canShootSelf;
        this.laserActive = true;
        const rig = this.seatRigs.get(shooterId);
        if (rig) this.cameraDirector.setActiveSeatAngle(rig.angle);
        this.cameraDirector.restorePreferredMode();
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_AIMING', ({ targetId }) => {
        this.selfShotGroup.visible = false;
        this.aimRevolverAtPlayer(targetId);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_FIRED', ({ shell, targetId, armorBlocked, sawedBonus, eliminated }) => {
        this.hammerCockAmount = 0;
        this.laserActive = false;
        this.cylinderSpinVel = 7.0;
        this.spawnEjectedShell(shell);

        if (shell === 'LIVE') {
          this.revolverRecoil = sawedBonus ? 0.42 : 0.26;
          this.muzzleFlashLife = 0.18;
          if (armorBlocked) {
            const rig = this.seatRigs.get(targetId);
            const impactPos = rig
              ? rig.worldPos.clone().add(new THREE.Vector3(0, 0.72, 0))
              : new THREE.Vector3(0, TABLE_Y + 0.35, 1.78);
            this.spawnSparks(impactPos, '#22c55e', 34);
            this.cameraDirector.addTrauma(0.24);
            this.triggerBotAnim(targetId, 'celebrate', 1.5);
          } else {
            this.emergencyPulse = 0.95;
            this.cameraDirector.addTrauma(targetId === this.getEffectiveViewerId() ? 0.92 : sawedBonus ? 0.68 : 0.48);
            this.spawnSparks(new THREE.Vector3(0, TABLE_Y + 0.55, 0), '#ffaa33', 28);
            this.spawnImpactDecal(targetId);
            this.triggerBotAnim(targetId, 'hit', 1.8);
          }
        } else {
          this.revolverRecoil = 0.05;
          this.cameraDirector.addTrauma(0.1);
          if (!eliminated) this.triggerBotAnim(targetId, 'celebrate', 1.8);
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('GAME_OVER', () => {
        this.cameraDirector.restorePreferredMode();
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
        this.cameraDirector.addDragOffset(-e.movementX * 0.007, e.movementY * 0.005);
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

    if (this.hoveredAction === 'SELF_SHOT') {
      this.callbacks.onClickTarget(this.getEffectiveViewerId());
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
      return;
    }
    if (!this.lastState || this.lastState.phase === 'LOBBY') {
      this.callbacks.onClickDeal();
    }
  };

  private updateRaycastHover(): void {
    this.raycaster.setFromCamera(this.pointer, this.cameraDirector.camera);
    this.hoveredSeatId = null;
    this.hoveredItemIndex = null;
    this.hoveredAction = null;

    const state = this.lastState;
    if (!state || state.phase === 'LOBBY') {
      this.renderer.domElement.style.cursor = 'pointer';
      return;
    }

    const viewerId = this.getEffectiveViewerId();

    if (state.phase === 'TARGET_SELECT') {
      if (this.canShootSelf && this.selfShotGroup.visible) {
        if (this.raycaster.intersectObject(this.selfShotCollider, false).length > 0) {
          this.hoveredAction = 'SELF_SHOT';
          this.revolverTargetYaw = 0;
          this.renderer.domElement.style.cursor = 'crosshair';
          this.callbacks.onHoverHint('SELF-SHOT GAMBLE — CLICK BLANK FOR EXTRA SHOT + BONUS DMG');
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
                ? `CLICK TO CUFF ${player?.name ?? ''}`
                : state.pendingTargetPurpose === 'ADRENALINE'
                  ? `CLICK TO STEAL ITEM FROM ${player?.name ?? ''}`
                  : `CLICK TO FIRE TURRET AT ${player?.name ?? ''}`,
            );
            return;
          }
        }
      }
    }

    const canUseItems =
      (state.phase === 'PLAYER_TURN' && state.players[state.currentTurnIndex]?.id === viewerId) ||
      (state.phase === 'TARGET_SELECT' &&
        state.pendingTargetPurpose === 'TURRET_FIRE' &&
        state.turretControllerId === viewerId);

    if (canUseItems && this.itemTotems.length > 0) {
      const itemHits = this.raycaster.intersectObjects(
        this.itemTotems.map((t) => t.collider),
        false,
      );
      if (itemHits.length > 0) {
        const totem = this.itemTotems.find((t) => t.collider === itemHits[0].object);
        if (totem) {
          const meta = ITEM_CATALOG[totem.itemId];
          const blockedInTurret =
            state.phase === 'TARGET_SELECT' && CARD_PHASE_ONLY_ITEMS.includes(totem.itemId);
          if (blockedInTurret) {
            this.renderer.domElement.style.cursor = 'not-allowed';
            this.callbacks.onHoverHint(`${meta.icon} ${meta.name} — USE DURING CARD DRAW TURN`);
            return;
          }
          this.hoveredItemIndex = totem.itemIndex;
          this.renderer.domElement.style.cursor = 'pointer';
          this.callbacks.onHoverHint(`${meta.icon} ${meta.name}: ${meta.description}`);
          return;
        }
      }
    }

    const isHumanTurn =
      state.phase === 'PLAYER_TURN' && state.players[state.currentTurnIndex]?.id === viewerId;

    if (isHumanTurn) {
      const propHits = this.raycaster.intersectObjects(
        [this.cardShoeCollider, this.standBellCollider],
        false,
      );
      if (propHits.length > 0) {
        if (propHits[0].object === this.cardShoeCollider) {
          this.hoveredAction = 'HIT';
          this.renderer.domElement.style.cursor = 'pointer';
          this.callbacks.onHoverHint('CARD SHOE — CLICK TO HIT (DRAW CARD)');
          return;
        }
        if (propHits[0].object === this.standBellCollider) {
          this.hoveredAction = 'STAND';
          this.renderer.domElement.style.cursor = 'pointer';
          this.callbacks.onHoverHint('BRASS BELL — CLICK TO STAND (HOLD HAND)');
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

    // Subtle overhead sodium flicker + volumetric spotlight cone (hidden in Overhead view!)
    const flicker = Math.sin(elapsed * 29.0) > 0.965 ? 0.88 : 1.0;
    this.mainSpotLight.intensity = 56 * flicker;
    this.volumetricBeam.visible = this.cameraDirector.getPreference() !== 'OVERHEAD';
    (this.volumetricBeam.material as THREE.MeshBasicMaterial).opacity = 0.036 * flicker;

    if (this.emergencyPulse > 0) {
      this.emergencyPulse = Math.max(0, this.emergencyPulse - dt * 1.4);
      this.emergencyLight.intensity = this.emergencyPulse * 14;
    } else {
      this.emergencyLight.intensity = 0;
    }

    if (this.muzzleFlashLife > 0) {
      this.muzzleFlashLife = Math.max(0, this.muzzleFlashLife - dt);
      const norm = this.muzzleFlashLife / 0.18;
      this.muzzleLight.intensity = norm * 38;
      (this.muzzleCone.material as THREE.MeshBasicMaterial).opacity = norm * 0.92;
      this.muzzleCone.scale.setScalar(0.8 + norm * 0.5);
    } else {
      this.muzzleLight.intensity = 0;
      (this.muzzleCone.material as THREE.MeshBasicMaterial).opacity = 0;
    }

    const dustPos = this.dustPoints.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dustPos.count; i += 1) {
      let y = dustPos.getY(i) + dt * 0.06;
      if (y > 5.6) y = 1.1;
      dustPos.setY(i, y);
    }
    dustPos.needsUpdate = true;

    // Automated turret idle sweep in lobby
    if (!this.lastState || this.lastState.phase === 'LOBBY') {
      this.revolverTargetYaw = Math.sin(elapsed * 0.48) * 1.05;
      this.laserActive = true;
    }

    let yawDiff = this.revolverTargetYaw - this.revolverCurrentYaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.revolverCurrentYaw += yawDiff * Math.min(1, dt * 6.5);
    this.revolverPivot.rotation.y = this.revolverCurrentYaw;

    this.revolverCurrentPitch += (this.revolverTargetPitch - this.revolverCurrentPitch) * Math.min(1, dt * 6);
    this.revolverRecoil = Math.max(0, this.revolverRecoil - dt * 2.2);

    this.revolverBody.position.z = -this.revolverRecoil * 0.28;
    this.revolverBody.rotation.x = this.revolverCurrentPitch - this.revolverRecoil * 0.65;
    this.boltCarrier.position.z = -0.06 - this.revolverRecoil * 0.22;

    const laserOpacity = this.laserActive ? 0.55 + Math.sin(elapsed * 18) * 0.2 : 0;
    (this.laserBeam.material as THREE.MeshBasicMaterial).opacity = laserOpacity;
    (this.laserDot.material as THREE.MeshBasicMaterial).opacity = this.laserActive ? 0.9 : 0;
    (this.turretRing.material as THREE.MeshBasicMaterial).opacity = this.laserActive
      ? 0.6 + Math.sin(elapsed * 7) * 0.25
      : 0.18;

    if (this.cylinderSpinVel > 0.05) {
      this.cylinderGroup.rotation.z += this.cylinderSpinVel * dt;
      this.cylinderSpinVel *= Math.exp(-dt * 3.0);
    }
    this.hammerMesh.rotation.x = THREE.MathUtils.lerp(
      this.hammerMesh.rotation.x,
      -this.hammerCockAmount * 0.65,
      dt * 9,
    );

    if (this.selfShotGroup.visible) {
      this.selfShotGroup.position.y = TABLE_Y + 0.09 + Math.sin(elapsed * 3.6) * 0.025;
    }

    if (this.playerArmorProp.visible) {
      this.playerArmorProp.position.y = TABLE_Y + 0.14 + Math.sin(elapsed * 2.8) * 0.012;
    }

    if (this.shellDisplayTimer > 0) {
      this.shellDisplayTimer -= dt;
      this.shellDisplayGroup.children.forEach((child, i) => {
        child.rotation.y = elapsed * 2.0 + i * 0.5;
      });
      if (this.shellDisplayTimer <= 0) this.shellDisplayGroup.clear();
    }

    for (let i = this.flyingCards.length - 1; i >= 0; i -= 1) {
      const fc = this.flyingCards[i];
      fc.progress = Math.min(1, fc.progress + dt * 3.0);
      const t = 1 - Math.pow(1 - fc.progress, 3);
      fc.mesh.position.lerpVectors(fc.startPos, fc.endPos, t);
      fc.mesh.position.y += Math.sin(t * Math.PI) * 0.36;
      fc.mesh.rotation.y = fc.endRotY * t;
      fc.mesh.rotation.z = fc.faceDown ? Math.PI : Math.PI * (1 - t);
      if (fc.progress >= 1) {
        fc.mesh.rotation.z = 0;
        fc.mesh.rotation.x = fc.faceDown ? Math.PI : 0;
        this.flyingCards.splice(i, 1);
      }
    }

    // Smoothly flip hidden Hole Cards face-up when Showdown reveals them!
    for (const tc of this.tableCards) {
      if (Math.abs(tc.mesh.rotation.x - tc.targetRotX) > 0.01) {
        tc.mesh.rotation.x = THREE.MathUtils.lerp(tc.mesh.rotation.x, tc.targetRotX, Math.min(1, dt * 8.5));
      } else {
        tc.mesh.rotation.x = tc.targetRotX;
      }
    }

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

    for (const totem of this.itemTotems) {
      const isHover = this.hoveredItemIndex === totem.itemIndex;
      const desiredY = totem.baseY + (isHover ? 0.1 : Math.sin(elapsed * 2.2 + totem.itemIndex) * 0.015);
      totem.group.position.y += (desiredY - totem.group.position.y) * Math.min(1, dt * 10);
      totem.group.children[0].rotation.y += dt * (isHover ? 2.4 : 0.6);
    }

    const viewerId = this.getEffectiveViewerId();
    const isHumanTurn =
      this.lastState?.phase === 'PLAYER_TURN' &&
      this.lastState.players[this.lastState.currentTurnIndex]?.id === viewerId;
    (this.cardShoeRing.material as THREE.MeshBasicMaterial).opacity = isHumanTurn
      ? this.hoveredAction === 'HIT'
        ? 0.9
        : 0.35 + Math.sin(elapsed * 3.5) * 0.15
      : 0.04;
    (this.standBellRing.material as THREE.MeshBasicMaterial).opacity = isHumanTurn
      ? this.hoveredAction === 'STAND'
        ? 0.9
        : 0.35 + Math.sin(elapsed * 3.5 + 1.2) * 0.15
      : 0.04;

    // Show/hide viewer's own 3D body: hidden in 1st-Person POV (no head clipping), visible in 3rd-Person, Action Cam, Top-Down!
    const camPref = this.cameraDirector.getPreference();
    for (const [pid, rig] of this.seatRigs.entries()) {
      const hideOwnBody = pid === viewerId && camPref === 'SEATED_POV';
      rig.upperBodyGroup.visible = !hideOwnBody;
      rig.chairGroup.visible = !hideOwnBody;

      if (rig.speechSprite) {
        rig.speechTimer -= dt;
        rig.speechSprite.visible = !(pid === viewerId && camPref === 'SEATED_POV');
        rig.speechSprite.position.y = (pid === viewerId ? 1.82 : 1.88) + Math.sin(elapsed * 4.5 + rig.seatIndex) * 0.03;
        if (rig.speechTimer <= 0) {
          rig.group.remove(rig.speechSprite);
          (rig.speechSprite.material as THREE.SpriteMaterial).map?.dispose();
          rig.speechSprite.material.dispose();
          rig.speechSprite = null;
        }
      }
    }

    // Articulated Character Animations (breathing, talk nod, cower duck, recoil hit, celebrate!)
    this.plaqueTimer += dt;
    const refreshPlaques = this.plaqueTimer >= 0.1;
    if (refreshPlaques) this.plaqueTimer = 0;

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
          rig.upperBodyGroup.rotation.x = THREE.MathUtils.lerp(rig.upperBodyGroup.rotation.x, 0.72, dt * 4);
          rig.upperBodyGroup.position.y = THREE.MathUtils.lerp(rig.upperBodyGroup.position.y, -0.32, dt * 4);
        } else if (rig.animState === 'cower') {
          rig.upperBodyGroup.position.y = THREE.MathUtils.lerp(rig.upperBodyGroup.position.y, -0.42, dt * 8);
          rig.upperBodyGroup.position.x = Math.sin(elapsed * 48 + player.seatIndex) * 0.035;
          rig.headGroup.rotation.x = 0.35;
        } else if (rig.animState === 'celebrate') {
          rig.upperBodyGroup.position.y = Math.abs(Math.sin(elapsed * 9)) * 0.16;
          rig.headGroup.rotation.y = Math.sin(elapsed * 8) * 0.25;
        } else if (rig.animState === 'hit') {
          rig.upperBodyGroup.rotation.x = THREE.MathUtils.lerp(rig.upperBodyGroup.rotation.x, -0.42, dt * 10);
          rig.upperBodyGroup.position.x = Math.sin(elapsed * 55) * 0.05;
        } else if (rig.animState === 'talk') {
          rig.headGroup.rotation.x = Math.sin(elapsed * 22) * 0.14;
          rig.upperBodyGroup.position.y = Math.sin(elapsed * 3) * 0.02;
        } else {
          rig.upperBodyGroup.position.y = THREE.MathUtils.lerp(
            rig.upperBodyGroup.position.y,
            Math.sin(elapsed * 1.6 + player.seatIndex) * 0.018,
            dt * 5,
          );
          rig.upperBodyGroup.rotation.x = THREE.MathUtils.lerp(rig.upperBodyGroup.rotation.x, 0, dt * 5);
          rig.upperBodyGroup.position.x = player.panic ? Math.sin(elapsed * 38 + player.seatIndex) * 0.02 : 0;
          rig.headGroup.rotation.y = Math.sin(elapsed * 0.7 + player.seatIndex * 2.1) * 0.22;
          rig.headGroup.rotation.x = THREE.MathUtils.lerp(rig.headGroup.rotation.x, 0.08, dt * 4);
        }

        const isTargetable = this.validTargetIds.has(player.id);
        const isHover = this.hoveredSeatId === player.id;
        const ringMat = rig.targetRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = isTargetable ? (isHover ? 0.92 : 0.45 + Math.sin(elapsed * 6) * 0.25) : 0;

        if (rig.armorHalo.visible) rig.armorHalo.rotation.z = elapsed * 1.2;

        if (refreshPlaques) {
          const hideHole = !this.lastState.holeCardsRevealed && player.id !== viewerId;
          renderRailPlaque(
            rig.plaqueSurface,
            player,
            player.id === activeId && this.lastState.phase === 'PLAYER_TURN',
            player.id === this.lastState.turretControllerId &&
              (this.lastState.phase === 'TURRET_CONTROL' || this.lastState.phase === 'TARGET_SELECT'),
            isTargetable,
            isHover,
            hideHole,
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
