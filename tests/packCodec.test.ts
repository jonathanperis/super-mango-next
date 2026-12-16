import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import { createBlankLevel, encodeLevelShareCodeSync } from '../src/level/codec';
import {
  PACK_LIBRARY_STORAGE_KEY,
  buildPackEditorUrl,
  buildPackPlayUrl,
  decodePackShareCode,
  decodePackShareCodeSync,
  deletePackFromLibrary,
  encodePackCompactPayload,
  encodePackShareCode,
  encodePackShareCodeSync,
  exportPackAsJson,
  importPackFromJson,
  listSavedPacks,
  loadPackFromLibrary,
  normalizeCoursePack,
  savePackToLibrary,
  type CoursePack,
} from '../src/level/packCodec';
import type { LevelData } from '../src/level/types';
import { WORLD_1_PHASES } from '../src/level/world1';

const ROOT = path.resolve(import.meta.dir, '..');
const ORIG_WINDOW_DESC = Object.getOwnPropertyDescriptor(globalThis, 'window');

function installMockWindow(pathname: string, storageMap?: Map<string, string>): void {
  const store = storageMap ?? new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      location: {
        pathname,
        href: `https://jonathanperis.dev${pathname}`,
      },
      localStorage: mockStorage,
    },
  });
}

afterEach(() => {
  if (ORIG_WINDOW_DESC) {
    Object.defineProperty(globalThis, 'window', ORIG_WINDOW_DESC);
  } else {
    delete (globalThis as Record<string, unknown>).window;
  }
});

describe('Course Pack Normalization & Clamping', () => {
  test('clamps 1..5 stages, runs normalizeLevelData, auto-fills P-1..P-5, and sanitizes metadata', () => {
    const emptyPack = normalizeCoursePack({
      id: '   ',
      name: '',
      description: '   Fresh pack   ',
      author: '  Mango Chef  ',
      createdAt: -100,
      updatedAt: 50,
      stages: [],
    });
    expect(emptyPack.id).toBe('custom_pack');
    expect(emptyPack.name).toBe('Untitled Course Pack');
    expect(emptyPack.description).toBe('Fresh pack');
    expect(emptyPack.author).toBe('Mango Chef');
    expect(emptyPack.createdAt).toBe(0);
    expect(emptyPack.updatedAt).toBe(50);
    expect(emptyPack.stages.length).toBe(1);
    expect(emptyPack.stages[0].phaseCode).toBe('P-1');

    const nonObj = normalizeCoursePack(null);
    expect(nonObj.stages.length).toBe(1);
    expect(nonObj.stages[0].phaseCode).toBe('P-1');
    expect(nonObj.author).toBeUndefined();

    // 7 raw stages clamp cleanly to 5, missing/empty phaseCodes auto-fill P-1..P-5, explicit kept
    const rawStages: unknown[] = [
      { id: 's1', name: 'Act One', screen_count: 99, defaultLighting: 'invalid_mood' },
      { id: 's2', name: 'Act Two', phaseCode: '   ', coins: [{ x: 120, y: 180 }] },
      { id: 's3', name: 'Act Three', phaseCode: 'BONUS' },
      { id: 's4', name: 'Act Four', phaseCode: '' },
      { id: 's5', name: 'Act Five' },
      { id: 's6', name: 'Extra Six' },
      { id: 's7', name: 'Extra Seven' },
    ];
    const clamped = normalizeCoursePack({
      id: '  alpine_5  ',
      name: '  Alpine Trial Pack  ',
      description: 'Five cohesive acts',
      author: '   ',
      createdAt: 5000,
      updatedAt: 2000, // lower than createdAt -> clamped to createdAt
      stages: rawStages,
    });
    expect(clamped.id).toBe('alpine_5');
    expect(clamped.name).toBe('Alpine Trial Pack');
    expect(clamped.author).toBeUndefined();
    expect(clamped.createdAt).toBe(5000);
    expect(clamped.updatedAt).toBe(5000);
    expect(clamped.stages.length).toBe(5);
    expect(clamped.stages.map((s) => s.phaseCode)).toEqual(['P-1', 'P-2', 'BONUS', 'P-4', 'P-5']);
    expect(clamped.stages[0].screen_count).toBe(32);
    expect(clamped.stages[0].defaultLighting).toBe('sunny');
  });
});

