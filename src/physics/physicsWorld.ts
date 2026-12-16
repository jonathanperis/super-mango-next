/**
 * Native Zero-Dependency Pure-TS 2.5D Swept AABB + Ballistic Debris Physics Engine
 * for Super Mango Whimsy.
 *
 * Zero-WASM, zero-allocation analytical 2.5D swept AABB character solver, 3D slab raycaster,
 * and lightweight ballistic debris rigid-body simulator.
 *
 * Coordinate convention: Three.js Y-up meters (`1 tile = 48px = 1.0m`):
 *   x3 = px / 48
 *   y3 = (300 - py) / 48
 *   gravity = -800 / 48 m/s²
 */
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
  LAYER_ALL_SOLID,
  LAYER_PLATFORM_SOLID,
  LAYER_TERRAIN_SOLID,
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

interface SolidAabb {
  handle: number;
  id: string;
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  layer: number;
  enabled: boolean;
  playerSolid: boolean;
}

interface InternalDebris {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  wx: number;
  wy: number;
  wz: number;
  hx: number;
  hy: number;
  hz: number;
  restitution: number;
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
const FLOOR_Z_CENTER = 0.08;
const FLOOR_HALF_Z = 0.84;
const PLATFORM_HALF_Z = 0.82;
const WATER_GAP_CLAMP_FEET_Y3 = wy(FLOOR_Y + 2);
const WATER_GAP_WALL_HALF_W = Math.min(PLAYER_FOOT_HALF_W, (FLOOR_GAP_W * 0.5 - 2.5) / TILE_SIZE);

const PLAYER_SOLID_MASK = LAYER_TERRAIN_SOLID | LAYER_PLATFORM_SOLID;
const SKIN = 2e-4;
const Z_EPS = 1e-4;
const HORIZ_OVERLAP_TOL = 1e-4;
const VERT_OVERLAP_TOL = 0.004;
const HORIZ_PEN_TOL = 0.008;
const VERT_DEPEN_TOL = 0.024;

export class PhysicsWorld {
  private _nextHandle = 1;
  private _staticBoxes: SolidAabb[] = [];
  private _kinematics = new Map<string, SolidAabb>();
  private _kinematicList: SolidAabb[] = [];
  private _colliderIds = new Map<number, string>();
  private _debris = new Set<InternalDebris>();
  private _waterVolumes: WaterVolume[] = [];
  private _solidPillarsPx: SolidBoxPx[] = [];
  private _ladderBoxesPx: Array<{ x: number; y: number; w: number; h: number }> = [];
  private _stepCount = 0;
  private _setHalfExtentsCount = 0;
  private _disposed = false;

  // Sweep scratch flags (zero allocations per sweep)
  private _lastHitLeft = false;
  private _lastHitRight = false;
  private _lastGrounded = false;
  private _lastHitCeiling = false;

  // Two-slot ping-pong for movePlayer() keeps callers holding 1 previous result (e.g. landRes vs walkRes) safe.
  private _scratchCornerSlip: CornerSlipResult = { slipped: false, x3: 0, y3: 0, dir: 0, offset3: 0 };
  private _scratchMoveResults: [PlayerMoveResult, PlayerMoveResult] = [
    { x3: 0, y3: 0, grounded: false, hitCeiling: false, hitWallLeft: false, hitWallRight: false },
    { x3: 0, y3: 0, grounded: false, hitCeiling: false, hitWallLeft: false, hitWallRight: false },
  ];
  private _moveResultSlot = 0;
  private _scratchRaycastResult: RaycastHitResult = { hit: false, toi: 0, x: 0, y: 0, z: 0, id: null };

  private constructor(level: LevelData) {
    this._buildStaticWorld(level);
  }

  static async create(level: LevelData): Promise<PhysicsWorld> {
    return new PhysicsWorld(level);
  }

  static createSync(level: LevelData): PhysicsWorld {
    return new PhysicsWorld(level);
  }

