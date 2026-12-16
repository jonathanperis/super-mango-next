import { describe, expect, test } from 'bun:test';
import {
  ARCHITECTURAL_PREFABS,
  ENGINE_PHYSICS_DEFAULTS,
  ENTITY_CATALOG,
  ENTITY_KINDS,
  LEVEL_META_FIELDS,
  LIGHTING_MOOD_META,
  PHYSICS_FIELD_SPECS,
  PHYSICS_PRESETS,
  STARTER_TEMPLATES,
  cloneWorld1Phase,
} from '../src/editor/catalog';
import {
  ALL_LAYERS,
  EditorStore,
  getEntityBoundsPx,
  getEntityData,
  getEntityLayer,
  listEntityRefs,
  type EntityRef,
} from '../src/editor/state';
import { FLOOR_Y, platformTopY } from '../src/level/coordinates';
import type { LightingPreset } from '../src/level/types';
import { WORLD_1_PHASES } from '../src/level/world1';
import { PhysicsWorld } from '../src/physics/physicsWorld';

describe('Super Mango Studio Catalog & Templates', () => {
  test('catalog defines all 37 EntityKinds with crisp SVG icons, bounds, and fields', () => {
    expect(ENTITY_KINDS.length).toBe(37);
    for (const kind of ENTITY_KINDS) {
      const spec = ENTITY_CATALOG[kind];
      expect(spec).toBeDefined();
      expect(spec.kind).toBe(kind);
      expect(spec.label.length).toBeGreaterThan(0);
      expect(spec.iconSvg).toContain('<svg viewBox="0 0 24 24"');
      expect(spec.iconSvg).toContain('</svg>');
      // Strictly ASCII SVG markup (no emojis / Unicode tofu)
      expect(/^[\x20-\x7E]+$/.test(spec.iconSvg)).toBe(true);
      expect(spec.fields.length).toBeGreaterThan(0);

      const sample = spec.createDefault(240, 160, STARTER_TEMPLATES[0].level);
      const bounds = spec.getBoundsPx(sample, STARTER_TEMPLATES[0].level);
      expect(Number.isFinite(bounds.x)).toBe(true);
      expect(Number.isFinite(bounds.y)).toBe(true);
      expect(bounds.w).toBeGreaterThan(0);
      expect(bounds.h).toBeGreaterThan(0);
    }
  });

  test('physics defaults, 11 field specs, 5 presets, 5 lighting moods, and meta fields are complete', () => {
    expect(ENGINE_PHYSICS_DEFAULTS).toEqual({
      walk_max_speed: 200,
      run_max_speed: 250,
      walk_ground_accel: 750,
      run_ground_accel: 600,
      ground_friction: 550,
      ground_counter_accel: 420,
      air_accel_walk: 350,
      air_accel_run: 180,
      air_friction: 80,
      cam_lookahead_vx_factor: 0.36,
      cam_lookahead_max: 92,
    });
    expect(PHYSICS_FIELD_SPECS.length).toBe(11);
    expect(PHYSICS_PRESETS.map((p) => p.name)).toEqual([
      'Classic Mango',
      'Tight Kaizo',
      'Floaty Moon',
      'Turbo Speedrun',
      'Glacier Slide',
    ]);

    const moods: LightingPreset[] = [
      'sunny',
      'misty_dawn',
      'golden_hour',
      'twilight_dusk',
      'alpenglow_sunset',
    ];
    for (const m of moods) {
      expect(LIGHTING_MOOD_META[m]).toBeDefined();
      expect(LIGHTING_MOOD_META[m].swatchHexes.length).toBe(3);
      expect(LIGHTING_MOOD_META[m].gradientCss).toContain('linear-gradient');
    }

    expect(LEVEL_META_FIELDS.length).toBeGreaterThanOrEqual(14);
    expect(ARCHITECTURAL_PREFABS.length).toBe(6);
    expect(STARTER_TEMPLATES.length).toBe(5);
  });

  test('PhysicsWorld.createSync constructs synchronously matching PhysicsWorld.create', async () => {
    const syncPhys = PhysicsWorld.createSync(WORLD_1_PHASES[0]);
    const asyncPhys = await PhysicsWorld.create(WORLD_1_PHASES[0]);
    try {
      expect(syncPhys.getWaterVolumes()).toEqual(asyncPhys.getWaterVolumes());
      expect(syncPhys.getSolidPillarBoxesPx()).toEqual(asyncPhys.getSolidPillarBoxesPx());
    } finally {
      syncPhys.dispose();
      asyncPhys.dispose();
    }
  });
});

