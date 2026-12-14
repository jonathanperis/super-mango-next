/**
 * Rapier3D physics world wrapper (`@dimforge/rapier3d-compat`) for Super Mango Whimsy.
 *
 * Coordinate convention: Three.js Y-up meters (`1 tile = 48px = 1.0m`):
 *   x3 = px / 48
 *   y3 = (300 - py) / 48
 *   gravity = -800 / 48 m/s²
 */
import RAPIER from '@dimforge/rapier3d-compat';
import {
  FLOOR_GAP_W,
  FLOOR_Y,
  TILE_SIZE,
  platformTopY,
  worldWidthPx,
  wx,
  wy,
} from '../level/coordinates';
import type { LevelData } from '../level/types';
import {
  LAYER_ALL,
  LAYER_ALL_SOLID,
  LAYER_DEBRIS,
  LAYER_PLATFORM_SOLID,
  LAYER_PLAYER,
  LAYER_TERRAIN_SOLID,
  LAYER_WATER_VOLUME,
  makeCollisionGroups,
} from './layers';

export interface PlayerMoveResult {
  x3: number;
  y3: number;
  grounded: boolean;
  hitCeiling: boolean;
  hitWallLeft: boolean;
  hitWallRight: boolean;
}

export interface CornerSlipResult {
  slipped: boolean;
  x3: number;
  y3: number;
  dir: number;
  offset3: number;
}

export interface DebrisSpawnOptions {
  vx?: number;
  vy?: number;
  vz?: number;
  angVelX?: number;
  angVelY?: number;
  angVelZ?: number;
  mass?: number;
  restitution?: number;
}

export interface DebrisBody {
  readTransform(
    posOut: { x: number; y: number; z: number },
    quatOut: { x: number; y: number; z: number; w: number },
  ): void;
  isInWater(): boolean;
  dispose(): void;
}

export interface RaycastHitResult {
  hit: boolean;
  toi: number;
  x: number;
  y: number;
  z: number;
  id: string | null;
}

export interface WaterVolume {
  index: number;
  gapX: number;
  x0Px: number;
  x1Px: number;
  centerXPx: number;
  widthPx: number;
  x0: number;
  x1: number;
  yTop: number;
  yBottom: number;
}

export interface SolidBoxPx {
  x: number;
  y: number;
  w: number;
  h: number;
  maxZ: number;
  surface: 'terrace' | 'pillar';
}

export function isTerracePlatform(p: { tile_width?: number; surface?: 'terrace' | 'pillar' }): boolean {
  if (p.surface === 'terrace') return true;
  if (p.surface === 'pillar') return false;
  return Math.max(1, Number(p.tile_width || 1)) >= 2;
}

interface KinematicEntry {
  id: string;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  cx: number;
  cy: number;
  cz: number;
  bvhX: number;
  bvhY: number;
  bvhZ: number;
  enabled: boolean;
  playerSolid: boolean;
}

interface InternalDebris {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  disposed: boolean;
}

export const FRONT_LANE_Z = 0.52;
export const PILLAR_TOP_Z = -0.18;
export const PILLAR_Z_CENTER = -0.34;
export const PILLAR_HALF_Z = 0.46;
export const PILLAR_VISUAL_FRONT_Z = PILLAR_Z_CENTER + PILLAR_HALF_Z; // +0.12
export const VINE_ROPE_FRONT_Z = 0.18;
export const PLAYER_CLIMB_Z = 0.28;
export const LADDER_FRONT_Z = 0.54;

export const PLAYER_WALL_HALF_W = 0.36;
export const PLAYER_FOOT_HALF_W = 0.20;
export const PLAYER_COLLIDER_HZ = 0.16;
export const CORNER_SLIP_MAX_PX = 8;
export const PLATFORM_LIP_PAD_X = 0.10;

const GRAVITY_Y = -800 / TILE_SIZE; // -16.6667 m/s²
const QUERY_SYNC_DT = 1e-6;
const BVH_SYNC_DRIFT_M = 0.032;
const FLOOR_Z_CENTER = 0.08;
const FLOOR_HALF_Z = 0.84;
const PLATFORM_HALF_Z = 0.82;
const WATER_GAP_CLAMP_FEET_Y3 = wy(FLOOR_Y + 2);
const WATER_GAP_WALL_HALF_W = Math.min(PLAYER_FOOT_HALF_W, (FLOOR_GAP_W * 0.5 - 2.5) / TILE_SIZE);

let _rapierInitPromise: Promise<void> | null = null;

async function ensureRapierInit(): Promise<void> {
  if (!_rapierInitPromise) {
    _rapierInitPromise = RAPIER.init();
  }
  await _rapierInitPromise;
}

export class PhysicsWorld {
  private _world: RAPIER.World;
  private _kcc: RAPIER.KinematicCharacterController;
  private _playerBody: RAPIER.RigidBody;
  private _playerWallCollider: RAPIER.Collider;
  private _playerFootCollider: RAPIER.Collider;
  private _playerWallHalfW = PLAYER_WALL_HALF_W;
  private _playerWallHalfH = 0.32;
  private _playerFootHalfW = PLAYER_FOOT_HALF_W;
  private _playerFootHalfH = 0.32;
  private _setHalfExtentsCount = 0;

  private _kinematics = new Map<string, KinematicEntry>();
  private _colliderIds = new Map<number, string>();
  private _playerPassThroughHandles = new Set<number>();
  private _debris = new Set<InternalDebris>();
  private _waterVolumes: WaterVolume[] = [];
  private _solidPillarsPx: SolidBoxPx[] = [];
  private _ladderBoxesPx: Array<{ x: number; y: number; w: number; h: number }> = [];
  private _queryDirty = false;
  private _positionsDirty = false;
  private _playerPropX = NaN;
  private _playerPropY = NaN;
  private _playerPropZ = NaN;
  private _stepCount = 0;
  private _disposed = false;
  private readonly _kccPlayerFilter = (col: RAPIER.Collider): boolean =>
    !this._playerPassThroughHandles.has(col.handle);

