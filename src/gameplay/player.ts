import * as THREE from 'three';
import {
  CORNER_SLIP_MAX_PX,
  FRONT_LANE_Z,
  isTerracePlatform,
  LADDER_FRONT_Z,
  PILLAR_TOP_Z as PHYSICS_PILLAR_TOP_Z,
  PILLAR_VISUAL_FRONT_Z,
  PLATFORM_LIP_PAD_X,
  PLAYER_CLIMB_Z,
  PLAYER_COLLIDER_HZ,
  PLAYER_WALL_HALF_W,
  VINE_ROPE_FRONT_Z,
} from '../physics/physicsWorld';
import type { PhysicsWorld } from '../physics/physicsWorld';
import {
  TILE_SIZE,
  GAME_H,
  FLOOR_Y,
  FLOOR_GAP_W,
  BRIDGE_TILE_W,
  VINE_W,
  VINE_H,
  VINE_STEP,
  LADDER_W,
  LADDER_H,
  LADDER_STEP,
  ROPE_W,
  ROPE_H,
  ROPE_STEP,
  WATER_ART_H,
  platformTopY,
  effectiveSpawn,
  worldWidthPx,
} from '../level/coordinates';
import type { LevelData, PlayerInput } from '../level/types';
import { assetUrl } from '../core/assetBase';
import { applyStylizedClayShading } from '../render/dioramaScene';

export interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlayerPlatform {
  x: number;
  y: number;
  w: number;
  h: number;
  isTerrace: boolean;
}

interface PlayerClimbable {
  x: number;
  y: number;
  tile_count: number;
}

interface PlayerMorphMesh {
  morphTargetDictionary: Record<string, number>;
  morphTargetInfluences: number[];
}

export type PlayerInputLike = Partial<PlayerInput> | null | undefined;

export interface GroundPoundImpact {
  x: number;
  y: number;
  z: number;
  cx: number;
  cy: number;
  shockRadiusPx: number;
  enemiesHit: number;
  budsPopped: number;
}

export interface PlayerCallbacks {
  onJump?: () => void;
  onLand?: (strength: number, surface: string) => void;
  onGroundPound?: (
    impact: GroundPoundImpact,
    cx?: number,
    cy?: number,
    shockRadiusPx?: number,
  ) => void;
  onBounce?: (padIndex: number, tier: string) => void;
  onRoll?: (dir: number) => void;
  onSplashStart?: () => void;
  onFellInGap?: () => void;
}

interface PlayerEntitiesView {
  getFloatPlatforms(): any[];
  getBridges(): any[];
  getBouncepads(): any[];
  getSpikePlatforms(): any[];
  isWonderActive?(): boolean;
  syncBridgePassThrough?(playerFeetY: number, playerVy: number): void;
  syncFloatPassThrough?(playerFeetY: number, playerVy: number): void;
  shatterBridgeAt?(bridgeIdx: number, wxCenter: number): boolean;
  applyGroundPoundShockwave?(cx: number, cy: number, radiusPx: number): { enemiesHit: number; budsPopped: number };
  _spiders?: any[];
  _jumpingSpiders?: any[];
  _wonderBuds?: any[];
  _stompCombo?: number;
  _audioPan?: (x3: number) => number;
  particles?: any;
  audio?: any;
  callbacks?: any;
}

const EMPTY_LIST: readonly any[] = Object.freeze([]);

export const PLAYER_FRAME_W = 48;
export const PLAYER_FRAME_H = 48;
export const PLAYER_PHYS_PAD_X = 15;
export const PLAYER_PHYS_PAD_TOP = 18;
export const PLAYER_FLOOR_SINK = 16;
const PLATFORM_LIP_PAD_PX = PLATFORM_LIP_PAD_X * TILE_SIZE;

export const GRAVITY = 800;
export const JUMP_VY = -325;
export const JUMP_CUT_FACTOR = 0.45;
export const COYOTE_TIME = 0.10;
export const JUMP_BUFFER_TIME = 0.10;
export const FLOAT_PLATFORM_STICK_TOL = 16;

export const APEX_VY_THRESHOLD = 48;
export const APEX_GRAVITY_MULT = 0.88;
export const APEX_AIR_ACCEL_MULT = 1.08;
export const FALL_GRAVITY_MULT = 1.05;
export const MAX_FALL_SPEED = 560;
export const FAST_FALL_GRAVITY_MULT = 1.65;
export const FAST_FALL_MAX_SPEED = 640;
export const FAST_FALL_INIT_VY = 165;
export const GP_DOUBLE_TAP_WINDOW = 0.24;
export const LEDGE_AUTO_VAULT_TOL_PX = 10.5;
export const SQUASH_SPRING_K = 210;
export const SQUASH_SPRING_D = 18.5;

export const SKID_SPEED_THRESHOLD = 115;
export const ROLL_DURATION = 0.34;
export const ROLL_COOLDOWN = 0.28;
export const ROLL_BURST_SPEED = 325;
export const ROLL_MIN_MOVE_SPEED = 55;
export const ROLL_JUMP_SPEED_MULT = 1.16;
export const ROLL_JUMP_FLOURISH_DUR = 0.24;
export const ROLL_COYOTE_WINDOW = 0.08;
export const SPRING_HOLD_BOOST = 1.12;
export const SPRING_FAST_FALL_BOOST = 1.08;
export const SPRING_GROUND_POUND_BOOST = 1.22;
export const VINE_MANTLE_VAULT_VY = -135;
export const SIDE_FLIP_VY_MULT = 1.06;
export const SIDE_FLIP_SPIN_DUR = 0.32;
export const SIDE_FLIP_GRACE_WINDOW = 0.08;
export const TEETER_EDGE_PROBE_PX = 11;
export const GROUND_POUND_SHOCK_RADIUS_PX = 68;
export const CROUCH_MAX_SPEED = 45;
export const DROP_THROUGH_GRACE_TIME = 0.18;
export const BACKFLIP_VY_MULT = 1.10;
export const BACKFLIP_SPIN_DUR = 0.42;
export const BACKFLIP_HORIZ_SPEED = 82;
export const WALL_SLIDE_MAX_VY = 95;
export const WALL_COYOTE_TIME = 0.10;
export const WALL_JUMP_VX = 215;
export const WALL_JUMP_VY = -310;
export const WALL_JUMP_KICK_LOCK = 0.12;
export const TWIRL_DURATION = 0.14;
export const TWIRL_LIFT_VY = -75;
export const WATER_SKIM_WINDOW = 0.18;
export const WATER_SKIM_VY = -315;

export const HURT_TIME = 1.5;
export const KNOCKBACK_GRAB_LOCK = 0.25;
export const PUSH_SPEED = 220;
export const PUSH_VY = -150;

export const CLIMB_SPEED = 80;
export const CLIMB_H_SPEED = 80;
export const CLIMB_GRAB_PAD = 4;

export const SPIKE_PLAT_SRC_H = 11;
export const BOUNCEPAD_ART_X = 16;
export const BOUNCEPAD_ART_W = 16;
export const ACTOR_Z = FRONT_LANE_Z;
export const PILLAR_TOP_Z = PHYSICS_PILLAR_TOP_Z;
export const FLOAT_Z = 0.34;
const RIGHT_YAW = -0.86;
const LEFT_YAW = -Math.PI + 0.86; // -2.2816 rad, swings through -PI/2 front-facing!
const ONE_VEC = new THREE.Vector3(1, 1, 1);
const APEX_POISE_VEC = new THREE.Vector3(1.045, 0.965, 1.045);
const APEX_FLUTTER_VEC = new THREE.Vector3(1.045, 0.965, 1.045);
const FALL_STRETCH_VEC = new THREE.Vector3(0.95, 1.065, 0.95);
const FAST_FALL_TUCK_VEC = new THREE.Vector3(0.88, 1.14, 0.88);
const SKID_BRACE_VEC = new THREE.Vector3(1.08, 0.91, 1.08);
const ROLL_CURL_VEC = new THREE.Vector3(1.16, 0.78, 1.12);
const ROLL_JUMP_TUCK_VEC = new THREE.Vector3(1.08, 0.86, 1.08);
const SIDE_FLIP_TUCK_VEC = new THREE.Vector3(0.94, 1.08, 0.94);
const CROUCH_SQUASH_VEC = new THREE.Vector3(1.18, 0.72, 1.18);
const BACKFLIP_TUCK_VEC = new THREE.Vector3(0.90, 1.12, 0.90);
const WALL_SLIDE_SQUASH_VEC = new THREE.Vector3(0.92, 1.07, 0.94);
const TWIRL_SQUASH_VEC = new THREE.Vector3(1.10, 0.92, 1.10);
const VICTORY_BOUNCE_VEC = new THREE.Vector3(1, 1, 1);
const TEETER_SQUASH_VEC = new THREE.Vector3(1, 1, 1);
const IDLE_BREATHE_VEC = new THREE.Vector3(1, 1, 1);
const MORPH_KEYS = [
  'EyeHappyArc',
  'EyeSurprised',
  'EyeBlink',
  'MouthSmile',
  'MouthOoh',
  'BodyCheekSquash',
  'BrowDetermined',
  'BrowRaised',
] as const;

const DEFAULT_PHYSICS = {
  walk_max_speed: 100,
  run_max_speed: 250,
  walk_ground_accel: 750,
  run_ground_accel: 600,
  ground_friction: 550,
  ground_counter_accel: 100,
  air_accel_walk: 350,
  air_accel_run: 180,
  air_friction: 80,
};

function rectsIntersect(a: Rect2D, b: Rect2D): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

