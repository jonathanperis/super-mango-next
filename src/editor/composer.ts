/**
 * Wave 5A Procedural Kishotenketsu Challenge Segment Composer & Full-Course Recipes
 * for Super Mango Whimsy Studio.
 *
 * Provides 6 mathematically validated 2-screen (800px) challenge acts, safe level
 * appending (WebGL <= 8 floor_gaps cap, rail_index remapping, unique Wonder IDs,
 * fish/flame gap sync, Goal Star advancement, and PhysicsWorld clearance resolution),
 * plus 3 one-click full-course recipes.
 */
import { createBlankLevel } from '../level/codec';
import {
  BRIDGE_TILE_W,
  FLOAT_PLATFORM_PIECE_W,
  FLOOR_GAP_W,
  FLOOR_Y,
  GAME_W,
  RAIL_TILE_W,
  SPIKE_TILE_W,
  TILE_SIZE,
  screenCount,
} from '../level/coordinates';
import type {
  FishData,
  FloatPlatformData,
  LevelData,
  LightingPreset,
  Point2D,
} from '../level/types';
import { PhysicsWorld } from '../physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../physics/validator';
import { DEFAULT_NULL_PHYSICS, cloneLevelData } from './catalog';

export type ComposerSegmentId =
  | 'meadow_intro'
  | 'twin_pier_gorge'
  | 'timber_saw_mill'
  | 'pendulum_spire'
  | 'whimsy_canyon'
  | 'skyforge_finale';

export type CourseRecipeId = 'sprint_4' | 'classic_6' | 'gauntlet_10';

export interface ComposerSegmentSpec {
  id: ComposerSegmentId;
  name: string;
  subtitle: string;
  actTag: string;
  screens: number;
  difficulty: 1 | 2 | 3 | 4 | 5;
  accentColor: string;
  build(offsetX: number): Partial<LevelData>;
}

export interface AppendSegmentResult {
  level: LevelData;
  addedCount: number;
  skippedGaps: number;
  startX: number;
  endX: number;
}

export interface CourseRecipeSpec {
  id: CourseRecipeId;
  name: string;
  subtitle: string;
  segments: readonly ComposerSegmentId[];
  parTime: number;
  difficulty: 1 | 2 | 3 | 4 | 5;
  defaultLighting: LightingPreset;
}

const MAX_SCREENS = 20;
const MAX_WATER_GAPS = 8;

