/**
 * Real-Time 3D Clay Diorama Viewport & Playtest Engine for Super Mango Whimsy Studio.
 */
import * as THREE from 'three';
import { AudioManager } from '../audio/audioManager';
import { createSharedGltfLoader } from '../core/assetLoader';
import {
  BASE_CAM_OFFSET_Y,
  BASE_CAM_OFFSET_Z,
  BASE_TARGET_Y,
  CameraRig,
  LIVE_CAM_YAW_DEG,
} from '../core/cameraRig';
import { InputController } from '../core/input';
import { SandboxEntities } from '../gameplay/entities/index';
import { ParticleSystem } from '../gameplay/particles';
import { ACTOR_Z, MangoPlayer } from '../gameplay/player';
import { ALL_ASSETS_PRELOAD_LEVEL, createBlankLevel } from '../level/codec';
import { FLOOR_Y, GAME_W, TILE_SIZE, effectiveSpawn, worldWidthPx } from '../level/coordinates';
import type { LevelData, LightingPreset, QualityTier } from '../level/types';
import { PhysicsWorld } from '../physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../physics/validator';
import { createDioramaScene, type DioramaSceneHandle } from '../render/dioramaScene';
import { createDioramaComposer, type DioramaComposerHandle } from '../render/postProcess';
import { updateWaterTime } from '../render/waterShader';
import {
  buildSandboxWorld,
  updateWorldClouds,
  updateWorldFoliage,
  type SandboxWorldHandle,
  type WaterGapAnchor,
} from '../render/worldBuilder';
import type { GhostPoint } from './state';

const FIXED_DT = 1 / 60;
const MAX_HEARTS = 3;
const GHOST_SAMPLE_INTERVAL_SEC = 1 / 15; // ~66.7ms (15Hz)
const STATS_EMIT_INTERVAL_SEC = 0.08; // ~12Hz DOM telemetry throttle
const SYNC_DEBOUNCE_MS = 220;
const SOFTWARE_IDLE_RENDER_INTERVAL_MS = 160;

export interface PlaytestStatsPayload {
  hearts: number;
  coins: number;
  timeSec: number;
  xPx: number;
  yPx: number;
  wonder: boolean;
  cleared?: boolean;
}

export interface Viewport3DCallbacks {
  onReady?: () => void;
  onStatusChange?: (status: 'loading' | 'ready' | 'error', detail?: string) => void;
  onPlaytestStats?: (stats: PlaytestStatsPayload) => void;
  onPlaytestStopped?: (ghost: GhostPoint[], cleared: boolean) => void;
  onStageCleared?: (timeSec: number, coinsCollected: number, totalCoins: number) => void;
  onPreviewCameraChange?: (camCenterXPx: number) => void;
  onToast?: (msg: string, variant?: 'default' | 'ok' | 'warn') => void;
}

export interface Viewport3DStats {
  programCount: number;
  geometries: number;
  textures: number;
  tris: number;
  calls: number;
  isReady: boolean;
  isPlaying: boolean;
  lightingPreset: LightingPreset;
  contextLost: boolean;
  wonderPreview: boolean;
  status: 'loading' | 'ready' | 'error';
  cameraX: number;
  zoom: number;
  ghostPoints: number;
  rebuildCount: number;
}

interface DioramaFxHandle {
  triggerSparkleRush?: (intensity?: number) => void;
  setWonderOrigin?: (x: number, y: number) => void;
  triggerAccentGlow?: (
    x: number,
    y: number,
    z?: number,
    colorHex?: number,
    radius?: number,
    duration?: number,
  ) => void;
}

interface ParticlesFxHandle {
  emitWonderPetalBurst?: (x: number, y: number, z: number, count?: number) => void;
  emitWaterfallMist?: (x: number, y: number, z: number, width?: number, count?: number) => void;
  prewarmWaterfallMist?: (anchors: readonly WaterGapAnchor[]) => void;
  handleContextRestored?: () => void;
}