describe('EditorStore World 1 & Starter Templates Validation', () => {
  test('100% of World 1 phases (1-1..1-5) and all 4 Starter Templates validate with 0 critical errors', () => {
    const store = new EditorStore();
    for (const phase of WORLD_1_PHASES) {
      store.loadTemplate(phase.id);
      const errors = store.validation.issues.filter((i) => i.severity === 'error');
      expect(errors).toEqual([]);
      expect(store.validation.scoreLabel).toBe('Play-Ready (0 issues)');
      expect(store.analytics.waterGapCount).toBe(phase.floor_gaps.length);
      expect(store.analytics.waterGapMax).toBe(8);
      expect(store.analytics.screenIntensity.length).toBe(phase.screen_count);
      expect(store.analytics.totalCoins).toBe(phase.coins.length);
      expect(store.analytics.totalWonderCoins).toBe(phase.wonder_coins?.length ?? 0);
    }

    for (const tpl of STARTER_TEMPLATES) {
      expect(store.loadTemplate(tpl.id)).toBe(true);
      expect(store.validation.issues).toEqual([]);
      expect(store.validation.scoreLabel).toBe('Play-Ready (0 issues)');
    }
  });
});

describe('EditorStore Transactions, Undo/Redo, Selection & Geometry Ops', () => {
  test('transaction coalescing: 10 slider updates in 1 transaction = 1 undo step, undo -> redo -> identical JSON', () => {
    const store = new EditorStore(cloneWorld1Phase('1-1'));
    const ref: EntityRef = { kind: 'coin', index: 0 };
    const beforeJson = JSON.stringify(store.level);

    store.beginTransaction();
    for (let step = 1; step <= 10; step++) {
      store.updateEntity(ref, { x: 112 + step * 5, y: 214 - step * 2 });
    }
    expect(store.undoStack.length).toBe(0);
    store.commitTransaction('slider-drag');
    expect(store.undoStack.length).toBe(1);

    const afterJson = JSON.stringify(store.level);
    expect(afterJson).not.toBe(beforeJson);
    expect(store.level.coins[0]).toEqual({ x: 162, y: 194 });

    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.level)).toBe(beforeJson);
    expect(store.undoStack.length).toBe(0);
    expect(store.redoStack.length).toBe(1);

    expect(store.redo()).toBe(true);
    expect(JSON.stringify(store.level)).toBe(afterJson);
    expect(store.redoStack.length).toBe(0);

    // Cancel transaction reverts cleanly with zero undo pollution
    store.beginTransaction();
    store.updateEntity(ref, { x: 999, y: 50 });
    expect(store.level.coins[0].x).toBe(999);
    store.cancelTransaction();
    expect(JSON.stringify(store.level)).toBe(afterJson);
    expect(store.undoStack.length).toBe(1);
  });

  test('multi-selection move, align, distribute, mirror, copy/paste, duplicate, delete & layer locks', () => {
    const store = new EditorStore();
    store.loadTemplate('blank_meadow');
    store.setSnapToGrid(false);

    // Place 3 coins at distinct locations
    const c1 = store.addEntity('coin', 400, 180, undefined, { snapOverride: false });
    const c2 = store.addEntity('coin', 520, 140, undefined, { snapOverride: false });
    const c3 = store.addEntity('coin', 700, 200, undefined, { snapOverride: false });
    const spiderRef = store.addEntity('spider', 800, FLOOR_Y, undefined, { snapOverride: false });

    // Multi-selection move (also shifts spider patrol bounds)
    store.setSelection([c1, c2, c3, spiderRef]);
    const oldP0 = store.level.spiders[spiderRef.index].patrol_x0;
    const oldP1 = store.level.spiders[spiderRef.index].patrol_x1;
    store.moveSelection(40, -10, false);
    expect(store.level.coins[c1.index]).toEqual({ x: 440, y: 170 });
    expect(store.level.coins[c2.index]).toEqual({ x: 560, y: 130 });
    expect(store.level.coins[c3.index]).toEqual({ x: 740, y: 190 });
    expect(store.level.spiders[spiderRef.index].x).toBe(840);
    expect(store.level.spiders[spiderRef.index].patrol_x0).toBe(oldP0 + 40);
    expect(store.level.spiders[spiderRef.index].patrol_x1).toBe(oldP1 + 40);

    // Align top & distribute horizontally across the 3 coins
    store.setSelection([c1, c2, c3]);
    store.alignSelection('top');
    expect(store.level.coins[c1.index].y).toBe(130);
    expect(store.level.coins[c2.index].y).toBe(130);
    expect(store.level.coins[c3.index].y).toBe(130);

    store.distributeSelectionHoriz();
    // Midpoint between 440 and 740 is 590
    expect(store.level.coins[c1.index].x).toBe(440);
    expect(store.level.coins[c2.index].x).toBe(590);
    expect(store.level.coins[c3.index].x).toBe(740);

    // Mirror horizontally (c1 at 440..456, c2 at 590..606, c3 at 740..756; plus spider flip)
    store.setSelection([c1, spiderRef]);
    const prevVx = store.level.spiders[spiderRef.index].vx;
    store.mirrorSelectionHoriz();
    expect(store.level.spiders[spiderRef.index].vx).toBe(-prevVx);
    expect(store.level.coins[c1.index].x).toBeGreaterThan(700);

    // Copy & paste preserves relative layout and generates unique Wonder Coin IDs
    const wcRef = store.addEntity('wonder_coin', 480, 110, undefined, { snapOverride: false });
    const wcBeforeId = (getEntityData(store.level, wcRef) as { id: number }).id;
    store.setSelection([c2, wcRef]);
    expect(store.copySelection()).toBe(2);
    const pasted = store.pasteAt(900, 100);
    expect(pasted.length).toBe(2);
    const pastedWc = getEntityData(store.level, pasted[1]) as { id: number; x: number; y: number };
    expect(pastedWc.id).not.toBe(wcBeforeId);

    // Duplicate selection
    store.setSelection([c2]);
    const duped = store.duplicateSelection(32);
    expect(duped.length).toBe(1);
    expect(store.level.coins[duped[0].index].x).toBe(store.level.coins[c2.index].x + 32);

    // Layer lock prevents selection/mutation
    store.setLayerLocked('enemies', true);
    expect(store.selectAllInLayer('enemies')).toEqual([]);
    store.setLayerLocked('enemies', false);

    // Delete multi-selection across shared platforms array (terrace + pillar)
    const platCountBefore = store.level.platforms.length;
    const pTerrace = store.addEntity('platform_terrace', 1300, 220, undefined, { snapOverride: false });
    const pPillar = store.addEntity('platform_pillar', 1500, 172, undefined, { snapOverride: false });
    expect(store.level.platforms.length).toBe(platCountBefore + 2);
    store.setSelection([pTerrace, pPillar]);
    expect(store.deleteSelection()).toBe(2);
    expect(store.level.platforms.length).toBe(platCountBefore);
    expect(ALL_LAYERS.includes(getEntityLayer('coin'))).toBe(true);
  });

  test('floor_gaps stays sorted ascending while preserving selection', () => {
    const store = new EditorStore();
    store.loadTemplate('blank_meadow');
    store.setSnapToGrid(false);

    const gHigh = store.addEntity('floor_gap', 900, FLOOR_Y, undefined, { snapOverride: false });
    const gMid = store.addEntity('floor_gap', 500, FLOOR_Y, undefined, { snapOverride: false });
    expect(store.level.floor_gaps).toEqual([0, 500, 900]);
    expect(gMid.index).toBe(1);
    expect(gHigh).toBeDefined();

    // Drag gap at index 2 (900) left past 500 -> becomes index 1!
    store.setSelection([{ kind: 'floor_gap', index: 2 }]);
    store.moveSelection(-600, 0, false);
    expect(store.level.floor_gaps).toEqual([0, 300, 500]);
    expect(store.selection).toEqual([{ kind: 'floor_gap', index: 1 }]);
  });
});