export const COMPOSER_SEGMENTS: readonly ComposerSegmentSpec[] = [
  {
    id: 'meadow_intro',
    name: 'Sunlit Meadow Intro',
    subtitle: 'Low welcoming clay terraces, parabolic coin arcs, Teal Beetle patrol, Green Bouncepad & Whimsy Bud.',
    actTag: 'ACT I · INTRO',
    screens: 2,
    difficulty: 1,
    accentColor: '#58C446',
    build(offsetX: number): Partial<LevelData> {
      return {
        platforms: [
          { x: offsetX + 144, tile_height: 1, tile_width: 3, surface: 'terrace' },
          { x: offsetX + 448, tile_height: 1, tile_width: 3, surface: 'terrace' },
        ],
        coins: [
          { x: offsetX + 144, y: 176 },
          { x: offsetX + 180, y: 158 },
          { x: offsetX + 216, y: 154 },
          { x: offsetX + 252, y: 158 },
          { x: offsetX + 280, y: 176 },
          { x: offsetX + 320, y: 148 },
          { x: offsetX + 384, y: 148 },
          { x: offsetX + 464, y: 176 },
          { x: offsetX + 512, y: 160 },
          { x: offsetX + 560, y: 176 },
        ],
        spiders: [
          {
            x: offsetX + 184,
            vx: 40,
            patrol_x0: offsetX + 152,
            patrol_x1: offsetX + 280,
            frame_index: 0,
          },
        ],
        bouncepads_small: [{ x: offsetX + 336, launch_vy: -410, pad_type: 'GREEN' }],
        wonder_buds: [{ x: offsetX + 640, y: 232, reward: 'coins' }],
        wonder_coins: [{ id: 1, x: offsetX + 348, y: 96 }],
        checkpoints: [{ x: offsetX + 716, y: FLOOR_Y }],
      };
    },
  },
  {
    id: 'twin_pier_gorge',
    name: 'Twin-Pier Waterfall Gorge',
    subtitle: 'Waterfall river gap with Leaping Fish & Cyan Geyser beside a Twin-Pier Suspension Bridge.',
    actTag: 'ACT II · GORGE',
    screens: 2,
    difficulty: 2,
    accentColor: '#2EC8FF',
    build(offsetX: number): Partial<LevelData> {
      return {
        floor_gaps: [offsetX + 128, offsetX + 544],
        platforms: [
          { x: offsetX + 224, tile_height: 2, tile_width: 1, surface: 'pillar' },
          { x: offsetX + 416, tile_height: 2, tile_width: 1, surface: 'pillar' },
          { x: offsetX + 624, tile_height: 1, tile_width: 2, surface: 'terrace' },
        ],
        bridges: [{ x: offsetX + 272, y: 172, brick_count: 9 }],
        vines: [{ x: offsetX + 232, y: 172, tile_count: 3 }],
        ropes: [{ x: offsetX + 424, y: 172, tile_count: 3 }],
        fish: [
          {
            x: offsetX + 144,
            vx: 38,
            patrol_x0: offsetX + 132,
            patrol_x1: offsetX + 156,
          },
        ],
        blue_flames: [{ x: offsetX + 544 }],
        jumping_spiders: [
          {
            x: offsetX + 320,
            vx: 46,
            patrol_x0: offsetX + 280,
            patrol_x1: offsetX + 408,
          },
        ],
        bouncepads_small: [{ x: offsetX + 492, launch_vy: -410, pad_type: 'GREEN' }],
        wonder_buds: [{ x: offsetX + 64, y: 232, reward: 'bounce' }],
        coins: [
          { x: offsetX + 112, y: 192 },
          { x: offsetX + 136, y: 176 },
          { x: offsetX + 160, y: 192 },
          { x: offsetX + 288, y: 140 },
          { x: offsetX + 384, y: 140 },
          { x: offsetX + 528, y: 144 },
          { x: offsetX + 556, y: 126 },
          { x: offsetX + 584, y: 144 },
        ],
        wonder_coins: [{ id: 1, x: offsetX + 332, y: 96 }],
      };
    },
  },
  {
    id: 'timber_saw_mill',
    name: 'Timber Saw Mill',
    subtitle: 'Stepped saw terrace, Circular Saw patrol, horizontal steel rail trolley over hazard canyon & Heal Star.',
    actTag: 'ACT III · SAWMILL',
    screens: 2,
    difficulty: 3,
    accentColor: '#94A3B8',
    build(offsetX: number): Partial<LevelData> {
      return {
        floor_gaps: [offsetX + 368],
        rails: [{ layout: 'HORIZ', x: offsetX + 360, y: 176, w: 11, h: 1, end_cap: 1 }],
        platforms: [
          { x: offsetX + 48, tile_height: 1, tile_width: 2, surface: 'terrace' },
          { x: offsetX + 168, tile_height: 2, tile_width: 3, surface: 'terrace' },
          { x: offsetX + 568, tile_height: 1, tile_width: 3, surface: 'terrace' },
        ],
        ladders: [{ x: offsetX + 148, y: 172, tile_count: 8 }],
        circular_saws: [
          {
            x: offsetX + 224,
            y: 140,
            patrol_x0: offsetX + 188,
            patrol_x1: offsetX + 292,
            direction: 1,
          },
        ],
        float_platforms: [
          {
            mode: 'RAIL',
            x: offsetX + 360,
            y: 176,
            tile_count: 3,
            rail_index: 0,
            t_offset: 1.0,
            speed: 2.5,
          },
        ],
        spike_rows: [{ x: offsetX + 432, y: 236, tile_count: 3 }],
        blue_flames: [{ x: offsetX + 368 }],
        bouncepads_small: [{ x: offsetX + 504, launch_vy: -410, pad_type: 'GREEN' }],
        star_yellows: [{ x: offsetX + 632, y: 184 }],
        checkpoints: [{ x: offsetX + 696, y: 220 }],
        coins: [
          { x: offsetX + 196, y: 116 },
          { x: offsetX + 232, y: 94 },
          { x: offsetX + 268, y: 116 },
          { x: offsetX + 392, y: 132 },
          { x: offsetX + 448, y: 132 },
          { x: offsetX + 504, y: 132 },
          { x: offsetX + 584, y: 182 },
          { x: offsetX + 668, y: 182 },
        ],
      };
    },
  },
  {
    id: 'pendulum_spire',
    name: 'Pendulum Grand Spire',
    subtitle: '3-tile tall Spire with floor-to-top vine climb, orbiting RECT Spike Block & crumble stone chain.',
    actTag: 'ACT IV · SPIRE',
    screens: 2,
    difficulty: 4,
    accentColor: '#C8A252',
    build(offsetX: number): Partial<LevelData> {
      return {
        floor_gaps: [offsetX + 384],
        rails: [{ layout: 'RECT', x: offsetX + 272, y: 76, w: 6, h: 4, end_cap: 1 }],
        platforms: [
          { x: offsetX + 48, tile_height: 1, tile_width: 1, surface: 'terrace' },
          { x: offsetX + 128, tile_height: 3, tile_width: 1, surface: 'terrace' },
          { x: offsetX + 584, tile_height: 1, tile_width: 3, surface: 'terrace' },
        ],
        vines: [{ x: offsetX + 112, y: 124, tile_count: 6 }],
        axe_traps: [{ pillar_x: offsetX + 184, y: 124, mode: 'PENDULUM' }],
        spike_blocks: [{ rail_index: 0, t_offset: 0, speed: 2.8 }],
        float_platforms: [
          { mode: 'CRUMBLE', x: offsetX + 232, y: 164, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
          { mode: 'CRUMBLE', x: offsetX + 324, y: 156, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
          { mode: 'CRUMBLE', x: offsetX + 420, y: 168, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
        ],
        fish: [
          {
            x: offsetX + 400,
            vx: 38,
            patrol_x0: offsetX + 388,
            patrol_x1: offsetX + 412,
          },
        ],
        bouncepads_medium: [{ x: offsetX + 492, launch_vy: -510, pad_type: 'WOOD' }],
        wonder_coins: [{ id: 1, x: offsetX + 308, y: 96 }],
        coins: [
          { x: offsetX + 144, y: 88 },
          { x: offsetX + 248, y: 128 },
          { x: offsetX + 436, y: 132 },
          { x: offsetX + 616, y: 180 },
          { x: offsetX + 664, y: 180 },
        ],
      };
    },
  },
  {
    id: 'whimsy_canyon',
    name: 'Whimsy Bloom Canyon',
    subtitle: 'Whimsy Flower awakening a rainbow WONDER_WAVE island surge leading to a Whimsy Seed shrine.',
    actTag: 'ACT V · WHIMSY',
    screens: 2,
    difficulty: 4,
    accentColor: '#3EF0FF',
    build(offsetX: number): Partial<LevelData> {
      return {
        floor_gaps: [offsetX + 320],
        wonder_flower: { x: offsetX + 56, y: 216 },
        wonder_buds: [
          { x: offsetX + 112, y: 232, reward: 'sparkle' },
          { x: offsetX + 244, y: 232, reward: 'bounce' },
        ],
        float_platforms: [
          { mode: 'WONDER_WAVE', x: offsetX + 148, y: 184, tile_count: 4, rail_index: 0, t_offset: 0.0, speed: 2.2 },
          { mode: 'WONDER_WAVE', x: offsetX + 264, y: 166, tile_count: 4, rail_index: 0, t_offset: 1.2, speed: 2.2 },
          { mode: 'WONDER_WAVE', x: offsetX + 380, y: 172, tile_count: 4, rail_index: 0, t_offset: 2.4, speed: 2.2 },
          { mode: 'WONDER_WAVE', x: offsetX + 496, y: 160, tile_count: 4, rail_index: 0, t_offset: 3.6, speed: 2.2 },
        ],
        faster_fish: [
          {
            x: offsetX + 336,
            vx: -46,
            patrol_x0: offsetX + 324,
            patrol_x1: offsetX + 348,
          },
        ],
        faster_birds: [
          {
            x: offsetX + 400,
            base_y: 48,
            vx: -68,
            patrol_x0: offsetX + 120,
            patrol_x1: offsetX + 740,
            frame_index: 0,
          },
        ],
        platforms: [
          { x: offsetX + 592, tile_height: 1, tile_width: 1, surface: 'terrace' },
          { x: offsetX + 640, tile_height: 2, tile_width: 2, surface: 'terrace' },
          { x: offsetX + 736, tile_height: 1, tile_width: 1, surface: 'terrace' },
        ],
        wonder_seed: { x: offsetX + 676, y: 128 },
        wonder_coins: [{ id: 1, x: offsetX + 340, y: 74 }],
        coins: [
          { x: offsetX + 172, y: 136 },
          { x: offsetX + 230, y: 118 },
          { x: offsetX + 288, y: 116 },
          { x: offsetX + 404, y: 116 },
          { x: offsetX + 520, y: 116 },
          { x: offsetX + 608, y: 180 },
        ],
      };
    },
  },
  {
    id: 'skyforge_finale',
    name: 'Skyforge Viaduct Finale',
    subtitle: 'Ember geyser elevator, double spring crescendo, Twin-Pier Goal Viaduct & Stepped Goal Stairs.',
    actTag: 'ACT VI · FINALE',
    screens: 2,
    difficulty: 5,
    accentColor: '#FF6B1A',
    build(offsetX: number): Partial<LevelData> {
      return {
        floor_gaps: [offsetX + 64],
        fire_flames: [{ x: offsetX + 64 }],
        checkpoints: [{ x: offsetX + 24, y: FLOOR_Y }],
        rails: [{ layout: 'VERT', x: offsetX + 120, y: 124, w: 1, h: 7, end_cap: 1 }],
        float_platforms: [
          {
            mode: 'RAIL',
            x: offsetX + 104,
            y: 172,
            tile_count: 3,
            rail_index: 0,
            t_offset: 3.0,
            speed: 2.3,
          },
        ],
        ladders: [{ x: offsetX + 160, y: 172, tile_count: 8 }],
        platforms: [
          { x: offsetX + 184, tile_height: 2, tile_width: 3, surface: 'terrace' },
          { x: offsetX + 452, tile_height: 2, tile_width: 1, surface: 'pillar' },
          { x: offsetX + 580, tile_height: 2, tile_width: 1, surface: 'pillar' },
          { x: offsetX + 656, tile_height: 1, tile_width: 1, surface: 'terrace' },
          { x: offsetX + 704, tile_height: 2, tile_width: 2, surface: 'terrace' },
        ],
        circular_saws: [
          {
            x: offsetX + 240,
            y: 140,
            patrol_x0: offsetX + 208,
            patrol_x1: offsetX + 304,
            direction: -1,
          },
        ],
        spike_platforms: [{ x: offsetX + 232, y: 84, tile_count: 3 }],
        bouncepads_medium: [{ x: offsetX + 344, launch_vy: -510, pad_type: 'WOOD' }],
        bouncepads_high: [{ x: offsetX + 396, launch_vy: -620, pad_type: 'RED' }],
        bridges: [{ x: offsetX + 500, y: 172, brick_count: 5 }],
        vines: [{ x: offsetX + 460, y: 172, tile_count: 3 }],
        ropes: [{ x: offsetX + 588, y: 172, tile_count: 3 }],
        wonder_coins: [{ id: 1, x: offsetX + 404, y: 68 }],
        star_yellows: [{ x: offsetX + 596, y: 136 }],
        coins: [
          { x: offsetX + 120, y: 132 },
          { x: offsetX + 200, y: 136 },
          { x: offsetX + 296, y: 136 },
          { x: offsetX + 516, y: 140 },
          { x: offsetX + 556, y: 140 },
          { x: offsetX + 672, y: 180 },
        ],
        last_star: { x: offsetX + 740, y: 128 },
      };
    },
  },
];

export const COURSE_RECIPES: readonly CourseRecipeSpec[] = [
  {
    id: 'sprint_4',
    name: 'Sunpetal Sprint · 4 Screens',
    subtitle: 'Breezy 4-screen dash from Sunlit Meadow terraces into the Skyforge Viaduct finale.',
    segments: ['meadow_intro', 'skyforge_finale'],
    parTime: 42,
    difficulty: 2,
    defaultLighting: 'sunny',
  },
  {
    id: 'classic_6',
    name: 'Whimsy Meadowland · 6 Screens',
    subtitle: 'Classic 6-screen Kishotenketsu arc: Meadow Intro -> Twin-Pier Gorge -> Skyforge Finale.',
    segments: ['meadow_intro', 'twin_pier_gorge', 'skyforge_finale'],
    parTime: 58,
    difficulty: 3,
    defaultLighting: 'golden_hour',
  },
  {
    id: 'gauntlet_10',
    name: 'Grand Alpine Odyssey · 10 Screens',
    subtitle: 'Full 10-screen 5-Act alpine odyssey linking Intro, Gorge, Sawmill, Whimsy Canyon & Skyforge.',
    segments: ['meadow_intro', 'twin_pier_gorge', 'timber_saw_mill', 'whimsy_canyon', 'skyforge_finale'],
    parTime: 90,
    difficulty: 5,
    defaultLighting: 'alpenglow_sunset',
  },
];

export function getComposerSegmentSpec(segmentId: ComposerSegmentId): ComposerSegmentSpec {
  const found = COMPOSER_SEGMENTS.find((s) => s.id === segmentId);
  if (!found) {
    throw new Error(`Unknown composer segment: ${String(segmentId)}`);
  }
  return found;
}

export function getCourseRecipeSpec(recipeId: CourseRecipeId): CourseRecipeSpec {
  const found = COURSE_RECIPES.find((r) => r.id === recipeId);
  if (!found) {
    throw new Error(`Unknown course recipe: ${String(recipeId)}`);
  }
  return found;
}

function ensureArrayFields(level: LevelData): LevelData {
  level.floor_gaps = Array.isArray(level.floor_gaps)
    ? level.floor_gaps.map((g) => Number(g)).filter((g) => Number.isFinite(g)).sort((a, b) => a - b)
    : [];
  level.rails = Array.isArray(level.rails) ? level.rails : [];
  level.platforms = Array.isArray(level.platforms) ? level.platforms : [];
  level.coins = Array.isArray(level.coins) ? level.coins : [];
  level.star_yellows = Array.isArray(level.star_yellows) ? level.star_yellows : [];
  level.star_greens = Array.isArray(level.star_greens) ? level.star_greens : [];
  level.star_reds = Array.isArray(level.star_reds) ? level.star_reds : [];
  level.spiders = Array.isArray(level.spiders) ? level.spiders : [];
  level.jumping_spiders = Array.isArray(level.jumping_spiders) ? level.jumping_spiders : [];
  level.birds = Array.isArray(level.birds) ? level.birds : [];
  level.faster_birds = Array.isArray(level.faster_birds) ? level.faster_birds : [];
  level.fish = Array.isArray(level.fish) ? level.fish : [];
  level.faster_fish = Array.isArray(level.faster_fish) ? level.faster_fish : [];
  level.axe_traps = Array.isArray(level.axe_traps) ? level.axe_traps : [];
  level.circular_saws = Array.isArray(level.circular_saws) ? level.circular_saws : [];
  level.spike_rows = Array.isArray(level.spike_rows) ? level.spike_rows : [];
  level.spike_platforms = Array.isArray(level.spike_platforms) ? level.spike_platforms : [];
  level.spike_blocks = Array.isArray(level.spike_blocks) ? level.spike_blocks : [];
  level.blue_flames = Array.isArray(level.blue_flames) ? level.blue_flames : [];
  level.fire_flames = Array.isArray(level.fire_flames) ? level.fire_flames : [];
  level.float_platforms = Array.isArray(level.float_platforms) ? level.float_platforms : [];
  level.bridges = Array.isArray(level.bridges) ? level.bridges : [];
  level.bouncepads_small = Array.isArray(level.bouncepads_small) ? level.bouncepads_small : [];
  level.bouncepads_medium = Array.isArray(level.bouncepads_medium) ? level.bouncepads_medium : [];
  level.bouncepads_high = Array.isArray(level.bouncepads_high) ? level.bouncepads_high : [];
  level.vines = Array.isArray(level.vines) ? level.vines : [];
  level.ladders = Array.isArray(level.ladders) ? level.ladders : [];
  level.ropes = Array.isArray(level.ropes) ? level.ropes : [];
  level.checkpoints = Array.isArray(level.checkpoints) ? level.checkpoints : [];
  level.wonder_coins = Array.isArray(level.wonder_coins) ? level.wonder_coins : [];
  level.wonder_buds = Array.isArray(level.wonder_buds) ? level.wonder_buds : [];
  level.secret_stashes = Array.isArray(level.secret_stashes) ? level.secret_stashes : [];
  return level;
}

/**
 * Compute rightmost X extent of placed course geometry (excluding Goal Star `last_star`
 * which shifts cleanly to stay past newly appended challenge acts).
 */
function findGeometryRightEdgePx(level: LevelData): number {
  let maxX = 0;
  const mark = (x: number) => {
    if (Number.isFinite(x) && x > maxX) maxX = x;
  };

  for (const gx of level.floor_gaps || []) {
    if (gx > 0) mark(gx + FLOOR_GAP_W);
  }
  for (const p of level.platforms || []) {
    mark(Number(p.x ?? 0) + Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE);
  }
  for (const b of level.bridges || []) {
    mark(Number(b.x ?? 0) + Math.max(2, Number(b.brick_count ?? 2)) * BRIDGE_TILE_W);
  }
  for (const fp of level.float_platforms || []) {
    mark(Number(fp.x ?? 0) + Math.max(2, Number(fp.tile_count ?? 2)) * FLOAT_PLATFORM_PIECE_W);
  }
  for (const r of level.rails || []) {
    mark(Number(r.x ?? 0) + Math.max(1, Number(r.w ?? 1)) * RAIL_TILE_W);
  }
  for (const bp of [
    ...(level.bouncepads_small || []),
    ...(level.bouncepads_medium || []),
    ...(level.bouncepads_high || []),
  ]) {
    mark(Number(bp.x ?? 0) + 48);
  }
  for (const cl of [...(level.vines || []), ...(level.ladders || []), ...(level.ropes || [])]) {
    mark(Number(cl.x ?? 0) + 16);
  }
  for (const sp of [...(level.spiders || []), ...(level.jumping_spiders || [])]) {
    mark(Math.max(Number(sp.x ?? 0) + 64, Number(sp.patrol_x1 ?? 0)));
  }
  for (const bd of [...(level.birds || []), ...(level.faster_birds || [])]) {
    mark(Math.max(Number(bd.x ?? 0) + 48, Number(bd.patrol_x1 ?? 0)));
  }
  for (const f of [...(level.fish || []), ...(level.faster_fish || [])]) {
    mark(Number(f.x ?? 0) + 16);
  }
  for (const ax of level.axe_traps || []) {
    mark(Number(ax.pillar_x ?? 0) + 48);
  }
  for (const sw of level.circular_saws || []) {
    mark(Math.max(Number(sw.x ?? 0) + 32, Number(sw.patrol_x1 ?? 0)));
  }
  for (const sr of [...(level.spike_rows || []), ...(level.spike_platforms || [])]) {
    mark(Number(sr.x ?? 0) + Math.max(1, Number(sr.tile_count ?? 1)) * SPIKE_TILE_W);
  }
  for (const fl of [...(level.blue_flames || []), ...(level.fire_flames || [])]) {
    mark(Number(fl.x ?? 0) + FLOOR_GAP_W);
  }
  for (const pt of [
    ...(level.coins || []),
    ...(level.star_yellows || []),
    ...(level.star_greens || []),
    ...(level.star_reds || []),
  ]) {
    mark(Number(pt.x ?? 0) + 16);
  }
  for (const wc of level.wonder_coins || []) mark(Number(wc.x ?? 0) + 24);
  for (const wb of level.wonder_buds || []) mark(Number(wb.x ?? 0) + 22);
  if (level.wonder_flower) mark(Number(level.wonder_flower.x ?? 0) + 26);
  if (level.wonder_seed) mark(Number(level.wonder_seed.x ?? 0) + 24);
  for (const cp of level.checkpoints || []) mark(Number(cp.x ?? 0) + 16);
  for (const ss of level.secret_stashes || []) mark(Number(ss.x ?? 0) + 16);

  return maxX;
}

function hasWaterGapCovering(gaps: readonly number[], xPx: number): boolean {
  return gaps.some((g) => xPx >= g && xPx <= g + FLOOR_GAP_W);
}

/**
 * Append a cohesive 2-screen Kishotenketsu challenge segment onto `level`,
 * safely enforcing WebGL floor_gaps <= 8, remapping rail_index, renumbering
 * Wonder Coin & Secret Stash IDs, updating Goal Star, and validating volumes.
 */
export function appendSegmentToLevel(
  level: LevelData,
  segmentId: ComposerSegmentId,
  insertAtX?: number,
): AppendSegmentResult {
  const spec = getComposerSegmentSpec(segmentId);
  const next = ensureArrayFields(cloneLevelData(level));
  const segWidthPx = spec.screens * GAME_W;
  const maxAnchorX = Math.max(0, MAX_SCREENS * GAME_W - segWidthPx);

  let anchorX: number;
  if (insertAtX !== undefined && Number.isFinite(insertAtX)) {
    anchorX = Math.max(0, Math.min(maxAnchorX, Math.round(insertAtX)));
  } else {
    const geomEnd = findGeometryRightEdgePx(next);
    if (geomEnd <= 200) {
      anchorX = Math.max(400, Math.min(maxAnchorX, Math.max(0, (screenCount(next) - spec.screens) * GAME_W)));
    } else {
      const snappedEnd = Math.ceil(geomEnd / GAME_W) * GAME_W;
      anchorX = Math.max(400, Math.min(maxAnchorX, snappedEnd));
    }
  }

  const startX = anchorX;
  const endX = anchorX + segWidthPx;
  next.screen_count = Math.min(
    MAX_SCREENS,
    Math.max(screenCount(next), Math.ceil(endX / GAME_W)),
  );
  const worldW = next.screen_count * GAME_W;

  const seg = spec.build(anchorX);
  let addedCount = 0;
  let skippedGaps = 0;

  // 1. Enforce WebGL2 floor_gaps <= 8 shader cap
  const nextGaps = [...next.floor_gaps];
  for (const rawGap of seg.floor_gaps || []) {
    const gx = Math.round(Number(rawGap));
    if (!Number.isFinite(gx) || gx < 0 || gx + FLOOR_GAP_W > worldW) {
      skippedGaps++;
      continue;
    }
    const alreadyCovered = nextGaps.some((g) => Math.abs(g - gx) < FLOOR_GAP_W);
    if (alreadyCovered) {
      continue;
    }
    if (nextGaps.length >= MAX_WATER_GAPS) {
      skippedGaps++;
      continue;
    }
    nextGaps.push(gx);
    addedCount++;
  }
  next.floor_gaps = nextGaps.sort((a, b) => a - b);

  // 2. Remap rail_index BEFORE pushing appended rails
  const baseRailIdx = next.rails.length;

  for (const fp of seg.float_platforms || []) {
    const mapped: FloatPlatformData = {
      ...fp,
      rail_index:
        String(fp.mode).toUpperCase() === 'RAIL'
          ? baseRailIdx + Math.max(0, Math.floor(Number(fp.rail_index ?? 0)))
          : 0,
    };
    next.float_platforms.push(mapped);
    addedCount++;
  }

  for (const sb of seg.spike_blocks || []) {
    next.spike_blocks.push({
      ...sb,
      rail_index: baseRailIdx + Math.max(0, Math.floor(Number(sb.rail_index ?? 0))),
    });
    addedCount++;
  }

  for (const r of seg.rails || []) {
    next.rails.push({ ...r });
    addedCount++;
  }

  // 3. Append terrain, platforms, climbables, bouncepads, enemies & hazards
  const pushList = <T>(target: T[], items: readonly T[] | undefined, cloneItem: (item: T) => T = (v) => ({ ...v })): void => {
    for (const item of items || []) {
      target.push(cloneItem(item));
      addedCount++;
    }
  };

  pushList(next.platforms, seg.platforms);
  pushList(next.bridges, seg.bridges);
  pushList(next.vines, seg.vines);
  pushList(next.ladders, seg.ladders);
  pushList(next.ropes, seg.ropes);
  pushList(next.spiders, seg.spiders);
  pushList(next.jumping_spiders, seg.jumping_spiders);
  pushList(next.birds, seg.birds);
  pushList(next.faster_birds, seg.faster_birds);
  pushList(next.axe_traps, seg.axe_traps);
  pushList(next.circular_saws, seg.circular_saws);
  pushList(next.spike_rows, seg.spike_rows);
  pushList(next.spike_platforms, seg.spike_platforms);
  pushList(next.bouncepads_small, seg.bouncepads_small);
  pushList(next.bouncepads_medium, seg.bouncepads_medium);
  pushList(next.bouncepads_high, seg.bouncepads_high);
  pushList(next.coins, seg.coins);
  pushList(next.star_yellows, seg.star_yellows);
  pushList(next.star_greens, seg.star_greens);
  pushList(next.star_reds, seg.star_reds);
  pushList(next.checkpoints, seg.checkpoints);
  pushList(next.wonder_buds, seg.wonder_buds);
  pushList(next.wonder_coins, seg.wonder_coins);
  pushList(next.secret_stashes, seg.secret_stashes);

  // 4. Only append fish/faster_fish/blue_flames/fire_flames bound to real floor_gaps
  const filterFish = (items: readonly FishData[] | undefined, target: FishData[]) => {
    for (const f of items || []) {
      if (hasWaterGapCovering(next.floor_gaps, f.x)) {
        target.push({ ...f });
        addedCount++;
      }
    }
  };
  filterFish(seg.fish, next.fish);
  filterFish(seg.faster_fish, next.faster_fish);

  const filterFlames = (items: ReadonlyArray<{ x: number }> | undefined, target: Array<{ x: number }>) => {
    for (const fl of items || []) {
      if (hasWaterGapCovering(next.floor_gaps, fl.x + FLOOR_GAP_W * 0.5) || hasWaterGapCovering(next.floor_gaps, fl.x)) {
        target.push({ x: fl.x });
        addedCount++;
      }
    }
  };
  filterFlames(seg.blue_flames, next.blue_flames);
  filterFlames(seg.fire_flames, next.fire_flames);

  // 5. Singleton Wonder Flower / Seed & Goal Star handling
  if (seg.wonder_flower && !next.wonder_flower) {
    next.wonder_flower = { ...seg.wonder_flower };
    addedCount++;
  }
  if (seg.wonder_seed && !next.wonder_seed) {
    next.wonder_seed = { ...seg.wonder_seed };
    addedCount++;
  }

  if (seg.last_star) {
    next.last_star = { ...seg.last_star };
    addedCount++;
  } else if (!next.last_star) {
    next.last_star = { x: Math.min(worldW - 36, endX - 36), y: FLOOR_Y - TILE_SIZE };
    addedCount++;
  } else if (next.last_star.x < endX - 32) {
    next.last_star = { x: Math.min(worldW - 36, endX - 36), y: FLOOR_Y - TILE_SIZE };
  }

  // 6. Clean sequential renumbering of Wonder Coins (1..N) & Secret Stashes (1..N)
  next.wonder_coins = (next.wonder_coins || []).map((wc, idx) => ({ ...wc, id: idx + 1 }));
  next.secret_stashes = (next.secret_stashes || []).map((ss, idx) => ({ ...ss, id: idx + 1 }));

  // 7. Synchronously validate & resolve collectible clearances via PhysicsWorld
  const phys = PhysicsWorld.createSync(next);
  let resolved = next;
  try {
    resolved = validateAndResolveWorldVolumes(next, phys).level;
  } finally {
    phys.dispose();
  }

  return {
    level: resolved,
    addedCount,
    skippedGaps,
    startX,
    endX,
  };
}

/**
 * Compose a complete, zero-error playable course directly from a curated Kishotenketsu recipe.
 */
export function composeFullCourseFromRecipe(
  recipeId: CourseRecipeId,
  opts: { name?: string; lighting?: LightingPreset } = {},
): LevelData {
  const recipe = getCourseRecipeSpec(recipeId);
  const totalScreens = Math.min(
    MAX_SCREENS,
    recipe.segments.reduce((acc, segId) => acc + getComposerSegmentSpec(segId).screens, 0),
  );

  let level = createBlankLevel({
    id: `custom_${recipe.id}`,
    world: 1,
    phaseCode: 'C-R',
    difficulty: recipe.difficulty,
    defaultLighting: opts.lighting ?? recipe.defaultLighting,
    name: opts.name?.trim() ? opts.name.trim() : recipe.name,
    description: recipe.subtitle,
    par_time: recipe.parTime,
    screen_count: totalScreens,
    player_start_x: 64,
    player_start_y: FLOOR_Y,
    floor_gaps: [0],
    physics: { ...DEFAULT_NULL_PHYSICS },
    last_star: null,
  });

  let cursorX = 0;
  for (const segId of recipe.segments) {
    const spec = getComposerSegmentSpec(segId);
    const res = appendSegmentToLevel(level, segId, cursorX);
    level = res.level;
    cursorX += spec.screens * GAME_W;
  }

  return level;
}

export type { Point2D };
