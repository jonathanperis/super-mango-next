import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import {
  TILE_SIZE,
  GAME_W,
  GAME_H,
  FLOOR_Y,
  FLOOR_GAP_W,
  wx,
  wy,
  wsize,
  platformTopY,
  worldWidthPx,
  worldWidth3d,
  axeTrapY,
  circularSawY,
  effectiveSpawn,
} from '../src/level/coordinates';
import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { AudioManager, SOUND_STEMS } from '../src/audio/audioManager';
import { InputController } from '../src/core/input';
import { loadJsonStorage, saveJsonStorage } from '../src/core/storage';

const ROOT = path.resolve(import.meta.dir, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

describe("Creator's Playground Level & Coordinates", () => {
  test('coordinate helpers match exact 48px tile layout', () => {
    expect(TILE_SIZE).toBe(48);
    expect(GAME_W).toBe(400);
    expect(GAME_H).toBe(300);
    expect(FLOOR_Y).toBe(252);
    expect(FLOOR_GAP_W).toBe(32);
    expect(wx(48)).toBe(1);
    expect(wy(252)).toBe(1);
    expect(wsize(96)).toBe(2);
    expect(platformTopY(2)).toBe(172);
    expect(platformTopY(3)).toBe(124);
    expect(axeTrapY({ y: 0 })).toBe(124);
    expect(circularSawY({ y: 0 })).toBe(140);
    expect(effectiveSpawn(CREATORS_PLAYGROUND)).toEqual({ x: 64, y: 252 });
  });

  test('Sunpetal Meadow (CREATORS_PLAYGROUND) defines complete 4-Act Wonder course', () => {
    const lvl = CREATORS_PLAYGROUND;
    expect(lvl.id).toBe('00_sandbox_01');
    expect(lvl.name).toBe('Sunpetal Meadow');
    expect(lvl.screen_count).toBe(5);
    expect(lvl.par_time).toBe(42);
    expect(worldWidthPx(lvl)).toBe(2000);
    expect(worldWidth3d(lvl)).toBe(2000 / 48);
    expect(lvl.floor_gaps).toEqual([0, 384, 640, 1088, 1344]);
    expect(lvl.platforms.length).toBeGreaterThanOrEqual(10);
    expect(lvl.platforms.length).toBeLessThanOrEqual(11);
    expect(lvl.coins.length).toBe(21);
    expect(lvl.star_yellows.length).toBe(2);
    expect(lvl.wonder_coins?.length).toBe(3);
    expect(lvl.wonder_buds?.length).toBe(3);
    expect(lvl.wonder_flower).toEqual({ x: 1020, y: 216 });
    expect(lvl.wonder_seed).toEqual({ x: 1504, y: 124 });
    expect(Array.isArray(lvl.secret_stashes ?? [])).toBe(true);
    expect((lvl.secret_stashes ?? []).length).toBeLessThanOrEqual(2);
    expect(lvl.spiders.length).toBe(2);
    expect(lvl.jumping_spiders.length).toBe(1);
    expect(lvl.birds.length).toBe(2);
    expect(lvl.faster_birds.length).toBe(1);
    expect(lvl.fish.length).toBe(2);
    expect(lvl.faster_fish.length).toBe(2);
    expect(lvl.axe_traps.length).toBe(0);
    expect(lvl.circular_saws.length).toBe(0);
    expect(lvl.rails.length).toBe(0);
    expect(lvl.spike_blocks.length).toBe(0);
    expect(lvl.blue_flames.length).toBe(0);
    expect(lvl.fire_flames.length).toBe(0);
    expect(lvl.float_platforms.length).toBe(5);
    expect(lvl.float_platforms.filter((fp) => fp.mode === 'WONDER_WAVE').length).toBe(3);
    expect(lvl.bridges.length).toBe(2);
    const totalBouncepads =
      lvl.bouncepads_small.length + lvl.bouncepads_medium.length + lvl.bouncepads_high.length;
    expect(totalBouncepads).toBeGreaterThanOrEqual(3);
    expect(totalBouncepads).toBeLessThanOrEqual(4);
    expect(lvl.vines.length).toBe(2);
    expect(lvl.ladders.length).toBe(0);
    expect(lvl.ropes.length).toBe(1);
    expect(lvl.checkpoints.length).toBe(1);
    expect(lvl.last_star?.x).toBe(1900);
  });
});

describe('Public Assets, Audio & Packaging Hygiene', () => {
  test('required Draco, WebP, PWA, and 38 dual-format audio assets exist with zero legacy bloat', () => {
    for (const rel of [
      '.nojekyll',
      'robots.txt',
      'manifest.webmanifest',
      'sw.js',
      'draco/draco_decoder.wasm',
      'draco/draco_wasm_wrapper.js',
      'textures/clay_normal.webp',
      'textures/clay_bump.webp',
      'textures/waterfall_cascade.webp',
      'textures/grass_turf_albedo.webp',
      'textures/grass_turf_normal.webp',
      'textures/grass_turf_rough.webp',
      'textures/terracotta_clay_albedo.webp',
      'textures/terracotta_clay_normal.webp',
      'textures/terracotta_clay_rough.webp',
      'textures/river_boulders_albedo.webp',
      'textures/river_boulders_normal.webp',
      'textures/river_boulders_rough.webp',
      'textures/meadow_flora_atlas.webp',
      'textures/felt_wool_albedo.webp',
      'textures/felt_wool_normal.webp',
      'textures/chiseled_mountain_normal.webp',
      'textures/hero_props_atlas.webp',
      'textures/hero_props_atlas_normal.webp',
      'ui/super_mango_whimsy_logo.webp',
      'ui/og_card.jpg',
      'ui/icon_192.png',
      'ui/icon_512.png',
      'ui/icon_star.svg',
      'ui/icon_mango.svg',
      'ui/icon_coin.svg',
      'models/characters/mango.glb',
      'models/characters/wonder_flower.glb',
      'models/characters/wonder_seed.glb',
      'models/characters/wonder_coin.glb',
      'models/characters/wonder_bud.glb',
      'models/world/grass_cap_mid.glb',
      'models/world/river_cliff_base.glb',
    ]) {
      const full = path.join(PUBLIC_DIR, rel);
      expect(fs.existsSync(full)).toBe(true);
    }

    // Zero legacy public/levels, public/sounds, .wav bloat, or pruned orphaned assets
    expect(fs.existsSync(path.join(PUBLIC_DIR, 'levels'))).toBe(false);
    expect(fs.existsSync(path.join(PUBLIC_DIR, 'sounds'))).toBe(false);
    for (const removedRel of [
      'textures/float_stone_top.webp',
      'ui/icon_star.webp',
      'models/world/daisy.glb',
      'models/world/dirt_stone_inlay.glb',
    ]) {
      expect(fs.existsSync(path.join(PUBLIC_DIR, removedRel))).toBe(false);
    }

    const audioDir = path.join(PUBLIC_DIR, 'audio');
    const audioFiles = fs.readdirSync(audioDir);
    expect(audioFiles.filter((f) => f.endsWith('.wav')).length).toBe(0);
    expect(SOUND_STEMS.length).toBe(38);

    for (const stem of SOUND_STEMS) {
      for (const ext of ['ogg', 'mp3']) {
        const p = path.join(audioDir, `${stem}.${ext}`);
        expect(fs.existsSync(p)).toBe(true);
        expect(fs.statSync(p).size).toBeGreaterThan(500);
      }
    }

    // Boot-pipeline hygiene: zero Rapier3D WASM dependency, direct pure-TS PhysicsWorld.create(),
    // deferred audio preload, and disabled production checkShaderErrors stalls.
    const pkgSrc = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
    expect(pkgSrc).not.toContain('@dimforge/rapier3d-compat');

    const physSrc = fs.readFileSync(path.join(ROOT, 'src', 'physics', 'physicsWorld.ts'), 'utf8');
    expect(physSrc).not.toContain('@dimforge/rapier3d-compat');

    const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.ts'), 'utf8');
    expect(mainSrc).toMatch(/import\s+\{\s*PhysicsWorld\s*\}\s+from\s+['"]\.\/physics\/physicsWorld['"]/);
    expect(mainSrc).toContain('PhysicsWorld.create(');
    expect(mainSrc).toContain('deferPreload: true');
    expect(mainSrc).toMatch(/renderer\.debug\.checkShaderErrors\s*=\s*Boolean\(\s*import\.meta\.env\.DEV\s*\)/);

    const viteCfgSrc = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    expect(viteCfgSrc).not.toContain('vendor-rapier');
    expect(viteCfgSrc).not.toContain('lazyRapierPlugin');
  });
});

describe('AudioManager, InputController & Storage', () => {
  test('AudioManager enforces strict pre-gesture gating and supports all volume/stem/SFX APIs', () => {
    const deferredOpts = { muted: false, deferPreload: true } as NonNullable<
      ConstructorParameters<typeof AudioManager>[0]
    > & { deferPreload?: boolean };
    const amDeferred = new AudioManager(deferredOpts);
    expect(amDeferred._ctx).toBeNull();
    amDeferred.dispose();

    const am = new AudioManager({ muted: false });
    expect(am.isMuted()).toBe(false);

    // Ambient boot calls & preloadRaw() must NEVER construct AudioContext before user gesture
    void am.preloadRaw();
    am.startMusic();
    am.playBirdChirp(-0.3);
    am.playSpiderHop(0.2);
    am.playFlameErupt(0.4);
    am.playAxeWhoosh(-0.5);
    am.setSawProximity(0.8, 0.3);
    expect(am._ctx).toBeNull();

    expect(am.setMasterVolume(0.65)).toBe(0.65);
    expect(am.setMusicVolume(0.42)).toBe(0.42);
    expect(am.setSfxVolume(0.88)).toBe(0.88);
    expect(am.setAmbienceVolume(0.21)).toBe(0.21);
    expect(am.setMasterVolume(2.5)).toBe(1);
    expect(am.setMusicVolume(-1)).toBe(0);

    expect(am.getVolumes()).toEqual({
      master: 1,
      music: 0,
      sfx: 0.88,
      ambience: 0.21,
      muted: false,
    });

    am.setMusicIntensity(0.85);
    am.setWonderTempo(true);
    am.setWonderTempo(false);
    expect(am._ctx).toBeNull();
    am.playStomp(3, 0.1);
    am.playCheckpoint(0);
    am.playGroundPound(-0.2);
    am.playUiClick();
    am.playPauseOpen();
    am.playJump();
    am.playLand('wood');
    am.playStep('grass');
    am.playSkid();
    am.playClimb();
    am.playCoin(4);
    am.playStar();
    am.playBounce('RED');
    am.playHurt();
    am.playBridgeCreak();
    am.playBridgeCrumble();
    am.playFloatCrumble();
    am.playSplash(1.0);
    am.playFishBreach();
    am.playExtraLife();
    am.playGameOver();
    am.playWin();

    expect(am.toggleMute()).toBe(true);
    expect(am.setMuted(false)).toBe(false);
    am.stopMusic();
    am.dispose();
  });

  test('InputController & storage work safely in headless Bun environment', () => {
    expect(loadJsonStorage('nonexistent_key', { ok: true })).toEqual({ ok: true });
    saveJsonStorage('nonexistent_key', { ok: false });

    const ic = new InputController();
    expect(ic.readInput({ right: true, jump: true })).toEqual({
      left: false,
      right: true,
      up: false,
      down: false,
      jump: true,
      run: false,
    });
    ic.triggerRumble(50, 0.2, 0.3);
    ic.clearKeys();
    ic.dispose();
  });
});
