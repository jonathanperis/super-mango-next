/**
 * 60fps HiDPI HTML5 Canvas2D Interactive Blueprint Editor
 * for Super Mango Whimsy Studio.
 */
import {
  BRIDGE_TILE_W,
  FLOAT_PLATFORM_PIECE_W,
  FLOOR_GAP_W,
  FLOOR_Y,
  GAME_H,
  GAME_W,
  LADDER_H,
  LADDER_STEP,
  RAIL_TILE_H,
  RAIL_TILE_W,
  ROPE_H,
  ROPE_STEP,
  SPIKE_TILE_H,
  SPIKE_TILE_W,
  TILE_SIZE,
  VINE_H,
  VINE_STEP,
  axeTrapY,
  circularSawY,
  effectiveSpawn,
  fishSwimY,
  platformTopY,
  screenCount,
  worldWidthPx,
} from '../level/coordinates';
import type {
  AxeTrapData,
  BirdData,
  BouncepadData,
  BridgeData,
  CircularSawData,
  ClimbableData,
  FishData,
  FloatPlatformData,
  LevelData,
  LevelPhysicsOverrides,
  LightingPreset,
  PlatformData,
  Point2D,
  RailData,
  SecretStashData,
  SpiderData,
  SpikeBlockData,
  WonderBudData,
  WonderCoinData,
} from '../level/types';
import { isTerracePlatform } from '../physics/physicsWorld';
import {
  ARCHITECTURAL_PREFABS,
  ENGINE_PHYSICS_DEFAULTS,
  ENTITY_CATALOG,
  LIGHTING_MOOD_META,
  evalRailPositionPx,
  type EntityKind,
  type Rect2D,
} from './catalog';
import {
  EditorStore,
  getEntityBoundsPx,
  getEntityData,
  getEntityLayer,
  listEntityRefs,
  type CameraBookmark,
  type CameraBookmarkSlot,
  type EntityRef,
  type GhostPoint,
  type ValidationIssue,
} from './state';

export interface BlueprintCanvasOptions {
  onCameraChange?: (camCenterXPx: number, visibleWidthPx: number) => void;
  onPlayFromCursor?: (xPx: number, yPx: number) => void;
  onContextMenu?: (
    worldX: number,
    worldY: number,
    hitRef: EntityRef | null,
    clientX: number,
    clientY: number,
  ) => void;
  onHoverWorld?: (xPx: number, yPx: number, hitRef: EntityRef | null) => void;
  onUiClick?: () => void;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 3.2;
export const RULER_TOP_H = 20;
export const RULER_LEFT_W = 26;

export interface GhostSegmentStyle {
  tier: 'slow' | 'brisk' | 'sprint' | 'wonder';
  stroke: string;
  dot: string;
  glow: string;
}

/** Classifies a playtest ghost sample into its speed/wonder trail color tier. */
export function classifyGhostSegmentStyle(
  pt: Pick<GhostPoint, 'vx' | 'vy' | 'wonder'>,
): GhostSegmentStyle {
  if (pt.wonder) {
    return {
      tier: 'wonder',
      stroke: '#E879F9',
      dot: '#F5D0FE',
      glow: 'rgba(232, 121, 249, 0.42)',
    };
  }
  const speed = Math.hypot(Number(pt.vx) || 0, Number(pt.vy) || 0);
  if (speed < 130) {
    return {
      tier: 'slow',
      stroke: '#38BDF8',
      dot: '#BAE6FD',
      glow: 'rgba(56, 189, 248, 0.28)',
    };
  }
  if (speed <= 225) {
    return {
      tier: 'brisk',
      stroke: '#34D399',
      dot: '#A7F3D0',
      glow: 'rgba(52, 211, 153, 0.34)',
    };
  }
  return {
    tier: 'sprint',
    stroke: '#FB923C',
    dot: '#FDE68A',
    glow: 'rgba(255, 185, 56, 0.45)',
  };
}

// Exact engine jump physics constants matching src/gameplay/player.ts
const GRAVITY = 800;
const JUMP_VY = -325;
const APEX_VY_THRESHOLD = 48;
const APEX_GRAVITY_MULT = 0.88;
const FALL_GRAVITY_MULT = 1.05;
const MAX_FALL_SPEED = 560;
const ROLL_JUMP_SPEED_MULT = 1.16;
const WALL_JUMP_VX = 215;
const WALL_JUMP_VY = -310;
const WALL_JUMP_MIN_HEIGHT_PX = 66;

// Enemy & hazard motion simulation constants matching src/gameplay/entities/*.ts
const AXE_SWING_AMPLITUDE = 60;
const AXE_SWING_PERIOD = 2.0;
const AXE_SPIN_SPEED = 180;
const SAW_PATROL_SPEED = 180;
const SAW_SPIN_DEG_PER_SEC = 720;
const BIRD_WAVE_AMP = 20;
const BIRD_WAVE_FREQ = 0.015;
const FBIRD_WAVE_AMP = 15;
const FBIRD_WAVE_FREQ = 0.025;
const FISH_JUMP_VY = -430;
const FFISH_JUMP_VY = -520;
const JSPIDER_GRAVITY = 600;

const RENDER_Z_ORDER: Record<EntityKind, number> = {
  floor_gap: 1,
  rail: 2,
  platform_pillar: 3,
  platform_terrace: 4,
  bridge: 5,
  vine: 6,
  ladder: 6,
  rope: 6,
  float_platform: 7,
  bouncepad_small: 8,
  bouncepad_medium: 8,
  bouncepad_high: 8,
  checkpoint: 9,
  blue_flame: 10,
  fire_flame: 10,
  spike_row: 11,
  spike_platform: 11,
  axe_trap: 12,
  circular_saw: 13,
  spike_block: 14,
  spider: 15,
  jumping_spider: 15,
  bird: 16,
  faster_bird: 16,
  fish: 16,
  faster_fish: 16,
  coin: 17,
  star_yellow: 18,
  star_green: 18,
  star_red: 18,
  secret_stash: 19,
  wonder_bud: 20,
  wonder_coin: 21,
  wonder_flower: 22,
  wonder_seed: 22,
  player_start: 23,
  last_star: 24,
};

type HandleKind =
  | 'resize_e'
  | 'resize_w'
  | 'resize_n'
  | 'resize_s'
  | 'resize_ne'
  | 'resize_nw'
  | 'resize_se'
  | 'resize_sw'
  | 'patrol_0'
  | 'patrol_1';

interface HandleDescriptor {
  kind: HandleKind;
  x: number;
  y: number;
  cursor: string;
}

interface SmartGuideLine {
  axis: 'x' | 'y';
  coord: number;
  minSpan: number;
  maxSpan: number;
  kind: 'edge' | 'center';
}

type DragState =
  | {
      mode: 'pan';
      startClientX: number;
      startClientY: number;
      startCamX: number;
      startCamY: number;
    }
  | {
      mode: 'move';
      startWorldX: number;
      startWorldY: number;
      initialAnchor: Rect2D;
      initialGroup: Rect2D;
      lastAppliedDx: number;
      lastAppliedDy: number;
      axisLock: 'none' | 'x' | 'y';
      activeGuides: SmartGuideLine[];
      moved: boolean;
    }
  | {
      mode: 'marquee';
      startWorldX: number;
      startWorldY: number;
      curWorldX: number;
      curWorldY: number;
      additive: boolean;
      baseSelection: EntityRef[];
    }
  | {
      mode: 'handle';
      ref: EntityRef;
      handle: HandleKind;
      startWorldX: number;
      startWorldY: number;
      initialBounds: Rect2D;
      initialData: Record<string, unknown>;
      badgeText: string;
    }
  | {
      mode: 'place';
      kind: EntityKind;
      ref: EntityRef;
      lastX: number;
      lastY: number;
    }
  | {
      mode: 'paint';
      kind: EntityKind;
      lastCellKey: string;
      stampedCount: number;
    }
  | {
      mode: 'coin_arc';
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      shiftBoost: boolean;
    }
  | {
      mode: 'erase';
      erasedAny: boolean;
    };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function posMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function pingPong(val: number, lo: number, hi: number): { pos: number; dir: 1 | -1 } {
  if (hi <= lo) return { pos: lo, dir: 1 };
  const span = hi - lo;
  const cycle = span * 2;
  const m = posMod(val, cycle);
  if (m <= span) {
    return { pos: lo + m, dir: 1 };
  }
  return { pos: hi - (m - span), dir: -1 };
}

function railSegmentCount(rail: RailData | undefined | null): { count: number; closed: boolean } {
  if (!rail) return { count: 2, closed: false };
  const layout = String(rail.layout || 'HORIZ').toUpperCase();
  const wTiles = Math.max(1, Math.floor(Number(rail.w ?? 2)));
  const hTiles = Math.max(1, Math.floor(Number(rail.h ?? 2)));
  if (layout === 'RECT') {
    const rw = Math.max(2, wTiles);
    const rh = Math.max(2, hTiles);
    return { count: 2 * rw + 2 * (rh - 2), closed: true };
  }
  if (layout === 'VERT') {
    return { count: Math.max(2, hTiles), closed: false };
  }
  return { count: Math.max(2, wTiles), closed: false };
}

function evalSimRailPositionPx(
  rail: RailData | undefined | null,
  tOffset: number,
  speed: number,
  simTime: number,
): Point2D {
  if (!rail) return { x: 120, y: 120 };
  const { count, closed } = railSegmentCount(rail);
  if (count <= 1 || speed === 0 || simTime === 0) {
    return evalRailPositionPx(rail, tOffset);
  }
  if (closed) {
    const t = posMod(tOffset + speed * simTime, count);
    return evalRailPositionPx(rail, t);
  }
  const { pos } = pingPong(tOffset + speed * simTime, 0, count - 1);
  return evalRailPositionPx(rail, pos);
}

function resolveEffectivePhysics(level: LevelData): Required<LevelPhysicsOverrides> {
  const out = { ...ENGINE_PHYSICS_DEFAULTS };
  const raw = level.physics || {};
  for (const key of Object.keys(ENGINE_PHYSICS_DEFAULTS) as Array<keyof LevelPhysicsOverrides>) {
    const v = Number(raw[key]);
    if (Number.isFinite(v) && v >= 0) {
      out[key] = v;
    }
  }
  return out;
}

interface TrajectoryResult {
  points: Point2D[];
  apex: Point2D;
  landing: Point2D;
  maxRisePx: number;
  reachPx: number;
}

interface TrajectorySimOptions {
  rollCarryMinSpeed?: number;
  airFriction?: number;
}

function computeJumpTrajectory(
  startX: number,
  startY: number,
  vx: number,
  initVy: number,
  floorStopY: number,
  opts?: TrajectorySimOptions,
): TrajectoryResult {
  const dt = 1 / 60;
  let x = startX;
  let y = startY;
  let curVx = vx;
  let vy = initVy;
  let minY = startY;
  let apex: Point2D = { x: startX, y: startY };
  const points: Point2D[] = [{ x, y }];

  for (let step = 0; step < 140; step++) {
    let effG = GRAVITY;
    if (Math.abs(vy) < APEX_VY_THRESHOLD) {
      effG = GRAVITY * APEX_GRAVITY_MULT;
    } else if (vy > APEX_VY_THRESHOLD) {
      effG = GRAVITY * FALL_GRAVITY_MULT;
    }
    vy = Math.min(MAX_FALL_SPEED, vy + effG * dt);

    if (opts?.rollCarryMinSpeed !== undefined && opts.airFriction !== undefined) {
      const sign = Math.sign(curVx);
      const drag = opts.airFriction * 0.22 * dt;
      curVx = sign * Math.max(opts.rollCarryMinSpeed, Math.abs(curVx) - drag);
    }

    const prevX = x;
    const prevY = y;
    x += curVx * dt;
    y += vy * dt;

    if (y < minY) {
      minY = y;
      apex = { x, y };
    }

    if (y >= floorStopY && vy > 0 && step > 4) {
      const frac = clamp((floorStopY - prevY) / Math.max(1e-6, y - prevY), 0, 1);
      const landPt: Point2D = { x: prevX + (x - prevX) * frac, y: floorStopY };
      points.push(landPt);
      return {
        points,
        apex,
        landing: landPt,
        maxRisePx: Math.max(0, Math.round(startY - minY)),
        reachPx: Math.round(Math.abs(landPt.x - startX)),
      };
    }

    points.push({ x, y });
    if (y > GAME_H + 24) break;
  }

  const last = points[points.length - 1];
  return {
    points,
    apex,
    landing: last,
    maxRisePx: Math.max(0, Math.round(startY - minY)),
    reachPx: Math.round(Math.abs(last.x - startX)),
  };
}

function measureArcReachAtY(arc: TrajectoryResult, startY: number, targetY: number): number {
  const minY = startY - arc.maxRisePx;
  if (targetY < minY - 4) return 0;
  const clampedTarget = Math.max(minY, targetY);
  let apexIdx = 0;
  for (let i = 1; i < arc.points.length; i++) {
    if (arc.points[i].y < arc.points[apexIdx].y) apexIdx = i;
  }
  for (let i = Math.max(1, apexIdx); i < arc.points.length; i++) {
    const a = arc.points[i - 1];
    const b = arc.points[i];
    if (a.y <= clampedTarget && b.y >= clampedTarget) {
      const frac = clamp((clampedTarget - a.y) / Math.max(1e-6, b.y - a.y), 0, 1);
      return Math.abs(a.x + (b.x - a.x) * frac - arc.points[0].x);
    }
  }
  return 0;
}

type GapReachTier = 'emerald' | 'amber' | 'rose';

function evaluateGapClearance(
  phys: Required<LevelPhysicsOverrides>,
  gapPx: number,
  yA: number,
  yB: number,
): { tier: GapReachTier; sprintReach: number; rollReach: number } {
  const lowerY = Math.max(yA, yB);
  const higherY = Math.min(yA, yB);
  const sprintArc = computeJumpTrajectory(0, lowerY, phys.run_max_speed, JUMP_VY, GAME_H + 24);
  const rollArc = computeJumpTrajectory(
    0,
    lowerY,
    phys.run_max_speed * ROLL_JUMP_SPEED_MULT,
    JUMP_VY,
    GAME_H + 24,
    { rollCarryMinSpeed: phys.run_max_speed, airFriction: phys.air_friction },
  );
  const sprintReach = measureArcReachAtY(sprintArc, lowerY, higherY);
  const rollReach = measureArcReachAtY(rollArc, lowerY, higherY);

  if (sprintReach <= 0 && rollReach <= 0) {
    return { tier: 'rose', sprintReach: 0, rollReach: 0 };
  }
  if (gapPx <= sprintReach * 0.9) {
    return { tier: 'emerald', sprintReach, rollReach };
  }
  if (gapPx <= rollReach) {
    return { tier: 'amber', sprintReach, rollReach };
  }
  return { tier: 'rose', sprintReach, rollReach };
}

interface MergedFloorGap {
  x0: number;
  x1: number;
  indices: number[];
}

function getMergedFloorGapIntervals(gaps: number[] | undefined, worldW: number): MergedFloorGap[] {
  if (!Array.isArray(gaps) || gaps.length === 0) return [];
  const items = gaps
    .map((gx, idx) => ({ gx: Number(gx), idx }))
    .filter((item) => Number.isFinite(item.gx))
    .map((item) => ({
      x0: clamp(item.gx, 0, worldW),
      x1: clamp(item.gx + FLOOR_GAP_W, 0, worldW),
      idx: item.idx,
    }))
    .filter((item) => item.x1 > item.x0)
    .sort((a, b) => a.x0 - b.x0);

  const merged: MergedFloorGap[] = [];
  for (const item of items) {
    const prev = merged[merged.length - 1];
    if (prev && item.x0 <= prev.x1 + 1) {
      prev.x1 = Math.max(prev.x1, item.x1);
      prev.indices.push(item.idx);
    } else {
      merged.push({ x0: item.x0, x1: item.x1, indices: [item.idx] });
    }
  }
  return merged;
}

function isPlatformSurfaceKind(kind: EntityKind): boolean {
  return (
    kind === 'platform_terrace' ||
    kind === 'platform_pillar' ||
    kind === 'bridge' ||
    kind === 'float_platform'
  );
}

function mergeFloorGaps(gaps: number[] | undefined, worldW: number): Array<{ x0: number; x1: number; rawX: number }> {
  if (!Array.isArray(gaps) || gaps.length === 0) return [];
  const list = gaps
    .map((gx) => Number(gx))
    .filter((gx) => Number.isFinite(gx))
    .sort((a, b) => a - b)
    .map((gx) => ({
      x0: clamp(gx, 0, worldW),
      x1: clamp(gx + FLOOR_GAP_W, 0, worldW),
      rawX: gx,
    }))
    .filter((g) => g.x1 > g.x0);
  return list;
}

function resolveSpiderGroundY(x: number, level: LevelData): number {
  const startCenter = x + 32;
  for (const p of level.platforms || []) {
    if (!isTerracePlatform(p)) continue;
    const px = Number(p.x ?? 0);
    const pw = Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE;
    if (startCenter >= px && startCenter <= px + pw) {
      return platformTopY(Math.max(1, Number(p.tile_height ?? 1)));
    }
  }
  return FLOOR_Y;
}

function getSelectionBoundingBox(level: LevelData, refs: EntityRef[]): Rect2D | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxR = -Infinity;
  let maxB = -Infinity;
  for (const ref of refs) {
    const b = getEntityBoundsPx(level, ref);
    if (!b) continue;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxR) maxR = b.x + b.w;
    if (b.y + b.h > maxB) maxB = b.y + b.h;
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxR - minX, h: maxB - minY };
}