describe('EditorStore Prefab Stamping, Coin Arcs & Physics Presets', () => {
  test('prefab stamping remaps rail_index accurately onto non-empty level.rails', () => {
    const store = new EditorStore(cloneWorld1Phase('1-3'));
    // Phase 1-3 already has 2 rails (indices 0 and 1)
    expect(store.level.rails.length).toBe(2);
    const prevSpikeBlocks = store.level.spike_blocks.length;

    const stamped = store.stampPrefab('pendulum_grand_spire', 2400);
    expect(stamped.length).toBeGreaterThan(0);
    expect(store.level.rails.length).toBe(3);
    expect(store.level.spike_blocks.length).toBe(prevSpikeBlocks + 1);

    const newSpikeBlock = store.level.spike_blocks[store.level.spike_blocks.length - 1];
    expect(newSpikeBlock.rail_index).toBe(2); // Remapped onto new rail index 2, NOT 0!

    // Also test Skyforge Ember Elevator (VERT rail + RAIL float_platform)
    const prevFloats = store.level.float_platforms.length;
    store.stampPrefab('skyforge_ember_elevator', 2800);
    expect(store.level.rails.length).toBe(4);
    const newRailFloat = store.level.float_platforms[prevFloats];
    expect(newRailFloat.mode).toBe('RAIL');
    expect(newRailFloat.rail_index).toBe(3);

    // Ensure bounds calculation for rail-attached spike_block works
    const sbBounds = getEntityBoundsPx(store.level, {
      kind: 'spike_block',
      index: store.level.spike_blocks.length - 1,
    });
    expect(sbBounds).not.toBeNull();
    expect(sbBounds!.x).toBeGreaterThan(2400);
  });

  test('parabolic coin arc stamping creates clean parabolic coin coordinates in 1 undo step', () => {
    const store = new EditorStore();
    store.loadTemplate('blank_meadow');
    const beforeCount = store.level.coins.length;

    const refs = store.stampCoinArc(400, 200, 600, 200, 5, 60);
    expect(refs.length).toBe(5);
    expect(store.level.coins.length).toBe(beforeCount + 5);

    const arc = store.level.coins.slice(beforeCount);
    expect(arc[0]).toEqual({ x: 400, y: 200 });
    expect(arc[1]).toEqual({ x: 450, y: 155 });
    expect(arc[2]).toEqual({ x: 500, y: 140 }); // Vertex = 200 - 60 = 140
    expect(arc[3]).toEqual({ x: 550, y: 155 });
    expect(arc[4]).toEqual({ x: 600, y: 200 });

    // Single undo removes the whole coin arc
    expect(store.undo()).toBe(true);
    expect(store.level.coins.length).toBe(beforeCount);
  });

  test('physics preset application (Tight Kaizo -> resetAllPhysics() restores -1)', () => {
    const store = new EditorStore(cloneWorld1Phase('1-1'));
    expect(store.applyPhysicsPreset('Tight Kaizo')).toBe(true);
    expect(store.level.physics.walk_max_speed).toBe(215);
    expect(store.level.physics.run_max_speed).toBe(268);
    expect(store.level.physics.ground_counter_accel).toBe(820);

    store.setLightingPreset('twilight_dusk');
    expect(store.level.defaultLighting).toBe('twilight_dusk');

    store.resetAllPhysics();
    for (const spec of PHYSICS_FIELD_SPECS) {
      expect(store.level.physics[spec.key]).toBe(-1);
    }
  });
});

