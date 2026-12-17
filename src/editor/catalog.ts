/**
 * Complete Entity, Physics, Lighting Mood, Template & Prefab Catalog
 * for Super Mango Whimsy Studio.
 *
 * Parametrizes 100% of LevelData (src/level/types.ts) with exact 2D logical pixel
 * coordinate bounding boxes matching src/level/coordinates.ts and src/gameplay/entities/*.
 */
import {
  BRIDGE_TILE_W,
  FISH_RENDER_H,
  FLOAT_PLATFORM_PIECE_W,
  FLOOR_GAP_W,
  FLOOR_Y,
  GAME_H,
  LADDER_H,
  LADDER_STEP,
  LADDER_W,
  RAIL_TILE_H,
  RAIL_TILE_W,
  ROPE_H,
  ROPE_STEP,
  ROPE_W,
  SAW_DISPLAY_H,
  SPIKE_TILE_H,
  SPIKE_TILE_W,
  TILE_SIZE,
  VINE_H,
  VINE_STEP,
  VINE_W,
  axeTrapY,
  circularSawY,
  effectiveSpawn,
  fishSwimY,
  platformTopY,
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
import { WORLD_1_PHASES, getWorld1Phase } from '../level/world1';

export interface Rect2D {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------------------
// 1. Engine Physics Defaults, Field Specs & Curated Presets
// ---------------------------------------------------------------------------

export const ENGINE_PHYSICS_DEFAULTS: Required<LevelPhysicsOverrides> = {
  walk_max_speed: 100,
  run_max_speed: 250,
  walk_ground_accel: 750,
  run_ground_accel: 600,
  ground_friction: 550,
  ground_counter_accel: 100,
  air_accel_walk: 350,
  air_accel_run: 180,
  air_friction: 80,
  cam_lookahead_vx_factor: 0.20,
  cam_lookahead_max: 50,
};

export interface PhysicsFieldSpec {
  key: keyof LevelPhysicsOverrides;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  description: string;
  defaultVal: number;
}

export const PHYSICS_FIELD_SPECS: readonly PhysicsFieldSpec[] = [
  {
    key: 'walk_max_speed',
    label: 'Walk Max Speed',
    min: 80,
    max: 360,
    step: 5,
    unit: 'px/s',
    description: 'Top horizontal movement speed while walking without holding Run.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.walk_max_speed,
  },
  {
    key: 'run_max_speed',
    label: 'Run Max Speed',
    min: 120,
    max: 450,
    step: 5,
    unit: 'px/s',
    description: 'Top horizontal speed while sprinting on ground and carrying sprint jumps.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.run_max_speed,
  },
  {
    key: 'walk_ground_accel',
    label: 'Walk Ground Accel',
    min: 180,
    max: 1600,
    step: 25,
    unit: 'px/s²',
    description: 'Acceleration rate when starting a walk from standstill.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.walk_ground_accel,
  },
  {
    key: 'run_ground_accel',
    label: 'Run Ground Accel',
    min: 180,
    max: 1500,
    step: 25,
    unit: 'px/s²',
    description: 'Acceleration rate when building up into full sprint speed.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.run_ground_accel,
  },
  {
    key: 'ground_friction',
    label: 'Ground Friction',
    min: 40,
    max: 1400,
    step: 20,
    unit: 'px/s²',
    description: 'Deceleration applied on solid ground when directional input is released.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.ground_friction,
  },
  {
    key: 'ground_counter_accel',
    label: 'Turnaround Skid Accel',
    min: 0,
    max: 1400,
    step: 20,
    unit: 'px/s²',
    description: 'Braking force when reversing direction on ground (triggers skid & side-flip).',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.ground_counter_accel,
  },
  {
    key: 'air_accel_walk',
    label: 'Air Steering (Walk)',
    min: 100,
    max: 900,
    step: 15,
    unit: 'px/s²',
    description: 'Mid-air horizontal control acceleration during regular jumps.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.air_accel_walk,
  },
  {
    key: 'air_accel_run',
    label: 'Air Steering (Run)',
    min: 60,
    max: 800,
    step: 15,
    unit: 'px/s²',
    description: 'Mid-air horizontal steering commitment during sprint jumps.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.air_accel_run,
  },
  {
    key: 'air_friction',
    label: 'Air Drag',
    min: 0,
    max: 300,
    step: 10,
    unit: 'px/s²',
    description: 'Passive horizontal velocity damping while airborne with no directional input.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.air_friction,
  },
  {
    key: 'cam_lookahead_vx_factor',
    label: 'Camera Lead Factor',
    min: 0,
    max: 0.85,
    step: 0.02,
    unit: 's',
    description: 'How aggressively the 2.5D camera leads ahead of Mango velocity.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.cam_lookahead_vx_factor,
  },
  {
    key: 'cam_lookahead_max',
    label: 'Camera Max Lead',
    min: 0,
    max: 180,
    step: 2,
    unit: 'px',
    description: 'Maximum horizontal camera lookahead distance in logical pixels.',
    defaultVal: ENGINE_PHYSICS_DEFAULTS.cam_lookahead_max,
  },
];

export interface PhysicsPreset {
  id: string;
  name: string;
  tagline: string;
  values: Required<LevelPhysicsOverrides>;
}

export const PHYSICS_PRESETS: readonly PhysicsPreset[] = [
  {
    id: 'classic_mango',
    name: 'Classic Mango',
    tagline: 'Signature balanced momentum, crisp sprint commitment & steady camera lead.',
    values: { ...ENGINE_PHYSICS_DEFAULTS },
  },
  {
    id: 'tight_kaizo',
    name: 'Tight Kaizo',
    tagline: 'Razor-sharp ground stops, snappy turnarounds & crisp air control.',
    values: {
      walk_max_speed: 215,
      run_max_speed: 268,
      walk_ground_accel: 1200,
      run_ground_accel: 1050,
      ground_friction: 950,
      ground_counter_accel: 820,
      air_accel_walk: 520,
      air_accel_run: 380,
      air_friction: 140,
      cam_lookahead_vx_factor: 0.3,
      cam_lookahead_max: 76,
    },
  },
  {
    id: 'floaty_moon',
    name: 'Floaty Moon',
    tagline: 'Dreamy low-drag gliding arcs and graceful mid-air drift.',
    values: {
      walk_max_speed: 190,
      run_max_speed: 240,
      walk_ground_accel: 540,
      run_ground_accel: 460,
      ground_friction: 320,
      ground_counter_accel: 280,
      air_accel_walk: 420,
      air_accel_run: 320,
      air_friction: 24,
      cam_lookahead_vx_factor: 0.4,
      cam_lookahead_max: 104,
    },
  },
  {
    id: 'turbo_speedrun',
    name: 'Turbo Speedrun',
    tagline: 'High-octane sprint top speed with sweeping forward camera lead.',
    values: {
      walk_max_speed: 255,
      run_max_speed: 335,
      walk_ground_accel: 980,
      run_ground_accel: 880,
      ground_friction: 620,
      ground_counter_accel: 540,
      air_accel_walk: 440,
      air_accel_run: 290,
      air_friction: 60,
      cam_lookahead_vx_factor: 0.48,
      cam_lookahead_max: 128,
    },
  },
  {
    id: 'glacier_slide',
    name: 'Glacier Slide',
    tagline: 'Silky ice-rink glide with long momentum conservation.',
    values: {
      walk_max_speed: 205,
      run_max_speed: 265,
      walk_ground_accel: 360,
      run_ground_accel: 310,
      ground_friction: 110,
      ground_counter_accel: 190,
      air_accel_walk: 260,
      air_accel_run: 160,
      air_friction: 32,
      cam_lookahead_vx_factor: 0.38,
      cam_lookahead_max: 96,
    },
  },
];

// ---------------------------------------------------------------------------
// 2. Level Metadata & 5 Lighting Moods
// ---------------------------------------------------------------------------

export interface LevelMetaFieldSpec {
  key: keyof LevelData;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string | number; label: string }>;
  description: string;
}

export const LEVEL_META_FIELDS: readonly LevelMetaFieldSpec[] = [
  {
    key: 'name',
    label: 'Course Name',
    type: 'text',
    description: 'Display title shown in the HUD, Stage Select, and exported share packages.',
  },
  {
    key: 'id',
    label: 'Course ID',
    type: 'text',
    description: 'Unique slug identifier used for save records and local playtest links.',
  },
  {
    key: 'phaseCode',
    label: 'Phase Code',
    type: 'text',
    description: 'Optional World-Stage tag (e.g. 1-1, C-1, S-1).',
  },
  {
    key: 'world',
    label: 'World Number',
    type: 'number',
    min: 1,
    max: 99,
    step: 1,
    description: 'Campaign world index for course grouping.',
  },
  {
    key: 'difficulty',
    label: 'Difficulty Stars',
    type: 'select',
    options: [
      { value: 1, label: '1 - Gentle Meadow' },
      { value: 2, label: '2 - Breezy Gorge' },
      { value: 3, label: '3 - Spirited Highlands' },
      { value: 4, label: '4 - Twilight Trial' },
      { value: 5, label: '5 - Grand Gauntlet' },
    ],
    description: '1-5 star rating badge displayed on stage cards.',
  },
  {
    key: 'defaultLighting',
    label: 'Atmosphere Mood',
    type: 'select',
    options: [
      { value: 'sunny', label: 'Sunny Alpine' },
      { value: 'misty_dawn', label: 'Misty Dawn' },
      { value: 'golden_hour', label: 'Golden Hour' },
      { value: 'twilight_dusk', label: 'Twilight Dusk' },
      { value: 'alpenglow_sunset', label: 'Alpenglow Sunset' },
    ],
    description: 'Default 3D sky, PMREM IBL, sun shafts, and diorama color grade.',
  },
  {
    key: 'screen_count',
    label: 'Screens (400px each)',
    type: 'number',
    min: 2,
    max: 24,
    step: 1,
    description: 'Course length in 400px screens (e.g. 6 screens = 2400px = 50m).',
  },
  {
    key: 'par_time',
    label: 'Par Time (sec)',
    type: 'number',
    min: 10,
    max: 600,
    step: 1,
    description: 'Target speedrun time threshold for S-Rank & under-par medal.',
  },
  {
    key: 'initial_hearts',
    label: 'Initial Hearts',
    type: 'number',
    min: 1,
    max: 5,
    step: 1,
    description: 'Starting HP hearts when Mango begins or respawns.',
  },
  {
    key: 'initial_lives',
    label: 'Initial Lives',
    type: 'number',
    min: 1,
    max: 99,
    step: 1,
    description: 'Starting life stock for the course attempt.',
  },
  {
    key: 'coin_score',
    label: 'Coin Score',
    type: 'number',
    min: 10,
    max: 1000,
    step: 10,
    description: 'Points awarded per standard gold coin collected.',
  },
  {
    key: 'score_per_life',
    label: 'Score Per 1-UP',
    type: 'number',
    min: 100,
    max: 10000,
    step: 100,
    description: 'Score milestone interval that awards an extra life.',
  },
  {
    key: 'player_start_x',
    label: 'Spawn X (px)',
    type: 'number',
    min: 0,
    max: 9600,
    step: 8,
    description: 'Player spawn X position in logical 2D pixels.',
  },
  {
    key: 'player_start_y',
    label: 'Spawn Y (px)',
    type: 'number',
    min: 32,
    max: 252,
    step: 8,
    description: 'Player spawn feet Y position (FLOOR_Y = 252).',
  },
  {
    key: 'description',
    label: 'Course Description',
    type: 'textarea',
    description: 'Editorial summary of course mechanics, pacing, and secrets.',
  },
];

export interface LightingMoodMeta {
  id: LightingPreset;
  label: string;
  shortLabel: string;
  description: string;
  gradientCss: string;
  swatchHexes: [string, string, string];
  skyTopHex: string;
  skyMidHex: string;
  skyBottomHex: string;
  accentHex: string;
}

export const LIGHTING_MOOD_META: Record<LightingPreset, LightingMoodMeta> = {
  sunny: {
    id: 'sunny',
    label: 'Sunny Alpine',
    shortLabel: 'Sunny',
    description: 'Crisp azure alpine sky, sunlit terracotta bounce, and golden sun shafts.',
    gradientCss: 'linear-gradient(135deg, #2576D6 0%, #5CC6FF 55%, #FFE054 100%)',
    swatchHexes: ['#2576D6', '#5CC6FF', '#FFE054'],
    skyTopHex: '#2576D6',
    skyMidHex: '#4FA0EB',
    skyBottomHex: '#9BD2F8',
    accentHex: '#FFF0C2',
  },
  misty_dawn: {
    id: 'misty_dawn',
    label: 'Misty Dawn',
    shortLabel: 'Misty',
    description: 'Soft lavender morning haze, pastel peach horizon glow, and cool slate mist.',
    gradientCss: 'linear-gradient(135deg, #36529A 0%, #C298E8 55%, #FFD8C4 100%)',
    swatchHexes: ['#36529A', '#C298E8', '#FFD8C4'],
    skyTopHex: '#36529A',
    skyMidHex: '#7C8CD6',
    skyBottomHex: '#E8CCE8',
    accentHex: '#FFE0BC',
  },
  golden_hour: {
    id: 'golden_hour',
    label: 'Golden Hour',
    shortLabel: 'Golden',
    description: 'Deep cobalt zenith melting into molten apricot light and amber rim glow.',
    gradientCss: 'linear-gradient(135deg, #1C3B78 0%, #F28A52 58%, #FFC070 100%)',
    swatchHexes: ['#1C3B78', '#F28A52', '#FFC070'],
    skyTopHex: '#1C3B78',
    skyMidHex: '#4C4F8E',
    skyBottomHex: '#F28A52',
    accentHex: '#FFB24A',
  },
  twilight_dusk: {
    id: 'twilight_dusk',
    label: 'Twilight Dusk',
    shortLabel: 'Twilight',
    description: 'Indigo canyon twilight, rose-plum horizon band, and cool crystal rim glints.',
    gradientCss: 'linear-gradient(135deg, #18205C 0%, #8A5CA8 58%, #F4A88E 100%)',
    swatchHexes: ['#18205C', '#8A5CA8', '#F4A88E'],
    skyTopHex: '#18205C',
    skyMidHex: '#4C3D8C',
    skyBottomHex: '#DE8698',
    accentHex: '#98D4FF',
  },
  alpenglow_sunset: {
    id: 'alpenglow_sunset',
    label: 'Alpenglow Sunset',
    shortLabel: 'Alpenglow',
    description: 'Dramatic violet-indigo ridge sky ignited by coral-crimson sunset alpenglow.',
    gradientCss: 'linear-gradient(135deg, #16164A 0%, #F45D68 58%, #FFC24D 100%)',
    swatchHexes: ['#16164A', '#F45D68', '#FFC24D'],
    skyTopHex: '#16164A',
    skyMidHex: '#6A307E',
    skyBottomHex: '#F45D68',
    accentHex: '#FFA274',
  },
};

// ---------------------------------------------------------------------------
// 3. Entity Kinds, Inspector Fields, SVG Icons & Bounds Calculators
// ---------------------------------------------------------------------------

export type EntityCategory =
  | 'terrain'
  | 'enemies'
  | 'hazards'
  | 'collectibles'
  | 'whimsy'
  | 'rules';

export type EntityKind =
  // Markers / World
  | 'player_start'
  | 'last_star'
  | 'wonder_flower'
  | 'wonder_seed'
  | 'floor_gap'
  | 'checkpoint'
  // Terrain / Architecture
  | 'platform_terrace'
  | 'platform_pillar'
  | 'bridge'
  | 'float_platform'
  | 'rail'
  | 'bouncepad_small'
  | 'bouncepad_medium'
  | 'bouncepad_high'
  | 'vine'
  | 'ladder'
  | 'rope'
  // Enemies
  | 'spider'
  | 'jumping_spider'
  | 'bird'
  | 'faster_bird'
  | 'fish'
  | 'faster_fish'
  // Hazards
  | 'axe_trap'
  | 'circular_saw'
  | 'spike_row'
  | 'spike_platform'
  | 'spike_block'
  | 'blue_flame'
  | 'fire_flame'
  // Collectibles & Whimsy
  | 'coin'
  | 'star_yellow'
  | 'star_green'
  | 'star_red'
  | 'wonder_coin'
  | 'wonder_bud'
  | 'secret_stash';

export interface InspectorFieldSpec {
  path: string;
  label: string;
  type: 'number' | 'slider' | 'select' | 'checkbox' | 'id';
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string | number; label: string }>;
  help: string;
}

