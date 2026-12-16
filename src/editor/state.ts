/**
 * Undo/Redo EditorStore, Synchronous Physics Validation & Course Analytics
 * for Super Mango Whimsy Studio.
 */
import {
  BRIDGE_TILE_W,
  FLOOR_GAP_W,
  FLOOR_Y,
  GAME_W,
  SAW_DISPLAY_H,
  SPIKE_TILE_H,
  TILE_SIZE,
  effectiveSpawn,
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
  SpiderData,
  SpikeBlockData,
  WonderBudData,
} from '../level/types';
import { PhysicsWorld, isTerracePlatform } from '../physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../physics/validator';
import {
  ARCHITECTURAL_PREFABS,
  ENTITY_CATALOG,
  LIGHTING_MOOD_META,
  PHYSICS_FIELD_SPECS,
  PHYSICS_PRESETS,
  STARTER_TEMPLATES,
  cloneLevelData,
  cloneWorld1Phase,
  type EntityKind,
  type Rect2D,
} from './catalog';
import {
  appendSegmentToLevel,
  composeFullCourseFromRecipe,
  type AppendSegmentResult,
  type ComposerSegmentId,
  type CourseRecipeId,
} from './composer';

export interface EntityRef {
  kind: EntityKind;
  index: number;
}

export interface EntitySearchItem {
  ref: EntityRef;
  label: string;
  kind: EntityKind;
  category: string;
  xPx: number;
  yPx: number;
  screenIndex: number;
  summary: string;
}

export type LayerId =
  | 'terrain'
  | 'platforms'
  | 'rails_climb'
  | 'enemies'
  | 'hazards'
  | 'collectibles'
  | 'whimsy'
  | 'physics_arcs'
  | 'validation'
  | 'ghost_trail';

export const ALL_LAYERS: readonly LayerId[] = [
  'terrain',
  'platforms',
  'rails_climb',
  'enemies',
  'hazards',
  'collectibles',
  'whimsy',
  'physics_arcs',
  'validation',
  'ghost_trail',
];

export type ToolMode =
  | 'select'
  | 'place'
  | 'paint'
  | 'coin_arc'
  | 'prefab'
  | 'erase'
  | 'pan'
  | 'play_cursor';

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info';
  source: 'overlap' | 'reachability' | 'adjustment' | 'schema';
  message: string;
  ref?: EntityRef;
  xPx?: number;
}

export interface BalanceReportItem {
  status: 'ok' | 'warn' | 'tip';
  category: string;
  message: string;
  xPx?: number;
}

export interface CourseAnalytics {
  totalCoins: number;
  totalStars: number;
  totalWonderCoins: number;
  totalEnemies: number;
  totalHazards: number;
  totalCollectibles: number;
  waterGapCount: number;
  waterGapMax: 8;
  widthPx: number;
  widthMeters: number;
  estimatedParSec: number;
  difficultyScore: number;
  screenIntensity: number[];
  difficultyLabel: string;
}

export interface GhostPoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  onGround: boolean;
  wonder: boolean;
  t: number;
}

export interface HistoryEntryMeta {
  index: number;
  label: string;
  timestampMs: number;
  entityCount: number;
  isCurrent: boolean;
}

export type CameraBookmarkSlot = 1 | 2 | 3 | 4 | 5;

export interface CameraBookmark {
  slot: CameraBookmarkSlot;
  xPx: number;
  yPx: number;
  zoom: number;
  label: string;
}

interface InternalHistoryMeta {
  label: string;
  timestampMs: number;
  entityCount: number;
}

const VALID_BOOKMARK_SLOTS = new Set<number>([1, 2, 3, 4, 5]);

const MAX_UNDO_HISTORY = 200;

const LAYER_MAP: Record<EntityKind, LayerId> = {
  player_start: 'terrain',
  last_star: 'terrain',
  checkpoint: 'terrain',
  floor_gap: 'terrain',
  platform_terrace: 'terrain',
  platform_pillar: 'terrain',
  bridge: 'platforms',
  float_platform: 'platforms',
  bouncepad_small: 'platforms',
  bouncepad_medium: 'platforms',
  bouncepad_high: 'platforms',
  rail: 'rails_climb',
  vine: 'rails_climb',
  ladder: 'rails_climb',
  rope: 'rails_climb',
  spider: 'enemies',
  jumping_spider: 'enemies',
  bird: 'enemies',
  faster_bird: 'enemies',
  fish: 'enemies',
  faster_fish: 'enemies',
  axe_trap: 'hazards',
  circular_saw: 'hazards',
  spike_row: 'hazards',
  spike_platform: 'hazards',
  spike_block: 'hazards',
  blue_flame: 'hazards',
  fire_flame: 'hazards',
  coin: 'collectibles',
  star_yellow: 'collectibles',
  star_green: 'collectibles',
  star_red: 'collectibles',
  wonder_flower: 'whimsy',
  wonder_seed: 'whimsy',
  wonder_coin: 'whimsy',
  wonder_bud: 'whimsy',
  secret_stash: 'whimsy',
};

const ARRAY_STORAGE_KEY: Partial<Record<EntityKind, keyof LevelData>> = {
  floor_gap: 'floor_gaps',
  platform_terrace: 'platforms',
  platform_pillar: 'platforms',
  bridge: 'bridges',
  float_platform: 'float_platforms',
  rail: 'rails',
  bouncepad_small: 'bouncepads_small',
  bouncepad_medium: 'bouncepads_medium',
  bouncepad_high: 'bouncepads_high',
  vine: 'vines',
  ladder: 'ladders',
  rope: 'ropes',
  spider: 'spiders',
  jumping_spider: 'jumping_spiders',
  bird: 'birds',
  faster_bird: 'faster_birds',
  fish: 'fish',
  faster_fish: 'faster_fish',
  axe_trap: 'axe_traps',
  circular_saw: 'circular_saws',
  spike_row: 'spike_rows',
  spike_platform: 'spike_platforms',
  spike_block: 'spike_blocks',
  blue_flame: 'blue_flames',
  fire_flame: 'fire_flames',
  coin: 'coins',
  star_yellow: 'star_yellows',
  star_green: 'star_greens',
  star_red: 'star_reds',
  checkpoint: 'checkpoints',
  wonder_coin: 'wonder_coins',
  wonder_bud: 'wonder_buds',
  secret_stash: 'secret_stashes',
};

export function getEntityLayer(kind: EntityKind): LayerId {
  return LAYER_MAP[kind];
}

const COIN_ARC_KINDS = new Set<EntityKind>([
  'bridge',
  'platform_terrace',
  'platform_pillar',
  'float_platform',
  'floor_gap',
  'bouncepad_small',
  'bouncepad_medium',
  'bouncepad_high',
]);

export function supportsCoinArc(kind: EntityKind): boolean {
  return COIN_ARC_KINDS.has(kind);
}

const GROUND_SNAP_KINDS = new Set<EntityKind>([
  'player_start',
  'last_star',
  'checkpoint',
  'coin',
  'star_yellow',
  'star_green',
  'star_red',
  'wonder_coin',
  'wonder_bud',
  'wonder_flower',
  'wonder_seed',
  'secret_stash',
  'spike_row',
  'circular_saw',
  'bridge',
  'float_platform',
]);

export function canSnapEntityToGround(kind: EntityKind): boolean {
  return GROUND_SNAP_KINDS.has(kind);
}

function ensureArrayProp<T>(level: LevelData, key: keyof LevelData): T[] {
  const cur = level[key];
  if (Array.isArray(cur)) return cur as unknown as T[];
  const arr: T[] = [];
  (level as unknown as Record<string, unknown>)[key] = arr;
  return arr;
}

function normalizeLevelShape(level: LevelData): LevelData {
  level.floor_gaps = Array.isArray(level.floor_gaps)
    ? level.floor_gaps.map((v) => Number(v)).filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
    : [0];
  level.physics = level.physics && typeof level.physics === 'object' ? { ...level.physics } : {};
  const arrayKeys: Array<keyof LevelData> = [
    'rails',
    'platforms',
    'coins',
    'star_yellows',
    'star_greens',
    'star_reds',
    'spiders',
    'jumping_spiders',
    'birds',
    'faster_birds',
    'fish',
    'faster_fish',
    'axe_traps',
    'circular_saws',
    'spike_rows',
    'spike_platforms',
    'spike_blocks',
    'blue_flames',
    'fire_flames',
    'float_platforms',
    'bridges',
    'bouncepads_small',
    'bouncepads_medium',
    'bouncepads_high',
    'vines',
    'ladders',
    'ropes',
    'checkpoints',
    'wonder_coins',
    'wonder_buds',
    'secret_stashes',
  ];
  for (const key of arrayKeys) {
    if (!Array.isArray(level[key])) {
      (level as unknown as Record<string, unknown>)[key] = [];
    }
  }
  return level;
}

function normalizeUniqueIds(items?: Array<{ id?: number }> | null): void {
  if (!Array.isArray(items) || items.length === 0) return;
  const used = new Set<number>();
  let nextId = 1;
  for (const item of items) {
    const id = Math.floor(Number(item?.id ?? 0));
    if (id > 0 && !used.has(id)) {
      item.id = id;
      used.add(id);
      if (id >= nextId) nextId = id + 1;
    } else {
      item.id = 0; // mark for reassignment
    }
  }
  for (const item of items) {
    if (!item.id || item.id <= 0) {
      while (used.has(nextId)) nextId++;
      item.id = nextId;
      used.add(nextId);
      nextId++;
    }
  }
}

export function listEntityRefs(level: LevelData): EntityRef[] {
  const refs: EntityRef[] = [];
  refs.push({ kind: 'player_start', index: 0 });
  if (level.last_star) refs.push({ kind: 'last_star', index: 0 });
  if (level.wonder_flower) refs.push({ kind: 'wonder_flower', index: 0 });
  if (level.wonder_seed) refs.push({ kind: 'wonder_seed', index: 0 });

  (level.floor_gaps || []).forEach((_, index) => refs.push({ kind: 'floor_gap', index }));
  (level.platforms || []).forEach((p, index) =>
    refs.push({ kind: isTerracePlatform(p) ? 'platform_terrace' : 'platform_pillar', index }),
  );

  const simpleArrayKinds: Array<[EntityKind, keyof LevelData]> = [
    ['bridge', 'bridges'],
    ['float_platform', 'float_platforms'],
    ['rail', 'rails'],
    ['bouncepad_small', 'bouncepads_small'],
    ['bouncepad_medium', 'bouncepads_medium'],
    ['bouncepad_high', 'bouncepads_high'],
    ['vine', 'vines'],
    ['ladder', 'ladders'],
    ['rope', 'ropes'],
    ['spider', 'spiders'],
    ['jumping_spider', 'jumping_spiders'],
    ['bird', 'birds'],
    ['faster_bird', 'faster_birds'],
    ['fish', 'fish'],
    ['faster_fish', 'faster_fish'],
    ['axe_trap', 'axe_traps'],
    ['circular_saw', 'circular_saws'],
    ['spike_row', 'spike_rows'],
    ['spike_platform', 'spike_platforms'],
    ['spike_block', 'spike_blocks'],
    ['blue_flame', 'blue_flames'],
    ['fire_flame', 'fire_flames'],
    ['coin', 'coins'],
    ['star_yellow', 'star_yellows'],
    ['star_green', 'star_greens'],
    ['star_red', 'star_reds'],
    ['checkpoint', 'checkpoints'],
    ['wonder_coin', 'wonder_coins'],
    ['wonder_bud', 'wonder_buds'],
    ['secret_stash', 'secret_stashes'],
  ];

  for (const [kind, key] of simpleArrayKinds) {
    const arr = level[key];
    if (Array.isArray(arr)) {
      for (let index = 0; index < arr.length; index++) {
        refs.push({ kind, index });
      }
    }
  }
  return refs;
}

export function getEntityData(level: LevelData, ref: EntityRef): unknown | null {
  if (!ref) return null;
  switch (ref.kind) {
    case 'player_start':
      return { x: level.player_start_x, y: level.player_start_y };
    case 'last_star':
      return level.last_star ?? null;
    case 'wonder_flower':
      return level.wonder_flower ?? null;
    case 'wonder_seed':
      return level.wonder_seed ?? null;
    case 'floor_gap': {
      const gaps = level.floor_gaps || [];
      if (ref.index < 0 || ref.index >= gaps.length) return null;
      return { x: gaps[ref.index] };
    }
    case 'platform_terrace':
    case 'platform_pillar': {
      const p = level.platforms?.[ref.index];
      if (!p) return null;
      return p;
    }
    default: {
      const key = ARRAY_STORAGE_KEY[ref.kind];
      if (!key) return null;
      const arr = level[key];
      if (!Array.isArray(arr) || ref.index < 0 || ref.index >= arr.length) return null;
      return arr[ref.index];
    }
  }
}

export function setEntityData(level: LevelData, ref: EntityRef, data: unknown): boolean {
  if (!ref || data === undefined) return false;
  switch (ref.kind) {
    case 'player_start': {
      const pt = data as Partial<Point2D>;
      if (Number.isFinite(pt.x)) level.player_start_x = Number(pt.x);
      if (Number.isFinite(pt.y)) level.player_start_y = Number(pt.y);
      return true;
    }
    case 'last_star':
      level.last_star = data ? (data as Point2D) : null;
      return true;
    case 'wonder_flower':
      level.wonder_flower = data ? (data as Point2D) : null;
      return true;
    case 'wonder_seed':
      level.wonder_seed = data ? (data as Point2D) : null;
      return true;
    case 'floor_gap': {
      const gaps = ensureArrayProp<number>(level, 'floor_gaps');
      if (ref.index < 0 || ref.index >= gaps.length) return false;
      const gx = typeof data === 'number' ? data : Number((data as { x?: number })?.x);
      if (!Number.isFinite(gx)) return false;
      gaps[ref.index] = Math.max(0, Math.round(gx));
      return true;
    }
    default: {
      const key = ARRAY_STORAGE_KEY[ref.kind];
      if (!key) return false;
      const arr = level[key];
      if (!Array.isArray(arr) || ref.index < 0 || ref.index >= arr.length) return false;
      (arr as unknown[])[ref.index] = data;
      return true;
    }
  }
}

export function deleteEntityAt(level: LevelData, ref: EntityRef): boolean {
  if (!ref) return false;
  switch (ref.kind) {
    case 'player_start':
      return false; // Mango spawn is mandatory; move instead of deleting
    case 'last_star':
      if (!level.last_star) return false;
      level.last_star = null;
      return true;
    case 'wonder_flower':
      if (!level.wonder_flower) return false;
      level.wonder_flower = null;
      return true;
    case 'wonder_seed':
      if (!level.wonder_seed) return false;
      level.wonder_seed = null;
      return true;
    default: {
      const key = ARRAY_STORAGE_KEY[ref.kind];
      if (!key) return false;
      const arr = level[key];
      if (!Array.isArray(arr) || ref.index < 0 || ref.index >= arr.length) return false;
      arr.splice(ref.index, 1);
      if (ref.kind === 'rail') {
        const remaining = arr.length;
        for (const fp of level.float_platforms || []) {
          if (fp.mode !== 'RAIL') continue;
          if (fp.rail_index > ref.index) fp.rail_index -= 1;
          else if (fp.rail_index === ref.index && remaining > 0) {
            fp.rail_index = Math.min(ref.index, remaining - 1);
          }
        }
        for (const sb of level.spike_blocks || []) {
          if (sb.rail_index > ref.index) sb.rail_index -= 1;
          else if (sb.rail_index === ref.index && remaining > 0) {
            sb.rail_index = Math.min(ref.index, remaining - 1);
          }
        }
      }
      return true;
    }
  }
}

export function getEntityBoundsPx(level: LevelData, ref: EntityRef): Rect2D | null {
  const data = getEntityData(level, ref);
  if (data === null) return null;
  const spec = ENTITY_CATALOG[ref.kind];
  if (!spec) return null;
  return spec.getBoundsPx(data, level);
}

