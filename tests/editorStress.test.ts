import { afterEach, describe, expect, test } from 'bun:test';
import {
  ENTITY_KINDS,
  LIGHTING_MOOD_META,
  PHYSICS_FIELD_SPECS,
  PHYSICS_PRESETS,
  STARTER_TEMPLATES,
  cloneLevelData,
  cloneWorld1Phase,
  type EntityKind,
} from '../src/editor/catalog';
import {
  EditorStore,
  computeCourseAnalytics,
  listEntityRefs,
  searchEntities,
} from '../src/editor/state';
import { StudioViewport3D, type Viewport3DMemorySnapshot } from '../src/editor/viewport3d';
import {
  decodeLevelShareCode,
  decodeLevelShareCodeSync,
  encodeLevelShareCode,
  encodeLevelShareCodeSync,
  normalizeLevelData,
} from '../src/level/codec';
import { FLOOR_GAP_W, FLOOR_Y, GAME_W, platformTopY, worldWidthPx } from '../src/level/coordinates';
import {
  decodePackShareCode,
  decodePackShareCodeSync,
  encodePackShareCode,
  encodePackShareCodeSync,
  normalizeCoursePack,
} from '../src/level/packCodec';
import type { LevelData, LightingPreset } from '../src/level/types';
import { PhysicsWorld } from '../src/physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../src/physics/validator';

const LIGHTING_PRESETS: readonly LightingPreset[] = [
  'sunny',
  'misty_dawn',
  'golden_hour',
  'twilight_dusk',
  'alpenglow_sunset',
];

function createSeededPrng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function assertAllNumbersFinite(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite number at ${path}: ${String(value)}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertAllNumbersFinite(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      assertAllNumbersFinite(v, `${path}.${k}`);
    }
  }
}

/**
 * Constructs a rich, 100% play-valid 20-screen (8000px) mega-course spanning all 5 acts,
 * multi-tier terraces, recessed pillars, bridges, rail/crumble/static/wonder_wave floats,
 * climbables, bouncepads, all enemy types, all hazard types, Wonder Flower & Seed,
 * Big Whimsy Coins, Whimsy Buds, Secret Stashes, Checkpoints, Goal Star, and custom physics.
 */
