/**
 * Lossless Level Serialization Codec, Share-Code Compressor (`smw1.` / `smw1z.`),
 * Export/Import Pipeline (JSON & TypeScript), and Local Studio Library for
 * Super Mango Whimsy Studio (`/editor/`).
 */
import { getAssetRoot } from '../core/assetBase';
import { loadJsonStorage, saveJsonStorage } from '../core/storage';
import {
  ensureLevelCreatorSeal,
  getCreatorKeyForSeal,
  isValidCreatorSeal,
} from './creatorAuth';
import {
  DEFAULT_SCREEN_COUNT,
  FLOOR_Y,
  GAME_H,
  GAME_W,
  TILE_SIZE,
  platformTopY,
} from './coordinates';
import { CREATORS_PLAYGROUND } from './creatorsPlayground';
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
} from './types';
import { WORLD_1_PHASES } from './world1';

export const EDITOR_LIBRARY_STORAGE_KEY = 'smw_editor_library_v1';
export const EDITOR_DRAFT_STORAGE_KEY = 'smw_editor_draft_v1';

const SHARE_PREFIX_RAW = 'smw1.';
const SHARE_PREFIX_Z = 'smw1z.';
const SHARE_TEXT_PREFIX_RE = /^smw1:/i;

const VALID_LIGHTING_PRESETS: readonly LightingPreset[] = [
  'sunny',
  'misty_dawn',
  'golden_hour',
  'twilight_dusk',
  'alpenglow_sunset',
];

const PHYSICS_KEYS: readonly (keyof LevelPhysicsOverrides)[] = [
  'walk_max_speed',
  'run_max_speed',
  'walk_ground_accel',
  'run_ground_accel',
  'ground_friction',
  'ground_counter_accel',
  'air_accel_walk',
  'air_accel_run',
  'air_friction',
  'cam_lookahead_vx_factor',
  'cam_lookahead_max',
];

const DEFAULT_PHYSICS_OVERRIDES: Required<LevelPhysicsOverrides> = {
  walk_max_speed: -1,
  run_max_speed: -1,
  walk_ground_accel: -1,
  run_ground_accel: -1,
  ground_friction: -1,
  ground_counter_accel: -1,
  air_accel_walk: -1,
  air_accel_run: -1,
  air_friction: -1,
  cam_lookahead_vx_factor: -1,
  cam_lookahead_max: -1,
};

const LEVEL_ARRAY_KEYS = [
  'floor_gaps',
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
] as const;

const RECOGNIZABLE_LEVEL_KEYS = [
  'id',
  'name',
  'screen_count',
  'player_start_x',
  'player_start_y',
  'platforms',
  'coins',
  'last_star',
  'floor_gaps',
] as const;

export interface SavedStageEntry {
  id: string;
  level: LevelData;
  updatedAt: number;
  createdAt: number;
  starred?: boolean;
  creatorVerified?: boolean;
  thumbnailDataUrl?: string;
  notes?: string;
}

export interface SaveStageOptions {
  id?: string;
  starred?: boolean;
  creatorVerified?: boolean;
  thumbnailDataUrl?: string;
  notes?: string;
  sealCreator?: boolean;
}

/**
 * Built-in Sunpetal Meadow campaign phases available for inspection or remixing in Studio.
 */
export function getBuiltInCampaignStages(): readonly LevelData[] {
  return WORLD_1_PHASES;
}

/**
 * Canonical preload stage containing at least 1 valid instance of EVERY entity,
 * rail layout, float platform mode, climbable, bouncepad tier, hazard, enemy,
 * and Wonder collectible so `/editor/` can preload every sculpted clay GLB once.
 */
export const ALL_ASSETS_PRELOAD_LEVEL: LevelData = {
  id: '__all_assets_preload__',
  world: 1,
  phaseCode: 'preload',
  difficulty: 1,
  defaultLighting: 'sunny',
  name: 'All Assets Preload',
  description: 'Internal Studio preload manifest covering every sculpted 3D clay GLB asset.',
  par_time: 60,
  screen_count: 6,
  player_start_x: 64,
  player_start_y: FLOOR_Y,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 480, 960],
  physics: { ...DEFAULT_PHYSICS_OVERRIDES },
  rails: [
    { layout: 'HORIZ', x: 720, y: 176, w: 6, h: 1, end_cap: 1 },
    { layout: 'RECT', x: 1000, y: 80, w: 5, h: 4, end_cap: 1 },
    { layout: 'VERT', x: 1400, y: 124, w: 1, h: 6, end_cap: 1 },
  ],
  platforms: [
    { x: 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 468, tile_height: 2, tile_width: 1, surface: 'pillar' },
  ],
  coins: [{ x: 120, y: 204 }],
  star_yellows: [{ x: 200, y: 180 }],
  star_greens: [{ x: 240, y: 180 }],
  star_reds: [{ x: 280, y: 180 }],
  last_star: { x: 2280, y: 204 },
  spiders: [{ x: 180, vx: 40, patrol_x0: 148, patrol_x1: 276, frame_index: 0 }],
  jumping_spiders: [{ x: 340, vx: 48, patrol_x0: 310, patrol_x1: 420 }],
  birds: [{ x: 260, base_y: 64, vx: 42, patrol_x0: 100, patrol_x1: 700, frame_index: 0 }],
  faster_birds: [{ x: 900, base_y: 54, vx: -68, patrol_x0: 600, patrol_x1: 1400, frame_index: 1 }],
  fish: [{ x: 496, vx: 36, patrol_x0: 484, patrol_x1: 508 }],
  faster_fish: [{ x: 976, vx: -46, patrol_x0: 964, patrol_x1: 988 }],
  axe_traps: [
    { pillar_x: 1180, y: platformTopY(3), mode: 'PENDULUM' },
    { pillar_x: 1320, y: platformTopY(3), mode: 'SPIN' },
  ],
  circular_saws: [{ x: 840, y: 140, patrol_x0: 800, patrol_x1: 900, direction: 1 }],
  spike_rows: [{ x: 560, y: 236, tile_count: 2 }],
  spike_platforms: [{ x: 1240, y: 84, tile_count: 3 }],
  spike_blocks: [{ rail_index: 1, t_offset: 0, speed: 2.8 }],
  blue_flames: [{ x: 480 }],
  fire_flames: [{ x: 960 }],
  float_platforms: [
    { mode: 'STATIC', x: 416, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'CRUMBLE', x: 640, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'RAIL', x: 736, y: 168, tile_count: 3, rail_index: 0, t_offset: 0.5, speed: 2.4 },
    { mode: 'WONDER_WAVE', x: 1520, y: 176, tile_count: 4, rail_index: 0, t_offset: 0, speed: 2.1 },
  ],
  bridges: [{ x: 520, y: platformTopY(2), brick_count: 5 }],
  bouncepads_small: [{ x: 330, launch_vy: -410, pad_type: 'GREEN' }],
  bouncepads_medium: [{ x: 690, launch_vy: -510, pad_type: 'WOOD' }],
  bouncepads_high: [{ x: 1720, launch_vy: -620, pad_type: 'RED' }],
  vines: [{ x: 476, y: platformTopY(2), tile_count: 3 }],
  ladders: [{ x: 760, y: platformTopY(2), tile_count: 6 }],
  ropes: [{ x: 1120, y: platformTopY(2), tile_count: 3 }],
  checkpoints: [{ x: 1080, y: FLOOR_Y }],
  wonder_coins: [{ id: 1, x: 432, y: 126 }],
  wonder_buds: [{ x: 300, y: 232, reward: 'coins' }],
  wonder_flower: { x: 1460, y: 216 },
  wonder_seed: { x: 1640, y: 160 },
  secret_stashes: [{ id: 1, x: 1820, y: 220, reward_score: 500 }],
};

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function finiteNumber(val: unknown, fallback: number): number {
  if (typeof val === 'boolean' || val === null || val === undefined || val === '') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = finiteNumber(val, fallback);
  return Math.max(min, Math.min(max, n));
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(finiteNumber(val, fallback));
  return Math.max(min, Math.min(max, n));
}