export function createContactShadowTexture() {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([16, 36, 48, 120]), 1, 1);
    tex.needsUpdate = true;
    return tex as unknown as THREE.CanvasTexture;
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  // Warm-teal/indigo Nintendo toy contact-AO cushion (clean crisp core + feathered ambient halo)
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(16, 36, 52, 0.56)');
  grad.addColorStop(0.42, 'rgba(20, 44, 62, 0.36)');
  grad.addColorStop(0.74, 'rgba(26, 52, 70, 0.13)');
  grad.addColorStop(1.0, 'rgba(26, 52, 70, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Playable 60 Hz Super Mango controller with exact C-engine platformer physics
 * and real Blender THREE.AnimationMixer skeletal clip playback.
 */
export class MangoPlayer {
  scene: THREE.Scene;
  physicsWorld: PhysicsWorld | null;
  particles: any;
  audio: any;
  callbacks: PlayerCallbacks;
  wx: number;
  wy: number;
  vx: number;
  vy: number;
  spawnX: number;
  spawnY: number;
  worldW: number;
  onGround: boolean;
  wasOnGround: boolean;
  facingLeft: boolean;
  onVine: boolean;
  vineIndex: number;
  climbSource: number;
  jumpHeld: boolean;
  jumpCutArmed: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  moveDir: number;
  isRunning: boolean;
  airIsRunning: boolean;
  hurtTimer: number;
  physics: typeof DEFAULT_PHYSICS;
  prevFpLandedIdx: number;
  landedFpIdx: number;
  landedBridgeIdx: number;
  landedBouncepadIdx: number;
  _platforms: PlayerPlatform[];
  _floorGaps: number[];
  _vines: PlayerClimbable[];
  _ladders: PlayerClimbable[];
  _ropes: PlayerClimbable[];
  root: THREE.Group;
  visualPivot: THREE.Group;
  modelRoot: THREE.Object3D | null;
  _leafNode: THREE.Object3D | null;
  _leafBaseRotZ: number;
  _lastAppliedLeafOffset: number;
  mixer: THREE.AnimationMixer | null;
  actions: Record<string, THREE.AnimationAction>;
  _actionLookup: Array<{ lower: string; action: THREE.AnimationAction }>;
  clipNames: string[];
  currentClipName: string | null;
  _hasClipGroundPound: boolean;
  _hasClipRun: boolean;
  _hasClipSkid: boolean;
  _hasClipLand: boolean;
  _hasClipWalk: boolean;
  _hasClipIdleFidget: boolean;
  _hasClipDie: boolean;
  _hasClipVictory: boolean;
  _heroPoseOverride: boolean;
  _currentYaw: number;
  _currentLean: number;
  _activeLaneZ: number;
  _currentZ: number;
  _squashScale: THREE.Vector3;
  _squashVel: THREE.Vector3;
  _stepDustTimer: number;
  _footstepSfxTimer: number;
  _climbSfxTimer: number;
  _skidDustTimer: number;
  _jumpTrailTimer: number;
  _jumpTrailBoost: boolean;
  _jumpTrailColor: number;
  _camFocusX: number;
  _animTime: number;
  _blinkHidden: boolean;
  _prevPos3: THREE.Vector3;
  _currPos3: THREE.Vector3;
  _morphMeshes: PlayerMorphMesh[];
  _morphTargets: Record<string, number>;
  _morphCurrent: Record<string, number>;
  _landAnimTimer: number;
  _idleTimer: number;
  _nextFidgetTime: number;
  _fidgetPlaying: boolean;
  _fidgetTimer: number;
  _blinkTimer: number;
  _nextBlinkTime: number;
  isBlinking: boolean;
  _climbRegrabLock: number;
  _climbJumpClearTimer: number;
  _climbClearOriginX: number;
  _downPrev: boolean;
  _runPrev: boolean;
  _airDownTapTimer: number;
  isGroundPounding: boolean;
  _gpWindupTimer: number;
  _gpCooldown: number;
  isFastFalling: boolean;
  isApexFluttering: boolean;
  _apexFlutterTime: number;
  isSkidding: boolean;
  _wasSkidding: boolean;
  _skidGraceTimer: number;
  isSideFlipping: boolean;
  _sideFlipTimer: number;
  isCrouching: boolean;
  isBackflipping: boolean;
  _backflipTimer: number;
  _dropThroughTimer: number;
  isWallSliding: boolean;
  wallSlideDir: number;
  _wallCoyoteTimer: number;
  _wallCoyoteDir: number;
  isWallJumping: boolean;
  _wallJumpKickTimer: number;
  _wallSlideDustTimer: number;
  isMidAirTwirling: boolean;
  _twirlTimer: number;
  _canMidAirTwirl: boolean;
  lastLedgeVaulted: boolean;
  canWaterSkim: boolean;
  _waterSkimTimer: number;
  lastWaterSkimmed: boolean;
  _platformCarryDx: number;
  _platformCarryDy: number;
  _platformVelX: number;
  _platformVelY: number;
  airChainCount: number;
  isRolling: boolean;
  rollDir: number;
  rollTimer: number;
  rollCooldown: number;
  _rollSpinRad: number;
  _rollDustTimer: number;
  isRollJumping: boolean;
  _rollJumpFlourishTimer: number;
  _rollCoyoteTimer: number;
  lastBounceSuperBoosted: boolean;
  lastVineMantled: boolean;
  isTeetering: boolean;
  teeterDir: number;
  _teeterTime: number;
  lastCornerSlipDir: number;
  isDrowning: boolean;
  _drownTimer: number;
  _victoryMode: boolean;
  _victoryJumpDone: boolean;
  _victoryTime: number;
  _shadowTex: THREE.CanvasTexture;
  _shadowGeo: THREE.CircleGeometry;
  _shadowMat: THREE.MeshBasicMaterial;
  _shadowMesh: THREE.Mesh;
  _shadowRingGeo: THREE.RingGeometry;
  _shadowRingMat: THREE.MeshBasicMaterial;
  _shadowRingMesh: THREE.Mesh;
  _ribbonGeo: THREE.BufferGeometry;
  _ribbonMat: THREE.MeshBasicMaterial;
  _ribbonMesh: THREE.Mesh;
  _ribbonPosArr: Float32Array;
  _ribbonColArr: Float32Array;
  _trailPoints: Array<{ x: number; y: number; z: number }>;
  _trailCount: number;
  _trailAlpha: number;
  _trailColorCur: THREE.Color;
  _hitboxOut: Rect2D;
  _climbGrabOut: Rect2D;
  _climbProbeOut: Rect2D;
  _feet3DOut: { x: number; y: number; z: number };
  _center3DOut: { x: number; y: number; z: number };
  _gpImpactOut: GroundPoundImpact;
  _fallbackDisposables: Array<{ dispose(): void }>;
  _disposed: boolean;

  constructor(
    scene: THREE.Scene,
    {
      physics = null,
      particles = null,
      audio = null,
      callbacks = {},
    }: {
      physics?: PhysicsWorld | null;
      particles?: any;
      audio?: any;
      callbacks?: PlayerCallbacks;
    } = {},
  ) {
    this.scene = scene;
    this.physicsWorld = physics;
    this.particles = particles;
    this.audio = audio;
    this.callbacks = callbacks;

    // Logical 2D state (400×300 pixel coordinate space)
    this.wx = 80;
    this.wy = 140;
    this.vx = 0;
    this.vy = 0;
    this.spawnX = 80;
    this.spawnY = 172;
    this.worldW = 1600;

    this.onGround = true;
    this.wasOnGround = true;
    this.facingLeft = false;
    this.onVine = false;
    this.vineIndex = 0;
    this.climbSource = 0; // 0=vine, 1=ladder, 2=rope

    this.jumpHeld = false;
    this.jumpCutArmed = false;
    this.coyoteTimer = COYOTE_TIME;
    this.jumpBufferTimer = 0;
    this.moveDir = 0;
    this.isRunning = false;
    this.airIsRunning = false;
    this.hurtTimer = 0;

    this.physics = { ...DEFAULT_PHYSICS };

    // Per-step support outputs consumed by SandboxEntities
    this.prevFpLandedIdx = -1;
    this.landedFpIdx = -1;
    this.landedBridgeIdx = -1;
    this.landedBouncepadIdx = -1;

    // Static level data references
    this._platforms = [];
    this._floorGaps = [];
    this._vines = [];
    this._ladders = [];
    this._ropes = [];

    // 3D Hierarchy
    this.root = new THREE.Group();
    this.root.name = 'MangoPlayerRoot';
    scene.add(this.root);

    this.visualPivot = new THREE.Group();
    this.visualPivot.name = 'MangoVisualPivot';
    this.root.add(this.visualPivot);

    this.modelRoot = null;
    this._leafNode = null;
    this._leafBaseRotZ = 0;
    this._lastAppliedLeafOffset = 0;
    this.mixer = null;
    this.actions = {};
    this._actionLookup = [];
    this.clipNames = [];
    this.currentClipName = null;
    this._hasClipGroundPound = false;
    this._hasClipRun = false;
    this._hasClipSkid = false;
    this._hasClipLand = false;
    this._hasClipWalk = false;
    this._hasClipIdleFidget = false;
    this._hasClipDie = false;
    this._hasClipVictory = false;
    this._heroPoseOverride = false;

    // Charming 3/4 turn angle (facing +X rotated toward +Z camera)
    this._currentYaw = RIGHT_YAW;
    this._currentLean = 0;
    this._activeLaneZ = ACTOR_Z;
    this._currentZ = ACTOR_Z;
    this._squashScale = new THREE.Vector3(1, 1, 1);
    this._squashVel = new THREE.Vector3(0, 0, 0);
    this._stepDustTimer = 0;
    this._footstepSfxTimer = 0;
    this._climbSfxTimer = 0;
    this._skidDustTimer = 0;
    this._jumpTrailTimer = 0;
    this._jumpTrailBoost = false;
    this._jumpTrailColor = 0xffe87a;
    this._camFocusX = 4.35;
    this._animTime = 0;
    this._blinkHidden = false;

    // Advanced platforming feel, 12-clip state, facial morphs & render interpolation
    this._prevPos3 = new THREE.Vector3(2, 2, ACTOR_Z);
    this._currPos3 = new THREE.Vector3(2, 2, ACTOR_Z);
    this._morphMeshes = [];
    this._morphTargets = {
      EyeHappyArc: 0,
      EyeSurprised: 0,
      EyeBlink: 0,
      MouthSmile: 0,
      MouthOoh: 0,
      BodyCheekSquash: 0,
      BrowDetermined: 0,
      BrowRaised: 0,
    };
    this._morphCurrent = { ...this._morphTargets };
    this._landAnimTimer = 0;
    this._idleTimer = 0;
    this._nextFidgetTime = 32 + Math.random() * 16;
    this._fidgetPlaying = false;
    this._fidgetTimer = 0;
    this._blinkTimer = 0;
    this._nextBlinkTime = 2.6;
    this.isBlinking = false;
    this._climbRegrabLock = 0;
    this._climbJumpClearTimer = 0;
    this._climbClearOriginX = 0;
    this._downPrev = false;
    this._runPrev = false;
    this._airDownTapTimer = 0;
    this.isGroundPounding = false;
    this._gpWindupTimer = 0;
    this._gpCooldown = 0;
    this.isFastFalling = false;
    this.isApexFluttering = false;
    this._apexFlutterTime = 0;
    this.isSkidding = false;
    this._wasSkidding = false;
    this._skidGraceTimer = 0;
    this.isSideFlipping = false;
    this._sideFlipTimer = 0;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this._dropThroughTimer = 0;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this._wallCoyoteDir = 0;
    this.isWallJumping = false;
    this._wallJumpKickTimer = 0;
    this._wallSlideDustTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._canMidAirTwirl = true;
    this.lastLedgeVaulted = false;
    this.canWaterSkim = true;
    this._waterSkimTimer = 0;
    this.lastWaterSkimmed = false;
    this._platformCarryDx = 0;
    this._platformCarryDy = 0;
    this._platformVelX = 0;
    this._platformVelY = 0;
    this.airChainCount = 0;
    this.isRolling = false;
    this.rollDir = 1;
    this.rollTimer = 0;
    this.rollCooldown = 0;
    this._rollSpinRad = 0;
    this._rollDustTimer = 0;
    this.isRollJumping = false;
    this._rollJumpFlourishTimer = 0;
    this._rollCoyoteTimer = 0;
    this.lastBounceSuperBoosted = false;
    this.lastVineMantled = false;
    this.isTeetering = false;
    this.teeterDir = 0;
    this._teeterTime = 0;
    this.lastCornerSlipDir = 0;
    this.isDrowning = false;
    this._drownTimer = 0;
    this._victoryMode = false;
    this._victoryJumpDone = false;
    this._victoryTime = 0;

    // Soft grounded Nintendo toy contact-AO shadow disc (lives in scene root so it rests on surfaces below)
    this._shadowTex = createContactShadowTexture();
    this._shadowGeo = new THREE.CircleGeometry(0.32, 24);
    this._shadowGeo.rotateX(-Math.PI / 2);
    this._shadowMat = new THREE.MeshBasicMaterial({
      map: this._shadowTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this._shadowMesh = new THREE.Mesh(this._shadowGeo, this._shadowMat);
    this._shadowMesh.name = 'MangoContactShadow';
    this._shadowMesh.renderOrder = 2;
    this._shadowMesh.userData.excludeFromAO = true;
    scene.add(this._shadowMesh);

    this._shadowRingGeo = new THREE.RingGeometry(0.24, 0.31, 28);
    this._shadowRingGeo.rotateX(-Math.PI / 2);
    this._shadowRingMat = new THREE.MeshBasicMaterial({
      color: 0xffe27a,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this._shadowRingMesh = new THREE.Mesh(this._shadowRingGeo, this._shadowRingMat);
    this._shadowRingMesh.name = 'MangoShadowTargetRing';
    this._shadowRingMesh.renderOrder = 3;
    this._shadowRingMesh.userData.excludeFromAO = true;
    this._shadowRingMesh.visible = false;
    scene.add(this._shadowRingMesh);

    const ribbonMaxPts = 18;
    const ribbonVertCount = ribbonMaxPts * 2;
    this._ribbonPosArr = new Float32Array(ribbonVertCount * 3);
    this._ribbonColArr = new Float32Array(ribbonVertCount * 3);
    const ribbonIndices = new Uint16Array((ribbonMaxPts - 1) * 6);
    for (let i = 0; i < ribbonMaxPts - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      const base = i * 6;
      ribbonIndices[base] = a;
      ribbonIndices[base + 1] = b;
      ribbonIndices[base + 2] = c;
      ribbonIndices[base + 3] = c;
      ribbonIndices[base + 4] = b;
      ribbonIndices[base + 5] = d;
    }
    this._ribbonGeo = new THREE.BufferGeometry();
    const ribPosAttr = new THREE.BufferAttribute(this._ribbonPosArr, 3);
    ribPosAttr.setUsage(THREE.DynamicDrawUsage);
    const ribColAttr = new THREE.BufferAttribute(this._ribbonColArr, 3);
    ribColAttr.setUsage(THREE.DynamicDrawUsage);
    this._ribbonGeo.setAttribute('position', ribPosAttr);
    this._ribbonGeo.setAttribute('color', ribColAttr);
    this._ribbonGeo.setIndex(new THREE.BufferAttribute(ribbonIndices, 1));
    this._ribbonGeo.setDrawRange(0, 0);
    this._ribbonMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._ribbonMesh = new THREE.Mesh(this._ribbonGeo, this._ribbonMat);
    this._ribbonMesh.name = 'MangoActionRibbon';
    this._ribbonMesh.frustumCulled = false;
    this._ribbonMesh.renderOrder = 14;
    this._ribbonMesh.userData.excludeFromAO = true;
    this._ribbonMesh.visible = false;
    scene.add(this._ribbonMesh);
    this._trailPoints = [];
    for (let i = 0; i < ribbonMaxPts; i++) {
      this._trailPoints.push({ x: 0, y: 0, z: ACTOR_Z });
    }
    this._trailCount = 0;
    this._trailAlpha = 0;
    this._trailColorCur = new THREE.Color(0xffe066);

    this._hitboxOut = { x: 0, y: 0, w: 0, h: 0 };
    this._climbGrabOut = { x: 0, y: 0, w: 0, h: 0 };
    this._climbProbeOut = { x: 0, y: 0, w: 0, h: 0 };
    this._feet3DOut = { x: 0, y: 0, z: ACTOR_Z };
    this._center3DOut = { x: 0, y: 0, z: ACTOR_Z };
    this._gpImpactOut = {
      x: 0,
      y: 0,
      z: ACTOR_Z,
      cx: 0,
      cy: 0,
      shockRadiusPx: GROUND_POUND_SHOCK_RADIUS_PX,
      enemiesHit: 0,
      budsPopped: 0,
    };
    this._fallbackDisposables = [];
    this._disposed = false;
  }

  async loadModel(gltfLoader, url = assetUrl('models/characters/mango.glb')) {
    try {
      const gltf = await gltfLoader.loadAsync(url);
      const model = gltf.scene;
      this._morphMeshes = [];
      this._leafNode = null;
      this._leafBaseRotZ = 0;
      this._lastAppliedLeafOffset = 0;
      let fallbackStemNode: THREE.Object3D | null = null;
      model.traverse((obj) => {
        if (obj.isMesh || obj.isSkinnedMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (obj.isSkinnedMesh) {
            obj.frustumCulled = false;
          }
          if (obj.morphTargetDictionary && obj.morphTargetInfluences) {
            this._morphMeshes.push(obj);
          }
        }
        if (obj.name) {
          const lowerName = obj.name.toLowerCase();
          if (lowerName.includes('stemtip') || lowerName.includes('leaf')) {
            if (!this._leafNode) {
              this._leafNode = obj;
              this._leafBaseRotZ = obj.rotation.z;
            }
          } else if (!fallbackStemNode && lowerName.includes('stem')) {
            fallbackStemNode = obj;
          }
        }
      });
      if (!this._leafNode && fallbackStemNode) {
        this._leafNode = fallbackStemNode;
        this._leafBaseRotZ = fallbackStemNode.rotation.z;
      }

      this._upgradeMangoRuntimeModel(model);

      this.modelRoot = model;
      this.visualPivot.add(model);

      // Bind all real Blender baked GLTF clips (6 core + 6 expressive clips)
      const onceClips = new Set(['hurt', 'land', 'die', 'groundpound', 'idlefidget']);
      if (Array.isArray(gltf.animations) && gltf.animations.length > 0) {
        this.mixer = new THREE.AnimationMixer(model);
        this.actions = {};
        this._actionLookup = [];
        this.clipNames = [];
        for (const clip of gltf.animations) {
          const action = this.mixer.clipAction(clip);
          const key = clip.name.toLowerCase();
          this.actions[key] = action;
          this.actions[clip.name] = action;
          this._actionLookup.push({ lower: key, action });
          this.clipNames.push(clip.name);

          if (onceClips.has(key)) {
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = key !== 'idlefidget';
          } else {
            action.setLoop(THREE.LoopRepeat, Infinity);
          }
        }
        this._hasClipGroundPound = Boolean(this._findAction('groundpound'));
        this._hasClipRun = Boolean(this._findAction('run'));
        this._hasClipSkid = Boolean(this._findAction('skid'));
        this._hasClipLand = Boolean(this._findAction('land'));
        this._hasClipWalk = Boolean(this._findAction('walk'));
        this._hasClipIdleFidget = Boolean(this._findAction('idlefidget'));
        this._hasClipDie = Boolean(this._findAction('die'));
        this._hasClipVictory = Boolean(this._findAction('victory'));
        this._playClip('idle', 0);
      }
      return true;
    } catch (err) {
      console.warn('[MangoPlayer] Failed to load mango.glb, building fallback toy mesh:', err);
      this.modelRoot = this._buildFallbackMango();
      this.visualPivot.add(this.modelRoot);
      return false;
    }
  }

  _upgradeMangoRuntimeModel(model: THREE.Object3D) {
    const bellyGold = new THREE.Color(0xffb24a);
    const bellyMid = new THREE.Color(0xf66f40);
    const bellyCrimson = new THREE.Color(0xea3544);
    const shellEdge = new THREE.Color(0xd9323c);
    const tmpCol = new THREE.Color();

    model.traverse((obj: any) => {
      if (!obj || (!obj.isMesh && !obj.isSkinnedMesh)) return;
      const geo: THREE.BufferGeometry | undefined = obj.geometry;
      const srcMat = obj.material;
      if (!geo || !srcMat || Array.isArray(srcMat)) return;

      const lowerMat = String(srcMat.name || '').toLowerCase();
      if (lowerMat.includes('eyecatch')) {
        const catchMat = new THREE.MeshBasicMaterial({
          name: srcMat.name || 'EyeCatch',
          color: 0xffffff,
          vertexColors: Boolean(geo.getAttribute('color')),
          toneMapped: false,
        });
        this._fallbackDisposables.push(catchMat);
        obj.material = catchMat;
        return;
      }

      const clayMat = new THREE.MeshLambertMaterial({
        name: srcMat.name || 'MangoClay',
        color: srcMat.color ? srcMat.color.clone() : new THREE.Color(0xffffff),
        vertexColors: Boolean(geo.getAttribute('color')),
        map: srcMat.map ?? null,
        normalMap: srcMat.normalMap ?? null,
        emissive: srcMat.emissive ? srcMat.emissive.clone() : new THREE.Color(0x000000),
        emissiveIntensity: typeof srcMat.emissiveIntensity === 'number' ? srcMat.emissiveIntensity : 1,
        transparent: Boolean(srcMat.transparent),
        opacity: typeof srcMat.opacity === 'number' ? srcMat.opacity : 1,
        side: srcMat.side ?? THREE.FrontSide,
      });
      applyStylizedClayShading(clayMat, {
        wrap: 0.48,
        shadowTint: 0x621428,
        shadowTintStrength: 0.25,
        rimColor: 0xffdf9e,
        coolRimColor: 0xffb2cb,
        rimStrength: 0.34,
        rimPower: 2.15,
        bottomBounceColor: 0xffc688,
        bottomBounceStrength: 0.22,
        envFill: 0.20,
        specStrength: 0.20,
        specSharpness: 24.0,
        bevelSpec: 0.10,
        foliageSss: 0.28,
      });
      this._fallbackDisposables.push(clayMat);

      const pos = geo.getAttribute('position');
      const nrm = geo.getAttribute('normal');
      const col = geo.getAttribute('color');
      const skinIdx = geo.getAttribute('skinIndex');
      const idx = geo.index;
      if (!pos || !idx || pos.count < 500) {
        obj.material = clayMat;
        return;
      }

      const vCount = pos.count;
      const triCount = Math.floor(idx.count / 3);
      const parent = new Int32Array(vCount);
      for (let v = 0; v < vCount; v++) parent[v] = v;
      const find = (v: number) => {
        let cur = v;
        while (parent[cur] !== cur) {
          parent[cur] = parent[parent[cur]];
          cur = parent[cur];
        }
        return cur;
      };
      const union = (a: number, b: number) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent[rb] = ra;
      };
      for (let t = 0; t < triCount; t++) {
        const a = idx.getX(t * 3);
        const b = idx.getX(t * 3 + 1);
        const c = idx.getX(t * 3 + 2);
        union(a, b);
        union(b, c);
      }

      interface CompInfo {
        verts: number[];
        tris: number[];
        minX: number;
        minY: number;
        minZ: number;
        maxX: number;
        maxY: number;
        maxZ: number;
        avgX: number;
        avgY: number;
        avgZ: number;
        avgR: number;
        avgG: number;
        avgB: number;
        boneName: string;
      }
      const compMap = new Map<number, CompInfo>();
      const bones = obj.skeleton?.bones || [];
      const boneTallies = new Map<number, Map<string, number>>();
      for (let v = 0; v < vCount; v++) {
        const r = find(v);
        let c = compMap.get(r);
        if (!c) {
          c = {
            verts: [],
            tris: [],
            minX: Infinity,
            minY: Infinity,
            minZ: Infinity,
            maxX: -Infinity,
            maxY: -Infinity,
            maxZ: -Infinity,
            avgX: 0,
            avgY: 0,
            avgZ: 0,
            avgR: 0,
            avgG: 0,
            avgB: 0,
            boneName: '',
          };
          compMap.set(r, c);
          boneTallies.set(r, new Map());
        }
        const x = pos.getX(v);
        const y = pos.getY(v);
        const z = pos.getZ(v);
        c.verts.push(v);
        if (x < c.minX) c.minX = x;
        if (y < c.minY) c.minY = y;
        if (z < c.minZ) c.minZ = z;
        if (x > c.maxX) c.maxX = x;
        if (y > c.maxY) c.maxY = y;
        if (z > c.maxZ) c.maxZ = z;
        c.avgX += x;
        c.avgY += y;
        c.avgZ += z;
        if (col) {
          c.avgR += col.getX(v);
          c.avgG += col.getY(v);
          c.avgB += col.getZ(v);
        }
        if (skinIdx && bones.length > 0) {
          const bName = bones[Math.round(skinIdx.getX(v))]?.name || '';
          if (bName) {
            const bt = boneTallies.get(r)!;
            bt.set(bName, (bt.get(bName) || 0) + 1);
          }
        }
      }
      for (let t = 0; t < triCount; t++) {
        const c = compMap.get(find(idx.getX(t * 3)));
        if (c) c.tris.push(t);
      }

      let shellComp: CompInfo | null = null;
      let bellyComp: CompInfo | null = null;
      let mouthComp: CompInfo | null = null;
      const browComps: CompInfo[] = [];
      let leafComp: CompInfo | null = null;
      let dewComp: CompInfo | null = null;
      const eyeComps: CompInfo[] = [];

      for (const [rootId, c] of compMap) {
        const n = c.verts.length || 1;
        c.avgX /= n;
        c.avgY /= n;
        c.avgZ /= n;
        c.avgR /= n;
        c.avgG /= n;
        c.avgB /= n;
        let bestBone = '';
        let bestCnt = -1;
        for (const [bn, cnt] of boneTallies.get(rootId)!) {
          if (cnt > bestCnt) {
            bestCnt = cnt;
            bestBone = bn;
          }
        }
        c.boneName = bestBone;

        if (bestBone === 'EyeL' || bestBone === 'EyeR') {
          eyeComps.push(c);
        } else if (bestBone.includes('Stem')) {
          if (c.avgG > c.avgR * 1.8 && c.avgG > 0.25 && c.avgB < 0.35) {
            if (!leafComp || n > leafComp.verts.length) leafComp = c;
          } else if (c.avgG > 0.6 && c.avgB > 0.6 && n < 140) {
            dewComp = c;
          }
        } else if (bestBone === 'Body') {
          if (!shellComp || n > shellComp.verts.length) {
            shellComp = c;
          }
        }
      }

      for (const c of compMap.values()) {
        if (c === shellComp || c.boneName !== 'Body') continue;
        const n = c.verts.length;
        if (
          n >= 120 &&
          n <= 360 &&
          c.avgX > 0.12 &&
          c.avgY > 0.14 &&
          c.avgY < 0.38 &&
          Math.abs(c.avgZ) < 0.05 &&
          c.avgR > 0.65 &&
          c.avgG > 0.15
        ) {
          bellyComp = c;
        } else if (
          c.avgR < 0.25 &&
          c.avgG < 0.08 &&
          c.avgB < 0.08 &&
          n >= 60 &&
          n <= 260 &&
          c.avgY > 0.32 &&
          c.avgY < 0.44 &&
          Math.abs(c.avgZ) < 0.05
        ) {
          mouthComp = c;
        } else if (
          c.avgR < 0.25 &&
          c.avgG < 0.08 &&
          c.avgB < 0.08 &&
          n >= 40 &&
          n <= 160 &&
          c.avgY > 0.47 &&
          c.avgY < 0.59 &&
          Math.abs(c.avgZ) > 0.04
        ) {
          browComps.push(c);
        }
      }

      // Build fast front-face MangoShell triangle cache for flush projection
      const frontShellTris: number[] = [];
      if (shellComp) {
        for (let i = 0; i < shellComp.tris.length; i++) {
          const t = shellComp.tris[i];
          const a = idx.getX(t * 3);
          const b = idx.getX(t * 3 + 1);
          const c = idx.getX(t * 3 + 2);
          const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
          if (cx > 0.02) frontShellTris.push(t);
        }
      }

      const projectOntoFrontShell = (
        px: number,
        py: number,
        pz: number,
        outPt: THREE.Vector3,
        outNrm: THREE.Vector3
      ): boolean => {
        if (frontShellTris.length === 0) return false;
        let bestD2 = Infinity;
        for (let i = 0; i < frontShellTris.length; i++) {
          const t = frontShellTris[i];
          const ia = idx.getX(t * 3);
          const ib = idx.getX(t * 3 + 1);
          const ic = idx.getX(t * 3 + 2);
          const ax = pos.getX(ia), ay = pos.getY(ia), az = pos.getZ(ia);
          const bx = pos.getX(ib), by = pos.getY(ib), bz = pos.getZ(ib);
          const cx = pos.getX(ic), cy = pos.getY(ic), cz = pos.getZ(ic);

          const abx = bx - ax, aby = by - ay, abz = bz - az;
          const acx = cx - ax, acy = cy - ay, acz = cz - az;
          const apx = px - ax, apy = py - ay, apz = pz - az;

          const d1 = abx * apx + aby * apy + abz * apz;
          const d2 = acx * apx + acy * apy + acz * apz;
          let u = 0, v = 0, w = 0;
          if (d1 <= 0 && d2 <= 0) {
            u = 1;
          } else {
            const bpx = px - bx, bpy = py - by, bpz = pz - bz;
            const d3 = abx * bpx + aby * bpy + abz * bpz;
            const d4 = acx * bpx + acy * bpy + acz * bpz;
            if (d3 >= 0 && d4 <= d3) {
              v = 1;
            } else {
              const vc = d1 * d4 - d3 * d2;
              if (vc <= 0 && d1 >= 0 && d3 <= 0) {
                v = d1 / (d1 - d3);
                u = 1 - v;
              } else {
                const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
                const d5 = abx * cpx + aby * cpy + abz * cpz;
                const d6 = acx * cpx + acy * cpy + acz * cpz;
                if (d6 >= 0 && d5 <= d6) {
                  w = 1;
                } else {
                  const vb = d5 * d2 - d1 * d6;
                  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
                    w = d2 / (d2 - d6);
                    u = 1 - w;
                  } else {
                    const va = d3 * d6 - d5 * d4;
                    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
                      const ww = (d4 - d3) / ((d4 - d3) + (d5 - d6));
                      v = 1 - ww;
                      w = ww;
                    } else {
                      const denom = 1 / (va + vb + vc || 1e-6);
                      v = vb * denom;
                      w = vc * denom;
                      u = 1 - v - w;
                    }
                  }
                }
              }
            }
          }
          const qx = ax * u + bx * v + cx * w;
          const qy = ay * u + by * v + cy * w;
          const qz = az * u + bz * v + cz * w;
          const dx = px - qx, dy = py - qy, dz = pz - qz;
          const dist2 = dx * dx + dy * dy + dz * dz;
          if (dist2 < bestD2) {
            bestD2 = dist2;
            outPt.set(qx, qy, qz);
            if (nrm) {
              outNrm.set(
                nrm.getX(ia) * u + nrm.getX(ib) * v + nrm.getX(ic) * w,
                nrm.getY(ia) * u + nrm.getY(ib) * v + nrm.getY(ic) * w,
                nrm.getZ(ia) * u + nrm.getZ(ib) * v + nrm.getZ(ic) * w
              );
              if (outNrm.lengthSq() > 1e-8) outNrm.normalize();
              else outNrm.set(1, 0, 0);
            } else {
              outNrm.set(1, 0, 0);
            }
          }
        }
        return bestD2 < Infinity;
      };

      const shellPt = new THREE.Vector3();
      const shellNrm = new THREE.Vector3();

      // 1) Smooth protruding flat salmon MangoBellyPatch flush against MangoShell + gradient recolor
      if (bellyComp && shellComp) {
        const bVertSet = new Set(bellyComp.verts);
        const edgeCount = new Map<string, number>();
        for (let i = 0; i < bellyComp.tris.length; i++) {
          const t = bellyComp.tris[i];
          const vs = [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)];
          for (let k = 0; k < 3; k++) {
            const e0 = vs[k];
            const e1 = vs[(k + 1) % 3];
            const key = e0 < e1 ? `${e0}_${e1}` : `${e1}_${e0}`;
            edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
          }
        }
        const rimVerts: number[] = [];
        const rimSet = new Set<number>();
        for (const [key, cnt] of edgeCount) {
          if (cnt === 1) {
            const [s0, s1] = key.split('_');
            const v0 = Number(s0);
            const v1 = Number(s1);
            if (!rimSet.has(v0)) {
              rimSet.add(v0);
              rimVerts.push(v0);
            }
            if (!rimSet.has(v1)) {
              rimSet.add(v1);
              rimVerts.push(v1);
            }
          }
        }
        let maxRimDist = 0.08;
        const rimDists = new Float32Array(bellyComp.verts.length);
        for (let i = 0; i < bellyComp.verts.length; i++) {
          const vi = bellyComp.verts[i];
          if (rimSet.has(vi)) {
            rimDists[i] = 0;
            continue;
          }
          const vx = pos.getX(vi), vy = pos.getY(vi), vz = pos.getZ(vi);
          let bestD2 = Infinity;
          for (let r = 0; r < rimVerts.length; r++) {
            const vr = rimVerts[r];
            const dx = vx - pos.getX(vr), dy = vy - pos.getY(vr), dz = vz - pos.getZ(vr);
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < bestD2) bestD2 = d2;
          }
          const d = Math.sqrt(bestD2);
          rimDists[i] = d;
          if (d > maxRimDist) maxRimDist = d;
        }

        const bellyRimWorld: Array<{ x: number; y: number; z: number }> = [];
        for (let i = 0; i < bellyComp.verts.length; i++) {
          const v = bellyComp.verts[i];
          const px = pos.getX(v), py = pos.getY(v), pz = pos.getZ(v);
          const centerWeight = Math.min(1, Math.max(0, rimDists[i] / maxRimDist));
          const edgeProx = 1 - centerWeight;
          if (projectOntoFrontShell(px, py, pz, shellPt, shellNrm)) {
            const flushPush = 0.0008 + 0.0028 * Math.pow(centerWeight, 1.35);
            pos.setXYZ(
              v,
              shellPt.x + shellNrm.x * flushPush,
              shellPt.y + shellNrm.y * flushPush,
              shellPt.z + shellNrm.z * flushPush
            );
            if (nrm) {
              const nx = nrm.getX(v), ny = nrm.getY(v), nz = nrm.getZ(v);
              const blend = 0.72 + 0.25 * edgeProx;
              const bx = nx + (shellNrm.x - nx) * blend;
              const by = ny + (shellNrm.y - ny) * blend;
              const bz = nz + (shellNrm.z - nz) * blend;
              const invLen = 1 / (Math.hypot(bx, by, bz) || 1);
              nrm.setXYZ(v, bx * invLen, by * invLen, bz * invLen);
            }
          }
          if (rimSet.has(v)) {
            bellyRimWorld.push({ x: pos.getX(v), y: pos.getY(v), z: pos.getZ(v) });
          }
          if (col) {
            const heightBias = Math.max(0, Math.min(1, (pos.getY(v) - bellyComp.minY) / Math.max(0.05, bellyComp.maxY - bellyComp.minY)));
            const grad = Math.min(1, Math.max(0, edgeProx * 0.88 + (1 - heightBias) * 0.16));
            if (grad < 0.52) {
              tmpCol.lerpColors(bellyGold, bellyMid, grad / 0.52);
            } else {
              tmpCol.lerpColors(bellyMid, bellyCrimson, (grad - 0.52) / 0.48);
            }
            col.setXYZ(v, tmpCol.r, tmpCol.g, tmpCol.b);
          }
        }

        // Feather nearby shell vertex colors into the belly perimeter for zero visible cutout line
        if (col && bellyRimWorld.length > 0) {
          for (let i = 0; i < shellComp.verts.length; i++) {
            const v = shellComp.verts[i];
            if (bVertSet.has(v)) continue;
            const px = pos.getX(v), py = pos.getY(v), pz = pos.getZ(v);
            if (px < 0.08 || py > 0.42 || Math.abs(pz) > 0.24) continue;
            let bestD2 = Infinity;
            for (let r = 0; r < bellyRimWorld.length; r++) {
              const br = bellyRimWorld[r];
              const dx = px - br.x, dy = py - br.y, dz = pz - br.z;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < bestD2) bestD2 = d2;
            }
            const dist = Math.sqrt(bestD2);
            if (dist < 0.042) {
              const seamMix = Math.pow(1 - dist / 0.042, 1.4) * 0.72;
              tmpCol.setRGB(col.getX(v), col.getY(v), col.getZ(v));
              const targetMix = tmpCol.clone().lerp(bellyCrimson, seamMix);
              // Keep overall crimson harmony against shellEdge
              targetMix.lerp(shellEdge, 0.15 * (dist / 0.042));
              col.setXYZ(v, targetMix.r, targetMix.g, targetMix.b);
            }
          }
        }
      }

      // 2) Expose buried MangoMouth & MangoBrow Basis vertices cleanly onto front skin surface
      const dict = obj.morphTargetDictionary || {};
      const morphPos = (geo.morphAttributes?.position || []) as THREE.BufferAttribute[];
      const surfaceMountMorphComponent = (
        comp: CompInfo,
        primaryMorphIdx: number | undefined,
        secondaryMorphIdx: number | undefined,
        restLerpToPrimary: number,
        widthScale: number,
        heightScale: number
      ) => {
        if (primaryMorphIdx === undefined || !morphPos[primaryMorphIdx]) return;
        const primaryAttr = morphPos[primaryMorphIdx];
        const secondaryAttr =
          secondaryMorphIdx !== undefined && morphPos[secondaryMorphIdx]
            ? morphPos[secondaryMorphIdx]
            : null;
        const nVerts = comp.verts.length;
        const pOrig = new Array<THREE.Vector3>(nVerts);
        const pPrimary = new Array<THREE.Vector3>(nVerts);
        const pSecondary = new Array<THREE.Vector3>(nVerts);
        const pMid = new Array<THREE.Vector3>(nVerts);
        let midCx = 0, midCy = 0, midCz = 0;
        let maxFrontX = -Infinity;

        for (let i = 0; i < nVerts; i++) {
          const v = comp.verts[i];
          const bx = pos.getX(v), by = pos.getY(v), bz = pos.getZ(v);
          pOrig[i] = new THREE.Vector3(bx, by, bz);
          const t1x = bx + primaryAttr.getX(v);
          const t1y = by + primaryAttr.getY(v);
          const t1z = bz + primaryAttr.getZ(v);
          pPrimary[i] = new THREE.Vector3(t1x, t1y, t1z);
          if (t1x > maxFrontX) maxFrontX = t1x;
          if (secondaryAttr) {
            pSecondary[i] = new THREE.Vector3(
              bx + secondaryAttr.getX(v),
              by + secondaryAttr.getY(v),
              bz + secondaryAttr.getZ(v)
            );
          } else {
            pSecondary[i] = pOrig[i].clone();
          }
          const mx = secondaryAttr
            ? t1x * (1 - restLerpToPrimary) + pSecondary[i].x * restLerpToPrimary
            : bx + (t1x - bx) * restLerpToPrimary;
          const my = secondaryAttr
            ? t1y * (1 - restLerpToPrimary) + pSecondary[i].y * restLerpToPrimary
            : by + (t1y - by) * restLerpToPrimary;
          const mz = secondaryAttr
            ? t1z * (1 - restLerpToPrimary) + pSecondary[i].z * restLerpToPrimary
            : bz + (t1z - bz) * restLerpToPrimary;
          pMid[i] = new THREE.Vector3(mx, my, mz);
          midCx += mx;
          midCy += my;
          midCz += mz;
        }
        midCx /= nVerts || 1;
        midCy /= nVerts || 1;
        midCz /= nVerts || 1;

        for (let i = 0; i < nVerts; i++) {
          const v = comp.verts[i];
          const pt = pMid[i];
          const wy = midCy + (pt.y - midCy) * heightScale;
          const wz = midCz + (pt.z - midCz) * widthScale;
          // Preserve back-to-front tube depth relative to the surface-facing primary shape
          const depthRelFront = pt.x - maxFrontX;
          let wx = pt.x;
          if (projectOntoFrontShell(midCx + 0.05, wy, wz, shellPt, shellNrm)) {
            wx = shellPt.x + 0.0036 + depthRelFront * 0.45;
          }
          pos.setXYZ(v, wx, wy, wz);
          primaryAttr.setXYZ(v, pPrimary[i].x - wx, pPrimary[i].y - wy, pPrimary[i].z - wz);
          if (secondaryAttr) {
            secondaryAttr.setXYZ(v, pSecondary[i].x - wx, pSecondary[i].y - wy, pSecondary[i].z - wz);
          }
        }
      };

      if (mouthComp) {
        surfaceMountMorphComponent(mouthComp, dict['MouthSmile'], dict['MouthOoh'], 0.0, 0.62, 0.50);
      }
      for (let b = 0; b < browComps.length; b++) {
        surfaceMountMorphComponent(browComps[b], dict['BrowRaised'], dict['BrowDetermined'], 0.46, 0.88, 0.72);
      }

      // 3) Scale & laterally flare MangoSproutLeaf + MangoLeafDew ~1.28x around StemTip attachment
      if (leafComp) {
        const pivX = leafComp.maxX;
        const pivY = leafComp.minY + 0.025;
        const pivZ = leafComp.maxZ;
        const scaleLeafGroup = (verts: number[]) => {
          for (let i = 0; i < verts.length; i++) {
            const v = verts[i];
            const dx = pos.getX(v) - pivX;
            const dy = pos.getY(v) - pivY;
            const dz = pos.getZ(v) - pivZ;
            const distFrac = Math.min(1, Math.hypot(dx, dy, dz) / 0.22);
            pos.setXYZ(
              v,
              pivX + dx * 1.26,
              pivY + dy * 1.28 + 0.016 * distFrac,
              pivZ + dz * 1.32 - 0.014 * distFrac
            );
          }
        };
        scaleLeafGroup(leafComp.verts);
        if (dewComp) scaleLeafGroup(dewComp.verts);
      }

      pos.needsUpdate = true;
      if (nrm) nrm.needsUpdate = true;
      if (col) col.needsUpdate = true;
      for (let m = 0; m < morphPos.length; m++) {
        if (morphPos[m]) morphPos[m].needsUpdate = true;
      }

      // 4) Partition triangles into Body Satin Clay (Group 0) and Glossy Eyes (Group 1)
      if (eyeComps.length > 0) {
        const eyeTriSet = new Set<number>();
        for (let e = 0; e < eyeComps.length; e++) {
          const tris = eyeComps[e].tris;
          for (let t = 0; t < tris.length; t++) eyeTriSet.add(tris[t]);
        }
        const reordered = new Uint32Array(triCount * 3);
        let write = 0;
        for (let t = 0; t < triCount; t++) {
          if (eyeTriSet.has(t)) continue;
          reordered[write++] = idx.getX(t * 3);
          reordered[write++] = idx.getX(t * 3 + 1);
          reordered[write++] = idx.getX(t * 3 + 2);
        }
        const group0Count = write;
        for (let t = 0; t < triCount; t++) {
          if (!eyeTriSet.has(t)) continue;
          reordered[write++] = idx.getX(t * 3);
          reordered[write++] = idx.getX(t * 3 + 1);
          reordered[write++] = idx.getX(t * 3 + 2);
        }
        const group1Count = write - group0Count;
        const EyeGloss = new THREE.MeshStandardMaterial({
          name: 'EyeGloss',
          color: 0xffffff,
          vertexColors: Boolean(col),
          roughness: 0.07,
          metalness: 0.04,
        });
        this._fallbackDisposables.push(EyeGloss);

        const nextIdx = idx.count > 65535
          ? new THREE.Uint32BufferAttribute(reordered, 1)
          : new THREE.Uint16BufferAttribute(new Uint16Array(reordered), 1);
        geo.setIndex(nextIdx);
        geo.clearGroups();
        if (group0Count > 0) geo.addGroup(0, group0Count, 0);
        if (group1Count > 0) geo.addGroup(group0Count, group1Count, 1);
        obj.material = [clayMat, EyeGloss];
      } else {
        obj.material = clayMat;
      }
      geo.computeBoundingSphere();
    });
  }

  _buildFallbackMango() {
    const g = new THREE.Group();
    const redMat = new THREE.MeshLambertMaterial({
      name: 'MangoFallbackBody',
      color: 0xea3d48,
    });
    const bellyMat = new THREE.MeshLambertMaterial({
      name: 'MangoFallbackBelly',
      color: 0xffa44a,
    });
    const stemMat = new THREE.MeshLambertMaterial({
      name: 'MangoFallbackStem',
      color: 0x6c3e26,
    });
    applyStylizedClayShading(redMat, { wrap: 0.48, shadowTint: 0x621428, rimColor: 0xffdf9e });
    applyStylizedClayShading(bellyMat, { wrap: 0.48, shadowTint: 0x6e2518, rimColor: 0xffe9a8 });
    applyStylizedClayShading(stemMat, { wrap: 0.42, shadowTint: 0x381e12, foliageSss: 0.2 });

    const bodyGeo = new THREE.SphereGeometry(0.27, 20, 16);
    const bellyGeo = new THREE.SphereGeometry(0.16, 16, 12);
    const stemGeo = new THREE.CylinderGeometry(0.028, 0.036, 0.16, 8);
    this._fallbackDisposables.push(redMat, bellyMat, stemMat, bodyGeo, bellyGeo, stemGeo);

    const body = new THREE.Mesh(bodyGeo, redMat);
    body.position.set(0, 0.36, 0);
    body.castShadow = true;
    g.add(body);

    const belly = new THREE.Mesh(bellyGeo, bellyMat);
    belly.position.set(0.14, 0.29, 0);
    belly.scale.set(0.8, 0.95, 0.92);
    g.add(belly);

    const stem = new THREE.Mesh(stemGeo, stemMat);
    stem.name = 'MangoFallbackStem';
    stem.position.set(0.02, 0.68, 0);
    stem.rotation.z = -0.25;
    this._leafNode = stem;
    this._leafBaseRotZ = stem.rotation.z;
    g.add(stem);

    return g;
  }

  configureLevel(level: Partial<LevelData> | null | undefined) {
    this.physics = { ...DEFAULT_PHYSICS };
    const phys = level?.physics || {};
    for (const key of Object.keys(DEFAULT_PHYSICS)) {
      const val = Number(phys[key]);
      if (Number.isFinite(val) && val >= 0) {
        this.physics[key] = val;
      }
    }

    this.worldW = worldWidthPx(level);

    this._platforms = (level?.platforms || []).map((p) => {
      const th = Math.max(1, Math.floor(Number(p.tile_height ?? 2)));
      const tw = Math.max(1, Math.floor(Number(p.tile_width ?? 1)));
      const px = Number(p.x ?? 0);
      const py = platformTopY(th);
      return {
        x: px,
        y: py,
        w: tw * TILE_SIZE,
        h: th * TILE_SIZE,
        isTerrace: isTerracePlatform(p),
      };
    });

    this._floorGaps = (level?.floor_gaps || []).map((g) => Number(g));
    this._vines = (level?.vines || []).map((v) => ({
      x: Number(v.x ?? 0),
      y: Number(v.y ?? 0),
      tile_count: Math.max(1, Math.floor(Number(v.tile_count ?? 1))),
    }));
    this._ladders = (level?.ladders || []).map((l) => ({
      x: Number(l.x ?? 0),
      y: Number(l.y ?? 0),
      tile_count: Math.max(1, Math.floor(Number(l.tile_count ?? 1))),
    }));
    this._ropes = (level?.ropes || []).map((r) => ({
      x: Number(r.x ?? 0),
      y: Number(r.y ?? 0),
      tile_count: Math.max(1, Math.floor(Number(r.tile_count ?? 1))),
    }));

    const sp = effectiveSpawn(level);
    this.spawnX = sp.x;
    this.spawnY = sp.y;

    this.resetToSpawn();
  }

  setPhysicsWorld(physics: PhysicsWorld | null) {
    this.physicsWorld = physics;
  }

  resetToSpawn(overridePos: { x: number; y: number } | null = null) {
    this._heroPoseOverride = false;
    const sx = overridePos && Number.isFinite(overridePos.x) ? overridePos.x : this.spawnX;
    const sy = overridePos && Number.isFinite(overridePos.y) ? overridePos.y : this.spawnY;
    this.wx = sx + (TILE_SIZE - PLAYER_FRAME_W) * 0.5;
    this.wy = sy - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
    this.vx = 0;
    this.vy = 0;
    this.onGround = true;
    this.wasOnGround = true;
    this.facingLeft = false;
    this.onVine = false;
    this.vineIndex = 0;
    this.climbSource = 0;
    this.jumpHeld = false;
    this.jumpCutArmed = false;
    this.coyoteTimer = COYOTE_TIME;
    this.jumpBufferTimer = 0;
    this.moveDir = 0;
    this.isRunning = false;
    this.airIsRunning = false;
    this.hurtTimer = 0;
    this.prevFpLandedIdx = -1;
    this.landedFpIdx = -1;
    this.landedBridgeIdx = -1;
    this.landedBouncepadIdx = -1;
    this._currentYaw = RIGHT_YAW;
    this._currentLean = 0;
    this._activeLaneZ = ACTOR_Z;
    this._currentZ = ACTOR_Z;
    this._squashScale.set(1, 1, 1);
    this._squashVel.set(0, 0, 0);
    this._stepDustTimer = 0.04;
    this._footstepSfxTimer = 0.08;
    this._climbSfxTimer = 0;
    this._skidDustTimer = 0;
    this._jumpTrailTimer = 0;
    this._jumpTrailBoost = false;
    this._landAnimTimer = 0;
    this._idleTimer = 0;
    this._nextFidgetTime = 32 + Math.random() * 16;
    this._fidgetPlaying = false;
    this._fidgetTimer = 0;
    this._blinkTimer = 0;
    this._nextBlinkTime = 2.6;
    this.isBlinking = false;
    this._climbRegrabLock = 0;
    this._climbJumpClearTimer = 0;
    this._climbClearOriginX = 0;
    this._downPrev = false;
    this._runPrev = false;
    this._airDownTapTimer = 0;
    this.isGroundPounding = false;
    this._gpWindupTimer = 0;
    this._gpCooldown = 0;
    this.isFastFalling = false;
    this.isApexFluttering = false;
    this._apexFlutterTime = 0;
    this.isSkidding = false;
    this._wasSkidding = false;
    this._skidGraceTimer = 0;
    this.isSideFlipping = false;
    this._sideFlipTimer = 0;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this._dropThroughTimer = 0;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this._wallCoyoteDir = 0;
    this.isWallJumping = false;
    this._wallJumpKickTimer = 0;
    this._wallSlideDustTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._canMidAirTwirl = true;
    this.lastLedgeVaulted = false;
    this.canWaterSkim = true;
    this._waterSkimTimer = 0;
    this.lastWaterSkimmed = false;
    this._platformCarryDx = 0;
    this._platformCarryDy = 0;
    this._platformVelX = 0;
    this._platformVelY = 0;
    this.airChainCount = 0;
    this.isRolling = false;
    this.rollDir = 1;
    this.rollTimer = 0;
    this.rollCooldown = 0;
    this._rollSpinRad = 0;
    this._rollDustTimer = 0;
    this.isRollJumping = false;
    this._rollJumpFlourishTimer = 0;
    this._rollCoyoteTimer = 0;
    this.lastBounceSuperBoosted = false;
    this.lastVineMantled = false;
    this.isTeetering = false;
    this.teeterDir = 0;
    this._teeterTime = 0;
    this.lastCornerSlipDir = 0;
    this.visualPivot.position.set(0, 0, 0);
    this.visualPivot.rotation.set(0, RIGHT_YAW, 0);
    this.visualPivot.scale.set(1, 1, 1);
    this.isDrowning = false;
    this._drownTimer = 0;
    this._victoryMode = false;
    this._victoryJumpDone = false;
    this._victoryTime = 0;
    this._lastAppliedLeafOffset = 0;
    if (this._leafNode) this._leafNode.rotation.z = this._leafBaseRotZ;
    this._trailCount = 0;
    this._trailAlpha = 0;
    this._ribbonMesh.visible = false;
    this._ribbonGeo.setDrawRange(0, 0);
    this._shadowRingMesh.visible = false;
    this.root.visible = true;
    this._blinkHidden = false;
    if (this.physicsWorld) {
      const halfH3 = ((PLAYER_FRAME_H - PLAYER_FLOOR_SINK - PLAYER_PHYS_PAD_TOP) * 0.5) / TILE_SIZE;
      const rx3 = (this.wx + PLAYER_FRAME_W * 0.5) / TILE_SIZE;
      const ry3 = (GAME_H - (this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK)) / TILE_SIZE + halfH3;
      this.physicsWorld.resetPlayerPosition(rx3, ry3, ACTOR_Z);
    }
    this._playClip('idle', 0);
    this._sync3DTransform(0.016, null);
    this._prevPos3.copy(this._currPos3);
  }

  applyStompBounce() {
    const wasFastFalling = this.isFastFalling;
    this.isGroundPounding = false;
    this.isFastFalling = false;
    this.isRollJumping = false;
    this._rollJumpFlourishTimer = 0;
    this.isSideFlipping = false;
    this._sideFlipTimer = 0;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this.isWallJumping = false;
    this._wallJumpKickTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._canMidAirTwirl = true;
    this._gpWindupTimer = 0;
    this.airChainCount += 1;
    const chainStretch = Math.min(0.14, (this.airChainCount - 1) * 0.035);
    this.vy = this.jumpHeld ? (wasFastFalling ? -385 : -365) : wasFastFalling ? -315 : -295;
    this.onGround = false;
    this.jumpCutArmed = true;
    this.coyoteTimer = 0;
    this._squashScale.set(
      Math.max(0.68, 0.84 - chainStretch * 0.5),
      Math.min(1.42, 1.26 + chainStretch),
      Math.max(0.68, 0.84 - chainStretch * 0.5),
    );
    this._squashVel.set(-0.7 - chainStretch * 2.5, 1.5 + chainStretch * 6.0, -0.7 - chainStretch * 2.5);
    this._jumpTrailBoost = true;
    this._jumpTrailColor = this.airChainCount >= 2 ? 0xffd24c : 0xffe86e;
    this._jumpTrailTimer = 0.015;
    if (this.airChainCount >= 2) {
      const feet = this.getFeet3D();
      this.particles?.emitSparkle?.(feet.x, feet.y + 0.2, feet.z, Math.min(8, 3 + this.airChainCount), 0xffe478);
    }
    this._morphTargets.EyeHappyArc = 0.55;
    this._morphTargets.MouthSmile = 0.9;
  }

  /**
   * Launches Mango cleanly off a Whimsy Bud (`BLOOM HOP!` / coins / sparkle) while clearing
   * Ground Pound, Fast-Fall, Roll, and Wall-Slide states so full horizontal air steering stays responsive.
   */
  applyBudBounce(
    launchVy: number,
    opts?: { trailColor?: number; groundPoundBoost?: number },
  ): void {
    const wasGroundPounding = this.isGroundPounding;
    this.isGroundPounding = false;
    this._gpWindupTimer = 0;
    this.isFastFalling = false;
    this.isRolling = false;
    this.rollTimer = 0;
    this._rollSpinRad = 0;
    this.isRollJumping = false;
    this._rollJumpFlourishTimer = 0;
    this.isSideFlipping = false;
    this._sideFlipTimer = 0;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this._wallJumpKickTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._canMidAirTwirl = true;
    this.onGround = false;
    this.onVine = false;
    this.airIsRunning = this.isRunning;
    this.coyoteTimer = 0;
    this.jumpCutArmed = false;

    const boost = wasGroundPounding && opts?.groundPoundBoost ? opts.groundPoundBoost : 1.0;
    this.vy = launchVy * boost;
    if (opts?.trailColor !== undefined) {
      this._jumpTrailBoost = true;
      this._jumpTrailColor = opts.trailColor;
    }
    this._squashScale.set(0.82, 1.24, 0.82);
    this._squashVel.set(-0.5, 1.1, -0.5);
  }

  startVictoryCelebration() {
    this._victoryMode = true;
    this._victoryJumpDone = false;
    this._victoryTime = 0;
    this.isGroundPounding = false;
    this.isFastFalling = false;
    this.isApexFluttering = false;
    this._apexFlutterTime = 0;
    this.isRolling = false;
    this.rollTimer = 0;
    this._rollSpinRad = 0;
    this.isRollJumping = false;
    this._rollJumpFlourishTimer = 0;
    this._rollCoyoteTimer = 0;
    this.isSideFlipping = false;
    this._sideFlipTimer = 0;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this._dropThroughTimer = 0;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this.isWallJumping = false;
    this._wallJumpKickTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._waterSkimTimer = 0;
    this._skidGraceTimer = 0;
    this.airChainCount = 0;
    this.isSkidding = false;
    this.isTeetering = false;
    this.teeterDir = 0;
    this.visualPivot.position.y = 0;
    this.onVine = false;
    this.hurtTimer = 0;
    this.vx *= 0.25;
    this.vy = Math.min(this.vy, -80);
  }

  stepVictory(dt: number, entities: PlayerEntitiesView | null) {
    if (this._disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    if (safeDt <= 0) return;
    dt = safeDt;
    this._animTime += dt;
    this._victoryTime += dt;
    this._prevPos3.copy(this._currPos3);
    if (!this.onGround) {
      this.vx *= Math.max(0, 1 - 4.5 * dt);
      this.vy += GRAVITY * dt;
      const prevBottom = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
      this.wx += this.vx * dt;
      this.wy += this.vy * dt;
      const floatPlatforms = entities ? entities.getFloatPlatforms() : EMPTY_LIST;
      const bridges = entities ? entities.getBridges() : EMPTY_LIST;
      this._resolvePlatformCollisions(floatPlatforms, prevBottom);
      this._resolveBridgeCollision(bridges, prevBottom);
      const groundSnap = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      const pcx = this.wx + PLAYER_FRAME_W * 0.5;
      if (this.vy >= 0 && this._findFloorGap(pcx) < 0 && this.wy >= groundSnap) {
        this.wy = groundSnap;
        this.vy = 0;
        this.onGround = true;
      }
      this._clampWorldX();
    } else {
      this.vx = 0;
      this.vy = 0;
    }

    // Play expressive Victory dance clip + joyful celebration bounce, beaming morphs & leaf wiggle!
    if (this.onGround) {
      if (!this._victoryJumpDone) {
        this._victoryJumpDone = true;
        this._squashScale.set(1.16, 0.84, 1.16);
        this._squashVel.set(-0.9, 2.2, -0.9);
        const feet = this.getFeet3D();
        this.particles?.emitSparkle?.(feet.x, feet.y + 0.35, feet.z, 8, 0xffe478);
      }
      this._playClip(this._hasClipVictory ? 'victory' : 'idle', 0.10);
    } else {
      this._playClip('jump', 0.08);
    }
    if (this.mixer) this.mixer.update(dt);

    this._morphTargets.EyeHappyArc = 1.0;
    this._morphTargets.MouthSmile = 1.0;
    this._morphTargets.EyeSurprised = 0;
    this._morphTargets.EyeBlink = 0;
    this._morphTargets.MouthOoh = 0;
    this._morphTargets.BrowDetermined = 0;
    this._morphTargets.BrowRaised = 0.82;
    this._morphTargets.BodyCheekSquash = 0.28 + 0.14 * Math.sin(this._victoryTime * 6.0);
    this._updateMorphTargets(dt);
    this._sync3DTransform(dt, entities);
  }

  applyRenderAlpha(alpha: number) {
    if (this._heroPoseOverride) return;
    const a = Math.max(0, Math.min(1, alpha));
    this.root.position.lerpVectors(this._prevPos3, this._currPos3, a);
    if (this._shadowMesh.visible) {
      this._shadowMesh.position.x = this.root.position.x;
      this._shadowMesh.position.z = this.root.position.z;
      if (this.landedFpIdx >= 0 && this.onGround) {
        this._shadowMesh.position.y = this.root.position.y + 0.022;
      }
    }
  }

  getHitbox() {
    this._hitboxOut.x = this.wx + PLAYER_PHYS_PAD_X;
    this._hitboxOut.y = this.wy + PLAYER_PHYS_PAD_TOP;
    this._hitboxOut.w = PLAYER_FRAME_W - 2 * PLAYER_PHYS_PAD_X;
    this._hitboxOut.h = PLAYER_FRAME_H - PLAYER_PHYS_PAD_TOP - PLAYER_FLOOR_SINK;
    return this._hitboxOut;
  }

  getCenterX() {
    return this.wx + PLAYER_FRAME_W * 0.5;
  }

  getFeetY() {
    return this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
  }

  getFeet3D() {
    this._feet3DOut.x = (this.wx + PLAYER_FRAME_W * 0.5) / TILE_SIZE;
    this._feet3DOut.y = (GAME_H - (this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK)) / TILE_SIZE;
    this._feet3DOut.z = this._currentZ ?? ACTOR_Z;
    return this._feet3DOut;
  }

  getCenter3D() {
    const feet = this.getFeet3D();
    this._center3DOut.x = feet.x;
    this._center3DOut.y = feet.y + 0.36;
    this._center3DOut.z = feet.z;
    return this._center3DOut;
  }

  get isDroppingThrough(): boolean {
    return this._dropThroughTimer > 0;
  }

  carryBy(dx: number, dy: number) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.wx += dx;
    this.wy += dy;
    this._platformCarryDx += dx;
    this._platformCarryDy += dy;
    this._clampWorldX();
    // Keep 3D render interpolation phase-locked to moving WONDER_WAVE / RAIL platforms (zero 120Hz foot jitter!)
    const x3 = (this.wx + PLAYER_FRAME_W * 0.5) / TILE_SIZE;
    const y3 = (GAME_H - (this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK)) / TILE_SIZE;
    this._currPos3.x = x3;
    this._currPos3.y = y3;
    this.root.position.x = x3;
    this.root.position.y = y3;
    if (this._shadowMesh.visible) {
      this._shadowMesh.position.x = x3;
      this._shadowMesh.position.y = y3 + 0.022;
    }
  }

  _pan(x3 = this.getFeet3D().x) {
    return Math.max(-0.85, Math.min(0.85, (x3 - this._camFocusX) / 5.2));
  }

  _currentSurface() {
    return this.landedBridgeIdx >= 0 || this.landedFpIdx >= 0 ? 'wood' : 'grass';
  }

  applyKnockbackAndHurt(srcCx, push = true) {
    this.isGroundPounding = false;
    this._gpWindupTimer = 0;
    if (push) {
      const centerX = this.getCenterX();
      const safeSrcCx = Number.isFinite(srcCx) ? srcCx : centerX;
      const dx = centerX - safeSrcCx;
      const dir = Math.abs(dx) > 1e-3 ? (dx > 0 ? 1 : -1) : this.facingLeft ? 1 : -1;
      this.vx = dir * PUSH_SPEED;
      this.vy = PUSH_VY;
      this.onGround = false;
      this.onVine = false;
      this.isFastFalling = false;
      this.isApexFluttering = false;
      this._apexFlutterTime = 0;
      this.isRolling = false;
      this.rollTimer = 0;
      this._rollSpinRad = 0;
      this.isRollJumping = false;
      this._rollJumpFlourishTimer = 0;
      this._rollCoyoteTimer = 0;
      this.isSideFlipping = false;
      this._sideFlipTimer = 0;
      this.isCrouching = false;
      this.isBackflipping = false;
      this._backflipTimer = 0;
      this._dropThroughTimer = 0;
      this.isWallSliding = false;
      this.wallSlideDir = 0;
      this._wallCoyoteTimer = 0;
      this._wallCoyoteDir = 0;
      this.isWallJumping = false;
      this._wallJumpKickTimer = 0;
      this.isMidAirTwirling = false;
      this._twirlTimer = 0;
      this._waterSkimTimer = 0;
      this._platformCarryDx = 0;
      this._platformCarryDy = 0;
      this._platformVelX = 0;
      this._platformVelY = 0;
      this._skidGraceTimer = 0;
      this.airChainCount = 0;
      this.isSkidding = false;
      this.isCrouching = false;
      this.isBackflipping = false;
      this._backflipTimer = 0;
      this._dropThroughTimer = 0;
      this.isTeetering = false;
      this.teeterDir = 0;
      this.visualPivot.position.y = 0;
      this._jumpTrailBoost = false;
      this._cancelJumpState();
    }
    this.hurtTimer = HURT_TIME;
    this._squashScale.set(1.24, 0.76, 1.24);
    this._squashVel.set(0.6, -1.1, 0.6);
    this._playClip('hurt', 0.05);
    const feet = this.getFeet3D();
    this.particles?.emitDust(feet.x, feet.y, feet.z, 6, 0.9);
    this.audio?.playHurt(this._pan(feet.x));
  }

  step(dt: number, input: PlayerInputLike, entities: PlayerEntitiesView | null, camFocusX: number | null = null) {
    if (this._disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    if (safeDt <= 0) return;
    dt = safeDt;
    this._animTime += dt;
    if (camFocusX !== null && Number.isFinite(camFocusX)) {
      this._camFocusX = camFocusX;
    }

    if (this._heroPoseOverride) {
      if (this.mixer) this.mixer.update(dt);
      return;
    }

    this._prevPos3.copy(this._currPos3);

    // Graceful 0.45s water-drown sink beat so splash & ripple rings play visibly before respawn!
    if (this.isDrowning) {
      this._drownTimer -= dt;
      this.vx *= Math.max(0, 1 - 5.0 * dt);
      this.vy = Math.min(95, this.vy + 160 * dt);
      this.wx += this.vx * dt;
      this.wy += this.vy * dt;
      this._playClip(this._hasClipDie ? 'die' : 'hurt', 0.06);
      if (this.mixer) this.mixer.update(dt);
      this._morphTargets.EyeSurprised = 1.0;
      this._morphTargets.MouthOoh = 1.0;
      this._morphTargets.EyeHappyArc = 0;
      this._morphTargets.MouthSmile = 0;
      this._updateMorphTargets(dt);
      this._sync3DTransform(dt, entities);
      if (this._drownTimer <= 0) {
        this.isDrowning = false;
        this.callbacks.onFellInGap?.();
      }
      return;
    }

    // Capture moving / WONDER_WAVE platform carry velocity from the previous tick for jump takeoff inheritance
    if (this.onGround && (Math.abs(this._platformCarryDx) > 1e-4 || Math.abs(this._platformCarryDy) > 1e-4)) {
      this._platformVelX = Math.max(-220, Math.min(220, this._platformCarryDx / dt));
      this._platformVelY = Math.max(-180, Math.min(180, this._platformCarryDy / dt));
    } else {
      this._platformVelX = 0;
      this._platformVelY = 0;
    }
    this._platformCarryDx = 0;
    this._platformCarryDy = 0;

    if (this.hurtTimer > 0) this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    if (this._climbRegrabLock > 0) this._climbRegrabLock = Math.max(0, this._climbRegrabLock - dt);
    if (this._climbJumpClearTimer > 0) {
      this._climbJumpClearTimer = Math.max(0, this._climbJumpClearTimer - dt);
      if (this.vy >= 0 || Math.abs(this.getCenterX() - this._climbClearOriginX) > 28) {
        this._climbJumpClearTimer = 0;
      }
    }
    if (this._landAnimTimer > 0) this._landAnimTimer = Math.max(0, this._landAnimTimer - dt);
    if (this._gpCooldown > 0) this._gpCooldown = Math.max(0, this._gpCooldown - dt);
    if (this._airDownTapTimer > 0) this._airDownTapTimer = Math.max(0, this._airDownTapTimer - dt);
    if (this.rollCooldown > 0) this.rollCooldown = Math.max(0, this.rollCooldown - dt);
    if (this._rollCoyoteTimer > 0) this._rollCoyoteTimer = Math.max(0, this._rollCoyoteTimer - dt);
    if (this._skidGraceTimer > 0) this._skidGraceTimer = Math.max(0, this._skidGraceTimer - dt);
    if (this._rollJumpFlourishTimer > 0) {
      this._rollJumpFlourishTimer = Math.max(0, this._rollJumpFlourishTimer - dt);
    }
    if (this._sideFlipTimer > 0) {
      this._sideFlipTimer = Math.max(0, this._sideFlipTimer - dt);
    }
    if (this._backflipTimer > 0) {
      this._backflipTimer = Math.max(0, this._backflipTimer - dt);
    }
    if (this._dropThroughTimer > 0) {
      this._dropThroughTimer = Math.max(0, this._dropThroughTimer - dt);
    }
    if (this._wallJumpKickTimer > 0) {
      this._wallJumpKickTimer = Math.max(0, this._wallJumpKickTimer - dt);
    }
    if (this._twirlTimer > 0) {
      this._twirlTimer = Math.max(0, this._twirlTimer - dt);
      if (this._twirlTimer <= 0) {
        this.isMidAirTwirling = false;
      }
    }
    this.lastCornerSlipDir = 0;
    this.lastBounceSuperBoosted = false;
    this.lastVineMantled = false;
    this.lastLedgeVaulted = false;
    this.lastWaterSkimmed = false;

    if (this.isRolling) {
      this.rollTimer = Math.max(0, this.rollTimer - dt);
      if (this.rollTimer <= 0) {
        this.isRolling = false;
        this.rollCooldown = ROLL_COOLDOWN;
        this._rollCoyoteTimer = ROLL_COYOTE_WINDOW;
        this._rollSpinRad = 0;
      }
    }

    this._handleInput(input);

    this.landedFpIdx = -1;
    this.landedBridgeIdx = -1;
    this.landedBouncepadIdx = -1;

    if (this.onVine) {
      this._updateClimbing(dt);
      if (this.onVine) {
        this._activeLaneZ = this._computeClimbTargetZ();
      }
      this.prevFpLandedIdx = -1;
      if (Math.abs(this.vx) > 2 || Math.abs(this.vy) > 2) {
        this._climbSfxTimer -= dt;
        if (this._climbSfxTimer <= 0) {
          this._climbSfxTimer = 0.24;
          const feet = this.getFeet3D();
          this.audio?.playClimb(this._pan(feet.x));
          if (this.climbSource === 0) {
            this.particles?.emitSparkle?.(feet.x, feet.y + 0.30, feet.z, 2, 0x52c84a);
          } else {
            this.particles?.emitDust?.(feet.x, feet.y + 0.16, feet.z, 2, 0.45);
          }
        }
      } else {
        this._climbSfxTimer = 0.05;
      }
      this._updateAnimation(dt);
      this._updateMorphTargets(dt);
      this._sync3DTransform(dt, entities);
      return;
    }

    this.wasOnGround = this.onGround;
    this.onGround = false;

    const prevBottom = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    const prevTop = this.wy;
    const prevCenterX = this.wx + PLAYER_FRAME_W * 0.5;
    const preImpactVy = this.vy;
    const wasGroundPounding = this.isGroundPounding;

    // Safety invariant: any external upward launch (bud, spring, bounce, etc.) must immediately exit Ground Pound
    // so Mango can never get locked in vertical-only damping with horizontal air control disabled!
    if (this.isGroundPounding && this._gpWindupTimer <= 0 && this.vy < -60) {
      this.isGroundPounding = false;
    }

    // Mid-air Ground Pound wind-up pause -> high-speed slam dive!
    if (this.isGroundPounding) {
      this.isFastFalling = false;
      this.isApexFluttering = false;
      this._apexFlutterTime = 0;
      if (this._gpWindupTimer > 0) {
        this._gpWindupTimer -= dt;
        this.vx *= Math.max(0, 1 - 12 * dt);
        this.vy = -12;
        if (this._gpWindupTimer <= 0) {
          this.vy = 540;
          this._squashScale.set(0.76, 1.32, 0.76);
          this._squashVel.set(-0.6, 1.4, -0.6);
          this._jumpTrailBoost = true;
          this._jumpTrailColor = 0xffc84a;
          this._jumpTrailTimer = 0;
        }
      } else {
        this.vx *= Math.max(0, 1 - 8 * dt);
        this.vy = Math.min(620, this.vy + GRAVITY * 1.45 * dt);
      }
    } else {
      // Expressive Jump Arc: subtle reduced gravity + playful flutter near jump apex when holding jump,
      // controlled Fast-Fall tuck when holding Down mid-air, crisp fall acceleration, and untouched gravity on ground!
      let effGravity = GRAVITY;
      let maxFall = MAX_FALL_SPEED;
      if (!this.wasOnGround) {
        if (this.isFastFalling) {
          effGravity = GRAVITY * FAST_FALL_GRAVITY_MULT;
          maxFall = FAST_FALL_MAX_SPEED;
          this.isApexFluttering = false;
          this._apexFlutterTime = 0;
        } else if (this.isMidAirTwirling) {
          effGravity = GRAVITY * 0.28;
          maxFall = 90;
          this.isApexFluttering = false;
          this._apexFlutterTime = 0;
        } else if (this._waterSkimTimer > 0) {
          effGravity = GRAVITY * 0.12;
          maxFall = 32;
          this.isApexFluttering = false;
          this._apexFlutterTime = 0;
        } else if (this.jumpHeld && Math.abs(this.vy) < APEX_VY_THRESHOLD) {
          effGravity = GRAVITY * APEX_GRAVITY_MULT;
          this.isApexFluttering = true;
          this._apexFlutterTime += dt;
        } else {
          this.isApexFluttering = false;
          this._apexFlutterTime = 0;
          if (this.vy > APEX_VY_THRESHOLD) {
            effGravity = GRAVITY * FALL_GRAVITY_MULT;
          }
        }
      } else {
        this.isFastFalling = false;
        this.isApexFluttering = false;
        this._apexFlutterTime = 0;
      }
      this.vy = Math.min(maxFall, this.vy + effGravity * dt);
      this._applyHorizontalMotion(dt, this.wasOnGround);
    }

    const floatPlatforms = entities ? entities.getFloatPlatforms() : EMPTY_LIST;
    const bridges = entities ? entities.getBridges() : EMPTY_LIST;
    const bouncepads = entities ? entities.getBouncepads() : EMPTY_LIST;
    const spikePlatforms = entities ? entities.getSpikePlatforms() : EMPTY_LIST;

    let effPrevBottom = prevBottom;
    let ridingFloatStick = false;
    if (
      this.physicsWorld &&
      this.wasOnGround &&
      this._dropThroughTimer <= 0 &&
      this.prevFpLandedIdx >= 0 &&
      this.prevFpLandedIdx < floatPlatforms.length &&
      this.vy >= 0 &&
      !this.isGroundPounding
    ) {
      const sfp = floatPlatforms[this.prevFpLandedIdx];
      if (sfp && sfp.active && !sfp.falling) {
        const pLeft = this.wx + PLAYER_PHYS_PAD_X;
        const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;
        if (
          pRight > sfp.x - 1 &&
          pLeft < sfp.x + sfp.w + 1 &&
          Math.abs(effPrevBottom - sfp.y) <= FLOAT_PLATFORM_STICK_TOL
        ) {
          // Keep Mango seated flush with fast-rising or fast-falling WONDER_WAVE / RAIL slabs
          effPrevBottom = sfp.y;
          this.wy = sfp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
          ridingFloatStick = true;
        }
      }
    }

    if (this.physicsWorld) {
      // Intact bridge planks & float platforms are 100% solid from top, bottom, and sides (zero pass-through!).
      entities?.syncBridgePassThrough?.(effPrevBottom, this.vy);
      entities?.syncFloatPassThrough?.(effPrevBottom, this.vy);

      // Match Mango's KCC wall half-width to mango.glb's visual body + arms (0.36m) for 1:1 brick wall contact!
      const halfW3 = PLAYER_WALL_HALF_W;
      const halfH3 = ((PLAYER_FRAME_H - PLAYER_FLOOR_SINK - PLAYER_PHYS_PAD_TOP) * 0.5) / TILE_SIZE;
      const curX3 = (this.wx + PLAYER_FRAME_W * 0.5) / TILE_SIZE;
      const curY3 = (GAME_H - effPrevBottom) / TILE_SIZE + halfH3;
      const dx3 = (this.vx * dt) / TILE_SIZE;
      let dy3 = (-this.vy * dt) / TILE_SIZE;
      // Ensure downward probe reaches across the physics solver's 0.008m skin offset when riding descending WONDER_WAVE slabs
      if (ridingFloatStick && dy3 > -0.016) {
        dy3 = -0.016;
      }
      // True 2.5D Z-lane physics:
      // - Lower meadow & terraces -> FRONT_LANE_Z (+0.52), passing cleanly IN FRONT OF recessed climbable pillars (+0.12)
      // - Upper recessed pillar tops & suspension bridges -> PILLAR_TOP_Z (-0.18), 100% solid support
      const lane = this._resolvePhysicsLaneZ(effPrevBottom, this.vx * dt, bridges);
      const curZ3 = lane.curZ3;
      const vertZ3 = lane.vertZ3;

      const moveRes = this.physicsWorld.movePlayer(curX3, curY3, dx3, dy3, halfW3, halfH3, curZ3, vertZ3);
      this.wx = moveRes.x3 * TILE_SIZE - PLAYER_FRAME_W * 0.5;
      const nextFeetY = GAME_H - (moveRes.y3 - halfH3) * TILE_SIZE;
      this.wy = nextFeetY - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;

      if ((moveRes.hitWallLeft && this.vx < 0) || (moveRes.hitWallRight && this.vx > 0)) {
        if (this.isRolling && ((moveRes.hitWallLeft && this.rollDir < 0) || (moveRes.hitWallRight && this.rollDir > 0))) {
          this._cancelRoll(true);
        }
        this.vx = 0;
      }

      const touchingWallDir =
        moveRes.hitWallLeft && this.moveDir < 0 ? -1 : moveRes.hitWallRight && this.moveDir > 0 ? 1 : 0;
      if (moveRes.hitCeiling && this.vy < 0) {
        let slipped = false;
        if (dy3 > 1e-5 && typeof this.physicsWorld.tryCeilingCornerSlip === 'function') {
          const prefDir =
            this.moveDir !== 0
              ? this.moveDir
              : Math.abs(this.vx) > 5
                ? Math.sign(this.vx)
                : this.facingLeft
                  ? -1
                  : 1;
          const slipRes = this.physicsWorld.tryCeilingCornerSlip(
            moveRes.x3,
            curY3,
            dy3,
            halfW3,
            halfH3,
            curZ3,
            CORNER_SLIP_MAX_PX / TILE_SIZE,
            prefDir,
          );
          if (slipRes.slipped) {
            this.wx = slipRes.x3 * TILE_SIZE - PLAYER_FRAME_W * 0.5;
            const slipFeetY = GAME_H - (slipRes.y3 - halfH3) * TILE_SIZE;
            this.wy = slipFeetY - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
            this.lastCornerSlipDir = slipRes.dir;
            slipped = true;
          }
        }
        if (!slipped) {
          this.vy = 0;
        }
      }

      if (moveRes.grounded && this.vy >= 0) {
        this.vy = 0;
        this.onGround = true;
        this._detectGroundedSupport(floatPlatforms, bridges, bouncepads);
        // On landing impact (Floor / Terrace / Pillar), seat shoes 1:1 flush on solid physics surface
        if (
          !this.wasOnGround &&
          this.onGround &&
          this.landedFpIdx < 0 &&
          this.landedBridgeIdx < 0
        ) {
          const curFeet = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
          const cx = this.wx + PLAYER_FRAME_W * 0.5;
          if (this._findFloorGap(cx) < 0 && curFeet < FLOOR_Y - 0.4 && FLOOR_Y - curFeet <= 3.5) {
            this.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
          } else {
            const pLeft = this.wx + PLAYER_PHYS_PAD_X;
            const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;
            for (let i = 0; i < this._platforms.length; i++) {
              const plat = this._platforms[i];
              if (!plat.isTerrace && curZ3 > PILLAR_VISUAL_FRONT_Z + PLAYER_COLLIDER_HZ) continue;
              if (
                pRight > plat.x - PLATFORM_LIP_PAD_PX &&
                pLeft < plat.x + plat.w + PLATFORM_LIP_PAD_PX &&
                curFeet < plat.y - 0.4 &&
                plat.y - curFeet <= 3.5
              ) {
                this.wy = plat.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
                break;
              }
            }
          }
        }
      } else {
        // Post-move float-platform adhesion & ledge-step micro-tolerance (verified headroom in PhysicsWorld!)
        let steppedUp = false;
        if (ridingFloatStick && this.vy >= 0 && !this.isGroundPounding) {
          const sfp = floatPlatforms[this.prevFpLandedIdx];
          const pLeft = this.wx + PLAYER_PHYS_PAD_X;
          const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;
          const curFeet = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
          if (
            sfp &&
            sfp.active &&
            !sfp.falling &&
            pRight > sfp.x &&
            pLeft < sfp.x + sfp.w &&
            curFeet >= sfp.y - 3 &&
            curFeet <= sfp.y + 6
          ) {
            this.wy = sfp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
            this.vy = 0;
            this.onGround = true;
            this.landedFpIdx = this.prevFpLandedIdx;
            steppedUp = true;
          }
        }
        if (
          !steppedUp &&
          !moveRes.hitCeiling &&
          !this.isGroundPounding &&
          !this.isRolling &&
          !this.isWallSliding &&
          this.moveDir !== 0 &&
          this.vy >= -55 &&
          this.vy < 220
        ) {
          steppedUp = this._tryLedgeStepMicroAssist(
            floatPlatforms,
            effPrevBottom,
            halfW3,
            halfH3,
            curZ3,
            moveRes.hitWallLeft,
            moveRes.hitWallRight,
            moveRes.hitCeiling,
          );
        }
        if (!steppedUp) {
          // Also check bouncepad contact right at floor level on the frame of touch
          this._checkBouncepadLaunch(bouncepads);
        }
      }

      // Smooth Wall-Slide on solid pillar/terrace walls (strictly above FLOOR_Y so water gaps never wall-slide!)
      const postFeetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
      if (
        !this.onGround &&
        !this.onVine &&
        !this.isGroundPounding &&
        !this.isFastFalling &&
        !this.isDrowning &&
        this._waterSkimTimer <= 0 &&
        this.vy > 45 &&
        postFeetY < FLOOR_Y - 4 &&
        touchingWallDir !== 0
      ) {
        this.isWallSliding = true;
        this.wallSlideDir = touchingWallDir;
        this._wallCoyoteTimer = WALL_COYOTE_TIME;
        this._wallCoyoteDir = touchingWallDir;
        this.coyoteTimer = 0;
        this.isWallJumping = false;
        this._wallJumpKickTimer = 0;
        if (this.vy > WALL_SLIDE_MAX_VY) {
          this.vy = WALL_SLIDE_MAX_VY;
        }
        this._wallSlideDustTimer -= dt;
        if (this._wallSlideDustTimer <= 0) {
          this._wallSlideDustTimer = 0.11;
          const feet = this.getFeet3D();
          this.particles?.emitDust?.(feet.x + touchingWallDir * 0.24, feet.y + 0.16, feet.z, 2, 0.45);
        }
      } else {
        this.isWallSliding = false;
        this.wallSlideDir = 0;
        this._wallSlideDustTimer = 0;
        if (this._wallCoyoteTimer > 0) {
          this._wallCoyoteTimer = Math.max(0, this._wallCoyoteTimer - dt);
        }
      }

      this._resolveSpikePlatformCollisions(spikePlatforms, effPrevBottom, prevTop);
      this._resolveWorldBounds();
    } else {
      this.wx += this.vx * dt;
      this.wy += this.vy * dt;

      this._resolvePlatformCollisions(floatPlatforms, prevBottom);
      this._resolveBridgeCollision(bridges, prevBottom);
      this._resolveSpikePlatformCollisions(spikePlatforms, prevBottom, prevTop);
      this._resolveFloorAndBouncepads(bouncepads, prevCenterX, prevBottom);
      this._resolveWorldBounds();
      this._resolvePhysicsLaneZ(this.getFeetY(), 0, bridges);
    }

    if (this._updateJumpTimers(dt, this.wasOnGround) && !wasGroundPounding && !this.isGroundPounding) {
      this._startJump();
    } else if (!this.onGround && this.jumpBufferTimer > 0 && this.isWallSliding && this._wallCoyoteDir !== 0) {
      this._startWallJump();
    }

    // Validate retained support
    const supportTol = 3.5;
    const feetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    if (this.landedFpIdx >= 0 && this.landedFpIdx < floatPlatforms.length) {
      const fp = floatPlatforms[this.landedFpIdx];
      if (!this.onGround || this.vy !== 0 || !fp.active || fp.falling || Math.abs(feetY - fp.y) > supportTol) {
        this.landedFpIdx = -1;
      }
    }
    if (this.landedBridgeIdx >= 0 && this.landedBridgeIdx < bridges.length) {
      const br = bridges[this.landedBridgeIdx];
      if (!this.onGround || this.vy !== 0 || Math.abs(feetY - br.baseY) > supportTol) {
        this.landedBridgeIdx = -1;
      }
    }
    this.prevFpLandedIdx = this.landedFpIdx;

    if (this.onGround) {
      this.isFastFalling = false;
      this.isApexFluttering = false;
      this._apexFlutterTime = 0;
      this.isRollJumping = false;
      this._rollJumpFlourishTimer = 0;
      this.isSideFlipping = false;
      this._sideFlipTimer = 0;
      this.isBackflipping = false;
      this._backflipTimer = 0;
      this.isWallSliding = false;
      this.wallSlideDir = 0;
      this._wallCoyoteTimer = 0;
      this._wallCoyoteDir = 0;
      this.isWallJumping = false;
      this._wallJumpKickTimer = 0;
      this.isMidAirTwirling = false;
      this._twirlTimer = 0;
      this._canMidAirTwirl = true;
      this.canWaterSkim = true;
      this._waterSkimTimer = 0;
      this.airChainCount = 0;
    } else {
      this.isCrouching = false;
    }

    // Ground-Pound slam impact + 68px AoE shockwave payoff!
    if (wasGroundPounding && this.onGround) {
      this.isGroundPounding = false;
      this._gpWindupTimer = 0;
      this.jumpBufferTimer = 0;
      this._gpCooldown = 0.25;
      this._landAnimTimer = 0.22;
      this._squashScale.set(1.32, 0.64, 1.32);
      this._squashVel.set(1.1, -1.8, 1.1);
      const feet = this.getFeet3D();
      const impactCx = this.getCenterX();
      const impactCy = this.getFeetY();
      this.particles?.emitGroundPoundShock(feet.x, feet.y, feet.z);
      this.particles?.emitDust?.(feet.x, feet.y, feet.z, 8, 1.15);
      this.audio?.playGroundPound?.(this._pan(feet.x));
      if (this.landedBridgeIdx >= 0 && entities) {
        entities.shatterBridgeAt?.(this.landedBridgeIdx, impactCx);
      }
      const aoeRes = this._applyGroundPoundShockwave(
        entities,
        impactCx,
        impactCy,
        GROUND_POUND_SHOCK_RADIUS_PX,
      );
      if (aoeRes.enemiesHit > 0 || aoeRes.budsPopped > 0) {
        this.particles?.emitSparkle?.(feet.x, feet.y + 0.14, feet.z, 8, 0xffe066);
      }
      const impact = this._gpImpactOut;
      impact.x = feet.x;
      impact.y = feet.y;
      impact.z = feet.z;
      impact.cx = impactCx;
      impact.cy = impactCy;
      impact.shockRadiusPx = GROUND_POUND_SHOCK_RADIUS_PX;
      impact.enemiesHit = aoeRes.enemiesHit;
      impact.budsPopped = aoeRes.budsPopped;
      this.callbacks.onGroundPound?.(impact, impactCx, impactCy, GROUND_POUND_SHOCK_RADIUS_PX);
    } else if (!this.wasOnGround && this.onGround && preImpactVy > 75) {
      // Velocity-scaled spring-damped landing squash-and-recover & radial clay dust puffs
      const strength = Math.min(1, Math.max(0.28, preImpactVy / 400));
      this._squashScale.set(
        1 + 0.18 * strength,
        1 - 0.24 * strength,
        1 + 0.18 * strength,
      );
      this._squashVel.set(0.8 * strength, -1.35 * strength, 0.8 * strength);
      this._landAnimTimer = strength > 0.55 ? 0.16 : 0.10;
      this._jumpTrailBoost = false;
      const feet = this.getFeet3D();
      const surf = this._currentSurface();
      this.particles?.emitDust(feet.x, feet.y, feet.z, 6, 0.78 + 0.38 * strength, surf);
      if (this.landedBridgeIdx >= 0) {
        this.particles?.emitWoodDust(feet.x, feet.y, feet.z, 4);
      }
      this.audio?.playLand(surf, this._pan(feet.x));
      this.callbacks.onLand?.(strength, surf);
    }

    // Playful idle breathing, fidget timer & natural blink micro-expression
    if (this.onGround && Math.abs(this.vx) < 8 && !this.isRolling) {
      if (this._blinkTimer > 0) {
        this._blinkTimer = Math.max(0, this._blinkTimer - dt);
        this.isBlinking = this._blinkTimer > 0;
      } else if (this._idleTimer >= this._nextBlinkTime) {
        this._blinkTimer = 0.14;
        this.isBlinking = true;
        this._nextBlinkTime = this._idleTimer + 3.2 + (Math.sin(this._animTime * 1.7) * 0.5 + 0.5) * 2.2;
      } else {
        this.isBlinking = false;
      }

      if (this._fidgetPlaying) {
        this._fidgetTimer -= dt;
        if (this._fidgetTimer <= 0) {
          this._fidgetPlaying = false;
          this._idleTimer = 0;
          this._nextBlinkTime = 2.6;
          this._nextFidgetTime = 32 + Math.random() * 16;
        }
      } else {
        this._idleTimer += dt;
        if (this._idleTimer >= this._nextFidgetTime) {
          const fidgetAct = this._findAction('idlefidget');
          if (fidgetAct) {
            this._fidgetPlaying = true;
            this._fidgetTimer = Math.max(0.8, fidgetAct.getClip().duration || 1.8);
          } else {
            this._idleTimer = 0;
            this._nextBlinkTime = 2.6;
            this._nextFidgetTime = 32 + Math.random() * 16;
          }
        }
      }
    } else {
      this._idleTimer = 0;
      this._fidgetPlaying = false;
      this._fidgetTimer = 0;
      this._blinkTimer = 0;
      this._nextBlinkTime = 2.6;
      this.isBlinking = false;
    }

    // Turnaround brake-skid dust burst & crisp skid foley when reversing hard at speed
    const isSkidding =
      this.onGround &&
      !this.isRolling &&
      this.moveDir !== 0 &&
      ((this.moveDir > 0 && this.vx < -SKID_SPEED_THRESHOLD) ||
        (this.moveDir < 0 && this.vx > SKID_SPEED_THRESHOLD));
    this.isSkidding = isSkidding;
    if (isSkidding) {
      this._skidGraceTimer = SIDE_FLIP_GRACE_WINDOW;
      if (!this._wasSkidding) {
        this._skidDustTimer = 0;
        this._squashScale.set(1.08, 0.91, 1.08);
      }
      this._skidDustTimer -= dt;
      if (this._skidDustTimer <= 0) {
        this._skidDustTimer = 0.075;
        const feet = this.getFeet3D();
        this.particles?.emitSkidDust(feet.x, feet.y, feet.z, this.vx >= 0 ? 1 : -1, this._currentSurface());
        this.audio?.playSkid(this._pan(feet.x));
      }
    } else {
      this._skidDustTimer = 0;
    }
    this._wasSkidding = isSkidding;

    // Rhythmic roll dust trail while tumbling across solid ground
    if (this.isRolling && this.onGround) {
      this._rollDustTimer -= dt;
      if (this._rollDustTimer <= 0) {
        this._rollDustTimer = 0.065;
        const feet = this.getFeet3D();
        this.particles?.emitStepDust?.(feet.x, feet.y, feet.z, this.rollDir, this._currentSurface());
      }
    } else {
      this._rollDustTimer = 0;
    }

    // Subtle Cliff-Edge Teeter pose detection when idle near a solid ledge or waterfall gap edge
    if (
      this.onGround &&
      !this.onVine &&
      !this.isRolling &&
      !this.isCrouching &&
      !this.isGroundPounding &&
      !this._victoryMode &&
      Math.abs(this.vx) < 10 &&
      this.moveDir === 0
    ) {
      const edgeDir = this._detectCliffEdgeDir(entities);
      this.teeterDir = edgeDir;
      this.isTeetering = edgeDir !== 0;
      if (this.isTeetering) {
        this._teeterTime += dt;
      } else {
        this._teeterTime = 0;
      }
    } else {
      this.teeterDir = 0;
      this.isTeetering = false;
      this._teeterTime = 0;
    }

    // Sprinting heel dust puffs & stride-synced grass/wood footsteps
    if (this.onGround && !isSkidding && !this.isRolling && Math.abs(this.vx) > 45) {
      const absVx = Math.abs(this.vx);
      const speedRatio = Math.min(1.4, absVx / this.physics.walk_max_speed);
      const moveSign = this.vx >= 0 ? 1 : -1;
      const surf = this._currentSurface();
      this._footstepSfxTimer -= dt;
      if (this._footstepSfxTimer <= 0) {
        // Two crisp footsteps per Run stride cycle (~0.33s at walk, ~0.20s at full sprint)
        this._footstepSfxTimer = Math.max(0.18, 0.34 / Math.max(0.65, speedRatio));
        const feet = this.getFeet3D();
        this.audio?.playStep(surf, this._pan(feet.x));
        if (absVx > Math.min(90, this.physics.walk_max_speed * 0.85)) {
          this.particles?.emitStepDust(feet.x, feet.y, feet.z, moveSign, surf);
          if (absVx > 195) {
            // Energetic double heel-wisp when at full sprint speed
            this.particles?.emitStepDust(feet.x - moveSign * 0.08, feet.y + 0.02, feet.z, moveSign, surf);
            if (this.landedBridgeIdx >= 0) {
              this.particles?.emitWoodDust(feet.x, feet.y, feet.z, 2);
            }
          }
          this._stepDustTimer = absVx > 190 ? 0.13 : 0.20;
        }
      } else if (absVx > 135) {
        // Mid-stride subtle wisp keeps sprint trails rhythmic even across short bursts
        this._stepDustTimer -= dt;
        if (this._stepDustTimer <= 0) {
          this._stepDustTimer = absVx > 195 ? 0.125 : 0.185;
          const feet = this.getFeet3D();
          this.particles?.emitStepDust(feet.x, feet.y, feet.z, moveSign, surf);
        }
      }
    } else {
      this._footstepSfxTimer = 0.05;
      if (!this.onGround) this._stepDustTimer = 0.03;
    }

    // Motion-arc jump trail sparkles on energetic leaps, bouncepad launches & Ground Pounds
    const divingTrail = this.isGroundPounding || this.isFastFalling;
    if (!this.onGround && this._jumpTrailBoost && (this.vy < 40 || divingTrail)) {
      this._jumpTrailTimer -= dt;
      if (this._jumpTrailTimer <= 0) {
        this._jumpTrailTimer = divingTrail ? 0.024 : this.vy < -300 ? 0.036 : 0.058;
        const feet = this.getFeet3D();
        this.particles?.emitJumpTrail(
          feet.x,
          feet.y + (divingTrail ? 0.34 : 0.14),
          feet.z,
          divingTrail ? 0xffc84a : this._jumpTrailColor,
        );
      }
    } else if (this.onGround || (this.vy >= 40 && !divingTrail)) {
      this._jumpTrailBoost = false;
    }

    // Emergency Water-Skim Recovery (1-chance 180ms splash-hop window!) -> fallback to 0.45s water-drown beat
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const pcy = this.wy + PLAYER_FRAME_H * 0.5;
    const waterSurfaceY = GAME_H - WATER_ART_H;
    const inWaterGap = this._findFloorGap(pcx) >= 0 && pcy > waterSurfaceY;
    if (!this.isDrowning && inWaterGap) {
      if (this._waterSkimTimer > 0) {
        this._waterSkimTimer = Math.max(0, this._waterSkimTimer - dt);
        if (this.jumpBufferTimer > 0) {
          this._executeWaterSkim();
        } else if (this._waterSkimTimer <= 0) {
          this.canWaterSkim = false;
          this._beginDrowning(pcx);
        }
      } else if (this.canWaterSkim) {
        this._waterSkimTimer = WATER_SKIM_WINDOW;
        this.isGroundPounding = false;
        this._gpWindupTimer = 0;
        this.isFastFalling = false;
        this.isWallSliding = false;
        this.wallSlideDir = 0;
        this.vy = Math.min(this.vy, 38);
        if (this.jumpBufferTimer > 0) {
          this._executeWaterSkim();
        } else {
          const splashX = pcx / TILE_SIZE;
          const splashY = (GAME_H - waterSurfaceY) / TILE_SIZE;
          this.particles?.emitSplash?.(splashX, splashY, this._currentZ, 8);
          this.particles?.emitWaterRipple?.(splashX, splashY, this._currentZ, 1, 0.56);
          this.audio?.playSplash?.(0.72, this._pan(splashX));
        }
      } else {
        this._beginDrowning(pcx);
      }
    } else if (this._waterSkimTimer > 0) {
      this._waterSkimTimer = Math.max(0, this._waterSkimTimer - dt);
    }

    this._updateAnimation(dt);
    this._updateMorphTargets(dt);
    this._sync3DTransform(dt, entities);
  }

  /**
   * Deterministic staging helper for QA screenshots & Showcase mode.
   */
  setHeroPose({
    wx,
    wy,
    facingLeft = false,
    animName = 'Jump',
    animFraction = 0.45,
    yawDeg = null,
    rollRad = null,
    z = ACTOR_Z,
    squash = null,
    entities = null,
  }) {
    this._heroPoseOverride = true;
    this.wx = wx;
    this.wy = wy;
    this.vx = 0;
    this.vy = 0;
    this.facingLeft = facingLeft;
    this.onGround = animName.toLowerCase() === 'idle' || animName.toLowerCase() === 'run';
    this.onVine = animName.toLowerCase() === 'climb';
    this.hurtTimer = 0;
    this.isRolling = false;
    this.rollTimer = 0;
    this._rollSpinRad = 0;
    this.isFastFalling = false;
    this.isApexFluttering = false;
    this._apexFlutterTime = 0;
    this.isSideFlipping = false;
    this._sideFlipTimer = 0;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this._dropThroughTimer = 0;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this.isWallJumping = false;
    this._wallJumpKickTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._waterSkimTimer = 0;
    this._skidGraceTimer = 0;
    this.airChainCount = 0;
    this.isSkidding = false;
    this.isTeetering = false;
    this.teeterDir = 0;
    this.isBlinking = false;
    this._squashVel.set(0, 0, 0);
    this.visualPivot.position.y = 0;
    this.root.visible = true;

    this._activeLaneZ = z;
    this._currentZ = z;
    const x3 = (this.wx + PLAYER_FRAME_W * 0.5) / TILE_SIZE;
    const y3 = (GAME_H - (this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK)) / TILE_SIZE;
    this.root.position.set(x3, y3, z);

    const defaultYaw = facingLeft ? -Math.PI + 0.96 : -0.96;
    this._currentYaw = yawDeg != null ? THREE.MathUtils.degToRad(yawDeg) : defaultYaw;
    const lean =
      rollRad != null
        ? rollRad
        : animName.toLowerCase() === 'jump'
          ? facingLeft
            ? 0.08
            : -0.08
          : 0;
    this.visualPivot.rotation.set(0, this._currentYaw, lean);

    if (squash) {
      this.visualPivot.scale.set(squash[0], squash[1], squash[2]);
    } else if (animName.toLowerCase() === 'jump') {
      this.visualPivot.scale.set(0.96, 1.05, 0.96);
    } else {
      this.visualPivot.scale.set(1, 1, 1);
    }

    if (this.mixer) {
      const action = this._findAction(animName) || this._findAction('idle');
      if (action) {
        this.mixer.stopAllAction();
        action.reset();
        action.enabled = true;
        action.setEffectiveWeight(1);
        action.setEffectiveTimeScale(1);
        action.play();
        const dur = action.getClip().duration || 1;
        action.time = Math.max(0, Math.min(dur * 0.99, dur * animFraction));
        this.currentClipName = action.getClip().name;
        this.mixer.update(0);
      }
    }

    this.root.updateMatrixWorld(true);
    this._updateContactShadow(entities);
  }

  clearHeroPoseOverride() {
    this._heroPoseOverride = false;
  }

  // ---------------------------------------------------------------------------
  // Animation Mixer State Machine
  // ---------------------------------------------------------------------------

  _findAction(name: string): THREE.AnimationAction | null {
    if (!name) return null;
    const lower = name.toLowerCase();
    const exact = this.actions[lower];
    if (exact) return exact;
    for (let i = 0; i < this._actionLookup.length; i++) {
      if (this._actionLookup[i].lower.includes(lower)) {
        return this._actionLookup[i].action;
      }
    }
    return null;
  }

  _playClip(name, fadeSec = 0.1) {
    if (!this.mixer) return;
    const next = this._findAction(name);
    if (!next) return;
    const nextName = next.getClip().name;
    if (this.currentClipName === nextName && next.isRunning()) return;

    const prev = this.currentClipName ? this.actions[this.currentClipName] : null;
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();

    if (prev && prev !== next && fadeSec > 0) {
      prev.crossFadeTo(next, fadeSec, false);
    } else if (prev && prev !== next) {
      prev.stop();
    }
    this.currentClipName = nextName;
  }

  _updateAnimation(dt) {
    if (!this.mixer) return;

    const isSkidding = this.isSkidding;

    let desired = 'idle';
    let timeScale = 1.0;

    if (this.hurtTimer > HURT_TIME - 0.34) {
      desired = 'hurt';
      timeScale = 1.1;
    } else if (this.onVine) {
      desired = 'climb';
      if (this.vy < -2) {
        timeScale = 1.25;
      } else if (this.vy > 2) {
        timeScale = -1.05;
      } else if (Math.abs(this.vx) > 2) {
        timeScale = 0.85;
      } else {
        timeScale = 0.0;
      }
    } else if (this.isGroundPounding) {
      desired = this._hasClipGroundPound ? 'groundpound' : 'fall';
      timeScale = 1.15;
    } else if (this.isRolling) {
      desired = this._hasClipRun ? 'run' : 'jump';
      timeScale = 1.45;
    } else if (!this.onGround) {
      desired = this.vy < 35 && !this.isFastFalling ? 'jump' : 'fall';
      timeScale = this.isApexFluttering ? 1.25 : this.isFastFalling ? 1.3 : 1.0;
    } else if (isSkidding && this._hasClipSkid) {
      desired = 'skid';
      timeScale = 1.0;
    } else if (this.isCrouching) {
      desired = 'idle';
      timeScale = 0.65;
    } else if (this._landAnimTimer > 0 && Math.abs(this.vx) < 35 && this._hasClipLand) {
      desired = 'land';
      timeScale = 1.25;
    } else if (Math.abs(this.vx) > 10) {
      const absVx = Math.abs(this.vx);
      const speedNorm = Math.min(1.5, absVx / this.physics.walk_max_speed);
      if (absVx < 175 && !this.isRunning && this._hasClipWalk) {
        desired = 'walk';
        timeScale = 0.72 + speedNorm * 0.52;
      } else {
        desired = 'run';
        timeScale = 0.58 + speedNorm * 0.68;
      }
    } else if (this._fidgetPlaying && !this.isTeetering && this._hasClipIdleFidget) {
      desired = 'idlefidget';
      timeScale = 1.0;
    } else {
      desired = 'idle';
      timeScale = this.isTeetering ? 1.35 : 1.0;
    }

    // Drive expressive Pixar-Nintendo facial shape keys with warm resting appeal
    const mt = this._morphTargets;
    mt.EyeHappyArc = 0;
    mt.EyeSurprised = 0;
    mt.EyeBlink = 0;
    mt.MouthSmile = 0.35;
    mt.MouthOoh = 0;
    mt.BodyCheekSquash = 0;
    mt.BrowDetermined = 0;
    mt.BrowRaised = 0;
    if (desired === 'hurt') {
      mt.EyeSurprised = 0.95;
      mt.MouthSmile = 0;
      mt.MouthOoh = 0.85;
      mt.BrowRaised = 0.95;
    } else if (this.isGroundPounding) {
      mt.EyeSurprised = 0.75;
      mt.MouthSmile = 0;
      mt.MouthOoh = 0.65;
      mt.BrowDetermined = 0.95;
    } else if (this.isRolling) {
      mt.BrowDetermined = 0.85;
      mt.MouthSmile = 0.72;
      mt.BodyCheekSquash = 0.45;
    } else if (this.isCrouching) {
      mt.BrowDetermined = 0.50;
      mt.MouthSmile = 0.20;
      mt.BodyCheekSquash = 0.55;
    } else if (desired === 'skid' || isSkidding) {
      mt.BrowDetermined = 0.90;
      mt.MouthSmile = 0.18;
      mt.BodyCheekSquash = 0.35;
    } else if (this.isTeetering) {
      mt.EyeSurprised = 0.55;
      mt.MouthSmile = 0;
      mt.MouthOoh = 0.48;
      mt.BrowRaised = 0.85;
    } else if (this.onVine) {
      mt.MouthSmile = 0.34;
      mt.BrowDetermined = 0.36;
      mt.BrowRaised = 0.22;
    } else if (!this.onGround && !this.onVine) {
      if (this.isFastFalling) {
        mt.BrowDetermined = 0.92;
        mt.MouthSmile = 0.20;
        mt.BodyCheekSquash = 0.25;
      } else if (this.isWallSliding) {
        mt.BrowDetermined = 0.85;
        mt.MouthSmile = 0.22;
        mt.BodyCheekSquash = 0.22;
      } else if (this.isMidAirTwirling) {
        mt.EyeHappyArc = 0.65;
        mt.MouthSmile = 0.88;
        mt.BrowRaised = 0.72;
      } else if (this.isBackflipping) {
        mt.EyeHappyArc = 0.72;
        mt.MouthSmile = 0.92;
        mt.BrowRaised = 0.78;
      } else if (this.isSideFlipping) {
        mt.EyeHappyArc = 0.65;
        mt.MouthSmile = 0.85;
        mt.BrowRaised = 0.72;
      } else if (this.vy < -320) {
        mt.EyeHappyArc = 0.50;
        mt.MouthSmile = 0.75;
        mt.BrowRaised = 0.68;
      } else if (Math.abs(this.vy) < 90) {
        mt.MouthSmile = this.isApexFluttering ? 0.55 : 0.42;
        mt.BrowRaised = 0.74;
      } else if (this.vy > 80) {
        mt.BrowRaised = 0.76;
        mt.MouthSmile = this.vy > 300 ? 0.14 : 0.30;
        if (this.vy > 300) mt.MouthOoh = 0.34;
      }
    } else if (this._landAnimTimer > 0) {
      mt.BodyCheekSquash = 0.62;
      mt.MouthSmile = 0.34;
      mt.BrowRaised = 0.18;
    } else if (this.onGround && (Math.abs(this.vx) > 165 || (this.isRunning && Math.abs(this.vx) > 110))) {
      mt.BrowDetermined = 0.78;
      mt.MouthSmile = 0.32;
    } else if (this.onGround && Math.abs(this.vx) > 8) {
      mt.MouthSmile = 0.38;
      mt.BrowRaised = 0.22;
      mt.BrowDetermined = 0.14;
    } else if (this.onGround && Math.abs(this.vx) < 8) {
      if (this.isBlinking) {
        mt.EyeBlink = 1.0;
        mt.MouthSmile = 0.30;
      } else if (this._idleTimer > 1.8) {
        // Gentle relaxed happy squint after standing peacefully idle
        mt.EyeHappyArc = 0.20;
        mt.MouthSmile = 0.44;
        mt.BrowRaised = 0.18;
      } else {
        mt.MouthSmile = 0.35;
        mt.BrowRaised = 0.16;
      }
    }

    const fade =
      desired === 'jump' || desired === 'hurt' || desired === 'groundpound'
        ? 0.06
        : desired === 'skid' || desired === 'land'
          ? 0.08
          : 0.11;
    this._playClip(desired, fade);

    const activeAction = this.currentClipName ? this.actions[this.currentClipName] : null;
    if (activeAction) {
      if (timeScale < 0 && activeAction.time <= 0.001) {
        const dur = activeAction.getClip().duration || 1;
        activeAction.time = Math.max(0.01, dur - 0.01);
      }
      activeAction.setEffectiveTimeScale(timeScale);
    }
    if (this._leafNode && this._lastAppliedLeafOffset !== 0) {
      this._leafNode.rotation.z -= this._lastAppliedLeafOffset;
      this._lastAppliedLeafOffset = 0;
    }
    this.mixer.update(dt);
  }

  _updateMorphTargets(dt) {
    if (this._morphMeshes.length === 0) return;
    const rate = Math.min(1, dt * 14);
    for (let k = 0; k < MORPH_KEYS.length; k++) {
      const key = MORPH_KEYS[k];
      this._morphCurrent[key] += (this._morphTargets[key] - this._morphCurrent[key]) * rate;
    }
    for (let i = 0; i < this._morphMeshes.length; i++) {
      const m = this._morphMeshes[i];
      const dict = m.morphTargetDictionary;
      const infl = m.morphTargetInfluences;
      for (let k = 0; k < MORPH_KEYS.length; k++) {
        const key = MORPH_KEYS[k];
        const idx = dict[key];
        if (idx !== undefined) infl[idx] = this._morphCurrent[key];
      }
    }
  }

  _sync3DTransform(dt, entities) {
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const x3 = pcx / TILE_SIZE;
    let y3 = (GAME_H - (this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK)) / TILE_SIZE;

    // Physically ride the flexing catenary suspension plank dip while standing on a bridge!
    if (this.onGround && this.landedBridgeIdx >= 0 && entities) {
      const br = entities.getBridges()[this.landedBridgeIdx];
      if (br) {
        const idx = Math.floor((pcx - br.x) / BRIDGE_TILE_W);
        const brick = br.bricks[idx];
        if (brick && brick.active && !brick.falling) {
          y3 = brick.baseY3 + (brick.dipY || 0);
        }
      }
    }
    // Smoothly align Mango across true 2.5D depth lanes:
    //  - Lower meadow & front terraces: FRONT_LANE_Z (+0.52) — 0.24m clear in front of recessed pillars (+0.12)
    //  - Climbing recessed vine/rope (+0.18): PLAYER_CLIMB_Z (+0.28) — hands gripping cleanly proud of +0.12 brick face
    //  - Climbing freestanding ladder (+0.54): +0.66
    //  - Recessed climbable pillar tops & Suspension Bridges: PILLAR_TOP_Z (-0.18)
    const targetZ = this.onVine ? this._computeClimbTargetZ() : this._activeLaneZ;
    this._currentZ += (targetZ - this._currentZ) * Math.min(1, dt * 16);

    this._currPos3.set(x3, y3, this._currentZ);
    this.root.position.copy(this._currPos3);

    // Smooth camera-friendly 3/4 yaw slerp (-0.86 right / -2.28 left through front-facing -PI/2!)
    // When climbing, face INTO the ladder/rope/vine (+PI/2 maps local +X face/arms into -Z rungs/rope!)
    // In Victory mode on ground, beam happily toward the camera (-PI/2) with playful sway!
    const isVictoryGrounded = this._victoryMode && this.onGround;
    const isIdleCameraBias = !isVictoryGrounded && this.onGround && !this.onVine && Math.abs(this.vx) < 8;
    const idleBias = isIdleCameraBias ? (this.facingLeft ? 0.12 : -0.12) : 0;
    const targetYaw = isVictoryGrounded
      ? -Math.PI * 0.5 + Math.sin(this._victoryTime * 2.6) * 0.16
      : this.onVine
        ? Math.PI * 0.5 + (this.facingLeft ? 0.18 : -0.18)
        : (this.facingLeft ? LEFT_YAW : RIGHT_YAW) + idleBias;
    const yawLerp = Math.min(1, dt * (isVictoryGrounded ? 9 : 13));
    const dYaw = ((targetYaw - this._currentYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    this._currentYaw += dYaw * yawLerp;

    // Subtle sprint lean, turnaround skid back-lean, crouch-roll tumble, roll-jump / skid side-flip flourish,
    // victory celebration bounce, cliff-edge teeter, climb torso sway, or airborne arc poise (single trig pass!)
    let targetLean = 0;
    let activeSpinRad = 0;
    let teeterWave = 0;
    let flutterWave = 0;
    let victoryBounce = 0;
    const isRollJumpSpinning = !this.onGround && this.isRollJumping && this._rollJumpFlourishTimer > 0;
    const isSideFlipSpinning = !this.onGround && this.isSideFlipping && this._sideFlipTimer > 0;
    const isBackflipSpinning = !this.onGround && this.isBackflipping && this._backflipTimer > 0;
    if (this.isRolling) {
      const rollProgress = 1 - Math.max(0, Math.min(1, this.rollTimer / ROLL_DURATION));
      this._rollSpinRad = -Math.PI * 2 * rollProgress;
      activeSpinRad = this._rollSpinRad;
      // Rotate cleanly around body center (r=0.26m) so the tucked mango kisses the ground without dipping below FLOOR_Y
      this.visualPivot.position.y = 0.26 * (1 - Math.cos(activeSpinRad));
    } else if (isRollJumpSpinning) {
      const flourishProgress = 1 - Math.max(0, Math.min(1, this._rollJumpFlourishTimer / ROLL_JUMP_FLOURISH_DUR));
      activeSpinRad = -Math.PI * 2 * flourishProgress;
      this.visualPivot.position.y = 0.24 * (1 - Math.cos(activeSpinRad));
    } else if (isBackflipSpinning) {
      const flipProgress = 1 - Math.max(0, Math.min(1, this._backflipTimer / BACKFLIP_SPIN_DUR));
      activeSpinRad = Math.PI * 2 * flipProgress;
      this.visualPivot.position.y = 0.25 * (1 - Math.cos(activeSpinRad));
    } else if (isSideFlipSpinning) {
      const flipProgress = 1 - Math.max(0, Math.min(1, this._sideFlipTimer / SIDE_FLIP_SPIN_DUR));
      activeSpinRad = Math.PI * 2 * flipProgress;
      this.visualPivot.position.y = 0.25 * (1 - Math.cos(activeSpinRad));
    } else if (isVictoryGrounded) {
      this._rollSpinRad = 0;
      const bounceWave = Math.sin(this._victoryTime * 5.2);
      victoryBounce = Math.abs(bounceWave);
      this.visualPivot.position.y = victoryBounce * 0.14;
      targetLean = Math.sin(this._victoryTime * 10.4) * 0.085;
      this._currentLean += (targetLean - this._currentLean) * Math.min(1, dt * 14);
    } else {
      this._rollSpinRad = 0;
      // Smoothly damp any residual spin pivot lift back to 0 (eliminates 1-frame snap on roll/flip cancel!)
      if (this.visualPivot.position.y > 0.002) {
        this.visualPivot.position.y *= Math.max(0, 1 - dt * 22);
      } else {
        this.visualPivot.position.y = 0;
      }
      if (this.onVine) {
        const movingClimb = Math.abs(this.vx) > 2 || Math.abs(this.vy) > 2;
        targetLean = movingClimb ? Math.sin(this._animTime * 11.5) * 0.085 : 0;
      } else if (this.isSkidding) {
        // Symmetric heel-digging skid tilt: torso leans back against slide momentum in both directions
        const facingSign = this.facingLeft ? -1 : 1;
        targetLean = Math.sign(this.vx) * facingSign * 0.24;
      } else if (this.isTeetering) {
        const facingSign = this.facingLeft ? -1 : 1;
        const towardEdgeSign = -this.teeterDir * facingSign;
        teeterWave = Math.sin(this._teeterTime * 9.5);
        targetLean = towardEdgeSign * (0.11 + 0.085 * teeterWave);
      } else if (this.onGround && Math.abs(this.vx) > 25) {
        const facingSign = this.facingLeft ? -1 : 1;
        const absVx = Math.abs(this.vx);
        const sprintSpan = Math.max(1, this.physics.run_max_speed - this.physics.walk_max_speed);
        const sprintFactor = Math.max(0, Math.min(1, (absVx - this.physics.walk_max_speed) / sprintSpan));
        targetLean = -(this.vx / this.physics.run_max_speed) * facingSign * (0.11 + 0.045 * sprintFactor);
      } else if (this.isWallSliding) {
        const facingSign = this.facingLeft ? -1 : 1;
        targetLean = -this.wallSlideDir * facingSign * 0.18;
      } else if (!this.onGround) {
        // Subtle airborne velocity tilt + light playful flutter kick near jump apex!
        const dirSign = this.facingLeft ? -1 : 1;
        const arcTilt = Math.max(-0.11, Math.min(0.11, (-this.vy / 460) * 0.095)) * dirSign;
        if (this.isApexFluttering) {
          flutterWave = Math.sin(this._apexFlutterTime * 28);
        }
        targetLean = -(this.vx / this.physics.run_max_speed) * 0.075 + arcTilt + flutterWave * 0.042;
      }
      this._currentLean += (targetLean - this._currentLean) * Math.min(1, dt * 12);
    }

    // Spring-damped Pixar squash-and-stretch with victory rhythm, landing recovery, roll curl,
    // roll-jump / side-flip tuck, skid brace, teeter balance, idle breathing, apex flutter & fast-fall tuck!
    let sqTarget = ONE_VEC;
    if (this.isRolling) {
      sqTarget = ROLL_CURL_VEC;
    } else if (isRollJumpSpinning) {
      sqTarget = ROLL_JUMP_TUCK_VEC;
    } else if (isBackflipSpinning) {
      sqTarget = BACKFLIP_TUCK_VEC;
    } else if (isSideFlipSpinning) {
      sqTarget = SIDE_FLIP_TUCK_VEC;
    } else if (isVictoryGrounded) {
      const stretch = (victoryBounce - 0.35) * 0.14;
      VICTORY_BOUNCE_VEC.set(1 - stretch * 0.55, 1 + stretch, 1 - stretch * 0.55);
      sqTarget = VICTORY_BOUNCE_VEC;
    } else if (this.isCrouching) {
      sqTarget = CROUCH_SQUASH_VEC;
    } else if (this.isSkidding) {
      sqTarget = SKID_BRACE_VEC;
    } else if (this.isTeetering) {
      TEETER_SQUASH_VEC.set(1 - 0.025 * teeterWave, 1 + 0.035 * teeterWave, 1 - 0.025 * teeterWave);
      sqTarget = TEETER_SQUASH_VEC;
    } else if (!this.onGround && !this.onVine) {
      if (this.isFastFalling) {
        sqTarget = FAST_FALL_TUCK_VEC;
      } else if (this.isWallSliding) {
        sqTarget = WALL_SLIDE_SQUASH_VEC;
      } else if (this.isMidAirTwirling) {
        sqTarget = TWIRL_SQUASH_VEC;
      } else if (this.isApexFluttering) {
        const fw = flutterWave * 0.016;
        APEX_FLUTTER_VEC.set(1.045 + fw, 0.965 - fw, 1.045 + fw);
        sqTarget = APEX_FLUTTER_VEC;
      } else if (Math.abs(this.vy) < APEX_VY_THRESHOLD) {
        sqTarget = APEX_POISE_VEC;
      } else if (this.vy > 210) {
        sqTarget = FALL_STRETCH_VEC;
      }
    } else if (this.onGround && !this.onVine && Math.abs(this.vx) < 8 && this._landAnimTimer <= 0) {
      // Subtle living idle chest breathing (zero root position movement!)
      const breathe = Math.sin(this._animTime * 2.9);
      IDLE_BREATHE_VEC.set(1 - 0.008 * breathe, 1 + 0.016 * breathe, 1 - 0.008 * breathe);
      sqTarget = IDLE_BREATHE_VEC;
    }

    const ax = (sqTarget.x - this._squashScale.x) * SQUASH_SPRING_K - this._squashVel.x * SQUASH_SPRING_D;
    const ay = (sqTarget.y - this._squashScale.y) * SQUASH_SPRING_K - this._squashVel.y * SQUASH_SPRING_D;
    const az = (sqTarget.z - this._squashScale.z) * SQUASH_SPRING_K - this._squashVel.z * SQUASH_SPRING_D;
    this._squashVel.x += ax * dt;
    this._squashVel.y += ay * dt;
    this._squashVel.z += az * dt;
    this._squashScale.x = Math.max(0.62, Math.min(1.45, this._squashScale.x + this._squashVel.x * dt));
    this._squashScale.y = Math.max(0.58, Math.min(1.45, this._squashScale.y + this._squashVel.y * dt));
    this._squashScale.z = Math.max(0.62, Math.min(1.45, this._squashScale.z + this._squashVel.z * dt));

    const twirlProgress = this.isMidAirTwirling
      ? 1 - Math.max(0, Math.min(1, this._twirlTimer / TWIRL_DURATION))
      : 0;
    const twirlYawOffset = this.isMidAirTwirling
      ? (this.facingLeft ? -1 : 1) * Math.PI * 2 * twirlProgress
      : 0;
    this.visualPivot.rotation.set(
      0,
      this._currentYaw + twirlYawOffset,
      this.isRolling || isRollJumpSpinning || isBackflipSpinning || isSideFlipSpinning
        ? activeSpinRad
        : this._currentLean,
    );
    this.visualPivot.scale.copy(this._squashScale);

    // Additive leaf/stem wiggle during Goal Star victory, jumps & brisk movement (never overwrites clip pose!)
    if (this._leafNode) {
      if (this._lastAppliedLeafOffset !== 0) {
        this._leafNode.rotation.z -= this._lastAppliedLeafOffset;
        this._lastAppliedLeafOffset = 0;
      }
      const leafOffset = isVictoryGrounded
        ? Math.sin(this._victoryTime * 15.6) * 0.24
        : !this.onGround && !this.onVine
          ? Math.max(-0.22, Math.min(0.22, this.vy * 0.00046))
          : this.onGround && Math.abs(this.vx) > 25
            ? Math.sin(this._animTime * 9.0) * 0.08 * Math.min(1, Math.abs(this.vx) / 220)
            : 0;
      this._leafNode.rotation.z += leafOffset;
      this._lastAppliedLeafOffset = leafOffset;
    }

    // Invincibility blink during hurtTimer
    if (this.hurtTimer > 0) {
      this._blinkHidden = Math.floor(this.hurtTimer * 16) % 2 === 0;
      this.root.visible = !this._blinkHidden;
    } else {
      this._blinkHidden = false;
      this.root.visible = true;
    }

    this._updateActionRibbon(dt, entities);
    this._updateContactShadow(entities);
  }

  _updateActionRibbon(dt: number, entities: PlayerEntitiesView | null) {
    if (this._heroPoseOverride || !this.root.visible) {
      this._trailCount = 0;
      this._trailAlpha = 0;
      this._ribbonMesh.visible = false;
      this._ribbonGeo.setDrawRange(0, 0);
      return;
    }

    const wonderActive = Boolean(entities?.isWonderActive?.());
    const diving = this.isGroundPounding || this.isFastFalling;
    const acrobatic =
      this.isRolling ||
      this.isMidAirTwirling ||
      this.isBackflipping ||
      this.isSideFlipping ||
      this._jumpTrailBoost;
    const wonderFast = wonderActive && (!this.onGround || Math.abs(this.vx) > 125);
    const active = !this.isDrowning && (diving || acrobatic || wonderFast);

    if (active) {
      this._trailAlpha = Math.min(1, this._trailAlpha + dt * 14);
      const maxPts = this._trailPoints.length;
      const hx = this.root.position.x;
      const hy = this.root.position.y + 0.34;
      const hz = this.root.position.z - 0.05;
      if (
        this._trailCount === 0 ||
        Math.hypot(hx - this._trailPoints[0].x, hy - this._trailPoints[0].y) > 0.02
      ) {
        for (let i = Math.min(this._trailCount, maxPts - 1); i > 0; i--) {
          this._trailPoints[i].x = this._trailPoints[i - 1].x;
          this._trailPoints[i].y = this._trailPoints[i - 1].y;
          this._trailPoints[i].z = this._trailPoints[i - 1].z;
        }
        this._trailPoints[0].x = hx;
        this._trailPoints[0].y = hy;
        this._trailPoints[0].z = hz;
        if (this._trailCount < maxPts) this._trailCount++;
      } else {
        this._trailPoints[0].x = hx;
        this._trailPoints[0].y = hy;
        this._trailPoints[0].z = hz;
      }
    } else {
      this._trailAlpha = Math.max(0, this._trailAlpha - dt * 6.5);
      if (this._trailAlpha <= 0.01) {
        this._trailCount = 0;
        this._ribbonMesh.visible = false;
        this._ribbonGeo.setDrawRange(0, 0);
        return;
      }
    }

    const n = this._trailCount;
    if (n < 2) {
      this._ribbonMesh.visible = false;
      this._ribbonGeo.setDrawRange(0, 0);
      return;
    }

    if (diving) {
      this._trailColorCur.setHex(0xffc84a);
    } else if (wonderActive) {
      const cyc = 0.5 + 0.5 * Math.sin(this._animTime * 4.2);
      this._trailColorCur.setHex(0x42f5ff).lerp(new THREE.Color(0xf26bff), cyc);
    } else {
      this._trailColorCur.setHex(this._jumpTrailColor || 0xffe46e);
    }

    const baseHalfW = diving ? 0.22 : acrobatic ? 0.16 : 0.13;
    const invN = 1 / Math.max(1, n - 1);
    const wonderSecond = new THREE.Color(0xffe164);
    const segColor = new THREE.Color();

    for (let i = 0; i < n; i++) {
      const p = this._trailPoints[i];
      const prev = i > 0 ? this._trailPoints[i - 1] : p;
      const next = i + 1 < n ? this._trailPoints[i + 1] : p;
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const len = Math.hypot(tx, ty);
      if (len > 1e-5) {
        tx /= len;
        ty /= len;
      } else {
        tx = 1;
        ty = 0;
      }
      const nx = -ty;
      const ny = tx;
      const u = i * invN;
      const taper = Math.pow(1 - u, 1.35);
      const hw = baseHalfW * taper;
      const alpha = this._trailAlpha * taper * (1 - u * 0.35);

      const vi = i * 6;
      const pz = p.z - u * 0.04;
      this._ribbonPosArr[vi] = p.x + nx * hw;
      this._ribbonPosArr[vi + 1] = p.y + ny * hw;
      this._ribbonPosArr[vi + 2] = pz;
      this._ribbonPosArr[vi + 3] = p.x - nx * hw;
      this._ribbonPosArr[vi + 4] = p.y - ny * hw;
      this._ribbonPosArr[vi + 5] = pz;

      segColor.copy(this._trailColorCur);
      if (wonderActive) {
        segColor.lerp(wonderSecond, u * 0.65);
      }
      const cr = segColor.r * alpha;
      const cg = segColor.g * alpha;
      const cb = segColor.b * alpha;
      this._ribbonColArr[vi] = cr;
      this._ribbonColArr[vi + 1] = cg;
      this._ribbonColArr[vi + 2] = cb;
      this._ribbonColArr[vi + 3] = cr;
      this._ribbonColArr[vi + 4] = cg;
      this._ribbonColArr[vi + 5] = cb;
    }

    const posAttr = this._ribbonGeo.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this._ribbonGeo.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this._ribbonGeo.setDrawRange(0, (n - 1) * 6);
    this._ribbonMat.opacity = 0.78 * this._trailAlpha;
    this._ribbonMesh.visible = true;
  }

  _updateContactShadow(entities) {
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const feetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    let bestSurfaceY = Infinity;
    // 3D Y of the chosen surface; bridges override this with the sagging plank height
    let bestSurfaceY3 = NaN;

    // Floor check (if not over a gap)
    if (this._findFloorGap(pcx) < 0 && FLOOR_Y >= feetY - 2) {
      bestSurfaceY = FLOOR_Y;
    }

    // Static platforms
    for (let i = 0; i < this._platforms.length; i++) {
      const p = this._platforms[i];
      if (pcx >= p.x - 4 && pcx <= p.x + p.w + 4 && p.y >= feetY - 2 && p.y < bestSurfaceY) {
        bestSurfaceY = p.y;
      }
    }

    // Dynamic float platforms, bridges, spike platforms & bouncepads
    if (entities) {
      const fps = entities.getFloatPlatforms();
      for (let i = 0; i < fps.length; i++) {
        const fp = fps[i];
        if (!fp.active || fp.falling) continue;
        if (pcx >= fp.x - 4 && pcx <= fp.x + fp.w + 4 && fp.y >= feetY - 2 && fp.y < bestSurfaceY) {
          bestSurfaceY = fp.y;
        }
      }
      const spikePlatforms = entities.getSpikePlatforms?.() || EMPTY_LIST;
      for (let i = 0; i < spikePlatforms.length; i++) {
        const sp = spikePlatforms[i];
        if (!sp.active) continue;
        if (pcx >= sp.x - 4 && pcx <= sp.x + sp.w + 4 && sp.y >= feetY - 2 && sp.y < bestSurfaceY) {
          bestSurfaceY = sp.y;
          bestSurfaceY3 = NaN;
        }
      }
      const bouncepads = entities.getBouncepads?.() || EMPTY_LIST;
      for (let i = 0; i < bouncepads.length; i++) {
        const bp = bouncepads[i];
        const bpLeft = bp.x + BOUNCEPAD_ART_X - 4;
        const bpRight = bpLeft + BOUNCEPAD_ART_W + 8;
        const bpTopY = (typeof bp.y === 'number' ? bp.y : FLOOR_Y - 18) + 4;
        if (pcx >= bpLeft && pcx <= bpRight && bpTopY >= feetY - 14 && bpTopY < bestSurfaceY) {
          bestSurfaceY = bpTopY;
          bestSurfaceY3 = NaN;
        }
      }
      const bridges = entities.getBridges();
      for (let i = 0; i < bridges.length; i++) {
        const br = bridges[i];
        if (
          this._bridgeHasSolidAt(br, pcx) &&
          br.baseY >= feetY - 2 &&
          br.baseY < bestSurfaceY
        ) {
          bestSurfaceY = br.baseY;
          // Rest the disc on the actual catenary-sagged + dynamically dipped plank top under Mango
          const idx = Math.floor((pcx - br.x) / BRIDGE_TILE_W);
          const brick = br.bricks[idx];
          bestSurfaceY3 = brick ? brick.baseY3 + (brick.dipY || 0) : NaN;
        }
      }
    }

    if (!Number.isFinite(bestSurfaceY) || !this.root.visible) {
      this._shadowMesh.visible = false;
      this._shadowRingMesh.visible = false;
      return;
    }

    const victoryLiftPx = this._victoryMode && this.onGround ? this.visualPivot.position.y * TILE_SIZE : 0;
    const heightAbovePx = Math.max(0, bestSurfaceY - feetY) + victoryLiftPx;
    if (heightAbovePx > 260) {
      this._shadowMesh.visible = false;
      this._shadowRingMesh.visible = false;
      return;
    }

    const t = Math.min(1, heightAbovePx / 260);
    const scale = 1.04 - t * 0.56;
    const surfaceY3 = Number.isFinite(bestSurfaceY3)
      ? bestSurfaceY3
      : (GAME_H - bestSurfaceY) / TILE_SIZE;
    this._shadowMesh.visible = true;
    this._shadowMesh.position.set(
      pcx / TILE_SIZE,
      surfaceY3 + 0.022,
      this.root.position.z
    );
    this._shadowMesh.scale.set(scale, 1, scale * 0.84);
    this._shadowMat.opacity = 0.78 * (1 - t * 0.68);

    const showRing = heightAbovePx > 8 || this.isGroundPounding;
    this._shadowRingMesh.visible = showRing;
    if (showRing) {
      const ringScale = 1.10 + t * 0.48;
      this._shadowRingMesh.position.set(
        pcx / TILE_SIZE,
        surfaceY3 + 0.025,
        this.root.position.z
      );
      this._shadowRingMesh.scale.set(ringScale, 1, ringScale * 0.86);
      this._shadowRingMat.color.setHex(this.isGroundPounding ? 0xffea6b : 0xffe27a);
      this._shadowRingMat.opacity = (this.isGroundPounding ? 0.72 : 0.42) * (1 - t * 0.55);
    }
  }

  // ---------------------------------------------------------------------------
  // Exact 1:1 Super Mango C-Engine Input, Motion & Collision Rules
  // ---------------------------------------------------------------------------

  _handleInput(inp) {
    const left = Boolean(inp?.left);
    const right = Boolean(inp?.right);
    const up = Boolean(inp?.up);
    const down = Boolean(inp?.down);
    const jumpDown = Boolean(inp?.jump);
    const runDown = Boolean(inp?.run);

    const knockedBack = this.hurtTimer > HURT_TIME - KNOCKBACK_GRAB_LOCK;
    const downJustPressed = down && !this._downPrev;
    const runJustPressed = runDown && !this._runPrev;
    this._downPrev = down;
    this._runPrev = runDown;

    if (!this.onVine && !jumpDown && !knockedBack && this._climbRegrabLock <= 0) {
      if (up) {
        this._tryGrabClimbable(false);
      } else if (down && this.onGround) {
        this._tryGrabClimbable(true);
      }
    }

    const inputDir = (right ? 1 : 0) - (left ? 1 : 0);

    // Allow cancelling an active roll immediately when pressing the opposite direction
    if (this.isRolling && inputDir !== 0 && inputDir === -this.rollDir) {
      this._cancelRoll(false);
    }

    // Grounded Crouch-Roll / Tumble-Dash (explicit Down + Run/Shift so casual Down taps stay predictable)
    if (
      !this.onVine &&
      !this.isRolling &&
      !this.isGroundPounding &&
      !knockedBack &&
      this.onGround &&
      this.rollCooldown <= 0
    ) {
      const downPlusRun = (downJustPressed && runDown) || (down && runJustPressed);
      if (downPlusRun) {
        const dir =
          inputDir !== 0
            ? inputDir
            : Math.abs(this.vx) > 10
              ? Math.sign(this.vx)
              : this.facingLeft
                ? -1
                : 1;
        this._startRoll(dir);
      }
    }

    // True Stationary Crouch when holding Down on solid ground while slow (|vx| < 45) & not rolling/climbing
    if (
      !this.onVine &&
      !this.isRolling &&
      !this.isGroundPounding &&
      !knockedBack &&
      !this._victoryMode &&
      this.onGround &&
      down &&
      !runDown &&
      Math.abs(this.vx) < CROUCH_MAX_SPEED
    ) {
      this.isCrouching = true;
    } else {
      this.isCrouching = false;
    }

    // Mid-air Stomp-Drop / Fast-Fall (hold Down mid-air) vs Ground Pound (Down + Run or double-tap Down mid-air!)
    if (!this.onGround && !this.onVine && !this.isRolling && !knockedBack) {
      const wantsGroundPound =
        !this.isGroundPounding &&
        this._gpCooldown <= 0 &&
        this.vy > -210 &&
        ((downJustPressed && runDown) ||
          (down && runJustPressed) ||
          (downJustPressed && this._airDownTapTimer > 0));

      if (wantsGroundPound) {
        this.isGroundPounding = true;
        this.isFastFalling = false;
        this.isWallSliding = false;
        this.wallSlideDir = 0;
        this.isMidAirTwirling = false;
        this._twirlTimer = 0;
        this._airDownTapTimer = 0;
        this._gpWindupTimer = 0.095;
        this.jumpBufferTimer = 0;
        this._squashScale.set(1.22, 0.78, 1.22);
        this._squashVel.set(0.5, -0.9, 0.5);
        this.jumpCutArmed = false;
      } else {
        // Pressing or releasing Run mid-air leaves air physics untouched until landing
        if (downJustPressed) {
          this._airDownTapTimer = GP_DOUBLE_TAP_WINDOW;
        }
        if (down && !this.isGroundPounding && this.vy > -65) {
          if (!this.isFastFalling) {
            this.isFastFalling = true;
            this.jumpCutArmed = false;
            if (this.vy < FAST_FALL_INIT_VY) {
              this.vy = FAST_FALL_INIT_VY;
            }
            this._squashScale.set(0.88, 1.16, 0.88);
            this._squashVel.set(-0.4, 0.8, -0.4);
            this.audio?.playFastFall?.(this._pan(this.getFeet3D().x));
          }
        } else {
          this.isFastFalling = false;
        }
      }
    } else {
      this.isFastFalling = false;
      this._airDownTapTimer = 0;
    }

    if (this.onVine) {
      this.isGroundPounding = false;
      this.vy = 0;
      if (up) this.vy = -CLIMB_SPEED;
      if (down) this.vy = CLIMB_SPEED;
      this.vx = inputDir * CLIMB_H_SPEED;
      if (inputDir < 0) this.facingLeft = true;
      else if (inputDir > 0) this.facingLeft = false;
      this.isRunning = runDown;
      this.airIsRunning = runDown;

      if (jumpDown) {
        this.onVine = false;
        this._climbRegrabLock = 0.16;
        this._climbJumpClearTimer = 0.34;
        this._climbClearOriginX = this.getCenterX();
        this.moveDir = inputDir;
        this._startJump();
      } else {
        this.moveDir = 0;
      }
    } else {
      this.isRunning = runDown;
      this.moveDir = this.isCrouching ? 0 : inputDir;
      if (!this.isRolling) {
        if (inputDir < 0) this.facingLeft = true;
        else if (inputDir > 0) this.facingLeft = false;
      }

      if (jumpDown) {
        if (this.isGroundPounding) {
          this.jumpHeld = true;
          this.jumpBufferTimer = 0;
        } else if (!this.jumpHeld) {
          this._pressJump();
        }
      } else {
        this._releaseJump();
      }
    }
  }

  _startRoll(dir: number) {
    const safeDir = dir < 0 ? -1 : 1;
    this.isRolling = true;
    this.rollDir = safeDir;
    this.rollTimer = ROLL_DURATION;
    this._rollSpinRad = 0;
    this._rollDustTimer = 0.03;
    this.facingLeft = safeDir < 0;
    this.isCrouching = false;
    this.isSkidding = false;
    this.isTeetering = false;
    this.teeterDir = 0;
    this.vx = safeDir * Math.max(ROLL_BURST_SPEED, Math.abs(this.vx) + 45);
    this._squashScale.set(1.24, 0.72, 1.24);
    const feet = this.getFeet3D();
    this.particles?.emitSkidDust?.(feet.x, feet.y, feet.z, -safeDir);
    this.particles?.emitDust?.(feet.x, feet.y, feet.z, 4, 0.78);
    this.audio?.playSkid?.(this._pan(feet.x));
    this.callbacks.onRoll?.(safeDir);
  }

  _cancelRoll(hitWall = false) {
    if (!this.isRolling) return;
    this.isRolling = false;
    this.rollTimer = 0;
    this.rollCooldown = ROLL_COOLDOWN;
    this._rollSpinRad = 0;
    this.visualPivot.position.y = 0;
    if (hitWall) {
      this._squashScale.set(0.84, 1.18, 0.84);
      const feet = this.getFeet3D();
      this.particles?.emitDust?.(feet.x, feet.y + 0.14, feet.z, 4, 0.72);
    }
  }

  _startJump() {
    let fromRoll = false;
    let fromSkidFlip = false;
    let fromCrouchBackflip = false;
    const onFloatPlatform = this.landedFpIdx >= 0 || this.prevFpLandedIdx >= 0;
    const reversingHard =
      this.onGround &&
      this.moveDir !== 0 &&
      ((this.moveDir > 0 && this.vx < -SKID_SPEED_THRESHOLD) ||
        (this.moveDir < 0 && this.vx > SKID_SPEED_THRESHOLD));

    if (this.isRolling || (this._rollCoyoteTimer > 0 && Math.abs(this.vx) >= this.physics.walk_max_speed)) {
      const carryDir = this.isRolling ? this.rollDir : Math.sign(this.vx) || this.rollDir;
      const boostSpeed = Math.min(
        ROLL_BURST_SPEED,
        Math.max(Math.abs(this.vx), this.physics.run_max_speed * ROLL_JUMP_SPEED_MULT),
      );
      this.vx = carryDir * boostSpeed;
      this.airIsRunning = true;
      this.isRolling = false;
      this.rollTimer = 0;
      this.rollCooldown = ROLL_COOLDOWN * 0.5;
      this._rollCoyoteTimer = 0;
      this._rollSpinRad = 0;
      this.isRollJumping = true;
      this._rollJumpFlourishTimer = ROLL_JUMP_FLOURISH_DUR;
      this.isSideFlipping = false;
      this._sideFlipTimer = 0;
      this.isBackflipping = false;
      this._backflipTimer = 0;
      this.visualPivot.position.y = 0;
      fromRoll = true;
    } else if (this.isCrouching && this.onGround) {
      // Joyful high Crouch-Backflip (~10% higher reach + graceful reverse tuck spin + sparkle puff!)
      this.isCrouching = false;
      this.isBackflipping = true;
      this._backflipTimer = BACKFLIP_SPIN_DUR;
      this.isRollJumping = false;
      this._rollJumpFlourishTimer = 0;
      this.isSideFlipping = false;
      this._sideFlipTimer = 0;
      const backDir = this.facingLeft ? 1 : -1;
      this.vx = backDir * BACKFLIP_HORIZ_SPEED;
      fromCrouchBackflip = true;
    } else if (
      this.moveDir !== 0 &&
      (this.isSkidding || this._skidGraceTimer > 0 || reversingHard)
    ) {
      // Celebratory Skid Side-Flip: ~6% extra crisp vertical hop + 360 deg backflip flourish + dust/sparkle burst!
      this.isSideFlipping = true;
      this._sideFlipTimer = SIDE_FLIP_SPIN_DUR;
      this._skidGraceTimer = 0;
      this.isSkidding = false;
      this.isRollJumping = false;
      this._rollJumpFlourishTimer = 0;
      this.isBackflipping = false;
      this._backflipTimer = 0;
      const flipSpeed = Math.max(105, Math.min(this.physics.walk_max_speed * 0.78, Math.abs(this.vx) * 0.65));
      this.vx = this.moveDir * flipSpeed;
      fromSkidFlip = true;
    } else {
      this.isRollJumping = false;
      this._rollJumpFlourishTimer = 0;
      this.isSideFlipping = false;
      this._sideFlipTimer = 0;
      this.isBackflipping = false;
      this._backflipTimer = 0;
    }
    this.isCrouching = false;
    if (!fromRoll) {
      this.airIsRunning = this.isRunning || Math.abs(this.vx) > this.physics.walk_max_speed + 1;
    }
    this.vy = fromCrouchBackflip
      ? JUMP_VY * BACKFLIP_VY_MULT
      : fromSkidFlip
        ? JUMP_VY * SIDE_FLIP_VY_MULT
        : JUMP_VY;

    // Inherit moving / WONDER_WAVE platform momentum cleanly on jump takeoff (upward lift only, never downward drag!)
    if (onFloatPlatform && (Math.abs(this._platformVelX) > 1 || Math.abs(this._platformVelY) > 1)) {
      this.vx = Math.max(-ROLL_BURST_SPEED, Math.min(ROLL_BURST_SPEED, this.vx + this._platformVelX * 0.85));
      if (Math.abs(this.vx) > this.physics.walk_max_speed) {
        this.airIsRunning = true;
      }
      if (this._platformVelY < 0) {
        this.vy += Math.max(-95, this._platformVelY * 0.55);
      }
      this._platformVelX = 0;
      this._platformVelY = 0;
    }

    this.onGround = false;
    this.isGroundPounding = false;
    this._gpWindupTimer = 0;
    this.isFastFalling = false;
    this.isApexFluttering = false;
    this._apexFlutterTime = 0;
    this.jumpHeld = true;
    this.jumpCutArmed = true;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    // Elastic Pixar takeoff stretch + upward spring pop & motion-arc trail on running/roll/backflip/side-flip leaps
    if (fromCrouchBackflip) {
      this._squashScale.set(0.80, 1.30, 0.80);
      this._squashVel.set(-0.9, 1.7, -0.9);
    } else if (fromSkidFlip) {
      this._squashScale.set(0.82, 1.28, 0.82);
      this._squashVel.set(-0.8, 1.5, -0.8);
    } else {
      this._squashScale.set(0.86, 1.24, 0.86);
      this._squashVel.set(-0.6, 1.2, -0.6);
    }
    this._jumpTrailBoost = fromRoll || fromCrouchBackflip || fromSkidFlip || Math.abs(this.vx) > 110;
    this._jumpTrailColor = fromCrouchBackflip
      ? 0x8ef5ff
      : fromSkidFlip
        ? 0xffd966
        : fromRoll
          ? 0xffe478
          : 0xfff09a;
    this._jumpTrailTimer = 0.02;
    const feet = this.getFeet3D();
    this.particles?.emitDust(
      feet.x,
      feet.y,
      feet.z,
      fromCrouchBackflip || fromSkidFlip ? 7 : 5,
      fromCrouchBackflip || fromSkidFlip ? 0.95 : 0.82,
    );
    if (fromRoll || fromCrouchBackflip || fromSkidFlip) {
      this.particles?.emitSparkle?.(
        feet.x,
        feet.y + 0.16,
        feet.z,
        fromCrouchBackflip ? 7 : fromSkidFlip ? 6 : 4,
        this._jumpTrailColor,
      );
    }
    this.audio?.playJump(this._pan(feet.x));
    this.callbacks.onJump?.();
  }

  _startWallJump() {
    const kickDir = this._wallCoyoteDir !== 0 ? -this._wallCoyoteDir : this.facingLeft ? 1 : -1;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this._wallCoyoteDir = 0;
    this.isWallJumping = true;
    this._wallJumpKickTimer = WALL_JUMP_KICK_LOCK;
    this.vx = kickDir * WALL_JUMP_VX;
    this.vy = WALL_JUMP_VY;
    this.facingLeft = kickDir < 0;
    this.onGround = false;
    this.isGroundPounding = false;
    this._gpWindupTimer = 0;
    this.isFastFalling = false;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this.isSideFlipping = false;
    this._sideFlipTimer = 0;
    this.isRollJumping = false;
    this._rollJumpFlourishTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._canMidAirTwirl = true;
    this.isApexFluttering = false;
    this._apexFlutterTime = 0;
    this.jumpHeld = true;
    this.jumpCutArmed = true;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this._squashScale.set(0.80, 1.28, 0.80);
    this._squashVel.set(-0.85, 1.55, -0.85);
    this._jumpTrailBoost = true;
    this._jumpTrailColor = 0x9effc8;
    this._jumpTrailTimer = 0.015;
    const feet = this.getFeet3D();
    this.particles?.emitDust?.(feet.x - kickDir * 0.22, feet.y + 0.16, feet.z, 6, 0.88);
    this.particles?.emitSparkle?.(feet.x - kickDir * 0.20, feet.y + 0.22, feet.z, 7, 0x9effc8);
    this.audio?.playJump?.(this._pan(feet.x));
    this.callbacks.onJump?.();
  }

  _executeWaterSkim() {
    this._waterSkimTimer = 0;
    this.canWaterSkim = false;
    this.lastWaterSkimmed = true;
    this.vy = WATER_SKIM_VY;
    const waterSurfaceY = GAME_H - WATER_ART_H;
    if (this.wy + PLAYER_FRAME_H * 0.5 > waterSurfaceY - 4) {
      this.wy = waterSurfaceY - 4 - PLAYER_FRAME_H * 0.5;
    }
    this.onGround = false;
    this.isDrowning = false;
    this.isGroundPounding = false;
    this._gpWindupTimer = 0;
    this.isFastFalling = false;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this.isWallJumping = false;
    this._wallJumpKickTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._canMidAirTwirl = true;
    this.isApexFluttering = false;
    this._apexFlutterTime = 0;
    this.jumpHeld = true;
    this.jumpCutArmed = true;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this._squashScale.set(0.78, 1.32, 0.78);
    this._squashVel.set(-0.9, 1.8, -0.9);
    this._jumpTrailBoost = true;
    this._jumpTrailColor = 0x7cf5ff;
    this._jumpTrailTimer = 0.015;
    const splashX = this.getCenterX() / TILE_SIZE;
    const splashY = (GAME_H - waterSurfaceY) / TILE_SIZE;
    this.particles?.emitSplash?.(splashX, splashY, this._currentZ, 12);
    this.particles?.emitWaterRipple?.(splashX, splashY, this._currentZ, 2, 0.72);
    this.particles?.emitSparkle?.(splashX, splashY + 0.14, this._currentZ, 7, 0x7cf5ff);
    this.audio?.playSplash?.(0.95, this._pan(splashX));
    this.audio?.playJump?.(this._pan(splashX));
    this.callbacks.onJump?.();
  }

  _beginDrowning(pcx: number) {
    const splashX = pcx / TILE_SIZE;
    const splashY = (GAME_H - (GAME_H - WATER_ART_H)) / TILE_SIZE;
    this.particles?.emitSplash(splashX, splashY, this._currentZ, 13);
    this.particles?.emitWaterRipple(splashX, splashY, this._currentZ, 2, 0.78);
    this.audio?.playSplash(1.15, this._pan(splashX));
    this.isDrowning = true;
    this.isGroundPounding = false;
    this.isRolling = false;
    this.rollTimer = 0;
    this._rollSpinRad = 0;
    this.isSkidding = false;
    this.isCrouching = false;
    this.isBackflipping = false;
    this._backflipTimer = 0;
    this._dropThroughTimer = 0;
    this.isWallSliding = false;
    this.wallSlideDir = 0;
    this._wallCoyoteTimer = 0;
    this.isWallJumping = false;
    this._wallJumpKickTimer = 0;
    this.isMidAirTwirling = false;
    this._twirlTimer = 0;
    this._waterSkimTimer = 0;
    this.isTeetering = false;
    this.teeterDir = 0;
    this.visualPivot.position.y = 0;
    this._drownTimer = 0.45;
    this.vy = Math.min(this.vy * 0.35, 65);
    this.callbacks.onSplashStart?.();
  }

  _pressJump() {
    this.jumpBufferTimer = JUMP_BUFFER_TIME;
    if (this._waterSkimTimer > 0) {
      this._executeWaterSkim();
    } else if (this.onGround) {
      this._startJump();
    } else if (this.isWallSliding && this._wallCoyoteDir !== 0) {
      this._startWallJump();
    } else if (this.coyoteTimer > 0) {
      this._startJump();
    } else if (this._wallCoyoteTimer > 0 && this._wallCoyoteDir !== 0) {
      this._startWallJump();
    } else {
      this.jumpHeld = true;
    }
  }

  _releaseJump() {
    if (this.jumpCutArmed && this.vy < 0) {
      this.vy *= JUMP_CUT_FACTOR;
    }
    this.jumpCutArmed = false;
    this.jumpHeld = false;
  }

  _cancelJumpState() {
    this.jumpCutArmed = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
  }

  _updateJumpTimers(dt, prevGround) {
    if (this.vy >= 0) this.jumpCutArmed = false;

    if (this.onGround || (prevGround && this.vy >= 0)) {
      this.coyoteTimer = COYOTE_TIME;
    } else if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }

    const landedThisFrame = !prevGround && this.onGround;
    if (this.jumpBufferTimer > 0 && landedThisFrame) {
      return true;
    }
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }
    return false;
  }

  _applyHorizontalMotion(dt, prevGround) {
    if (this.isRolling) {
      // Expressive speed-burst tumble that tapers smoothly into sprint speed near exit
      const remainRatio = Math.max(0, Math.min(1, this.rollTimer / ROLL_DURATION));
      const targetSpeed =
        remainRatio > 0.35
          ? ROLL_BURST_SPEED
          : this.physics.run_max_speed +
            (ROLL_BURST_SPEED - this.physics.run_max_speed) * (remainRatio / 0.35);
      this.vx = this.rollDir * targetSpeed;
      this.airIsRunning = true;
      return;
    }

    // Preserve outward Wall-Jump kick velocity during the brief 120ms steer-grace window
    if (!prevGround && this._wallJumpKickTimer > 0) {
      return;
    }

    if (prevGround) {
      this.airIsRunning = this.isRunning;
    }

    const running = prevGround ? this.isRunning : this.airIsRunning;
    const p = this.physics;
    const maxSpd = running ? p.run_max_speed : p.walk_max_speed;
    let accel = prevGround
      ? running
        ? p.run_ground_accel
        : p.walk_ground_accel
      : running
        ? p.air_accel_run
        : p.air_accel_walk;

    // Extra crisp aerial control right near jump apex while jump is held
    if (!prevGround && this.jumpHeld && Math.abs(this.vy) < APEX_VY_THRESHOLD) {
      accel *= APEX_AIR_ACCEL_MULT;
    }

    const friction = prevGround ? p.ground_friction : p.air_friction;

    if (this.moveDir !== 0) {
      const counter =
        prevGround &&
        ((this.moveDir > 0 && this.vx < 0) || (this.moveDir < 0 && this.vx > 0));
      const effAccel = accel + (counter ? p.ground_counter_accel : 0);
      const step = effAccel * dt;

      // Preserve carried Roll-Jump forward momentum in mid-air without clamping it down to run_max_speed!
      const preserveRollCarry =
        !prevGround && this.isRollJumping && Math.sign(this.vx) === this.moveDir && Math.abs(this.vx) > maxSpd;
      if (preserveRollCarry) {
        const gentleDrag = p.air_friction * 0.22 * dt;
        if (this.vx > 0) this.vx = Math.max(maxSpd, this.vx - gentleDrag);
        else this.vx = Math.min(-maxSpd, this.vx + gentleDrag);
      } else {
        if (!prevGround && this.isRollJumping && Math.sign(this.vx) !== this.moveDir) {
          this.isRollJumping = false;
          this._rollJumpFlourishTimer = 0;
        }
        const targetVx = this.moveDir * maxSpd;
        if (this.moveDir > 0) {
          if (this.vx > targetVx) {
            this.vx = Math.max(targetVx, this.vx - friction * dt);
          } else {
            this.vx = Math.min(this.vx + step, targetVx);
          }
        } else {
          if (this.vx < targetVx) {
            this.vx = Math.min(targetVx, this.vx + friction * dt);
          } else {
            this.vx = Math.max(this.vx - step, targetVx);
          }
        }
      }
    } else {
      const effFriction = !prevGround && this.isRollJumping ? friction * 0.45 : friction;
      const step = effFriction * dt;
      if (this.vx > 0) this.vx = Math.max(0, this.vx - step);
      else if (this.vx < 0) this.vx = Math.min(0, this.vx + step);
    }
  }

  _hasSolidGroundAt(probeX: number, feetY: number, entities: PlayerEntitiesView | null): boolean {
    if (probeX < 0 || probeX > this.worldW) return false;
    if (Math.abs(feetY - FLOOR_Y) <= 4.5 && this._findFloorGap(probeX) < 0) {
      return true;
    }
    for (let i = 0; i < this._platforms.length; i++) {
      const plat = this._platforms[i];
      if (
        probeX >= plat.x - PLATFORM_LIP_PAD_PX &&
        probeX <= plat.x + plat.w + PLATFORM_LIP_PAD_PX &&
        Math.abs(feetY - plat.y) <= 4.5
      ) {
        return true;
      }
    }
    if (entities) {
      const fps = entities.getFloatPlatforms?.();
      if (fps) {
        for (let i = 0; i < fps.length; i++) {
          const fp = fps[i];
          if (!fp.active || fp.falling) continue;
          if (probeX >= fp.x - 2 && probeX <= fp.x + fp.w + 2 && Math.abs(feetY - fp.y) <= 4.5) {
            return true;
          }
        }
      }
      const bridges = entities.getBridges?.();
      if (bridges) {
        for (let i = 0; i < bridges.length; i++) {
          const br = bridges[i];
          if (this._bridgeHasSolidAt(br, probeX) && Math.abs(feetY - br.baseY) <= 4.5) {
            return true;
          }
        }
      }
    }
    return false;
  }

  _detectCliffEdgeDir(entities: PlayerEntitiesView | null): -1 | 0 | 1 {
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const feetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    const hasLeft = this._hasSolidGroundAt(pcx - TEETER_EDGE_PROBE_PX, feetY, entities);
    const hasRight = this._hasSolidGroundAt(pcx + TEETER_EDGE_PROBE_PX, feetY, entities);
    if (!hasRight && hasLeft) return 1;
    if (!hasLeft && hasRight) return -1;
    return 0;
  }

  _findFloorGap(cx) {
    for (let i = 0; i < this._floorGaps.length; i++) {
      const gx = this._floorGaps[i];
      if (cx >= gx && cx < gx + FLOOR_GAP_W) return i;
    }
    return -1;
  }

  _resolvePlatformCollisions(floatPlatforms, prevBottom) {
    if (this.vy < 0) return;
    let bottom = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;

    // Stay-on check for moving float platforms
    if (
      this._dropThroughTimer <= 0 &&
      this.prevFpLandedIdx >= 0 &&
      this.prevFpLandedIdx < floatPlatforms.length
    ) {
      const sfp = floatPlatforms[this.prevFpLandedIdx];
      if (sfp.active && !sfp.falling) {
        const hOv =
          this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X > sfp.x &&
          this.wx + PLAYER_PHYS_PAD_X < sfp.x + sfp.w;
        const gap = bottom - sfp.y;
        if (hOv && gap >= 0 && gap < FLOAT_PLATFORM_STICK_TOL) {
          this.wy = sfp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
          this.vy = 0;
          this.onGround = true;
          this.landedFpIdx = this.prevFpLandedIdx;
          bottom = sfp.y;
        }
      }
    }

    // Static one-way grass pillars (+ 4px edge ledge-mantle assist for ultra-forgiving feel!)
    for (let i = 0; i < this._platforms.length; i++) {
      const plat = this._platforms[i];
      const hOv =
        this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X > plat.x &&
        this.wx + PLAYER_PHYS_PAD_X < plat.x + plat.w;
      if (!hOv) continue;
      if (prevBottom <= plat.y && bottom >= plat.y) {
        this.wy = plat.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
        this.vy = 0;
        this.onGround = true;
        bottom = plat.y;
      } else if (
        !this.onGround &&
        !this.isGroundPounding &&
        this.vy >= 0 &&
        this.vy < 185 &&
        this.moveDir !== 0 &&
        prevBottom > plat.y &&
        bottom <= plat.y + 4.5
      ) {
        // Forgive 4px toe-miss on grass pillar lip with crisp mini ledge-mantle hop!
        this.wy = plat.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
        this.vy = 0;
        this.onGround = true;
        bottom = plat.y;
        const feet = this.getFeet3D();
        this.particles?.emitStepDust(feet.x, feet.y, feet.z, this.moveDir);
      }
    }

    // Float platforms (STATIC / CRUMBLE / RAIL)
    if (this._dropThroughTimer <= 0) {
      for (let i = 0; i < floatPlatforms.length; i++) {
        const fp = floatPlatforms[i];
        if (!fp.active || fp.falling) continue;
        const hOv =
          this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X > fp.x &&
          this.wx + PLAYER_PHYS_PAD_X < fp.x + fp.w;
        if (!hOv) continue;
        if (prevBottom <= fp.prevY && bottom >= fp.y) {
          this.wy = fp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
          this.vy = 0;
          this.onGround = true;
          this.landedFpIdx = i;
          bottom = fp.y;
        }
      }
    }
  }

  _bridgeHasSolidAt(br, checkX) {
    if (checkX < br.x || checkX >= br.x + br.brickCount * BRIDGE_TILE_W) {
      return false;
    }
    const idx = Math.floor((checkX - br.x) / BRIDGE_TILE_W);
    if (idx < 0 || idx >= br.bricks.length) return false;
    const b = br.bricks[idx];
    return b.active && !b.falling;
  }

  _resolveBridgeCollision(bridges, prevBottom) {
    if (this.vy < 0) return;
    let bottom = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;

    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i];
      const hOv =
        this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X > br.x &&
        this.wx + PLAYER_PHYS_PAD_X < br.x + br.brickCount * BRIDGE_TILE_W;
      if (!hOv) continue;
      if (!this._bridgeHasSolidAt(br, pcx)) continue;
      if (prevBottom <= br.baseY && bottom >= br.baseY) {
        this.wy = br.baseY - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
        this.vy = 0;
        this.onGround = true;
        this.landedBridgeIdx = i;
        bottom = br.baseY;
      }
    }
  }

  _resolveSpikePlatformCollisions(spikePlatforms, prevBottom, prevTop) {
    if (this.vy >= 0) {
      let bottom = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
      for (let i = 0; i < spikePlatforms.length; i++) {
        const sp = spikePlatforms[i];
        if (!sp.active) continue;
        const hOv =
          this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X > sp.x &&
          this.wx + PLAYER_PHYS_PAD_X < sp.x + sp.w;
        if (!hOv) continue;
        if (prevBottom <= sp.y && bottom >= sp.y) {
          this.wy = sp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
          this.vy = 0;
          this.onGround = true;
          bottom = sp.y;
        }
      }
    } else if (!this.onGround && this.vy < 0) {
      const prevPhysTop = prevTop + PLAYER_PHYS_PAD_TOP;
      let currPhysTop = this.wy + PLAYER_PHYS_PAD_TOP;
      for (let i = 0; i < spikePlatforms.length; i++) {
        const sp = spikePlatforms[i];
        if (!sp.active) continue;
        const hOv =
          this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X > sp.x &&
          this.wx + PLAYER_PHYS_PAD_X < sp.x + sp.w;
        if (!hOv) continue;
        const spBottom = sp.y + SPIKE_PLAT_SRC_H;
        if (prevPhysTop >= spBottom && currPhysTop < spBottom) {
          const pLeft = this.wx + PLAYER_PHYS_PAD_X;
          const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;
          const leftOverlap = pRight - sp.x;
          const rightOverlap = sp.x + sp.w - pLeft;
          if (leftOverlap > 0 && leftOverlap <= CORNER_SLIP_MAX_PX) {
            this.wx -= leftOverlap + 0.5;
            this.lastCornerSlipDir = -1;
          } else if (rightOverlap > 0 && rightOverlap <= CORNER_SLIP_MAX_PX) {
            this.wx += rightOverlap + 0.5;
            this.lastCornerSlipDir = 1;
          } else {
            this.wy = spBottom - PLAYER_PHYS_PAD_TOP;
            this.vy = 0;
            currPhysTop = spBottom;
          }
        }
      }
    }
  }

  _findRecessedPillarAtX(cx: number, padPx = 14): PlayerPlatform | null {
    for (let i = 0; i < this._platforms.length; i++) {
      const p = this._platforms[i];
      if (!p.isTerrace && cx >= p.x - padPx && cx <= p.x + p.w + padPx) {
        return p;
      }
    }
    return null;
  }

  _findBridgeAtX(cx: number, bridges: readonly any[], padPx = 14): { baseY: number } | null {
    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i];
      if (!br) continue;
      const bw = (br.brickCount || 0) * BRIDGE_TILE_W;
      if (cx >= br.x - padPx && cx <= br.x + bw + padPx) {
        return br;
      }
    }
    return null;
  }

  _computeClimbTargetZ(): number {
    if (this.climbSource === 1) {
      return LADDER_FRONT_Z + 0.12;
    }
    const frontZ =
      this.physicsWorld?.getClimbableFrontZ(this.getCenterX(), this.getFeetY(), VINE_ROPE_FRONT_Z) ??
      VINE_ROPE_FRONT_Z;
    return Math.max(PLAYER_CLIMB_Z, frontZ + 0.10);
  }

  _resolvePhysicsLaneZ(
    effPrevBottom: number,
    dxPx: number,
    bridges: readonly any[],
  ): { curZ3: number; vertZ3: number } {
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const nextPcx = pcx + dxPx;
    const pLeft = this.wx + PLAYER_PHYS_PAD_X;
    const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;

    const pillar = this._findRecessedPillarAtX(pcx, 14) || this._findRecessedPillarAtX(nextPcx, 14);
    const bridge = this._findBridgeAtX(pcx, bridges, 14) || this._findBridgeAtX(nextPcx, bridges, 14);
    const overlapsPillarBodyX =
      pillar !== null &&
      pRight > pillar.x - PLATFORM_LIP_PAD_PX &&
      pLeft < pillar.x + pillar.w + PLATFORM_LIP_PAD_PX;

    if (
      (this.wasOnGround && this.landedBridgeIdx >= 0) ||
      (this.wasOnGround && pillar !== null && Math.abs(effPrevBottom - pillar.y) <= 8)
    ) {
      this._activeLaneZ = PILLAR_TOP_Z;
    } else if (pillar !== null && effPrevBottom <= pillar.y + 0.5) {
      // Feet are cleanly above the recessed pillar top -> transition to PILLAR_TOP_Z to land solidly!
      this._activeLaneZ = PILLAR_TOP_Z;
    } else if (pillar !== null && !overlapsPillarBodyX && effPrevBottom <= pillar.y + 6 && this.vy >= -40) {
      // Approaching the upper lip of a recessed pillar from an adjacent terrace/bridge -> allow clean mantle/landing
      this._activeLaneZ = PILLAR_TOP_Z;
    } else if (bridge !== null && effPrevBottom <= bridge.baseY + 8) {
      // Walking or jumping across a Suspension Bridge span at upper height -> stay cleanly on PILLAR_TOP_Z
      this._activeLaneZ = PILLAR_TOP_Z;
    } else if (
      (pillar !== null && effPrevBottom > pillar.y + 8) ||
      (pillar !== null && overlapsPillarBodyX && effPrevBottom > pillar.y + 0.5 && this.vy < 0) ||
      effPrevBottom > 196 ||
      (pillar === null && bridge === null)
    ) {
      // Lower meadow, terraces, or rising in front of a recessed pillar -> FRONT_LANE_Z (+0.52)
      this._activeLaneZ = FRONT_LANE_Z;
    }

    const curZ3 = this._activeLaneZ;
    // Keep vertical climb-jump clearance only if jumping off a front-lane terrace climbable
    const nearTerrace = this._platforms.some(
      (p) => p.isTerrace && Math.abs(pcx - (p.x + p.w * 0.5)) <= p.w * 0.5 + 24,
    );
    const vertZ3 =
      nearTerrace &&
      this._climbJumpClearTimer > 0 &&
      this.vy < 0 &&
      Math.abs(pcx - this._climbClearOriginX) <= 28
        ? 1.16
        : curZ3;

    return { curZ3, vertZ3 };
  }

  _tryLedgeStepMicroAssist(
    floatPlatforms: readonly any[],
    prevBottom: number,
    halfW3: number,
    halfH3: number,
    curZ3: number,
    hitWallLeft = false,
    hitWallRight = false,
    hitCeiling = false,
  ): boolean {
    if (!this.physicsWorld || hitCeiling) return false;
    const feetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    const pLeft = this.wx + PLAYER_PHYS_PAD_X;
    const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const wallReachPx = (halfW3 + PLATFORM_LIP_PAD_X) * TILE_SIZE + 2.7;

    // 1. Static solid platforms / terraces / pillars (generous hands-on ledge auto-vault up to ~10.5px below lip!)
    for (let i = 0; i < this._platforms.length; i++) {
      const plat = this._platforms[i];
      // Never snap Mango from the front meadow lane onto a recessed pillar wall!
      if (!plat.isTerrace && curZ3 > PILLAR_VISUAL_FRONT_Z + PLAYER_COLLIDER_HZ) {
        continue;
      }
      if (
        !(
          prevBottom <= plat.y + LEDGE_AUTO_VAULT_TOL_PX + 4 &&
          feetY > plat.y &&
          feetY <= plat.y + LEDGE_AUTO_VAULT_TOL_PX
        )
      ) {
        continue;
      }
      const approachingLeftEdge =
        this.moveDir > 0 &&
        (hitWallRight || (pcx < plat.x && pcx + wallReachPx >= plat.x)) &&
        pcx >= plat.x - wallReachPx - 4 &&
        pcx <= plat.x + 8;
      const approachingRightEdge =
        this.moveDir < 0 &&
        (hitWallLeft || (pcx > plat.x + plat.w && pcx - wallReachPx <= plat.x + plat.w)) &&
        pcx <= plat.x + plat.w + wallReachPx + 4 &&
        pcx >= plat.x + plat.w - 8;

      if (approachingLeftEdge || approachingRightEdge) {
        const dropBelowLip = feetY - plat.y;
        const stepCenterX = approachingLeftEdge
          ? Math.max(pcx + 5, plat.x - 1)
          : Math.min(pcx - 5, plat.x + plat.w + 1);
        const topY3 = (GAME_H - plat.y) / TILE_SIZE;
        if (this.physicsWorld.hasHeadroomAt(stepCenterX / TILE_SIZE, topY3, halfW3, halfH3, curZ3)) {
          this.wx = stepCenterX - PLAYER_FRAME_W * 0.5;
          this.wy = plat.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
          this.vy = 0;
          this.onGround = true;
          this.lastLedgeVaulted = true;
          if (dropBelowLip > 4.5) {
            this._squashScale.set(1.10, 0.88, 1.10);
            this._squashVel.set(0.4, -0.6, 0.4);
          }
          const feet = this.getFeet3D();
          this.particles?.emitStepDust?.(feet.x, feet.y, feet.z, this.moveDir);
          return true;
        }
      }
    }

    // 2. Active float platforms (STATIC / CRUMBLE / RAIL / WONDER_WAVE) — strictly descending & near-top so
    // Mango NEVER snaps upward through a solid float platform underside!
    if (this._dropThroughTimer <= 0 && this.vy >= 0) {
      for (let i = 0; i < floatPlatforms.length; i++) {
        const fp = floatPlatforms[i];
        if (!fp || !fp.active || fp.falling) continue;
        if (pRight > fp.x - 2 && pLeft < fp.x + fp.w + 2) {
          if (
            prevBottom <= fp.y + 4 &&
            feetY > fp.y &&
            feetY <= fp.y + LEDGE_AUTO_VAULT_TOL_PX
          ) {
            const topY3 = (GAME_H - fp.y) / TILE_SIZE;
            if (this.physicsWorld.hasHeadroomAt(pcx / TILE_SIZE, topY3, halfW3, halfH3, curZ3)) {
              this.wy = fp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
              this.vy = 0;
              this.onGround = true;
              this.landedFpIdx = i;
              this.lastLedgeVaulted = true;
              const feet = this.getFeet3D();
              this.particles?.emitStepDust?.(feet.x, feet.y, feet.z, this.moveDir);
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  _detectGroundedSupport(floatPlatforms: readonly any[], bridges: readonly any[], bouncepads: readonly any[]) {
    const feetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const pLeft = this.wx + PLAYER_PHYS_PAD_X;
    const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;

    // 1. Float platforms (keep feet flush at fp.y so KCC never penetrates one-way top)
    if (this._dropThroughTimer <= 0) {
      for (let i = 0; i < floatPlatforms.length; i++) {
        const fp = floatPlatforms[i];
        if (!fp.active || fp.falling) continue;
        if (pRight > fp.x && pLeft < fp.x + fp.w && Math.abs(feetY - fp.y) <= 3.5) {
          this.landedFpIdx = i;
          if (feetY > fp.y) {
            this.wy = fp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
          }
          return;
        }
      }
    }

    // 2. Bridges (keep feet flush at br.baseY)
    for (let i = 0; i < bridges.length; i++) {
      const br = bridges[i];
      if (
        pRight > br.x &&
        pLeft < br.x + br.brickCount * BRIDGE_TILE_W &&
        this._bridgeHasSolidAt(br, pcx) &&
        Math.abs(feetY - br.baseY) <= 3.5
      ) {
        this.landedBridgeIdx = i;
        if (feetY > br.baseY) {
          this.wy = br.baseY - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
        }
        return;
      }
    }

    // 3. Floor bouncepads
    this._checkBouncepadLaunch(bouncepads);
  }

  _checkBouncepadLaunch(bouncepads: readonly any[]) {
    const feetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;
    if (this.vy < 0 || Math.abs(feetY - FLOOR_Y) > 6.5) return false;
    const pLeft = this.wx + PLAYER_PHYS_PAD_X;
    const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;
    for (let i = 0; i < bouncepads.length; i++) {
      const bp = bouncepads[i];
      const bpLeft = bp.x + BOUNCEPAD_ART_X;
      const bpRight = bpLeft + BOUNCEPAD_ART_W;
      if (pRight > bpLeft && pLeft < bpRight) {
        const holdJumpBoost = this.jumpHeld || this.jumpBufferTimer > 0;
        const boost = this.isGroundPounding
          ? SPRING_GROUND_POUND_BOOST
          : holdJumpBoost
            ? SPRING_HOLD_BOOST
            : this.isFastFalling
              ? SPRING_FAST_FALL_BOOST
              : 1.0;
        this.lastBounceSuperBoosted = this.isGroundPounding || holdJumpBoost;
        this.isGroundPounding = false;
        this.isFastFalling = false;
        this.isSideFlipping = false;
        this._sideFlipTimer = 0;
        this.isCrouching = false;
        this.isBackflipping = false;
        this._backflipTimer = 0;
        this.isWallSliding = false;
        this.wallSlideDir = 0;
        this._wallCoyoteTimer = 0;
        this.isWallJumping = false;
        this._wallJumpKickTimer = 0;
        this.isMidAirTwirling = false;
        this._twirlTimer = 0;
        this._canMidAirTwirl = true;
        this._gpWindupTimer = 0;
        this.airChainCount += 1;
        const chainStretch = Math.min(0.10, (this.airChainCount - 1) * 0.028);
        this.vy = bp.launchVy * boost;
        this.onGround = false;
        this._cancelJumpState();
        this.landedBouncepadIdx = i;
        if (this.lastBounceSuperBoosted) {
          this._squashScale.set(
            Math.max(0.66, 0.72 - chainStretch * 0.4),
            Math.min(1.44, 1.38 + chainStretch),
            Math.max(0.66, 0.72 - chainStretch * 0.4),
          );
          this._squashVel.set(-1.25, 2.5 + chainStretch * 4.5, -1.25);
        } else {
          this._squashScale.set(
            Math.max(0.68, 0.74 - chainStretch * 0.4),
            Math.min(1.42, 1.34 + chainStretch),
            Math.max(0.68, 0.74 - chainStretch * 0.4),
          );
          this._squashVel.set(-1.1, 2.2 + chainStretch * 4.5, -1.1);
        }
        this._jumpTrailBoost = true;
        this._jumpTrailColor =
          bp.tier === 'small' ? 0x9bff88 : bp.tier === 'high' ? 0xff8a96 : 0xffe86e;
        this._jumpTrailTimer = 0.01;
        const feet = this.getFeet3D();
        this.particles?.emitDust(feet.x, feet.y, feet.z, 6, 1.0);
        if (this.lastBounceSuperBoosted) {
          this.particles?.emitSparkle?.(feet.x, feet.y + 0.18, feet.z, 6, 0xfff08a);
        }
        this.audio?.playBounce(bp.tier, this._pan(feet.x));
        this.callbacks.onBounce?.(i, bp.tier);
        return true;
      }
    }
    return false;
  }

  _resolveFloorAndBouncepads(bouncepads, prevCenterX, prevBottom) {
    const groundSnap = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;

    // Gap wall containment once already inside gap below FLOOR_Y
    const inside = prevBottom > FLOOR_Y ? this._findFloorGap(prevCenterX) : -1;
    if (inside >= 0) {
      const gx = this._floorGaps[inside];
      const cx = this.wx + PLAYER_FRAME_W * 0.5;
      const wallLeft = gx;
      const wallRight = gx + FLOOR_GAP_W - 1;
      if (cx < wallLeft || cx > wallRight) {
        const held = Math.max(wallLeft, Math.min(wallRight, cx));
        this.wx = held - PLAYER_FRAME_W * 0.5;
        this.vx = 0;
      }
    }

    const physCenterX = this.wx + PLAYER_FRAME_W * 0.5;
    const overGround = this._findFloorGap(physCenterX) < 0;

    if (this.vy >= 0 && overGround && this.wy >= groundSnap) {
      this.wy = groundSnap;
      const pLeft = this.wx + PLAYER_PHYS_PAD_X;
      const pRight = this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X;
      let bounced = false;

      for (let i = 0; i < bouncepads.length; i++) {
        const bp = bouncepads[i];
        const bpLeft = bp.x + BOUNCEPAD_ART_X;
        const bpRight = bpLeft + BOUNCEPAD_ART_W;
        if (pRight > bpLeft && pLeft < bpRight) {
          // Hold-Jump grants +12% spring super-boost; Fast-Fall grants +8%; Ground-Pound triggers +22% mega-bounce!
          const holdJumpBoost = this.jumpHeld || this.jumpBufferTimer > 0;
          const boost = this.isGroundPounding
            ? SPRING_GROUND_POUND_BOOST
            : holdJumpBoost
              ? SPRING_HOLD_BOOST
              : this.isFastFalling
                ? SPRING_FAST_FALL_BOOST
                : 1.0;
          this.lastBounceSuperBoosted = this.isGroundPounding || holdJumpBoost;
          this.isGroundPounding = false;
          this.isFastFalling = false;
          this.isSideFlipping = false;
          this._sideFlipTimer = 0;
          this.isCrouching = false;
          this.isBackflipping = false;
          this._backflipTimer = 0;
          this.isWallSliding = false;
          this.wallSlideDir = 0;
          this._wallCoyoteTimer = 0;
          this.isWallJumping = false;
          this._wallJumpKickTimer = 0;
          this.isMidAirTwirling = false;
          this._twirlTimer = 0;
          this._canMidAirTwirl = true;
          this._gpWindupTimer = 0;
          this.airChainCount += 1;
          const chainStretch = Math.min(0.10, (this.airChainCount - 1) * 0.028);
          this.vy = bp.launchVy * boost;
          this.onGround = false;
          this._cancelJumpState();
          this.landedBouncepadIdx = i;
          if (this.lastBounceSuperBoosted) {
            this._squashScale.set(
              Math.max(0.66, 0.72 - chainStretch * 0.4),
              Math.min(1.44, 1.38 + chainStretch),
              Math.max(0.66, 0.72 - chainStretch * 0.4),
            );
            this._squashVel.set(-1.25, 2.5 + chainStretch * 4.5, -1.25);
          } else {
            this._squashScale.set(
              Math.max(0.68, 0.74 - chainStretch * 0.4),
              Math.min(1.42, 1.34 + chainStretch),
              Math.max(0.68, 0.74 - chainStretch * 0.4),
            );
            this._squashVel.set(-1.1, 2.2 + chainStretch * 4.5, -1.1);
          }
          this._jumpTrailBoost = true;
          this._jumpTrailColor =
            bp.tier === 'small' ? 0x9bff88 : bp.tier === 'high' ? 0xff8a96 : 0xffe86e;
          this._jumpTrailTimer = 0.01;
          const feet = this.getFeet3D();
          this.particles?.emitDust(feet.x, feet.y, feet.z, 6, 1.0);
          if (this.lastBounceSuperBoosted) {
            this.particles?.emitSparkle?.(feet.x, feet.y + 0.18, feet.z, 6, 0xfff08a);
          }
          this.audio?.playBounce(bp.tier, this._pan(feet.x));
          this.callbacks.onBounce?.(i, bp.tier);
          bounced = true;
          break;
        }
      }

      if (!bounced) {
        this.vy = 0;
        this.onGround = true;
      }
    }
  }

  _clampWorldX() {
    if (this.wx + PLAYER_PHYS_PAD_X < 0) {
      this.wx = -PLAYER_PHYS_PAD_X;
    }
    if (this.wx + PLAYER_FRAME_W - PLAYER_PHYS_PAD_X > this.worldW) {
      this.wx = this.worldW - PLAYER_FRAME_W + PLAYER_PHYS_PAD_X;
    }
  }

  _resolveWorldBounds() {
    this._clampWorldX();
    if (this.wy + PLAYER_PHYS_PAD_TOP < 0) {
      this.wy = -PLAYER_PHYS_PAD_TOP;
      this.vy = 0;
    }
  }

  _climbGrabRect(source: number, entry: PlayerClimbable): Rect2D {
    const out = this._climbGrabOut;
    out.x = entry.x - CLIMB_GRAB_PAD;
    out.y = entry.y;
    if (source === 0) {
      out.w = VINE_W + 2 * CLIMB_GRAB_PAD;
      out.h = (entry.tile_count - 1) * VINE_STEP + VINE_H;
      return out;
    }
    if (source === 1) {
      out.w = LADDER_W + 2 * CLIMB_GRAB_PAD;
      out.h = (entry.tile_count - 1) * LADDER_STEP + LADDER_H;
      return out;
    }
    out.w = ROPE_W + 2 * CLIMB_GRAB_PAD;
    out.h = (entry.tile_count - 1) * ROPE_STEP + ROPE_H;
    return out;
  }

  _climbListFor(source: number): PlayerClimbable[] {
    if (source === 0) return this._vines;
    if (source === 1) return this._ladders;
    return this._ropes;
  }

  _tryGrabClimbable(descending = false) {
    if (descending) {
      const pcx = this.getCenterX();
      if (this._findFloorGap(pcx) < 0 && this.getFeetY() >= FLOOR_Y - 1) {
        return false;
      }
    }
    const phit = this.getHitbox();
    let probe: Rect2D = phit;
    if (descending) {
      this._climbProbeOut.x = phit.x;
      this._climbProbeOut.y = phit.y + 8;
      this._climbProbeOut.w = phit.w;
      this._climbProbeOut.h = phit.h + 14;
      probe = this._climbProbeOut;
    }
    for (let src = 0; src < 3; src++) {
      const arr = this._climbListFor(src);
      for (let i = 0; i < arr.length; i++) {
        const grab = this._climbGrabRect(src, arr[i]);
        if (rectsIntersect(probe, grab)) {
          this.onVine = true;
          this.isGroundPounding = false;
          this.isFastFalling = false;
          this.isApexFluttering = false;
          this._apexFlutterTime = 0;
          this.isSideFlipping = false;
          this._sideFlipTimer = 0;
          this.isCrouching = false;
          this.isBackflipping = false;
          this._backflipTimer = 0;
          this._dropThroughTimer = 0;
          this.isWallSliding = false;
          this.wallSlideDir = 0;
          this._wallCoyoteTimer = 0;
          this.isWallJumping = false;
          this._wallJumpKickTimer = 0;
          this.isMidAirTwirling = false;
          this._twirlTimer = 0;
          this._canMidAirTwirl = true;
          this.canWaterSkim = true;
          this._waterSkimTimer = 0;
          this.airChainCount = 0;
          this.isRolling = false;
          this.rollTimer = 0;
          this._rollSpinRad = 0;
          this.isTeetering = false;
          this.teeterDir = 0;
          this.visualPivot.position.y = 0;
          this.vineIndex = i;
          this.climbSource = src;
          this.onGround = false;
          this.vx = 0;
          this.vy = 0;
          if (descending) this.wy += 6;
          return true;
        }
      }
    }
    return false;
  }

  _updateClimbing(dt: number) {
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.wx += this.vx * dt;
    this.wy += this.vy * dt;

    const arr = this._climbListFor(this.climbSource);
    const entry = arr[this.vineIndex];
    if (!entry) {
      this.onVine = false;
      return;
    }

    const grab = this._climbGrabRect(this.climbSource, entry);
    const climbTop = Math.max(grab.y, 16);
    const climbBottom = Math.min(grab.y + grab.h, FLOOR_Y);

    // Gently center Mango horizontally onto the climbable while climbing vertically,
    // while preserving effortless Left/Right lateral dismount.
    if (Math.abs(this.vy) > 2 && Math.abs(this.vx) < 2) {
      const targetWx = grab.x + grab.w * 0.5 - PLAYER_FRAME_W * 0.5;
      this.wx += (targetWx - this.wx) * Math.min(1, dt * 10);
    }

    const phit = this.getHitbox();
    const xOverlap = phit.x < grab.x + grab.w && phit.x + phit.w > grab.x;
    if (!xOverlap) {
      this.onVine = false;
      this.vy = 0;
      return;
    }

    if (this.wy + PLAYER_PHYS_PAD_TOP < climbTop) {
      // Vine (0) / Rope (2) Top Mantle: when climbing upward to the crest of a vine or rope
      // attached to a solid pillar/terrace top, smoothly vault Mango cleanly onto the pillar top!
      if ((this.climbSource === 0 || this.climbSource === 2) && this.vy < 0) {
        const adjPlat = this._findAdjacentClimbTopPlatform(grab.x + grab.w * 0.5, climbTop);
        if (adjPlat) {
          const halfW3 = PLAYER_WALL_HALF_W;
          const halfH3 = ((PLAYER_FRAME_H - PLAYER_FLOOR_SINK - PLAYER_PHYS_PAD_TOP) * 0.5) / TILE_SIZE;
          const margin = Math.min(12, adjPlat.w * 0.25);
          const targetCx = Math.max(
            adjPlat.x + margin,
            Math.min(adjPlat.x + adjPlat.w - margin, this.getCenterX()),
          );
          const topY3 = (GAME_H - adjPlat.y) / TILE_SIZE;
          const mantleZ = adjPlat.isTerrace ? FRONT_LANE_Z : PILLAR_TOP_Z;
          const canVault =
            !this.physicsWorld ||
            this.physicsWorld.hasHeadroomAt(targetCx / TILE_SIZE, topY3, halfW3, halfH3, mantleZ);
          if (canVault) {
            this.onVine = false;
            this.onGround = false;
            this._activeLaneZ = mantleZ;
            this._climbRegrabLock = 0.22;
            this._climbJumpClearTimer = 0.20;
            this._climbClearOriginX = targetCx;
            this.wx = targetCx - PLAYER_FRAME_W * 0.5;
            this.wy = adjPlat.y - 2 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
            this.vy = VINE_MANTLE_VAULT_VY;
            this.lastVineMantled = true;
            this._squashScale.set(0.86, 1.22, 0.86);
            this._squashVel.set(-0.5, 1.1, -0.5);
            const feet = this.getFeet3D();
            this.particles?.emitDust?.(feet.x, feet.y, feet.z, 4, 0.72);
            this.audio?.playStep?.('grass', this._pan(feet.x));
            this._clampWorldX();
            return;
          }
        }
      }
      this.wy = climbTop - PLAYER_PHYS_PAD_TOP;
      this.vy = 0;
    }

    const pcx = this.wx + PLAYER_FRAME_W * 0.5;
    const overSolidFloor = this._findFloorGap(pcx) < 0;
    let feetY = this.wy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK;

    // Strictly prevent sinking below FLOOR_Y when climbing over solid ground;
    // dismount cleanly onto the grass floor when descending to the bottom.
    if (overSolidFloor && feetY >= FLOOR_Y - 0.5) {
      this.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      feetY = FLOOR_Y;
      if (this.vy > 0) {
        this.onVine = false;
        this.onGround = true;
        this._activeLaneZ = FRONT_LANE_Z;
        this.vy = 0;
        const feet = this.getFeet3D();
        this.particles?.emitDust?.(feet.x, feet.y, feet.z, 4, 0.65);
        this._clampWorldX();
        return;
      }
    }

    if (this.vy >= 0 && feetY > climbBottom) {
      this.onVine = false;
      this.vy = 0;
    }

    this._clampWorldX();
  }

  _findAdjacentClimbTopPlatform(climbCx: number, climbTopY: number): PlayerPlatform | null {
    for (let i = 0; i < this._platforms.length; i++) {
      const p = this._platforms[i];
      if (Math.abs(p.y - climbTopY) <= 12 && climbCx >= p.x - 16 && climbCx <= p.x + p.w + 16) {
        return p;
      }
    }
    return null;
  }

  /**
   * Ground-Pound shockwave AoE payoff: pops nearby grounded spiders & blooms nearby Whimsy Buds
   * within `radiusPx` (68px) of the slam impact point!
   */
  _applyGroundPoundShockwave(
    entities: PlayerEntitiesView | null,
    impactCx: number,
    impactCy: number,
    radiusPx: number = GROUND_POUND_SHOCK_RADIUS_PX,
  ): { enemiesHit: number; budsPopped: number } {
    if (!entities) return { enemiesHit: 0, budsPopped: 0 };
    if (typeof entities.applyGroundPoundShockwave === 'function') {
      return entities.applyGroundPoundShockwave(impactCx, impactCy, radiusPx);
    }

    let enemiesHit = 0;
    let budsPopped = 0;
    const entAudio = entities.audio ?? this.audio;
    const entParticles = entities.particles ?? this.particles;
    const panFor = (x3: number) =>
      typeof entities._audioPan === 'function' ? entities._audioPan(x3) : this._pan(x3);

    // 1. Pop nearby grounded spiders & jumping spiders within shockwave radius
    const spiderGroups = [entities._spiders, entities._jumpingSpiders];
    for (let g = 0; g < spiderGroups.length; g++) {
      const list = spiderGroups[g];
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s || !s.alive) continue;
        const scx = s.x + 32; // SPIDER_ART_X (20) + SPIDER_ART_W * 0.5 (12)
        const scy = (s.groundY ?? FLOOR_Y) + (s.y ?? 0);
        if (Math.abs(scx - impactCx) <= radiusPx && Math.abs(scy - impactCy) <= 28) {
          s.alive = false;
          s.defeatTimer = 0.42;
          s.stompFlashTimer = 0.055;
          if (s.node?.scale) s.node.scale.set(1.36, 0.42, 1.36);
          if (s.shadow) s.shadow.visible = false;
          if (s.defeatAction) {
            s.mixer?.stopAllAction?.();
            s.defeatAction.reset().setEffectiveWeight(1).play();
          }
          entities._stompCombo = Math.min(8, (entities._stompCombo || 0) + 1);
          const combo = entities._stompCombo;
          const points = combo >= 4 ? 800 : combo === 3 ? 400 : combo === 2 ? 200 : 100;
          const pos3 = s.currPos3 || {
            x: scx / TILE_SIZE,
            y: (GAME_H - scy) / TILE_SIZE,
            z: ACTOR_Z,
          };
          entParticles?.emitStompPop?.(pos3.x, pos3.y, ACTOR_Z, combo);
          entParticles?.emitPopup?.(pos3.x, pos3.y + 0.24, ACTOR_Z, `SHOCK! +${points}`, '#ffe066', 1.12);
          entAudio?.playStomp?.(combo, panFor(pos3.x));
          entities.callbacks?.onEnemyStomped?.(combo, points, pos3);
          enemiesHit++;
        }
      }
    }

    // 2. Bloom nearby unbloomed Whimsy Buds within shockwave radius
    const buds = entities._wonderBuds;
    if (Array.isArray(buds)) {
      for (let i = 0; i < buds.length; i++) {
        const bud = buds[i];
        if (!bud || bud.bloomed) continue;
        const bcx = bud.x + 11;
        const bcy = bud.y + 11;
        if (Math.abs(bcx - impactCx) <= radiusPx && Math.abs(bcy - impactCy) <= 36) {
          bud.bloomed = true;
          bud.bloomProgress = 0.01;
          if (bud.bloomAction) {
            bud.idleAction?.stop?.();
            bud.bloomAction.reset().play();
          }
          const pos = bud.node?.position || {
            x: bcx / TILE_SIZE,
            y: (GAME_H - bcy) / TILE_SIZE,
            z: ACTOR_Z,
          };
          entParticles?.emitWonderPetalBurst?.(pos.x, pos.y + 0.24, pos.z, 16);
          entParticles?.emitSparkle?.(pos.x, pos.y + 0.24, pos.z, 12, 0xff9ef0);
          entParticles?.emitStarBurstGlints?.(pos.x, pos.y + 0.26, pos.z, 6, 0xffe878, 0.95);
          if (bud.reward === 'coins') {
            entParticles?.emitPopup?.(pos.x, pos.y + 0.45, pos.z, '+500 BLOSSOM!', '#ffe866', 1.08);
            entAudio?.playCoin?.(4, panFor(pos.x));
          } else if (bud.reward === 'bounce') {
            entParticles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, 'BLOOM HOP!', '#78ffdf', 1.08);
            entAudio?.playBounce?.('medium', panFor(pos.x));
          } else {
            entParticles?.emitCelebrationBurst?.(pos.x, pos.y + 0.3, pos.z);
            entParticles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, '+300 SPARKLE!', '#ff9cf6', 1.08);
            entAudio?.playStar?.(panFor(pos.x));
          }
          entities.callbacks?.onWonderBudTriggered?.(bud.reward, pos);
          budsPopped++;
        }
      }
    }

    return { enemiesHit, budsPopped };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.mixer?.stopAllAction();
    if (this.mixer && this.modelRoot) {
      this.mixer.uncacheRoot(this.modelRoot);
    }
    this.mixer = null;
    this.modelRoot = null;
    this._leafNode = null;
    this.actions = {};
    this._actionLookup.length = 0;
    this._hasClipGroundPound = false;
    this._hasClipRun = false;
    this._hasClipSkid = false;
    this._hasClipLand = false;
    this._hasClipWalk = false;
    this._hasClipIdleFidget = false;
    this._hasClipDie = false;
    this._hasClipVictory = false;
    this._morphMeshes.length = 0;
    for (let i = 0; i < this._fallbackDisposables.length; i++) {
      this._fallbackDisposables[i].dispose();
    }
    this._fallbackDisposables.length = 0;
    this._shadowGeo.dispose();
    this._shadowMat.dispose();
    this._shadowTex.dispose();
    this._shadowRingGeo.dispose();
    this._shadowRingMat.dispose();
    this._ribbonGeo.dispose();
    this._ribbonMat.dispose();
    this.root.parent?.remove(this.root);
    this._shadowMesh.parent?.remove(this._shadowMesh);
    this._shadowRingMesh.parent?.remove(this._shadowRingMesh);
    this._ribbonMesh.parent?.remove(this._ribbonMesh);
    this.physicsWorld = null;
    this.particles = null;
    this.audio = null;
    this.callbacks = {};
  }
}
