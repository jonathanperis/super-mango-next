import * as THREE from 'three';
import { CREATORS_PLAYGROUND } from './level/creatorsPlayground';
import {
  WORLD_1_META,
  WORLD_1_PHASES,
  getNextWorld1Phase,
  getWorld1Phase,
} from './level/world1';
import { TILE_SIZE, GAME_W, worldWidthPx } from './level/coordinates';
import type {
  GameSettings,
  LevelData,
  LightingPreset,
  LightingSelection,
  QualityTier,
  StageRecord,
} from './level/types';
import { createSharedGltfLoader, disposeSharedDracoLoader } from './core/assetLoader';
import { assetUrl } from './core/assetBase';
import { loadJsonStorage, saveJsonStorage } from './core/storage';
import {
  buildCreatorContinueUrl,
  buildEditorShareUrl,
  decodeLevelShareCode,
  encodeLevelShareCodeSync,
  normalizeLevelData,
} from './level/codec';
import {
  extractEditKeyFromUrl,
  getCreatorKeyForSeal,
  stripEditKeyFromWindowUrl,
  verifyCreatorOwnership,
} from './level/creatorAuth';
import {
  type CoursePack,
  buildPackCreatorContinueUrl,
  buildPackEditorUrl,
  decodePackShareCode,
  encodePackShareCodeSync,
  normalizeCoursePack,
} from './level/packCodec';
import { InputController } from './core/input';
import {
  DEFAULT_CONTROL_BINDINGS,
  cloneControlBindings,
  loadControlBindings,
  saveControlBindings,
} from './core/inputBindings';
import { CameraRig } from './core/cameraRig';
import { PhysicsWorld } from './physics/physicsWorld';
import { validateAndResolveWorldVolumes } from './physics/validator';
import { AudioManager, isNonActivatingKeyEvent } from './audio/audioManager';
import { createDioramaScene } from './render/dioramaScene';
import { createDioramaComposer } from './render/postProcess';
import { buildSandboxWorld, updateWorldClouds, updateWorldFoliage } from './render/worldBuilder';
import { updateWaterTime } from './render/waterShader';
import { ParticleSystem } from './gameplay/particles';
import { MangoPlayer, ACTOR_Z } from './gameplay/player';
import { SandboxEntities } from './gameplay/entities/index';
import { HudUI, type DrawerTabId, type StageClearPayload, type StageRank } from './ui/hud';

declare global {
  interface Window {
    __SANDBOX_READY__?: boolean;
    __SANDBOX_ERROR__?: string;
    __SANDBOX_INFO__?: Record<string, unknown>;
    __SANDBOX_API__?: {
      setPaused: (v?: boolean, tab?: DrawerTabId) => void;
      openDrawer: (tab?: DrawerTabId) => void;
      openControls: () => void;
      closeDrawer: () => void;
      setLightingPreset: (preset: LightingSelection) => void;
      setQuality: (q: QualityTier) => void;
      loadStage: (stageKey: string) => Promise<void>;
      openStudioUrl?: () => string;
      getWorld1Phases: () => Array<{
        id: string;
        phaseCode: string;
        name: string;
        difficulty: number;
        screenCount: number;
        parTime: number;
        cleared: boolean;
      }>;
      setProbePose: (wxPx: number, wyPx?: number, wonderActive?: boolean) => void;
      getStats: () => Record<string, unknown>;
    };
  }
}

const FIXED_DT = 1 / 60;
const MAX_HEARTS = 3;

const SETTINGS_KEY = 'smw_settings_v2';
const RECORD_KEY = 'smw_record_sunpetal_meadow_v2';
const WORLD1_RECORDS_KEY = 'smw_world1_records_v1';
const CUSTOM_RECORDS_KEY = 'smw_custom_records_v1';
const RANK_ORDER: Record<StageRank, number> = { C: 1, B: 2, A: 3, S: 4 };

const VALID_PRESETS: ReadonlySet<string> = new Set([
  'sunny',
  'misty_dawn',
  'golden_hour',
  'twilight_dusk',
  'alpenglow_sunset',
]);

const VALID_QUALITIES: ReadonlySet<string> = new Set([
  'ultra',
  'high',
  'balanced',
]);

type TouchControlMode = 'auto' | 'always' | 'off';
type ExtendedGameSettings = GameSettings & { touchMode?: TouchControlMode };
type DeferredAudioManagerOptions = NonNullable<ConstructorParameters<typeof AudioManager>[0]> & {
  deferPreload?: boolean;
};

