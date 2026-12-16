/**
 * Tactile Studio Shell, Top Bar, Left Assets/Prefabs/Layers/Stats Rail,
 * Bottom Minimap, Right Property Inspector, Library, QR Share, Validator,
 * Command Palette & Context Menu for Super Mango Whimsy Studio.
 */
import './editor.css';
import { assetUrl } from '../core/assetBase';
import {
  encodeLevelShareCodeSync,
  deleteStageFromLibrary,
  duplicateStageInLibrary,
  listSavedStages,
  toggleStarStage,
  type SavedStageEntry,
} from '../level/codec';
import { FLOOR_Y } from '../level/coordinates';
import type { LevelData, LightingPreset } from '../level/types';
import {
  ARCHITECTURAL_PREFABS,
  ENTITY_CATALOG,
  ENTITY_KINDS,
  LIGHTING_MOOD_META,
  PHYSICS_PRESETS,
  STARTER_TEMPLATES,
  listWorld1Templates,
  type EntityCategory,
} from './catalog';
import { PropertyInspector } from './inspector';
import { CourseMinimap } from './minimap';
import { renderQrSvg } from './qr';
import {
  ALL_LAYERS,
  EditorStore,
  canSnapEntityToGround,
  getEntityLayer,
  supportsCoinArc,
  type BalanceReportItem,
  type EntityRef,
  type LayerId,
  type ToolMode,
} from './state';

export type StudioViewMode = '2d' | 'split' | '3d';

export interface PlaytestStats {
  hearts: number;
  coins: number;
  timeSec: number;
  xPx: number;
  yPx: number;
  wonder: boolean;
  cleared?: boolean;
}

export interface StudioHostActions {
  onViewModeChange: (mode: StudioViewMode) => void;
  onStartPlaytest: (fromCursor?: { x: number; y: number }) => void;
  onStopPlaytest: () => void;
  onToggleMotionSim: (enabled: boolean) => void;
  onPanToX: (xPx: number) => void;
  onFitCourse: () => void;
  onZoomDelta: (factor: number) => void;
  onFocusEntity: (ref: EntityRef) => void;
  onSaveToLibrary: () => Promise<void> | void;
  onLoadFromLibrary: (entryId: string) => void;
  onImportCodeOrUrl: (input: string) => Promise<void>;
  onImportJsonFile: (file: File) => Promise<void>;
  onDownloadJson: () => void;
  onCopyTypeScript: () => Promise<void>;
  onCopyPlayLink: () => Promise<string>;
  onCopyEditorLink: () => Promise<string>;
  onCopyShareCode: () => Promise<string>;
  onBuildShareLinks: () => Promise<{ playUrl: string; editorUrl: string; code: string }>;
  onCaptureThumbnail: () => string | undefined;
  onToggleWonderPreview?: (enabled: boolean) => void;
  onExportShareCardPng?: () => Promise<void> | void;
  onUiClick?: () => void;
  onToggleMute?: () => boolean;
  isMuted?: () => boolean;
  onEntityAudioCue?: (cue: 'place' | 'erase' | 'undo' | 'redo' | 'assist' | 'prefab') => void;
}

export type StudioModalKind = 'library' | 'share' | 'validator' | 'shortcuts' | 'palette' | null;

const CATEGORY_ORDER: readonly { id: EntityCategory; label: string }[] = [
  { id: 'rules', label: 'World & Markers' },
  { id: 'terrain', label: 'Terrain & Climbables' },
  { id: 'enemies', label: 'Enemies' },
  { id: 'hazards', label: 'Hazards & Traps' },
  { id: 'collectibles', label: 'Coins & Stars' },
  { id: 'whimsy', label: 'Whimsy Magic' },
];

const LAYER_LABELS: Record<LayerId, string> = {
  terrain: 'Terrain & Markers',
  platforms: 'Bridges & Floats',
  rails_climb: 'Rails & Climbables',
  enemies: 'Enemies',
  hazards: 'Hazards',
  collectibles: 'Coins & Stars',
  whimsy: 'Whimsy Magic',
  physics_arcs: 'Jump & Bounce Arcs',
  validation: 'Validator Overlay',
  ghost_trail: 'Playtest Ghost Trail',
};

const TOOL_SPECS: readonly { id: ToolMode; label: string; hotkey: string; icon: string }[] = [
  {
    id: 'select',
    label: 'Select',
    hotkey: 'V',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 3l14 9-6.5 1.8L9 20.5z"/></svg>',
  },
  {
    id: 'place',
    label: 'Place',
    hotkey: 'B',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>',
  },
  {
    id: 'paint',
    label: 'Paint',
    hotkey: 'P',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18.5 3.5a2.1 2.1 0 0 1 3 3L11 17l-4 1 1-4z"/><path d="M4 20c2 0 3-1 3-3"/></svg>',
  },
  {
    id: 'coin_arc',
    label: 'Coin Arc',
    hotkey: 'A',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 17 Q12 4 20 17" stroke-dasharray="3 2"/><circle cx="6" cy="14" r="1.5" fill="currentColor"/><circle cx="12" cy="8.5" r="1.5" fill="currentColor"/><circle cx="18" cy="14" r="1.5" fill="currentColor"/></svg>',
  },
  {
    id: 'erase',
    label: 'Erase',
    hotkey: 'E',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4l5 5-10 10H5l-2-2z"/><path d="M12 19h9"/></svg>',
  },
  {
    id: 'pan',
    label: 'Pan',
    hotkey: 'H',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4"/></svg>',
  },
  {
    id: 'play_cursor',
    label: 'Play Cursor',
    hotkey: 'F',
    icon: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>',
  },
];

function uiSvg(
  inner: string,
  size = 14,
  { fill = 'none', stroke = 'currentColor', strokeWidth = 2 }: { fill?: string; stroke?: string; strokeWidth?: number } = {},
): string {
  const strokeAttrs =
    stroke === 'none'
      ? ''
      : ` stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${fill}"${strokeAttrs} aria-hidden="true">${inner}</svg>`;
}

const UI_ICONS = {
  chevronLeft: uiSvg('<path d="M15 18l-6-6 6-6"/>', 14, { strokeWidth: 2.2 }),
  chevronRight: uiSvg('<path d="M9 18l6-6-6-6"/>', 14, { strokeWidth: 2.2 }),
  chevronRightSm: uiSvg('<path d="M9 18l6-6-6-6"/>', 12, { strokeWidth: 2.4 }),
  chevronDownSm: uiSvg('<path d="M6 9l6 6 6-6"/>', 12, { strokeWidth: 2.4 }),
  arrowLeft: uiSvg('<path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>', 13, { strokeWidth: 2.2 }),
  minus: uiSvg('<path d="M5 12h14"/>', 12, { strokeWidth: 2.4 }),
  plus: uiSvg('<path d="M12 5v14M5 12h14"/>', 12, { strokeWidth: 2.4 }),
  keyboard: uiSvg('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/>', 13, { strokeWidth: 2 }),
  check: uiSvg('<path d="M20 6L9 17l-5-5"/>', 13, { strokeWidth: 2.4 }),
  checkSm: uiSvg('<path d="M20 6L9 17l-5-5"/>', 11, { strokeWidth: 2.6 }),
  checkCircle: uiSvg('<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>', 15, { strokeWidth: 2.2 }),
  warnTriangle: uiSvg('<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>', 13, { strokeWidth: 2.2 }),
  errorCircle: uiSvg('<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>', 13, { strokeWidth: 2.2 }),
  closeX: uiSvg('<path d="M18 6L6 18M6 6l12 12"/>', 15, { strokeWidth: 2.2 }),
  starFilled: uiSvg('<polygon points="12,2.5 15.1,8.8 22,9.7 17,14.5 18.2,21.4 12,18.1 5.8,21.4 7,14.5 2,9.7 8.9,8.8"/>', 14, { fill: 'currentColor', strokeWidth: 1.8 }),
  starOutline: uiSvg('<polygon points="12,2.5 15.1,8.8 22,9.7 17,14.5 18.2,21.4 12,18.1 5.8,21.4 7,14.5 2,9.7 8.9,8.8"/>', 14, { fill: 'none', strokeWidth: 2 }),
  speakerOn: uiSvg('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>', 15, { strokeWidth: 2 }),
  speakerMuted: uiSvg('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="currentColor"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/>', 15, { strokeWidth: 2 }),
  infoCircle: uiSvg('<circle cx="12" cy="12" r="9"/><line x1="12" y1="10" x2="12" y2="16"/><line x1="12" y1="7" x2="12.01" y2="7"/>', 13, { strokeWidth: 2.2 }),
  ctxFocus: uiSvg('<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>', 14, { strokeWidth: 2 }),
  ctxDuplicate: uiSvg('<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 16H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1"/>', 14, { strokeWidth: 2 }),
  ctxCopy: uiSvg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', 14, { strokeWidth: 2 }),
  ctxCoinArc: uiSvg('<path d="M4 17 Q12 5 20 17" stroke-dasharray="3 2"/><circle cx="6" cy="14" r="1.5" fill="currentColor"/><circle cx="12" cy="9" r="1.5" fill="currentColor"/><circle cx="18" cy="14" r="1.5" fill="currentColor"/>', 14, { strokeWidth: 2 }),
  ctxSnapGround: uiSvg('<path d="M12 4v12M7 11l5 5 5-5"/><line x1="4" y1="20" x2="20" y2="20"/>', 14, { strokeWidth: 2 }),
  ctxWaterGap: uiSvg('<path d="M3 16c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M12 4v8M8 8l4 4 4-4"/>', 14, { strokeWidth: 2 }),
  ctxBridgePier: uiSvg('<line x1="6" y1="6" x2="6" y2="20"/><line x1="18" y1="6" x2="18" y2="20"/><path d="M4 8h16"/>', 14, { strokeWidth: 2 }),
  ctxPruneRails: uiSvg('<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><line x1="8" y1="7.5" x2="20" y2="18"/><line x1="8" y1="16.5" x2="20" y2="6"/>', 14, { strokeWidth: 2 }),
  ctxMirror: uiSvg('<line x1="12" y1="3" x2="12" y2="21" stroke-dasharray="3 2"/><polygon points="9,7 4,12 9,17"/><polygon points="15,7 20,12 15,17"/>', 14, { strokeWidth: 2 }),
  ctxLock: uiSvg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 14, { strokeWidth: 2 }),
  ctxUnlock: uiSvg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.5"/>', 14, { strokeWidth: 2 }),
  ctxPlay: uiSvg('<polygon points="6,4 20,12 6,20"/>', 14, { fill: 'currentColor', stroke: 'none' }),
  ctxDelete: uiSvg('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>', 14, { strokeWidth: 2 }),
  ctxPlace: uiSvg('<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>', 14, { strokeWidth: 2 }),
  ctxPaste: uiSvg('<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>', 14, { strokeWidth: 2 }),
  ctxPrefab: uiSvg('<polygon points="12 2 21 7 21 17 12 22 3 17 3 7"/><polyline points="3 7 12 12 21 7"/><line x1="12" y1="12" x2="12" y2="22"/>', 14, { strokeWidth: 2 }),
  ctxFit: uiSvg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', 14, { strokeWidth: 2 }),
} as const;