function sanitizeString(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeOptionalPoint(val: unknown, maxX: number): Point2D | null {
  if (!isPlainObject(val)) return null;
  return {
    x: clampNum(val.x, -48, maxX + 48, 0),
    y: clampNum(val.y, -100, GAME_H + 100, FLOOR_Y - TILE_SIZE),
  };
}

function normalizePhysics(raw: unknown): LevelPhysicsOverrides {
  const src = isPlainObject(raw) ? raw : {};
  const out: LevelPhysicsOverrides = {};
  for (const key of PHYSICS_KEYS) {
    const rawVal = src[key];
    const n = finiteNumber(rawVal, -1);
    out[key] = n < 0 ? -1 : clampNum(n, 0, 10000, -1);
  }
  return out;
}

function normalizeLighting(val: unknown): LightingPreset {
  if (typeof val === 'string') {
    const clean = val.trim() as LightingPreset;
    if (VALID_LIGHTING_PRESETS.includes(clean)) {
      return clean;
    }
  }
  return 'sunny';
}

function mapObjectArray<T>(raw: unknown, mapItem: (item: Record<string, unknown>, index: number) => T): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (isPlainObject(item)) {
      out.push(mapItem(item, i));
    }
  }
  return out;
}

function normalizeBouncepadArray(
  raw: unknown,
  defaultType: BouncepadData['pad_type'],
  defaultVy: number,
  maxX: number,
): BouncepadData[] {
  return mapObjectArray(raw, (item) => {
    const rawType = typeof item.pad_type === 'string' ? item.pad_type.trim().toUpperCase() : '';
    const pad_type: BouncepadData['pad_type'] =
      rawType === 'GREEN' || rawType === 'WOOD' || rawType === 'RED' ? rawType : defaultType;
    return {
      x: clampNum(item.x, -48, maxX + 48, 200),
      launch_vy: clampNum(item.launch_vy, -2000, -50, defaultVy),
      pad_type,
    };
  });
}

function normalizeClimbableArray(raw: unknown, maxX: number): ClimbableData[] {
  return mapObjectArray(raw, (item) => ({
    x: clampNum(item.x, -48, maxX + 48, 200),
    y: clampNum(item.y, -100, GAME_H + 100, platformTopY(2)),
    tile_count: clampInt(item.tile_count, 1, 64, 3),
  }));
}

function normalizeSpiderArray(raw: unknown, maxX: number): SpiderData[] {
  return mapObjectArray(raw, (item) => {
    const x = clampNum(item.x, -48, maxX + 48, 180);
    let p0 = clampNum(item.patrol_x0, -48, maxX + 48, x - 40);
    let p1 = clampNum(item.patrol_x1, -48, maxX + 48, x + 40);
    if (p0 > p1) {
      const tmp = p0;
      p0 = p1;
      p1 = tmp;
    }
    const entry: SpiderData = {
      x,
      vx: clampNum(item.vx, -1000, 1000, 42),
      patrol_x0: p0,
      patrol_x1: p1,
    };
    if (item.frame_index !== undefined && item.frame_index !== null) {
      const fi = finiteNumber(item.frame_index, NaN);
      if (Number.isFinite(fi)) {
        entry.frame_index = clampInt(fi, 0, 16, 0);
      }
    }
    return entry;
  });
}

function normalizeBirdArray(raw: unknown, maxX: number): BirdData[] {
  return mapObjectArray(raw, (item) => {
    const x = clampNum(item.x, -48, maxX + 48, 240);
    let p0 = clampNum(item.patrol_x0, -48, maxX + 48, Math.max(0, x - 160));
    let p1 = clampNum(item.patrol_x1, -48, maxX + 48, Math.min(maxX, x + 160));
    if (p0 > p1) {
      const tmp = p0;
      p0 = p1;
      p1 = tmp;
    }
    const entry: BirdData = {
      x,
      base_y: clampNum(item.base_y, -100, GAME_H + 100, 64),
      vx: clampNum(item.vx, -1000, 1000, 44),
      patrol_x0: p0,
      patrol_x1: p1,
    };
    if (item.frame_index !== undefined && item.frame_index !== null) {
      const fi = finiteNumber(item.frame_index, NaN);
      if (Number.isFinite(fi)) {
        entry.frame_index = clampInt(fi, 0, 16, 0);
      }
    }
    return entry;
  });
}

function normalizeFishArray(raw: unknown, maxX: number): FishData[] {
  return mapObjectArray(raw, (item) => {
    const x = clampNum(item.x, -48, maxX + 48, 400);
    let p0 = clampNum(item.patrol_x0, -48, maxX + 48, x - 12);
    let p1 = clampNum(item.patrol_x1, -48, maxX + 48, x + 12);
    if (p0 > p1) {
      const tmp = p0;
      p0 = p1;
      p1 = tmp;
    }
    return {
      x,
      vx: clampNum(item.vx, -1000, 1000, 38),
      patrol_x0: p0,
      patrol_x1: p1,
    };
  });
}

/**
 * Create a clean 4-screen playable starter level with floor, spawn at (64, 252),
 * Goal Star, `'sunny'` lighting, and full default `-1` physics overrides.
 */
