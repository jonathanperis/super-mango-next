import * as THREE from 'three';
import { CREATORS_PLAYGROUND } from './level/creatorsPlayground';
import { TILE_SIZE, GAME_W, GAME_H, FLOOR_Y, worldWidthPx } from './level/coordinates';
import type { GameSettings, LightingPreset, QualityTier, StageRecord } from './level/types';
import { createSharedGltfLoader } from './core/assetLoader';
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
  PLAYER_FRAME_W,
  PLAYER_FRAME_H,
  PLAYER_FLOOR_SINK,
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
const CAM_LOOKAHEAD_VX_FACTOR = 0.20;
const CAM_LOOKAHEAD_MAX = 50.0;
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

const SETTINGS_KEY = 'smn_settings_v2';
const RECORD_KEY = 'smn_record_creators_playground_v2';
const GHOST_SAMPLE_DT = 1 / 15;
const MAX_GHOST_SAMPLES = 1800;

const VALID_PRESETS: ReadonlySet<string> = new Set([
  'sunny',
  'golden_hour',
  'alpenglow_sunset',
  'misty_dawn',
]);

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

function createGhostMangoMesh(scene: THREE.Scene) {
  const group = new THREE.Group();
  group.name = 'GhostMangoPB';
  group.userData.excludeFromAO = true;
  group.visible = false;

  const mat = new THREE.MeshBasicMaterial({
    color: 0xffe870,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), mat);
  body.position.y = 0.34;
  body.userData.excludeFromAO = true;
  group.add(body);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.14, 6), mat);
  stem.position.set(0.02, 0.62, 0);
  stem.rotation.z = -0.22;
  stem.userData.excludeFromAO = true;
  group.add(stem);

  scene.add(group);
  return {
    group,
    dispose(): void {
      body.geometry.dispose();
      stem.geometry.dispose();
      mat.dispose();
      group.parent?.remove(group);
    },
  };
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

  const settings: GameSettings = shotMode
    ? {
        quality: 'ultra',
        lightingPreset: shotMode === 'mood_golden' ? 'golden_hour' : 'sunny',
        gtao: true,
        dof: true,
        bloom: true,
        ghost: false,
        timer: false,
        reducedShake: false,
      }
    : {
        quality: savedSettings.quality || 'high',
        lightingPreset: savedPreset,
        gtao: savedSettings.gtao === true,
        dof: savedSettings.dof !== false,
        bloom: savedSettings.bloom !== false,
        ghost: savedSettings.ghost !== false,
        timer: Boolean(savedSettings.timer),
        reducedShake: Boolean(savedSettings.reducedShake),
      };
  let qualityManuallySet = !shotMode && Boolean(savedSettings.quality);
  let pbRecord: StageRecord = shotMode
    ? {}
    : loadJsonStorage<StageRecord>(RECORD_KEY, {});

  // 3. Initialize Pixar/Nintendo Diorama Renderer, PMREM, Sky, Lights & Composer
  setSplashProgress(32, 'Initializing 3D diorama studio…');
  const diorama = createDioramaScene(canvas, {
    isShotMode: Boolean(shotMode),
    quality: settings.quality,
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

  // 5. Audio (non-blocking raw ArrayBuffer prefetch during splash — 0 AudioContext autoplay warnings!),
  // Input Controller, Instanced Particles, Ghost Racer, Entities, Player & Glass HUD
  const audio = new AudioManager({ muted: Boolean(shotMode) });
  if (!shotMode) {
    (audio as { preloadRaw?: () => void }).preloadRaw?.();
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
  const ghost = createGhostMangoMesh(scene);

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
    photoMode: false,
    hudHiddenInPhoto: false,
    musicStarted: false,
    musicIntensity: 0.35,
    wonderActive: false,
    wonderSeedCollected: false,
    wonderCoinsCollected: 0,
    wonderCoinsTotal: (level.wonder_coins || []).length,
  };

  const photoCam = {
    targetX: 29.65,
    targetY: 2.70,
    yawDeg: CONCEPT_CAM_YAW_DEG,
    pitchDeg: 11.5,
    dist: 11.8,
    dragging: false,
    panning: false,
    lastX: 0,
    lastY: 0,
  };

  let runGhostTrace: Array<{ t: number; x: number; y: number }> = [];
  let ghostRecAccum = 0;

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
    (hud as any).setWonderProgress?.(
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
    } else if (key === 'ghost') {
      if (!settings.ghost) ghost.group.visible = false;
    }
    saveJsonStorage(SETTINGS_KEY, settings);
  }

  function setPaused(wantPaused?: boolean, tab: 'pause' | 'settings' = 'pause'): void {
    if (shotMode) return;
    const next = typeof wantPaused === 'boolean' ? wantPaused : !state.paused;
    if (state.paused === next && (!next || hud.isDrawerOpen())) return;
    state.paused = next;
    if (state.paused) {
      inputCtrl.clearKeys();
      hud.clearTouchInput();
      audio.setSawProximity?.(0, 0);
      audio.playPauseOpen?.();
      hud.syncSettingsUi(settings, audio.getVolumes?.());
      hud.updatePersonalBest(pbRecord, level.par_time || 28);
      hud.openDrawer(tab);
    } else {
      hud.closeDrawer();
    }
  }

  function togglePhotoMode(): void {
    state.photoMode = !state.photoMode;
    state.hudHiddenInPhoto = false;
    if (state.photoMode) {
      photoCam.targetX = camTarget.x;
      photoCam.targetY = camTarget.y;
      photoCam.yawDeg = THREE.MathUtils.radToDeg(camYawRad);
      photoCam.pitchDeg = 12.0;
      photoCam.dist = 11.8 * mobileDistScale;
      hud.dismissWelcome();
      hud.setPhotoModeBadge(true);
      entities.setCullingEnabled(false);
      hud.showToast('Photo Mode · Drag Orbit · Scroll Zoom · F2 Snap', 1900);
    } else {
      hud.setPhotoModeBadge(false);
      hud.setHudVisible(true);
      entities.setCullingEnabled(true);
      hud.showToast('Follow Camera', 1200);
    }
  }

  function capturePhotoSnapshot(): void {
    try {
      composer.render();
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `super-mango-creators-playground-${Date.now()}.png`;
      a.click();
      hud.showToast('Photo Saved!', 1400);
    } catch {
      hud.showToast('Snapshot Unavailable', 1400);
    }
  }

  function loseLife(): void {
    state.lives = Math.max(0, state.lives - 1);
    hud.pulseHurt();
    inputCtrl.triggerRumble(160, 0.5, 0.85);
    if (state.lives <= 0) {
      state.hearts = 0;
      state.phase = 'gameover';
      audio.setSawProximity?.(0, 0);
      audio.playGameOver?.();
      syncHud();
      hud.showGameOver({
        score: state.score,
        coinsCollected: entities.getCollectedCoinsCount(),
        totalCoins: entities.getTotalCoins(),
      });
      return;
    }
    state.hearts = state.maxHearts;
    state.wonderActive = false;
    (diorama as any).setWonderMode?.(false, 0);
    (audio as any).setWonderTempo?.(false);
    syncHud();
    entities.resetToCheckpoint();
    const cp = entities.getActiveCheckpointSpawn();
    player.resetToSpawn(cp);
    particles.clearDynamic();
    snapCameraToPlayer();
    hud.showToast(cp ? `Checkpoint Respawn · ×${state.lives}` : `Lives left: ×${state.lives}`, 1500);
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
    state.photoMode = false;
    state.hudHiddenInPhoto = false;
    state.wonderActive = false;
    state.wonderSeedCollected = false;
    state.wonderCoinsCollected = 0;
    (diorama as any).setWonderMode?.(false, 0);
    (audio as any).setWonderTempo?.(false);
    runGhostTrace = [];
    ghostRecAccum = 0;
    camFx.dipY = 0;
    camFx.dipVel = 0;
    camFx.punchZ = 0;
    camFx.shake = 0;
    audio.setSawProximity?.(0, 0);
    audio.setMusicIntensity?.(0.35);
    hud.closeDrawer();
    hud.setPhotoModeBadge(false);
    hud.setHudVisible(true);
    hud.hideModal();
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
    onTogglePhotoMode: () => togglePhotoMode(),
    onSettingsChange: (key, val) => applySettings(key, val),
    onVolumeChange: (channel, v) => {
      if (channel === 'master') audio.setMasterVolume?.(v);
      else if (channel === 'music') audio.setMusicVolume?.(v);
      else if (channel === 'sfx') audio.setSfxVolume?.(v);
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
          hud.showToast('1-UP! Extra Life!', 1600);
        }
        syncHud();
        hud.popScore();
      },
      onEnemyStomped(combo: number, points: number) {
        state.score += points;
        state.hitstopTimer = 0.045;
        camFx.punchZ += 0.22;
        camFx.dipVel -= 0.42;
        if (combo >= 2) {
          (diorama as any).triggerSparkleRush?.(Math.min(1.0, 0.45 + combo * 0.15));
        }
        inputCtrl.triggerRumble(65, 0.35, 0.55);
        if (combo >= 4) {
          state.lives += 1;
          audio.playExtraLife?.();
          hud.popHearts();
          hud.showToast('COMBO 1-UP!', 1500);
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
        (diorama as any).triggerSparkleRush?.(0.65);
        inputCtrl.triggerRumble(90, 0.4, 0.3);
        hud.showToast('Checkpoint Reached!', 1500);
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
        (diorama as any).triggerSparkleRush?.(0.55);
        inputCtrl.triggerRumble(80, 0.35, 0.55);
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
        }
        syncHud();
        hud.popScore();
        hud.showToast(`Whimsy Coin ${collected}/${total}!`, 1600);
      },
      onWonderBudTriggered(reward: 'coins' | 'bounce' | 'sparkle') {
        if (reward === 'coins') {
          state.score += 500;
        } else if (reward === 'sparkle') {
          state.score += 300;
        } else if (reward === 'bounce') {
          camFx.punchZ += 0.34;
          camFx.dipVel += 0.52;
        }
        (diorama as any).triggerSparkleRush?.(0.45);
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
        camFx.fovPunch = Math.min(1.6, camFx.fovPunch + 1.0);
        camFx.fovDirty = true;
        (diorama as any).setWonderMode?.(true, 1);
        (diorama as any).triggerSparkleRush?.(0.85);
        (audio as any).setWonderTempo?.(true);
        inputCtrl.triggerRumble(140, 0.45, 0.72);
        syncHud();
        hud.showToast('✨ WHIMSY BLOOM! Ride the Wave!', 2200);
      },
      onWonderSeedCollected() {
        state.wonderActive = false;
        state.wonderSeedCollected = true;
        state.score += 1000;
        (diorama as any).setWonderMode?.(false, 0);
        (diorama as any).triggerSparkleRush?.(1.0);
        (audio as any).setWonderTempo?.(false);
        inputCtrl.triggerRumble(160, 0.45, 0.7);
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
        }
        syncHud();
        hud.popScore();
        hud.showToast('✨ WHIMSY SEED! +1000', 2200);
      },
      onLastStarCollected() {
        if (shotMode === 'anim_frame') return;
        state.phase = 'clear';
        state.clearTime = 0;
        state.hitstopTimer = 0.06;
        (diorama as any).triggerSparkleRush?.(1.0);
        audio.setSawProximity?.(0, 0);
        audio.setMusicIntensity?.(1.0);
        player.startVictoryCelebration();
        inputCtrl.triggerRumble(180, 0.45, 0.65);

        const coinsCollected = entities.getCollectedCoinsCount();
        const totalCoins = entities.getTotalCoins();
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
          ghost:
            isNewPb && runGhostTrace.length > 4
              ? runGhostTrace.slice(0, MAX_GHOST_SAMPLES)
              : pbRecord.ghost || null,
        };
        saveJsonStorage(RECORD_KEY, pbRecord);
        hud.updatePersonalBest(pbRecord, parTime);

        syncHud();
        hud.showStageClear({
          score: state.score,
          coinsCollected,
          totalCoins,
          timeSec: state.elapsedPlaySec,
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
        state.hitstopTimer = 0.045;
        camFx.dipVel -= 1.15;
        camFx.fovPunch = Math.min(1.6, camFx.fovPunch + 1.2);
        camFx.fovDirty = true;
        camFx.shake = settings.reducedShake ? 0.05 : 0.18;
        inputCtrl.triggerRumble(95, 0.4, 0.75);
      },
      onBounce(padIndex: number, tier: string) {
        entities.triggerBouncepad(padIndex);
        camFx.punchZ += tier === 'high' ? 0.52 : tier === 'medium' ? 0.36 : 0.24;
        if (tier === 'high') {
          camFx.fovPunch = Math.min(1.6, camFx.fovPunch + 1.2);
          camFx.fovDirty = true;
        } else if (tier === 'medium') {
          camFx.fovPunch = Math.min(1.2, camFx.fovPunch + 0.6);
          camFx.fovDirty = true;
        }
        camFx.dipVel += 0.58;
        inputCtrl.triggerRumble(75, 0.3, 0.55);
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
  let camVertAnchorY = 1.35;
  let camYawRad = THREE.MathUtils.degToRad(LIVE_CAM_YAW_DEG);

  function computeFollowTargetPx(dt = 0): number {
    const pcx = player.getCenterX();
    const rawLookahead = clamp(player.vx * CAM_LOOKAHEAD_VX_FACTOR, -CAM_LOOKAHEAD_MAX, CAM_LOOKAHEAD_MAX);
    if (dt > 0) {
      const lookAlpha = 1 - Math.exp(-5.0 * dt);
      camLookaheadPx += (rawLookahead - camLookaheadPx) * lookAlpha;
    } else {
      camLookaheadPx = rawLookahead;
    }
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
    camVertAnchorY = 1.35;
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
    (particles as any).emitWonderPetalBurst?.(4.35, -12, ACTOR_Z, 4);
    (particles as any).emitWaterfallMist?.(4.35, -12, ACTOR_Z, 1.0, 2);
    particles.update(FIXED_DT, 4.35);
    try {
      await renderer.compileAsync?.(scene, camera);
    } catch {
      // safe fallback
    }
    scene.updateMatrixWorld(true);
    // Warm up Whimsy Bloom & normal daylight shader/bloom paths silently behind splash (zero mid-game stutter!)
    (diorama as any).setWonderMode?.(true, 1);
    composer.render();
    (diorama as any).setWonderMode?.(false, 0);
    composer.render();
    particles.clearDynamic();
    entities.setCullingEnabled(true);
    setSplashProgress(100, 'Ready!');
    hideSplash(false);
  }

  // 7. Shortcuts, Pause, Gamepad Start Edge & Free Photo Mode Controls
  function ensureLiveMusicStarted(): void {
    if (!shotMode && !state.musicStarted) {
      state.musicStarted = true;
      audio.startMusic?.();
    }
  }

  let gpStartPrev = false;
  function pollGamepadPauseEdge(): void {
    try {
      const pads = navigator.getGamepads?.();
      if (!pads) return;
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp) continue;
        const startPressed = Boolean(gp.buttons?.[9]?.pressed);
        if (startPressed && !gpStartPrev) setPaused();
        gpStartPrev = startPressed;
        break;
      }
    } catch {
      // ignore
    }
  }

  window.addEventListener('keydown', (e) => {
    ensureLiveMusicStarted();
    if (e.code === 'Escape' || (e.code === 'KeyP' && !e.repeat)) {
      if (state.photoMode) togglePhotoMode();
      else setPaused();
      return;
    }

    if (state.paused) return;
    if (
      [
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
      ].includes(e.code)
    ) {
      hud.dismissWelcome();
    }
    if (e.repeat) return;

    if (e.code === 'KeyR') {
      restartGame(false);
    } else if (e.code === 'Enter' && state.phase !== 'playing') {
      restartGame(false);
    } else if (e.code === 'KeyM') {
      const muted = audio.toggleMute();
      hud.showToast(muted ? 'Audio Muted' : 'Audio On', 1200);
    } else if (e.code === 'KeyC') {
      togglePhotoMode();
    } else if (e.code === 'KeyH' && state.photoMode) {
      state.hudHiddenInPhoto = !state.hudHiddenInPhoto;
      hud.setHudVisible(!state.hudHiddenInPhoto);
      hud.setPhotoModeBadge(!state.hudHiddenInPhoto);
    } else if (e.code === 'F2') {
      e.preventDefault();
      capturePhotoSnapshot();
    } else if (e.code === 'KeyT') {
      applySettings('timer', !settings.timer);
      hud.syncSettingsUi(settings);
      hud.showToast(settings.timer ? 'Speedrun Timer On' : 'Speedrun Timer Off', 1200);
    }
  });

  window.addEventListener('blur', () => {
    inputCtrl.clearKeys();
    hud.clearTouchInput();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !shotMode && state.phase === 'playing' && !state.paused) {
      setPaused(true, 'pause');
    }
  });

  // Free Photo Mode Pointer Drag (Orbit/Pan) + Wheel Zoom
  canvas.addEventListener('pointerdown', (e) => {
    ensureLiveMusicStarted();
    hud.dismissWelcome();
    if (!state.photoMode) return;
    photoCam.dragging = true;
    photoCam.panning = e.button === 2 || e.shiftKey;
    photoCam.lastX = e.clientX;
    photoCam.lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.photoMode || !photoCam.dragging) return;
    const dx = e.clientX - photoCam.lastX;
    const dy = e.clientY - photoCam.lastY;
    photoCam.lastX = e.clientX;
    photoCam.lastY = e.clientY;
    if (photoCam.panning) {
      const maxX = worldWPx / TILE_SIZE - 3.5;
      photoCam.targetX = clamp(photoCam.targetX - dx * 0.018, 3.5, Math.max(4.5, maxX));
      photoCam.targetY = clamp(photoCam.targetY + dy * 0.014, 1.4, 5.2);
    } else {
      photoCam.yawDeg = clamp(photoCam.yawDeg - dx * 0.25, -44, 44);
      photoCam.pitchDeg = clamp(photoCam.pitchDeg + dy * 0.18, 3, 32);
    }
  });
  const endPhotoDrag = () => {
    photoCam.dragging = false;
    photoCam.panning = false;
  };
  canvas.addEventListener('pointerup', endPhotoDrag);
  canvas.addEventListener('pointercancel', endPhotoDrag);
  canvas.addEventListener('contextmenu', (e) => {
    if (state.photoMode) e.preventDefault();
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!state.photoMode) return;
      e.preventDefault();
      photoCam.dist = clamp(photoCam.dist + e.deltaY * 0.012, 6.5, 19.5);
    },
    { passive: false }
  );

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
    getStats: () => ({
      stageId: level.id,
      quality: settings.quality,
      lightingPreset: settings.lightingPreset,
      phase: state.phase,
      paused: state.paused,
      score: state.score,
      hearts: state.hearts,
      lives: state.lives,
      renderInfo: renderer.info?.render || null,
      memoryInfo: renderer.info?.memory || null,
    }),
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
      player.setHeroPose({
        wx: 458,
        wy: FLOOR_Y - 48 + 16,
        facingLeft: false,
        animName: 'Run',
        animFraction: 0.22,
        yawDeg: -50,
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
      (diorama as any).setWonderMode?.(true, 1);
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
    } else if (shotMode === 'photo_angle') {
      // Deterministic dramatic 3D Photo Mode angle (yaw 32°, pitch 22°) framing Act 4 Viaduct Finale
      hud.setHudVisible(false);
      for (let t = 0; t < 24; t++) {
        elapsedQa += FIXED_DT;
        physics.step(FIXED_DT);
        entities.step(FIXED_DT, player, state.hearts, 2000);
      }
      entities.stageBridgeActionShot();
      player.setHeroPose({
        wx: 1656,
        wy: 118,
        facingLeft: false,
        animName: 'Jump',
        animFraction: 0.25,
        yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
        rollRad: -0.075,
        z: PILLAR_TOP_Z,
        entities,
      });

      const tx = 35.6;
      const ty = 2.55;
      const yaw = THREE.MathUtils.degToRad(32);
      const pitch = THREE.MathUtils.degToRad(22);
      const dist = 14.5;
      const horiz = Math.cos(pitch) * dist;
      camTarget.set(tx, ty, 0);
      camPos.set(tx + Math.sin(yaw) * horiz, ty + Math.sin(pitch) * dist, Math.cos(yaw) * horiz);
      camera.position.copy(camPos);
      camera.lookAt(camTarget);
      diorama.updateShadowFocus(tx, 2.0);
      composer.setFocusDistance(camPos.distanceTo(camTarget));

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
  let accumulator = 0;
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

  function updateGhostPlayback(): void {
    const trace = pbRecord.ghost;
    if (!settings.ghost || state.phase !== 'playing' || !Array.isArray(trace) || trace.length < 2) {
      ghost.group.visible = false;
      return;
    }
    const sampleFloat = state.elapsedPlaySec / GHOST_SAMPLE_DT;
    const i0 = Math.floor(sampleFloat);
    if (i0 >= trace.length - 1) {
      ghost.group.visible = false;
      return;
    }
    const frac = sampleFloat - i0;
    const a = trace[i0] as { x: number; y: number } | number[];
    const b = trace[i0 + 1] as { x: number; y: number } | number[];
    const ax = Array.isArray(a) ? a[0] : a.x;
    const ay = Array.isArray(a) ? a[1] : a.y;
    const bx = Array.isArray(b) ? b[0] : b.x;
    const by = Array.isArray(b) ? b[1] : b.y;
    const gwx = ax + (bx - ax) * frac;
    const gwy = ay + (by - ay) * frac;
    ghost.group.position.set(
      (gwx + PLAYER_FRAME_W * 0.5) / TILE_SIZE,
      (GAME_H - (gwy + PLAYER_FRAME_H - PLAYER_FLOOR_SINK)) / TILE_SIZE,
      ACTOR_Z - 0.14
    );
    ghost.group.visible = true;
  }

  function tick(dt: number): void {
    elapsed += dt;
    pollGamepadPauseEdge();
    if (state.paused) return;

    const inHitstop = state.hitstopTimer > 0;
    if (inHitstop) {
      state.hitstopTimer = Math.max(0, state.hitstopTimer - dt);
    }

    if (!inHitstop) {
      if (state.phase === 'playing') {
        state.elapsedPlaySec += dt;
        hud.updateTimer(state.elapsedPlaySec);

        const inp = state.photoMode
          ? { left: false, right: false, up: false, down: false, jump: false, run: false }
          : inputCtrl.readInput(hud.getTouchInput());
        if (inp.left || inp.right || inp.up || inp.down || inp.jump) {
          ensureLiveMusicStarted();
          hud.dismissWelcome();
        }
        player.step(dt, inp, entities, camTarget.x);
        physics.step(dt);
        const camRevealX = camPx + GAME_W + 48;
        entities.step(dt, player, state.hearts, camRevealX, camTarget.x);

        ghostRecAccum += dt;
        if (ghostRecAccum >= GHOST_SAMPLE_DT && runGhostTrace.length < MAX_GHOST_SAMPLES) {
          ghostRecAccum -= GHOST_SAMPLE_DT;
          runGhostTrace.push({
            t: Math.round(state.elapsedPlaySec * 100) / 100,
            x: Math.round(player.wx * 10) / 10,
            y: Math.round(player.wy * 10) / 10,
          });
        }
        updateGhostPlayback();

        const progress = clamp(player.getCenterX() / Math.max(1, worldWPx), 0, 1);
        const speedEnergy = clamp(Math.abs(player.vx) / 250, 0, 1);
        const dangerBoost = state.hearts === 1 ? 0.32 : 0;
        const targetInt = clamp(0.28 + progress * 0.45 + speedEnergy * 0.22 + dangerBoost, 0.25, 1.0);
        state.musicIntensity += (targetInt - state.musicIntensity) * Math.min(1, dt * 2.0);
        audio.setMusicIntensity?.(state.musicIntensity);
      } else if (state.phase === 'clear') {
        state.clearTime += dt;
        player.stepVictory(dt, entities);
        entities.advanceVisualsOnly(dt);
        ghost.group.visible = false;
      } else {
        entities.advanceVisualsOnly(dt);
        if (player.mixer) player.mixer.update(dt);
        ghost.group.visible = false;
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
    } else if (state.photoMode) {
      const alpha = 1 - Math.exp(-8.0 * dt);
      camTarget.x += (photoCam.targetX - camTarget.x) * alpha;
      camTarget.y += (photoCam.targetY - camTarget.y) * alpha;
      const yaw = THREE.MathUtils.degToRad(photoCam.yawDeg);
      const pitch = THREE.MathUtils.degToRad(photoCam.pitchDeg);
      const horiz = Math.cos(pitch) * photoCam.dist;
      const desiredPosX = camTarget.x + Math.sin(yaw) * horiz;
      const desiredPosY = camTarget.y + Math.sin(pitch) * photoCam.dist;
      const desiredPosZ = Math.cos(yaw) * horiz;
      camPos.x += (desiredPosX - camPos.x) * alpha;
      camPos.y += (desiredPosY - camPos.y) * alpha;
      camPos.z += (desiredPosZ - camPos.z) * alpha;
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
      // Gentle vertical deadzone around anchor so small hops stay steady while climbing/bouncing tracks smoothly
      const vertDeadzone = player.onVine ? 0.12 : 0.30;
      const dyAnchor = playerY3 - camVertAnchorY;
      if (Math.abs(dyAnchor) > vertDeadzone) {
        const pullTarget = playerY3 - Math.sign(dyAnchor) * vertDeadzone;
        const anchorRate = player.onVine ? 5.2 : player.onGround ? 5.8 : 2.6;
        camVertAnchorY += (pullTarget - camVertAnchorY) * (1 - Math.exp(-anchorRate * dt));
      } else if (player.onGround && Math.abs(playerY3 - 1.35) < 0.35) {
        camVertAnchorY += (1.35 - camVertAnchorY) * (1 - Math.exp(-2.8 * dt));
      }

      const climbWeight = player.onVine ? 0.24 : 0.16;
      const desiredTargetY =
        BASE_TARGET_Y +
        clamp((camVertAnchorY - 1.35) * climbWeight, -0.10, 0.72) +
        Math.sin(elapsed * 1.1) * 0.012;

      const alphaY = 1 - Math.exp(-4.6 * dt);
      camTarget.x = targetX3 + shakeX;
      camTarget.y += (desiredTargetY - camTarget.y) * alphaY;

      const liveYaw = THREE.MathUtils.degToRad(
        LIVE_CAM_YAW_DEG + clamp(player.vx / 250, -1, 1) * LIVE_CAM_YAW_VX_DEG
      );
      camYawRad += (liveYaw - camYawRad) * (1 - Math.exp(-3.0 * dt));

      // Nintendo kinetic camera framing: +0.55u sprint/high-climb pull-back & -0.45u Goal Star zoom-in
      const sprintPull = clamp((Math.abs(player.vx) - 165) / 85, 0, 1);
      const highClimbPull = player.onVine ? clamp((playerY3 - 2.2) / 2.4, 0, 1) : 0;
      let desiredKineticZ = Math.max(sprintPull, highClimbPull) * 0.55;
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
    (world as any).updateFoliagePlayer?.(feet.x, feet.y, feet.z, speedNorm, dampedPlayerVx, dampedPlayerVy);
    world.updateFoliage?.(elapsed) ?? updateWorldFoliage(world, elapsed);
    world.updateSetpieces?.(elapsed);
    updateWorldClouds(world.clouds, dt, elapsed);
    updateWaterTime(world.waterMeshes, elapsed);

    // Continuous rising waterfall plunge mist at visible waterfall lips/bases (0 allocs, 0 extra draw calls!)
    waterfallMistTimer -= dt;
    if (waterfallMistTimer <= 0) {
      waterfallMistTimer = 0.18;
      const anchors = (world as any).waterGapAnchors;
      if (anchors && anchors.length > 0) {
        for (let i = 0; i < anchors.length; i++) {
          const a = anchors[i];
          if (Math.abs(a.x - camTarget.x) <= 13.5) {
            (particles as any).emitWaterfallMist?.(a.x, a.y + 0.06, a.z + 0.34, a.width, 2);
          }
        }
      }
    }

    particles.update(dt, camTarget.x);
  }

  function frame(now: number): void {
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
    requestAnimationFrame(frame);
  }

  window.addEventListener('pagehide', () => {
    physics.dispose();
  });

  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error('[Super Mango Next] Fatal boot error:', err);
  window.__SANDBOX_ERROR__ = String(err?.stack || err);
  hideSplash(true);
});
