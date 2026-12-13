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
    expect(effectiveSpawn(CREATORS_PLAYGROUND)).toEqual({ x: 80, y: 123.5 });
  });

  test("CREATORS_PLAYGROUND preserves 1:1 exact stage entity counts", () => {
    const lvl = CREATORS_PLAYGROUND;
    expect(lvl.name).toBe("Creator's Playground");
    expect(lvl.screen_count).toBe(4);
    expect(worldWidthPx(lvl)).toBe(1600);
    expect(worldWidth3d(lvl)).toBe(1600 / 48);
    expect(lvl.floor_gaps).toEqual([0, 192, 560, 928, 1152]);
    expect(lvl.platforms.length).toBe(8);
    expect(lvl.coins.length).toBe(14);
    expect(lvl.star_yellows.length).toBe(3);
    expect(lvl.spiders.length).toBe(2);
    expect(lvl.jumping_spiders.length).toBe(1);
    expect(lvl.birds.length).toBe(2);
    expect(lvl.faster_birds.length).toBe(2);
    expect(lvl.fish.length).toBe(2);
    expect(lvl.faster_fish.length).toBe(2);
    expect(lvl.axe_traps.length).toBe(2);
    expect(lvl.circular_saws.length).toBe(1);
    expect(lvl.rails.length).toBe(3);
    expect(lvl.spike_blocks.length).toBe(3);
    expect(lvl.blue_flames.length).toBe(0);
    expect(lvl.fire_flames.length).toBe(0);
    expect(lvl.float_platforms.length).toBe(2);
    expect(lvl.bridges.length).toBe(1);
    expect(
      lvl.bouncepads_small.length + lvl.bouncepads_medium.length + lvl.bouncepads_high.length,
    ).toBe(3);
    expect(lvl.vines.length).toBe(6);
    expect(lvl.ladders.length).toBe(1);
    expect(lvl.ropes.length).toBe(1);
    expect(lvl.last_star?.x).toBe(1492);
  });
});

describe('Public Assets, Audio & Packaging Hygiene', () => {
  test('required Draco, WebP, PWA, and 38 dual-format audio assets exist with zero legacy bloat', () => {
    for (const rel of [
      '.nojekyll',
      'manifest.webmanifest',
      'sw.js',
      'draco/draco_decoder.wasm',
      'draco/draco_decoder.js',
      'draco/draco_wasm_wrapper.js',
      'textures/clay_normal.webp',
      'textures/clay_bump.webp',
      'textures/float_stone_top.webp',
      'ui/super_mango_next_logo.webp',
      'ui/icon_star.webp',
      'ui/icon_mango.webp',
      'ui/icon_coin.webp',
      'models/characters/mango.glb',
      'models/world/grass_cap_mid.glb',
    ]) {
      const full = path.join(PUBLIC_DIR, rel);
      expect(fs.existsSync(full)).toBe(true);
    }

    // Zero legacy public/levels, public/sounds, or .wav/.png bloat
    expect(fs.existsSync(path.join(PUBLIC_DIR, 'levels'))).toBe(false);
    expect(fs.existsSync(path.join(PUBLIC_DIR, 'sounds'))).toBe(false);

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
  });
});

describe('AudioManager, InputController & Storage', () => {
  test('AudioManager enforces strict pre-gesture gating and supports all volume/stem/SFX APIs', () => {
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