export function createBlankLevel(overrides: Partial<LevelData> = {}): LevelData {
  const sc = clampInt(overrides.screen_count, 1, 32, DEFAULT_SCREEN_COUNT);
  const starterGoalX = sc * GAME_W - 100;
  const base: LevelData = {
    id: 'custom_stage',
    world: 1,
    phaseCode: 'custom',
    difficulty: 1,
    defaultLighting: 'sunny',
    name: 'Untitled Diorama',
    description: 'Custom 3D clay diorama stage built in Super Mango Whimsy Studio.',
    par_time: 40,
    screen_count: sc,
    player_start_x: 64,
    player_start_y: FLOOR_Y,
    initial_hearts: 3,
    initial_lives: 3,
    score_per_life: 1000,
    coin_score: 100,
    floor_gaps: [],
    physics: { ...DEFAULT_PHYSICS_OVERRIDES },
    rails: [],
    platforms: [],
    coins: [],
    star_yellows: [],
    star_greens: [],
    star_reds: [],
    last_star: { x: starterGoalX, y: FLOOR_Y - TILE_SIZE },
    spiders: [],
    jumping_spiders: [],
    birds: [],
    faster_birds: [],
    fish: [],
    faster_fish: [],
    axe_traps: [],
    circular_saws: [],
    spike_rows: [],
    spike_platforms: [],
    spike_blocks: [],
    blue_flames: [],
    fire_flames: [],
    float_platforms: [],
    bridges: [],
    bouncepads_small: [],
    bouncepads_medium: [],
    bouncepads_high: [],
    vines: [],
    ladders: [],
    ropes: [],
    checkpoints: [],
    wonder_coins: [],
    wonder_buds: [],
    wonder_flower: null,
    wonder_seed: null,
    secret_stashes: [],
  };
  return normalizeLevelData({ ...base, ...overrides });
}

/**
 * Strictly sanitize, clamp numbers, ensure all arrays and required fields exist,
 * and validate enums on an arbitrary raw level input.
 */