  // Reusable scratch vectors & result structs to guarantee zero per-frame allocations in hot loops.
  // Two-slot ping-pong for movePlayer() keeps callers holding 1 previous result (e.g. landRes vs walkRes) safe.
  private _scratchPos = { x: 0, y: 0, z: 0 };
  private _scratchDelta = { x: 0, y: 0, z: 0 };
  private _scratchRayOrigin = { x: 0, y: 0, z: 0 };
  private _scratchRayDir = { x: 0, y: 0, z: 0 };
  private _scratchRay: RAPIER.Ray;
  private _scratchCornerSlip: CornerSlipResult = { slipped: false, x3: 0, y3: 0, dir: 0, offset3: 0 };
  private _scratchMoveResults: [PlayerMoveResult, PlayerMoveResult] = [
    { x3: 0, y3: 0, grounded: false, hitCeiling: false, hitWallLeft: false, hitWallRight: false },
    { x3: 0, y3: 0, grounded: false, hitCeiling: false, hitWallLeft: false, hitWallRight: false },
  ];
  private _moveResultSlot = 0;
  private _scratchRaycastResult: RaycastHitResult = { hit: false, toi: 0, x: 0, y: 0, z: 0, id: null };

  private constructor(level: LevelData) {
    this._world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
    this._world.timestep = 1 / 60;

    this._kcc = this._world.createCharacterController(0.008);
    this._kcc.setSlideEnabled(true);
    this._kcc.setApplyImpulsesToDynamicBodies(false);
    this._kcc.setMaxSlopeClimbAngle(Math.PI * 0.35);

    this._scratchRay = new RAPIER.Ray(this._scratchRayOrigin, this._scratchRayDir);

    // Kinematic player body with dedicated wall (0.36m) & foot (0.20m) cuboids so normal
    // horizontal+vertical sweeps make ZERO redundant WASM setHalfExtents() ping-pong calls!
    const pBodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 4, FRONT_LANE_Z);
    this._playerBody = this._world.createRigidBody(pBodyDesc);
    const pWallColDesc = RAPIER.ColliderDesc.cuboid(
      this._playerWallHalfW,
      this._playerWallHalfH,
      PLAYER_COLLIDER_HZ,
    ).setCollisionGroups(makeCollisionGroups(LAYER_PLAYER, LAYER_ALL_SOLID));
    this._playerWallCollider = this._world.createCollider(pWallColDesc, this._playerBody);
    this._colliderIds.set(this._playerWallCollider.handle, '__player_wall__');

    const pFootColDesc = RAPIER.ColliderDesc.cuboid(
      this._playerFootHalfW,
      this._playerFootHalfH,
      PLAYER_COLLIDER_HZ,
    ).setCollisionGroups(makeCollisionGroups(LAYER_PLAYER, LAYER_ALL_SOLID));
    this._playerFootCollider = this._world.createCollider(pFootColDesc, this._playerBody);
    this._colliderIds.set(this._playerFootCollider.handle, '__player_foot__');