  private _allocHandle(id: string): number {
    const handle = this._nextHandle++;
    this._colliderIds.set(handle, id);
    return handle;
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
    gaps.forEach((gapX, index) => {
      const x0Px = gapX;
      const x1Px = gapX + FLOOR_GAP_W;
      const x0 = wx(x0Px);
      const x1 = wx(x1Px);
      this._waterVolumes.push({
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
      });
      this._allocHandle(`water_gap_${index}`);
    });

    // 2. Register 100% solid floor spans between floor gaps
    let cursor = 0;
    let spanIdx = 0;
    const addFloorSpan = (sx0Px: number, sx1Px: number) => {
      if (sx1Px - sx0Px <= 0.5) return;
      const x0 = wx(sx0Px);
      const x1 = wx(sx1Px);
      const id = `floor_span_${spanIdx++}`;
      const handle = this._allocHandle(id);
      this._staticBoxes.push({
        handle,
        id,
        cx: 0.5 * (x0 + x1),
        cy: floorCenterY,
        cz: FLOOR_Z_CENTER,
        hx: 0.5 * (x1 - x0),
        hy: floorHalfH,
        hz: floorHalfZ,
        layer: LAYER_TERRAIN_SOLID,
        enabled: true,
        playerSolid: true,
      });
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

      const id = isTerrace ? `terrace_${idx}` : `pillar_${idx}`;
      const handle = this._allocHandle(id);
      this._staticBoxes.push({
        handle,
        id,
        cx: 0.5 * (x0 + x1),
        cy: 0.5 * (yTop + yBot),
        cz: platZCenter,
        hx: 0.5 * (x1 - x0) + PLATFORM_LIP_PAD_X,
        hy: 0.5 * (yTop - yBot),
        hz: platHalfZ,
        layer: LAYER_TERRAIN_SOLID,
        enabled: true,
        playerSolid: true,
      });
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
  }

  getStepCount(): number {
    return this._stepCount;
  }

  getSetHalfExtentsCount(): number {
    return this._setHalfExtentsCount;
  }

  private _sweepHorizList(
    list: SolidAabb[],
    curX3: number,
    curY3: number,
    curZ3: number,
    dx: number,
    halfW: number,
    halfH: number,
    allowedDx: number,
  ): number {
    const playerBot = curY3 - halfH + VERT_OVERLAP_TOL;
    const playerTop = curY3 + halfH - VERT_OVERLAP_TOL;
    const movingRight = dx > 0;

    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.enabled || !b.playerSolid || (b.layer & PLAYER_SOLID_MASK) === 0) continue;
      if (Math.abs(curZ3 - b.cz) >= PLAYER_COLLIDER_HZ + b.hz - Z_EPS) continue;
      if (playerTop <= b.cy - b.hy || playerBot >= b.cy + b.hy) continue;

      const sumX = halfW + b.hx;
      if (movingRight) {
        const leftFace = b.cx - sumX;
        if (curX3 <= leftFace + HORIZ_PEN_TOL) {
          if (curX3 + allowedDx > leftFace - SKIN) {
            const clamped = leftFace - SKIN - curX3;
            const nextAllowed = clamped > 0 ? clamped : 0;
            if (nextAllowed < allowedDx) allowedDx = nextAllowed;
            this._lastHitRight = true;
          }
        } else if (curX3 < b.cx) {
          if (allowedDx > 0) allowedDx = 0;
          this._lastHitRight = true;
        }
      } else {
        const rightFace = b.cx + sumX;
        if (curX3 >= rightFace - HORIZ_PEN_TOL) {
          if (curX3 + allowedDx < rightFace + SKIN) {
            const clamped = rightFace + SKIN - curX3;
            const nextAllowed = clamped < 0 ? clamped : 0;
            if (nextAllowed > allowedDx) allowedDx = nextAllowed;
            this._lastHitLeft = true;
          }
        } else if (curX3 > b.cx) {
          if (allowedDx < 0) allowedDx = 0;
          this._lastHitLeft = true;
        }
      }
    }
    return allowedDx;
  }

  private _sweepHoriz(
    curX3: number,
    curY3: number,
    curZ3: number,
    dx: number,
    halfW: number,
    halfH: number,
  ): number {
    this._lastHitLeft = false;
    this._lastHitRight = false;
    if (Math.abs(dx) <= 1e-6) return 0;
    let allowedDx = dx;
    allowedDx = this._sweepHorizList(this._staticBoxes, curX3, curY3, curZ3, dx, halfW, halfH, allowedDx);
    allowedDx = this._sweepHorizList(this._kinematicList, curX3, curY3, curZ3, dx, halfW, halfH, allowedDx);
    return allowedDx;
  }