function rectsOverlap(a: Rect2D, b: Rect2D): boolean {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawStarPolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  points = 5,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const ang = -Math.PI * 0.5 + (i * Math.PI) / points;
    const rad = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(ang) * rad;
    const py = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function sameRef(a: EntityRef | null | undefined, b: EntityRef | null | undefined): boolean {
  return Boolean(a && b && a.kind === b.kind && a.index === b.index);
}

function getResizeHandlesForEntity(level: LevelData, ref: EntityRef): HandleDescriptor[] {
  const spec = ENTITY_CATALOG[ref.kind];
  if (!spec || !spec.resizeMode || spec.resizeMode === 'none') return [];
  const data = getEntityData(level, ref) as Record<string, unknown> | null;
  const b = getEntityBoundsPx(level, ref);
  if (!data || !b) return [];

  if (spec.resizeMode === 'platform') {
    return [
      { kind: 'resize_w', x: b.x, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
      { kind: 'resize_e', x: b.x + b.w, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
      { kind: 'resize_n', x: b.x + b.w * 0.5, y: b.y, cursor: 'ns-resize' },
      { kind: 'resize_nw', x: b.x, y: b.y, cursor: 'nwse-resize' },
      { kind: 'resize_ne', x: b.x + b.w, y: b.y, cursor: 'nesw-resize' },
    ];
  }

  if (spec.resizeMode === 'brick_count') {
    return [
      { kind: 'resize_w', x: b.x, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
      { kind: 'resize_e', x: b.x + b.w, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
    ];
  }

  if (spec.resizeMode === 'tile_count') {
    if (ref.kind === 'vine' || ref.kind === 'ladder' || ref.kind === 'rope') {
      return [
        { kind: 'resize_n', x: b.x + b.w * 0.5, y: b.y, cursor: 'ns-resize' },
        { kind: 'resize_s', x: b.x + b.w * 0.5, y: b.y + b.h, cursor: 'ns-resize' },
      ];
    }
    if (ref.kind === 'float_platform' && String(data.mode || '').toUpperCase() === 'RAIL') {
      return [{ kind: 'resize_e', x: b.x + b.w, y: b.y + b.h * 0.5, cursor: 'ew-resize' }];
    }
    return [
      { kind: 'resize_w', x: b.x, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
      { kind: 'resize_e', x: b.x + b.w, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
    ];
  }

  if (spec.resizeMode === 'rail') {
    const layout = String(data.layout || 'HORIZ').toUpperCase();
    if (layout === 'HORIZ') {
      return [
        { kind: 'resize_w', x: b.x, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
        { kind: 'resize_e', x: b.x + b.w, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
      ];
    }
    if (layout === 'VERT') {
      return [
        { kind: 'resize_n', x: b.x + b.w * 0.5, y: b.y, cursor: 'ns-resize' },
        { kind: 'resize_s', x: b.x + b.w * 0.5, y: b.y + b.h, cursor: 'ns-resize' },
      ];
    }
    return [
      { kind: 'resize_w', x: b.x, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
      { kind: 'resize_e', x: b.x + b.w, y: b.y + b.h * 0.5, cursor: 'ew-resize' },
      { kind: 'resize_n', x: b.x + b.w * 0.5, y: b.y, cursor: 'ns-resize' },
      { kind: 'resize_s', x: b.x + b.w * 0.5, y: b.y + b.h, cursor: 'ns-resize' },
      { kind: 'resize_nw', x: b.x, y: b.y, cursor: 'nwse-resize' },
      { kind: 'resize_ne', x: b.x + b.w, y: b.y, cursor: 'nesw-resize' },
      { kind: 'resize_sw', x: b.x, y: b.y + b.h, cursor: 'nesw-resize' },
      { kind: 'resize_se', x: b.x + b.w, y: b.y + b.h, cursor: 'nwse-resize' },
    ];
  }

  return [];
}

function getPatrolHandlesForEntity(level: LevelData, ref: EntityRef): HandleDescriptor[] {
  const spec = ENTITY_CATALOG[ref.kind];
  if (!spec?.hasPatrol) return [];
  const raw = getEntityData(level, ref) as Partial<SpiderData & BirdData & FishData & CircularSawData> | null;
  const b = getEntityBoundsPx(level, ref);
  if (!raw || !b) return [];

  const p0 = Number(raw.patrol_x0 ?? b.x);
  const p1 = Number(raw.patrol_x1 ?? b.x + b.w);

  if (ref.kind === 'circular_saw') {
    const midY = b.y + b.h * 0.5;
    return [
      { kind: 'patrol_0', x: p0, y: midY, cursor: 'ew-resize' },
      { kind: 'patrol_1', x: p1 + 32, y: midY, cursor: 'ew-resize' },
    ];
  }
  if (ref.kind === 'fish' || ref.kind === 'faster_fish') {
    const midY = fishSwimY();
    return [
      { kind: 'patrol_0', x: p0 - 10, y: midY, cursor: 'ew-resize' },
      { kind: 'patrol_1', x: p1 + 10, y: midY, cursor: 'ew-resize' },
    ];
  }
  const midY = ref.kind === 'bird' || ref.kind === 'faster_bird' ? Number(raw.base_y ?? b.y) + 7 : b.y + b.h * 0.5;
  return [
    { kind: 'patrol_0', x: p0, y: midY, cursor: 'ew-resize' },
    { kind: 'patrol_1', x: p1, y: midY, cursor: 'ew-resize' },
  ];
}

export class BlueprintCanvas {
  private readonly container: HTMLElement;
  private readonly store: EditorStore;
  private readonly opts: BlueprintCanvasOptions;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private thumbCanvas: HTMLCanvasElement | null = null;

  private _cssW = 960;
  private _cssH = 540;
  private _dpr = 1;
  private _camX = 280;
  private _camY = GAME_H * 0.5;
  private _zoom = 1.35;
  private _hasInitialLayout = false;

  private _motionSimEnabled = false;
  private _simTime = 0;
  private _lastFrameTs = 0;
  private _rafId: number | null = null;
  private _dirty = true;
  private _disposed = false;

  private _spaceDown = false;
  private _rulersVisible = true;
  private _hoverWorld: Point2D | null = null;
  private _hoverRef: EntityRef | null = null;
  private _hoverHandle: HandleDescriptor | null = null;
  private _hoverInRuler = false;
  private _hoverBookmarkSlot: CameraBookmarkSlot | null = null;
  private _bookmarkPipRects: Array<{ slot: CameraBookmarkSlot; x: number; y: number; w: number; h: number }> = [];
  private _drag: DragState | null = null;
  private _coinArcHeight = 58;
  private _activeTouchPointers = new Map<number, { clientX: number; clientY: number }>();
  private _pinchPrevDist = 0;
  private _pinchPrevMid: { x: number; y: number } | null = null;

  private _resizeObserver: ResizeObserver | null = null;
  private _unsubscribeStore: () => void;

  constructor(container: HTMLElement, store: EditorStore, opts: BlueprintCanvasOptions = {}) {
    this.container = container;
    this.store = store;
    this.opts = opts;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'smw-blueprint-canvas';
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.touchAction = 'none';
    this.canvas.style.overscrollBehavior = 'none';
    this.canvas.style.outline = 'none';
    this.canvas.tabIndex = 0;

    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this._syncSize(true);
    this._setupListeners();
    this._unsubscribeStore = this.store.subscribe(() => {
      this._dirty = true;
      this._scheduleFrame();
    });

    this._requestRender();
  }

  // -------------------------------------------------------------------------
  // Public Viewport, Zoom, Sim & Export API
  // -------------------------------------------------------------------------

  panToX(xPx: number): void {
    const worldW = worldWidthPx(this.store.level);
    this._camX = clamp(Number.isFinite(xPx) ? xPx : 0, -120, worldW + 120);
    this._emitCameraChange();
    this._requestRender();
  }

  focusEntity(ref: EntityRef): void {
    const b = getEntityBoundsPx(this.store.level, ref);
    if (!b) return;
    this._camX = b.x + b.w * 0.5;
    this._camY = clamp(b.y + b.h * 0.5, 40, GAME_H - 16);
    if (this._zoom < 0.85) {
      this._zoom = 1.25;
    }
    this._clampCamera();
    this._emitCameraChange();
    this._requestRender();
  }

  fitCourse(): void {
    const margins = this.getRulerMargins();
    const worldW = Math.max(GAME_W, worldWidthPx(this.store.level));
    const padW = Math.max(160, this._cssW - margins.left - 48);
    const padH = Math.max(120, this._cssH - margins.top - 48);
    const z = Math.min(padW / worldW, padH / (GAME_H + 64));
    this._zoom = clamp(z, MIN_ZOOM, MAX_ZOOM);
    this._camX = worldW * 0.5;
    this._camY = GAME_H * 0.5;
    this._emitCameraChange();
    this._requestRender();
  }

  setRulersVisible(visible: boolean): void {
    const next = Boolean(visible);
    if (this._rulersVisible === next) return;
    this._rulersVisible = next;
    if (!next) {
      this._hoverInRuler = false;
      this._hoverBookmarkSlot = null;
      this._bookmarkPipRects = [];
    }
    this._emitCameraChange();
    this._requestRender();
  }

  isRulersVisible(): boolean {
    return this._rulersVisible;
  }

  getRulerMargins(): { left: number; top: number } {
    return this._rulersVisible ? { left: RULER_LEFT_W, top: RULER_TOP_H } : { left: 0, top: 0 };
  }

  setCameraBookmarkFromCurrent(slot: CameraBookmarkSlot, label?: string): CameraBookmark | null {
    const screens = screenCount(this.store.level);
    const screenIdx = clamp(Math.floor(Math.max(0, this._camX) / GAME_W) + 1, 1, screens);
    const defaultLabel = `S${screenIdx} · ${Math.round(this._camX)}px`;
    const bm = this.store.setCameraBookmark(slot, {
      xPx: Math.round(this._camX),
      yPx: Math.round(this._camY),
      zoom: Number(this._zoom.toFixed(3)),
      label: typeof label === 'string' && label.trim() ? label.trim() : defaultLabel,
    });
    this._requestRender();
    return bm;
  }

  jumpToCameraBookmark(slot: CameraBookmarkSlot): boolean {
    const bm = this.store.getCameraBookmark(slot);
    if (!bm) return false;
    this.setZoom(bm.zoom);
    this._camY = clamp(Number.isFinite(bm.yPx) ? bm.yPx : GAME_H * 0.5, -120, GAME_H + 140);
    this.panToX(bm.xPx);
    return true;
  }

  setZoom(z: number): void {
    const next = clamp(Number.isFinite(z) ? z : 1, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(next - this._zoom) < 1e-4) return;
    this._zoom = next;
    this._clampCamera();
    this._emitCameraChange();
    this._requestRender();
  }

  getZoom(): number {
    return this._zoom;
  }

  getTouchGestureState(): {
    activeTouchCount: number;
    isPinching: boolean;
    zoom: number;
    camX: number;
    camY: number;
  } {
    return {
      activeTouchCount: this._activeTouchPointers.size,
      isPinching: this._activeTouchPointers.size >= 2 && this._pinchPrevMid !== null,
      zoom: this._zoom,
      camX: this._camX,
      camY: this._camY,
    };
  }

  getViewportRange(): { centerX: number; visibleW: number } {
    const margins = this.getRulerMargins();
    const w = Math.max(1, this._cssW - margins.left);
    return {
      centerX: this._camX,
      visibleW: w / this._zoom,
    };
  }

  setMotionSimEnabled(v: boolean): void {
    const next = Boolean(v);
    if (this._motionSimEnabled === next) return;
    this._motionSimEnabled = next;
    this._lastFrameTs = 0;
    this._requestRender();
  }

  isMotionSimEnabled(): boolean {
    return this._motionSimEnabled;
  }

  screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || this._cssW || 800;
    const h = rect.height || this._cssH || 500;
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    return {
      x: (localX - w * 0.5) / this._zoom + this._camX,
      y: (localY - h * 0.5) / this._zoom + this._camY,
    };
  }

  renderThumbnailDataUrl(width = 320, height = 160): string {
    const w = Math.max(32, Math.round(width));
    const h = Math.max(32, Math.round(height));
    try {
      if (!this.thumbCanvas) {
        this.thumbCanvas = document.createElement('canvas');
      }
      this.thumbCanvas.width = w;
      this.thumbCanvas.height = h;
      const tCtx = this.thumbCanvas.getContext('2d');
      if (!tCtx) return '';

      const level = this.store.level;
      const worldW = Math.max(GAME_W, worldWidthPx(level));
      const frameSpanW = Math.min(worldW, 1080);
      const scale = Math.min(w / frameSpanW, h / (GAME_H + 16));
      const camX = Math.min(worldW * 0.5, (w / scale) * 0.5);
      const camY = GAME_H * 0.5 + 4;

      this._renderScene(tCtx, w, h, 1, camX, camY, scale, 0, true);
      return this.thumbCanvas.toDataURL('image/png');
    } catch {
      return '';
    }
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._unsubscribeStore();
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this._teardownListeners();
    this._resetTouchGestures();
    this._drag = null;
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }

  // -------------------------------------------------------------------------
  // Sizing & Event Wiring
  // -------------------------------------------------------------------------

  private _syncSize(initial = false): void {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(0, Math.round(rect.width || this.container.clientWidth || 0));
    const h = Math.max(0, Math.round(rect.height || this.container.clientHeight || 0));
    if (w <= 0 || h <= 0) {
      if (initial) {
        this._cssW = 960;
        this._cssH = 540;
      }
      return;
    }
    const dpr = typeof window !== 'undefined' ? clamp(window.devicePixelRatio || 1, 1, 3) : 1;
    const changed = w !== this._cssW || h !== this._cssH || dpr !== this._dpr;
    this._cssW = w;
    this._cssH = h;
    this._dpr = dpr;

    if (changed || initial) {
      this.canvas.width = Math.max(1, Math.round(w * dpr));
      this.canvas.height = Math.max(1, Math.round(h * dpr));
    }

    if (!this._hasInitialLayout && w > 0 && h > 0) {
      this._hasInitialLayout = true;
      const margins = this.getRulerMargins();
      this._zoom = clamp((h - margins.top) / 370, 0.75, 2.0);
      const visW = Math.max(1, w - margins.left) / this._zoom;
      const worldW = worldWidthPx(this.store.level);
      this._camX = Math.min(worldW * 0.5, Math.max(180, visW * 0.5 - 24));
      this._camY = GAME_H * 0.5;
    }

    this._emitCameraChange();
    this._requestRender();
  }

  private _clampCamera(): void {
    const worldW = worldWidthPx(this.store.level);
    this._camX = clamp(this._camX, -140, worldW + 140);
    this._camY = clamp(this._camY, -120, GAME_H + 140);
  }

  private _emitCameraChange(): void {
    const { centerX, visibleW } = this.getViewportRange();
    this.opts.onCameraChange?.(centerX, visibleW);
  }

  private _onPointerDownBound = (e: PointerEvent) => this._handlePointerDown(e);
  private _onPointerMoveBound = (e: PointerEvent) => this._handlePointerMove(e);
  private _onPointerUpBound = (e: PointerEvent) => this._handlePointerUp(e);
  private _onPointerCancelBound = (e: PointerEvent) => this._handlePointerCancel(e);
  private _onLostPointerCaptureBound = (e: PointerEvent) => this._handleLostPointerCapture(e);
  private _onPointerLeaveBound = () => this._handlePointerLeave();
  private _onTouchStartBound = (e: TouchEvent) => {
    if (e.cancelable && e.touches.length >= 2) {
      e.preventDefault();
    }
  };
  private _onTouchMoveBound = (e: TouchEvent) => {
    if (e.cancelable) {
      e.preventDefault();
    }
  };
  private _onWheelBound = (e: WheelEvent) => this._handleWheel(e);
  private _onContextMenuBound = (e: MouseEvent) => this._handleContextMenu(e);
  private _onKeyDownBound = (e: KeyboardEvent) => this._handleKeyDown(e);
  private _onKeyUpBound = (e: KeyboardEvent) => this._handleKeyUp(e);
  private _onWindowBlurBound = () => {
    this._spaceDown = false;
    this._resetTouchGestures();
    this._cancelActiveDrag();
    this._updateCursor();
  };
  private _onVisibilityBound = () => {
    if (typeof document !== 'undefined') {
      if (document.visibilityState === 'visible') {
        this._lastFrameTs = 0;
        this._requestRender();
      } else {
        this._spaceDown = false;
        this._resetTouchGestures();
        this._cancelActiveDrag();
      }
    }
  };

  private _setupListeners(): void {
    this.canvas.addEventListener('pointerdown', this._onPointerDownBound);
    this.canvas.addEventListener('pointermove', this._onPointerMoveBound);
    this.canvas.addEventListener('pointerleave', this._onPointerLeaveBound);
    this.canvas.addEventListener('lostpointercapture', this._onLostPointerCaptureBound);
    this.canvas.addEventListener('touchstart', this._onTouchStartBound, { passive: false });
    this.canvas.addEventListener('touchmove', this._onTouchMoveBound, { passive: false });
    this.canvas.addEventListener('wheel', this._onWheelBound, { passive: false });
    this.canvas.addEventListener('contextmenu', this._onContextMenuBound);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerup', this._onPointerUpBound);
      window.addEventListener('pointercancel', this._onPointerCancelBound);
      window.addEventListener('blur', this._onWindowBlurBound);
      window.addEventListener('keydown', this._onKeyDownBound);
      window.addEventListener('keyup', this._onKeyUpBound);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityBound);
    }

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this._syncSize(false));
      this._resizeObserver.observe(this.container);
    }
  }

  private _teardownListeners(): void {
    this.canvas.removeEventListener('pointerdown', this._onPointerDownBound);
    this.canvas.removeEventListener('pointermove', this._onPointerMoveBound);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeaveBound);
    this.canvas.removeEventListener('lostpointercapture', this._onLostPointerCaptureBound);
    this.canvas.removeEventListener('touchstart', this._onTouchStartBound);
    this.canvas.removeEventListener('touchmove', this._onTouchMoveBound);
    this.canvas.removeEventListener('wheel', this._onWheelBound);
    this.canvas.removeEventListener('contextmenu', this._onContextMenuBound);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerup', this._onPointerUpBound);
      window.removeEventListener('pointercancel', this._onPointerCancelBound);
      window.removeEventListener('blur', this._onWindowBlurBound);
      window.removeEventListener('keydown', this._onKeyDownBound);
      window.removeEventListener('keyup', this._onKeyUpBound);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityBound);
    }
  }

  private _isEditableTarget(target: EventTarget | null): boolean {
    if (!target || typeof (target as HTMLElement).tagName !== 'string') return false;
    const tag = (target as HTMLElement).tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target as HTMLElement).isContentEditable;
  }

  private _handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Space' && !this._isEditableTarget(e.target)) {
      if (!this._spaceDown) {
        this._spaceDown = true;
        this._updateCursor();
      }
      if (typeof document !== 'undefined' && document.activeElement === this.canvas) {
        e.preventDefault();
      }
    }
  }

  private _handleKeyUp(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      this._spaceDown = false;
      this._updateCursor();
    }
  }

  private _snapCoord(v: number, disableSnap: boolean): number {
    if (disableSnap || !this.store.snapToGrid || this.store.gridSizePx <= 0) {
      return Math.round(v);
    }
    return Math.round(v / this.store.gridSizePx) * this.store.gridSizePx;
  }

  // -------------------------------------------------------------------------
  // Hit Testing & Cursor Feedback
  // -------------------------------------------------------------------------

  private _hitTestEntities(
    worldX: number,
    worldY: number,
    includeLocked = false,
    isTouch = false,
  ): EntityRef | null {
    const level = this.store.level;
    const refs = listEntityRefs(level);
    const pad = isTouch ? clamp(10 / this._zoom, 4, 18) : clamp(5 / this._zoom, 2, 12);

    // Highest priority first (reverse Z order)
    refs.sort((a, b) => (RENDER_Z_ORDER[b.kind] ?? 10) - (RENDER_Z_ORDER[a.kind] ?? 10));

    for (const ref of refs) {
      const layer = getEntityLayer(ref.kind);
      if (this.store.layerVisible[layer] === false) continue;
      if (!includeLocked && this.store.layerLocked[layer]) continue;

      const b = getEntityBoundsPx(level, ref);
      if (!b) continue;
      const smallBonus = b.w <= 28 || b.h <= 28 ? pad : Math.min(pad, isTouch ? 8 : 4);
      if (
        worldX >= b.x - smallBonus &&
        worldX <= b.x + b.w + smallBonus &&
        worldY >= b.y - smallBonus &&
        worldY <= b.y + b.h + smallBonus
      ) {
        return ref;
      }
    }
    return null;
  }

  private _hitTestActiveHandles(worldX: number, worldY: number, isTouch = false): HandleDescriptor | null {
    if (this.store.tool !== 'select' || this.store.selection.length !== 1) return null;
    const ref = this.store.selection[0];
    if (this.store.layerLocked[getEntityLayer(ref.kind)]) return null;
    if (this.store.layerVisible[getEntityLayer(ref.kind)] === false) return null;

    const r = isTouch ? Math.max(10, 14 / this._zoom) : Math.max(6, 9 / this._zoom);
    const handles = [
      ...getResizeHandlesForEntity(this.store.level, ref),
      ...getPatrolHandlesForEntity(this.store.level, ref),
    ];
    for (const h of handles) {
      if (Math.abs(worldX - h.x) <= r && Math.abs(worldY - h.y) <= r) {
        return h;
      }
    }
    return null;
  }

  private _getLocalPoint(clientX: number, clientY: number): Point2D {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  private _isInRulerArea(localX: number, localY: number): boolean {
    if (!this._rulersVisible) return false;
    return localX < RULER_LEFT_W || localY < RULER_TOP_H;
  }

  private _hitTestBookmarkPip(localX: number, localY: number): CameraBookmarkSlot | null {
    if (!this._rulersVisible) return null;
    for (const pip of this._bookmarkPipRects) {
      if (
        localX >= pip.x - 2 &&
        localX <= pip.x + pip.w + 2 &&
        localY >= pip.y - 2 &&
        localY <= pip.y + pip.h + 2
      ) {
        return pip.slot;
      }
    }
    return null;
  }

  private _updateCursor(): void {
    if (this._drag?.mode === 'pan') {
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (this._spaceDown || this.store.tool === 'pan') {
      this.canvas.style.cursor = 'grab';
      return;
    }
    if (this._hoverInRuler) {
      this.canvas.style.cursor = this._hoverBookmarkSlot !== null ? 'pointer' : 'default';
      return;
    }
    if (this._drag?.mode === 'handle') {
      const h = this._drag.handle;
      if (h === 'resize_n' || h === 'resize_s') this.canvas.style.cursor = 'ns-resize';
      else if (h === 'resize_nw' || h === 'resize_se') this.canvas.style.cursor = 'nwse-resize';
      else if (h === 'resize_ne' || h === 'resize_sw') this.canvas.style.cursor = 'nesw-resize';
      else this.canvas.style.cursor = 'ew-resize';
      return;
    }
    if (this._hoverHandle) {
      this.canvas.style.cursor = this._hoverHandle.cursor;
      return;
    }
    const tool = this.store.tool;
    if (tool === 'place' || tool === 'paint' || tool === 'coin_arc' || tool === 'prefab' || tool === 'play_cursor') {
      this.canvas.style.cursor = 'crosshair';
    } else if (tool === 'erase') {
      this.canvas.style.cursor = 'not-allowed';
    } else if (this._hoverRef) {
      this.canvas.style.cursor = 'pointer';
    } else {
      this.canvas.style.cursor = 'default';
    }
  }

  // -------------------------------------------------------------------------
  // Pointer, Touch & Wheel Interactions
  // -------------------------------------------------------------------------

  private _resetTouchGestures(): void {
    this._activeTouchPointers.clear();
    this._pinchPrevDist = 0;
    this._pinchPrevMid = null;
  }

  private _seedPinchBaseline(): void {
    if (this._activeTouchPointers.size < 2) {
      this._pinchPrevDist = 0;
      this._pinchPrevMid = null;
      return;
    }
    const pts = Array.from(this._activeTouchPointers.values());
    this._pinchPrevDist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY);
    this._pinchPrevMid = {
      x: (pts[0].clientX + pts[1].clientX) * 0.5,
      y: (pts[0].clientY + pts[1].clientY) * 0.5,
    };
  }

  private _releaseTouchPointer(pointerId: number): void {
    this._activeTouchPointers.delete(pointerId);
    if (typeof this.canvas.hasPointerCapture === 'function' && typeof this.canvas.releasePointerCapture === 'function') {
      try {
        if (this.canvas.hasPointerCapture(pointerId)) {
          this.canvas.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore synthetic releasePointerCapture errors
      }
    }
    if (this._activeTouchPointers.size >= 2) {
      this._seedPinchBaseline();
    } else {
      this._pinchPrevDist = 0;
      this._pinchPrevMid = null;
    }
  }

  private _handlePointerDown(e: PointerEvent): void {
    if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    this.opts.onUiClick?.();
    if (typeof this.canvas.setPointerCapture === 'function') {
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer capture error
      }
    }

    const isTouch = e.pointerType === 'touch';
    if (isTouch) {
      this._activeTouchPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
      if (this._activeTouchPointers.size >= 2) {
        e.preventDefault?.();
        this._cancelActiveDrag();
        this._seedPinchBaseline();
        return;
      }
    }

    // Middle mouse, Space+click, or Pan tool -> smooth viewport pan
    if (e.button === 1 || (e.button === 0 && (this._spaceDown || this.store.tool === 'pan'))) {
      e.preventDefault?.();
      this._drag = {
        mode: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCamX: this._camX,
        startCamY: this._camY,
      };
      this._updateCursor();
      this._requestRender();
      return;
    }

    if (e.button !== 0) return;

    const local = this._getLocalPoint(e.clientX, e.clientY);
    if (this._isInRulerArea(local.x, local.y)) {
      const pipSlot = this._hitTestBookmarkPip(local.x, local.y);
      if (pipSlot !== null) {
        this.jumpToCameraBookmark(pipSlot);
      }
      return;
    }

    const world = this.screenToWorld(e.clientX, e.clientY);
    this._hoverWorld = world;
    this._hoverInRuler = false;
    this._hoverBookmarkSlot = null;
    const tool = this.store.tool;

    if (tool === 'play_cursor') {
      this.opts.onPlayFromCursor?.(Math.round(world.x), clamp(Math.round(world.y), 24, FLOOR_Y));
      return;
    }

    if (tool === 'prefab') {
      const effY = Math.abs(world.y - FLOOR_Y) <= 32 ? FLOOR_Y : this._snapCoord(world.y, e.altKey);
      const effX = this._snapCoord(world.x, e.altKey);
      this.store.stampPrefab(this.store.activePrefabId, effX, effY);
      this._requestRender();
      return;
    }

    if (tool === 'place') {
      const kind = this.store.activeBrushKind;
      this.store.beginTransaction();
      const ref = this.store.addEntity(kind, world.x, world.y, undefined, {
        snapOverride: !e.altKey,
        selectNew: true,
      });
      this._drag = {
        mode: 'place',
        kind,
        ref,
        lastX: this._snapCoord(world.x, e.altKey),
        lastY: this._snapCoord(world.y, e.altKey),
      };
      this._requestRender();
      return;
    }

    if (tool === 'paint') {
      const kind = this.store.activeBrushKind;
      this.store.beginTransaction();
      const stamped = this._tryPaintAt(kind, world.x, world.y, e.altKey);
      this._drag = {
        mode: 'paint',
        kind,
        lastCellKey: stamped.cellKey,
        stampedCount: stamped.added ? 1 : 0,
      };
      this._requestRender();
      return;
    }

    if (tool === 'coin_arc') {
      const sx = this._snapCoord(world.x, e.altKey);
      const sy = clamp(this._snapCoord(world.y, e.altKey), 20, FLOOR_Y - 12);
      this._drag = {
        mode: 'coin_arc',
        x0: sx,
        y0: sy,
        x1: sx,
        y1: sy,
        shiftBoost: e.shiftKey,
      };
      this._requestRender();
      return;
    }

    if (tool === 'erase') {
      this.store.beginTransaction();
      const hit = this._hitTestEntities(world.x, world.y, false, isTouch);
      let erasedAny = false;
      if (hit && hit.kind !== 'player_start') {
        this.store.setSelection([hit]);
        erasedAny = this.store.deleteSelection() > 0;
      }
      this._drag = { mode: 'erase', erasedAny };
      this._hoverRef = null;
      this._requestRender();
      return;
    }

    // tool === 'select'
    const handleHit = this._hitTestActiveHandles(world.x, world.y, isTouch);
    if (handleHit && this.store.selection.length === 1) {
      const ref = this.store.selection[0];
      const b = getEntityBoundsPx(this.store.level, ref);
      const data = getEntityData(this.store.level, ref);
      if (b && data && typeof data === 'object') {
        this.store.beginTransaction();
        this._drag = {
          mode: 'handle',
          ref,
          handle: handleHit.kind,
          startWorldX: world.x,
          startWorldY: world.y,
          initialBounds: { ...b },
          initialData: structuredClone(data as Record<string, unknown>),
          badgeText: '',
        };
        this._updateCursor();
        this._requestRender();
        return;
      }
    }

    const hit = this._hitTestEntities(world.x, world.y, false, isTouch);
    if (hit) {
      if (e.shiftKey) {
        this.store.toggleSelection(hit);
      } else if (!this.store.selection.some((s) => sameRef(s, hit))) {
        this.store.setSelection([hit]);
      }

      if (this.store.selection.length > 0) {
        const anchor = getEntityBoundsPx(this.store.level, this.store.selection[0]);
        const group = getSelectionBoundingBox(this.store.level, this.store.selection);
        if (anchor && group) {
          this.store.beginTransaction();
          this._drag = {
            mode: 'move',
            startWorldX: world.x,
            startWorldY: world.y,
            initialAnchor: { ...anchor },
            initialGroup: { ...group },
            lastAppliedDx: 0,
            lastAppliedDy: 0,
            axisLock: 'none',
            activeGuides: [],
            moved: false,
          };
          this._requestRender();
          return;
        }
      }
    } else {
      if (!e.shiftKey) {
        this.store.clearSelection();
      }
      this._drag = {
        mode: 'marquee',
        startWorldX: world.x,
        startWorldY: world.y,
        curWorldX: world.x,
        curWorldY: world.y,
        additive: e.shiftKey,
        baseSelection: [...this.store.selection],
      };
      this._requestRender();
    }
  }

  private _handlePointerMove(e: PointerEvent): void {
    if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
    if ((e.pointerType === 'touch' || this._activeTouchPointers.has(e.pointerId)) && this._activeTouchPointers.has(e.pointerId)) {
      this._activeTouchPointers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
      if (this._activeTouchPointers.size >= 2) {
        e.preventDefault?.();
        const pts = Array.from(this._activeTouchPointers.values());
        const mid = {
          x: (pts[0].clientX + pts[1].clientX) * 0.5,
          y: (pts[0].clientY + pts[1].clientY) * 0.5,
        };
        const dist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY);
        if (!this._pinchPrevMid) {
          this._pinchPrevDist = dist;
          this._pinchPrevMid = mid;
          return;
        }

        const panDx = (mid.x - this._pinchPrevMid.x) / this._zoom;
        const panDy = (mid.y - this._pinchPrevMid.y) / this._zoom;
        this._camX -= panDx;
        this._camY -= panDy;

        let zoomed = false;
        if (this._pinchPrevDist > 10 && dist > 10) {
          const factor = clamp(dist / this._pinchPrevDist, 0.5, 2.0);
          zoomed = this._zoomAtClientPoint(this._zoom * factor, mid.x, mid.y);
        }
        if (!zoomed) {
          this._clampCamera();
          this._emitCameraChange();
          this._requestRender();
        }

        this._pinchPrevDist = dist;
        this._pinchPrevMid = mid;
        return;
      }
    }

    const world = this.screenToWorld(e.clientX, e.clientY);
    this._hoverWorld = world;

    if (this._drag) {
      this._updateActiveDrag(e, world);
      return;
    }

    const local = this._getLocalPoint(e.clientX, e.clientY);
    if (this._isInRulerArea(local.x, local.y)) {
      this._hoverInRuler = true;
      this._hoverBookmarkSlot = this._hitTestBookmarkPip(local.x, local.y);
      this._hoverHandle = null;
      this._hoverRef = null;
      this._updateCursor();
      this._requestRender();
      return;
    }
    this._hoverInRuler = false;
    this._hoverBookmarkSlot = null;

    const handle = this._hitTestActiveHandles(world.x, world.y);
    const hit = handle ? null : this._hitTestEntities(world.x, world.y, false);
    this._hoverHandle = handle;
    this._hoverRef = hit;

    this.opts.onHoverWorld?.(Math.round(world.x), Math.round(world.y), hit);

    this._updateCursor();
    this._requestRender();
  }

  private _updateActiveDrag(e: PointerEvent, world: Point2D): void {
    const drag = this._drag;
    if (!drag) return;

    if (drag.mode === 'pan') {
      const dx = (e.clientX - drag.startClientX) / this._zoom;
      const dy = (e.clientY - drag.startClientY) / this._zoom;
      this._camX = drag.startCamX - dx;
      this._camY = drag.startCamY - dy;
      this._clampCamera();
      this._emitCameraChange();
      this._requestRender();
      return;
    }

    if (drag.mode === 'move') {
      let rawDx = world.x - drag.startWorldX;
      let rawDy = world.y - drag.startWorldY;

      if (e.shiftKey) {
        if (Math.hypot(rawDx, rawDy) > 4) {
          drag.axisLock = Math.abs(rawDx) >= Math.abs(rawDy) ? 'x' : 'y';
        }
        if (drag.axisLock === 'x') rawDy = 0;
        else if (drag.axisLock === 'y') rawDx = 0;
      } else {
        drag.axisLock = 'none';
      }

      const disableSnap = e.altKey;
      const unsnappedAnchorX = drag.initialAnchor.x + rawDx;
      const unsnappedAnchorY = drag.initialAnchor.y + rawDy;
      let targetAnchorX = Math.round(unsnappedAnchorX);
      let targetAnchorY = Math.round(unsnappedAnchorY);
      let gridDistX = Infinity;
      let gridDistY = Infinity;

      if (!disableSnap && this.store.snapToGrid && this.store.gridSizePx > 0) {
        const g = this.store.gridSizePx;
        targetAnchorX = Math.round(unsnappedAnchorX / g) * g;
        targetAnchorY = Math.round(unsnappedAnchorY / g) * g;
        gridDistX = Math.abs(unsnappedAnchorX - targetAnchorX);
        gridDistY = Math.abs(unsnappedAnchorY - targetAnchorY);
      }

      const offsetAnchorToGroupX = drag.initialGroup.x - drag.initialAnchor.x;
      const offsetAnchorToGroupY = drag.initialGroup.y - drag.initialAnchor.y;
      const rawGroup: Rect2D = {
        x: unsnappedAnchorX + offsetAnchorToGroupX,
        y: unsnappedAnchorY + offsetAnchorToGroupY,
        w: drag.initialGroup.w,
        h: drag.initialGroup.h,
      };
      const gridGroup: Rect2D = {
        x: targetAnchorX + offsetAnchorToGroupX,
        y: targetAnchorY + offsetAnchorToGroupY,
        w: drag.initialGroup.w,
        h: drag.initialGroup.h,
      };

      drag.activeGuides = [];
      if (!disableSnap && this.store.smartGuides) {
        const guideSnap = this._computeSmartGuides(rawGroup, gridGroup, drag.axisLock, gridDistX, gridDistY);
        if (guideSnap.snapX !== null && drag.axisLock !== 'y') {
          targetAnchorX = Math.round(guideSnap.snapX - offsetAnchorToGroupX);
        }
        if (guideSnap.snapY !== null && drag.axisLock !== 'x') {
          targetAnchorY = Math.round(guideSnap.snapY - offsetAnchorToGroupY);
        }
        drag.activeGuides = guideSnap.guides;
      }

      const totalDx = Math.round(targetAnchorX - drag.initialAnchor.x);
      const totalDy = Math.round(targetAnchorY - drag.initialAnchor.y);
      const stepDx = totalDx - drag.lastAppliedDx;
      const stepDy = totalDy - drag.lastAppliedDy;

      if (stepDx !== 0 || stepDy !== 0) {
        this.store.moveSelection(stepDx, stepDy, false);
        drag.lastAppliedDx = totalDx;
        drag.lastAppliedDy = totalDy;
        drag.moved = true;
      }

      this._requestRender();
      return;
    }

    if (drag.mode === 'marquee') {
      drag.curWorldX = world.x;
      drag.curWorldY = world.y;
      const box = {
        x: Math.min(drag.startWorldX, drag.curWorldX),
        y: Math.min(drag.startWorldY, drag.curWorldY),
        w: Math.abs(drag.curWorldX - drag.startWorldX),
        h: Math.abs(drag.curWorldY - drag.startWorldY),
      };
      const inside: EntityRef[] = [];
      for (const ref of listEntityRefs(this.store.level)) {
        const layer = getEntityLayer(ref.kind);
        if (this.store.layerVisible[layer] === false || this.store.layerLocked[layer]) continue;
        const b = getEntityBoundsPx(this.store.level, ref);
        if (b && rectsOverlap(box, b)) {
          inside.push(ref);
        }
      }
      if (drag.additive) {
        const combined = [...drag.baseSelection];
        for (const r of inside) {
          if (!combined.some((c) => sameRef(c, r))) combined.push(r);
        }
        this.store.setSelection(combined);
      } else {
        this.store.setSelection(inside);
      }
      this._requestRender();
      return;
    }

    if (drag.mode === 'handle') {
      this._applyHandleDrag(drag, world, e.altKey);
      this._requestRender();
      return;
    }

    if (drag.mode === 'place') {
      const sx = this._snapCoord(world.x, e.altKey);
      const sy = this._snapCoord(world.y, e.altKey);
      const dx = sx - drag.lastX;
      const dy = sy - drag.lastY;
      if (dx !== 0 || dy !== 0) {
        this.store.moveSelection(dx, dy, false);
        drag.lastX = sx;
        drag.lastY = sy;
      }
      this._requestRender();
      return;
    }

    if (drag.mode === 'paint') {
      const res = this._tryPaintAt(drag.kind, world.x, world.y, e.altKey);
      drag.lastCellKey = res.cellKey;
      if (res.added) drag.stampedCount++;
      this._requestRender();
      return;
    }

    if (drag.mode === 'coin_arc') {
      drag.x1 = this._snapCoord(world.x, e.altKey);
      drag.y1 = clamp(this._snapCoord(world.y, e.altKey), 20, FLOOR_Y - 12);
      drag.shiftBoost = e.shiftKey;
      this._requestRender();
      return;
    }

    if (drag.mode === 'erase') {
      const hit = this._hitTestEntities(world.x, world.y, false);
      if (hit && hit.kind !== 'player_start') {
        this.store.setSelection([hit]);
        if (this.store.deleteSelection() > 0) {
          drag.erasedAny = true;
        }
      }
      this._requestRender();
    }
  }

  private _handlePointerUp(e: PointerEvent): void {
    if (e.pointerType === 'touch' || this._activeTouchPointers.has(e.pointerId)) {
      this._releaseTouchPointer(e.pointerId);
    }

    if (!this._drag) return;
    const drag = this._drag;
    this._drag = null;

    if (drag.mode === 'move') {
      this.store.commitTransaction(drag.moved ? 'Move Selection' : undefined);
    } else if (drag.mode === 'handle') {
      const lbl = ENTITY_CATALOG[drag.ref.kind]?.shortLabel ?? drag.ref.kind;
      this.store.commitTransaction(`Resize ${lbl}`);
    } else if (drag.mode === 'place') {
      const lbl = ENTITY_CATALOG[drag.kind]?.shortLabel ?? drag.kind;
      this.store.commitTransaction(`Add ${lbl}`);
    } else if (drag.mode === 'paint') {
      const lbl = ENTITY_CATALOG[drag.kind]?.shortLabel ?? drag.kind;
      this.store.commitTransaction(`Paint ${lbl}`);
    } else if (drag.mode === 'erase') {
      this.store.commitTransaction(drag.erasedAny ? 'Delete' : undefined);
    } else if (drag.mode === 'coin_arc') {
      const dist = Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0);
      if (dist >= 12) {
        const count = clamp(Math.round(dist / 26) + 1, 3, 18);
        const effArcH = drag.shiftBoost ? Math.min(180, Math.round(this._coinArcHeight * 1.45)) : this._coinArcHeight;
        this.store.stampCoinArc(drag.x0, drag.y0, drag.x1, drag.y1, count, effArcH);
      }
    }

    this._updateCursor();
    this._requestRender();
  }

  private _handlePointerCancel(e: PointerEvent): void {
    if (e.pointerType === 'touch' || this._activeTouchPointers.has(e.pointerId)) {
      this._releaseTouchPointer(e.pointerId);
    }
    this._cancelActiveDrag();
  }

  private _handleLostPointerCapture(e: PointerEvent): void {
    if (e.pointerType === 'touch' || this._activeTouchPointers.has(e.pointerId)) {
      this._releaseTouchPointer(e.pointerId);
    }
    if (this._drag) {
      this._cancelActiveDrag();
    }
  }

  private _cancelActiveDrag(): void {
    if (!this._drag) return;
    const mode = this._drag.mode;
    this._drag = null;
    if (mode === 'move' || mode === 'handle' || mode === 'place' || mode === 'paint' || mode === 'erase') {
      this.store.cancelTransaction();
    }
    this._updateCursor();
    this._requestRender();
  }

  private _handlePointerLeave(): void {
    if (!this._drag) {
      this._hoverWorld = null;
      this._hoverRef = null;
      this._hoverHandle = null;
      this._hoverInRuler = false;
      this._hoverBookmarkSlot = null;
      this._requestRender();
    }
  }

  private _handleWheel(e: WheelEvent): void {
    e.preventDefault();
    if (this._drag?.mode === 'coin_arc') {
      const step = Math.sign(e.deltaY) * -8;
      this._coinArcHeight = clamp(this._coinArcHeight + step, 8, 180);
      this._requestRender();
      return;
    }
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey && e.deltaX !== 0) {
      this._camX += e.deltaX / this._zoom;
      this._clampCamera();
      this._emitCameraChange();
      this._requestRender();
      return;
    }
    const clampedDelta = clamp(e.deltaY, -160, 160);
    const factor = Math.exp(-clampedDelta * 0.0022);
    this._zoomAtClientPoint(this._zoom * factor, e.clientX, e.clientY);
  }

  private _zoomAtClientPoint(nextZoomRaw: number, clientX: number, clientY: number): boolean {
    const nextZoom = clamp(Number.isFinite(nextZoomRaw) ? nextZoomRaw : this._zoom, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(nextZoom - this._zoom) < 1e-4) return false;
    const before = this.screenToWorld(clientX, clientY);
    this._zoom = nextZoom;
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width || this._cssW || 800;
    const h = rect.height || this._cssH || 500;
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    this._camX = before.x - (localX - w * 0.5) / this._zoom;
    this._camY = before.y - (localY - h * 0.5) / this._zoom;
    this._clampCamera();
    this._emitCameraChange();
    this._requestRender();
    return true;
  }

  private _handleContextMenu(e: MouseEvent): void {
    e.preventDefault();
    const local = this._getLocalPoint(e.clientX, e.clientY);
    if (this._isInRulerArea(local.x, local.y)) return;
    const world = this.screenToWorld(e.clientX, e.clientY);
    const hit = this._hitTestEntities(world.x, world.y, true);
    if (hit && !this.store.selection.some((s) => sameRef(s, hit))) {
      this.store.setSelection([hit]);
    }
    this.opts.onContextMenu?.(Math.round(world.x), Math.round(world.y), hit, e.clientX, e.clientY);
  }

  private _tryPaintAt(
    kind: EntityKind,
    worldX: number,
    worldY: number,
    altKey: boolean,
  ): { cellKey: string; added: boolean } {
    const step =
      kind === 'platform_terrace' || kind === 'platform_pillar'
        ? TILE_SIZE
        : Math.max(16, this.store.gridSizePx || 16);
    const sx = altKey ? Math.round(worldX) : Math.round(worldX / step) * step;
    const sy = altKey ? Math.round(worldY) : Math.round(worldY / step) * step;
    const cellKey = `${sx}:${sy}`;

    // Skip if same cell already stamped or matching entity already overlaps this exact spot
    if (this._drag?.mode === 'paint' && this._drag.lastCellKey === cellKey) {
      return { cellKey, added: false };
    }

    const level = this.store.level;
    const candidate = ENTITY_CATALOG[kind].createDefault(sx, sy, level);
    const candBounds = ENTITY_CATALOG[kind].getBoundsPx(candidate, level);
    const existingRefs = listEntityRefs(level).filter((r) => r.kind === kind);
    for (const ref of existingRefs) {
      const eb = getEntityBoundsPx(level, ref);
      if (eb && Math.abs(eb.x - candBounds.x) < 6 && Math.abs(eb.y - candBounds.y) < 6) {
        return { cellKey, added: false };
      }
    }

    this.store.addEntity(kind, sx, sy, undefined, { snapOverride: false, selectNew: true });
    return { cellKey, added: true };
  }

  private _applyHandleDrag(
    drag: Extract<DragState, { mode: 'handle' }>,
    world: Point2D,
    altKey: boolean,
  ): void {
    const { ref, handle, initialBounds, initialData } = drag;
    const spec = ENTITY_CATALOG[ref.kind];

    if (handle === 'patrol_0' || handle === 'patrol_1') {
      const oldP0 = Number(initialData.patrol_x0 ?? initialBounds.x);
      const oldP1 = Number(initialData.patrol_x1 ?? initialBounds.x + initialBounds.w);
      const sawRightOffset = ref.kind === 'circular_saw' ? 32 : 0;
      const targetRaw =
        handle === 'patrol_0'
          ? this._snapCoord(world.x, altKey)
          : this._snapCoord(world.x - sawRightOffset, altKey);

      if (handle === 'patrol_0') {
        const nextP0 = clamp(targetRaw, 0, Math.max(0, oldP1 - 16));
        this.store.updateEntity(ref, { patrol_x0: nextP0 });
        drag.badgeText = `Patrol [${nextP0} .. ${oldP1}] (${oldP1 - nextP0}px)`;
      } else {
        const nextP1 = Math.max(oldP0 + 16, targetRaw);
        this.store.updateEntity(ref, { patrol_x1: nextP1 });
        drag.badgeText = `Patrol [${oldP0} .. ${nextP1}] (${nextP1 - oldP0}px)`;
      }
      return;
    }

    if (spec.resizeMode === 'platform') {
      const initX = Number(initialData.x ?? initialBounds.x);
      const initW = Math.max(1, Math.floor(Number(initialData.tile_width ?? 1)));
      const initH = Math.max(1, Math.floor(Number(initialData.tile_height ?? 1)));
      const rightEdge = initX + initW * TILE_SIZE;

      let nextX = initX;
      let nextW = initW;
      let nextH = initH;

      if (handle === 'resize_e' || handle === 'resize_ne') {
        nextW = clamp(Math.round((world.x - initX) / TILE_SIZE), 1, 20);
      }
      if (handle === 'resize_w' || handle === 'resize_nw') {
        const wTiles = clamp(Math.round((rightEdge - world.x) / TILE_SIZE), 1, 20);
        const candX = rightEdge - wTiles * TILE_SIZE;
        if (candX >= 0) {
          nextW = wTiles;
          nextX = candX;
        } else {
          nextX = 0;
          nextW = clamp(Math.round(rightEdge / TILE_SIZE), 1, 20);
        }
      }
      if (handle === 'resize_n' || handle === 'resize_ne' || handle === 'resize_nw') {
        nextH = clamp(Math.round((FLOOR_Y + 16 - world.y) / TILE_SIZE), 1, 5);
      }

      const nextRef = this.store.resizeEntity(ref, {
        x: nextX,
        tile_width: nextW,
        tile_height: nextH,
      });
      if (nextRef) drag.ref = nextRef;
      drag.badgeText = `${nextW}x${nextH} Tiles (${nextW * TILE_SIZE}px)`;
      return;
    }

    if (spec.resizeMode === 'brick_count') {
      const initX = Number(initialData.x ?? initialBounds.x);
      const initCount = Math.max(2, Math.floor(Number(initialData.brick_count ?? 6)));
      const rightEdge = initX + initCount * BRIDGE_TILE_W;

      let nextX = initX;
      let nextCount = initCount;
      if (handle === 'resize_e') {
        nextCount = clamp(Math.round((world.x - initX) / BRIDGE_TILE_W), 2, 24);
      } else if (handle === 'resize_w') {
        nextCount = clamp(Math.round((rightEdge - world.x) / BRIDGE_TILE_W), 2, 24);
        nextX = Math.max(0, rightEdge - nextCount * BRIDGE_TILE_W);
      }
      this.store.resizeEntity(ref, { x: nextX, brick_count: nextCount });
      drag.badgeText = `${nextCount} Planks (${nextCount * BRIDGE_TILE_W}px)`;
      return;
    }

    if (spec.resizeMode === 'tile_count') {
      if (ref.kind === 'vine' || ref.kind === 'ladder' || ref.kind === 'rope') {
        const step = ref.kind === 'vine' ? VINE_STEP : ref.kind === 'ladder' ? LADDER_STEP : ROPE_STEP;
        const baseH = ref.kind === 'vine' ? VINE_H : ref.kind === 'ladder' ? LADDER_H : ROPE_H;
        const initY = Number(initialData.y ?? initialBounds.y);
        const initCount = Math.max(1, Math.floor(Number(initialData.tile_count ?? 3)));
        const bottomY = initY + (initCount - 1) * step + baseH;

        let nextY = initY;
        let nextCount = initCount;
        if (handle === 'resize_s') {
          nextCount = clamp(Math.round((world.y - initY - baseH) / step) + 1, 1, 24);
        } else if (handle === 'resize_n') {
          nextCount = clamp(Math.round((bottomY - world.y - baseH) / step) + 1, 1, 24);
          nextY = clamp(Math.round(bottomY - ((nextCount - 1) * step + baseH)), 16, FLOOR_Y - baseH);
        }
        this.store.resizeEntity(ref, { y: nextY, tile_count: nextCount });
        drag.badgeText = `${nextCount} Segs`;
        return;
      }

      const pieceW = ref.kind === 'float_platform' ? FLOAT_PLATFORM_PIECE_W : SPIKE_TILE_W;
      const minCount = ref.kind === 'float_platform' || ref.kind === 'spike_platform' ? 2 : 1;
      const initX = Number(initialData.x ?? initialBounds.x);
      const initCount = Math.max(minCount, Math.floor(Number(initialData.tile_count ?? minCount)));
      const rightEdge = initialBounds.x + initCount * pieceW;

      let nextX = initX;
      let nextCount = initCount;
      if (handle === 'resize_e') {
        nextCount = clamp(Math.round((world.x - initialBounds.x) / pieceW), minCount, 24);
      } else if (handle === 'resize_w') {
        nextCount = clamp(Math.round((rightEdge - world.x) / pieceW), minCount, 24);
        nextX = Math.max(0, rightEdge - nextCount * pieceW);
      }
      const patch: Record<string, unknown> = { tile_count: nextCount };
      if (handle === 'resize_w') patch.x = nextX;
      this.store.resizeEntity(ref, patch);
      drag.badgeText = `${nextCount} Tiles (${nextCount * pieceW}px)`;
      return;
    }

    if (spec.resizeMode === 'rail') {
      const layout = String(initialData.layout || 'HORIZ').toUpperCase();
      const initX = Number(initialData.x ?? initialBounds.x);
      const initY = Number(initialData.y ?? initialBounds.y);
      const initW = layout === 'VERT' ? 1 : Math.max(2, Math.floor(Number(initialData.w ?? 2)));
      const initH = layout === 'HORIZ' ? 1 : Math.max(2, Math.floor(Number(initialData.h ?? 2)));
      const rightEdge = initX + initW * RAIL_TILE_W;
      const bottomEdge = initY + initH * RAIL_TILE_H;

      let nextX = initX;
      let nextY = initY;
      let nextW = initW;
      let nextH = initH;

      if (handle === 'resize_e' || handle === 'resize_ne' || handle === 'resize_se') {
        nextW = clamp(Math.round((world.x - initX) / RAIL_TILE_W), 2, 32);
      }
      if (handle === 'resize_w' || handle === 'resize_nw' || handle === 'resize_sw') {
        nextW = clamp(Math.round((rightEdge - world.x) / RAIL_TILE_W), 2, 32);
        nextX = Math.max(0, rightEdge - nextW * RAIL_TILE_W);
      }
      if (handle === 'resize_s' || handle === 'resize_se' || handle === 'resize_sw') {
        nextH = clamp(Math.round((world.y - initY) / RAIL_TILE_H), 2, 20);
      }
      if (handle === 'resize_n' || handle === 'resize_ne' || handle === 'resize_nw') {
        nextH = clamp(Math.round((bottomEdge - world.y) / RAIL_TILE_H), 2, 20);
        nextY = clamp(bottomEdge - nextH * RAIL_TILE_H, 16, FLOOR_Y - 32);
      }

      this.store.resizeEntity(ref, { x: nextX, y: nextY, w: nextW, h: nextH });
      drag.badgeText =
        layout === 'HORIZ' ? `Rail ${nextW}w` : layout === 'VERT' ? `Rail ${nextH}h` : `Rail ${nextW}x${nextH}`;
    }
  }

  private _computeSmartGuides(
    rawGroup: Rect2D,
    gridGroup: Rect2D,
    axisLock: 'none' | 'x' | 'y',
    gridDistX: number,
    gridDistY: number,
  ): { snapX: number | null; snapY: number | null; guides: SmartGuideLine[] } {
    const level = this.store.level;
    const selected = this.store.selection;
    const tol = clamp(6 / this._zoom, 3, 9);
    const rangeMargin = 720;

    const pLeft = rawGroup.x;
    const pCx = rawGroup.x + rawGroup.w * 0.5;
    const pRight = rawGroup.x + rawGroup.w;
    const pTop = rawGroup.y;
    const pCy = rawGroup.y + rawGroup.h * 0.5;
    const pBottom = rawGroup.y + rawGroup.h;

    let bestDx = 0;
    let bestDistX = Math.min(tol, gridDistX) + 0.001;
    let foundGuideX = false;
    let bestDy = 0;
    let bestDistY = Math.min(tol, gridDistY) + 0.001;
    let foundGuideY = false;

    interface Candidate {
      box: Rect2D;
    }
    const others: Candidate[] = [];
    for (const ref of listEntityRefs(level)) {
      if (selected.some((s) => sameRef(s, ref))) continue;
      if (this.store.layerVisible[getEntityLayer(ref.kind)] === false) continue;
      const b = getEntityBoundsPx(level, ref);
      if (!b) continue;
      if (Math.abs(b.x + b.w * 0.5 - pCx) > rangeMargin) continue;
      others.push({ box: b });
    }

    if (axisLock !== 'y') {
      for (const { box } of others) {
        const xs = [box.x, box.x + box.w * 0.5, box.x + box.w];
        const srcs = [pLeft, pCx, pRight];
        for (const sx of srcs) {
          for (const tx of xs) {
            const d = tx - sx;
            if (Math.abs(d) < bestDistX) {
              bestDistX = Math.abs(d);
              bestDx = d;
              foundGuideX = true;
            }
          }
        }
      }
    }

    if (axisLock !== 'x') {
      // Include FLOOR_Y as a crisp horizontal snap reference
      const floorDist = Math.abs(FLOOR_Y - pBottom);
      if (floorDist < bestDistY) {
        bestDistY = floorDist;
        bestDy = FLOOR_Y - pBottom;
        foundGuideY = true;
      }
      for (const { box } of others) {
        const ys = [box.y, box.y + box.h * 0.5, box.y + box.h];
        const srcs = [pTop, pCy, pBottom];
        for (const sy of srcs) {
          for (const ty of ys) {
            const d = ty - sy;
            if (Math.abs(d) < bestDistY) {
              bestDistY = Math.abs(d);
              bestDy = d;
              foundGuideY = true;
            }
          }
        }
      }
    }

    const snapX = foundGuideX ? Math.round(rawGroup.x + bestDx) : null;
    const snapY = foundGuideY ? Math.round(rawGroup.y + bestDy) : null;

    const snapped: Rect2D = {
      x: snapX ?? gridGroup.x,
      y: snapY ?? gridGroup.y,
      w: rawGroup.w,
      h: rawGroup.h,
    };

    const guides: SmartGuideLine[] = [];
    const sXVals: Array<{ val: number; kind: 'edge' | 'center' }> = [
      { val: snapped.x, kind: 'edge' },
      { val: snapped.x + snapped.w * 0.5, kind: 'center' },
      { val: snapped.x + snapped.w, kind: 'edge' },
    ];
    const sYVals: Array<{ val: number; kind: 'edge' | 'center' }> = [
      { val: snapped.y, kind: 'edge' },
      { val: snapped.y + snapped.h * 0.5, kind: 'center' },
      { val: snapped.y + snapped.h, kind: 'edge' },
    ];

    for (const { box } of others) {
      const tX: Array<{ val: number; kind: 'edge' | 'center' }> = [
        { val: box.x, kind: 'edge' },
        { val: box.x + box.w * 0.5, kind: 'center' },
        { val: box.x + box.w, kind: 'edge' },
      ];
      for (const s of sXVals) {
        for (const t of tX) {
          if (Math.abs(s.val - t.val) <= 0.6) {
            guides.push({
              axis: 'x',
              coord: t.val,
              minSpan: Math.min(snapped.y, box.y) - 10,
              maxSpan: Math.max(snapped.y + snapped.h, box.y + box.h) + 10,
              kind: s.kind === 'center' && t.kind === 'center' ? 'center' : 'edge',
            });
          }
        }
      }

      const tY: Array<{ val: number; kind: 'edge' | 'center' }> = [
        { val: box.y, kind: 'edge' },
        { val: box.y + box.h * 0.5, kind: 'center' },
        { val: box.y + box.h, kind: 'edge' },
      ];
      for (const s of sYVals) {
        for (const t of tY) {
          if (Math.abs(s.val - t.val) <= 0.6) {
            guides.push({
              axis: 'y',
              coord: t.val,
              minSpan: Math.min(snapped.x, box.x) - 10,
              maxSpan: Math.max(snapped.x + snapped.w, box.x + box.w) + 10,
              kind: s.kind === 'center' && t.kind === 'center' ? 'center' : 'edge',
            });
          }
        }
      }
    }

    return {
      snapX,
      snapY,
      guides: guides.slice(0, 8),
    };
  }

  // -------------------------------------------------------------------------
  // RAF Loop (Dirty-driven + Motion Sim + Pulsing Validation)
  // -------------------------------------------------------------------------

  private _needsContinuousFrames(): boolean {
    if (this._disposed) return false;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    if (this._cssW <= 0 || this._cssH <= 0) return false;
    if (this._motionSimEnabled) return true;
    if (
      this.store.layerVisible.validation &&
      this.store.validation.issues.some((i) => i.severity === 'error' || i.severity === 'warning')
    ) {
      return true;
    }
    return false;
  }

  private _requestRender(): void {
    this._dirty = true;
    this._scheduleFrame();
  }

  private _scheduleFrame(): void {
    if (this._disposed || this._rafId !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      this._rafId = requestAnimationFrame((ts) => this._onFrame(ts));
    } else {
      this._renderNow(0);
    }
  }

  private _onFrame(ts: number): void {
    this._rafId = null;
    if (this._disposed) return;

    const dt = this._lastFrameTs > 0 ? Math.min(0.05, Math.max(0, (ts - this._lastFrameTs) / 1000)) : 0;
    this._lastFrameTs = ts;

    if (this._motionSimEnabled) {
      this._simTime += dt;
      this._dirty = true;
    }

    const pulseActive =
      this.store.layerVisible.validation &&
      this.store.validation.issues.some((i) => i.severity === 'error' || i.severity === 'warning');
    if (pulseActive) {
      this._dirty = true;
    }

    if (this._dirty) {
      this._dirty = false;
      this._renderNow(ts);
    }

    if (this._needsContinuousFrames()) {
      this._scheduleFrame();
    } else {
      this._lastFrameTs = 0;
    }
  }

  private _renderNow(ts: number): void {
    if (!this.ctx || this._cssW <= 0 || this._cssH <= 0) return;
    this._renderScene(this.ctx, this._cssW, this._cssH, this._dpr, this._camX, this._camY, this._zoom, ts, false);
  }

  // -------------------------------------------------------------------------
  // Master 2D Blueprint Scene Renderer
  // -------------------------------------------------------------------------

  private _renderScene(
    ctx: CanvasRenderingContext2D,
    cssW: number,
    cssH: number,
    dpr: number,
    camX: number,
    camY: number,
    zoom: number,
    nowMs: number,
    isThumbnail: boolean,
  ): void {
    const level = this.store.level;
    const worldW = worldWidthPx(level);
    const simT = isThumbnail ? 0 : this._motionSimEnabled ? this._simTime : 0;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Sky mood backdrop & horizon silhouette
    this._drawBackdropAndHorizon(ctx, level, cssW, cssH, camX, camY, zoom);

    // Apply world transform
    ctx.save();
    ctx.translate(cssW * 0.5, cssH * 0.5);
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    const viewLeft = camX - (cssW * 0.5) / zoom;
    const viewRight = camX + (cssW * 0.5) / zoom;
    const viewTop = camY - (cssH * 0.5) / zoom;
    const viewBottom = camY + (cssH * 0.5) / zoom;

    // Outside-course dim scrim
    if (!isThumbnail) {
      ctx.fillStyle = 'rgba(7, 10, 18, 0.42)';
      if (viewLeft < 0) {
        ctx.fillRect(viewLeft, viewTop, -viewLeft, viewBottom - viewTop);
      }
      if (viewRight > worldW) {
        ctx.fillRect(worldW, viewTop, viewRight - worldW, viewBottom - viewTop);
      }
      if (viewBottom > GAME_H) {
        ctx.fillRect(Math.max(0, viewLeft), GAME_H, Math.min(worldW, viewRight) - Math.max(0, viewLeft), viewBottom - GAME_H);
      }
    }

    // 2. Grid & Screen dividers
    if (!isThumbnail) {
      this._drawGridAndScreenDividers(ctx, level, worldW, viewLeft, viewRight, viewTop, viewBottom, zoom);
    }

    // 3. Sculpted clay strata floor & waterfall columns + Abyss line
    this._drawFloorAndWaterfalls(ctx, level, worldW, viewLeft, viewRight, simT, isThumbnail);

    // 4. Entities in clean Z-order
    const refs = listEntityRefs(level);
    refs.sort((a, b) => (RENDER_Z_ORDER[a.kind] ?? 10) - (RENDER_Z_ORDER[b.kind] ?? 10));

    for (const ref of refs) {
      const layer = getEntityLayer(ref.kind);
      if (!isThumbnail && this.store.layerVisible[layer] === false) continue;
      if (ref.kind === 'floor_gap') continue; // Floor gaps rendered cleanly in step 3
      const b = getEntityBoundsPx(level, ref);
      if (b && (b.x + b.w < viewLeft - 240 || b.x > viewRight + 240)) continue;
      this._drawEntity(ctx, level, ref, simT, zoom, isThumbnail);
    }

    if (!isThumbnail) {
      // 5. Physics jump arcs & bouncepad trajectories
      if (this.store.layerVisible.physics_arcs) {
        this._drawPhysicsArcs(ctx, level, zoom);
      }

      // 6. Playtest ghost trail breadcrumbs
      if (this.store.layerVisible.ghost_trail && this.store.ghostTrail.length > 0) {
        this._drawGhostTrail(ctx, this.store.ghostTrail, zoom);
      }

      // 7. Validation issue pulsing outlines & badges
      if (this.store.layerVisible.validation && this.store.validation.issues.length > 0) {
        this._drawValidationIssues(ctx, level, this.store.validation.issues, nowMs, zoom);
      }

      // 8. Selection outlines, resize handles, patrol brackets, smart guides, gap rulers & active tool ghosts
      this._drawSelectionAndToolOverlays(ctx, level, zoom);
    }

    ctx.restore();

    // 9. Figma-style Coordinate Rulers (top 20px + left 26px) + Bottom-Right telemetry pill
    if (!isThumbnail) {
      if (this._rulersVisible) {
        this._drawRulers(ctx, level, cssW, cssH, camX, camY, zoom);
      } else {
        this._bookmarkPipRects = [];
      }
      this._drawBottomRightHud(ctx, level, cssW, cssH, zoom);
    }

    ctx.restore();
  }

  private _drawBackdropAndHorizon(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    cssW: number,
    cssH: number,
    camX: number,
    camY: number,
    zoom: number,
  ): void {
    const moodKey: LightingPreset = level.defaultLighting ?? 'sunny';
    const mood = LIGHTING_MOOD_META[moodKey] ?? LIGHTING_MOOD_META.sunny;

    const skyTopScreen = (0 - camY) * zoom + cssH * 0.5;
    const skyBotScreen = (GAME_H - camY) * zoom + cssH * 0.5;
    const gTop = Math.min(0, skyTopScreen);
    const gBot = Math.max(cssH, skyBotScreen);

    const skyGrad = ctx.createLinearGradient(0, gTop, 0, gBot);
    skyGrad.addColorStop(0, mood.skyTopHex);
    skyGrad.addColorStop(0.48, mood.skyMidHex);
    skyGrad.addColorStop(0.84, mood.skyBottomHex);
    skyGrad.addColorStop(1, '#121a29');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle parallax sun / moon glow
    const sunScreenX = cssW * 0.74 - camX * 0.06 * zoom;
    const sunScreenY = clamp((68 - camY) * zoom + cssH * 0.5, 42, cssH * 0.65);
    const sunRadius = clamp(150 * Math.sqrt(zoom), 90, 260);
    const sunGrad = ctx.createRadialGradient(sunScreenX, sunScreenY, 6, sunScreenX, sunScreenY, sunRadius);
    sunGrad.addColorStop(0, `${mood.accentHex}70`);
    sunGrad.addColorStop(0.35, `${mood.accentHex}26`);
    sunGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, cssW, cssH);

    // Procedural rolling horizon hills in 2 parallax depths
    const floorScreenY = (FLOOR_Y - camY) * zoom + cssH * 0.5;
    const drawHillsLayer = (parallax: number, baseOffsetPx: number, ampPx: number, freq: number, color: string) => {
      ctx.beginPath();
      ctx.moveTo(0, cssH);
      const step = 20;
      for (let sx = 0; sx <= cssW + step; sx += step) {
        const wx = camX * parallax + (sx - cssW * 0.5) / zoom;
        const hOff =
          Math.sin(wx * freq) * ampPx +
          Math.sin(wx * freq * 2.15 + 1.4) * (ampPx * 0.42);
        const sy = floorScreenY - (baseOffsetPx + hOff) * zoom;
        ctx.lineTo(sx, sy);
      }
      ctx.lineTo(cssW, cssH);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };

    drawHillsLayer(0.24, 52, 26, 0.0055, 'rgba(19, 32, 58, 0.24)');
    drawHillsLayer(0.42, 28, 18, 0.0085, 'rgba(22, 46, 52, 0.28)');
  }

  private _drawGridAndScreenDividers(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    worldW: number,
    viewLeft: number,
    viewRight: number,
    viewTop: number,
    viewBottom: number,
    zoom: number,
  ): void {
    const gx0 = Math.max(0, Math.floor(viewLeft / 16) * 16);
    const gx1 = Math.min(worldW, Math.ceil(viewRight / 16) * 16);
    const gy0 = Math.max(-48, Math.floor(viewTop / 16) * 16);
    const gy1 = Math.min(GAME_H + 16, Math.ceil(viewBottom / 16) * 16);

    // 8px micro-grid when explicitly chosen & zoomed in
    if (this.store.gridSizePx === 8 && zoom >= 1.45) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      for (let x = gx0; x <= gx1; x += 8) {
        ctx.moveTo(x, gy0);
        ctx.lineTo(x, gy1);
      }
      for (let y = gy0; y <= gy1; y += 8) {
        ctx.moveTo(gx0, y);
        ctx.lineTo(gx1, y);
      }
      ctx.stroke();
    }

    // 16px subgrid
    if (zoom >= 0.65 && this.store.gridSizePx !== 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      for (let x = gx0; x <= gx1; x += 16) {
        if (x % TILE_SIZE === 0) continue;
        ctx.moveTo(x, gy0);
        ctx.lineTo(x, gy1);
      }
      for (let y = gy0; y <= gy1; y += 16) {
        if (y % TILE_SIZE === 0) continue;
        ctx.moveTo(gx0, y);
        ctx.lineTo(gx1, y);
      }
      ctx.stroke();
    }

    // 48px primary tile grid
    if (zoom >= 0.35) {
      const tx0 = Math.max(0, Math.floor(viewLeft / TILE_SIZE) * TILE_SIZE);
      const tx1 = Math.min(worldW, Math.ceil(viewRight / TILE_SIZE) * TILE_SIZE);
      const ty0 = Math.max(-48, Math.floor(viewTop / TILE_SIZE) * TILE_SIZE);
      const ty1 = Math.min(GAME_H + 16, Math.ceil(viewBottom / TILE_SIZE) * TILE_SIZE);

      ctx.strokeStyle = this.store.gridSizePx === 0 ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      for (let x = tx0; x <= tx1; x += TILE_SIZE) {
        ctx.moveTo(x, ty0);
        ctx.lineTo(x, ty1);
      }
      for (let y = ty0; y <= ty1; y += TILE_SIZE) {
        ctx.moveTo(tx0, y);
        ctx.lineTo(tx1, y);
      }
      ctx.stroke();
    }

    // Bold 400px Screen Dividers + S1..SN labels
    const screens = screenCount(level);
    ctx.save();
    for (let i = 0; i <= screens; i++) {
      const sx = i * GAME_W;
      if (sx < viewLeft - 40 || sx > viewRight + 40) continue;
      ctx.strokeStyle = i === 0 || i === screens ? 'rgba(255, 195, 74, 0.72)' : 'rgba(62, 240, 255, 0.45)';
      ctx.lineWidth = (i === 0 || i === screens ? 2 : 1.5) / zoom;
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.beginPath();
      ctx.moveTo(sx, Math.min(-16, viewTop));
      ctx.lineTo(sx, GAME_H + 14);
      ctx.stroke();
      ctx.setLineDash([]);

      if (i < screens) {
        const badgeW = 30 / Math.min(zoom, 1.3);
        const badgeH = 16 / Math.min(zoom, 1.3);
        const bx = sx + 6 / zoom;
        const topMargin = this._rulersVisible ? RULER_TOP_H : 0;
        const by = Math.max(viewTop + (topMargin + 6) / zoom, 6);
        drawRoundedRectPath(ctx, bx, by, badgeW, badgeH, 4 / Math.min(zoom, 1.3));
        ctx.fillStyle = 'rgba(13, 19, 31, 0.82)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(62, 240, 255, 0.55)';
        ctx.lineWidth = 1 / zoom;
        ctx.stroke();

        ctx.fillStyle = '#9FF6FF';
        ctx.font = `700 ${10 / Math.min(zoom, 1.3)}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`S${i + 1}`, bx + badgeW * 0.5, by + badgeH * 0.5 + 0.5);
      }
    }
    ctx.restore();
  }

  private _drawFloorAndWaterfalls(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    worldW: number,
    viewLeft: number,
    viewRight: number,
    simT: number,
    isThumbnail: boolean,
  ): void {
    const gaps = mergeFloorGaps(level.floor_gaps, worldW);

    // Build solid intervals between gaps
    const solids: Array<{ x0: number; x1: number }> = [];
    let cursor = 0;
    for (const g of gaps) {
      if (g.x0 > cursor) {
        solids.push({ x0: cursor, x1: g.x0 });
      }
      cursor = Math.max(cursor, g.x1);
    }
    if (cursor < worldW) {
      solids.push({ x0: cursor, x1: worldW });
    }

    // Draw solid sculpted clay strata ground segments
    const floorH = GAME_H - FLOOR_Y;
    for (const seg of solids) {
      if (seg.x1 < viewLeft - 16 || seg.x0 > viewRight + 16) continue;
      const sx0 = Math.max(seg.x0, Math.floor(viewLeft / 48) * 48 - 48);
      const sx1 = Math.min(seg.x1, Math.ceil(viewRight / 48) * 48 + 48);
      const w = seg.x1 - seg.x0;
      if (w <= 0) continue;

      const clayGrad = ctx.createLinearGradient(0, FLOOR_Y, 0, GAME_H);
      clayGrad.addColorStop(0, '#B8663B');
      clayGrad.addColorStop(0.45, '#964B26');
      clayGrad.addColorStop(1, '#683016');
      ctx.fillStyle = clayGrad;
      ctx.fillRect(seg.x0, FLOOR_Y, w, floorH);

      // Subtle strata wave band & pebbles
      ctx.fillStyle = 'rgba(255, 200, 145, 0.12)';
      ctx.fillRect(seg.x0, FLOOR_Y + 18, w, 6);
      ctx.fillStyle = 'rgba(40, 14, 4, 0.22)';
      ctx.fillRect(seg.x0, FLOOR_Y + 32, w, 5);

      const pebbleStart = Math.max(seg.x0 + 12, sx0);
      const pebbleEnd = Math.min(seg.x1 - 12, sx1);
      ctx.fillStyle = 'rgba(220, 150, 96, 0.25)';
      for (let px = Math.ceil(pebbleStart / 36) * 36; px <= pebbleEnd; px += 36) {
        const py = FLOOR_Y + 20 + ((px * 13) % 16);
        ctx.beginPath();
        ctx.ellipse(px, py, 5, 3, 0.15, 0, Math.PI * 2);
        ctx.fill();
      }

      // Lush beveled green grass turf cap
      ctx.fillStyle = '#48AC38';
      ctx.fillRect(seg.x0, FLOOR_Y, w, 8);
      ctx.fillStyle = '#7CE65C';
      ctx.fillRect(seg.x0, FLOOR_Y, w, 3);
      ctx.fillStyle = '#256B1C';
      ctx.fillRect(seg.x0, FLOOR_Y + 7.5, w, 1.5);
    }

    // Draw animated waterfall columns at every floor_gaps range
    for (let i = 0; i < gaps.length; i++) {
      const g = gaps[i];
      if (g.x1 < viewLeft - 24 || g.x0 > viewRight + 24) continue;
      const gw = g.x1 - g.x0;
      const wfGrad = ctx.createLinearGradient(0, FLOOR_Y, 0, GAME_H + 14);
      wfGrad.addColorStop(0, '#5BE7FF');
      wfGrad.addColorStop(0.25, '#25B6F2');
      wfGrad.addColorStop(0.85, '#1270C4');
      wfGrad.addColorStop(1, 'rgba(18, 112, 196, 0.12)');
      ctx.fillStyle = wfGrad;
      ctx.fillRect(g.x0, FLOOR_Y, gw, floorH + 14);

      // Animated falling water streaks
      const scroll = (simT * 84) % 24;
      ctx.strokeStyle = 'rgba(228, 252, 255, 0.62)';
      ctx.lineWidth = 1.6;
      for (let sx = g.x0 + 6; sx <= g.x1 - 5; sx += 9) {
        for (let sy = FLOOR_Y + scroll; sy < GAME_H + 8; sy += 24) {
          ctx.beginPath();
          ctx.moveTo(sx, Math.max(FLOOR_Y + 2, sy));
          ctx.lineTo(sx, Math.min(GAME_H + 10, sy + 11));
          ctx.stroke();
        }
      }

      // Frothy foam crest at top lip
      ctx.fillStyle = '#E6FCFF';
      ctx.beginPath();
      ctx.ellipse(g.x0 + gw * 0.25, FLOOR_Y + 2, 6, 3, 0, 0, Math.PI * 2);
      ctx.ellipse(g.x0 + gw * 0.55, FLOOR_Y + 1.5, 7, 3.2, 0, 0, Math.PI * 2);
      ctx.ellipse(g.x0 + gw * 0.82, FLOOR_Y + 2, 5, 2.8, 0, 0, Math.PI * 2);
      ctx.fill();

      if (!isThumbnail && this.store.layerVisible.terrain) {
        ctx.fillStyle = 'rgba(10, 26, 48, 0.72)';
        ctx.fillRect(g.x0 + 3, GAME_H - 14, gw - 6, 11);
        ctx.fillStyle = '#7CEEFF';
        ctx.font = '700 7.5px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`G${i + 1}`, g.x0 + gw * 0.5, GAME_H - 8.5);
      }
    }

    // Red dashed Abyss / Kill line at GAME_H = 300
    if (!isThumbnail) {
      ctx.save();
      ctx.strokeStyle = '#FF4D5A';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(Math.max(0, viewLeft), GAME_H);
      ctx.lineTo(Math.min(worldW, viewRight), GAME_H);
      ctx.stroke();
      ctx.setLineDash([]);

      if (viewLeft < 140) {
        ctx.fillStyle = 'rgba(255, 77, 90, 0.9)';
        ctx.font = '700 8px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('ABYSS · Y=300', 6, GAME_H + 4);
      }
      ctx.restore();
    }
  }

  // -------------------------------------------------------------------------
  // Individual Entity Renderer (All 37 Kinds)
  // -------------------------------------------------------------------------

  private _drawEntity(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    ref: EntityRef,
    simT: number,
    zoom: number,
    isThumbnail: boolean,
  ): void {
    const raw = getEntityData(level, ref);
    if (raw === null) return;
    const locked = !isThumbnail && this.store.layerLocked[getEntityLayer(ref.kind)];

    ctx.save();
    if (locked) {
      ctx.globalAlpha = 0.72;
    }
    this._drawEntityData(ctx, level, ref.kind, raw, ref.index, simT, zoom, isThumbnail);
    ctx.restore();
  }

  private _drawEntityData(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    kind: EntityKind,
    raw: unknown,
    index: number,
    simT: number,
    zoom: number,
    isThumbnail: boolean,
  ): void {
    switch (kind) {
      case 'floor_gap': {
        const gx = typeof raw === 'number' ? raw : Number((raw as { x?: number })?.x ?? 0);
        ctx.fillStyle = 'rgba(46, 200, 255, 0.55)';
        ctx.fillRect(gx, FLOOR_Y, FLOOR_GAP_W, GAME_H - FLOOR_Y);
        break;
      }
      case 'platform_terrace':
      case 'platform_pillar':
        this._drawPlatform(ctx, raw as PlatformData, kind === 'platform_pillar', zoom);
        break;
      case 'bridge':
        this._drawBridge(ctx, raw as BridgeData);
        break;
      case 'float_platform':
        this._drawFloatPlatform(ctx, level, raw as FloatPlatformData, simT, isThumbnail);
        break;
      case 'rail':
        this._drawRail(ctx, raw as RailData, index, isThumbnail);
        break;
      case 'vine':
      case 'ladder':
      case 'rope':
        this._drawClimbable(ctx, kind, raw as ClimbableData);
        break;
      case 'bouncepad_small':
      case 'bouncepad_medium':
      case 'bouncepad_high':
        this._drawBouncepad(ctx, raw as BouncepadData);
        break;
      case 'spider':
      case 'jumping_spider':
        this._drawSpider(ctx, level, raw as SpiderData, kind === 'jumping_spider', simT, isThumbnail);
        break;
      case 'bird':
      case 'faster_bird':
        this._drawBird(ctx, raw as BirdData, kind === 'faster_bird', simT, isThumbnail);
        break;
      case 'fish':
      case 'faster_fish':
        this._drawFish(ctx, raw as FishData, kind === 'faster_fish', index, simT, isThumbnail);
        break;
      case 'axe_trap':
        this._drawAxeTrap(ctx, raw as AxeTrapData, simT, isThumbnail);
        break;
      case 'circular_saw':
        this._drawCircularSaw(ctx, raw as CircularSawData, simT, isThumbnail);
        break;
      case 'spike_row':
        this._drawSpikeRow(ctx, raw as { x: number; y: number; tile_count?: number });
        break;
      case 'spike_platform':
        this._drawSpikePlatform(ctx, raw as { x: number; y: number; tile_count?: number });
        break;
      case 'spike_block':
        this._drawSpikeBlock(ctx, level, raw as SpikeBlockData, simT, isThumbnail);
        break;
      case 'blue_flame':
      case 'fire_flame':
        this._drawFlame(ctx, (raw as { x: number }).x, kind === 'blue_flame', simT);
        break;
      case 'coin':
        this._drawCoin(ctx, raw as Point2D, simT);
        break;
      case 'star_yellow':
      case 'star_green':
      case 'star_red':
        this._drawCollectibleStar(ctx, raw as Point2D, kind, simT);
        break;
      case 'wonder_coin':
        this._drawWonderCoin(ctx, raw as WonderCoinData, simT);
        break;
      case 'wonder_bud':
        this._drawWonderBud(ctx, raw as WonderBudData, simT);
        break;
      case 'wonder_flower':
        this._drawWonderFlower(ctx, raw as Point2D, simT);
        break;
      case 'wonder_seed':
        this._drawWonderSeed(ctx, raw as Point2D, simT);
        break;
      case 'secret_stash':
        this._drawSecretStash(ctx, raw as SecretStashData);
        break;
      case 'checkpoint':
        this._drawCheckpoint(ctx, raw as { x: number; y?: number });
        break;
      case 'player_start':
        this._drawPlayerStart(ctx, raw as Point2D, level);
        break;
      case 'last_star':
        this._drawGoalStar(ctx, raw as Point2D, simT);
        break;
      default:
        break;
    }
  }

  private _drawPlatform(
    ctx: CanvasRenderingContext2D,
    p: PlatformData,
    isPillar: boolean,
    zoom: number,
  ): void {
    const th = Math.max(1, Math.floor(Number(p.tile_height ?? 1)));
    const tw = Math.max(1, Math.floor(Number(p.tile_width ?? 1)));
    const topY = platformTopY(th);
    const w = tw * TILE_SIZE;
    const h = Math.max(4, FLOOR_Y - topY);
    const x = Number(p.x ?? 0);

    if (isPillar) {
      // Recessed Z sandstone pillar: muted translucent stone + dashed outline
      ctx.save();
      ctx.globalAlpha *= 0.8;
      drawRoundedRectPath(ctx, x, topY, w, h, 4);
      const grad = ctx.createLinearGradient(x, topY, x, topY + h);
      grad.addColorStop(0, '#C7A17B');
      grad.addColorStop(1, '#8F6A4A');
      ctx.fillStyle = grad;
      ctx.fill();

      // Subtle recessed stone masonry stripes
      ctx.strokeStyle = 'rgba(72, 46, 28, 0.28)';
      ctx.lineWidth = 1;
      for (let yy = topY + 20; yy < FLOOR_Y - 6; yy += 18) {
        ctx.beginPath();
        ctx.moveTo(x + 4, yy);
        ctx.lineTo(x + w - 4, yy);
        ctx.stroke();
      }

      // Muted sage moss cap
      drawRoundedRectPath(ctx, x - 1, topY, w + 2, 7, 3);
      ctx.fillStyle = '#75AB5E';
      ctx.fill();

      // Dashed recessed outline
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = '#52321C';
      ctx.lineWidth = 1.6;
      drawRoundedRectPath(ctx, x, topY, w, h, 4);
      ctx.stroke();
      ctx.setLineDash([]);

      if (zoom >= 0.7) {
        ctx.fillStyle = 'rgba(255, 240, 214, 0.78)';
        ctx.font = '700 8px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('PILLAR', x + w * 0.5, topY + 10);
      }
      ctx.restore();
      return;
    }

    // Solid foreground terracotta terrace + vibrant grass turf cap
    drawRoundedRectPath(ctx, x, topY, w, h, 5);
    const grad = ctx.createLinearGradient(x, topY, x, topY + h);
    grad.addColorStop(0, '#D47F4B');
    grad.addColorStop(0.6, '#AF5B2D');
    grad.addColorStop(1, '#853D1B');
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle 48px vertical block seams & clay highlight
    ctx.strokeStyle = 'rgba(90, 38, 12, 0.25)';
    ctx.lineWidth = 1;
    for (let tx = x + TILE_SIZE; tx < x + w - 4; tx += TILE_SIZE) {
      ctx.beginPath();
      ctx.moveTo(tx, topY + 8);
      ctx.lineTo(tx, topY + h - 2);
      ctx.stroke();
    }

    ctx.strokeStyle = '#5E2C12';
    ctx.lineWidth = 1.8;
    drawRoundedRectPath(ctx, x, topY, w, h, 5);
    ctx.stroke();

    // Lush grass turf top with scalloped overhangs
    drawRoundedRectPath(ctx, x - 1, topY - 1, w + 2, 9, 4);
    ctx.fillStyle = '#58C446';
    ctx.fill();
    ctx.fillStyle = '#89F06A';
    ctx.fillRect(x + 2, topY, w - 4, 2.5);
    ctx.strokeStyle = '#256B1C';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  private _drawBridge(ctx: CanvasRenderingContext2D, br: BridgeData): void {
    const count = Math.max(2, Math.floor(Number(br.brick_count ?? 6)));
    const x = Number(br.x ?? 0);
    const y = Number(br.y ?? 172);
    const w = count * BRIDGE_TILE_W;

    // Cedar end posts
    ctx.fillStyle = '#733D1B';
    ctx.fillRect(x - 3, y - 14, 5, 22);
    ctx.fillRect(x + w - 2, y - 14, 5, 22);

    // Curved catenary suspension rope
    ctx.strokeStyle = '#E5BE75';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x, y - 12);
    ctx.quadraticCurveTo(x + w * 0.5, y + 1, x + w, y - 12);
    ctx.stroke();

    // Vertical tie-ropes
    ctx.strokeStyle = 'rgba(229, 190, 117, 0.65)';
    ctx.lineWidth = 1;
    for (let i = 1; i < count; i += 2) {
      const rx = x + i * BRIDGE_TILE_W;
      const t = i / count;
      const ropeY = (1 - t) * (1 - t) * (y - 12) + 2 * (1 - t) * t * (y + 1) + t * t * (y - 12);
      ctx.beginPath();
      ctx.moveTo(rx, ropeY);
      ctx.lineTo(rx, y + 2);
      ctx.stroke();
    }

    // Individual cedar planks (brick_count * 16px)
    for (let i = 0; i < count; i++) {
      const px = x + i * BRIDGE_TILE_W + 1;
      const sag = Math.sin(((i + 0.5) / count) * Math.PI) * 2.5;
      drawRoundedRectPath(ctx, px, y + sag, BRIDGE_TILE_W - 2, 9, 2.5);
      ctx.fillStyle = i % 2 === 0 ? '#C9854C' : '#B9743D';
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 226, 178, 0.35)';
      ctx.fillRect(px + 1, y + sag + 1, BRIDGE_TILE_W - 4, 2);
      ctx.strokeStyle = '#5E3014';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  private _drawFloatPlatform(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    fp: FloatPlatformData,
    simT: number,
    isThumbnail: boolean,
  ): void {
    const mode = String(fp.mode || 'STATIC').toUpperCase();
    const tc = Math.max(2, Math.floor(Number(fp.tile_count ?? 3)));
    const w = tc * FLOAT_PLATFORM_PIECE_W;
    const h = 18;
    let x = Number(fp.x ?? 0);
    let y = Number(fp.y ?? 168);

    if (mode === 'RAIL') {
      const rail = level.rails?.[fp.rail_index];
      const invalidRail = !rail || fp.rail_index < 0 || fp.rail_index >= (level.rails?.length ?? 0);
      const pt = rail
        ? evalSimRailPositionPx(rail, Number(fp.t_offset ?? 0), Number(fp.speed ?? 0), simT)
        : { x: x + w * 0.5, y: y + 8 };
      x = pt.x - w * 0.5;
      y = pt.y - 8;

      if (!isThumbnail) {
        const targetPt = rail ? evalRailPositionPx(rail, Number(fp.t_offset ?? 0)) : { x: 16, y: 16 };
        ctx.save();
        ctx.strokeStyle = invalidRail ? '#FF4D5A' : 'rgba(125, 211, 252, 0.72)';
        ctx.lineWidth = invalidRail ? 2 : 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x + w * 0.5, y + h * 0.5);
        ctx.lineTo(targetPt.x, targetPt.y);
        ctx.stroke();
        ctx.setLineDash([]);
        if (invalidRail) {
          ctx.fillStyle = '#FF4D5A';
          ctx.font = '700 8px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`BAD R#${fp.rail_index}`, x + w * 0.5, y - 5);
        }
        ctx.restore();
      }
    } else if (mode === 'WONDER_WAVE' && simT > 0) {
      const maxSafeY = FLOOR_Y - h - 18;
      const freq = Math.max(1.4, Number(fp.speed || 2.1));
      const phase = Number(fp.t_offset || 0) + freq * simT;
      y = Math.min(maxSafeY, y + Math.sin(phase) * 18);
    }

    // Beveled clay island bowl
    ctx.beginPath();
    ctx.moveTo(x + 2, y + 6);
    ctx.lineTo(x + w - 2, y + 6);
    ctx.lineTo(x + w - 6, y + h);
    ctx.quadraticCurveTo(x + w * 0.5, y + h + 3, x + 6, y + h);
    ctx.closePath();
    ctx.fillStyle = mode === 'WONDER_WAVE' ? '#41618E' : mode === 'CRUMBLE' ? '#B97848' : '#A96B3D';
    ctx.fill();
    ctx.strokeStyle = mode === 'WONDER_WAVE' ? '#3EF0FF' : '#5E3216';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Top turf / deck cap
    drawRoundedRectPath(ctx, x, y, w, 8, 4);
    ctx.fillStyle =
      mode === 'WONDER_WAVE'
        ? '#39D9EB'
        : mode === 'CRUMBLE'
          ? '#E5A952'
          : mode === 'RAIL'
            ? '#7DD3FC'
            : '#68CC52';
    ctx.fill();
    ctx.strokeStyle = mode === 'WONDER_WAVE' ? '#12708A' : '#2E5924';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Colored mode badge ('S', 'C', 'R', 'W')
    if (!isThumbnail) {
      const letter = mode === 'CRUMBLE' ? 'C' : mode === 'RAIL' ? 'R' : mode === 'WONDER_WAVE' ? 'W' : 'S';
      const badgeColor =
        mode === 'CRUMBLE'
          ? '#F59E0B'
          : mode === 'RAIL'
            ? '#38BDF8'
            : mode === 'WONDER_WAVE'
              ? '#22E6FF'
              : '#4ADE80';
      const bx = x + w * 0.5;
      const by = y + h * 0.5 + 1;
      ctx.beginPath();
      ctx.arc(bx, by, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0F172A';
      ctx.fill();
      ctx.strokeStyle = badgeColor;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = badgeColor;
      ctx.font = '800 8px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(letter, bx, by + 0.5);
    }
  }

  private _drawRail(ctx: CanvasRenderingContext2D, r: RailData, idx: number, isThumbnail: boolean): void {
    const layout = String(r.layout || 'HORIZ').toUpperCase();
    const x0 = Number(r.x ?? 0);
    const y0 = Number(r.y ?? 0);
    const wTiles = layout === 'VERT' ? 1 : Math.max(2, Math.floor(Number(r.w ?? 2)));
    const hTiles = layout === 'HORIZ' ? 1 : Math.max(2, Math.floor(Number(r.h ?? 2)));
    const cx0 = x0 + RAIL_TILE_W * 0.5;
    const cy0 = y0 + RAIL_TILE_H * 0.5;
    const cx1 = x0 + (wTiles - 1) * RAIL_TILE_W + RAIL_TILE_W * 0.5;
    const cy1 = y0 + (hTiles - 1) * RAIL_TILE_H + RAIL_TILE_H * 0.5;

    ctx.save();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (layout === 'RECT') {
      ctx.rect(cx0, cy0, cx1 - cx0, cy1 - cy0);
    } else if (layout === 'VERT') {
      ctx.moveTo(cx0, cy0);
      ctx.lineTo(cx0, cy1);
    } else {
      ctx.moveTo(cx0, cy0);
      ctx.lineTo(cx1, cy0);
    }
    ctx.stroke();

    // Dashed steel track core
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Corner rivets & end stops
    const rivets: Point2D[] =
      layout === 'RECT'
        ? [
            { x: cx0, y: cy0 },
            { x: cx1, y: cy0 },
            { x: cx1, y: cy1 },
            { x: cx0, y: cy1 },
          ]
        : layout === 'VERT'
          ? [
              { x: cx0, y: cy0 },
              { x: cx0, y: cy1 },
            ]
          : [
              { x: cx0, y: cy0 },
              { x: cx1, y: cy0 },
            ];
    for (const rv of rivets) {
      ctx.beginPath();
      ctx.arc(rv.x, rv.y, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = r.end_cap !== 0 || layout === 'RECT' ? '#FBBF24' : '#FF5A67';
      ctx.fill();
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    if (!isThumbnail) {
      const bx = cx0 + 2;
      const by = cy0 - 15;
      drawRoundedRectPath(ctx, bx - 12, by, 28, 12, 3);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.strokeStyle = '#98B2CC';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '700 8px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`R#${idx}`, bx + 2, by + 6);
    }
    ctx.restore();
  }

  private _drawClimbable(ctx: CanvasRenderingContext2D, kind: 'vine' | 'ladder' | 'rope', c: ClimbableData): void {
    const x = Number(c.x ?? 0);
    const y = Number(c.y ?? 172);
    const n = Math.max(1, Math.floor(Number(c.tile_count ?? 3)));

    if (kind === 'vine') {
      const h = (n - 1) * VINE_STEP + VINE_H;
      ctx.strokeStyle = '#2A8A30';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(x + 8, y + 2);
      for (let yy = y + 8; yy <= y + h - 4; yy += 12) {
        const wave = Math.sin((yy - y) * 0.14) * 3;
        ctx.lineTo(x + 8 + wave, yy);
      }
      ctx.stroke();

      for (let i = 0; i < n; i++) {
        const ly = y + 10 + i * VINE_STEP;
        const side = i % 2 === 0 ? 1 : -1;
        ctx.save();
        ctx.translate(x + 8 + side * 4.5, ly);
        ctx.rotate(side * -0.45);
        ctx.beginPath();
        ctx.ellipse(0, 0, 4.5, 2.4, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#5BE05E';
        ctx.fill();
        ctx.strokeStyle = '#1E5E21';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
      return;
    }

    if (kind === 'ladder') {
      const h = (n - 1) * LADDER_STEP + LADDER_H;
      ctx.strokeStyle = '#8B5128';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x + 3, y);
      ctx.lineTo(x + 3, y + h);
      ctx.moveTo(x + 13, y);
      ctx.lineTo(x + 13, y + h);
      ctx.stroke();

      ctx.strokeStyle = '#DF9E64';
      ctx.lineWidth = 2.2;
      for (let ry = y + 5; ry <= y + h - 4; ry += LADDER_STEP) {
        ctx.beginPath();
        ctx.moveTo(x + 3, ry);
        ctx.lineTo(x + 13, ry);
        ctx.stroke();
      }
      return;
    }

    // rope
    const h = (n - 1) * ROPE_STEP + ROPE_H;
    ctx.strokeStyle = '#D5A967';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x + 8, y);
    ctx.lineTo(x + 8, y + h - 4);
    ctx.stroke();

    ctx.strokeStyle = '#7A5121';
    ctx.lineWidth = 1.3;
    for (let ry = y + 5; ry < y + h - 8; ry += 7) {
      ctx.beginPath();
      ctx.moveTo(x + 6, ry);
      ctx.lineTo(x + 10, ry + 3);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x + 8, y + h - 4, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = '#B8833D';
    ctx.fill();
    ctx.strokeStyle = '#5E3C12';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  private _drawBouncepad(ctx: CanvasRenderingContext2D, bp: BouncepadData): void {
    const x = Number(bp.x ?? 0) + 8;
    const y = FLOOR_Y - 18;
    const capColor = bp.pad_type === 'RED' ? '#EB3B48' : bp.pad_type === 'WOOD' ? '#FFD23F' : '#52CC44';
    const strokeColor = bp.pad_type === 'RED' ? '#7D141C' : bp.pad_type === 'WOOD' ? '#8F5C00' : '#1E6B18';

    // Timber base plate
    drawRoundedRectPath(ctx, x + 2, FLOOR_Y - 4, 28, 4, 1.5);
    ctx.fillStyle = '#5A3A22';
    ctx.fill();

    // Spring coil
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x + 11, y + 7);
    ctx.lineTo(x + 21, y + 10);
    ctx.lineTo(x + 11, y + 13);
    ctx.lineTo(x + 21, y + 15);
    ctx.stroke();

    // Beveled cushioned spring cap
    drawRoundedRectPath(ctx, x + 2, y, 28, 8, 4);
    ctx.fillStyle = capColor;
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(x + 6, y + 1.5, 20, 2);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  private _drawPatrolTrack(
    ctx: CanvasRenderingContext2D,
    x0: number,
    x1: number,
    y: number,
    vx: number,
    color: string,
  ): void {
    const left = Math.min(x0, x1);
    const right = Math.max(x0, x1);
    ctx.save();
    ctx.strokeStyle = `${color}88`;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Endpoint ticks
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(left, y - 4);
    ctx.lineTo(left, y + 4);
    ctx.moveTo(right, y - 4);
    ctx.lineTo(right, y + 4);
    ctx.stroke();

    // Direction chevron near midpoint
    const midX = (left + right) * 0.5;
    const dir = vx >= 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(midX - dir * 3, y - 3);
    ctx.lineTo(midX + dir * 3, y);
    ctx.lineTo(midX - dir * 3, y + 3);
    ctx.stroke();
    ctx.restore();
  }

  private _drawSpider(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    s: SpiderData,
    isHopper: boolean,
    simT: number,
    isThumbnail: boolean,
  ): void {
    let sx = Number(s.x ?? 0);
    const groundY = resolveSpiderGroundY(sx, level);
    const p0 = Number(s.patrol_x0 ?? sx - 48);
    const p1 = Number(s.patrol_x1 ?? sx + 112);
    let vx = Number(s.vx ?? (isHopper ? 52 : 42));
    let hopOffset = 0;

    if (simT > 0) {
      const spd = Math.abs(vx) || 42;
      const minX = Math.min(p0, p1 - 64);
      const maxX = Math.max(minX, p1 - 64);
      const startOff = vx >= 0 ? clamp(sx - minX, 0, maxX - minX) : maxX - minX + clamp(maxX - sx, 0, maxX - minX);
      const sim = pingPong(startOff + spd * simT, 0, maxX - minX);
      sx = minX + sim.pos;
      vx = sim.dir * spd;
      if (isHopper) {
        const cycle = posMod(simT + Number(s.frame_index ?? 0) * 0.4, 1.7);
        const hopDur = 0.72;
        if (cycle < hopDur) {
          const vy0 = -216;
          hopOffset = Math.max(0, -(vy0 * cycle + 0.5 * JSPIDER_GRAVITY * cycle * cycle));
        }
      }
    }

    if (!isThumbnail) {
      this._drawPatrolTrack(ctx, p0, p1, groundY - 4, vx, isHopper ? '#FF7A22' : '#25B6C9');
    }

    const cx = sx + 32;
    const cy = groundY - 11 - hopOffset;
    const dir = vx >= 0 ? 1 : -1;

    // Legs
    ctx.strokeStyle = isHopper ? '#1C2C47' : '#0E4D59';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx - 17, cy + 8);
    ctx.moveTo(cx + 12, cy);
    ctx.lineTo(cx + 17, cy + 8);
    ctx.moveTo(cx - 7, cy + 3);
    ctx.lineTo(cx - 11, cy + 10);
    ctx.moveTo(cx + 7, cy + 3);
    ctx.lineTo(cx + 11, cy + 10);
    ctx.stroke();

    // Beetle shell
    ctx.beginPath();
    ctx.ellipse(cx, cy, 13, 9, 0, 0, Math.PI * 2);
    ctx.fillStyle = isHopper ? '#3B5680' : '#25B6C9';
    ctx.fill();
    ctx.strokeStyle = isHopper ? '#1C2C47' : '#0E4D59';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    if (isHopper) {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 16);
      ctx.lineTo(cx - 5, cy - 7);
      ctx.lineTo(cx + 5, cy - 7);
      ctx.closePath();
      ctx.fillStyle = '#FF7A22';
      ctx.fill();
      ctx.strokeStyle = '#8C3400';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // Eyes facing velocity direction
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx + dir * 5, cy - 2, 2.3, 0, Math.PI * 2);
    ctx.arc(cx + dir * 1.5, cy - 2, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0B1320';
    ctx.beginPath();
    ctx.arc(cx + dir * 5.8, cy - 2, 1, 0, Math.PI * 2);
    ctx.arc(cx + dir * 2.1, cy - 2, 1, 0, Math.PI * 2);
    ctx.fill();
  }

  private _drawBird(
    ctx: CanvasRenderingContext2D,
    b: BirdData,
    isFaster: boolean,
    simT: number,
    isThumbnail: boolean,
  ): void {
    let bx = Number(b.x ?? 0);
    const baseY = Number(b.base_y ?? 64);
    const p0 = Number(b.patrol_x0 ?? bx - 96);
    const p1 = Number(b.patrol_x1 ?? bx + 144);
    let vx = Number(b.vx ?? (isFaster ? -68 : 44));
    const waveAmp = isFaster ? FBIRD_WAVE_AMP : BIRD_WAVE_AMP;
    const waveFreq = isFaster ? FBIRD_WAVE_FREQ : BIRD_WAVE_FREQ;

    if (simT > 0) {
      const spd = Math.abs(vx) || (isFaster ? 68 : 44);
      const span = Math.max(48, p1 - p0 - 48);
      const minX = p0;
      const startOff = vx >= 0 ? clamp(bx - minX, 0, span) : span + clamp(minX + span - bx, 0, span);
      const sim = pingPong(startOff + spd * simT, 0, span);
      bx = minX + sim.pos;
      vx = sim.dir * spd;
    }

    const color = isFaster ? '#D438A8' : '#F28C28';
    if (!isThumbnail) {
      this._drawPatrolTrack(ctx, p0, p1, baseY + 7, vx, color);
      // Sine wave preview curve
      ctx.save();
      ctx.strokeStyle = `${color}55`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      const left = Math.min(p0, p1);
      const right = Math.max(p0, p1);
      for (let wx = left; wx <= right; wx += 12) {
        const wy = baseY + 7 + Math.sin(wx * waveFreq) * waveAmp;
        if (wx === left) ctx.moveTo(wx, wy);
        else ctx.lineTo(wx, wy);
      }
      ctx.stroke();
      ctx.restore();
    }

    const by = simT > 0 ? baseY + Math.sin(bx * waveFreq) * waveAmp : baseY;
    const cx = bx + 24;
    const cy = by + 7;
    const dir = vx >= 0 ? 1 : -1;
    const flap = simT > 0 ? Math.sin(simT * (isFaster ? 16 : 11) + Number(b.frame_index ?? 0)) * 5 : -2;

    // Wing
    ctx.beginPath();
    ctx.moveTo(cx - dir * 3, cy);
    ctx.quadraticCurveTo(cx - dir * 10, cy - 9 + flap, cx - dir * 13, cy + 2 + flap * 0.4);
    ctx.closePath();
    ctx.fillStyle = isFaster ? '#FF8DF6' : '#FFBD59';
    ctx.fill();
    ctx.strokeStyle = isFaster ? '#61124D' : '#7A3A06';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Body
    ctx.beginPath();
    ctx.ellipse(cx, cy, 9.5, 6.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.stroke();

    // Beak
    ctx.beginPath();
    ctx.moveTo(cx + dir * 8.5, cy - 2);
    ctx.lineTo(cx + dir * 14, cy + 0.5);
    ctx.lineTo(cx + dir * 8.5, cy + 3);
    ctx.closePath();
    ctx.fillStyle = isFaster ? '#7AF2FF' : '#FFE047';
    ctx.fill();
    ctx.stroke();

    // Eye
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx + dir * 4.5, cy - 1.5, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(cx + dir * 5.1, cy - 1.5, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }

  private _drawFish(
    ctx: CanvasRenderingContext2D,
    f: FishData,
    isFaster: boolean,
    idx: number,
    simT: number,
    isThumbnail: boolean,
  ): void {
    const fx = Number(f.x ?? 0);
    const p0 = Number(f.patrol_x0 ?? fx - 12);
    const p1 = Number(f.patrol_x1 ?? fx + 12);
    const vx = Number(f.vx ?? (isFaster ? 48 : 38));
    const swimY = fishSwimY();

    if (!isThumbnail) {
      this._drawPatrolTrack(ctx, p0 - 10, p1 + 10, swimY, vx, isFaster ? '#38BDF8' : '#A855F7');
    }

    let cy = swimY;
    let tilt = 0;
    if (simT > 0) {
      const period = isFaster ? 2.1 : 2.6;
      const phase = posMod(simT + idx * 0.58, period);
      const jVy = isFaster ? FFISH_JUMP_VY : FISH_JUMP_VY;
      const airDur = (-2 * jVy) / GRAVITY;
      if (phase < airDur) {
        const yOff = jVy * phase + 0.5 * GRAVITY * phase * phase;
        cy = FLOOR_Y + 20 + yOff;
        const curVy = jVy + GRAVITY * phase;
        tilt = clamp(curVy * 0.0018, -0.7, 0.7);
      } else {
        cy = FLOOR_Y + 26;
      }
    }

    const dir = vx >= 0 ? 1 : -1;
    ctx.save();
    ctx.translate(fx, cy);
    ctx.rotate(dir * tilt);

    // Tail fin
    ctx.beginPath();
    ctx.moveTo(-dir * 8, 0);
    ctx.lineTo(-dir * 15, -6);
    ctx.lineTo(-dir * 13, 0);
    ctx.lineTo(-dir * 15, 6);
    ctx.closePath();
    ctx.fillStyle = '#5EFBFF';
    ctx.fill();
    ctx.strokeStyle = isFaster ? '#0F3573' : '#3E1878';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Body
    ctx.beginPath();
    ctx.ellipse(0, 0, 10, 6.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = isFaster ? '#2672E0' : '#8B4CE0';
    ctx.fill();
    ctx.stroke();

    // Eye
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(dir * 5, -1.5, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.arc(dir * 5.6, -1.5, 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private _drawAxeTrap(ctx: CanvasRenderingContext2D, a: AxeTrapData, simT: number, isThumbnail: boolean): void {
    const px = Number(a.pillar_x ?? 0) + 24;
    const py = axeTrapY(a) + 4;
    const armLen = 42;
    const isSpin = String(a.mode || 'PENDULUM').toUpperCase() === 'SPIN';

    // Full pendulum / spin sweep overlay
    if (!isThumbnail) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 92, 92, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      if (isSpin) {
        ctx.arc(px, py, armLen, 0, Math.PI * 2);
      } else {
        const rad = (AXE_SWING_AMPLITUDE * Math.PI) / 180;
        ctx.arc(px, py, armLen, Math.PI * 0.5 - rad, Math.PI * 0.5 + rad);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    const deg =
      simT > 0
        ? isSpin
          ? (simT * AXE_SPIN_SPEED) % 360
          : AXE_SWING_AMPLITUDE * Math.sin(((Math.PI * 2) / AXE_SWING_PERIOD) * simT)
        : 0;
    const angleRad = (deg * Math.PI) / 180;

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angleRad);

    // Shaft
    ctx.strokeStyle = '#825132';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, armLen - 6);
    ctx.stroke();

    // Double battle-axe blade
    ctx.beginPath();
    ctx.moveTo(-14, armLen - 14);
    ctx.quadraticCurveTo(0, armLen - 4, 14, armLen - 14);
    ctx.lineTo(11, armLen + 4);
    ctx.quadraticCurveTo(0, armLen + 9, -11, armLen + 4);
    ctx.closePath();
    ctx.fillStyle = '#E2E8F0';
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.restore();

    // Bronze pivot hub
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#C99642';
    ctx.fill();
    ctx.strokeStyle = '#5A3912';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  private _drawCircularSaw(
    ctx: CanvasRenderingContext2D,
    s: CircularSawData,
    simT: number,
    isThumbnail: boolean,
  ): void {
    let sx = Number(s.x ?? 0);
    const sy = circularSawY(s);
    const p0 = Number(s.patrol_x0 ?? sx);
    const p1 = Number(s.patrol_x1 ?? sx + 96);
    let dir = Number(s.direction ?? 1) >= 0 ? 1 : -1;

    if (simT > 0) {
      const minX = Math.min(p0, p1);
      const maxX = Math.max(p0, p1);
      const span = Math.max(0, maxX - minX);
      if (span > 0) {
        const startOff = dir >= 0 ? clamp(sx - minX, 0, span) : span + clamp(maxX - sx, 0, span);
        const sim = pingPong(startOff + SAW_PATROL_SPEED * simT, 0, span);
        sx = minX + sim.pos;
        dir = sim.dir;
      }
    }

    if (!isThumbnail) {
      this._drawPatrolTrack(ctx, p0, p1 + 32, sy + 16, dir, '#94A3B8');
    }

    const cx = sx + 16;
    const cy = sy + 16;
    const rot = simT > 0 ? ((simT * SAW_SPIN_DEG_PER_SEC) * Math.PI) / 180 : 0;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);

    // Saw teeth circle
    const teeth = 14;
    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const a = (i * Math.PI) / teeth;
      const r = i % 2 === 0 ? 15.5 : 11.5;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#CBD5E1';
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Bronze center hub
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#D09E48';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private _drawSpikeRow(ctx: CanvasRenderingContext2D, sr: { x: number; y: number; tile_count?: number }): void {
    const x = Number(sr.x ?? 0);
    const y = Number(sr.y ?? FLOOR_Y - SPIKE_TILE_H);
    const tc = Math.max(1, Math.floor(Number(sr.tile_count ?? 1)));
    const w = tc * SPIKE_TILE_W;

    ctx.fillStyle = '#525D6C';
    ctx.fillRect(x, y + 12, w, 4);
    for (let i = 0; i < tc; i++) {
      const sx = x + i * SPIKE_TILE_W;
      ctx.beginPath();
      ctx.moveTo(sx + 1, y + 12);
      ctx.lineTo(sx + SPIKE_TILE_W * 0.5, y);
      ctx.lineTo(sx + SPIKE_TILE_W - 1, y + 12);
      ctx.closePath();
      ctx.fillStyle = '#E2E8F0';
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  private _drawSpikePlatform(ctx: CanvasRenderingContext2D, sp: { x: number; y: number; tile_count?: number }): void {
    const x = Number(sp.x ?? 0);
    const y = Number(sp.y ?? 84);
    const tc = Math.max(2, Math.floor(Number(sp.tile_count ?? 3)));
    const w = tc * SPIKE_TILE_W;

    // Iron girder bar
    drawRoundedRectPath(ctx, x, y, w, 11, 2);
    ctx.fillStyle = '#475569';
    ctx.fill();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Upward spike teeth
    for (let i = 0; i < tc; i++) {
      const sx = x + i * SPIKE_TILE_W;
      ctx.beginPath();
      ctx.moveTo(sx + 1, y);
      ctx.lineTo(sx + SPIKE_TILE_W * 0.5, y - 15);
      ctx.lineTo(sx + SPIKE_TILE_W - 1, y);
      ctx.closePath();
      ctx.fillStyle = '#CBD5E1';
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  private _drawSpikeBlock(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    sb: SpikeBlockData,
    simT: number,
    isThumbnail: boolean,
  ): void {
    const rail = level.rails?.[Math.floor(Number(sb.rail_index ?? 0))];
    const invalidRail = !rail || sb.rail_index < 0 || sb.rail_index >= (level.rails?.length ?? 0);
    const cpos = evalSimRailPositionPx(rail, Number(sb.t_offset ?? 0), Number(sb.speed ?? 2.8), simT);

    if (!isThumbnail) {
      const staticPt = evalRailPositionPx(rail, Number(sb.t_offset ?? 0));
      ctx.save();
      ctx.strokeStyle = invalidRail ? '#FF4D5A' : 'rgba(167, 139, 250, 0.75)';
      ctx.lineWidth = invalidRail ? 2 : 1.3;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cpos.x, cpos.y);
      ctx.lineTo(staticPt.x, staticPt.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (invalidRail) {
        ctx.fillStyle = '#FF4D5A';
        ctx.font = '700 8px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`BAD R#${sb.rail_index}`, cpos.x, cpos.y - 16);
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(cpos.x, cpos.y);
    ctx.rotate(simT * 2.4);

    // 4 directional spikes
    const dirs = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
    for (const a of dirs) {
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(-4, -7);
      ctx.lineTo(0, -14);
      ctx.lineTo(4, -7);
      ctx.closePath();
      ctx.fillStyle = '#E2E8F0';
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();
    }

    // Iron core block
    drawRoundedRectPath(ctx, -7, -7, 14, 14, 2.5);
    ctx.fillStyle = '#475569';
    ctx.fill();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  private _drawFlame(ctx: CanvasRenderingContext2D, x: number, isBlue: boolean, simT: number): void {
    const cx = Number(x ?? 0) + FLOOR_GAP_W * 0.5;
    const base = FLOOR_Y;
    const flicker = simT > 0 ? Math.sin(simT * 14 + x * 0.1) * 4 : 0;
    const h = 34 + flicker;

    ctx.save();
    // Outer flame plume
    ctx.beginPath();
    ctx.moveTo(cx - 10, base);
    ctx.quadraticCurveTo(cx - 12, base - h * 0.45, cx + flicker * 0.35, base - h);
    ctx.quadraticCurveTo(cx + 12, base - h * 0.45, cx + 10, base);
    ctx.closePath();
    ctx.fillStyle = isBlue ? '#1AC8FF' : '#FF6B1A';
    ctx.fill();
    ctx.strokeStyle = isBlue ? '#086694' : '#992800';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Inner bright core
    ctx.beginPath();
    ctx.moveTo(cx - 5, base);
    ctx.quadraticCurveTo(cx - 6, base - h * 0.32, cx, base - h * 0.65);
    ctx.quadraticCurveTo(cx + 6, base - h * 0.32, cx + 5, base);
    ctx.closePath();
    ctx.fillStyle = isBlue ? '#EAFFFF' : '#FFF4B8';
    ctx.fill();
    ctx.restore();
  }

  private _drawCoin(ctx: CanvasRenderingContext2D, c: Point2D, simT: number): void {
    const bob = simT > 0 ? Math.sin(simT * 3.4 + c.x * 0.05) * 2 : 0;
    const cx = Number(c.x ?? 0) + 8;
    const cy = Number(c.y ?? 160) + 8 + bob;

    ctx.beginPath();
    ctx.ellipse(cx, cy, 6.2, 7.6, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#FFDA46';
    ctx.fill();
    ctx.strokeStyle = '#9E6208';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#FFF5B8';
    ctx.fillRect(cx - 1.2, cy - 3.8, 2.4, 7.6);
  }

  private _drawCollectibleStar(
    ctx: CanvasRenderingContext2D,
    s: Point2D,
    kind: 'star_yellow' | 'star_green' | 'star_red',
    simT: number,
  ): void {
    const bob = simT > 0 ? Math.sin(simT * 3 + s.x * 0.04) * 2.2 : 0;
    const cx = Number(s.x ?? 0) + 8;
    const cy = Number(s.y ?? 120) + 8 + bob;
    const fill = kind === 'star_green' ? '#46DE6A' : kind === 'star_red' ? '#F24455' : '#FFD23F';
    const stroke = kind === 'star_green' ? '#166E2E' : kind === 'star_red' ? '#80121E' : '#9E6208';

    drawStarPolygon(ctx, cx, cy, 8.5, 4.1, 5);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  private _drawWonderCoin(ctx: CanvasRenderingContext2D, wc: WonderCoinData, simT: number): void {
    const bob = simT > 0 ? Math.sin(simT * 2.8 + wc.id) * 2.5 : 0;
    const cx = Number(wc.x ?? 0) + 12;
    const cy = Number(wc.y ?? 120) + 12 + bob;

    // Aurora outer halo ring
    ctx.beginPath();
    ctx.arc(cx, cy, 13.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(240, 98, 255, 0.72)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 10.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFE047';
    ctx.fill();
    ctx.strokeStyle = '#A64BE0';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    drawStarPolygon(ctx, cx, cy, 6.2, 3, 5);
    ctx.fillStyle = '#D946EF';
    ctx.fill();

    // #id badge
    ctx.fillStyle = '#1E1B4B';
    ctx.fillRect(cx - 7, cy + 7, 14, 9);
    ctx.fillStyle = '#F5D0FE';
    ctx.font = '800 7.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${wc.id ?? 1}`, cx, cy + 11.5);
  }

  private _drawWonderBud(ctx: CanvasRenderingContext2D, wb: WonderBudData, simT: number): void {
    const x = Number(wb.x ?? 0);
    const y = Number(wb.y ?? 232);
    const cx = x + 11;
    const sway = simT > 0 ? Math.sin(simT * 3 + x * 0.05) * 1.6 : 0;
    const reward = wb.reward || 'coins';
    const petalColor = reward === 'bounce' ? '#46E06B' : reward === 'sparkle' ? '#F46EE0' : '#FFD23F';
    const badgeChar = reward === 'bounce' ? 'B' : reward === 'sparkle' ? 'S' : 'C';

    // Stem
    ctx.strokeStyle = '#36A644';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, y + 21);
    ctx.lineTo(cx + sway, y + 9);
    ctx.stroke();

    // Petals
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(cx + sway + Math.cos(a) * 4, y + 8 + Math.sin(a) * 4, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = petalColor;
      ctx.fill();
      ctx.strokeStyle = '#581C87';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx + sway, y + 8, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF5C2';
    ctx.fill();

    // Reward badge
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(cx - 5, y + 13, 10, 9);
    ctx.fillStyle = petalColor;
    ctx.font = '800 7.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeChar, cx, y + 17.5);
  }

  private _drawWonderFlower(ctx: CanvasRenderingContext2D, wf: Point2D, simT: number): void {
    const cx = Number(wf.x ?? 0) + 13;
    const cy = Number(wf.y ?? 216) + 13 + (simT > 0 ? Math.sin(simT * 2.6) * 2.5 : 0);

    // Aura glow
    const grad = ctx.createRadialGradient(cx, cy, 3, cx, cy, 19);
    grad.addColorStop(0, 'rgba(62, 240, 255, 0.55)');
    grad.addColorStop(1, 'rgba(242, 100, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, 19, 0, Math.PI * 2);
    ctx.fill();

    const rot = simT * 0.7;
    for (let i = 0; i < 5; i++) {
      const a = rot + (i * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * 7.2, cy + Math.sin(a) * 7.2, 4.6, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? '#3EF0FF' : '#F264FF';
      ctx.fill();
      ctx.strokeStyle = '#0C4A6E';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 4.8, 0, Math.PI * 2);
    ctx.fillStyle = '#FFE047';
    ctx.fill();
  }

  private _drawWonderSeed(ctx: CanvasRenderingContext2D, ws: Point2D, simT: number): void {
    const cx = Number(ws.x ?? 0) + 12;
    const cy = Number(ws.y ?? 124) + 12 + (simT > 0 ? Math.sin(simT * 2.8) * 3 : 0);

    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.quadraticCurveTo(cx + 9, cy - 2, cx, cy + 11);
    ctx.quadraticCurveTo(cx - 9, cy - 2, cx, cy - 11);
    ctx.closePath();
    ctx.fillStyle = '#22E6D2';
    ctx.fill();
    ctx.strokeStyle = '#0C6E68';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Inner gold diamond
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4);
    ctx.lineTo(cx + 4, cy);
    ctx.lineTo(cx, cy + 4);
    ctx.lineTo(cx - 4, cy);
    ctx.closePath();
    ctx.fillStyle = '#FFD84A';
    ctx.fill();
  }

  private _drawSecretStash(ctx: CanvasRenderingContext2D, ss: SecretStashData): void {
    const cx = Number(ss.x ?? 0);
    const y = Number(ss.y ?? FLOOR_Y);

    // Golden Ground-Pound chest + ring
    ctx.beginPath();
    ctx.ellipse(cx, y - 2, 10, 3.5, 0, 0, Math.PI * 2);
    ctx.strokeStyle = '#FFE266';
    ctx.lineWidth = 2;
    ctx.stroke();

    drawRoundedRectPath(ctx, cx - 8, y - 14, 16, 11, 2.5);
    ctx.fillStyle = '#B8722B';
    ctx.fill();
    ctx.strokeStyle = '#FFE266';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = '#FFE266';
    ctx.fillRect(cx - 2, y - 10, 4, 3);
  }

  private _drawCheckpoint(ctx: CanvasRenderingContext2D, cp: { x: number; y?: number }): void {
    const x = Number(cp.x ?? 0);
    const y = Number(cp.y ?? FLOOR_Y);

    ctx.strokeStyle = '#5A3921';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - 40);
    ctx.stroke();

    // Pennant flag
    ctx.beginPath();
    ctx.moveTo(x + 1, y - 39);
    ctx.lineTo(x + 15, y - 33);
    ctx.lineTo(x + 1, y - 26);
    ctx.closePath();
    ctx.fillStyle = '#F2524A';
    ctx.fill();
    ctx.strokeStyle = '#7A1D19';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Finial ball
    ctx.beginPath();
    ctx.arc(x, y - 41, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#FFD64A';
    ctx.fill();
  }

  private _drawPlayerStart(ctx: CanvasRenderingContext2D, pt: Point2D, level: LevelData): void {
    const eff = pt.x === 0 && pt.y === 0 ? effectiveSpawn(level) : pt;
    const cx = Number(eff.x ?? 64) + 24;
    const feetY = Number(eff.y ?? FLOOR_Y);

    ctx.save();

    // Stubby rounded dark-crimson feet & arms
    ctx.fillStyle = '#C91F32';
    ctx.strokeStyle = '#7A1020';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(cx - 4.8, feetY - 2.3, 3.6, 2.2, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 4.8, feetY - 2.3, 3.6, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(cx - 10.6, feetY - 10.2, 3.0, 1.8, -0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx + 10.6, feetY - 10.2, 3.0, 1.8, 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Canonical glossy cherry-crimson Mango body silhouette
    const traceBodyPath = () => {
      ctx.beginPath();
      ctx.moveTo(cx, feetY - 24.4);
      ctx.quadraticCurveTo(cx - 11.8, feetY - 26.2, cx - 12.0, feetY - 14.4);
      ctx.quadraticCurveTo(cx - 12.2, feetY - 2.8, cx, feetY - 2.8);
      ctx.quadraticCurveTo(cx + 12.2, feetY - 2.8, cx + 12.0, feetY - 14.4);
      ctx.quadraticCurveTo(cx + 11.8, feetY - 26.2, cx, feetY - 24.4);
      ctx.closePath();
    };

    const bodyGrad = ctx.createRadialGradient(cx - 3.6, feetY - 18.8, 1.5, cx, feetY - 13.8, 14.5);
    bodyGrad.addColorStop(0, '#FF998F');
    bodyGrad.addColorStop(0.42, '#F44955');
    bodyGrad.addColorStop(1, '#9E1427');
    ctx.fillStyle = bodyGrad;
    traceBodyPath();
    ctx.fill();

    // Clipped inner details: peach-pink belly patch, glossy sheen & rosy cheeks
    ctx.save();
    traceBodyPath();
    ctx.clip();

    const bellyGrad = ctx.createLinearGradient(cx, feetY - 11.8, cx, feetY - 2.6);
    bellyGrad.addColorStop(0, '#FFBAA6');
    bellyGrad.addColorStop(1, '#E36458');
    ctx.fillStyle = bellyGrad;
    ctx.beginPath();
    ctx.ellipse(cx + 1.0, feetY - 6.6, 7.2, 4.9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Upper-left specular gloss
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.beginPath();
    ctx.ellipse(cx - 5.6, feetY - 19.6, 3.4, 1.8, -0.58, 0, Math.PI * 2);
    ctx.fill();

    // Soft rosy pink cheeks
    ctx.fillStyle = 'rgba(255, 158, 176, 0.72)';
    ctx.beginPath();
    ctx.ellipse(cx - 6.1, feetY - 11.4, 2.2, 1.25, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 7.4, feetY - 11.6, 2.0, 1.15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp cherry-crimson outline
    ctx.strokeStyle = '#851223';
    ctx.lineWidth = 1.5;
    traceBodyPath();
    ctx.stroke();

    // Large closely-set vertical white oval cartoon eyes (no eyebrows)
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#A81B2D';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.ellipse(cx - 1.8, feetY - 15.8, 2.8, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx + 5.0, feetY - 15.9, 2.5, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Dark pupils
    ctx.fillStyle = '#1B1416';
    ctx.beginPath();
    ctx.ellipse(cx - 1.1, feetY - 15.5, 1.45, 2.25, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 5.5, feetY - 15.6, 1.3, 2.1, 0, 0, Math.PI * 2);
    ctx.fill();

    // Bright white sparkle catchlights
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx - 1.7, feetY - 16.9, 0.85, 0, Math.PI * 2);
    ctx.arc(cx + 4.9, feetY - 17.0, 0.8, 0, Math.PI * 2);
    ctx.fill();

    // Cute small curved closed smile (u-arc)
    ctx.strokeStyle = '#7D1020';
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + 0.4, feetY - 11.4);
    ctx.quadraticCurveTo(cx + 1.9, feetY - 10.0, cx + 3.4, feetY - 11.4);
    ctx.stroke();

    // Single glossy bright-green leaf pointing right
    const leafGrad = ctx.createLinearGradient(cx + 0.4, feetY - 29.2, cx + 10.2, feetY - 24.4);
    leafGrad.addColorStop(0, '#8CF89C');
    leafGrad.addColorStop(0.5, '#46C956');
    leafGrad.addColorStop(1, '#188C42');
    ctx.fillStyle = leafGrad;
    ctx.strokeStyle = '#116631';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(cx + 0.3, feetY - 25.8);
    ctx.quadraticCurveTo(cx + 5.2, feetY - 30.2, cx + 10.2, feetY - 28.0);
    ctx.quadraticCurveTo(cx + 6.4, feetY - 24.0, cx + 0.3, feetY - 25.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(200, 255, 209, 0.82)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(cx + 1.2, feetY - 26.0);
    ctx.quadraticCurveTo(cx + 5.0, feetY - 27.3, cx + 8.5, feetY - 27.6);
    ctx.stroke();

    // Tiny brown curved stem tilting slightly left
    ctx.fillStyle = '#7A3418';
    ctx.strokeStyle = '#48210E';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(cx - 1.0, feetY - 24.1);
    ctx.quadraticCurveTo(cx - 1.3, feetY - 27.8, cx - 3.2, feetY - 29.8);
    ctx.quadraticCurveTo(cx - 2.9, feetY - 31.1, cx - 1.8, feetY - 30.7);
    ctx.quadraticCurveTo(cx + 0.3, feetY - 28.4, cx + 0.9, feetY - 24.1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Start label
    ctx.fillStyle = 'rgba(13, 19, 31, 0.88)';
    drawRoundedRectPath(ctx, cx - 18, feetY - 43, 36, 11, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(244, 73, 85, 0.72)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#FF998F';
    ctx.font = '800 7px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('START', cx, feetY - 37.5);

    ctx.restore();
  }

  private _drawGoalStar(ctx: CanvasRenderingContext2D, pt: Point2D, simT: number): void {
    const x = Number(pt.x ?? 0);
    const y = Number(pt.y ?? 120);
    const cx = x + 12;
    const cy = y + 12 + (simT > 0 ? Math.sin(simT * 2.5) * 2.5 : 0);

    // Celebratory GOAL ribbon banner
    drawRoundedRectPath(ctx, cx - 19, cy - 26, 38, 12, 4);
    ctx.fillStyle = '#78350F';
    ctx.fill();
    ctx.strokeStyle = '#FFD638';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#FFE875';
    ctx.font = '800 7.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GOAL', cx, cy - 20);

    // Crown atop star
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy - 9);
    ctx.lineTo(cx - 7, cy - 15);
    ctx.lineTo(cx - 2.5, cy - 11);
    ctx.lineTo(cx, cy - 16);
    ctx.lineTo(cx + 2.5, cy - 11);
    ctx.lineTo(cx + 7, cy - 15);
    ctx.lineTo(cx + 6, cy - 9);
    ctx.closePath();
    ctx.fillStyle = '#FFE047';
    ctx.fill();
    ctx.strokeStyle = '#9E6208';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Giant Goal Star
    drawStarPolygon(ctx, cx, cy, 12.5, 5.8, 5);
    ctx.fillStyle = '#FFD638';
    ctx.fill();
    ctx.strokeStyle = '#A65E00';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = '#3D2200';
    ctx.beginPath();
    ctx.arc(cx - 2.5, cy - 0.5, 1.3, 0, Math.PI * 2);
    ctx.arc(cx + 2.5, cy - 0.5, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // -------------------------------------------------------------------------
  // Physics Arcs, Ghost Trail, Validation & Interactive Overlays
  // -------------------------------------------------------------------------

  private _drawPhysicsArcs(ctx: CanvasRenderingContext2D, level: LevelData, zoom: number): void {
    const phys = resolveEffectivePhysics(level);
    const lw = clamp(1.6 / Math.min(zoom, 1.4), 1, 2.2);
    const placedPills: Rect2D[] = [];

    type TrajectoryLabelSpec =
      | string
      | { text: string; t?: number; dx?: number; dy?: number; dir?: 1 | -1 };

    const resolvePillPos = (
      prefX: number,
      prefY: number,
      pillW: number,
      pillH: number,
      dir: 1 | -1,
    ): { x: number; y: number } => {
      const pad = 4;
      const minY = 10 + pillH * 0.5;
      const maxY = GAME_H - 12 - pillH * 0.5;
      const toRect = (cx: number, cy: number): Rect2D => ({
        x: cx - pillW * 0.5,
        y: cy - pillH * 0.5,
        w: pillW,
        h: pillH,
      });
      const overlapsPlaced = (r: Rect2D): boolean =>
        placedPills.some(
          (p) =>
            r.x - pad < p.x + p.w &&
            r.x + r.w + pad > p.x &&
            r.y - pad < p.y + p.h &&
            r.y + r.h + pad > p.y,
        );

      const candidates: Array<[number, number]> = [
        [0, 0],
        [0, -16],
        [0, 16],
        [dir * 26, -14],
        [dir * -26, -14],
        [0, -32],
        [0, 32],
        [dir * 52, 0],
        [dir * -52, 0],
        [dir * 38, -28],
        [dir * 38, 28],
        [0, -48],
        [0, 48],
      ];

      for (const [ox, oy] of candidates) {
        const cx = prefX + ox;
        const cy = clamp(prefY + oy, minY, maxY);
        const rect = toRect(cx, cy);
        if (!overlapsPlaced(rect)) {
          placedPills.push(rect);
          return { x: cx, y: cy };
        }
      }

      for (let step = 1; step <= 14; step++) {
        const cx = prefX + dir * step * 16;
        const cy = clamp(prefY - step * (pillH + pad), minY, maxY);
        const rect = toRect(cx, cy);
        if (!overlapsPlaced(rect)) {
          placedPills.push(rect);
          return { x: cx, y: cy };
        }
      }

      const fallbackCy = clamp(prefY, minY, maxY);
      placedPills.push(toRect(prefX, fallbackCy));
      return { x: prefX, y: fallbackCy };
    };

    const drawLandingDiamond = (pt: Point2D, color: string) => {
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(Math.PI * 0.25);
      const d = 4.4;
      ctx.fillStyle = color;
      ctx.fillRect(-d * 0.5, -d * 0.5, d, d);
      ctx.strokeStyle = '#0B1320';
      ctx.lineWidth = 1.1;
      ctx.strokeRect(-d * 0.5, -d * 0.5, d, d);
      ctx.restore();
    };

    const drawTrajectory = (
      arc: TrajectoryResult,
      color: string,
      dashPattern: number[],
      label?: TrajectoryLabelSpec,
      showLanding = true,
    ) => {
      const pts = arc.points;
      if (pts.length < 2) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      if (dashPattern.length > 0) {
        ctx.setLineDash(dashPattern);
        if (dashPattern[0] <= 2.5) {
          ctx.lineCap = 'round';
        }
      }
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineCap = 'butt';

      // Apex marker dot
      ctx.beginPath();
      ctx.arc(arc.apex.x, arc.apex.y, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      // Landing diamond marker
      if (showLanding) {
        drawLandingDiamond(arc.landing, color);
      }

      if (label) {
        const spec = typeof label === 'string' ? { text: label } : label;
        const anchor =
          typeof spec.t === 'number'
            ? pts[clamp(Math.round((pts.length - 1) * spec.t), 0, pts.length - 1)]
            : arc.apex;
        const prefX = anchor.x + (spec.dx ?? 0);
        const prefY = anchor.y + (spec.dy ?? -12);
        const dir: 1 | -1 = spec.dir ?? (pts[pts.length - 1].x >= pts[0].x ? 1 : -1);

        ctx.font = '700 8px system-ui, -apple-system, sans-serif';
        const pillW = Math.ceil(ctx.measureText(spec.text).width) + 8;
        const pillH = 12;
        const pos = resolvePillPos(prefX, prefY, pillW, pillH, dir);

        if (Math.hypot(pos.x - anchor.x, pos.y - anchor.y) > 20) {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.globalAlpha *= 0.45;
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y);
          ctx.lineTo(pos.x, pos.y);
          ctx.stroke();
          ctx.restore();
        }

        drawRoundedRectPath(ctx, pos.x - pillW * 0.5, pos.y - pillH * 0.5, pillW, pillH, 3);
        ctx.fillStyle = 'rgba(13, 19, 31, 0.90)';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.9;
        ctx.stroke();

        ctx.fillStyle = '#F8FAFC';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(spec.text, pos.x, pos.y + 0.5);
      }
      ctx.restore();
    };

    const drawLipEnvelope = (
      lipX: number,
      lipY: number,
      dir: 1 | -1,
      includeRoll: boolean,
      alphaScale: number,
    ) => {
      const walkArc = computeJumpTrajectory(lipX, lipY, dir * phys.walk_max_speed, JUMP_VY, FLOOR_Y);
      const runArc = computeJumpTrajectory(lipX, lipY, dir * phys.run_max_speed, JUMP_VY, FLOOR_Y);
      drawTrajectory(walkArc, `rgba(62, 240, 255, ${(0.82 * alphaScale).toFixed(2)})`, [], {
        text: `Walk ${walkArc.reachPx}px`,
        t: 0.34,
        dx: dir * -8,
        dy: -10,
        dir,
      });
      drawTrajectory(runArc, `rgba(255, 214, 56, ${(0.86 * alphaScale).toFixed(2)})`, [6, 4], {
        text: `Sprint ${runArc.reachPx}px`,
        t: 0.56,
        dx: dir * 10,
        dy: -18,
        dir,
      });
      if (includeRoll) {
        const rollArc = computeJumpTrajectory(
          lipX,
          lipY,
          dir * phys.run_max_speed * ROLL_JUMP_SPEED_MULT,
          JUMP_VY,
          FLOOR_Y,
          { rollCarryMinSpeed: phys.run_max_speed, airFriction: phys.air_friction },
        );
        drawTrajectory(rollArc, `rgba(244, 132, 188, ${(0.88 * alphaScale).toFixed(2)})`, [2, 3.5], {
          text: `Roll ${rollArc.reachPx}px`,
          t: 0.78,
          dx: dir * 20,
          dy: -8,
          dir,
        });
      }
    };

    const drawWallJumpArc = (wallX: number, box: Rect2D, kickDir: 1 | -1) => {
      const kickY = Math.round(box.y + Math.min(box.h - 16, Math.max(24, box.h * 0.48)));
      const slideTopY = Math.min(kickY - 12, box.y + 12);
      const wallCol = 'rgba(110, 231, 183, 0.90)';

      // Wall-slide indicator rail + kickoff dot
      ctx.save();
      ctx.strokeStyle = wallCol;
      ctx.lineWidth = lw * 1.1;
      ctx.beginPath();
      ctx.moveTo(wallX + kickDir * 2.5, slideTopY);
      ctx.lineTo(wallX + kickDir * 2.5, kickY);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(wallX + kickDir * 2.5, kickY, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#6EE7B7';
      ctx.fill();
      ctx.restore();

      const wjArc = computeJumpTrajectory(wallX, kickY, kickDir * WALL_JUMP_VX, WALL_JUMP_VY, FLOOR_Y);
      drawTrajectory(wjArc, wallCol, [7, 3, 2, 3], {
        text: `Wall ${wjArc.reachPx}px`,
        t: 0.52,
        dx: kickDir * 14,
        dy: -12,
        dir: kickDir,
      });
    };

    // Player spawn walk, sprint & roll jump envelopes
    const spawn = effectiveSpawn(level);
    drawLipEnvelope(spawn.x + 24, spawn.y, 1, true, 1.0);

    // Bouncepad parabolic launch envelopes
    const allPads: Array<{ kind: EntityKind; index: number; bp: BouncepadData }> = [
      ...(level.bouncepads_small || []).map((bp, index) => ({ kind: 'bouncepad_small' as EntityKind, index, bp })),
      ...(level.bouncepads_medium || []).map((bp, index) => ({ kind: 'bouncepad_medium' as EntityKind, index, bp })),
      ...(level.bouncepads_high || []).map((bp, index) => ({ kind: 'bouncepad_high' as EntityKind, index, bp })),
    ];
    for (const item of allPads) {
      const isSelected = this.store.selection.some((r) => r.kind === item.kind && r.index === item.index);
      const isHovered = this._hoverRef?.kind === item.kind && this._hoverRef.index === item.index;
      const launchVy = Number(item.bp.launch_vy ?? -410);
      const arc = computeJumpTrajectory(
        item.bp.x + 24,
        FLOOR_Y - 18,
        phys.walk_max_speed * 0.85,
        launchVy,
        FLOOR_Y,
      );
      const alpha = isSelected || isHovered ? 0.92 : 0.36;
      const col =
        item.bp.pad_type === 'RED'
          ? `rgba(255, 92, 108, ${alpha})`
          : item.bp.pad_type === 'WOOD'
            ? `rgba(255, 214, 64, ${alpha})`
            : `rgba(82, 224, 108, ${alpha})`;
      drawTrajectory(
        arc,
        col,
        [5, 4],
        isSelected || isHovered ? `Apex +${arc.maxRisePx}px` : undefined,
        isSelected || isHovered,
      );
    }

    // Selected platform envelopes (Walk + Sprint + Roll from both lips, plus Wall-Jump on tall terraces)
    const selectedPlatforms: EntityRef[] = [];
    for (const ref of this.store.selection) {
      if (!isPlatformSurfaceKind(ref.kind)) continue;
      if (this.store.layerVisible[getEntityLayer(ref.kind)] === false) continue;
      if (!selectedPlatforms.some((r) => sameRef(r, ref))) {
        selectedPlatforms.push(ref);
      }
    }

    for (const ref of selectedPlatforms) {
      const b = getEntityBoundsPx(level, ref);
      if (!b) continue;
      drawLipEnvelope(b.x + b.w, b.y, 1, true, 1.0);
      if (b.x > 8) {
        drawLipEnvelope(b.x, b.y, -1, true, 0.85);
      }
      if (ref.kind === 'platform_terrace' && b.h > WALL_JUMP_MIN_HEIGHT_PX) {
        drawWallJumpArc(b.x + b.w, b, 1);
        if (b.x >= 16) {
          drawWallJumpArc(b.x, b, -1);
        }
      }
    }

    // Hovered (non-selected) platform Walk + Sprint reach envelopes
    if (
      this._hoverRef &&
      isPlatformSurfaceKind(this._hoverRef.kind) &&
      this.store.layerVisible[getEntityLayer(this._hoverRef.kind)] !== false &&
      !selectedPlatforms.some((r) => sameRef(r, this._hoverRef))
    ) {
      const b = getEntityBoundsPx(level, this._hoverRef);
      if (b) {
        drawLipEnvelope(b.x + b.w, b.y, 1, false, 0.9);
        if (b.x > 8) {
          drawLipEnvelope(b.x, b.y, -1, false, 0.78);
        }
      }
    }
  }

  private _drawGhostTrail(ctx: CanvasRenderingContext2D, trail: GhostPoint[], zoom: number): void {
    if (trail.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const baseLw = clamp(2.6 / Math.min(zoom, 1.4), 1.8, 3.4);

    // 1. Speed- and Wonder-colored trail segments with subtle luminescence
    let peakIdx = -1;
    let peakSpeed = 0;
    for (let i = 0; i < trail.length; i++) {
      const spd = Math.hypot(Number(trail[i].vx) || 0, Number(trail[i].vy) || 0);
      if (spd > peakSpeed) {
        peakSpeed = spd;
        peakIdx = i;
      }
    }

    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1];
      const b = trail[i];
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) {
        continue;
      }
      const style = classifyGhostSegmentStyle(b);

      ctx.strokeStyle = style.glow;
      ctx.lineWidth = baseLw * 2.1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y - 8);
      ctx.lineTo(b.x, b.y - 8);
      ctx.stroke();

      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = baseLw;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y - 8);
      ctx.lineTo(b.x, b.y - 8);
      ctx.stroke();
    }

    // 2. Breadcrumb dots + air-arc apex & peak-speed highlights
    let lastDot = trail[0];
    for (let i = 0; i < trail.length; i++) {
      const p = trail[i];
      const prev = i > 0 ? trail[i - 1] : null;
      const isApex = Boolean(prev && !prev.onGround && !p.onGround && prev.vy <= 0 && p.vy > 0);
      const isTakeoff = Boolean(prev && prev.onGround && !p.onGround);
      const isEndpoint = i === 0 || i === trail.length - 1;
      const spaced = Math.hypot(p.x - lastDot.x, p.y - lastDot.y) >= 22;

      if (isEndpoint || isApex || isTakeoff || spaced) {
        const style = classifyGhostSegmentStyle(p);
        const radius = i === trail.length - 1 ? 4.2 : isApex ? 3.2 : 2.1;

        if (isApex) {
          ctx.beginPath();
          ctx.arc(p.x, p.y - 8, 5.5, 0, Math.PI * 2);
          ctx.strokeStyle = style.stroke;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y - 8, radius, 0, Math.PI * 2);
        ctx.fillStyle = style.dot;
        ctx.fill();

        if (i === trail.length - 1 || isApex) {
          ctx.strokeStyle = '#0B111E';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        lastDot = p;
      }
    }

    // 3. Peak-speed beacon when sprinting/rolling (> 225 px/s)
    if (peakIdx >= 0 && peakSpeed > 225 && trail.length >= 3) {
      const peakPt = trail[peakIdx];
      const peakStyle = classifyGhostSegmentStyle(peakPt);
      ctx.beginPath();
      ctx.arc(peakPt.x, peakPt.y - 8, 5.8, 0, Math.PI * 2);
      ctx.strokeStyle = peakStyle.dot;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(peakPt.x, peakPt.y - 8, 3.0, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      if (zoom >= 0.85) {
        this._drawFloatingPill(
          ctx,
          peakPt.x,
          peakPt.y - 24,
          `Peak ${Math.round(peakSpeed)}px/s`,
          peakStyle.stroke,
        );
      }
    }

    ctx.restore();
  }

  private _drawValidationIssues(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    issues: ValidationIssue[],
    nowMs: number,
    zoom: number,
  ): void {
    const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.006);
    const drawnXMarkers = new Set<number>();

    for (const issue of issues) {
      const isErr = issue.severity === 'error';
      const stroke = isErr ? `rgba(255, 77, 90, ${0.45 + 0.55 * pulse})` : `rgba(255, 185, 56, ${0.45 + 0.55 * pulse})`;

      if (issue.ref) {
        const b = getEntityBoundsPx(level, issue.ref);
        if (!b) continue;
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = (2.4 + pulse * 0.8) / Math.min(zoom, 1.5);
        drawRoundedRectPath(ctx, b.x - 3, b.y - 3, b.w + 6, b.h + 6, 4);
        ctx.stroke();

        // Warning / Error badge
        const bx = b.x + b.w + 2;
        const by = b.y - 2;
        ctx.beginPath();
        ctx.arc(bx, by, 6, 0, Math.PI * 2);
        ctx.fillStyle = isErr ? '#FF4D5A' : '#F59E0B';
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 8px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', bx, by + 0.5);
        ctx.restore();
      } else if (Number.isFinite(issue.xPx)) {
        const x = Math.round(issue.xPx!);
        if (drawnXMarkers.has(x)) continue;
        drawnXMarkers.add(x);
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(x, 24);
        ctx.lineTo(x, GAME_H);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private _drawSelectionAndToolOverlays(ctx: CanvasRenderingContext2D, level: LevelData, zoom: number): void {
    const invZoom = 1 / Math.min(zoom, 1.5);

    // Hover outline
    if (this._hoverRef && !this.store.selection.some((s) => sameRef(s, this._hoverRef))) {
      const b = getEntityBoundsPx(level, this._hoverRef);
      if (b) {
        ctx.save();
        const isErase = this.store.tool === 'erase';
        ctx.strokeStyle = isErase ? 'rgba(255, 77, 90, 0.92)' : 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = (isErase ? 2.2 : 1.5) * invZoom;
        drawRoundedRectPath(ctx, b.x - 2, b.y - 2, b.w + 4, b.h + 4, 3);
        ctx.stroke();
        if (isErase) {
          ctx.fillStyle = 'rgba(255, 77, 90, 0.16)';
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Selected entity boxes
    for (const ref of this.store.selection) {
      if (this.store.layerVisible[getEntityLayer(ref.kind)] === false) continue;
      const b = getEntityBoundsPx(level, ref);
      if (!b) continue;
      ctx.save();
      ctx.strokeStyle = '#3EF0FF';
      ctx.lineWidth = 2 * invZoom;
      drawRoundedRectPath(ctx, b.x - 2, b.y - 2, b.w + 4, b.h + 4, 3);
      ctx.stroke();
      ctx.fillStyle = 'rgba(62, 240, 255, 0.08)';
      ctx.fill();
      ctx.restore();
    }

    // Resize handles + Patrol bracket handles for single unlocked selection
    if (this.store.tool === 'select' && this.store.selection.length === 1) {
      const ref = this.store.selection[0];
      if (!this.store.layerLocked[getEntityLayer(ref.kind)] && this.store.layerVisible[getEntityLayer(ref.kind)] !== false) {
        const resizeHandles = getResizeHandlesForEntity(level, ref);
        const hs = clamp(6 / zoom, 4, 8);
        for (const h of resizeHandles) {
          const active = this._hoverHandle?.kind === h.kind || (this._drag?.mode === 'handle' && this._drag.handle === h.kind);
          ctx.save();
          ctx.fillStyle = active ? '#FFD638' : '#FFFFFF';
          ctx.strokeStyle = '#0B1320';
          ctx.lineWidth = 1.4 * invZoom;
          ctx.fillRect(h.x - hs * 0.5, h.y - hs * 0.5, hs, hs);
          ctx.strokeRect(h.x - hs * 0.5, h.y - hs * 0.5, hs, hs);
          ctx.restore();
        }

        const patrolHandles = getPatrolHandlesForEntity(level, ref);
        for (const h of patrolHandles) {
          const active = this._hoverHandle?.kind === h.kind || (this._drag?.mode === 'handle' && this._drag.handle === h.kind);
          ctx.save();
          ctx.translate(h.x, h.y);
          ctx.rotate(Math.PI * 0.25);
          const ds = clamp(6 / zoom, 4.5, 8);
          ctx.fillStyle = active ? '#3EF0FF' : '#FFB938';
          ctx.strokeStyle = '#0B1320';
          ctx.lineWidth = 1.4 * invZoom;
          ctx.fillRect(-ds * 0.5, -ds * 0.5, ds, ds);
          ctx.strokeRect(-ds * 0.5, -ds * 0.5, ds, ds);
          ctx.restore();
        }
      }
    }

    // Smart Alignment Guides
    if (this._drag?.mode === 'move' && this._drag.activeGuides.length > 0) {
      ctx.save();
      for (const g of this._drag.activeGuides) {
        ctx.strokeStyle = g.kind === 'center' ? '#FFD638' : '#3EF0FF';
        ctx.lineWidth = 1.3 * invZoom;
        ctx.setLineDash([4 * invZoom, 3 * invZoom]);
        ctx.beginPath();
        if (g.axis === 'x') {
          ctx.moveTo(g.coord, g.minSpan);
          ctx.lineTo(g.coord, g.maxSpan);
        } else {
          ctx.moveTo(g.minSpan, g.coord);
          ctx.lineTo(g.maxSpan, g.coord);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Handle drag live readout pill
    if (this._drag?.mode === 'handle' && this._drag.badgeText) {
      const b = getEntityBoundsPx(level, this._drag.ref);
      if (b) {
        this._drawFloatingPill(ctx, b.x + b.w * 0.5, b.y - 14, this._drag.badgeText, '#3EF0FF');
      }
    }

    // Marquee selection rectangle
    if (this._drag?.mode === 'marquee') {
      const x = Math.min(this._drag.startWorldX, this._drag.curWorldX);
      const y = Math.min(this._drag.startWorldY, this._drag.curWorldY);
      const w = Math.abs(this._drag.curWorldX - this._drag.startWorldX);
      const h = Math.abs(this._drag.curWorldY - this._drag.startWorldY);
      ctx.save();
      ctx.fillStyle = 'rgba(62, 240, 255, 0.14)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#3EF0FF';
      ctx.lineWidth = 1.5 * invZoom;
      ctx.setLineDash([5 * invZoom, 4 * invZoom]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Coin Arc live preview
    if (this._drag?.mode === 'coin_arc') {
      const { x0, y0, x1, y1, shiftBoost } = this._drag;
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const count = clamp(Math.round(dist / 26) + 1, 3, 18);
      const arcH = shiftBoost ? Math.min(180, Math.round(this._coinArcHeight * 1.45)) : this._coinArcHeight;

      ctx.save();
      ctx.strokeStyle = 'rgba(255, 218, 70, 0.72)';
      ctx.lineWidth = 1.6 * invZoom;
      ctx.setLineDash([4 * invZoom, 4 * invZoom]);
      ctx.beginPath();
      for (let i = 0; i <= 24; i++) {
        const t = i / 24;
        const px = x0 + (x1 - x0) * t;
        const py = clamp(y0 + (y1 - y0) * t - 4 * arcH * t * (1 - t), 16, FLOOR_Y - 12);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const px = Math.max(0, Math.round(x0 + (x1 - x0) * t));
        const py = clamp(Math.round(y0 + (y1 - y0) * t - 4 * arcH * t * (1 - t)), 16, FLOOR_Y - 12);
        ctx.globalAlpha = 0.88;
        this._drawCoin(ctx, { x: px, y: py }, 0);
      }
      this._drawFloatingPill(ctx, (x0 + x1) * 0.5, Math.min(y0, y1) - arcH - 12, `${count} Coins · Arc ${arcH}px`, '#FFD638');
      ctx.restore();
    }

    // Hover ghosts for place / paint / prefab / play_cursor
    if (!this._drag && this._hoverWorld && !this._hoverInRuler) {
      const tool = this.store.tool;
      if (tool === 'place' || tool === 'paint') {
        const sx = this._snapCoord(this._hoverWorld.x, false);
        const sy = this._snapCoord(this._hoverWorld.y, false);
        const kind = this.store.activeBrushKind;
        const spec = ENTITY_CATALOG[kind];
        const preview = spec.createDefault(sx, sy, level);
        const b = spec.getBoundsPx(preview, level);
        ctx.save();
        ctx.globalAlpha = 0.56;
        this._drawEntityData(ctx, level, kind, preview, 0, 0, zoom, true);
        ctx.strokeStyle = spec.accentColor || '#3EF0FF';
        ctx.lineWidth = 1.6 * invZoom;
        ctx.setLineDash([4 * invZoom, 3 * invZoom]);
        ctx.fillStyle = `${spec.accentColor || '#3EF0FF'}20`;
        drawRoundedRectPath(ctx, b.x, b.y, b.w, b.h, 3);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        this._drawFloatingPill(ctx, b.x + b.w * 0.5, b.y - 10, `${spec.shortLabel} (${Math.round(b.x)}, ${Math.round(b.y)})`, '#3EF0FF');
        ctx.restore();
      } else if (tool === 'prefab') {
        this._drawPrefabGhost(ctx, level, this._hoverWorld.x, this._hoverWorld.y, zoom);
      } else if (tool === 'play_cursor') {
        const px = Math.round(this._hoverWorld.x);
        const py = clamp(Math.round(this._hoverWorld.y), 24, FLOOR_Y);
        ctx.save();
        ctx.globalAlpha = 0.88;
        this._drawPlayerStart(ctx, { x: px - 24, y: py }, level);
        ctx.strokeStyle = '#3BE06E';
        ctx.lineWidth = 1.8 * invZoom;
        ctx.beginPath();
        ctx.arc(px, py - 12, 18, 0, Math.PI * 2);
        ctx.stroke();
        this._drawFloatingPill(ctx, px, py - 48, `Play From (${px}, ${py})`, '#3BE06E');
        ctx.restore();
      }
    }

    // Gap Width & Jump-Clearance Dimension Calipers
    this._drawGapClearanceRulers(ctx, level, zoom);
  }

  private _drawGapClearanceRulers(ctx: CanvasRenderingContext2D, level: LevelData, zoom: number): void {
    const phys = resolveEffectivePhysics(level);
    const worldW = worldWidthPx(level);
    const mergedGaps = getMergedFloorGapIntervals(level.floor_gaps, worldW);
    const invZoom = 1 / Math.min(zoom, 1.5);

    interface CaliperSpec {
      x0: number;
      x1: number;
      y0: number;
      y1: number;
      caliperY: number;
      tier: GapReachTier;
    }
    const calipers: CaliperSpec[] = [];
    const addCaliper = (x0: number, x1: number, y0: number, y1: number, caliperY: number) => {
      const gapPx = x1 - x0;
      if (gapPx <= 1) return;
      if (
        calipers.some(
          (c) =>
            Math.abs(c.x0 - x0) <= 2 &&
            Math.abs(c.x1 - x1) <= 2 &&
            Math.abs(c.caliperY - caliperY) <= 18,
        )
      ) {
        return;
      }
      const { tier } = evaluateGapClearance(phys, gapPx, y0, y1);
      calipers.push({ x0, x1, y0, y1, caliperY, tier });
    };

    // 1. Hovered or selected floor_gap(s)
    const gapRefs: EntityRef[] = [];
    if (this._hoverRef?.kind === 'floor_gap') gapRefs.push(this._hoverRef);
    for (const ref of this.store.selection) {
      if (ref.kind === 'floor_gap' && !gapRefs.some((r) => sameRef(r, ref))) {
        gapRefs.push(ref);
      }
    }
    if (gapRefs.length > 0 && this.store.layerVisible.terrain !== false) {
      for (const ref of gapRefs) {
        const mg = mergedGaps.find((g) => g.indices.includes(ref.index));
        if (!mg) continue;
        addCaliper(mg.x0, mg.x1, FLOOR_Y, FLOOR_Y, FLOOR_Y - 14);
      }
    }

    // 2. Dragging or placing platform_* / bridge / float_platform horizontally near neighbors/gaps
    let activeBox: Rect2D | null = null;
    let excludeRefs: EntityRef[] = [];

    if (this._drag?.mode === 'move') {
      const platSel = this.store.selection.filter((r) => isPlatformSurfaceKind(r.kind));
      if (platSel.length > 0) {
        activeBox = getSelectionBoundingBox(level, platSel);
        excludeRefs = this.store.selection;
      }
    } else if (this._drag?.mode === 'handle' && isPlatformSurfaceKind(this._drag.ref.kind)) {
      activeBox = getEntityBoundsPx(level, this._drag.ref);
      excludeRefs = [this._drag.ref];
    } else if (this._drag?.mode === 'place' && isPlatformSurfaceKind(this._drag.kind)) {
      activeBox = getEntityBoundsPx(level, this._drag.ref);
      excludeRefs = [this._drag.ref];
    } else if (
      !this._drag &&
      this._hoverWorld &&
      (this.store.tool === 'place' || this.store.tool === 'paint') &&
      isPlatformSurfaceKind(this.store.activeBrushKind)
    ) {
      const sx = this._snapCoord(this._hoverWorld.x, false);
      const sy = this._snapCoord(this._hoverWorld.y, false);
      const spec = ENTITY_CATALOG[this.store.activeBrushKind];
      const preview = spec.createDefault(sx, sy, level);
      activeBox = spec.getBoundsPx(preview, level);
    }

    if (activeBox) {
      const maxNeighborDist = 420;
      let bestLeft: { box: Rect2D; gap: number; dy: number } | null = null;
      let bestRight: { box: Rect2D; gap: number; dy: number } | null = null;

      for (const ref of listEntityRefs(level)) {
        if (!isPlatformSurfaceKind(ref.kind)) continue;
        if (excludeRefs.some((e) => sameRef(e, ref))) continue;
        if (this.store.layerVisible[getEntityLayer(ref.kind)] === false) continue;
        const nb = getEntityBoundsPx(level, ref);
        if (!nb) continue;
        const dy = Math.abs(nb.y - activeBox.y);

        const gapL = activeBox.x - (nb.x + nb.w);
        if (gapL > 1 && gapL <= maxNeighborDist) {
          if (
            !bestLeft ||
            gapL < bestLeft.gap - 0.5 ||
            (Math.abs(gapL - bestLeft.gap) <= 0.5 && dy < bestLeft.dy)
          ) {
            bestLeft = { box: nb, gap: gapL, dy };
          }
        }

        const gapR = nb.x - (activeBox.x + activeBox.w);
        if (gapR > 1 && gapR <= maxNeighborDist) {
          if (
            !bestRight ||
            gapR < bestRight.gap - 0.5 ||
            (Math.abs(gapR - bestRight.gap) <= 0.5 && dy < bestRight.dy)
          ) {
            bestRight = { box: nb, gap: gapR, dy };
          }
        }
      }

      if (bestLeft) {
        const cy = clamp(Math.min(bestLeft.box.y, activeBox.y) - 10, 24, FLOOR_Y - 18);
        addCaliper(bestLeft.box.x + bestLeft.box.w, activeBox.x, bestLeft.box.y, activeBox.y, cy);
      }
      if (bestRight) {
        const cy = clamp(Math.min(activeBox.y, bestRight.box.y) - 10, 24, FLOOR_Y - 18);
        addCaliper(activeBox.x + activeBox.w, bestRight.box.x, activeBox.y, bestRight.box.y, cy);
      }

      if (this.store.layerVisible.terrain !== false) {
        for (const mg of mergedGaps) {
          if (mg.x0 <= 0) continue;
          const nearHoriz = mg.x0 <= activeBox.x + activeBox.w + 180 && mg.x1 >= activeBox.x - 180;
          if (!nearHoriz) continue;
          const alreadyMeasured = calipers.some(
            (c) => Math.abs(c.x0 - mg.x0) <= 2 && Math.abs(c.x1 - mg.x1) <= 2,
          );
          if (!alreadyMeasured) {
            addCaliper(mg.x0, mg.x1, FLOOR_Y, FLOOR_Y, FLOOR_Y - 14);
          }
        }
      }
    }

    const placedCaliperPills: Rect2D[] = [];
    for (const cal of calipers) {
      this._drawBlueprintCaliper(
        ctx,
        cal.x0,
        cal.x1,
        cal.y0,
        cal.y1,
        cal.caliperY,
        cal.tier,
        invZoom,
        placedCaliperPills,
      );
    }
  }

  private _drawBlueprintCaliper(
    ctx: CanvasRenderingContext2D,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    caliperY: number,
    tier: GapReachTier,
    invZoom: number,
    placedPills: Rect2D[],
  ): void {
    const gapPx = x1 - x0;
    if (gapPx <= 1) return;

    const stroke = tier === 'emerald' ? '#34D399' : tier === 'amber' ? '#FBBF24' : '#FB7185';
    const bandFill =
      tier === 'emerald'
        ? 'rgba(16, 185, 129, 0.12)'
        : tier === 'amber'
          ? 'rgba(245, 158, 11, 0.14)'
          : 'rgba(244, 63, 94, 0.14)';
    const textColor = tier === 'emerald' ? '#A7F3D0' : tier === 'amber' ? '#FDE68A' : '#FECDD3';

    ctx.save();

    // Subtle shaded clearance span
    const bandBottom = Math.max(y0, y1, caliperY + 6);
    ctx.fillStyle = bandFill;
    ctx.fillRect(x0, caliperY, gapPx, bandBottom - caliperY);

    // Witness extension dashed lines down to both entity surfaces
    ctx.strokeStyle = stroke;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1.0 * invZoom;
    ctx.setLineDash([3 * invZoom, 3 * invZoom]);
    ctx.beginPath();
    if (Math.abs(y0 - caliperY) > 2) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0, caliperY);
    }
    if (Math.abs(y1 - caliperY) > 2) {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1, caliperY);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Main horizontal dimension line
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.6 * invZoom;
    ctx.beginPath();
    ctx.moveTo(x0, caliperY);
    ctx.lineTo(x1, caliperY);
    ctx.stroke();

    // Perpendicular end serifs
    const serifH = 5;
    ctx.beginPath();
    ctx.moveTo(x0, caliperY - serifH);
    ctx.lineTo(x0, caliperY + serifH);
    ctx.moveTo(x1, caliperY - serifH);
    ctx.lineTo(x1, caliperY + serifH);
    ctx.stroke();

    // Sharp caliper arrowheads pointing outward
    const arrowLen = Math.min(5.5, gapPx * 0.28);
    const arrowHalfH = 2.8;
    ctx.fillStyle = stroke;
    ctx.beginPath();
    ctx.moveTo(x0, caliperY);
    ctx.lineTo(x0 + arrowLen, caliperY - arrowHalfH);
    ctx.lineTo(x0 + arrowLen, caliperY + arrowHalfH);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(x1, caliperY);
    ctx.lineTo(x1 - arrowLen, caliperY - arrowHalfH);
    ctx.lineTo(x1 - arrowLen, caliperY + arrowHalfH);
    ctx.closePath();
    ctx.fill();

    // Precision dimension pill reading e.g. "96px · 2.0t", nudged if overlapping another caliper pill
    const label = `${Math.round(gapPx)}px · ${(gapPx / TILE_SIZE).toFixed(1)}t`;
    const cx = (x0 + x1) * 0.5;
    ctx.font = '700 8px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
    const pillW = Math.ceil(ctx.measureText(label).width) + 10;
    const pillH = 13;
    let py = Math.max(10, caliperY - 11);
    for (let step = 0; step < 6; step++) {
      const candidate: Rect2D = { x: cx - pillW * 0.5, y: py - pillH * 0.5, w: pillW, h: pillH };
      const collides = placedPills.some(
        (p) =>
          candidate.x - 3 < p.x + p.w &&
          candidate.x + candidate.w + 3 > p.x &&
          candidate.y - 3 < p.y + p.h &&
          candidate.y + candidate.h + 3 > p.y,
      );
      if (!collides) {
        placedPills.push(candidate);
        break;
      }
      py = Math.max(10, py - (pillH + 4));
    }

    drawRoundedRectPath(ctx, cx - pillW * 0.5, py - pillH * 0.5, pillW, pillH, 3.5);
    ctx.fillStyle = 'rgba(11, 17, 30, 0.94)';
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.0;
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, py + 0.5);

    ctx.restore();
  }

  private _drawRulers(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    cssW: number,
    cssH: number,
    camX: number,
    camY: number,
    zoom: number,
  ): void {
    this._bookmarkPipRects = [];
    if (cssW <= RULER_LEFT_W + 16 || cssH <= RULER_TOP_H + 16) return;

    const topH = RULER_TOP_H;
    const leftW = RULER_LEFT_W;
    const screens = screenCount(level);
    const worldW = worldWidthPx(level);
    const worldToScreenX = (wx: number) => (wx - camX) * zoom + cssW * 0.5;
    const worldToScreenY = (wy: number) => (wy - camY) * zoom + cssH * 0.5;

    ctx.save();

    // ---------------------------------------------------------------------
    // 1. Top Horizontal Ruler (world px, S1..Sn, 48px ticks, hover X, bookmarks)
    // ---------------------------------------------------------------------
    ctx.save();
    ctx.beginPath();
    ctx.rect(leftW, 0, cssW - leftW, topH);
    ctx.clip();

    ctx.fillStyle = 'rgba(11, 17, 30, 0.94)';
    ctx.fillRect(leftW, 0, cssW - leftW, topH);

    const viewWorldLeft = camX + (leftW - cssW * 0.5) / zoom;
    const viewWorldRight = camX + (cssW - cssW * 0.5) / zoom;

    // Live golden cursor highlight band on top ruler
    if (this._hoverWorld) {
      const hx = worldToScreenX(this._hoverWorld.x);
      if (hx >= leftW && hx <= cssW) {
        ctx.fillStyle = 'rgba(255, 214, 56, 0.16)';
        ctx.fillRect(hx - 10, 0, 20, topH);
      }
    }

    // 16px micro ticks when zoomed in
    if (16 * zoom >= 6) {
      const mx0 = Math.floor(viewWorldLeft / 16) * 16;
      const mx1 = Math.ceil(viewWorldRight / 16) * 16;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.20)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let wx = mx0; wx <= mx1; wx += 16) {
        if (wx % TILE_SIZE === 0) continue;
        const sx = Math.round(worldToScreenX(wx)) + 0.5;
        ctx.moveTo(sx, topH - 3);
        ctx.lineTo(sx, topH);
      }
      ctx.stroke();
    }

    // 48px minor tile ticks
    if (TILE_SIZE * zoom >= 6) {
      const tx0 = Math.floor(viewWorldLeft / TILE_SIZE) * TILE_SIZE;
      const tx1 = Math.ceil(viewWorldRight / TILE_SIZE) * TILE_SIZE;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let wx = tx0; wx <= tx1; wx += TILE_SIZE) {
        const sx = Math.round(worldToScreenX(wx)) + 0.5;
        ctx.moveTo(sx, topH - 5.5);
        ctx.lineTo(sx, topH);
      }
      ctx.stroke();
    }

    // Adaptive major world px labels
    const majorSteps = [48, 96, 192, 400, 800];
    let majorStep = 800;
    for (const candidate of majorSteps) {
      if (candidate * zoom >= 54) {
        majorStep = candidate;
        break;
      }
    }

    ctx.font = '600 8.5px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    const lx0 = Math.max(0, Math.floor(viewWorldLeft / majorStep) * majorStep);
    const lx1 = Math.min(worldW, Math.ceil(viewWorldRight / majorStep) * majorStep);
    for (let wx = lx0; wx <= lx1; wx += majorStep) {
      if (wx % GAME_W === 0) continue; // Screen boundary markers draw S1..Sn + px cleanly
      const sx = worldToScreenX(wx);
      const nearScreenEdge = Math.abs((wx % GAME_W) * zoom) < 34 || Math.abs((GAME_W - (wx % GAME_W)) * zoom) < 28;
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(sx) + 0.5, topH - 9);
      ctx.lineTo(Math.round(sx) + 0.5, topH);
      ctx.stroke();
      if (!nearScreenEdge) {
        ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
        ctx.fillText(String(wx), sx + 3, 4);
      }
    }

    // S1..Sn screen markers & world px
    for (let i = 0; i <= screens; i++) {
      const wx = i * GAME_W;
      if (wx < viewWorldLeft - 60 || wx > viewWorldRight + 20) continue;
      const sx = worldToScreenX(wx);
      const isBound = i === 0 || i === screens;
      ctx.strokeStyle = isBound ? 'rgba(255, 195, 74, 0.85)' : 'rgba(62, 240, 255, 0.72)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(Math.round(sx) + 0.5, 0);
      ctx.lineTo(Math.round(sx) + 0.5, topH);
      ctx.stroke();

      if (i < screens) {
        const sLabel = GAME_W * zoom >= 95 ? `S${i + 1} ${wx}` : `S${i + 1}`;
        ctx.fillStyle = '#3EF0FF';
        ctx.font = '700 8.5px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
        ctx.fillText(sLabel, sx + 3, 3.5);
      } else {
        ctx.fillStyle = '#FFB938';
        ctx.font = '700 8.5px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
        ctx.fillText(`${wx}`, sx + 3, 3.5);
      }
    }

    // Camera Bookmark Pips (slots 1..5)
    for (const bm of this.store.listCameraBookmarks()) {
      const bx = worldToScreenX(bm.xPx);
      if (bx < leftW + 2 || bx > cssW - 2) continue;
      const pipW = 14;
      const pipH = 12;
      const px = clamp(Math.round(bx - pipW * 0.5), leftW + 2, cssW - pipW - 2);
      const py = 2;
      const isHovered = this._hoverBookmarkSlot === bm.slot;
      const isActiveCam = Math.abs(bm.xPx - camX) <= 14 && Math.abs(bm.zoom - zoom) <= 0.08;
      const accent = isHovered || isActiveCam ? '#FFB938' : '#3CE6D2';

      drawRoundedRectPath(ctx, px, py, pipW, pipH, 3);
      ctx.fillStyle = isHovered || isActiveCam ? 'rgba(255, 185, 56, 0.24)' : 'rgba(13, 21, 38, 0.94)';
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.font = '800 8px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(bm.slot), px + pipW * 0.5, py + pipH * 0.5 + 0.5);

      this._bookmarkPipRects.push({ slot: bm.slot, x: px, y: py, w: pipW, h: pipH });
    }

    // Golden live hover cursor X tick & triangle indicator
    if (this._hoverWorld) {
      const hx = worldToScreenX(this._hoverWorld.x);
      if (hx >= leftW && hx <= cssW) {
        ctx.strokeStyle = '#FFD638';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(hx, 0);
        ctx.lineTo(hx, topH);
        ctx.stroke();

        ctx.fillStyle = '#FFD638';
        ctx.beginPath();
        ctx.moveTo(hx - 4, topH - 6);
        ctx.lineTo(hx + 4, topH - 6);
        ctx.lineTo(hx, topH);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Bottom hairline border of top ruler
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.30)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftW, topH - 0.5);
    ctx.lineTo(cssW, topH - 0.5);
    ctx.stroke();
    ctx.restore();

    // ---------------------------------------------------------------------
    // 2. Left Vertical Ruler (world Y ticks 0..300 + FL=252 + hover Y triangle)
    // ---------------------------------------------------------------------
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, topH, leftW, cssH - topH);
    ctx.clip();

    ctx.fillStyle = 'rgba(11, 17, 30, 0.94)';
    ctx.fillRect(0, topH, leftW, cssH - topH);

    const viewWorldTop = camY + (topH - cssH * 0.5) / zoom;
    const viewWorldBottom = camY + (cssH - cssH * 0.5) / zoom;

    if (this._hoverWorld) {
      const hy = worldToScreenY(this._hoverWorld.y);
      if (hy >= topH && hy <= cssH) {
        ctx.fillStyle = 'rgba(255, 214, 56, 0.16)';
        ctx.fillRect(0, hy - 8, leftW, 16);
      }
    }

    // Minor 16px Y ticks
    if (16 * zoom >= 6) {
      const my0 = Math.max(-48, Math.floor(viewWorldTop / 16) * 16);
      const my1 = Math.min(GAME_H + 48, Math.ceil(viewWorldBottom / 16) * 16);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let wy = my0; wy <= my1; wy += 16) {
        const sy = Math.round(worldToScreenY(wy)) + 0.5;
        ctx.moveTo(leftW - 3.5, sy);
        ctx.lineTo(leftW, sy);
      }
      ctx.stroke();
    }

    // Major Y ticks (0..300px + FL=252)
    const yTicks: Array<{ wy: number; label: string; color: string; tickLen: number }> = [
      { wy: 0, label: '0', color: '#CBD5E1', tickLen: 7 },
      { wy: 48, label: '48', color: '#94A3B8', tickLen: 6 },
      { wy: 96, label: '96', color: '#94A3B8', tickLen: 6 },
      { wy: 144, label: '144', color: '#94A3B8', tickLen: 6 },
      { wy: 192, label: '192', color: '#94A3B8', tickLen: 6 },
      { wy: 240, label: '240', color: '#94A3B8', tickLen: 5 },
      { wy: FLOOR_Y, label: 'FL', color: '#4ADE80', tickLen: 8 },
      { wy: GAME_H, label: '300', color: '#FB7185', tickLen: 8 },
    ];

    ctx.font = '600 8px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (const tk of yTicks) {
      if (tk.wy < viewWorldTop - 16 || tk.wy > viewWorldBottom + 16) continue;
      const sy = worldToScreenY(tk.wy);
      ctx.strokeStyle = tk.color;
      ctx.lineWidth = tk.wy === FLOOR_Y || tk.wy === GAME_H ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(leftW - tk.tickLen, Math.round(sy) + 0.5);
      ctx.lineTo(leftW, Math.round(sy) + 0.5);
      ctx.stroke();

      // Skip '240' text label when zoomed out so it never collides with 'FL' (252)
      if (tk.wy === 240 && Math.abs(FLOOR_Y - 240) * zoom < 12) continue;
      if (tk.wy !== FLOOR_Y && tk.wy !== GAME_H && tk.wy !== 0 && TILE_SIZE * zoom < 18) continue;

      ctx.fillStyle = tk.color;
      ctx.fillText(tk.label, leftW - tk.tickLen - 2, sy);
    }

    // Live hover cursor Y triangle indicator
    if (this._hoverWorld) {
      const hy = worldToScreenY(this._hoverWorld.y);
      if (hy >= topH && hy <= cssH) {
        ctx.strokeStyle = '#FFD638';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, hy);
        ctx.lineTo(leftW, hy);
        ctx.stroke();

        ctx.fillStyle = '#FFD638';
        ctx.beginPath();
        ctx.moveTo(leftW - 6, hy - 4);
        ctx.lineTo(leftW, hy);
        ctx.lineTo(leftW - 6, hy + 4);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Right hairline border of left ruler
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.30)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftW - 0.5, topH);
    ctx.lineTo(leftW - 0.5, cssH);
    ctx.stroke();
    ctx.restore();

    // ---------------------------------------------------------------------
    // 3. Top-Left Origin Box
    // ---------------------------------------------------------------------
    ctx.fillStyle = '#0B111E';
    ctx.fillRect(0, 0, leftW, topH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.30)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftW - 0.5, 0);
    ctx.lineTo(leftW - 0.5, topH);
    ctx.moveTo(0, topH - 0.5);
    ctx.lineTo(leftW, topH - 0.5);
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 8px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('px', leftW * 0.5, topH * 0.5 + 0.5);

    ctx.restore();
  }

  private _drawBottomRightHud(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    cssW: number,
    cssH: number,
    zoom: number,
  ): void {
    if (cssW < 180 || cssH < 80) return;
    const zoomPct = Math.round(zoom * 100);
    const screens = screenCount(level);

    let hudText: string;
    let dotColor: string;
    if (this._hoverWorld) {
      const wx = Math.round(this._hoverWorld.x);
      const wy = Math.round(this._hoverWorld.y);
      const screenIdx = clamp(Math.floor(wx / GAME_W) + 1, 1, screens);
      hudText = `X: ${wx}px · Y: ${wy}px · S${screenIdx} · ${zoomPct}%`;
      dotColor = '#3EF0FF';
    } else {
      hudText = `Course Fit · ${zoomPct}%`;
      dotColor = '#FBBF24';
    }

    ctx.save();
    ctx.font = '600 11px ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
    const textW = Math.ceil(ctx.measureText(hudText).width);
    const pillW = textW + 28;
    const pillH = 24;
    const px = cssW - pillW - 10;
    const py = cssH - pillH - 10;

    drawRoundedRectPath(ctx, px, py, pillW, pillH, 12);
    ctx.fillStyle = 'rgba(11, 17, 30, 0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(62, 240, 255, 0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px + 11, py + pillH * 0.5, 3, 0, Math.PI * 2);
    ctx.fillStyle = dotColor;
    ctx.fill();

    ctx.fillStyle = '#E2E8F0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(hudText, px + 19, py + pillH * 0.5 + 0.5);
    ctx.restore();
  }

  private _drawPrefabGhost(
    ctx: CanvasRenderingContext2D,
    level: LevelData,
    worldX: number,
    worldY: number,
    zoom: number,
  ): void {
    const prefab = ARCHITECTURAL_PREFABS.find((p) => p.id === this.store.activePrefabId);
    if (!prefab) return;
    const dx = this._snapCoord(worldX, false);
    const effY = Math.abs(worldY - FLOOR_Y) <= 32 ? FLOOR_Y : this._snapCoord(worldY, false);
    const dy = Math.round(effY - FLOOR_Y);
    const clampY = (y: number, min = 24, max = FLOOR_Y - 12) => clamp(Math.round(y + dy), min, max);

    ctx.save();
    ctx.globalAlpha = 0.58;

    const previewRails: RailData[] = (prefab.rails || []).map((r) => ({
      ...r,
      x: Math.max(0, Math.round(r.x + dx)),
      y: clampY(r.y, 24, FLOOR_Y - 24),
    }));
    const previewLevel: LevelData = { ...level, rails: previewRails };

    previewRails.forEach((r, idx) => this._drawRail(ctx, r, idx, true));
    for (const gx of prefab.floor_gaps || []) {
      this._drawEntityData(ctx, previewLevel, 'floor_gap', Math.max(0, Math.round(gx + dx)), 0, 0, zoom, true);
    }
    for (const p of prefab.platforms || []) {
      this._drawPlatform(ctx, { ...p, x: Math.max(0, Math.round(p.x + dx)) }, !isTerracePlatform(p), zoom);
    }
    for (const br of prefab.bridges || []) {
      this._drawBridge(ctx, { ...br, x: Math.max(0, Math.round(br.x + dx)), y: clampY(br.y, 48, FLOOR_Y - 16) });
    }
    for (const fp of prefab.float_platforms || []) {
      const railIdx = fp.mode === 'RAIL' ? Math.max(0, Number(fp.localRailIndex ?? fp.rail_index ?? 0)) : -1;
      this._drawFloatPlatform(
        ctx,
        previewLevel,
        {
          mode: fp.mode,
          x: Math.max(0, Math.round(fp.x + dx)),
          y: clampY(fp.y, 32, FLOOR_Y - 24),
          tile_count: fp.tile_count,
          rail_index: railIdx,
          t_offset: fp.t_offset,
          speed: fp.speed,
        },
        0,
        true,
      );
    }
    for (const v of prefab.vines || []) {
      this._drawClimbable(ctx, 'vine', { ...v, x: Math.round(v.x + dx), y: clampY(v.y, 24, FLOOR_Y - 32) });
    }
    for (const l of prefab.ladders || []) {
      this._drawClimbable(ctx, 'ladder', { ...l, x: Math.round(l.x + dx), y: clampY(l.y, 24, FLOOR_Y - 32) });
    }
    for (const r of prefab.ropes || []) {
      this._drawClimbable(ctx, 'rope', { ...r, x: Math.round(r.x + dx), y: clampY(r.y, 24, FLOOR_Y - 32) });
    }
    for (const s of prefab.circular_saws || []) {
      this._drawCircularSaw(
        ctx,
        {
          ...s,
          x: Math.round(s.x + dx),
          y: clampY(s.y, 24, FLOOR_Y - 32),
          patrol_x0: Math.round(s.patrol_x0 + dx),
          patrol_x1: Math.round(s.patrol_x1 + dx),
        },
        0,
        true,
      );
    }
    for (const a of prefab.axe_traps || []) {
      this._drawAxeTrap(
        ctx,
        { ...a, pillar_x: Math.round(a.pillar_x + dx), y: clampY(a.y, 24, FLOOR_Y - 48) },
        0,
        true,
      );
    }
    for (const sp of prefab.spike_platforms || []) {
      this._drawSpikePlatform(ctx, { ...sp, x: Math.round(sp.x + dx), y: clampY(sp.y, 32, FLOOR_Y - 32) });
    }
    for (const sb of prefab.spike_blocks || []) {
      this._drawSpikeBlock(
        ctx,
        previewLevel,
        { rail_index: sb.localRailIndex, t_offset: sb.t_offset, speed: sb.speed },
        0,
        true,
      );
    }
    for (const sr of prefab.spike_rows || []) {
      this._drawSpikeRow(ctx, { ...sr, x: Math.round(sr.x + dx) });
    }
    for (const bp of [...(prefab.bouncepads_small || []), ...(prefab.bouncepads_medium || []), ...(prefab.bouncepads_high || [])]) {
      this._drawBouncepad(ctx, { ...bp, x: Math.round(bp.x + dx) });
    }
    for (const fl of prefab.blue_flames || []) {
      this._drawFlame(ctx, Math.round(fl.x + dx), true, 0);
    }
    for (const fl of prefab.fire_flames || []) {
      this._drawFlame(ctx, Math.round(fl.x + dx), false, 0);
    }
    for (const c of prefab.coins || []) {
      this._drawCoin(ctx, { x: Math.round(c.x + dx), y: clampY(c.y, 16, FLOOR_Y - 16) }, 0);
    }
    for (const s of prefab.star_yellows || []) {
      this._drawCollectibleStar(ctx, { x: Math.round(s.x + dx), y: clampY(s.y, 16, FLOOR_Y - 24) }, 'star_yellow', 0);
    }
    for (const wc of prefab.wonder_coins || []) {
      this._drawWonderCoin(ctx, { id: 1, x: Math.round(wc.x + dx), y: clampY(wc.y, 16, FLOOR_Y - 24) }, 0);
    }
    for (const wb of prefab.wonder_buds || []) {
      this._drawWonderBud(ctx, { ...wb, x: Math.round(wb.x + dx) }, 0);
    }
    if (prefab.wonder_flower) {
      this._drawWonderFlower(
        ctx,
        { x: Math.round(prefab.wonder_flower.x + dx), y: clampY(prefab.wonder_flower.y, 32, FLOOR_Y - 36) },
        0,
      );
    }

    ctx.globalAlpha = 1;
    ctx.strokeStyle = prefab.accentColor;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(dx, 32 + dy, prefab.widthPx, FLOOR_Y - 32);
    ctx.setLineDash([]);
    this._drawFloatingPill(ctx, dx + prefab.widthPx * 0.5, 24 + dy, prefab.name, prefab.accentColor);
    ctx.restore();
  }

  private _drawFloatingPill(
    ctx: CanvasRenderingContext2D,
    cx: number,
    y: number,
    text: string,
    accent: string,
  ): void {
    ctx.save();
    ctx.font = '700 9px system-ui, -apple-system, sans-serif';
    const w = Math.max(44, ctx.measureText(text).width + 12);
    const h = 15;
    drawRoundedRectPath(ctx, cx - w * 0.5, y - h * 0.5, w, h, 4);
    ctx.fillStyle = 'rgba(13, 19, 31, 0.92)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, y + 0.5);
    ctx.restore();
  }
}

export default BlueprintCanvas;