describe('Live Validator & Auto-Fix Helpers', () => {
  test('detects missing last_star, >8 floor_gaps, invalid rail_index, fish outside gap, and bouncepad/gap overlap — and resolves cleanly', () => {
    const store = new EditorStore();
    store.loadTemplate('blank_meadow');
    store.setSnapToGrid(false);

    // 1. Delete last_star
    store.setSelection([{ kind: 'last_star', index: 0 }]);
    store.deleteSelection();
    expect(store.level.last_star).toBeNull();
    expect(
      store.validation.issues.some((i) => i.severity === 'error' && i.message.includes('last_star')),
    ).toBe(true);

    // 2. Add >8 floor_gaps (total 9)
    for (let g = 1; g <= 8; g++) {
      store.addEntity('floor_gap', 350 + g * 120, FLOOR_Y, undefined, { snapOverride: false });
    }
    expect(store.level.floor_gaps.length).toBe(9);
    expect(
      store.validation.issues.some((i) => i.severity === 'error' && i.message.includes('9/8')),
    ).toBe(true);

    // 3. Invalid rail_index on spike_block & RAIL float_platform
    store.addEntity(
      'spike_block',
      400,
      120,
      { rail_index: 99, t_offset: 0, speed: 2.5 },
      { snapOverride: false },
    );
    store.addEntity(
      'float_platform',
      500,
      160,
      { mode: 'RAIL', rail_index: 42, tile_count: 3 },
      { snapOverride: false },
    );
    expect(
      store.validation.issues.filter((i) => i.severity === 'error' && i.message.includes('rail_index')).length,
    ).toBe(2);

    // 4. Fish & blue flame outside water gaps
    store.addEntity('fish', 100, FLOOR_Y, undefined, { snapOverride: false });
    store.addEntity('blue_flame', 120, FLOOR_Y, undefined, { snapOverride: false });
    expect(
      store.validation.issues.some((i) => i.severity === 'error' && i.message.includes('outside WaterVolume')),
    ).toBe(true);

    // 5. Bouncepad overlapping a floor gap (gap at 470..502 -> bouncepad at x=456 has center 480 inside gap)
    store.addEntity('bouncepad_small', 456, FLOOR_Y, undefined, { snapOverride: false });
    expect(
      store.validation.issues.some((i) => i.severity === 'error' && i.message.includes('overlaps water gap')),
    ).toBe(true);

    // 6. Unbraced bridge
    store.addEntity('bridge', 1600, 172, { brick_count: 5 }, { snapOverride: false });
    const platCountBeforeBrace = store.level.platforms.length;
    const braceAdded = store.autoBraceBridgesWithPiers();
    expect(braceAdded).toBeGreaterThanOrEqual(2);
    expect(store.level.platforms.length).toBe(platCountBeforeBrace + 2);

    // 7. Snap fish & flames cleanly to water gaps
    const snapped = store.snapFishAndFlamesToGaps();
    expect(snapped).toBe(2);

    // 8. Auto-resolve fixes all remaining errors cleanly!
    const fixes = store.applyAutoResolve();
    expect(fixes).toBeGreaterThan(0);

    store.runValidationNow();
    const remainingErrors = store.validation.issues.filter((i) => i.severity === 'error');
    expect(remainingErrors).toEqual([]);
    expect(store.level.last_star).not.toBeNull();
    expect(store.level.floor_gaps.length).toBeLessThanOrEqual(8);

    // Also verify all refs in listEntityRefs resolve valid bounds
    for (const ref of listEntityRefs(store.level)) {
      expect(getEntityBoundsPx(store.level, ref)).not.toBeNull();
    }
  });

  test('all 6 prefabs stamp with 0 validation errors, resizeEntity/meta/ghostTrail/subscribe work cleanly, and rail deletion updates rail_index', () => {
    for (const prefab of ARCHITECTURAL_PREFABS) {
      const store = new EditorStore();
      store.loadTemplate('blank_meadow');
      store.stampPrefab(prefab.id, 600);
      const errors = store.validation.issues.filter((i) => i.severity === 'error');
      expect(errors).toEqual([]);
    }

    const store = new EditorStore();
    store.loadTemplate('blank_meadow');
    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications++;
    });

    const pRef = store.addEntity('platform_terrace', 640, 220, undefined, { snapOverride: false });
    store.resizeEntity(pRef, { tile_width: 4, tile_height: 2 });
    expect(store.level.platforms[pRef.index].tile_width).toBe(4);
    expect(store.level.platforms[pRef.index].tile_height).toBe(2);

    store.updateLevelMeta({ name: 'Renamed Meadow', difficulty: 4 });
    expect(store.level.name).toBe('Renamed Meadow');
    expect(store.level.difficulty).toBe(4);

    store.applyEstimatedParTime();
    expect(store.level.par_time).toBe(store.analytics.estimatedParSec);

    store.setGhostTrail([{ x: 64, y: 252, vx: 120, vy: 0, onGround: true, wonder: false, t: 0 }]);
    expect(store.ghostTrail.length).toBe(1);
    expect(notifications).toBeGreaterThanOrEqual(4);
    unsub();

    // Rail deletion shifts later rail indices and flags error if 0 rails remain
    const r0 = store.addEntity('rail', 400, 140, undefined, { snapOverride: false });
    const r1 = store.addEntity('rail', 800, 140, undefined, { snapOverride: false });
    const sb = store.addEntity('spike_block', 800, 140, { rail_index: r1.index }, { snapOverride: false });
    expect(store.level.spike_blocks[sb.index].rail_index).toBe(1);

    store.setSelection([r0]);
    store.deleteSelection();
    expect(store.level.rails.length).toBe(1);
    expect(store.level.spike_blocks[sb.index].rail_index).toBe(0);

    store.setSelection([{ kind: 'rail', index: 0 }]);
    store.deleteSelection();
    expect(store.level.rails.length).toBe(0);
    expect(
      store.validation.issues.some((i) => i.severity === 'error' && i.message.includes('rail_index')),
    ).toBe(true);
  });
});