export interface EntitySpec {
  kind: EntityKind;
  label: string;
  shortLabel: string;
  category: EntityCategory;
  hotkey?: string;
  accentColor: string;
  iconSvg: string;
  singleton?: boolean;
  resizeMode?: 'platform' | 'tile_count' | 'brick_count' | 'rail' | 'none';
  hasPatrol?: boolean;
  createDefault: (x: number, y: number, level?: Partial<LevelData> | null) => unknown;
  getBoundsPx: (item: unknown, level?: Partial<LevelData> | null) => Rect2D;
  fields: InspectorFieldSpec[];
}

function posMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/**
 * Evaluate center pixel position along any RailData ('HORIZ' | 'VERT' | 'RECT') at parameter t.
 */
export function evalRailPositionPx(rail: RailData | undefined | null, tIn: number): Point2D {
  if (!rail) return { x: 120, y: 120 };
  const layout = String(rail.layout || 'HORIZ').toUpperCase();
  const x0 = Math.round(Number(rail.x ?? 0));
  const y0 = Math.round(Number(rail.y ?? 0));
  const wTiles = Math.max(1, Math.floor(Number(rail.w ?? 2)));
  const hTiles = Math.max(1, Math.floor(Number(rail.h ?? 2)));
  const tiles: Point2D[] = [];
  let closed = false;

  if (layout === 'RECT') {
    closed = true;
    const rw = Math.max(2, wTiles);
    const rh = Math.max(2, hTiles);
    for (let i = 0; i < rw; i++) tiles.push({ x: x0 + i * RAIL_TILE_W, y: y0 });
    for (let j = 1; j < rh - 1; j++) tiles.push({ x: x0 + (rw - 1) * RAIL_TILE_W, y: y0 + j * RAIL_TILE_H });
    for (let i = rw - 1; i >= 0; i--) tiles.push({ x: x0 + i * RAIL_TILE_W, y: y0 + (rh - 1) * RAIL_TILE_H });
    for (let j = rh - 2; j >= 1; j--) tiles.push({ x: x0, y: y0 + j * RAIL_TILE_H });
  } else if (layout === 'VERT') {
    const rh = Math.max(2, hTiles);
    for (let j = 0; j < rh; j++) tiles.push({ x: x0, y: y0 + j * RAIL_TILE_H });
  } else {
    const rw = Math.max(2, wTiles);
    for (let i = 0; i < rw; i++) tiles.push({ x: x0 + i * RAIL_TILE_W, y: y0 });
  }

  const count = tiles.length;
  if (count < 1) return { x: x0 + RAIL_TILE_W * 0.5, y: y0 + RAIL_TILE_H * 0.5 };
  const t = closed ? posMod(tIn, count) : Math.max(0, Math.min(count - 1, tIn));
  const i = Math.max(0, Math.min(count - 1, Math.floor(t)));
  const j = closed ? (i + 1) % count : Math.min(i + 1, count - 1);
  const frac = t - i;
  const ti = tiles[i];
  const tj = tiles[j];
  return {
    x: ti.x + RAIL_TILE_W * 0.5 + (tj.x - ti.x) * frac,
    y: ti.y + RAIL_TILE_H * 0.5 + (tj.y - ti.y) * frac,
  };
}

function nextSequentialId(items?: Array<{ id?: number }> | null): number {
  let maxId = 0;
  for (const it of items || []) {
    const id = Number(it?.id ?? 0);
    if (Number.isFinite(id) && id > maxId) maxId = id;
  }
  return maxId + 1;
}

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function svg(body: string): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}

function isTerrace(p: Partial<PlatformData>): boolean {
  if (p.surface === 'terrace') return true;
  if (p.surface === 'pillar') return false;
  return Math.max(1, Number(p.tile_width || 1)) >= 2;
}

function resolveSpiderGroundY(x: number, level?: Partial<LevelData> | null): number {
  const startCenter = x + 32;
  for (const p of level?.platforms || []) {
    if (!isTerrace(p)) continue;
    const px = Number(p.x ?? 0);
    const pw = Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE;
    if (startCenter >= px && startCenter <= px + pw) {
      return platformTopY(Math.max(1, Number(p.tile_height ?? 1)));
    }
  }
  return FLOOR_Y;
}

const PATROL_FIELDS: InspectorFieldSpec[] = [
  { path: 'x', label: 'Start X', type: 'number', min: 0, max: 9600, step: 4, help: 'Initial horizontal X position in logical pixels.' },
  { path: 'vx', label: 'Speed VX', type: 'slider', min: -160, max: 160, step: 2, help: 'Initial horizontal velocity and facing direction.' },
  { path: 'patrol_x0', label: 'Patrol Min X', type: 'number', min: 0, max: 9600, step: 4, help: 'Left turnaround boundary for patrol AI.' },
  { path: 'patrol_x1', label: 'Patrol Max X', type: 'number', min: 0, max: 9600, step: 4, help: 'Right turnaround boundary for patrol AI.' },
  { path: 'frame_index', label: 'Phase Offset', type: 'number', min: 0, max: 10, step: 1, help: 'Animation cycle seed offset so cohorts step naturally.' },
];

const CLIMBABLE_FIELDS: InspectorFieldSpec[] = [
  { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 4, help: 'Top-left X coordinate of the climbable.' },
  { path: 'y', label: 'Top Y', type: 'number', min: 16, max: 252, step: 4, help: 'Top anchor Y coordinate in logical pixels.' },
  { path: 'tile_count', label: 'Segments', type: 'slider', min: 1, max: 24, step: 1, help: 'Number of vertical climb segments extending downward.' },
];

const XY_FIELDS: InspectorFieldSpec[] = [
  { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 4, help: 'Horizontal position in logical 2D pixels.' },
  { path: 'y', label: 'Y Position', type: 'number', min: 16, max: 280, step: 4, help: 'Vertical position in logical 2D pixels (top=0, floor=252).' },
];

const BOUNCEPAD_FIELDS: InspectorFieldSpec[] = [
  { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 4, help: 'Left edge X position on the meadow floor (center is X+24).' },
  { path: 'launch_vy', label: 'Launch VY', type: 'slider', min: -820, max: -280, step: 10, help: 'Upward launch impulse velocity (negative = upward).' },
  {
    path: 'pad_type',
    label: 'Cap Style',
    type: 'select',
    options: [
      { value: 'GREEN', label: 'Green Leaf Spring' },
      { value: 'WOOD', label: 'Timber Wood Cushion' },
      { value: 'RED', label: 'Crimson Super Spring' },
    ],
    help: 'Visual spring cap tint matching bounce tier.',
  },
];

