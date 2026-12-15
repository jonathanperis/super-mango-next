/**
 * World 1: Sunpetal Meadow — 5 Progressively Escalating Phases (1-1 -> 1-5).
 *
 * Each phase escalates internally across a Kishōtenketsu arc (Intro -> Twist -> Whimsy Canyon -> Finale)
 * AND across the campaign from welcoming sunlit terraces (1-1) through saws/ladders/cyan geysers (1-2),
 * pendulum/spin axes & orbiting spike blocks (1-3), spike rows/ember geysers/elevator rails (1-4),
 * to the 10-screen (4000px) Grand Gauntlet finale (1-5 in creatorsPlayground.ts).
 */
import type { LevelData, LevelPhysicsOverrides } from './types';
import { CREATORS_PLAYGROUND } from './creatorsPlayground';

export const WORLD_1_META = {
  id: 'world1',
  number: 1,
  name: 'Sunpetal Meadow',
  subtitle: '5 Escalating Phases',
} as const;

const DEFAULT_PHYSICS: LevelPhysicsOverrides = {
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

/**
 * Phase 1-1: Sunpetal Outskirts (6 screens, 2400px, par 46s, sunny)
 * Introduces Mango's core moves, 2.5D terraces & twin-pier suspension bridges,
 * leaping river fish, crumbling stones, and the first Whimsy Bloom Canyon.
 */
export const WORLD1_PHASE_1: LevelData = {
  id: 'w1_p1',
  world: 1,
  phaseCode: '1-1',
  difficulty: 1,
  defaultLighting: 'sunny',
  name: 'Sunpetal Outskirts',
  description:
    'Phase 1-1: Welcoming sunlit meadow — terraced climbs, twin-pier suspension bridges, gentle river fish, crumble ledges, and your first Whimsy Bloom canyon.',
  par_time: 46,
  screen_count: 6,
  player_start_x: 64.0,
  player_start_y: 252.0,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 384, 640, 1488],
  physics: { ...DEFAULT_PHYSICS },
  rails: [],
  platforms: [
    // Act 1 — Sunlit stepped terrace
    { x: 144.0, tile_height: 1, tile_width: 3, surface: 'terrace' },
    // Act 2 — Twin recessed piers for Suspension Bridge #1
    { x: 468.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 592.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 752.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 848.0, tile_height: 1, tile_width: 3, surface: 'terrace' },
    // Act 3 — Whimsy Bloom Canyon Shrine
    { x: 1640.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 1688.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    // Act 4 — Viaduct Bridge #2 piers & Finale Goal Stairs
    { x: 1840.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 2016.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 2192.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 2240.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    // Act 1 arc
    { x: 112.0, y: 214.0 },
    { x: 140.0, y: 174.0 },
    { x: 174.0, y: 158.0 },
    { x: 212.0, y: 158.0 },
    { x: 248.0, y: 174.0 },
    // Act 2 Bridge #1 & Crumble arc
    { x: 538.0, y: 142.0 },
    { x: 566.0, y: 142.0 },
    { x: 660.0, y: 88.0 },
    { x: 698.0, y: 118.0 },
    { x: 558.0, y: 210.0 },
    // Act 3 Whimsy Wave Canyon arc
    { x: 1272.0, y: 140.0 },
    { x: 1336.0, y: 116.0 },
    { x: 1404.0, y: 120.0 },
    { x: 1476.0, y: 112.0 },
    { x: 1546.0, y: 112.0 },
    { x: 1656.0, y: 182.0 },
    // Act 4 Bridge #2 & Finale arc
    { x: 1924.0, y: 142.0 },
    { x: 1972.0, y: 142.0 },
    { x: 2152.0, y: 152.0 },
    { x: 2208.0, y: 124.0 },
  ],
  star_yellows: [
    { x: 792.0, y: 130.0 },
    { x: 1564.0, y: 218.0 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    { id: 1, x: 432.0, y: 126.0 },
    { id: 2, x: 1404.0, y: 62.0 },
    { id: 3, x: 1948.0, y: 98.0 },
  ],
  wonder_buds: [
    { x: 306.0, y: 232.0, reward: 'coins' },
    { x: 616.0, y: 232.0, reward: 'bounce' },
    { x: 1204.0, y: 232.0, reward: 'sparkle' },
    { x: 1356.0, y: 232.0, reward: 'bounce' },
  ],
  wonder_flower: { x: 1140.0, y: 216.0 },
  wonder_seed: { x: 1736.0, y: 124.0 },
  secret_stashes: [],
  last_star: { x: 2300.0, y: 92.0 },
  spiders: [
    { x: 188.0, vx: 38.0, patrol_x0: 148.0, patrol_x1: 282.0, frame_index: 0 },
    { x: 1896.0, vx: -40.0, patrol_x0: 1872.0, patrol_x1: 1996.0, frame_index: 1 },
  ],
  jumping_spiders: [{ x: 514.0, vx: 46.0, patrol_x0: 506.0, patrol_x1: 626.0 }],
  birds: [
    { x: 260.0, base_y: 66.0, vx: 40.0, patrol_x0: 80.0, patrol_x1: 860.0, frame_index: 0 },
    { x: 1560.0, base_y: 58.0, vx: -44.0, patrol_x0: 1120.0, patrol_x1: 2220.0, frame_index: 1 },
  ],
  faster_birds: [],
  fish: [
    { x: 394.0, vx: 36.0, patrol_x0: 388.0, patrol_x1: 400.0 },
    { x: 656.0, vx: -36.0, patrol_x0: 644.0, patrol_x1: 668.0 },
    { x: 1504.0, vx: 38.0, patrol_x0: 1492.0, patrol_x1: 1516.0 },
  ],
  faster_fish: [],
  axe_traps: [],
  circular_saws: [],
  spike_rows: [],
  spike_platforms: [],
  spike_blocks: [],
  blue_flames: [],
  fire_flames: [],
  float_platforms: [
    { mode: 'STATIC', x: 416.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'CRUMBLE', x: 652.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'WONDER_WAVE', x: 1256.0, y: 184.0, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.0 },
    { mode: 'WONDER_WAVE', x: 1384.0, y: 166.0, tile_count: 4, rail_index: 0, t_offset: 1.3, speed: 2.0 },
    { mode: 'WONDER_WAVE', x: 1520.0, y: 160.0, tile_count: 4, rail_index: 0, t_offset: 2.6, speed: 2.0 },
  ],
  bridges: [
    { x: 516.0, y: 172.0, brick_count: 5 },
    { x: 1888.0, y: 172.0, brick_count: 8 },
  ],
  bouncepads_small: [{ x: 334.0, launch_vy: -410.0, pad_type: 'GREEN' }],
  bouncepads_medium: [{ x: 702.0, launch_vy: -510.0, pad_type: 'WOOD' }],
  bouncepads_high: [{ x: 2116.0, launch_vy: -620.0, pad_type: 'RED' }],
  vines: [
    { x: 476.0, y: 172.0, tile_count: 3 },
    { x: 1848.0, y: 172.0, tile_count: 3 },
  ],
  ladders: [],
  ropes: [{ x: 2024.0, y: 172.0, tile_count: 3 }],
  checkpoints: [{ x: 940.0, y: 220.0 }],
};

/**
 * Phase 1-2: Timber Mill Gorge (7 screens, 2800px, par 56s, misty_dawn)
 * Introduces Freestanding Ladders, Patrolling Circular Saws, a Horizontal Steel Rail
 * moving platform, Cyan Geyser Flame, and Faster Fish.
 */
export const WORLD1_PHASE_2: LevelData = {
  id: 'w1_p2',
  world: 1,
  phaseCode: '1-2',
  difficulty: 2,
  defaultLighting: 'misty_dawn',
  name: 'Timber Mill Gorge',
  description:
    'Phase 1-2: Misty gorge sawmills — freestanding ladders, patrolling circular saws, a horizontal steel rail glide over a cyan geyser, faster river fish, and a Whimsy surge finale.',
  par_time: 56,
  screen_count: 7,
  player_start_x: 64.0,
  player_start_y: 252.0,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 384, 960, 1488, 2112],
  physics: { ...DEFAULT_PHYSICS },
  rails: [{ layout: 'HORIZ', x: 1008, y: 176, w: 10, h: 1, end_cap: 1 }],
  platforms: [
    // Act 1 — Approach & Twin-Pier Bridge #1
    { x: 144.0, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 468.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 592.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    // Act 2 — Timber Mill Saw Terrace #1 (reached via Ladder #0 @ 756 or Wood Bouncepad @ 694)
    { x: 784.0, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 1232.0, tile_height: 1, tile_width: 2, surface: 'terrace' },
    // Act 3 — Whimsy Shrine
    { x: 1928.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 1976.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    // Act 4 — Timber Saw Terrace #2 (reached via Ladder #1 @ 2238) & Goal Stairs
    { x: 2264.0, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 2584.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 2632.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    { x: 120.0, y: 210.0 },
    { x: 180.0, y: 158.0 },
    { x: 244.0, y: 162.0 },
    { x: 538.0, y: 142.0 },
    { x: 570.0, y: 142.0 },
    // Timber Mill Saw #0 hop arc
    { x: 820.0, y: 118.0 },
    { x: 854.0, y: 98.0 },
    { x: 888.0, y: 118.0 },
    // Horizontal Moving Rail guide coins
    { x: 1036.0, y: 132.0 },
    { x: 1088.0, y: 132.0 },
    { x: 1140.0, y: 132.0 },
    { x: 1238.0, y: 168.0 },
    // Whimsy Wave Canyon coins
    { x: 1564.0, y: 138.0 },
    { x: 1632.0, y: 116.0 },
    { x: 1700.0, y: 112.0 },
    { x: 1770.0, y: 116.0 },
    { x: 1840.0, y: 124.0 },
    { x: 1944.0, y: 182.0 },
    // Saw Terrace #2 + Finale coins
    { x: 2300.0, y: 118.0 },
    { x: 2336.0, y: 98.0 },
    { x: 2372.0, y: 118.0 },
    { x: 2552.0, y: 148.0 },
    { x: 2600.0, y: 124.0 },
  ],
  star_yellows: [
    { x: 1308.0, y: 178.0 },
    { x: 2652.0, y: 128.0 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    { id: 1, x: 432.0, y: 126.0 },
    { id: 2, x: 960.0, y: 92.0 },
    { id: 3, x: 2456.0, y: 112.0 },
  ],
  wonder_buds: [
    { x: 306.0, y: 232.0, reward: 'coins' },
    { x: 1444.0, y: 232.0, reward: 'sparkle' },
    { x: 1636.0, y: 232.0, reward: 'bounce' },
  ],
  wonder_flower: { x: 1392.0, y: 216.0 },
  wonder_seed: { x: 2024.0, y: 124.0 },
  secret_stashes: [],
  last_star: { x: 2700.0, y: 92.0 },
  spiders: [
    { x: 188.0, vx: 40.0, patrol_x0: 148.0, patrol_x1: 282.0, frame_index: 0 },
    { x: 1060.0, vx: 44.0, patrol_x0: 1008.0, patrol_x1: 1160.0, frame_index: 1 },
  ],
  jumping_spiders: [{ x: 514.0, vx: 50.0, patrol_x0: 506.0, patrol_x1: 626.0 }],
  birds: [
    { x: 320.0, base_y: 64.0, vx: 44.0, patrol_x0: 120.0, patrol_x1: 920.0, frame_index: 0 },
    { x: 1480.0, base_y: 58.0, vx: -48.0, patrol_x0: 1100.0, patrol_x1: 2180.0, frame_index: 1 },
  ],
  faster_birds: [{ x: 2360.0, base_y: 52.0, vx: -66.0, patrol_x0: 1960.0, patrol_x1: 2720.0, frame_index: 0 }],
  fish: [
    { x: 400.0, vx: 38.0, patrol_x0: 388.0, patrol_x1: 412.0 },
    { x: 2128.0, vx: -40.0, patrol_x0: 2116.0, patrol_x1: 2140.0 },
  ],
  faster_fish: [{ x: 1504.0, vx: 46.0, patrol_x0: 1492.0, patrol_x1: 1516.0 }],
  axe_traps: [],
  circular_saws: [
    { x: 840.0, y: 140.0, patrol_x0: 804.0, patrol_x1: 904.0, direction: 1 },
    { x: 2320.0, y: 140.0, patrol_x0: 2284.0, patrol_x1: 2384.0, direction: -1 },
  ],
  spike_rows: [],
  spike_platforms: [],
  spike_blocks: [],
  blue_flames: [{ x: 960.0 }],
  fire_flames: [],
  float_platforms: [
    { mode: 'STATIC', x: 416.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'RAIL', x: 1024.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.8, speed: 2.5 },
    { mode: 'WONDER_WAVE', x: 1544.0, y: 184.0, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.1 },
    { mode: 'WONDER_WAVE', x: 1672.0, y: 166.0, tile_count: 4, rail_index: 0, t_offset: 1.25, speed: 2.1 },
    { mode: 'WONDER_WAVE', x: 1800.0, y: 160.0, tile_count: 4, rail_index: 0, t_offset: 2.5, speed: 2.1 },
    { mode: 'CRUMBLE', x: 2440.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
  ],
  bridges: [{ x: 516.0, y: 172.0, brick_count: 5 }],
  bouncepads_small: [
    { x: 334.0, launch_vy: -410.0, pad_type: 'GREEN' },
    { x: 1180.0, launch_vy: -410.0, pad_type: 'GREEN' },
  ],
  bouncepads_medium: [{ x: 688.0, launch_vy: -510.0, pad_type: 'WOOD' }],
  bouncepads_high: [{ x: 2512.0, launch_vy: -620.0, pad_type: 'RED' }],
  vines: [{ x: 476.0, y: 172.0, tile_count: 3 }],
  ladders: [
    { x: 756.0, y: 172.0, tile_count: 8 },
    { x: 2238.0, y: 172.0, tile_count: 8 },
  ],
  ropes: [{ x: 600.0, y: 172.0, tile_count: 3 }],
  checkpoints: [
    { x: 1272.0, y: 220.0 },
    { x: 2176.0, y: 252.0 },
  ],
};

/**
 * Phase 1-3: Pendulum Spire Highlands (8 screens, 3200px, par 66s, golden_hour)
 * Introduces the 3-tile Grand Spire, Pendulum & Spinning Axe Traps,
 * Rectangular Orbiting Spike Block rail, and Faster Birds.
 */
export const WORLD1_PHASE_3: LevelData = {
  id: 'w1_p3',
  world: 1,
  phaseCode: '1-3',
  difficulty: 3,
  defaultLighting: 'golden_hour',
  name: 'Pendulum Spire Highlands',
  description:
    'Phase 1-3: Golden-hour alpine ridges — 3-tile Grand Spire climbs, swinging pendulum & spinning axe bridges, an orbiting spike-cube rail over crumbling stones, faster hawks, and 4 surging Whimsy slabs.',
  par_time: 66,
  screen_count: 8,
  player_start_x: 64.0,
  player_start_y: 252.0,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 416, 992, 1512, 2240, 2608],
  physics: { ...DEFAULT_PHYSICS },
  rails: [
    { layout: 'HORIZ', x: 1040, y: 176, w: 10, h: 1, end_cap: 1 },
    { layout: 'RECT', x: 1596, y: 76, w: 6, h: 4, end_cap: 1 },
  ],
  platforms: [
    // Act 1 — Approach & Bridge #1
    { x: 144.0, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 508.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 636.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    // Act 2 — Saw Terrace & Cyan Geyser Gorge
    { x: 784.0, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 1264.0, tile_height: 1, tile_width: 2, surface: 'terrace' },
    // Act 3 — Pendulum Spire, Orbiting Spike Crumble & Spinning-Axe Bridge #2
    { x: 1380.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1464.0, tile_height: 3, tile_width: 1, surface: 'terrace' },
    { x: 1748.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1892.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1968.0, tile_height: 1, tile_width: 2, surface: 'terrace' },
    // Act 4 — Whimsy Wave Canyon Shrine & Finale Stairs
    { x: 2784.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 2832.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 3044.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 3092.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    { x: 112.0, y: 214.0 },
    { x: 174.0, y: 158.0 },
    { x: 244.0, y: 170.0 },
    { x: 580.0, y: 142.0 },
    { x: 612.0, y: 142.0 },
    // Saw Terrace #0
    { x: 820.0, y: 118.0 },
    { x: 856.0, y: 98.0 },
    { x: 892.0, y: 118.0 },
    // Gorge rail
    { x: 1072.0, y: 132.0 },
    { x: 1124.0, y: 132.0 },
    { x: 1176.0, y: 132.0 },
    // Grand Spire & Crumble & Axe Bridge
    { x: 1404.0, y: 136.0 },
    { x: 1480.0, y: 88.0 },
    { x: 1568.0, y: 128.0 },
    { x: 1684.0, y: 108.0 },
    { x: 1812.0, y: 132.0 },
    { x: 1848.0, y: 96.0 },
    { x: 1884.0, y: 132.0 },
    // 4 WONDER_WAVE rainbow coins
    { x: 2320.0, y: 140.0 },
    { x: 2384.0, y: 118.0 },
    { x: 2448.0, y: 108.0 },
    { x: 2516.0, y: 112.0 },
    { x: 2584.0, y: 108.0 },
    { x: 2652.0, y: 112.0 },
    { x: 2716.0, y: 112.0 },
    // Finale stairs
    { x: 3020.0, y: 152.0 },
    { x: 3060.0, y: 124.0 },
  ],
  star_yellows: [
    { x: 2046.0, y: 178.0 },
    { x: 2656.0, y: 218.0 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    { id: 1, x: 468.0, y: 126.0 },
    { id: 2, x: 1636.0, y: 98.0 },
    { id: 3, x: 2576.0, y: 58.0 },
  ],
  wonder_buds: [
    { x: 306.0, y: 232.0, reward: 'coins' },
    { x: 668.0, y: 232.0, reward: 'bounce' },
    { x: 2208.0, y: 232.0, reward: 'sparkle' },
    { x: 2484.0, y: 232.0, reward: 'bounce' },
  ],
  wonder_flower: { x: 2160.0, y: 216.0 },
  wonder_seed: { x: 2880.0, y: 124.0 },
  secret_stashes: [],
  last_star: { x: 3100.0, y: 92.0 },
  spiders: [
    { x: 188.0, vx: 42.0, patrol_x0: 148.0, patrol_x1: 282.0, frame_index: 0 },
    { x: 1096.0, vx: 46.0, patrol_x0: 1040.0, patrol_x1: 1192.0, frame_index: 1 },
  ],
  jumping_spiders: [
    { x: 544.0, vx: 52.0, patrol_x0: 536.0, patrol_x1: 656.0 },
    { x: 1796.0, vx: -54.0, patrol_x0: 1768.0, patrol_x1: 1908.0 },
  ],
  birds: [
    { x: 260.0, base_y: 66.0, vx: 44.0, patrol_x0: 100.0, patrol_x1: 940.0, frame_index: 0 },
    { x: 1480.0, base_y: 60.0, vx: -50.0, patrol_x0: 1120.0, patrol_x1: 1980.0, frame_index: 1 },
  ],
  faster_birds: [
    { x: 2420.0, base_y: 50.0, vx: -70.0, patrol_x0: 2100.0, patrol_x1: 2920.0, frame_index: 0 },
    { x: 2940.0, base_y: 46.0, vx: 72.0, patrol_x0: 2660.0, patrol_x1: 3140.0, frame_index: 1 },
  ],
  fish: [
    { x: 432.0, vx: 38.0, patrol_x0: 420.0, patrol_x1: 444.0 },
    { x: 2256.0, vx: -40.0, patrol_x0: 2244.0, patrol_x1: 2268.0 },
  ],
  faster_fish: [
    { x: 1528.0, vx: 48.0, patrol_x0: 1516.0, patrol_x1: 1540.0 },
    { x: 2624.0, vx: -48.0, patrol_x0: 2612.0, patrol_x1: 2636.0 },
  ],
  axe_traps: [
    { pillar_x: 1432.0, y: 124.0, mode: 'PENDULUM' },
    { pillar_x: 1820.0, y: 124.0, mode: 'SPIN' },
    { pillar_x: 2940.0, y: 124.0, mode: 'PENDULUM' },
  ],
  circular_saws: [{ x: 840.0, y: 140.0, patrol_x0: 804.0, patrol_x1: 904.0, direction: 1 }],
  spike_rows: [],
  spike_platforms: [],
  spike_blocks: [{ rail_index: 1, t_offset: 0.0, speed: 2.8 }],
  blue_flames: [{ x: 992.0 }],
  fire_flames: [],
  float_platforms: [
    { mode: 'STATIC', x: 452.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'RAIL', x: 1056.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.9, speed: 2.6 },
    { mode: 'CRUMBLE', x: 1556.0, y: 164.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'CRUMBLE', x: 1644.0, y: 148.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'WONDER_WAVE', x: 2296.0, y: 186.0, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2424.0, y: 166.0, tile_count: 4, rail_index: 0, t_offset: 1.2, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2552.0, y: 174.0, tile_count: 4, rail_index: 0, t_offset: 2.4, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2680.0, y: 158.0, tile_count: 4, rail_index: 0, t_offset: 3.6, speed: 2.2 },
  ],
  bridges: [
    { x: 556.0, y: 172.0, brick_count: 5 },
    { x: 1796.0, y: 172.0, brick_count: 6 },
  ],
  bouncepads_small: [
    { x: 334.0, launch_vy: -410.0, pad_type: 'GREEN' },
    { x: 1208.0, launch_vy: -410.0, pad_type: 'GREEN' },
  ],
  bouncepads_medium: [
    { x: 704.0, launch_vy: -510.0, pad_type: 'WOOD' },
    { x: 1692.0, launch_vy: -510.0, pad_type: 'WOOD' },
  ],
  bouncepads_high: [{ x: 2980.0, launch_vy: -620.0, pad_type: 'RED' }],
  vines: [
    { x: 516.0, y: 172.0, tile_count: 3 },
    { x: 1388.0, y: 172.0, tile_count: 3 },
  ],
  ladders: [{ x: 756.0, y: 172.0, tile_count: 8 }],
  ropes: [{ x: 1900.0, y: 172.0, tile_count: 3 }],
  checkpoints: [
    { x: 1312.0, y: 220.0 },
    { x: 2016.0, y: 220.0 },
  ],
};

/**
 * Phase 1-4: Twilight Whimsy Canyon (9 screens, 3600px, par 76s, twilight_dusk)
 * Introduces Floor Spike Rows, Overhead Spike Platform above Skyforge Saws,
 * Ember Fire Geyser Flame, and the Vertical Rail Elevator.
 */
export const WORLD1_PHASE_4: LevelData = {
  id: 'w1_p4',
  world: 1,
  phaseCode: '1-4',
  difficulty: 4,
  defaultLighting: 'twilight_dusk',
  name: 'Twilight Whimsy Canyon',
  description:
    'Phase 1-4: Twilight-dusk canyon trial — floor spike rows, cyan & ember geysers, vertical elevator & orbiting spike rails, swinging axes, overhead spikes above Skyforge saws, and a twilight Whimsy Canyon.',
  par_time: 76,
  screen_count: 9,
  player_start_x: 64.0,
  player_start_y: 252.0,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  floor_gaps: [0, 400, 896, 1408, 1984, 2512, 2976],
  physics: { ...DEFAULT_PHYSICS },
  rails: [
    { layout: 'HORIZ', x: 944, y: 176, w: 10, h: 1, end_cap: 1 },
    { layout: 'RECT', x: 1500, y: 76, w: 6, h: 4, end_cap: 1 },
    { layout: 'VERT', x: 3032, y: 124, w: 1, h: 7, end_cap: 1 },
  ],
  platforms: [
    // Act 1 — Terrace + Spike Row #0 + Bridge #1 + Saw Terrace #0
    { x: 144.0, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 472.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 600.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 768.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    // Act 2 — Cyan Gorge + Checkpoint #1 + Grand Spire + Spinning-Axe Bridge #2
    { x: 1180.0, tile_height: 1, tile_width: 2, surface: 'terrace' },
    { x: 1296.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1360.0, tile_height: 3, tile_width: 1, surface: 'terrace' },
    { x: 1632.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1776.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1856.0, tile_height: 1, tile_width: 2, surface: 'terrace' },
    // Act 3 — Whimsy Bloom Canyon Shrine
    { x: 2680.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 2728.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    // Act 4 — Ember Geyser + Skyforge Overhead Spike Saw + Finale Stairs
    { x: 3092.0, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 3268.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 3444.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 3492.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    { x: 112.0, y: 214.0 },
    { x: 174.0, y: 158.0 },
    { x: 244.0, y: 170.0 },
    { x: 312.0, y: 196.0 },
    { x: 544.0, y: 142.0 },
    { x: 576.0, y: 142.0 },
    { x: 688.0, y: 196.0 },
    { x: 796.0, y: 116.0 },
    { x: 836.0, y: 116.0 },
    // Gorge rail
    { x: 976.0, y: 132.0 },
    { x: 1028.0, y: 132.0 },
    { x: 1080.0, y: 132.0 },
    // Spire & Axe Bridge #2
    { x: 1376.0, y: 88.0 },
    { x: 1468.0, y: 128.0 },
    { x: 1588.0, y: 108.0 },
    { x: 1696.0, y: 132.0 },
    { x: 1732.0, y: 96.0 },
    { x: 1768.0, y: 132.0 },
    // 4 WONDER_WAVE rainbow coins
    { x: 2184.0, y: 140.0 },
    { x: 2248.0, y: 118.0 },
    { x: 2312.0, y: 108.0 },
    { x: 2380.0, y: 112.0 },
    { x: 2448.0, y: 108.0 },
    { x: 2516.0, y: 112.0 },
    { x: 2580.0, y: 112.0 },
    // Act 4 Skyforge & Finale coins
    { x: 3032.0, y: 136.0 },
    { x: 3112.0, y: 136.0 },
    { x: 3208.0, y: 136.0 },
    { x: 3420.0, y: 152.0 },
    { x: 3460.0, y: 124.0 },
  ],
  star_yellows: [
    { x: 1934.0, y: 178.0 },
    { x: 2520.0, y: 218.0 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    { id: 1, x: 444.0, y: 126.0 },
    { id: 2, x: 1540.0, y: 98.0 },
    { id: 3, x: 2448.0, y: 58.0 },
  ],
  wonder_buds: [
    { x: 2120.0, y: 232.0, reward: 'sparkle' },
    { x: 2248.0, y: 232.0, reward: 'bounce' },
    { x: 3336.0, y: 232.0, reward: 'coins' },
  ],
  wonder_flower: { x: 2064.0, y: 216.0 },
  wonder_seed: { x: 2776.0, y: 124.0 },
  secret_stashes: [],
  last_star: { x: 3500.0, y: 92.0 },
  spiders: [
    { x: 188.0, vx: 42.0, patrol_x0: 148.0, patrol_x1: 282.0, frame_index: 0 },
    { x: 1000.0, vx: 46.0, patrol_x0: 944.0, patrol_x1: 1100.0, frame_index: 1 },
  ],
  jumping_spiders: [
    { x: 514.0, vx: 52.0, patrol_x0: 504.0, patrol_x1: 628.0 },
    { x: 1684.0, vx: -54.0, patrol_x0: 1656.0, patrol_x1: 1796.0 },
  ],
  birds: [
    { x: 260.0, base_y: 66.0, vx: 44.0, patrol_x0: 80.0, patrol_x1: 860.0, frame_index: 0 },
    { x: 1400.0, base_y: 60.0, vx: -50.0, patrol_x0: 1020.0, patrol_x1: 1860.0, frame_index: 1 },
  ],
  faster_birds: [
    { x: 2320.0, base_y: 50.0, vx: -72.0, patrol_x0: 2000.0, patrol_x1: 2820.0, frame_index: 0 },
    { x: 3200.0, base_y: 44.0, vx: 74.0, patrol_x0: 2920.0, patrol_x1: 3520.0, frame_index: 1 },
  ],
  fish: [
    { x: 416.0, vx: 38.0, patrol_x0: 404.0, patrol_x1: 428.0 },
    { x: 2000.0, vx: -40.0, patrol_x0: 1988.0, patrol_x1: 2012.0 },
  ],
  faster_fish: [
    { x: 1424.0, vx: 48.0, patrol_x0: 1412.0, patrol_x1: 1436.0 },
    { x: 2528.0, vx: -48.0, patrol_x0: 2516.0, patrol_x1: 2540.0 },
  ],
  axe_traps: [
    { pillar_x: 1332.0, y: 124.0, mode: 'PENDULUM' },
    { pillar_x: 1704.0, y: 124.0, mode: 'SPIN' },
  ],
  circular_saws: [
    { x: 816.0, y: 140.0, patrol_x0: 784.0, patrol_x1: 848.0, direction: 1 },
    { x: 3156.0, y: 140.0, patrol_x0: 3116.0, patrol_x1: 3212.0, direction: -1 },
  ],
  spike_rows: [
    { x: 304.0, y: 236.0, tile_count: 2 },
    { x: 672.0, y: 236.0, tile_count: 2 },
  ],
  spike_platforms: [{ x: 3140.0, y: 84.0, tile_count: 3 }],
  spike_blocks: [{ rail_index: 1, t_offset: 0.0, speed: 3.0 }],
  blue_flames: [{ x: 896.0 }],
  fire_flames: [{ x: 2976.0 }],
  float_platforms: [
    { mode: 'STATIC', x: 428.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'CRUMBLE', x: 632.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'RAIL', x: 960.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 1.0, speed: 2.6 },
    { mode: 'CRUMBLE', x: 1456.0, y: 164.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'CRUMBLE', x: 1548.0, y: 148.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'WONDER_WAVE', x: 2160.0, y: 186.0, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2288.0, y: 166.0, tile_count: 4, rail_index: 0, t_offset: 1.2, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2416.0, y: 174.0, tile_count: 4, rail_index: 0, t_offset: 2.4, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2544.0, y: 158.0, tile_count: 4, rail_index: 0, t_offset: 3.6, speed: 2.2 },
    { mode: 'RAIL', x: 3016.0, y: 192.0, tile_count: 3, rail_index: 2, t_offset: 3.0, speed: 2.3 },
  ],
  bridges: [
    { x: 520.0, y: 172.0, brick_count: 5 },
    { x: 1680.0, y: 172.0, brick_count: 6 },
  ],
  bouncepads_small: [
    { x: 344.0, launch_vy: -410.0, pad_type: 'GREEN' },
    { x: 1120.0, launch_vy: -410.0, pad_type: 'GREEN' },
  ],
  bouncepads_medium: [{ x: 1572.0, launch_vy: -510.0, pad_type: 'WOOD' }],
  bouncepads_high: [{ x: 3380.0, launch_vy: -620.0, pad_type: 'RED' }],
  vines: [
    { x: 480.0, y: 172.0, tile_count: 3 },
    { x: 1304.0, y: 172.0, tile_count: 3 },
  ],
  ladders: [
    { x: 742.0, y: 172.0, tile_count: 8 },
    { x: 3068.0, y: 172.0, tile_count: 8 },
  ],
  ropes: [{ x: 3276.0, y: 172.0, tile_count: 3 }],
  checkpoints: [
    { x: 1228.0, y: 220.0 },
    { x: 1904.0, y: 220.0 },
    { x: 2904.0, y: 252.0 },
  ],
};

/** Ordered 5 escalating phases of World 1: Sunpetal Meadow. */
export const WORLD_1_PHASES: readonly LevelData[] = [
  WORLD1_PHASE_1,
  WORLD1_PHASE_2,
  WORLD1_PHASE_3,
  WORLD1_PHASE_4,
  CREATORS_PLAYGROUND,
];

/** Resolve a World 1 phase by id (`w1_p1`..`00_sandbox_01`), phaseCode (`1-1`..`1-5`), or index (`1`..`5`). */
export function getWorld1Phase(key?: string | null): LevelData {
  if (!key) return WORLD1_PHASE_1;
  const norm = key.trim().toLowerCase();
  for (let i = 0; i < WORLD_1_PHASES.length; i++) {
    const lvl = WORLD_1_PHASES[i];
    if (
      lvl.id.toLowerCase() === norm ||
      (lvl.phaseCode && lvl.phaseCode.toLowerCase() === norm) ||
      String(i + 1) === norm
    ) {
      return lvl;
    }
  }
  return WORLD1_PHASE_1;
}

/** Return the next phase in World 1 after `currentId`, or `null` after Phase 1-5 finale. */
export function getNextWorld1Phase(currentId: string): LevelData | null {
  const idx = WORLD_1_PHASES.findIndex((p) => p.id === currentId || p.phaseCode === currentId);
  if (idx < 0 || idx + 1 >= WORLD_1_PHASES.length) return null;
  return WORLD_1_PHASES[idx + 1];
}
