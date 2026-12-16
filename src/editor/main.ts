/**
 * Main entry point for Super Mango Whimsy Studio (`/editor/`).
 */
import { AudioManager } from '../audio/audioManager';
import { assetUrl } from '../core/assetBase';
import { disposeSharedDracoLoader } from '../core/assetLoader';
import {
  buildEditorShareUrl,
  buildPlayShareUrl,
  decodeLevelShareCode,
  encodeLevelShareCode,
  encodeLevelShareCodeSync,
  exportLevelAsJson,
  exportLevelAsTypeScript,
  importLevelFromJson,
  loadAutosaveDraft,
  loadStageFromLibrary,
  markStageVerified,
  saveAutosaveDraft,
  saveStageToLibrary,
  type SavedStageEntry,
} from '../level/codec';
import {
  buildPackPlayUrl,
  decodePackShareCode,
  normalizeCoursePack,
  type CoursePack,
} from '../level/packCodec';
import { FLOOR_Y, TILE_SIZE, worldWidthPx } from '../level/coordinates';
import type { LevelData } from '../level/types';
import { BlueprintCanvas } from './canvas2d';
import { STARTER_TEMPLATES, cloneLevelData, cloneWorld1Phase, type EntityKind } from './catalog';
import { StudioChrome, type StudioHostActions, type StudioViewMode } from './chrome';
import type { AppendSegmentResult, ComposerSegmentId, CourseRecipeId } from './composer';
import { renderShareCardPngBlob } from './shareCard';
import {
  EditorStore,
  searchEntities,
  type EntityRef,
  type EntitySearchItem,
  type GhostPoint,
  type ToolMode,
} from './state';
import { StudioViewport3D, type Viewport3DStats } from './viewport3d';

type StudioAudioCue = 'place' | 'erase' | 'undo' | 'redo' | 'assist' | 'prefab';

declare global {
  interface Window {
    __EDITOR_READY__?: boolean;
    __EDITOR_ERROR__?: string;
    __EDITOR_API__?: {
      getStats: () => Record<string, unknown>;
      getLevel: () => LevelData;
      loadTemplate: (id: string) => boolean;
      setViewMode: (mode: StudioViewMode) => void;
      setTool: (tool: ToolMode) => void;
      setBrush: (kind: EntityKind) => void;
      addEntity: (
        kind: EntityKind,
        x: number,
        y: number,
        overrides?: Record<string, unknown>,
      ) => EntityRef;
      stampCoinArc: (
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        count?: number,
        arcHeightPx?: number,
      ) => EntityRef[];
      stampPrefab: (prefabId: string, xPx: number, yPx?: number) => EntityRef[];
      undo: () => boolean;
      redo: () => boolean;
      runValidation: () => ReturnType<EditorStore['runValidationNow']>;
      applyAutoResolve: () => number;
      saveToLibrary: () => SavedStageEntry;
      exportShareLinks: () => Promise<{ playUrl: string; editorUrl: string; code: string }>;
      exportShareCardBlob: () => Promise<{ width: number; height: number; sizeBytes: number }>;
      toggleMute: () => boolean;
      startPlaytest: (pos?: { x: number; y: number }) => Promise<void>;
      stopPlaytest: () => GhostPoint[];
      wait3dReady: () => Promise<void>;
      get3dStats: () => Viewport3DStats;
      appendSegment: (segmentId: ComposerSegmentId, insertAtX?: number) => AppendSegmentResult;
      generateCourse: (recipeId: CourseRecipeId) => LevelData;
      searchEntities: (query: string) => EntitySearchItem[];
      buildPackShareUrl: (name: string, stages?: LevelData[]) => Promise<string>;
    };
  }
}

const TOOL_HOTKEYS: readonly ToolMode[] = [
  'select',
  'place',
  'paint',
  'coin_arc',
  'prefab',
  'erase',
  'pan',
];

const GRID_CYCLE: ReadonlyArray<48 | 16 | 8 | 0> = [48, 16, 8, 0];

const KNOWN_WORLD1_KEYS = new Set([
  '1-1',
  '1-2',
  '1-3',
  '1-4',
  '1-5',
  'w1_p1',
  'w1_p2',
  'w1_p3',
  'w1_p4',
  'w1_p5',
]);

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function createRemixCopy(source: LevelData): LevelData {
  const copy = structuredClone(source);
  if (!copy.id.startsWith('remix_')) {
    copy.id = `remix_${copy.id}`;
  }
  if (!/\(Remix\)$/i.test(copy.name)) {
    copy.name = `${copy.name} (Remix)`;
  }
  return copy;
}