export const ENTITY_CATALOG: Record<EntityKind, EntitySpec> = {
  // ---------------- Markers / World ----------------
  player_start: {
    kind: 'player_start',
    label: 'Mango Spawn',
    shortLabel: 'Spawn',
    category: 'rules',
    hotkey: '1',
    accentColor: '#F44955',
    singleton: true,
    resizeMode: 'none',
    iconSvg: svg('<g fill="#C91F32" stroke="#7A1020" stroke-width="0.9"><ellipse cx="8.8" cy="21.2" rx="2.3" ry="1.5"/><ellipse cx="15.2" cy="21.2" rx="2.3" ry="1.5"/><path d="M4.6 14.2C3 15 2.7 16.9 3.1 18 3.6 18.7 4.6 18.4 5.3 17.2Z M19.4 14.2C21 15 21.3 16.9 20.9 18 20.4 18.7 19.4 18.4 18.7 17.2Z"/></g><path d="M12 6.4C9.4 5.3 4.1 6.4 4.1 12.8 3.8 17.6 7.1 21 12 21 16.9 21 20.2 17.6 19.9 12.8 19.9 6.4 14.6 5.3 12 6.4Z" fill="#F44955" stroke="#851223" stroke-width="1.2"/><path d="M6.4 9C7.3 7.3 9.4 6.6 11.2 7 9.6 7.7 8.3 9 7.2 11 6.7 11.6 5.8 10.1 6.4 9Z" fill="#FF998F" opacity="0.72"/><ellipse cx="12.6" cy="18.3" rx="4.6" ry="2.7" fill="#FFBAA6"/><ellipse cx="7.9" cy="14.7" rx="1.4" ry="0.85" fill="#FF9EB0" opacity="0.82"/><ellipse cx="17.1" cy="14.5" rx="1.3" ry="0.8" fill="#FF9EB0" opacity="0.82"/><g fill="#FFFFFF" stroke="#A81B2D" stroke-width="0.5"><ellipse cx="10.8" cy="11.3" rx="1.95" ry="2.65"/><ellipse cx="15.5" cy="11.2" rx="1.75" ry="2.5"/></g><g fill="#1B1416"><ellipse cx="11.3" cy="11.5" rx="1.05" ry="1.6"/><ellipse cx="15.9" cy="11.4" rx="0.95" ry="1.45"/></g><g fill="#FFFFFF"><circle cx="10.9" cy="10.5" r="0.55"/><circle cx="15.5" cy="10.4" r="0.5"/></g><path d="M12.3 14.5Q13.3 15.5 14.3 14.5" fill="none" stroke="#7D1020" stroke-width="0.9"/><path d="M12.2 5.2C13.6 2.6 17.2 2.2 19 3.6 17.9 5.9 14.8 6.5 12.2 5.2Z" fill="#46C956" stroke="#116631" stroke-width="0.85"/><path d="M13 5Q15.5 4.2 17.8 3.9" fill="none" stroke="#8CF89C" stroke-width="0.6"/><path d="M11.3 6.7C11.2 4.7 10.6 3.5 9.7 2.7 9.4 2.4 9.8 1.7 10.5 1.9 11.7 2.2 12.5 4 12.6 6.7Z" fill="#7A3418" stroke="#48210E" stroke-width="0.7"/>'),
    createDefault: (x, y) => ({ x: Math.max(0, Math.round(x)), y: clampNum(Math.round(y), 32, FLOOR_Y) }),
    getBoundsPx: (item, level) => {
      const raw = item as Partial<Point2D> | null;
      const sx = raw && Number.isFinite(raw.x) ? Number(raw.x) : effectiveSpawn(level).x;
      const sy = raw && Number.isFinite(raw.y) ? Number(raw.y) : effectiveSpawn(level).y;
      return { x: sx + 8, y: sy - 32, w: 32, h: 32 };
    },
    fields: [
      { path: 'x', label: 'Spawn X', type: 'number', min: 0, max: 9600, step: 8, help: 'Mango spawn X coordinate (48px tile origin).' },
      { path: 'y', label: 'Spawn Feet Y', type: 'number', min: 32, max: 252, step: 4, help: 'Mango spawn feet Y (252 = solid floor).' },
    ],
  },

  last_star: {
    kind: 'last_star',
    label: 'Goal Star',
    shortLabel: 'Goal',
    category: 'rules',
    hotkey: '2',
    accentColor: '#FFD638',
    singleton: true,
    resizeMode: 'none',
    iconSvg: svg('<polygon points="12,2.5 15,8.5 21.5,9.3 16.7,13.9 18,20.5 12,17.2 6,20.5 7.3,13.9 2.5,9.3 9,8.5" fill="#FFE047" stroke="#A65E00" stroke-width="1.7"/><circle cx="10.3" cy="11.5" r="0.9" fill="#3D2200"/><circle cx="13.7" cy="11.5" r="0.9" fill="#3D2200"/>'),
    createDefault: (x, y) => ({ x: Math.max(0, Math.round(x)), y: clampNum(Math.round(y), 24, FLOOR_Y - 24) }),
    getBoundsPx: (item) => {
      const p = (item as Point2D) || { x: 0, y: 120 };
      return { x: Number(p.x ?? 0), y: Number(p.y ?? 120), w: 24, h: 24 };
    },
    fields: XY_FIELDS,
  },

  checkpoint: {
    kind: 'checkpoint',
    label: 'Checkpoint Flag',
    shortLabel: 'Flag',
    category: 'rules',
    accentColor: '#3BE06E',
    resizeMode: 'none',
    iconSvg: svg('<line x1="7" y1="3" x2="7" y2="21" stroke="#5A3921" stroke-width="2.2"/><path d="M8 4 L19 7.5 L8 12 Z" fill="#F2524A" stroke="#7A1D19" stroke-width="1.4"/><circle cx="7" cy="3" r="1.6" fill="#FFD64A"/>'),
    createDefault: (x, y) => ({ x: Math.max(0, Math.round(x)), y: clampNum(Math.round(y), 48, FLOOR_Y) }),
    getBoundsPx: (item) => {
      const cp = (item as { x: number; y?: number }) || { x: 0, y: FLOOR_Y };
      const y = Number(cp.y ?? FLOOR_Y);
      return { x: Number(cp.x ?? 0) - 12, y: y - 44, w: 24, h: 44 };
    },
    fields: [
      { path: 'x', label: 'Flag X', type: 'number', min: 0, max: 9600, step: 8, help: 'Checkpoint pole X coordinate.' },
      { path: 'y', label: 'Base Y', type: 'number', min: 48, max: 252, step: 4, help: 'Ground or terrace surface Y where the checkpoint base sits.' },
    ],
  },

  floor_gap: {
    kind: 'floor_gap',
    label: 'Waterfall Gap',
    shortLabel: 'Gap',
    category: 'rules',
    accentColor: '#2EC8FF',
    resizeMode: 'none',
    iconSvg: svg('<rect x="3" y="6" width="5" height="14" rx="1.5" fill="#A66538" stroke="#5C3216" stroke-width="1.3"/><rect x="16" y="6" width="5" height="14" rx="1.5" fill="#A66538" stroke="#5C3216" stroke-width="1.3"/><rect x="8" y="8" width="8" height="12" fill="#2EC8FF" opacity="0.85"/><path d="M8 11 Q12 9 16 11 M8 15 Q12 13 16 15" stroke="#E8FAFF" stroke-width="1.4"/>'),
    createDefault: (x) => Math.max(0, Math.round(x)),
    getBoundsPx: (item) => {
      const gx = typeof item === 'number' ? item : Number((item as { x?: number })?.x ?? 0);
      return { x: gx, y: FLOOR_Y, w: FLOOR_GAP_W, h: GAME_H - FLOOR_Y };
    },
    fields: [
      { path: 'x', label: 'Gap Left X', type: 'number', min: 0, max: 9600, step: 16, help: 'Left edge of the 32px waterfall gap (max 8 per level).' },
    ],
  },

  // ---------------- Terrain / Architecture ----------------
  platform_terrace: {
    kind: 'platform_terrace',
    label: 'Meadow Terrace',
    shortLabel: 'Terrace',
    category: 'terrain',
    hotkey: '3',
    accentColor: '#58C446',
    resizeMode: 'platform',
    iconSvg: svg('<rect x="3" y="8" width="18" height="13" rx="2.5" fill="#C97644" stroke="#6E381B" stroke-width="1.6"/><path d="M2.5 8.5 Q7 11 12 8.5 Q17 11 21.5 8.5 L21.5 6.5 Q17 4.5 12 6 Q7 4.5 2.5 6.5 Z" fill="#58C446" stroke="#286E1D" stroke-width="1.4"/>'),
    createDefault: (x): PlatformData => ({
      x: Math.max(0, Math.round(x)),
      tile_height: 1,
      tile_width: 3,
      surface: 'terrace',
    }),
    getBoundsPx: (item) => {
      const p = (item as PlatformData) || { x: 0, tile_height: 1, tile_width: 2 };
      const th = Math.max(1, Math.floor(Number(p.tile_height ?? 1)));
      const tw = Math.max(1, Math.floor(Number(p.tile_width ?? 1)));
      const topY = platformTopY(th);
      return {
        x: Number(p.x ?? 0),
        y: topY,
        w: tw * TILE_SIZE,
        h: Math.max(4, FLOOR_Y - topY),
      };
    },
    fields: [
      { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 8, help: 'Left edge X position (1 tile = 48px).' },
      { path: 'tile_width', label: 'Width (Tiles)', type: 'slider', min: 1, max: 12, step: 1, help: 'Platform width in 48px tiles.' },
      { path: 'tile_height', label: 'Height (Tiles)', type: 'slider', min: 1, max: 4, step: 1, help: 'Vertical height tier above FLOOR_Y.' },
      {
        path: 'surface',
        label: '2.5D Layer',
        type: 'select',
        options: [
          { value: 'terrace', label: 'Front Terrace (Solid Lane)' },
          { value: 'pillar', label: 'Recessed Pillar (Pass-Through)' },
        ],
        help: 'Terraces block the foreground lane; pillars sit recessed for climbables.',
      },
    ],
  },

  platform_pillar: {
    kind: 'platform_pillar',
    label: 'Recessed Pillar',
    shortLabel: 'Pillar',
    category: 'terrain',
    hotkey: '4',
    accentColor: '#D68049',
    resizeMode: 'platform',
    iconSvg: svg('<rect x="7" y="5" width="10" height="16" rx="2" fill="#D68049" stroke="#6E381B" stroke-width="1.6"/><path d="M6.5 5.5 Q12 8 17.5 5.5 L17 4 L7 4 Z" fill="#68CC52" stroke="#286E1D" stroke-width="1.3"/><line x1="9" y1="11" x2="15" y2="11" stroke="#8C4820" stroke-width="1.3"/><line x1="9" y1="15.5" x2="15" y2="15.5" stroke="#8C4820" stroke-width="1.3"/>'),
    createDefault: (x): PlatformData => ({
      x: Math.max(0, Math.round(x)),
      tile_height: 2,
      tile_width: 1,
      surface: 'pillar',
    }),
    getBoundsPx: (item) => {
      const p = (item as PlatformData) || { x: 0, tile_height: 2, tile_width: 1 };
      const th = Math.max(1, Math.floor(Number(p.tile_height ?? 2)));
      const tw = Math.max(1, Math.floor(Number(p.tile_width ?? 1)));
      const topY = platformTopY(th);
      return {
        x: Number(p.x ?? 0),
        y: topY,
        w: tw * TILE_SIZE,
        h: Math.max(4, FLOOR_Y - topY),
      };
    },
    fields: [
      { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 8, help: 'Left edge X position (1 tile = 48px).' },
      { path: 'tile_width', label: 'Width (Tiles)', type: 'slider', min: 1, max: 6, step: 1, help: 'Pillar width in 48px tiles.' },
      { path: 'tile_height', label: 'Height (Tiles)', type: 'slider', min: 1, max: 4, step: 1, help: 'Vertical height tier above FLOOR_Y.' },
      {
        path: 'surface',
        label: '2.5D Layer',
        type: 'select',
        options: [
          { value: 'pillar', label: 'Recessed Pillar (Pass-Through)' },
          { value: 'terrace', label: 'Front Terrace (Solid Lane)' },
        ],
        help: 'Recessed pillars let Mango walk past in front and climb vines/ropes.',
      },
    ],
  },

  bridge: {
    kind: 'bridge',
    label: 'Rope Bridge',
    shortLabel: 'Bridge',
    category: 'terrain',
    hotkey: '5',
    accentColor: '#C2814B',
    resizeMode: 'brick_count',
    iconSvg: svg('<line x1="4" y1="6" x2="4" y2="18" stroke="#7A441E" stroke-width="2.2"/><line x1="20" y1="6" x2="20" y2="18" stroke="#7A441E" stroke-width="2.2"/><path d="M4 9 Q12 13 20 9" stroke="#E5C07B" stroke-width="1.6"/><path d="M4 15 Q12 17 20 15" stroke="#B56E39" stroke-width="2.6"/>'),
    createDefault: (x, y): BridgeData => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 48, FLOOR_Y - 16),
      brick_count: 6,
    }),
    getBoundsPx: (item) => {
      const b = (item as BridgeData) || { x: 0, y: 172, brick_count: 6 };
      const count = Math.max(2, Math.floor(Number(b.brick_count ?? 6)));
      return { x: Number(b.x ?? 0), y: Number(b.y ?? 172), w: count * BRIDGE_TILE_W, h: 14 };
    },
    fields: [
      { path: 'x', label: 'Left X', type: 'number', min: 0, max: 9600, step: 4, help: 'Left abutment X coordinate.' },
      { path: 'y', label: 'Deck Y', type: 'number', min: 48, max: 236, step: 4, help: 'Bridge deck elevation Y (172 matches height-2 piers).' },
      { path: 'brick_count', label: 'Plank Count', type: 'slider', min: 2, max: 16, step: 1, help: 'Number of 16px cedar suspension planks.' },
    ],
  },

  float_platform: {
    kind: 'float_platform',
    label: 'Floating Island',
    shortLabel: 'Float',
    category: 'terrain',
    hotkey: '6',
    accentColor: '#E5A952',
    resizeMode: 'tile_count',
    iconSvg: svg('<path d="M3 10 L21 10 L18 16 Q12 19 6 16 Z" fill="#C98850" stroke="#6E411C" stroke-width="1.5"/><rect x="2.5" y="7.5" width="19" height="3.5" rx="1.5" fill="#68CC52" stroke="#286E1D" stroke-width="1.3"/>'),
    createDefault: (x, y): FloatPlatformData => ({
      mode: 'STATIC',
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 48, FLOOR_Y - 24),
      tile_count: 3,
      rail_index: 0,
      t_offset: 0,
      speed: 0,
    }),
    getBoundsPx: (item, level) => {
      const fp = (item as FloatPlatformData) || { mode: 'STATIC', x: 0, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 };
      const tc = Math.max(2, Math.floor(Number(fp.tile_count ?? 3)));
      const w = tc * FLOAT_PLATFORM_PIECE_W;
      const h = 18;
      if (String(fp.mode).toUpperCase() === 'RAIL' && level?.rails && fp.rail_index >= 0 && fp.rail_index < level.rails.length) {
        const pt = evalRailPositionPx(level.rails[fp.rail_index], Number(fp.t_offset ?? 0));
        return { x: pt.x - w * 0.5, y: pt.y - 8, w, h };
      }
      return { x: Number(fp.x ?? 0), y: Number(fp.y ?? 168), w, h };
    },
    fields: [
      {
        path: 'mode',
        label: 'Behavior Mode',
        type: 'select',
        options: [
          { value: 'STATIC', label: 'STATIC - Fixed Island' },
          { value: 'CRUMBLE', label: 'CRUMBLE - Falls Underfoot' },
          { value: 'RAIL', label: 'RAIL - Track Bogie' },
          { value: 'WONDER_WAVE', label: 'WONDER_WAVE - Musical Surge' },
        ],
        help: 'Platform behavior mode in gameplay and Wonder Mode.',
      },
      { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 4, help: 'Left edge X position (overridden by rail when mode=RAIL).' },
      { path: 'y', label: 'Y Position', type: 'number', min: 32, max: 236, step: 4, help: 'Top deck Y coordinate.' },
      { path: 'tile_count', label: 'Length (Tiles)', type: 'slider', min: 2, max: 10, step: 1, help: 'Width in 16px pieces.' },
      { path: 'rail_index', label: 'Rail Index', type: 'number', min: 0, max: 32, step: 1, help: 'Index into level.rails when mode is RAIL.' },
      { path: 't_offset', label: 'Phase / Rail T', type: 'slider', min: 0, max: 20, step: 0.2, help: 'Starting rail parameter or Wonder Wave phase offset.' },
      { path: 'speed', label: 'Speed', type: 'slider', min: 0, max: 8, step: 0.1, help: 'Rail travel speed or Wonder Wave oscillation frequency.' },
    ],
  },

  rail: {
    kind: 'rail',
    label: 'Steel Rail',
    shortLabel: 'Rail',
    category: 'terrain',
    accentColor: '#98B2CC',
    resizeMode: 'rail',
    iconSvg: svg('<rect x="3" y="6" width="18" height="12" rx="3" stroke="#7A94AE" stroke-width="2.2"/><line x1="7" y1="6" x2="7" y2="18" stroke="#D6DFE8" stroke-width="1.3"/><line x1="17" y1="6" x2="17" y2="18" stroke="#D6DFE8" stroke-width="1.3"/>'),
    createDefault: (x, y): RailData => ({
      layout: 'HORIZ',
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 32, FLOOR_Y - 32),
      w: 8,
      h: 1,
      end_cap: 1,
    }),
    getBoundsPx: (item) => {
      const r = (item as RailData) || { layout: 'HORIZ', x: 0, y: 160, w: 8, h: 1 };
      const layout = String(r.layout || 'HORIZ').toUpperCase();
      const wTiles = layout === 'VERT' ? Math.max(1, Math.floor(Number(r.w ?? 1))) : Math.max(2, Math.floor(Number(r.w ?? 2)));
      const hTiles = layout === 'HORIZ' ? Math.max(1, Math.floor(Number(r.h ?? 1))) : Math.max(2, Math.floor(Number(r.h ?? 2)));
      return {
        x: Number(r.x ?? 0),
        y: Number(r.y ?? 160),
        w: wTiles * RAIL_TILE_W,
        h: hTiles * RAIL_TILE_H,
      };
    },
    fields: [
      {
        path: 'layout',
        label: 'Track Layout',
        type: 'select',
        options: [
          { value: 'HORIZ', label: 'Horizontal Track' },
          { value: 'VERT', label: 'Vertical Elevator' },
          { value: 'RECT', label: 'Closed Rectangular Loop' },
        ],
        help: 'Rail path geometry for RAIL platforms and Spike Blocks.',
      },
      { path: 'x', label: 'Origin X', type: 'number', min: 0, max: 9600, step: 4, help: 'Top-left X coordinate of the rail track.' },
      { path: 'y', label: 'Origin Y', type: 'number', min: 24, max: 236, step: 4, help: 'Top-left Y coordinate of the rail track.' },
      { path: 'w', label: 'Width (16px Tiles)', type: 'slider', min: 1, max: 24, step: 1, help: 'Horizontal span in 16px rail segments.' },
      { path: 'h', label: 'Height (16px Tiles)', type: 'slider', min: 1, max: 16, step: 1, help: 'Vertical span in 16px rail segments.' },
      {
        path: 'end_cap',
        label: 'End Stoppers',
        type: 'select',
        options: [
          { value: 1, label: '1 - Reversing End Cap' },
          { value: 0, label: '0 - Open Drop-Off' },
        ],
        help: 'Whether riders bounce back at track ends or detach.',
      },
    ],
  },

  bouncepad_small: {
    kind: 'bouncepad_small',
    label: 'Green Bouncepad',
    shortLabel: 'Pad S',
    category: 'terrain',
    accentColor: '#52CC44',
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="11" rx="7" ry="3" fill="#52CC44" stroke="#1E6B18" stroke-width="1.6"/><path d="M9 14 L15 16 L9 18 L15 20" stroke="#7A8694" stroke-width="1.8"/><rect x="6" y="19.5" width="12" height="2.5" rx="1" fill="#5A3A22"/>'),
    createDefault: (x): BouncepadData => ({
      x: Math.max(0, Math.round(x)),
      launch_vy: -410,
      pad_type: 'GREEN',
    }),
    getBoundsPx: (item) => {
      const bp = (item as BouncepadData) || { x: 0, launch_vy: -410, pad_type: 'GREEN' };
      return { x: Number(bp.x ?? 0) + 8, y: FLOOR_Y - 18, w: 32, h: 18 };
    },
    fields: BOUNCEPAD_FIELDS,
  },

  bouncepad_medium: {
    kind: 'bouncepad_medium',
    label: 'Wood Bouncepad',
    shortLabel: 'Pad M',
    category: 'terrain',
    accentColor: '#FFD23F',
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="10" rx="7.5" ry="3.2" fill="#FFD23F" stroke="#8F5C00" stroke-width="1.6"/><path d="M9 13 L15 15.5 L9 18 L15 20" stroke="#7A8694" stroke-width="1.9"/><rect x="5.5" y="19.5" width="13" height="2.5" rx="1" fill="#5A3A22"/>'),
    createDefault: (x): BouncepadData => ({
      x: Math.max(0, Math.round(x)),
      launch_vy: -510,
      pad_type: 'WOOD',
    }),
    getBoundsPx: (item) => {
      const bp = (item as BouncepadData) || { x: 0, launch_vy: -510, pad_type: 'WOOD' };
      return { x: Number(bp.x ?? 0) + 8, y: FLOOR_Y - 18, w: 32, h: 18 };
    },
    fields: BOUNCEPAD_FIELDS,
  },

  bouncepad_high: {
    kind: 'bouncepad_high',
    label: 'Red Super Spring',
    shortLabel: 'Pad H',
    category: 'terrain',
    accentColor: '#EB3B48',
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="9" rx="8" ry="3.4" fill="#EB3B48" stroke="#7D141C" stroke-width="1.6"/><path d="M9 12.5 L15 15 L9 17.5 L15 20" stroke="#D09E48" stroke-width="2"/><rect x="5" y="19.5" width="14" height="2.5" rx="1" fill="#5A3A22"/>'),
    createDefault: (x): BouncepadData => ({
      x: Math.max(0, Math.round(x)),
      launch_vy: -620,
      pad_type: 'RED',
    }),
    getBoundsPx: (item) => {
      const bp = (item as BouncepadData) || { x: 0, launch_vy: -620, pad_type: 'RED' };
      return { x: Number(bp.x ?? 0) + 8, y: FLOOR_Y - 18, w: 32, h: 18 };
    },
    fields: BOUNCEPAD_FIELDS,
  },

  vine: {
    kind: 'vine',
    label: 'Climbable Vine',
    shortLabel: 'Vine',
    category: 'terrain',
    accentColor: '#48C94B',
    resizeMode: 'tile_count',
    iconSvg: svg('<path d="M12 3 Q14 8 11 12 Q9 16 12 21" stroke="#2D8C32" stroke-width="2.2"/><ellipse cx="15" cy="8" rx="3" ry="1.8" transform="rotate(-20 15 8)" fill="#5BE05E" stroke="#246B27" stroke-width="1.1"/><ellipse cx="9" cy="14" rx="3" ry="1.8" transform="rotate(20 9 14)" fill="#5BE05E" stroke="#246B27" stroke-width="1.1"/>'),
    createDefault: (x, y): ClimbableData => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 24, FLOOR_Y - 40),
      tile_count: 3,
    }),
    getBoundsPx: (item) => {
      const c = (item as ClimbableData) || { x: 0, y: 172, tile_count: 3 };
      const n = Math.max(1, Math.floor(Number(c.tile_count ?? 1)));
      return { x: Number(c.x ?? 0), y: Number(c.y ?? 172), w: VINE_W, h: (n - 1) * VINE_STEP + VINE_H };
    },
    fields: CLIMBABLE_FIELDS,
  },

  ladder: {
    kind: 'ladder',
    label: 'Cedar Ladder',
    shortLabel: 'Ladder',
    category: 'terrain',
    accentColor: '#B87642',
    resizeMode: 'tile_count',
    iconSvg: svg('<line x1="8" y1="3" x2="8" y2="21" stroke="#8B5128" stroke-width="2.2"/><line x1="16" y1="3" x2="16" y2="21" stroke="#8B5128" stroke-width="2.2"/><line x1="8" y1="7" x2="16" y2="7" stroke="#D99B60" stroke-width="2"/><line x1="8" y1="12" x2="16" y2="12" stroke="#D99B60" stroke-width="2"/><line x1="8" y1="17" x2="16" y2="17" stroke="#D99B60" stroke-width="2"/>'),
    createDefault: (x, y): ClimbableData => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 24, FLOOR_Y - 40),
      tile_count: 8,
    }),
    getBoundsPx: (item) => {
      const c = (item as ClimbableData) || { x: 0, y: 172, tile_count: 8 };
      const n = Math.max(1, Math.floor(Number(c.tile_count ?? 1)));
      return { x: Number(c.x ?? 0), y: Number(c.y ?? 172), w: LADDER_W, h: (n - 1) * LADDER_STEP + LADDER_H };
    },
    fields: CLIMBABLE_FIELDS,
  },

  rope: {
    kind: 'rope',
    label: 'Braided Rope',
    shortLabel: 'Rope',
    category: 'terrain',
    accentColor: '#D9AE6C',
    resizeMode: 'tile_count',
    iconSvg: svg('<path d="M12 3 L12 20" stroke="#C89B58" stroke-width="3"/><path d="M10.5 6 L13.5 8 M10.5 11 L13.5 13 M10.5 16 L13.5 18" stroke="#7A5222" stroke-width="1.3"/><circle cx="12" cy="20" r="2" fill="#B5833E" stroke="#6E4A1B" stroke-width="1.2"/>'),
    createDefault: (x, y): ClimbableData => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 24, FLOOR_Y - 40),
      tile_count: 3,
    }),
    getBoundsPx: (item) => {
      const c = (item as ClimbableData) || { x: 0, y: 172, tile_count: 3 };
      const n = Math.max(1, Math.floor(Number(c.tile_count ?? 1)));
      return { x: Number(c.x ?? 0), y: Number(c.y ?? 172), w: ROPE_W, h: (n - 1) * ROPE_STEP + ROPE_H };
    },
    fields: CLIMBABLE_FIELDS,
  },

  // ---------------- Enemies ----------------
  spider: {
    kind: 'spider',
    label: 'Teal Beetle',
    shortLabel: 'Spider',
    category: 'enemies',
    hotkey: '7',
    accentColor: '#25B6C9',
    hasPatrol: true,
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="13" rx="6" ry="4.5" fill="#25B6C9" stroke="#0E4D59" stroke-width="1.6"/><path d="M6 12 L3 9 M6 15 L3 17 M18 12 L21 9 M18 15 L21 17" stroke="#0E4D59" stroke-width="1.6"/><circle cx="10" cy="12" r="1.1" fill="#FFF"/><circle cx="14" cy="12" r="1.1" fill="#FFF"/>'),
    createDefault: (x): SpiderData => {
      const sx = Math.max(0, Math.round(x));
      return {
        x: sx,
        vx: 42,
        patrol_x0: Math.max(0, sx - 48),
        patrol_x1: sx + 112,
        frame_index: 0,
      };
    },
    getBoundsPx: (item, level) => {
      const s = (item as SpiderData) || { x: 0 };
      const sx = Number(s.x ?? 0);
      const groundY = resolveSpiderGroundY(sx, level);
      return { x: sx + 16, y: groundY - 22, w: 32, h: 22 };
    },
    fields: PATROL_FIELDS,
  },

  jumping_spider: {
    kind: 'jumping_spider',
    label: 'Hopper Beetle',
    shortLabel: 'Hopper',
    category: 'enemies',
    accentColor: '#FF7A22',
    hasPatrol: true,
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="14" rx="6" ry="4.5" fill="#3B5680" stroke="#1C2C47" stroke-width="1.6"/><polygon points="12,6 9.5,10.5 14.5,10.5" fill="#FF7A22" stroke="#8C3400" stroke-width="1.2"/><path d="M6 14 L3 11 M18 14 L21 11" stroke="#1C2C47" stroke-width="1.6"/>'),
    createDefault: (x): SpiderData => {
      const sx = Math.max(0, Math.round(x));
      return {
        x: sx,
        vx: 52,
        patrol_x0: Math.max(0, sx - 48),
        patrol_x1: sx + 112,
      };
    },
    getBoundsPx: (item, level) => {
      const s = (item as SpiderData) || { x: 0 };
      const sx = Number(s.x ?? 0);
      const groundY = resolveSpiderGroundY(sx, level);
      return { x: sx + 16, y: groundY - 22, w: 32, h: 22 };
    },
    fields: PATROL_FIELDS,
  },

  bird: {
    kind: 'bird',
    label: 'Meadow Bird',
    shortLabel: 'Bird',
    category: 'enemies',
    accentColor: '#F28C28',
    hasPatrol: true,
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="13" rx="5.5" ry="4.2" fill="#F28C28" stroke="#7A3A06" stroke-width="1.5"/><path d="M8 11 Q5 6 2.5 8.5 Q5 12 8 13" fill="#FFBD59" stroke="#7A3A06" stroke-width="1.2"/><polygon points="17.5,12 21,13 17.5,14.5" fill="#FFE047" stroke="#7A3A06" stroke-width="1.1"/>'),
    createDefault: (x, y): BirdData => {
      const bx = Math.max(0, Math.round(x));
      return {
        x: bx,
        base_y: clampNum(Math.round(y), 32, 190),
        vx: 44,
        patrol_x0: Math.max(0, bx - 96),
        patrol_x1: bx + 144,
        frame_index: 0,
      };
    },
    getBoundsPx: (item) => {
      const b = (item as BirdData) || { x: 0, base_y: 64 };
      return { x: Number(b.x ?? 0) + 14, y: Number(b.base_y ?? 64) - 2, w: 20, h: 18 };
    },
    fields: [
      { path: 'x', label: 'Start X', type: 'number', min: 0, max: 9600, step: 8, help: 'Initial horizontal X position.' },
      { path: 'base_y', label: 'Flight Altitude Y', type: 'slider', min: 28, max: 210, step: 2, help: 'Sine-wave center flight altitude Y.' },
      { path: 'vx', label: 'Speed VX', type: 'slider', min: -160, max: 160, step: 2, help: 'Horizontal airspeed and direction.' },
      { path: 'patrol_x0', label: 'Patrol Min X', type: 'number', min: 0, max: 9600, step: 8, help: 'Left turnaround coordinate.' },
      { path: 'patrol_x1', label: 'Patrol Max X', type: 'number', min: 0, max: 9600, step: 8, help: 'Right turnaround coordinate.' },
      { path: 'frame_index', label: 'Phase Offset', type: 'number', min: 0, max: 10, step: 1, help: 'Wingbeat phase offset.' },
    ],
  },

  faster_bird: {
    kind: 'faster_bird',
    label: 'Swift Hawk',
    shortLabel: 'Hawk',
    category: 'enemies',
    accentColor: '#D438A8',
    hasPatrol: true,
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="13" rx="5.8" ry="4" fill="#D438A8" stroke="#61124D" stroke-width="1.5"/><path d="M8 10.5 L2.5 6.5 L5.5 13 Z" fill="#FF8DF6" stroke="#61124D" stroke-width="1.2"/><polygon points="17.8,12 21.5,13 17.8,14.5" fill="#7AF2FF" stroke="#61124D" stroke-width="1.1"/>'),
    createDefault: (x, y): BirdData => {
      const bx = Math.max(0, Math.round(x));
      return {
        x: bx,
        base_y: clampNum(Math.round(y), 32, 190),
        vx: -68,
        patrol_x0: Math.max(0, bx - 96),
        patrol_x1: bx + 144,
        frame_index: 0,
      };
    },
    getBoundsPx: (item) => {
      const b = (item as BirdData) || { x: 0, base_y: 52 };
      return { x: Number(b.x ?? 0) + 14, y: Number(b.base_y ?? 52) - 2, w: 20, h: 18 };
    },
    fields: [
      { path: 'x', label: 'Start X', type: 'number', min: 0, max: 9600, step: 8, help: 'Initial horizontal X position.' },
      { path: 'base_y', label: 'Flight Altitude Y', type: 'slider', min: 28, max: 210, step: 2, help: 'Sine-wave center flight altitude Y.' },
      { path: 'vx', label: 'Speed VX', type: 'slider', min: -200, max: 200, step: 2, help: 'High-speed patrol velocity.' },
      { path: 'patrol_x0', label: 'Patrol Min X', type: 'number', min: 0, max: 9600, step: 8, help: 'Left turnaround coordinate.' },
      { path: 'patrol_x1', label: 'Patrol Max X', type: 'number', min: 0, max: 9600, step: 8, help: 'Right turnaround coordinate.' },
      { path: 'frame_index', label: 'Phase Offset', type: 'number', min: 0, max: 10, step: 1, help: 'Wingbeat phase offset.' },
    ],
  },

  fish: {
    kind: 'fish',
    label: 'Leaping Fish',
    shortLabel: 'Fish',
    category: 'enemies',
    accentColor: '#7A3CC9',
    hasPatrol: true,
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="13" cy="12" rx="6" ry="4.2" fill="#8B4CE0" stroke="#3E1878" stroke-width="1.5"/><polygon points="7,12 3,8.5 3,15.5" fill="#5EFBFF" stroke="#3E1878" stroke-width="1.3"/><circle cx="15.5" cy="11" r="1" fill="#FFF"/>'),
    createDefault: (x): FishData => {
      const fx = Math.max(0, Math.round(x));
      return {
        x: fx,
        vx: 38,
        patrol_x0: Math.max(0, fx - 12),
        patrol_x1: fx + 12,
      };
    },
    getBoundsPx: (item) => {
      const f = (item as FishData) || { x: 0 };
      const swimY = fishSwimY();
      return { x: Number(f.x ?? 0) - 12, y: swimY - 11, w: 24, h: Math.min(22, FISH_RENDER_H) };
    },
    fields: [
      { path: 'x', label: 'Gap Center X', type: 'number', min: 0, max: 9600, step: 4, help: 'X coordinate inside a 32px waterfall gap.' },
      { path: 'vx', label: 'Swim VX', type: 'slider', min: -100, max: 100, step: 2, help: 'Horizontal drift velocity inside gap bounds.' },
      { path: 'patrol_x0', label: 'Patrol Min X', type: 'number', min: 0, max: 9600, step: 2, help: 'Left water-gap drift limit.' },
      { path: 'patrol_x1', label: 'Patrol Max X', type: 'number', min: 0, max: 9600, step: 2, help: 'Right water-gap drift limit.' },
    ],
  },

  faster_fish: {
    kind: 'faster_fish',
    label: 'Jet Fish',
    shortLabel: 'JetFish',
    category: 'enemies',
    accentColor: '#2672E0',
    hasPatrol: true,
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="13" cy="12" rx="6.2" ry="4.2" fill="#2672E0" stroke="#0F3573" stroke-width="1.5"/><polygon points="7,12 2.5,8 4,12 2.5,16" fill="#5EFBFF" stroke="#0F3573" stroke-width="1.3"/><circle cx="15.8" cy="11" r="1" fill="#FFF"/>'),
    createDefault: (x): FishData => {
      const fx = Math.max(0, Math.round(x));
      return {
        x: fx,
        vx: 48,
        patrol_x0: Math.max(0, fx - 12),
        patrol_x1: fx + 12,
      };
    },
    getBoundsPx: (item) => {
      const f = (item as FishData) || { x: 0 };
      const swimY = fishSwimY();
      return { x: Number(f.x ?? 0) - 12, y: swimY - 11, w: 24, h: Math.min(22, FISH_RENDER_H) };
    },
    fields: [
      { path: 'x', label: 'Gap Center X', type: 'number', min: 0, max: 9600, step: 4, help: 'X coordinate inside a 32px waterfall gap.' },
      { path: 'vx', label: 'Swim VX', type: 'slider', min: -120, max: 120, step: 2, help: 'Horizontal drift velocity inside gap bounds.' },
      { path: 'patrol_x0', label: 'Patrol Min X', type: 'number', min: 0, max: 9600, step: 2, help: 'Left water-gap drift limit.' },
      { path: 'patrol_x1', label: 'Patrol Max X', type: 'number', min: 0, max: 9600, step: 2, help: 'Right water-gap drift limit.' },
    ],
  },

  // ---------------- Hazards ----------------
  axe_trap: {
    kind: 'axe_trap',
    label: 'Axe Pendulum',
    shortLabel: 'Axe',
    category: 'hazards',
    hotkey: '8',
    accentColor: '#C8A252',
    resizeMode: 'none',
    iconSvg: svg('<circle cx="12" cy="5" r="2.2" fill="#C99642" stroke="#5A3912" stroke-width="1.4"/><line x1="12" y1="7" x2="12" y2="17" stroke="#825132" stroke-width="2.2"/><path d="M6 15 Q12 20 18 15 L15 20 Q12 22 9 20 Z" fill="#CBD5E1" stroke="#475569" stroke-width="1.4"/>'),
    createDefault: (x, y): AxeTrapData => ({
      pillar_x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 32, FLOOR_Y - 48),
      mode: 'PENDULUM',
    }),
    getBoundsPx: (item) => {
      const a = (item as AxeTrapData) || { pillar_x: 0, y: 124, mode: 'PENDULUM' };
      const ay = axeTrapY(a);
      return { x: Number(a.pillar_x ?? 0), y: ay - 12, w: 48, h: 64 };
    },
    fields: [
      { path: 'pillar_x', label: 'Mount X', type: 'number', min: 0, max: 9600, step: 4, help: 'Anchor column left X (pivot sits at pillar_x + 24).' },
      { path: 'y', label: 'Pivot Y', type: 'number', min: 0, max: 220, step: 4, help: 'Pivot height Y (0 defaults to height-3 spire top = 124).' },
      {
        path: 'mode',
        label: 'Swing Mode',
        type: 'select',
        options: [
          { value: 'PENDULUM', label: 'PENDULUM - Rhythmic Arc' },
          { value: 'SPIN', label: 'SPIN - Full 360 Rotation' },
        ],
        help: 'Oscillating pendulum sweep vs continuous 360-degree spin.',
      },
    ],
  },

  circular_saw: {
    kind: 'circular_saw',
    label: 'Circular Saw',
    shortLabel: 'Saw',
    category: 'hazards',
    accentColor: '#94A3B8',
    hasPatrol: true,
    resizeMode: 'none',
    iconSvg: svg('<circle cx="12" cy="12" r="7" fill="#CBD5E1" stroke="#475569" stroke-width="1.6" stroke-dasharray="2.5 1.8"/><circle cx="12" cy="12" r="2.5" fill="#D09E48" stroke="#475569" stroke-width="1.2"/>'),
    createDefault: (x, y): CircularSawData => {
      const sx = Math.max(0, Math.round(x));
      return {
        x: sx,
        y: clampNum(Math.round(y), 32, FLOOR_Y - SAW_DISPLAY_H),
        patrol_x0: Math.max(0, sx - 48),
        patrol_x1: sx + 48,
        direction: 1,
      };
    },
    getBoundsPx: (item) => {
      const s = (item as CircularSawData) || { x: 0, y: 140 };
      const sy = circularSawY(s);
      return { x: Number(s.x ?? 0), y: sy, w: 32, h: SAW_DISPLAY_H };
    },
    fields: [
      { path: 'x', label: 'Start X', type: 'number', min: 0, max: 9600, step: 4, help: 'Initial horizontal saw coordinate.' },
      { path: 'y', label: 'Track Y', type: 'number', min: 0, max: 236, step: 4, help: 'Saw top Y (140 rides flush on height-2 terrace top=172).' },
      { path: 'patrol_x0', label: 'Track Min X', type: 'number', min: 0, max: 9600, step: 4, help: 'Left saw-bed rail stop.' },
      { path: 'patrol_x1', label: 'Track Max X', type: 'number', min: 0, max: 9600, step: 4, help: 'Right saw-bed rail stop.' },
      {
        path: 'direction',
        label: 'Initial Direction',
        type: 'select',
        options: [
          { value: 1, label: '+1 (Right)' },
          { value: -1, label: '-1 (Left)' },
        ],
        help: 'Initial saw travel direction.',
      },
    ],
  },

  spike_row: {
    kind: 'spike_row',
    label: 'Floor Spikes',
    shortLabel: 'Spikes',
    category: 'hazards',
    accentColor: '#64748B',
    resizeMode: 'tile_count',
    iconSvg: svg('<polygon points="3,18 6.5,8 10,18" fill="#CBD5E1" stroke="#334155" stroke-width="1.4"/><polygon points="8.5,18 12,8 15.5,18" fill="#CBD5E1" stroke="#334155" stroke-width="1.4"/><polygon points="14,18 17.5,8 21,18" fill="#CBD5E1" stroke="#334155" stroke-width="1.4"/><rect x="2.5" y="18" width="19" height="2.5" rx="1" fill="#64748B"/>'),
    createDefault: (x) => ({
      x: Math.max(0, Math.round(x)),
      y: FLOOR_Y - SPIKE_TILE_H,
      tile_count: 2,
    }),
    getBoundsPx: (item) => {
      const sr = (item as { x: number; y?: number; tile_count?: number }) || { x: 0, y: 236, tile_count: 2 };
      const tc = Math.max(1, Math.floor(Number(sr.tile_count ?? 1)));
      const ry = Number(sr.y ?? FLOOR_Y - SPIKE_TILE_H);
      return { x: Number(sr.x ?? 0), y: ry, w: tc * SPIKE_TILE_W, h: SPIKE_TILE_H };
    },
    fields: [
      { path: 'x', label: 'Left X', type: 'number', min: 0, max: 9600, step: 8, help: 'Left edge of spike strip.' },
      { path: 'y', label: 'Top Y', type: 'number', min: 48, max: 236, step: 4, help: 'Spike row Y (236 rests flush on FLOOR_Y=252).' },
      { path: 'tile_count', label: 'Spike Tiles', type: 'slider', min: 1, max: 12, step: 1, help: 'Number of 16px spike cones.' },
    ],
  },

  spike_platform: {
    kind: 'spike_platform',
    label: 'Overhead Spikes',
    shortLabel: 'SkySpikes',
    category: 'hazards',
    accentColor: '#475569',
    resizeMode: 'tile_count',
    iconSvg: svg('<line x1="6" y1="3" x2="6" y2="12" stroke="#475569" stroke-width="1.6"/><line x1="18" y1="3" x2="18" y2="12" stroke="#475569" stroke-width="1.6"/><polygon points="4,12 7.5,6 11,12" fill="#CBD5E1" stroke="#334155" stroke-width="1.3"/><polygon points="13,12 16.5,6 20,12" fill="#CBD5E1" stroke="#334155" stroke-width="1.3"/><rect x="3" y="12" width="18" height="4.5" rx="1" fill="#525D6C" stroke="#1E293B" stroke-width="1.3"/>'),
    createDefault: (x, y) => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 32, FLOOR_Y - 32),
      tile_count: 3,
    }),
    getBoundsPx: (item) => {
      const sp = (item as { x: number; y?: number; tile_count?: number }) || { x: 0, y: 84, tile_count: 3 };
      const tc = Math.max(2, Math.floor(Number(sp.tile_count ?? 3)));
      const sy = Number(sp.y ?? 84);
      return { x: Number(sp.x ?? 0), y: sy - 16, w: tc * SPIKE_TILE_W, h: 27 };
    },
    fields: [
      { path: 'x', label: 'Left X', type: 'number', min: 0, max: 9600, step: 8, help: 'Left edge of suspended girder.' },
      { path: 'y', label: 'Girder Y', type: 'number', min: 32, max: 220, step: 4, help: 'Overhead iron girder elevation Y.' },
      { path: 'tile_count', label: 'Width (Tiles)', type: 'slider', min: 2, max: 10, step: 1, help: 'Length in 16px girder segments.' },
    ],
  },

  spike_block: {
    kind: 'spike_block',
    label: 'Orbit Spike Block',
    shortLabel: 'SpikeCube',
    category: 'hazards',
    accentColor: '#7C3AED',
    resizeMode: 'none',
    iconSvg: svg('<rect x="7" y="7" width="10" height="10" rx="1.5" fill="#475569" stroke="#1E293B" stroke-width="1.6"/><polygon points="12,2.5 10,7 14,7" fill="#CBD5E1" stroke="#334155" stroke-width="1.1"/><polygon points="12,21.5 10,17 14,17" fill="#CBD5E1" stroke="#334155" stroke-width="1.1"/><polygon points="2.5,12 7,10 7,14" fill="#CBD5E1" stroke="#334155" stroke-width="1.1"/><polygon points="21.5,12 17,10 17,14" fill="#CBD5E1" stroke="#334155" stroke-width="1.1"/>'),
    createDefault: (_x, _y, level): SpikeBlockData => {
      const rails = level?.rails || [];
      return {
        rail_index: rails.length > 0 ? rails.length - 1 : 0,
        t_offset: 0,
        speed: 2.8,
      };
    },
    getBoundsPx: (item, level) => {
      const sb = (item as SpikeBlockData) || { rail_index: 0, t_offset: 0, speed: 2.8 };
      const rail = level?.rails?.[Math.floor(Number(sb.rail_index ?? 0))];
      const cpos = evalRailPositionPx(rail, Number(sb.t_offset ?? 0));
      return { x: cpos.x - 12, y: cpos.y - 12, w: 24, h: 24 };
    },
    fields: [
      { path: 'rail_index', label: 'Rail Index', type: 'number', min: 0, max: 32, step: 1, help: 'Target index in level.rails that this block rides.' },
      { path: 't_offset', label: 'Start Rail T', type: 'slider', min: 0, max: 32, step: 0.25, help: 'Initial position along the assigned rail.' },
      { path: 'speed', label: 'Orbit Speed', type: 'slider', min: 0.2, max: 8, step: 0.2, help: 'Travel speed along rail segments per second.' },
    ],
  },

  blue_flame: {
    kind: 'blue_flame',
    label: 'Cyan Geyser',
    shortLabel: 'CyanFire',
    category: 'hazards',
    accentColor: '#1AC8FF',
    resizeMode: 'none',
    iconSvg: svg('<path d="M12 3 C15 8 18 11 17 16 A5 5 0 0 1 7 16 C6 11.5 9.5 9 12 3 Z" fill="#1AC8FF" stroke="#086694" stroke-width="1.5"/><path d="M12 10 C13.5 13 14.5 15 14 17.5 A2 2 0 0 1 10 17.5 C9.5 15 10.5 13 12 10 Z" fill="#EAFFFF"/>'),
    createDefault: (x) => ({ x: Math.max(0, Math.round(x)) }),
    getBoundsPx: (item) => {
      const f = (item as { x: number }) || { x: 0 };
      return { x: Number(f.x ?? 0), y: FLOOR_Y - 36, w: FLOOR_GAP_W, h: 36 };
    },
    fields: [
      { path: 'x', label: 'Gap X', type: 'number', min: 0, max: 9600, step: 8, help: 'Must align to a floor_gap X so the geyser erupts cleanly from water.' },
    ],
  },

  fire_flame: {
    kind: 'fire_flame',
    label: 'Ember Geyser',
    shortLabel: 'Ember',
    category: 'hazards',
    accentColor: '#FF6B1A',
    resizeMode: 'none',
    iconSvg: svg('<path d="M12 3 C15 8 18 11 17 16 A5 5 0 0 1 7 16 C6 11.5 9.5 9 12 3 Z" fill="#FF6B1A" stroke="#992800" stroke-width="1.5"/><path d="M12 10 C13.5 13 14.5 15 14 17.5 A2 2 0 0 1 10 17.5 C9.5 15 10.5 13 12 10 Z" fill="#FFF4B8"/>'),
    createDefault: (x) => ({ x: Math.max(0, Math.round(x)) }),
    getBoundsPx: (item) => {
      const f = (item as { x: number }) || { x: 0 };
      return { x: Number(f.x ?? 0), y: FLOOR_Y - 36, w: FLOOR_GAP_W, h: 36 };
    },
    fields: [
      { path: 'x', label: 'Gap X', type: 'number', min: 0, max: 9600, step: 8, help: 'Must align to a floor_gap X so the ember geyser erupts from water.' },
    ],
  },

  // ---------------- Collectibles & Whimsy ----------------
  coin: {
    kind: 'coin',
    label: 'Gold Coin',
    shortLabel: 'Coin',
    category: 'collectibles',
    hotkey: '9',
    accentColor: '#FFDA46',
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="12" rx="6.5" ry="8" fill="#FFDA46" stroke="#9E6208" stroke-width="1.7"/><rect x="10.8" y="8" width="2.4" height="8" rx="1" fill="#FFF3B0"/>'),
    createDefault: (x, y): Point2D => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 16, FLOOR_Y - 16),
    }),
    getBoundsPx: (item) => {
      const c = (item as Point2D) || { x: 0, y: 160 };
      return { x: Number(c.x ?? 0), y: Number(c.y ?? 160), w: 16, h: 16 };
    },
    fields: XY_FIELDS,
  },

  star_yellow: {
    kind: 'star_yellow',
    label: 'Yellow Heal Star',
    shortLabel: 'Y-Star',
    category: 'collectibles',
    accentColor: '#FFD23F',
    resizeMode: 'none',
    iconSvg: svg('<polygon points="12,3.5 14.6,8.8 20.5,9.6 16.2,13.7 17.2,19.5 12,16.8 6.8,19.5 7.8,13.7 3.5,9.6 9.4,8.8" fill="#FFD23F" stroke="#9E6208" stroke-width="1.6"/>'),
    createDefault: (x, y): Point2D => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 16, FLOOR_Y - 24),
    }),
    getBoundsPx: (item) => {
      const s = (item as Point2D) || { x: 0, y: 120 };
      return { x: Number(s.x ?? 0), y: Number(s.y ?? 120), w: 16, h: 16 };
    },
    fields: XY_FIELDS,
  },

  star_green: {
    kind: 'star_green',
    label: 'Green Heal Star',
    shortLabel: 'G-Star',
    category: 'collectibles',
    accentColor: '#46DE6A',
    resizeMode: 'none',
    iconSvg: svg('<polygon points="12,3.5 14.6,8.8 20.5,9.6 16.2,13.7 17.2,19.5 12,16.8 6.8,19.5 7.8,13.7 3.5,9.6 9.4,8.8" fill="#46DE6A" stroke="#166E2E" stroke-width="1.6"/>'),
    createDefault: (x, y): Point2D => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 16, FLOOR_Y - 24),
    }),
    getBoundsPx: (item) => {
      const s = (item as Point2D) || { x: 0, y: 120 };
      return { x: Number(s.x ?? 0), y: Number(s.y ?? 120), w: 16, h: 16 };
    },
    fields: XY_FIELDS,
  },

  star_red: {
    kind: 'star_red',
    label: 'Red Power Star',
    shortLabel: 'R-Star',
    category: 'collectibles',
    accentColor: '#F24455',
    resizeMode: 'none',
    iconSvg: svg('<polygon points="12,3.5 14.6,8.8 20.5,9.6 16.2,13.7 17.2,19.5 12,16.8 6.8,19.5 7.8,13.7 3.5,9.6 9.4,8.8" fill="#F24455" stroke="#80121E" stroke-width="1.6"/>'),
    createDefault: (x, y): Point2D => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 16, FLOOR_Y - 24),
    }),
    getBoundsPx: (item) => {
      const s = (item as Point2D) || { x: 0, y: 120 };
      return { x: Number(s.x ?? 0), y: Number(s.y ?? 120), w: 16, h: 16 };
    },
    fields: XY_FIELDS,
  },

  wonder_coin: {
    kind: 'wonder_coin',
    label: 'Big Whimsy Coin',
    shortLabel: 'W-Coin',
    category: 'whimsy',
    hotkey: '0',
    accentColor: '#F062FF',
    resizeMode: 'none',
    iconSvg: svg('<circle cx="12" cy="12" r="8.5" fill="#FFE047" stroke="#A64BE0" stroke-width="2"/><polygon points="12,6.5 13.7,10.2 17.6,10.7 14.8,13.3 15.5,17.2 12,15.3 8.5,17.2 9.2,13.3 6.4,10.7 10.3,10.2" fill="#D946EF"/>'),
    createDefault: (x, y, level): WonderCoinData => ({
      id: nextSequentialId(level?.wonder_coins),
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 16, FLOOR_Y - 24),
    }),
    getBoundsPx: (item) => {
      const wc = (item as WonderCoinData) || { id: 1, x: 0, y: 120 };
      return { x: Number(wc.x ?? 0), y: Number(wc.y ?? 120), w: 24, h: 24 };
    },
    fields: [
      { path: 'id', label: 'Coin ID', type: 'id', min: 1, max: 99, step: 1, help: 'Unique collectible slot ID (typically 1..3).' },
      ...XY_FIELDS,
    ],
  },

  wonder_bud: {
    kind: 'wonder_bud',
    label: 'Whimsy Bud',
    shortLabel: 'Bud',
    category: 'whimsy',
    accentColor: '#F46EE0',
    resizeMode: 'none',
    iconSvg: svg('<line x1="12" y1="14" x2="12" y2="21" stroke="#36A644" stroke-width="2.2"/><circle cx="12" cy="9" r="3.2" fill="#FFF3A8" stroke="#A84BC2" stroke-width="1.4"/><circle cx="8" cy="11" r="2.6" fill="#F46EE0" stroke="#A84BC2" stroke-width="1.2"/><circle cx="16" cy="11" r="2.6" fill="#F46EE0" stroke="#A84BC2" stroke-width="1.2"/><circle cx="12" cy="6" r="2.4" fill="#F46EE0" stroke="#A84BC2" stroke-width="1.2"/>'),
    createDefault: (x, y): WonderBudData => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 64, FLOOR_Y - 20),
      reward: 'coins',
    }),
    getBoundsPx: (item) => {
      const wb = (item as WonderBudData) || { x: 0, y: 232, reward: 'coins' };
      return { x: Number(wb.x ?? 0), y: Number(wb.y ?? 232), w: 22, h: 22 };
    },
    fields: [
      { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 4, help: 'Horizontal X coordinate on solid ground.' },
      { path: 'y', label: 'Y Position', type: 'number', min: 48, max: 236, step: 4, help: 'Vertical coordinate (232 sits cleanly on FLOOR_Y).' },
      {
        path: 'reward',
        label: 'Bloom Reward',
        type: 'select',
        options: [
          { value: 'coins', label: 'Coins Fountain (Amber)' },
          { value: 'bounce', label: 'Spring Launch (Emerald)' },
          { value: 'sparkle', label: 'Whimsy Sparkle (Magenta)' },
        ],
        help: 'Color-coded bloom surprise triggered by touch or Ground-Pound.',
      },
    ],
  },

  wonder_flower: {
    kind: 'wonder_flower',
    label: 'Whimsy Flower',
    shortLabel: 'Flower',
    category: 'whimsy',
    accentColor: '#3EF0FF',
    singleton: true,
    resizeMode: 'none',
    iconSvg: svg('<circle cx="12" cy="12" r="3" fill="#FFE047"/><circle cx="12" cy="5.5" r="2.8" fill="#3EF0FF" stroke="#0880A8" stroke-width="1.2"/><circle cx="18" cy="10" r="2.8" fill="#F264FF" stroke="#0880A8" stroke-width="1.2"/><circle cx="15.8" cy="17" r="2.8" fill="#3EF0FF" stroke="#0880A8" stroke-width="1.2"/><circle cx="8.2" cy="17" r="2.8" fill="#F264FF" stroke="#0880A8" stroke-width="1.2"/><circle cx="6" cy="10" r="2.8" fill="#3EF0FF" stroke="#0880A8" stroke-width="1.2"/>'),
    createDefault: (x, y): Point2D => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 32, FLOOR_Y - 36),
    }),
    getBoundsPx: (item) => {
      const wf = (item as Point2D) || { x: 0, y: 216 };
      return { x: Number(wf.x ?? 0), y: Number(wf.y ?? 216), w: 26, h: 26 };
    },
    fields: XY_FIELDS,
  },

  wonder_seed: {
    kind: 'wonder_seed',
    label: 'Whimsy Seed',
    shortLabel: 'Seed',
    category: 'whimsy',
    accentColor: '#22E6D2',
    singleton: true,
    resizeMode: 'none',
    iconSvg: svg('<path d="M12 3 C17 8 18 14 12 21 C6 14 7 8 12 3 Z" fill="#22E6D2" stroke="#0C6E68" stroke-width="1.6"/><polygon points="12,9 14.5,12 12,15 9.5,12" fill="#FFD84A"/>'),
    createDefault: (x, y): Point2D => ({
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 24, FLOOR_Y - 24),
    }),
    getBoundsPx: (item) => {
      const ws = (item as Point2D) || { x: 0, y: 124 };
      return { x: Number(ws.x ?? 0), y: Number(ws.y ?? 124), w: 24, h: 24 };
    },
    fields: XY_FIELDS,
  },

  secret_stash: {
    kind: 'secret_stash',
    label: 'Secret Stash',
    shortLabel: 'Stash',
    category: 'whimsy',
    accentColor: '#FFE266',
    resizeMode: 'none',
    iconSvg: svg('<ellipse cx="12" cy="16" rx="7.5" ry="3.2" fill="none" stroke="#FFE266" stroke-width="2.2"/><path d="M12 14 L12 6 M9 9 L12 6 L15 9" stroke="#FFE266" stroke-width="1.8"/>'),
    createDefault: (x, y, level): SecretStashData => ({
      id: nextSequentialId(level?.secret_stashes),
      x: Math.max(0, Math.round(x)),
      y: clampNum(Math.round(y), 48, FLOOR_Y),
      reward_score: 500,
    }),
    getBoundsPx: (item) => {
      const ss = (item as SecretStashData) || { id: 1, x: 0, y: FLOOR_Y };
      return { x: Number(ss.x ?? 0) - 12, y: Number(ss.y ?? FLOOR_Y) - 16, w: 24, h: 20 };
    },
    fields: [
      { path: 'id', label: 'Stash ID', type: 'id', min: 1, max: 99, step: 1, help: 'Unique stash trigger ID.' },
      { path: 'x', label: 'X Position', type: 'number', min: 0, max: 9600, step: 4, help: 'Center X coordinate of Ground-Pound stash ring.' },
      { path: 'y', label: 'Surface Y', type: 'number', min: 48, max: 252, step: 4, help: 'Ground or terrace top Y coordinate.' },
      { path: 'reward_score', label: 'Bonus Score', type: 'number', min: 100, max: 5000, step: 100, help: 'Score burst granted when Ground-Pounded.' },
    ],
  },
};

