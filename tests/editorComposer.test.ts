import { describe, expect, test } from 'bun:test';
import { STARTER_TEMPLATES, cloneLevelData } from '../src/editor/catalog';
import {
  COMPOSER_SEGMENTS,
  COURSE_RECIPES,
  appendSegmentToLevel,
  composeFullCourseFromRecipe,
  type ComposerSegmentId,
} from '../src/editor/composer';
import {
  EditorStore,
  listEntityRefs,
  searchEntities,
} from '../src/editor/state';
import { PhysicsWorld } from '../src/physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../src/physics/validator';

describe('Wave 5A Kishotenketsu Segment Composer', () => {
  test('every one of the 6 COMPOSER_SEGMENTS appends onto Blank Meadow with 0 overlaps and 0 reachability issues', () => {
    expect(COMPOSER_SEGMENTS.length).toBe(6);

    const expectedIds: ComposerSegmentId[] = [
      'meadow_intro',
      'twin_pier_gorge',
      'timber_saw_mill',
      'pendulum_spire',
      'whimsy_canyon',
      'skyforge_finale',
    ];
    expect(COMPOSER_SEGMENTS.map((s) => s.id)).toEqual(expectedIds);

    for (const seg of COMPOSER_SEGMENTS) {
      expect(seg.screens).toBe(2);
      const base = cloneLevelData(STARTER_TEMPLATES[0].level);
      const res = appendSegmentToLevel(base, seg.id);

      expect(res.addedCount).toBeGreaterThan(0);
      expect(res.skippedGaps).toBe(0);
      expect(res.startX).toBe(2400);
      expect(res.endX).toBe(3200);
      expect(res.level.screen_count).toBe(8);
      expect(res.level.last_star).not.toBeNull();

      // Sequential unique wonder_coin IDs (1..N)
      const wcIds = (res.level.wonder_coins || []).map((wc) => wc.id);
      expect(wcIds).toEqual(wcIds.map((_, i) => i + 1));

      // Direct PhysicsWorld + World Volume Validator check
      const phys = PhysicsWorld.createSync(res.level);
      try {
        const val = validateAndResolveWorldVolumes(res.level, phys);
        expect(val.overlaps).toEqual([]);
        expect(val.reachabilityIssues).toEqual([]);
        expect(val.adjustments).toEqual([]);
      } finally {
        phys.dispose();
      }

      // EditorStore validation check
      const store = new EditorStore(res.level);
      const storeVal = store.runValidationNow();
      expect(storeVal.issues.filter((i) => i.severity === 'error')).toEqual([]);
    }
  });

  test('every ordered pair of all 6 segments chains cleanly with 0 overlaps and 0 reachability issues', () => {
    for (const segA of COMPOSER_SEGMENTS) {
      for (const segB of COMPOSER_SEGMENTS) {
        const store = new EditorStore(cloneLevelData(STARTER_TEMPLATES[0].level));
        store.appendComposerSegment(segA.id);
        store.appendComposerSegment(segB.id);
        const val = store.runValidationNow();
        const errors = val.issues.filter((i) => i.severity === 'error');
        expect(errors).toEqual([]);
      }
    }
  });

  test('chaining 5+ segments with >8 proposed gaps caps floor_gaps <= 8 and leaves 0 orphaned fish/flames', () => {
    const store = new EditorStore(cloneLevelData(STARTER_TEMPLATES[0].level));
    // Blank Meadow already has 1 gap [0].
    // Chain 6 gap-containing segments proposing 2+2+2+1+1+1 = 9 more gaps (10 total > 8 cap):
    const chain: ComposerSegmentId[] = [
      'twin_pier_gorge', // +2 gaps (total 3)
      'twin_pier_gorge', // +2 gaps (total 5)
      'timber_saw_mill', // +1 gap (total 6)
      'pendulum_spire',  // +1 gap (total 7)
      'whimsy_canyon',   // +1 gap (total 8)
      'twin_pier_gorge', // +2 proposed -> BOTH skipped! (fish + blue_flame must be omitted)
      'skyforge_finale', // +1 proposed -> skipped! (fire_flame must be omitted)
    ];

    let totalSkipped = 0;
    for (const segId of chain) {
      const res = store.appendComposerSegment(segId);
      totalSkipped += res.skippedGaps;
    }

    expect(totalSkipped).toBe(3);
    expect(store.level.floor_gaps.length).toBeLessThanOrEqual(8);
    expect(store.level.floor_gaps.length).toBe(8);
    expect(store.level.screen_count).toBeLessThanOrEqual(20);

    // Every remaining fish & flame must sit cleanly inside an actual floor_gap
    const val = store.runValidationNow();
    expect(val.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(val.issues.some((i) => i.message.includes('outside WaterVolume'))).toBe(false);

    const phys = PhysicsWorld.createSync(store.level);
    try {
      for (const f of [...store.level.fish, ...store.level.faster_fish]) {
        expect(phys.isInWaterGapPx(f.x, 0)).toBe(true);
      }
      for (const fl of [...store.level.blue_flames, ...store.level.fire_flames]) {
        expect(phys.isInWaterGapPx(fl.x + 16, 0)).toBe(true);
      }
    } finally {
      phys.dispose();
    }
  });

  test('rail_index remaps accurately across multiple appended rail segments', () => {
    const store = new EditorStore(cloneLevelData(STARTER_TEMPLATES[0].level));
    // Add an initial custom rail at index 0 so baseRailIdx starts non-zero (1)
    store.addEntity('rail', 400, 120, { layout: 'HORIZ', w: 4, h: 1 }, { snapOverride: false });
    expect(store.level.rails.length).toBe(1);

    // 1. timber_saw_mill adds rail #1 (HORIZ) + RAIL float_platform referencing rail_index 1
    store.appendComposerSegment('timber_saw_mill');
    expect(store.level.rails.length).toBe(2);
    const millFloat = store.level.float_platforms.find((fp) => fp.mode === 'RAIL');
    expect(millFloat).toBeDefined();
    expect(millFloat!.rail_index).toBe(1);

    // 2. pendulum_spire adds rail #2 (RECT) + spike_block referencing rail_index 2
    store.appendComposerSegment('pendulum_spire');
    expect(store.level.rails.length).toBe(3);
    expect(store.level.spike_blocks.length).toBe(1);
    expect(store.level.spike_blocks[0].rail_index).toBe(2);

    // 3. skyforge_finale adds rail #3 (VERT) + RAIL float_platform referencing rail_index 3
    store.appendComposerSegment('skyforge_finale');
    expect(store.level.rails.length).toBe(4);
    const railFloats = store.level.float_platforms.filter((fp) => fp.mode === 'RAIL');
    expect(railFloats.length).toBe(2);
    expect(railFloats[0].rail_index).toBe(1);
    expect(railFloats[1].rail_index).toBe(3);

    const val = store.runValidationNow();
    expect(val.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('Wave 5A Full-Course Recipes', () => {
  test('all 3 COURSE_RECIPES compose full stages that pass EditorStore.runValidationNow() with 0 errors', () => {
    expect(COURSE_RECIPES.map((r) => r.id)).toEqual(['sprint_4', 'classic_6', 'gauntlet_10']);

    const expectedMeta = [
      { id: 'sprint_4' as const, screens: 4, par: 42 },
      { id: 'classic_6' as const, screens: 6, par: 58 },
      { id: 'gauntlet_10' as const, screens: 10, par: 90 },
    ];

    for (const meta of expectedMeta) {
      const level = composeFullCourseFromRecipe(meta.id, {
        name: `Recipe ${meta.id}`,
        lighting: 'twilight_dusk',
      });
      expect(level.screen_count).toBe(meta.screens);
      expect(level.par_time).toBe(meta.par);
      expect(level.name).toBe(`Recipe ${meta.id}`);
      expect(level.defaultLighting).toBe('twilight_dusk');
      expect(level.last_star).not.toBeNull();
      expect(level.floor_gaps.length).toBeLessThanOrEqual(8);

      const store = new EditorStore(level);
      const val = store.runValidationNow();
      expect(val.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(val.scoreLabel).toBe('Play-Ready (0 issues)');
    }

    // Verify Grand Alpine Odyssey (10 screens) passes every balance category cleanly
    const gauntletStore = new EditorStore(composeFullCourseFromRecipe('gauntlet_10'));
    const report = gauntletStore.computeBalanceReport();
    expect(report.every((item) => item.status === 'ok')).toBe(true);
  });
});

describe('Wave 5A Entity Search Index & Store Undo/Redo', () => {
  test('searchEntities() indexes all entities sorted by xPx ascending and filters accurately', () => {
    const course = composeFullCourseFromRecipe('gauntlet_10');
    const allItems = searchEntities(course, '');
    const allRefs = listEntityRefs(course);

    expect(allItems.length).toBe(allRefs.length);
    for (let i = 1; i < allItems.length; i++) {
      expect(allItems[i].xPx).toBeGreaterThanOrEqual(allItems[i - 1].xPx);
    }

    // "bridge" finds all Rope Bridges
    const bridges = searchEntities(course, 'bridge');
    expect(bridges.length).toBe(2);
    expect(bridges.every((b) => b.kind === 'bridge')).toBe(true);

    // "S2" filters strictly to Screen 2 (400 <= xPx < 800)
    const s2Items = searchEntities(course, 'S2');
    expect(s2Items.length).toBeGreaterThan(0);
    expect(s2Items.every((it) => it.screenIndex === 2 && it.xPx >= 400 && it.xPx < 800)).toBe(true);

    // "S3" filters strictly to Screen 3 (800 <= xPx < 1200)
    const s3Items = searchEntities(course, 'S3');
    expect(s3Items.length).toBeGreaterThan(0);
    expect(s3Items.every((it) => it.screenIndex === 3 && it.xPx >= 800 && it.xPx < 1200)).toBe(true);

    // "wonder" matches wonder_* entities + WONDER_WAVE float platforms
    const wonderItems = searchEntities(course, 'wonder');
    expect(wonderItems.length).toBeGreaterThanOrEqual(8);
    expect(
      wonderItems.every((it) => it.kind.startsWith('wonder_') || it.summary.includes('WONDER_WAVE')),
    ).toBe(true);

    // "saw" finds Circular Saws
    const saws = searchEntities(course, 'saw');
    expect(saws.length).toBe(2);
    expect(saws.every((s) => s.kind === 'circular_saw')).toBe(true);

    // "#2" matches #2 items cleanly without matching #20+
    const hashTwo = searchEntities(course, '#2');
    expect(hashTwo.length).toBeGreaterThan(0);
    expect(hashTwo.every((it) => it.label.includes('#2') && !it.label.includes('#20'))).toBe(true);

    // "#1" excludes singletons whose label lacks #1, and multi-token "S3 bridge" narrows cleanly
    const hashOne = searchEntities(course, '#1');
    expect(hashOne.length).toBeGreaterThan(0);
    expect(hashOne.every((it) => it.label.includes('#1'))).toBe(true);

    const s3Bridges = searchEntities(course, 'S3 bridge');
    expect(s3Bridges.length).toBe(1);
    expect(s3Bridges[0].kind).toBe('bridge');
    expect(s3Bridges[0].screenIndex).toBe(3);
  });

  test('Undo and Redo restore EditorStore cleanly in 1 step for appendComposerSegment & generateCourseFromRecipe', () => {
    const store = new EditorStore(cloneLevelData(STARTER_TEMPLATES[0].level));
    const blankJson = JSON.stringify(store.level);

    // 1. appendComposerSegment = 1 Undo step
    const segRes = store.appendComposerSegment('pendulum_spire');
    expect(segRes.addedCount).toBeGreaterThan(0);
    expect(store.undoStack.length).toBe(1);
    const afterAppendJson = JSON.stringify(store.level);
    expect(afterAppendJson).not.toBe(blankJson);
    expect(store.level.screen_count).toBe(8);

    // 2. generateCourseFromRecipe = 1 Undo step (preserves undoStack instead of wiping it!)
    store.generateCourseFromRecipe('classic_6', { name: 'Studio Undo Test', lighting: 'misty_dawn' });
    expect(store.undoStack.length).toBe(2);
    expect(store.level.name).toBe('Studio Undo Test');
    expect(store.level.defaultLighting).toBe('misty_dawn');
    expect(store.level.screen_count).toBe(6);
    const afterRecipeJson = JSON.stringify(store.level);

    // Undo recipe -> back to appended pendulum_spire
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.level)).toBe(afterAppendJson);
    expect(store.undoStack.length).toBe(1);

    // Undo append -> back to Blank Meadow
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.level)).toBe(blankJson);
    expect(store.undoStack.length).toBe(0);

    // Redo both steps cleanly
    expect(store.redo()).toBe(true);
    expect(JSON.stringify(store.level)).toBe(afterAppendJson);
    expect(store.redo()).toBe(true);
    expect(JSON.stringify(store.level)).toBe(afterRecipeJson);
  });
});
