/**
 * Phase 1-2: Timber Mill Gorge (7 screens, 2800px, par 56s, misty_dawn)
 * Reconstructed and exported directly through Super Mango Whimsy Studio (/editor/).
 */
import type { LevelData } from '../types';

export const WORLD1_PHASE_2: LevelData = {
  id: 'w1_p2',
  world: 1,
  phaseCode: '1-2',
  difficulty: 2,
  defaultLighting: 'misty_dawn',
  name: 'Timber Mill Gorge',
  description: 'Phase 1-2: Misty gorge sawmills — freestanding ladders, patrolling circular saws, a horizontal steel rail glide over a cyan geyser, faster river fish, and a Whimsy surge finale.',
  par_time: 56,
  screen_count: 7,
  player_start_x: 64,
  player_start_y: 252,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 384, 960, 1488, 2112],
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
    { layout: 'HORIZ', x: 1008, y: 176, w: 10, h: 1, end_cap: 1 },
  ],
  platforms: [
    { x: 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 468, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 592, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 784, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 1232, tile_height: 1, tile_width: 2, surface: 'terrace' },
    { x: 1928, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 1976, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 2264, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 2584, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 2632, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    { x: 120, y: 210 },
    { x: 180, y: 158 },
    { x: 244, y: 162 },
    { x: 538, y: 142 },
    { x: 570, y: 142 },
    { x: 820, y: 118 },
    { x: 854, y: 98 },
    { x: 888, y: 118 },
    { x: 1036, y: 132 },
    { x: 1088, y: 132 },
    { x: 1140, y: 132 },
    { x: 1238, y: 168 },
    { x: 1564, y: 138 },
    { x: 1632, y: 116 },
    { x: 1700, y: 112 },
    { x: 1770, y: 116 },
    { x: 1840, y: 124 },
    { x: 1944, y: 182 },
    { x: 2300, y: 118 },
    { x: 2336, y: 98 },
    { x: 2372, y: 118 },
    { x: 2552, y: 148 },
    { x: 2600, y: 124 },
  ],
  star_yellows: [
    { x: 1308, y: 178 },
    { x: 2652, y: 128 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    { id: 1, x: 432, y: 126 },
    { id: 2, x: 960, y: 92 },
    { id: 3, x: 2456, y: 112 },
  ],
  wonder_buds: [
    { x: 306, y: 232, reward: 'coins' },
    { x: 1444, y: 232, reward: 'sparkle' },
    { x: 1636, y: 232, reward: 'bounce' },
  ],
  wonder_flower: {
    x: 1392,
    y: 216,
  },
  wonder_seed: {
    x: 2024,
    y: 124,
  },
  secret_stashes: [],
  last_star: {
    x: 2700,
    y: 92,
  },
  spiders: [
    { x: 188, vx: 40, patrol_x0: 148, patrol_x1: 282, frame_index: 0 },
    { x: 1060, vx: 44, patrol_x0: 1008, patrol_x1: 1160, frame_index: 1 },
  ],
  jumping_spiders: [
    { x: 514, vx: 50, patrol_x0: 506, patrol_x1: 626 },
  ],
  birds: [
    { x: 320, base_y: 64, vx: 44, patrol_x0: 120, patrol_x1: 920, frame_index: 0 },
    { x: 1480, base_y: 58, vx: -48, patrol_x0: 1100, patrol_x1: 2180, frame_index: 1 },
  ],
  faster_birds: [
    { x: 2360, base_y: 52, vx: -66, patrol_x0: 1960, patrol_x1: 2720, frame_index: 0 },
  ],
  fish: [
    { x: 400, vx: 38, patrol_x0: 388, patrol_x1: 412 },
    { x: 2128, vx: -40, patrol_x0: 2116, patrol_x1: 2140 },
  ],
  faster_fish: [
    { x: 1504, vx: 46, patrol_x0: 1492, patrol_x1: 1516 },
  ],
  axe_traps: [],
  circular_saws: [
    { x: 840, y: 140, patrol_x0: 804, patrol_x1: 904, direction: 1 },
    { x: 2320, y: 140, patrol_x0: 2284, patrol_x1: 2384, direction: -1 },
  ],
  spike_rows: [],
  spike_platforms: [],
  spike_blocks: [],
  blue_flames: [
    { x: 960 },
  ],
  fire_flames: [],
  float_platforms: [
    { mode: 'STATIC', x: 416, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'RAIL', x: 1024, y: 168, tile_count: 3, rail_index: 0, t_offset: 0.8, speed: 2.5 },
    { mode: 'WONDER_WAVE', x: 1544, y: 184, tile_count: 4, rail_index: 0, t_offset: 0, speed: 2.1 },
    { mode: 'WONDER_WAVE', x: 1672, y: 166, tile_count: 4, rail_index: 0, t_offset: 1.25, speed: 2.1 },
    { mode: 'WONDER_WAVE', x: 1800, y: 160, tile_count: 4, rail_index: 0, t_offset: 2.5, speed: 2.1 },
    { mode: 'CRUMBLE', x: 2440, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
  ],
  bridges: [
    { x: 516, y: 172, brick_count: 5 },
  ],
  bouncepads_small: [
    { x: 334, launch_vy: -410, pad_type: 'GREEN' },
    { x: 1180, launch_vy: -410, pad_type: 'GREEN' },
  ],
  bouncepads_medium: [
    { x: 688, launch_vy: -510, pad_type: 'WOOD' },
  ],
  bouncepads_high: [
    { x: 2512, launch_vy: -620, pad_type: 'RED' },
  ],
  vines: [
    { x: 476, y: 172, tile_count: 3 },
  ],
  ladders: [
    { x: 756, y: 172, tile_count: 8 },
    { x: 2238, y: 172, tile_count: 8 },
  ],
  ropes: [
    { x: 600, y: 172, tile_count: 3 },
  ],
  checkpoints: [
    { x: 1272, y: 220 },
    { x: 2176, y: 252 },
  ],
};

export default WORLD1_PHASE_2;