describe('Wave 4 Smart Co-Designer Assists, Rail Pruning & Course Balance Report', () => {
  test('generateCoinArcForSelection() adds non-overlapping parabolic coins above bridge/terrace/gap in 1 Undo step', () => {
    const store = new EditorStore();
    store.loadTemplate('blank_meadow');
    store.setSnapToGrid(false);
    // Clear starter coins so test surface arcs cleanly
    store.level.coins = [];
    store.undoStack = [];

    // 1. Bridge arc
    const bridgeRef = store.addEntity('bridge', 600, 172, { brick_count: 6 }, { snapOverride: false });
    const undoBeforeBridgeArc = store.undoStack.length;
    store.setSelection([bridgeRef]);
    const addedBridge = store.generateCoinArcForSelection(5, 56);
    expect(addedBridge).toBe(5);
    expect(store.undoStack.length).toBe(undoBeforeBridgeArc + 1);
    const bridgeCoins = store.level.coins.slice(-5);
    for (const c of bridgeCoins) {
      // Top surface is y=172; coin bottom (c.y + 16) must stay >= 28px above 172
      expect(172 - (c.y + 16)).toBeGreaterThanOrEqual(28);
    }
    // Parabolic vertex sits strictly higher (smaller y) than endpoints
    expect(bridgeCoins[2].y).toBeLessThan(bridgeCoins[0].y);
    expect(bridgeCoins[2].y).toBeLessThan(bridgeCoins[4].y);

    // Repeating on same bridge skips all 5 overlapping coins (distance < 24px)
    expect(store.generateCoinArcForSelection(5, 56)).toBe(0);
    expect(store.undoStack.length).toBe(undoBeforeBridgeArc + 1);

    // Undo removes the whole bridge coin arc in 1 step
    expect(store.undo()).toBe(true);
    expect(store.level.coins.length).toBe(0);

    // 2. Terrace arc skipping a slot blocked by an existing star_yellow
    const terraceRef = store.addEntity('platform_terrace', 1000, 220, { tile_width: 3, tile_height: 1 }, { snapOverride: false });
    const terraceTop = platformTopY(1); // 220
    // Terrace center is x=1072; middle arc coin vertex will be at (1064, 120). Place star nearby within <24px.
    store.addEntity('star_yellow', 1064, 122, undefined, { snapOverride: false });
    store.setSelection([terraceRef]);
    const addedTerrace = store.generateCoinArcForSelection(5, 56);
    expect(addedTerrace).toBe(4);
    for (const c of store.level.coins) {
      expect(terraceTop - (c.y + 16)).toBeGreaterThanOrEqual(28);
      expect(Math.hypot(c.x - 1064, c.y - 122)).toBeGreaterThanOrEqual(24);
    }

    // 3. Floor gap & bouncepad arcs + unsupported entity returns 0
    const gapRef = store.addEntity('floor_gap', 1400, FLOOR_Y, undefined, { snapOverride: false });
    store.setSelection([gapRef]);
    const addedGap = store.generateCoinArcForSelection(5, 56);
    expect(addedGap).toBe(5);
    for (const c of store.level.coins.slice(-5)) {
      expect(FLOOR_Y - (c.y + 16)).toBeGreaterThanOrEqual(28);
    }

    const padRef = store.addEntity('bouncepad_medium', 1650, FLOOR_Y, undefined, { snapOverride: false });
    store.setSelection([padRef]);
    const addedPad = store.generateCoinArcForSelection(5, 56);
    expect(addedPad).toBe(5);
    for (const c of store.level.coins.slice(-5)) {
      expect(FLOOR_Y - 18 - (c.y + 16)).toBeGreaterThanOrEqual(28);
    }

    const spiderRef = store.addEntity('spider', 1800, FLOOR_Y, undefined, { snapOverride: false });
    store.setSelection([spiderRef]);
    expect(store.generateCoinArcForSelection()).toBe(0);
  });

  test('pruneUnusedRails() removes unreferenced rails, preserves referenced rails & remaps rail_index accurately', () => {
    const store = new EditorStore();
    store.loadTemplate('blank_meadow');
    store.setSnapToGrid(false);

    // Add 4 rails: r0 (unused), r1 (used by RAIL float), r2 (referenced only by STATIC float -> unused), r3 (used by spike_block)
    const r0 = store.addEntity('rail', 300, 140, { layout: 'HORIZ', w: 6, h: 1 }, { snapOverride: false });
    const r1 = store.addEntity('rail', 600, 140, { layout: 'VERT', w: 1, h: 6 }, { snapOverride: false });
    const r2 = store.addEntity('rail', 900, 140, { layout: 'HORIZ', w: 6, h: 1 }, { snapOverride: false });
    const r3 = store.addEntity('rail', 1200, 100, { layout: 'RECT', w: 5, h: 4 }, { snapOverride: false });

    const fpRail = store.addEntity(
      'float_platform',
      600,
      140,
      { mode: 'RAIL', rail_index: r1.index, t_offset: 1, speed: 2 },
      { snapOverride: false },
    );
    const fpStatic = store.addEntity(
      'float_platform',
      900,
      180,
      { mode: 'STATIC', rail_index: r2.index, t_offset: 0, speed: 0 },
      { snapOverride: false },
    );
    const sb = store.addEntity(
      'spike_block',
      1200,
      100,
      { rail_index: r3.index, t_offset: 0, speed: 3 },
      { snapOverride: false },
    );
    expect(r0.index).toBe(0);
    expect(store.level.rails.length).toBe(4);

    // Select r1 and r0 to verify selection remapping
    store.setSelection([r0, r1]);
    const undoBefore = store.undoStack.length;
    const removed = store.pruneUnusedRails();
    expect(removed).toBe(2);
    expect(store.undoStack.length).toBe(undoBefore + 1);
    expect(store.level.rails.length).toBe(2);
    expect(store.level.rails[0].x).toBe(600);
    expect(store.level.rails[1].x).toBe(1200);

    // Rail references accurately remapped (1 -> 0, 3 -> 1)
    expect(store.level.float_platforms[fpRail.index].rail_index).toBe(0);
    expect(store.level.float_platforms[fpStatic.index].mode).toBe('STATIC');
    expect(store.level.float_platforms[fpStatic.index].rail_index).toBe(0);
    expect(store.level.spike_blocks[sb.index].rail_index).toBe(1);
    expect(store.selection).toEqual([{ kind: 'rail', index: 0 }]);

    // Second prune is a no-op
    expect(store.pruneUnusedRails()).toBe(0);

    // Undo cleanly restores all 4 rails and old rail_index bindings
    expect(store.undo()).toBe(true);
    expect(store.level.rails.length).toBe(4);
    expect(store.level.float_platforms[fpRail.index].rail_index).toBe(1);
    expect(store.level.spike_blocks[sb.index].rail_index).toBe(3);
  });

  test('computeBalanceReport() compares World 1-5 against a sparse blank stage', () => {
    // 1. World 1-5 (CREATORS_PLAYGROUND) is well-balanced with all items 'ok'
    const store = new EditorStore(cloneWorld1Phase('1-5'));
    const report15 = store.computeBalanceReport();
    expect(report15.length).toBeGreaterThanOrEqual(5);
    expect(report15.every((item) => item.status === 'ok')).toBe(true);
    expect(report15.some((item) => item.category === 'Checkpoints' && item.status === 'ok')).toBe(true);
    expect(report15.some((item) => item.category === 'Whimsy' && item.status === 'ok')).toBe(true);
    expect(report15.some((item) => item.category === 'Water Shader' && item.status === 'ok')).toBe(true);
    expect(report15.some((item) => item.category === 'Pacing' && item.status === 'ok')).toBe(true);

    // 2. Sparse blank stage flags long >1600px checkpoint gap, 0 coins, missing Whimsy items & 0 threats
    store.loadTemplate('blank_meadow');
    store.level.coins = [];
    store.level.checkpoints = [];
    store.level.wonder_coins = [];
    store.level.wonder_flower = null;
    store.level.wonder_seed = null;
    store.runValidationNow();

    const sparseReport = store.computeBalanceReport();
    expect(
      sparseReport.some((r) => r.status === 'warn' && r.category === 'Checkpoints' && r.message.includes('1600px')),
    ).toBe(true);
    expect(sparseReport.some((r) => r.status === 'warn' && r.category === 'Coins')).toBe(true);
    expect(sparseReport.some((r) => r.status === 'warn' && r.category === 'Whimsy')).toBe(true);
    expect(sparseReport.some((r) => r.status === 'ok' && r.category === 'Water Shader')).toBe(true);
    expect(sparseReport.some((r) => r.status === 'tip' && r.category === 'Pacing')).toBe(true);

    // 3. Crowded screen + >8 water gaps + unused rail trigger warnings/tips
    for (let i = 0; i < 9; i++) {
      store.level.floor_gaps.push(300 + i * 100);
    }
    for (let i = 0; i < 5; i++) {
      store.level.spiders.push({ x: 120 + i * 40, vx: 40, patrol_x0: 100, patrol_x1: 350, frame_index: 0 });
    }
    store.level.rails.push({ layout: 'HORIZ', x: 500, y: 120, w: 4, h: 1, end_cap: 1 });
    store.runValidationNow();

    const overloadedReport = store.computeBalanceReport();
    expect(overloadedReport.some((r) => r.status === 'warn' && r.category === 'Water Shader')).toBe(true);
    expect(overloadedReport.some((r) => r.status === 'warn' && r.category === 'Pacing')).toBe(true);
    expect(overloadedReport.some((r) => r.status === 'tip' && r.category === 'Rails')).toBe(true);
  });
});