function build20ScreenMegaCourse(): LevelData {
  // 8 gaps max (WebGL2 shader cap): gap 0 at x=0 plus 7 interior canyon rivers spaced cleanly
  const interiorGaps = [720, 1720, 2720, 3720, 4720, 5720, 6720];
  const floorGaps = [0, ...interiorGaps];

  const platforms: LevelData['platforms'] = [
    // Act 1 (0..1600): stepped terraces + recessed backdrop pillar
    { x: 240, tile_height: 1, tile_width: 4, surface: 'terrace' },
    { x: 432, tile_height: 2, tile_width: 3, surface: 'terrace' },
    { x: 640, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 960, tile_height: 2, tile_width: 4, surface: 'terrace' },
    { x: 1232, tile_height: 3, tile_width: 3, surface: 'terrace' },
    // Act 2 (1600..3200): canyon ledges & timber terrace bridges
    { x: 1584, tile_height: 1, tile_width: 2, surface: 'terrace' },
    { x: 1960, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 2200, tile_height: 3, tile_width: 1, surface: 'pillar' },
    { x: 2560, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 2920, tile_height: 3, tile_width: 4, surface: 'terrace' },
    // Act 3 (3200..4800): elevated alpine spires + climbable towers
    { x: 3440, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 3640, tile_height: 2, tile_width: 1, surface: 'pillar' },
    { x: 3920, tile_height: 3, tile_width: 4, surface: 'terrace' },
    { x: 4220, tile_height: 4, tile_width: 3, surface: 'terrace' },
    { x: 4540, tile_height: 1, tile_width: 3, surface: 'terrace' },
    // Act 4 (4800..6400): Whimsy wave corridor + terraced sanctuaries
    { x: 5000, tile_height: 1, tile_width: 4, surface: 'terrace' },
    { x: 5520, tile_height: 3, tile_width: 3, surface: 'terrace' },
    { x: 5980, tile_height: 1, tile_width: 4, surface: 'terrace' },
    // Act 5 (6400..8000): Skyforge ascent to Goal Star
    { x: 6560, tile_height: 1, tile_width: 3, surface: 'terrace' },
    { x: 6960, tile_height: 3, tile_width: 4, surface: 'terrace' },
    { x: 7440, tile_height: 1, tile_width: 4, surface: 'terrace' },
    { x: 7740, tile_height: 3, tile_width: 5, surface: 'terrace' },
  ];

  const rails: LevelData['rails'] = [
    { layout: 'HORIZ', x: 1400, y: 148, w: 6, h: 1, end_cap: 1 },
    { layout: 'RECT', x: 3260, y: 88, w: 5, h: 4, end_cap: 1 },
    { layout: 'VERT', x: 5260, y: 96, w: 1, h: 6, end_cap: 1 },
    { layout: 'HORIZ', x: 6320, y: 140, w: 6, h: 1, end_cap: 1 },
  ];

  const bridges: LevelData['bridges'] = [
    { x: 688, y: platformTopY(2), brick_count: 6 },
    { x: 1696, y: platformTopY(2), brick_count: 6 },
    { x: 3688, y: platformTopY(2), brick_count: 6 },
    { x: 5688, y: platformTopY(2), brick_count: 6 },
    { x: 6688, y: platformTopY(2), brick_count: 6 },
  ];

  const float_platforms: LevelData['float_platforms'] = [
    { mode: 'STATIC', x: 820, y: 172, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'RAIL', x: 1400, y: 148, tile_count: 3, rail_index: 0, t_offset: 0.5, speed: 2.2 },
    { mode: 'CRUMBLE', x: 2360, y: 164, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'STATIC', x: 4100, y: 156, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
    { mode: 'WONDER_WAVE', x: 4860, y: 176, tile_count: 4, rail_index: 0, t_offset: 0.2, speed: 2.0 },
    { mode: 'RAIL', x: 5260, y: 128, tile_count: 3, rail_index: 2, t_offset: 1.0, speed: 2.0 },
    { mode: 'WONDER_WAVE', x: 6180, y: 168, tile_count: 4, rail_index: 0, t_offset: 1.4, speed: 2.1 },
    { mode: 'RAIL', x: 6320, y: 140, tile_count: 3, rail_index: 3, t_offset: 0.5, speed: 2.4 },
    { mode: 'CRUMBLE', x: 7260, y: 164, tile_count: 3, rail_index: 0, t_offset: 0, speed: 0 },
  ];

  const bouncepads_small: LevelData['bouncepads_small'] = [
    { x: 4460, launch_vy: -410, pad_type: 'GREEN' },
  ];
  const bouncepads_medium: LevelData['bouncepads_medium'] = [
    { x: 1168, launch_vy: -510, pad_type: 'WOOD' },
    { x: 2840, launch_vy: -510, pad_type: 'WOOD' },
    { x: 5448, launch_vy: -510, pad_type: 'WOOD' },
  ];
  const bouncepads_high: LevelData['bouncepads_high'] = [
    { x: 3840, launch_vy: -640, pad_type: 'RED' },
    { x: 7660, launch_vy: -640, pad_type: 'RED' },
  ];

  const ladders: LevelData['ladders'] = [
    { x: 648, y: platformTopY(2), tile_count: 7 },
    { x: 968, y: platformTopY(2), tile_count: 7 },
    { x: 2204, y: platformTopY(3), tile_count: 11 },
    { x: 3928, y: platformTopY(3), tile_count: 11 },
    { x: 6968, y: platformTopY(3), tile_count: 11 },
  ];
  const vines: LevelData['vines'] = [
    { x: 2928, y: platformTopY(3), tile_count: 5 },
    { x: 5528, y: platformTopY(3), tile_count: 5 },
  ];
  const ropes: LevelData['ropes'] = [
    { x: 4228, y: platformTopY(4), tile_count: 5 },
    { x: 7748, y: platformTopY(3), tile_count: 5 },
  ];

  const coins: LevelData['coins'] = [];
  for (let s = 0; s < 20; s++) {
    const baseX = s * GAME_W + 120;
    coins.push({ x: baseX, y: 96 }, { x: baseX + 36, y: 84 }, { x: baseX + 72, y: 96 });
  }

  const checkpoints: LevelData['checkpoints'] = [
    { x: 1360, y: FLOOR_Y },
    { x: 2500, y: FLOOR_Y },
    { x: 3600, y: FLOOR_Y },
    { x: 4920, y: FLOOR_Y },
    { x: 6040, y: FLOOR_Y },
    { x: 7180, y: FLOOR_Y },
  ];

  return normalizeLevelData({
    id: 'mega_20_screen_odyssey',
    world: 1,
    phaseCode: 'M-20',
    difficulty: 5,
    defaultLighting: 'alpenglow_sunset',
    name: 'Sunpetal 20-Screen Grand Odyssey',
    description: 'Stress-test mega course spanning 20 full screens across 5 acts.',
    par_time: 185,
    screen_count: 20,
    player_start_x: 64,
    player_start_y: FLOOR_Y,
    initial_hearts: 3,
    initial_lives: 5,
    score_per_life: 1000,
    coin_score: 100,
    floor_gaps: floorGaps,
    physics: {
      walk_max_speed: 215,
      run_max_speed: 270,
      walk_ground_accel: 790,
      run_ground_accel: 640,
      ground_friction: 540,
      ground_counter_accel: 440,
      air_accel_walk: 370,
      air_accel_run: 210,
      air_friction: 75,
      cam_lookahead_vx_factor: 0.38,
      cam_lookahead_max: 96,
    },
    rails,
    platforms,
    coins,
    star_yellows: [{ x: 1840, y: 140 }, { x: 4400, y: 120 }],
    star_greens: [{ x: 3120, y: 104 }],
    star_reds: [{ x: 6440, y: 120 }],
    wonder_coins: [
      { id: 1, x: 1280, y: 76 },
      { id: 2, x: 4260, y: 40 },
      { id: 3, x: 7020, y: 76 },
    ],
    wonder_buds: [
      { x: 580, y: 230, reward: 'coins' },
      { x: 2440, y: 230, reward: 'bounce' },
      { x: 5216, y: 230, reward: 'sparkle' },
    ],
    wonder_flower: { x: 4620, y: platformTopY(1) - 36 },
    wonder_seed: { x: 6620, y: platformTopY(1) - 36 },
    secret_stashes: [
      { id: 1, x: 1540, y: FLOOR_Y, reward_score: 500 },
      { id: 2, x: 5900, y: FLOOR_Y, reward_score: 1000 },
    ],
    last_star: { x: 7860, y: platformTopY(3) - 36 },
    spiders: [
      { x: 300, vx: 44, patrol_x0: 252, patrol_x1: 420, frame_index: 0 },
      { x: 2000, vx: -46, patrol_x0: 1970, patrol_x1: 2090, frame_index: 1 },
      { x: 6020, vx: 48, patrol_x0: 5990, patrol_x1: 6160, frame_index: 0 },
    ],
    jumping_spiders: [
      { x: 3480, vx: 52, patrol_x0: 3450, patrol_x1: 3570, frame_index: 0 },
      { x: 7480, vx: -54, patrol_x0: 7450, patrol_x1: 7620, frame_index: 1 },
    ],
    birds: [
      { x: 1100, base_y: 66, vx: 46, patrol_x0: 880, patrol_x1: 1520, frame_index: 0 },
      { x: 4300, base_y: 58, vx: -50, patrol_x0: 4000, patrol_x1: 4680, frame_index: 1 },
    ],
    faster_birds: [
      { x: 5840, base_y: 56, vx: 72, patrol_x0: 5500, patrol_x1: 6300, frame_index: 0 },
      { x: 7200, base_y: 60, vx: -76, patrol_x0: 6840, patrol_x1: 7680, frame_index: 1 },
    ],
    fish: [
      { x: 720 + FLOOR_GAP_W * 0.5, vx: 38, patrol_x0: 724, patrol_x1: 748 },
      { x: 2720 + FLOOR_GAP_W * 0.5, vx: -40, patrol_x0: 2724, patrol_x1: 2748 },
    ],
    faster_fish: [
      { x: 4720 + FLOOR_GAP_W * 0.5, vx: 48, patrol_x0: 4724, patrol_x1: 4748 },
      { x: 6720 + FLOOR_GAP_W * 0.5, vx: -50, patrol_x0: 6724, patrol_x1: 6748 },
    ],
    axe_traps: [
      { pillar_x: 2200, y: platformTopY(3), mode: 'PENDULUM' },
      { pillar_x: 5040, y: platformTopY(2), mode: 'SPIN' },
    ],
    circular_saws: [
      { x: 1272, y: platformTopY(3) - 32, patrol_x0: 1240, patrol_x1: 1352, direction: 1 },
      { x: 3980, y: platformTopY(3) - 32, patrol_x0: 3940, patrol_x1: 4090, direction: -1 },
    ],
    spike_rows: [
      { x: 2400, y: 236, tile_count: 2 },
      { x: 7020, y: 236, tile_count: 2 },
    ],
    spike_platforms: [
      { x: 3060, y: 88, tile_count: 3 },
      { x: 6420, y: 92, tile_count: 3 },
    ],
    spike_blocks: [{ rail_index: 1, t_offset: 0, speed: 2.8 }],
    blue_flames: [{ x: 1720 }, { x: 5720 }],
    fire_flames: [{ x: 3720 }],
    float_platforms,
    bridges,
    bouncepads_small,
    bouncepads_medium,
    bouncepads_high,
    vines,
    ladders,
    ropes,
    checkpoints,
  });
}

// ---------------------------------------------------------------------------
// Minimal Mock DOM helpers for headless StudioViewport3D unit verification
// ---------------------------------------------------------------------------

interface MockDomRestore {
  restore: () => void;
  listeners: Map<string, Set<(e: Event) => void>>;
}

function installMockViewportDom(): MockDomRestore {
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origResizeObs = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  const origRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const origCaf = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');

  const canvasListeners = new Map<string, Set<(e: Event) => void>>();
  const windowListeners = new Map<string, Set<(e: Event) => void>>();

  const makeMockElement = (tag: string) => {
    const children: unknown[] = [];
    const el: Record<string, unknown> = {
      tagName: tag.toUpperCase(),
      className: '',
      tabIndex: 0,
      style: {} as Record<string, string>,
      parentElement: null as unknown,
      children,
      isContentEditable: false,
      getContext: () => null,
      getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600 }),
      appendChild(child: Record<string, unknown>) {
        child.parentElement = el;
        children.push(child);
        return child;
      },
      removeChild(child: Record<string, unknown>) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        child.parentElement = null;
        return child;
      },
      focus: () => {},
      blur: () => {},
      setPointerCapture: () => {},
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
      addEventListener(type: string, fn: (e: Event) => void) {
        if (tag === 'canvas') {
          let set = canvasListeners.get(type);
          if (!set) {
            set = new Set();
            canvasListeners.set(type, set);
          }
          set.add(fn);
        }
      },
      removeEventListener(type: string, fn: (e: Event) => void) {
        canvasListeners.get(type)?.delete(fn);
      },
      dispatchEvent(ev: Event) {
        const set = canvasListeners.get(ev.type);
        if (!set) return true;
        for (const fn of [...set]) {
          fn(ev);
        }
        return !ev.defaultPrevented;
      },
    };
    return el;
  };

  const mockDocument = {
    activeElement: null,
    createElement: (tag: string) => makeMockElement(tag),
  };

  const mockWindow = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    addEventListener(type: string, fn: (e: Event) => void) {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (e: Event) => void) {
      windowListeners.get(type)?.delete(fn);
    },
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: mockDocument,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: mockWindow,
  });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  let nextRaf = 1;
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => nextRaf++,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => {},
  });

  return {
    listeners: canvasListeners,
    restore: () => {
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
      else delete (globalThis as Record<string, unknown>).document;
      if (origWin) Object.defineProperty(globalThis, 'window', origWin);
      else delete (globalThis as Record<string, unknown>).window;
      if (origResizeObs) Object.defineProperty(globalThis, 'ResizeObserver', origResizeObs);
      else delete (globalThis as Record<string, unknown>).ResizeObserver;
      if (origRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', origRaf);
      else delete (globalThis as Record<string, unknown>).requestAnimationFrame;
      if (origCaf) Object.defineProperty(globalThis, 'cancelAnimationFrame', origCaf);
      else delete (globalThis as Record<string, unknown>).cancelAnimationFrame;
    },
  };
}

