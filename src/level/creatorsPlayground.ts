/**
 * Native TypeScript definition of "Sunpetal Meadow — Grand Gauntlet" —
 * A Super Mango Whimsy Kishōtenketsu 5-Act Course (10 screens, 4000px wide).
 * Still exported as CREATORS_PLAYGROUND with id '00_sandbox_01' for full compatibility.
 */
import type { LevelData } from './types';

export const CREATORS_PLAYGROUND: LevelData = {
  id: '00_sandbox_01',
  world: 1,
  phaseCode: '1-5',
  difficulty: 5,
  defaultLighting: 'alpenglow_sunset',
  name: 'Sunpetal Grand Gauntlet',
  description:
    'Phase 1-5 Finale: A sweeping 5-act, 10-screen Whimsy gauntlet — sunlit terraces, twin-pier suspension bridges, Timber Mill saws & cyan geysers, Pendulum Spire & orbiting spike rails, a twilight Whimsy Bloom wave canyon, and a Skyforge viaduct finale.',
  par_time: 85,
  screen_count: 10,
  player_start_x: 64.0,
  player_start_y: 252.0,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  // Left border waterfall (0) + 7 interior Waterfall Gaps across Acts 1–5 (max 8 shader water gaps)
  floor_gaps: [0, 384, 640, 1184, 1744, 2304, 2672, 3248],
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
    // Act 2B: Horizontal moving-platform steel rail spanning Cyan Geyser Gorge (1232..1392)
    { layout: 'HORIZ', x: 1232, y: 176, w: 10, h: 1, end_cap: 1 },
    // Act 3: Rectangular steel rail orbiting Big Whimsy Coin #2 above the crumble chain (1832..1928)
    { layout: 'RECT', x: 1832, y: 76, w: 6, h: 4, end_cap: 1 },
    // Act 5: Vertical elevator rail lifting Mango beside the Skyforge Ember Geyser (3304, y=124..236)
    { layout: 'VERT', x: 3304, y: 124, w: 1, h: 7, end_cap: 1 },
  ],
  platforms: [
    // Act 1 — Playable front-lane stepped clay terrace (144..288, top y=220)
    { x: 144.0, tile_height: 1, tile_width: 3, surface: 'terrace' },

    // Act 2A — High-route climbable pillar (468..516, top y=172) -> Suspension Bridge #1
    { x: 468.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    // Act 2A — Twin recessed support Pillar #1B (592..640, top y=172) anchoring Suspension Bridge #1's right posts
    { x: 592.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    // Act 2A — Elevated Vista Terrace (752..848, top y=172) & Checkpoint #1 Plateau (848..992, top y=220)
    { x: 752.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 848.0, tile_height: 1, tile_width: 3, surface: 'terrace' },

    // Act 2B — Timber Mill Saw Terrace (1032..1176, top y=172) & Mill Exit Terrace (1464..1560, top y=220)
    { x: 1032.0, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 1464.0, tile_height: 1, tile_width: 2, surface: 'terrace' },

    // Act 3 — Pendulum Spire Approach (1584..1632, top y=172) -> 3-Tile Grand Spire (1696..1744, top y=124)
    { x: 1584.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1696.0, tile_height: 3, tile_width: 1, surface: 'terrace' },
    // Act 3 — Twin recessed piers for Spinning-Axe Suspension Bridge #2 (1976..2024 & 2120..2168, top y=172)
    { x: 1976.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 2120.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    // Act 3 — Checkpoint #2 Sanctuary Plateau (2192..2288, top y=220)
    { x: 2192.0, tile_height: 1, tile_width: 2, surface: 'terrace' },

    // Act 4 — Whimsy Seed Shrine stepped approach (2992..3040 top y=220 -> 3040..3136 top y=172)
    { x: 2992.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 3040.0, tile_height: 2, tile_width: 2, surface: 'terrace' },

    // Act 5 — Skyforge Saw Terrace (3364..3508, top y=172)
    { x: 3364.0, tile_height: 2, tile_width: 3, surface: 'terrace' },
    // Act 5 — Grand Viaduct Finale piers (3572..3620 & 3748..3796, top y=172) + Stepped Finale Stairs (3844..3988)
    { x: 3572.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 3748.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 3844.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 3892.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
  ],
  coins: [
    // Act 1 — Parabolic 5-coin jump arc clearing both the signpost and Terrace #0's patrolling spider
    { x: 112.0, y: 214.0 },
    { x: 140.0, y: 174.0 },
    { x: 174.0, y: 158.0 },
    { x: 212.0, y: 158.0 },
    { x: 248.0, y: 174.0 },

    // Act 2A — Bridge #1 & High-route skill arc
    { x: 538.0, y: 142.0 },
    { x: 566.0, y: 142.0 },
    { x: 616.0, y: 118.0 },
    { x: 660.0, y: 88.0 },
    { x: 698.0, y: 118.0 },
    // Act 2A — Low-route welcoming coins
    { x: 432.0, y: 224.0 },
    { x: 558.0, y: 210.0 },

    // Act 2B — Timber Mill Saw jump arc & Moving Rail Gorge guide coins
    { x: 1068.0, y: 118.0 },
    { x: 1100.0, y: 98.0 },
    { x: 1132.0, y: 118.0 },
    { x: 1200.0, y: 132.0 },
    { x: 1260.0, y: 132.0 },
    { x: 1312.0, y: 132.0 },
    { x: 1364.0, y: 132.0 },
    { x: 1480.0, y: 184.0 },

    // Act 3 — Pendulum Spire leap, crumble chain & Spinning-Axe Bridge #2 arc
    { x: 1608.0, y: 136.0 },
    { x: 1656.0, y: 92.0 },
    { x: 1712.0, y: 88.0 },
    { x: 1804.0, y: 128.0 },
    { x: 1924.0, y: 108.0 },
    { x: 2040.0, y: 134.0 },
    { x: 2076.0, y: 96.0 },
    { x: 2112.0, y: 134.0 },

    // Act 4 — Rainbow Whimsy-wave coin arc clearing all 4 WONDER_WAVE crests across Waterfall Canyon
    { x: 2504.0, y: 140.0 },
    { x: 2560.0, y: 120.0 },
    { x: 2624.0, y: 108.0 },
    { x: 2688.0, y: 112.0 },
    { x: 2754.0, y: 106.0 },
    { x: 2820.0, y: 112.0 },
    { x: 2888.0, y: 112.0 },
    { x: 3008.0, y: 182.0 },

    // Act 5 — Ember Geyser Elevator ascent, Skyforge Terrace flanks & Viaduct Finale arc
    { x: 3260.0, y: 176.0 },
    { x: 3304.0, y: 136.0 },
    { x: 3384.0, y: 136.0 },
    { x: 3482.0, y: 136.0 },
    { x: 3656.0, y: 142.0 },
    { x: 3700.0, y: 142.0 },
    { x: 3824.0, y: 152.0 },
    { x: 3864.0, y: 124.0 },
  ],
  star_yellows: [
    { x: 792.0, y: 130.0 },
    { x: 2266.0, y: 178.0 },
    { x: 2832.0, y: 218.0 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    // Big Whimsy Coin #1 (1/3): Act 1 above Static Float Platform #0 beside Gap 1 Fish #0
    { id: 1, x: 432.0, y: 126.0 },
    // Big Whimsy Coin #2 (2/3): Act 3 eye of the rectangular steel rail & orbiting Spike Block!
    { id: 2, x: 1872.0, y: 98.0 },
    // Big Whimsy Coin #3 (3/3): Act 4 crowning peak of Whimsy Wave Canyon
    { id: 3, x: 2750.0, y: 58.0 },
  ],
  wonder_buds: [
    // Act 1: 5-coin fountain pop
    { x: 306.0, y: 232.0, reward: 'coins' },
    // Act 2A Low Route: spring bounce pop over Waterfall Gap 2
    { x: 616.0, y: 232.0, reward: 'bounce' },
    // Act 4 Whimsy Entry: golden confetti sparkle pop
    { x: 2448.0, y: 232.0, reward: 'sparkle' },
    // Act 4 Wave Canyon Floor: recovery bounce pop back up onto the Whimsy wave surge
    { x: 2584.0, y: 232.0, reward: 'bounce' },
  ],
  wonder_flower: { x: 2392.0, y: 216.0 },
  wonder_seed: { x: 3088.0, y: 124.0 },
  secret_stashes: [],
  last_star: {
    x: 3900.0,
    y: 92.0,
  },
  spiders: [
    // Act 1: gentle patrol spider on Terrace #0
    { x: 188.0, vx: 42.0, patrol_x0: 148.0, patrol_x1: 282.0, frame_index: 0 },
    // Act 2B: lower-lane spider beneath Moving Rail #0 (clear of Gap 3 & Green Bouncepad #1)
    { x: 1280.0, vx: 46.0, patrol_x0: 1232.0, patrol_x1: 1384.0, frame_index: 1 },
    // Act 5: lower-meadow patrol spider beneath Viaduct Bridge #3
    { x: 3628.0, vx: -44.0, patrol_x0: 3612.0, patrol_x1: 3716.0, frame_index: 1 },
  ],
  jumping_spiders: [
    // Act 2A Low Route: between Pillar #1 and Whimsy Bud #1 / Gap 2
    { x: 514.0, vx: 52.0, patrol_x0: 506.0, patrol_x1: 626.0 },
    // Act 3 Low Route: nimble jumping spider patrolling beneath Spinning-Axe Bridge #2
    { x: 2020.0, vx: -54.0, patrol_x0: 1996.0, patrol_x1: 2136.0 },
  ],
  birds: [
    { x: 240.0, base_y: 66.0, vx: 44.0, patrol_x0: 80.0, patrol_x1: 820.0, frame_index: 0 },
    { x: 1360.0, base_y: 62.0, vx: -48.0, patrol_x0: 1040.0, patrol_x1: 1720.0, frame_index: 1 },
    { x: 2100.0, base_y: 56.0, vx: 52.0, patrol_x0: 1780.0, patrol_x1: 2480.0, frame_index: 0 },
  ],
  faster_birds: [
    { x: 2740.0, base_y: 48.0, vx: -72.0, patrol_x0: 2360.0, patrol_x1: 3160.0, frame_index: 0 },
    { x: 3680.0, base_y: 44.0, vx: 76.0, patrol_x0: 3320.0, patrol_x1: 3920.0, frame_index: 1 },
  ],
  // 5 leaping fish bound 1-to-1 to Waterfall Gaps 1, 2, 4, 5, 6 (Gaps 3 & 7 host cyan & fire geyser flames!)
  fish: [
    { x: 394.0, vx: 38.0, patrol_x0: 388.0, patrol_x1: 400.0 },
    { x: 656.0, vx: -38.0, patrol_x0: 644.0, patrol_x1: 668.0 },
    { x: 1760.0, vx: 40.0, patrol_x0: 1748.0, patrol_x1: 1772.0 },
  ],
  faster_fish: [
    { x: 2320.0, vx: 48.0, patrol_x0: 2308.0, patrol_x1: 2332.0 },
    { x: 2688.0, vx: -48.0, patrol_x0: 2676.0, patrol_x1: 2700.0 },
  ],
  // Escalating Acts 2B–5 hazards: Timber Mill Saws, Pendulum & Spinning Axes, Orbiting Spike Cube, Skyforge Spikes, Cyan & Ember Geysers
  axe_traps: [
    { pillar_x: 1648.0, y: 124.0, mode: 'PENDULUM' },
    { pillar_x: 2048.0, y: 124.0, mode: 'SPIN' },
  ],
  circular_saws: [
    { x: 1076.0, y: 140.0, patrol_x0: 1052.0, patrol_x1: 1144.0, direction: 1 },
    { x: 3412.0, y: 140.0, patrol_x0: 3392.0, patrol_x1: 3476.0, direction: -1 },
  ],
  spike_rows: [],
  spike_platforms: [{ x: 3416.0, y: 84.0, tile_count: 3 }],
  spike_blocks: [{ rail_index: 1, t_offset: 0.0, speed: 3.0 }],
  blue_flames: [{ x: 1184.0 }],
  fire_flames: [{ x: 3248.0 }],
  float_platforms: [
    // Act 1: Static platform beside Gap 1 Fish #0
    { mode: 'STATIC', x: 416.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    // Act 2A High Route: Crumble platform over Waterfall Gap 2
    { mode: 'CRUMBLE', x: 652.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    // Act 2B: Horizontal Rail platform gliding across Cyan Geyser Gorge
    { mode: 'RAIL', x: 1248.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 1.0, speed: 2.6 },
    // Act 3: Double Crumble bridge chain beneath the orbiting Spike Block
    { mode: 'CRUMBLE', x: 1784.0, y: 164.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    { mode: 'CRUMBLE', x: 1876.0, y: 148.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    // Act 4 Whimsy Bloom Surge: 4 musical surging WONDER_WAVE platforms spanning Waterfall Canyon
    { mode: 'WONDER_WAVE', x: 2480.0, y: 186.0, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2600.0, y: 166.0, tile_count: 4, rail_index: 0, t_offset: 1.2, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2728.0, y: 174.0, tile_count: 4, rail_index: 0, t_offset: 2.4, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 2856.0, y: 158.0, tile_count: 4, rail_index: 0, t_offset: 3.6, speed: 2.2 },
    // Act 5: Vertical Rail elevator platform rising beside Skyforge Ember Geyser
    { mode: 'RAIL', x: 3288.0, y: 192.0, tile_count: 3, rail_index: 2, t_offset: 3.0, speed: 2.3 },
  ],
  bridges: [
    // Act 2A High Route: Suspension Bridge #1 anchored cleanly on Pillar #1 (468..516) & Pillar #1B (592..640)
    { x: 516.0, y: 172.0, brick_count: 5 },
    // Act 3 Spinning-Axe Bridge #2 anchored cleanly on Pillars 9 & 10 (1976..2024 & 2120..2168)
    { x: 2024.0, y: 172.0, brick_count: 6 },
    // Act 5 Viaduct Finale: Suspension Bridge #3
    { x: 3620.0, y: 172.0, brick_count: 8 },
  ],
  bouncepads_small: [
    { x: 334.0, launch_vy: -410.0, pad_type: 'GREEN' },
    { x: 1404.0, launch_vy: -410.0, pad_type: 'GREEN' },
  ],
  bouncepads_medium: [
    { x: 702.0, launch_vy: -510.0, pad_type: 'WOOD' },
    { x: 1916.0, launch_vy: -510.0, pad_type: 'WOOD' },
  ],
  bouncepads_high: [{ x: 3796.0, launch_vy: -620.0, pad_type: 'RED' }],
  vines: [
    { x: 476.0, y: 172.0, tile_count: 3 },
    { x: 1592.0, y: 172.0, tile_count: 3 },
    { x: 3580.0, y: 172.0, tile_count: 3 },
  ],
  ladders: [
    { x: 1006.0, y: 172.0, tile_count: 8 },
    { x: 3340.0, y: 172.0, tile_count: 8 },
  ],
  ropes: [{ x: 3756.0, y: 172.0, tile_count: 3 }],
  checkpoints: [
    { x: 940.0, y: 220.0 },
    { x: 2236.0, y: 220.0 },
    { x: 3188.0, y: 252.0 },
  ],
};

export default CREATORS_PLAYGROUND;