describe('Lossless Course Pack Share Codec & URLs', () => {
  test('round-trips a full 5-stage World 1 pack losslessly across smwp1., smwp1z., ?pack=, #pack=, SMWP1:, and JSON', async () => {
    const pack: CoursePack = normalizeCoursePack({
      id: 'world1_remixed_pack',
      name: 'Sunpetal Grand Tour',
      description: 'All five Sunpetal Meadow phases packaged for sequential play.',
      author: 'Studio Architect',
      createdAt: 1700000100000,
      updatedAt: 1700000200000,
      stages: WORLD_1_PHASES.map((p) => structuredClone(p)),
    });

    const compact = encodePackCompactPayload(pack);
    const compactObj = JSON.parse(compact) as { stages: Array<Record<string, unknown>> };
    expect(compactObj.stages.length).toBe(5);
    expect(compactObj.stages[0].physics).toBeUndefined();

    // Sync smwp1.
    const syncCode = encodePackShareCodeSync(pack);
    expect(syncCode.startsWith('smwp1.')).toBe(true);
    expect(decodePackShareCodeSync(syncCode)).toEqual(pack);

    // Async smwp1z. compressed strictly smaller than smwp1.
    const asyncCode = await encodePackShareCode(pack);
    expect(asyncCode.startsWith('smwp1z.')).toBe(true);
    expect(asyncCode.length).toBeLessThan(syncCode.length);
    expect(await decodePackShareCode(asyncCode)).toEqual(pack);

    // Play & Editor URLs
    const playUrl = await buildPackPlayUrl(
      pack,
      'https://jonathanperis.dev/super-mango-whimsy/editor/',
    );
    expect(playUrl.startsWith('https://jonathanperis.dev/super-mango-whimsy/?pack=')).toBe(true);
    expect(await decodePackShareCode(playUrl)).toEqual(pack);

    const editorUrl = await buildPackEditorUrl(
      pack,
      'https://jonathanperis.dev/super-mango-whimsy/',
    );
    expect(editorUrl.startsWith('https://jonathanperis.dev/super-mango-whimsy/editor/?pack=')).toBe(
      true,
    );
    expect(await decodePackShareCode(editorUrl)).toEqual(pack);

    // Hash URLs (#pack= and #?pack=)
    const hashUrl = `https://jonathanperis.dev/super-mango-whimsy/#pack=${encodeURIComponent(asyncCode)}`;
    expect(await decodePackShareCode(hashUrl)).toEqual(pack);
    expect(await decodePackShareCode(`#?pack=${encodeURIComponent(syncCode)}`)).toEqual(pack);
    expect(decodePackShareCodeSync(`?pack=${encodeURIComponent(syncCode)}`)).toEqual(pack);

    // SMWP1: text codes
    expect(decodePackShareCodeSync(`SMWP1:${syncCode}`)).toEqual(pack);
    expect(decodePackShareCodeSync(`smwp1:${syncCode.slice('smwp1.'.length)}`)).toEqual(pack);
    expect(await decodePackShareCode(`SMWP1:${asyncCode}`)).toEqual(pack);
    expect(
      await decodePackShareCode(`https://jonathanperis.dev/?pack=${encodeURIComponent(`SMWP1:${asyncCode}`)}`),
    ).toEqual(pack);

    // Browser window.location & headless relative URL builders
    expect(await buildPackPlayUrl(pack)).toMatch(/^\.\/\?pack=smwp1/);
    expect(await buildPackEditorUrl(pack)).toMatch(/^\.\/editor\/\?pack=smwp1/);

    installMockWindow('/super-mango-whimsy/editor/');
    const browserPlay = await buildPackPlayUrl(pack);
    expect(browserPlay.startsWith('https://jonathanperis.dev/super-mango-whimsy/?pack=')).toBe(true);
    const browserEditor = await buildPackEditorUrl(pack);
    expect(browserEditor.startsWith('https://jonathanperis.dev/super-mango-whimsy/editor/?pack=')).toBe(
      true,
    );

    // JSON export/import round-trip
    const jsonStr = exportPackAsJson(pack);
    expect(importPackFromJson(jsonStr)).toEqual(pack);
    expect(decodePackShareCodeSync(jsonStr)).toEqual(pack);
    expect(await decodePackShareCode(jsonStr)).toEqual(pack);
  });

  test('preserves custom physics overrides and mixed stage schemas losslessly inside packs', async () => {
    const customStage1: LevelData = createBlankLevel({
      id: 'moon_1',
      phaseCode: 'P-1',
      name: 'Low-G Ascent',
      defaultLighting: 'twilight_dusk',
      physics: {
        walk_max_speed: 220,
        air_friction: 0,
        cam_lookahead_max: 110,
      },
      coins: [{ x: 180, y: 180 }],
      wonder_coins: [{ id: 1, x: 320, y: 140 }],
    });
    const customStage2: LevelData = createBlankLevel({
      id: 'solar_2',
      phaseCode: 'P-2',
      name: 'Alpenglow Sprint',
      defaultLighting: 'alpenglow_sunset',
      screen_count: 6,
    });
    const pack: CoursePack = {
      id: 'custom_physics_duo',
      name: 'Moon & Sun Duo',
      description: 'Two custom physics stages.',
      createdAt: 1711111111000,
      updatedAt: 1711111222000,
      stages: [customStage1, customStage2],
    };

    const code = await encodePackShareCode(pack);
    const decoded = await decodePackShareCode(code);
    expect(decoded).toEqual(pack);
    expect(decoded.stages[0].physics.walk_max_speed).toBe(220);
    expect(decoded.stages[0].physics.air_friction).toBe(0);
    expect(decoded.stages[0].physics.ground_friction).toBe(-1);
  });

  test('rejects malformed, truncated, single-level, and corrupt pack inputs with descriptive Errors', async () => {
    const singleLevelCode = encodeLevelShareCodeSync(WORLD_1_PHASES[0]);
    const invalidCases = [
      '',
      '   ',
      'not-a-pack-code',
      'smwp2.abc123',
      singleLevelCode,
      'SMWP1:',
      'smwp1.!!!',
      'smwp1.a',
      'smwp1.e30', // "{}"
      'https://example.com/',
      'https://example.com/?pack=',
      'https://example.com/#pack=',
      `https://example.com/?level=${encodeURIComponent(singleLevelCode)}`,
    ];
    for (const bad of invalidCases) {
      expect(() => decodePackShareCodeSync(bad)).toThrow();
      await expect(decodePackShareCode(bad)).rejects.toThrow();
    }

    const pack = normalizeCoursePack({ id: 'z_pack', name: 'Z', stages: [WORLD_1_PHASES[0]] });
    const zCode = await encodePackShareCode(pack);
    expect(() => decodePackShareCodeSync(zCode)).toThrow(/decodePackShareCode/i);
    await expect(decodePackShareCode('smwp1z.AAAA')).rejects.toThrow();

    expect(() => importPackFromJson('')).toThrow();
    expect(() => importPackFromJson('{bad json')).toThrow();
    expect(() => importPackFromJson('[1,2,3]')).toThrow();
    expect(() => importPackFromJson('{}')).toThrow();
    expect(() => importPackFromJson(JSON.stringify(WORLD_1_PHASES[0]))).toThrow(/stages/i);
    expect(() => importPackFromJson(JSON.stringify({ id: 'empty', name: 'Empty', stages: [] }))).toThrow(
      /stages/i,
    );
    expect(() =>
      importPackFromJson(JSON.stringify({ id: 'bad', name: 'Bad', stages: ['not-an-obj'] })),
    ).toThrow(/stages/i);
  });
});