    this._buildStaticWorld(level);
  }

  static async create(level: LevelData): Promise<PhysicsWorld> {
    await ensureRapierInit();
    return new PhysicsWorld(level);
  }

  private _buildStaticWorld(level: LevelData): void {
    const worldW = worldWidthPx(level);
    const floorTopY = wy(FLOOR_Y); // 1.0m
    const floorHalfH = 3.0;
    const floorCenterY = floorTopY - floorHalfH;
    const floorHalfZ = FLOOR_HALF_Z;

    const gaps = [...(level.floor_gaps || [])]
      .map((g) => Number(g))
      .filter((g) => Number.isFinite(g))
      .sort((a, b) => a - b);

    // 1. Register WaterVolume sensors for every floor gap
    const waterTopY = wy(FLOOR_Y + 6);
    const waterDepth = 5.8;
    const waterCenterY = waterTopY - waterDepth * 0.5;
    gaps.forEach((gapX, index) => {
      const x0Px = gapX;
      const x1Px = gapX + FLOOR_GAP_W;
      const x0 = wx(x0Px);
      const x1 = wx(x1Px);
      const vol: WaterVolume = {
        index,
        gapX,
        x0Px,
        x1Px,
        centerXPx: x0Px + FLOOR_GAP_W * 0.5,
        widthPx: FLOOR_GAP_W,
        x0,
        x1,
        yTop: waterTopY,
        yBottom: waterTopY - waterDepth,
      };
      this._waterVolumes.push(vol);

      const wBody = this._world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(0.5 * (x0 + x1), waterCenterY, FLOOR_Z_CENTER),
      );
      const wCol = this._world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.5 * (x1 - x0), waterDepth * 0.5, FLOOR_HALF_Z)
          .setSensor(true)
          .setCollisionGroups(makeCollisionGroups(LAYER_WATER_VOLUME, LAYER_ALL)),
        wBody,
      );
      this._colliderIds.set(wCol.handle, `water_gap_${index}`);
    });

    // 2. Register 100% solid floor spans between floor gaps
    let cursor = 0;
    let spanIdx = 0;
    const addFloorSpan = (sx0Px: number, sx1Px: number) => {
      if (sx1Px - sx0Px <= 0.5) return;
      const x0 = wx(sx0Px);
      const x1 = wx(sx1Px);
      const body = this._world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(0.5 * (x0 + x1), floorCenterY, FLOOR_Z_CENTER),
      );
      const col = this._world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.5 * (x1 - x0), floorHalfH, floorHalfZ)
          .setFriction(0.75)
          .setRestitution(0.15)
          .setCollisionGroups(makeCollisionGroups(LAYER_TERRAIN_SOLID, LAYER_ALL)),
        body,
      );
      this._colliderIds.set(col.handle, `floor_span_${spanIdx++}`);
    };

    for (const gapX of gaps) {
      if (gapX > cursor) {
        addFloorSpan(cursor, gapX);
      }
      cursor = Math.max(cursor, gapX + FLOOR_GAP_W);
    }
    if (cursor < worldW) {
      addFloorSpan(cursor, worldW);
    }

    // 3. Register solid platforms with true 2.5D depth layering:
    //    - Terraces (`surface: 'terrace'`): main front playable plane (Z = FLOOR_Z_CENTER, halfZ = 0.82 -> [-0.74..+0.90]),
    //      solid at BOTH FRONT_LANE_Z (+0.52) and PILLAR_TOP_Z (-0.18).
    //    - Climbable pillars (`surface: 'pillar'`): recessed deeper Z layer (Z = PILLAR_Z_CENTER = -0.34,
    //      halfZ = PILLAR_HALF_Z = 0.46 -> [-0.80..+0.12]), leaving a 0.24m clear air gap behind Mango's
    //      front-lane rear edge (+0.52 - 0.16 = +0.36) while remaining 100% solid at PILLAR_TOP_Z (-0.18)!
    const platforms = level.platforms || [];
    platforms.forEach((p, idx) => {
      const px0 = Number(p.x);
      const pw = Math.max(1, Number(p.tile_width || 1)) * TILE_SIZE;
      const pyTop = platformTopY(Math.max(1, Number(p.tile_height || 1)));
      const ph = Math.max(4, FLOOR_Y - pyTop);
      const isTerrace = isTerracePlatform(p);
      const platZCenter = isTerrace ? FLOOR_Z_CENTER : PILLAR_Z_CENTER;
      const platHalfZ = isTerrace ? PLATFORM_HALF_Z : PILLAR_HALF_Z;

      this._solidPillarsPx.push({
        x: px0,
        y: pyTop,
        w: pw,
        h: ph,
        maxZ: platZCenter + platHalfZ,
        surface: isTerrace ? 'terrace' : 'pillar',
      });

      const x0 = wx(px0);
      const x1 = wx(px0 + pw);
      const yTop = wy(pyTop);
      const yBot = wy(FLOOR_Y);

      const cx = 0.5 * (x0 + x1);
      const cy = 0.5 * (yTop + yBot);
      const hx = 0.5 * (x1 - x0) + PLATFORM_LIP_PAD_X;
      const hy = 0.5 * (yTop - yBot);

      const body = this._world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, platZCenter),
      );
      const col = this._world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, platHalfZ)
          .setFriction(0.72)
          .setRestitution(0.12)
          .setCollisionGroups(makeCollisionGroups(LAYER_TERRAIN_SOLID, LAYER_ALL)),
        body,
      );
      this._colliderIds.set(col.handle, isTerrace ? `terrace_${idx}` : `pillar_${idx}`);
    });

    // 4. Record ladder rects so getClimbableFrontZ separates free-standing ladders from pillar vines/ropes
    for (const l of level.ladders || []) {
      const tc = Math.max(1, Number(l.tile_count ?? 1));
      const h = (tc - 1) * 8 + 22;
      this._ladderBoxesPx.push({
        x: Number(l.x ?? 0),
        y: Number(l.y ?? 0),
        w: 16,
        h,
      });
    }

    // Sync Rapier's internal queryPipeline BVH immediately so movePlayer & raycastSolid work before tick 1
    this._queryDirty = true;
    this._flushQueries();
  }

  private _syncBvhTracking(): void {
    for (const entry of this._kinematics.values()) {
      entry.bvhX = entry.cx;
      entry.bvhY = entry.cy;
      entry.bvhZ = entry.cz;
    }
  }

  private _getPlayerFilterPredicate(): ((collider: RAPIER.Collider) => boolean) | undefined {
    return this._playerPassThroughHandles.size > 0 ? this._kccPlayerFilter : undefined;
  }

  getStepCount(): number {
    return this._stepCount;
  }

  getSetHalfExtentsCount(): number {
    return this._setHalfExtentsCount;
  }

  private _syncWallColliderExtents(halfW: number, halfH: number): void {
    if (Math.abs(halfW - this._playerWallHalfW) <= 1e-4 && Math.abs(halfH - this._playerWallHalfH) <= 1e-4) {
      return;
    }
    this._playerWallHalfW = halfW;
    this._playerWallHalfH = halfH;
    this._playerWallCollider.setHalfExtents({
      x: this._playerWallHalfW,
      y: this._playerWallHalfH,
      z: PLAYER_COLLIDER_HZ,
    });
    this._setHalfExtentsCount++;
  }

  private _syncFootColliderExtents(halfW: number, halfH: number): void {
    if (Math.abs(halfW - this._playerFootHalfW) <= 1e-4 && Math.abs(halfH - this._playerFootHalfH) <= 1e-4) {
      return;
    }
    this._playerFootHalfW = halfW;
    this._playerFootHalfH = halfH;
    this._playerFootCollider.setHalfExtents({
      x: this._playerFootHalfW,
      y: this._playerFootHalfH,
      z: PLAYER_COLLIDER_HZ,
    });
    this._setHalfExtentsCount++;
  }

  private _flushQueries(): void {
    if (this._disposed) return;
    if (this._queryDirty) {
      this._queryDirty = false;
      this._positionsDirty = false;
      this._world.propagateModifiedBodyPositionsToColliders();
      // Never pass timestep = 0 to Rapier 0.21 step(): dt=0 corrupts broad-phase KCC sweeps
      // and causes periodic floor misses while idle. A tiny positive epsilon syncs the BVH cleanly
      // ONLY on initial world build, collider add/toggle, or large kinematic teleports (> 2.4cm).
      const prevDt = this._world.timestep;
      this._world.timestep = QUERY_SYNC_DT;
      this._world.step();
      this._stepCount++;
      this._world.timestep = prevDt;
      this._syncBvhTracking();
    } else if (this._positionsDirty) {
      this._positionsDirty = false;
      this._world.propagateModifiedBodyPositionsToColliders();
    }
  }

  /**
   * Sweep player cuboid through solid terrain & kinematic platforms using Rapier's KCC.
   */
  movePlayer(
    curX3: number,
    curY3: number,
    dx3: number,
    dy3: number,
    halfW3: number,
    halfH3: number,
    curZ3: number = FRONT_LANE_Z,
    vertZ3: number = curZ3,
  ): PlayerMoveResult {
    const out = this._scratchMoveResults[this._moveResultSlot];
    this._moveResultSlot ^= 1;

    if (
      this._disposed ||
      !Number.isFinite(curX3) ||
      !Number.isFinite(curY3) ||
      !Number.isFinite(curZ3) ||
      !Number.isFinite(vertZ3)
    ) {
      out.x3 = Number.isFinite(curX3) ? curX3 : 0;
      out.y3 = Number.isFinite(curY3) ? curY3 : 0;
      out.grounded = false;
      out.hitCeiling = false;
      out.hitWallLeft = false;
      out.hitWallRight = false;
      return out;
    }

    const safeDx3 = Number.isFinite(dx3) ? Math.max(-2.0, Math.min(2.0, dx3)) : 0;
    const safeDy3 = Number.isFinite(dy3) ? Math.max(-2.0, Math.min(2.0, dy3)) : 0;
    const safeHalfH = Math.max(0.05, Number.isFinite(halfH3) ? halfH3 : 0.32);
    let wallHalfW = Math.max(0.05, Number.isFinite(halfW3) ? halfW3 : PLAYER_WALL_HALF_W);
    // Clamp horizontal half-width inside 32px water gaps once feet drop below FLOOR_Y + 2px
    // so steering inside a waterfall gap never penetrates both walls simultaneously!
    if (curY3 - safeHalfH < WATER_GAP_CLAMP_FEET_Y3 && this.isInWaterGapPx(curX3 * TILE_SIZE, -2)) {
      wallHalfW = Math.min(wallHalfW, WATER_GAP_WALL_HALF_W);
    }
    const footHalfW = Math.min(wallHalfW, PLAYER_FOOT_HALF_W);

    if (this._queryDirty) {
      this._flushQueries();
      this._playerPropX = NaN;
    }

    // Position player body & propagate once (combining any pending kinematic position updates -> 0 duplicate calls!)
    const playerMoved =
      !(Math.abs(curX3 - this._playerPropX) <= 1e-7) ||
      !(Math.abs(curY3 - this._playerPropY) <= 1e-7) ||
      !(Math.abs(curZ3 - this._playerPropZ) <= 1e-7);
    if (playerMoved) {
      this._scratchPos.x = curX3;
      this._scratchPos.y = curY3;
      this._scratchPos.z = curZ3;
      this._playerBody.setTranslation(this._scratchPos, true);
      this._positionsDirty = true;
      this._playerPropX = curX3;
      this._playerPropY = curY3;
      this._playerPropZ = curZ3;
    }
    if (this._positionsDirty) {
      this._positionsDirty = false;
      this._world.propagateModifiedBodyPositionsToColliders();
    }

    const filterGroups = makeCollisionGroups(LAYER_PLAYER, LAYER_TERRAIN_SOLID | LAYER_PLATFORM_SOLID);
    const filterPredicate = this._getPlayerFilterPredicate();

    let nextX3 = curX3;
    let nextY3 = curY3;
    let grounded = false;
    let hitCeiling = false;
    let hitWallLeft = false;
    let hitWallRight = false;

    // Pass 1: Horizontal sweep using visual body+arms half-width (0.36m, clamped inside water gaps) on curZ3
    if (Math.abs(safeDx3) > 1e-6) {
      this._syncWallColliderExtents(wallHalfW, safeHalfH);
      this._scratchDelta.x = safeDx3;
      this._scratchDelta.y = 0;
      this._scratchDelta.z = 0;
      this._kcc.computeColliderMovement(
        this._playerWallCollider,
        this._scratchDelta,
        undefined,
        filterGroups,
        filterPredicate,
      );
      const corrX = this._kcc.computedMovement();
      nextX3 = curX3 + corrX.x;

      const countX = this._kcc.numComputedCollisions();
      for (let i = 0; i < countX; i++) {
        const col = this._kcc.computedCollision(i);
        const n = col?.normal1;
        if (!n) continue;
        if (n.x > 0.55) hitWallLeft = true;
        if (n.x < -0.55) hitWallRight = true;
      }
      if (safeDx3 < -1e-4 && corrX.x > safeDx3 + 1e-3) hitWallLeft = true;
      if (safeDx3 > 1e-4 && corrX.x < safeDx3 - 1e-3) hitWallRight = true;
    }

    if (
      !(Math.abs(nextX3 - this._playerPropX) <= 1e-6) ||
      !(Math.abs(vertZ3 - this._playerPropZ) <= 1e-6)
    ) {
      this._scratchPos.x = nextX3;
      this._scratchPos.y = curY3;
      this._scratchPos.z = vertZ3;
      this._playerBody.setTranslation(this._scratchPos, true);
      this._world.propagateModifiedBodyPositionsToColliders();
      this._playerPropX = nextX3;
      this._playerPropY = curY3;
      this._playerPropZ = vertZ3;
    }

    // Pass 2: Vertical sweep using exact shoe-stance half-width (0.20m) so Mango stands crisply on corners
    // without hovering in mid-air AND drops naturally into 32px water gaps!
    this._syncFootColliderExtents(footHalfW, safeHalfH);
    this._scratchDelta.x = 0;
    this._scratchDelta.y = safeDy3;
    this._scratchDelta.z = 0;
    this._kcc.computeColliderMovement(
      this._playerFootCollider,
      this._scratchDelta,
      undefined,
      filterGroups,
      filterPredicate,
    );
    const corrY = this._kcc.computedMovement();
    nextY3 = curY3 + corrY.y;

    grounded = this._kcc.computedGrounded();
    const countY = this._kcc.numComputedCollisions();
    for (let i = 0; i < countY; i++) {
      const col = this._kcc.computedCollision(i);
      const n = col?.normal1;
      if (!n) continue;
      if (n.y > 0.55) grounded = true;
      if (n.y < -0.55) hitCeiling = true;
    }
    if (safeDy3 > 1e-4 && corrY.y < safeDy3 - 1e-3) hitCeiling = true;

    if (
      !(Math.abs(nextX3 - this._playerPropX) <= 1e-7) ||
      !(Math.abs(nextY3 - this._playerPropY) <= 1e-7) ||
      !(Math.abs(curZ3 - this._playerPropZ) <= 1e-7)
    ) {
      this._scratchPos.x = nextX3;
      this._scratchPos.y = nextY3;
      this._scratchPos.z = curZ3;
      this._playerBody.setTranslation(this._scratchPos, true);
      this._positionsDirty = true;
      this._playerPropX = NaN;
    }

    out.x3 = nextX3;
    out.y3 = nextY3;
    out.grounded = grounded;
    out.hitCeiling = hitCeiling;
    out.hitWallLeft = hitWallLeft;
    out.hitWallRight = hitWallRight;
    return out;
  }

  /**
   * Upward head-bonk corner-slip (ledge nudging) probe.
   * When Mango rises into the outer edge (~5-8px) of an overhead solid platform or ceiling corner
   * and the neighboring horizontal + upward clearance is open, returns the minimal nudge past the corner.
   */
  tryCeilingCornerSlip(
    curX3: number,
    curY3: number,
    dy3: number,
    halfW3: number,
    halfH3: number,
    curZ3: number = FRONT_LANE_Z,
    maxSlip3: number = CORNER_SLIP_MAX_PX / TILE_SIZE,
    preferredDir: number = 0,
  ): CornerSlipResult {
    const out = this._scratchCornerSlip;
    if (
      this._disposed ||
      !Number.isFinite(curX3) ||
      !Number.isFinite(curY3) ||
      !Number.isFinite(dy3) ||
      !Number.isFinite(curZ3) ||
      !Number.isFinite(maxSlip3) ||
      dy3 <= 1e-5 ||
      maxSlip3 <= 1e-4
    ) {
      out.slipped = false;
      out.x3 = Number.isFinite(curX3) ? curX3 : 0;
      out.y3 = Number.isFinite(curY3) ? curY3 : 0;
      out.dir = 0;
      out.offset3 = 0;
      return out;
    }

    const wallHalfW = Math.max(0.05, halfW3);
    const footHalfW = Math.min(wallHalfW, PLAYER_FOOT_HALF_W);
    const safeHalfH = Math.max(0.05, halfH3);
    const filterGroups = makeCollisionGroups(LAYER_PLAYER, LAYER_TERRAIN_SOLID | LAYER_PLATFORM_SOLID);
    const filterPredicate = this._getPlayerFilterPredicate();

    this._flushQueries();

    const firstDir = preferredDir > 0 ? 1 : -1;
    const secondDir = -firstDir;
    const steps = 8;

    const testUpClear = (testX3: number): number | null => {
      this._syncFootColliderExtents(footHalfW, safeHalfH);
      this._scratchPos.x = testX3;
      this._scratchPos.y = curY3;
      this._scratchPos.z = curZ3;
      this._playerBody.setTranslation(this._scratchPos, true);
      this._world.propagateModifiedBodyPositionsToColliders();

      this._scratchDelta.x = 0;
      this._scratchDelta.y = dy3;
      this._scratchDelta.z = 0;
      this._kcc.computeColliderMovement(
        this._playerFootCollider,
        this._scratchDelta,
        undefined,
        filterGroups,
        filterPredicate,
      );
      const corrY = this._kcc.computedMovement();
      if (corrY.y < dy3 - 1e-3) return null;
      const countY = this._kcc.numComputedCollisions();
      for (let i = 0; i < countY; i++) {
        const col = this._kcc.computedCollision(i);
        const n = col?.normal1;
        if (n && n.y < -0.55) return null;
      }
      return curY3 + corrY.y;
    };

    const testHorizReach = (dir: number, shift3: number): number => {
      this._syncWallColliderExtents(wallHalfW, safeHalfH);
      this._scratchPos.x = curX3;
      this._scratchPos.y = curY3;
      this._scratchPos.z = curZ3;
      this._playerBody.setTranslation(this._scratchPos, true);
      this._world.propagateModifiedBodyPositionsToColliders();

      this._scratchDelta.x = dir * shift3;
      this._scratchDelta.y = 0;
      this._scratchDelta.z = 0;
      this._kcc.computeColliderMovement(
        this._playerWallCollider,
        this._scratchDelta,
        undefined,
        filterGroups,
        filterPredicate,
      );
      return this._kcc.computedMovement().x;
    };

    // Coarse-first rejection at s = steps (maxSlip3): rejects flat ceiling head-bonks in <= 4 KCC sweeps instead of 32!
    let firstDirViable = false;
    let secondDirViable = false;
    let firstMaxReach = 0;
    let secondMaxReach = 0;
    let firstMaxNextY: number | null = null;
    let secondMaxNextY: number | null = null;

    for (let dIdx = 0; dIdx < 2; dIdx++) {
      const dir = dIdx === 0 ? firstDir : secondDir;
      const corrX = testHorizReach(dir, maxSlip3);
      const absReach = Math.abs(corrX);
      if (absReach < 1e-3) continue;
      const upY = testUpClear(curX3 + corrX);
      if (upY !== null) {
        if (dIdx === 0) {
          firstDirViable = true;
          firstMaxReach = absReach;
          firstMaxNextY = upY;
        } else {
          secondDirViable = true;
          secondMaxReach = absReach;
          secondMaxNextY = upY;
        }
      }
    }

    if (firstDirViable || secondDirViable) {
      for (let s = 1; s <= steps; s++) {
        const shift3 = (s / steps) * maxSlip3;
        for (let dIdx = 0; dIdx < 2; dIdx++) {
          const viable = dIdx === 0 ? firstDirViable : secondDirViable;
          if (!viable) continue;
          const maxReach = dIdx === 0 ? firstMaxReach : secondMaxReach;
          if (shift3 > maxReach + 1e-3) continue;
          const dir = dIdx === 0 ? firstDir : secondDir;

          // Reuse cached s = steps probe result when full maxSlip3 was unobstructed
          if (s === steps && maxReach >= maxSlip3 - 1e-3) {
            const cachedY = dIdx === 0 ? firstMaxNextY : secondMaxNextY;
            if (cachedY !== null) {
              const testX3 = curX3 + dir * maxReach;
              this._scratchPos.x = testX3;
              this._scratchPos.y = cachedY;
              this._scratchPos.z = curZ3;
              this._playerBody.setTranslation(this._scratchPos, true);
              this._world.propagateModifiedBodyPositionsToColliders();
              this._playerPropX = testX3;
              this._playerPropY = cachedY;
              this._playerPropZ = curZ3;
              out.slipped = true;
              out.x3 = testX3;
              out.y3 = cachedY;
              out.dir = dir;
              out.offset3 = maxReach;
              return out;
            }
          }

          const corrX = testHorizReach(dir, shift3);
          if (Math.abs(corrX) < shift3 - 1e-3) {
            continue;
          }
          const testX3 = curX3 + corrX;
          const nextY3 = testUpClear(testX3);
          if (nextY3 !== null) {
            this._scratchPos.x = testX3;
            this._scratchPos.y = nextY3;
            this._scratchPos.z = curZ3;
            this._playerBody.setTranslation(this._scratchPos, true);
            this._world.propagateModifiedBodyPositionsToColliders();
            this._playerPropX = testX3;
            this._playerPropY = nextY3;
            this._playerPropZ = curZ3;
            out.slipped = true;
            out.x3 = testX3;
            out.y3 = nextY3;
            out.dir = dir;
            out.offset3 = Math.abs(corrX);
            return out;
          }
        }
      }
    }

    // Restore player body to pre-probe position
    this._scratchPos.x = curX3;
    this._scratchPos.y = curY3;
    this._scratchPos.z = curZ3;
    this._playerBody.setTranslation(this._scratchPos, true);
    this._world.propagateModifiedBodyPositionsToColliders();
    this._playerPropX = curX3;
    this._playerPropY = curY3;
    this._playerPropZ = curZ3;
    out.slipped = false;
    out.x3 = curX3;
    out.y3 = curY3;
    out.dir = 0;
    out.offset3 = 0;
    return out;
  }

  /**
   * Verify there is clear standing headroom at (x3, feetY3) with zero overhead solid penetration.
   * Used by ledge-step micro-tolerance so Mango never steps up into an overhead wall or ceiling.
   */
  hasHeadroomAt(
    x3: number,
    feetY3: number,
    halfW3: number,
    halfH3: number,
    curZ3: number = FRONT_LANE_Z,
  ): boolean {
    if (
      this._disposed ||
      !Number.isFinite(x3) ||
      !Number.isFinite(feetY3) ||
      !Number.isFinite(halfW3) ||
      !Number.isFinite(halfH3) ||
      !Number.isFinite(curZ3)
    ) {
      return false;
    }
    const footHalfW = Math.min(Math.max(0.05, halfW3), PLAYER_FOOT_HALF_W);
    const safeHalfH = Math.max(0.05, halfH3);
    const filterGroups = makeCollisionGroups(LAYER_PLAYER, LAYER_TERRAIN_SOLID | LAYER_PLATFORM_SOLID);

    this._flushQueries();

    this._syncFootColliderExtents(footHalfW, safeHalfH);

    // Place collider slightly above the target ledge top and sweep upward by 0.04m to ensure no overhead block
    const probeY3 = feetY3 + safeHalfH + 0.012;
    this._scratchPos.x = x3;
    this._scratchPos.y = probeY3;
    this._scratchPos.z = curZ3;
    this._playerBody.setTranslation(this._scratchPos, true);
    this._world.propagateModifiedBodyPositionsToColliders();
    this._playerPropX = x3;
    this._playerPropY = probeY3;
    this._playerPropZ = curZ3;

    this._scratchDelta.x = 0;
    this._scratchDelta.y = 0.04;
    this._scratchDelta.z = 0;
    this._kcc.computeColliderMovement(
      this._playerFootCollider,
      this._scratchDelta,
      undefined,
      filterGroups,
      this._getPlayerFilterPredicate(),
    );
    const corr = this._kcc.computedMovement();
    return corr.y >= 0.032;
  }

  /**
   * Immediately resync Rapier's kinematic player body on respawn/teleport so rapid resets carry zero stale state.
   */
  resetPlayerPosition(x3: number, y3: number, z3: number = FRONT_LANE_Z): void {
    if (this._disposed || !Number.isFinite(x3) || !Number.isFinite(y3) || !Number.isFinite(z3)) {
      return;
    }
    this._scratchPos.x = x3;
    this._scratchPos.y = y3;
    this._scratchPos.z = z3;
    this._playerBody.setTranslation(this._scratchPos, true);
    this._world.propagateModifiedBodyPositionsToColliders();
    this._playerPropX = x3;
    this._playerPropY = y3;
    this._playerPropZ = z3;
  }

  registerKinematicBox(
    id: string,
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    layer: number = LAYER_PLATFORM_SOLID,
  ): void {
    if (this._disposed) return;
    const prev = this._kinematics.get(id);
    if (prev) {
      this._playerPassThroughHandles.delete(prev.collider.handle);
      this._colliderIds.delete(prev.collider.handle);
      this._world.removeRigidBody(prev.body);
      this._kinematics.delete(id);
    }

    // Use a fixed rigid body (repositionable via setTranslation + propagateModifiedBodyPositionsToColliders):
    // Rapier3D's KCC hits a 20-iteration zero-slide stall on top of kinematicPositionBased bodies,
    // whereas fixed bodies slide cleanly in 1 iteration while supporting full movement & dynamic collisions!
    const body = this._world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz),
    );
    const collider = this._world.createCollider(
      RAPIER.ColliderDesc.cuboid(Math.max(0.01, hx), Math.max(0.01, hy), Math.max(0.01, hz))
        .setFriction(0.75)
        .setRestitution(0.1)
        .setCollisionGroups(makeCollisionGroups(layer, LAYER_ALL)),
      body,
    );
    this._kinematics.set(id, {
      id,
      body,
      collider,
      cx,
      cy,
      cz,
      bvhX: cx,
      bvhY: cy,
      bvhZ: cz,
      enabled: true,
      playerSolid: true,
    });
    this._colliderIds.set(collider.handle, id);
    this._queryDirty = true;
  }

  setKinematicBoxPos(id: string, cx: number, cy: number, cz: number): void {
    if (this._disposed || !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) return;
    const entry = this._kinematics.get(id);
    if (!entry) return;
    if (
      Math.abs(entry.cx - cx) < 1e-5 &&
      Math.abs(entry.cy - cy) < 1e-5 &&
      Math.abs(entry.cz - cz) < 1e-5
    ) {
      return;
    }
    entry.cx = cx;
    entry.cy = cy;
    entry.cz = cz;
    this._scratchPos.x = cx;
    this._scratchPos.y = cy;
    this._scratchPos.z = cz;
    entry.body.setTranslation(this._scratchPos, true);
    this._positionsDirty = true;
    // Small per-frame displacements (e.g. WONDER_WAVE/RAIL) stay inside Rapier's BVH fat-AABB margin
    // and are refreshed by propagateModifiedBodyPositionsToColliders() + the single frame world.step().
    // Only request an immediate BVH sync if the box drifted beyond the margin (teleports/resets).
    if (
      Math.abs(cx - entry.bvhX) > BVH_SYNC_DRIFT_M ||
      Math.abs(cy - entry.bvhY) > BVH_SYNC_DRIFT_M ||
      Math.abs(cz - entry.bvhZ) > BVH_SYNC_DRIFT_M
    ) {
      this._queryDirty = true;
    }
  }

  setColliderEnabled(id: string, enabled: boolean): void {
    if (this._disposed) return;
    const entry = this._kinematics.get(id);
    if (!entry) return;
    const nextEnabled = Boolean(enabled);
    if (entry.enabled === nextEnabled) return;
    entry.enabled = nextEnabled;
    entry.collider.setEnabled(nextEnabled);
    this._queryDirty = true;
  }

  /**
   * Toggle whether a kinematic platform collider blocks the player KCC via the KCC filterPredicate
   * (zero mid-frame collider-group mutations, zero QUERY_SYNC_DT BVH rebuilds!) while keeping
   * LAYER_PLATFORM_SOLID active for fish upward raycasts and dynamic debris.
   */
  setKinematicPlayerSolid(id: string, playerSolid: boolean): void {
    if (this._disposed) return;
    const entry = this._kinematics.get(id);
    if (!entry) return;
    const nextSolid = Boolean(playerSolid);
    if (entry.playerSolid === nextSolid) return;
    entry.playerSolid = nextSolid;
    if (nextSolid) {
      this._playerPassThroughHandles.delete(entry.collider.handle);
    } else {
      this._playerPassThroughHandles.add(entry.collider.handle);
    }
  }

  spawnDynamicDebris(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    opts: DebrisSpawnOptions = {},
  ): DebrisBody {
    if (this._disposed) {
      return {
        readTransform() {},
        isInWater: () => false,
        dispose() {},
      };
    }

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(cx, cy, cz)
      .setLinvel(opts.vx ?? 0, opts.vy ?? 0, opts.vz ?? 0)
      .setAngvel({
        x: opts.angVelX ?? 0,
        y: opts.angVelY ?? 0,
        z: opts.angVelZ ?? 0,
      })
      .setLinearDamping(0.25)
      .setAngularDamping(0.35);

    const body = this._world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(
      Math.max(0.02, hx),
      Math.max(0.02, hy),
      Math.max(0.02, hz),
    )
      .setRestitution(opts.restitution ?? 0.32)
      .setFriction(0.65)
      .setCollisionGroups(makeCollisionGroups(LAYER_DEBRIS, LAYER_ALL_SOLID | LAYER_DEBRIS));

    if (typeof opts.mass === 'number' && opts.mass > 0) {
      colDesc.setMass(opts.mass);
    }

    const collider = this._world.createCollider(colDesc, body);
    const rec: InternalDebris = { body, collider, disposed: false };
    this._debris.add(rec);

    const self = this;
    return {
      readTransform(posOut, quatOut) {
        if (rec.disposed || self._disposed) return;
        const t = rec.body.translation();
        const r = rec.body.rotation();
        posOut.x = t.x;
        posOut.y = t.y;
        posOut.z = t.z;
        quatOut.x = r.x;
        quatOut.y = r.y;
        quatOut.z = r.z;
        quatOut.w = r.w;
      },
      isInWater() {
        if (rec.disposed || self._disposed) return false;
        const t = rec.body.translation();
        for (let i = 0; i < self._waterVolumes.length; i++) {
          const w = self._waterVolumes[i];
          if (t.x >= w.x0 && t.x <= w.x1 && t.y <= w.yTop) return true;
        }
        return false;
      },
      dispose() {
        if (rec.disposed) return;
        rec.disposed = true;
        self._debris.delete(rec);
        if (!self._disposed) {
          self._world.removeRigidBody(rec.body);
        }
      },
    };
  }

  raycastSolid(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    filterMask: number = LAYER_ALL_SOLID,
  ): RaycastHitResult {
    const out = this._scratchRaycastResult;
    if (
      this._disposed ||
      !Number.isFinite(ox) ||
      !Number.isFinite(oy) ||
      !Number.isFinite(oz) ||
      !Number.isFinite(dx) ||
      !Number.isFinite(dy) ||
      !Number.isFinite(dz) ||
      !Number.isFinite(maxDist) ||
      maxDist <= 0
    ) {
      out.hit = false;
      out.toi = Number.isFinite(maxDist) && maxDist > 0 ? maxDist : 0;
      out.x = Number.isFinite(ox) ? ox : 0;
      out.y = Number.isFinite(oy) ? oy : 0;
      out.z = Number.isFinite(oz) ? oz : 0;
      out.id = null;
      return out;
    }
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) {
      out.hit = false;
      out.toi = maxDist;
      out.x = ox;
      out.y = oy;
      out.z = oz;
      out.id = null;
      return out;
    }
    this._flushQueries();
    const inv = 1 / len;
    const ndx = dx * inv;
    const ndy = dy * inv;
    const ndz = dz * inv;

    this._scratchRay.origin.x = ox;
    this._scratchRay.origin.y = oy;
    this._scratchRay.origin.z = oz;
    this._scratchRay.dir.x = ndx;
    this._scratchRay.dir.y = ndy;
    this._scratchRay.dir.z = ndz;

    const filterGroups = makeCollisionGroups(LAYER_ALL, filterMask);
    const hit = this._world.castRay(this._scratchRay, maxDist, true, undefined, filterGroups);
    if (!hit) {
      out.hit = false;
      out.toi = maxDist;
      out.x = ox + ndx * maxDist;
      out.y = oy + ndy * maxDist;
      out.z = oz + ndz * maxDist;
      out.id = null;
      return out;
    }

    const toi = hit.timeOfImpact;
    out.hit = true;
    out.toi = toi;
    out.x = ox + ndx * toi;
    out.y = oy + ndy * toi;
    out.z = oz + ndz * toi;
    out.id = this._colliderIds.get(hit.collider.handle) ?? null;
    return out;
  }

  /**
   * Raycast straight downward onto Rapier3D solid terrain to seat grounded entities 1:1 with zero sink/overlap.
   */
  raycastGroundY(
    x3: number,
    fromY3: number,
    z3: number = FRONT_LANE_Z,
    maxDist = 12,
    filterMask: number = LAYER_TERRAIN_SOLID,
  ): number | null {
    const res = this.raycastSolid(x3, fromY3, z3, 0, -1, 0, maxDist, filterMask);
    return res.hit ? res.y : null;
  }

  getWaterVolumes(): WaterVolume[] {
    return this._waterVolumes;
  }

  isInWaterGapPx(xPx: number, marginPx = 0): boolean {
    for (let i = 0; i < this._waterVolumes.length; i++) {
      const w = this._waterVolumes[i];
      if (xPx >= w.x0Px + marginPx && xPx <= w.x1Px - marginPx) return true;
    }
    return false;
  }

  getSolidPillarBoxesPx(): SolidBoxPx[] {
    return this._solidPillarsPx;
  }

  getClimbableFrontZ(xPx: number, yPx: number, fallbackZ: number = VINE_ROPE_FRONT_Z): number {
    for (let i = 0; i < this._ladderBoxesPx.length; i++) {
      const l = this._ladderBoxesPx[i];
      if (xPx >= l.x - 16 && xPx <= l.x + l.w + 16 && yPx >= l.y - 12 && yPx <= l.y + l.h + 12) {
        return LADDER_FRONT_Z;
      }
    }
    for (let i = 0; i < this._solidPillarsPx.length; i++) {
      const p = this._solidPillarsPx[i];
      if (xPx >= p.x - 12 && xPx <= p.x + p.w + 12 && yPx >= p.y - 6 && yPx <= p.y + p.h + 6) {
        return Math.max(VINE_ROPE_FRONT_Z, p.maxZ + 0.06);
      }
    }
    return fallbackZ;
  }

  step(dt: number): void {
    if (this._disposed || !Number.isFinite(dt) || dt <= 0) return;

    // Gate full Rapier rigid-body solver step on active dynamic debris (99%+ of gameplay has 0 debris -> 30x speedup!).
    if (this._debris.size > 0) {
      const stepDt = Math.min(dt, 0.05);
      this._world.timestep = stepDt;

      // Frame-rate independent buoyant water drag on submerged dynamic debris planks/blocks
      const dragXZ = Math.exp(-5.0 * stepDt);
      const dragY = Math.exp(-9.05 * stepDt);
      const buoyDy = 15.0 * stepDt;
      for (const rec of this._debris) {
        if (rec.disposed) continue;
        const t = rec.body.translation();
        for (let i = 0; i < this._waterVolumes.length; i++) {
          const w = this._waterVolumes[i];
          if (t.x >= w.x0 && t.x <= w.x1 && t.y <= w.yTop) {
            const v = rec.body.linvel();
            this._scratchPos.x = v.x * dragXZ;
            this._scratchPos.y = v.y * dragY + buoyDy;
            this._scratchPos.z = v.z * dragXZ;
            rec.body.setLinvel(this._scratchPos, true);
            break;
          }
        }
      }

      this._queryDirty = false;
      this._positionsDirty = false;
      this._world.step();
      this._stepCount++;
      this._playerPropX = NaN;
      this._syncBvhTracking();
      return;
    }

    // Zero dynamic debris active: only flush BVH on collider add/toggle or kinematic drift > BVH_SYNC_DRIFT_M,
    // or propagate modified kinematic positions if dirty.
    if (this._queryDirty || this._positionsDirty) {
      this._flushQueries();
    }
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    for (const rec of this._debris) {
      rec.disposed = true;
    }
    this._debris.clear();
    this._kinematics.clear();
    this._colliderIds.clear();
    this._playerPassThroughHandles.clear();
    try {
      this._world.removeCharacterController(this._kcc);
    } catch {}
    try {
      this._world.free();
    } catch {}
  }
}

export default PhysicsWorld;