function buildEntitySummary(
  kind: EntityKind,
  data: unknown,
  xPx: number,
  yPx: number,
  screenIndex: number,
): { summary: string; extraTokens: string } {
  const prefix = `S${screenIndex} · X:${xPx}px`;
  switch (kind) {
    case 'platform_terrace':
    case 'platform_pillar': {
      const p = data as Partial<PlatformData>;
      const tw = Math.max(1, Math.floor(Number(p.tile_width ?? 1)));
      const th = Math.max(1, Math.floor(Number(p.tile_height ?? 1)));
      const surf = p.surface ?? (kind === 'platform_terrace' ? 'terrace' : 'pillar');
      return {
        summary: `${prefix} · ${tw}x${th}t (${surf})`,
        extraTokens: `${surf} ${tw}x${th}`,
      };
    }
    case 'bridge': {
      const b = data as Partial<BridgeData>;
      const planks = Math.max(2, Math.floor(Number(b.brick_count ?? 6)));
      return {
        summary: `${prefix} Y:${yPx}px · ${planks} planks`,
        extraTokens: `bridge ${planks}`,
      };
    }
    case 'float_platform': {
      const fp = data as Partial<FloatPlatformData>;
      const mode = String(fp.mode ?? 'STATIC').toUpperCase();
      const tc = Math.max(2, Math.floor(Number(fp.tile_count ?? 3)));
      return {
        summary: `${prefix} Y:${yPx}px · ${mode} (${tc}t)`,
        extraTokens: `${mode} ${mode === 'WONDER_WAVE' ? 'wonder whimsy wave' : ''}`,
      };
    }
    case 'rail': {
      const r = data as Partial<RailData>;
      const layout = String(r.layout ?? 'HORIZ').toUpperCase();
      return {
        summary: `${prefix} Y:${yPx}px · ${layout} ${r.w ?? 4}x${r.h ?? 1}t`,
        extraTokens: `${layout}`,
      };
    }
    case 'axe_trap': {
      const ax = data as Partial<AxeTrapData>;
      const mode = String(ax.mode ?? 'PENDULUM').toUpperCase();
      return {
        summary: `${prefix} Y:${yPx}px · ${mode}`,
        extraTokens: `${mode}`,
      };
    }
    case 'spike_block': {
      const sb = data as Partial<SpikeBlockData>;
      const railNum = Math.floor(Number(sb.rail_index ?? 0)) + 1;
      return {
        summary: `${prefix} Y:${yPx}px · rail #${railNum}`,
        extraTokens: `rail #${railNum}`,
      };
    }
    case 'wonder_bud': {
      const wb = data as Partial<WonderBudData>;
      const reward = String(wb.reward ?? 'coins');
      return {
        summary: `${prefix} · ${reward}`,
        extraTokens: `${reward}`,
      };
    }
    case 'bouncepad_small':
    case 'bouncepad_medium':
    case 'bouncepad_high': {
      const bp = data as Partial<BouncepadData>;
      const vy = Number(bp.launch_vy ?? -410);
      const padType = String(bp.pad_type ?? 'GREEN');
      return {
        summary: `${prefix} · vy=${vy} (${padType})`,
        extraTokens: `${padType} bouncepad spring`,
      };
    }
    default: {
      const spec = ENTITY_CATALOG[kind];
      if (spec?.hasPatrol && data && typeof data === 'object') {
        const pt = data as { patrol_x0?: number; patrol_x1?: number };
        if (Number.isFinite(pt.patrol_x0) && Number.isFinite(pt.patrol_x1)) {
          return {
            summary: `${prefix} · patrol [${Math.round(pt.patrol_x0!)}..${Math.round(pt.patrol_x1!)}]`,
            extraTokens: 'patrol',
          };
        }
      }
      return {
        summary: `${prefix} Y:${yPx}px`,
        extraTokens: '',
      };
    }
  }
}

export function searchEntities(level: LevelData, query: string): EntitySearchItem[] {
  const refs = listEntityRefs(level);
  const entries: Array<{
    item: EntitySearchItem;
    ordinal: number;
    explicitId?: number;
    isSingleton: boolean;
    haystack: string;
  }> = [];

  for (const ref of refs) {
    const spec = ENTITY_CATALOG[ref.kind];
    const data = getEntityData(level, ref);
    const bounds = getEntityBoundsPx(level, ref);
    if (!spec || data === null || !bounds) continue;

    let rawX = bounds.x;
    if (ref.kind === 'axe_trap') {
      rawX = Number((data as Partial<AxeTrapData>).pillar_x ?? bounds.x);
    } else if (ref.kind === 'spike_block') {
      rawX = bounds.x + bounds.w * 0.5;
    } else if (typeof data === 'object' && data !== null && 'x' in data && Number.isFinite(Number((data as { x?: number }).x))) {
      rawX = Number((data as { x: number }).x);
    }

    const xPx = Math.round(rawX);
    const yPx = Math.round(bounds.y);
    const screenIndex = Math.max(1, Math.floor(Math.max(0, xPx) / GAME_W) + 1);
    const ordinal = ref.index + 1;
    const explicitId =
      ref.kind === 'wonder_coin' || ref.kind === 'secret_stash'
        ? Math.floor(Number((data as { id?: number }).id ?? ordinal))
        : undefined;
    const displayNum = explicitId && explicitId > 0 ? explicitId : ordinal;
    const label = spec.singleton ? spec.label : `${spec.label} #${displayNum}`;
    const { summary, extraTokens } = buildEntitySummary(ref.kind, data, xPx, yPx, screenIndex);

    const item: EntitySearchItem = {
      ref,
      label,
      kind: ref.kind,
      category: spec.category,
      xPx,
      yPx,
      screenIndex,
      summary,
    };

    const haystack = [
      label,
      ref.kind,
      spec.shortLabel,
      spec.category,
      summary,
      `s${screenIndex}`,
      `screen${screenIndex}`,
      `#${ordinal}`,
      explicitId ? `#${explicitId}` : '',
      extraTokens,
    ]
      .join(' ')
      .toLowerCase();

    entries.push({
      item,
      ordinal,
      explicitId,
      isSingleton: Boolean(spec.singleton),
      haystack,
    });
  }

  const trimmed = query.trim().toLowerCase();
  const tokens = trimmed.length > 0 ? trimmed.split(/\s+/).filter(Boolean) : [];

  const filtered =
    tokens.length === 0
      ? entries
      : entries.filter((entry) =>
          tokens.every((tok) => {
            const screenMatch = /^s(\d+)$/i.exec(tok);
            if (screenMatch) {
              return entry.item.screenIndex === Number(screenMatch[1]);
            }
            const idMatch = /^#(\d+)$/.exec(tok);
            if (idMatch) {
              if (entry.isSingleton) return false;
              const targetNum = Number(idMatch[1]);
              return entry.ordinal === targetNum || entry.explicitId === targetNum;
            }
            return entry.haystack.includes(tok);
          }),
        );

  return filtered
    .map((e) => e.item)
    .sort(
      (a, b) =>
        a.xPx - b.xPx ||
        a.yPx - b.yPx ||
        a.ref.kind.localeCompare(b.ref.kind) ||
        a.ref.index - b.ref.index,
    );
}

function sameRef(a: EntityRef, b: EntityRef): boolean {
  return a.kind === b.kind && a.index === b.index;
}

function sortFloorGapsAndRemapSelection(level: LevelData, selection: EntityRef[]): EntityRef[] {
  const gaps = ensureArrayProp<number>(level, 'floor_gaps');
  const tagged = gaps.map((x, idx) => ({
    x: Math.max(0, Math.round(Number(x) || 0)),
    selected: selection.some((r) => r.kind === 'floor_gap' && r.index === idx),
  }));
  tagged.sort((a, b) => a.x - b.x);
  level.floor_gaps = tagged.map((t) => t.x);
  const nonGap = selection.filter((r) => r.kind !== 'floor_gap');
  const nextGapRefs: EntityRef[] = [];
  tagged.forEach((t, idx) => {
    if (t.selected) nextGapRefs.push({ kind: 'floor_gap', index: idx });
  });
  return [...nonGap, ...nextGapRefs];
}

function resolveRefFromLabel(label: string, level: LevelData): { ref?: EntityRef; xPx?: number } {
  const bpMatch = /^bouncepad\[(\d+)\]/.exec(label);
  if (bpMatch) {
    const flatIdx = Number(bpMatch[1]);
    const sLen = level.bouncepads_small?.length ?? 0;
    const mLen = level.bouncepads_medium?.length ?? 0;
    const hLen = level.bouncepads_high?.length ?? 0;
    let ref: EntityRef | undefined;
    if (flatIdx < sLen) ref = { kind: 'bouncepad_small', index: flatIdx };
    else if (flatIdx < sLen + mLen) ref = { kind: 'bouncepad_medium', index: flatIdx - sLen };
    else if (flatIdx < sLen + mLen + hLen) ref = { kind: 'bouncepad_high', index: flatIdx - sLen - mLen };
    const b = ref ? getEntityBoundsPx(level, ref) : null;
    return { ref, xPx: b?.x };
  }

  const pillarMatch = /^pillar\[(\d+)\]/.exec(label);
  if (pillarMatch) {
    const idx = Number(pillarMatch[1]);
    const plat = level.platforms?.[idx];
    if (plat) {
      const ref: EntityRef = {
        kind: isTerracePlatform(plat) ? 'platform_terrace' : 'platform_pillar',
        index: idx,
      };
      return { ref, xPx: plat.x };
    }
  }

  const pitMatch = /enclosed pit \[(\d+)\.\.(\d+)\]/.exec(label);
  if (pitMatch) {
    const x0 = Number(pitMatch[1]);
    const x1 = Number(pitMatch[2]);
    return { xPx: (x0 + x1) * 0.5 };
  }

  const arrMatch = /^([a-z_]+)\[(\d+)\]/.exec(label);
  if (arrMatch) {
    const arrName = arrMatch[1];
    const idx = Number(arrMatch[2]);
    const map: Record<string, EntityKind> = {
      coins: 'coin',
      star_yellows: 'star_yellow',
      star_greens: 'star_green',
      star_reds: 'star_red',
      wonder_coins: 'wonder_coin',
      wonder_buds: 'wonder_bud',
      checkpoints: 'checkpoint',
      spiders: 'spider',
      jumping_spiders: 'jumping_spider',
      fish: 'fish',
      faster_fish: 'faster_fish',
      blue_flames: 'blue_flame',
      fire_flames: 'fire_flame',
    };
    const kind = map[arrName];
    if (kind) {
      const ref: EntityRef = { kind, index: idx };
      const b = getEntityBoundsPx(level, ref);
      return { ref, xPx: b?.x };
    }
  }

  if (label.startsWith('wonder_flower') && level.wonder_flower) {
    return { ref: { kind: 'wonder_flower', index: 0 }, xPx: level.wonder_flower.x };
  }
  if (label.startsWith('wonder_seed') && level.wonder_seed) {
    return { ref: { kind: 'wonder_seed', index: 0 }, xPx: level.wonder_seed.x };
  }
  if (label.startsWith('last_star') && level.last_star) {
    return { ref: { kind: 'last_star', index: 0 }, xPx: level.last_star.x };
  }
  const xMatch = /x=([0-9.-]+)/.exec(label);
  return { xPx: xMatch ? Number(xMatch[1]) : undefined };
}

export function computeCourseAnalytics(level: LevelData): CourseAnalytics {
  const totalCoins = level.coins?.length ?? 0;
  const totalStars =
    (level.star_yellows?.length ?? 0) +
    (level.star_greens?.length ?? 0) +
    (level.star_reds?.length ?? 0);
  const totalWonderCoins = level.wonder_coins?.length ?? 0;
  const totalEnemies =
    (level.spiders?.length ?? 0) +
    (level.jumping_spiders?.length ?? 0) +
    (level.birds?.length ?? 0) +
    (level.faster_birds?.length ?? 0) +
    (level.fish?.length ?? 0) +
    (level.faster_fish?.length ?? 0);
  const totalHazards =
    (level.axe_traps?.length ?? 0) +
    (level.circular_saws?.length ?? 0) +
    (level.spike_rows?.length ?? 0) +
    (level.spike_platforms?.length ?? 0) +
    (level.spike_blocks?.length ?? 0) +
    (level.blue_flames?.length ?? 0) +
    (level.fire_flames?.length ?? 0);
  const totalCollectibles =
    totalCoins +
    totalStars +
    totalWonderCoins +
    (level.wonder_buds?.length ?? 0) +
    (level.wonder_flower ? 1 : 0) +
    (level.wonder_seed ? 1 : 0) +
    (level.secret_stashes?.length ?? 0);

  const waterGapCount = level.floor_gaps?.length ?? 0;
  const screens = screenCount(level);
  const widthPx = worldWidthPx(level);
  const widthMeters = Math.round((widthPx / TILE_SIZE) * 10) / 10;

  const crumbleCount = (level.float_platforms || []).filter((f) => f.mode === 'CRUMBLE').length;
  const railFloatCount = (level.float_platforms || []).filter((f) => f.mode === 'RAIL').length;
  const interiorGaps = (level.floor_gaps || []).filter((g) => g > 0).length;

  const estimatedParSec = Math.max(
    15,
    Math.round(
      widthPx / 62 +
        totalEnemies * 0.45 +
        totalHazards * 0.9 +
        interiorGaps * 1.1 +
        (level.platforms?.length ?? 0) * 0.3,
    ),
  );

  const screenIntensity = new Array<number>(screens).fill(0);
  const addIntensityAt = (xPx: number, weight: number) => {
    const idx = Math.max(0, Math.min(screens - 1, Math.floor(xPx / 400)));
    screenIntensity[idx] += weight;
  };
  for (const gx of level.floor_gaps || []) {
    if (gx > 0) addIntensityAt(gx, 1.2);
  }
  for (const s of level.spiders || []) addIntensityAt(s.x, 1.0);
  for (const s of level.jumping_spiders || []) addIntensityAt(s.x, 1.4);
  for (const b of level.birds || []) addIntensityAt(b.x, 1.1);
  for (const b of level.faster_birds || []) addIntensityAt(b.x, 1.6);
  for (const f of level.fish || []) addIntensityAt(f.x, 1.2);
  for (const f of level.faster_fish || []) addIntensityAt(f.x, 1.6);
  for (const a of level.axe_traps || []) addIntensityAt(a.pillar_x, 2.0);
  for (const s of level.circular_saws || []) addIntensityAt(s.x, 1.8);
  for (const sr of level.spike_rows || []) addIntensityAt(sr.x, 1.3);
  for (const sp of level.spike_platforms || []) addIntensityAt(sp.x, 1.6);
  for (const sb of level.spike_blocks || []) {
    const r = level.rails?.[sb.rail_index];
    addIntensityAt(r ? r.x : 0, 2.0);
  }
  for (const fl of level.blue_flames || []) addIntensityAt(fl.x, 1.7);
  for (const fl of level.fire_flames || []) addIntensityAt(fl.x, 1.9);
  for (const fp of level.float_platforms || []) {
    if (fp.mode === 'CRUMBLE') addIntensityAt(fp.x, 0.8);
    else if (fp.mode === 'RAIL') addIntensityAt(fp.x, 0.7);
  }

  for (let i = 0; i < screenIntensity.length; i++) {
    screenIntensity[i] = Math.round(Math.min(100, screenIntensity[i] * 14));
  }

  const rawDifficulty =
    totalEnemies * 2.2 +
    totalHazards * 4.8 +
    interiorGaps * 3.5 +
    crumbleCount * 2.4 +
    railFloatCount * 2.0;
  const densityFactor = rawDifficulty / Math.max(1, screens * 0.55);
  const difficultyScore = Math.max(5, Math.min(100, Math.round(densityFactor * 4.5)));

  let difficultyLabel = 'Chill Meadow';
  if (difficultyScore >= 80) difficultyLabel = 'Kaizo Trial';
  else if (difficultyScore >= 60) difficultyLabel = 'Gauntlet';
  else if (difficultyScore >= 40) difficultyLabel = 'Spirited';
  else if (difficultyScore >= 22) difficultyLabel = 'Breezy';

  return {
    totalCoins,
    totalStars,
    totalWonderCoins,
    totalEnemies,
    totalHazards,
    totalCollectibles,
    waterGapCount,
    waterGapMax: 8,
    widthPx,
    widthMeters,
    estimatedParSec,
    difficultyScore,
    screenIntensity,
    difficultyLabel,
  };
}