let activeDomRestore: MockDomRestore | null = null;

afterEach(() => {
  if (activeDomRestore) {
    activeDomRestore.restore();
    activeDomRestore = null;
  }
});

// ---------------------------------------------------------------------------
// 1. 20-Screen Mega-Course Validation & Lossless Round-Trips
// ---------------------------------------------------------------------------

describe('20-Screen Mega-Course Stress & Lossless Round-Trips', () => {
  test('validates 20-screen mega-course cleanly with 0 crashes, 0 NaNs, 0 overlaps, and 0 reachability issues', async () => {
    const mega = build20ScreenMegaCourse();
    expect(mega.screen_count).toBe(20);
    expect(worldWidthPx(mega)).toBe(8000);
    assertAllNumbersFinite(mega, 'megaCourse');

    const physSync = PhysicsWorld.createSync(mega);
    const physAsync = await PhysicsWorld.create(mega);
    try {
      const resSync = validateAndResolveWorldVolumes(mega, physSync);
      const resAsync = validateAndResolveWorldVolumes(mega, physAsync);

      expect(resSync.overlaps).toEqual([]);
      expect(resSync.reachabilityIssues).toEqual([]);
      expect(resSync.adjustments).toEqual([]);
      expect(resAsync.overlaps).toEqual([]);
      expect(resAsync.reachabilityIssues).toEqual([]);
      assertAllNumbersFinite(resSync.level, 'resolvedMega');
      expect(resSync.level).toEqual(resAsync.level);
    } finally {
      physSync.dispose();
      physAsync.dispose();
    }

    const store = new EditorStore(mega);
    const storeVal = store.runValidationNow();
    expect(storeVal.issues).toEqual([]);
    expect(storeVal.scoreLabel).toBe('Play-Ready (0 issues)');
    expect(store.analytics.widthPx).toBe(8000);
    expect(store.analytics.screenIntensity.length).toBe(20);
    assertAllNumbersFinite(store.analytics, 'megaAnalytics');
  });

  test('lossless round-trip of 20-screen mega-course (smw1. + smw1z.) and 5-stage pack (smwp1. + smwp1z.)', async () => {
    const mega = build20ScreenMegaCourse();

    // Single-level sync smw1. + async smw1z.
    const syncCode = encodeLevelShareCodeSync(mega);
    expect(syncCode.startsWith('smw1.')).toBe(true);
    expect(decodeLevelShareCodeSync(syncCode)).toEqual(mega);

    const asyncCode = await encodeLevelShareCode(mega);
    expect(asyncCode.startsWith('smw1z.')).toBe(true);
    expect(asyncCode.length).toBeLessThan(syncCode.length);
    const decodedAsync = await decodeLevelShareCode(asyncCode);
    expect(decodedAsync).toEqual(mega);
    assertAllNumbersFinite(decodedAsync, 'decodedAsyncMega');

    // 5-stage Course Pack including the 20-screen mega-course
    const pack = normalizeCoursePack({
      id: 'mega_5_stage_pack',
      name: 'Sunpetal 20-Screen Endurance Pack',
      description: 'Five-stage pack combining classic campaigns and a 20-screen mega-course.',
      author: 'Studio Stress Suite',
      createdAt: 1700001000000,
      updatedAt: 1700002000000,
      stages: [
        cloneWorld1Phase('1-1'),
        cloneWorld1Phase('1-3'),
        cloneLevelData(STARTER_TEMPLATES[1].level),
        cloneLevelData(STARTER_TEMPLATES[2].level),
        mega,
      ],
    });
    expect(pack.stages.length).toBe(5);
    expect(pack.stages[4].screen_count).toBe(20);

    const packSync = encodePackShareCodeSync(pack);
    expect(packSync.startsWith('smwp1.')).toBe(true);
    const packDecodedSync = decodePackShareCodeSync(packSync);
    expect(packDecodedSync).toEqual(pack);

    const packAsync = await encodePackShareCode(pack);
    expect(packAsync.startsWith('smwp1z.')).toBe(true);
    expect(packAsync.length).toBeLessThan(packSync.length);
    const packDecodedAsync = await decodePackShareCode(packAsync);
    expect(packDecodedAsync).toEqual(pack);
    expect(packDecodedAsync.stages[4]).toEqual(mega);
  });
});

