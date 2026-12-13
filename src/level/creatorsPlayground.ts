/**
 * Native TypeScript definition of Creator's Playground (1:1 exact stage layout).
 * Zero runtime TOML parsing or level fetch required.
 */
import type { LevelData } from './types';

export const CREATORS_PLAYGROUND: LevelData = {
  id: '00_sandbox_01',
  name: "Creator's Playground",
  description:
    'The original sandbox — four screens of everything the engine can throw at you. Platforms, gaps, every enemy type, every hazard, every surface.',
  par_time: 28,
  screen_count: 4,
  player_start_x: 80.0,
  player_start_y: 123.5,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 192, 560, 928, 1152],
  physics: {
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
  },
  rails: [
    { layout: 'RECT', x: 444, y: 35, w: 10, h: 6, end_cap: 0 },
    { layout: 'RECT', x: 852, y: 50, w: 8, h: 5, end_cap: 0 },
    { layout: 'HORIZ', x: 1200, y: 112, w: 14, h: 0, end_cap: 0 },
  ],
  platforms: [
    { x: 80.0, tile_height: 2, tile_width: 1 },
    { x: 256.0, tile_height: 3, tile_width: 1 },
    { x: 452.0, tile_height: 2, tile_width: 1 },
    { x: 680.0, tile_height: 3, tile_width: 1 },
    { x: 880.0, tile_height: 2, tile_width: 1 },
    { x: 1050.0, tile_height: 3, tile_width: 1 },
    { x: 1300.0, tile_height: 2, tile_width: 1 },
    { x: 1480.0, tile_height: 2, tile_width: 1 },
  ],
  coins: [
    { x: 46.0, y: 236.0 },
    { x: 170.0, y: 236.0 },
    { x: 272.0, y: 108.0 },
    { x: 430.0, y: 236.0 },
    { x: 595.0, y: 236.0 },
    { x: 468.0, y: 156.0 },
    { x: 855.0, y: 236.0 },
    { x: 1066.0, y: 108.0 },
    { x: 1130.0, y: 236.0 },
    { x: 896.0, y: 156.0 },
    { x: 1230.0, y: 236.0 },
    { x: 1390.0, y: 236.0 },
    { x: 1316.0, y: 156.0 },
    { x: 1496.0, y: 156.0 },
  ],
  star_yellows: [
    { x: 272.0, y: 108.0 },
    { x: 196.0, y: 184.0 },
    { x: 696.0, y: 108.0 },
  ],
  star_greens: [],
  star_reds: [],
  last_star: {
    x: 1492.0,
    y: 100.0,
  },
  spiders: [
    { x: 600.0, vx: 50.0, patrol_x0: 592.0, patrol_x1: 750.0, frame_index: 0 },
    { x: 1100.0, vx: -50.0, patrol_x0: 1000.0, patrol_x1: 1152.0, frame_index: 1 },
  ],
  jumping_spiders: [{ x: 130.0, vx: 55.0, patrol_x0: 46.0, patrol_x1: 310.0 }],
  birds: [
    { x: 100.0, base_y: 60.0, vx: 45.0, patrol_x0: 0.0, patrol_x1: 700.0, frame_index: 0 },
    { x: 1100.0, base_y: 80.0, vx: -45.0, patrol_x0: 800.0, patrol_x1: 1600.0, frame_index: 1 },
  ],
  faster_birds: [
    { x: 600.0, base_y: 50.0, vx: -80.0, patrol_x0: 300.0, patrol_x1: 1100.0, frame_index: 0 },
    { x: 1200.0, base_y: 40.0, vx: 80.0, patrol_x0: 900.0, patrol_x1: 1600.0, frame_index: 2 },
  ],
  fish: [
    { x: 208.0, vx: 38.0, patrol_x0: 196.0, patrol_x1: 220.0 },
    { x: 576.0, vx: -38.0, patrol_x0: 564.0, patrol_x1: 588.0 },
  ],
  faster_fish: [
    { x: 944.0, vx: 48.0, patrol_x0: 932.0, patrol_x1: 956.0 },
    { x: 1168.0, vx: -48.0, patrol_x0: 1156.0, patrol_x1: 1180.0 },
  ],
  axe_traps: [
    { pillar_x: 256.0, y: 0.0, mode: 'PENDULUM' },
    { pillar_x: 680.0, y: 0.0, mode: 'SPIN' },
  ],
  circular_saws: [{ x: 1350.0, y: 0.0, patrol_x0: 1350.0, patrol_x1: 1446.0, direction: 1 }],
  spike_rows: [],
  spike_platforms: [],
  spike_blocks: [
    { rail_index: 0, t_offset: 0.0, speed: 1.5 },
    { rail_index: 1, t_offset: 11.0, speed: 3.0 },
    { rail_index: 2, t_offset: 0.0, speed: 6.0 },
  ],
  blue_flames: [],
  fire_flames: [],
  float_platforms: [
    { mode: 'STATIC', x: 172.0, y: 200.0, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'CRUMBLE', x: 570.0, y: 190.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
  ],
  bridges: [{ x: 1350.0, y: 172.0, brick_count: 8 }],
  bouncepads_small: [{ x: 312.0, launch_vy: -380.0, pad_type: 'GREEN' }],
  bouncepads_medium: [{ x: 743.5, launch_vy: -536.200012, pad_type: 'WOOD' }],
  bouncepads_high: [{ x: 1426.0, launch_vy: -700.0, pad_type: 'RED' }],
  vines: [
    { x: 88.0, y: 172.0, tile_count: 2 },
    { x: 264.0, y: 124.0, tile_count: 3 },
    { x: 688.0, y: 124.0, tile_count: 3 },
    { x: 888.0, y: 172.0, tile_count: 2 },
    { x: 1058.0, y: 124.0, tile_count: 3 },
    { x: 1308.0, y: 172.0, tile_count: 2 },
  ],
  ladders: [{ x: 1552.0, y: 0.0, tile_count: 30 }],
  ropes: [{ x: 460.0, y: 172.0, tile_count: 1 }],
  checkpoints: [],
};

export default CREATORS_PLAYGROUND;