function makeLayerState(defaultVal: boolean): Record<LayerId, boolean> {
  return {
    terrain: defaultVal,
    platforms: defaultVal,
    rails_climb: defaultVal,
    enemies: defaultVal,
    hazards: defaultVal,
    collectibles: defaultVal,
    whimsy: defaultVal,
    physics_arcs: defaultVal,
    validation: defaultVal,
    ghost_trail: defaultVal,
  };
}

function shiftEntityHoriz(data: unknown, kind: EntityKind, dx: number): void {
  if (typeof data === 'number') return; // floor_gap handled separately
  if (!data || typeof data !== 'object') return;
  const obj = data as Record<string, unknown>;
  if (kind === 'axe_trap') {
    obj.pillar_x = Math.max(0, Math.round(Number(obj.pillar_x ?? 0) + dx));
    return;
  }
  if ('x' in obj && Number.isFinite(Number(obj.x))) {
    obj.x = Math.max(0, Math.round(Number(obj.x) + dx));
  }
  if (ENTITY_CATALOG[kind].hasPatrol) {
    if (Number.isFinite(Number(obj.patrol_x0))) {
      obj.patrol_x0 = Math.max(0, Math.round(Number(obj.patrol_x0) + dx));
    }
    if (Number.isFinite(Number(obj.patrol_x1))) {
      obj.patrol_x1 = Math.max(0, Math.round(Number(obj.patrol_x1) + dx));
    }
  }
}

function shiftEntityVert(data: unknown, kind: EntityKind, dy: number): void {
  if (!data || typeof data !== 'object' || dy === 0) return;
  const obj = data as Record<string, unknown>;
  // Floor-locked kinds ignore free Y drags
  if (
    kind === 'platform_terrace' ||
    kind === 'platform_pillar' ||
    kind === 'floor_gap' ||
    kind === 'bouncepad_small' ||
    kind === 'bouncepad_medium' ||
    kind === 'bouncepad_high' ||
    kind === 'blue_flame' ||
    kind === 'fire_flame' ||
    kind === 'spider' ||
    kind === 'jumping_spider' ||
    kind === 'fish' ||
    kind === 'faster_fish' ||
    kind === 'spike_block'
  ) {
    return;
  }
  if (kind === 'bird' || kind === 'faster_bird') {
    obj.base_y = Math.max(24, Math.min(210, Math.round(Number(obj.base_y ?? 64) + dy)));
    return;
  }
  if (kind === 'player_start') {
    obj.y = Math.max(32, Math.min(FLOOR_Y, Math.round(Number(obj.y ?? FLOOR_Y) + dy)));
    return;
  }
  if (kind === 'checkpoint' || kind === 'secret_stash') {
    obj.y = Math.max(48, Math.min(FLOOR_Y, Math.round(Number(obj.y ?? FLOOR_Y) + dy)));
    return;
  }
  if (kind === 'axe_trap') {
    const curY = Number(obj.y ?? 0) || platformTopY(3);
    obj.y = Math.max(24, Math.min(FLOOR_Y - 48, Math.round(curY + dy)));
    return;
  }
  if (kind === 'circular_saw') {
    const curY = Number(obj.y ?? 0) || platformTopY(2) - 32;
    obj.y = Math.max(24, Math.min(FLOOR_Y - 32, Math.round(curY + dy)));
    return;
  }
  if ('y' in obj && Number.isFinite(Number(obj.y))) {
    obj.y = Math.max(16, Math.min(FLOOR_Y - 12, Math.round(Number(obj.y) + dy)));
  }
}

export class EditorStore {
  level: LevelData;
  undoStack: string[] = [];
  redoStack: string[] = [];
  selection: EntityRef[] = [];
  clipboard: Array<{ kind: EntityKind; data: unknown }> = [];
  tool: ToolMode = 'select';
  activeBrushKind: EntityKind = 'platform_terrace';
  activePrefabId: string = ARCHITECTURAL_PREFABS[0].id;
  gridSizePx: 48 | 16 | 8 | 0 = 16;
  snapToGrid = true;
  smartGuides = true;
  layerVisible: Record<LayerId, boolean> = makeLayerState(true);
  layerLocked: Record<LayerId, boolean> = makeLayerState(false);
  validation: { issues: ValidationIssue[]; resolvedPreview: LevelData; scoreLabel: string };
  analytics: CourseAnalytics;
  ghostTrail: GhostPoint[] = [];
  dirty = false;

  private _creatorLocked = false;
  private _txSnapshot: string | null = null;
  private _txPrevMeta: InternalHistoryMeta | null = null;
  private _txPendingLabel: string | null = null;
  private _undoMeta: InternalHistoryMeta[] = [];
  private _redoMeta: InternalHistoryMeta[] = [];
  private _currentMeta: InternalHistoryMeta;
  private _cameraBookmarks = new Map<CameraBookmarkSlot, CameraBookmark>();
  private _listeners = new Set<(store: EditorStore) => void>();

  constructor(initialLevel?: LevelData) {
    const seed = initialLevel ? cloneLevelData(initialLevel) : cloneLevelData(STARTER_TEMPLATES[0].level);
    this.level = normalizeLevelShape(seed);
    this._currentMeta = {
      label: 'Initial Load',
      timestampMs: Date.now(),
      entityCount: listEntityRefs(this.level).length,
    };
    this.analytics = computeCourseAnalytics(this.level);
    this.validation = this._evaluateValidation();
  }

  get isCreatorLocked(): boolean {
    return this._creatorLocked;
  }

  isEditingBlocked(): boolean {
    return this._creatorLocked;
  }

  setCreatorLocked(locked: boolean): void {
    const next = Boolean(locked);
    if (this._creatorLocked === next) return;
    this._creatorLocked = next;
    if (next) {
      this._txSnapshot = null;
      this._txPrevMeta = null;
      this._txPendingLabel = null;
      this.selection = [];
    }
    this._notify();
  }

  /**
   * Apply `creatorSeal` and optional `creatorName` in place without creating a noisy undo entry
   * or clearing existing undo/redo history.
   */
  applyCreatorSealMetadata(seal: string, creatorName?: string): void {
    const normSeal = seal.trim().toLowerCase();
    const cleanedName = typeof creatorName === 'string' ? creatorName.trim().slice(0, 80) : '';
    const changed =
      this.level.creatorSeal !== normSeal ||
      (cleanedName ? this.level.creatorName !== cleanedName : this.level.creatorName !== undefined);
    if (!changed) return;
    this.level.creatorSeal = normSeal;
    if (cleanedName) {
      this.level.creatorName = cleanedName;
    } else {
      delete this.level.creatorName;
    }
    this._notify();
  }

  get inTransaction(): boolean {
    return this._txSnapshot !== null;
  }

  get canUndo(): boolean {
    return !this._creatorLocked && this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return !this._creatorLocked && this.redoStack.length > 0;
  }

  subscribe(listener: (store: EditorStore) => void): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  private _notify(): void {
    for (const listener of this._listeners) {
      listener(this);
    }
  }

  private _snapCoord(val: number, snapOverride?: boolean): number {
    const useSnap = snapOverride !== undefined ? snapOverride : this.snapToGrid;
    if (!useSnap || this.gridSizePx <= 0) return Math.round(val);
    return Math.round(val / this.gridSizePx) * this.gridSizePx;
  }

  private _makeHistoryMeta(label: string, level: LevelData = this.level): InternalHistoryMeta {
    return {
      label: label.trim() || 'Edit Course',
      timestampMs: Date.now(),
      entityCount: listEntityRefs(level).length,
    };
  }

  private _metaFromSnapshot(snapshot: string, fallbackLabel: string): InternalHistoryMeta {
    try {
      const parsed = normalizeLevelShape(JSON.parse(snapshot) as LevelData);
      return {
        label: fallbackLabel,
        timestampMs: Date.now(),
        entityCount: listEntityRefs(parsed).length,
      };
    } catch {
      return {
        label: fallbackLabel,
        timestampMs: Date.now(),
        entityCount: 0,
      };
    }
  }

  private _syncHistoryMetaStacks(): void {
    if (this._undoMeta.length > this.undoStack.length) {
      if (this.undoStack.length === 0) {
        this._undoMeta = [];
      } else {
        this._undoMeta.splice(0, this._undoMeta.length - this.undoStack.length);
      }
    } else {
      while (this._undoMeta.length < this.undoStack.length) {
        const idx = this._undoMeta.length;
        const fallback = idx === 0 ? 'Initial Load' : 'Edit Course';
        this._undoMeta.push(this._metaFromSnapshot(this.undoStack[idx], fallback));
      }
    }

    if (this._redoMeta.length > this.redoStack.length) {
      if (this.redoStack.length === 0) {
        this._redoMeta = [];
      } else {
        this._redoMeta.splice(0, this._redoMeta.length - this.redoStack.length);
      }
    } else {
      while (this._redoMeta.length < this.redoStack.length) {
        const idx = this._redoMeta.length;
        this._redoMeta.push(this._metaFromSnapshot(this.redoStack[idx], 'Edit Course'));
      }
    }
  }

  private _pushUndoSnapshot(snapshot: string, nextLabel = 'Edit Course', prevMetaOverride?: InternalHistoryMeta): void {
    this._syncHistoryMetaStacks();
    this.undoStack.push(snapshot);
    this._undoMeta.push(prevMetaOverride ? { ...prevMetaOverride } : { ...this._currentMeta });
    if (this.undoStack.length > MAX_UNDO_HISTORY) {
      this.undoStack.shift();
      this._undoMeta.shift();
    }
    this.redoStack = [];
    this._redoMeta = [];
    this._currentMeta = this._makeHistoryMeta(nextLabel, this.level);
    this.dirty = true;
  }

  private _mutate(fn: () => void, label = 'Edit Course'): void {
    if (this._creatorLocked) return;
    const before = this._txSnapshot === null ? JSON.stringify(this.level) : null;
    fn();
    this._sanitizeSelection();
    this.analytics = computeCourseAnalytics(this.level);
    this.validation = this._evaluateValidation();
    if (before !== null) {
      const after = JSON.stringify(this.level);
      if (after !== before) {
        this._pushUndoSnapshot(before, label);
      }
    } else {
      if (label && label !== 'Edit Course') {
        this._txPendingLabel = label;
      }
      this.dirty = true;
    }
    this._notify();
  }

  private _sanitizeSelection(): void {
    const valid: EntityRef[] = [];
    for (const ref of this.selection) {
      if (getEntityData(this.level, ref) === null) continue;
      if (ref.kind === 'platform_terrace' || ref.kind === 'platform_pillar') {
        const plat = this.level.platforms[ref.index];
        const actualKind: EntityKind = isTerracePlatform(plat) ? 'platform_terrace' : 'platform_pillar';
        const fixedRef = { kind: actualKind, index: ref.index };
        if (!valid.some((v) => sameRef(v, fixedRef))) valid.push(fixedRef);
      } else if (!valid.some((v) => sameRef(v, ref))) {
        valid.push(ref);
      }
    }
    this.selection = valid;
  }

  beginTransaction(): void {
    if (this._creatorLocked) return;
    if (this._txSnapshot === null) {
      this._txSnapshot = JSON.stringify(this.level);
      this._txPrevMeta = { ...this._currentMeta };
      this._txPendingLabel = null;
    }
  }

  commitTransaction(label?: string): void {
    if (this._creatorLocked) {
      this._txSnapshot = null;
      this._txPrevMeta = null;
      this._txPendingLabel = null;
      return;
    }
    if (this._txSnapshot === null) return;
    const after = JSON.stringify(this.level);
    if (after !== this._txSnapshot) {
      const trimmed = typeof label === 'string' ? label.trim() : '';
      const resolvedLabel =
        trimmed && trimmed !== 'slider'
          ? trimmed
          : this._txPendingLabel || 'Edit Property';
      this._pushUndoSnapshot(this._txSnapshot, resolvedLabel, this._txPrevMeta ?? undefined);
    }
    this._txSnapshot = null;
    this._txPrevMeta = null;
    this._txPendingLabel = null;
    this._notify();
  }

  cancelTransaction(): void {
    if (this._creatorLocked) {
      this._txSnapshot = null;
      this._txPrevMeta = null;
      this._txPendingLabel = null;
      return;
    }
    if (this._txSnapshot === null) return;
    this.level = normalizeLevelShape(JSON.parse(this._txSnapshot) as LevelData);
    if (this._txPrevMeta) {
      this._currentMeta = { ...this._txPrevMeta };
    }
    this._txSnapshot = null;
    this._txPrevMeta = null;
    this._txPendingLabel = null;
    this._sanitizeSelection();
    this.analytics = computeCourseAnalytics(this.level);
    this.validation = this._evaluateValidation();
    this._notify();
  }

  setLevel(level: LevelData, opts: { resetHistory?: boolean; markDirty?: boolean; label?: string } = {}): void {
    this._txSnapshot = null;
    this._txPrevMeta = null;
    this._txPendingLabel = null;
    this.level = normalizeLevelShape(cloneLevelData(level));
    this.selection = [];
    if (opts.resetHistory !== false) {
      this.undoStack = [];
      this.redoStack = [];
      this._undoMeta = [];
      this._redoMeta = [];
      this._currentMeta = this._makeHistoryMeta(opts.label ?? 'Initial Load', this.level);
    } else {
      this._currentMeta = this._makeHistoryMeta(opts.label ?? this._currentMeta.label, this.level);
    }
    this.dirty = Boolean(opts.markDirty);
    this.analytics = computeCourseAnalytics(this.level);
    this.validation = this._evaluateValidation();
    this._notify();
  }

  loadTemplate(templateIdOrWorld1Key: string): boolean {
    const norm = templateIdOrWorld1Key.trim().toLowerCase();
    const starter = STARTER_TEMPLATES.find(
      (t) => t.id.toLowerCase() === norm || t.name.toLowerCase() === norm,
    );
    if (starter) {
      this.setLevel(starter.level, { resetHistory: true, markDirty: false });
      return true;
    }
    const worldPhase = cloneWorld1Phase(templateIdOrWorld1Key);
    this.setLevel(worldPhase, { resetHistory: true, markDirty: false });
    return true;
  }

