import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import { AudioManager } from '../src/audio/audioManager';
import { assetUrl, getAssetRoot } from '../src/core/assetBase';
import {
  ALL_ASSETS_PRELOAD_LEVEL,
  EDITOR_DRAFT_STORAGE_KEY,
  EDITOR_LIBRARY_STORAGE_KEY,
  buildEditorShareUrl,
  buildPlayShareUrl,
  clearAutosaveDraft,
  createBlankLevel,
  decodeLevelShareCode,
  decodeLevelShareCodeSync,
  deleteStageFromLibrary,
  duplicateStageInLibrary,
  encodeLevelCompactPayload,
  encodeLevelShareCode,
  encodeLevelShareCodeSync,
  exportLevelAsJson,
  exportLevelAsTypeScript,
  getBuiltInCampaignStages,
  importLevelFromJson,
  listSavedStages,
  loadAutosaveDraft,
  loadStageFromLibrary,
  markStageVerified,
  normalizeLevelData,
  saveAutosaveDraft,
  saveStageToLibrary,
  toggleStarStage,
} from '../src/level/codec';
import { FLOOR_Y } from '../src/level/coordinates';
import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { WORLD_1_PHASES } from '../src/level/world1';
import { PhysicsWorld } from '../src/physics/physicsWorld';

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
      addEventListener: () => {},
      removeEventListener: () => {},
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

describe('assetBase & Multi-Page Asset Root Resolution', () => {
  test('getAssetRoot resolves ./ for root/headless and ../ for /editor/ routes', () => {
    expect(getAssetRoot()).toBe('./');
    expect(getAssetRoot('/')).toBe('./');
    expect(getAssetRoot('/index.html')).toBe('./');
    expect(getAssetRoot('/super-mango-whimsy/')).toBe('./');
    expect(getAssetRoot('/super-mango-whimsy/index.html')).toBe('./');

    expect(getAssetRoot('/editor/')).toBe('../');
    expect(getAssetRoot('/editor/index.html')).toBe('../');
    expect(getAssetRoot('/super-mango-whimsy/editor/')).toBe('../');
    expect(getAssetRoot('/super-mango-whimsy/editor/index.html')).toBe('../');
    expect(getAssetRoot('/editor/?level=smw1.abc')).toBe('../');

    installMockWindow('/editor/');
    expect(getAssetRoot()).toBe('../');
    expect(assetUrl('draco/')).toBe('../draco/');
    expect(assetUrl('./textures/clay_normal.webp')).toBe('../textures/clay_normal.webp');
    expect(assetUrl('/models/characters/mango.glb')).toBe('../models/characters/mango.glb');
    expect(assetUrl('https://cdn.example.com/a.glb')).toBe('https://cdn.example.com/a.glb');

    const editorAudio = new AudioManager({ muted: true });
    expect((editorAudio as unknown as { _baseUrl: string })._baseUrl).toBe('../audio/');
    editorAudio.dispose();

    installMockWindow('/super-mango-whimsy/');
    expect(getAssetRoot()).toBe('./');
    expect(assetUrl('./audio/')).toBe('./audio/');
  });
});