// ---------------------------------------------------------------------------
// 2. EditorStore 200-Step Undo/Redo Churn & Tools Stress
// ---------------------------------------------------------------------------

describe('EditorStore 200-Step Undo/Redo Churn & Studio Tools on 20-Screen Course', () => {
  test('survives 250 mutations capped at MAX_UNDO_HISTORY=200 and executes full 200-step undo/redo round-trip', () => {
    const mega = build20ScreenMegaCourse();
    const store = new EditorStore(mega);
    store.setSnapToGrid(false);

    const snapshots: string[] = [];
    for (let step = 0; step < 250; step++) {
      snapshots.push(JSON.stringify(store.level));
      const x = 140 + ((step * 31) % 7700);
      const y = 72 + ((step * 17) % 140);
      if (step % 3 === 0) {
        store.addEntity('coin', x, y, undefined, { snapOverride: false });
      } else if (step % 3 === 1) {
        store.updateEntity({ kind: 'coin', index: 0 }, { x: 120 + (step % 40), y: 96 + (step % 24) });
      } else {
        store.setPhysicsOverride('walk_max_speed', 190 + (step % 60));
      }
      expect(store.undoStack.length).toBeLessThanOrEqual(200);
    }

    expect(store.undoStack.length).toBe(200);
    const finalJson = JSON.stringify(store.level);
    const expectedAfter200Undos = snapshots[snapshots.length - 200];

    let undoSteps = 0;
    while (store.undo()) {
      undoSteps++;
    }
    expect(undoSteps).toBe(200);
    expect(store.canUndo).toBe(false);
    expect(store.redoStack.length).toBe(200);
    expect(JSON.stringify(store.level)).toBe(expectedAfter200Undos);

    let redoSteps = 0;
    while (store.redo()) {
      redoSteps++;
    }
    expect(redoSteps).toBe(200);
    expect(store.canRedo).toBe(false);
    expect(store.undoStack.length).toBe(200);
    expect(JSON.stringify(store.level)).toBe(finalJson);
  });

  test('searchEntities(), computeBalanceReport(), pruneUnusedRails(), and generateCoinArcForSelection() work cleanly at 20-screen scale', () => {
    const mega = build20ScreenMegaCourse();
    const store = new EditorStore(mega);

    // searchEntities() across 20 screens
    const allItems = searchEntities(store.level, '');
    expect(allItems.length).toBe(listEntityRefs(store.level).length);
    for (let i = 1; i < allItems.length; i++) {
      expect(allItems[i].xPx).toBeGreaterThanOrEqual(allItems[i - 1].xPx);
    }
    const screen20 = searchEntities(store.level, 's20');
    expect(screen20.length).toBeGreaterThan(0);
    expect(screen20.every((item) => item.screenIndex === 20)).toBe(true);

    const bridges = searchEntities(store.level, 'bridge');
    expect(bridges.length).toBe(mega.bridges.length);

    // computeBalanceReport() on balanced 20-screen mega-course
    const report = store.computeBalanceReport();
    expect(report.some((r) => r.category === 'Checkpoints' && r.status === 'ok')).toBe(true);
    expect(report.some((r) => r.category === 'Coins' && r.status === 'ok')).toBe(true);
    expect(report.some((r) => r.category === 'Whimsy' && r.status === 'ok')).toBe(true);
    expect(report.some((r) => r.category === 'Water Shader' && r.status === 'ok')).toBe(true);
    expect(report.some((r) => r.category === 'Pacing' && r.status === 'ok')).toBe(true);

    // Unused rails detection + pruneUnusedRails() with index remapping
    // Note: mega already has rail[1] unused (spike_blocks uses 1? Wait: rail 0,2,3 used by float_platforms, rail 1 used by spike_blocks -> add 2 explicit unused rails)
    const rUnusedA = store.addEntity('rail', 2100, 120, { layout: 'HORIZ', w: 4, h: 1 }, { snapOverride: false });
    const rUnusedB = store.addEntity('rail', 4100, 110, { layout: 'VERT', w: 1, h: 5 }, { snapOverride: false });
    expect(rUnusedA.kind).toBe('rail');
    expect(rUnusedB.kind).toBe('rail');

    const reportWithUnused = store.computeBalanceReport();
    expect(reportWithUnused.some((r) => r.category === 'Rails' && r.status === 'tip')).toBe(true);

    const railsBefore = store.level.rails.length;
    const pruned = store.pruneUnusedRails();
    expect(pruned).toBe(2);
    expect(store.level.rails.length).toBe(railsBefore - 2);
    expect(store.computeBalanceReport().some((r) => r.category === 'Rails')).toBe(false);

    // Undo restores pruned rails cleanly
    expect(store.undo()).toBe(true);
    expect(store.level.rails.length).toBe(railsBefore);
    expect(store.pruneUnusedRails()).toBe(2);

    // generateCoinArcForSelection() over multiple supported entity types across 20 screens
    const coinsBefore = store.level.coins.length;
    store.setSelection([
      { kind: 'bridge', index: 0 },
      { kind: 'platform_terrace', index: 0 },
      { kind: 'bouncepad_high', index: 0 },
    ]);
    const addedArcCoins = store.generateCoinArcForSelection(5, 52);
    expect(addedArcCoins).toBeGreaterThan(0);
    expect(store.level.coins.length).toBe(coinsBefore + addedArcCoins);
    assertAllNumbersFinite(store.level.coins, 'arcCoins');

    // Undo removes the generated arc in 1 undo step
    expect(store.undo()).toBe(true);
    expect(store.level.coins.length).toBe(coinsBefore);
  });
});