function ensureStudioFontFace(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById('smw-studio-font-face')) return;
  const style = document.createElement('style');
  style.id = 'smw-studio-font-face';
  style.textContent = `@font-face {
  font-family: 'Fredoka';
  font-style: normal;
  font-weight: 400 700;
  font-stretch: 100%;
  font-display: swap;
  src: url('${assetUrl('fonts/fredoka-latin.woff2')}') format('woff2');
}`;
  document.head.appendChild(style);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class StudioChrome {
  private readonly _root: HTMLElement;
  private readonly _store: EditorStore;
  private readonly _actions: StudioHostActions;

  private readonly _shell: HTMLElement;
  private readonly _splitContainer: HTMLElement;
  private readonly _canvas2dPane: HTMLElement;
  private readonly _canvas2dHost: HTMLElement;
  private readonly _splitHandle: HTMLElement;
  private readonly _viewport3dPane: HTMLElement;
  private readonly _viewport3dHost: HTMLElement;
  private readonly _minimapHost: HTMLElement;
  private readonly _leftRail: HTMLElement;
  private readonly _leftBody: HTMLElement;
  private readonly _rightRail: HTMLElement;
  private readonly _inspectorHost: HTMLElement;
  private readonly _modalBackdrop: HTMLElement;
  private readonly _contextMenuEl: HTMLElement;
  private readonly _toastEl: HTMLElement;
  private readonly _playtestHudEl: HTMLElement;

  private readonly _minimap: CourseMinimap;
  private readonly _inspector: PropertyInspector;

  private _viewMode: StudioViewMode = 'split';
  private _leftTab: 'assets' | 'prefabs' | 'layers' | 'stats' = 'assets';
  private _libraryTab: 'saved' | 'starters' | 'world1' = 'saved';
  private _assetSearch = '';
  private _collapsedCategories = new Set<EntityCategory>();
  private _leftCollapsed = false;
  private _rightCollapsed = false;
  private _splitRatio = 0.5;
  private _splitting = false;
  private _motionSim = false;
  private _wonderPreview = false;
  private _playtestActive = false;
  private _3dStatus: 'loading' | 'ready' | 'error' = 'loading';
  private _3dDetail = '';
  private _activeModal: StudioModalKind = null;
  private _toastTimer: ReturnType<typeof setTimeout> | null = null;
  private _lastCamXPx = 240;
  private _lastLeftSig = '';
  private _unsub: (() => void) | null = null;
  private _disposed = false;

  // Live topbar / overlay element refs
  private _nameInput!: HTMLInputElement;
  private _phaseInput!: HTMLInputElement;
  private _playBtn!: HTMLButtonElement;
  private _playCursorBtn!: HTMLButtonElement;
  private _wonderBtn!: HTMLButtonElement;
  private _wonder3dStripBtn!: HTMLButtonElement;
  private _motionBtn!: HTMLButtonElement;
  private _undoBtn!: HTMLButtonElement;
  private _redoBtn!: HTMLButtonElement;
  private _gridSelect!: HTMLSelectElement;
  private _validatorBtn!: HTMLButtonElement;
  private _muteBtn!: HTMLButtonElement;
  private _localMuted = false;
  private _status3dPill!: HTMLElement;
  private _mood3dSelect!: HTMLSelectElement;
  private _smartGuidesBtn!: HTMLButtonElement;
  private _viewButtons = new Map<StudioViewMode, HTMLButtonElement>();
  private _leftTabButtons = new Map<string, HTMLButtonElement>();
  private _paletteIdx = 0;
  private _paletteExecs: Array<() => void> = [];

  constructor(root: HTMLElement, store: EditorStore, actions: StudioHostActions) {
    ensureStudioFontFace();
    this._root = root;
    this._store = store;
    this._actions = actions;

    if (typeof window !== 'undefined' && window.innerWidth < 1120) {
      this._leftCollapsed = true;
      this._rightCollapsed = true;
    }

    this._shell = document.createElement('div');
    this._shell.className = 'smw-studio-shell';
    this._shell.setAttribute('data-testid', 'studio-shell');

    // 1. Top Bar
    const topBar = this._buildTopBar();
    this._shell.appendChild(topBar);

    // 2. Main Body (Left Rail + Center Stage + Right Rail)
    const mainArea = document.createElement('div');
    mainArea.className = 'smw-studio-main';

    this._leftRail = document.createElement('aside');
    this._leftRail.className = 'smw-rail smw-left-rail';
    this._leftRail.setAttribute('data-testid', 'left-rail');

    const leftHeader = document.createElement('div');
    leftHeader.className = 'smw-rail-tabs';
    for (const t of [
      { id: 'assets', label: 'Assets' },
      { id: 'prefabs', label: 'Prefabs' },
      { id: 'layers', label: 'Layers' },
      { id: 'stats', label: 'Stats' },
    ] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'smw-rail-tab';
      btn.textContent = t.label;
      btn.setAttribute('data-testid', `left-tab-${t.id}`);
      btn.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._leftTab = t.id;
        this._renderLeftRailBody();
        this._syncLeftTabs();
      });
      this._leftTabButtons.set(t.id, btn);
      leftHeader.appendChild(btn);
    }

    const leftClose = document.createElement('button');
    leftClose.type = 'button';
    leftClose.className = 'smw-rail-collapse-btn';
    leftClose.title = 'Collapse Left Rail';
    leftClose.setAttribute('aria-label', 'Collapse Left Rail');
    leftClose.innerHTML = UI_ICONS.chevronLeft;
    leftClose.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._leftCollapsed = !this._leftCollapsed;
      this._syncRailVisibility();
    });
    leftHeader.appendChild(leftClose);

    this._leftBody = document.createElement('div');
    this._leftBody.className = 'smw-rail-body';
    this._leftRail.append(leftHeader, this._leftBody);

    // Center Stage Column
    const stageColumn = document.createElement('section');
    stageColumn.className = 'smw-stage-column';

    this._splitContainer = document.createElement('div');
    this._splitContainer.className = 'smw-split-stage';
    this._splitContainer.setAttribute('data-testid', 'split-stage');
    this._splitContainer.style.setProperty('--smw-split-pct', `${Math.round(this._splitRatio * 100)}%`);

    // 2D Pane
    this._canvas2dPane = document.createElement('div');
    this._canvas2dPane.className = 'smw-pane smw-pane-2d';
    this._canvas2dHost = document.createElement('div');
    this._canvas2dHost.className = 'smw-canvas2d-host';
    this._canvas2dHost.setAttribute('data-testid', 'canvas2d-host');
    const strip2d = this._build2dOverlayStrip();
    this._canvas2dPane.append(this._canvas2dHost, strip2d);

    // Split Resize Handle
    this._splitHandle = document.createElement('div');
    this._splitHandle.className = 'smw-split-handle';
    this._splitHandle.setAttribute('role', 'separator');
    this._splitHandle.setAttribute('aria-orientation', 'vertical');
    this._splitHandle.title = 'Drag to resize 2D / 3D split';
    this._splitHandle.addEventListener('pointerdown', this._onSplitPointerDown);

    // 3D Pane
    this._viewport3dPane = document.createElement('div');
    this._viewport3dPane.className = 'smw-pane smw-pane-3d';
    this._viewport3dHost = document.createElement('div');
    this._viewport3dHost.className = 'smw-viewport3d-host';
    this._viewport3dHost.setAttribute('data-testid', 'viewport3d-host');
    const strip3d = this._build3dOverlayStrip();
    this._viewport3dPane.append(this._viewport3dHost, strip3d);

    // Floating Playtest HUD inside stage
    this._playtestHudEl = this._buildPlaytestHud();

    this._splitContainer.append(
      this._canvas2dPane,
      this._splitHandle,
      this._viewport3dPane,
      this._playtestHudEl,
    );

    // Bottom Minimap Bar
    const minimapBar = document.createElement('div');
    minimapBar.className = 'smw-minimap-bar';
    this._minimapHost = document.createElement('div');
    this._minimapHost.className = 'smw-minimap-host';
    this._minimapHost.setAttribute('data-testid', 'minimap-host');
    minimapBar.appendChild(this._minimapHost);

    stageColumn.append(this._splitContainer, minimapBar);

    // Right Inspector Rail
    this._rightRail = document.createElement('aside');
    this._rightRail.className = 'smw-rail smw-right-rail';
    this._rightRail.setAttribute('data-testid', 'right-rail');

    const rightHeader = document.createElement('div');
    rightHeader.className = 'smw-right-rail-header';
    rightHeader.innerHTML = `<span class="smw-rail-heading">Inspector</span>`;
    const rightClose = document.createElement('button');
    rightClose.type = 'button';
    rightClose.className = 'smw-rail-collapse-btn';
    rightClose.title = 'Collapse Inspector';
    rightClose.setAttribute('aria-label', 'Collapse Inspector');
    rightClose.innerHTML = UI_ICONS.chevronRight;
    rightClose.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._rightCollapsed = !this._rightCollapsed;
      this._syncRailVisibility();
    });
    rightHeader.appendChild(rightClose);

    this._inspectorHost = document.createElement('div');
    this._inspectorHost.className = 'smw-inspector-host';
    this._inspectorHost.setAttribute('data-testid', 'inspector-host');
    this._rightRail.append(rightHeader, this._inspectorHost);

    mainArea.append(this._leftRail, stageColumn, this._rightRail);
    this._shell.appendChild(mainArea);

    // 3. Modals, Context Menu & Toast
    this._modalBackdrop = document.createElement('div');
    this._modalBackdrop.className = 'smw-modal-backdrop hidden';
    this._modalBackdrop.addEventListener('click', (e) => {
      if (e.target === this._modalBackdrop) this.openModal(null);
    });

    this._contextMenuEl = document.createElement('div');
    this._contextMenuEl.className = 'smw-context-menu hidden';
    this._contextMenuEl.setAttribute('role', 'menu');

    this._toastEl = document.createElement('div');
    this._toastEl.className = 'smw-toast hidden';
    this._toastEl.setAttribute('data-testid', 'studio-toast');

    this._shell.append(this._modalBackdrop, this._contextMenuEl, this._toastEl);
    this._root.appendChild(this._shell);

    // Mount Minimap & Inspector
    this._minimap = new CourseMinimap(this._minimapHost, this._store, {
      onPanToX: (x) => {
        this._lastCamXPx = x;
        this._actions.onPanToX(x);
      },
      onUiClick: this._actions.onUiClick,
    });

    this._inspector = new PropertyInspector(this._inspectorHost, this._store, {
      onFocusEntity: (ref) => this._actions.onFocusEntity(ref),
      onPlayFromCursor: (x, y) => this._actions.onStartPlaytest({ x, y }),
      onUiClick: this._actions.onUiClick,
      onEntityAudioCue: this._actions.onEntityAudioCue,
      onToast: (msg, variant) => this.setSavedToast(msg, variant),
    });

    window.addEventListener('pointermove', this._onSplitPointerMove);
    window.addEventListener('pointerup', this._onSplitPointerUp);
    window.addEventListener('pointerdown', this._onGlobalPointerDown);
    window.addEventListener('keydown', this._onGlobalKeyDown, true);

    this._unsub = this._store.subscribe(() => {
      if (!this._disposed) this._syncFromStore();
    });

    this._syncLeftTabs();
    this._renderLeftRailBody();
    this._syncRailVisibility();
    this.setViewMode(this._viewMode);
    this._syncFromStore();
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  getSlots(): {
    canvas2dHost: HTMLElement;
    viewport3dHost: HTMLElement;
    minimapHost: HTMLElement;
    splitContainer: HTMLElement;
  } {
    return {
      canvas2dHost: this._canvas2dHost,
      viewport3dHost: this._viewport3dHost,
      minimapHost: this._minimapHost,
      splitContainer: this._splitContainer,
    };
  }

  setViewMode(mode: StudioViewMode): void {
    this._viewMode = mode;
    this._splitContainer.dataset.viewMode = mode;
    this._canvas2dPane.classList.toggle('hidden', mode === '3d');
    this._viewport3dPane.classList.toggle('hidden', mode === '2d');
    this._splitHandle.classList.toggle('hidden', mode !== 'split');
    this._viewButtons.forEach((btn, k) => btn.classList.toggle('active', k === mode));
    if (typeof window !== 'undefined') {
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }
  }

  getViewMode(): StudioViewMode {
    return this._viewMode;
  }

  setPlaytestState(active: boolean, stats?: PlaytestStats): void {
    this._playtestActive = active;
    this._playBtn.classList.toggle('is-playing', active);
    this._playBtn.innerHTML = active
      ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg><span>STOP</span>`
      : `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg><span>PLAY</span>`;
    this._playtestHudEl.classList.toggle('hidden', !active);

    if (active && stats) {
      const heartsEl = this._playtestHudEl.querySelector('[data-hud="hearts"]');
      const coinsEl = this._playtestHudEl.querySelector('[data-hud="coins"]');
      const timeEl = this._playtestHudEl.querySelector('[data-hud="time"]');
      const wonderEl = this._playtestHudEl.querySelector('[data-hud="wonder"]');
      const clearEl = this._playtestHudEl.querySelector('[data-hud="cleared"]');
      if (heartsEl) heartsEl.textContent = String(stats.hearts);
      if (coinsEl) coinsEl.textContent = String(stats.coins);
      if (timeEl) timeEl.textContent = `${stats.timeSec.toFixed(1)}s`;
      if (wonderEl) wonderEl.classList.toggle('hidden', !stats.wonder);
      if (clearEl) clearEl.classList.toggle('hidden', !stats.cleared);
    }
  }

  setMotionSim(active: boolean): void {
    this._motionSim = active;
    this._motionBtn.classList.toggle('active', active);
    this._motionBtn.setAttribute('aria-pressed', String(active));
  }

  setWonderPreview(active: boolean): void {
    this._wonderPreview = active;
    this._wonderBtn.classList.toggle('active', active);
    this._wonderBtn.setAttribute('aria-pressed', String(active));
    this._wonder3dStripBtn.classList.toggle('active', active);
  }

  syncMuteState(muted?: boolean): void {
    if (typeof muted === 'boolean') {
      this._localMuted = muted;
    }
    this._syncMuteButton();
  }

  private _syncMuteButton(): void {
    if (!this._muteBtn) return;
    const muted = this._actions.isMuted ? this._actions.isMuted() : this._localMuted;
    this._muteBtn.classList.toggle('is-muted', muted);
    this._muteBtn.setAttribute('aria-pressed', String(muted));
    this._muteBtn.title = muted ? 'Unmute Studio Audio' : 'Mute Studio Audio';
    this._muteBtn.setAttribute('aria-label', muted ? 'Unmute Studio Audio' : 'Mute Studio Audio');
    this._muteBtn.innerHTML = muted ? UI_ICONS.speakerMuted : UI_ICONS.speakerOn;
  }

  set3dStatus(status: 'loading' | 'ready' | 'error', detail?: string): void {
    this._3dStatus = status;
    this._3dDetail = detail ?? '';
    this._status3dPill.dataset.status = status;
    if (status === 'loading') {
      this._status3dPill.textContent = detail || 'Loading 3D...';
    } else if (status === 'ready') {
      this._status3dPill.textContent = detail || '3D Diorama Ready';
    } else {
      this._status3dPill.textContent = detail || '3D Unavailable';
    }
    this._status3dPill.title = this._3dDetail || this._status3dPill.textContent;
  }

  setSavedToast(msg: string, variant: 'default' | 'ok' | 'warn' = 'default'): void {
    if (this._toastTimer !== null) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    this._toastEl.textContent = msg;
    this._toastEl.dataset.variant = variant;
    this._toastEl.classList.remove('hidden');
    this._toastTimer = setTimeout(() => {
      this._toastEl.classList.add('hidden');
      this._toastTimer = null;
    }, 3200);
  }

  openModal(which: StudioModalKind): void {
    this._activeModal = which;
    this.closeContextMenu();
    if (!which) {
      this._modalBackdrop.classList.add('hidden');
      this._modalBackdrop.innerHTML = '';
      return;
    }

    this._modalBackdrop.classList.remove('hidden');
    this._modalBackdrop.innerHTML = '';

    if (which === 'library') this._renderLibraryModal();
    else if (which === 'share') void this._renderShareModal();
    else if (which === 'validator') this._renderValidatorModal();
    else if (which === 'palette') this._renderPaletteModal();
    else if (which === 'shortcuts') this._renderShortcutsModal();
  }

  closeContextMenu(): void {
    this._contextMenuEl.classList.add('hidden');
    this._contextMenuEl.innerHTML = '';
  }

  openContextMenu(
    clientX: number,
    clientY: number,
    worldX: number,
    worldY: number,
    ref: EntityRef | null,
  ): void {
    this._contextMenuEl.innerHTML = '';

    const addItem = (
      label: string,
      iconSvg: string,
      onClick: () => void,
      opts: { danger?: boolean; disabled?: boolean; testId?: string } = {},
    ) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `smw-ctx-item${opts.danger ? ' danger' : ''}`;
      btn.innerHTML = `<span class="smw-ctx-icon">${iconSvg}</span><span class="smw-ctx-label">${escapeHtml(label)}</span>`;
      btn.disabled = Boolean(opts.disabled);
      if (opts.testId) btn.setAttribute('data-testid', opts.testId);
      btn.addEventListener('click', () => {
        this.closeContextMenu();
        onClick();
      });
      this._contextMenuEl.appendChild(btn);
    };

    const addDivider = () => {
      const hr = document.createElement('div');
      hr.className = 'smw-ctx-divider';
      this._contextMenuEl.appendChild(hr);
    };

    const cueOrClick = (cue: 'place' | 'erase' | 'undo' | 'redo' | 'assist' | 'prefab') => {
      if (this._actions.onEntityAudioCue) this._actions.onEntityAudioCue(cue);
      else this._actions.onUiClick?.();
    };

    if (ref) {
      const spec = ENTITY_CATALOG[ref.kind];
      const inMulti =
        this._store.selection.length > 1 &&
        this._store.selection.some((s) => s.kind === ref.kind && s.index === ref.index);
      const activeRefs = inMulti ? this._store.selection : [ref];
      const layer = getEntityLayer(ref.kind);
      const isLocked = this._store.layerLocked[layer];

      const hdr = document.createElement('div');
      hdr.className = 'smw-ctx-header';
      hdr.textContent = inMulti
        ? `${activeRefs.length} Selected · ${spec.label}`
        : `${spec.label} #${ref.index + 1}`;
      this._contextMenuEl.appendChild(hdr);

      addItem(
        'Select & Focus',
        UI_ICONS.ctxFocus,
        () => {
          this._actions.onUiClick?.();
          this._store.setSelection([ref]);
          this._actions.onFocusEntity(ref);
        },
        { testId: 'ctx-focus' },
      );

      addItem(
        inMulti ? `Duplicate Selection (${activeRefs.length})` : 'Duplicate (+24px)',
        UI_ICONS.ctxDuplicate,
        () => {
          if (!inMulti) this._store.setSelection([ref]);
          if (this._store.duplicateSelection(24).length > 0) cueOrClick('place');
          else this._actions.onUiClick?.();
        },
        { disabled: !inMulti && Boolean(spec.singleton), testId: 'ctx-duplicate' },
      );

      addItem(
        'Copy',
        UI_ICONS.ctxCopy,
        () => {
          this._actions.onUiClick?.();
          if (!inMulti) this._store.setSelection([ref]);
          const n = this._store.copySelection();
          this.setSavedToast(n > 1 ? `Copied ${n} items` : `Copied ${spec.label}`, 'ok');
        },
        { testId: 'ctx-copy' },
      );

      const hasAssist =
        activeRefs.some((r) => supportsCoinArc(r.kind)) ||
        canSnapEntityToGround(ref.kind) ||
        ref.kind === 'fish' ||
        ref.kind === 'faster_fish' ||
        ref.kind === 'blue_flame' ||
        ref.kind === 'fire_flame' ||
        ref.kind === 'bridge' ||
        ref.kind === 'rail';

      if (hasAssist) {
        addDivider();
      }

      if (activeRefs.some((r) => supportsCoinArc(r.kind))) {
        addItem(
          'Auto-Coin Arc Above',
          UI_ICONS.ctxCoinArc,
          () => {
            if (!inMulti) this._store.setSelection([ref]);
            const added = this._store.generateCoinArcForSelection();
            if (added > 0) {
              cueOrClick('assist');
              this.setSavedToast(`Added ${added} coin(s) in parabolic arc`, 'ok');
            } else {
              this._actions.onUiClick?.();
              this.setSavedToast('Coins already present along selection arc', 'default');
            }
          },
          { testId: 'ctx-coin-arc' },
        );
      }

      if (canSnapEntityToGround(ref.kind)) {
        addItem(
          'Snap to Ground',
          UI_ICONS.ctxSnapGround,
          () => {
            if (this._store.snapEntityToGround(ref)) {
              cueOrClick('assist');
              this.setSavedToast(`Snapped ${spec.label} to ground`, 'ok');
            } else {
              this._actions.onUiClick?.();
            }
          },
          { disabled: isLocked, testId: 'ctx-snap-ground' },
        );
      }

      if (
        ref.kind === 'fish' ||
        ref.kind === 'faster_fish' ||
        ref.kind === 'blue_flame' ||
        ref.kind === 'fire_flame'
      ) {
        addItem(
          'Snap to Nearest Water Gap',
          UI_ICONS.ctxWaterGap,
          () => {
            if (this._store.snapEntityToNearestGap(ref)) {
              cueOrClick('assist');
              this.setSavedToast(`Aligned ${spec.label} to nearest water gap`, 'ok');
            } else {
              this._actions.onUiClick?.();
              this.setSavedToast('No water gaps in course yet', 'warn');
            }
          },
          { disabled: isLocked, testId: 'ctx-snap-water-gap' },
        );
      }

      if (ref.kind === 'bridge') {
        addItem(
          'Add Twin Piers',
          UI_ICONS.ctxBridgePier,
          () => {
            const added = this._store.addTwinPiersForBridge(ref);
            cueOrClick('assist');
            this.setSavedToast(
              added > 0 ? `Added ${added} bridge support(s)` : 'Bridge piers already aligned',
              'ok',
            );
          },
          { testId: 'ctx-add-twin-piers' },
        );
      }

      if (ref.kind === 'rail') {
        addItem(
          'Prune Unused Rails',
          UI_ICONS.ctxPruneRails,
          () => {
            const pruned = this._store.pruneUnusedRails();
            if (pruned > 0) {
              cueOrClick('assist');
              this.setSavedToast(`Pruned ${pruned} unused rail(s)`, 'ok');
            } else {
              this._actions.onUiClick?.();
              this.setSavedToast('All rails are currently in use', 'default');
            }
          },
          { testId: 'ctx-prune-rails' },
        );
      }

      addDivider();

      addItem(
        'Mirror Selection',
        UI_ICONS.ctxMirror,
        () => {
          if (!inMulti) this._store.setSelection([ref]);
          this._store.mirrorSelectionHoriz();
          cueOrClick('assist');
        },
        { disabled: isLocked, testId: 'ctx-mirror' },
      );

      addItem(
        `${isLocked ? 'Unlock' : 'Lock'} ${LAYER_LABELS[layer]}`,
        isLocked ? UI_ICONS.ctxUnlock : UI_ICONS.ctxLock,
        () => {
          this._actions.onUiClick?.();
          this._store.setLayerLocked(layer, !isLocked);
          this.setSavedToast(`${!isLocked ? 'Locked' : 'Unlocked'} ${LAYER_LABELS[layer]}`, 'default');
        },
        { testId: 'ctx-toggle-layer-lock' },
      );

      addItem(
        'Playtest From Here',
        UI_ICONS.ctxPlay,
        () => {
          this._actions.onUiClick?.();
          this._actions.onStartPlaytest({
            x: Math.max(0, Math.round(worldX)),
            y: Math.min(FLOOR_Y, Math.round(worldY)),
          });
        },
        { testId: 'ctx-play-here' },
      );

      addDivider();

      addItem(
        'Delete',
        UI_ICONS.ctxDelete,
        () => {
          if (!inMulti) this._store.setSelection([ref]);
          if (this._store.deleteSelection() > 0) cueOrClick('erase');
          else this._actions.onUiClick?.();
        },
        { danger: true, disabled: !inMulti && ref.kind === 'player_start', testId: 'ctx-delete' },
      );
    } else {
      const brushSpec = ENTITY_CATALOG[this._store.activeBrushKind];
      addItem(
        `Place ${brushSpec.label} Here`,
        UI_ICONS.ctxPlace,
        () => {
          this._store.addEntity(this._store.activeBrushKind, worldX, worldY);
          cueOrClick('place');
        },
        { testId: 'ctx-place-here' },
      );
      if (this._store.clipboard.length > 0) {
        addItem(
          `Paste (${this._store.clipboard.length}) Here`,
          UI_ICONS.ctxPaste,
          () => {
            if (this._store.pasteAt(worldX, worldY).length > 0) cueOrClick('place');
            else this._actions.onUiClick?.();
          },
          { testId: 'ctx-paste-here' },
        );
      }
      addItem(
        'Playtest From Here',
        UI_ICONS.ctxPlay,
        () => {
          this._actions.onUiClick?.();
          this._actions.onStartPlaytest({
            x: Math.max(0, Math.round(worldX)),
            y: Math.min(FLOOR_Y, Math.round(worldY)),
          });
        },
        { testId: 'ctx-play-here' },
      );
      addDivider();
      const prefab =
        ARCHITECTURAL_PREFABS.find((p) => p.id === this._store.activePrefabId) ?? ARCHITECTURAL_PREFABS[0];
      addItem(
        `Stamp Prefab: ${prefab.name}`,
        UI_ICONS.ctxPrefab,
        () => {
          this._store.stampPrefab(prefab.id, worldX, FLOOR_Y);
          cueOrClick('prefab');
        },
        { testId: 'ctx-stamp-prefab' },
      );
      if (this._store.selection.some((s) => supportsCoinArc(s.kind))) {
        addItem(
          'Auto-Coin Arc Above',
          UI_ICONS.ctxCoinArc,
          () => {
            const added = this._store.generateCoinArcForSelection();
            if (added > 0) {
              cueOrClick('assist');
              this.setSavedToast(`Added ${added} coin(s) in parabolic arc`, 'ok');
            } else {
              this._actions.onUiClick?.();
            }
          },
          { testId: 'ctx-coin-arc' },
        );
      }
      if (this._store.selection.length > 0) {
        addItem(
          'Mirror Selection',
          UI_ICONS.ctxMirror,
          () => {
            this._store.mirrorSelectionHoriz();
            cueOrClick('assist');
          },
          { testId: 'ctx-mirror' },
        );
      }
      if ((this._store.level.rails?.length ?? 0) > 0) {
        addItem(
          'Prune Unused Rails',
          UI_ICONS.ctxPruneRails,
          () => {
            const pruned = this._store.pruneUnusedRails();
            if (pruned > 0) {
              cueOrClick('assist');
              this.setSavedToast(`Pruned ${pruned} unused rail(s)`, 'ok');
            } else {
              this._actions.onUiClick?.();
              this.setSavedToast('All rails are currently in use', 'default');
            }
          },
          { testId: 'ctx-prune-rails' },
        );
      }
      addItem(
        'Fit Whole Course',
        UI_ICONS.ctxFit,
        () => {
          this._actions.onUiClick?.();
          this._actions.onFitCourse();
        },
        { testId: 'ctx-fit-course' },
      );
    }

    this._contextMenuEl.classList.remove('hidden');
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
    const rect = this._contextMenuEl.getBoundingClientRect();
    const menuW = rect.width > 0 ? rect.width : 232;
    const menuH = rect.height > 0 ? rect.height : 280;
    const left = Math.max(8, Math.min(vw - menuW - 8, clientX));
    const top = Math.max(8, Math.min(vh - menuH - 8, clientY));
    this._contextMenuEl.style.left = `${left}px`;
    this._contextMenuEl.style.top = `${top}px`;
  }

  syncViewportCamera(camXPx: number, visibleWidthPx: number): void {
    this._lastCamXPx = camXPx;
    this._minimap.syncViewport(camXPx, visibleWidthPx);
  }

  dispose(): void {
    this._disposed = true;
    if (this._toastTimer !== null) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    window.removeEventListener('pointermove', this._onSplitPointerMove);
    window.removeEventListener('pointerup', this._onSplitPointerUp);
    window.removeEventListener('pointerdown', this._onGlobalPointerDown);
    window.removeEventListener('keydown', this._onGlobalKeyDown, true);
    this._unsub?.();
    this._unsub = null;
    this._minimap.dispose();
    this._inspector.dispose();
    this._shell.remove();
  }

  // -------------------------------------------------------------------------
  // Top Bar & Overlay Strips
  // -------------------------------------------------------------------------

  private _buildTopBar(): HTMLElement {
    const bar = document.createElement('header');
    bar.className = 'smw-topbar';
    bar.setAttribute('data-testid', 'studio-topbar');

    // Left cluster
    const left = document.createElement('div');
    left.className = 'smw-topbar-group smw-topbar-left';

    const toggleLeftBtn = document.createElement('button');
    toggleLeftBtn.type = 'button';
    toggleLeftBtn.className = 'smw-btn smw-btn-icon smw-mobile-rail-btn';
    toggleLeftBtn.title = 'Toggle Assets & Layers Rail';
    toggleLeftBtn.setAttribute('data-testid', 'btn-toggle-left-rail');
    toggleLeftBtn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg>`;
    toggleLeftBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._leftCollapsed = !this._leftCollapsed;
      this._syncRailVisibility();
    });

    const backLink = document.createElement('a');
    backLink.className = 'smw-back-link';
    backLink.href = '../';
    backLink.innerHTML = `${UI_ICONS.arrowLeft}<span>Game</span>`;
    backLink.setAttribute('data-testid', 'link-back-game');

    const brand = document.createElement('div');
    brand.className = 'smw-brand';
    brand.innerHTML = `<img class="smw-brand-logo" src="${assetUrl('ui/super_mango_whimsy_logo.webp')}" alt="Mango Studio" /><span class="smw-brand-badge">STUDIO</span>`;

    const titleEdit = document.createElement('div');
    titleEdit.className = 'smw-title-edit';

    this._phaseInput = document.createElement('input');
    this._phaseInput.type = 'text';
    this._phaseInput.className = 'smw-phase-input';
    this._phaseInput.placeholder = 'C-1';
    this._phaseInput.title = 'Phase Code';
    this._phaseInput.setAttribute('data-testid', 'input-phase-code');
    this._phaseInput.addEventListener('focus', () => this._store.beginTransaction());
    this._phaseInput.addEventListener('input', () => {
      this._store.updateLevelMeta({ phaseCode: this._phaseInput.value });
    });
    this._phaseInput.addEventListener('change', () => this._store.commitTransaction('phaseCode'));
    this._phaseInput.addEventListener('blur', () => this._store.commitTransaction('phaseCode'));

    this._nameInput = document.createElement('input');
    this._nameInput.type = 'text';
    this._nameInput.className = 'smw-name-input';
    this._nameInput.placeholder = 'Untitled Diorama';
    this._nameInput.title = 'Course Name';
    this._nameInput.setAttribute('data-testid', 'input-level-name');
    this._nameInput.addEventListener('focus', () => this._store.beginTransaction());
    this._nameInput.addEventListener('input', () => {
      this._store.updateLevelMeta({ name: this._nameInput.value });
    });
    this._nameInput.addEventListener('change', () => {
      if (!this._nameInput.value.trim()) {
        this._nameInput.value = 'Untitled Diorama';
        this._store.updateLevelMeta({ name: 'Untitled Diorama' });
      }
      this._store.commitTransaction('name');
    });
    this._nameInput.addEventListener('blur', () => {
      if (!this._nameInput.value.trim()) {
        this._nameInput.value = 'Untitled Diorama';
        this._store.updateLevelMeta({ name: 'Untitled Diorama' });
      }
      this._store.commitTransaction('name');
    });

    titleEdit.append(this._phaseInput, this._nameInput);
    left.append(toggleLeftBtn, backLink, brand, titleEdit);

    // Center cluster
    const center = document.createElement('div');
    center.className = 'smw-topbar-group smw-topbar-center';

    const viewSwitch = document.createElement('div');
    viewSwitch.className = 'smw-segmented';
    for (const m of [
      { id: '2d' as const, label: '2D' },
      { id: 'split' as const, label: 'Split' },
      { id: '3d' as const, label: '3D' },
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'smw-seg-btn';
      btn.textContent = m.label;
      btn.setAttribute('data-testid', `view-mode-${m.id}`);
      btn.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this.setViewMode(m.id);
        this._actions.onViewModeChange(m.id);
      });
      this._viewButtons.set(m.id, btn);
      viewSwitch.appendChild(btn);
    }

    this._playBtn = document.createElement('button');
    this._playBtn.type = 'button';
    this._playBtn.className = 'smw-btn smw-btn-play';
    this._playBtn.setAttribute('data-testid', 'btn-playtest');
    this._playBtn.title = 'Playtest Stage (P / F5)';
    this._playBtn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg><span>PLAY</span>`;
    this._playBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      if (this._playtestActive) this._actions.onStopPlaytest();
      else this._actions.onStartPlaytest();
    });

    this._playCursorBtn = document.createElement('button');
    this._playCursorBtn.type = 'button';
    this._playCursorBtn.className = 'smw-btn smw-btn-sm';
    this._playCursorBtn.textContent = 'Play Cursor';
    this._playCursorBtn.title = 'Click anywhere on 2D blueprint to playtest from that spot';
    this._playCursorBtn.setAttribute('data-testid', 'btn-play-cursor');
    this._playCursorBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._store.setTool(this._store.tool === 'play_cursor' ? 'select' : 'play_cursor');
    });

    this._wonderBtn = document.createElement('button');
    this._wonderBtn.type = 'button';
    this._wonderBtn.className = 'smw-btn smw-btn-sm';
    this._wonderBtn.textContent = 'Whimsy Glow';
    this._wonderBtn.title = 'Toggle 3D Whimsy Aurora & Wonder Wave preview';
    this._wonderBtn.setAttribute('data-testid', 'btn-wonder-preview');
    this._wonderBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      const next = !this._wonderPreview;
      this.setWonderPreview(next);
      this._actions.onToggleWonderPreview?.(next);
    });

    this._motionBtn = document.createElement('button');
    this._motionBtn.type = 'button';
    this._motionBtn.className = 'smw-btn smw-btn-sm';
    this._motionBtn.textContent = '2D Sim';
    this._motionBtn.title = 'Toggle 2D Blueprint live motion simulation (M)';
    this._motionBtn.setAttribute('data-testid', 'btn-motion-sim');
    this._motionBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      const next = !this._motionSim;
      this.setMotionSim(next);
      this._actions.onToggleMotionSim(next);
    });

    center.append(viewSwitch, this._playBtn, this._playCursorBtn, this._wonderBtn, this._motionBtn);

    // Right cluster
    const right = document.createElement('div');
    right.className = 'smw-topbar-group smw-topbar-right';

    this._undoBtn = document.createElement('button');
    this._undoBtn.type = 'button';
    this._undoBtn.className = 'smw-btn smw-btn-icon';
    this._undoBtn.title = 'Undo (Ctrl+Z)';
    this._undoBtn.setAttribute('data-testid', 'btn-undo');
    this._undoBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`;
    this._undoBtn.addEventListener('click', () => {
      if (this._store.undo()) {
        if (this._actions.onEntityAudioCue) this._actions.onEntityAudioCue('undo');
        else this._actions.onUiClick?.();
      } else {
        this._actions.onUiClick?.();
      }
    });

    this._redoBtn = document.createElement('button');
    this._redoBtn.type = 'button';
    this._redoBtn.className = 'smw-btn smw-btn-icon';
    this._redoBtn.title = 'Redo (Ctrl+Shift+Z)';
    this._redoBtn.setAttribute('data-testid', 'btn-redo');
    this._redoBtn.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>`;
    this._redoBtn.addEventListener('click', () => {
      if (this._store.redo()) {
        if (this._actions.onEntityAudioCue) this._actions.onEntityAudioCue('redo');
        else this._actions.onUiClick?.();
      } else {
        this._actions.onUiClick?.();
      }
    });

    this._gridSelect = document.createElement('select');
    this._gridSelect.className = 'smw-select smw-grid-select';
    this._gridSelect.title = 'Snap Grid Resolution';
    this._gridSelect.setAttribute('data-testid', 'select-grid-snap');
    for (const g of [
      { value: '48', label: '48px Tile' },
      { value: '16', label: '16px' },
      { value: '8', label: '8px' },
      { value: '0', label: 'Free' },
    ]) {
      const opt = document.createElement('option');
      opt.value = g.value;
      opt.textContent = g.label;
      this._gridSelect.appendChild(opt);
    }
    this._gridSelect.addEventListener('change', () => {
      this._actions.onUiClick?.();
      const val = Number(this._gridSelect.value) as 48 | 16 | 8 | 0;
      this._store.setGridSizePx(val);
      this._store.setSnapToGrid(val > 0);
    });

    this._validatorBtn = document.createElement('button');
    this._validatorBtn.type = 'button';
    this._validatorBtn.className = 'smw-validator-pill';
    this._validatorBtn.setAttribute('data-testid', 'btn-validator');
    this._validatorBtn.title = 'Open Physics & Volume Validator';
    this._validatorBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this.openModal('validator');
    });

    const templatesBtn = this._makeTopBtn('Templates', 'btn-templates', () => {
      this._libraryTab = 'starters';
      this.openModal('library');
    });

    const saveBtn = this._makeTopBtn('Save', 'btn-save-stage', () => {
      void this._actions.onSaveToLibrary();
    }, 'smw-btn smw-btn-sm smw-btn-amber');

    const libraryBtn = this._makeTopBtn('Library', 'btn-library', () => {
      this._libraryTab = 'saved';
      this.openModal('library');
    });

    const shareBtn = this._makeTopBtn('Share', 'btn-share-stage', () => {
      this.openModal('share');
    }, 'smw-btn smw-btn-sm smw-btn-cyan');

    this._muteBtn = document.createElement('button');
    this._muteBtn.type = 'button';
    this._muteBtn.id = 'btn-studio-mute';
    this._muteBtn.className = 'smw-btn smw-btn-icon smw-mute-btn';
    this._muteBtn.setAttribute('data-testid', 'btn-studio-mute');
    this._muteBtn.addEventListener('click', () => {
      const nextMuted = this._actions.onToggleMute ? this._actions.onToggleMute() : !this._localMuted;
      this._localMuted = nextMuted;
      this._syncMuteButton();
      if (!nextMuted) {
        this._actions.onUiClick?.();
      }
    });
    this._syncMuteButton();

    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.className = 'smw-btn smw-btn-icon';
    helpBtn.textContent = '?';
    helpBtn.title = 'Shortcuts & Command Palette (Ctrl+K)';
    helpBtn.setAttribute('data-testid', 'btn-shortcuts');
    helpBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this.openModal('shortcuts');
    });

    const toggleRightBtn = document.createElement('button');
    toggleRightBtn.type = 'button';
    toggleRightBtn.className = 'smw-btn smw-btn-icon smw-mobile-rail-btn';
    toggleRightBtn.title = 'Toggle Inspector Rail';
    toggleRightBtn.setAttribute('data-testid', 'btn-toggle-right-rail');
    toggleRightBtn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="15" y1="4" x2="15" y2="20"/></svg>`;
    toggleRightBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._rightCollapsed = !this._rightCollapsed;
      this._syncRailVisibility();
    });

    right.append(
      this._undoBtn,
      this._redoBtn,
      this._gridSelect,
      this._validatorBtn,
      templatesBtn,
      saveBtn,
      libraryBtn,
      shareBtn,
      this._muteBtn,
      helpBtn,
      toggleRightBtn,
    );

    bar.append(left, center, right);
    return bar;
  }

  private _makeTopBtn(
    label: string,
    testId: string,
    onClick: () => void,
    className = 'smw-btn smw-btn-sm',
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.setAttribute('data-testid', testId);
    btn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      onClick();
    });
    return btn;
  }

  private _build2dOverlayStrip(): HTMLElement {
    const strip = document.createElement('div');
    strip.className = 'smw-pane-overlay smw-pane-overlay-2d';

    const zoomOut = this._makeTopBtn('', 'btn-zoom-out', () => this._actions.onZoomDelta(0.84), 'smw-btn smw-btn-xs');
    zoomOut.innerHTML = UI_ICONS.minus;
    zoomOut.title = 'Zoom Out';
    zoomOut.setAttribute('aria-label', 'Zoom Out');
    const fitBtn = this._makeTopBtn('Fit', 'btn-fit-course', () => this._actions.onFitCourse(), 'smw-btn smw-btn-xs');
    const zoomIn = this._makeTopBtn('', 'btn-zoom-in', () => this._actions.onZoomDelta(1.2), 'smw-btn smw-btn-xs');
    zoomIn.innerHTML = UI_ICONS.plus;
    zoomIn.title = 'Zoom In';
    zoomIn.setAttribute('aria-label', 'Zoom In');

    this._smartGuidesBtn = document.createElement('button');
    this._smartGuidesBtn.type = 'button';
    this._smartGuidesBtn.className = 'smw-btn smw-btn-xs';
    this._smartGuidesBtn.textContent = 'Guides';
    this._smartGuidesBtn.title = 'Toggle Smart Alignment Guides';
    this._smartGuidesBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._store.setSmartGuides(!this._store.smartGuides);
    });

    const cmdBtn = this._makeTopBtn('', 'btn-open-palette', () => this.openModal('palette'), 'smw-btn smw-btn-xs');
    cmdBtn.innerHTML = `${UI_ICONS.keyboard}<span>Ctrl+K</span>`;
    cmdBtn.title = 'Open Quick Command Palette (Ctrl+K)';

    strip.append(zoomOut, fitBtn, zoomIn, this._smartGuidesBtn, cmdBtn);
    return strip;
  }

  private _build3dOverlayStrip(): HTMLElement {
    const strip = document.createElement('div');
    strip.className = 'smw-pane-overlay smw-pane-overlay-3d';

    this._status3dPill = document.createElement('span');
    this._status3dPill.className = 'smw-3d-status-pill';
    this._status3dPill.setAttribute('data-testid', 'status-3d-pill');
    this._status3dPill.dataset.status = this._3dStatus;
    this._status3dPill.textContent = 'Loading 3D...';

    this._mood3dSelect = document.createElement('select');
    this._mood3dSelect.className = 'smw-select smw-select-xs';
    this._mood3dSelect.title = '3D Atmosphere Lighting Mood';
    this._mood3dSelect.setAttribute('data-testid', 'select-3d-mood');
    for (const key of Object.keys(LIGHTING_MOOD_META) as LightingPreset[]) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = LIGHTING_MOOD_META[key].shortLabel;
      this._mood3dSelect.appendChild(opt);
    }
    this._mood3dSelect.addEventListener('change', () => {
      this._actions.onUiClick?.();
      this._store.setLightingPreset(this._mood3dSelect.value as LightingPreset);
    });

    this._wonder3dStripBtn = document.createElement('button');
    this._wonder3dStripBtn.type = 'button';
    this._wonder3dStripBtn.className = 'smw-btn smw-btn-xs';
    this._wonder3dStripBtn.textContent = 'Whimsy';
    this._wonder3dStripBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      const next = !this._wonderPreview;
      this.setWonderPreview(next);
      this._actions.onToggleWonderPreview?.(next);
    });

    strip.append(this._status3dPill, this._mood3dSelect, this._wonder3dStripBtn);
    return strip;
  }

  private _buildPlaytestHud(): HTMLElement {
    const hud = document.createElement('div');
    hud.className = 'smw-playtest-hud hidden';
    hud.setAttribute('data-testid', 'playtest-hud');
    hud.innerHTML = `
      <span class="smw-pt-stat"><img src="${assetUrl('ui/icon_heart.svg')}" alt="HP"/><strong data-hud="hearts">3</strong></span>
      <span class="smw-pt-stat"><img src="${assetUrl('ui/icon_coin.svg')}" alt="Coins"/><strong data-hud="coins">0</strong></span>
      <span class="smw-pt-stat smw-pt-time">TIME <strong data-hud="time">0.0s</strong></span>
      <span class="smw-pt-badge hidden" data-hud="wonder">WHIMSY</span>
      <span class="smw-pt-badge smw-pt-clear hidden" data-hud="cleared">STAGE CLEAR!</span>
      <button type="button" class="smw-btn smw-btn-xs" data-pt="restart">Restart (R)</button>
      <button type="button" class="smw-btn smw-btn-xs smw-btn-danger" data-pt="stop">Stop (Esc)</button>
    `;
    hud.querySelector('[data-pt="restart"]')?.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._actions.onStartPlaytest();
    });
    hud.querySelector('[data-pt="stop"]')?.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._actions.onStopPlaytest();
    });
    return hud;
  }

  // -------------------------------------------------------------------------
  // Left Rail: Assets, Prefabs, Layers, Stats
  // -------------------------------------------------------------------------

  private _syncLeftTabs(): void {
    this._leftTabButtons.forEach((btn, id) => {
      btn.classList.toggle('active', id === this._leftTab);
    });
  }

  private _syncRailVisibility(): void {
    this._leftRail.classList.toggle('collapsed', this._leftCollapsed);
    this._rightRail.classList.toggle('collapsed', this._rightCollapsed);
    if (typeof window !== 'undefined') {
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }
  }

  private _computeLeftSig(): string {
    if (this._leftTab === 'assets') {
      return `assets:${this._store.tool}:${this._store.activeBrushKind}:${this._assetSearch}`;
    }
    if (this._leftTab === 'prefabs') {
      return `prefabs:${this._store.tool}:${this._store.activePrefabId}`;
    }
    if (this._leftTab === 'layers') {
      return `layers:${JSON.stringify(this._store.layerVisible)}:${JSON.stringify(this._store.layerLocked)}`;
    }
    const a = this._store.analytics;
    const lvl = this._store.level;
    return `stats:${a.widthPx}:${a.totalCollectibles}:${a.totalEnemies}:${a.totalHazards}:${a.waterGapCount}:${a.difficultyScore}:${lvl.par_time}:${lvl.checkpoints?.length ?? 0}:${lvl.rails?.length ?? 0}:${Boolean(lvl.wonder_flower)}:${Boolean(lvl.wonder_seed)}:${Boolean(lvl.last_star)}`;
  }

  private _renderLeftRailBody(): void {
    this._lastLeftSig = this._computeLeftSig();
    const prevScroll = this._leftBody.scrollTop;
    this._leftBody.innerHTML = '';

    if (this._leftTab === 'assets') this._renderAssetsTab();
    else if (this._leftTab === 'prefabs') this._renderPrefabsTab();
    else if (this._leftTab === 'layers') this._renderLayersTab();
    else this._renderStatsTab();

    this._leftBody.scrollTop = prevScroll;
  }

  private _renderAssetsTab(): void {
    // Tool Strip
    const toolStrip = document.createElement('div');
    toolStrip.className = 'smw-tool-strip';
    for (const tool of TOOL_SPECS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `smw-tool-btn${this._store.tool === tool.id ? ' active' : ''}`;
      btn.title = `${tool.label} (${tool.hotkey})`;
      btn.setAttribute('data-testid', `tool-${tool.id}`);
      btn.innerHTML = `${tool.icon}<span>${tool.label}</span>`;
      btn.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._store.setTool(tool.id);
      });
      toolStrip.appendChild(btn);
    }
    this._leftBody.appendChild(toolStrip);

    // Search Input
    const searchWrap = document.createElement('div');
    searchWrap.className = 'smw-search-wrap';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'smw-input smw-search-input';
    searchInput.placeholder = 'Filter 37 assets (e.g. bridge, saw, coin)...';
    searchInput.value = this._assetSearch;
    searchInput.setAttribute('data-testid', 'input-asset-search');
    searchInput.addEventListener('input', () => {
      this._assetSearch = searchInput.value;
      this._renderAssetCategories(listWrap);
    });
    searchWrap.appendChild(searchInput);
    this._leftBody.appendChild(searchWrap);

    const listWrap = document.createElement('div');
    listWrap.className = 'smw-asset-categories';
    this._renderAssetCategories(listWrap);
    this._leftBody.appendChild(listWrap);
  }

  private _renderAssetCategories(container: HTMLElement): void {
    container.innerHTML = '';
    const q = this._assetSearch.trim().toLowerCase();

    for (const cat of CATEGORY_ORDER) {
      const items = ENTITY_KINDS.map((k) => ENTITY_CATALOG[k]).filter((spec) => {
        if (spec.category !== cat.id) return false;
        if (!q) return true;
        return (
          spec.label.toLowerCase().includes(q) ||
          spec.shortLabel.toLowerCase().includes(q) ||
          spec.kind.toLowerCase().includes(q) ||
          cat.label.toLowerCase().includes(q)
        );
      });
      if (items.length === 0) continue;

      const group = document.createElement('div');
      group.className = 'smw-cat-group';
      const isCollapsed = !q && this._collapsedCategories.has(cat.id);

      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'smw-cat-header';
      header.innerHTML = `<span>${cat.label}</span><span class="smw-cat-count">${items.length}${isCollapsed ? UI_ICONS.chevronRightSm : UI_ICONS.chevronDownSm}</span>`;
      header.addEventListener('click', () => {
        this._actions.onUiClick?.();
        if (this._collapsedCategories.has(cat.id)) this._collapsedCategories.delete(cat.id);
        else this._collapsedCategories.add(cat.id);
        this._renderAssetCategories(container);
      });
      group.appendChild(header);

      if (!isCollapsed) {
        const grid = document.createElement('div');
        grid.className = 'smw-asset-grid';
        for (const spec of items) {
          const isArmed =
            this._store.activeBrushKind === spec.kind &&
            (this._store.tool === 'place' || this._store.tool === 'paint');
          const tile = document.createElement('button');
          tile.type = 'button';
          tile.className = `smw-asset-tile${isArmed ? ' active' : ''}`;
          tile.setAttribute('data-testid', `asset-${spec.kind}`);
          tile.title = `${spec.label}${spec.hotkey ? ` (Key ${spec.hotkey})` : ''}`;
          tile.style.setProperty('--asset-accent', spec.accentColor);
          tile.innerHTML = `
            <span class="smw-asset-svg">${spec.iconSvg}</span>
            <span class="smw-asset-name">${escapeHtml(spec.shortLabel)}</span>
            ${spec.hotkey ? `<span class="smw-asset-hotkey">${spec.hotkey}</span>` : ''}
          `;
          tile.addEventListener('click', () => {
            this._actions.onUiClick?.();
            this._store.setActiveBrushKind(spec.kind);
            if (this._store.tool !== 'paint') {
              this._store.setTool('place');
            }
          });
          grid.appendChild(tile);
        }
        group.appendChild(grid);
      }

      container.appendChild(group);
    }
  }

  private _renderPrefabsTab(): void {
    const intro = document.createElement('div');
    intro.className = 'smw-rail-note';
    intro.textContent = 'Arm a multi-entity prefab to stamp on click, or stamp directly at the current camera view.';
    this._leftBody.appendChild(intro);

    const list = document.createElement('div');
    list.className = 'smw-prefab-list';

    for (const p of ARCHITECTURAL_PREFABS) {
      const armed = this._store.tool === 'prefab' && this._store.activePrefabId === p.id;
      const card = document.createElement('div');
      card.className = `smw-prefab-card${armed ? ' active' : ''}`;
      card.setAttribute('data-testid', `prefab-${p.id}`);
      card.style.setProperty('--prefab-accent', p.accentColor);

      const entityCount =
        (p.platforms?.length ?? 0) +
        (p.bridges?.length ?? 0) +
        (p.float_platforms?.length ?? 0) +
        (p.rails?.length ?? 0) +
        (p.coins?.length ?? 0) +
        (p.axe_traps?.length ?? 0) +
        (p.circular_saws?.length ?? 0) +
        (p.vines?.length ?? 0) +
        (p.ladders?.length ?? 0) +
        (p.ropes?.length ?? 0);

      card.innerHTML = `
        <div class="smw-prefab-head">
          <strong>${escapeHtml(p.name)}</strong>
          <span class="smw-badge">${p.widthPx}px · ${entityCount}+ pcs</span>
        </div>
        <p class="smw-prefab-desc">${escapeHtml(p.description)}</p>
      `;

      const row = document.createElement('div');
      row.className = 'smw-btn-grid-2';

      const armBtn = document.createElement('button');
      armBtn.type = 'button';
      armBtn.className = `smw-btn smw-btn-xs${armed ? ' smw-btn-cyan' : ''}`;
      armBtn.textContent = armed ? 'Armed (Click Canvas)' : 'Arm Stamp Tool';
      armBtn.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._store.setActivePrefabId(p.id);
        this._store.setTool('prefab');
      });

      const stampNowBtn = document.createElement('button');
      stampNowBtn.type = 'button';
      stampNowBtn.className = 'smw-btn smw-btn-xs smw-btn-amber';
      stampNowBtn.textContent = 'Stamp at View';
      stampNowBtn.addEventListener('click', () => {
        const targetX = Math.max(48, Math.round(this._lastCamXPx - p.widthPx * 0.5));
        this._store.stampPrefab(p.id, targetX, FLOOR_Y);
        if (this._actions.onEntityAudioCue) this._actions.onEntityAudioCue('prefab');
        else this._actions.onUiClick?.();
        this.setSavedToast(`Stamped ${p.name}`, 'ok');
      });

      row.append(armBtn, stampNowBtn);
      card.appendChild(row);
      list.appendChild(card);
    }

    this._leftBody.appendChild(list);
  }

  private _renderLayersTab(): void {
    const list = document.createElement('div');
    list.className = 'smw-layer-list';

    for (const layerId of ALL_LAYERS) {
      const visible = this._store.layerVisible[layerId];
      const locked = this._store.layerLocked[layerId];

      const row = document.createElement('div');
      row.className = `smw-layer-row${!visible ? ' is-hidden' : ''}${locked ? ' is-locked' : ''}`;

      const nameEl = document.createElement('span');
      nameEl.className = 'smw-layer-name';
      nameEl.textContent = LAYER_LABELS[layerId];

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = `smw-btn smw-btn-xs${visible ? ' active' : ''}`;
      visBtn.textContent = visible ? 'Eye' : 'Off';
      visBtn.title = 'Toggle Layer Visibility';
      visBtn.setAttribute('data-testid', `layer-vis-${layerId}`);
      visBtn.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._store.setLayerVisible(layerId, !this._store.layerVisible[layerId]);
      });

      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = `smw-btn smw-btn-xs${locked ? ' smw-btn-amber' : ''}`;
      lockBtn.textContent = locked ? 'Locked' : 'Lock';
      lockBtn.title = 'Toggle Layer Lock';
      lockBtn.setAttribute('data-testid', `layer-lock-${layerId}`);
      lockBtn.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._store.setLayerLocked(layerId, !this._store.layerLocked[layerId]);
      });

      const selAllBtn = document.createElement('button');
      selAllBtn.type = 'button';
      selAllBtn.className = 'smw-btn smw-btn-xs';
      selAllBtn.textContent = 'All';
      selAllBtn.title = 'Select all entities in this layer';
      selAllBtn.setAttribute('data-testid', `layer-select-${layerId}`);
      selAllBtn.disabled =
        locked || layerId === 'physics_arcs' || layerId === 'validation' || layerId === 'ghost_trail';
      selAllBtn.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._store.selectAllInLayer(layerId);
      });

      row.append(nameEl, visBtn, lockBtn, selAllBtn);
      list.appendChild(row);
    }

    this._leftBody.appendChild(list);
  }

  private _renderStatsTab(): void {
    const a = this._store.analytics;
    const lvl = this._store.level;

    const wrap = document.createElement('div');
    wrap.className = 'smw-stats-panel';

    const gapRatio = Math.min(100, Math.round((a.waterGapCount / a.waterGapMax) * 100));
    const gapOver = a.waterGapCount > a.waterGapMax;

    wrap.innerHTML = `
      <div class="smw-stat-card">
        <div class="smw-stat-row"><span>Course Width</span><strong>${a.widthPx}px (${a.widthMeters}m · ${lvl.screen_count} sc)</strong></div>
        <div class="smw-stat-row"><span>Difficulty</span><strong>${a.difficultyScore}/100 · ${escapeHtml(a.difficultyLabel)}</strong></div>
        <div class="smw-stat-row"><span>Est. Par Time</span><strong>${a.estimatedParSec}s (Cur: ${lvl.par_time}s)</strong></div>
      </div>

      <div class="smw-stat-card">
        <div class="smw-stat-row">
          <span>Water Gaps</span>
          <strong class="${gapOver ? 'text-danger' : ''}">${a.waterGapCount} / ${a.waterGapMax}</strong>
        </div>
        <div class="smw-meter">
          <div class="smw-meter-fill${gapOver ? ' danger' : ''}" style="width:${gapRatio}%"></div>
        </div>
      </div>

      <div class="smw-stat-grid">
        <div class="smw-stat-pill"><span>Coins</span><strong>${a.totalCoins}</strong></div>
        <div class="smw-stat-pill"><span>Heal Stars</span><strong>${a.totalStars}</strong></div>
        <div class="smw-stat-pill"><span>Whimsy Coins</span><strong>${a.totalWonderCoins}</strong></div>
        <div class="smw-stat-pill"><span>Enemies</span><strong>${a.totalEnemies}</strong></div>
        <div class="smw-stat-pill"><span>Hazards</span><strong>${a.totalHazards}</strong></div>
        <div class="smw-stat-pill"><span>Collectibles</span><strong>${a.totalCollectibles}</strong></div>
      </div>
    `;

    const applyParBtn = document.createElement('button');
    applyParBtn.type = 'button';
    applyParBtn.className = 'smw-btn smw-btn-sm smw-btn-amber';
    applyParBtn.textContent = `Set Par Time = ${a.estimatedParSec}s`;
    applyParBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._store.applyEstimatedParTime();
      this.setSavedToast(`Par time updated to ${a.estimatedParSec}s`, 'ok');
    });
    wrap.appendChild(applyParBtn);

    // Kishotenketsu intensity chart
    const chartCard = document.createElement('div');
    chartCard.className = 'smw-stat-card';
    chartCard.innerHTML = `<div class="smw-insp-section-title">Kishotenketsu Pacing Intensity</div>`;
    const barsRow = document.createElement('div');
    barsRow.className = 'smw-pacing-bars';

    a.screenIntensity.forEach((pct, idx) => {
      const col = document.createElement('button');
      col.type = 'button';
      col.className = 'smw-pacing-col';
      col.title = `Screen S${idx + 1}: ${pct}% intensity (Click to pan)`;
      const hPct = Math.max(8, pct);
      col.innerHTML = `<span class="smw-pacing-bar-wrap"><span class="smw-pacing-bar" style="height:${hPct}%"></span></span><span class="smw-pacing-lbl">S${idx + 1}</span>`;
      col.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._actions.onPanToX(idx * 400 + 200);
      });
      barsRow.appendChild(col);
    });

    chartCard.appendChild(barsRow);
    wrap.appendChild(chartCard);

    // Course Balance Report Summary Card
    const report = this._store.computeBalanceReport();
    const okCnt = report.filter((r) => r.status === 'ok').length;
    const warnCnt = report.filter((r) => r.status === 'warn').length;
    const tipCnt = report.filter((r) => r.status === 'tip').length;

    const balanceCard = document.createElement('div');
    balanceCard.className = 'smw-stat-card smw-balance-mini-card';
    balanceCard.setAttribute('data-testid', 'stats-balance-summary');

    const balHead = document.createElement('div');
    balHead.className = 'smw-insp-section-title-row';
    balHead.innerHTML = `<span class="smw-insp-section-title">Balance Report</span>`;

    const countsEl = document.createElement('div');
    countsEl.className = 'smw-balance-counts';
    countsEl.innerHTML = `
      <span class="smw-bal-pill status-ok">${UI_ICONS.checkSm}<span>${okCnt} OK</span></span>
      ${warnCnt > 0 ? `<span class="smw-bal-pill status-warn">${UI_ICONS.warnTriangle}<span>${warnCnt} Warn</span></span>` : ''}
      ${tipCnt > 0 ? `<span class="smw-bal-pill status-tip">${UI_ICONS.infoCircle}<span>${tipCnt} Tip</span></span>` : ''}
    `;
    balHead.appendChild(countsEl);
    balanceCard.appendChild(balHead);

    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'smw-balance-chip-list';
    for (const item of report) {
      const chip = document.createElement('div');
      chip.className = `smw-bal-chip status-${item.status}`;
      chip.title = item.message;
      const icon =
        item.status === 'ok'
          ? UI_ICONS.checkSm
          : item.status === 'warn'
            ? UI_ICONS.warnTriangle
            : UI_ICONS.infoCircle;
      chip.innerHTML = `${icon}<span>${escapeHtml(item.category)}</span>`;
      chipsWrap.appendChild(chip);
    }
    balanceCard.appendChild(chipsWrap);

    const openValBtn = document.createElement('button');
    openValBtn.type = 'button';
    openValBtn.className = 'smw-btn smw-btn-sm smw-btn-cyan';
    openValBtn.textContent = 'Open Balance & Validator';
    openValBtn.setAttribute('data-testid', 'btn-open-balance-validator');
    openValBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this.openModal('validator');
    });
    balanceCard.appendChild(openValBtn);

    wrap.appendChild(balanceCard);
    this._leftBody.appendChild(wrap);
  }

  // -------------------------------------------------------------------------
  // Store Sync
  // -------------------------------------------------------------------------

  private _syncFromStore(): void {
    const lvl = this._store.level;

    if (document.activeElement !== this._nameInput) {
      this._nameInput.value = lvl.name;
    }
    if (document.activeElement !== this._phaseInput) {
      this._phaseInput.value = lvl.phaseCode ?? '';
    }

    this._undoBtn.disabled = !this._store.canUndo;
    this._redoBtn.disabled = !this._store.canRedo;

    const gStr = String(this._store.snapToGrid ? this._store.gridSizePx : 0);
    if (this._gridSelect.value !== gStr) {
      this._gridSelect.value = gStr;
    }

    this._playCursorBtn.classList.toggle('active', this._store.tool === 'play_cursor');
    this._smartGuidesBtn.classList.toggle('active', this._store.smartGuides);

    const moodVal = lvl.defaultLighting ?? 'sunny';
    if (this._mood3dSelect.value !== moodVal) {
      this._mood3dSelect.value = moodVal;
    }

    // Validator Pill
    this._syncMuteButton();
    const issues = this._store.validation.issues;
    const errors = issues.filter((i) => i.severity === 'error').length;
    const warnings = issues.filter((i) => i.severity === 'warning').length;
    if (errors > 0) {
      this._validatorBtn.dataset.state = 'error';
      this._validatorBtn.innerHTML = `${UI_ICONS.errorCircle}<span>${errors} Err${warnings > 0 ? ` · ${warnings} Warn` : ''}</span>`;
    } else if (warnings > 0) {
      this._validatorBtn.dataset.state = 'warn';
      this._validatorBtn.innerHTML = `${UI_ICONS.warnTriangle}<span>${warnings} Warn</span>`;
    } else {
      this._validatorBtn.dataset.state = 'valid';
      this._validatorBtn.innerHTML = `${UI_ICONS.check}<span>Valid</span>`;
    }

    // Refresh Left Rail only when its visible signature changed & search isn't focused
    const searchFocused =
      typeof document !== 'undefined' &&
      document.activeElement !== null &&
      this._leftBody.contains(document.activeElement) &&
      document.activeElement.tagName === 'INPUT';
    const nextLeftSig = this._computeLeftSig();
    if (!searchFocused && nextLeftSig !== this._lastLeftSig) {
      this._renderLeftRailBody();
    }

    if (this._activeModal === 'validator') {
      this._renderValidatorModal();
    }
  }

  // -------------------------------------------------------------------------
  // Split Handle Drag
  // -------------------------------------------------------------------------

  private _onSplitPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || this._viewMode !== 'split') return;
    e.preventDefault();
    this._splitting = true;
    this._splitHandle.classList.add('dragging');
  };

  private _onSplitPointerMove = (e: PointerEvent): void => {
    if (!this._splitting) return;
    const rect = this._splitContainer.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0.22, Math.min(0.78, (e.clientX - rect.left) / rect.width));
    this._splitRatio = ratio;
    this._splitContainer.style.setProperty('--smw-split-pct', `${(ratio * 100).toFixed(2)}%`);
    window.dispatchEvent(new Event('resize'));
  };

  private _onSplitPointerUp = (): void => {
    if (!this._splitting) return;
    this._splitting = false;
    this._splitHandle.classList.remove('dragging');
    window.dispatchEvent(new Event('resize'));
  };

  private _onGlobalPointerDown = (e: PointerEvent): void => {
    if (!this._contextMenuEl.classList.contains('hidden')) {
      const target = e.target as Node | null;
      if (target && !this._contextMenuEl.contains(target)) {
        this.closeContextMenu();
      }
    }
  };

  private _onGlobalKeyDown = (e: KeyboardEvent): void => {
    if (this._actions.isMuted) {
      queueMicrotask(() => {
        if (!this._disposed) this._syncMuteButton();
      });
    }
    if (e.key === 'Escape') {
      if (!this._contextMenuEl.classList.contains('hidden')) {
        e.preventDefault();
        e.stopPropagation();
        this.closeContextMenu();
        return;
      }
      if (this._activeModal !== null) {
        e.preventDefault();
        e.stopPropagation();
        this.openModal(null);
      }
    }
  };

  // -------------------------------------------------------------------------
  // Modals: Library, Share/QR, Validator, Palette, Shortcuts
  // -------------------------------------------------------------------------

  private _createModalShell(title: string, testId: string, extraClass = ''): {
    dialog: HTMLElement;
    body: HTMLElement;
  } {
    const dialog = document.createElement('div');
    dialog.className = `smw-modal ${extraClass}`.trim();
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('data-testid', testId);

    const header = document.createElement('div');
    header.className = 'smw-modal-header';
    const h2 = document.createElement('h2');
    h2.textContent = title;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'smw-btn smw-btn-icon';
    closeBtn.innerHTML = UI_ICONS.closeX;
    closeBtn.title = 'Close (Esc)';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.setAttribute('data-testid', 'modal-close');
    closeBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this.openModal(null);
    });
    header.append(h2, closeBtn);

    const body = document.createElement('div');
    body.className = 'smw-modal-body';

    dialog.append(header, body);
    this._modalBackdrop.appendChild(dialog);
    return { dialog, body };
  }

  private _renderLibraryModal(): void {
    this._modalBackdrop.innerHTML = '';
    const { body } = this._createModalShell('Course Library & Templates', 'modal-library', 'smw-modal-wide');

    const tabsBar = document.createElement('div');
    tabsBar.className = 'smw-modal-tabs';
    for (const t of [
      { id: 'saved' as const, label: 'Saved Stages' },
      { id: 'starters' as const, label: 'Starter Templates' },
      { id: 'world1' as const, label: 'World 1 Remixes (1-1..1-5)' },
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `smw-tab-btn${this._libraryTab === t.id ? ' active' : ''}`;
      b.textContent = t.label;
      b.setAttribute('data-testid', `lib-tab-${t.id}`);
      b.addEventListener('click', () => {
        this._actions.onUiClick?.();
        this._libraryTab = t.id;
        this._renderLibraryModal();
      });
      tabsBar.appendChild(b);
    }

    const saveNowBtn = document.createElement('button');
    saveNowBtn.type = 'button';
    saveNowBtn.className = 'smw-btn smw-btn-sm smw-btn-amber';
    saveNowBtn.textContent = '+ Save Current Stage';
    saveNowBtn.addEventListener('click', async () => {
      this._actions.onUiClick?.();
      await this._actions.onSaveToLibrary();
      this._libraryTab = 'saved';
      this._renderLibraryModal();
    });
    tabsBar.appendChild(saveNowBtn);
    body.appendChild(tabsBar);

    const grid = document.createElement('div');
    grid.className = 'smw-library-grid';

    if (this._libraryTab === 'saved') {
      const entries = listSavedStages();
      if (entries.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'smw-empty-state';
        empty.innerHTML = `<p>No saved stages in local library yet.</p><p>Click <strong>Save</strong> in the top bar or <strong>+ Save Current Stage</strong> to archive this diorama with a thumbnail.</p>`;
        grid.appendChild(empty);
      } else {
        for (const entry of entries) {
          grid.appendChild(this._buildSavedStageCard(entry));
        }
      }
    } else if (this._libraryTab === 'starters') {
      for (const tpl of STARTER_TEMPLATES) {
        grid.appendChild(
          this._buildTemplateCard(
            tpl.id,
            tpl.name,
            tpl.level.phaseCode ?? 'C',
            tpl.lighting,
            tpl.tagline,
            tpl.level,
          ),
        );
      }
    } else {
      for (const phase of listWorld1Templates()) {
        grid.appendChild(
          this._buildTemplateCard(
            phase.phaseCode ?? phase.id,
            phase.name,
            phase.phaseCode ?? '1-?',
            phase.defaultLighting ?? 'sunny',
            phase.description,
            phase,
          ),
        );
      }
    }

    body.appendChild(grid);
  }

  private _buildSavedStageCard(entry: SavedStageEntry): HTMLElement {
    const card = document.createElement('div');
    card.className = 'smw-stage-card';
    card.setAttribute('data-testid', `saved-stage-${entry.id}`);
    const mood = LIGHTING_MOOD_META[entry.level.defaultLighting ?? 'sunny'] ?? LIGHTING_MOOD_META.sunny;

    const thumb = document.createElement('div');
    thumb.className = 'smw-stage-thumb';
    if (entry.thumbnailDataUrl) {
      const img = document.createElement('img');
      img.src = entry.thumbnailDataUrl;
      img.alt = entry.level.name;
      thumb.appendChild(img);
    } else {
      thumb.style.background = mood.gradientCss;
      thumb.innerHTML = `<span class="smw-thumb-fallback">${escapeHtml(entry.level.phaseCode || mood.shortLabel)}</span>`;
    }

    if (entry.creatorVerified) {
      const badge = document.createElement('span');
      badge.className = 'smw-verified-pill';
      badge.innerHTML = `${UI_ICONS.checkSm}<span>Creator Verified</span>`;
      thumb.appendChild(badge);
    }

    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = `smw-card-star-btn${entry.starred ? ' active' : ''}`;
    starBtn.title = 'Star Favorite';
    starBtn.setAttribute('aria-label', entry.starred ? 'Unstar Favorite' : 'Star Favorite');
    starBtn.innerHTML = entry.starred ? UI_ICONS.starFilled : UI_ICONS.starOutline;
    starBtn.addEventListener('click', () => {
      this._actions.onUiClick?.();
      toggleStarStage(entry.id);
      this._renderLibraryModal();
    });
    thumb.appendChild(starBtn);

    const info = document.createElement('div');
    info.className = 'smw-stage-info';
    info.innerHTML = `
      <div class="smw-stage-title">${escapeHtml(entry.level.name)}</div>
      <div class="smw-stage-meta">${escapeHtml(entry.level.phaseCode || 'Custom')} · ${entry.level.screen_count} screens · ${mood.shortLabel}</div>
    `;

    const actions = document.createElement('div');
    actions.className = 'smw-stage-actions';

    const loadBtn = this._makeTopBtn('Load', `lib-load-${entry.id}`, () => {
      this._actions.onLoadFromLibrary(entry.id);
      this.openModal(null);
    }, 'smw-btn smw-btn-xs smw-btn-amber');

    const dupBtn = this._makeTopBtn('Duplicate', `lib-dup-${entry.id}`, () => {
      duplicateStageInLibrary(entry.id);
      this._renderLibraryModal();
    }, 'smw-btn smw-btn-xs');

    const delBtn = this._makeTopBtn('Delete', `lib-del-${entry.id}`, () => {
      deleteStageFromLibrary(entry.id);
      this._renderLibraryModal();
    }, 'smw-btn smw-btn-xs smw-btn-danger');

    actions.append(loadBtn, dupBtn, delBtn);
    card.append(thumb, info, actions);
    return card;
  }

  private _buildTemplateCard(
    key: string,
    name: string,
    phaseCode: string,
    lighting: LightingPreset,
    tagline: string,
    level: LevelData,
  ): HTMLElement {
    const mood = LIGHTING_MOOD_META[lighting] ?? LIGHTING_MOOD_META.sunny;
    const card = document.createElement('div');
    card.className = 'smw-stage-card';
    card.setAttribute('data-testid', `template-card-${key}`);

    const thumb = document.createElement('div');
    thumb.className = 'smw-stage-thumb';
    thumb.style.background = mood.gradientCss;
    thumb.innerHTML = `<span class="smw-thumb-fallback">${escapeHtml(phaseCode)} · ${mood.shortLabel}</span>`;

    const info = document.createElement('div');
    info.className = 'smw-stage-info';
    info.innerHTML = `
      <div class="smw-stage-title">${escapeHtml(name)}</div>
      <div class="smw-stage-meta">${level.screen_count} screens · Par ${level.par_time}s · ${level.coins.length} coins</div>
      <p class="smw-stage-desc">${escapeHtml(tagline)}</p>
    `;

    const actions = document.createElement('div');
    actions.className = 'smw-stage-actions';
    const loadBtn = this._makeTopBtn('Load & Remix', `tpl-load-${key}`, () => {
      this._store.loadTemplate(key);
      this.openModal(null);
      this.setSavedToast(`Loaded "${name}"`, 'ok');
    }, 'smw-btn smw-btn-xs smw-btn-cyan');

    actions.appendChild(loadBtn);
    card.append(thumb, info, actions);
    return card;
  }

  private async _renderShareModal(): Promise<void> {
    this._modalBackdrop.innerHTML = '';
    const { body } = this._createModalShell('Share, QR Code & Export / Import', 'modal-share', 'smw-modal-wide');

    const syncFallbackCode = encodeLevelShareCodeSync(this._store.level);

    body.innerHTML = `
      <div class="smw-share-grid">
        <div class="smw-share-left">
          <div class="smw-field-row">
            <label class="smw-field-label">Direct Play Link (Main Game ?level=)</label>
            <div class="smw-copy-row">
              <input type="text" readonly class="smw-input" data-testid="share-play-url" value="Generating compressed link..." />
              <button type="button" class="smw-btn smw-btn-sm smw-btn-emerald" data-testid="btn-copy-play-link">Copy</button>
            </div>
          </div>

          <div class="smw-field-row">
            <label class="smw-field-label">Studio Remix Link (/editor/?level=)</label>
            <div class="smw-copy-row">
              <input type="text" readonly class="smw-input" data-testid="share-editor-url" value="Generating compressed link..." />
              <button type="button" class="smw-btn smw-btn-sm smw-btn-cyan" data-testid="btn-copy-editor-link">Copy</button>
            </div>
          </div>

          <div class="smw-field-row">
            <label class="smw-field-label">Compact Share Code (smw1z / smw1)</label>
            <div class="smw-copy-row">
              <textarea readonly rows="3" class="smw-textarea smw-mono" data-testid="share-code-output">${escapeHtml(syncFallbackCode)}</textarea>
              <button type="button" class="smw-btn smw-btn-sm smw-btn-amber" data-testid="btn-copy-share-code">Copy</button>
            </div>
          </div>

          <div class="smw-share-export-row">
            <button type="button" class="smw-btn smw-btn-sm" data-testid="btn-download-json">Download .json</button>
            <label class="smw-btn smw-btn-sm smw-upload-label" data-testid="btn-upload-json">
              Upload .json
              <input type="file" accept=".json,application/json" hidden data-testid="input-upload-json" />
            </label>
            <button type="button" class="smw-btn smw-btn-sm" data-testid="btn-copy-typescript">Copy TypeScript</button>
            ${
              this._actions.onExportShareCardPng
                ? `<button type="button" class="smw-btn smw-btn-sm smw-btn-amber" data-testid="btn-export-share-card">Share Card PNG</button>`
                : ''
            }
          </div>

          <div class="smw-field-row smw-import-box">
            <label class="smw-field-label">Import Share Code, URL, or JSON</label>
            <div class="smw-copy-row">
              <input type="text" class="smw-input" placeholder="Paste smw1z..., smw1..., ?level= URL, or JSON" data-testid="input-import-code" />
              <button type="button" class="smw-btn smw-btn-sm smw-btn-cyan" data-testid="btn-import-code">Import</button>
            </div>
            <div class="smw-import-error hidden" data-testid="import-error"></div>
          </div>
        </div>

        <div class="smw-share-qr-col">
          <div class="qr-box" data-testid="qr-box">${renderQrSvg(syncFallbackCode, { size: 196, darkColor: '#0d131f', lightColor: '#fffdf4' })}</div>
          <div class="smw-qr-caption">Scan to Play on Mobile</div>
          <div class="smw-qr-sub" data-qr-bytes>${syncFallbackCode.length} code chars</div>
        </div>
      </div>
    `;

    const playInput = body.querySelector<HTMLInputElement>('[data-testid="share-play-url"]');
    const editorInput = body.querySelector<HTMLInputElement>('[data-testid="share-editor-url"]');
    const codeArea = body.querySelector<HTMLTextAreaElement>('[data-testid="share-code-output"]');
    const qrBox = body.querySelector<HTMLElement>('.qr-box');
    const qrBytes = body.querySelector<HTMLElement>('[data-qr-bytes]');
    const importInput = body.querySelector<HTMLInputElement>('[data-testid="input-import-code"]');
    const importErr = body.querySelector<HTMLElement>('[data-testid="import-error"]');
    const fileInput = body.querySelector<HTMLInputElement>('[data-testid="input-upload-json"]');

    body.querySelector('[data-testid="btn-copy-play-link"]')?.addEventListener('click', async () => {
      this._actions.onUiClick?.();
      const url = await this._actions.onCopyPlayLink();
      if (playInput) playInput.value = url;
      this.setSavedToast('Play link copied!', 'ok');
    });

    body.querySelector('[data-testid="btn-copy-editor-link"]')?.addEventListener('click', async () => {
      this._actions.onUiClick?.();
      const url = await this._actions.onCopyEditorLink();
      if (editorInput) editorInput.value = url;
      this.setSavedToast('Studio remix link copied!', 'ok');
    });

    body.querySelector('[data-testid="btn-copy-share-code"]')?.addEventListener('click', async () => {
      this._actions.onUiClick?.();
      const code = await this._actions.onCopyShareCode();
      if (codeArea) codeArea.value = code;
      this.setSavedToast('Share code copied!', 'ok');
    });

    body.querySelector('[data-testid="btn-download-json"]')?.addEventListener('click', () => {
      this._actions.onUiClick?.();
      this._actions.onDownloadJson();
    });

    body.querySelector('[data-testid="btn-copy-typescript"]')?.addEventListener('click', async () => {
      this._actions.onUiClick?.();
      await this._actions.onCopyTypeScript();
    });

    body.querySelector('[data-testid="btn-export-share-card"]')?.addEventListener('click', async () => {
      this._actions.onUiClick?.();
      await this._actions.onExportShareCardPng?.();
    });

    fileInput?.addEventListener('change', async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        await this._actions.onImportJsonFile(f);
        this.openModal(null);
      } catch (err) {
        if (importErr) {
          importErr.textContent = err instanceof Error ? err.message : String(err);
          importErr.classList.remove('hidden');
        }
      }
    });

    body.querySelector('[data-testid="btn-import-code"]')?.addEventListener('click', async () => {
      this._actions.onUiClick?.();
      const raw = importInput?.value ?? '';
      if (!raw.trim()) return;
      try {
        if (importErr) importErr.classList.add('hidden');
        await this._actions.onImportCodeOrUrl(raw);
        this.openModal(null);
      } catch (err) {
        if (importErr) {
          importErr.textContent = err instanceof Error ? err.message : String(err);
          importErr.classList.remove('hidden');
        }
      }
    });

    try {
      const links = await this._actions.onBuildShareLinks();
      if (this._disposed || this._activeModal !== 'share') return;
      if (playInput) playInput.value = links.playUrl;
      if (editorInput) editorInput.value = links.editorUrl;
      if (codeArea) codeArea.value = links.code;
      if (qrBox) {
        qrBox.innerHTML = renderQrSvg(links.playUrl, {
          size: 196,
          darkColor: '#0d131f',
          lightColor: '#fffdf4',
        });
      }
      if (qrBytes) {
        qrBytes.textContent = `${links.code.length} code chars · ${links.playUrl.length} URL chars`;
      }
    } catch {
      // Keep sync fallback if link builder fails
    }
  }

  private _renderValidatorModal(): void {
    this._modalBackdrop.innerHTML = '';
    const { body } = this._createModalShell('Physics Validator & Course Balance', 'modal-validator', 'smw-modal-wide');

    const issues = this._store.validation.issues;
    const summaryBar = document.createElement('div');
    summaryBar.className = 'smw-val-summary';
    summaryBar.innerHTML = `
      <span class="smw-val-score">${escapeHtml(this._store.validation.scoreLabel)}</span>
      <div class="smw-val-actions">
        <button type="button" class="smw-btn smw-btn-sm smw-btn-emerald" data-testid="btn-auto-resolve">Auto-Resolve Volumes</button>
        <button type="button" class="smw-btn smw-btn-sm smw-btn-amber" data-testid="btn-auto-brace-bridges">Auto-Brace All Bridges</button>
        <button type="button" class="smw-btn smw-btn-sm smw-btn-cyan" data-testid="btn-snap-fish-flames">Snap Fish &amp; Flames to Gaps</button>
        <button type="button" class="smw-btn smw-btn-sm" data-testid="btn-prune-unused-rails">Clean Unused Rails</button>
        <button type="button" class="smw-btn smw-btn-sm smw-btn-amber" data-testid="btn-coin-arc-selection">Coin Arc on Selection</button>
      </div>
    `;

    const fireAssistCue = (didWork: boolean) => {
      if (didWork && this._actions.onEntityAudioCue) this._actions.onEntityAudioCue('assist');
      else this._actions.onUiClick?.();
    };

    summaryBar.querySelector('[data-testid="btn-auto-resolve"]')?.addEventListener('click', () => {
      const n = this._store.applyAutoResolve();
      fireAssistCue(n > 0);
      this.setSavedToast(n > 0 ? `Auto-resolved ${n} volume issue(s)` : 'Volumes already optimal', 'ok');
    });
    summaryBar.querySelector('[data-testid="btn-auto-brace-bridges"]')?.addEventListener('click', () => {
      const n = this._store.autoBraceBridgesWithPiers();
      fireAssistCue(n > 0);
      this.setSavedToast(n > 0 ? `Added ${n} support pier(s)/vine(s)` : 'All bridges already braced', 'ok');
    });
    summaryBar.querySelector('[data-testid="btn-snap-fish-flames"]')?.addEventListener('click', () => {
      const n = this._store.snapFishAndFlamesToGaps();
      fireAssistCue(n > 0);
      this.setSavedToast(n > 0 ? `Snapped ${n} aquatic/geyser entity(s)` : 'All fish & flames already aligned', 'ok');
    });
    summaryBar.querySelector('[data-testid="btn-prune-unused-rails"]')?.addEventListener('click', () => {
      const removed = this._store.pruneUnusedRails();
      fireAssistCue(removed > 0);
      this.setSavedToast(
        removed > 0 ? `Pruned ${removed} unused rail(s)` : 'No unused rails to clean',
        removed > 0 ? 'ok' : 'default',
      );
    });
    summaryBar.querySelector('[data-testid="btn-coin-arc-selection"]')?.addEventListener('click', () => {
      const hasSupported = this._store.selection.some((ref) => supportsCoinArc(ref.kind));
      const added = this._store.generateCoinArcForSelection();
      fireAssistCue(added > 0);
      if (added > 0) {
        this.setSavedToast(`Added ${added} coin(s) in parabolic arc`, 'ok');
      } else if (hasSupported) {
        this.setSavedToast('Coins already present along selection arc', 'default');
      } else {
        this.setSavedToast('Select a bridge, terrace, pillar, float, gap, or bouncepad first', 'warn');
      }
    });

    body.appendChild(summaryBar);

    const list = document.createElement('div');
    list.className = 'smw-val-list';

    if (issues.length === 0) {
      const ok = document.createElement('div');
      ok.className = 'smw-empty-state smw-val-ok';
      ok.innerHTML = `<strong class="smw-val-ok-title">${UI_ICONS.checkCircle}<span>100% Play-Ready!</span></strong><p>Zero overlaps, zero reachability blockers, and all water gaps &amp; rails are valid.</p>`;
      list.appendChild(ok);
    } else {
      issues.forEach((issue, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `smw-val-item sev-${issue.severity}`;
        row.setAttribute('data-testid', `validator-issue-${idx}`);
        row.innerHTML = `
          <span class="smw-val-badge">${issue.severity.toUpperCase()}</span>
          <span class="smw-val-msg">${escapeHtml(issue.message)}</span>
          <span class="smw-val-src">${issue.source}</span>
        `;
        row.addEventListener('click', () => {
          this._actions.onUiClick?.();
          if (issue.ref) {
            this._store.setSelection([issue.ref]);
            this._actions.onFocusEntity(issue.ref);
          } else if (issue.xPx !== undefined) {
            this._actions.onPanToX(issue.xPx);
          }
          this.openModal(null);
        });
        list.appendChild(row);
      });
    }

    body.appendChild(list);

    // Course Balance & Pacing Report section
    const report: BalanceReportItem[] = this._store.computeBalanceReport();
    const okCount = report.filter((r) => r.status === 'ok').length;
    const warnCount = report.filter((r) => r.status === 'warn').length;
    const tipCount = report.filter((r) => r.status === 'tip').length;

    const balSec = document.createElement('div');
    balSec.className = 'smw-balance-section';
    balSec.setAttribute('data-testid', 'balance-report-section');

    const balHdr = document.createElement('div');
    balHdr.className = 'smw-balance-header';
    balHdr.innerHTML = `
      <h3>Course Balance &amp; Pacing Report</h3>
      <div class="smw-balance-counts">
        <span class="smw-bal-pill status-ok">${UI_ICONS.checkSm}<span>${okCount} OK</span></span>
        ${warnCount > 0 ? `<span class="smw-bal-pill status-warn">${UI_ICONS.warnTriangle}<span>${warnCount} Warn</span></span>` : ''}
        ${tipCount > 0 ? `<span class="smw-bal-pill status-tip">${UI_ICONS.infoCircle}<span>${tipCount} Tip</span></span>` : ''}
      </div>
    `;
    balSec.appendChild(balHdr);

    const balList = document.createElement('div');
    balList.className = 'smw-balance-list';
    report.forEach((item, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `smw-balance-item status-${item.status}`;
      row.setAttribute('data-testid', `balance-item-${idx}`);
      if (item.xPx === undefined) {
        row.classList.add('is-static');
      }
      const icon =
        item.status === 'ok'
          ? UI_ICONS.checkCircle
          : item.status === 'warn'
            ? UI_ICONS.warnTriangle
            : UI_ICONS.infoCircle;
      row.innerHTML = `
        <span class="smw-bal-icon">${icon}</span>
        <span class="smw-bal-cat">${escapeHtml(item.category)}</span>
        <span class="smw-bal-msg">${escapeHtml(item.message)}</span>
        <span class="smw-bal-status">${item.status.toUpperCase()}</span>
      `;
      row.addEventListener('click', () => {
        this._actions.onUiClick?.();
        if (item.xPx !== undefined) {
          this._actions.onPanToX(item.xPx);
          this.openModal(null);
        }
      });
      balList.appendChild(row);
    });
    balSec.appendChild(balList);
    body.appendChild(balSec);
  }

  private _renderPaletteModal(): void {
    this._modalBackdrop.innerHTML = '';
    const { body } = this._createModalShell('Quick Command Palette', 'modal-palette', 'smw-modal-palette');

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'smw-input smw-palette-input';
    input.placeholder = 'Search templates, 37 brushes, 6 prefabs, physics presets, or actions...';
    input.setAttribute('data-testid', 'palette-search-input');

    const list = document.createElement('div');
    list.className = 'smw-palette-list';
    body.append(input, list);

    interface CmdEntry {
      group: string;
      label: string;
      hint: string;
      run: () => void;
    }

    const allCmds: CmdEntry[] = [
      { group: 'Action', label: 'Playtest Stage', hint: 'P / F5', run: () => this._actions.onStartPlaytest() },
      { group: 'Action', label: 'Stop Playtest', hint: 'Esc', run: () => this._actions.onStopPlaytest() },
      { group: 'Action', label: 'Save Stage to Library', hint: 'Ctrl+S', run: () => void this._actions.onSaveToLibrary() },
      { group: 'Action', label: 'Open Share & QR Modal', hint: 'Share', run: () => this.openModal('share') },
      { group: 'Action', label: 'Open Course Library', hint: 'Library', run: () => this.openModal('library') },
      { group: 'Action', label: 'Open Validator & Balance Report', hint: 'Check', run: () => this.openModal('validator') },
      { group: 'Action', label: 'Auto-Resolve All Volumes', hint: 'Fix', run: () => this._store.applyAutoResolve() },
      {
        group: 'Action',
        label: 'Clean Unused Rails',
        hint: 'Assist',
        run: () => {
          const n = this._store.pruneUnusedRails();
          if (n > 0) this._actions.onEntityAudioCue?.('assist');
          this.setSavedToast(n > 0 ? `Pruned ${n} unused rail(s)` : 'No unused rails to clean', n > 0 ? 'ok' : 'default');
        },
      },
      {
        group: 'Action',
        label: 'Coin Arc on Selection',
        hint: 'Assist',
        run: () => {
          const n = this._store.generateCoinArcForSelection();
          if (n > 0) this._actions.onEntityAudioCue?.('assist');
          this.setSavedToast(
            n > 0 ? `Added ${n} coin(s) in parabolic arc` : 'Select a platform, bridge, gap, or bouncepad first',
            n > 0 ? 'ok' : 'warn',
          );
        },
      },
      {
        group: 'Action',
        label: 'Toggle Studio Audio Mute',
        hint: 'Audio',
        run: () => {
          const next = this._actions.onToggleMute ? this._actions.onToggleMute() : !this._localMuted;
          this._localMuted = next;
          this._syncMuteButton();
        },
      },
      { group: 'Action', label: 'Fit Whole Course in 2D', hint: 'View', run: () => this._actions.onFitCourse() },
      {
        group: 'View',
        label: 'View Mode: 2D Blueprint',
        hint: '2D',
        run: () => {
          this.setViewMode('2d');
          this._actions.onViewModeChange('2d');
        },
      },
      {
        group: 'View',
        label: 'View Mode: Split 2D + 3D',
        hint: 'Split',
        run: () => {
          this.setViewMode('split');
          this._actions.onViewModeChange('split');
        },
      },
      {
        group: 'View',
        label: 'View Mode: 3D Diorama',
        hint: '3D',
        run: () => {
          this.setViewMode('3d');
          this._actions.onViewModeChange('3d');
        },
      },
      {
        group: 'View',
        label: 'Toggle 2D Live Motion Sim',
        hint: 'M',
        run: () => {
          const next = !this._motionSim;
          this.setMotionSim(next);
          this._actions.onToggleMotionSim(next);
        },
      },
      {
        group: 'View',
        label: 'Toggle 3D Whimsy Glow Preview',
        hint: 'Wonder',
        run: () => {
          const next = !this._wonderPreview;
          this.setWonderPreview(next);
          this._actions.onToggleWonderPreview?.(next);
        },
      },
    ];

    for (const tpl of STARTER_TEMPLATES) {
      allCmds.push({
        group: 'Template',
        label: `Load Starter: ${tpl.name}`,
        hint: tpl.lighting,
        run: () => this._store.loadTemplate(tpl.id),
      });
    }
    for (const w of listWorld1Templates()) {
      allCmds.push({
        group: 'World 1',
        label: `Remix ${w.phaseCode}: ${w.name}`,
        hint: w.defaultLighting ?? 'sunny',
        run: () => this._store.loadTemplate(w.phaseCode ?? w.id),
      });
    }
    for (const p of PHYSICS_PRESETS) {
      allCmds.push({
        group: 'Physics',
        label: `Apply Physics Preset: ${p.name}`,
        hint: 'Feel',
        run: () => this._store.applyPhysicsPreset(p.id),
      });
    }
    for (const pr of ARCHITECTURAL_PREFABS) {
      allCmds.push({
        group: 'Prefab',
        label: `Arm Prefab: ${pr.name}`,
        hint: `${pr.widthPx}px`,
        run: () => {
          this._store.setActivePrefabId(pr.id);
          this._store.setTool('prefab');
        },
      });
    }
    for (const kind of ENTITY_KINDS) {
      const spec = ENTITY_CATALOG[kind];
      allCmds.push({
        group: 'Brush',
        label: `Brush: ${spec.label}`,
        hint: spec.category,
        run: () => {
          this._store.setActiveBrushKind(kind);
          this._store.setTool('place');
        },
      });
    }

    const renderMatches = () => {
      const q = input.value.trim().toLowerCase();
      const matched = allCmds
        .filter(
          (c) =>
            !q ||
            c.label.toLowerCase().includes(q) ||
            c.group.toLowerCase().includes(q) ||
            c.hint.toLowerCase().includes(q),
        )
        .slice(0, 24);
      this._paletteIdx = Math.max(0, Math.min(matched.length - 1, this._paletteIdx));
      this._paletteExecs = matched.map((m) => () => {
        this.openModal(null);
        m.run();
      });
      list.innerHTML = '';
      matched.forEach((m, idx) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = `smw-palette-item${idx === this._paletteIdx ? ' active' : ''}`;
        item.innerHTML = `<span class="smw-pal-grp">${escapeHtml(m.group)}</span><span class="smw-pal-lbl">${escapeHtml(m.label)}</span><span class="smw-pal-hint">${escapeHtml(m.hint)}</span>`;
        item.addEventListener('click', () => {
          this._actions.onUiClick?.();
          this._paletteExecs[idx]?.();
        });
        list.appendChild(item);
      });
    };

    input.addEventListener('input', () => {
      this._paletteIdx = 0;
      renderMatches();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this._paletteIdx = Math.min(Math.max(0, this._paletteExecs.length - 1), this._paletteIdx + 1);
        renderMatches();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this._paletteIdx = Math.max(0, this._paletteIdx - 1);
        renderMatches();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this._paletteExecs[this._paletteIdx]?.();
      }
    });

    this._paletteIdx = 0;
    renderMatches();
    requestAnimationFrame(() => input.focus());
  }

  private _renderShortcutsModal(): void {
    this._modalBackdrop.innerHTML = '';
    const { body } = this._createModalShell('Studio Keyboard Shortcuts & Gestures', 'modal-shortcuts');

    body.innerHTML = `
      <div class="smw-shortcuts-grid">
        <div class="smw-sc-group">
          <h3>Editing & Selection</h3>
          <div class="smw-sc-row"><kbd>Ctrl / Cmd + Z</kbd><span>Undo</span></div>
          <div class="smw-sc-row"><kbd>Ctrl / Cmd + Shift + Z</kbd><span>Redo</span></div>
          <div class="smw-sc-row"><kbd>Ctrl / Cmd + C / V</kbd><span>Copy / Paste at Cursor</span></div>
          <div class="smw-sc-row"><kbd>Ctrl / Cmd + D</kbd><span>Duplicate Selection</span></div>
          <div class="smw-sc-row"><kbd>Del / Backspace</kbd><span>Delete Selection</span></div>
          <div class="smw-sc-row"><kbd>Arrow Keys</kbd><span>Nudge Selection (Shift = 16px)</span></div>
          <div class="smw-sc-row"><kbd>Shift + Drag</kbd><span>Multi-select / Axis-lock move</span></div>
        </div>

        <div class="smw-sc-group">
          <h3>Tools & Navigation</h3>
          <div class="smw-sc-row"><kbd>1 .. 7</kbd><span>Switch Studio Tool</span></div>
          <div class="smw-sc-row"><kbd>Space + Drag / Middle</kbd><span>Pan 2D Blueprint</span></div>
          <div class="smw-sc-row"><kbd>Mouse Wheel</kbd><span>Zoom 2D Blueprint at Cursor</span></div>
          <div class="smw-sc-row"><kbd>G</kbd><span>Cycle Snap Grid (48 / 16 / 8 / Free)</span></div>
          <div class="smw-sc-row"><kbd>M</kbd><span>Toggle 2D Live Motion Sim</span></div>
          <div class="smw-sc-row"><kbd>P / F5</kbd><span>Start / Stop Playtest</span></div>
          <div class="smw-sc-row"><kbd>Ctrl / Cmd + K</kbd><span>Open Command Palette</span></div>
          <div class="smw-sc-row"><kbd>Ctrl / Cmd + S</kbd><span>Save Stage to Library</span></div>
          <div class="smw-sc-row"><kbd>Esc</kbd><span>Stop Playtest / Close Modal</span></div>
        </div>
      </div>
    `;
  }
}

export default StudioChrome;