describe('Studio Codec, Preload Manifest & Normalization', () => {
  test('ALL_ASSETS_PRELOAD_LEVEL includes every entity variant and builds PhysicsWorld cleanly', async () => {
    expect(ALL_ASSETS_PRELOAD_LEVEL.platforms.length).toBeGreaterThanOrEqual(2);
    expect(ALL_ASSETS_PRELOAD_LEVEL.rails.map((r) => r.layout)).toEqual(['HORIZ', 'RECT', 'VERT']);
    expect(ALL_ASSETS_PRELOAD_LEVEL.float_platforms.map((f) => f.mode)).toEqual([
      'STATIC',
      'CRUMBLE',
      'RAIL',
      'WONDER_WAVE',
    ]);
    expect(ALL_ASSETS_PRELOAD_LEVEL.coins.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.star_yellows.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.star_greens.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.star_reds.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.last_star).toBeTruthy();
    expect(ALL_ASSETS_PRELOAD_LEVEL.spiders.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.jumping_spiders.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.birds.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.faster_birds.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.fish.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.faster_fish.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.axe_traps.length).toBeGreaterThanOrEqual(2);
    expect(ALL_ASSETS_PRELOAD_LEVEL.circular_saws.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.spike_rows.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.spike_platforms.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.spike_blocks.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.blue_flames.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.fire_flames.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.bridges.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.bouncepads_small.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.bouncepads_medium.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.bouncepads_high.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.vines.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.ladders.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.ropes.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.checkpoints.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.wonder_coins?.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.wonder_buds?.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.wonder_flower).toBeTruthy();
    expect(ALL_ASSETS_PRELOAD_LEVEL.wonder_seed).toBeTruthy();
    expect(ALL_ASSETS_PRELOAD_LEVEL.secret_stashes?.length).toBeGreaterThan(0);
    expect(ALL_ASSETS_PRELOAD_LEVEL.floor_gaps.length).toBeGreaterThan(0);

    expect(normalizeLevelData(ALL_ASSETS_PRELOAD_LEVEL)).toEqual(ALL_ASSETS_PRELOAD_LEVEL);
    const physics = await PhysicsWorld.create(ALL_ASSETS_PRELOAD_LEVEL);
    expect(physics.getWaterVolumes().length).toBe(3);
    physics.dispose();
  });

  test('createBlankLevel creates a valid 4-screen starter with default -1 physics', () => {
    const blank = createBlankLevel();
    expect(blank.screen_count).toBe(4);
    expect(blank.player_start_x).toBe(64);
    expect(blank.player_start_y).toBe(FLOOR_Y);
    expect(blank.defaultLighting).toBe('sunny');
    expect(blank.last_star).toEqual({ x: 1500, y: 204 });
    expect(blank.physics.walk_max_speed).toBe(-1);
    expect(blank.physics.cam_lookahead_max).toBe(-1);

    const custom = createBlankLevel({ name: 'Cloud Garden', screen_count: 6, defaultLighting: 'golden_hour' });
    expect(custom.name).toBe('Cloud Garden');
    expect(custom.screen_count).toBe(6);
    expect(custom.last_star).toEqual({ x: 2300, y: 204 });
    expect(custom.defaultLighting).toBe('golden_hour');
  });

  test('lossless round-trip of ALL 5 World 1 phases (1-1..1-5) through sync, async, URLs & JSON', async () => {
    expect(WORLD_1_PHASES.length).toBe(5);

    for (const phase of WORLD_1_PHASES) {
      const compact = encodeLevelCompactPayload(phase);
      const compactObj = JSON.parse(compact) as Record<string, unknown>;
      // Default -1 physics and empty arrays are stripped from compact payload
      expect(compactObj.physics).toBeUndefined();
      expect(compactObj.star_greens).toBeUndefined();
      expect(compactObj.secret_stashes).toBeUndefined();

      // Sync share code round-trip
      const syncCode = encodeLevelShareCodeSync(phase);
      expect(syncCode.startsWith('smw1.')).toBe(true);
      const fromSync = decodeLevelShareCodeSync(syncCode);
      expect(fromSync).toEqual(phase);

      // Async compressed share code round-trip
      const asyncCode = await encodeLevelShareCode(phase);
      expect(asyncCode.startsWith('smw1z.')).toBe(true);
      expect(asyncCode.length).toBeLessThan(syncCode.length);
      const fromAsync = await decodeLevelShareCode(asyncCode);
      expect(fromAsync).toEqual(phase);

      // Play & Editor URL + #level= + SMW1: text code round-trips
      const playUrl = await buildPlayShareUrl(phase, 'https://jonathanperis.dev/super-mango-whimsy/editor/');
      expect(playUrl.startsWith('https://jonathanperis.dev/super-mango-whimsy/?level=')).toBe(true);
      expect(await decodeLevelShareCode(playUrl)).toEqual(phase);

      const editorUrl = await buildEditorShareUrl(phase, 'https://jonathanperis.dev/super-mango-whimsy/');
      expect(editorUrl.startsWith('https://jonathanperis.dev/super-mango-whimsy/editor/?level=')).toBe(true);
      expect(await decodeLevelShareCode(editorUrl)).toEqual(phase);

      const hashUrl = `https://jonathanperis.dev/super-mango-whimsy/#level=${encodeURIComponent(asyncCode)}`;
      expect(await decodeLevelShareCode(hashUrl)).toEqual(phase);

      const textCode = `SMW1:${syncCode}`;
      expect(decodeLevelShareCodeSync(textCode)).toEqual(phase);
      expect(await decodeLevelShareCode(`SMW1:${asyncCode}`)).toEqual(phase);

      // Also verify campaign helper & browser-location/headless build*ShareUrl paths
      expect(getBuiltInCampaignStages().length).toBe(5);
      installMockWindow('/editor/');
      const browserPlayUrl = await buildPlayShareUrl(WORLD_1_PHASES[0]);
      expect(browserPlayUrl).toBe(
        `https://jonathanperis.dev/?level=${encodeURIComponent(await encodeLevelShareCode(WORLD_1_PHASES[0]))}`,
      );
      const browserEditorUrl = await buildEditorShareUrl(WORLD_1_PHASES[0]);
      expect(browserEditorUrl.startsWith('https://jonathanperis.dev/editor/?level=')).toBe(true);

      // JSON export/import round-trip
      const jsonStr = exportLevelAsJson(phase);
      expect(importLevelFromJson(jsonStr)).toEqual(phase);
      expect(decodeLevelShareCodeSync(jsonStr)).toEqual(phase);
    }
  });

  test('custom physics overrides and partial inputs normalize & round-trip losslessly', async () => {
    const custom = createBlankLevel({
      id: 'moon_bounce',
      name: 'Low-G Bounce',
      defaultLighting: 'twilight_dusk',
      physics: {
        walk_max_speed: 215,
        run_max_speed: 310,
        air_friction: 0,
        cam_lookahead_vx_factor: 0.35,
      },
    });

    const compact = JSON.parse(encodeLevelCompactPayload(custom)) as { physics?: Record<string, number> };
    expect(compact.physics).toEqual({
      walk_max_speed: 215,
      run_max_speed: 310,
      air_friction: 0,
      cam_lookahead_vx_factor: 0.35,
    });

    const syncDecoded = decodeLevelShareCodeSync(encodeLevelShareCodeSync(custom));
    expect(syncDecoded).toEqual(custom);
    expect(syncDecoded.physics.walk_max_speed).toBe(215);
    expect(syncDecoded.physics.air_friction).toBe(0);
    expect(syncDecoded.physics.ground_friction).toBe(-1);

    const asyncDecoded = await decodeLevelShareCode(await encodeLevelShareCode(custom));
    expect(asyncDecoded).toEqual(custom);

    const jsonDecoded = importLevelFromJson(exportLevelAsJson(custom));
    expect(jsonDecoded).toEqual(custom);

    // Enum & bounds sanitization
    const sanitized = normalizeLevelData({
      id: '  bad_test  ',
      screen_count: 999,
      difficulty: 9,
      defaultLighting: 'invalid_preset',
      rails: [{ layout: 'DIAGONAL', x: -9999, y: 9999, w: 0, h: -2 }],
      platforms: [{ x: 100, tile_height: 0, tile_width: 2, surface: 'invalid' }],
      spiders: [{ x: 200, vx: 50, patrol_x0: 300, patrol_x1: 100 }],
      circular_saws: [{ x: 400, y: 140, patrol_x0: 450, patrol_x1: 350, direction: -9 }],
      float_platforms: [{ mode: 'UNKNOWN', x: 300, y: 168, tile_count: 0, rail_index: -3, t_offset: 0, speed: 0 }],
      wonder_buds: [{ x: 200, y: 232, reward: 'mega_boom' }],
    });
    expect(sanitized.id).toBe('bad_test');
    expect(sanitized.screen_count).toBe(32);
    expect(sanitized.difficulty).toBe(5);
    expect(sanitized.defaultLighting).toBe('sunny');
    expect(sanitized.rails[0].layout).toBe('HORIZ');
    expect(sanitized.rails[0].w).toBe(1);
    expect(sanitized.platforms[0].surface).toBeUndefined();
    expect(sanitized.spiders[0].patrol_x0).toBe(100);
    expect(sanitized.spiders[0].patrol_x1).toBe(300);
    expect(sanitized.circular_saws[0].direction).toBe(-1);
    expect(sanitized.float_platforms[0].mode).toBe('STATIC');
    expect(sanitized.wonder_buds?.[0].reward).toBe('coins');
  });

  test('malformed, truncated, and corrupt codes throw descriptive Errors', async () => {
    const syncInvalidCases = [
      '',
      '   ',
      'not-a-valid-code',
      'smw2.abc123',
      'SMW1:',
      'smw1.!!!',
      'smw1.a',
      'smw1.e30', // "{}" missing required stage fields
      'https://example.com/editor/',
      'https://example.com/editor/?level=',
      'https://example.com/editor/#level=',
    ];
    for (const bad of syncInvalidCases) {
      expect(() => decodeLevelShareCodeSync(bad)).toThrow();
      await expect(decodeLevelShareCode(bad)).rejects.toThrow();
    }

    const zCode = await encodeLevelShareCode(CREATORS_PLAYGROUND);
    expect(() => decodeLevelShareCodeSync(zCode)).toThrow(/decodeLevelShareCode/i);
    await expect(decodeLevelShareCode('smw1z.AAAA')).rejects.toThrow();

    expect(() => importLevelFromJson('')).toThrow();
    expect(() => importLevelFromJson('{bad json')).toThrow();
    expect(() => importLevelFromJson('[1,2,3]')).toThrow();
    expect(() => importLevelFromJson('{}')).toThrow();
    expect(() => importLevelFromJson('{"hello":"world"}')).toThrow();
  });

  test('exportLevelAsTypeScript emits valid runnable TypeScript LevelData modules', () => {
    const tricky = createBlankLevel({
      id: '01_trick',
      name: "O'Brien's \\ Clay \"Test\"\nStage",
      description: 'Line 1\nLine 2 with unicode: Kishōtenketsu',
      coins: [{ x: 120, y: 200 }],
    });

    for (const sample of [tricky, CREATORS_PLAYGROUND]) {
      const tsSource = exportLevelAsTypeScript(sample);
      expect(tsSource).toContain("import type { LevelData } from './types';");
      expect(tsSource).toMatch(/export const [A-Z0-9_]+: LevelData = \{/);
      expect(tsSource).toMatch(/export default [A-Z0-9_]+;/);

      const transpiler = new Bun.Transpiler({ loader: 'ts' });
      const jsCode = transpiler.transformSync(tsSource);
      const runnable = jsCode
        .replace(/export\s+const\s+/g, 'const ')
        .replace(/export\s+default\s+([A-Za-z0-9_$]+);?/g, 'return $1;');
      const evaluated = new Function(runnable)() as unknown;
      expect(evaluated).toEqual(normalizeLevelData(sample));
    }
  });
});

describe('Local Studio Library & Autosave Draft CRUD', () => {
  test('CRUD, duplicate, star, verified badge, and autosave draft work cleanly with localStorage', () => {
    const backing = new Map<string, string>();
    installMockWindow('/editor/', backing);

    expect(listSavedStages()).toEqual([]);
    expect(loadAutosaveDraft()).toBeNull();

    const s1 = createBlankLevel({ id: 'first', name: 'Meadow One' });
    const s2 = createBlankLevel({ id: 'second', name: 'Canyon Two', defaultLighting: 'golden_hour' });

    const saved1 = saveStageToLibrary(s1, { notes: 'Starter layout' });
    const saved2 = saveStageToLibrary(s2, { starred: true, creatorVerified: true });

    expect(backing.has(EDITOR_LIBRARY_STORAGE_KEY)).toBe(true);
    expect(listSavedStages().length).toBe(2);
    expect(loadStageFromLibrary(saved1.id)?.level).toEqual(s1);
    expect(loadStageFromLibrary(saved1.id)?.notes).toBe('Starter layout');
    expect(loadStageFromLibrary(saved2.id)?.starred).toBe(true);
    expect(loadStageFromLibrary(saved2.id)?.creatorVerified).toBe(true);

    // Update existing entry in-place by id
    const updated1 = saveStageToLibrary({ ...s1, name: 'Meadow One Updated' }, { id: saved1.id });
    expect(updated1.id).toBe(saved1.id);
    expect(loadStageFromLibrary(saved1.id)?.level.name).toBe('Meadow One Updated');
    expect(listSavedStages().length).toBe(2);

    // Toggle star & mark verified
    const unstarred = toggleStarStage(saved2.id);
    expect(unstarred?.starred).toBe(false);
    const verified = markStageVerified(saved1.id, true);
    expect(verified?.creatorVerified).toBe(true);
    expect(toggleStarStage('missing_id')).toBeNull();
    expect(markStageVerified('missing_id', true)).toBeNull();

    // Duplicate entry
    const dup = duplicateStageInLibrary(saved2.id);
    expect(dup).toBeTruthy();
    expect(dup?.id).not.toBe(saved2.id);
    expect(dup?.level.name).toBe('Canyon Two (Copy)');
    expect(dup?.creatorVerified).toBe(false);
    expect(listSavedStages().length).toBe(3);
    expect(duplicateStageInLibrary('missing_id')).toBeNull();

    // Delete entry
    expect(deleteStageFromLibrary(saved1.id)).toBe(true);
    expect(deleteStageFromLibrary(saved1.id)).toBe(false);
    expect(loadStageFromLibrary(saved1.id)).toBeNull();
    expect(listSavedStages().length).toBe(2);

    // Autosave draft lifecycle
    saveAutosaveDraft(s2);
    expect(backing.has(EDITOR_DRAFT_STORAGE_KEY)).toBe(true);
    expect(loadAutosaveDraft()).toEqual(s2);
    clearAutosaveDraft();
    expect(backing.has(EDITOR_DRAFT_STORAGE_KEY)).toBe(false);
    expect(loadAutosaveDraft()).toBeNull();
  });
});

describe('Multi-Page Build & Service Worker Config Integrity', () => {
  test('editor/index.html, vite.config.ts, and public/sw.js preserve routing and SW isolation', () => {
    const editorHtml = fs.readFileSync(path.join(ROOT, 'editor/index.html'), 'utf8');
    expect(editorHtml).toContain('Super Mango Whimsy Studio — 3D Diorama Level Editor');
    expect(editorHtml).toContain('../fonts/fredoka-latin.woff2');
    expect(editorHtml).toContain('../ui/icon_192.png');
    expect(editorHtml).toContain('../ui/icon_512.png');
    expect(editorHtml).toContain('id="editor-root"');
    expect(editorHtml).toContain('/src/editor/main.ts');

    const swSrc = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
    expect(swSrc).toContain("const CACHE_NAME = 'super-mango-whimsy-__BUILD_HASH__';");
    expect(swSrc).toContain("'./editor/'");
    expect(swSrc).toContain("'./editor/index.html'");
    expect(swSrc).toContain("isEditorNav ? './editor/index.html' : './index.html'");

    const viteSrc = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    expect(viteSrc).toContain("main: resolve(__dirname, 'index.html')");
    expect(viteSrc).toContain("editor: resolve(__dirname, 'editor/index.html')");
    expect(viteSrc).toContain('configureServer');
    expect(viteSrc).toContain('configurePreviewServer');
  });
});