describe('Local Course Pack Library CRUD (smw_editor_packs_v1)', () => {
  test('list, save, update, load, and delete Course Packs cleanly with localStorage', () => {
    const backing = new Map<string, string>();
    installMockWindow('/editor/', backing);

    expect(listSavedPacks()).toEqual([]);

    const s1 = createBlankLevel({ id: 's1', name: 'Stage One', phaseCode: 'P-1' });
    const s2 = createBlankLevel({
      id: 's2',
      name: 'Stage Two',
      phaseCode: 'P-2',
      defaultLighting: 'golden_hour',
    });

    const p1 = savePackToLibrary({
      name: 'First Duo',
      description: 'Two meadows',
      author: 'Mango',
      createdAt: 1000,
      stages: [s1, s2],
    });
    expect(backing.has(PACK_LIBRARY_STORAGE_KEY)).toBe(true);
    expect(p1.id).toMatch(/^pack_/);
    expect(p1.stages.length).toBe(2);

    const p2 = savePackToLibrary({
      id: 'explicit_pack_id',
      name: 'Solo Sprint',
      stages: [WORLD_1_PHASES[0]],
    });
    expect(p2.id).toBe('explicit_pack_id');
    expect(listSavedPacks().length).toBe(2);
    expect(loadPackFromLibrary(p1.id)?.name).toBe('First Duo');
    expect(loadPackFromLibrary(p2.id)?.stages[0].phaseCode).toBe('1-1');
    expect(loadPackFromLibrary('')).toBeNull();
    expect(loadPackFromLibrary('missing_pack')).toBeNull();

    // Update existing pack in-place preserving createdAt
    const updated = savePackToLibrary({
      id: p1.id,
      name: 'First Duo v2',
      description: 'Updated pack',
      stages: [s1],
    });
    expect(updated.id).toBe(p1.id);
    expect(updated.createdAt).toBe(p1.createdAt);
    expect(updated.updatedAt).toBeGreaterThanOrEqual(p1.updatedAt);
    expect(loadPackFromLibrary(p1.id)?.name).toBe('First Duo v2');
    expect(loadPackFromLibrary(p1.id)?.stages.length).toBe(1);
    expect(listSavedPacks().length).toBe(2);

    // Corrupt entries in storage are safely skipped
    const rawArr = JSON.parse(backing.get(PACK_LIBRARY_STORAGE_KEY)!) as unknown[];
    rawArr.push(null, { bad: true }, { id: p1.id, stages: [] });
    backing.set(PACK_LIBRARY_STORAGE_KEY, JSON.stringify(rawArr));
    expect(listSavedPacks().length).toBe(2);

    // Delete packs
    expect(deletePackFromLibrary('')).toBe(false);
    expect(deletePackFromLibrary('missing_pack')).toBe(false);
    expect(deletePackFromLibrary(p1.id)).toBe(true);
    expect(deletePackFromLibrary(p1.id)).toBe(false);
    expect(loadPackFromLibrary(p1.id)).toBeNull();
    expect(listSavedPacks().length).toBe(1);
  });

  test('src/main.ts and src/level/packCodec.ts contain zero src/editor/ imports', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.ts'), 'utf8');
    const packCodecSrc = fs.readFileSync(path.join(ROOT, 'src', 'level', 'packCodec.ts'), 'utf8');
    const hudSrc = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'hud.ts'), 'utf8');
    expect(mainSrc).not.toMatch(/from\s+['"][^'"]*editor/i);
    expect(packCodecSrc).not.toMatch(/from\s+['"][^'"]*editor/i);
    expect(hudSrc).not.toMatch(/from\s+['"][^'"]*editor/i);
  });
});