interface PlaytestRuntimeState {
  phase: 'playing' | 'clear';
  hearts: number;
  maxHearts: number;
  lives: number;
  score: number;
  scorePerLife: number;
  nextLifeScore: number;
  elapsedPlaySec: number;
  clearTime: number;
  hitstopTimer: number;
  wonderActive: boolean;
  wonderSeedCollected: boolean;
  cleared: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function probeWebGL2Available(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Interactive 3D Clay Diorama Viewport + Live Playtest Engine for Studio.
 */
export class StudioViewport3D {
  private readonly _container: HTMLElement;
  private readonly _audio: AudioManager | null;
  private readonly _callbacks: Viewport3DCallbacks;
  private readonly _canvas: HTMLCanvasElement;

  private _diorama: DioramaSceneHandle | null = null;
  private _composer: DioramaComposerHandle | null = null;
  private _particles: ParticleSystem | null = null;
  private _entities: SandboxEntities | null = null;
  private _player: MangoPlayer | null = null;
  private _cameraRig: CameraRig | null = null;
  private _inputCtrl: InputController | null = null;
  private _world: SandboxWorldHandle | null = null;
  private _physics: PhysicsWorld | null = null;
  private _gltfLoader: ReturnType<typeof createSharedGltfLoader> | null = null;
  private _texLoader: THREE.TextureLoader | null = null;

  private _quality: QualityTier = 'high';
  private _lightingPreset: LightingPreset = 'sunny';
  private _wonderPreview = false;
  private _status: 'loading' | 'ready' | 'error' = 'loading';
  private _isReady = false;
  private _isPlaying = false;
  private _disposed = false;

  private _currentLevel: LevelData = createBlankLevel();
  private _builtWorldKey = '';
  private _queuedLevel: LevelData | null = null;
  private _syncTimer: ReturnType<typeof setTimeout> | null = null;
  private _rebuildSeq = 0;
  private _rebuildInFlight: Promise<void> | null = null;
  private _pendingRebuildAfterCurrent: { level: LevelData; seq: number } | null = null;
  private _rebuildCount = 0;
  private _rebuildingScene = false;
  private _isSoftwareGl = false;
  private _previewDirty = true;
  private _lastSoftwareRenderMs = 0;

  private _worldWPx = GAME_W * 4;
  private _interiorWaterfallXs: number[] = [];
  private _waterfallAnchors: readonly WaterGapAnchor[] = [];
  private _waterfallMistTimer = 0;
  private _dampedPlayerVx = 0;
  private _dampedPlayerVy = 0;

  // Preview camera state (2D px focus + zoom + drag scrub)
  private _previewTargetX = 200;
  private _previewCurrentX = 200;
  private _previewZoom = 1.0;
  private _previewYawDeg = LIVE_CAM_YAW_DEG;
  private _dragActive = false;
  private _dragPointerId = -1;
  private _dragLastClientX = 0;

  // Playtest state & ghost capture
  private _playtestStartPos: { x: number; y: number } | null = null;
  private _ghostTrail: GhostPoint[] = [];
  private _lastGhostSampleSec = -1;
  private _lastStatsEmitSec = -1;
  private _playState: PlaytestRuntimeState = {
    phase: 'playing',
    hearts: 3,
    maxHearts: MAX_HEARTS,
    lives: 3,
    score: 0,
    scorePerLife: 1000,
    nextLifeScore: 1000,
    elapsedPlaySec: 0,
    clearTime: 0,
    hitstopTimer: 0,
    wonderActive: false,
    wonderSeedCollected: false,
    cleared: false,
  };

  // Loop & size tracking
  private _rafId = 0;
  private _lastTs = 0;
  private _elapsed = 0;
  private _accumulator = 0;
  private _viewportW = 0;
  private _viewportH = 0;
  private _resizeObserver: ResizeObserver | null = null;

  private readonly _initPromise: Promise<void>;

  constructor(container: HTMLElement, audio: AudioManager | null, callbacks: Viewport3DCallbacks = {}) {
    this._container = container;
    this._audio = audio;
    this._callbacks = callbacks;

    this._canvas = document.createElement('canvas');
    this._canvas.className = 'studio-viewport3d-canvas';
    this._canvas.tabIndex = 0;
    this._canvas.style.width = '100%';
    this._canvas.style.height = '100%';
    this._canvas.style.display = 'block';
    this._canvas.style.outline = 'none';
    this._canvas.style.touchAction = 'none';
    this._container.appendChild(this._canvas);

    this._bindDomEvents();
    this._initPromise = this._init();
  }

  init(): Promise<void> {
    return this._initPromise;
  }

  whenReady(): Promise<void> {
    return this._initPromise;
  }

  isReady(): boolean {
    return this._isReady;
  }

  isPlaying(): boolean {
    return this._isPlaying;
  }

  isSynced(): boolean {
    if (this._disposed || !this._isReady) return false;
    if (this._syncTimer !== null || this._rebuildInFlight !== null || this._rebuildingScene) {
      return false;
    }
    const latest = this._queuedLevel ?? this._currentLevel;
    return this._computeWorldSignature(latest) === this._builtWorldKey;
  }

  async waitSynced(): Promise<void> {
    await this._initPromise;
    if (this._disposed || !this._isReady) return;
    if (this._syncTimer !== null) {
      clearTimeout(this._syncTimer);
      this._syncTimer = null;
      const latest = this._queuedLevel;
      if (latest && !this._isPlaying && this._computeWorldSignature(latest) !== this._builtWorldKey) {
        this._scheduleRebuild(latest, this._rebuildSeq);
      }
    }
    while (this._rebuildInFlight && !this._disposed) {
      await this._rebuildInFlight;
    }
  }

  private _detectSoftwareGl(renderer: THREE.WebGLRenderer): boolean {
    try {
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const unmasked = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') : '';
      const vendor = ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? '') : '';
      const rendererStr = String(gl.getParameter(gl.RENDERER) ?? '');
      return /swiftshader|llvmpipe|softpipe/i.test(`${unmasked} ${vendor} ${rendererStr}`);
    } catch {
      return false;
    }
  }

  private _markPreviewDirty(): void {
    this._previewDirty = true;
  }

  private _setStatus(status: 'loading' | 'ready' | 'error', detail?: string): void {
    this._status = status;
    this._callbacks.onStatusChange?.(status, detail);
  }

  private _bindDomEvents(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => {
        this.syncSize();
      });
      this._resizeObserver.observe(this._container);
    }
    window.addEventListener('resize', this._onWindowResize);
    window.addEventListener('keydown', this._onWindowKeyDown);
    this._canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    this._canvas.addEventListener('wheel', this._onWheel, { passive: false });
  }

  private _unbindDomEvents(): void {
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    window.removeEventListener('resize', this._onWindowResize);
    window.removeEventListener('keydown', this._onWindowKeyDown);
    this._canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this._canvas.removeEventListener('wheel', this._onWheel);
  }

  private readonly _onWindowResize = (): void => {
    this.syncSize();
  };

  private readonly _onPointerDown = (e: PointerEvent): void => {
    if (this._disposed) return;
    if (!this._isPlaying && e.button === 0) {
      this._dragActive = true;
      this._dragPointerId = e.pointerId;
      this._dragLastClientX = e.clientX;
      this._canvas.style.cursor = 'grabbing';
      try {
        this._canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
    }
    this._canvas.focus({ preventScroll: true });
  };

  private readonly _onPointerMove = (e: PointerEvent): void => {
    if (!this._dragActive || e.pointerId !== this._dragPointerId || this._isPlaying) return;
    const dx = e.clientX - this._dragLastClientX;
    this._dragLastClientX = e.clientX;
    const pxPerScreenPx = (GAME_W / Math.max(320, this._viewportW || 640)) / this._previewZoom;
    const nextX = clamp(this._previewTargetX - dx * pxPerScreenPx * 1.15, 0, Math.max(GAME_W, this._worldWPx));
    this._previewTargetX = nextX;
    this._markPreviewDirty();
    this._callbacks.onPreviewCameraChange?.(nextX);
  };

  private readonly _onPointerUp = (e: PointerEvent): void => {
    if (!this._dragActive || e.pointerId !== this._dragPointerId) return;
    this._dragActive = false;
    this._dragPointerId = -1;
    this._canvas.style.cursor = this._isPlaying ? 'default' : 'grab';
    try {
      if (this._canvas.hasPointerCapture(e.pointerId)) {
        this._canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  private readonly _onWheel = (e: WheelEvent): void => {
    if (this._disposed || this._isPlaying) return;
    e.preventDefault();
    const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
    if (horiz) {
      const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const nextX = clamp(
        this._previewTargetX + rawDelta * (0.45 / this._previewZoom),
        0,
        Math.max(GAME_W, this._worldWPx),
      );
      this._previewTargetX = nextX;
      this._markPreviewDirty();
      this._callbacks.onPreviewCameraChange?.(nextX);
    } else {
      const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      this._previewZoom = clamp(this._previewZoom * factor, 0.62, 1.65);
      this._markPreviewDirty();
    }
  };

  private readonly _onWindowKeyDown = (e: KeyboardEvent): void => {
    if (this._disposed || !this._isPlaying) return;
    if (isTypingElement(e.target)) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      this.stopPlaytest();
    } else if (e.code === 'KeyR' && !e.repeat && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      this._retryPlaytest();
    }
  };

  private async _init(): Promise<void> {
    this._setStatus('loading', 'Initializing 3D clay diorama...');
    if (!probeWebGL2Available()) {
      this._setStatus('error', 'WebGL2 unavailable in this browser context.');
      return;
    }

    try {
      const initLevel = structuredClone(this._queuedLevel ?? this._currentLevel);
      this._lightingPreset = initLevel.defaultLighting ?? this._lightingPreset ?? 'sunny';
      this._currentLevel = initLevel;
      this._worldWPx = worldWidthPx(initLevel);
      this._previewTargetX = clamp(effectiveSpawn(initLevel).x + 96, 160, Math.max(GAME_W, this._worldWPx));
      this._previewCurrentX = this._previewTargetX;

      const diorama = createDioramaScene(this._canvas, {
        isShotMode: false,
        quality: this._quality,
        preset: this._lightingPreset,
        onContextLost: () => {
          if (this._isPlaying) {
            this.stopPlaytest();
          }
          this._callbacks.onToast?.('3D graphics context paused - restoring...', 'warn');
        },
        onContextRestored: () => {
          this._handleContextRestored();
        },
      });
      this._diorama = diorama;
      this._isSoftwareGl = this._detectSoftwareGl(diorama.renderer);
      diorama.renderer.debug.checkShaderErrors = Boolean(import.meta.env.DEV);

      const { renderer, scene, camera } = diorama;
      const composer = createDioramaComposer(renderer, scene, camera, {
        quality: this._quality,
      });
      this._composer = composer;
      composer.setEffectToggles?.({ gtao: false, dof: true, bloom: true });

      const particles = new ParticleSystem(scene);
      this._particles = particles;

      const loadingManager = new THREE.LoadingManager();
      const gltfLoader = createSharedGltfLoader(loadingManager);
      const texLoader = new THREE.TextureLoader(loadingManager);
      this._gltfLoader = gltfLoader;
      this._texLoader = texLoader;

      const cameraRig = new CameraRig({
        camera,
        worldWidthPx: this._worldWPx,
        goalStarPos: initLevel.last_star ?? null,
        focusZ: ACTOR_Z,
        lookaheadOverrides: initLevel.physics,
        updateShadowFocus: (x, y) => diorama.updateShadowFocus(x, y),
        setFocusDistance: (dist) => composer.setFocusDistance(dist),
      });
      this._cameraRig = cameraRig;

      const inputCtrl = new InputController({
        isPaused: () => !this._isPlaying || this._disposed,
        onGameplayActivity: () => {
          this._audio?.unlock?.();
        },
      });
      this._inputCtrl = inputCtrl;

      const entities = this._createEntities(scene, particles);
      this._entities = entities;

      const player = this._createPlayer(scene, particles);
      this._player = player;

      this._setStatus('loading', 'Preloading sculpted 3D clay cast...');

      // Preload EVERY sculpted clay entity GLB + Mango GLB once so edits never stall!
      await Promise.all([
        entities.loadAssets(gltfLoader, texLoader, ALL_ASSETS_PRELOAD_LEVEL),
        player.loadModel(gltfLoader),
      ]);

      if (this._disposed) {
        this._cleanupInstances();
        return;
      }

      // Use any fresher queued level that arrived while preloading
      const buildSource = structuredClone(this._queuedLevel ?? initLevel);
      this._queuedLevel = null;
      if (this._syncTimer !== null) {
        clearTimeout(this._syncTimer);
        this._syncTimer = null;
      }

      await this._buildWorldAndEntities(buildSource);
      if (this._disposed) {
        this._cleanupInstances();
        return;
      }

      this.syncSize(true);
      await this._warmUpShaders();
      if (this._disposed) {
        this._cleanupInstances();
        return;
      }

      this._isReady = true;
      this._canvas.style.cursor = 'grab';
      this._setStatus('ready');
      this._callbacks.onReady?.();

      this._lastTs = performance.now();
      this._rafId = requestAnimationFrame(this._frame);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Failed to initialize 3D Viewport');
      console.error('[StudioViewport3D] init failed:', err);
      this._setStatus('error', msg);
    }
  }

  private _createEntities(scene: THREE.Scene, particles: ParticleSystem): SandboxEntities {
    const dioramaFx = this._diorama as unknown as DioramaFxHandle | null;
    const entities = new SandboxEntities(scene, {
      physics: null,
      particles,
      audio: this._audio,
      callbacks: {
        onCoinCollected: (amount: number) => {
          if (!this._isPlaying) return;
          this._playState.score += amount;
          if (this._playState.score >= this._playState.nextLifeScore) {
            this._playState.lives += 1;
            this._playState.nextLifeScore += this._playState.scorePerLife;
            this._audio?.playExtraLife?.();
          }
          this._emitPlaytestStats(true);
        },
        onEnemyStomped: (combo: number, points: number) => {
          if (!this._isPlaying) return;
          this._playState.score += points;
          this._playState.hitstopTimer = Math.max(
            this._playState.hitstopTimer,
            Math.min(0.052, 0.034 + combo * 0.004),
          );
          this._cameraRig?.addImpulse(
            {
              punchZ: 0.18,
              dipVel: -(0.36 + Math.min(0.18, combo * 0.05)),
              fovPunch: 0.32 + Math.min(0.35, combo * 0.08),
              shake: 0.045,
            },
            false,
          );
          if (combo >= 2) {
            dioramaFx?.triggerSparkleRush?.(Math.min(1.0, 0.45 + combo * 0.15));
          }
        },
        onCheckpointReached: () => {
          if (!this._isPlaying) return;
          this._cameraRig?.addImpulse({ dipVel: 0.16, fovPunch: 0.24 }, false);
          dioramaFx?.triggerSparkleRush?.(0.65);
          this._callbacks.onToast?.('Checkpoint Reached!', 'ok');
        },
        onHealthStarCollected: (_pos?: unknown, wasFullHealth?: boolean) => {
          if (!this._isPlaying) return;
          if (wasFullHealth || this._playState.hearts >= this._playState.maxHearts) {
            this._playState.score += 300;
          } else {
            this._playState.hearts = Math.min(this._playState.maxHearts, this._playState.hearts + 1);
          }
          this._emitPlaytestStats(true);
        },
        onWonderCoinCollected: (_id: number, collected: number, total: number) => {
          if (!this._isPlaying) return;
          this._playState.score += 500;
          this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.03);
          this._cameraRig?.addImpulse({ punchZ: 0.16, dipVel: 0.2, fovPunch: 0.42 }, false);
          this._audio?.playWhimsyCoin?.(collected, total);
          dioramaFx?.triggerSparkleRush?.(0.55);
          this._callbacks.onToast?.(`Whimsy Coin ${collected}/${total}!`, 'ok');
          this._emitPlaytestStats(true);
        },
        onWonderBudTriggered: (reward: 'coins' | 'bounce' | 'sparkle') => {
          if (!this._isPlaying || !this._player) return;
          if (reward === 'coins') {
            this._playState.score += 500;
            this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.024);
          } else if (reward === 'sparkle') {
            this._playState.score += 300;
            this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.024);
          } else {
            this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.032);
            this._cameraRig?.addImpulse({ punchZ: 0.3, dipVel: 0.46, fovPunch: 0.48 }, false);
          }
          const budC3 = this._player.getCenter3D();
          dioramaFx?.triggerAccentGlow?.(budC3.x, budC3.y, ACTOR_Z, 0xffe066, 2.8, 0.55);
          dioramaFx?.triggerSparkleRush?.(0.45);
          this._emitPlaytestStats(true);
        },
        onWonderFlowerCollected: () => {
          if (!this._isPlaying || !this._player) return;
          this._playState.wonderActive = true;
          this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.052);
          this._cameraRig?.addImpulse({ punchZ: 0.32, dipVel: 0.26, fovPunch: 1.15, shake: 0.08 }, false);
          const wf3 = this._player.getCenter3D();
          dioramaFx?.setWonderOrigin?.(wf3.x, wf3.y);
          dioramaFx?.triggerAccentGlow?.(wf3.x, wf3.y, 0, 0x48f0ff, 4.2, 0.9);
          this._diorama?.setWonderMode(true, 1);
          dioramaFx?.triggerSparkleRush?.(0.85);
          this._audio?.setWonderTempo?.(true);
          this._emitPlaytestStats(true);
        },
        onWonderSeedCollected: () => {
          if (!this._isPlaying || !this._player) return;
          this._playState.wonderActive = false;
          this._playState.wonderSeedCollected = true;
          this._playState.score += 1000;
          this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.046);
          const ws3 = this._player.getCenter3D();
          dioramaFx?.triggerAccentGlow?.(ws3.x, ws3.y, 0, 0xffe478, 4.0, 0.85);
          this._diorama?.setWonderMode(false, 0);
          dioramaFx?.triggerSparkleRush?.(1.0);
          this._audio?.setWonderTempo?.(false);
          this._emitPlaytestStats(true);
        },
        onLastStarCollected: () => {
          if (!this._isPlaying || !this._player || !this._entities) return;
          if (this._playState.phase === 'clear') return;
          this._playState.phase = 'clear';
          this._playState.cleared = true;
          this._playState.clearTime = 0;
          this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.06);
          this._recordGhostSample(true);
          const goal3 = this._player.getCenter3D();
          dioramaFx?.triggerAccentGlow?.(goal3.x, goal3.y + 0.3, 0, 0xffe26a, 4.6, 1.1);
          dioramaFx?.triggerSparkleRush?.(1.0);
          this._audio?.setSawProximity?.(0, 0);
          this._audio?.setWaterfallProximity?.(0, 0);
          this._audio?.playWin?.();
          this._player.startVictoryCelebration();
          this._emitPlaytestStats(true);
          this._callbacks.onStageCleared?.(
            this._playState.elapsedPlaySec,
            this._entities.getCollectedCoinsCount(),
            this._entities.getTotalCoins(),
          );
        },
        onPlayerDamaged: (srcCx: number) => {
          if (!this._isPlaying || !this._player) return;
          if (
            this._playState.phase !== 'playing' ||
            this._player.hurtTimer > 0 ||
            this._player.isDrowning
          ) {
            return;
          }
          this._playState.hearts = Math.max(0, this._playState.hearts - 1);
          this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.055);
          this._player.applyKnockbackAndHurt(srcCx, true);
          this._cameraRig?.setShake(0.24, false);
          this._emitPlaytestStats(true);
          if (this._playState.hearts <= 0) {
            this._respawnOrRetryInPlaytest();
          }
        },
      },
    });
    return entities;
  }

  private _createPlayer(scene: THREE.Scene, particles: ParticleSystem): MangoPlayer {
    const dioramaFx = this._diorama as unknown as DioramaFxHandle | null;
    return new MangoPlayer(scene, {
      physics: null,
      particles,
      audio: this._audio,
      callbacks: {
        onLand: (strength: number) => {
          if (!this._isPlaying) return;
          this._cameraRig?.addImpulse({ dipVel: -0.72 * strength }, false);
        },
        onGroundPound: (feet, impactCx, impactCy, shockRadiusPx) => {
          if (!this._isPlaying || !this._player || !this._entities) return;
          this._playState.hitstopTimer = Math.max(this._playState.hitstopTimer, 0.045);
          this._cameraRig?.addImpulse({ dipVel: -1.12, fovPunch: 1.05, shake: 0.16 }, false);
          const pFeet = this._player.getFeet3D();
          const gx = typeof feet?.x === 'number' ? feet.x : pFeet.x;
          const gy = typeof feet?.y === 'number' ? feet.y : pFeet.y;
          const gz = typeof feet?.z === 'number' ? feet.z : pFeet.z;
          dioramaFx?.triggerAccentGlow?.(gx, gy + 0.2, gz, 0xffe066, 3.2, 0.55);
          this._world?.triggerFoliageImpulse?.(gx, gy, gz, 1.0);

          const cx = typeof impactCx === 'number' ? impactCx : (feet?.cx ?? this._player.getCenterX());
          const cy = typeof impactCy === 'number' ? impactCy : (feet?.cy ?? this._player.getFeetY());
          const radius = typeof shockRadiusPx === 'number' ? shockRadiusPx : (feet?.shockRadiusPx ?? 76);
          if (radius > 0) {
            const entExt = this._entities as unknown as {
              handleGroundPoundShockwave?: (x: number, y: number, r?: number) => number;
            };
            const popped = entExt.handleGroundPoundShockwave?.(cx, cy, radius) ?? 0;
            if (popped > 0) {
              this._playState.score += popped * 500;
              this._emitPlaytestStats(true);
            }
          }
        },
        onBounce: (padIndex: number, tier: string) => {
          if (!this._isPlaying) return;
          this._entities?.triggerBouncepad(padIndex);
          const isHigh = tier === 'high';
          const isMed = tier === 'medium';
          this._playState.hitstopTimer = Math.max(
            this._playState.hitstopTimer,
            isHigh ? 0.036 : isMed ? 0.028 : 0.02,
          );
          this._cameraRig?.addImpulse(
            {
              punchZ: isHigh ? 0.44 : isMed ? 0.3 : 0.18,
              dipVel: isHigh ? 0.66 : isMed ? 0.5 : 0.36,
              fovPunch: isHigh ? 0.95 : isMed ? 0.52 : 0.24,
            },
            false,
          );
        },
        onSplashStart: () => {
          if (!this._isPlaying) return;
          this._cameraRig?.setShake(0.18, false);
          this._audio?.playHurt?.();
        },
        onFellInGap: () => {
          if (!this._isPlaying || this._playState.phase !== 'playing') return;
          this._respawnOrRetryInPlaytest();
        },
      },
    });
  }

  private _disablePointLights(): void {
    const scene = this._diorama?.scene;
    if (!scene) return;
    scene.traverse((obj) => {
      if ((obj as THREE.PointLight).isPointLight) {
        obj.visible = false;
      }
    });
  }

  private _prewarmMist(): void {
    if (!this._particles || this._waterfallAnchors.length === 0) return;
    (this._particles as unknown as ParticlesFxHandle).prewarmWaterfallMist?.(this._waterfallAnchors);
  }

  private async _buildWorldAndEntities(rawLevel: LevelData, seq?: number): Promise<void> {
    const diorama = this._diorama;
    const entities = this._entities;
    const player = this._player;
    const gltfLoader = this._gltfLoader;
    const texLoader = this._texLoader;
    if (!diorama || !entities || !player || !gltfLoader || !texLoader) return;

    const clonedInput = structuredClone(rawLevel);
    const nextPhysics = await PhysicsWorld.create(clonedInput);
    const validated = validateAndResolveWorldVolumes(clonedInput, nextPhysics);
    const nextLevel = validated.level;

    if (this._disposed || (typeof seq === 'number' && seq !== this._rebuildSeq)) {
      nextPhysics.dispose();
      return;
    }

    // Tear down previous world/entities BEFORE building next so _sharedHeroAtlasCache is cleanly refreshed.
    // _rebuildingScene guards _frame() against rendering an empty sky dome mid-transition.
    const prevRebuilding = this._rebuildingScene;
    this._rebuildingScene = true;
    try {
      entities.clearLevel();
      this._world?.dispose();
      this._world = null;
      this._physics?.dispose();
      this._physics = null;

      const [nextWorld] = await Promise.all([
        buildSandboxWorld(diorama.scene, nextLevel, gltfLoader, texLoader),
        // Refreshes _heroPropsAtlas cleanly after world.dispose() while all 24 GLBs stay hot-cached
        entities.loadAssets(gltfLoader, texLoader, ALL_ASSETS_PRELOAD_LEVEL),
      ]);

      if (this._disposed) {
        nextWorld.dispose();
        nextPhysics.dispose();
        return;
      }

      this._physics = nextPhysics;
      this._world = nextWorld;
      this._currentLevel = nextLevel;
      this._builtWorldKey = this._computeWorldSignature(rawLevel);
      this._rebuildCount += 1;

      this._worldWPx = worldWidthPx(nextLevel);
      this._waterfallAnchors = nextWorld.waterGapAnchors ?? [];
      this._interiorWaterfallXs = (nextLevel.floor_gaps || [])
        .filter((gx) => gx > 0)
        .map((gx) => (gx + 16) / TILE_SIZE);

      diorama.invalidateSceneCache?.();
      if (nextLevel.defaultLighting && nextLevel.defaultLighting !== this._lightingPreset) {
        this._lightingPreset = nextLevel.defaultLighting;
        diorama.setLightingPreset(this._lightingPreset);
      }

      entities.physics = nextPhysics;
      player.physicsWorld = nextPhysics;

      entities.buildLevel(nextLevel);
      this._disablePointLights();
      player.configureLevel(nextLevel);

      this._cameraRig?.setWorldBounds(this._worldWPx, nextLevel.last_star ?? null, nextLevel.physics);

      if (this._viewportW >= 16 && this._viewportH >= 16) {
        nextWorld.setViewportAspect?.(this._viewportW / this._viewportH);
      }

      this._particles?.clearDynamic();
      this._prewarmMist();

      const activeWonder = this._isPlaying ? this._playState.wonderActive : this._wonderPreview;
      entities.setWonderActive(activeWonder);
      diorama.setWonderMode(activeWonder, activeWonder ? 1 : 0, true);

      entities.setCullingEnabled(true);
      const focusX3 = this._previewCurrentX / TILE_SIZE;
      (entities as { _applyOffscreenCulling?: (x: number, d?: number) => void })._applyOffscreenCulling?.(
        focusX3,
        Math.max(7.2, 8.5 / this._previewZoom),
      );
      this._markPreviewDirty();
    } finally {
      this._rebuildingScene = prevRebuilding;
    }
  }

  private async _warmUpShaders(): Promise<void> {
    const diorama = this._diorama;
    const composer = this._composer;
    const entities = this._entities;
    const particles = this._particles;
    if (!diorama || !composer || !entities || !particles) return;

    const { renderer, scene, camera } = diorama;
    const pFx = particles as unknown as ParticlesFxHandle;
    particles.emitDust(4.35, -12, ACTOR_Z, 1, 0.8);
    particles.emitSparkle(4.35, -12, ACTOR_Z, 1, 0xffd23f);
    particles.emitSplash(4.35, -12, ACTOR_Z, 1);
    particles.emitGlint(4.35, -12, ACTOR_Z, 0xfff5b0, 0.2);
    particles.emitShockwave(4.35, -12, ACTOR_Z, 0xfff099, 0.5);
    particles.emitWaterRipple(4.35, -12, ACTOR_Z, 1, 0.4);
    particles.emitWoodDust(4.35, -12, ACTOR_Z, 1);
    particles.emitPopup(4.35, -12, ACTOR_Z, '+100', '#ffe252', 0.9);
    pFx.emitWonderPetalBurst?.(4.35, -12, ACTOR_Z, 4);
    pFx.emitWaterfallMist?.(4.35, -12, ACTOR_Z, 1.0, 2);
    particles.update(FIXED_DT, 4.35);

    entities.setCullingEnabled(false);
    (scene.userData as { prewarmWhimsyShaders?: () => void }).prewarmWhimsyShaders?.();

    const savedHidden: THREE.Object3D[] = [];
    scene.traverse((obj) => {
      if ((obj as THREE.PointLight).isPointLight) {
        obj.visible = false;
        return;
      }
      if (!obj.visible) {
        savedHidden.push(obj);
        obj.visible = true;
      }
    });
    scene.updateMatrixWorld(true);

    const warmupRT = composer.getSceneRenderTarget?.() ?? null;
    let compileTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      if (warmupRT) renderer.setRenderTarget(warmupRT);
      if (typeof renderer.compileAsync === 'function') {
        await Promise.race([
          Promise.resolve(renderer.compileAsync(scene, camera)),
          new Promise<never>((_, reject) => {
            compileTimer = setTimeout(() => reject(new Error('compileAsync timeout')), 10000);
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

    if (this._disposed) return;

    // Warm Wonder + daylight composer path once if viewport has non-zero size
    if (this._viewportW >= 16 && this._viewportH >= 16) {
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
      this._applyPreviewCameraPose();
      diorama.setWonderMode(true, 1, true);
      composer.render();
      for (let i = 0; i < savedFrustumCulled.length; i++) {
        savedFrustumCulled[i].frustumCulled = true;
      }
      diorama.setWonderMode(this._wonderPreview, this._wonderPreview ? 1 : 0, true);
      composer.render();
    }

    for (let i = 0; i < savedHidden.length; i++) {
      savedHidden[i].visible = false;
    }
    particles.clearDynamic();
    this._prewarmMist();
    entities.setCullingEnabled(true);
    (entities as { _applyOffscreenCulling?: (x: number, d?: number) => void })._applyOffscreenCulling?.(
      this._previewCurrentX / TILE_SIZE,
      Math.max(7.2, 8.5 / this._previewZoom),
    );
  }

  private _handleContextRestored(): void {
    const diorama = this._diorama;
    const composer = this._composer;
    if (!diorama || !composer) return;
    composer.handleContextRestored?.();
    (this._particles as unknown as ParticlesFxHandle | null)?.handleContextRestored?.();
    this.syncSize(true);
    diorama.setLightingPreset(this._lightingPreset);
    composer.setEffectToggles({ gtao: false, dof: true, bloom: true });
    this._disablePointLights();
    if (this._viewportW >= 16 && this._viewportH >= 16) {
      diorama.updateShadowFocus(this._previewCurrentX / TILE_SIZE, 2.0);
      composer.render();
    }
    this._markPreviewDirty();
    this._callbacks.onToast?.('3D graphics restored!', 'ok');
  }

  private _computeWorldSignature(level: LevelData): string {
    // Exclude purely textual/meta fields so typing in Name/Description never triggers 3D terrain rebuilds
    const {
      name: _name,
      description: _desc,
      phaseCode: _phaseCode,
      difficulty: _diff,
      par_time: _par,
      world: _world,
      defaultLighting: _lighting,
      ...structural
    } = level;
    return JSON.stringify(structural);
  }

  syncLevel(level: LevelData): void {
    if (this._disposed) return;
    const snapshot = structuredClone(level);
    this._queuedLevel = snapshot;

    if (snapshot.defaultLighting && snapshot.defaultLighting !== this._lightingPreset) {
      this.setLightingPreset(snapshot.defaultLighting);
    }

    if (!this._isReady || this._isPlaying) {
      return;
    }

    if (this._syncTimer !== null) {
      clearTimeout(this._syncTimer);
    }
    const targetSeq = ++this._rebuildSeq;
    this._syncTimer = setTimeout(() => {
      this._syncTimer = null;
      const latest = this._queuedLevel;
      if (!latest || this._disposed || this._isPlaying) return;
      if (this._computeWorldSignature(latest) === this._builtWorldKey) {
        this._cameraRig?.setWorldBounds(worldWidthPx(latest), latest.last_star ?? null, latest.physics);
        return;
      }
      this._scheduleRebuild(latest, targetSeq);
    }, SYNC_DEBOUNCE_MS);
  }

  private _scheduleRebuild(level: LevelData, seq: number): void {
    if (this._disposed) return;
    if (this._rebuildInFlight) {
      this._pendingRebuildAfterCurrent = { level, seq };
      return;
    }
    const run = async () => {
      this._rebuildingScene = true;
      if (this._isReady) {
        this._setStatus('loading', 'Building 3D...');
      }
      try {
        let nextJob: { level: LevelData; seq: number } | null = { level, seq };
        while (nextJob && !this._disposed) {
          const job = nextJob;
          this._pendingRebuildAfterCurrent = null;
          if (job.seq === this._rebuildSeq) {
            await this._buildWorldAndEntities(job.level, job.seq);
          }
          nextJob = this._pendingRebuildAfterCurrent;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || 'Failed to rebuild 3D viewport');
        console.error('[StudioViewport3D] rebuild failed:', err);
        if (!this._disposed) {
          this._setStatus('error', msg);
        }
        return;
      } finally {
        this._rebuildingScene = false;
        this._markPreviewDirty();
      }
      if (!this._disposed && this._isReady) {
        this._setStatus('ready');
      }
    };
    this._rebuildInFlight = run().finally(() => {
      this._rebuildInFlight = null;
    });
  }

  private async _ensureLatestLevelBuilt(level: LevelData): Promise<void> {
    if (this._syncTimer !== null) {
      clearTimeout(this._syncTimer);
      this._syncTimer = null;
    }
    this._queuedLevel = null;
    if (this._rebuildInFlight) {
      this._pendingRebuildAfterCurrent = null;
      await this._rebuildInFlight;
    }
    const sig = this._computeWorldSignature(level);
    if (sig !== this._builtWorldKey) {
      const seq = ++this._rebuildSeq;
      this._rebuildingScene = true;
      if (this._isReady) {
        this._setStatus('loading', 'Building 3D...');
      }
      try {
        await this._buildWorldAndEntities(level, seq);
      } finally {
        this._rebuildingScene = false;
        this._markPreviewDirty();
      }
      if (!this._disposed && this._isReady) {
        this._setStatus('ready');
      }
    }
  }

  setLightingPreset(preset: LightingPreset): void {
    this._lightingPreset = preset;
    this._diorama?.setLightingPreset(preset);
    this._markPreviewDirty();
  }

  setWonderPreview(enabled: boolean): void {
    this._wonderPreview = Boolean(enabled);
    if (!this._isPlaying) {
      this._diorama?.setWonderMode(this._wonderPreview, this._wonderPreview ? 1 : 0, true);
      this._entities?.setWonderActive(this._wonderPreview);
      this._markPreviewDirty();
      if (
        this._isReady &&
        !this._rebuildingScene &&
        this._world &&
        this._viewportW >= 16 &&
        this._viewportH >= 16 &&
        !this._diorama?.isContextLost?.()
      ) {
        this._tickPreview(1 / 60);
        this._composer?.render();
        this._previewDirty = false;
        if (this._isSoftwareGl) {
          this._lastSoftwareRenderMs = performance.now();
        }
      }
    }
  }

  setCameraX(xPx: number): void {
    if (!Number.isFinite(xPx)) return;
    this._previewTargetX = clamp(xPx, 0, Math.max(GAME_W, this._worldWPx));
    this._markPreviewDirty();
  }

  syncSize(force = false): void {
    if (this._disposed) return;
    const rect = this._container.getBoundingClientRect();
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (w < 16 || h < 16) {
      this._viewportW = 0;
      this._viewportH = 0;
      return;
    }
    if (!force && w === this._viewportW && h === this._viewportH) return;
    this._viewportW = w;
    this._viewportH = h;
    const aspect = w / Math.max(1, h);
    this._cameraRig?.applyViewportAspect(aspect);
    this._world?.setViewportAspect?.(aspect);
    this._diorama?.resize(w, h);
    this._composer?.setSize(w, h);
    this._markPreviewDirty();
  }

  async startPlaytest(level: LevelData, startPos?: { x: number; y: number }): Promise<void> {
    await this._initPromise;
    if (this._disposed || !this._isReady) {
      throw new Error('3D Viewport is not available.');
    }

    await this._ensureLatestLevelBuilt(level);
    if (this._disposed) return;

    const entities = this._entities;
    const player = this._player;
    const cameraRig = this._cameraRig;
    const diorama = this._diorama;
    if (!entities || !player || !cameraRig || !diorama) return;

    if (document.activeElement instanceof HTMLElement && document.activeElement !== this._canvas) {
      document.activeElement.blur();
    }
    this._canvas.focus({ preventScroll: true });

    const spawnOverride =
      startPos && Number.isFinite(startPos.x) && Number.isFinite(startPos.y)
        ? {
            x: clamp(Math.round(startPos.x), 0, Math.max(0, this._worldWPx - TILE_SIZE)),
            y: clamp(Math.round(startPos.y), 32, FLOOR_Y),
          }
        : null;

    this._playtestStartPos = spawnOverride;
    this._isPlaying = true;
    this._canvas.style.cursor = 'default';
    this._resetPlaytestRuntimeState(true);

    entities.resetFull();
    entities.setWonderActive(false);
    diorama.setWonderMode(false, 0, true);
    player.configureLevel(this._currentLevel);
    player.resetToSpawn(spawnOverride);
    this._particles?.clearDynamic();
    this._prewarmMist();

    cameraRig.setWorldBounds(
      this._worldWPx,
      this._currentLevel.last_star ?? null,
      this._currentLevel.physics,
    );
    cameraRig.resetEffects();
    cameraRig.snapToPlayer(player);

    this._inputCtrl?.clearKeys();
    this._audio?.resetPlaybackState?.();
    this._audio?.setPaused?.(false);
    this._audio?.setWonderTempo?.(false);
    this._audio?.setSawProximity?.(0, 0);
    this._audio?.setWaterfallProximity?.(0, 0);

    this._ghostTrail = [];
    this._lastGhostSampleSec = -1;
    this._lastStatsEmitSec = -1;
    this._accumulator = 0;
    this._dampedPlayerVx = 0;
    this._dampedPlayerVy = 0;

    this._recordGhostSample(true);
    this._emitPlaytestStats(true);
  }

  private _resetPlaytestRuntimeState(resetLives = true): void {
    const lv = this._currentLevel;
    const perLife = Number(lv.score_per_life ?? 1000) || 1000;
    this._playState = {
      phase: 'playing',
      hearts: Number(lv.initial_hearts ?? 3) || 3,
      maxHearts: MAX_HEARTS,
      lives: resetLives ? Number(lv.initial_lives ?? 3) || 3 : this._playState.lives,
      score: resetLives ? 0 : this._playState.score,
      scorePerLife: perLife,
      nextLifeScore: resetLives ? perLife : this._playState.nextLifeScore,
      elapsedPlaySec: resetLives ? 0 : this._playState.elapsedPlaySec,
      clearTime: 0,
      hitstopTimer: 0,
      wonderActive: false,
      wonderSeedCollected: false,
      cleared: false,
    };
  }

  private _retryPlaytest(): void {
    if (!this._isPlaying || !this._entities || !this._player || !this._cameraRig || !this._diorama) {
      return;
    }
    this._resetPlaytestRuntimeState(true);
    this._ghostTrail = [];
    this._lastGhostSampleSec = -1;
    this._lastStatsEmitSec = -1;
    this._accumulator = 0;
    this._dampedPlayerVx = 0;
    this._dampedPlayerVy = 0;
    this._inputCtrl?.clearKeys();
    this._audio?.resetPlaybackState?.();
    this._audio?.setWonderTempo?.(false);
    this._audio?.setSawProximity?.(0, 0);
    this._audio?.setWaterfallProximity?.(0, 0);
    this._diorama.setWonderMode(false, 0, true);
    this._entities.resetFull();
    this._entities.setWonderActive(false);
    this._player.resetToSpawn(this._playtestStartPos);
    this._particles?.clearDynamic();
    this._prewarmMist();
    this._cameraRig.resetEffects();
    this._cameraRig.snapToPlayer(this._player);
    this._recordGhostSample(true);
    this._emitPlaytestStats(true);
    this._callbacks.onToast?.('Playtest Reset (R)');
  }

  private _respawnOrRetryInPlaytest(): void {
    if (!this._entities || !this._player || !this._cameraRig || !this._diorama) return;
    this._playState.lives = Math.max(0, this._playState.lives - 1);
    this._audio?.resetCoinCombo?.();
    this._audio?.setSawProximity?.(0, 0);
    this._audio?.setWaterfallProximity?.(0, 0);

    if (this._playState.lives <= 0) {
      this._retryPlaytest();
      return;
    }

    this._playState.hearts = this._playState.maxHearts;
    this._playState.hitstopTimer = 0;
    this._playState.wonderActive = false;
    this._diorama.setWonderMode(false, 0, true);
    this._audio?.setWonderTempo?.(false);
    this._cameraRig.resetEffects();
    this._dampedPlayerVx = 0;
    this._dampedPlayerVy = 0;
    this._accumulator = 0;
    this._entities.resetToCheckpoint();
    const cp = this._entities.getActiveCheckpointSpawn();
    this._player.resetToSpawn(cp ?? this._playtestStartPos);
    this._particles?.clearDynamic();
    this._prewarmMist();
    this._cameraRig.snapToPlayer(this._player);
    this._emitPlaytestStats(true);
  }

  stopPlaytest(): GhostPoint[] {
    const ghostCopy = this._ghostTrail.map((pt) => ({ ...pt }));
    if (!this._isPlaying) {
      return ghostCopy;
    }

    const wasCleared = this._playState.cleared;
    this._isPlaying = false;
    this._canvas.style.cursor = 'grab';
    this._inputCtrl?.clearKeys();
    this._audio?.setSawProximity?.(0, 0);
    this._audio?.setWaterfallProximity?.(0, 0);
    this._audio?.setWonderTempo?.(false);

    if (this._entities && this._player && this._diorama) {
      this._entities.resetFull();
      this._entities.setWonderActive(this._wonderPreview);
      this._diorama.setWonderMode(this._wonderPreview, this._wonderPreview ? 1 : 0, true);
      this._player.resetToSpawn(null);
      this._particles?.clearDynamic();
      this._prewarmMist();
      this._previewCurrentX = clamp(
        this._player.getCenterX(),
        0,
        Math.max(GAME_W, this._worldWPx),
      );
      this._previewTargetX = this._previewCurrentX;
      this._applyPreviewCameraPose();
    }
    this._markPreviewDirty();

    this._callbacks.onPlaytestStopped?.(ghostCopy, wasCleared);

    // If edits arrived during playtest, rebuild cleanly now
    if (this._queuedLevel && this._computeWorldSignature(this._queuedLevel) !== this._builtWorldKey) {
      const seq = ++this._rebuildSeq;
      this._scheduleRebuild(this._queuedLevel, seq);
    }

    return ghostCopy;
  }

  private _recordGhostSample(force = false): void {
    const player = this._player;
    if (!player) return;
    const t = this._playState.elapsedPlaySec;
    if (!force && this._lastGhostSampleSec >= 0 && t - this._lastGhostSampleSec < GHOST_SAMPLE_INTERVAL_SEC) {
      return;
    }
    this._lastGhostSampleSec = t;
    this._ghostTrail.push({
      x: Math.round(player.getCenterX() * 10) / 10,
      y: Math.round(player.getFeetY() * 10) / 10,
      vx: Math.round(player.vx * 10) / 10,
      vy: Math.round(player.vy * 10) / 10,
      onGround: Boolean(player.onGround),
      wonder: Boolean(this._playState.wonderActive),
      t: Math.round(t * 1000) / 1000,
    });
  }

  private _emitPlaytestStats(force = false): void {
    const player = this._player;
    const entities = this._entities;
    if (!player || !entities) return;
    const t = this._playState.elapsedPlaySec;
    if (!force && this._lastStatsEmitSec >= 0 && t - this._lastStatsEmitSec < STATS_EMIT_INTERVAL_SEC) {
      return;
    }
    this._lastStatsEmitSec = t;
    this._callbacks.onPlaytestStats?.({
      hearts: this._playState.hearts,
      coins: entities.getCollectedCoinsCount(),
      timeSec: t,
      xPx: Math.round(player.getCenterX()),
      yPx: Math.round(player.getFeetY()),
      wonder: this._playState.wonderActive,
      cleared: this._playState.cleared,
    });
  }

  private _applyPreviewCameraPose(): void {
    const rig = this._cameraRig;
    if (!rig) return;
    const targetX3 = this._previewCurrentX / TILE_SIZE;
    const invZoom = 1 / this._previewZoom;
    rig.applyPose(
      targetX3,
      BASE_TARGET_Y,
      BASE_CAM_OFFSET_Y * invZoom,
      BASE_CAM_OFFSET_Z * invZoom,
      this._previewYawDeg,
    );
  }

  private _tickPlaytest(dt: number): void {
    const player = this._player;
    const physics = this._physics;
    const entities = this._entities;
    const cameraRig = this._cameraRig;
    const world = this._world;
    const particles = this._particles;
    if (!player || !physics || !entities || !cameraRig || !world || !particles) return;

    const ps = this._playState;
    if (ps.hitstopTimer > 0) {
      ps.hitstopTimer = Math.max(0, ps.hitstopTimer - dt);
    }

    if (ps.hitstopTimer <= 0) {
      if (ps.phase === 'playing') {
        ps.elapsedPlaySec += dt;
        const inp = this._inputCtrl?.readInput(null);
        player.step(dt, inp, entities, cameraRig.camTarget.x);
        physics.step(dt);
        const camRevealX = cameraRig.camPx + GAME_W + 48;
        entities.step(dt, player, ps.hearts, camRevealX, cameraRig.camTarget.x);

        // Proximity waterfall audio ambience
        const playerX3 = player.getCenterX() / TILE_SIZE;
        let nearestWfDist = 999;
        let nearestWfDx = 0;
        for (let i = 0; i < this._interiorWaterfallXs.length; i++) {
          const dx = this._interiorWaterfallXs[i] - playerX3;
          const adx = dx < 0 ? -dx : dx;
          if (adx < nearestWfDist) {
            nearestWfDist = adx;
            nearestWfDx = dx;
          }
        }
        const wfProx = nearestWfDist < 4.4 ? Math.pow(1 - nearestWfDist / 4.4, 1.55) : 0;
        const wfPan = wfProx > 0 ? clamp(nearestWfDx / 4.4, -0.75, 0.75) : 0;
        this._audio?.setWaterfallProximity?.(wfProx, wfPan);

        this._recordGhostSample(false);
        this._emitPlaytestStats(false);
      } else {
        ps.clearTime += dt;
        player.stepVictory(dt, entities);
        entities.advanceVisualsOnly(dt);
      }
    }

    cameraRig.step(dt, this._elapsed, ps.phase, ps.clearTime, player, false, ps.wonderActive);

    const feet = player.getFeet3D();
    const speedNorm = clamp(Math.hypot(player.vx, player.vy) / 250, 0, 1.4);
    const velAlpha = 1 - Math.exp(-8.0 * dt);
    this._dampedPlayerVx += (player.vx / 250 - this._dampedPlayerVx) * velAlpha;
    this._dampedPlayerVy += (-player.vy / 325 - this._dampedPlayerVy) * velAlpha;
    world.updateFoliagePlayer?.(
      feet.x,
      feet.y,
      feet.z,
      speedNorm,
      this._dampedPlayerVx,
      this._dampedPlayerVy,
    );
    this._stepEnvironmentVisuals(dt, cameraRig.camTarget.x);
  }

  private _tickPreview(dt: number): void {
    const maxX = Math.max(GAME_W, this._worldWPx);
    this._previewTargetX = clamp(this._previewTargetX, 0, maxX);
    const gap = this._previewTargetX - this._previewCurrentX;
    const alpha = 1 - Math.exp(-11.0 * dt);
    this._previewCurrentX = clamp(
      Math.abs(gap) < 0.2 ? this._previewTargetX : this._previewCurrentX + gap * alpha,
      0,
      maxX,
    );
    this._applyPreviewCameraPose();

    const focusX3 = this._previewCurrentX / TILE_SIZE;
    this._entities?.advanceVisualsOnly(dt);
    if (this._player?.mixer) {
      this._player.mixer.update(dt);
    }
    (this._entities as { _applyOffscreenCulling?: (x: number, d?: number) => void } | null)
      ?._applyOffscreenCulling?.(focusX3, Math.max(7.2, 8.5 / this._previewZoom));

    this._stepEnvironmentVisuals(dt, focusX3);
  }

  private _stepEnvironmentVisuals(dt: number, camX3: number): void {
    const world = this._world;
    const particles = this._particles;
    if (!world || !particles) return;

    world.updateFoliage?.(this._elapsed) ?? updateWorldFoliage(world, this._elapsed);
    world.updateSetpieces?.(this._elapsed);
    updateWorldClouds(world.clouds, dt, this._elapsed);
    updateWaterTime(world.waterMeshes, this._elapsed);

    this._waterfallMistTimer -= dt;
    if (this._waterfallMistTimer <= 0) {
      this._waterfallMistTimer = 0.18;
      const pFx = particles as unknown as ParticlesFxHandle;
      if (this._waterfallAnchors.length > 0 && pFx.emitWaterfallMist) {
        for (let i = 0; i < this._waterfallAnchors.length; i++) {
          const a = this._waterfallAnchors[i];
          if (Math.abs(a.x - camX3) <= 13.5) {
            pFx.emitWaterfallMist(a.x, a.y + 0.06, a.z + 0.34, a.width, 2);
          }
        }
      }
    }

    particles.update(dt, camX3);
  }

  private readonly _frame = (now: number): void => {
    if (this._disposed) return;

    if (this._diorama?.isContextLost?.()) {
      this._lastTs = now;
      this._rafId = requestAnimationFrame(this._frame);
      return;
    }

    // Guard composer render during atomic rebuild so the 3D viewport never flashes empty sky
    if (this._rebuildingScene || !this._world) {
      this._lastTs = now;
      this._rafId = requestAnimationFrame(this._frame);
      return;
    }

    // Pause heavy 3D rendering while viewport is hidden (e.g., 2D-only mode)
    if (this._viewportW < 16 || this._viewportH < 16) {
      this._lastTs = now;
      this._rafId = requestAnimationFrame(this._frame);
      return;
    }

    // Pace stationary Software GL preview renders to ~6 FPS unless dirty or dragging
    const cameraSettling = !this._isPlaying && Math.abs(this._previewTargetX - this._previewCurrentX) > 0.25;
    if (
      this._isSoftwareGl &&
      !this._isPlaying &&
      !this._dragActive &&
      !this._previewDirty &&
      !cameraSettling &&
      now - this._lastSoftwareRenderMs < SOFTWARE_IDLE_RENDER_INTERVAL_MS
    ) {
      this._rafId = requestAnimationFrame(this._frame);
      return;
    }

    const rawDt = Math.max(0, (now - this._lastTs) / 1000);
    let frameDt = Math.min(0.05, rawDt);
    if (Math.abs(frameDt - 1 / 60) < 0.0018) {
      frameDt = 1 / 60;
    } else if (Math.abs(frameDt - 1 / 120) < 0.0014) {
      frameDt = 1 / 120;
    }
    this._lastTs = now;

    if (this._isPlaying) {
      this._accumulator += frameDt;
      while (this._accumulator >= FIXED_DT) {
        this._elapsed += FIXED_DT;
        this._tickPlaytest(FIXED_DT);
        this._accumulator -= FIXED_DT;
      }
      const alpha = clamp(this._accumulator / FIXED_DT, 0, 1);
      if (this._playState.phase === 'playing' && this._playState.hitstopTimer <= 0) {
        this._player?.applyRenderAlpha(alpha);
        this._entities?.applyRenderAlpha(alpha);
      }
      this._cameraRig?.applyRenderAlpha(alpha);
    } else {
      const dt = Math.max(1 / 240, frameDt);
      this._elapsed += dt;
      this._tickPreview(dt);
    }

    this._composer?.render();
    this._previewDirty = false;
    if (this._isSoftwareGl) {
      this._lastSoftwareRenderMs = now;
    }
    this._rafId = requestAnimationFrame(this._frame);
  };

  getStats(): Viewport3DStats {
    const renderer = this._diorama?.renderer;
    const programs = renderer?.info?.programs;
    return {
      programCount: Array.isArray(programs) ? programs.length : 0,
      geometries: renderer?.info?.memory?.geometries ?? 0,
      textures: renderer?.info?.memory?.textures ?? 0,
      tris: renderer?.info?.render?.triangles ?? 0,
      calls: renderer?.info?.render?.calls ?? 0,
      isReady: this._isReady,
      isPlaying: this._isPlaying,
      lightingPreset: this._lightingPreset,
      contextLost: Boolean(this._diorama?.isContextLost?.()),
      wonderPreview: this._wonderPreview,
      status: this._status,
      cameraX: Math.round(this._previewCurrentX),
      zoom: Number(this._previewZoom.toFixed(2)),
      ghostPoints: this._ghostTrail.length,
      rebuildCount: this._rebuildCount,
    };
  }

  private _cleanupInstances(): void {
    this._inputCtrl?.dispose();
    this._inputCtrl = null;
    this._entities?.dispose();
    this._entities = null;
    this._player?.dispose();
    this._player = null;
    this._particles?.dispose();
    this._particles = null;
    this._world?.dispose();
    this._world = null;
    this._physics?.dispose();
    this._physics = null;
    this._composer?.dispose();
    this._composer = null;
    this._diorama?.dispose();
    this._diorama = null;
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._isPlaying = false;
    if (this._syncTimer !== null) {
      clearTimeout(this._syncTimer);
      this._syncTimer = null;
    }
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    this._unbindDomEvents();
    this._cleanupInstances();
    if (this._canvas.parentElement) {
      this._canvas.parentElement.removeChild(this._canvas);
    }
  }
}

export default StudioViewport3D;