export function normalizeLevelData(raw: unknown): LevelData {
  if (!isPlainObject(raw)) {
    return createBlankLevel();
  }

  const screenCount = clampInt(raw.screen_count, 1, 32, DEFAULT_SCREEN_COUNT);
  const maxX = screenCount * GAME_W;

  const floorGaps: number[] = [];
  if (Array.isArray(raw.floor_gaps)) {
    for (let i = 0; i < raw.floor_gaps.length; i++) {
      const g = raw.floor_gaps[i];
      if (typeof g === 'boolean' || g === null || g === undefined || g === '') continue;
      const n = Number(g);
      if (Number.isFinite(n)) {
        floorGaps.push(clampNum(n, 0, maxX, 0));
      }
    }
  }

  const rails: RailData[] = mapObjectArray(raw.rails, (item) => {
    const rawLayout = typeof item.layout === 'string' ? item.layout.trim().toUpperCase() : '';
    const layout: RailData['layout'] =
      rawLayout === 'HORIZ' || rawLayout === 'RECT' || rawLayout === 'VERT' ? rawLayout : 'HORIZ';
    const entry: RailData = {
      layout,
      x: clampNum(item.x, -48, maxX + 48, 200),
      y: clampNum(item.y, -100, GAME_H + 100, 160),
      w: clampInt(item.w, 1, 200, 4),
      h: clampInt(item.h, 1, 200, 1),
    };
    if (item.end_cap !== undefined && item.end_cap !== null) {
      const ec = finiteNumber(item.end_cap, NaN);
      if (Number.isFinite(ec)) {
        entry.end_cap = clampInt(ec, 0, 10, 1);
      }
    }
    return entry;
  });

  const platforms: PlatformData[] = mapObjectArray(raw.platforms, (item) => {
    const entry: PlatformData = {
      x: clampNum(item.x, -48, maxX + 48, 144),
      tile_height: clampInt(item.tile_height, 1, 12, 1),
      tile_width: clampInt(item.tile_width, 1, 64, 2),
    };
    if (typeof item.surface === 'string') {
      const surf = item.surface.trim().toLowerCase();
      if (surf === 'terrace' || surf === 'pillar') {
        entry.surface = surf;
      }
    }
    return entry;
  });

  const mapPointArray = (arr: unknown): Point2D[] =>
    mapObjectArray(arr, (item) => ({
      x: clampNum(item.x, -48, maxX + 48, 0),
      y: clampNum(item.y, -100, GAME_H + 100, 200),
    }));

  const axe_traps: AxeTrapData[] = mapObjectArray(raw.axe_traps, (item) => {
    const rawMode = typeof item.mode === 'string' ? item.mode.trim().toUpperCase() : '';
    const mode: AxeTrapData['mode'] = rawMode === 'SPIN' || rawMode === 'PENDULUM' ? rawMode : 'PENDULUM';
    return {
      pillar_x: clampNum(item.pillar_x, -48, maxX + 48, 400),
      y: clampNum(item.y, -100, GAME_H + 100, platformTopY(3)),
      mode,
    };
  });

  const circular_saws: CircularSawData[] = mapObjectArray(raw.circular_saws, (item) => {
    const x = clampNum(item.x, -48, maxX + 48, 400);
    let p0 = clampNum(item.patrol_x0, -48, maxX + 48, x - 32);
    let p1 = clampNum(item.patrol_x1, -48, maxX + 48, x + 32);
    if (p0 > p1) {
      const tmp = p0;
      p0 = p1;
      p1 = tmp;
    }
    const dirNum = finiteNumber(item.direction, 1);
    return {
      x,
      y: clampNum(item.y, -100, GAME_H + 100, 140),
      patrol_x0: p0,
      patrol_x1: p1,
      direction: dirNum < 0 ? -1 : 1,
    };
  });

  const mapSpikeArray = (arr: unknown): Array<{ x: number; y: number; tile_count?: number }> =>
    mapObjectArray(arr, (item) => {
      const entry: { x: number; y: number; tile_count?: number } = {
        x: clampNum(item.x, -48, maxX + 48, 200),
        y: clampNum(item.y, -100, GAME_H + 100, 236),
      };
      if (item.tile_count !== undefined && item.tile_count !== null) {
        const tc = finiteNumber(item.tile_count, NaN);
        if (Number.isFinite(tc)) {
          entry.tile_count = clampInt(tc, 1, 64, 2);
        }
      }
      return entry;
    });

  const spike_blocks: SpikeBlockData[] = mapObjectArray(raw.spike_blocks, (item) => ({
    rail_index: clampInt(item.rail_index, 0, 999, 0),
    t_offset: clampNum(item.t_offset, -100, 100, 0),
    speed: clampNum(item.speed, -50, 50, 2.8),
  }));

  const float_platforms: FloatPlatformData[] = mapObjectArray(raw.float_platforms, (item) => {
    const rawMode = typeof item.mode === 'string' ? item.mode.trim().toUpperCase() : '';
    const mode: FloatPlatformData['mode'] =
      rawMode === 'STATIC' || rawMode === 'CRUMBLE' || rawMode === 'RAIL' || rawMode === 'WONDER_WAVE'
        ? rawMode
        : 'STATIC';
    return {
      mode,
      x: clampNum(item.x, -48, maxX + 48, 300),
      y: clampNum(item.y, -100, GAME_H + 100, 168),
      tile_count: clampInt(item.tile_count, 1, 32, 3),
      rail_index: clampInt(item.rail_index, 0, 999, 0),
      t_offset: clampNum(item.t_offset, -100, 100, 0),
      speed: clampNum(item.speed, -50, 50, 0),
    };
  });

  const bridges: BridgeData[] = mapObjectArray(raw.bridges, (item) => ({
    x: clampNum(item.x, -48, maxX + 48, 300),
    y: clampNum(item.y, -100, GAME_H + 100, platformTopY(2)),
    brick_count: clampInt(item.brick_count, 1, 64, 5),
  }));

  const checkpoints: Array<{ x: number; y?: number }> = mapObjectArray(raw.checkpoints, (item) => {
    const entry: { x: number; y?: number } = {
      x: clampNum(item.x, -48, maxX + 48, 400),
    };
    if (item.y !== undefined && item.y !== null) {
      const cy = finiteNumber(item.y, NaN);
      if (Number.isFinite(cy)) {
        entry.y = clampNum(cy, -100, GAME_H + 100, FLOOR_Y);
      }
    }
    return entry;
  });

  const wonder_coins: WonderCoinData[] = mapObjectArray(raw.wonder_coins, (item, idx) => ({
    id: clampInt(item.id, 1, 999, idx + 1),
    x: clampNum(item.x, -48, maxX + 48, 200),
    y: clampNum(item.y, -100, GAME_H + 100, 140),
  }));

  const wonder_buds: WonderBudData[] = mapObjectArray(raw.wonder_buds, (item) => {
    const rawReward = typeof item.reward === 'string' ? item.reward.trim().toLowerCase() : '';
    const reward: WonderBudData['reward'] =
      rawReward === 'coins' || rawReward === 'bounce' || rawReward === 'sparkle' ? rawReward : 'coins';
    return {
      x: clampNum(item.x, -48, maxX + 48, 240),
      y: clampNum(item.y, -100, GAME_H + 100, 232),
      reward,
    };
  });

  const secret_stashes: SecretStashData[] = mapObjectArray(raw.secret_stashes, (item, idx) => {
    const entry: SecretStashData = {
      id: clampInt(item.id, 1, 999, idx + 1),
      x: clampNum(item.x, -48, maxX + 48, 300),
      y: clampNum(item.y, -100, GAME_H + 100, 220),
    };
    if (item.reward_score !== undefined && item.reward_score !== null) {
      const rs = finiteNumber(item.reward_score, NaN);
      if (Number.isFinite(rs)) {
        entry.reward_score = clampInt(rs, 0, 100000, 500);
      }
    }
    return entry;
  });

  const description = typeof raw.description === 'string' ? raw.description.slice(0, 2000) : '';
  const difficulty = clampInt(raw.difficulty, 1, 5, 1) as 1 | 2 | 3 | 4 | 5;
  const world = clampInt(raw.world, 1, 99, 1);
  const rawCreatorSeal = typeof raw.creatorSeal === 'string' ? raw.creatorSeal.trim().toLowerCase() : '';
  const creatorSeal = isValidCreatorSeal(rawCreatorSeal) ? rawCreatorSeal : '';
  const creatorName = sanitizeString(raw.creatorName, '', 80);

  const normalized: LevelData = {
    id: sanitizeString(raw.id, 'custom_stage', 80),
    world,
    ...(typeof raw.phaseCode === 'string' && raw.phaseCode.trim().length > 0
      ? { phaseCode: raw.phaseCode.trim().slice(0, 32) }
      : {}),
    difficulty,
    defaultLighting: normalizeLighting(raw.defaultLighting),
    ...(creatorSeal ? { creatorSeal } : {}),
    ...(creatorName ? { creatorName } : {}),
    name: sanitizeString(raw.name, 'Untitled Diorama', 120),
    description,
    par_time: clampNum(raw.par_time, 5, 3600, 40),
    screen_count: screenCount,
    player_start_x: clampNum(raw.player_start_x, 0, maxX, 64),
    player_start_y: clampNum(raw.player_start_y, -100, GAME_H + 100, FLOOR_Y),
    initial_hearts: clampInt(raw.initial_hearts, 1, 10, 3),
    initial_lives: clampInt(raw.initial_lives, 1, 99, 3),
    score_per_life: clampInt(raw.score_per_life, 100, 1000000, 1000),
    coin_score: clampInt(raw.coin_score, 1, 100000, 100),
    floor_gaps: floorGaps,
    physics: normalizePhysics(raw.physics),
    rails,
    platforms,
    coins: mapPointArray(raw.coins),
    star_yellows: mapPointArray(raw.star_yellows),
    star_greens: mapPointArray(raw.star_greens),
    star_reds: mapPointArray(raw.star_reds),
    wonder_coins,
    wonder_buds,
    wonder_flower: sanitizeOptionalPoint(raw.wonder_flower, maxX),
    wonder_seed: sanitizeOptionalPoint(raw.wonder_seed, maxX),
    secret_stashes,
    last_star: sanitizeOptionalPoint(raw.last_star, maxX),
    spiders: normalizeSpiderArray(raw.spiders, maxX),
    jumping_spiders: normalizeSpiderArray(raw.jumping_spiders, maxX),
    birds: normalizeBirdArray(raw.birds, maxX),
    faster_birds: normalizeBirdArray(raw.faster_birds, maxX),
    fish: normalizeFishArray(raw.fish, maxX),
    faster_fish: normalizeFishArray(raw.faster_fish, maxX),
    axe_traps,
    circular_saws,
    spike_rows: mapSpikeArray(raw.spike_rows),
    spike_platforms: mapSpikeArray(raw.spike_platforms),
    spike_blocks,
    blue_flames: mapObjectArray(raw.blue_flames, (item) => ({
      x: clampNum(item.x, -48, maxX + 48, 384),
    })),
    fire_flames: mapObjectArray(raw.fire_flames, (item) => ({
      x: clampNum(item.x, -48, maxX + 48, 512),
    })),
    float_platforms,
    bridges,
    bouncepads_small: normalizeBouncepadArray(raw.bouncepads_small, 'GREEN', -410, maxX),
    bouncepads_medium: normalizeBouncepadArray(raw.bouncepads_medium, 'WOOD', -510, maxX),
    bouncepads_high: normalizeBouncepadArray(raw.bouncepads_high, 'RED', -620, maxX),
    vines: normalizeClimbableArray(raw.vines, maxX),
    ladders: normalizeClimbableArray(raw.ladders, maxX),
    ropes: normalizeClimbableArray(raw.ropes, maxX),
    checkpoints,
  };

  return normalized;
}

