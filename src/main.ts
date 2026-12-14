import * as THREE from 'three';
import { CREATORS_PLAYGROUND } from './level/creatorsPlayground';
import { TILE_SIZE, GAME_W, worldWidthPx } from './level/coordinates';
import type { GameSettings, LightingPreset, QualityTier, StageRecord } from './level/types';
import { createSharedGltfLoader, disposeSharedDracoLoader } from './core/assetLoader';
import { loadJsonStorage, saveJsonStorage } from './core/storage';
import { InputController } from './core/input';
import { PhysicsWorld } from './physics/physicsWorld';
import { validateAndResolveWorldVolumes } from './physics/validator';
import { AudioManager } from './audio/audioManager';
import { createDioramaScene } from './render/dioramaScene';
import { createDioramaComposer } from './render/postProcess';
import { buildSandboxWorld, updateWorldClouds, updateWorldFoliage } from './render/worldBuilder';
import { updateWaterTime } from './render/waterShader';
import { ParticleSystem } from './gameplay/particles';
import {
  MangoPlayer,
  ACTOR_Z,
  PILLAR_TOP_Z,
} from './gameplay/player';
import { SandboxEntities } from './gameplay/entities/index';
import { HudUI } from './ui/hud';

declare global {
  interface Window {
    __SANDBOX_READY__?: boolean;
    __SANDBOX_ERROR__?: string;
    __SANDBOX_INFO__?: Record<string, unknown>;
    __SANDBOX_API__?: {
      setPaused: (v?: boolean, tab?: 'pause' | 'settings') => void;
      openDrawer: (tab?: 'pause' | 'settings') => void;
      closeDrawer: () => void;
      setLightingPreset: (preset: LightingPreset) => void;
      setQuality: (q: QualityTier) => void;
      getStats: () => Record<string, unknown>;
    };
  }
}

const FIXED_DT = 1 / 60;
const CAM_LOOKAHEAD_VX_FACTOR = 0.24;
const CAM_LOOKAHEAD_MAX = 56.0;
const CAM_LOOKAHEAD_DEADZONE_VX = 38.0;
const CAM_RUN_COMMIT_DELAY = 0.14;
const CAM_RUN_COMMIT_RAMP = 0.34;
const CAM_SMOOTHING = 8.0;

const BASE_CAM_OFFSET_Y = 2.88;
const BASE_CAM_OFFSET_Z = 13.0;
const BASE_TARGET_Y = 2.52;
const DESKTOP_FOV = 28;
const MAX_HEARTS = 3;

const LIVE_CAM_YAW_DEG = 3.0;
const LIVE_CAM_YAW_VX_DEG = 1.2;
const CONCEPT_CAM_YAW_DEG = 4.5;
const HERO_MANGO_YAW_RAD = -0.87;

const SETTINGS_KEY = 'smw_settings_v2';
const RECORD_KEY = 'smw_record_sunpetal_meadow_v2';

const VALID_PRESETS: ReadonlySet<string> = new Set([
  'sunny',
  'golden_hour',
  'alpenglow_sunset',
  'misty_dawn',
]);

const VALID_QUALITIES: ReadonlySet<string> = new Set([
  'ultra',
  'high',
  'balanced',
]);

const GAMEPLAY_DISMISS_KEYS: ReadonlySet<string> = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Space',
  'KeyA',
  'KeyD',
  'KeyW',
  'KeyS',
  'KeyZ',
  'KeyK',
]);

interface WaterGapAnchor {
  x: number;
  y: number;
  z: number;
  width: number;
}

interface DioramaFxHandle {
  triggerSparkleRush?: (intensity?: number) => void;
}

interface WorldExtrasHandle {
  waterGapAnchors?: readonly WaterGapAnchor[];
  updateFoliagePlayer?: (
    px: number,
    py: number,
    pz: number,
    speedNorm: number,
    vxNorm?: number,
    vyNorm?: number,
  ) => void;
}

interface ParticlesFxHandle {
  emitWonderPetalBurst?: (x: number, y: number, z: number, count?: number) => void;
  emitWaterfallMist?: (x: number, y: number, z: number, width?: number, count?: number) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function setSplashProgress(pct: number, statusText?: string): void {
  const fill = document.getElementById('loading-bar-fill');
  const status = document.getElementById('loading-status');
  if (fill) fill.style.width = `${clamp(pct, 0, 100)}%`;
  if (status && statusText) status.textContent = statusText;
}

function hideSplash(immediate = false): void {
  const el = document.getElementById('loading-screen');
  if (!el) return;
  if (immediate) el.style.transition = 'none';
  el.classList.add('hidden');
}

function showWebglFallback(): void {
  hideSplash(true);
  document.getElementById('webgl-fallback')?.classList.remove('hidden');
}

function showFatalBootError(err: unknown): void {
  hideSplash(true);
  const app = document.getElementById('app') || document.body;
  let overlay = document.getElementById('boot-error-fallback');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'boot-error-fallback';
    overlay.className = 'webgl-fallback';
    overlay.setAttribute('role', 'alert');
    app.appendChild(overlay);
  }
  const detail = err instanceof Error ? err.message : String(err || 'Unknown initialization error');
  overlay.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'win-modal-card';
  const title = document.createElement('div');
  title.className = 'win-modal-title gameover';
  title.textContent = 'Diorama Failed to Load';
  const msg = document.createElement('div');
  msg.className = 'win-modal-stats';
  msg.textContent = `Super Mango Whimsy ran into a startup snag (${detail}). Please reload to try again.`;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'win-btn';
  btn.textContent = 'Retry';
  btn.addEventListener('click', () => window.location.reload());
  card.append(title, msg, btn);
  overlay.appendChild(card);
  overlay.classList.remove('hidden');
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  if (!canvas || !hudRoot) {
    throw new Error('Missing #game-canvas or #hud-root in index.html');
  }

  // Probe WebGL2 on a throwaway canvas so #game-canvas keeps exact renderer context attributes
  const probeCanvas = document.createElement('canvas');
  const probeGl = probeCanvas.getContext('webgl2');
  if (!probeGl) {
    showWebglFallback();
    return;
  }
  probeGl.getExtension('WEBGL_lose_context')?.loseContext();

  const params = new URLSearchParams(window.location.search);
  const shotMode = (params.get('shot') || '').trim().toLowerCase() || null;

  if (shotMode) hideSplash(true);
  else setSplashProgress(18, 'Loading Sunpetal Meadow…');

  // 1. Native Typed Level Data + Rapier3D PhysicsWorld + Volume/Reachability Validation
  const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
  const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
  const level = validated.level;
  const worldWPx = worldWidthPx(level);

  // 2. Restore User Settings & PB Record (strictly bypassed during deterministic ?shot= QA!)
  const savedSettings = shotMode
    ? ({} as Partial<GameSettings>)
    : loadJsonStorage<Partial<GameSettings>>(SETTINGS_KEY, {});
  const savedPreset: LightingPreset =
    savedSettings.lightingPreset && VALID_PRESETS.has(savedSettings.lightingPreset)
      ? savedSettings.lightingPreset
      : 'sunny';
  const hasValidSavedQuality = Boolean(
    savedSettings.quality && VALID_QUALITIES.has(savedSettings.quality),
  );
  const savedQuality: QualityTier = hasValidSavedQuality
    ? (savedSettings.quality as QualityTier)
    : 'high';

  const settings: GameSettings = shotMode
    ? {
        quality: 'ultra',
        lightingPreset: shotMode === 'mood_golden' ? 'golden_hour' : 'sunny',
        gtao: true,
        dof: true,
        bloom: true,
        timer: false,
        reducedShake: false,
      }
    : {
        quality: savedQuality,
        lightingPreset: savedPreset,
        gtao: savedSettings.gtao === true,
        dof: savedSettings.dof !== false,
        bloom: savedSettings.bloom !== false,
        timer: Boolean(savedSettings.timer),
        reducedShake: Boolean(savedSettings.reducedShake),
      };
  let qualityManuallySet = !shotMode && hasValidSavedQuality;
  let pbRecord: StageRecord = shotMode
    ? {}
    : loadJsonStorage<StageRecord>(RECORD_KEY, {});