const VALID_TOUCH_MODES: ReadonlySet<string> = new Set([
  'auto',
  'always',
  'off',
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
  setWonderOrigin?: (x: number, y: number) => void;
  triggerAccentGlow?: (
    x: number,
    y: number,
    z: number,
    colorHex?: number,
    radius?: number,
    duration?: number,
  ) => void;
}

interface WorldExtrasHandle {
  waterGapAnchors?: readonly WaterGapAnchor[];
  setViewportAspect?: (aspect: number) => void;
  triggerFoliageImpulse?: (x3: number, y3: number, z3?: number, strength?: number) => void;
  updateFoliagePlayer?: (
    px: number,
    py: number,
    pz: number,
    speedNorm: number,
    vxNorm?: number,
    vyNorm?: number,
  ) => void;
}

type HapticKind =
  | 'tap'
  | 'jump'
  | 'land'
  | 'coin'
  | 'whimsy'
  | 'hurt'
  | 'wall_jump'
  | 'water_skim'
  | 'secret';

interface HudTrackCHandle {
  setCheckpointActive?: (active: boolean) => void;
  setTouchMode?: (mode: TouchControlMode) => void;
  triggerHaptic?: (kind: HapticKind) => void;
  updateProgress?: (
    normX: number,
    flags?: { checkpoint?: boolean; whimsy?: boolean; goal?: boolean },
  ) => void;
}

interface ParticlesFxHandle {
  emitWonderPetalBurst?: (x: number, y: number, z: number, count?: number) => void;
  emitWaterfallMist?: (x: number, y: number, z: number, width?: number, count?: number) => void;
  prewarmWaterfallMist?: (anchors: readonly WaterGapAnchor[]) => void;
  handleContextRestored?: () => void;
}

interface GroundPoundImpact {
  x?: number;
  y?: number;
  z?: number;
  cx?: number;
  cy?: number;
  shockRadiusPx?: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function extractRawQueryParam(
  params: URLSearchParams,
  hashStr: string,
  key: 'level' | 'pack',
): string | null {
  if (params.has(key)) {
    return params.get(key) ?? '';
  }
  const trimmedHash = (hashStr || '').replace(/^#\??/, '').trim();
  if (!trimmedHash) return null;
  const re = key === 'pack' ? /^(?:pack=|.*&pack=)/i : /^(?:level=|.*&level=)/i;
  if (re.test(trimmedHash)) {
    const hashParams = new URLSearchParams(trimmedHash);
    if (hashParams.has(key)) {
      return hashParams.get(key) ?? '';
    }
  }
  return null;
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
  const stageParam = params.get('stage');
  const lightingParam = (params.get('lighting') || '').trim().toLowerCase();
  const wantWebGpu = (params.get('renderer') || '').trim().toLowerCase() === 'webgpu';

  let isCustomStage = false;
  let isCustomPack = false;
  let customPack: CoursePack | null = null;
  let packStages: LevelData[] = [];
  let packIndex = 0;
  let customBootStatus: 'ok' | 'invalid' | 'pack_ok' | 'pack_invalid' | null = null;
  let sessionUnlockedSeal: string | null = null;
  let sessionUnlockedKey: string | null = null;
  let level: LevelData;

  const bootEditKey = extractEditKeyFromUrl(window.location.href);
  const rawPackParam = extractRawQueryParam(params, window.location.hash, 'pack');
  const rawLevelParam =
    rawPackParam === null ? extractRawQueryParam(params, window.location.hash, 'level') : null;
  if (rawPackParam !== null) {
    if (!shotMode) setSplashProgress(10, 'Decoding course pack…');
    try {
      const decodedPack = await decodePackShareCode(rawPackParam);
      const normalizedPack = normalizeCoursePack(decodedPack);
      customPack = normalizedPack;
      packStages = normalizedPack.stages;
      packIndex = 0;
      isCustomPack = true;
      isCustomStage = true;
      level = packStages[0];
      customBootStatus = 'pack_ok';
      const packSeal = normalizedPack.creatorSeal || packStages[0]?.creatorSeal;
      const auth = verifyCreatorOwnership(packSeal, bootEditKey);
      if (auth.unlockedVia === 'key' && auth.editKey && packSeal) {
        sessionUnlockedSeal = packSeal.toLowerCase();
        sessionUnlockedKey = auth.editKey;
        stripEditKeyFromWindowUrl();
      }
    } catch (err) {
      console.warn('[Super Mango Whimsy] Invalid course pack link:', err);
      customPack = null;
      packStages = [];
      packIndex = 0;
      isCustomPack = false;
      isCustomStage = false;
      level = getWorld1Phase('1-1');
      customBootStatus = 'pack_invalid';
    }
  } else if (rawLevelParam !== null) {
    if (!shotMode) setSplashProgress(10, 'Decoding custom stage…');
    try {
      const decoded = await decodeLevelShareCode(rawLevelParam);
      level = normalizeLevelData(decoded);
      isCustomStage = true;
      customBootStatus = 'ok';
      const auth = verifyCreatorOwnership(level.creatorSeal, bootEditKey);
      if (auth.unlockedVia === 'key' && auth.editKey && level.creatorSeal) {
        sessionUnlockedSeal = level.creatorSeal.toLowerCase();
        sessionUnlockedKey = auth.editKey;
        stripEditKeyFromWindowUrl();
      }
    } catch (err) {
      console.warn('[Super Mango Whimsy] Invalid custom level link:', err);
      level = getWorld1Phase('1-1');
      isCustomStage = false;
      customBootStatus = 'invalid';
    }
  } else {
    level = stageParam
      ? getWorld1Phase(stageParam)
      : shotMode
        ? CREATORS_PLAYGROUND
        : getWorld1Phase('1-1');
  }

  if (shotMode) hideSplash(true);
  else setSplashProgress(14, 'Initializing 3D diorama studio…');

  // 1. Restore User Settings & Per-Phase World 1 Records (bypassed during deterministic ?shot= QA)
  const savedSettings = shotMode
    ? ({} as Partial<ExtendedGameSettings>)
    : loadJsonStorage<Partial<ExtendedGameSettings>>(SETTINGS_KEY, {});
  const hasExplicitLightingParam = VALID_PRESETS.has(lightingParam);
  const hasSavedLightingOverride = Boolean(
    savedSettings.lightingOverride === true &&
      savedSettings.lightingPreset &&
      VALID_PRESETS.has(savedSettings.lightingPreset),
  );
  let userChoseLighting = Boolean(
    hasExplicitLightingParam || (!shotMode && hasSavedLightingOverride),
  );
  const initialPreset: LightingPreset = hasExplicitLightingParam
    ? (lightingParam as LightingPreset)
    : shotMode
      ? shotMode === 'mood_golden'
        ? 'golden_hour'
        : stageParam && level.defaultLighting
          ? level.defaultLighting
          : 'sunny'
      : hasSavedLightingOverride
        ? (savedSettings.lightingPreset as LightingPreset)
        : (level.defaultLighting ?? 'sunny');
  const hasValidSavedQuality = Boolean(
    savedSettings.quality && VALID_QUALITIES.has(savedSettings.quality),
  );
  const savedQuality: QualityTier = hasValidSavedQuality
    ? (savedSettings.quality as QualityTier)
    : 'high';
  const savedTouchMode: TouchControlMode =
    savedSettings.touchMode && VALID_TOUCH_MODES.has(savedSettings.touchMode)
      ? (savedSettings.touchMode as TouchControlMode)
      : 'auto';

  const settings: ExtendedGameSettings = shotMode
    ? {
        quality: 'ultra',
        lightingPreset: initialPreset,
        lightingOverride: false,
        gtao: true,
        dof: true,
        bloom: true,
        timer: false,
        reducedShake: false,
        touchMode: 'auto',
      }
    : {
        quality: savedQuality,
        lightingPreset: initialPreset,
        lightingOverride: Boolean(userChoseLighting),
        gtao: savedSettings.gtao === true,
        dof: savedSettings.dof !== false,
        bloom: savedSettings.bloom !== false,
        timer: Boolean(savedSettings.timer),
        reducedShake: Boolean(savedSettings.reducedShake),
        touchMode: savedTouchMode,
      };
  let qualityManuallySet = !shotMode && hasValidSavedQuality;
  const world1Records: Record<string, StageRecord> = shotMode
    ? {}
    : { ...loadJsonStorage<Record<string, StageRecord>>(WORLD1_RECORDS_KEY, {}) };
  if (!shotMode && !world1Records[CREATORS_PLAYGROUND.id]) {
    const legacyPb = loadJsonStorage<StageRecord | null>(RECORD_KEY, null);
    if (legacyPb && Number.isFinite(legacyPb.bestTime)) {
      world1Records[CREATORS_PLAYGROUND.id] = { ...legacyPb, cleared: true };
    }
  }
  const customRecords: Record<string, StageRecord> = shotMode
    ? {}
    : { ...loadJsonStorage<Record<string, StageRecord>>(CUSTOM_RECORDS_KEY, {}) };
  const getCustomRecordKey = (stageId: string, stageIdx = packIndex): string =>
    customPack ? `pack:${customPack.id}:${stageIdx}:${stageId}` : stageId;
  const getStageRecord = (stageId: string, custom: boolean, stageIdx = packIndex): StageRecord => {
    if (shotMode) return {};
    const table = custom ? customRecords : world1Records;
    const key = custom ? getCustomRecordKey(stageId, stageIdx) : stageId;
    return { ...(table[key] || {}) };
  };
  let pbRecord: StageRecord = getStageRecord(level.id, isCustomStage, packIndex);

  // 2. Initialize Diorama Renderer, PMREM, Sky, Lights, Composer, Loaders & Audio upfront
  let onCtxLostHandler: (() => void) | null = null;
  let onCtxRestoredHandler: (() => void) | null = null;
  const diorama = createDioramaScene(canvas, {
    isShotMode: Boolean(shotMode),
    quality: settings.quality,
    preset: settings.lightingPreset,
    onContextLost: () => onCtxLostHandler?.(),
    onContextRestored: () => onCtxRestoredHandler?.(),
  });
  const { renderer, scene, camera } = diorama;
  // Skip synchronous gl.getProgramInfoLog / getShaderInfoLog stalls in production builds
  // while keeping full WebGL shader diagnostics enabled during `bun run dev`.
  renderer.debug.checkShaderErrors = Boolean(import.meta.env.DEV);
  const composer = createDioramaComposer(renderer, scene, camera, {
    quality: settings.quality,
  });
  const dioramaFx = diorama as unknown as DioramaFxHandle;

  diorama.setLightingPreset?.(settings.lightingPreset);
  composer.setEffectToggles?.({
    gtao: settings.gtao,
    dof: settings.dof,
    bloom: settings.bloom,
  });

  const loadingManager = new THREE.LoadingManager();
  loadingManager.onProgress = (_url, loaded, total) => {
    if (!shotMode && total > 0) {
      setSplashProgress(18 + Math.round((loaded / total) * 64), 'Loading sculpted clay models…');
    }
  };
  const gltfLoader = createSharedGltfLoader(loadingManager);
  const texLoader = new THREE.TextureLoader(loadingManager);

  // Defer raw `.ogg` prefetch until after __SANDBOX_READY__ (or first user gesture) so the
  // 38 audio fetches never starve Chrome's 6-connection pool while GLBs & WebPs download.
  const audioOptions: DeferredAudioManagerOptions = {
    muted: Boolean(shotMode),
    deferPreload: true,
  };
  const audio = new AudioManager(audioOptions);
  let disposed = false;
  let deferredAudioPreloadStarted = false;
  let deferredAudioTimer: ReturnType<typeof setTimeout> | null = null;
  let deferredAudioIdleId: number | null = null;

  function triggerAudioPreloadNow(): void {
    if (deferredAudioPreloadStarted || shotMode || disposed) return;
    deferredAudioPreloadStarted = true;
    if (deferredAudioTimer !== null) {
      clearTimeout(deferredAudioTimer);
      deferredAudioTimer = null;
    }
    if (deferredAudioIdleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(deferredAudioIdleId);
      deferredAudioIdleId = null;
    }
    void audio.preloadRaw().catch(() => {});
  }

  let worldWPx = worldWidthPx(level);

  const cameraRig = new CameraRig({
    camera,
    worldWidthPx: worldWPx,
    goalStarPos: level.last_star ?? null,
    focusZ: ACTOR_Z,
    lookaheadOverrides: level.physics,
    updateShadowFocus: (x, y) => diorama.updateShadowFocus(x, y),
    setFocusDistance: (dist) => composer.setFocusDistance(dist),
  });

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

  const VICTORY_CELEBRATION_WINDOW_SEC = 1.35;
  let pendingClearPayload: StageClearPayload | null = null;
  let pendingClearShown = false;
  let dampedPlayerVx = 0;
  let dampedPlayerVy = 0;
  let waterfallMistTimer = 0;
  let prevRollJumping = false;
  let prevVineMantled = false;
  let prevSideFlipping = false;
  let prevBackflipping = false;
  let prevWallJumping = false;
  let prevMidAirTwirling = false;
  let prevWaterSkimmed = false;
  let webgpuReady = false;
  let accumulator = 0;

  let entities!: SandboxEntities;
  let player!: MangoPlayer;
  let hud!: HudUI;
  let hudTrackC: HudTrackCHandle = {};
  let worldExtrasRef: WorldExtrasHandle = {};

  let controlBindings = shotMode
    ? cloneControlBindings(DEFAULT_CONTROL_BINDINGS)
    : loadControlBindings();
  const inputCtrl = new InputController({
    isPaused: () => state.paused,
    onStartButton: () => setPaused(),
    onGameplayActivity: () => {
      ensureLiveMusicStarted();
      hud?.dismissWelcome();
    },
    onGamepadChange: (name) => hud?.setConnectedControllerName(name),
    bindings: controlBindings,
  });
  const particles = new ParticleSystem(scene);
  const particlesFx = particles as unknown as ParticlesFxHandle;

  function ensureLiveMusicStarted(): void {
    if (!shotMode) {
      triggerAudioPreloadNow();
      if (!state.musicStarted) {
        state.musicStarted = true;
        audio.startMusic?.();
      }
    }
  }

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

  function applySettings<K extends keyof ExtendedGameSettings>(
    key: K,
    value: K extends 'lightingPreset' ? LightingSelection : ExtendedGameSettings[K],
  ): void {
    if (key === 'touchMode') {
      const nextMode: TouchControlMode =
        typeof value === 'string' && VALID_TOUCH_MODES.has(value)
          ? (value as TouchControlMode)
          : 'auto';
      settings.touchMode = nextMode;
      hudTrackC.setTouchMode?.(nextMode);
      saveJsonStorage(SETTINGS_KEY, settings);
      return;
    }
    if (key === 'lightingPreset') {
      if (value === 'auto') {
        userChoseLighting = false;
        settings.lightingOverride = false;
        const resolved = level.defaultLighting ?? 'sunny';
        settings.lightingPreset = resolved;
        diorama.setLightingPreset?.(resolved);
        hud.syncSettingsUi(settings);
      } else if (typeof value === 'string' && VALID_PRESETS.has(value)) {
        const nextPreset = value as LightingPreset;
        userChoseLighting = true;
        settings.lightingOverride = true;
        settings.lightingPreset = nextPreset;
        diorama.setLightingPreset?.(nextPreset);
        hud.syncSettingsUi(settings);
      }
      saveJsonStorage(SETTINGS_KEY, settings);
      return;
    }
    settings[key] = value as ExtendedGameSettings[K];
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

  function setPaused(wantPaused?: boolean, tab: DrawerTabId = 'pause'): void {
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
      hud.updatePersonalBest(pbRecord, level.par_time || 46);
      hud.openDrawer(tab);
    } else {
      hud.closeDrawer();
      inputCtrl.armReleaseLatch();
    }
  }

  function triggerHitstop(durationSec: number): void {
    if (durationSec <= 0) return;
    state.hitstopTimer = Math.max(state.hitstopTimer, durationSec);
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
    prevBackflipping = false;
    prevWallJumping = false;
    prevMidAirTwirling = false;
    prevWaterSkimmed = false;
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
    pendingClearPayload = null;
    pendingClearShown = false;
    diorama.setWonderMode(false, 0, true);
    audio.setWonderTempo(false);
    cameraRig.resetEffects();
    dampedPlayerVx = 0;
    dampedPlayerVy = 0;
    accumulator = 0;
    syncHud();
    entities.resetToCheckpoint();
    const cp = entities.getActiveCheckpointSpawn();
    player.resetToSpawn(cp);
    particles.clearDynamic();
    prewarmMistForPhase();
    cameraRig.snapToPlayer(player);
    hudTrackC.updateProgress?.(clamp(player.getCenterX() / Math.max(1, worldWPx), 0, 1), {
      checkpoint: Boolean(cp),
      whimsy: state.wonderActive || state.wonderSeedCollected,
      goal: false,
    });
    hud.showToast(
      cp ? `Checkpoint Respawn · ×${state.lives}` : `Lives left: ×${state.lives}`,
      1500,
      cp ? 'checkpoint' : 'default',
    );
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
    pendingClearPayload = null;
    pendingClearShown = false;
    state.hitstopTimer = 0;
    state.wonderActive = false;
    state.wonderSeedCollected = false;
    state.wonderCoinsCollected = 0;
    state.musicIntensity = 0.35;
    prevRollJumping = false;
    prevVineMantled = false;
    prevSideFlipping = false;
    prevBackflipping = false;
    prevWallJumping = false;
    prevMidAirTwirling = false;
    prevWaterSkimmed = false;
    dampedPlayerVx = 0;
    dampedPlayerVy = 0;
    waterfallMistTimer = 0;
    accumulator = 0;
    diorama.setWonderMode(false, 0, true);
    audio.resetPlaybackState();
    audio.setMusicIntensity(0.35);
    cameraRig.resetEffects();
    inputCtrl.armReleaseLatch();
    hud.resetForRestart();
    entities.resetFull();
    player.resetToSpawn();
    particles.clearDynamic();
    prewarmMistForPhase();
    syncHud();
    hud.updateTimer(0);
    cameraRig.snapToPlayer(player);
    if (!silent) hud.showToast(`${getHudPhaseCode()} · ${level.name} Reset`, 1200);
  }

  let isSwitchingPhase = false;
  let loadPhaseFn:
    | ((
        targetLevel: LevelData,
        opts?: { silent?: boolean; isCustom?: boolean; packIndex?: number; exitPack?: boolean },
      ) => Promise<void>)
    | null = null;

  function getPackStagePhaseCode(stage: LevelData, idx: number): string {
    return stage.phaseCode && stage.phaseCode.toLowerCase() !== 'custom'
      ? stage.phaseCode
      : `P-${idx + 1}`;
  }

  function getHudPhaseCode(): string {
    if (customPack) {
      return getPackStagePhaseCode(level, packIndex);
    }
    if (isCustomStage) {
      return level.phaseCode && level.phaseCode.toLowerCase() !== 'custom'
        ? level.phaseCode
        : 'CUSTOM';
    }
    return level.phaseCode || '1-5';
  }

  function getStatsPhaseCode(): string {
    if (customPack) {
      return level.phaseCode || `P-${packIndex + 1}`;
    }
    return level.phaseCode || (isCustomStage ? 'custom' : '1-5');
  }

  function getKnownEditKeyForSeal(seal?: string): string | null {
    if (!seal) return null;
    const vaultKey = getCreatorKeyForSeal(seal);
    if (vaultKey) return vaultKey;
    if (sessionUnlockedSeal && seal.toLowerCase() === sessionUnlockedSeal) {
      return sessionUnlockedKey;
    }
    return null;
  }

  function getCustomCreatorInfo(): {
    canEditInStudio: boolean;
    isSealed: boolean;
    creatorName?: string;
  } {
    if (!isCustomStage && !customPack) {
      return { canEditInStudio: true, isSealed: false };
    }
    const seal = customPack
      ? customPack.creatorSeal || packStages[0]?.creatorSeal
      : level.creatorSeal;
    const candidate =
      seal && sessionUnlockedSeal && seal.toLowerCase() === sessionUnlockedSeal
        ? sessionUnlockedKey
        : null;
    const auth = verifyCreatorOwnership(seal, candidate);
    const creatorName = customPack
      ? (customPack.author || level.creatorName || '').trim() || undefined
      : (level.creatorName || '').trim() || undefined;
    return {
      canEditInStudio: auth.isCreator,
      isSealed: auth.sealed,
      ...(creatorName ? { creatorName } : {}),
    };
  }

  function buildCurrentStudioHref(): string {
    const creatorInfo = getCustomCreatorInfo();
    if ((customPack || isCustomStage) && !creatorInfo.canEditInStudio) {
      return './editor/';
    }
    if (customPack) {
      try {
        const code = encodePackShareCodeSync(customPack);
        const seal = customPack.creatorSeal || packStages[0]?.creatorSeal;
        const editKey = getKnownEditKeyForSeal(seal);
        const hash = editKey ? `#editKey=${encodeURIComponent(editKey)}` : '';
        return `./editor/?pack=${encodeURIComponent(code)}${hash}`;
      } catch {
        return './editor/';
      }
    }
    if (!isCustomStage) {
      return './editor/';
    }
    try {
      const code = encodeLevelShareCodeSync(level);
      const editKey = getKnownEditKeyForSeal(level.creatorSeal);
      const hash = editKey ? `#editKey=${encodeURIComponent(editKey)}` : '';
      return `./editor/?level=${encodeURIComponent(code)}${hash}`;
    } catch {
      return './editor/';
    }
  }

  let isOpeningStudio = false;
  async function handleOpenStudio(): Promise<void> {
    if (isOpeningStudio || disposed) return;
    isOpeningStudio = true;
    try {
      const creatorInfo = getCustomCreatorInfo();
      if ((customPack || isCustomStage) && !creatorInfo.canEditInStudio) {
        window.location.assign('./editor/');
        return;
      }
      let targetUrl = buildCurrentStudioHref();
      if (customPack) {
        try {
          const seal = customPack.creatorSeal || packStages[0]?.creatorSeal;
          const sessionKey =
            seal && sessionUnlockedSeal && seal.toLowerCase() === sessionUnlockedSeal
              ? sessionUnlockedKey
              : null;
          targetUrl =
            sessionKey && !getCreatorKeyForSeal(seal)
              ? await buildPackCreatorContinueUrl(customPack, sessionKey)
              : await buildPackEditorUrl(customPack);
        } catch {
          // fall back to synchronous pack share URL
        }
      } else if (isCustomStage) {
        try {
          const sessionKey =
            level.creatorSeal &&
            sessionUnlockedSeal &&
            level.creatorSeal.toLowerCase() === sessionUnlockedSeal
              ? sessionUnlockedKey
              : null;
          targetUrl =
            sessionKey && !getCreatorKeyForSeal(level.creatorSeal)
              ? await buildCreatorContinueUrl(level, sessionKey)
              : await buildEditorShareUrl(level);
        } catch {
          // fall back to synchronous share URL
        }
      }
      window.location.assign(targetUrl);
    } finally {
      isOpeningStudio = false;
    }
  }

  function refreshHudPhaseUi(): void {
    const creatorInfo = getCustomCreatorInfo();
    hud.setCustomStageMode(isCustomStage, buildCurrentStudioHref(), creatorInfo);
    hud.setCustomPackMode?.(
      customPack
        ? {
            name: customPack.name,
            author: customPack.author,
            stageCount: packStages.length,
            stageIndex: packIndex,
            canEditInStudio: creatorInfo.canEditInStudio,
            isSealed: creatorInfo.isSealed,
            creatorName: creatorInfo.creatorName,
          }
        : null,
    );
    hud.setPhaseMeta({
      phaseCode: getHudPhaseCode(),
      name: level.name,
      difficulty: level.difficulty || 5,
      worldName: customPack
        ? customPack.name
        : isCustomStage
          ? 'Custom Studio'
          : `World ${WORLD_1_META.number}: ${WORLD_1_META.name}`,
    });
    hud.updatePersonalBest(pbRecord, level.par_time || 46);
    if (customPack) {
      hud.setWorldPhases(
        packStages.map((p, idx) => ({
          id: p.id,
          selectKey: `pack:${idx}`,
          phaseCode: getPackStagePhaseCode(p, idx),
          name: p.name,
          difficulty: p.difficulty || 1,
          parTime: p.par_time,
          screenCount: p.screen_count,
          defaultLighting: p.defaultLighting,
          wonderCoinsTotal: (p.wonder_coins || []).length,
          hasWonderSeedGoal: Boolean(p.wonder_seed),
          record: customRecords[getCustomRecordKey(p.id, idx)] || null,
          active: idx === packIndex,
        })),
      );
    } else {
      hud.setWorldPhases(
        WORLD_1_PHASES.map((p) => ({
          id: p.id,
          phaseCode: p.phaseCode || '1-5',
          name: p.name,
          difficulty: p.difficulty || 5,
          parTime: p.par_time,
          screenCount: p.screen_count,
          defaultLighting: p.defaultLighting,
          wonderCoinsTotal: (p.wonder_coins || []).length,
          hasWonderSeedGoal: Boolean(p.wonder_seed),
          record: world1Records[p.id] || null,
          active: !isCustomStage && p.id === level.id,
        })),
      );
    }
  }

  hud = new HudUI(hudRoot, {
    onRestart: () => restartGame(false),
    onTogglePause: (want, tab) => setPaused(want, tab),
    onSelectStage: (stageId) => {
      if (customPack && stageId.startsWith('pack:')) {
        const idx = Number.parseInt(stageId.slice(5), 10);
        if (Number.isInteger(idx) && idx >= 0 && idx < packStages.length) {
          void loadPhaseFn?.(packStages[idx], { isCustom: true, packIndex: idx });
          return;
        }
      }
      void loadPhaseFn?.(getWorld1Phase(stageId), { isCustom: false, exitPack: true });
    },
    onExitPack: () => {
      void loadPhaseFn?.(getWorld1Phase('1-1'), { isCustom: false, exitPack: true });
    },
    onNextStage: () => {
      if (customPack && packIndex < packStages.length - 1) {
        const nextIdx = packIndex + 1;
        void loadPhaseFn?.(packStages[nextIdx], { isCustom: true, packIndex: nextIdx });
        return;
      }
      const next = customPack || isCustomStage ? null : getNextWorld1Phase(level.id);
      if (next) {
        void loadPhaseFn?.(next, { isCustom: false });
      } else {
        restartGame(false);
      }
    },
    onOpenStudio: () => {
      void handleOpenStudio();
    },
    onSettingsChange: (key, val) =>
      applySettings(
        key as keyof ExtendedGameSettings,
        val as ExtendedGameSettings[keyof ExtendedGameSettings] | LightingSelection,
      ),
    onVolumeChange: (channel, v) => {
      if (channel === 'master') audio.setMasterVolume?.(v);
      else if (channel === 'music') audio.setMusicVolume?.(v);
      else if (channel === 'sfx') audio.setSfxVolume?.(v);
      else if ((channel as string) === 'ambience') audio.setAmbienceVolume?.(v);
    },
    onUiClick: () => audio.playUiClick?.(),
    initialBindings: controlBindings,
    onBindingsChange: (nextBindings) => {
      controlBindings = cloneControlBindings(nextBindings);
      inputCtrl.setBindings(controlBindings);
      saveControlBindings(controlBindings);
      hud.syncControlsUi(controlBindings);
    },
    onResetBindings: () => {
      controlBindings = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
      inputCtrl.setBindings(controlBindings);
      saveControlBindings(controlBindings);
      hud.syncControlsUi(controlBindings);
      hud.showToast('Controls Reset to Defaults', 1400);
    },
    onBeginPadCapture: () => inputCtrl.beginPadButtonCapture(),
    onPollPadCapture: () => inputCtrl.pollCapturedPadButton(),
    suppressWelcome: Boolean(shotMode),
    isShotMode: Boolean(shotMode),
    minimalHud: params.get('clean') === '1',
  });
  hudTrackC = hud as unknown as HudTrackCHandle;
  hudTrackC.setTouchMode?.(settings.touchMode ?? 'auto');
  hud.setTimerVisible(settings.timer);
  hud.syncSettingsUi(settings, audio.getVolumes?.());
  hud.setConnectedControllerName(inputCtrl.getConnectedGamepadName());
  refreshHudPhaseUi();

  // Non-blocking WebGPU adapter probe (0ms boot stall; informs ?renderer=webgpu toast & telemetry)
  const navGpu = (navigator as Navigator & {
    gpu?: { requestAdapter?: () => Promise<{ info?: { vendor?: string; architecture?: string } } | null> };
  }).gpu;
  if (navGpu && typeof navGpu.requestAdapter === 'function') {
    void navGpu
      .requestAdapter()
      .then((adapter) => {
        webgpuReady = Boolean(adapter);
        if (wantWebGpu && !shotMode) {
          hud.showToast(
            webgpuReady
              ? 'WebGPU adapter detected — running locked-60 WebGL2 pipeline'
              : 'WebGPU unavailable — running locked-60 WebGL2 pipeline',
            2800,
          );
        }
      })
      .catch(() => {
        webgpuReady = false;
        if (wantWebGpu && !shotMode) {
          hud.showToast('WebGPU unavailable — running locked-60 WebGL2 pipeline', 2400);
        }
      });
  } else if (wantWebGpu && !shotMode) {
    hud.showToast('WebGPU unavailable — running locked-60 WebGL2 pipeline', 2400);
  }

  entities = new SandboxEntities(scene, {
    physics: null,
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
        hudTrackC.triggerHaptic?.('coin');
      },
      onEnemyStomped(combo: number, points: number) {
        state.score += points;
        triggerHitstop(Math.min(0.052, 0.034 + combo * 0.004));
        cameraRig.addImpulse(
          {
            punchZ: 0.18,
            dipVel: -(0.36 + Math.min(0.18, combo * 0.05)),
            fovPunch: 0.32 + Math.min(0.35, combo * 0.08),
            shake: 0.045,
          },
          settings.reducedShake,
        );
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
        hudTrackC.triggerHaptic?.('land');
      },
      onCheckpointReached() {
        cameraRig.addImpulse({ dipVel: 0.16, fovPunch: 0.24 }, settings.reducedShake);
        dioramaFx.triggerSparkleRush?.(0.65);
        inputCtrl.triggerRumble(90, 0.4, 0.3);
        hudTrackC.setCheckpointActive?.(true);
        hudTrackC.triggerHaptic?.('whimsy');
        hud.showToast('Checkpoint Reached!', 1600, 'checkpoint');
      },
      onHealthStarCollected(_pos?: unknown, wasFullHealth?: boolean) {
        if (wasFullHealth || state.hearts >= state.maxHearts) {
          state.score += 300;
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
          hudTrackC.triggerHaptic?.('coin');
        } else {
          state.hearts = Math.min(state.maxHearts, state.hearts + 1);
          syncHud();
          hud.popHearts();
          hudTrackC.triggerHaptic?.('whimsy');
        }
      },
      onWonderCoinCollected(_id: number, collected: number, total: number) {
        state.score += 500;
        state.wonderCoinsCollected = collected;
        state.wonderCoinsTotal = total;
        triggerHitstop(0.03);
        cameraRig.addImpulse({ punchZ: 0.16, dipVel: 0.2, fovPunch: 0.42 }, settings.reducedShake);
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
          cameraRig.addImpulse({ punchZ: 0.14, dipVel: 0.18, fovPunch: 0.3 }, settings.reducedShake);
        } else if (reward === 'sparkle') {
          state.score += 300;
          triggerHitstop(0.024);
          cameraRig.addImpulse({ punchZ: 0.14, dipVel: 0.18, fovPunch: 0.3 }, settings.reducedShake);
        } else if (reward === 'bounce') {
          triggerHitstop(0.032);
          cameraRig.addImpulse({ punchZ: 0.3, dipVel: 0.46, fovPunch: 0.48 }, settings.reducedShake);
        }
        const budC3 = player.getCenter3D();
        dioramaFx.triggerAccentGlow?.(budC3.x, budC3.y, ACTOR_Z, 0xffe066, 2.8, 0.55);
        dioramaFx.triggerSparkleRush?.(0.45);
        inputCtrl.triggerRumble(60, 0.3, 0.45);
        hudTrackC.triggerHaptic?.('whimsy');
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
        cameraRig.addImpulse({ punchZ: 0.32, dipVel: 0.26, fovPunch: 1.15, shake: 0.08 }, settings.reducedShake);
        const wf3 = player.getCenter3D();
        dioramaFx.setWonderOrigin?.(wf3.x, wf3.y);
        dioramaFx.triggerAccentGlow?.(wf3.x, wf3.y, 0, 0x48f0ff, 4.2, 0.9);
        diorama.setWonderMode(true, 1);
        dioramaFx.triggerSparkleRush?.(0.85);
        audio.setWonderTempo(true);
        inputCtrl.triggerRumble(140, 0.45, 0.72);
        hudTrackC.triggerHaptic?.('whimsy');
        syncHud();
        hud.showToast('WHIMSY BLOOM! Ride the Wave!', 2200, 'whimsy');
      },
      onWonderSeedCollected() {
        state.wonderActive = false;
        state.wonderSeedCollected = true;
        state.score += 1000;
        triggerHitstop(0.046);
        cameraRig.addImpulse({ punchZ: 0.22, dipVel: 0.24, fovPunch: 0.85 }, settings.reducedShake);
        const ws3 = player.getCenter3D();
        dioramaFx.triggerAccentGlow?.(ws3.x, ws3.y, 0, 0xffe478, 4.0, 0.85);
        diorama.setWonderMode(false, 0);
        dioramaFx.triggerSparkleRush?.(1.0);
        audio.setWonderTempo(false);
        inputCtrl.triggerRumble(160, 0.45, 0.7);
        hudTrackC.triggerHaptic?.('whimsy');
        if (state.score >= state.nextLifeScore) {
          state.lives += 1;
          state.nextLifeScore += state.scorePerLife;
          audio.playExtraLife?.();
          hud.popHearts();
        }
        syncHud();
        hud.popScore();
        hud.showToast('WHIMSY SEED! +1000', 2200, 'whimsy');
      },
      onLastStarCollected() {
        if (shotMode === 'anim_frame') return;
        state.phase = 'clear';
        state.clearTime = 0;
        state.hitstopTimer = 0.06;
        const goal3 = player.getCenter3D();
        dioramaFx.triggerAccentGlow?.(goal3.x, goal3.y + 0.3, 0, 0xffe26a, 4.6, 1.1);
        dioramaFx.triggerSparkleRush?.(1.0);
        hudTrackC.updateProgress?.(1, {
          checkpoint: Boolean(entities.getActiveCheckpointSpawn()),
          whimsy: state.wonderActive || state.wonderSeedCollected,
          goal: true,
        });
        hudTrackC.triggerHaptic?.('whimsy');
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

        const prevBestTimeSec = Number.isFinite(pbRecord.bestTime) ? pbRecord.bestTime : undefined;
        const isNewPb =
          prevBestTimeSec === undefined || state.elapsedPlaySec < prevBestTimeSec;
        const mStars =
          (mastery.allCoins ? 1 : 0) + (mastery.noDamage ? 1 : 0) + (mastery.underPar ? 1 : 0);
        const wPts = Math.max(0, Math.min(3, wonderCoinsCollected)) + (hasWonderSeed ? 1 : 0);
        const totPts = mStars + wPts;
        const rank: StageRank =
          totPts >= 6 || (mStars === 3 && wonderCoinsCollected >= 2)
            ? 'S'
            : totPts >= 4
              ? 'A'
              : totPts >= 2
                ? 'B'
                : 'C';
        const bestRank: StageRank =
          pbRecord.bestRank && RANK_ORDER[pbRecord.bestRank] > RANK_ORDER[rank]
            ? pbRecord.bestRank
            : rank;
        pbRecord = {
          bestTime: isNewPb ? state.elapsedPlaySec : pbRecord.bestTime,
          bestScore: Math.max(pbRecord.bestScore || 0, state.score),
          allCoins: Boolean(pbRecord.allCoins || mastery.allCoins),
          noDamage: Boolean(pbRecord.noDamage || mastery.noDamage),
          underPar: Boolean(pbRecord.underPar || mastery.underPar),
          cleared: true,
          bestRank,
          wonderCoins: Math.max(pbRecord.wonderCoins || 0, wonderCoinsCollected),
          hasWonderSeed: Boolean(pbRecord.hasWonderSeed || hasWonderSeed),
        };
        if (!shotMode) {
          if (isCustomStage) {
            customRecords[getCustomRecordKey(level.id, packIndex)] = pbRecord;
            saveJsonStorage(CUSTOM_RECORDS_KEY, customRecords);
          } else {
            world1Records[level.id] = pbRecord;
            saveJsonStorage(WORLD1_RECORDS_KEY, world1Records);
            if (level.id === CREATORS_PLAYGROUND.id) {
              saveJsonStorage(RECORD_KEY, pbRecord);
            }
          }
        }
        refreshHudPhaseUi();

        const hasNextPackStage = Boolean(customPack && packIndex < packStages.length - 1);
        const nextPackIdx = hasNextPackStage ? packIndex + 1 : -1;
        const nextPackStage = hasNextPackStage ? packStages[nextPackIdx] : null;
        const nextPhase = customPack
          ? nextPackStage
          : isCustomStage
            ? null
            : getNextWorld1Phase(level.id);
        const nextPhaseCode = nextPackStage
          ? getPackStagePhaseCode(nextPackStage, nextPackIdx)
          : nextPhase?.phaseCode ?? null;
        const isFinalPackStage = Boolean(customPack && packIndex === packStages.length - 1);
        const creatorInfo = getCustomCreatorInfo();
        syncHud();
        const clearPayload: StageClearPayload = {
          score: state.score,
          coinsCollected,
          totalCoins,
          timeSec: state.elapsedPlaySec,
          bestTimeSec: pbRecord.bestTime,
          prevBestTimeSec,
          wonderCoinsCollected,
          wonderCoinsTotal,
          hasWonderSeed,
          phaseCode: getHudPhaseCode(),
          phaseName: level.name,
          nextPhaseCode,
          nextPhaseName: nextPhase?.name ?? null,
          isWorldComplete: isFinalPackStage || (!isCustomStage && !nextPhase),
          isCustomStage,
          isCustomPack: Boolean(customPack),
          packName: customPack?.name,
          canEditInStudio: creatorInfo.canEditInStudio,
          mastery,
          isNewPb,
        };
        pendingClearPayload = clearPayload;
        pendingClearShown = false;
      },
      onPlayerDamaged(srcCx: number) {
        if (shotMode === 'anim_frame') return;
        if (state.phase !== 'playing' || player.hurtTimer > 0 || player.isDrowning) return;
        state.tookDamage = true;
        state.hearts = Math.max(0, state.hearts - 1);
        state.hitstopTimer = 0.055;
        player.applyKnockbackAndHurt(srcCx, true);
        cameraRig.setShake(0.24, settings.reducedShake);
        inputCtrl.triggerRumble(130, 0.45, 0.78);
        hudTrackC.triggerHaptic?.('hurt');
        syncHud();
        hud.pulseHurt();
        if (state.hearts <= 0) {
          loseLife();
        }
      },
    },
  });

  player = new MangoPlayer(scene, {
    physics: null,
    particles,
    audio,
    callbacks: {
      onLand(strength: number) {
        cameraRig.addImpulse({ dipVel: -0.72 * strength }, settings.reducedShake);
      },
      onGroundPound(
        feet?: GroundPoundImpact,
        impactCx?: number,
        impactCy?: number,
        shockRadiusPx?: number,
      ) {
        triggerHitstop(0.045);
        cameraRig.addImpulse({ dipVel: -1.12, fovPunch: 1.05, shake: 0.16 }, settings.reducedShake);
        inputCtrl.triggerRumble(95, 0.4, 0.75);
        hudTrackC.triggerHaptic?.('land');
        const pFeet = player.getFeet3D();
        const gx = typeof feet?.x === 'number' ? feet.x : pFeet.x;
        const gy = typeof feet?.y === 'number' ? feet.y : pFeet.y;
        const gz = typeof feet?.z === 'number' ? feet.z : pFeet.z;
        dioramaFx.triggerAccentGlow?.(gx, gy + 0.2, gz, 0xffe066, 3.2, 0.55);
        worldExtrasRef.triggerFoliageImpulse?.(gx, gy, gz, 1.0);

        const cx = typeof impactCx === 'number' ? impactCx : (feet?.cx ?? player.getCenterX());
        const cy = typeof impactCy === 'number' ? impactCy : (feet?.cy ?? player.getFeetY());
        const radius = typeof shockRadiusPx === 'number' ? shockRadiusPx : (feet?.shockRadiusPx ?? 76);
        if (radius > 0) {
          dioramaFx.triggerSparkleRush?.(0.28);
          const entitiesTrackC = entities as unknown as {
            handleGroundPoundShockwave?: (x: number, y: number, r?: number) => number;
            onGroundPoundAoE?: (x: number, y: number, r: number) => void;
          };
          const popped = entitiesTrackC.handleGroundPoundShockwave?.(cx, cy, radius) ?? 0;
          entitiesTrackC.onGroundPoundAoE?.(cx, cy, radius);
          if (popped > 0) {
            const bonus = popped * 500;
            state.score += bonus;
            if (state.score >= state.nextLifeScore) {
              state.lives += 1;
              state.nextLifeScore += state.scorePerLife;
              audio.playExtraLife?.();
              hud.popHearts();
            }
            const pan = clamp((gx - cameraRig.camTarget.x) / 6.5, -0.75, 0.75);
            (audio as { playMoveFlourish?: (k: string, p?: number) => void }).playMoveFlourish?.(
              'secret_stash',
              pan,
            );
            dioramaFx.triggerAccentGlow?.(gx, gy + 0.25, gz, 0xffd23f, 4.0, 0.85);
            dioramaFx.triggerSparkleRush?.(0.75);
            hudTrackC.triggerHaptic?.('secret');
            syncHud();
            hud.popScore();
            hud.showToast(
              popped > 1 ? `${popped} SECRET STASHES! +${bonus}` : `SECRET STASH! +${bonus}`,
              2000,
              'whimsy',
            );
          }
        }
      },
      onBounce(padIndex: number, tier: string) {
        entities.triggerBouncepad(padIndex);
        const isHigh = tier === 'high';
        const isMed = tier === 'medium';
        const isSuperBoost = Boolean((player as { lastBounceSuperBoosted?: boolean }).lastBounceSuperBoosted);
        triggerHitstop(isHigh ? 0.036 : isMed ? 0.028 : 0.02);
        cameraRig.addImpulse(
          {
            punchZ: (isHigh ? 0.44 : isMed ? 0.3 : 0.18) + (isSuperBoost ? 0.08 : 0),
            dipVel: (isHigh ? 0.66 : isMed ? 0.5 : 0.36) + (isSuperBoost ? 0.12 : 0),
            fovPunch: (isHigh ? 0.95 : isMed ? 0.52 : 0.24) + (isSuperBoost ? 0.26 : 0),
          },
          settings.reducedShake,
        );
        if (isSuperBoost) {
          audio.playMoveFlourish('super_boost');
          dioramaFx.triggerSparkleRush?.(0.32);
        }
        inputCtrl.triggerRumble(75, 0.3, isSuperBoost ? 0.68 : 0.55);
      },
      onSplashStart() {
        cameraRig.setShake(0.18, settings.reducedShake);
        audio.playHurt();
      },
      onFellInGap() {
        if (state.phase !== 'playing') return;
        state.tookDamage = true;
        loseLife();
      },
    },
  });

  // 3. Flattened parallel boot: Native zero-WASM PhysicsWorld + World GLBs/WebPs + Entity GLBs + Mango GLB concurrently!
  let [physics, world] = await Promise.all([
    PhysicsWorld.create(level),
    buildSandboxWorld(scene, level, gltfLoader, texLoader),
    entities.loadAssets(gltfLoader, texLoader, level),
    player.loadModel(gltfLoader, assetUrl('models/characters/mango.glb')),
  ]);

  const validated = validateAndResolveWorldVolumes(level, physics);
  level = validated.level;
  worldWPx = worldWidthPx(level);
  cameraRig.setWorldBounds(worldWPx, level.last_star ?? null, level.physics);
  hud.configureCourseMarkers({
    checkpoints: (level.checkpoints || []).map((c) => c.x / Math.max(1, worldWPx)),
    wonderFlower: level.wonder_flower ? level.wonder_flower.x / Math.max(1, worldWPx) : null,
    goal: level.last_star ? level.last_star.x / Math.max(1, worldWPx) : 0.96,
  });
  refreshHudPhaseUi();

  entities.physics = physics;
  player.physicsWorld = physics;

  const worldExtras = world as unknown as WorldExtrasHandle;
  worldExtrasRef = worldExtras;
  let waterfallAnchors = worldExtras.waterGapAnchors ?? null;
  let updateFoliagePlayerFn = worldExtras.updateFoliagePlayer ?? null;
  // Pre-cached 3D X centers of the interior Waterfall Gaps for zero-alloc proximity ambience
  let interiorWaterfallXs: number[] = (level.floor_gaps || [])
    .filter((gx) => gx > 0)
    .map((gx) => (gx + 16) / TILE_SIZE);

  function prewarmMistForPhase(): void {
    if (!waterfallAnchors || waterfallAnchors.length === 0) return;
    particlesFx.prewarmWaterfallMist?.(waterfallAnchors);
  }

  entities.buildLevel(level);
  prewarmMistForPhase();
  entities.setCullingEnabled(false);
  // Keep NUM_POINT_LIGHTS constant (0) across the entire course so offscreen culling or
  // collectible pickups can NEVER trigger mid-gameplay WebGL shader program recompiles!
  scene.traverse((obj) => {
    if ((obj as THREE.PointLight).isPointLight) {
      obj.visible = false;
    }
  });
  player.configureLevel(level);
  syncHud();

  function handleResize(): void {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    const aspect = w / Math.max(1, h);

    cameraRig.applyViewportAspect(aspect);
    worldExtrasRef.setViewportAspect?.(aspect);
    diorama.resize?.(w, h);
    if (typeof composer.setSize === 'function') composer.setSize(w, h);
    else (composer as { resize?: (w: number, h: number) => void }).resize?.(w, h);
  }
  handleResize();
  window.addEventListener('resize', handleResize);
  cameraRig.snapToPlayer(player);

  onCtxLostHandler = () => {
    if (!shotMode && state.phase === 'playing' && !state.paused) {
      setPaused(true, 'pause');
    }
    hud.showToast('Graphics context paused — restoring…', 2600);
  };
  onCtxRestoredHandler = () => {
    (composer as { handleContextRestored?: () => void }).handleContextRestored?.();
    particlesFx.handleContextRestored?.();
    handleResize();
    diorama.setLightingPreset?.(settings.lightingPreset);
    composer.setEffectToggles?.({
      gtao: settings.gtao,
      dof: settings.dof,
      bloom: settings.bloom,
    });
    diorama.updateShadowFocus(cameraRig.interpTarget.x, 2.0);
    composer.render();
    hud.showToast('Graphics restored!', 1600);
  };

  async function warmUpPhaseShaders(withParticles: boolean): Promise<void> {
    if (withParticles) {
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
    }

    entities.setCullingEnabled(false);
    (scene.userData as { prewarmWhimsyShaders?: () => void }).prewarmWhimsyShaders?.();
    // Temporarily unhide ALL non-PointLight scene objects (WhimsyLightRibbons, GoalStarSunburst,
    // submerged fish + FishWhimsyHalo, skinned+morph clay cast, Act 2/3/4/5 entities) so
    // compileAsync compiles 100% of clay-diorama-v1 & standard variants upfront!
    const savedHiddenObjects: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if ((obj as THREE.PointLight).isPointLight) {
        obj.visible = false;
        return;
      }
      if (!obj.visible) {
        savedHiddenObjects.push(obj);
        obj.visible = true;
      }
    });
    scene.updateMatrixWorld(true);

    const composerWarmup = composer as {
      getSceneRenderTarget?: () => THREE.WebGLRenderTarget | null;
      renderPass?: { sceneRT?: THREE.WebGLRenderTarget | null };
    };
    const warmupRT =
      composerWarmup.getSceneRenderTarget?.() ?? composerWarmup.renderPass?.sceneRT ?? null;
    let compileTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      if (warmupRT) renderer.setRenderTarget(warmupRT);
      if (typeof renderer.compileAsync === 'function') {
        await Promise.race([
          Promise.resolve(renderer.compileAsync(scene, camera)),
          new Promise<never>((_, reject) => {
            compileTimer = setTimeout(() => reject(new Error('compileAsync timeout')), 12000);
          }),
        ]);
      } else {
        renderer.compile(scene, camera);
      }
    } catch {
      try {
        renderer.compile(scene, camera);
      } catch {
        // safe fallback
      }
    } finally {
      if (compileTimer !== null) clearTimeout(compileTimer);
      renderer.setRenderTarget(null);
    }

    // Warm up Whimsy Bloom & normal daylight shader/bloom paths cleanly upfront.
    const shCam = diorama.sunLight.shadow.camera;
    const prevLeft = shCam.left;
    const prevRight = shCam.right;
    const prevTop = shCam.top;
    const prevBottom = shCam.bottom;
    const prevNear = shCam.near;
    const prevFar = shCam.far;
    const halfCourseX = Math.max(26, (worldWPx / TILE_SIZE) * 0.65);
    shCam.left = -halfCourseX;
    shCam.right = halfCourseX;
    shCam.top = 18;
    shCam.bottom = -18;
    shCam.near = 0.5;
    shCam.far = 80;
    shCam.updateProjectionMatrix();
    diorama.updateShadowFocus((worldWPx / TILE_SIZE) * 0.5, 2.0);

    const savedFrustumCulled: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if (
        obj.frustumCulled &&
        ((obj as THREE.Mesh).isMesh ||
          (obj as THREE.Sprite).isSprite ||
          (obj as THREE.Points).isPoints)
      ) {
        savedFrustumCulled.push(obj);
        obj.frustumCulled = false;
      }
    });

    // Warm up Whimsy PMREM mood blend & normal daylight shader/bloom paths cleanly upfront.
    diorama.setWonderMode(true, 1, true);
    composer.render();

    for (let i = 0; i < savedFrustumCulled.length; i++) {
      savedFrustumCulled[i].frustumCulled = true;
    }
    shCam.left = prevLeft;
    shCam.right = prevRight;
    shCam.top = prevTop;
    shCam.bottom = prevBottom;
    shCam.near = prevNear;
    shCam.far = prevFar;
    shCam.updateProjectionMatrix();
    diorama.updateShadowFocus(cameraRig.camTarget.x, 2.0);

    diorama.setWonderMode(false, 0, true);
    composer.render();

    for (let i = 0; i < savedHiddenObjects.length; i++) {
      savedHiddenObjects[i].visible = false;
    }
    if (withParticles) {
      particles.clearDynamic();
      prewarmMistForPhase();
    }
    entities.setCullingEnabled(true);
    (
      entities as { _applyOffscreenCulling?: (camX: number, maxDist?: number) => void }
    )._applyOffscreenCulling?.(cameraRig.camTarget.x, cameraRig.getCullHalfWidth());
  }

  loadPhaseFn = async (
    targetLevel: LevelData,
    opts?: { silent?: boolean; isCustom?: boolean; packIndex?: number; exitPack?: boolean },
  ): Promise<void> => {
    if (disposed || isSwitchingPhase) return;
    const targetIsCustom = Boolean(opts?.isCustom);
    const targetPackIndex = typeof opts?.packIndex === 'number' ? opts.packIndex : null;
    const switchingWithinPack = Boolean(
      customPack && targetIsCustom && targetPackIndex !== null && !opts?.exitPack,
    );
    const sameStage = switchingWithinPack
      ? targetPackIndex === packIndex && targetLevel.id === level.id
      : !customPack && targetLevel.id === level.id && targetIsCustom === isCustomStage;
    if (sameStage) {
      restartGame(Boolean(opts?.silent));
      return;
    }
    isSwitchingPhase = true;
    if (!shotMode) hud.setPhaseTransition(true);
    try {
      inputCtrl.clearKeys();
      hud.clearTouchInput();
      audio.setPaused(false);
      audio.setSawProximity(0, 0);
      audio.setWaterfallProximity(0, 0);
      audio.resetPlaybackState();
      audio.setMusicIntensity(0.35);

      // Cleanly tear down old entities, world meshes/textures (and shared hero atlas cache), and physics BEFORE rebuilding
      entities.clearLevel();
      world.dispose();
      physics.dispose();

      const nextPhysics = await PhysicsWorld.create(targetLevel);
      const nextValidated = validateAndResolveWorldVolumes(targetLevel, nextPhysics);
      const nextLevel = nextValidated.level;
      const [nextWorld] = await Promise.all([
        buildSandboxWorld(scene, nextLevel, gltfLoader, texLoader),
        entities.loadAssets(gltfLoader, texLoader, nextLevel),
      ]);

      physics = nextPhysics;
      world = nextWorld;
      level = nextLevel;
      isCustomStage = targetIsCustom;
      if (switchingWithinPack && targetPackIndex !== null) {
        packIndex = targetPackIndex;
        isCustomPack = true;
      } else {
        customPack = null;
        packStages = [];
        packIndex = 0;
        isCustomPack = false;
      }
      worldWPx = worldWidthPx(level);
      (diorama as { invalidateSceneCache?: () => void }).invalidateSceneCache?.();
      pbRecord = getStageRecord(level.id, isCustomStage, packIndex);

      entities.physics = physics;
      player.physicsWorld = physics;

      const nextExtras = world as unknown as WorldExtrasHandle;
      worldExtrasRef = nextExtras;
      waterfallAnchors = nextExtras.waterGapAnchors ?? null;
      updateFoliagePlayerFn = nextExtras.updateFoliagePlayer ?? null;
      interiorWaterfallXs = (level.floor_gaps || [])
        .filter((gx) => gx > 0)
        .map((gx) => (gx + 16) / TILE_SIZE);

      cameraRig.setWorldBounds(worldWPx, level.last_star ?? null, level.physics);
      entities.buildLevel(level);
      entities.setCullingEnabled(false);
      scene.traverse((obj) => {
        if ((obj as THREE.PointLight).isPointLight) {
          obj.visible = false;
        }
      });
      player.configureLevel(level);

      state.hearts = Number(level.initial_hearts ?? 3) || 3;
      state.lives = Number(level.initial_lives ?? 3) || 3;
      state.score = 0;
      state.scorePerLife = Number(level.score_per_life ?? 1000) || 1000;
      state.nextLifeScore = state.scorePerLife;
      state.elapsedPlaySec = 0;
      state.tookDamage = false;
      state.phase = 'playing';
      state.paused = false;
      state.clearTime = 0;
      pendingClearPayload = null;
      pendingClearShown = false;
      state.hitstopTimer = 0;
      state.wonderActive = false;
      state.wonderSeedCollected = false;
      state.wonderCoinsCollected = 0;
      state.wonderCoinsTotal = (level.wonder_coins || []).length;
      state.musicIntensity = 0.35;
      prevRollJumping = false;
      prevVineMantled = false;
      prevSideFlipping = false;
      prevBackflipping = false;
      prevWallJumping = false;
      prevMidAirTwirling = false;
      prevWaterSkimmed = false;
      dampedPlayerVx = 0;
      dampedPlayerVy = 0;
      waterfallMistTimer = 0;
      accumulator = 0;

      if (!userChoseLighting && !shotMode) {
        const nextPreset = level.defaultLighting ?? 'sunny';
        settings.lightingPreset = nextPreset;
        settings.lightingOverride = false;
        diorama.setLightingPreset?.(nextPreset);
        hud.syncSettingsUi(settings);
      }

      hud.configureCourseMarkers({
        checkpoints: (level.checkpoints || []).map((c) => c.x / Math.max(1, worldWPx)),
        wonderFlower: level.wonder_flower ? level.wonder_flower.x / Math.max(1, worldWPx) : null,
        goal: level.last_star ? level.last_star.x / Math.max(1, worldWPx) : 0.96,
      });
      hud.resetForRestart();
      refreshHudPhaseUi();
      syncHud();
      hud.updateTimer(0);
      handleResize();
      cameraRig.resetEffects();
      cameraRig.snapToPlayer(player);
      particles.clearDynamic();
      prewarmMistForPhase();
      diorama.setWonderMode(false, 0, true);

      if (!shotMode) {
        await warmUpPhaseShaders(false);
      } else {
        entities.setCullingEnabled(true);
      }
      inputCtrl.armReleaseLatch();

      window.__SANDBOX_INFO__ = {
        shot: shotMode,
        stageId: level.id,
        phaseCode: getStatsPhaseCode(),
        isCustomStage,
        isCustomPack,
        packStageIndex: isCustomPack ? packIndex : -1,
        packStageCount: isCustomPack ? packStages.length : 0,
        quality: settings.quality,
        mangoClips: player.clipNames,
        entities: entities.getSummary(),
      };
      if (!opts?.silent) {
        hud.showToast(`${getHudPhaseCode()} · ${level.name}`, 1800, 'checkpoint');
      }
    } finally {
      isSwitchingPhase = false;
      hud.setPhaseTransition(false);
    }
  };

  // 4. Pre-warm ALL shaders once against the exact runtime offscreen sceneRT & constant light count.
  if (!shotMode) {
    setSplashProgress(86, 'Pre-warming miniature shaders…');
    await warmUpPhaseShaders(true);
    setSplashProgress(100, 'Ready!');
    hideSplash(false);
    if (customBootStatus === 'pack_ok' && customPack) {
      hud.showToast(`Pack "${customPack.name}" · ${getHudPhaseCode()}`, 2600, 'whimsy');
    } else if (customBootStatus === 'pack_invalid') {
      hud.showToast('Invalid course pack link — loaded 1-1', 3000, 'default');
    } else if (customBootStatus === 'ok') {
      hud.showToast(`Custom Phase · ${level.name}`, 2400, 'whimsy');
    } else if (customBootStatus === 'invalid') {
      hud.showToast('Invalid custom level link — loaded 1-1', 3000, 'default');
    }
  }

  // 5. Shortcuts & Pause Controls
  const onKeyDown = (e: KeyboardEvent): void => {
    if (hud.isCapturingBinding()) {
      return;
    }
    if (e.code === 'Escape' || e.key === 'Escape') {
      setPaused();
      return;
    }
    if (e.code === 'F1' && !e.repeat) {
      e.preventDefault();
      if (state.paused) {
        hud.openDrawer('controls');
      } else {
        setPaused(true, 'controls');
      }
      return;
    }
    if (isNonActivatingKeyEvent(e)) {
      return;
    }
    ensureLiveMusicStarted();
    const boundToGame = inputCtrl.isCodeBoundToGameplay(e.code);
    if (e.code === 'KeyP' && !e.repeat && !boundToGame) {
      setPaused();
      return;
    }

    if (state.paused) return;
    if (GAMEPLAY_DISMISS_KEYS.has(e.code) || boundToGame) {
      hud.dismissWelcome();
    }
    if (e.repeat) return;

    if (e.code === 'KeyR' && !boundToGame) {
      e.preventDefault();
      restartGame(false);
    } else if (e.code === 'Enter' && state.phase !== 'playing') {
      e.preventDefault();
      if (state.phase === 'clear') {
        if (pendingClearPayload && !pendingClearShown) {
          pendingClearShown = true;
          hud.showStageClear(pendingClearPayload);
          return;
        }
        if (customPack && packIndex < packStages.length - 1 && loadPhaseFn) {
          const nextIdx = packIndex + 1;
          void loadPhaseFn(packStages[nextIdx], { isCustom: true, packIndex: nextIdx });
          return;
        }
        const nextPhase = customPack || isCustomStage ? null : getNextWorld1Phase(level.id);
        if (nextPhase && loadPhaseFn) {
          void loadPhaseFn(nextPhase, { isCustom: false });
          return;
        }
      }
      restartGame(false);
    } else if (e.code === 'KeyM' && !boundToGame) {
      const muted = audio.toggleMute();
      hud.showToast(muted ? 'Audio Muted' : 'Audio On', 1200);
    } else if (e.code === 'KeyT' && !boundToGame) {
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
    openControls: () => setPaused(true, 'controls'),
    closeDrawer: () => setPaused(false),
    setLightingPreset: (preset) => {
      applySettings('lightingPreset', preset);
      hud.syncSettingsUi(settings);
    },
    setQuality: (q) => {
      applySettings('quality', q);
      hud.syncSettingsUi(settings);
    },
    loadStage: async (stageKey: string) => {
      await loadPhaseFn?.(getWorld1Phase(stageKey), {
        silent: false,
        isCustom: false,
        exitPack: true,
      });
    },
    openStudioUrl: () => buildCurrentStudioHref(),
    getWorld1Phases: () =>
      WORLD_1_PHASES.map((p) => ({
        id: p.id,
        phaseCode: p.phaseCode || '1-5',
        name: p.name,
        difficulty: p.difficulty || 5,
        screenCount: p.screen_count,
        parTime: p.par_time,
        cleared: Boolean(world1Records[p.id]?.cleared),
      })),
    setProbePose: (wxPx, wyPx = 220, wonderActive) => {
      player.wx = wxPx;
      player.wy = wyPx;
      player.vx = 0;
      player.vy = 0;
      if (typeof wonderActive === 'boolean' && state.wonderActive !== wonderActive) {
        state.wonderActive = wonderActive;
        diorama.setWonderMode(wonderActive, wonderActive ? 1 : 0, true);
        const entInternal = entities as unknown as {
          _wonderActive?: boolean;
          _whimsyRibbons?: { mesh?: THREE.Mesh; mat?: THREE.ShaderMaterial };
        };
        entInternal._wonderActive = wonderActive;
        if (entInternal._whimsyRibbons?.mesh) {
          entInternal._whimsyRibbons.mesh.visible = wonderActive;
          if (entInternal._whimsyRibbons.mat?.uniforms?.uOpacity) {
            entInternal._whimsyRibbons.mat.uniforms.uOpacity.value = wonderActive ? 1 : 0;
          }
        }
      }
      cameraRig.snapToPlayer(player);
      entities.step(FIXED_DT, player, state.hearts, cameraRig.camPx + GAME_W + 48, cameraRig.camTarget.x);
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
        phaseCode: getStatsPhaseCode(),
        isCustomStage,
        isCustomPack,
        packStageIndex: isCustomPack ? packIndex : -1,
        packStageCount: isCustomPack ? packStages.length : 0,
        quality: settings.quality,
        lightingPreset: settings.lightingPreset,
        lightingOverride: Boolean(settings.lightingOverride),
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
        touchMode: settings.touchMode ?? 'auto',
        rendererMode: 'webgl2',
        webgpuReady,
        renderInfo: renderer.info?.render || null,
        memoryInfo: renderer.info?.memory || null,
        programCount: Array.isArray(renderer.info?.programs) ? renderer.info.programs.length : 0,
      };
    },
  };

  // 6. Code-Split Deterministic URL Query QA Screenshot Mode (`?shot=...`)
  if (shotMode) {
    const { runQaShotMode } = await import('./qa/shotRunner');
    runQaShotMode({
      shotMode,
      params,
      level,
      settings,
      state,
      scene,
      camera,
      renderer,
      diorama,
      composer,
      world,
      physics,
      entities,
      player,
      particles,
      hud,
      cameraRig,
      syncHud,
    });
    return;
  }

  // 7. Live 60 Hz Fixed-Timestep Loop + Render-Alpha Interpolation + Adaptive FPS Governor
  let lastTs = performance.now();
  let elapsed = 0;
  let govFrames = 0;
  let govTimeAccum = 0;

  window.__SANDBOX_INFO__ = {
    shot: null,
    stageId: level.id,
    phaseCode: getStatsPhaseCode(),
    isCustomStage,
    isCustomPack,
    packStageIndex: isCustomPack ? packIndex : -1,
    packStageCount: isCustomPack ? packStages.length : 0,
    quality: settings.quality,
    mangoClips: player.clipNames,
    entities: entities.getSummary(),
  };
  window.__SANDBOX_READY__ = true;

  // Kick off background raw `.ogg` prefetch right after first playable frame is ready
  // (0 AudioContext creation pre-gesture, 0 connection-pool contention during GLB/WebP boot).
  if (!shotMode && !deferredAudioPreloadStarted) {
    if (typeof window.requestIdleCallback === 'function') {
      deferredAudioIdleId = window.requestIdleCallback(
        () => {
          deferredAudioIdleId = null;
          triggerAudioPreloadNow();
        },
        { timeout: 180 },
      );
    } else {
      deferredAudioTimer = setTimeout(() => {
        deferredAudioTimer = null;
        triggerAudioPreloadNow();
      }, 150);
    }
  }

  function tick(dt: number): void {
    elapsed += dt;
    if (state.paused || isSwitchingPhase) return;

    const inHitstop = state.hitstopTimer > 0;
    if (inHitstop) {
      state.hitstopTimer = Math.max(0, state.hitstopTimer - dt);
    }
    const cullHalfW = cameraRig.getCullHalfWidth();

    if (!inHitstop) {
      if (state.phase === 'playing') {
        state.elapsedPlaySec += dt;
        hud.updateTimer(state.elapsedPlaySec);

        const inp = inputCtrl.readInput(hud.getTouchInput());
        if (inp.left || inp.right || inp.up || inp.down || inp.jump) {
          ensureLiveMusicStarted();
          hud.dismissWelcome();
        }
        player.step(dt, inp, entities, cameraRig.camTarget.x);
        physics.step(dt);
        const camRevealX = cameraRig.camPx + GAME_W + 48;
        entities.step(dt, player, state.hearts, camRevealX, cameraRig.camTarget.x, cullHalfW);

        // Edge-triggered subtle foley & micro-impulse for expressive movement moves (zero allocs)
        const pExt = player as unknown as {
          isRollJumping?: boolean;
          lastVineMantled?: boolean;
          isSideFlipping?: boolean;
          isBackflipping?: boolean;
          isWallJumping?: boolean;
          isMidAirTwirling?: boolean;
          lastWaterSkimmed?: boolean;
        };
        const movePan = clamp((player.getCenterX() / TILE_SIZE - cameraRig.camTarget.x) / 6.5, -0.75, 0.75);
        const audioFlourish = audio as unknown as {
          playMoveFlourish?: (kind: string, pan?: number) => void;
        };

        const curRollJump = Boolean(pExt.isRollJumping);
        if (curRollJump && !prevRollJumping) {
          audioFlourish.playMoveFlourish?.('roll_jump', movePan);
          cameraRig.addImpulse({ fovPunch: 0.22, punchZ: 0.1 }, settings.reducedShake);
        }
        prevRollJumping = curRollJump;

        const curVineMantle = Boolean(pExt.lastVineMantled);
        if (curVineMantle && !prevVineMantled) {
          audioFlourish.playMoveFlourish?.('vine_mantle', movePan);
          cameraRig.addImpulse({ dipVel: 0.18 }, settings.reducedShake);
        }
        prevVineMantled = curVineMantle;

        const curSideFlip = Boolean(pExt.isSideFlipping);
        if (curSideFlip && !prevSideFlipping) {
          audioFlourish.playMoveFlourish?.('side_flip', movePan);
          cameraRig.addImpulse({ dipVel: 0.22, fovPunch: 0.28 }, settings.reducedShake);
        }
        prevSideFlipping = curSideFlip;

        const curBackflip = Boolean(pExt.isBackflipping);
        if (curBackflip && !prevBackflipping) {
          audioFlourish.playMoveFlourish?.('backflip', movePan);
          cameraRig.addImpulse({ dipVel: 0.26, fovPunch: 0.34, punchZ: 0.12 }, settings.reducedShake);
        }
        prevBackflipping = curBackflip;

        const curWallJump = Boolean(pExt.isWallJumping);
        if (curWallJump && !prevWallJumping) {
          audioFlourish.playMoveFlourish?.('wall_jump', movePan);
          hudTrackC.triggerHaptic?.('wall_jump');
          cameraRig.addImpulse({ dipVel: 0.16, fovPunch: 0.24 }, settings.reducedShake);
        }
        prevWallJumping = curWallJump;

        const curTwirl = Boolean(pExt.isMidAirTwirling);
        if (curTwirl && !prevMidAirTwirling) {
          audioFlourish.playMoveFlourish?.('twirl', movePan);
          cameraRig.addImpulse({ dipVel: 0.12, fovPunch: 0.16 }, settings.reducedShake);
        }
        prevMidAirTwirling = curTwirl;

        const curWaterSkim = Boolean(pExt.lastWaterSkimmed);
        if (curWaterSkim && !prevWaterSkimmed) {
          audioFlourish.playMoveFlourish?.('water_skim', movePan);
          hudTrackC.triggerHaptic?.('water_skim');
          const sf = player.getFeet3D();
          particles.emitSplash(sf.x, sf.y + 0.08, ACTOR_Z, 8);
          cameraRig.addImpulse({ dipVel: 0.28, fovPunch: 0.36, punchZ: 0.14 }, settings.reducedShake);
        }
        prevWaterSkimmed = curWaterSkim;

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
        hudTrackC.updateProgress?.(progress, {
          checkpoint: Boolean(entities.getActiveCheckpointSpawn()),
          whimsy: state.wonderActive || state.wonderSeedCollected,
          goal: false,
        });
        const speedEnergy = clamp(Math.abs(player.vx) / 250, 0, 1);
        const dangerBoost = state.hearts === 1 ? 0.32 : 0;
        const targetInt = clamp(0.28 + progress * 0.45 + speedEnergy * 0.22 + dangerBoost, 0.25, 1.0);
        state.musicIntensity += (targetInt - state.musicIntensity) * Math.min(1, dt * 2.0);
        audio.setMusicIntensity(state.musicIntensity);
      } else if (state.phase === 'clear') {
        state.clearTime += dt;
        player.stepVictory(dt, entities);
        entities.advanceVisualsOnly(dt);
        if (pendingClearPayload && !pendingClearShown && state.clearTime >= VICTORY_CELEBRATION_WINDOW_SEC) {
          pendingClearShown = true;
          hud.showStageClear(pendingClearPayload);
        }
      } else {
        entities.advanceVisualsOnly(dt);
        if (player.mixer) player.mixer.update(dt);
      }
    }

    cameraRig.step(
      dt,
      elapsed,
      state.phase,
      state.clearTime,
      player,
      settings.reducedShake,
      state.wonderActive,
    );

    const feet = player.getFeet3D();
    const speedNorm = clamp(Math.hypot(player.vx, player.vy) / 250, 0, 1.4);
    const velAlpha = 1 - Math.exp(-8.0 * dt);
    dampedPlayerVx += (player.vx / 250 - dampedPlayerVx) * velAlpha;
    dampedPlayerVy += (-player.vy / 325 - dampedPlayerVy) * velAlpha;
    updateFoliagePlayerFn?.(feet.x, feet.y, feet.z, speedNorm, dampedPlayerVx, dampedPlayerVy);
    world.updateFoliage?.(elapsed) ?? updateWorldFoliage(world, elapsed);
    world.updateSetpieces?.(elapsed, cameraRig.camTarget.x, cullHalfW);
    updateWorldClouds(world.clouds, dt, elapsed);
    updateWaterTime(world.waterMeshes, elapsed);

    // Continuous rising waterfall plunge mist at visible waterfall lips/bases (0 allocs, 0 extra draw calls!)
    waterfallMistTimer -= dt;
    if (waterfallMistTimer <= 0) {
      waterfallMistTimer = 0.18;
      if (waterfallAnchors && waterfallAnchors.length > 0 && particlesFx.emitWaterfallMist) {
        const mistCullW = Math.max(16.0, cullHalfW);
        for (let i = 0; i < waterfallAnchors.length; i++) {
          const a = waterfallAnchors[i];
          if (Math.abs(a.x - cameraRig.camTarget.x) <= mistCullW) {
            particlesFx.emitWaterfallMist(a.x, a.y + 0.06, a.z + 0.34, a.width, 2);
          }
        }
      }
    }

    particles.update(dt, cameraRig.camTarget.x);
  }

  let rafId = 0;

  function frame(now: number): void {
    if (disposed) return;
    if (diorama.isContextLost?.() || isSwitchingPhase) {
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

    // Stutter-free Auto-Quality Governor: require sustained slowness (>= 120 frames with avgMs > 24.0,
    // i.e., < 41.7 FPS for 2+ seconds, ignoring outlier spikes rawDt > 0.12) and preserve the shadow map
    // so mid-gameplay quality step-downs never stall the WebGL pipeline mid-jump.
    if (!state.paused && !qualityManuallySet && rawDt > 0 && rawDt <= 0.12) {
      govFrames++;
      govTimeAccum += rawDt;
      if (govFrames >= 120) {
        const avgMs = (govTimeAccum / govFrames) * 1000;
        govFrames = 0;
        govTimeAccum = 0;
        if (avgMs > 24.0 && settings.quality !== 'balanced') {
          const nextTier: QualityTier = settings.quality === 'ultra' ? 'high' : 'balanced';
          settings.quality = nextTier;
          settings.gtao = false;
          diorama.setQuality?.(nextTier, { preserveShadowMap: true });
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

    if (!state.paused && !isSwitchingPhase) {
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
      cameraRig.applyRenderAlpha(alpha);
    }

    composer.render();
    rafId = requestAnimationFrame(frame);
  }

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    if (deferredAudioTimer !== null) {
      clearTimeout(deferredAudioTimer);
      deferredAudioTimer = null;
    }
    if (deferredAudioIdleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(deferredAudioIdleId);
      deferredAudioIdleId = null;
    }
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