function resolveTemplateById(idOrKey: string): LevelData | null {
  const norm = idOrKey.trim().toLowerCase();
  if (!norm) return null;
  const starter = STARTER_TEMPLATES.find(
    (t) => t.id.toLowerCase() === norm || t.name.toLowerCase() === norm,
  );
  if (starter) {
    return structuredClone(starter.level);
  }
  if (KNOWN_WORLD1_KEYS.has(norm)) {
    return createRemixCopy(cloneWorld1Phase(norm));
  }
  return null;
}

function slugifyFilename(name: string): string {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'mango-studio-stage';
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fallback below when permissions deny Clipboard API
    }
  }
  if (typeof document !== 'undefined') {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } finally {
      document.body.removeChild(ta);
    }
  }
}

async function resolveInitialLevel(): Promise<{
  level: LevelData;
  loadedPack?: CoursePack;
  notice?: { msg: string; variant: 'default' | 'ok' | 'warn' };
}> {
  const params = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash || '';
  const hasLevelParam = params.has('level') || /^#\??(?:.*&)?level=/i.test(hashRaw);
  const hasPackParam = params.has('pack') || /^#\??(?:.*&)?pack=/i.test(hashRaw);

  if (hasLevelParam) {
    try {
      const decoded = await decodeLevelShareCode(window.location.href);
      return {
        level: decoded,
        notice: { msg: `Loaded shared stage "${decoded.name}"`, variant: 'ok' },
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'invalid link';
      const fallback = createRemixCopy(cloneWorld1Phase('1-1'));
      return {
        level: fallback,
        notice: { msg: `Invalid share link (${detail}) — loaded 1-1 Remix`, variant: 'warn' },
      };
    }
  }

  if (hasPackParam) {
    try {
      const pack = await decodePackShareCode(window.location.href);
      const stage0 = cloneLevelData(pack.stages[0]);
      return {
        level: stage0,
        loadedPack: pack,
        notice: {
          msg: `Loaded Pack "${pack.name}" (Stage 1/${pack.stages.length}: "${stage0.name}")`,
          variant: 'ok',
        },
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'invalid pack link';
      const fallback = createRemixCopy(cloneWorld1Phase('1-1'));
      return {
        level: fallback,
        notice: { msg: `Invalid pack share link (${detail}) — loaded 1-1 Remix`, variant: 'warn' },
      };
    }
  }

  const templateParam = (params.get('template') || '').trim();
  if (templateParam) {
    const templated = resolveTemplateById(templateParam);
    if (templated) {
      return {
        level: templated,
        notice: { msg: `Loaded template "${templated.name}"`, variant: 'ok' },
      };
    }
  }

  const draft = loadAutosaveDraft();
  if (draft) {
    return {
      level: draft,
      notice: { msg: `Restored autosave draft "${draft.name}"`, variant: 'default' },
    };
  }

  return {
    level: createRemixCopy(cloneWorld1Phase('1-1')),
  };
}

function countLevelEntities(level: LevelData): number {
  let count = 0;
  if (level.last_star) count++;
  if (level.wonder_flower) count++;
  if (level.wonder_seed) count++;
  const arrays = [
    level.floor_gaps,
    level.rails,
    level.platforms,
    level.coins,
    level.star_yellows,
    level.star_greens,
    level.star_reds,
    level.spiders,
    level.jumping_spiders,
    level.birds,
    level.faster_birds,
    level.fish,
    level.faster_fish,
    level.axe_traps,
    level.circular_saws,
    level.spike_rows,
    level.spike_platforms,
    level.spike_blocks,
    level.blue_flames,
    level.fire_flames,
    level.float_platforms,
    level.bridges,
    level.bouncepads_small,
    level.bouncepads_medium,
    level.bouncepads_high,
    level.vines,
    level.ladders,
    level.ropes,
    level.checkpoints,
    level.wonder_coins,
    level.wonder_buds,
    level.secret_stashes,
  ];
  for (const arr of arrays) {
    if (Array.isArray(arr)) count += arr.length;
  }
  return count;
}

async function decodePngBlobDimensions(blob: Blob): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('Failed to decode share card PNG dimensions.'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function bootStudio(): Promise<void> {
  const root = document.getElementById('editor-root');
  if (!root) {
    throw new Error('Missing #editor-root container in editor/index.html');
  }

  const params = new URLSearchParams(window.location.search);
  const viewParam = (params.get('view') || '').trim().toLowerCase();
  const initialViewMode: StudioViewMode =
    viewParam === '2d' || viewParam === 'split' || viewParam === '3d'
      ? viewParam
      : window.innerWidth >= 1120
        ? 'split'
        : '2d';

  const { level: initialLevel, loadedPack, notice: bootNotice } = await resolveInitialLevel();

  const audio = new AudioManager({ deferPreload: true, autoMusic: false });
  let audioPreloaded = false;
  let audioGestureUnlocked = false;
  const unlockAudioOnGesture = (): void => {
    const ctx = audio.unlock();
    if (ctx) {
      audioGestureUnlocked = true;
    }
    if (!audioPreloaded) {
      audioPreloaded = true;
      void audio.preloadRaw().catch(() => {});
    }
  };

  const store = new EditorStore(initialLevel);

  let currentSavedEntryId: string | null = null;
  let verifiedLevelSnapshotJson: string | null = null;
  let suppress3dCameraSync = false;
  let prePlaytestViewMode: StudioViewMode | null = null;
  let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  let chrome!: StudioChrome;
  let canvas2d!: BlueprintCanvas;
  let viewport3d!: StudioViewport3D;

  const isCurrentLevelVerified = (): boolean => {
    if (verifiedLevelSnapshotJson !== null && verifiedLevelSnapshotJson === JSON.stringify(store.level)) {
      return true;
    }
    if (currentSavedEntryId && !store.dirty) {
      const savedEntry = loadStageFromLibrary(currentSavedEntryId);
      if (savedEntry?.creatorVerified) return true;
    }
    return false;
  };

  const lastCuePlayedAt = new Map<StudioAudioCue, number>();
  let lastDirectCueAtMs = -Infinity;
  let suppressAutoAudioSync = false;

  const withSilentAutoAudio = <T>(fn: () => T): T => {
    suppressAutoAudioSync = true;
    try {
      return fn();
    } finally {
      suppressAutoAudioSync = false;
    }
  };

  const playEntityCue = (cue: StudioAudioCue): void => {
    if (disposed || !audioGestureUnlocked || audio.isMuted()) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    lastDirectCueAtMs = nowMs;
    const prevMs = lastCuePlayedAt.get(cue) ?? -Infinity;
    if (nowMs - prevMs < 65) return;
    lastCuePlayedAt.set(cue, nowMs);

    switch (cue) {
      case 'place':
        audio.playCoin(0);
        break;
      case 'erase':
        audio.playBridgeCreak();
        break;
      case 'undo':
      case 'redo':
        audio.playUiClick();
        break;
      case 'assist':
      case 'prefab':
        audio.playCheckpoint();
        break;
    }
  };

  const toggleStudioMute = (fromGesture = true): boolean => {
    const nextMuted = audio.toggleMute();
    if (fromGesture && !nextMuted) {
      unlockAudioOnGesture();
    }
    chrome?.syncMuteState(nextMuted);
    chrome?.setSavedToast(nextMuted ? 'Audio Muted' : 'Audio On', nextMuted ? 'default' : 'ok');
    return nextMuted;
  };

  const createShareCardPngBlob = async (): Promise<Blob> => {
    const thumb = canvas2d.renderThumbnailDataUrl(788, 240);
    const qrSvg = root.querySelector('.qr-box svg');
    let qrUrlFallback = '';
    try {
      qrUrlFallback = await buildPlayShareUrl(store.level);
    } catch {
      qrUrlFallback = encodeLevelShareCodeSync(store.level);
    }
    return await renderShareCardPngBlob({
      level: store.level,
      analytics: store.analytics,
      thumbUrl: thumb,
      qrSvgElement: qrSvg instanceof SVGElement ? qrSvg : null,
      qrUrlFallback,
      creatorVerified: isCurrentLevelVerified(),
      logoUrl: assetUrl('ui/super_mango_whimsy_logo.webp'),
    });
  };

  const syncDocumentTitle = (): void => {
    document.title = `${store.level.name}${store.dirty ? ' •' : ''} — Super Mango Whimsy Studio`;
  };

  const saveCurrentToLibrary = (): SavedStageEntry => {
    const thumb = canvas2d.renderThumbnailDataUrl(320, 160);
    const entry = saveStageToLibrary(store.level, {
      id: currentSavedEntryId ?? undefined,
      creatorVerified: isCurrentLevelVerified(),
      thumbnailDataUrl: thumb,
    });
    currentSavedEntryId = entry.id;
    store.dirty = false;
    syncDocumentTitle();
    chrome.setSavedToast(`Saved "${entry.level.name}" to Library`, 'ok');
    return entry;
  };

  const startPlaytest = async (fromCursor?: { x: number; y: number }): Promise<void> => {
    if (disposed) return;
    unlockAudioOnGesture();
    if (chrome.getViewMode() === '2d') {
      prePlaytestViewMode = '2d';
      const playView: StudioViewMode = window.innerWidth >= 1120 ? 'split' : '3d';
      chrome.setViewMode(playView);
      viewport3d.syncSize(true);
    } else {
      prePlaytestViewMode = null;
    }

    chrome.setPlaytestState(true, {
      hearts: store.level.initial_hearts || 3,
      coins: 0,
      timeSec: 0,
      xPx: fromCursor?.x ?? store.level.player_start_x,
      yPx: fromCursor?.y ?? store.level.player_start_y,
      wonder: false,
      cleared: false,
    });

    try {
      await viewport3d.startPlaytest(store.level, fromCursor);
    } catch (err) {
      chrome.setPlaytestState(false);
      if (prePlaytestViewMode) {
        chrome.setViewMode(prePlaytestViewMode);
        prePlaytestViewMode = null;
      }
      const msg = err instanceof Error ? err.message : '3D Playtest failed to start';
      chrome.setSavedToast(msg, 'warn');
    }
  };

  const stopPlaytest = (): GhostPoint[] => {
    const ghost = viewport3d.stopPlaytest();
    chrome.setPlaytestState(false);
    if (prePlaytestViewMode) {
      const restoreMode = prePlaytestViewMode;
      prePlaytestViewMode = null;
      chrome.setViewMode(restoreMode);
    }
    return ghost;
  };

  const togglePlaytest = (): void => {
    if (viewport3d.isPlaying()) {
      stopPlaytest();
    } else {
      void startPlaytest();
    }
  };

  const actions: StudioHostActions = {
    onViewModeChange: (mode) => {
      if (chrome.getViewMode() !== mode) {
        chrome.setViewMode(mode);
      }
      requestAnimationFrame(() => {
        viewport3d?.syncSize(true);
      });
    },
    onStartPlaytest: (fromCursor) => {
      void startPlaytest(fromCursor);
    },
    onStopPlaytest: () => {
      stopPlaytest();
    },
    onToggleMotionSim: (enabled) => {
      canvas2d.setMotionSimEnabled(enabled);
      chrome.setMotionSim(enabled);
    },
    onPanToX: (xPx) => {
      canvas2d.panToX(xPx);
      if (!viewport3d.isPlaying()) {
        viewport3d.setCameraX(xPx);
      }
    },
    onFitCourse: () => {
      canvas2d.fitCourse();
    },
    onZoomDelta: (factor) => {
      canvas2d.setZoom(canvas2d.getZoom() * factor);
    },
    onFocusEntity: (ref) => {
      canvas2d.focusEntity(ref);
    },
    onSaveToLibrary: () => {
      saveCurrentToLibrary();
    },
    onLoadFromLibrary: (entryId) => {
      const starterOrWorld = resolveTemplateById(entryId);
      if (starterOrWorld) {
        currentSavedEntryId = null;
        verifiedLevelSnapshotJson = null;
        withSilentAutoAudio(() => {
          store.setLevel(starterOrWorld, { resetHistory: true, markDirty: false });
        });
        canvas2d.fitCourse();
        chrome.setSavedToast(`Loaded "${starterOrWorld.name}"`, 'ok');
        return;
      }
      const entry = loadStageFromLibrary(entryId);
      if (!entry) {
        chrome.setSavedToast('Saved stage not found in Library.', 'warn');
        return;
      }
      currentSavedEntryId = entry.id;
      withSilentAutoAudio(() => {
        store.setLevel(entry.level, { resetHistory: true, markDirty: false });
      });
      verifiedLevelSnapshotJson = entry.creatorVerified ? JSON.stringify(store.level) : null;
      canvas2d.fitCourse();
      chrome.setSavedToast(`Loaded "${entry.level.name}"`, 'ok');
    },
    onImportCodeOrUrl: async (input) => {
      const decoded = await decodeLevelShareCode(input);
      currentSavedEntryId = null;
      verifiedLevelSnapshotJson = null;
      withSilentAutoAudio(() => {
        store.setLevel(decoded, { resetHistory: true, markDirty: true });
      });
      canvas2d.fitCourse();
      chrome.setSavedToast(`Imported "${decoded.name}"`, 'ok');
    },
    onImportJsonFile: async (file) => {
      const raw = await file.text();
      const imported = importLevelFromJson(raw);
      currentSavedEntryId = null;
      verifiedLevelSnapshotJson = null;
      withSilentAutoAudio(() => {
        store.setLevel(imported, { resetHistory: true, markDirty: true });
      });
      canvas2d.fitCourse();
      chrome.setSavedToast(`Imported "${imported.name}"`, 'ok');
    },
    onDownloadJson: () => {
      const json = exportLevelAsJson(store.level);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyFilename(store.level.name)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      chrome.setSavedToast('Exported JSON file', 'ok');
    },
    onCopyTypeScript: async () => {
      const tsSource = exportLevelAsTypeScript(store.level);
      await copyTextToClipboard(tsSource);
      chrome.setSavedToast('Copied TypeScript LevelData module!', 'ok');
    },
    onCopyPlayLink: async () => {
      const url = await buildPlayShareUrl(store.level);
      await copyTextToClipboard(url);
      chrome.setSavedToast('Copied Play URL!', 'ok');
      return url;
    },
    onCopyEditorLink: async () => {
      const url = await buildEditorShareUrl(store.level);
      await copyTextToClipboard(url);
      chrome.setSavedToast('Copied Studio Remix URL!', 'ok');
      return url;
    },
    onCopyShareCode: async () => {
      const code = await encodeLevelShareCode(store.level);
      await copyTextToClipboard(code);
      chrome.setSavedToast('Copied Share Code!', 'ok');
      return code;
    },
    onBuildShareLinks: async () => {
      const [playUrl, editorUrl, code] = await Promise.all([
        buildPlayShareUrl(store.level),
        buildEditorShareUrl(store.level),
        encodeLevelShareCode(store.level),
      ]);
      return { playUrl, editorUrl, code };
    },
    onCaptureThumbnail: () => canvas2d.renderThumbnailDataUrl(320, 160),
    onToggleWonderPreview: (enabled) => {
      viewport3d.setWonderPreview(enabled);
      chrome.setWonderPreview(enabled);
    },
    onExportShareCardPng: async () => {
      const blob = await createShareCardPngBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugifyFilename(store.level.name)}-share-card.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      chrome.setSavedToast('Downloaded Studio Share Card PNG!', 'ok');
    },
    onToggleMute: () => toggleStudioMute(true),
    isMuted: () => audio.isMuted(),
    onEntityAudioCue: (cue) => {
      playEntityCue(cue);
    },
    onUiClick: () => {
      unlockAudioOnGesture();
      audio.playUiClick();
    },
  };

  chrome = new StudioChrome(root, store, actions);
  const slots = chrome.getSlots();

  canvas2d = new BlueprintCanvas(slots.canvas2dHost, store, {
    onCameraChange: (camCenterXPx, visibleWidthPx) => {
      chrome.syncViewportCamera(camCenterXPx, visibleWidthPx);
      if (!viewport3d?.isPlaying() && !suppress3dCameraSync) {
        suppress3dCameraSync = true;
        viewport3d?.setCameraX(camCenterXPx);
        suppress3dCameraSync = false;
      }
    },
    onPlayFromCursor: (xPx, yPx) => {
      unlockAudioOnGesture();
      const spawnX = Math.max(0, Math.round(xPx - TILE_SIZE * 0.5));
      const spawnY = Math.max(32, Math.min(FLOOR_Y, Math.round(yPx)));
      void startPlaytest({ x: spawnX, y: spawnY });
    },
    onContextMenu: (worldX, worldY, hitRef, clientX, clientY) => {
      chrome.openContextMenu(clientX, clientY, worldX, worldY, hitRef);
    },
    onUiClick: () => {
      unlockAudioOnGesture();
      audio.playUiClick();
    },
  });

  viewport3d = new StudioViewport3D(slots.viewport3dHost, audio, {
    onStatusChange: (status, detail) => {
      chrome.set3dStatus(status, detail);
    },
    onReady: () => {
      chrome.set3dStatus('ready');
    },
    onPlaytestStats: (stats) => {
      chrome.setPlaytestState(true, stats);
      if (chrome.getViewMode() === 'split') {
        suppress3dCameraSync = true;
        canvas2d.panToX(stats.xPx);
        suppress3dCameraSync = false;
      }
    },
    onPlaytestStopped: (ghost, cleared) => {
      store.setGhostTrail(ghost);
      chrome.setPlaytestState(false);
      if (prePlaytestViewMode) {
        const restoreMode = prePlaytestViewMode;
        prePlaytestViewMode = null;
        chrome.setViewMode(restoreMode);
      }
      if (!cleared && ghost.length > 1) {
        chrome.setSavedToast(`Recorded ${ghost.length} ghost samples`);
      }
    },
    onStageCleared: (timeSec, coinsCollected, totalCoins) => {
      verifiedLevelSnapshotJson = JSON.stringify(store.level);
      if (currentSavedEntryId) {
        markStageVerified(currentSavedEntryId, true);
      }
      chrome.setSavedToast(
        `Course Cleared in ${timeSec.toFixed(2)}s! Coins ${coinsCollected}/${totalCoins} · Creator Verified`,
        'ok',
      );
    },
    onPreviewCameraChange: (camCenterXPx) => {
      if (!viewport3d.isPlaying() && !suppress3dCameraSync) {
        suppress3dCameraSync = true;
        canvas2d.panToX(camCenterXPx);
        suppress3dCameraSync = false;
      }
    },
    onToast: (msg, variant) => {
      chrome.setSavedToast(msg, variant);
    },
  });

  chrome.setViewMode(initialViewMode);
  chrome.setMotionSim(false);
  chrome.setWonderPreview(false);
  viewport3d.syncLevel(store.level);
  viewport3d.syncSize(true);

  const initialRange = canvas2d.getViewportRange();
  chrome.syncViewportCamera(initialRange.centerX, initialRange.visibleW);
  viewport3d.setCameraX(initialRange.centerX);

  syncDocumentTitle();
  if (loadedPack) {
    chrome.seedDraftPack(loadedPack);
  }
  if (bootNotice) {
    chrome.setSavedToast(bootNotice.msg, bootNotice.variant);
  }

  // Subscribe to store updates -> sync 3D viewport, document title, tactile SFX & debounced autosave
  let lastSyncedLevelJson = JSON.stringify(store.level);
  let prevUndoLen = store.undoStack.length;
  let prevRedoLen = store.redoStack.length;
  let prevEntityCount = countLevelEntities(store.level);
  const unsubscribeStore = store.subscribe((s) => {
    syncDocumentTitle();
    viewport3d.setLightingPreset(s.level.defaultLighting ?? 'sunny');

    const nextJson = JSON.stringify(s.level);
    if (nextJson !== lastSyncedLevelJson) {
      lastSyncedLevelJson = nextJson;
      const nextUndoLen = s.undoStack.length;
      const nextRedoLen = s.redoStack.length;
      const nextEntityCount = countLevelEntities(s.level);

      if (suppressAutoAudioSync) {
        suppressAutoAudioSync = false;
      } else if (audioGestureUnlocked && !audio.isMuted()) {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (nowMs - lastDirectCueAtMs > 40) {
          if (nextUndoLen < prevUndoLen && nextRedoLen > prevRedoLen) {
            playEntityCue('undo');
          } else if (nextRedoLen < prevRedoLen && nextUndoLen > prevUndoLen) {
            playEntityCue('redo');
          } else if (nextEntityCount > prevEntityCount) {
            playEntityCue(s.tool === 'prefab' ? 'prefab' : 'place');
          } else if (nextEntityCount < prevEntityCount) {
            playEntityCue('erase');
          }
        }
      }

      prevUndoLen = nextUndoLen;
      prevRedoLen = nextRedoLen;
      prevEntityCount = nextEntityCount;

      viewport3d.syncLevel(s.level);

      if (autosaveTimer !== null) clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(() => {
        autosaveTimer = null;
        if (!disposed) {
          saveAutosaveDraft(store.level);
        }
      }, 450);
    }
  });

  // Global Studio Keyboard Shortcuts
  const onKeyDown = (e: KeyboardEvent): void => {
    if (disposed) return;

    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (viewport3d.isPlaying()) {
      if (e.code === 'Escape' || (e.code === 'F5' && !e.repeat) || (e.code === 'KeyP' && !e.repeat && !mod)) {
        e.preventDefault();
        stopPlaytest();
      }
      return;
    }

    if (isTypingTarget(e.target)) {
      if (e.code === 'Escape') {
        (e.target as HTMLElement).blur();
        chrome.openModal(null);
      }
      return;
    }

    if (!e.isComposing && e.code !== 'Escape') {
      unlockAudioOnGesture();
    }

    if (mod) {
      if (keyLower === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (store.undo()) playEntityCue('undo');
      } else if ((keyLower === 'z' && e.shiftKey) || keyLower === 'y') {
        e.preventDefault();
        if (store.redo()) playEntityCue('redo');
      } else if (keyLower === 'c') {
        if (store.selection.length > 0) {
          e.preventDefault();
          const count = store.copySelection();
          chrome.setSavedToast(`Copied ${count} item${count === 1 ? '' : 's'}`);
        }
      } else if (keyLower === 'v') {
        if (store.clipboard.length > 0) {
          e.preventDefault();
          const range = canvas2d.getViewportRange();
          const pasted = store.pasteAt(range.centerX, FLOOR_Y - 48);
          if (pasted.length > 0) {
            playEntityCue('place');
            chrome.setSavedToast(`Pasted ${pasted.length} item${pasted.length === 1 ? '' : 's'}`);
          }
        }
      } else if (keyLower === 'd') {
        if (store.selection.length > 0) {
          e.preventDefault();
          if (store.duplicateSelection().length > 0) playEntityCue('place');
        }
      } else if (keyLower === 's') {
        e.preventDefault();
        saveCurrentToLibrary();
      } else if (keyLower === 'k') {
        e.preventDefault();
        chrome.openModal('palette');
      }
      return;
    }

    if (e.altKey) return;

    if (e.code === 'Delete' || e.code === 'Backspace') {
      if (store.selection.length > 0) {
        e.preventDefault();
        if (store.deleteSelection() > 0) playEntityCue('erase');
      }
    } else if (e.code === 'Escape') {
      chrome.openModal(null);
      store.clearSelection();
    } else if ((e.code === 'F5' || e.code === 'KeyP') && !e.repeat) {
      e.preventDefault();
      togglePlaytest();
    } else if (e.code === 'KeyG' && !e.repeat) {
      e.preventDefault();
      const idx = GRID_CYCLE.indexOf(store.gridSizePx);
      const nextGrid = GRID_CYCLE[(idx + 1) % GRID_CYCLE.length];
      store.setGridSizePx(nextGrid);
      store.setSnapToGrid(nextGrid > 0);
      chrome.setSavedToast(nextGrid > 0 ? `Grid Snap: ${nextGrid}px` : 'Grid Snap: Free');
    } else if (e.code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      if (e.shiftKey) {
        const nextSim = !canvas2d.isMotionSimEnabled();
        canvas2d.setMotionSimEnabled(nextSim);
        chrome.setMotionSim(nextSim);
        chrome.setSavedToast(nextSim ? '2D Motion Sim: ON' : '2D Motion Sim: OFF');
      } else {
        toggleStudioMute(true);
      }
    } else if (e.code === 'KeyF' && !e.repeat) {
      e.preventDefault();
      canvas2d.fitCourse();
    } else if (e.key === '?') {
      e.preventDefault();
      chrome.openModal('shortcuts');
    } else if (/^Digit[1-7]$/.test(e.code) && !e.repeat) {
      const toolIdx = Number(e.code.slice(5)) - 1;
      const tool = TOOL_HOTKEYS[toolIdx];
      if (tool) {
        e.preventDefault();
        store.setTool(tool);
      }
    } else if (e.code === 'Digit8' && !e.repeat) {
      e.preventDefault();
      store.setTool('play_cursor');
    } else if (
      store.selection.length > 0 &&
      (e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown')
    ) {
      e.preventDefault();
      const step = e.shiftKey ? 16 : 4;
      const dx = e.code === 'ArrowLeft' ? -step : e.code === 'ArrowRight' ? step : 0;
      const dy = e.code === 'ArrowUp' ? -step : e.code === 'ArrowDown' ? step : 0;
      store.nudgeSelection(dx, dy);
    }
  };

  // Drag-and-drop JSON course import onto Studio workspace
  const onDragOver = (e: DragEvent): void => {
    if (!e.dataTransfer) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const onDrop = (e: DragEvent): void => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      return;
    }
    e.preventDefault();
    void file
      .text()
      .then((raw) => {
        const imported = importLevelFromJson(raw);
        currentSavedEntryId = null;
        verifiedLevelSnapshotJson = null;
        withSilentAutoAudio(() => {
          store.setLevel(imported, { resetHistory: true, markDirty: true });
        });
        canvas2d.fitCourse();
        chrome.setSavedToast(`Imported "${imported.name}"`, 'ok');
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Invalid JSON course file';
        chrome.setSavedToast(msg, 'warn');
      });
  };

  const onRootPointerDown = (): void => {
    if (!disposed) {
      unlockAudioOnGesture();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  root.addEventListener('pointerdown', onRootPointerDown, { passive: true });
  root.addEventListener('dragover', onDragOver);
  root.addEventListener('drop', onDrop);

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    if (autosaveTimer !== null) {
      clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    unsubscribeStore();
    window.removeEventListener('keydown', onKeyDown);
    root.removeEventListener('pointerdown', onRootPointerDown);
    root.removeEventListener('dragover', onDragOver);
    root.removeEventListener('drop', onDrop);
    window.removeEventListener('pagehide', onPageHide);
    viewport3d.dispose();
    canvas2d.dispose();
    chrome.dispose();
    audio.dispose();
    disposeSharedDracoLoader();
  };

  const onPageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    cleanup();
  };
  window.addEventListener('pagehide', onPageHide);

  // Public automation / E2E Studio bridge
  window.__EDITOR_API__ = {
    getStats: () => ({
      ready: true,
      viewMode: chrome.getViewMode(),
      tool: store.tool,
      activeBrushKind: store.activeBrushKind,
      activePrefabId: store.activePrefabId,
      gridSizePx: store.gridSizePx,
      dirty: store.dirty,
      muted: audio.isMuted(),
      canUndo: store.canUndo,
      canRedo: store.canRedo,
      undoCount: store.undoStack.length,
      redoCount: store.redoStack.length,
      selectionCount: store.selection.length,
      ghostPoints: store.ghostTrail.length,
      isPlaying: viewport3d.isPlaying(),
      is3dReady: viewport3d.isReady(),
      levelId: store.level.id,
      levelName: store.level.name,
      phaseCode: store.level.phaseCode || '1-1',
      lightingPreset: store.level.defaultLighting || 'sunny',
      analytics: store.analytics,
      validationScore: store.validation.scoreLabel,
      validationIssueCount: store.validation.issues.length,
      creatorVerified: isCurrentLevelVerified(),
      worldWidthPx: worldWidthPx(store.level),
    }),
    getLevel: () => structuredClone(store.level),
    loadTemplate: (id: string) => {
      const resolved = resolveTemplateById(id);
      if (!resolved) return false;
      currentSavedEntryId = null;
      verifiedLevelSnapshotJson = null;
      withSilentAutoAudio(() => {
        store.setLevel(resolved, { resetHistory: true, markDirty: false });
      });
      canvas2d.fitCourse();
      return true;
    },
    setViewMode: (m: StudioViewMode) => {
      chrome.setViewMode(m);
      viewport3d.syncSize(true);
    },
    setTool: (t: ToolMode) => {
      store.setTool(t);
    },
    setBrush: (k: EntityKind) => {
      store.setActiveBrushKind(k);
    },
    addEntity: (kind: EntityKind, x: number, y: number, overrides?: Record<string, unknown>) =>
      withSilentAutoAudio(() => store.addEntity(kind, x, y, overrides)),
    stampCoinArc: (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      count = 5,
      arcHeightPx = 48,
    ) => withSilentAutoAudio(() => store.stampCoinArc(x0, y0, x1, y1, count, arcHeightPx)),
    stampPrefab: (prefabId: string, xPx: number, yPx = FLOOR_Y) =>
      withSilentAutoAudio(() => store.stampPrefab(prefabId, xPx, yPx)),
    undo: () => withSilentAutoAudio(() => store.undo()),
    redo: () => withSilentAutoAudio(() => store.redo()),
    runValidation: () => store.runValidationNow(),
    applyAutoResolve: () => withSilentAutoAudio(() => store.applyAutoResolve()),
    saveToLibrary: () => saveCurrentToLibrary(),
    exportShareLinks: async () => {
      const [playUrl, editorUrl, code] = await Promise.all([
        buildPlayShareUrl(store.level),
        buildEditorShareUrl(store.level),
        encodeLevelShareCode(store.level),
      ]);
      return { playUrl, editorUrl, code };
    },
    exportShareCardBlob: async () => {
      const blob = await createShareCardPngBlob();
      const dims = await decodePngBlobDimensions(blob);
      return {
        width: dims.width,
        height: dims.height,
        sizeBytes: blob.size,
      };
    },
    toggleMute: () => toggleStudioMute(false),
    startPlaytest: (pos?: { x: number; y: number }) => startPlaytest(pos),
    stopPlaytest: () => stopPlaytest(),
    wait3dReady: () => viewport3d.whenReady(),
    get3dStats: () => viewport3d.getStats(),
    appendSegment: (segmentId: ComposerSegmentId, insertAtX?: number) =>
      withSilentAutoAudio(() => store.appendComposerSegment(segmentId, insertAtX)),
    generateCourse: (recipeId: CourseRecipeId) => {
      currentSavedEntryId = null;
      verifiedLevelSnapshotJson = null;
      const generated = withSilentAutoAudio(() => store.generateCourseFromRecipe(recipeId));
      canvas2d.fitCourse();
      return structuredClone(generated);
    },
    searchEntities: (query: string) => searchEntities(store.level, query),
    buildPackShareUrl: async (name: string, stages?: LevelData[]) => {
      const packStages =
        Array.isArray(stages) && stages.length > 0
          ? stages.map((s) => cloneLevelData(s))
          : [cloneLevelData(store.level), cloneWorld1Phase('1-2')];
      const pack = normalizeCoursePack({
        name: name?.trim() || 'Custom Course Pack',
        stages: packStages,
      });
      return await buildPackPlayUrl(pack);
    },
  };

  // Mark Studio immediately ready after 2D Canvas + Chrome mount (non-blocking of 3D preload)
  window.__EDITOR_READY__ = true;
}

bootStudio().catch((err) => {
  console.error('[Super Mango Whimsy Studio] Fatal boot error:', err);
  window.__EDITOR_ERROR__ = String(err instanceof Error ? err.stack || err.message : err);
  const root = document.getElementById('editor-root');
  if (root) {
    root.innerHTML = '';
    const errBox = document.createElement('div');
    errBox.style.cssText =
      'padding:32px;font-family:system-ui,sans-serif;color:#fee2e2;background:#1e1b2e;min-height:100vh;';
    const h = document.createElement('h2');
    h.textContent = 'Super Mango Whimsy Studio failed to boot';
    const p = document.createElement('p');
    p.textContent = err instanceof Error ? err.message : String(err);
    errBox.append(h, p);
    root.appendChild(errBox);
  }
});