  // 3. Initialize Pixar/Nintendo Diorama Renderer, PMREM, Sky, Lights & Composer
  setSplashProgress(32, 'Initializing 3D diorama studio…');
  let onCtxLostHandler: (() => void) | null = null;
  let onCtxRestoredHandler: (() => void) | null = null;
  const diorama = createDioramaScene(canvas, {
    isShotMode: Boolean(shotMode),
    quality: settings.quality,
    onContextLost: () => onCtxLostHandler?.(),
    onContextRestored: () => onCtxRestoredHandler?.(),
  });
  const { renderer, scene, camera } = diorama;
  const composer = createDioramaComposer(renderer, scene, camera, {
    quality: settings.quality,
  });

  diorama.setLightingPreset?.(settings.lightingPreset);
  composer.setEffectToggles?.({
    gtao: settings.gtao,
    dof: settings.dof,
    bloom: settings.bloom,
  });

  // 4. Shared Offline Draco GLTFLoader + TextureLoader
  const loadingManager = new THREE.LoadingManager();
  loadingManager.onProgress = (_url, loaded, total) => {
    if (!shotMode && total > 0) {
      setSplashProgress(34 + Math.round((loaded / total) * 44), 'Loading sculpted clay models…');
    }
  };
  const gltfLoader = createSharedGltfLoader(loadingManager);
  const texLoader = new THREE.TextureLoader(loadingManager);

  const world = await buildSandboxWorld(scene, level, gltfLoader, texLoader);
  const worldExtras = world as unknown as WorldExtrasHandle;
  const dioramaFx = diorama as unknown as DioramaFxHandle;
  const waterfallAnchors = worldExtras.waterGapAnchors ?? null;
  const updateFoliagePlayerFn = worldExtras.updateFoliagePlayer ?? null;
  // Pre-cached 3D X centers of the interior Waterfall Gaps for zero-alloc proximity ambience
  const interiorWaterfallXs: number[] = (level.floor_gaps || [])
    .filter((gx) => gx > 0)
    .map((gx) => (gx + 16) / TILE_SIZE);

  // 5. Audio (non-blocking raw ArrayBuffer prefetch during splash — 0 AudioContext autoplay warnings!),
  // Input Controller, Instanced Particles, Entities, Player & Glass HUD
  const audio = new AudioManager({ muted: Boolean(shotMode) });
  if (!shotMode) {
    void audio.preloadRaw().catch(() => {});
  }
  const inputCtrl = new InputController({
    isPaused: () => state.paused,
    onStartButton: () => setPaused(),
    onGameplayActivity: () => {
      ensureLiveMusicStarted();
      hud?.dismissWelcome();
    },
  });
  const particles = new ParticleSystem(scene);
  const particlesFx = particles as unknown as ParticlesFxHandle;

  const state = {
    hearts: Number(level.initial_hearts ?? 3) || 3,
    maxHearts: MAX_HEARTS,
    lives: Number(level.initial_lives ?? 3) || 3,
    score: 0,
    nextLifeScore: Number(level.score_per_life ?? 1000) || 1000,
    scorePerLife: Number(level.score_per_life ?? 1000) || 1000,
    elapsedPlaySec: 0,
    tookDamage: false,
    phase: 'playing' as 'playing' | 'clear' | 'gameover',
    paused: false,
    clearTime: 0,
    hitstopTimer: 0,
    musicStarted: false,
    musicIntensity: 0.35,
    wonderActive: false,
    wonderSeedCollected: false,
    wonderCoinsCollected: 0,
    wonderCoinsTotal: (level.wonder_coins || []).length,
  };

  const camFx = {
    dipY: 0,
    dipVel: 0,
    punchZ: 0,
    kineticZ: 0,
    fovPunch: 0,
    fovPunchVel: 0,
    fovDirty: false,
    shake: 0,
    shakePhase: 0,
  };
  let baseFov = DESKTOP_FOV;
  let dampedPlayerVx = 0;
  let dampedPlayerVy = 0;
  let waterfallMistTimer = 0;
  let prevRollJumping = false;
  let prevVineMantled = false;
  let prevSideFlipping = false;
  let accumulator = 0;

  let entities!: SandboxEntities;
  let player!: MangoPlayer;
  let hud!: HudUI;
  let mobileDistScale = 1.0;

  function syncHud(): void {
    hud.updateStats({
      hearts: state.hearts,
      maxHearts: state.maxHearts,
      lives: state.lives,
      score: state.score,
      coinsCollected: entities ? entities.getCollectedCoinsCount() : 0,
      totalCoins: entities ? entities.getTotalCoins() : 0,
    });
    hud.setWonderProgress(
      entities ? entities.getCollectedWonderCoinsCount() : state.wonderCoinsCollected,
      entities ? entities.getTotalWonderCoins() : state.wonderCoinsTotal,
      entities ? entities.hasWonderSeed() : state.wonderSeedCollected,
      state.wonderActive,
    );
  }

