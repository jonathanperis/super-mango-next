/**
 * Core domain types for Super Mango Whimsy — Sunpetal Meadow 3D Diorama.
 */

export type LightingPreset =
  | 'sunny'
  | 'misty_dawn'
  | 'golden_hour'
  | 'twilight_dusk'
  | 'alpenglow_sunset';

export type LightingSelection = LightingPreset | 'auto';

export type QualityTier = 'ultra' | 'high' | 'balanced';

export interface RailData {
  layout: 'RECT' | 'HORIZ' | 'VERT';
  x: number;
  y: number;
  w: number;
  h: number;
  end_cap?: number;
}

export interface PlatformData {
  x: number;
  tile_height: number;
  tile_width: number;
  surface?: 'terrace' | 'pillar';
}

export interface Point2D {
  x: number;
  y: number;
}

export interface WonderCoinData {
  x: number;
  y: number;
  id: number;
}

export interface WonderBudData {
  x: number;
  y: number;
  reward: 'coins' | 'bounce' | 'sparkle';
}

export interface SecretStashData {
  id: number;
  x: number;
  y: number;
  reward_score?: number;
}

export interface SpiderData {
  x: number;
  vx: number;
  patrol_x0: number;
  patrol_x1: number;
  frame_index?: number;
}

export interface BirdData {
  x: number;
  base_y: number;
  vx: number;
  patrol_x0: number;
  patrol_x1: number;
  frame_index?: number;
}

export interface FishData {
  x: number;
  vx: number;
  patrol_x0: number;
  patrol_x1: number;
}

export interface AxeTrapData {
  pillar_x: number;
  y: number;
  mode: 'PENDULUM' | 'SPIN';
}

export interface CircularSawData {
  x: number;
  y: number;
  patrol_x0: number;
  patrol_x1: number;
  direction: number;
}

export interface SpikeBlockData {
  rail_index: number;
  t_offset: number;
  speed: number;
}

export interface FloatPlatformData {
  mode: 'STATIC' | 'CRUMBLE' | 'RAIL' | 'WONDER_WAVE';
  x: number;
  y: number;
  tile_count: number;
  rail_index: number;
  t_offset: number;
  speed: number;
}

export interface BridgeData {
  x: number;
  y: number;
  brick_count: number;
}

export interface BouncepadData {
  x: number;
  launch_vy: number;
  pad_type: 'GREEN' | 'WOOD' | 'RED';
}

export interface ClimbableData {
  x: number;
  y: number;
  tile_count: number;
}

export interface LevelPhysicsOverrides {
  walk_max_speed?: number;
  run_max_speed?: number;
  walk_ground_accel?: number;
  run_ground_accel?: number;
  ground_friction?: number;
  ground_counter_accel?: number;
  air_accel_walk?: number;
  air_accel_run?: number;
  air_friction?: number;
  cam_lookahead_vx_factor?: number;
  cam_lookahead_max?: number;
}

export interface LevelData {
  id: string;
  world?: number;
  phaseCode?: string;
  difficulty?: 1 | 2 | 3 | 4 | 5;
  defaultLighting?: LightingPreset;
  creatorSeal?: string;
  creatorName?: string;
  name: string;
  description: string;
  par_time: number;
  screen_count: number;
  player_start_x: number;
  player_start_y: number;
  initial_hearts: number;
  initial_lives: number;
  score_per_life: number;
  coin_score: number;
  floor_gaps: number[];
  physics: LevelPhysicsOverrides;
  rails: RailData[];
  platforms: PlatformData[];
  coins: Point2D[];
  star_yellows: Point2D[];
  star_greens: Point2D[];
  star_reds: Point2D[];
  last_star: Point2D | null;
  spiders: SpiderData[];
  jumping_spiders: SpiderData[];
  birds: BirdData[];
  faster_birds: BirdData[];
  fish: FishData[];
  faster_fish: FishData[];
  axe_traps: AxeTrapData[];
  circular_saws: CircularSawData[];
  spike_rows: Array<{ x: number; y: number; tile_count?: number }>;
  spike_platforms: Array<{ x: number; y: number; tile_count?: number }>;
  spike_blocks: SpikeBlockData[];
  blue_flames: Array<{ x: number }>;
  fire_flames: Array<{ x: number }>;
  float_platforms: FloatPlatformData[];
  bridges: BridgeData[];
  bouncepads_small: BouncepadData[];
  bouncepads_medium: BouncepadData[];
  bouncepads_high: BouncepadData[];
  vines: ClimbableData[];
  ladders: ClimbableData[];
  ropes: ClimbableData[];
  checkpoints: Array<{ x: number; y?: number }>;
  wonder_coins?: WonderCoinData[];
  wonder_buds?: WonderBudData[];
  wonder_flower?: Point2D | null;
  wonder_seed?: Point2D | null;
  secret_stashes?: SecretStashData[];
}

export interface PlayerInput {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  run: boolean;
}

export interface GameSettings {
  quality: QualityTier;
  lightingPreset: LightingPreset;
  lightingOverride?: boolean;
  gtao: boolean;
  dof: boolean;
  bloom: boolean;
  timer: boolean;
  reducedShake: boolean;
}

export interface StageRecord {
  bestTime?: number;
  bestScore?: number;
  allCoins?: boolean;
  noDamage?: boolean;
  underPar?: boolean;
  cleared?: boolean;
  bestRank?: 'S' | 'A' | 'B' | 'C';
  wonderCoins?: number;
  hasWonderSeed?: boolean;
}
