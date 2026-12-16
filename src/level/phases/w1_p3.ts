/**
 * Phase 1-3: Pendulum Spire Highlands (8 screens, 3200px, par 66s, golden_hour)
 * Reconstructed and exported directly through Super Mango Whimsy Studio (/editor/).
 */
import type { LevelData } from '../types';

export const WORLD1_PHASE_3: LevelData = {
  id: 'w1_p3',
  world: 1,
  phaseCode: '1-3',
  difficulty: 3,
  defaultLighting: 'golden_hour',
  name: 'Pendulum Spire Highlands',
  description: 'Phase 1-3: Golden-hour alpine ridges — 3-tile Grand Spire climbs, swinging pendulum & spinning axe bridges, an orbiting spike-cube rail over crumbling stones, faster hawks, and 4 surging Whimsy slabs.',
  par_time: 66,
  screen_count: 8,
  player_start_x: 64,
  player_start_y: 252,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 416, 992, 1512, 2240, 2608],
  physics: {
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
  },
  rails: [
    { layout: 'HORIZ', x: 1040, y: 176, w: 10, h: 1, end_cap: 1 },
    { layout: 'RECT', x: 1596, y: 76, w: 6, h: 4, end_cap: 1 },
  ],
  platforms: [
    { x: 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 508, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 636, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 784, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 1264, tile_height: 1, tile_width: 2, surface: 'terrace' },
    { x: 1380, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1464, tile_height: 3, tile_width: 1, surface: 'terrace' },
    { x: 1748, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1892, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1968, tile_height: 1, tile_width: 2, surface: 'terrace' },
    { x: 2784, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 2832, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 3044, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 3092, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    { x: 112, y: 214 },
    { x: 174, y: 158 },
    { x: 244, y: 170 },
    { x: 580, y: 142 },
    { x: 612, y: 142 },
    { x: 820, y: 118 },
    { x: 856, y: 98 },
    { x: 892, y: 118 },
    { x: 1072, y: 132 },
    { x: 1124, y: 132 },
    { x: 1176, y: 132 },
    { x: 1404, y: 136 },
    { x: 1480, y: 88 },
    { x: 1568, y: 128 },
    { x: 1684, y: 108 },
    { x: 1812, y: 132 },
    { x: 1848, y: 96 },
    { x: 1884, y: 132 },
    { x: 2320, y: 140 },
    { x: 2384, y: 118 },
    { x: 2448, y: 108 },
    { x: 2516, y: 112 },
    { x: 2584, y: 108 },
    { x: 2652, y: 112 },
    { x: 2716, y: 112 },
    { x: 3020, y: 152 },
    { x: 3060, y: 124 },
  ],
  star_yellows: [
    { x: 2046, y: 178 },
    { x: 2656, y: 218 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    { id: 1, x: 468, y: 126 },
    { id: 2, x: 1636, y: 98 },
    { id: 3, x: 2576, y: 58 },
  ],
  wonder_buds: [
    { x: 306, y: 232, reward: 'coins' },
    { x: 668, y: 232, reward: 'bounce' },
    { x: 2208, y: 232, reward: 'sparkle' },
    { x: 2484, y: 232, reward: 'bounce' },
  ],
  wonder_flower: {
    x: 2160,
    y: 216,
  },
  wonder_seed: {
    x: 2880,
    y: 124,
  },
  secret_stashes: [],
  last_star: {
    x: 3100,
    y: 92,
  },
  spiders: [
    { x: 188, vx: 42, patrol_x0: 148, patrol_x1: 282, frame_index: 0 },
    { x: 1096, vx: 46, patrol_x0: 1040, patrol_x1: 1192, frame_index: 1 },
  ],
  jumping_spiders: [
    { x: 544, vx: 52, patrol_x0: 536, patrol_x1: 656 },
    { x: 1796, vx: -54, patrol_x0: 1768, patrol_x1: 1908 },
  ],
  birds: [
    { x: 260, base_y: 66, vx: 44, patrol_x0: 100, patrol_x1: 940, frame_index: 0 },
    { x: 1480, base_y: 60, vx: -50, patrol_x0: 1120, patrol_x1: 1980, frame_index: 1 },
  ],
  faster_birds: [
    { x: 2420, base_y: 50, vx: -70, patrol_x0: 2100, patrol_x1: 2920, frame_index: 0 },
    { x: 2940, base_y: 46, vx: 72, patrol_x0: 2660, patrol_x1: 3140, frame_index: 1 },
  ],
  fish: [
    { x: 432, vx: 38, patrol_x0: 420, patrol_x1: 444 },
    { x: 2256, vx: -40, patrol_x0: 2244, patrol_x1: 2268 },
  ],
  faster_fish: [
    { x: 1528, vx: 48, patrol_x0: 1516, patrol_x1: 1540 },
    { x: 2624, vx: -48, patrol_x0: 2612, patrol_x1: 2636 },
  ],
  axe_traps: [
    { pillar_x: 1432, y: 124, mode: 'PENDULUM' },
    { pillar_x: 1820, y: 124, mode: 'SPIN' },
    { pillar_x: 2940, y: 124, mode: 'PENDULUM' },
  ],
  circular_saws: [
    { x: 840, y: 140, patrol_x0: 804, patrol_x1: 904, direction: 1 },
  ],
  spike_rows: [],
  spike_platforms: [],
  spike_blocks: [
    { rail_index: 1, t_offset: 0, speed: 2.8 },
  ],
  blue_flames: [
    { x: 992 },
  ],
  fire_flames: [],
  float_platforms: [
    { mode: 'STATIC', x: 452, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'RAIL', x: 1056, y: 168, tile_count: 3, rail_index: 0, t_offset: 0.9, speed: 2.6 },
    { mode: 'CRUMBLE', x: 1556, y: 164, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'CRUMBLE', x: 1644, y: 148, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'WONDER_WAVE', x: 2296, y: 186, tile_count: 4, rail_index: 0, t_offset: 0, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2424, y: 166, tile_count: 4, rail_index: 0, t_offset: 1.2, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2552, y: 174, tile_count: 4, rail_index: 0, t_offset: 2.4, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2680, y: 158, tile_count: 4, rail_index: 0, t_offset: 3.6, speed: 2.2 },
  ],
  bridges: [
    { x: 556, y: 172, brick_count: 5 },
    { x: 1796, y: 172, brick_count: 6 },
  ],
  bouncepads_small: [
    { x: 334, launch_vy: -410, pad_type: 'GREEN' },
    { x: 1208, launch_vy: -410, pad_type: 'GREEN' },
  ],
  bouncepads_medium: [
    { x: 704, launch_vy: -510, pad_type: 'WOOD' },
    { x: 1692, launch_vy: -510, pad_type: 'WOOD' },
  ],
  bouncepads_high: [
    { x: 2980, launch_vy: -620, pad_type: 'RED' },
  ],
  vines: [
    { x: 516, y: 172, tile_count: 3 },
    { x: 1388, y: 172, tile_count: 3 },
  ],
  ladders: [
    { x: 756, y: 172, tile_count: 8 },
  ],
  ropes: [
    { x: 1900, y: 172, tile_count: 3 },
  ],
  checkpoints: [
    { x: 1312, y: 220 },
    { x: 2016, y: 220 },
  ],
};

export default WORLD1_PHASE_3;