/**
 * Strip default `-1` physics overrides, empty arrays, and null optional markers
 * into a compact JSON string while staying 100% lossless via `normalizeLevelData()`.
 */
export function encodeLevelCompactPayload(level: LevelData): string {
  const norm = normalizeLevelData(level);
  const compact: Record<string, unknown> = {
    id: norm.id,
    world: norm.world,
    ...(norm.phaseCode ? { phaseCode: norm.phaseCode } : {}),
    difficulty: norm.difficulty,
    defaultLighting: norm.defaultLighting,
    ...(norm.creatorSeal ? { creatorSeal: norm.creatorSeal } : {}),
    ...(norm.creatorName ? { creatorName: norm.creatorName } : {}),
    name: norm.name,
    description: norm.description,
    par_time: norm.par_time,
    screen_count: norm.screen_count,
    player_start_x: norm.player_start_x,
    player_start_y: norm.player_start_y,
    initial_hearts: norm.initial_hearts,
    initial_lives: norm.initial_lives,
    score_per_life: norm.score_per_life,
    coin_score: norm.coin_score,
  };

  if (norm.last_star) compact.last_star = norm.last_star;
  if (norm.wonder_flower) compact.wonder_flower = norm.wonder_flower;
  if (norm.wonder_seed) compact.wonder_seed = norm.wonder_seed;

  const customPhysics: Partial<LevelPhysicsOverrides> = {};
  let hasCustomPhysics = false;
  for (const key of PHYSICS_KEYS) {
    const val = norm.physics[key];
    if (typeof val === 'number' && val !== -1) {
      customPhysics[key] = val;
      hasCustomPhysics = true;
    }
  }
  if (hasCustomPhysics) {
    compact.physics = customPhysics;
  }

  for (const arrKey of LEVEL_ARRAY_KEYS) {
    const arr = norm[arrKey];
    if (Array.isArray(arr) && arr.length > 0) {
      compact[arrKey] = arr;
    }
  }

  return JSON.stringify(compact);
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function bytesToBase64Url(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(raw: string): Uint8Array {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Share code payload is empty.');
  }
  if (!/^[A-Za-z0-9\-_+/=]+$/.test(cleaned)) {
    throw new Error('Share code contains invalid base64url characters.');
  }
  let b64 = cleaned.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/g, '');
  if (b64.length % 4 === 1) {
    throw new Error('Share code base64url payload has invalid length.');
  }
  while (b64.length % 4 !== 0) {
    b64 += '=';
  }
  let binary: string;
  try {
    binary = atob(b64);
  } catch (err: any) {
    throw new Error(`Invalid base64url share code: ${err?.message || 'decode failed'}`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const writeAndClose = writer.write(input as unknown as BufferSource).then(() => writer.close());
    const [buf] = await Promise.all([new Response(cs.readable).arrayBuffer(), writeAndClose]);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function inflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Compressed smw1z share codes require DecompressionStream support in this environment.');
  }
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const writeAndClose = writer.write(input as unknown as BufferSource).then(() => writer.close());
    const [buf] = await Promise.all([new Response(ds.readable).arrayBuffer(), writeAndClose]);
    return new Uint8Array(buf);
  } catch (err: any) {
    throw new Error(`Corrupt compressed share code (smw1z): ${err?.message || 'decompression failed'}`);
  }
}

