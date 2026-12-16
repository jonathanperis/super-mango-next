/**
 * Phase 1-4: Twilight Whimsy Canyon (9 screens, 3600px, par 76s, twilight_dusk)
 * Reconstructed and exported directly through Super Mango Whimsy Studio (/editor/).
 */
import type { LevelData } from '../types';

export const WORLD1_PHASE_4: LevelData = {
  id: 'w1_p4',
  world: 1,
  phaseCode: '1-4',
  difficulty: 4,
  defaultLighting: 'twilight_dusk',
  name: 'Twilight Whimsy Canyon',
  description: 'Phase 1-4: Twilight-dusk canyon trial — floor spike rows, cyan & ember geysers, vertical elevator & orbiting spike rails, swinging axes, overhead spikes above Skyforge saws, and a twilight Whimsy Canyon.',
  par_time: 76,
  screen_count: 9,
  player_start_x: 64,
  player_start_y: 252,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 400, 896, 1408, 1984, 2512, 2976],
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
    { layout: 'HORIZ', x: 944, y: 176, w: 10, h: 1, end_cap: 1 },
    { layout: 'RECT', x: 1500, y: 76, w: 6, h: 4, end_cap: 1 },
    { layout: 'VERT', x: 3032, y: 124, w: 1, h: 7, end_cap: 1 },
  ],
  platforms: [
    { x: 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 472, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 600, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 768, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 1180, tile_height: 1, tile_width: 2, surface: 'terrace' },
    { x: 1296, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1360, tile_height: 3, tile_width: 1, surface: 'terrace' },
    { x: 1632, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1776, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1856, tile_height: 1, tile_width: 2, surface: 'terrace' },
    { x: 2680, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 2728, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 3092, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 3268, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 3444, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 3492, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    { x: 112, y: 214 },
    { x: 174, y: 158 },
    { x: 244, y: 170 },
    { x: 312, y: 196 },
    { x: 544, y: 142 },
    { x: 576, y: 142 },
    { x: 688, y: 196 },
    { x: 796, y: 116 },
    { x: 836, y: 116 },
    { x: 976, y: 132 },
    { x: 1028, y: 132 },
    { x: 1080, y: 132 },
    { x: 1376, y: 88 },
    { x: 1468, y: 128 },
    { x: 1588, y: 108 },
    { x: 1696, y: 132 },
    { x: 1732, y: 96 },
    { x: 1768, y: 132 },
    { x: 2184, y: 140 },
    { x: 2248, y: 118 },
    { x: 2312, y: 108 },
    { x: 2380, y: 112 },
    { x: 2448, y: 108 },
    { x: 2516, y: 112 },
    { x: 2580, y: 112 },
    { x: 3032, y: 136 },
    { x: 3112, y: 136 },
    { x: 3208, y: 136 },
    { x: 3420, y: 152 },
    { x: 3460, y: 124 },
  ],
  star_yellows: [
    { x: 1934, y: 178 },
    { x: 2520, y: 218 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    { id: 1, x: 444, y: 126 },
    { id: 2, x: 1540, y: 98 },
    { id: 3, x: 2448, y: 58 },
  ],
  wonder_buds: [
    { x: 2120, y: 232, reward: 'sparkle' },
    { x: 2248, y: 232, reward: 'bounce' },
    { x: 3336, y: 232, reward: 'coins' },
  ],
  wonder_flower: {
    x: 2064,
    y: 216,
  },
  wonder_seed: {
    x: 2776,
    y: 124,
  },
  secret_stashes: [],
  last_star: {
    x: 3500,
    y: 92,
  },
  spiders: [
    { x: 188, vx: 42, patrol_x0: 148, patrol_x1: 282, frame_index: 0 },
    { x: 1000, vx: 46, patrol_x0: 944, patrol_x1: 1100, frame_index: 1 },
  ],
  jumping_spiders: [
    { x: 514, vx: 52, patrol_x0: 504, patrol_x1: 628 },
    { x: 1684, vx: -54, patrol_x0: 1656, patrol_x1: 1796 },
  ],
  birds: [
    { x: 260, base_y: 66, vx: 44, patrol_x0: 80, patrol_x1: 860, frame_index: 0 },
    { x: 1400, base_y: 60, vx: -50, patrol_x0: 1020, patrol_x1: 1860, frame_index: 1 },
  ],
  faster_birds: [
    { x: 2320, base_y: 50, vx: -72, patrol_x0: 2000, patrol_x1: 2820, frame_index: 0 },
    { x: 3200, base_y: 44, vx: 74, patrol_x0: 2920, patrol_x1: 3520, frame_index: 1 },
  ],
  fish: [
    { x: 416, vx: 38, patrol_x0: 404, patrol_x1: 428 },
    { x: 2000, vx: -40, patrol_x0: 1988, patrol_x1: 2012 },
  ],
  faster_fish: [
    { x: 1424, vx: 48, patrol_x0: 1412, patrol_x1: 1436 },
    { x: 2528, vx: -48, patrol_x0: 2516, patrol_x1: 2540 },
  ],
  axe_traps: [
    { pillar_x: 1332, y: 124, mode: 'PENDULUM' },
    { pillar_x: 1704, y: 124, mode: 'SPIN' },
  ],
  circular_saws: [
    { x: 816, y: 140, patrol_x0: 784, patrol_x1: 848, direction: 1 },
    { x: 3156, y: 140, patrol_x0: 3116, patrol_x1: 3212, direction: -1 },
  ],
  spike_rows: [
    { x: 304, y: 236, tile_count: 2 },
    { x: 672, y: 236, tile_count: 2 },
  ],
  spike_platforms: [
    { x: 3140, y: 84, tile_count: 3 },
  ],
  spike_blocks: [
    { rail_index: 1, t_offset: 0, speed: 3 },
  ],
  blue_flames: [
    { x: 896 },
  ],
  fire_flames: [
    { x: 2976 },
  ],
  float_platforms: [
    { mode: 'STATIC', x: 428, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'CRUMBLE', x: 632, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'RAIL', x: 960, y: 168, tile_count: 3, rail_index: 0, t_offset: 1, speed: 2.6 },
    { mode: 'CRUMBLE', x: 1456, y: 164, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'CRUMBLE', x: 1548, y: 148, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'WONDER_WAVE', x: 2160, y: 186, tile_count: 4, rail_index: 0, t_offset: 0, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2288, y: 166, tile_count: 4, rail_index: 0, t_offset: 1.2, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2416, y: 174, tile_count: 4, rail_index: 0, t_offset: 2.4, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2544, y: 158, tile_count: 4, rail_index: 0, t_offset: 3.6, speed: 2.2 },
    { mode: 'RAIL', x: 3016, y: 192, tile_count: 3, rail_index: 2, t_offset: 3, speed: 2.3 },
  ],
  bridges: [
    { x: 520, y: 172, brick_count: 5 },
    { x: 1680, y: 172, brick_count: 6 },
  ],
  bouncepads_small: [
    { x: 344, launch_vy: -410, pad_type: 'GREEN' },
    { x: 1120, launch_vy: -410, pad_type: 'GREEN' },
  ],
  bouncepads_medium: [
    { x: 1572, launch_vy: -510, pad_type: 'WOOD' },
  ],
  bouncepads_high: [
    { x: 3380, launch_vy: -620, pad_type: 'RED' },
  ],
  vines: [
    { x: 480, y: 172, tile_count: 3 },
    { x: 1304, y: 172, tile_count: 3 },
  ],
  ladders: [
    { x: 742, y: 172, tile_count: 8 },
    { x: 3068, y: 172, tile_count: 8 },
  ],
  ropes: [
    { x: 3276, y: 172, tile_count: 3 },
  ],
  checkpoints: [
    { x: 1228, y: 220 },
    { x: 1904, y: 220 },
    { x: 2904, y: 252 },
  ],
};

export default WORLD1_PHASE_4;