  function applySettings<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    settings[key] = value;
    if (key === 'quality') {
      qualityManuallySet = true;
      diorama.setQuality?.(value as QualityTier);
      composer.setQuality?.(value as QualityTier);
      // Sync GTAO toggle automatically with quality tier (Ultra enables GTAO; High/Balanced default off for 60 FPS)
      settings.gtao = value === 'ultra';
      composer.setEffectToggles?.({
        gtao: settings.gtao,
        dof: settings.dof,
        bloom: settings.bloom,
      });
      hud.syncSettingsUi(settings);
    } else if (key === 'lightingPreset') {
      diorama.setLightingPreset?.(value as LightingPreset);
    } else if (key === 'gtao' || key === 'dof' || key === 'bloom') {
      composer.setEffectToggles?.({
        gtao: settings.gtao,
        dof: settings.dof,
        bloom: settings.bloom,
      });
    } else if (key === 'timer') {
      hud.setTimerVisible(settings.timer);
    }
    saveJsonStorage(SETTINGS_KEY, settings);
  }

  function setPaused(wantPaused?: boolean, tab: 'pause' | 'settings' = 'pause'): void {
    if (shotMode) return;
    const next = typeof wantPaused === 'boolean' ? wantPaused : !state.paused;
    if (state.paused === next && (!next || hud.isDrawerOpen())) return;
    state.paused = next;
    audio.setPaused(state.paused);
    if (state.paused) {
      inputCtrl.clearKeys();
      hud.clearTouchInput();
      audio.setSawProximity(0, 0);
      audio.setWaterfallProximity(0, 0);
      audio.playPauseOpen();
      hud.syncSettingsUi(settings, audio.getVolumes());
      hud.updatePersonalBest(pbRecord, level.par_time || 28);
      hud.openDrawer(tab);
    } else {
      hud.closeDrawer();
    }
  }

  function triggerHitstop(durationSec: number): void {
    if (durationSec <= 0) return;
    state.hitstopTimer = Math.max(state.hitstopTimer, durationSec);
  }

  function addCamImpulse(opts: {
    dipVel?: number;
    punchZ?: number;
    fovPunch?: number;
    shake?: number;
  }): void {
    const motionScale = settings.reducedShake ? 0.55 : 1.0;
    if (opts.dipVel) {
      camFx.dipVel = clamp(camFx.dipVel + opts.dipVel * motionScale, -1.6, 1.4);
    }
    if (opts.punchZ) {
      camFx.punchZ = clamp(camFx.punchZ + opts.punchZ * motionScale, -0.35, 0.72);
    }
    if (opts.fovPunch) {
      camFx.fovPunch = clamp(camFx.fovPunch + opts.fovPunch * motionScale, -0.6, 1.65);
      camFx.fovDirty = true;
    }
    if (opts.shake) {
      const scaledShake = settings.reducedShake ? opts.shake * 0.25 : opts.shake;
      camFx.shake = Math.max(camFx.shake, scaledShake);
    }
  }

  function loseLife(): void {
    state.lives = Math.max(0, state.lives - 1);
    hud.pulseHurt();
    inputCtrl.triggerRumble(160, 0.5, 0.85);
    audio.resetCoinCombo();
    audio.setWaterfallProximity(0, 0);
    prevRollJumping = false;
    prevVineMantled = false;
    prevSideFlipping = false;
    if (state.lives <= 0) {
      state.hearts = 0;
      state.phase = 'gameover';
      audio.setSawProximity(0, 0);
      audio.playGameOver();
      syncHud();
      hud.showGameOver({
        score: state.score,
        coinsCollected: entities.getCollectedCoinsCount(),
        totalCoins: entities.getTotalCoins(),
      });
      return;
    }
    state.hearts = state.maxHearts;
    state.hitstopTimer = 0;
    state.wonderActive = false;
    diorama.setWonderMode(false, 0, true);
    audio.setWonderTempo(false);
    camFx.dipY = 0;
    camFx.dipVel = 0;
    camFx.punchZ = 0;
    camFx.kineticZ = 0;
    camFx.fovPunch = 0;
    camFx.fovPunchVel = 0;
    camFx.fovDirty = true;
    camFx.shake = 0;
    camFx.shakePhase = 0;
    dampedPlayerVx = 0;
    dampedPlayerVy = 0;
    accumulator = 0;
    syncHud();
    entities.resetToCheckpoint();
    const cp = entities.getActiveCheckpointSpawn();
    player.resetToSpawn(cp);
    particles.clearDynamic();
    snapCameraToPlayer();
    hud.showToast(cp ? `Checkpoint Respawn · ×${state.lives}` : `Lives left: ×${state.lives}`, 1500, cp ? 'checkpoint' : 'default');
  }

  function restartGame(silent = false): void {
    state.hearts = Number(level.initial_hearts ?? 3) || 3;
    state.lives = Number(level.initial_lives ?? 3) || 3;
    state.score = 0;
    state.nextLifeScore = state.scorePerLife;
    state.elapsedPlaySec = 0;
    state.tookDamage = false;
    state.phase = 'playing';
    state.paused = false;
    state.clearTime = 0;
    state.hitstopTimer = 0;
    state.wonderActive = false;
    state.wonderSeedCollected = false;
    state.wonderCoinsCollected = 0;
    state.musicIntensity = 0.35;
    prevRollJumping = false;
    prevVineMantled = false;
    prevSideFlipping = false;
    dampedPlayerVx = 0;
    dampedPlayerVy = 0;
    waterfallMistTimer = 0;
    accumulator = 0;
    diorama.setWonderMode(false, 0, true);
    audio.resetPlaybackState();
    audio.setMusicIntensity(0.35);
    camFx.dipY = 0;
    camFx.dipVel = 0;
    camFx.punchZ = 0;
    camFx.kineticZ = 0;
    camFx.fovPunch = 0;
    camFx.fovPunchVel = 0;
    camFx.fovDirty = true;
    camFx.shake = 0;
    camFx.shakePhase = 0;
    inputCtrl.clearKeys();
    hud.resetForRestart();
    entities.resetFull();
    player.resetToSpawn();
    particles.clearDynamic();
    syncHud();
    hud.updateTimer(0);
    snapCameraToPlayer();
    if (!silent) hud.showToast('Sunpetal Meadow Reset', 1200);
  }

  hud = new HudUI(hudRoot, {
    onRestart: () => restartGame(false),
    onTogglePause: (want) => setPaused(want),
    onSettingsChange: (key, val) => applySettings(key, val),
    onVolumeChange: (channel, v) => {
      if (channel === 'master') audio.setMasterVolume?.(v);
      else if (channel === 'music') audio.setMusicVolume?.(v);
      else if (channel === 'sfx') audio.setSfxVolume?.(v);
      else if ((channel as string) === 'ambience') audio.setAmbienceVolume?.(v);
    },
    onUiClick: () => audio.playUiClick?.(),
    suppressWelcome: Boolean(shotMode),
    isShotMode: Boolean(shotMode),
  });
  hud.setTimerVisible(settings.timer);
  hud.syncSettingsUi(settings, audio.getVolumes?.());
  hud.updatePersonalBest(pbRecord, level.par_time || 28);

  entities = new SandboxEntities(scene, {
    physics,
    particles,
    audio,
    callbacks: {
      onCoinCollected(amount: number) {
        state.score += amount;
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
          const c3 = player.getCenter3D();
          particles.emitPopup(c3.x, c3.y + 0.5, ACTOR_Z, '1-UP!', '#7effa1', 1.2);
          hud.showToast('1-UP! Extra Life!', 1600, 'life');
        }
        syncHud();
        hud.popScore();
      },
      onEnemyStomped(combo: number, points: number) {
        state.score += points;
        triggerHitstop(Math.min(0.052, 0.034 + combo * 0.004));
        addCamImpulse({
          punchZ: 0.18,
          dipVel: -(0.36 + Math.min(0.18, combo * 0.05)),
          fovPunch: 0.32 + Math.min(0.35, combo * 0.08),
          shake: 0.045,
        });
        if (combo >= 2) {
          dioramaFx.triggerSparkleRush?.(Math.min(1.0, 0.45 + combo * 0.15));
        }
        inputCtrl.triggerRumble(65, 0.35, 0.55);
        if (combo >= 4) {
          state.lives += 1;
          audio.playExtraLife?.();
          hud.popHearts();
          hud.showToast('COMBO 1-UP!', 1500, 'life');
        }
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
        }
        syncHud();
        hud.popScore();
      },
      onCheckpointReached() {
        addCamImpulse({ dipVel: 0.16, fovPunch: 0.24 });
        dioramaFx.triggerSparkleRush?.(0.65);
        inputCtrl.triggerRumble(90, 0.4, 0.3);
        hud.showToast('Checkpoint Reached!', 1600, 'checkpoint');
      },
      onHealthStarCollected() {
        state.hearts = Math.min(state.maxHearts, state.hearts + 1);
        syncHud();
        hud.popHearts();
      },
      onWonderCoinCollected(_id: number, collected: number, total: number) {
        state.score += 500;
        state.wonderCoinsCollected = collected;
        state.wonderCoinsTotal = total;
        triggerHitstop(0.03);
        addCamImpulse({ punchZ: 0.16, dipVel: 0.2, fovPunch: 0.42 });
        audio.playWhimsyCoin(collected, total);
        dioramaFx.triggerSparkleRush?.(0.55);
        inputCtrl.triggerRumble(80, 0.35, 0.55);
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
        }
        syncHud();
        hud.popScore();
        hud.showToast(`Whimsy Coin ${collected}/${total}!`, 1600, 'whimsy');
      },
      onWonderBudTriggered(reward: 'coins' | 'bounce' | 'sparkle') {
        if (reward === 'coins') {
          state.score += 500;
          triggerHitstop(0.024);
          addCamImpulse({ punchZ: 0.14, dipVel: 0.18, fovPunch: 0.3 });
        } else if (reward === 'sparkle') {
          state.score += 300;
          triggerHitstop(0.024);
          addCamImpulse({ punchZ: 0.14, dipVel: 0.18, fovPunch: 0.3 });
        } else if (reward === 'bounce') {
          triggerHitstop(0.032);
          addCamImpulse({ punchZ: 0.3, dipVel: 0.46, fovPunch: 0.48 });
        }
        dioramaFx.triggerSparkleRush?.(0.45);
        inputCtrl.triggerRumble(60, 0.3, 0.45);
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
        }
        syncHud();
        hud.popScore();
      },
      onWonderFlowerCollected() {
        state.wonderActive = true;
        triggerHitstop(0.052);
        addCamImpulse({ punchZ: 0.32, dipVel: 0.26, fovPunch: 1.15, shake: 0.08 });
        diorama.setWonderMode(true, 1);
        dioramaFx.triggerSparkleRush?.(0.85);
        audio.setWonderTempo(true);
        inputCtrl.triggerRumble(140, 0.45, 0.72);
        syncHud();
        hud.showToast('✨ WHIMSY BLOOM! Ride the Wave!', 2200, 'whimsy');
      },
      onWonderSeedCollected() {
        state.wonderActive = false;
        state.wonderSeedCollected = true;
        state.score += 1000;
        triggerHitstop(0.046);
        addCamImpulse({ punchZ: 0.22, dipVel: 0.24, fovPunch: 0.85 });
        diorama.setWonderMode(false, 0);
        dioramaFx.triggerSparkleRush?.(1.0);
        audio.setWonderTempo(false);
        inputCtrl.triggerRumble(160, 0.45, 0.7);
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
        }
        syncHud();
        hud.popScore();
        hud.showToast('✨ WHIMSY SEED! +1000', 2200, 'whimsy');
      },
      onLastStarCollected() {
        if (shotMode === 'anim_frame') return;
        state.phase = 'clear';
        state.clearTime = 0;
        state.hitstopTimer = 0.06;
        dioramaFx.triggerSparkleRush?.(1.0);
        audio.setSawProximity(0, 0);
        audio.setWaterfallProximity(0, 0);
        audio.setMusicIntensity(0.45);
        player.startVictoryCelebration();
        inputCtrl.triggerRumble(180, 0.45, 0.65);

        const coinsCollected = entities.getCollectedCoinsCount();
        const totalCoins = entities.getTotalCoins();
        const wonderCoinsCollected = entities.getCollectedWonderCoinsCount();
        const wonderCoinsTotal = entities.getTotalWonderCoins();
        const hasWonderSeed = entities.hasWonderSeed();
        const parTime = Number(level.par_time ?? 28);
        const mastery = {
          allCoins: totalCoins > 0 && coinsCollected >= totalCoins,
          noDamage: !state.tookDamage,
          underPar: state.elapsedPlaySec <= parTime,
          parTime,
        };

        const isNewPb = !Number.isFinite(pbRecord.bestTime) || state.elapsedPlaySec < (pbRecord.bestTime ?? Infinity);
        pbRecord = {
          bestTime: isNewPb ? state.elapsedPlaySec : pbRecord.bestTime,
          bestScore: Math.max(pbRecord.bestScore || 0, state.score),
          allCoins: Boolean(pbRecord.allCoins || mastery.allCoins),
          noDamage: Boolean(pbRecord.noDamage || mastery.noDamage),
          underPar: Boolean(pbRecord.underPar || mastery.underPar),
        };
        saveJsonStorage(RECORD_KEY, pbRecord);
        hud.updatePersonalBest(pbRecord, parTime);

        syncHud();
        hud.showStageClear({
          score: state.score,
          coinsCollected,
          totalCoins,
          timeSec: state.elapsedPlaySec,
          bestTimeSec: pbRecord.bestTime,
          wonderCoinsCollected,
          wonderCoinsTotal,
          hasWonderSeed,
          mastery,
          isNewPb,
        });
      },
      onPlayerDamaged(srcCx: number) {
        if (shotMode === 'anim_frame') return;
        if (state.phase !== 'playing' || player.hurtTimer > 0 || player.isDrowning) return;
        state.tookDamage = true;
        state.hearts = Math.max(0, state.hearts - 1);
        state.hitstopTimer = 0.055;
        player.applyKnockbackAndHurt(srcCx, true);
        camFx.shake = settings.reducedShake ? 0.06 : 0.24;
        inputCtrl.triggerRumble(130, 0.45, 0.78);
        syncHud();
        hud.pulseHurt();
        if (state.hearts <= 0) {
          loseLife();
        }
      },
    },
  });

  player = new MangoPlayer(scene, {
    physics,
    particles,
    audio,
    callbacks: {
      onLand(strength: number) {
        camFx.dipVel -= 0.72 * strength;
      },
      onGroundPound() {
        triggerHitstop(0.045);
        addCamImpulse({ dipVel: -1.12, fovPunch: 1.05, shake: 0.16 });
        inputCtrl.triggerRumble(95, 0.4, 0.75);
      },
      onBounce(padIndex: number, tier: string) {
        entities.triggerBouncepad(padIndex);
        const isHigh = tier === 'high';
        const isMed = tier === 'medium';
        const isSuperBoost = Boolean((player as { lastBounceSuperBoosted?: boolean }).lastBounceSuperBoosted);
        triggerHitstop(isHigh ? 0.036 : isMed ? 0.028 : 0.02);
        addCamImpulse({
          punchZ: (isHigh ? 0.44 : isMed ? 0.3 : 0.18) + (isSuperBoost ? 0.08 : 0),
          dipVel: (isHigh ? 0.66 : isMed ? 0.5 : 0.36) + (isSuperBoost ? 0.12 : 0),
          fovPunch: (isHigh ? 0.95 : isMed ? 0.52 : 0.24) + (isSuperBoost ? 0.26 : 0),
        });
        if (isSuperBoost) {
          audio.playMoveFlourish('super_boost');
          dioramaFx.triggerSparkleRush?.(0.32);
        }
        inputCtrl.triggerRumble(75, 0.3, isSuperBoost ? 0.68 : 0.55);
      },
      onSplashStart() {
        camFx.shake = settings.reducedShake ? 0.05 : 0.18;
        audio.playHurt();
      },
      onFellInGap() {
        if (state.phase !== 'playing') return;
        state.tookDamage = true;
        loseLife();
      },
    },
  });

  await Promise.all([
    entities.loadAssets(gltfLoader, texLoader),
    player.loadModel(gltfLoader, './models/characters/mango.glb'),
  ]);

  entities.buildLevel(level);
  // Keep all entities & chunks visible during compileAsync + 2 silent warmup frames!
  entities.setCullingEnabled(false);
  player.configureLevel(level);
  syncHud();

  // 6. Camera State, Dynamic Mobile FOV & 120 Hz Interpolated Smooth Follow Helpers
  const camTarget = new THREE.Vector3(4.35, BASE_TARGET_Y, 0);
  const camPos = new THREE.Vector3(4.35, BASE_TARGET_Y + BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z);
  const prevCamPos = camPos.clone();
  const currCamPos = camPos.clone();
  const prevCamTarget = camTarget.clone();
  const currCamTarget = camTarget.clone();
  const _interpCamTarget = new THREE.Vector3();
  let camPx = 0;
  let camLookaheadPx = 0;
  let camRunCommitDir = 0;
  let camRunCommitTime = 0;
  let camVertAnchorY = 1.35;
  let camVerticalLeadY = 0;
  let camYawRad = THREE.MathUtils.degToRad(LIVE_CAM_YAW_DEG);

  function computeFollowTargetPx(dt = 0): number {
    const pcx = player.getCenterX();
    if (dt <= 0) {
      camLookaheadPx = clamp(player.vx * 0.2, -CAM_LOOKAHEAD_MAX, CAM_LOOKAHEAD_MAX);
      return clamp(pcx + camLookaheadPx - GAME_W * 0.5, 0, Math.max(0, worldWPx - GAME_W));
    }
    // Committed-run horizontal lookahead: quick direction taps stay calm (no camera whip!),
    // while sustained runs smoothly glide forward to reveal upcoming ledges & collectibles.
    const dir = Math.abs(player.vx) > CAM_LOOKAHEAD_DEADZONE_VX ? Math.sign(player.vx) : 0;
    if (dir !== 0) {
      if (dir === camRunCommitDir) {
        camRunCommitTime = Math.min(1.0, camRunCommitTime + dt);
      } else {
        camRunCommitDir = dir;
        camRunCommitTime = 0;
      }
    } else {
      camRunCommitTime = Math.max(0, camRunCommitTime - dt * 2.4);
      if (camRunCommitTime <= 0.01) camRunCommitDir = 0;
    }

    const rawT = clamp((camRunCommitTime - CAM_RUN_COMMIT_DELAY) / CAM_RUN_COMMIT_RAMP, 0, 1);
    const commitEase = rawT * rawT * (3 - 2 * rawT);
    const commitScale = 0.16 + 0.84 * commitEase;
    const desiredLookahead =
      dir !== 0
        ? clamp(player.vx * CAM_LOOKAHEAD_VX_FACTOR, -CAM_LOOKAHEAD_MAX, CAM_LOOKAHEAD_MAX) * commitScale
        : 0;

    // Asymmetric exponential glide: smoother advancing glide, gentle settle when slowing/reversing
    const advancingSameSide =
      dir !== 0 && Math.sign(desiredLookahead) === Math.sign(camLookaheadPx || desiredLookahead);
    const lookRate = advancingSameSide ? 3.8 : 2.5;
    camLookaheadPx += (desiredLookahead - camLookaheadPx) * (1 - Math.exp(-lookRate * dt));
    return clamp(pcx + camLookaheadPx - GAME_W * 0.5, 0, Math.max(0, worldWPx - GAME_W));
  }

  function applyCameraPose(targetX: number, targetY: number, offsetY: number, offsetZ: number, yawDeg = 0): void {
    const yaw = THREE.MathUtils.degToRad(yawDeg);
    const scaledZ = offsetZ * mobileDistScale;
    camTarget.set(targetX, targetY, 0);
    camPos.set(
      targetX + Math.sin(yaw) * scaledZ,
      targetY + offsetY * (0.85 + 0.15 * mobileDistScale),
      Math.cos(yaw) * scaledZ
    );
    prevCamPos.copy(camPos);
    currCamPos.copy(camPos);
    prevCamTarget.copy(camTarget);
    currCamTarget.copy(camTarget);
    camera.position.copy(camPos);
    camera.lookAt(camTarget);
    diorama.updateShadowFocus(targetX, 2.0);
    composer.setFocusDistance(camPos.distanceTo(camTarget));
  }

  function snapCameraToPlayer(): void {
    camLookaheadPx = 0;
    camRunCommitDir = 0;
    camRunCommitTime = 0;
    camVertAnchorY = 1.35;
    camVerticalLeadY = 0;
    camPx = computeFollowTargetPx(0);
    const tx = (camPx + GAME_W * 0.5) / TILE_SIZE;
    camYawRad = THREE.MathUtils.degToRad(LIVE_CAM_YAW_DEG);
    applyCameraPose(tx, BASE_TARGET_Y, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
  }

  function handleResize(): void {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    const aspect = w / Math.max(1, h);

    if (aspect < 1.15) {
      const t = clamp((1.15 - aspect) / 0.72, 0, 1);
      baseFov = DESKTOP_FOV + t * 18;
      mobileDistScale = 1.0 + t * 0.34;
    } else {
      baseFov = DESKTOP_FOV;
      mobileDistScale = 1.0;
    }
    camera.fov = baseFov + camFx.fovPunch;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();

    diorama.resize?.(w, h);
    if (typeof composer.setSize === 'function') composer.setSize(w, h);
    else (composer as { resize?: (w: number, h: number) => void }).resize?.(w, h);
  }
  handleResize();
  window.addEventListener('resize', handleResize);
  snapCameraToPlayer();

  onCtxLostHandler = () => {
    if (!shotMode && state.phase === 'playing' && !state.paused) {
      setPaused(true, 'pause');
    }
    hud.showToast('Graphics context paused — restoring…', 2600);
  };
  onCtxRestoredHandler = () => {
    (composer as { handleContextRestored?: () => void }).handleContextRestored?.();
    (particles as { handleContextRestored?: () => void }).handleContextRestored?.();
    handleResize();
    diorama.setLightingPreset?.(settings.lightingPreset);
    composer.setEffectToggles?.({
      gtao: settings.gtao,
      dof: settings.dof,
      bloom: settings.bloom,
    });
    diorama.updateShadowFocus(_interpCamTarget.x, 2.0);
    composer.render();
    hud.showToast('Graphics restored!', 1600);
  };

  // Pre-warm ALL shaders, particle pipelines & GPU upload buffers behind the loading splash
  // with 2 silent composer.render() frames BEFORE enabling culling & fading out splash!
  if (!shotMode) {
    setSplashProgress(86, 'Pre-warming miniature shaders…');
    particles.emitDust(4.35, -12, ACTOR_Z, 1, 0.8);
    particles.emitSparkle(4.35, -12, ACTOR_Z, 1, 0xffd23f);
    particles.emitSplash(4.35, -12, ACTOR_Z, 1);
    particles.emitGlint(4.35, -12, ACTOR_Z, 0xfff5b0, 0.2);
    particles.emitShockwave(4.35, -12, ACTOR_Z, 0xfff099, 0.5);
    particles.emitWaterRipple(4.35, -12, ACTOR_Z, 1, 0.4);
    particles.emitWoodDust(4.35, -12, ACTOR_Z, 1);
    particles.emitPopup(4.35, -12, ACTOR_Z, '+100', '#ffe252', 0.9);
    particlesFx.emitWonderPetalBurst?.(4.35, -12, ACTOR_Z, 4);
    particlesFx.emitWaterfallMist?.(4.35, -12, ACTOR_Z, 1.0, 2);
    particles.update(FIXED_DT, 4.35);
    try {
      await renderer.compileAsync?.(scene, camera);
    } catch {
      // safe fallback
    }
    scene.updateMatrixWorld(true);
    // Warm up Whimsy Bloom & normal daylight shader/bloom paths silently behind splash (zero mid-game stutter!)
    // Snap immediately to 1 -> render -> snap immediately back to 0 so frame 0 has zero purple twilight bleed!
    diorama.setWonderMode(true, 1, true);
    composer.render();
    diorama.setWonderMode(false, 0, true);
    composer.render();
    particles.clearDynamic();
    entities.setCullingEnabled(true);
    setSplashProgress(100, 'Ready!');
    hideSplash(false);
  }

  // 7. Shortcuts & Pause Controls
  function ensureLiveMusicStarted(): void {
    if (!shotMode && !state.musicStarted) {
      state.musicStarted = true;
      audio.startMusic?.();
    }
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    ensureLiveMusicStarted();
    if (e.code === 'Escape' || (e.code === 'KeyP' && !e.repeat)) {
      setPaused();
      return;
    }

    if (state.paused) return;
    if (GAMEPLAY_DISMISS_KEYS.has(e.code)) {
      hud.dismissWelcome();
    }
    if (e.repeat) return;

    if (e.code === 'KeyR') {
      e.preventDefault();
      restartGame(false);
    } else if (e.code === 'Enter' && state.phase !== 'playing') {
      // Prevent default so focused Play Again button does not double-fire restartGame()
      e.preventDefault();
      restartGame(false);
    } else if (e.code === 'KeyM') {
      const muted = audio.toggleMute();
      hud.showToast(muted ? 'Audio Muted' : 'Audio On', 1200);
    } else if (e.code === 'KeyT') {
      applySettings('timer', !settings.timer);
      hud.syncSettingsUi(settings);
      hud.showToast(settings.timer ? 'Speedrun Timer On' : 'Speedrun Timer Off', 1200);
    }
  };

  const onWindowBlur = (): void => {
    hud.clearTouchInput();
    audio.setWaterfallProximity(0, 0);
  };

  const onVisibilityChange = (): void => {
    if (document.hidden && !shotMode && state.phase === 'playing' && !state.paused) {
      setPaused(true, 'pause');
    }
  };

  const onCanvasPointerDown = (): void => {
    ensureLiveMusicStarted();
    hud.dismissWelcome();
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);
  canvas.addEventListener('pointerdown', onCanvasPointerDown);

  // Public automation / E2E inspection bridge
  window.__SANDBOX_API__ = {
    setPaused: (v, tab) => setPaused(v, tab),
    openDrawer: (tab) => setPaused(true, tab),
    closeDrawer: () => setPaused(false),
    setLightingPreset: (preset) => {
      applySettings('lightingPreset', preset);
      hud.syncSettingsUi(settings);
    },
    setQuality: (q) => {
      applySettings('quality', q);
      hud.syncSettingsUi(settings);
    },
    getStats: () => {
      const audioInternal = audio as unknown as {
        getState?: () => string;
        _ctx?: { state?: string } | null;
        isMuted?: () => boolean;
      };
      const audioState =
        typeof audioInternal.getState === 'function'
          ? audioInternal.getState()
          : audioInternal._ctx?.state ?? (audioInternal.isMuted?.() ? 'muted' : 'uninitialized');
      return {
        stageId: level.id,
        quality: settings.quality,
        lightingPreset: settings.lightingPreset,
        phase: state.phase,
        paused: state.paused,
        score: state.score,
        hearts: state.hearts,
        lives: state.lives,
        playerWx: Number(player.wx.toFixed(2)),
        playerWy: Number(player.wy.toFixed(2)),
        playerOnGround: Boolean(player.onGround),
        coinsCollected: entities ? entities.getCollectedCoinsCount() : 0,
        audioState,
        renderInfo: renderer.info?.render || null,
        memoryInfo: renderer.info?.memory || null,
      };
    },
  };

  // 8. Deterministic URL Query QA Screenshot Mode (`?shot=...`)
  if (shotMode) {
    let elapsedQa = 0;

    if (shotMode === 'concept') {
      hud.setHudVisible(false);
      const railsObj = world.worldGroup.getObjectByName('SteelRails');
      if (railsObj) railsObj.visible = false;
      const climbObj = world.worldGroup.getObjectByName('Climbables');
      if (climbObj) climbObj.visible = false;

      entities.stageConceptShowcase();
      player.setHeroPose({
        wx: 1628,
        wy: 112,
        facingLeft: false,
        animName: 'Jump',
        animFraction: 0.25,
        yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
        rollRad: -0.08,
        z: PILLAR_TOP_Z + 0.02,
        entities,
      });

      particles.clearDynamic();
      particles.seed(20261213);
      particles.emitDust(33.95, 2.74, PILLAR_TOP_Z, 5, 0.90);
      for (let k = 0; k < 5; k++) particles.update(FIXED_DT, 35.15);

      applyCameraPose(35.15, 2.74, 2.55, 11.6, CONCEPT_CAM_YAW_DEG);
      elapsedQa = 1.25;
      world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world, elapsedQa);
      world.updateSetpieces?.(elapsedQa);
      updateWaterTime(world.waterMeshes, elapsedQa);
    } else if (shotMode === 'start') {
      hud.setHudVisible(true);
      for (let t = 0; t < 32; t++) {
        elapsedQa += FIXED_DT;
        entities.step(FIXED_DT, player, state.hearts, 460);
        player.step(FIXED_DT, {}, entities);
        particles.update(FIXED_DT, 4.35);
      }
      player.setHeroPose({
        wx: player.wx,
        wy: player.wy,
        facingLeft: false,
        animName: 'Idle',
        animFraction: 0.25,
        yawDeg: -50,
        z: player._currentZ,
        entities,
      });
      entities.stageStartShot();
      particles.clearDynamic();
      applyCameraPose(4.35, BASE_TARGET_Y, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
      world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world, elapsedQa);
      world.updateSetpieces?.(elapsedQa);
      updateWaterTime(world.waterMeshes, elapsedQa);
    } else if (shotMode === 'screen2') {
      hud.setHudVisible(true);
      for (let t = 0; t < 44; t++) {
        elapsedQa += FIXED_DT;
        entities.step(FIXED_DT, player, state.hearts, 960);
        particles.update(FIXED_DT, 13.5);
      }
      entities.stageScreen2Shot();
      // Frame Mango cleanly in open sunlit sightline on Vista Terrace approaching the golden star
      player.setHeroPose({
        wx: 738,
        wy: 140,
        facingLeft: false,
        animName: 'Run',
        animFraction: 0.22,
        yawDeg: -50,
        z: ACTOR_Z,
        entities,
      });
      particles.emitStepDust(player.getFeet3D().x, player.getFeet3D().y, ACTOR_Z, 1);
      for (let k = 0; k < 4; k++) particles.update(FIXED_DT, 13.5);

      state.score = 200;
      syncHud();
      applyCameraPose(13.5, BASE_TARGET_Y, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
      world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world, elapsedQa);
      world.updateSetpieces?.(elapsedQa);
      updateWaterTime(world.waterMeshes, elapsedQa);
    } else if (shotMode === 'bridge' || shotMode === 'mood_golden') {
      hud.setHudVisible(true);
      for (let t = 0; t < 24; t++) {
        elapsedQa += FIXED_DT;
        entities.step(FIXED_DT, player, state.hearts, 2000);
      }
      entities.stageBridgeActionShot();
      player.setHeroPose({
        wx: 1656,
        wy: 96,
        facingLeft: false,
        animName: 'Jump',
        animFraction: 0.25,
        yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
        rollRad: -0.075,
        z: PILLAR_TOP_Z,
        entities,
      });

      particles.clearDynamic();
      particles.seed(404042);
      particles.emitDust(34.8, 2.98, PILLAR_TOP_Z, 4, 0.64);
      particles.emitJumpTrail(34.92, 3.24, PILLAR_TOP_Z + 0.04, 0xffe87a);
      particles.emitJumpTrail(35.20, 3.56, PILLAR_TOP_Z + 0.04, 0xfff4b0);
      particles.emitJumpTrail(35.48, 3.74, PILLAR_TOP_Z + 0.04, 0xffe87a);
      for (let k = 0; k < 4; k++) particles.update(FIXED_DT, 36.2);

      state.score = 400;
      syncHud();
      applyCameraPose(36.2, 2.62, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
      world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world, elapsedQa);
      world.updateSetpieces?.(elapsedQa);
      updateWaterTime(world.waterMeshes, elapsedQa);
    } else if (shotMode === 'wonder') {
      hud.setHudVisible(true);
      state.wonderActive = true;
      entities.setWonderActive(true);
      diorama.setWonderMode(true, 1, true);
      for (let t = 0; t < 48; t++) {
        elapsedQa += FIXED_DT;
        physics.step(FIXED_DT);
        entities.step(FIXED_DT, player, state.hearts, 1600, 25.8);
        particles.update(FIXED_DT, 25.8);
      }
      player.setHeroPose({
        wx: 1208,
        wy: 108,
        facingLeft: false,
        animName: 'Jump',
        animFraction: 0.25,
        yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
        z: ACTOR_Z,
        entities,
      });
      syncHud();
      applyCameraPose(25.8, 2.65, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
      world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world, elapsedQa);
      world.updateSetpieces?.(elapsedQa);
      updateWaterTime(world.waterMeshes, elapsedQa);
    } else if (shotMode === 'anim_frame') {
      const rawF = Number.parseInt(params.get('f') || '0', 10);
      const frameIdx = clamp(Number.isFinite(rawF) ? rawF : 0, 0, 3);
      const targetTicks = [8, 19, 25, 38][frameIdx];

      hud.setHudVisible(true);
      particles.clearDynamic();
      particles.seed(909090);
      entities.setupAnimStripActors();

      player.clearHeroPoseOverride();
      player.wx = 1594;
      player.wy = 140;
      player.vx = 215;
      player.vy = 0;
      player.onGround = true;
      player.wasOnGround = true;
      player.facingLeft = false;
      player.hurtTimer = 0;

      for (let t = 0; t < targetTicks; t++) {
        elapsedQa += FIXED_DT;
        if (t === 6 && entities.getBouncepads().length >= 3) {
          entities.triggerBouncepad(2);
        }
        const jumpNow = t >= 13;
        player.step(FIXED_DT, { right: true, run: true, jump: jumpNow }, entities, 35.6);
        player.hurtTimer = 0;
        physics.step(FIXED_DT);
        entities.step(FIXED_DT, player, state.hearts, 2000, 35.6);
        particles.update(FIXED_DT, 35.6);
        updateWorldClouds(world.clouds, FIXED_DT, elapsedQa);
      }

      const feet = player.getFeet3D();
      world.updateFoliagePlayer?.(feet.x, feet.y, feet.z, Math.abs(player.vx) / 250);
      world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world, elapsedQa);
      world.updateSetpieces?.(elapsedQa);
      updateWaterTime(world.waterMeshes, elapsedQa);
      state.score = 400;
      syncHud();
      applyCameraPose(35.6, 2.62, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
    } else if (shotMode === 'motion') {
      hud.setHudVisible(true);
      for (let t = 0; t < 54; t++) {
        elapsedQa += FIXED_DT;
        player.step(FIXED_DT, { right: true, run: true }, entities);
        entities.step(FIXED_DT, player, state.hearts, 650);
        particles.update(FIXED_DT, player.getCenterX() / TILE_SIZE);
        updateWorldClouds(world.clouds, FIXED_DT, elapsedQa);
      }
      snapCameraToPlayer();
      world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world, elapsedQa);
      world.updateSetpieces?.(elapsedQa);
      updateWaterTime(world.waterMeshes, elapsedQa);
    } else {
      snapCameraToPlayer();
    }

    let warmupFrames = 0;
    function qaRenderLoop(): void {
      scene.updateMatrixWorld(true);
      composer.render();
      warmupFrames++;
      if (warmupFrames >= 15) {
        window.__SANDBOX_INFO__ = {
          shot: shotMode,
          stageId: level.id,
          quality: settings.quality,
          lightingPreset: settings.lightingPreset,
          mangoClips: player.clipNames,
          mangoActiveClip: player.currentClipName,
          entities: entities.getSummary(),
          cameraPos: camera.position.toArray(),
          focusDist: camPos.distanceTo(camTarget),
          renderInfo: renderer.info?.render || null,
        };
        window.__SANDBOX_READY__ = true;
        return;
      }
      requestAnimationFrame(qaRenderLoop);
    }
    requestAnimationFrame(qaRenderLoop);
    return;
  }

  // 9. Live 60 Hz Fixed-Timestep Loop + Render-Alpha Interpolation + Adaptive FPS Governor
  let lastTs = performance.now();
  let elapsed = 0;
  let govFrames = 0;
  let govTimeAccum = 0;

  window.__SANDBOX_INFO__ = {
    shot: null,
    stageId: level.id,
    quality: settings.quality,
    mangoClips: player.clipNames,
    entities: entities.getSummary(),
  };
  window.__SANDBOX_READY__ = true;

  function tick(dt: number): void {
    elapsed += dt;
    if (state.paused) return;

    const inHitstop = state.hitstopTimer > 0;
    if (inHitstop) {
      state.hitstopTimer = Math.max(0, state.hitstopTimer - dt);
    }

    if (!inHitstop) {
      if (state.phase === 'playing') {
        state.elapsedPlaySec += dt;
        hud.updateTimer(state.elapsedPlaySec);

        const inp = inputCtrl.readInput(hud.getTouchInput());
        if (inp.left || inp.right || inp.up || inp.down || inp.jump) {
          ensureLiveMusicStarted();
          hud.dismissWelcome();
        }
        player.step(dt, inp, entities, camTarget.x);
        physics.step(dt);
        const camRevealX = camPx + GAME_W + 48;
        entities.step(dt, player, state.hearts, camRevealX, camTarget.x);

        // Edge-triggered subtle foley & micro-impulse for expressive movement moves (zero allocs)
        const pExt = player as unknown as {
          isRollJumping?: boolean;
          lastVineMantled?: boolean;
          isSideFlipping?: boolean;
        };
        const curRollJump = Boolean(pExt.isRollJumping);
        if (curRollJump && !prevRollJumping) {
          audio.playMoveFlourish('roll_jump');
          addCamImpulse({ fovPunch: 0.22, punchZ: 0.1 });
        }
        prevRollJumping = curRollJump;

        const curVineMantle = Boolean(pExt.lastVineMantled);
        if (curVineMantle && !prevVineMantled) {
          audio.playMoveFlourish('vine_mantle');
          addCamImpulse({ dipVel: 0.18 });
        }
        prevVineMantled = curVineMantle;

        const curSideFlip = Boolean(pExt.isSideFlipping);
        if (curSideFlip && !prevSideFlipping) {
          audio.playMoveFlourish('side_flip');
          addCamImpulse({ dipVel: 0.22, fovPunch: 0.28 });
        }
        prevSideFlipping = curSideFlip;

        // Zero-allocation proximity waterfall ambience modulation across the 4 interior Waterfall Gaps
        const playerX3 = player.getCenterX() / TILE_SIZE;
        let nearestWfDist = 999;
        let nearestWfDx = 0;
        for (let i = 0; i < interiorWaterfallXs.length; i++) {
          const dx = interiorWaterfallXs[i] - playerX3;
          const adx = dx < 0 ? -dx : dx;
          if (adx < nearestWfDist) {
            nearestWfDist = adx;
            nearestWfDx = dx;
          }
        }
        const wfProx = nearestWfDist < 4.4 ? Math.pow(1 - nearestWfDist / 4.4, 1.55) : 0;
        const wfPan = wfProx > 0 ? clamp(nearestWfDx / 4.4, -0.75, 0.75) : 0;
        audio.setWaterfallProximity(wfProx, wfPan);

        const progress = clamp(player.getCenterX() / Math.max(1, worldWPx), 0, 1);
        const speedEnergy = clamp(Math.abs(player.vx) / 250, 0, 1);
        const dangerBoost = state.hearts === 1 ? 0.32 : 0;
        const targetInt = clamp(0.28 + progress * 0.45 + speedEnergy * 0.22 + dangerBoost, 0.25, 1.0);
        state.musicIntensity += (targetInt - state.musicIntensity) * Math.min(1, dt * 2.0);
        audio.setMusicIntensity(state.musicIntensity);
      } else if (state.phase === 'clear') {
        state.clearTime += dt;
        player.stepVictory(dt, entities);
        entities.advanceVisualsOnly(dt);
      } else {
        entities.advanceVisualsOnly(dt);
        if (player.mixer) player.mixer.update(dt);
      }
    }

    const dipAccel = -95 * camFx.dipY - 14 * camFx.dipVel;
    camFx.dipVel += dipAccel * dt;
    camFx.dipY = clamp(camFx.dipY + camFx.dipVel * dt, -0.22, 0.22);
    camFx.punchZ *= Math.max(0, 1 - 6.5 * dt);
    if (camFx.fovDirty || Math.abs(camFx.fovPunch) > 0.005 || Math.abs(camFx.fovPunchVel) > 0.01) {
      const fovAccel = -68 * camFx.fovPunch - 12 * camFx.fovPunchVel;
      camFx.fovPunchVel += fovAccel * dt;
      camFx.fovPunch = clamp(camFx.fovPunch + camFx.fovPunchVel * dt, -0.6, 1.8);
      if (Math.abs(camFx.fovPunch) < 0.005 && Math.abs(camFx.fovPunchVel) < 0.01) {
        camFx.fovPunch = 0;
        camFx.fovPunchVel = 0;
        camFx.fovDirty = false;
      }
      camera.fov = baseFov + camFx.fovPunch;
      camera.updateProjectionMatrix();
    }
    if (camFx.shake > 0) {
      camFx.shake = Math.max(0, camFx.shake - dt * 0.92);
      camFx.shakePhase += dt * 62;
    }
    const shakeMul = settings.reducedShake ? 0.25 : 1.0;
    const shakeX = camFx.shake > 0 ? Math.sin(camFx.shakePhase * 1.15) * camFx.shake * 0.42 * shakeMul : 0;
    const shakeY = camFx.shake > 0 ? Math.cos(camFx.shakePhase * 1.45) * camFx.shake * 0.34 * shakeMul : 0;

    prevCamPos.copy(currCamPos);
    prevCamTarget.copy(currCamTarget);

    if (state.phase === 'clear') {
      const hero3 = player.getCenter3D();
      const desiredOffsetZ = 9.4 * mobileDistScale;
      const desiredOffsetY = 2.05;
      const alpha = 1 - Math.exp(-3.0 * dt);
      camTarget.x += (hero3.x - camTarget.x) * alpha;
      camTarget.y += (Math.max(2.1, hero3.y) - camTarget.y) * alpha;
      const orbitYaw = THREE.MathUtils.degToRad(CONCEPT_CAM_YAW_DEG + Math.sin(state.clearTime * 0.65) * 9.5);
      camYawRad += (orbitYaw - camYawRad) * alpha;
      camPos.x = camTarget.x + Math.sin(camYawRad) * desiredOffsetZ;
      camPos.y += (camTarget.y + desiredOffsetY - camPos.y) * alpha;
      camPos.z += (Math.cos(camYawRad) * desiredOffsetZ - camPos.z) * alpha;
      currCamPos.copy(camPos);
      currCamTarget.copy(camTarget);
    } else {
      // Smooth exponential horizontal lookahead & follow damping (zero sudden direction snaps)
      const targetCamPx = computeFollowTargetPx(dt);
      const gap = targetCamPx - camPx;
      const followAlphaX = 1 - Math.exp(-CAM_SMOOTHING * dt);
      camPx = Math.abs(gap) < 0.25 ? targetCamPx : camPx + gap * followAlphaX;

      const targetX3 = (camPx + GAME_W * 0.5) / TILE_SIZE;
      const playerY3 = player.getFeet3D().y;
      // Gentle vertical deadzone keeps small hops calm while tracking high routes & bouncepad launches early
      const vertDeadzone = player.onVine ? 0.12 : 0.28;
      const dyAnchor = playerY3 - camVertAnchorY;
      const risingHigh = !player.onGround && (player.vy < -180 || playerY3 > 2.35);
      if (Math.abs(dyAnchor) > vertDeadzone) {
        const pullTarget = playerY3 - Math.sign(dyAnchor) * vertDeadzone;
        const anchorRate = player.onVine ? 5.2 : player.onGround ? 5.6 : risingHigh ? 4.4 : 2.8;
        camVertAnchorY += (pullTarget - camVertAnchorY) * (1 - Math.exp(-anchorRate * dt));
      } else if (player.onGround && Math.abs(playerY3 - 1.35) < 0.35) {
        camVertAnchorY += (1.35 - camVertAnchorY) * (1 - Math.exp(-2.8 * dt));
      }

      // Anticipatory vertical lead: lift gently on bouncepad launches & settle downward on high descents
      let desiredVertLead = 0;
      if (player.onVine) {
        desiredVertLead = 0.14;
      } else if (!player.onGround && player.vy < -150) {
        desiredVertLead = clamp((-player.vy - 150) / 360, 0, 1) * 0.42;
      } else if (!player.onGround && player.vy > 130 && playerY3 > 2.2) {
        desiredVertLead = -clamp((player.vy - 130) / 360, 0, 1) * 0.16;
      }
      camVerticalLeadY += (desiredVertLead - camVerticalLeadY) * (1 - Math.exp(-4.2 * dt));

      const climbWeight = player.onVine ? 0.30 : playerY3 > 2.25 ? 0.25 : 0.18;
      const desiredTargetY =
        BASE_TARGET_Y +
        clamp((camVertAnchorY - 1.35) * climbWeight + camVerticalLeadY, -0.14, 1.15) +
        Math.sin(elapsed * 1.1) * 0.012;

      const alphaY = 1 - Math.exp(-4.8 * dt);
      camTarget.x = targetX3 + shakeX;
      camTarget.y += (desiredTargetY - camTarget.y) * alphaY;

      const liveYaw = THREE.MathUtils.degToRad(
        LIVE_CAM_YAW_DEG + clamp(player.vx / 250, -1, 1) * LIVE_CAM_YAW_VX_DEG
      );
      camYawRad += (liveYaw - camYawRad) * (1 - Math.exp(-3.0 * dt));

      // Kinetic camera framing: gentle sprint / high-route / bouncepad pull-back & Goal Star zoom-in
      const sprintPull = clamp((Math.abs(player.vx) - 165) / 85, 0, 1) * 0.55;
      const highClimbPull = player.onVine ? clamp((playerY3 - 2.2) / 2.4, 0, 1) * 0.55 : 0;
      const highAirPull = !player.onGround ? clamp((playerY3 - 2.35) / 2.2, 0, 1) * 0.62 : 0;
      let desiredKineticZ = Math.max(sprintPull, highClimbPull, highAirPull);
      if (level.last_star) {
        const distGoalPx = Math.hypot(
          player.getCenterX() - (level.last_star.x + 12),
          player.getFeetY() - (level.last_star.y + 12)
        );
        if (distGoalPx < 190) {
          desiredKineticZ -= 0.45 * clamp(1 - distGoalPx / 190, 0, 1);
        }
      }
      camFx.kineticZ += (desiredKineticZ - camFx.kineticZ) * (1 - Math.exp(-3.4 * dt));

      const effOffsetZ = (BASE_CAM_OFFSET_Z + camFx.punchZ + camFx.kineticZ) * mobileDistScale;
      camPos.x = targetX3 + Math.sin(camYawRad) * effOffsetZ + shakeX;
      camPos.y += (camTarget.y + BASE_CAM_OFFSET_Y + camFx.dipY - camPos.y) * (1 - Math.exp(-7.2 * dt));
      camPos.y += shakeY * 0.35;
      camPos.z += (Math.cos(camYawRad) * effOffsetZ - camPos.z) * (1 - Math.exp(-6.2 * dt));
      currCamPos.copy(camPos);
      currCamTarget.set(camTarget.x, camTarget.y + camFx.dipY * 0.5 + shakeY * 0.5, 0);
    }

    const feet = player.getFeet3D();
    const speedNorm = clamp(Math.hypot(player.vx, player.vy) / 250, 0, 1.4);
    const velAlpha = 1 - Math.exp(-8.0 * dt);
    dampedPlayerVx += (player.vx / 250 - dampedPlayerVx) * velAlpha;
    dampedPlayerVy += (-player.vy / 325 - dampedPlayerVy) * velAlpha;
    updateFoliagePlayerFn?.(feet.x, feet.y, feet.z, speedNorm, dampedPlayerVx, dampedPlayerVy);
    world.updateFoliage?.(elapsed) ?? updateWorldFoliage(world, elapsed);
    world.updateSetpieces?.(elapsed);
    updateWorldClouds(world.clouds, dt, elapsed);
    updateWaterTime(world.waterMeshes, elapsed);

    // Continuous rising waterfall plunge mist at visible waterfall lips/bases (0 allocs, 0 extra draw calls!)
    waterfallMistTimer -= dt;
    if (waterfallMistTimer <= 0) {
      waterfallMistTimer = 0.18;
      if (waterfallAnchors && waterfallAnchors.length > 0 && particlesFx.emitWaterfallMist) {
        for (let i = 0; i < waterfallAnchors.length; i++) {
          const a = waterfallAnchors[i];
          if (Math.abs(a.x - camTarget.x) <= 13.5) {
            particlesFx.emitWaterfallMist(a.x, a.y + 0.06, a.z + 0.34, a.width, 2);
          }
        }
      }
    }

    particles.update(dt, camTarget.x);
  }

  let rafId = 0;
  let disposed = false;

  function frame(now: number): void {
    if (disposed) return;
    if (diorama.isContextLost?.()) {
      lastTs = now;
      rafId = requestAnimationFrame(frame);
      return;
    }
    (inputCtrl as { pollPauseButton?: () => boolean }).pollPauseButton?.();
    const rawDt = Math.max(0, (now - lastTs) / 1000);
    // Snap VSync cadence jitter near 60 Hz / 120 Hz ProMotion so fixed-step accumulator never alternates [0,1,2,0]!
    let frameDt = Math.min(0.05, rawDt);
    if (Math.abs(frameDt - 1 / 60) < 0.0018) {
      frameDt = 1 / 60;
    } else if (Math.abs(frameDt - 1 / 120) < 0.0014) {
      frameDt = 1 / 120;
    }
    lastTs = now;

    if (!state.paused && !qualityManuallySet && rawDt < 0.25) {
      govFrames++;
      govTimeAccum += rawDt;
      if (govFrames >= 45) {
        const avgMs = (govTimeAccum / govFrames) * 1000;
        govFrames = 0;
        govTimeAccum = 0;
        if (avgMs > 19.5 && settings.quality !== 'balanced') {
          const nextTier: QualityTier = settings.quality === 'ultra' ? 'high' : 'balanced';
          settings.quality = nextTier;
          settings.gtao = false;
          diorama.setQuality?.(nextTier);
          composer.setQuality?.(nextTier);
          composer.setEffectToggles?.({
            gtao: false,
            dof: settings.dof,
            bloom: settings.bloom,
          });
          hud.syncSettingsUi(settings);
        }
      }
    }

    if (!state.paused) {
      accumulator += frameDt;
      while (accumulator >= FIXED_DT) {
        tick(FIXED_DT);
        accumulator -= FIXED_DT;
      }
      const alpha = clamp(accumulator / FIXED_DT, 0, 1);
      if (state.phase === 'playing' && state.hitstopTimer <= 0) {
        player.applyRenderAlpha(alpha);
        entities.applyRenderAlpha(alpha);
      }
      // Interpolate camera at full display refresh rate (120 Hz ProMotion) to eliminate 60 Hz scrolling stutter
      camera.position.lerpVectors(prevCamPos, currCamPos, alpha);
      _interpCamTarget.lerpVectors(prevCamTarget, currCamTarget, alpha);
      camera.lookAt(_interpCamTarget);
      diorama.updateShadowFocus(_interpCamTarget.x, 2.0);
      composer.setFocusDistance(camera.position.distanceTo(_interpCamTarget));
    }

    composer.render();
    rafId = requestAnimationFrame(frame);
  }

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    canvas.removeEventListener('pointerdown', onCanvasPointerDown);
    hud.dispose();
    audio.dispose();
    inputCtrl.dispose();
    entities.dispose();
    player.dispose();
    particles.dispose();
    composer.dispose();
    diorama.dispose();
    physics.dispose();
    disposeSharedDracoLoader();
  };

  const onPageHide = (event: PageTransitionEvent): void => {
    // Preserve BFCache snapshots when the page is merely frozen for back/forward navigation.
    if (event.persisted) return;
    cleanup();
  };

  window.addEventListener('pagehide', onPageHide);

  rafId = requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error('[Super Mango Whimsy] Fatal boot error:', err);
  window.__SANDBOX_ERROR__ = String(err?.stack || err);
  showFatalBootError(err);
});
