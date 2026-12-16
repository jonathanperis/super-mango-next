import { describe, expect, test } from 'bun:test';
import {
  LIGHTING_MOOD_META,
  PHYSICS_PRESETS,
  STARTER_TEMPLATES,
  cloneWorld1Phase,
} from '../src/editor/catalog';
import {
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  buildShareCardMetadata,
  detectPhysicsPreset,
} from '../src/editor/shareCard';
import { computeCourseAnalytics } from '../src/editor/state';
import type { LevelData, LightingPreset } from '../src/level/types';

function makeBaseCourse(overrides: Partial<LevelData> = {}): LevelData {
  const base = cloneWorld1Phase('1-1');
  return {
    ...base,
    ...overrides,
    physics: overrides.physics ? { ...overrides.physics } : { ...base.physics },
  };
}

describe('Studio 1200x630 Share Card Metadata & Physics Preset Detection', () => {
  test('exports standard 1200x630 open-graph theatrical dimensions', () => {
    expect(SHARE_CARD_WIDTH).toBe(1200);
    expect(SHARE_CARD_HEIGHT).toBe(630);
  });

  test('buildShareCardMetadata supports all 5 lighting moods and sunny fallback cleanly', () => {
    const moods: LightingPreset[] = [
      'sunny',
      'misty_dawn',
      'golden_hour',
      'twilight_dusk',
      'alpenglow_sunset',
    ];
    const seenBackdrops = new Set<string>();

    for (const mood of moods) {
      const level = makeBaseCourse({
        name: `Course ${mood}`,
        phaseCode: 'C-4',
        defaultLighting: mood,
      });
      const analytics = computeCourseAnalytics(level);
      const meta = buildShareCardMetadata(level, analytics, false);

      expect(meta.moodId).toBe(mood);
      expect(meta.moodLabel).toBe(LIGHTING_MOOD_META[mood].label);
      expect(meta.moodShortLabel).toBe(LIGHTING_MOOD_META[mood].shortLabel);
      expect(meta.moodPalette.skyTopHex).toBe(LIGHTING_MOOD_META[mood].skyTopHex);
      expect(meta.moodPalette.skyMidHex).toBe(LIGHTING_MOOD_META[mood].skyMidHex);
      expect(meta.moodPalette.skyBottomHex).toBe(LIGHTING_MOOD_META[mood].skyBottomHex);
      expect(meta.moodPalette.accentHex).toBe(LIGHTING_MOOD_META[mood].accentHex);
      expect(meta.moodPalette.swatchHexes).toEqual(LIGHTING_MOOD_META[mood].swatchHexes);
      seenBackdrops.add(`${meta.moodPalette.backdropTopHex}->${meta.moodPalette.backdropBottomHex}`);

      const moodChip = meta.statChips.find((c) => c.id === 'mood');
      expect(moodChip?.value).toBe(LIGHTING_MOOD_META[mood].label);
    }

    expect(seenBackdrops.size).toBe(5);

    const noMoodLevel = makeBaseCourse({ defaultLighting: undefined });
    const fallbackMeta = buildShareCardMetadata(noMoodLevel, computeCourseAnalytics(noMoodLevel), false);
    expect(fallbackMeta.moodId).toBe('sunny');
    expect(fallbackMeta.moodLabel).toBe(LIGHTING_MOOD_META.sunny.label);
  });

  test('buildShareCardMetadata reflects creatorVerified true and false states', () => {
    const level = makeBaseCourse({ name: 'Verified Skyway', phaseCode: '1-5' });
    const analytics = computeCourseAnalytics(level);

    const verifiedMeta = buildShareCardMetadata(level, analytics, true);
    expect(verifiedMeta.creatorVerified).toBe(true);
    expect(verifiedMeta.verifiedLabel).toBe('CREATOR VERIFIED');

    const unverifiedMeta = buildShareCardMetadata(level, analytics, false);
    expect(unverifiedMeta.creatorVerified).toBe(false);
    expect(unverifiedMeta.verifiedLabel).toBeNull();
  });

  test('buildShareCardMetadata clamps difficulty stars cleanly into 1..5', () => {
    const levelBase = makeBaseCourse();
    const analytics = computeCourseAnalytics(levelBase);

    const cases: Array<[unknown, number]> = [
      [-5, 1],
      [0, 1],
      [1, 1],
      [2, 2],
      [3, 3],
      [3.6, 4],
      [4, 4],
      [5, 5],
      [12, 5],
      [Number.NaN, Math.max(1, Math.min(5, Math.ceil(analytics.difficultyScore / 20)))],
    ];

    for (const [rawDiff, expectedStars] of cases) {
      const lvl = makeBaseCourse({ difficulty: rawDiff as LevelData['difficulty'] });
      const meta = buildShareCardMetadata(lvl, analytics, false);
      expect(meta.difficultyStars).toBe(expectedStars as 1 | 2 | 3 | 4 | 5);
      expect(meta.difficultyStars).toBeGreaterThanOrEqual(1);
      expect(meta.difficultyStars).toBeLessThanOrEqual(5);
    }

    const undefinedDiff = makeBaseCourse({ difficulty: undefined });
    const derived = buildShareCardMetadata(undefinedDiff, { ...analytics, difficultyScore: 86 }, false);
    expect(derived.difficultyStars).toBe(5);
  });

  test('detects all 5 physics presets, default auto values, and custom physics overrides', () => {
    // Empty or all -1 defaults to Classic Mango
    expect(detectPhysicsPreset({})).toEqual({ id: 'classic_mango', name: 'Classic Mango' });
    expect(
      detectPhysicsPreset({
        walk_max_speed: -1,
        run_max_speed: -1,
        ground_friction: -1,
      }),
    ).toEqual({ id: 'classic_mango', name: 'Classic Mango' });

    for (const preset of PHYSICS_PRESETS) {
      const level = makeBaseCourse({ physics: { ...preset.values } });
      const analytics = computeCourseAnalytics(level);
      const meta = buildShareCardMetadata(level, analytics, false);
      expect(meta.physicsPresetId).toBe(preset.id);
      expect(meta.physicsPresetName).toBe(preset.name);
      const physicsChip = meta.statChips.find((c) => c.id === 'physics');
      expect(physicsChip?.value).toBe(preset.name);
    }

    // Custom override not matching any preset
    const customLevel = makeBaseCourse({
      physics: {
        ...PHYSICS_PRESETS[0].values,
        walk_max_speed: 315,
        air_friction: 15,
      },
    });
    const customMeta = buildShareCardMetadata(
      customLevel,
      computeCourseAnalytics(customLevel),
      true,
    );
    expect(customMeta.physicsPresetId).toBe('custom');
    expect(customMeta.physicsPresetName).toBe('Custom Physics');
  });

  test('produces complete stat chips, QR caption, and tofu-free ASCII display text', () => {
    const playground = structuredClone(STARTER_TEMPLATES[2].level);
    const analytics = computeCourseAnalytics(playground);
    const meta = buildShareCardMetadata(playground, analytics, true);

    expect(meta.eyebrow).toBe('STUDIO COURSE CARD');
    expect(meta.qrCaption).toBe('Scan or open link to play on Web & Mobile');
    expect(meta.screenCount).toBe(playground.screen_count);
    expect(meta.parTimeSec).toBe(playground.par_time);

    const byId = new Map(meta.statChips.map((c) => [c.id, c.value]));
    expect(byId.get('screens')).toBe(`${playground.screen_count} Scr (${analytics.widthMeters}m)`);
    expect(byId.get('par')).toBe(`${playground.par_time}s`);
    expect(byId.get('coins')).toBe(`${analytics.totalCoins}`);
    expect(byId.get('whimsy')).toBe(`${analytics.totalWonderCoins}`);
    expect(byId.get('threats')).toBe(`${analytics.totalEnemies} / ${analytics.totalHazards}`);
    expect(byId.get('waterfalls')).toBe(`${analytics.waterGapCount}/${analytics.waterGapMax}`);
    expect(byId.has('mood')).toBe(true);
    expect(byId.has('physics')).toBe(true);

    // Ensure metadata display lines never rely on Unicode symbol glyphs prone to Linux tofu boxes
    const allDisplayStrings = [
      meta.eyebrow,
      meta.title,
      meta.phaseCode,
      meta.descriptionTeaser,
      meta.difficultyLabel,
      meta.verifiedLabel ?? '',
      meta.moodLabel,
      meta.physicsPresetName,
      meta.qrCaption,
      ...meta.summaryLines,
      ...meta.statChips.flatMap((c) => [c.label, c.value]),
    ];
    for (const s of allDisplayStrings) {
      expect(/^[\x20-\x7E]*$/.test(s)).toBe(true);
    }
  });
});
