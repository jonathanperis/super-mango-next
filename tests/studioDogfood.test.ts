import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import { ENTITY_CATALOG } from '../src/editor/catalog';
import { EditorStore, type EntityRef } from '../src/editor/state';
import {
  createBlankLevel,
  decodeLevelShareCode,
  encodeLevelShareCode,
  exportLevelAsTypeScript,
  normalizeLevelData,
} from '../src/level/codec';
import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import type { LevelData } from '../src/level/types';
import {
  WORLD1_PHASE_1,
  WORLD1_PHASE_2,
  WORLD1_PHASE_3,
  WORLD1_PHASE_4,
  WORLD_1_PHASES,
} from '../src/level/world1';

const ROOT = path.resolve(import.meta.dir, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * Reconstruct any canonical `LevelData` from a completely empty stage using ONLY
 * `EditorStore` Studio APIs (`setLevel`, `updateLevelMeta`, `setLightingPreset`,
 * `addEntity`, `updateEntity`).
 */
function reconstructPhaseInStore(target: LevelData): EditorStore {
  const empty = createBlankLevel({
    screen_count: target.screen_count,
    floor_gaps: [],
    last_star: null,
    wonder_flower: null,
    wonder_seed: null,
  });
  const store = new EditorStore(empty);
  store.setLevel(empty, { resetHistory: true, markDirty: false });

  store.updateLevelMeta({
    id: target.id,
    world: target.world,
    phaseCode: target.phaseCode,
    difficulty: target.difficulty,
    name: target.name,
    description: target.description,
    par_time: target.par_time,
    screen_count: target.screen_count,
    player_start_x: target.player_start_x,
    player_start_y: target.player_start_y,
    initial_hearts: target.initial_hearts,
    initial_lives: target.initial_lives,
    score_per_life: target.score_per_life,
    coin_score: target.coin_score,
    physics: { ...target.physics },
  });
  store.setLightingPreset(target.defaultLighting ?? 'sunny');

  const placeAndUpdate = (
    kind: Parameters<EditorStore['addEntity']>[0],
    x: number,
    y: number,
    patch?: Record<string, unknown>,
    overrides?: Record<string, unknown>,
  ): EntityRef => {
    const ref = store.addEntity(kind, x, y, overrides);
    expect(ref).not.toBeNull();
    if (patch && ref) {
      const updated = store.updateEntity(ref, patch);
      expect(updated).not.toBeNull();
    }
    return ref!;
  };

  for (const gx of target.floor_gaps || []) {
    placeAndUpdate('floor_gap', gx, 252, { x: gx }, { x: gx });
  }
  for (const r of target.rails || []) {
    placeAndUpdate('rail', r.x, r.y, { ...r });
  }
  for (const p of target.platforms || []) {
    const kind = p.surface === 'pillar' ? 'platform_pillar' : 'platform_terrace';
    placeAndUpdate(kind, p.x, 252, { ...p });
  }
  for (const fp of target.float_platforms || []) {
    placeAndUpdate('float_platform', fp.x, fp.y, { ...fp });
  }
  for (const b of target.bridges || []) {
    placeAndUpdate('bridge', b.x, b.y, { ...b });
  }
  for (const bp of target.bouncepads_small || []) {
    placeAndUpdate('bouncepad_small', bp.x, 252, { ...bp });
  }
  for (const bp of target.bouncepads_medium || []) {
    placeAndUpdate('bouncepad_medium', bp.x, 252, { ...bp });
  }
  for (const bp of target.bouncepads_high || []) {
    placeAndUpdate('bouncepad_high', bp.x, 252, { ...bp });
  }
  for (const v of target.vines || []) {
    placeAndUpdate('vine', v.x, v.y, { ...v });
  }
  for (const l of target.ladders || []) {
    placeAndUpdate('ladder', l.x, l.y, { ...l });
  }
  for (const r of target.ropes || []) {
    placeAndUpdate('rope', r.x, r.y, { ...r });
  }
  for (const s of target.spiders || []) {
    placeAndUpdate('spider', s.x, 252, { ...s });
  }
  for (const s of target.jumping_spiders || []) {
    placeAndUpdate('jumping_spider', s.x, 252, { ...s });
  }
  for (const b of target.birds || []) {
    placeAndUpdate('bird', b.x, b.base_y, { ...b });
  }
  for (const b of target.faster_birds || []) {
    placeAndUpdate('faster_bird', b.x, b.base_y, { ...b });
  }
  for (const f of target.fish || []) {
    placeAndUpdate('fish', f.x, 252, { ...f });
  }
  for (const f of target.faster_fish || []) {
    placeAndUpdate('faster_fish', f.x, 252, { ...f });
  }
  for (const a of target.axe_traps || []) {
    placeAndUpdate('axe_trap', a.pillar_x, a.y, { ...a });
  }
  for (const cs of target.circular_saws || []) {
    placeAndUpdate('circular_saw', cs.x, cs.y, { ...cs });
  }
  for (const sr of target.spike_rows || []) {
    placeAndUpdate('spike_row', sr.x, sr.y, { ...sr });
  }
  for (const sp of target.spike_platforms || []) {
    placeAndUpdate('spike_platform', sp.x, sp.y, { ...sp });
  }
  for (const sb of target.spike_blocks || []) {
    placeAndUpdate('spike_block', 0, 0, { ...sb });
  }
  for (const fl of target.blue_flames || []) {
    placeAndUpdate('blue_flame', fl.x, 252, { ...fl });
  }
  for (const fl of target.fire_flames || []) {
    placeAndUpdate('fire_flame', fl.x, 252, { ...fl });
  }
  for (const c of target.coins || []) {
    placeAndUpdate('coin', c.x, c.y, { ...c });
  }
  for (const s of target.star_yellows || []) {
    placeAndUpdate('star_yellow', s.x, s.y, { ...s });
  }
  for (const s of target.star_greens || []) {
    placeAndUpdate('star_green', s.x, s.y, { ...s });
  }
  for (const s of target.star_reds || []) {
    placeAndUpdate('star_red', s.x, s.y, { ...s });
  }
  for (const wc of target.wonder_coins || []) {
    placeAndUpdate('wonder_coin', wc.x, wc.y, { ...wc });
  }
  for (const wb of target.wonder_buds || []) {
    placeAndUpdate('wonder_bud', wb.x, wb.y, { ...wb });
  }
  for (const ss of target.secret_stashes || []) {
    placeAndUpdate('secret_stash', ss.x, ss.y, { ...ss });
  }
  if (target.wonder_flower) {
    placeAndUpdate('wonder_flower', target.wonder_flower.x, target.wonder_flower.y, { ...target.wonder_flower });
  }
  if (target.wonder_seed) {
    placeAndUpdate('wonder_seed', target.wonder_seed.x, target.wonder_seed.y, { ...target.wonder_seed });
  }
  for (const cp of target.checkpoints || []) {
    placeAndUpdate('checkpoint', cp.x, cp.y ?? 252, { ...cp });
  }
  if (target.last_star) {
    placeAndUpdate('last_star', target.last_star.x, target.last_star.y, { ...target.last_star });
  }

  return store;
}

describe('Wave 10: Studio Dogfooding & Phase Export Integrity', () => {
  test('src/level/world1.ts and src/level/creatorsPlayground.ts source directly from Studio-exported src/level/phases/w1_p1..w1_p5', () => {
    const world1Src = read('src/level/world1.ts');
    const cpSrc = read('src/level/creatorsPlayground.ts');

    expect(world1Src).toContain("from './phases/w1_p1'");
    expect(world1Src).toContain("from './phases/w1_p2'");
    expect(world1Src).toContain("from './phases/w1_p3'");
    expect(world1Src).toContain("from './phases/w1_p4'");
    expect(cpSrc).toContain("from './phases/w1_p5'");

    const phaseFiles = [
      ['src/level/phases/w1_p1.ts', 'WORLD1_PHASE_1'],
      ['src/level/phases/w1_p2.ts', 'WORLD1_PHASE_2'],
      ['src/level/phases/w1_p3.ts', 'WORLD1_PHASE_3'],
      ['src/level/phases/w1_p4.ts', 'WORLD1_PHASE_4'],
      ['src/level/phases/w1_p5.ts', 'CREATORS_PLAYGROUND'],
    ] as const;

    for (const [relPath, exportName] of phaseFiles) {
      expect(fs.existsSync(path.join(ROOT, relPath))).toBe(true);
      const src = read(relPath);
      expect(src).toContain('Super Mango Whimsy Studio');
      expect(src).toContain("import type { LevelData } from '../types';");
      expect(src).toContain(`export const ${exportName}: LevelData = {`);
      expect(src).toContain(`export default ${exportName};`);
    }

    expect(WORLD_1_PHASES).toEqual([
      WORLD1_PHASE_1,
      WORLD1_PHASE_2,
      WORLD1_PHASE_3,
      WORLD1_PHASE_4,
      CREATORS_PLAYGROUND,
    ]);
  });

  test('catalog jumping_spider.createDefault() omits superfluous frame_index key', () => {
    const sample = ENTITY_CATALOG.jumping_spider.createDefault(200, 252) as Record<string, unknown>;
    expect('frame_index' in sample).toBe(false);
    expect(sample.x).toBe(200);
    expect(typeof sample.vx).toBe('number');
    expect(typeof sample.patrol_x0).toBe('number');
    expect(typeof sample.patrol_x1).toBe('number');
  });

  test('reconstructs ALL 5 World 1 phases (1-1..1-5) from blank state via EditorStore with 0 diffs, 0 issues, all Balance ok, and lossless smw1z round-trip', async () => {
    expect(WORLD_1_PHASES.length).toBe(5);

    const exportNames = [
      'WORLD1_PHASE_1',
      'WORLD1_PHASE_2',
      'WORLD1_PHASE_3',
      'WORLD1_PHASE_4',
      'CREATORS_PLAYGROUND',
    ];

    for (let i = 0; i < WORLD_1_PHASES.length; i++) {
      const canonical = WORLD_1_PHASES[i];
      const store = reconstructPhaseInStore(canonical);

      // 1. Exact bit-for-bit normalized LevelData parity
      const builtNorm = normalizeLevelData(store.level);
      const canonicalNorm = normalizeLevelData(canonical);
      expect(builtNorm).toEqual(canonicalNorm);

      // 2. Zero validation issues
      const validation = store.runValidationNow();
      expect(validation.issues).toEqual([]);

      // 3. Every Balance check is 'ok'
      const balance = store.computeBalanceReport();
      expect(balance.length).toBeGreaterThanOrEqual(5);
      for (const item of balance) {
        expect(`${canonical.phaseCode}:${item.category}:${item.status}`).toBe(
          `${canonical.phaseCode}:${item.category}:ok`,
        );
      }

      // 4. Lossless smw1z. compressed share-code round-trip
      const zCode = await encodeLevelShareCode(store.level);
      expect(zCode.startsWith('smw1z.')).toBe(true);
      const decoded = await decodeLevelShareCode(zCode);
      expect(decoded).toEqual(canonicalNorm);

      // 5. Custom-options TypeScript export round-trip
      const tsOut = exportLevelAsTypeScript(store.level, {
        exportName: exportNames[i],
        typesImportPath: '../types',
        headerLines: [`Phase ${canonical.phaseCode} dogfood regression check`],
      });
      expect(tsOut).toContain("import type { LevelData } from '../types';");
      expect(tsOut).toContain(`export const ${exportNames[i]}: LevelData = {`);
      expect(tsOut).toContain(`export default ${exportNames[i]};`);
    }
  });

  test('direct ./about/ link exists in Main Game HUD and ../about/ topbar + shortcuts links exist in Studio', () => {
    const hudSrc = read('src/ui/hud.ts');
    expect(hudSrc).toContain("welcomeAboutLink.href = './about/'");
    expect(hudSrc).toContain("welcomeAboutLink.setAttribute('data-testid', 'welcome-about-link')");
    expect(hudSrc).toContain("aboutLink.href = './about/'");
    expect(hudSrc).not.toMatch(/from\s+['"][^'"]*editor/i);

    const chromeSrc = read('src/editor/chrome.ts');
    expect(chromeSrc).toContain("topbarAboutLink.href = '../about/'");
    expect(chromeSrc).toContain("topbarAboutLink.setAttribute('data-testid', 'topbar-about-link')");
    expect(chromeSrc).toContain("aboutLink.href = '../about/'");
    expect(chromeSrc).toContain("aboutLink.setAttribute('data-testid', 'shortcuts-about-link')");

    const editorMainSrc = read('src/editor/main.ts');
    expect(editorMainSrc).toContain("performance.getEntriesByType('resource')");
    expect(editorMainSrc).toContain('resetEmptyStage:');
    expect(editorMainSrc).toContain('updateEntity:');
    expect(editorMainSrc).toContain('updateLevelMeta:');
    expect(editorMainSrc).toContain('setLighting:');
    expect(editorMainSrc).toContain('computeBalanceReport:');
    expect(editorMainSrc).toContain('exportTypeScript:');
  });
});