export const ENTITY_KINDS: readonly EntityKind[] = Object.keys(ENTITY_CATALOG) as EntityKind[];

// ---------------------------------------------------------------------------
// 4. Cloning Helpers & Curated Starter Templates
// ---------------------------------------------------------------------------

export function cloneLevelData(level: LevelData): LevelData {
  return structuredClone(level);
}

export function cloneWorld1Phase(keyOrId: string): LevelData {
  return cloneLevelData(getWorld1Phase(keyOrId));
}

export function listWorld1Templates(): LevelData[] {
  return WORLD_1_PHASES.map((p) => cloneLevelData(p));
}

export interface StarterTemplate {
  id: string;
  name: string;
  tagline: string;
  lighting: LightingPreset;
  level: LevelData;
}

export const DEFAULT_NULL_PHYSICS: LevelPhysicsOverrides = {
  walk_max_speed: -1.0,
  run_max_speed: -1.0,
  walk_ground_accel: -1.0,
  run_ground_accel: -1.0,
  ground_friction: -1.0,
  ground_counter_accel: -1.0,
  air_accel_walk: -1.0,
  air_accel_run: -1.0,
  air_friction: -1.0,
  cam_lookahead_vx_factor: -1.0,
  cam_lookahead_max: -1.0,
};

export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: 'blank_meadow',
    name: 'Blank Meadow',
    tagline: 'Clean 6-screen sunlit canvas with Goal stairs and starter terrace.',
    lighting: 'sunny',
    level: {
      id: 'custom_blank_meadow',
      world: 1,
      phaseCode: 'C-1',
      difficulty: 1,
      defaultLighting: 'sunny',
      name: 'Blank Meadow',
      description: 'Clean sunlit starter meadow ready for rapid sketching.',
      par_time: 45,
      screen_count: 6,
      player_start_x: 64,
      player_start_y: 252,
      initial_hearts: 3,
      initial_lives: 3,
      score_per_life: 1000,
      coin_score: 100,
      floor_gaps: [0],
      physics: { ...DEFAULT_NULL_PHYSICS },
      rails: [],
      platforms: [
        { x: 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
        { x: 2144, tile_height: 1, tile_width: 1, surface: 'terrace' },
        { x: 2192, tile_height: 2, tile_width: 2, surface: 'terrace' },
        { x: 2288, tile_height: 1, tile_width: 1, surface: 'terrace' },
      ],
      coins: [
        { x: 168, y: 176 },
        { x: 204, y: 162 },
        { x: 240, y: 176 },
      ],
      star_yellows: [{ x: 1100, y: 204 }],
      star_greens: [],
      star_reds: [],
      last_star: { x: 2228, y: 130 },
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
      checkpoints: [{ x: 1020, y: 252 }],
      wonder_coins: [
        { id: 1, x: 204, y: 120 },
        { id: 2, x: 1200, y: 160 },
        { id: 3, x: 1960, y: 160 },
      ],
      wonder_buds: [{ x: 340, y: 232, reward: 'coins' }],
      wonder_flower: { x: 1420, y: 216 },
      wonder_seed: { x: 1820, y: 216 },
      secret_stashes: [],
    },
  },
  {
    id: 'speedrun_sprint',
    name: 'Speedrun Sprint',
    tagline: '7-screen golden-hour momentum track tuned for Turbo Speedrun flow.',
    lighting: 'golden_hour',
    level: {
      id: 'custom_speedrun_sprint',
      world: 1,
      phaseCode: 'C-2',
      difficulty: 3,
      defaultLighting: 'golden_hour',
      name: 'Speedrun Sprint',
      description: 'High-speed spring relays, river leaps, and wide golden-hour sightlines.',
      par_time: 40,
      screen_count: 7,
      player_start_x: 64,
      player_start_y: 252,
      initial_hearts: 3,
      initial_lives: 3,
      score_per_life: 1000,
      coin_score: 100,
      floor_gaps: [0, 480, 1280, 2080],
      physics: { ...PHYSICS_PRESETS[3].values },
      rails: [],
      platforms: [
        { x: 160, tile_height: 1, tile_width: 3, surface: 'terrace' },
        { x: 640, tile_height: 2, tile_width: 3, surface: 'terrace' },
        { x: 1440, tile_height: 2, tile_width: 3, surface: 'terrace' },
        { x: 2240, tile_height: 1, tile_width: 2, surface: 'terrace' },
        { x: 2336, tile_height: 2, tile_width: 2, surface: 'terrace' },
        { x: 2432, tile_height: 1, tile_width: 1, surface: 'terrace' },
      ],
      coins: [
        { x: 184, y: 176 },
        { x: 220, y: 162 },
        { x: 256, y: 176 },
        { x: 672, y: 132 },
        { x: 708, y: 132 },
        { x: 744, y: 132 },
        { x: 1472, y: 132 },
        { x: 1508, y: 132 },
        { x: 1544, y: 132 },
      ],
      star_yellows: [{ x: 1032, y: 136 }],
      star_greens: [],
      star_reds: [],
      last_star: { x: 2660, y: 204 },
      spiders: [{ x: 180, vx: 44, patrol_x0: 164, patrol_x1: 292, frame_index: 0 }],
      jumping_spiders: [],
      birds: [{ x: 960, base_y: 66, vx: -52, patrol_x0: 760, patrol_x1: 1440, frame_index: 0 }],
      faster_birds: [],
      fish: [{ x: 496, vx: 40, patrol_x0: 484, patrol_x1: 508 }],
      faster_fish: [{ x: 1296, vx: -48, patrol_x0: 1284, patrol_x1: 1308 }],
      axe_traps: [],
      circular_saws: [],
      spike_rows: [],
      spike_platforms: [],
      spike_blocks: [],
      blue_flames: [],
      fire_flames: [],
      float_platforms: [
        { mode: 'STATIC', x: 1000, y: 172, tile_count: 4, rail_index: 0, t_offset: 0, speed: 0 },
      ],
      bridges: [],
      bouncepads_small: [{ x: 356, launch_vy: -410, pad_type: 'GREEN' }],
      bouncepads_medium: [
        { x: 568, launch_vy: -510, pad_type: 'WOOD' },
        { x: 1368, launch_vy: -510, pad_type: 'WOOD' },
      ],
      bouncepads_high: [],
      vines: [],
      ladders: [],
      ropes: [],
      checkpoints: [{ x: 1200, y: 252 }],
      wonder_coins: [
        { id: 1, x: 590, y: 92 },
        { id: 2, x: 1390, y: 92 },
        { id: 3, x: 2376, y: 112 },
      ],
      wonder_buds: [{ x: 860, y: 232, reward: 'coins' }],
      wonder_flower: { x: 1720, y: 216 },
      wonder_seed: { x: 2160, y: 216 },
      secret_stashes: [],
    },
  },
  {
    id: 'whimsy_canyon',
    name: 'Whimsy Canyon',
    tagline: '6-screen twilight canyon anchored by 4 surging Whimsy Wave platforms.',
    lighting: 'twilight_dusk',
    level: {
      id: 'custom_whimsy_canyon',
      world: 1,
      phaseCode: 'C-3',
      difficulty: 3,
      defaultLighting: 'twilight_dusk',
      name: 'Whimsy Canyon',
      description: 'Surging musical wave platforms, cyan geyser gorge, and twilight shrine.',
      par_time: 50,
      screen_count: 6,
      player_start_x: 64,
      player_start_y: 252,
      initial_hearts: 3,
      initial_lives: 3,
      score_per_life: 1000,
      coin_score: 100,
      floor_gaps: [0, 560, 1040, 1520],
      physics: { ...DEFAULT_NULL_PHYSICS },
      rails: [],
      platforms: [
        { x: 160, tile_height: 1, tile_width: 2, surface: 'terrace' },
        { x: 1620, tile_height: 1, tile_width: 1, surface: 'terrace' },
        { x: 1668, tile_height: 2, tile_width: 2, surface: 'terrace' },
        { x: 2160, tile_height: 1, tile_width: 1, surface: 'terrace' },
        { x: 2208, tile_height: 2, tile_width: 2, surface: 'terrace' },
        { x: 2304, tile_height: 1, tile_width: 1, surface: 'terrace' },
      ],
      coins: [
        { x: 660, y: 142 },
        { x: 720, y: 120 },
        { x: 840, y: 120 },
        { x: 960, y: 116 },
        { x: 1220, y: 124 },
      ],
      star_yellows: [{ x: 1460, y: 204 }],
      star_greens: [],
      star_reds: [],
      last_star: { x: 2248, y: 130 },
      spiders: [],
      jumping_spiders: [],
      birds: [{ x: 880, base_y: 62, vx: -48, patrol_x0: 620, patrol_x1: 1480, frame_index: 0 }],
      faster_birds: [],
      fish: [{ x: 576, vx: 38, patrol_x0: 564, patrol_x1: 588 }],
      faster_fish: [{ x: 1536, vx: -48, patrol_x0: 1524, patrol_x1: 1548 }],
      axe_traps: [],
      circular_saws: [],
      spike_rows: [],
      spike_platforms: [],
      spike_blocks: [],
      blue_flames: [{ x: 1040 }],
      fire_flames: [],
      float_platforms: [
        { mode: 'WONDER_WAVE', x: 640, y: 184, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.1 },
        { mode: 'WONDER_WAVE', x: 820, y: 168, tile_count: 4, rail_index: 0, t_offset: 1.2, speed: 2.1 },
        { mode: 'WONDER_WAVE', x: 1000, y: 160, tile_count: 4, rail_index: 0, t_offset: 2.4, speed: 2.1 },
        { mode: 'WONDER_WAVE', x: 1200, y: 168, tile_count: 4, rail_index: 0, t_offset: 3.6, speed: 2.1 },
      ],
      bridges: [],
      bouncepads_small: [],
      bouncepads_medium: [],
      bouncepads_high: [],
      vines: [],
      ladders: [],
      ropes: [],
      checkpoints: [{ x: 1380, y: 252 }],
      wonder_coins: [
        { id: 1, x: 660, y: 82 },
        { id: 2, x: 1020, y: 74 },
        { id: 3, x: 1690, y: 96 },
      ],
      wonder_buds: [
        { x: 320, y: 232, reward: 'sparkle' },
        { x: 760, y: 232, reward: 'bounce' },
      ],
      wonder_flower: { x: 440, y: 216 },
      wonder_seed: { x: 1712, y: 124 },
      secret_stashes: [],
    },
  },
  {
    id: 'gauntlet_sandbox',
    name: 'Gauntlet Sandbox',
    tagline: '6-screen alpenglow showcase with bridge, saws, orbiting rail & spire axe.',
    lighting: 'alpenglow_sunset',
    level: {
      id: 'custom_gauntlet_sandbox',
      world: 1,
      phaseCode: 'C-4',
      difficulty: 4,
      defaultLighting: 'alpenglow_sunset',
      name: 'Gauntlet Sandbox',
      description: 'Compact mechanical playground combining bridges, circular saws, rails, and pendulum spires.',
      par_time: 62,
      screen_count: 6,
      player_start_x: 64,
      player_start_y: 252,
      initial_hearts: 3,
      initial_lives: 3,
      score_per_life: 1000,
      coin_score: 100,
      floor_gaps: [0, 384, 960, 1488],
      physics: { ...DEFAULT_NULL_PHYSICS },
      rails: [
        { layout: 'HORIZ', x: 1008, y: 176, w: 10, h: 1, end_cap: 1 },
        { layout: 'RECT', x: 1560, y: 76, w: 6, h: 4, end_cap: 1 },
      ],
      platforms: [
        { x: 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
        { x: 468, tile_height: 2, tile_width: 1, surface: 'pillar' },
        { x: 592, tile_height: 2, tile_width: 1, surface: 'pillar' },
        { x: 784, tile_height: 2, tile_width: 3, surface: 'terrace' },
        { x: 1368, tile_height: 2, tile_width: 1, surface: 'pillar' },
        { x: 1464, tile_height: 3, tile_width: 1, surface: 'terrace' },
        { x: 2160, tile_height: 1, tile_width: 1, surface: 'terrace' },
        { x: 2208, tile_height: 2, tile_width: 2, surface: 'terrace' },
        { x: 2304, tile_height: 1, tile_width: 1, surface: 'terrace' },
      ],
      coins: [
        { x: 176, y: 174 },
        { x: 212, y: 158 },
        { x: 248, y: 174 },
        { x: 538, y: 142 },
        { x: 566, y: 142 },
        { x: 820, y: 112 },
        { x: 856, y: 96 },
        { x: 892, y: 112 },
      ],
      star_yellows: [{ x: 1220, y: 204 }],
      star_greens: [],
      star_reds: [],
      last_star: { x: 2248, y: 130 },
      spiders: [{ x: 188, vx: 40, patrol_x0: 148, patrol_x1: 282, frame_index: 0 }],
      jumping_spiders: [{ x: 514, vx: 48, patrol_x0: 506, patrol_x1: 626 }],
      birds: [{ x: 720, base_y: 62, vx: 46, patrol_x0: 420, patrol_x1: 1200, frame_index: 0 }],
      faster_birds: [{ x: 1860, base_y: 52, vx: -68, patrol_x0: 1540, patrol_x1: 2220, frame_index: 1 }],
      fish: [{ x: 400, vx: 38, patrol_x0: 388, patrol_x1: 412 }],
      faster_fish: [{ x: 1504, vx: 46, patrol_x0: 1492, patrol_x1: 1516 }],
      axe_traps: [{ pillar_x: 1432, y: 124, mode: 'PENDULUM' }],
      circular_saws: [{ x: 840, y: 140, patrol_x0: 804, patrol_x1: 876, direction: 1 }],
      spike_rows: [],
      spike_platforms: [],
      spike_blocks: [{ rail_index: 1, t_offset: 0, speed: 2.8 }],
      blue_flames: [{ x: 960 }],
      fire_flames: [],
      float_platforms: [
        { mode: 'RAIL', x: 1024, y: 168, tile_count: 3, rail_index: 0, t_offset: 0.8, speed: 2.5 },
      ],
      bridges: [{ x: 516, y: 172, brick_count: 5 }],
      bouncepads_small: [{ x: 334, launch_vy: -410, pad_type: 'GREEN' }],
      bouncepads_medium: [{ x: 1300, launch_vy: -510, pad_type: 'WOOD' }],
      bouncepads_high: [],
      vines: [
        { x: 476, y: 172, tile_count: 3 },
        { x: 1376, y: 172, tile_count: 3 },
      ],
      ladders: [{ x: 756, y: 172, tile_count: 8 }],
      ropes: [{ x: 600, y: 172, tile_count: 3 }],
      checkpoints: [{ x: 1260, y: 252 }],
      wonder_coins: [
        { id: 1, x: 432, y: 126 },
        { id: 2, x: 1596, y: 98 },
        { id: 3, x: 2040, y: 160 },
      ],
      wonder_buds: [{ x: 688, y: 232, reward: 'coins' }],
      wonder_flower: { x: 1740, y: 216 },
      wonder_seed: { x: 1960, y: 216 },
      secret_stashes: [],
    },
  },
  {
    id: 'sunpetal_skyway',
    name: 'Sunpetal Skyway',
    tagline: '6-screen Golden Hour skyway from meadow terraces & twin-pier bridge to Whimsy surge & spire climb.',
    lighting: 'golden_hour',
    level: {
      id: 'custom_sunpetal_skyway',
      world: 1,
      phaseCode: 'S-1',
      difficulty: 3,
      defaultLighting: 'golden_hour',
      name: 'Sunpetal Skyway',
      description:
        'Showcase course S-1: Golden Hour Kishotenketsu journey across meadow terraces, twin-pier suspension bridge, moving skyway rail & patrolling foes, Whimsy Flower wave surge, and a Red Spring spire climb to the Goal Star.',
      par_time: 52,
      screen_count: 6,
      player_start_x: 64,
      player_start_y: 252,
      initial_hearts: 3,
      initial_lives: 3,
      score_per_life: 1000,
      coin_score: 100,
      floor_gaps: [0, 416, 928, 1520],
      physics: { ...DEFAULT_NULL_PHYSICS },
      rails: [
        { layout: 'HORIZ', x: 904, y: 176, w: 12, h: 1, end_cap: 1 },
        { layout: 'RECT', x: 1940, y: 80, w: 5, h: 4, end_cap: 1 },
      ],
      platforms: [
        // Act 1 (Setup): welcoming meadow terrace
        { x: 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
        // Act 2 (Twist): twin recessed piers + bridge + mid-course checkpoint terrace
        { x: 528, tile_height: 2, tile_width: 1, surface: 'pillar' },
        { x: 672, tile_height: 2, tile_width: 1, surface: 'pillar' },
        { x: 752, tile_height: 1, tile_width: 2, surface: 'terrace' },
        // Act 3 (Development): elevated saw terrace + Whimsy sanctuary terrace
        { x: 1120, tile_height: 2, tile_width: 3, surface: 'terrace' },
        { x: 1712, tile_height: 1, tile_width: 3, surface: 'terrace' },
        // Act 4 (Finale): 3-tile skyway spire + stepped Goal Star stairs
        { x: 2048, tile_height: 3, tile_width: 1, surface: 'terrace' },
        { x: 2176, tile_height: 1, tile_width: 1, surface: 'terrace' },
        { x: 2224, tile_height: 2, tile_width: 2, surface: 'terrace' },
        { x: 2320, tile_height: 1, tile_width: 1, surface: 'terrace' },
      ],
      coins: [
        // Act 1 starter arc & bounce guide
        { x: 112, y: 204 },
        { x: 168, y: 174 },
        { x: 208, y: 158 },
        { x: 248, y: 174 },
        { x: 360, y: 132 },
        // Act 2 bridge & moving rail guide
        { x: 596, y: 138 },
        { x: 620, y: 124 },
        { x: 644, y: 138 },
        { x: 932, y: 124 },
        { x: 984, y: 120 },
        { x: 1036, y: 124 },
        // Act 3 saw hop & Whimsy wave crescendo
        { x: 1152, y: 114 },
        { x: 1188, y: 94 },
        { x: 1224, y: 114 },
        { x: 1336, y: 132 },
        { x: 1472, y: 134 },
        { x: 1540, y: 112 },
        { x: 1608, y: 120 },
        // Act 4 finale ascent
        { x: 2132, y: 112 },
        { x: 2188, y: 184 },
        { x: 2236, y: 136 },
      ],
      star_yellows: [{ x: 1744, y: 184 }],
      star_greens: [],
      star_reds: [],
      last_star: { x: 2276, y: 120 },
      spiders: [
        { x: 192, vx: 38, patrol_x0: 148, patrol_x1: 280, frame_index: 0 },
        { x: 1808, vx: -36, patrol_x0: 1720, patrol_x1: 1848, frame_index: 1 },
      ],
      jumping_spiders: [{ x: 596, vx: 46, patrol_x0: 576, patrol_x1: 672 }],
      birds: [{ x: 820, base_y: 62, vx: -44, patrol_x0: 480, patrol_x1: 1160, frame_index: 0 }],
      faster_birds: [{ x: 2040, base_y: 48, vx: -64, patrol_x0: 1580, patrol_x1: 2320, frame_index: 1 }],
      fish: [{ x: 432, vx: 38, patrol_x0: 420, patrol_x1: 444 }],
      faster_fish: [{ x: 1536, vx: 46, patrol_x0: 1524, patrol_x1: 1548 }],
      axe_traps: [],
      circular_saws: [{ x: 1184, y: 140, patrol_x0: 1140, patrol_x1: 1236, direction: 1 }],
      spike_rows: [],
      spike_platforms: [],
      spike_blocks: [{ rail_index: 1, t_offset: 0, speed: 2.6 }],
      blue_flames: [{ x: 928 }],
      fire_flames: [],
      float_platforms: [
        { mode: 'STATIC', x: 452, y: 172, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
        { mode: 'RAIL', x: 920, y: 168, tile_count: 3, rail_index: 0, t_offset: 1.0, speed: 2.5 },
        { mode: 'CRUMBLE', x: 1320, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
        { mode: 'WONDER_WAVE', x: 1448, y: 176, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.1 },
        { mode: 'WONDER_WAVE', x: 1584, y: 164, tile_count: 4, rail_index: 0, t_offset: 1.4, speed: 2.1 },
        { mode: 'CRUMBLE', x: 2116, y: 152, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
      ],
      bridges: [{ x: 576, y: 172, brick_count: 6 }],
      bouncepads_small: [{ x: 344, launch_vy: -410, pad_type: 'GREEN' }],
      bouncepads_medium: [{ x: 1404, launch_vy: -510, pad_type: 'WOOD' }],
      bouncepads_high: [{ x: 1948, launch_vy: -620, pad_type: 'RED' }],
      vines: [
        { x: 536, y: 172, tile_count: 3 },
        { x: 2028, y: 124, tile_count: 6 },
      ],
      ladders: [{ x: 1096, y: 172, tile_count: 8 }],
      ropes: [{ x: 680, y: 172, tile_count: 3 }],
      checkpoints: [
        { x: 796, y: 220 },
        { x: 1784, y: 220 },
      ],
      wonder_coins: [
        { id: 1, x: 464, y: 120 },
        { id: 2, x: 1536, y: 66 },
        { id: 3, x: 1968, y: 100 },
      ],
      wonder_buds: [
        { x: 308, y: 232, reward: 'coins' },
        { x: 874, y: 232, reward: 'bounce' },
        { x: 1356, y: 232, reward: 'sparkle' },
        { x: 1896, y: 232, reward: 'bounce' },
      ],
      wonder_flower: { x: 1280, y: 216 },
      wonder_seed: { x: 2060, y: 92 },
      secret_stashes: [],
    },
  },
];

// ---------------------------------------------------------------------------
// 5. Stampable Architectural Prefabs (6 Cohesive Multi-Entity Kits)
// ---------------------------------------------------------------------------

export interface PrefabFloatPlatformSpec extends Omit<FloatPlatformData, 'rail_index'> {
  localRailIndex?: number;
  rail_index?: number;
}

export interface PrefabSpikeBlockSpec extends Omit<SpikeBlockData, 'rail_index'> {
  localRailIndex: number;
}

export interface ArchitecturalPrefab {
  id: string;
  name: string;
  description: string;
  widthPx: number;
  accentColor: string;
  floor_gaps?: number[];
  rails?: RailData[];
  platforms?: PlatformData[];
  bridges?: BridgeData[];
  float_platforms?: PrefabFloatPlatformSpec[];
  vines?: ClimbableData[];
  ladders?: ClimbableData[];
  ropes?: ClimbableData[];
  circular_saws?: CircularSawData[];
  axe_traps?: AxeTrapData[];
  spike_platforms?: Array<{ x: number; y: number; tile_count?: number }>;
  spike_blocks?: PrefabSpikeBlockSpec[];
  spike_rows?: Array<{ x: number; y: number; tile_count?: number }>;
  bouncepads_small?: BouncepadData[];
  bouncepads_medium?: BouncepadData[];
  bouncepads_high?: BouncepadData[];
  blue_flames?: Array<{ x: number }>;
  fire_flames?: Array<{ x: number }>;
  coins?: Point2D[];
  star_yellows?: Point2D[];
  wonder_coins?: Array<{ x: number; y: number }>;
  wonder_buds?: WonderBudData[];
  wonder_flower?: Point2D;
}

export const ARCHITECTURAL_PREFABS: readonly ArchitecturalPrefab[] = [
  {
    id: 'twin_pier_bridge',
    name: 'Twin-Pier Suspension Bridge',
    description: 'Recessed twin piers with cedar suspension bridge, vine/rope climbs, and coin arc.',
    widthPx: 192,
    accentColor: '#C2814B',
    platforms: [
      { x: 0, tile_height: 2, tile_width: 1, surface: 'pillar' },
      { x: 144, tile_height: 2, tile_width: 1, surface: 'pillar' },
    ],
    bridges: [{ x: 48, y: 172, brick_count: 6 }],
    vines: [{ x: 8, y: 172, tile_count: 3 }],
    ropes: [{ x: 152, y: 172, tile_count: 3 }],
    coins: [
      { x: 64, y: 142 },
      { x: 88, y: 128 },
      { x: 112, y: 142 },
    ],
  },
  {
    id: 'whimsy_wave_canyon',
    name: 'Whimsy Wave Canyon',
    description: 'Waterfall chasm spanned by 3 rhythmic WONDER_WAVE islands, Whimsy Flower, and rainbow coins.',
    widthPx: 384,
    accentColor: '#3EF0FF',
    floor_gaps: [160],
    wonder_flower: { x: 24, y: 216 },
    float_platforms: [
      { mode: 'WONDER_WAVE', x: 96, y: 184, tile_count: 4, t_offset: 0.0, speed: 2.1 },
      { mode: 'WONDER_WAVE', x: 200, y: 166, tile_count: 4, t_offset: 1.25, speed: 2.1 },
      { mode: 'WONDER_WAVE', x: 304, y: 160, tile_count: 4, t_offset: 2.5, speed: 2.1 },
    ],
    coins: [
      { x: 112, y: 136 },
      { x: 168, y: 116 },
      { x: 224, y: 108 },
      { x: 280, y: 114 },
      { x: 336, y: 120 },
    ],
    wonder_coins: [{ x: 216, y: 58 }],
    wonder_buds: [{ x: 68, y: 232, reward: 'bounce' }],
  },
  {
    id: 'timber_mill_saw_terrace',
    name: 'Timber Mill Saw Terrace',
    description: 'Elevated saw terrace with cedar approach ladder, patrolling saw blade, and hop coin arc.',
    widthPx: 192,
    accentColor: '#94A3B8',
    platforms: [{ x: 48, tile_height: 2, tile_width: 3, surface: 'terrace' }],
    ladders: [{ x: 20, y: 172, tile_count: 8 }],
    circular_saws: [{ x: 96, y: 140, patrol_x0: 64, patrol_x1: 152, direction: 1 }],
    coins: [
      { x: 80, y: 116 },
      { x: 112, y: 96 },
      { x: 144, y: 116 },
    ],
  },
  {
    id: 'pendulum_grand_spire',
    name: 'Pendulum Grand Spire',
    description: 'Approach pillar + pendulum axe + 3-tile Grand Spire + orbiting Spike Block steel loop.',
    widthPx: 272,
    accentColor: '#C8A252',
    rails: [{ layout: 'RECT', x: 176, y: 76, w: 6, h: 4, end_cap: 1 }],
    platforms: [
      { x: 0, tile_height: 2, tile_width: 1, surface: 'pillar' },
      { x: 96, tile_height: 3, tile_width: 1, surface: 'terrace' },
    ],
    vines: [{ x: 8, y: 172, tile_count: 3 }],
    axe_traps: [{ pillar_x: 64, y: 124, mode: 'PENDULUM' }],
    spike_blocks: [{ localRailIndex: 0, t_offset: 0, speed: 2.8 }],
    float_platforms: [
      { mode: 'CRUMBLE', x: 172, y: 164, tile_count: 3, t_offset: 0, speed: 0 },
    ],
    wonder_coins: [{ x: 212, y: 98 }],
  },
  {
    id: 'skyforge_ember_elevator',
    name: 'Skyforge Ember Elevator',
    description: 'Ember geyser gorge beside a vertical rail lift rising onto a spiked Skyforge terrace.',
    widthPx: 264,
    accentColor: '#FF6B1A',
    floor_gaps: [0],
    fire_flames: [{ x: 0 }],
    rails: [{ layout: 'VERT', x: 56, y: 124, w: 1, h: 7, end_cap: 1 }],
    float_platforms: [
      { mode: 'RAIL', x: 40, y: 192, tile_count: 3, localRailIndex: 0, t_offset: 3.0, speed: 2.3 },
    ],
    platforms: [{ x: 116, tile_height: 2, tile_width: 3, surface: 'terrace' }],
    ladders: [{ x: 90, y: 172, tile_count: 8 }],
    spike_platforms: [{ x: 164, y: 84, tile_count: 3 }],
    coins: [
      { x: 56, y: 136 },
      { x: 136, y: 136 },
      { x: 224, y: 136 },
    ],
  },
  {
    id: 'stepped_meadow_staircase',
    name: 'Stepped Meadow Staircase',
    description: 'Clean two-tier clay terrace climb crowned by a Heal Star and guiding coin arc.',
    widthPx: 192,
    accentColor: '#58C446',
    platforms: [
      { x: 0, tile_height: 1, tile_width: 2, surface: 'terrace' },
      { x: 96, tile_height: 2, tile_width: 2, surface: 'terrace' },
    ],
    coins: [
      { x: 24, y: 184 },
      { x: 64, y: 158 },
      { x: 112, y: 134 },
    ],
    star_yellows: [{ x: 148, y: 130 }],
  },
];