  updateLevelMeta(patch: Partial<LevelData>): void {
    if (this._creatorLocked) return;
    const keys = Object.keys(patch);
    const metaLabel =
      keys.length === 1 && keys[0] === 'name'
        ? 'Rename Course'
        : keys.length === 1 && keys[0] === 'screen_count'
          ? 'Course Length'
          : keys.length === 1 && keys[0] === 'par_time'
            ? 'Par Time'
            : keys.includes('player_start_x') || keys.includes('player_start_y')
              ? 'Move Spawn'
              : 'Course Metadata';
    this._mutate(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'creatorName') {
          const cleaned = typeof v === 'string' ? v.slice(0, 80) : '';
          if (cleaned.trim()) {
            this.level.creatorName = cleaned;
          } else {
            delete this.level.creatorName;
          }
          continue;
        }
        if (v === undefined) continue;
        if (k === 'screen_count') {
          this.level.screen_count = Math.max(1, Math.min(32, Math.floor(Number(v) || 4)));
        } else if (k === 'par_time') {
          this.level.par_time = Math.max(5, Math.round(Number(v) || 45));
        } else if (k === 'initial_hearts') {
          this.level.initial_hearts = Math.max(1, Math.min(5, Math.floor(Number(v) || 3)));
        } else if (k === 'initial_lives') {
          this.level.initial_lives = Math.max(1, Math.min(99, Math.floor(Number(v) || 3)));
        } else if (k === 'coin_score') {
          this.level.coin_score = Math.max(1, Math.floor(Number(v) || 100));
        } else if (k === 'score_per_life') {
          this.level.score_per_life = Math.max(100, Math.floor(Number(v) || 1000));
        } else if (k === 'player_start_x') {
          this.level.player_start_x = Math.max(0, Number(v) || 0);
        } else if (k === 'player_start_y') {
          this.level.player_start_y = Math.max(16, Math.min(FLOOR_Y, Number(v) || FLOOR_Y));
        } else {
          (this.level as unknown as Record<string, unknown>)[k] = v;
        }
      }
    }, metaLabel);
  }

  setLightingPreset(preset: LightingPreset): void {
    if (this._creatorLocked) return;
    const moodName = LIGHTING_MOOD_META[preset]?.label ?? preset;
    this._mutate(() => {
      this.level.defaultLighting = preset;
    }, `Sky Mood: ${moodName}`);
  }

  setPhysicsOverride(key: keyof LevelPhysicsOverrides, value: number): void {
    if (this._creatorLocked) return;
    const specLabel = PHYSICS_FIELD_SPECS.find((s) => s.key === key)?.label ?? String(key);
    this._mutate(() => {
      if (!this.level.physics) this.level.physics = {};
      this.level.physics[key] = Number(value);
    }, `Physics: ${specLabel}`);
  }

  applyPhysicsPreset(presetId: string): boolean {
    if (this._creatorLocked) return false;
    const norm = presetId.trim().toLowerCase();
    const preset = PHYSICS_PRESETS.find(
      (p) => p.id.toLowerCase() === norm || p.name.toLowerCase() === norm,
    );
    if (!preset) return false;
    this._mutate(() => {
      this.level.physics = { ...preset.values };
    }, `Physics Preset: ${preset.name}`);
    return true;
  }

  resetAllPhysics(): void {
    if (this._creatorLocked) return;
    this._mutate(() => {
      const next: LevelPhysicsOverrides = {};
      for (const field of PHYSICS_FIELD_SPECS) {
        next[field.key] = -1.0;
      }
      this.level.physics = next;
    }, 'Physics Preset: Reset Defaults');
  }

  private _insertRawEntity(kind: EntityKind, data: unknown): EntityRef {
    const spec = ENTITY_CATALOG[kind];
    if (spec.singleton) {
      setEntityData(this.level, { kind, index: 0 }, data);
      return { kind, index: 0 };
    }
    if (kind === 'floor_gap') {
      const val = typeof data === 'number' ? data : Number((data as { x?: number })?.x ?? 0);
      const gaps = ensureArrayProp<number>(this.level, 'floor_gaps');
      const idx = gaps.length;
      gaps.push(Math.max(0, Math.round(val)));
      return { kind: 'floor_gap', index: idx };
    }
    const key = ARRAY_STORAGE_KEY[kind];
    if (!key) throw new Error(`Unsupported entity kind: ${kind}`);
    const arr = ensureArrayProp<unknown>(this.level, key);
    if (kind === 'wonder_coin' || kind === 'secret_stash') {
      const item = data as { id?: number };
      const existingIds = new Set(arr.map((a) => Number((a as { id?: number })?.id ?? 0)));
      if (!item.id || item.id <= 0 || existingIds.has(item.id)) {
        let nextId = 1;
        while (existingIds.has(nextId)) nextId++;
        item.id = nextId;
      }
    }
    if (kind === 'platform_terrace' || kind === 'platform_pillar') {
      const plat = data as PlatformData;
      plat.surface = kind === 'platform_terrace' ? 'terrace' : 'pillar';
    }
    const index = arr.length;
    arr.push(data);
    return { kind, index };
  }

  addEntity(
    kind: EntityKind,
    xPx: number,
    yPx: number,
    overrides?: Record<string, unknown>,
    opts: { snapOverride?: boolean; selectNew?: boolean } = {},
  ): EntityRef | null {
    if (this._creatorLocked) return null;
    const sx = this._snapCoord(xPx, opts.snapOverride);
    const sy = this._snapCoord(yPx, opts.snapOverride);
    let created: EntityRef = { kind, index: 0 };
    const entityLabel = ENTITY_CATALOG[kind]?.shortLabel ?? kind;
    this._mutate(() => {
      const base = ENTITY_CATALOG[kind].createDefault(sx, sy, this.level);
      const payload =
        typeof base === 'object' && base !== null && overrides
          ? { ...(base as Record<string, unknown>), ...overrides }
          : overrides && typeof overrides.x === 'number'
            ? overrides.x
            : base;
      created = this._insertRawEntity(kind, payload);
      if (kind === 'floor_gap') {
        const nextSel = sortFloorGapsAndRemapSelection(this.level, [created]);
        created = nextSel[0] ?? created;
      }
      if (opts.selectNew !== false) {
        this.selection = [created];
      }
    }, `Add ${entityLabel}`);
    return created;
  }

  addEntitiesBatch(
    items: Array<{ kind: EntityKind; data: unknown }>,
    opts: { selectNew?: boolean; label?: string } = {},
  ): EntityRef[] {
    if (this._creatorLocked) return [];
    let createdRefs: EntityRef[] = [];
    this._mutate(() => {
      const refs: EntityRef[] = [];
      let hasGap = false;
      for (const item of items) {
        const ref = this._insertRawEntity(item.kind, structuredClone(item.data));
        refs.push(ref);
        if (item.kind === 'floor_gap') hasGap = true;
      }
      if (hasGap) {
        const nonGap = refs.filter((r) => r.kind !== 'floor_gap');
        const sortedGaps = sortFloorGapsAndRemapSelection(
          this.level,
          refs.filter((r) => r.kind === 'floor_gap'),
        );
        createdRefs = [...nonGap, ...sortedGaps];
      } else {
        createdRefs = refs;
      }
      if (opts.selectNew !== false) {
        this.selection = createdRefs;
      }
    }, opts.label ?? `Add ${items.length} Entities`);
    return createdRefs;
  }

  stampCoinArc(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    count: number,
    arcHeightPx: number,
  ): EntityRef[] {
    if (this._creatorLocked) return [];
    const n = Math.max(2, Math.floor(count));
    const batch: Array<{ kind: EntityKind; data: Point2D }> = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = Math.max(0, Math.round(x0 + (x1 - x0) * t));
      const y = Math.max(16, Math.min(FLOOR_Y - 12, Math.round(y0 + (y1 - y0) * t - 4 * arcHeightPx * t * (1 - t))));
      batch.push({ kind: 'coin', data: { x, y } });
    }
    return this.addEntitiesBatch(batch, { selectNew: true, label: 'Coin Arc' });
  }

  stampPrefab(prefabId: string, xPx: number, yPx = FLOOR_Y): EntityRef[] {
    if (this._creatorLocked) return [];
    const prefab = ARCHITECTURAL_PREFABS.find((p) => p.id === prefabId);
    if (!prefab) return [];
    const dx = this._snapCoord(xPx);
    const dy = Math.round(yPx - FLOOR_Y);
    const clampY = (y: number, min = 24, max = FLOOR_Y - 12) => Math.max(min, Math.min(max, Math.round(y + dy)));

    let created: EntityRef[] = [];
    this._mutate(() => {
      const baseRailIdx = (this.level.rails || []).length;
      const refs: EntityRef[] = [];
      let hasGap = false;

      for (const r of prefab.rails || []) {
        refs.push(
          this._insertRawEntity('rail', {
            ...r,
            x: Math.max(0, Math.round(r.x + dx)),
            y: clampY(r.y, 24, FLOOR_Y - 24),
          }),
        );
      }

      for (const gx of prefab.floor_gaps || []) {
        refs.push(this._insertRawEntity('floor_gap', Math.max(0, Math.round(gx + dx))));
        hasGap = true;
      }

      for (const p of prefab.platforms || []) {
        const kind: EntityKind = isTerracePlatform(p) ? 'platform_terrace' : 'platform_pillar';
        refs.push(
          this._insertRawEntity(kind, {
            ...p,
            x: Math.max(0, Math.round(p.x + dx)),
          }),
        );
      }

      for (const br of prefab.bridges || []) {
        refs.push(
          this._insertRawEntity('bridge', {
            ...br,
            x: Math.max(0, Math.round(br.x + dx)),
            y: clampY(br.y, 48, FLOOR_Y - 16),
          }),
        );
      }

      for (const fp of prefab.float_platforms || []) {
        const mappedRail =
          fp.mode === 'RAIL'
            ? baseRailIdx + Math.max(0, Number(fp.localRailIndex ?? fp.rail_index ?? 0))
            : Number(fp.rail_index ?? 0);
        const payload: FloatPlatformData = {
          mode: fp.mode,
          x: Math.max(0, Math.round(fp.x + dx)),
          y: clampY(fp.y, 32, FLOOR_Y - 24),
          tile_count: fp.tile_count,
          rail_index: mappedRail,
          t_offset: fp.t_offset,
          speed: fp.speed,
        };
        refs.push(this._insertRawEntity('float_platform', payload));
      }

      for (const v of prefab.vines || []) {
        refs.push(this._insertRawEntity('vine', { ...v, x: Math.round(v.x + dx), y: clampY(v.y, 24, FLOOR_Y - 32) }));
      }
      for (const l of prefab.ladders || []) {
        refs.push(this._insertRawEntity('ladder', { ...l, x: Math.round(l.x + dx), y: clampY(l.y, 24, FLOOR_Y - 32) }));
      }
      for (const r of prefab.ropes || []) {
        refs.push(this._insertRawEntity('rope', { ...r, x: Math.round(r.x + dx), y: clampY(r.y, 24, FLOOR_Y - 32) }));
      }

      for (const s of prefab.circular_saws || []) {
        refs.push(
          this._insertRawEntity('circular_saw', {
            ...s,
            x: Math.round(s.x + dx),
            y: clampY(s.y, 24, FLOOR_Y - 32),
            patrol_x0: Math.round(s.patrol_x0 + dx),
            patrol_x1: Math.round(s.patrol_x1 + dx),
          }),
        );
      }
      for (const a of prefab.axe_traps || []) {
        refs.push(
          this._insertRawEntity('axe_trap', {
            ...a,
            pillar_x: Math.round(a.pillar_x + dx),
            y: clampY(a.y, 24, FLOOR_Y - 48),
          }),
        );
      }
      for (const sp of prefab.spike_platforms || []) {
        refs.push(
          this._insertRawEntity('spike_platform', {
            ...sp,
            x: Math.round(sp.x + dx),
            y: clampY(sp.y, 32, FLOOR_Y - 32),
          }),
        );
      }
      for (const sb of prefab.spike_blocks || []) {
        refs.push(
          this._insertRawEntity('spike_block', {
            rail_index: baseRailIdx + sb.localRailIndex,
            t_offset: sb.t_offset,
            speed: sb.speed,
          }),
        );
      }
      for (const sr of prefab.spike_rows || []) {
        refs.push(this._insertRawEntity('spike_row', { ...sr, x: Math.round(sr.x + dx) }));
      }
      for (const bp of prefab.bouncepads_small || []) {
        refs.push(this._insertRawEntity('bouncepad_small', { ...bp, x: Math.round(bp.x + dx) }));
      }
      for (const bp of prefab.bouncepads_medium || []) {
        refs.push(this._insertRawEntity('bouncepad_medium', { ...bp, x: Math.round(bp.x + dx) }));
      }
      for (const bp of prefab.bouncepads_high || []) {
        refs.push(this._insertRawEntity('bouncepad_high', { ...bp, x: Math.round(bp.x + dx) }));
      }
      for (const fl of prefab.blue_flames || []) {
        refs.push(this._insertRawEntity('blue_flame', { x: Math.round(fl.x + dx) }));
      }
      for (const fl of prefab.fire_flames || []) {
        refs.push(this._insertRawEntity('fire_flame', { x: Math.round(fl.x + dx) }));
      }
      for (const c of prefab.coins || []) {
        refs.push(this._insertRawEntity('coin', { x: Math.round(c.x + dx), y: clampY(c.y, 16, FLOOR_Y - 16) }));
      }
      for (const s of prefab.star_yellows || []) {
        refs.push(this._insertRawEntity('star_yellow', { x: Math.round(s.x + dx), y: clampY(s.y, 16, FLOOR_Y - 24) }));
      }
      for (const wc of prefab.wonder_coins || []) {
        refs.push(
          this._insertRawEntity('wonder_coin', {
            id: 0,
            x: Math.round(wc.x + dx),
            y: clampY(wc.y, 16, FLOOR_Y - 24),
          }),
        );
      }
      for (const wb of prefab.wonder_buds || []) {
        refs.push(
          this._insertRawEntity('wonder_bud', {
            ...wb,
            x: Math.round(wb.x + dx),
          }),
        );
      }
      if (prefab.wonder_flower) {
        refs.push(
          this._insertRawEntity('wonder_flower', {
            x: Math.round(prefab.wonder_flower.x + dx),
            y: clampY(prefab.wonder_flower.y, 32, FLOOR_Y - 36),
          }),
        );
      }

      if (hasGap) {
        const nonGap = refs.filter((r) => r.kind !== 'floor_gap');
        const sortedGaps = sortFloorGapsAndRemapSelection(
          this.level,
          refs.filter((r) => r.kind === 'floor_gap'),
        );
        created = [...nonGap, ...sortedGaps];
      } else {
        created = refs;
      }
      this.selection = created;
    }, `Stamp Prefab: ${prefab.name}`);
    return created;
  }

  updateEntity(ref: EntityRef, patch: Record<string, unknown>, label?: string): EntityRef | null {
    if (this._creatorLocked) return null;
    if (this.layerLocked[getEntityLayer(ref.kind)]) return ref;
    let nextRef: EntityRef | null = ref;
    const entityLabel = ENTITY_CATALOG[ref.kind]?.shortLabel ?? ref.kind;
    this._mutate(() => {
      const cur = getEntityData(this.level, ref);
      if (cur === null) {
        nextRef = null;
        return;
      }
      if (ref.kind === 'floor_gap') {
        const nextX = Number(patch.x);
        if (Number.isFinite(nextX)) {
          setEntityData(this.level, ref, nextX);
          const sel = this.selection.some((r) => sameRef(r, ref)) ? [ref] : [];
          const remapped = sortFloorGapsAndRemapSelection(this.level, sel.length ? sel : [ref]);
          nextRef = remapped.find((r) => r.kind === 'floor_gap') ?? ref;
          if (sel.length > 0) {
            this.selection = sortFloorGapsAndRemapSelection(this.level, this.selection);
          }
        }
        return;
      }

      const obj = cur as Record<string, unknown>;
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined) obj[key] = value;
      }
      setEntityData(this.level, ref, obj);

      if (ref.kind === 'wonder_coin') normalizeUniqueIds(this.level.wonder_coins);
      if (ref.kind === 'secret_stash') normalizeUniqueIds(this.level.secret_stashes);

      if (ref.kind === 'platform_terrace' || ref.kind === 'platform_pillar') {
        const plat = obj as unknown as PlatformData;
        const nextKind: EntityKind = isTerracePlatform(plat) ? 'platform_terrace' : 'platform_pillar';
        if (nextKind !== ref.kind) {
          nextRef = { kind: nextKind, index: ref.index };
          this.selection = this.selection.map((s) => (sameRef(s, ref) ? nextRef! : s));
        }
      }
    }, label ?? `Edit ${entityLabel}`);
    return nextRef;
  }

  moveSelection(dx: number, dy: number, snapOverride?: boolean): void {
    if (this._creatorLocked) return;
    const unlocked = this.selection.filter((r) => !this.layerLocked[getEntityLayer(r.kind)]);
    if (unlocked.length === 0) return;

    const anchorBounds = getEntityBoundsPx(this.level, unlocked[0]);
    let effDx = Math.round(dx);
    let effDy = Math.round(dy);
    const useSnap = snapOverride !== undefined ? snapOverride : this.snapToGrid;
    if (useSnap && this.gridSizePx > 0 && anchorBounds) {
      effDx = this._snapCoord(anchorBounds.x + dx, true) - anchorBounds.x;
      effDy = this._snapCoord(anchorBounds.y + dy, true) - anchorBounds.y;
    }
    if (effDx === 0 && effDy === 0) return;

    this._mutate(() => {
      let movedGap = false;
      for (const ref of unlocked) {
        if (ref.kind === 'floor_gap') {
          const curVal = this.level.floor_gaps[ref.index];
          if (Number.isFinite(curVal)) {
            this.level.floor_gaps[ref.index] = Math.max(0, Math.round(curVal + effDx));
            movedGap = true;
          }
          continue;
        }
        const data = getEntityData(this.level, ref);
        if (data === null) continue;
        shiftEntityHoriz(data, ref.kind, effDx);
        shiftEntityVert(data, ref.kind, effDy);
        if (ref.kind === 'player_start') {
          setEntityData(this.level, ref, data);
        }
      }
      if (movedGap) {
        this.selection = sortFloorGapsAndRemapSelection(this.level, this.selection);
      }
    }, 'Move Selection');
  }

  resizeEntity(ref: EntityRef, patch: Record<string, unknown>): EntityRef | null {
    if (this._creatorLocked) return null;
    const sanitized: Record<string, unknown> = { ...patch };
    if ('tile_width' in sanitized) {
      sanitized.tile_width = Math.max(1, Math.min(20, Math.floor(Number(sanitized.tile_width) || 1)));
    }
    if ('tile_height' in sanitized) {
      sanitized.tile_height = Math.max(1, Math.min(5, Math.floor(Number(sanitized.tile_height) || 1)));
    }
    if ('tile_count' in sanitized) {
      const minCount = ref.kind === 'float_platform' || ref.kind === 'spike_platform' ? 2 : 1;
      sanitized.tile_count = Math.max(minCount, Math.min(24, Math.floor(Number(sanitized.tile_count) || minCount)));
    }
    if ('brick_count' in sanitized) {
      sanitized.brick_count = Math.max(2, Math.min(24, Math.floor(Number(sanitized.brick_count) || 2)));
    }
    if ('w' in sanitized) {
      sanitized.w = Math.max(1, Math.min(32, Math.floor(Number(sanitized.w) || 1)));
    }
    if ('h' in sanitized) {
      sanitized.h = Math.max(1, Math.min(20, Math.floor(Number(sanitized.h) || 1)));
    }
    const entityLabel = ENTITY_CATALOG[ref.kind]?.shortLabel ?? ref.kind;
    return this.updateEntity(ref, sanitized, `Resize ${entityLabel}`);
  }

  deleteSelection(): number {
    if (this._creatorLocked) return 0;
    const deletable = this.selection.filter(
      (r) => !this.layerLocked[getEntityLayer(r.kind)] && r.kind !== 'player_start',
    );
    if (deletable.length === 0) return 0;

    let deletedCount = 0;
    this._mutate(() => {
      // Group array refs by underlying LevelData storage key so shared arrays (platforms) delete safely descending
      const grouped = new Map<string, EntityRef[]>();
      const singletons: EntityRef[] = [];

      for (const ref of deletable) {
        const key = ARRAY_STORAGE_KEY[ref.kind];
        if (!key) {
          singletons.push(ref);
        } else {
          const list = grouped.get(String(key)) || [];
          list.push(ref);
          grouped.set(String(key), list);
        }
      }

      for (const ref of singletons) {
        if (deleteEntityAt(this.level, ref)) deletedCount++;
      }

      // Delete rails after other items if needed, or in descending index order per storage bucket
      for (const [, refs] of grouped) {
        const sorted = [...refs].sort((a, b) => b.index - a.index);
        const seenIdx = new Set<number>();
        for (const ref of sorted) {
          if (seenIdx.has(ref.index)) continue;
          seenIdx.add(ref.index);
          if (deleteEntityAt(this.level, ref)) deletedCount++;
        }
      }
      this.selection = [];
    }, 'Delete');
    return deletedCount;
  }

  duplicateSelection(offsetPx = 24): EntityRef[] {
    if (this._creatorLocked) return [];
    const items: Array<{ kind: EntityKind; data: unknown }> = [];
    for (const ref of this.selection) {
      if (ENTITY_CATALOG[ref.kind].singleton) continue;
      const raw = getEntityData(this.level, ref);
      if (raw === null) continue;
      if (ref.kind === 'floor_gap') {
        const gx = Number((raw as { x?: number }).x ?? 0);
        items.push({ kind: 'floor_gap', data: gx + offsetPx });
      } else {
        const clone = structuredClone(raw);
        shiftEntityHoriz(clone, ref.kind, offsetPx);
        items.push({ kind: ref.kind, data: clone });
      }
    }
    if (items.length === 0) return [];
    return this.addEntitiesBatch(items, { selectNew: true, label: 'Duplicate Selection' });
  }

  copySelection(): number {
    if (this._creatorLocked) return 0;
    const copied: Array<{ kind: EntityKind; data: unknown }> = [];
    for (const ref of this.selection) {
      const raw = getEntityData(this.level, ref);
      if (raw === null) continue;
      copied.push({ kind: ref.kind, data: structuredClone(raw) });
    }
    this.clipboard = copied;
    return copied.length;
  }

  pasteAt(xPx: number, yPx: number): EntityRef[] {
    if (this._creatorLocked) return [];
    if (this.clipboard.length === 0) return [];
    let minX = Infinity;
    let minY = Infinity;
    for (const entry of this.clipboard) {
      const b = ENTITY_CATALOG[entry.kind].getBoundsPx(entry.data, this.level);
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
    }
    if (!Number.isFinite(minX)) minX = 0;
    if (!Number.isFinite(minY)) minY = FLOOR_Y - 32;

    const targetX = this._snapCoord(xPx);
    const targetY = this._snapCoord(yPx);
    const dx = targetX - minX;
    const dy = targetY - minY;

    const batch: Array<{ kind: EntityKind; data: unknown }> = [];
    for (const entry of this.clipboard) {
      if (entry.kind === 'floor_gap') {
        const gx = Number((entry.data as { x?: number })?.x ?? entry.data);
        batch.push({ kind: 'floor_gap', data: Math.max(0, Math.round(gx + dx)) });
        continue;
      }
      const clone = structuredClone(entry.data);
      shiftEntityHoriz(clone, entry.kind, dx);
      shiftEntityVert(clone, entry.kind, dy);
      batch.push({ kind: entry.kind, data: clone });
    }
    return this.addEntitiesBatch(batch, { selectNew: true, label: 'Paste Selection' });
  }

  alignSelection(mode: 'left' | 'center' | 'right' | 'top' | 'bottom'): void {
    if (this._creatorLocked) return;
    const entries = this.selection
      .filter((r) => !this.layerLocked[getEntityLayer(r.kind)])
      .map((ref) => ({ ref, bounds: getEntityBoundsPx(this.level, ref) }))
      .filter((e): e is { ref: EntityRef; bounds: Rect2D } => e.bounds !== null);

    if (entries.length < 2) return;

    const minX = Math.min(...entries.map((e) => e.bounds.x));
    const maxR = Math.max(...entries.map((e) => e.bounds.x + e.bounds.w));
    const centerX = (minX + maxR) * 0.5;
    const minY = Math.min(...entries.map((e) => e.bounds.y));
    const maxB = Math.max(...entries.map((e) => e.bounds.y + e.bounds.h));

    this._mutate(() => {
      let gapChanged = false;
      for (const { ref, bounds } of entries) {
        let dx = 0;
        let dy = 0;
        if (mode === 'left') dx = minX - bounds.x;
        else if (mode === 'right') dx = maxR - (bounds.x + bounds.w);
        else if (mode === 'center') dx = centerX - (bounds.x + bounds.w * 0.5);
        else if (mode === 'top') dy = minY - bounds.y;
        else if (mode === 'bottom') dy = maxB - (bounds.y + bounds.h);

        dx = Math.round(dx);
        dy = Math.round(dy);
        if (ref.kind === 'floor_gap') {
          if (dx !== 0) {
            this.level.floor_gaps[ref.index] = Math.max(0, this.level.floor_gaps[ref.index] + dx);
            gapChanged = true;
          }
          continue;
        }
        const data = getEntityData(this.level, ref);
        if (data === null) continue;
        if (dx !== 0) shiftEntityHoriz(data, ref.kind, dx);
        if (dy !== 0) shiftEntityVert(data, ref.kind, dy);
        if (ref.kind === 'player_start') setEntityData(this.level, ref, data);
      }
      if (gapChanged) {
        this.selection = sortFloorGapsAndRemapSelection(this.level, this.selection);
      }
    }, `Align Selection (${mode})`);
  }

  distributeSelectionHoriz(): void {
    if (this._creatorLocked) return;
    const entries = this.selection
      .filter((r) => !this.layerLocked[getEntityLayer(r.kind)])
      .map((ref) => ({ ref, bounds: getEntityBoundsPx(this.level, ref) }))
      .filter((e): e is { ref: EntityRef; bounds: Rect2D } => e.bounds !== null);

    if (entries.length < 3) return;
    entries.sort((a, b) => a.bounds.x + a.bounds.w * 0.5 - (b.bounds.x + b.bounds.w * 0.5));

    const firstCx = entries[0].bounds.x + entries[0].bounds.w * 0.5;
    const lastCx = entries[entries.length - 1].bounds.x + entries[entries.length - 1].bounds.w * 0.5;

    this._mutate(() => {
      let gapChanged = false;
      for (let i = 1; i < entries.length - 1; i++) {
        const { ref, bounds } = entries[i];
        const targetCx = firstCx + ((lastCx - firstCx) * i) / (entries.length - 1);
        const curCx = bounds.x + bounds.w * 0.5;
        const dx = Math.round(targetCx - curCx);
        if (dx === 0) continue;
        if (ref.kind === 'floor_gap') {
          this.level.floor_gaps[ref.index] = Math.max(0, this.level.floor_gaps[ref.index] + dx);
          gapChanged = true;
          continue;
        }
        const data = getEntityData(this.level, ref);
        if (data === null) continue;
        shiftEntityHoriz(data, ref.kind, dx);
        if (ref.kind === 'player_start') setEntityData(this.level, ref, data);
      }
      if (gapChanged) {
        this.selection = sortFloorGapsAndRemapSelection(this.level, this.selection);
      }
    }, 'Distribute Selection');
  }

  mirrorSelectionHoriz(): void {
    if (this._creatorLocked) return;
    const entries = this.selection
      .filter((r) => !this.layerLocked[getEntityLayer(r.kind)])
      .map((ref) => ({ ref, bounds: getEntityBoundsPx(this.level, ref) }))
      .filter((e): e is { ref: EntityRef; bounds: Rect2D } => e.bounds !== null);

    if (entries.length === 0) return;

    const minX = Math.min(...entries.map((e) => e.bounds.x));
    const maxR = Math.max(...entries.map((e) => e.bounds.x + e.bounds.w));

    this._mutate(() => {
      let gapChanged = false;
      for (const { ref, bounds } of entries) {
        const targetLeft = minX + maxR - (bounds.x + bounds.w);
        const dx = Math.round(targetLeft - bounds.x);

        if (ref.kind === 'floor_gap') {
          this.level.floor_gaps[ref.index] = Math.max(0, this.level.floor_gaps[ref.index] + dx);
          gapChanged = true;
          continue;
        }
        const data = getEntityData(this.level, ref);
        if (data === null) continue;

        if (ENTITY_CATALOG[ref.kind].hasPatrol && data && typeof data === 'object') {
          const obj = data as Partial<SpiderData & BirdData & FishData & CircularSawData>;
          const frameW =
            ref.kind === 'spider' || ref.kind === 'jumping_spider'
              ? 64
              : ref.kind === 'bird' || ref.kind === 'faster_bird'
                ? 48
                : ref.kind === 'circular_saw'
                  ? 32
                  : 0;
          if (typeof obj.vx === 'number') obj.vx = -obj.vx;
          if (typeof obj.direction === 'number') obj.direction = -obj.direction;
          if (typeof obj.patrol_x0 === 'number' && typeof obj.patrol_x1 === 'number') {
            const oldP0 = obj.patrol_x0;
            const oldP1 = obj.patrol_x1;
            obj.patrol_x0 = Math.max(0, Math.round(minX + maxR - oldP1));
            obj.patrol_x1 = Math.max(obj.patrol_x0, Math.round(minX + maxR - oldP0));
          }
          if (frameW > 0 && typeof obj.x === 'number') {
            obj.x = Math.max(0, Math.round(obj.x + dx));
          } else if (typeof obj.x === 'number') {
            obj.x = Math.max(0, Math.round(obj.x + dx));
          }
        } else {
          shiftEntityHoriz(data, ref.kind, dx);
        }
        if (ref.kind === 'player_start') setEntityData(this.level, ref, data);
      }
      if (gapChanged) {
        this.selection = sortFloorGapsAndRemapSelection(this.level, this.selection);
      }
    }, 'Mirror Selection');
  }

  nudgeSelection(dx: number, dy: number): void {
    if (this._creatorLocked) return;
    this.moveSelection(dx, dy, false);
  }

  selectAllInLayer(layerId: LayerId): EntityRef[] {
    if (this._creatorLocked) return [];
    if (this.layerLocked[layerId]) {
      this.selection = [];
      this._notify();
      return [];
    }
    this.selection = listEntityRefs(this.level).filter((ref) => getEntityLayer(ref.kind) === layerId);
    this._notify();
    return this.selection;
  }

  setSelection(refs: EntityRef[]): void {
    if (this._creatorLocked) return;
    this.selection = refs;
    this._sanitizeSelection();
    this._notify();
  }

  toggleSelection(ref: EntityRef): void {
    if (this._creatorLocked) return;
    const idx = this.selection.findIndex((r) => sameRef(r, ref));
    if (idx >= 0) {
      this.selection.splice(idx, 1);
    } else {
      this.selection.push(ref);
    }
    this._sanitizeSelection();
    this._notify();
  }

  clearSelection(): void {
    if (this._creatorLocked) return;
    if (this.selection.length === 0) return;
    this.selection = [];
    this._notify();
  }

  undo(): boolean {
    if (this._creatorLocked) return false;
    if (this.undoStack.length === 0) return false;
    this._syncHistoryMetaStacks();
    this._txSnapshot = null;
    this._txPrevMeta = null;
    this._txPendingLabel = null;
    this.redoStack.push(JSON.stringify(this.level));
    this._redoMeta.push({ ...this._currentMeta });
    const prev = this.undoStack.pop()!;
    this._currentMeta = this._undoMeta.pop() ?? this._metaFromSnapshot(prev, 'Initial Load');
    this.level = normalizeLevelShape(JSON.parse(prev) as LevelData);
    this._sanitizeSelection();
    this.analytics = computeCourseAnalytics(this.level);
    this.validation = this._evaluateValidation();
    this.dirty = true;
    this._notify();
    return true;
  }

  redo(): boolean {
    if (this._creatorLocked) return false;
    if (this.redoStack.length === 0) return false;
    this._syncHistoryMetaStacks();
    this._txSnapshot = null;
    this._txPrevMeta = null;
    this._txPendingLabel = null;
    this.undoStack.push(JSON.stringify(this.level));
    this._undoMeta.push({ ...this._currentMeta });
    const next = this.redoStack.pop()!;
    this._currentMeta = this._redoMeta.pop() ?? this._metaFromSnapshot(next, 'Edit Course');
    this.level = normalizeLevelShape(JSON.parse(next) as LevelData);
    this._sanitizeSelection();
    this.analytics = computeCourseAnalytics(this.level);
    this.validation = this._evaluateValidation();
    this.dirty = true;
    this._notify();
    return true;
  }

  /** Returns chronological undo/redo timeline `[...undoEntries, currentEntry, ...redoEntries]`. */
  getHistoryTimeline(): HistoryEntryMeta[] {
    this._syncHistoryMetaStacks();
    const out: HistoryEntryMeta[] = [];

    for (let i = 0; i < this.undoStack.length; i++) {
      const m = this._undoMeta[i];
      out.push({
        index: i,
        label: m.label,
        timestampMs: m.timestampMs,
        entityCount: m.entityCount,
        isCurrent: false,
      });
    }

    const currentIndex = this.undoStack.length;
    out.push({
      index: currentIndex,
      label: this._currentMeta.label,
      timestampMs: this._currentMeta.timestampMs,
      entityCount: listEntityRefs(this.level).length,
      isCurrent: true,
    });

    // redoStack is LIFO: top of stack (last element) is immediate next state
    for (let j = this.redoStack.length - 1; j >= 0; j--) {
      const m = this._redoMeta[j];
      const chronologicalIdx = currentIndex + (this.redoStack.length - j);
      out.push({
        index: chronologicalIdx,
        label: m.label,
        timestampMs: m.timestampMs,
        entityCount: m.entityCount,
        isCurrent: false,
      });
    }

    return out;
  }

  /** Jump cleanly to any exact timeline index across undo/redo stacks in a single notification. */
  jumpToHistory(targetIndex: number): boolean {
    if (this._creatorLocked) return false;
    this._syncHistoryMetaStacks();
    if (!Number.isFinite(targetIndex) || Math.floor(targetIndex) !== targetIndex) return false;

    const currentIndex = this.undoStack.length;
    const total = this.undoStack.length + 1 + this.redoStack.length;
    if (targetIndex < 0 || targetIndex >= total || targetIndex === currentIndex) {
      return false;
    }

    this._txSnapshot = null;
    this._txPrevMeta = null;
    this._txPendingLabel = null;

    if (targetIndex < currentIndex) {
      const steps = currentIndex - targetIndex;
      this.redoStack.push(JSON.stringify(this.level));
      this._redoMeta.push({ ...this._currentMeta });
      for (let s = 0; s < steps - 1; s++) {
        this.redoStack.push(this.undoStack.pop()!);
        this._redoMeta.push(this._undoMeta.pop()!);
      }
      const targetJson = this.undoStack.pop()!;
      const targetMeta = this._undoMeta.pop() ?? this._metaFromSnapshot(targetJson, 'Initial Load');
      this.level = normalizeLevelShape(JSON.parse(targetJson) as LevelData);
      this._currentMeta = { ...targetMeta };
    } else {
      const steps = targetIndex - currentIndex;
      this.undoStack.push(JSON.stringify(this.level));
      this._undoMeta.push({ ...this._currentMeta });
      for (let s = 0; s < steps - 1; s++) {
        this.undoStack.push(this.redoStack.pop()!);
        this._undoMeta.push(this._redoMeta.pop()!);
      }
      const targetJson = this.redoStack.pop()!;
      const targetMeta = this._redoMeta.pop() ?? this._metaFromSnapshot(targetJson, 'Edit Course');
      this.level = normalizeLevelShape(JSON.parse(targetJson) as LevelData);
      this._currentMeta = { ...targetMeta };
    }

    this._sanitizeSelection();
    this.analytics = computeCourseAnalytics(this.level);
    this.validation = this._evaluateValidation();
    this.dirty = true;
    this._notify();
    return true;
  }

  setCameraBookmark(
    slot: CameraBookmarkSlot,
    bookmark: { xPx: number; yPx: number; zoom: number; label?: string },
  ): CameraBookmark | null {
    if (!VALID_BOOKMARK_SLOTS.has(slot)) return null;
    const xPx = Number.isFinite(bookmark.xPx) ? Math.round(bookmark.xPx) : 0;
    const yPx = Number.isFinite(bookmark.yPx) ? Math.round(bookmark.yPx) : 150;
    const zoom = Number.isFinite(bookmark.zoom) && bookmark.zoom > 0 ? Number(bookmark.zoom.toFixed(3)) : 1;
    const cleanLabel = typeof bookmark.label === 'string' && bookmark.label.trim() ? bookmark.label.trim() : `View ${slot}`;
    const saved: CameraBookmark = {
      slot,
      xPx,
      yPx,
      zoom,
      label: cleanLabel.slice(0, 48),
    };
    this._cameraBookmarks.set(slot, saved);
    this._notify();
    return { ...saved };
  }

  getCameraBookmark(slot: CameraBookmarkSlot): CameraBookmark | null {
    const found = this._cameraBookmarks.get(slot);
    return found ? { ...found } : null;
  }

  listCameraBookmarks(): CameraBookmark[] {
    return Array.from(this._cameraBookmarks.values())
      .sort((a, b) => a.slot - b.slot)
      .map((b) => ({ ...b }));
  }

  clearCameraBookmark(slot: CameraBookmarkSlot): boolean {
    if (!this._cameraBookmarks.has(slot)) return false;
    this._cameraBookmarks.delete(slot);
    this._notify();
    return true;
  }

  private _evaluateValidation(): {
    issues: ValidationIssue[];
    resolvedPreview: LevelData;
    scoreLabel: string;
  } {
    const physics = PhysicsWorld.createSync(this.level);
    try {
      const res = validateAndResolveWorldVolumes(this.level, physics);
      const issues: ValidationIssue[] = [];
      const worldW = worldWidthPx(this.level);

      // 1. Schema & Hard Engine Limits
      if (!this.level.last_star) {
        issues.push({
          severity: 'error',
          source: 'schema',
          message: 'Missing Goal Star (last_star). Place a Goal Star so players can clear the course.',
        });
      }

      const gapCount = (this.level.floor_gaps || []).length;
      if (gapCount > 8) {
        issues.push({
          severity: 'error',
          source: 'schema',
          message: `Too many waterfall floor gaps (${gapCount}/8 max supported by WebGL2 water shader).`,
        });
      }

      const spawn = effectiveSpawn(this.level);
      if (spawn.x < 0 || spawn.x > worldW) {
        issues.push({
          severity: 'error',
          source: 'schema',
          ref: { kind: 'player_start', index: 0 },
          xPx: spawn.x,
          message: `Player spawn x=${spawn.x} is outside world bounds [0..${worldW}].`,
        });
      } else if (physics.isInWaterGapPx(spawn.x + 24, 0)) {
        issues.push({
          severity: 'error',
          source: 'overlap',
          ref: { kind: 'player_start', index: 0 },
          xPx: spawn.x + 24,
          message: `Player spawn at x=${spawn.x} sits inside a waterfall gap.`,
        });
      }

      const railCount = (this.level.rails || []).length;
      (this.level.float_platforms || []).forEach((fp, i) => {
        if (String(fp.mode).toUpperCase() === 'RAIL') {
          if (!Number.isInteger(fp.rail_index) || fp.rail_index < 0 || fp.rail_index >= railCount) {
            issues.push({
              severity: 'error',
              source: 'schema',
              ref: { kind: 'float_platform', index: i },
              xPx: fp.x,
              message: `float_platforms[${i}] references invalid rail_index=${fp.rail_index} (rails=${railCount}).`,
            });
          }
        }
      });

      (this.level.spike_blocks || []).forEach((sb, i) => {
        if (!Number.isInteger(sb.rail_index) || sb.rail_index < 0 || sb.rail_index >= railCount) {
          issues.push({
            severity: 'error',
            source: 'schema',
            ref: { kind: 'spike_block', index: i },
            message: `spike_blocks[${i}] references invalid rail_index=${sb.rail_index} (rails=${railCount}).`,
          });
        }
      });

      // 2. Direct WaterVolume gap checks on raw fish & flames (before validator auto-snaps preview)
      const outsideFishKeys = new Set<string>();
      (this.level.fish || []).forEach((f, i) => {
        if (!physics.isInWaterGapPx(f.x, 0)) {
          outsideFishKeys.add(`fish[${i}]`);
          issues.push({
            severity: 'error',
            source: 'overlap',
            ref: { kind: 'fish', index: i },
            xPx: f.x,
            message: `fish[${i}] at x=${f.x} is outside WaterVolume floor gaps.`,
          });
        }
      });
      (this.level.faster_fish || []).forEach((f, i) => {
        if (!physics.isInWaterGapPx(f.x, 0)) {
          outsideFishKeys.add(`faster_fish[${i}]`);
          issues.push({
            severity: 'error',
            source: 'overlap',
            ref: { kind: 'faster_fish', index: i },
            xPx: f.x,
            message: `faster_fish[${i}] at x=${f.x} is outside WaterVolume floor gaps.`,
          });
        }
      });

      const outsideFlameKeys = new Set<string>();
      (this.level.blue_flames || []).forEach((fl, i) => {
        if (!physics.isInWaterGapPx(fl.x + 16, 0) && !physics.isInWaterGapPx(fl.x, 0)) {
          outsideFlameKeys.add(`blue_flames[${i}]`);
          issues.push({
            severity: 'warning',
            source: 'overlap',
            ref: { kind: 'blue_flame', index: i },
            xPx: fl.x + 16,
            message: `blue_flames[${i}] at x=${fl.x} is outside WaterVolume floor gaps.`,
          });
        }
      });
      (this.level.fire_flames || []).forEach((fl, i) => {
        if (!physics.isInWaterGapPx(fl.x + 16, 0) && !physics.isInWaterGapPx(fl.x, 0)) {
          outsideFlameKeys.add(`fire_flames[${i}]`);
          issues.push({
            severity: 'warning',
            source: 'overlap',
            ref: { kind: 'fire_flame', index: i },
            xPx: fl.x + 16,
            message: `fire_flames[${i}] at x=${fl.x} is outside WaterVolume floor gaps.`,
          });
        }
      });

      // 3. Overlaps & Reachability from Physics Validator
      for (const msg of res.overlaps) {
        if (msg.startsWith('fish x=') && outsideFishKeys.size > 0) continue;
        const loc = resolveRefFromLabel(msg, this.level);
        issues.push({
          severity: 'error',
          source: 'overlap',
          message: msg,
          ref: loc.ref,
          xPx: loc.xPx,
        });
      }

      for (const msg of res.reachabilityIssues) {
        const loc = resolveRefFromLabel(msg, this.level);
        issues.push({
          severity: 'error',
          source: 'reachability',
          message: msg,
          ref: loc.ref,
          xPx: loc.xPx,
        });
      }

      for (const msg of res.adjustments) {
        const prefix = msg.split(':')[0];
        if (outsideFishKeys.has(prefix) || outsideFlameKeys.has(prefix)) continue;
        const loc = resolveRefFromLabel(msg, this.level);
        issues.push({
          severity: 'warning',
          source: 'adjustment',
          message: msg,
          ref: loc.ref,
          xPx: loc.xPx,
        });
      }

      // 4. Duplicate IDs check
      const checkIds = (arr: Array<{ id: number }> | undefined, kind: 'wonder_coin' | 'secret_stash') => {
        const seen = new Set<number>();
        (arr || []).forEach((item, i) => {
          if (seen.has(item.id) || item.id <= 0) {
            issues.push({
              severity: 'warning',
              source: 'schema',
              ref: { kind, index: i },
              message: `${kind}[${i}] has duplicate or invalid id=${item.id}.`,
            });
          }
          seen.add(item.id);
        });
      };
      checkIds(this.level.wonder_coins, 'wonder_coin');
      checkIds(this.level.secret_stashes, 'secret_stash');

      const errorCount = issues.filter((i) => i.severity === 'error').length;
      const warnCount = issues.filter((i) => i.severity === 'warning').length;
      let scoreLabel = 'Play-Ready (0 issues)';
      if (errorCount > 0) {
        scoreLabel = `${errorCount} error${errorCount === 1 ? '' : 's'}${warnCount > 0 ? `, ${warnCount} warning${warnCount === 1 ? '' : 's'}` : ''}`;
      } else if (warnCount > 0) {
        scoreLabel = `${warnCount} warning${warnCount === 1 ? '' : 's'}`;
      }

      return {
        issues,
        resolvedPreview: res.level,
        scoreLabel,
      };
    } finally {
      physics.dispose();
    }
  }

  runValidationNow(): { issues: ValidationIssue[]; resolvedPreview: LevelData; scoreLabel: string } {
    this.validation = this._evaluateValidation();
    this._notify();
    return this.validation;
  }

  private _snapFishAndFlamesInternal(): number {
    let changes = 0;
    const physics = PhysicsWorld.createSync(this.level);
    try {
      const waters = physics.getWaterVolumes();
      if (waters.length === 0) return 0;
      const interior = waters.filter((w) => w.x0Px > 0);
      const pool = interior.length > 0 ? interior : waters;
      const usedGaps = new Set<number>();

      const snapOneFish = (f: FishData) => {
        let best = pool[0];
        let bestScore = Infinity;
        for (const w of pool) {
          const penalty = usedGaps.has(w.index) ? 10000 : 0;
          const d = Math.abs(w.centerXPx - f.x) + penalty;
          if (d < bestScore) {
            bestScore = d;
            best = w;
          }
        }
        usedGaps.add(best.index);
        const x0 = best.x0Px + 4;
        const x1 = best.x1Px - 4;
        if (f.x < best.x0Px || f.x > best.x1Px || f.patrol_x0 < best.x0Px || f.patrol_x1 > best.x1Px) {
          f.x = best.centerXPx;
          f.patrol_x0 = x0;
          f.patrol_x1 = x1;
          changes++;
        }
      };

      for (const f of this.level.fish || []) snapOneFish(f);
      for (const f of this.level.faster_fish || []) snapOneFish(f);

      const snapOneFlame = (fl: { x: number }) => {
        if (physics.isInWaterGapPx(fl.x + 16, 0)) return;
        let best = pool[0];
        let bestScore = Infinity;
        for (const w of pool) {
          const penalty = usedGaps.has(w.index) ? 500 : 0;
          const d = Math.abs(w.gapX - fl.x) + penalty;
          if (d < bestScore) {
            bestScore = d;
            best = w;
          }
        }
        fl.x = best.gapX;
        changes++;
      };

      for (const fl of this.level.blue_flames || []) snapOneFlame(fl);
      for (const fl of this.level.fire_flames || []) snapOneFlame(fl);
    } finally {
      physics.dispose();
    }
    return changes;
  }

  snapFishAndFlamesToGaps(): number {
    if (this._creatorLocked) return 0;
    let changes = 0;
    this._mutate(() => {
      changes = this._snapFishAndFlamesInternal();
    }, 'Snap Water Entities');
    return changes;
  }

  autoBraceBridgesWithPiers(): number {
    if (this._creatorLocked) return 0;
    let added = 0;
    this._mutate(() => {
      const platforms = ensureArrayProp<PlatformData>(this.level, 'platforms');
      for (const br of this.level.bridges || []) {
        const brW = Math.max(2, Math.floor(Number(br.brick_count ?? 2))) * BRIDGE_TILE_W;
        const leftX = br.x;
        const rightX = br.x + brW;
        const th = Math.max(1, Math.min(4, Math.round((FLOOR_Y + 16 - br.y) / TILE_SIZE)));

        const hasSupportAt = (edgeX: number, isLeft: boolean): boolean =>
          platforms.some((p) => {
            const pw = Math.max(1, Math.floor(Number(p.tile_width ?? 1))) * TILE_SIZE;
            const pTop = platformTopY(Math.max(1, Math.floor(Number(p.tile_height ?? 1))));
            if (Math.abs(pTop - br.y) > 20) return false;
            return isLeft ? p.x <= edgeX && p.x + pw >= edgeX - 16 : p.x <= edgeX + 16 && p.x + pw >= edgeX;
          });

        if (!hasSupportAt(leftX, true)) {
          const pierX = Math.max(0, Math.round(leftX - TILE_SIZE));
          const pTop = platformTopY(th);
          platforms.push({
            x: pierX,
            tile_height: th,
            tile_width: 1,
            surface: 'pillar',
          });
          added++;
          // If taller than Mango's direct jump height and no climbable reaches it, anchor a vine
          if (FLOOR_Y - pTop > 66) {
            const hasVineNear = (this.level.vines || []).some(
              (v) => v.x >= pierX - 24 && v.x <= pierX + 28 && v.y <= pTop + 12,
            );
            const hasRopeNear = (this.level.ropes || []).some(
              (r) => r.x >= pierX - 24 && r.x <= pierX + 28 && r.y <= pTop + 12,
            );
            const hasLadderNear = (this.level.ladders || []).some(
              (l) => l.x >= pierX - 24 && l.x <= pierX + 28 && l.y <= pTop + 12,
            );
            if (!hasVineNear && !hasRopeNear && !hasLadderNear) {
              const vines = ensureArrayProp<ClimbableData>(this.level, 'vines');
              const tileCount = Math.max(3, Math.ceil((FLOOR_Y - pTop - 44) / 19) + 1);
              vines.push({ x: pierX + 8, y: pTop, tile_count: tileCount });
              added++;
            }
          }
        }
        if (!hasSupportAt(rightX, false)) {
          platforms.push({
            x: Math.max(0, Math.round(rightX)),
            tile_height: th,
            tile_width: 1,
            surface: 'pillar',
          });
          added++;
        }
      }
    }, 'Brace Bridges');
    return added;
  }

  applyAutoResolve(): number {
    if (this._creatorLocked) return 0;
    let fixes = 0;
    this._mutate(() => {
      // 1. Ensure Goal Star exists
      if (!this.level.last_star) {
        const worldW = worldWidthPx(this.level);
        this.level.last_star = {
          x: Math.max(160, worldW - 100),
          y: 124,
        };
        fixes++;
      }

      // 2. Cap floor_gaps at 8 max & sort
      if (this.level.floor_gaps.length > 8) {
        this.level.floor_gaps = [...this.level.floor_gaps].sort((a, b) => a - b).slice(0, 8);
        fixes++;
      }

      // 3. Fix invalid rail_index bindings
      const rails = ensureArrayProp<RailData>(this.level, 'rails');
      for (const fp of this.level.float_platforms || []) {
        if (fp.mode === 'RAIL') {
          if (rails.length === 0) {
            fp.mode = 'STATIC';
            fp.rail_index = 0;
            fixes++;
          } else if (!Number.isInteger(fp.rail_index) || fp.rail_index < 0 || fp.rail_index >= rails.length) {
            fp.rail_index = Math.max(0, Math.min(rails.length - 1, Math.round(Number(fp.rail_index) || 0)));
            fixes++;
          }
        }
      }
      for (const sb of this.level.spike_blocks || []) {
        if (rails.length === 0) {
          rails.push({ layout: 'HORIZ', x: 240, y: 120, w: 6, h: 1, end_cap: 1 });
          sb.rail_index = 0;
          fixes++;
        } else if (!Number.isInteger(sb.rail_index) || sb.rail_index < 0 || sb.rail_index >= rails.length) {
          sb.rail_index = Math.max(0, Math.min(rails.length - 1, Math.round(Number(sb.rail_index) || 0)));
          fixes++;
        }
      }

      // 4. Snap fish & flames into valid water gaps
      fixes += this._snapFishAndFlamesInternal();

      // 5. Run PhysicsWorld + validator and apply resolved positions (collectibles, stars, etc.)
      const phys = PhysicsWorld.createSync(this.level);
      try {
        const res = validateAndResolveWorldVolumes(this.level, phys);
        if (res.adjustments.length > 0) {
          this.level = normalizeLevelShape(res.level);
          fixes += res.adjustments.length;
        }
      } finally {
        phys.dispose();
      }

      // 6. Relocate overlapping ground props (bouncepads, wonder_buds, checkpoints) & de-overlap coins/wonder_coins
      const phys2 = PhysicsWorld.createSync(this.level);
      try {
        const pillars = phys2.getSolidPillarBoxesPx();
        const bridges = (this.level.bridges || []).map((br) => ({
          x0: br.x,
          x1: br.x + Math.max(1, br.brick_count || 1) * BRIDGE_TILE_W,
        }));
        const worldW = worldWidthPx(this.level);
        const OVERHANG = 5.1;

        const isClearGroundCenter = (
          cx: number,
          halfW: number,
          ignoreBouncepad?: BouncepadData,
          ignoreBud?: WonderBudData,
          checkTerracesOnly = false,
        ): boolean => {
          if (cx < 32 || cx > worldW - 48) return false;
          if (phys2.isInWaterGapPx(cx, -halfW)) return false;
          for (const p of pillars) {
            if (checkTerracesOnly && p.surface !== 'terrace') continue;
            if (cx + halfW > p.x - OVERHANG && cx - halfW < p.x + p.w + OVERHANG) return false;
          }
          if (!checkTerracesOnly) {
            for (const br of bridges) {
              if (cx >= br.x0 - 4 && cx <= br.x1 + 4) return false;
            }
          }
          for (const arr of [this.level.bouncepads_small, this.level.bouncepads_medium, this.level.bouncepads_high]) {
            for (const bp of arr || []) {
              if (bp === ignoreBouncepad) continue;
              if (Math.abs(cx - (bp.x + 24)) < 36) return false;
            }
          }
          for (const wb of this.level.wonder_buds || []) {
            if (wb === ignoreBud) continue;
            if (Math.abs(cx - (wb.x + 11)) < 28) return false;
          }
          return true;
        };

        const findNearestClearX = (
          startCx: number,
          halfW: number,
          ignoreBouncepad?: BouncepadData,
          ignoreBud?: WonderBudData,
          checkTerracesOnly = false,
        ): number | null => {
          for (let dist = 0; dist <= 600; dist += 8) {
            for (const sign of dist === 0 ? [1] : [1, -1]) {
              const cand = Math.round(startCx + sign * dist);
              if (isClearGroundCenter(cand, halfW, ignoreBouncepad, ignoreBud, checkTerracesOnly)) {
                return cand;
              }
            }
          }
          return null;
        };

        for (const arr of [this.level.bouncepads_small, this.level.bouncepads_medium, this.level.bouncepads_high]) {
          for (const bp of arr || []) {
            const cx = bp.x + 24;
            if (!isClearGroundCenter(cx, 15, bp)) {
              const nextCx = findNearestClearX(cx, 15, bp);
              if (nextCx !== null) {
                bp.x = nextCx - 24;
                fixes++;
              }
            }
          }
        }

        for (const wb of this.level.wonder_buds || []) {
          const cx = wb.x + 11;
          if (!isClearGroundCenter(cx, 8, undefined, wb, true)) {
            const nextCx = findNearestClearX(cx, 8, undefined, wb, true);
            if (nextCx !== null) {
              wb.x = nextCx - 11;
              fixes++;
            }
          }
        }

        for (const cp of this.level.checkpoints || []) {
          const cy = cp.y ?? FLOOR_Y;
          if (cy >= FLOOR_Y - 12 && phys2.isInWaterGapPx(cp.x, -8)) {
            const nextCx = findNearestClearX(cp.x, 8);
            if (nextCx !== null) {
              cp.x = nextCx;
              fixes++;
            }
          }
        }

        // Lift coins that overlap Big Whimsy Coins
        for (const c of this.level.coins || []) {
          const cx = c.x + 8;
          const cy = c.y + 8 - 7.7;
          for (const wc of this.level.wonder_coins || []) {
            if (Math.hypot(cx - (wc.x + 12), cy - (wc.y + 12)) < 28) {
              c.y = Math.max(16, wc.y - 30);
              fixes++;
            }
          }
        }

        // Clamp ground spider patrol ranges clear of bouncepads & wonder_buds
        const allPads = [
          ...(this.level.bouncepads_small || []),
          ...(this.level.bouncepads_medium || []),
          ...(this.level.bouncepads_high || []),
        ];
        for (const sp of [...(this.level.spiders || []), ...(this.level.jumping_spiders || [])]) {
          const scx = sp.x + 32;
          const onTerrace = pillars.some((p) => p.surface === 'terrace' && scx >= p.x && scx <= p.x + p.w);
          if (onTerrace) continue;
          const pMin = Math.min(scx, (sp.patrol_x0 ?? sp.x) + 32);
          const pMax = Math.max(scx, (sp.patrol_x1 ?? sp.x + 64) - 32);
          for (const bp of allPads) {
            const bpCx = bp.x + 24;
            if (bpCx >= pMin - 24 && bpCx <= pMax + 24) {
              if (bpCx >= scx) {
                sp.patrol_x1 = Math.max(sp.x + 32, bpCx - 28 + 32);
              } else {
                sp.patrol_x0 = Math.min(sp.x, bpCx + 28 - 32);
              }
              fixes++;
            }
          }
          for (const wb of this.level.wonder_buds || []) {
            const budCx = wb.x + 11;
            if (budCx >= pMin - 20 && budCx <= pMax + 20) {
              if (budCx >= scx) {
                sp.patrol_x1 = Math.max(sp.x + 32, budCx - 24 + 32);
              } else {
                sp.patrol_x0 = Math.min(sp.x, budCx + 24 - 32);
              }
              fixes++;
            }
          }
        }
      } finally {
        phys2.dispose();
      }

      // 7. Normalize duplicate IDs
      normalizeUniqueIds(this.level.wonder_coins);
      normalizeUniqueIds(this.level.secret_stashes);
    }, 'Auto-Resolve Issues');
    return fixes;
  }

  applyEstimatedParTime(): void {
    if (this._creatorLocked) return;
    this.updateLevelMeta({ par_time: this.analytics.estimatedParSec });
  }

  generateCoinArcForSelection(count = 5, arcHeightPx = 56): number {
    if (this._creatorLocked) return 0;
    if (this.layerLocked.collectibles) return 0;
    const targets = this.selection.filter((ref) => supportsCoinArc(ref.kind));
    if (targets.length === 0) return 0;

    const occupiedCenters: Point2D[] = [];
    for (const c of this.level.coins || []) occupiedCenters.push({ x: c.x + 8, y: c.y + 8 });
    for (const s of this.level.star_yellows || []) occupiedCenters.push({ x: s.x + 8, y: s.y + 8 });
    for (const s of this.level.star_greens || []) occupiedCenters.push({ x: s.x + 8, y: s.y + 8 });
    for (const s of this.level.star_reds || []) occupiedCenters.push({ x: s.x + 8, y: s.y + 8 });
    for (const wc of this.level.wonder_coins || []) occupiedCenters.push({ x: wc.x + 12, y: wc.y + 12 });
    if (this.level.last_star) {
      occupiedCenters.push({ x: this.level.last_star.x + 12, y: this.level.last_star.y + 12 });
    }

    const n = Math.max(1, Math.min(24, Math.floor(count)));
    const maxWorldCoinX = Math.max(0, worldWidthPx(this.level) - 16);
    const toAdd: Point2D[] = [];

    for (const ref of targets) {
      const bounds = getEntityBoundsPx(this.level, ref);
      if (!bounds) continue;

      const topSurfaceY = bounds.y;
      // Coin sprite is 16px tall; bottom edge stays >= 28px above topSurfaceY
      const baseY = Math.max(16, Math.min(FLOOR_Y - 12, Math.round(topSurfaceY - 44)));
      const effArcH = Math.max(0, Math.min(Math.max(0, arcHeightPx), baseY - 16));

      const cx = bounds.x + bounds.w * 0.5;
      const minSpan = n > 1 ? (n - 1) * 26 : 0;
      const span = Math.max(bounds.w - 16, Math.max(96, Math.min(220, minSpan)));
      const x0 = cx - span * 0.5 - 8;
      const x1 = cx + span * 0.5 - 8;

      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        const x = Math.max(0, Math.min(maxWorldCoinX, Math.round(x0 + (x1 - x0) * t)));
        const rawY = n === 1 ? baseY - effArcH : baseY - 4 * effArcH * t * (1 - t);
        const y = Math.max(16, Math.min(FLOOR_Y - 12, Math.round(rawY)));
        const candCx = x + 8;
        const candCy = y + 8;
        const tooClose = occupiedCenters.some((pt) => Math.hypot(candCx - pt.x, candCy - pt.y) < 24);
        if (tooClose) continue;
        toAdd.push({ x, y });
        occupiedCenters.push({ x: candCx, y: candCy });
      }
    }

    if (toAdd.length === 0) return 0;

    this._mutate(() => {
      for (const pt of toAdd) {
        this._insertRawEntity('coin', pt);
      }
    }, 'Coin Arc');
    return toAdd.length;
  }

  pruneUnusedRails(): number {
    if (this._creatorLocked) return 0;
    const rails = this.level.rails || [];
    if (rails.length === 0) return 0;

    const used = new Set<number>();
    for (const fp of this.level.float_platforms || []) {
      if (String(fp.mode).toUpperCase() === 'RAIL') {
        const idx = Math.floor(Number(fp.rail_index));
        if (Number.isInteger(idx) && idx >= 0 && idx < rails.length) {
          used.add(idx);
        }
      }
    }
    for (const sb of this.level.spike_blocks || []) {
      const idx = Math.floor(Number(sb.rail_index));
      if (Number.isInteger(idx) && idx >= 0 && idx < rails.length) {
        used.add(idx);
      }
    }

    if (used.size === rails.length) return 0;

    let removed = 0;
    this._mutate(() => {
      const curRails = this.level.rails || [];
      const nextRails: RailData[] = [];
      const indexMap = new Map<number, number>();
      for (let i = 0; i < curRails.length; i++) {
        if (used.has(i)) {
          indexMap.set(i, nextRails.length);
          nextRails.push(curRails[i]);
        } else {
          removed++;
        }
      }
      this.level.rails = nextRails;

      for (const fp of this.level.float_platforms || []) {
        const idx = Math.floor(Number(fp.rail_index));
        const mapped = indexMap.get(idx);
        if (String(fp.mode).toUpperCase() === 'RAIL') {
          if (mapped !== undefined) fp.rail_index = mapped;
        } else {
          fp.rail_index = mapped !== undefined ? mapped : 0;
        }
      }

      for (const sb of this.level.spike_blocks || []) {
        const idx = Math.floor(Number(sb.rail_index));
        const mapped = indexMap.get(idx);
        if (mapped !== undefined) sb.rail_index = mapped;
      }

      this.selection = this.selection.flatMap((ref) => {
        if (ref.kind !== 'rail') return [ref];
        const mapped = indexMap.get(ref.index);
        return mapped !== undefined ? [{ kind: 'rail', index: mapped }] : [];
      });
    }, 'Prune Unused Rails');

    return removed;
  }

  computeBalanceReport(): BalanceReportItem[] {
    const report: BalanceReportItem[] = [];
    const screens = screenCount(this.level);
    const worldW = worldWidthPx(this.level);
    const spawn = effectiveSpawn(this.level);
    const goalX = this.level.last_star ? Number(this.level.last_star.x) : worldW;

    // 1. Checkpoint Pacing (flag gaps > 1600px without a checkpoint or start-to-goal)
    const cpXs = (this.level.checkpoints || [])
      .map((c) => Number(c.x))
      .filter((x) => Number.isFinite(x) && x > spawn.x && x < goalX)
      .sort((a, b) => a - b);
    const stops = [spawn.x, ...cpXs, Math.max(spawn.x, goalX)];
    let maxGap = 0;
    let cpWarnCount = 0;
    for (let i = 0; i < stops.length - 1; i++) {
      const span = Math.round(stops[i + 1] - stops[i]);
      if (span > maxGap) maxGap = span;
      if (span > 1600) {
        cpWarnCount++;
        const midX = Math.round((stops[i] + stops[i + 1]) * 0.5);
        const startLbl = i === 0 ? 'Start' : `Checkpoint #${i}`;
        const endLbl = i === stops.length - 2 ? (this.level.last_star ? 'Goal' : 'Course End') : `Checkpoint #${i + 1}`;
        report.push({
          status: 'warn',
          category: 'Checkpoints',
          message: `Long ${span}px stretch (${startLbl} to ${endLbl}) without a checkpoint (> 1600px).`,
          xPx: midX,
        });
      }
    }
    if (cpWarnCount === 0) {
      report.push({
        status: 'ok',
        category: 'Checkpoints',
        message: `Checkpoint pacing balanced (max stretch ${maxGap}px <= 1600px, ${cpXs.length} checkpoint${cpXs.length === 1 ? '' : 's'}).`,
      });
    }

    // 2. Coin & Collectible Richness
    const a = computeCourseAnalytics(this.level);
    if (a.totalCoins === 0) {
      report.push({
        status: 'warn',
        category: 'Coins',
        message: '0 coins placed. Use Coin Arc Above on platforms, bridges, or gaps to guide jumps.',
      });
    } else if (a.totalCoins < Math.max(4, screens * 2)) {
      report.push({
        status: 'tip',
        category: 'Coins',
        message: `Light coin density (${a.totalCoins} across ${screens} screens). Consider adding guiding coin arcs.`,
      });
    } else {
      report.push({
        status: 'ok',
        category: 'Coins',
        message: `${a.totalCoins} coins${a.totalStars > 0 ? ` and ${a.totalStars} heal star(s)` : ''} reward platforming lines.`,
      });
    }

    // 3. Whimsy Flower, Seed & 3 Big Whimsy Coins
    const hasFlower = Boolean(this.level.wonder_flower);
    const hasSeed = Boolean(this.level.wonder_seed);
    const wCoinCount = this.level.wonder_coins?.length ?? 0;
    const missingWhimsy: string[] = [];
    if (!hasFlower) missingWhimsy.push('Whimsy Flower');
    if (!hasSeed) missingWhimsy.push('Whimsy Seed');
    if (wCoinCount < 3) missingWhimsy.push(`${3 - wCoinCount} Big Whimsy Coin(s) (${wCoinCount}/3)`);
    if (missingWhimsy.length > 0) {
      report.push({
        status: 'warn',
        category: 'Whimsy',
        message: `Missing ${missingWhimsy.join(', ')} for complete Whimsy progression.`,
        xPx: this.level.wonder_flower?.x ?? this.level.wonder_seed?.x,
      });
    } else {
      report.push({
        status: 'ok',
        category: 'Whimsy',
        message: `Full Whimsy set present (Flower, Seed & ${wCoinCount} Big Whimsy Coins).`,
      });
    }

    // 4. Water Gap Shader Cap (<= 8)
    const gapCount = (this.level.floor_gaps || []).length;
    if (gapCount > 8) {
      report.push({
        status: 'warn',
        category: 'Water Shader',
        message: `Water gap shader cap exceeded (${gapCount}/8 max). Remove ${gapCount - 8} gap(s) or run Auto-Resolve.`,
        xPx: this.level.floor_gaps[8],
      });
    } else {
      report.push({
        status: 'ok',
        category: 'Water Shader',
        message: `Water gaps within WebGL2 shader cap (${gapCount}/8 used).`,
      });
    }

    // 5. Enemy & Hazard Pacing Per Screen
    const threatsPerScreen = new Array<number>(screens).fill(0);
    const markThreat = (xPx: number) => {
      const idx = Math.max(0, Math.min(screens - 1, Math.floor(xPx / 400)));
      threatsPerScreen[idx]++;
    };
    for (const s of [
      ...(this.level.spiders || []),
      ...(this.level.jumping_spiders || []),
      ...(this.level.birds || []),
      ...(this.level.faster_birds || []),
      ...(this.level.fish || []),
      ...(this.level.faster_fish || []),
    ]) {
      markThreat(s.x);
    }
    for (const h of [
      ...(this.level.circular_saws || []),
      ...(this.level.spike_rows || []),
      ...(this.level.spike_platforms || []),
      ...(this.level.blue_flames || []),
      ...(this.level.fire_flames || []),
    ]) {
      markThreat(h.x);
    }
    for (const ax of this.level.axe_traps || []) markThreat(ax.pillar_x);
    for (const sb of this.level.spike_blocks || []) {
      const r = this.level.rails?.[sb.rail_index];
      markThreat(r ? r.x : 0);
    }

    const crowdedScreens: Array<{ screen: number; count: number }> = [];
    let maxScreenThreats = 0;
    threatsPerScreen.forEach((cnt, idx) => {
      if (cnt > maxScreenThreats) maxScreenThreats = cnt;
      if (cnt >= 5) crowdedScreens.push({ screen: idx + 1, count: cnt });
    });

    if (crowdedScreens.length > 0) {
      for (const cs of crowdedScreens) {
        report.push({
          status: 'warn',
          category: 'Pacing',
          message: `Screen S${cs.screen} has ${cs.count} enemies/hazards — spread threats across screens for cleaner pacing.`,
          xPx: (cs.screen - 1) * 400 + 200,
        });
      }
    } else if (a.totalEnemies + a.totalHazards === 0) {
      report.push({
        status: 'tip',
        category: 'Pacing',
        message: 'No enemies or hazards placed — add light patrols or traps to build tension across acts.',
      });
    } else {
      report.push({
        status: 'ok',
        category: 'Pacing',
        message: `Even threat pacing (${a.totalEnemies} enemies, ${a.totalHazards} hazards, peak ${maxScreenThreats}/screen · ${a.difficultyLabel}).`,
      });
    }

    // 6. Unused Steel Rails tip (only surfaced if unused rails exist)
    const rails = this.level.rails || [];
    if (rails.length > 0) {
      const usedRails = new Set<number>();
      for (const fp of this.level.float_platforms || []) {
        if (String(fp.mode).toUpperCase() === 'RAIL') usedRails.add(Math.floor(Number(fp.rail_index)));
      }
      for (const sb of this.level.spike_blocks || []) usedRails.add(Math.floor(Number(sb.rail_index)));
      let unusedCount = 0;
      for (let i = 0; i < rails.length; i++) {
        if (!usedRails.has(i)) unusedCount++;
      }
      if (unusedCount > 0) {
        report.push({
          status: 'tip',
          category: 'Rails',
          message: `${unusedCount} unused Steel Rail(s) found — run Clean Unused Rails to keep tracks tidy.`,
        });
      }
    }

    return report;
  }

  private _surfaceYBelowX(xPx: number): number {
    let bestY = FLOOR_Y;
    for (const p of this.level.platforms || []) {
      const px = Number(p.x ?? 0);
      const pw = Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE;
      if (xPx >= px && xPx <= px + pw) {
        const topY = platformTopY(Math.max(1, Number(p.tile_height ?? 1)));
        if (topY < bestY) bestY = topY;
      }
    }
    return bestY;
  }

  snapEntityToGround(ref: EntityRef): boolean {
    if (this._creatorLocked) return false;
    if (!canSnapEntityToGround(ref.kind) || this.layerLocked[getEntityLayer(ref.kind)]) return false;
    const b = getEntityBoundsPx(this.level, ref);
    if (!b) return false;
    const cx = b.x + b.w * 0.5;
    const surfY = this._surfaceYBelowX(cx);
    let nextY = surfY;
    switch (ref.kind) {
      case 'player_start':
      case 'checkpoint':
      case 'secret_stash':
      case 'bridge':
        nextY = surfY;
        break;
      case 'circular_saw':
        nextY = surfY - SAW_DISPLAY_H;
        break;
      case 'spike_row':
        nextY = surfY - SPIKE_TILE_H;
        break;
      case 'wonder_bud':
        nextY = surfY - 20;
        break;
      case 'wonder_flower':
      case 'wonder_seed':
        nextY = surfY - 36;
        break;
      case 'float_platform':
        nextY = surfY - 18;
        break;
      default:
        nextY = surfY - 28;
        break;
    }
    this.updateEntity(ref, { y: Math.max(16, Math.min(FLOOR_Y, Math.round(nextY))) }, 'Snap to Ground');
    return true;
  }

  snapEntityToNearestGap(ref: EntityRef): boolean {
    if (this._creatorLocked) return false;
    if (
      ref.kind !== 'fish' &&
      ref.kind !== 'faster_fish' &&
      ref.kind !== 'blue_flame' &&
      ref.kind !== 'fire_flame'
    ) {
      return false;
    }
    if (this.layerLocked[getEntityLayer(ref.kind)]) return false;
    const gaps = this.level.floor_gaps || [];
    if (gaps.length === 0) return false;
    const data = getEntityData(this.level, ref) as { x?: number } | null;
    const curX = Number(data?.x ?? 0);
    const pool = gaps.filter((g) => g > 0);
    const candidates = pool.length > 0 ? pool : gaps;
    let best = candidates[0];
    let bestD = Infinity;
    for (const g of candidates) {
      const center = g + FLOOR_GAP_W * 0.5;
      const d = Math.abs(center - curX);
      if (d < bestD) {
        bestD = d;
        best = g;
      }
    }
    if (ref.kind === 'fish' || ref.kind === 'faster_fish') {
      this.updateEntity(ref, {
        x: best + FLOOR_GAP_W * 0.5,
        patrol_x0: best + 4,
        patrol_x1: best + FLOOR_GAP_W - 4,
      }, 'Snap to Water Gap');
    } else {
      this.updateEntity(ref, { x: best }, 'Snap to Water Gap');
    }
    return true;
  }

  addTwinPiersForBridge(ref: EntityRef): number {
    if (this._creatorLocked) return 0;
    if (ref.kind !== 'bridge') return 0;
    const data = getEntityData(this.level, ref) as { x?: number; y?: number; brick_count?: number } | null;
    if (!data) return 0;
    const brX = Number(data.x ?? 0);
    const brY = Number(data.y ?? platformTopY(2));
    const brW = Math.max(2, Math.floor(Number(data.brick_count ?? 6))) * BRIDGE_TILE_W;
    const th = Math.max(1, Math.min(4, Math.round((FLOOR_Y + 16 - brY) / TILE_SIZE)));
    const pTop = platformTopY(th);
    const platforms = this.level.platforms || [];
    const hasSupport = (edgeX: number, left: boolean) =>
      platforms.some((p) => {
        const pw = Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE;
        const pt = platformTopY(Math.max(1, Number(p.tile_height ?? 1)));
        if (Math.abs(pt - brY) > 20) return false;
        return left ? p.x <= edgeX && p.x + pw >= edgeX - 16 : p.x <= edgeX + 16 && p.x + pw >= edgeX;
      });

    const batch: Array<{ kind: EntityKind; data: unknown }> = [];
    if (!hasSupport(brX, true)) {
      const pierX = Math.max(0, Math.round(brX - TILE_SIZE));
      batch.push({
        kind: 'platform_pillar',
        data: { x: pierX, tile_height: th, tile_width: 1, surface: 'pillar' } as PlatformData,
      });
      if (FLOOR_Y - pTop > 66) {
        const tileCount = Math.max(3, Math.ceil((FLOOR_Y - pTop - 44) / 19) + 1);
        batch.push({ kind: 'vine', data: { x: pierX + 8, y: pTop, tile_count: tileCount } });
      }
    }
    if (!hasSupport(brX + brW, false)) {
      batch.push({
        kind: 'platform_pillar',
        data: { x: Math.max(0, Math.round(brX + brW)), tile_height: th, tile_width: 1, surface: 'pillar' } as PlatformData,
      });
    }
    if (batch.length > 0) {
      this.addEntitiesBatch(batch, { selectNew: false, label: 'Add Twin Piers' });
      return batch.length;
    }
    return this.autoBraceBridgesWithPiers();
  }

  centerPatrolRange(ref: EntityRef): boolean {
    if (this._creatorLocked) return false;
    const spec = ENTITY_CATALOG[ref.kind];
    if (!spec?.hasPatrol || this.layerLocked[getEntityLayer(ref.kind)]) return false;
    const data = getEntityData(this.level, ref) as {
      x?: number;
      patrol_x0?: number;
      patrol_x1?: number;
    } | null;
    if (!data) return false;
    const x = Number(data.x ?? 0);
    if (ref.kind === 'fish' || ref.kind === 'faster_fish') {
      this.updateEntity(ref, {
        patrol_x0: Math.max(0, Math.round(x - 12)),
        patrol_x1: Math.round(x + 12),
      }, 'Center Patrol Range');
      return true;
    }
    const curSpan = Math.max(64, Math.abs(Number(data.patrol_x1 ?? x + 64) - Number(data.patrol_x0 ?? x - 64)));
    const half = Math.round(curSpan * 0.5);
    const center = ref.kind === 'spider' || ref.kind === 'jumping_spider' ? x + 32 : x;
    this.updateEntity(ref, {
      patrol_x0: Math.max(0, Math.round(center - half)),
      patrol_x1: Math.round(center + half),
    }, 'Center Patrol Range');
    return true;
  }

  setGhostTrail(pts: GhostPoint[]): void {
    this.ghostTrail = pts.map((p) => ({ ...p }));
    this._notify();
  }

  setTool(tool: ToolMode): void {
    if (this.tool === tool) return;
    this.tool = tool;
    this._notify();
  }

  setActiveBrushKind(kind: EntityKind): void {
    if (this.activeBrushKind === kind) return;
    this.activeBrushKind = kind;
    this._notify();
  }

  setActivePrefabId(id: string): void {
    if (!ARCHITECTURAL_PREFABS.some((p) => p.id === id)) return;
    this.activePrefabId = id;
    this._notify();
  }

  setGridSizePx(size: 48 | 16 | 8 | 0): void {
    this.gridSizePx = size;
    this._notify();
  }

  setSnapToGrid(snap: boolean): void {
    this.snapToGrid = snap;
    this._notify();
  }

  setSmartGuides(guides: boolean): void {
    this.smartGuides = guides;
    this._notify();
  }

  setLayerVisible(layer: LayerId, visible: boolean): void {
    this.layerVisible[layer] = visible;
    this._notify();
  }

  setLayerLocked(layer: LayerId, locked: boolean): void {
    if (this._creatorLocked) return;
    this.layerLocked[layer] = locked;
    if (locked) {
      this.selection = this.selection.filter((r) => getEntityLayer(r.kind) !== layer);
    }
    this._notify();
  }

  appendComposerSegment(segmentId: ComposerSegmentId, insertAtX?: number): AppendSegmentResult {
    if (this._creatorLocked) {
      return {
        level: cloneLevelData(this.level),
        addedCount: 0,
        skippedGaps: 0,
        startX: 0,
        endX: 0,
      };
    }
    let result: AppendSegmentResult | null = null;
    this._mutate(() => {
      result = appendSegmentToLevel(this.level, segmentId, insertAtX);
      this.level = normalizeLevelShape(result.level);
      this.selection = [];
    }, `Composer Segment: ${segmentId}`);
    return result!;
  }

  generateCourseFromRecipe(
    recipeId: CourseRecipeId,
    opts?: { name?: string; lighting?: LightingPreset },
  ): LevelData {
    if (this._creatorLocked) {
      return cloneLevelData(this.level);
    }
    let generated: LevelData | null = null;
    this._mutate(() => {
      generated = composeFullCourseFromRecipe(recipeId, opts);
      this.level = normalizeLevelShape(generated);
      this.selection = [];
    }, `Course Recipe: ${recipeId}`);
    return generated!;
  }
}

export default EditorStore;