// ---------------------------------------------------------------------------
// 3. Deterministic 50-Seed PRNG Mutation Fuzzing
// ---------------------------------------------------------------------------

describe('Deterministic 50-Seed PRNG EditorStore Mutation Fuzzing', () => {
  test('50 deterministic seeds x 60 mutations yield 0 crashes, 0 NaNs/Infinity, finite analytics, and undoStack <= 200', () => {
    const physicsKeys = PHYSICS_FIELD_SPECS.map((s) => s.key);
    const mutableKinds = ENTITY_KINDS.filter((k) => k !== 'player_start');

    for (let seed = 1; seed <= 50; seed++) {
      const rng = createSeededPrng(seed * 7919 + 1337);
      const initial =
        seed % 3 === 0
          ? build20ScreenMegaCourse()
          : seed % 3 === 1
            ? cloneWorld1Phase(seed % 2 === 0 ? '1-5' : '1-1')
            : cloneLevelData(STARTER_TEMPLATES[seed % STARTER_TEMPLATES.length].level);

      const store = new EditorStore(initial);
      const maxX = worldWidthPx(store.level);

      for (let op = 0; op < 60; op++) {
        const roll = rng();
        const refs = listEntityRefs(store.level);

        if (roll < 0.24) {
          // Random entity placement across all 36 non-spawn EntityKinds
          const kind: EntityKind = mutableKinds[Math.floor(rng() * mutableKinds.length)];
          const x = Math.round(rng() * Math.max(400, maxX - 48));
          const y = Math.round(48 + rng() * (FLOOR_Y - 48));
          store.addEntity(kind, x, y, undefined, { snapOverride: rng() < 0.5 });
        } else if (roll < 0.44 && refs.length > 0) {
          // Random moveSelection (single or multi-select)
          const count = Math.min(refs.length, 1 + Math.floor(rng() * 3));
          const sel = [];
          for (let k = 0; k < count; k++) {
            sel.push(refs[Math.floor(rng() * refs.length)]);
          }
          store.setSelection(sel);
          const dx = Math.round((rng() - 0.5) * 160);
          const dy = Math.round((rng() - 0.5) * 80);
          store.moveSelection(dx, dy, rng() < 0.5);
        } else if (roll < 0.60 && refs.length > 0) {
          // Random updateEntity / resize (tile_width, tile_height, tile_count, brick_count, reward, mode)
          const ref = refs[Math.floor(rng() * refs.length)];
          if (ref.kind === 'platform_terrace' || ref.kind === 'platform_pillar') {
            store.updateEntity(ref, {
              tile_width: 1 + Math.floor(rng() * 6),
              tile_height: 1 + Math.floor(rng() * 5),
              surface: rng() < 0.5 ? 'terrace' : 'pillar',
            });
          } else if (ref.kind === 'bridge') {
            store.updateEntity(ref, { brick_count: 2 + Math.floor(rng() * 8) });
          } else if (ref.kind === 'float_platform' || ref.kind === 'ladder' || ref.kind === 'vine' || ref.kind === 'rope') {
            store.updateEntity(ref, { tile_count: 2 + Math.floor(rng() * 6) });
          } else if (ref.kind === 'rail') {
            store.updateEntity(ref, {
              w: 1 + Math.floor(rng() * 6),
              h: 1 + Math.floor(rng() * 5),
            });
          } else if (ref.kind === 'floor_gap') {
            store.updateEntity(ref, { x: Math.round(rng() * Math.max(400, maxX - 64)) });
          } else {
            store.updateEntity(ref, { x: Math.round(rng() * Math.max(400, maxX - 32)) });
          }
        } else if (roll < 0.72 && refs.length > 1) {
          // Random deleteSelection
          const ref = refs[Math.floor(rng() * refs.length)];
          store.setSelection([ref]);
          store.deleteSelection();
        } else if (roll < 0.80) {
          store.undo();
        } else if (roll < 0.86) {
          store.redo();
        } else if (roll < 0.92) {
          // Random lighting preset mutation
          const preset = LIGHTING_PRESETS[Math.floor(rng() * LIGHTING_PRESETS.length)];
          expect(LIGHTING_MOOD_META[preset]).toBeDefined();
          store.setLightingPreset(preset);
        } else if (roll < 0.97) {
          // Random physics override or preset mutation
          if (rng() < 0.5) {
            const pPreset = PHYSICS_PRESETS[Math.floor(rng() * PHYSICS_PRESETS.length)];
            store.applyPhysicsPreset(pPreset.id);
          } else {
            const pKey = physicsKeys[Math.floor(rng() * physicsKeys.length)];
            const val = pKey.includes('factor') ? Number((0.1 + rng() * 0.7).toFixed(2)) : Math.round(50 + rng() * 600);
            store.setPhysicsOverride(pKey, val);
          }
        } else {
          // Occasional tool ops + analytics + search + balance report
          store.pruneUnusedRails();
          store.generateCoinArcForSelection(4, 44);
          const q = searchEntities(store.level, 's1');
          expect(Array.isArray(q)).toBe(true);
          const rep = store.computeBalanceReport();
          expect(rep.length).toBeGreaterThan(0);
        }

        // Per-step invariants
        expect(store.undoStack.length).toBeLessThanOrEqual(200);
        expect(store.redoStack.length).toBeLessThanOrEqual(200);
        assertAllNumbersFinite(store.level, `seed=${seed} op=${op} level`);
        assertAllNumbersFinite(store.analytics, `seed=${seed} op=${op} analytics`);
      }

      // Final seed verification through PhysicsWorld + Validator + Codec normalization
      const analytics = computeCourseAnalytics(store.level);
      assertAllNumbersFinite(analytics, `seed=${seed} finalAnalytics`);

      const phys = PhysicsWorld.createSync(store.level);
      try {
        const val = validateAndResolveWorldVolumes(store.level, phys);
        assertAllNumbersFinite(val.level, `seed=${seed} validatedLevel`);
        expect(Array.isArray(val.overlaps)).toBe(true);
        expect(Array.isArray(val.reachabilityIssues)).toBe(true);
      } finally {
        phys.dispose();
      }

      const roundTripped = decodeLevelShareCodeSync(encodeLevelShareCodeSync(store.level));
      assertAllNumbersFinite(roundTripped, `seed=${seed} roundTrip`);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. StudioViewport3D Memory Snapshot, Rapid Sync Gating & Context-Loss Guard
// ---------------------------------------------------------------------------

describe('StudioViewport3D Memory Snapshot, Rapid Sync & Context Loss Lifecycle', () => {
  test('exposes getMemorySnapshot() matching getStats(), handles webglcontextlost preventDefault/status, and cleans up rapid sync timers on dispose()', async () => {
    const dom = installMockViewportDom();
    activeDomRestore = dom;

    const statusEvents: Array<{ status: string; detail?: string }> = [];
    const toasts: Array<{ msg: string; variant?: string }> = [];
    const container = (globalThis.document as unknown as { createElement: (t: string) => HTMLElement }).createElement('div');

    const viewport = new StudioViewport3D(container, null, {
      onStatusChange: (status, detail) => statusEvents.push({ status, detail }),
      onToast: (msg, variant) => toasts.push({ msg, variant }),
    });

    await viewport.whenReady();

    // Verify getMemorySnapshot() structure matches getStats()
    const snap: Viewport3DMemorySnapshot = viewport.getMemorySnapshot();
    const stats = viewport.getStats();
    expect(snap).toEqual({
      geometries: stats.geometries,
      textures: stats.textures,
      programs: stats.programCount,
      calls: stats.calls,
      tris: stats.tris,
      rebuildCount: stats.rebuildCount,
      contextLost: stats.contextLost,
    });
    expect(snap.contextLost).toBe(false);
    expect(snap.rebuildCount).toBe(0);

    // Rapid syncLevel burst across 20-screen mega-course and lighting moods never throws
    const mega = build20ScreenMegaCourse();
    for (let i = 0; i < 15; i++) {
      const next = cloneLevelData(mega);
      next.defaultLighting = LIGHTING_PRESETS[i % LIGHTING_PRESETS.length];
      next.coins.push({ x: 300 + i * 24, y: 140 });
      viewport.syncLevel(next);
    }

    // Dispatch cancelable webglcontextlost event on canvas
    const canvas = (container as unknown as { children: Array<{ dispatchEvent: (e: Event) => boolean }> }).children[0];
    expect(canvas).toBeDefined();

    let defaultPrevented = false;
    const lostEv = {
      type: 'webglcontextlost',
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
        defaultPrevented = true;
      },
    } as unknown as Event;

    canvas.dispatchEvent(lostEv);
    expect(defaultPrevented).toBe(true);
    expect(viewport.getMemorySnapshot().contextLost).toBe(true);
    expect(viewport.getStats().contextLost).toBe(true);
    expect(
      statusEvents.some((s) => s.status === 'error' && s.detail === 'WebGL context lost — restoring...'),
    ).toBe(true);
    expect(
      toasts.some((t) => t.variant === 'warn' && t.msg.includes('WebGL context lost')),
    ).toBe(true);

    // Dispatch webglcontextrestored cleanly clears contextLost when diorama absent
    canvas.dispatchEvent({ type: 'webglcontextrestored' } as unknown as Event);
    expect(viewport.getMemorySnapshot().contextLost).toBe(false);

    // dispose() clears timers, listeners, and detaches canvas cleanly (idempotent)
    viewport.dispose();
    viewport.dispose();
    expect((container as unknown as { children: unknown[] }).children.length).toBe(0);
    expect(viewport.isReady()).toBe(false);
    expect(viewport.isSynced()).toBe(false);
  });
});