  private _sweepVertList(
    list: SolidAabb[],
    curX3: number,
    curY3: number,
    curZ3: number,
    dy: number,
    halfW: number,
    halfH: number,
    allowedDy: number,
  ): number {
    const playerLeft = curX3 - halfW + HORIZ_OVERLAP_TOL;
    const playerRight = curX3 + halfW - HORIZ_OVERLAP_TOL;

    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.enabled || !b.playerSolid || (b.layer & PLAYER_SOLID_MASK) === 0) continue;
      if (Math.abs(curZ3 - b.cz) >= PLAYER_COLLIDER_HZ + b.hz - Z_EPS) continue;
      if (playerRight <= b.cx - b.hx || playerLeft >= b.cx + b.hx) continue;

      if (dy < -1e-7) {
        const topFace = b.cy + b.hy + halfH;
        if (curY3 >= topFace - VERT_DEPEN_TOL) {
          const targetY = topFace + SKIN;
          if (curY3 + allowedDy <= targetY) {
            const candDy = targetY - curY3;
            if (candDy >= allowedDy) {
              allowedDy = candDy;
              this._lastGrounded = true;
            }
          }
        } else if (curY3 > b.cy) {
          if (allowedDy < 0) allowedDy = 0;
          this._lastGrounded = true;
        }
      } else if (dy > 1e-7) {
        const botFace = b.cy - b.hy - halfH;
        if (curY3 <= botFace + VERT_DEPEN_TOL) {
          const targetY = botFace - SKIN;
          if (curY3 + allowedDy >= targetY) {
            const candDy = targetY - curY3;
            const clamped = candDy < 0 ? 0 : candDy;
            if (clamped <= allowedDy) {
              allowedDy = clamped;
              this._lastHitCeiling = true;
            }
          }
        } else if (curY3 < b.cy) {
          if (allowedDy > 0) allowedDy = 0;
          this._lastHitCeiling = true;
        }
      } else {
        const topFace = b.cy + b.hy + halfH;
        if (Math.abs(curY3 - topFace) <= 0.01) {
          this._lastGrounded = true;
        }
      }
    }
    return allowedDy;
  }

  private _sweepVert(
    curX3: number,
    curY3: number,
    curZ3: number,
    dy: number,
    halfW: number,
    halfH: number,
  ): number {
    this._lastGrounded = false;
    this._lastHitCeiling = false;
    let allowedDy = dy;
    allowedDy = this._sweepVertList(this._staticBoxes, curX3, curY3, curZ3, dy, halfW, halfH, allowedDy);
    allowedDy = this._sweepVertList(this._kinematicList, curX3, curY3, curZ3, dy, halfW, halfH, allowedDy);
    return allowedDy;
  }

  /**
   * Sweep player cuboid through solid terrain & kinematic platforms using exact 2-pass swept AABB.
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

    // Pass 1: Horizontal sweep using visual body+arms half-width (0.36m, clamped inside water gaps) on curZ3
    const corrX = this._sweepHoriz(curX3, curY3, curZ3, safeDx3, wallHalfW, safeHalfH);
    const nextX3 = curX3 + corrX;
    const hitWallLeft = this._lastHitLeft;
    const hitWallRight = this._lastHitRight;

    // Pass 2: Vertical sweep using exact shoe-stance half-width (0.20m) so Mango stands crisply on corners
    // without hovering in mid-air AND drops naturally into 32px water gaps!
    const corrY = this._sweepVert(nextX3, curY3, vertZ3, safeDy3, footHalfW, safeHalfH);
    const nextY3 = curY3 + corrY;
    const grounded = this._lastGrounded;
    const hitCeiling = this._lastHitCeiling || (safeDy3 > 1e-4 && corrY < safeDy3 - 1e-3);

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

    const firstDir = preferredDir > 0 ? 1 : -1;
    const secondDir = -firstDir;
    const steps = 8;

    const testUpClear = (testX3: number): number | null => {
      const corrY = this._sweepVert(testX3, curY3, curZ3, dy3, footHalfW, safeHalfH);
      if (this._lastHitCeiling || corrY < dy3 - 1e-3) return null;
      return curY3 + corrY;
    };

    const testHorizReach = (dir: number, shift3: number): number =>
      this._sweepHoriz(curX3, curY3, curZ3, dir * shift3, wallHalfW, safeHalfH);

    // Coarse-first rejection at s = steps (maxSlip3)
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

          if (s === steps && maxReach >= maxSlip3 - 1e-3) {
            const cachedY = dIdx === 0 ? firstMaxNextY : secondMaxNextY;
            if (cachedY !== null) {
              out.slipped = true;
              out.x3 = curX3 + dir * maxReach;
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

    out.slipped = false;
    out.x3 = curX3;
    out.y3 = curY3;
    out.dir = 0;
    out.offset3 = 0;
    return out;
  }

  private _hasOverlapInList(
    list: SolidAabb[],
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    curZ3: number,
  ): boolean {
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.enabled || !b.playerSolid || (b.layer & PLAYER_SOLID_MASK) === 0) continue;
      if (Math.abs(curZ3 - b.cz) >= PLAYER_COLLIDER_HZ + b.hz - Z_EPS) continue;
      if (maxX <= b.cx - b.hx || minX >= b.cx + b.hx) continue;
      if (maxY <= b.cy - b.hy || minY >= b.cy + b.hy) continue;
      return true;
    }
    return false;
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
    // Standing volume from feetY3 + 0.012m through top + 0.032m upward clearance
    const minX = x3 - footHalfW + HORIZ_OVERLAP_TOL;
    const maxX = x3 + footHalfW - HORIZ_OVERLAP_TOL;
    const minY = feetY3 + 0.012;
    const maxY = feetY3 + safeHalfH * 2 + 0.044;

    if (this._hasOverlapInList(this._staticBoxes, minX, maxX, minY, maxY, curZ3)) return false;
    if (this._hasOverlapInList(this._kinematicList, minX, maxX, minY, maxY, curZ3)) return false;
    return true;
  }

  /**
   * Stateless pure-TS solver carries zero cached player body state; preserved for API compatibility.
   */
  resetPlayerPosition(_x3: number, _y3: number, _z3: number = FRONT_LANE_Z): void {
    // Pure-TS swept AABB queries use caller coordinates directly with zero stale state.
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
    const safeHx = Math.max(0.01, hx);
    const safeHy = Math.max(0.01, hy);
    const safeHz = Math.max(0.01, hz);

    const prev = this._kinematics.get(id);
    if (prev) {
      prev.cx = cx;
      prev.cy = cy;
      prev.cz = cz;
      prev.hx = safeHx;
      prev.hy = safeHy;
      prev.hz = safeHz;
      prev.layer = layer;
      prev.enabled = true;
      prev.playerSolid = true;
      return;
    }

    const handle = this._allocHandle(id);
    const entry: SolidAabb = {
      handle,
      id,
      cx,
      cy,
      cz,
      hx: safeHx,
      hy: safeHy,
      hz: safeHz,
      layer,
      enabled: true,
      playerSolid: true,
    };
    this._kinematics.set(id, entry);
    this._kinematicList.push(entry);
  }

  setKinematicBoxPos(id: string, cx: number, cy: number, cz: number): void {
    if (this._disposed || !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) return;
    const entry = this._kinematics.get(id);
    if (!entry) return;
    entry.cx = cx;
    entry.cy = cy;
    entry.cz = cz;
  }

  setColliderEnabled(id: string, enabled: boolean): void {
    if (this._disposed) return;
    const entry = this._kinematics.get(id);
    if (!entry) return;
    entry.enabled = Boolean(enabled);
  }

  setKinematicPlayerSolid(id: string, playerSolid: boolean): void {
    if (this._disposed) return;
    const entry = this._kinematics.get(id);
    if (!entry) return;
    entry.playerSolid = Boolean(playerSolid);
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

    const rec: InternalDebris = {
      x: cx,
      y: cy,
      z: cz,
      vx: opts.vx ?? 0,
      vy: opts.vy ?? 0,
      vz: opts.vz ?? 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      wx: opts.angVelX ?? 0,
      wy: opts.angVelY ?? 0,
      wz: opts.angVelZ ?? 0,
      hx: Math.max(0.02, hx),
      hy: Math.max(0.02, hy),
      hz: Math.max(0.02, hz),
      restitution: opts.restitution ?? 0.32,
      disposed: false,
    };
    this._debris.add(rec);

    const self = this;
    return {
      readTransform(posOut, quatOut) {
        if (rec.disposed || self._disposed) return;
        posOut.x = rec.x;
        posOut.y = rec.y;
        posOut.z = rec.z;
        quatOut.x = rec.qx;
        quatOut.y = rec.qy;
        quatOut.z = rec.qz;
        quatOut.w = rec.qw;
      },
      isInWater() {
        if (rec.disposed || self._disposed) return false;
        for (let i = 0; i < self._waterVolumes.length; i++) {
          const w = self._waterVolumes[i];
          if (rec.x >= w.x0 && rec.x <= w.x1 && rec.y <= w.yTop) return true;
        }
        return false;
      },
      dispose() {
        if (rec.disposed) return;
        rec.disposed = true;
        self._debris.delete(rec);
      },
    };
  }

  private _raycastList(
    list: SolidAabb[],
    ox: number,
    oy: number,
    oz: number,
    ndx: number,
    ndy: number,
    ndz: number,
    filterMask: number,
    bestToi: number,
    outHit: { toi: number; id: string | null },
  ): void {
    const absX = Math.abs(ndx);
    const absY = Math.abs(ndy);
    const absZ = Math.abs(ndz);
    const invX = absX >= 1e-12 ? 1 / ndx : 0;
    const invY = absY >= 1e-12 ? 1 / ndy : 0;
    const invZ = absZ >= 1e-12 ? 1 / ndz : 0;

    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.enabled || (b.layer & filterMask) === 0) continue;

      let tmin = 0;
      let tmax = outHit.toi;

      // X slab
      const minX = b.cx - b.hx;
      const maxX = b.cx + b.hx;
      if (absX < 1e-12) {
        if (ox < minX || ox > maxX) continue;
      } else {
        let t1 = (minX - ox) * invX;
        let t2 = (maxX - ox) * invX;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }

      // Y slab
      const minY = b.cy - b.hy;
      const maxY = b.cy + b.hy;
      if (absY < 1e-12) {
        if (oy < minY || oy > maxY) continue;
      } else {
        let t1 = (minY - oy) * invY;
        let t2 = (maxY - oy) * invY;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }

      // Z slab
      const minZ = b.cz - b.hz;
      const maxZ = b.cz + b.hz;
      if (absZ < 1e-12) {
        if (oz < minZ || oz > maxZ) continue;
      } else {
        let t1 = (minZ - oz) * invZ;
        let t2 = (maxZ - oz) * invZ;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }

      if (tmin >= 0 && tmin <= bestToi && tmin <= outHit.toi) {
        outHit.toi = tmin;
        outHit.id = b.id;
      }
    }
  }

  private _scratchRayHit: { toi: number; id: string | null } = { toi: 0, id: null };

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

    const inv = 1 / len;
    const ndx = dx * inv;
    const ndy = dy * inv;
    const ndz = dz * inv;

    const hitState = this._scratchRayHit;
    hitState.toi = maxDist;
    hitState.id = null;

    this._raycastList(this._staticBoxes, ox, oy, oz, ndx, ndy, ndz, filterMask, maxDist, hitState);
    this._raycastList(this._kinematicList, ox, oy, oz, ndx, ndy, ndz, filterMask, maxDist, hitState);

    if (hitState.id === null) {
      out.hit = false;
      out.toi = maxDist;
      out.x = ox + ndx * maxDist;
      out.y = oy + ndy * maxDist;
      out.z = oz + ndz * maxDist;
      out.id = null;
      return out;
    }

    const toi = hitState.toi;
    out.hit = true;
    out.toi = toi;
    out.x = ox + ndx * toi;
    out.y = oy + ndy * toi;
    out.z = oz + ndz * toi;
    out.id = hitState.id;
    return out;
  }

  /**
   * Raycast straight downward onto solid terrain to seat grounded entities 1:1 with zero sink/overlap.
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

  private _collideDebrisAgainstList(list: SolidAabb[], d: InternalDebris, prevY: number, effHy: number): void {
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b.enabled || (b.layer & LAYER_ALL_SOLID) === 0) continue;
      if (Math.abs(d.z - b.cz) >= d.hz + b.hz) continue;
      if (Math.abs(d.x - b.cx) >= d.hx + b.hx) continue;

      const boxTop = b.cy + b.hy;
      const surfY = boxTop + effHy;
      if (d.vy <= 0 && prevY >= boxTop - 0.14 && d.y <= surfY) {
        d.y = surfY;
        if (Math.abs(d.vy) > 0.6) {
          d.vy = -d.vy * d.restitution;
          d.vx *= 0.72;
          d.vz *= 0.72;
          d.wx *= 0.68;
          d.wy *= 0.68;
          d.wz *= 0.68;
        } else {
          d.vy = 0;
          d.vx *= 0.55;
          d.vz *= 0.55;
          d.wx *= 0.5;
          d.wy *= 0.5;
          d.wz *= 0.5;
        }
      }
    }
  }

  step(dt: number): void {
    if (this._disposed || !Number.isFinite(dt) || dt <= 0) return;

    // 0.000 ms when no dynamic debris bodies are active (99%+ of gameplay!)
    if (this._debris.size === 0) return;

    const stepDt = Math.min(dt, 0.05);
    const linDamp = Math.exp(-0.25 * stepDt);
    const angDamp = Math.exp(-0.35 * stepDt);
    const dragXZ = Math.exp(-5.0 * stepDt);
    const dragY = Math.exp(-9.05 * stepDt);
    const buoyDy = 15.0 * stepDt;
    const halfDt = 0.5 * stepDt;

    for (const d of this._debris) {
      if (d.disposed) continue;

      // Frame-rate independent buoyant water drag on submerged dynamic debris planks/blocks
      for (let i = 0; i < this._waterVolumes.length; i++) {
        const w = this._waterVolumes[i];
        if (d.x >= w.x0 && d.x <= w.x1 && d.y <= w.yTop) {
          d.vx *= dragXZ;
          d.vy = d.vy * dragY + buoyDy;
          d.vz *= dragXZ;
          break;
        }
      }

      // Gravity + damping
      d.vy += GRAVITY_Y * stepDt;
      d.vx *= linDamp;
      d.vy *= linDamp;
      d.vz *= linDamp;
      d.wx *= angDamp;
      d.wy *= angDamp;
      d.wz *= angDamp;

      // Integrate translation
      const prevY = d.y;
      d.x += d.vx * stepDt;
      d.y += d.vy * stepDt;
      d.z += d.vz * stepDt;

      // Integrate orientation quaternion from angular velocity (dq/dt = 0.5 * omega * q)
      const qx = d.qx;
      const qy = d.qy;
      const qz = d.qz;
      const qw = d.qw;
      const nqx = qx + halfDt * (d.wx * qw + d.wy * qz - d.wz * qy);
      const nqy = qy + halfDt * (-d.wx * qz + d.wy * qw + d.wz * qx);
      const nqz = qz + halfDt * (d.wx * qy - d.wy * qx + d.wz * qw);
      const nqw = qw + halfDt * (-d.wx * qx - d.wy * qy - d.wz * qz);
      const qLen = Math.hypot(nqx, nqy, nqz, nqw);
      if (qLen > 1e-8) {
        const invLen = 1 / qLen;
        d.qx = nqx * invLen;
        d.qy = nqy * invLen;
        d.qz = nqz * invLen;
        d.qw = nqw * invLen;
      }

      // Effective rotated vertical half-extent for crisp floor/terrace bounce & resting contact
      const m10 = 2 * (d.qx * d.qy + d.qw * d.qz);
      const m11 = 1 - 2 * (d.qx * d.qx + d.qz * d.qz);
      const m12 = 2 * (d.qy * d.qz - d.qw * d.qx);
      const effHy = Math.abs(m10) * d.hx + Math.abs(m11) * d.hy + Math.abs(m12) * d.hz;

      this._collideDebrisAgainstList(this._staticBoxes, d, prevY, effHy);
      this._collideDebrisAgainstList(this._kinematicList, d, prevY, effHy);
    }

    this._stepCount++;
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    for (const rec of this._debris) {
      rec.disposed = true;
    }
    this._debris.clear();
    this._kinematics.clear();
    this._kinematicList.length = 0;
    this._staticBoxes.length = 0;
    this._colliderIds.clear();
  }
}

export default PhysicsWorld;
