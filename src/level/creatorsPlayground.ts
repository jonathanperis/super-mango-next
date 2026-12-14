/**
 * Native TypeScript definition of "Sunpetal Meadow" —
 * A Super Mango Whimsy Kishōtenketsu 4-Act Course (5 screens, 2000px wide).
 * Still exported as CREATORS_PLAYGROUND with id '00_sandbox_01' for full compatibility.
 */
import type { LevelData } from './types';

export const CREATORS_PLAYGROUND: LevelData = {
  id: '00_sandbox_01',
  name: 'Sunpetal Meadow',
  description:
    'A joyful 4-act Whimsy meadow — stepped clay terraces, pop-up Whimsy Buds, split bridge routes, a twilight Whimsy Flower wave surge, and a soaring viaduct finale.',
  par_time: 42,
  screen_count: 5,
  player_start_x: 64.0,
  player_start_y: 252.0,
  initial_hearts: 3,
  initial_lives: 3,
  score_per_life: 1000,
  coin_score: 100,
  // Left border waterfall (0) + 4 interior Waterfall Gaps across Acts 1–3
  floor_gaps: [0, 384, 640, 1088, 1344],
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
  rails: [],
  platforms: [
    // Act 1 — Playable front-lane stepped clay terrace (144..288, top y=220)
    { x: 144.0, tile_height: 1, tile_width: 3, surface: 'terrace' },

    // Act 2 — High-route climbable pillar (468..516, top y=172) -> Suspension Bridge #1
    { x: 468.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    // Act 2 — Elevated Vista Terrace (752..848, top y=172) & Checkpoint Plateau (848..992, top y=220)
    { x: 752.0, tile_height: 2, tile_width: 2, surface: 'terrace' },
    { x: 848.0, tile_height: 1, tile_width: 3, surface: 'terrace' },

    // Act 3 — Wonder Seed Shrine stepped approach (1408..1456 top y=220 -> 1456..1552 top y=172)
    { x: 1408.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 1456.0, tile_height: 2, tile_width: 2, surface: 'terrace' },

    // Act 4 — Joyful Viaduct Finale piers (1572..1620 & 1748..1796) + Stepped Finale Stairs (1844..1988)
    { x: 1572.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1748.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 1844.0, tile_height: 1, tile_width: 1, surface: 'terrace' },
    { x: 1892.0, tile_height: 2, tile_width: 2, surface: 'terrace' },

    // Act 2 — Twin recessed support Pillar #1B (592..640, top y=172) anchoring Suspension Bridge #1's right posts (flush with Gap 2!)
    // Appended at index 10 so existing indices 0..9 stay 100% stable; recessed in 2.5D depth behind Bud #1 (x=616) & foreground lane!
    { x: 592.0, tile_height: 2, tile_width: 1, surface: 'pillar' },
  ],
  coins: [
    // Act 1 — Parabolic 5-coin jump arc clearing both the signpost and Terrace #1's patrolling spider
    { x: 112.0, y: 214.0 },
    { x: 140.0, y: 174.0 },
    { x: 174.0, y: 158.0 },
    { x: 212.0, y: 158.0 },
    { x: 248.0, y: 174.0 },

    // Act 2 — Bridge #1 & High-route symmetric skill ring framing Big Whimsy Coin #2
    { x: 538.0, y: 142.0 },
    { x: 566.0, y: 142.0 },
    { x: 622.0, y: 122.0 },
    { x: 660.0, y: 88.0 },
    { x: 698.0, y: 122.0 },

    // Act 2 — Low-route welcoming coins (clear of Pillar #1 vine wall & floating cleanly between jumping spider and Bridge #1)
    { x: 432.0, y: 224.0 },
    { x: 558.0, y: 210.0 },

    // Act 3 — Rainbow Whimsy-wave coin arc clearing all WONDER_WAVE platform crests across Waterfall Canyon
    { x: 1100.0, y: 134.0 },
    { x: 1160.0, y: 116.0 },
    { x: 1220.0, y: 108.0 },
    { x: 1288.0, y: 116.0 },
    { x: 1356.0, y: 118.0 },

    // Act 4 — Viaduct bridge & finale leap arc toward Goal Star
    { x: 1656.0, y: 142.0 },
    { x: 1700.0, y: 142.0 },
    { x: 1824.0, y: 152.0 },
    { x: 1864.0, y: 124.0 },
  ],
  star_yellows: [
    { x: 792.0, y: 130.0 },
    { x: 1272.0, y: 218.0 },
  ],
  star_greens: [],
  star_reds: [],
  wonder_coins: [
    // Big Whimsy Coin #1 (1/3): centered cleanly above Static Float Platform #0 (416..464) beside Gap 1 Fish #0
    { id: 1, x: 432.0, y: 126.0 },
    // Big Whimsy Coin #2 (2/3): centered inside Act 2 high-route skill coin ring
    { id: 2, x: 656.0, y: 124.0 },
    // Big Whimsy Coin #3 (3/3): crowning peak of Act 3 Whimsy Wave surge cleanly above C14
    { id: 3, x: 1220.0, y: 58.0 },
  ],
  wonder_buds: [
    // Act 1: 5-coin fountain pop!
    { x: 306.0, y: 232.0, reward: 'coins' },
    // Act 2 Low Route: joyful spring bounce pop over Waterfall Gap 2 (cleanly clear of jumping spider & Gap 2!)
    { x: 616.0, y: 232.0, reward: 'bounce' },
    // Act 3 Waterfall Canyon Meadow: golden confetti sparkle pop (cleanly clear of Gap 3 & Health Star!)
    { x: 1184.0, y: 232.0, reward: 'sparkle' },
  ],
  wonder_flower: { x: 1020.0, y: 216.0 },
  wonder_seed: { x: 1504.0, y: 124.0 },
  secret_stashes: [],
  last_star: {
    x: 1900.0,
    y: 92.0,
  },
  spiders: [
    // Act 1: gentle patrol spider right on top of Terrace #1
    { x: 188.0, vx: 42.0, patrol_x0: 148.0, patrol_x1: 282.0, frame_index: 0 },
    // Act 4: meadow patrol spider cleanly along the lower meadow beneath solid Bridge #2 (clear of Vine #1 & Rope #0)
    { x: 1628.0, vx: -44.0, patrol_x0: 1612.0, patrol_x1: 1716.0, frame_index: 1 },
  ],
  jumping_spiders: [
    // Act 2 Low Route: playful jumping spider widened cleanly between Pillar #1 (516) & Whimsy Bud (616) / Gap 2 (640)
    { x: 514.0, vx: 52.0, patrol_x0: 506.0, patrol_x1: 626.0 },
  ],
  birds: [
    { x: 240.0, base_y: 66.0, vx: 44.0, patrol_x0: 80.0, patrol_x1: 820.0, frame_index: 0 },
    { x: 1180.0, base_y: 64.0, vx: -46.0, patrol_x0: 960.0, patrol_x1: 1640.0, frame_index: 1 },
  ],
  faster_birds: [
    { x: 1380.0, base_y: 44.0, vx: 76.0, patrol_x0: 1040.0, patrol_x1: 1920.0, frame_index: 0 },
  ],
  // 4 leaping fish bound 1-to-1 to the 4 interior waterfall gaps [384, 640, 1088, 1344]
  fish: [
    // Breaches cleanly at x=394 in open sky beside Static Float Platform #0 (416..464) — zero underside bonks!
    { x: 394.0, vx: 38.0, patrol_x0: 388.0, patrol_x1: 400.0 },
    { x: 656.0, vx: -38.0, patrol_x0: 644.0, patrol_x1: 668.0 },
  ],
  faster_fish: [
    { x: 1104.0, vx: 48.0, patrol_x0: 1092.0, patrol_x1: 1116.0 },
    { x: 1360.0, vx: -48.0, patrol_x0: 1348.0, patrol_x1: 1372.0 },
  ],
  // Joyful World 1-1 Wonder course — zero harsh legacy saws, axes, spikes, or flames!
  axe_traps: [],
  circular_saws: [],
  spike_rows: [],
  spike_platforms: [],
  spike_blocks: [],
  blue_flames: [],
  fire_flames: [],
  float_platforms: [
    // Act 1: elevated platform flush with Gap 1's right lip (416..464) holding Big Whimsy Coin #1 — 100% open sky over Gap 1 Fish #0!
    { mode: 'STATIC', x: 416.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    // Act 2 High Route: crumble canopy platform over Waterfall Gap 2 (cleanly clear of Pillar #1B overhang 645.1 & Wood Bouncepad 702!)
    { mode: 'CRUMBLE', x: 652.0, y: 168.0, tile_count: 3, rail_index: 0, t_offset: 0.0, speed: 0.0 },
    // Act 3 Whimsy Twist: 3 musical surging WONDER_WAVE platforms cleanly clearing Waterfall Canyon grass lips!
    { mode: 'WONDER_WAVE', x: 1076.0, y: 186.0, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 1196.0, y: 168.0, tile_count: 4, rail_index: 0, t_offset: 1.4, speed: 2.2 },
    { mode: 'WONDER_WAVE', x: 1332.0, y: 176.0, tile_count: 4, rail_index: 0, t_offset: 2.8, speed: 2.2 },
  ],
  bridges: [
    // Act 2 High Route: Suspension Bridge #1 anchored cleanly on twin recessed piers (Pillar #1 468..516 & Pillar #1B 592..640)
    { x: 516.0, y: 172.0, brick_count: 5 },
    // Act 4 Viaduct Finale: Suspension Bridge #2
    { x: 1620.0, y: 172.0, brick_count: 8 },
  ],
  bouncepads_small: [{ x: 334.0, launch_vy: -410.0, pad_type: 'GREEN' }],
  bouncepads_medium: [{ x: 702.0, launch_vy: -510.0, pad_type: 'WOOD' }],
  bouncepads_high: [{ x: 1796.0, launch_vy: -620.0, pad_type: 'RED' }],
  vines: [
    { x: 476.0, y: 172.0, tile_count: 3 },
    { x: 1580.0, y: 172.0, tile_count: 3 },
  ],
  ladders: [],
  ropes: [{ x: 1756.0, y: 172.0, tile_count: 3 }],
  checkpoints: [{ x: 940.0, y: 220.0 }],
};

export default CREATORS_PLAYGROUND;