function extractLevelTokenFromInput(codeOrUrl: string): string {
  const trimmed = String(codeOrUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('Level share code or URL is empty.');
  }

  // Handle full URLs or query/hash fragments containing ?level= or #level=
  if (
    /^(?:https?:\/\/|\/|\.\.?\/|\?|#)/i.test(trimmed) ||
    /[?&#]level=/i.test(trimmed)
  ) {
    try {
      const parsedUrl = new URL(trimmed, 'https://super-mango.local/');
      const queryLevel = parsedUrl.searchParams.get('level');
      if (queryLevel !== null) {
        if (!queryLevel.trim()) {
          throw new Error('Share URL has an empty ?level= parameter.');
        }
        return queryLevel.trim();
      }
      const hashRaw = parsedUrl.hash.replace(/^#\??/, '');
      if (hashRaw) {
        if (/^level=/i.test(hashRaw) || /&level=/i.test(hashRaw)) {
          const hashParams = new URLSearchParams(hashRaw);
          const hashLevel = hashParams.get('level');
          if (hashLevel !== null) {
            if (!hashLevel.trim()) {
              throw new Error('Share URL has an empty #level= parameter.');
            }
            return hashLevel.trim();
          }
        }
      }
    } catch (err: any) {
      if (err instanceof Error && err.message.startsWith('Share URL')) {
        throw err;
      }
    }
    if (/^https?:\/\//i.test(trimmed)) {
      throw new Error('Share URL does not contain a ?level= or #level= parameter.');
    }
  }

  // Handle SMW1:... text codes
  if (SHARE_TEXT_PREFIX_RE.test(trimmed)) {
    const body = trimmed.slice(5).trim();
    if (!body) {
      throw new Error('SMW1 share code is empty.');
    }
    if (body.startsWith(SHARE_PREFIX_Z) || body.startsWith(SHARE_PREFIX_RAW) || body.startsWith('{')) {
      return body;
    }
    return `${SHARE_PREFIX_RAW}${body}`;
  }

  return trimmed;
}

/**
 * Synchronously encode a level into an uncompressed `smw1.<base64url>` share code.
 */
export function encodeLevelShareCodeSync(level: LevelData): string {
  const payload = encodeLevelCompactPayload(level);
  const bytes = textEncoder.encode(payload);
  return `${SHARE_PREFIX_RAW}${bytesToBase64Url(bytes)}`;
}

/**
 * Encode a level using `CompressionStream('deflate-raw')` (`smw1z.<base64url>`)
 * when available and strictly smaller, falling back to `smw1.<base64url>`.
 */
export async function encodeLevelShareCode(level: LevelData): Promise<string> {
  const payload = encodeLevelCompactPayload(level);
  const bytes = textEncoder.encode(payload);
  const syncCode = `${SHARE_PREFIX_RAW}${bytesToBase64Url(bytes)}`;
  const compressed = await deflateRaw(bytes);
  if (compressed && compressed.length > 0) {
    const zCode = `${SHARE_PREFIX_Z}${bytesToBase64Url(compressed)}`;
    if (zCode.length < syncCode.length) {
      return zCode;
    }
  }
  return syncCode;
}

/**
 * Synchronously decode `smw1.`, `SMW1:`, `?level=` / `#level=` URLs, or raw JSON into `LevelData`.
 * Throws a descriptive Error for compressed `smw1z.` codes or malformed inputs.
 */
export function decodeLevelShareCodeSync(codeOrUrl: string): LevelData {
  const token = extractLevelTokenFromInput(codeOrUrl);
  if (token.startsWith(SHARE_PREFIX_Z)) {
    throw new Error('Compressed share code (smw1z.) cannot be decoded synchronously; use decodeLevelShareCode().');
  }
  if (token.startsWith(SHARE_PREFIX_RAW)) {
    const b64 = token.slice(SHARE_PREFIX_RAW.length);
    const bytes = base64UrlToBytes(b64);
    let jsonStr: string;
    try {
      jsonStr = textDecoder.decode(bytes);
    } catch (err: any) {
      throw new Error(`Corrupt UTF-8 in smw1 share code: ${err?.message || 'invalid bytes'}`);
    }
    return importLevelFromJson(jsonStr);
  }
  if (token.startsWith('{')) {
    return importLevelFromJson(token);
  }
  throw new Error('Unrecognized level share code format (expected smw1., smw1z., SMW1:, share URL, or JSON).');
}

/**
 * Decode any share code or URL (`smw1z.`, `smw1.`, `SMW1:`, `?level=` / `#level=` URLs, or JSON)
 * into a sanitized `LevelData`. Throws descriptive Errors on corrupt inputs.
 */
export async function decodeLevelShareCode(codeOrUrl: string): Promise<LevelData> {
  const token = extractLevelTokenFromInput(codeOrUrl);
  if (token.startsWith(SHARE_PREFIX_Z)) {
    const b64 = token.slice(SHARE_PREFIX_Z.length);
    const compressed = base64UrlToBytes(b64);
    const bytes = await inflateRaw(compressed);
    let jsonStr: string;
    try {
      jsonStr = textDecoder.decode(bytes);
    } catch (err: any) {
      throw new Error(`Corrupt UTF-8 in smw1z share code: ${err?.message || 'invalid bytes'}`);
    }
    return importLevelFromJson(jsonStr);
  }
  return decodeLevelShareCodeSync(token);
}

function resolveAppRootUrl(originBaseUrl?: string): string | null {
  if (typeof originBaseUrl === 'string' && originBaseUrl.trim()) {
    const raw = originBaseUrl.trim();
    const u = new URL(raw, 'https://super-mango.local/');
    u.search = '';
    u.hash = '';
    if (/\/editor(?:\/(?:index\.html)?)?$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/editor(?:\/(?:index\.html)?)?$/i, '/');
    } else if (/\/index\.html$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/index\.html$/i, '/');
    } else if (!u.pathname.endsWith('/')) {
      const lastSeg = u.pathname.split('/').pop() ?? '';
      if (!lastSeg.includes('.')) {
        u.pathname += '/';
      }
    }
    return u.toString();
  }
  if (typeof window !== 'undefined' && window.location?.href && /^https?:/i.test(window.location.href)) {
    const rootUrl = new URL(getAssetRoot(), window.location.href);
    rootUrl.search = '';
    rootUrl.hash = '';
    return rootUrl.toString();
  }
  return null;
}

function formatLevelShareUrl(
  target: 'play' | 'editor',
  code: string,
  originBaseUrl?: string,
  editKey?: string,
): string {
  const hash = editKey ? `#editKey=${encodeURIComponent(editKey)}` : '';
  const appRoot = resolveAppRootUrl(originBaseUrl);
  if (appRoot) {
    const url = target === 'editor' ? new URL('editor/', appRoot) : new URL(appRoot);
    url.searchParams.set('level', code);
    return `${url.toString()}${hash}`;
  }
  const prefix = target === 'editor' ? './editor/' : './';
  return `${prefix}?level=${encodeURIComponent(code)}${hash}`;
}

/**
 * Build a shareable Play URL (`?level=<code...>`) pointing at the main game root.
 * Always produces a public Play-Only link (never embeds `editKey` or `smwk_`).
 */
export async function buildPlayShareUrl(level: LevelData, originBaseUrl?: string): Promise<string> {
  const code = await encodeLevelShareCode(level);
  return formatLevelShareUrl('play', code, originBaseUrl);
}

/**
 * Build a private Creator Continue URL (`/editor/?level=<code...>#editKey=<editKey>`)
 * allowing the creator to resume editing on another device or browser without leaking `editKey` in query params.
 */
export async function buildCreatorContinueUrl(
  level: LevelData,
  editKey: string,
  originBaseUrl?: string,
): Promise<string> {
  const cleanKey = typeof editKey === 'string' ? editKey.trim() : '';
  if (!cleanKey) {
    throw new Error('Creator editKey is required to build a creator continue URL.');
  }
  const code = await encodeLevelShareCode(level);
  return formatLevelShareUrl('editor', code, originBaseUrl, cleanKey);
}

/**
 * Build a Studio Editor URL (`/editor/?level=<code...>`).
 * Includes `#editKey=...` only when `level.creatorSeal` matches a key stored in the local creator vault.
 */
export async function buildEditorShareUrl(level: LevelData, originBaseUrl?: string): Promise<string> {
  const vaultKey = level.creatorSeal ? getCreatorKeyForSeal(level.creatorSeal) : null;
  const code = await encodeLevelShareCode(level);
  return formatLevelShareUrl('editor', code, originBaseUrl, vaultKey ?? undefined);
}

/**
 * Export a normalized `LevelData` as pretty-printed JSON.
 */
export function exportLevelAsJson(level: LevelData): string {
  return `${JSON.stringify(normalizeLevelData(level), null, 2)}\n`;
}

/**
 * Parse and strictly validate a JSON string into a normalized `LevelData`.
 * Throws a descriptive Error on invalid syntax or non-level payloads.
 */
export function importLevelFromJson(raw: string): LevelData {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Level JSON input is empty.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: any) {
    throw new Error(`Invalid level JSON syntax: ${err?.message || 'parse error'}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error('Invalid level JSON: expected a JSON object.');
  }
  const hasLevelKey = RECOGNIZABLE_LEVEL_KEYS.some((k) => k in parsed);
  if (!hasLevelKey) {
    throw new Error('Invalid level JSON: missing required stage metadata or entity fields.');
  }
  return normalizeLevelData(parsed);
}

const TS_RESERVED_WORDS = new Set([
  'BREAK', 'CASE', 'CATCH', 'CLASS', 'CONST', 'CONTINUE', 'DEBUGGER', 'DEFAULT', 'DELETE',
  'DO', 'ELSE', 'ENUM', 'EXPORT', 'EXTENDS', 'FALSE', 'FINALLY', 'FOR', 'FUNCTION', 'IF',
  'IMPORT', 'IN', 'INSTANCEOF', 'NEW', 'NULL', 'RETURN', 'SUPER', 'SWITCH', 'THIS',
  'THROW', 'TRUE', 'TRY', 'TYPEOF', 'VAR', 'VOID', 'WHILE', 'WITH', 'AS', 'IMPLEMENTS',
  'INTERFACE', 'LET', 'PACKAGE', 'PRIVATE', 'PROTECTED', 'PUBLIC', 'STATIC', 'YIELD',
]);

function toTsConstIdentifier(id: string, name: string): string {
  const seed = (id || name || 'CUSTOM_STAGE')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  let ident = seed || 'CUSTOM_STAGE';
  if (/^[0-9]/.test(ident)) {
    ident = `STAGE_${ident}`;
  }
  if (TS_RESERVED_WORDS.has(ident)) {
    ident = `STAGE_${ident}`;
  }
  return ident;
}

function formatTsString(str: string): string {
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `'${escaped}'`;
}

function isFlatPrimitiveObject(obj: Record<string, unknown>): boolean {
  const vals = Object.values(obj);
  return vals.length <= 7 && vals.every((v) => v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean');
}

function formatTsValue(val: unknown, indentLevel: number): string {
  if (val === null) return 'null';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'string') return formatTsString(val);
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    if (val.every((v) => typeof v === 'number')) {
      return `[${val.join(', ')}]`;
    }
    const pad = '  '.repeat(indentLevel + 1);
    const endPad = '  '.repeat(indentLevel);
    const items = val.map((item) => `${pad}${formatTsValue(item, indentLevel + 1)},`);
    return `[\n${items.join('\n')}\n${endPad}]`;
  }
  if (isPlainObject(val)) {
    const entries = Object.entries(val).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    if (indentLevel >= 2 && isFlatPrimitiveObject(val)) {
      const inner = entries.map(([k, v]) => `${k}: ${formatTsValue(v, indentLevel + 1)}`).join(', ');
      return `{ ${inner} }`;
    }
    const pad = '  '.repeat(indentLevel + 1);
    const endPad = '  '.repeat(indentLevel);
    const lines = entries.map(([k, v]) => {
      const safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : formatTsString(k);
      return `${pad}${safeKey}: ${formatTsValue(v, indentLevel + 1)},`;
    });
    return `{\n${lines.join('\n')}\n${endPad}}`;
  }
  return 'null';
}

export interface ExportTypeScriptOptions {
  exportName?: string;
  typesImportPath?: string;
  headerLines?: string[];
}

/**
 * Export a normalized `LevelData` as a valid runnable TypeScript module matching
 * `src/level/creatorsPlayground.ts` conventions.
 */
export function exportLevelAsTypeScript(level: LevelData, opts?: ExportTypeScriptOptions): string {
  const norm = normalizeLevelData(level);
  const rawExportName = typeof opts?.exportName === 'string' ? opts.exportName.trim() : '';
  const ident =
    rawExportName && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(rawExportName)
      ? rawExportName
      : toTsConstIdentifier(norm.id, norm.name);
  const typesImportPath =
    typeof opts?.typesImportPath === 'string' && opts.typesImportPath.trim()
      ? opts.typesImportPath.trim()
      : './types';
  const safeDocName = norm.name.replace(/\*\//g, '* /');
  const referenceNote =
    norm.id === CREATORS_PLAYGROUND.id
      ? 'Compatible with CREATORS_PLAYGROUND stage schema.'
      : 'Exported from Super Mango Whimsy Studio.';
  const docLines =
    Array.isArray(opts?.headerLines) && opts.headerLines.length > 0
      ? opts.headerLines.map((line) => ` * ${String(line).replace(/\*\//g, '* /')}`)
      : [
          ` * Native TypeScript definition of "${safeDocName}" —`,
          ` * ${referenceNote}`,
        ];
  return [
    '/**',
    ...docLines,
    ' */',
    `import type { LevelData } from ${formatTsString(typesImportPath)};`,
    '',
    `export const ${ident}: LevelData = ${formatTsValue(norm, 0)};`,
    '',
    `export default ${ident};`,
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Local Studio Library (`smw_editor_library_v1` & `smw_editor_draft_v1`)
// ---------------------------------------------------------------------------

let _stageIdCounter = 0;

function generateStageEntryId(): string {
  _stageIdCounter = (_stageIdCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 6);
  return `stage_${Date.now().toString(36)}_${_stageIdCounter.toString(36)}_${rand}`;
}

function normalizeSavedEntry(raw: unknown): SavedStageEntry | null {
  if (!isPlainObject(raw) || !isPlainObject(raw.level)) return null;
  const id = sanitizeString(raw.id, '', 100);
  if (!id) return null;
  const now = Date.now();
  const createdAt = Math.max(0, Math.round(finiteNumber(raw.createdAt, now)));
  const updatedAt = Math.max(createdAt, Math.round(finiteNumber(raw.updatedAt, createdAt)));
  const entry: SavedStageEntry = {
    id,
    level: normalizeLevelData(raw.level),
    createdAt,
    updatedAt,
  };
  if (typeof raw.starred === 'boolean') entry.starred = raw.starred;
  if (typeof raw.creatorVerified === 'boolean') entry.creatorVerified = raw.creatorVerified;
  if (typeof raw.thumbnailDataUrl === 'string' && raw.thumbnailDataUrl) {
    entry.thumbnailDataUrl = raw.thumbnailDataUrl;
  }
  if (typeof raw.notes === 'string') {
    entry.notes = raw.notes.slice(0, 1000);
  }
  return entry;
}

function readLibraryRaw(): SavedStageEntry[] {
  const rawList = loadJsonStorage<unknown>(EDITOR_LIBRARY_STORAGE_KEY, []);
  if (!Array.isArray(rawList)) return [];
  const entries: SavedStageEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawList.length; i++) {
    const entry = normalizeSavedEntry(rawList[i]);
    if (entry && !seen.has(entry.id)) {
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  return entries;
}

function writeLibrary(entries: SavedStageEntry[]): void {
  saveJsonStorage(EDITOR_LIBRARY_STORAGE_KEY, entries);
}

/**
 * List all locally saved Studio stages ordered by most recently updated first.
 */
export function listSavedStages(): SavedStageEntry[] {
  const entries = readLibraryRaw();
  entries.sort((a, b) => b.updatedAt - a.updatedAt);
  return entries;
}

/**
 * Save a new stage or update an existing stage (when `opts.id` matches) in `smw_editor_library_v1`.
 */
export function saveStageToLibrary(level: LevelData, opts: SaveStageOptions = {}): SavedStageEntry {
  const entries = readLibraryRaw();
  let normLevel = normalizeLevelData(level);
  const now = Date.now();
  const requestedId = typeof opts.id === 'string' ? opts.id.trim().slice(0, 100) : '';
  const targetId = requestedId || generateStageEntryId();
  const existingIdx = entries.findIndex((e) => e.id === targetId);
  const existing = existingIdx >= 0 ? entries[existingIdx] : null;

  if (opts.sealCreator === true) {
    if (
      !normLevel.creatorSeal &&
      existing?.level.creatorSeal &&
      getCreatorKeyForSeal(existing.level.creatorSeal)
    ) {
      normLevel = normalizeLevelData({
        ...normLevel,
        creatorSeal: existing.level.creatorSeal,
        ...(normLevel.creatorName
          ? {}
          : existing.level.creatorName
            ? { creatorName: existing.level.creatorName }
            : {}),
      });
    }
    normLevel = normalizeLevelData(ensureLevelCreatorSeal(normLevel).level);
  }

  const entry: SavedStageEntry = {
    id: targetId,
    level: normLevel,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now,
  };

  const starred = typeof opts.starred === 'boolean' ? opts.starred : existing?.starred;
  if (typeof starred === 'boolean') entry.starred = starred;

  const creatorVerified =
    typeof opts.creatorVerified === 'boolean' ? opts.creatorVerified : existing?.creatorVerified;
  if (typeof creatorVerified === 'boolean') entry.creatorVerified = creatorVerified;

  const thumb =
    typeof opts.thumbnailDataUrl === 'string' ? opts.thumbnailDataUrl : existing?.thumbnailDataUrl;
  if (thumb) entry.thumbnailDataUrl = thumb;

  const notes = typeof opts.notes === 'string' ? opts.notes.slice(0, 1000) : existing?.notes;
  if (typeof notes === 'string') entry.notes = notes;

  if (existingIdx >= 0) {
    entries.splice(existingIdx, 1);
  }
  entries.unshift(entry);
  writeLibrary(entries);
  return entry;
}

/**
 * Load a saved stage entry by id, or `null` if missing.
 */
export function loadStageFromLibrary(id: string): SavedStageEntry | null {
  if (typeof id !== 'string' || !id.trim()) return null;
  const cleanId = id.trim();
  const entries = readLibraryRaw();
  return entries.find((e) => e.id === cleanId) ?? null;
}

/**
 * Delete a saved stage entry by id. Returns `true` if an entry was removed.
 */
export function deleteStageFromLibrary(id: string): boolean {
  if (typeof id !== 'string' || !id.trim()) return false;
  const cleanId = id.trim();
  const entries = readLibraryRaw();
  const next = entries.filter((e) => e.id !== cleanId);
  if (next.length === entries.length) return false;
  writeLibrary(next);
  return true;
}

/**
 * Clone an existing saved stage into a new entry with a fresh id and ` (Copy)` name suffix.
 */
export function duplicateStageInLibrary(id: string): SavedStageEntry | null {
  const source = loadStageFromLibrary(id);
  if (!source) return null;
  const copyId = generateStageEntryId();
  const clonedLevel = normalizeLevelData({
    ...structuredClone(source.level),
    id: copyId,
    name: `${source.level.name} (Copy)`,
  });
  return saveStageToLibrary(clonedLevel, {
    id: copyId,
    starred: false,
    creatorVerified: false,
    thumbnailDataUrl: source.thumbnailDataUrl,
    notes: source.notes,
  });
}

/**
 * Toggle the `starred` flag of a saved stage entry.
 */
export function toggleStarStage(id: string): SavedStageEntry | null {
  if (typeof id !== 'string' || !id.trim()) return null;
  const cleanId = id.trim();
  const entries = readLibraryRaw();
  const idx = entries.findIndex((e) => e.id === cleanId);
  if (idx < 0) return null;
  entries[idx] = {
    ...entries[idx],
    starred: !entries[idx].starred,
  };
  writeLibrary(entries);
  return entries[idx];
}

/**
 * Set or clear the `creatorVerified` badge on a saved stage entry.
 */
export function markStageVerified(id: string, verified = true): SavedStageEntry | null {
  if (typeof id !== 'string' || !id.trim()) return null;
  const cleanId = id.trim();
  const entries = readLibraryRaw();
  const idx = entries.findIndex((e) => e.id === cleanId);
  if (idx < 0) return null;
  entries[idx] = {
    ...entries[idx],
    creatorVerified: Boolean(verified),
  };
  writeLibrary(entries);
  return entries[idx];
}

/**
 * Save the active Studio autosave draft (`smw_editor_draft_v1`).
 */
export function saveAutosaveDraft(level: LevelData): void {
  saveJsonStorage(EDITOR_DRAFT_STORAGE_KEY, {
    level: normalizeLevelData(level),
    updatedAt: Date.now(),
  });
}

/**
 * Load and normalize the Studio autosave draft, or `null` if absent/invalid.
 */
export function loadAutosaveDraft(): LevelData | null {
  const raw = loadJsonStorage<unknown>(EDITOR_DRAFT_STORAGE_KEY, null);
  if (!isPlainObject(raw)) return null;
  const candidate = isPlainObject(raw.level) ? raw.level : raw;
  const hasLevelKey = RECOGNIZABLE_LEVEL_KEYS.some((k) => k in candidate);
  if (!hasLevelKey) return null;
  return normalizeLevelData(candidate);
}

/**
 * Remove the Studio autosave draft from `localStorage`.
 */
export function clearAutosaveDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.removeItem(EDITOR_DRAFT_STORAGE_KEY);
  } catch {
    // ignore storage access errors
  }
}
