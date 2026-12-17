import { assetUrl } from '../core/assetBase';
import {
  type ControlBindings,
  DEFAULT_CONTROL_BINDINGS,
  INPUT_ACTION_LABELS,
  INPUT_ACTIONS,
  type InputAction,
  cloneControlBindings,
  formatKeyCodeLabel,
  formatPadButtonLabel,
  normalizeControlBindings,
  validateControlBindings,
} from '../core/inputBindings';
import type {
  GameSettings,
  LightingPreset,
  LightingSelection,
  QualityTier,
  StageRecord,
} from '../level/types';

export type VolumeChannel = 'master' | 'music' | 'sfx' | 'ambience';
export type TouchMode = 'auto' | 'always' | 'off';
export type HapticKind =
  | 'light'
  | 'medium'
  | 'heavy'
  | 'tap'
  | 'jump'
  | 'land'
  | 'coin'
  | 'whimsy'
  | 'hurt'
  | 'wall_jump'
  | 'water_skim'
  | 'secret';

export interface HudProgressFlags {
  checkpoint?: boolean;
  whimsy?: boolean;
  goal?: boolean;
}

export type DrawerTabId = 'pause' | 'phases' | 'controls' | 'settings';

export interface WorldPhaseCardInfo {
  id: string;
  selectKey?: string;
  phaseCode: string;
  name: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  parTime: number;
  screenCount: number;
  defaultLighting?: LightingPreset;
  wonderCoinsTotal?: number;
  hasWonderSeedGoal?: boolean;
  record?: StageRecord | null;
  active?: boolean;
}

export interface CustomStageCreatorInfo {
  canEditInStudio?: boolean;
  isSealed?: boolean;
  creatorName?: string;
}

export interface CustomPackHudInfo {
  name: string;
  author?: string;
  stageCount: number;
  stageIndex: number;
  canEditInStudio?: boolean;
  isSealed?: boolean;
  creatorName?: string;
}

export interface HudCallbacks {
  onRestart?: () => void;
  onTogglePause?: (wantPaused?: boolean, tab?: DrawerTabId) => void;
  onSelectStage?: (stageId: string) => void;
  onExitPack?: () => void;
  onNextStage?: () => void;
  onOpenStudio?: () => void;
  onSettingsChange?: <K extends keyof GameSettings>(
    key: K,
    value: K extends 'lightingPreset' ? LightingSelection : GameSettings[K]
  ) => void;
  onTouchModeChange?: (mode: TouchMode) => void;
  onVolumeChange?: (channel: VolumeChannel, value: number) => void;
  onUiClick?: () => void;
  initialBindings?: ControlBindings;
  onBindingsChange?: (bindings: ControlBindings) => void;
  onResetBindings?: () => void;
  onBeginPadCapture?: () => void;
  onPollPadCapture?: () => number | null;
  suppressWelcome?: boolean;
  isShotMode?: boolean;
  minimalHud?: boolean;
}

export interface HudStatsUpdate {
  hearts?: number;
  maxHearts?: number;
  lives?: number;
  score?: number;
  coinsCollected?: number;
  totalCoins?: number;
  checkpointActive?: boolean;
}

export type StageRank = 'S' | 'A' | 'B' | 'C';

export interface StageClearPayload {
  score: number;
  coinsCollected: number;
  totalCoins: number;
  timeSec: number;
  bestTimeSec?: number;
  prevBestTimeSec?: number;
  wonderCoinsCollected?: number;
  wonderCoinsTotal?: number;
  hasWonderSeed?: boolean;
  phaseCode?: string;
  phaseName?: string;
  nextPhaseCode?: string | null;
  nextPhaseName?: string | null;
  isWorldComplete?: boolean;
  isCustomStage?: boolean;
  isCustomPack?: boolean;
  packName?: string;
  canEditInStudio?: boolean;
  mastery?: {
    allCoins: boolean;
    noDamage: boolean;
    underPar: boolean;
    parTime: number;
  };
  isNewPb?: boolean;
}

export interface TouchInputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  run: boolean;
}

export type ToastVariant = 'default' | 'checkpoint' | 'whimsy' | 'life';

const SVG_NS = 'http://www.w3.org/2000/svg';

const HUD_ICON_SPRITE_MARKUP = `
<defs>
  <symbol id="ico-gear" viewBox="0 0 24 24">
    <path d="M10.4 2.3h3.2l.6 2.1c.5.1.9.3 1.4.6l1.9-1.1 2.3 2.3-1.1 1.9c.3.4.5.9.6 1.4l2.1.6v3.2l-2.1.6c-.1.5-.3.9-.6 1.4l1.1 1.9-2.3 2.3-1.9-1.1c-.4.3-.9.5-1.4.6l-.6 2.1h-3.2l-.6-2.1c-.5-.1-.9-.3-1.4-.6l-1.9 1.1-2.3-2.3 1.1-1.9c-.3-.4-.5-.9-.6-1.4l-2.1-.6v-3.2l2.1-.6c.1-.5.3-.9.6-1.4L4.2 6.2l2.3-2.3 1.9 1.1c.4-.3.9-.5 1.4-.6l.6-2.1ZM12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Z"/>
  </symbol>
  <symbol id="ico-star" viewBox="0 0 24 24">
    <path d="M12 2.4l2.75 5.75 6.32.85c.65.09.91.89.44 1.35l-4.61 4.4 1.14 6.27c.12.65-.56 1.14-1.15.83L12 18.82l-5.61 3.03c-.59.31-1.27-.18-1.15-.83l1.14-6.27-4.61-4.4c-.47-.46-.21-1.26.44-1.35l6.32-.85L12 2.4Z"/>
  </symbol>
  <symbol id="ico-star-empty" viewBox="0 0 24 24">
    <path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M12 3.3l2.5 5.22 5.74.77-4.18 4 1.03 5.68L12 16.22l-5.09 2.75 1.03-5.68-4.18-4 5.74-.77L12 3.3Z"/>
  </symbol>
  <symbol id="ico-whimsy-coin" viewBox="0 0 24 24">
    <path d="M12 1.8A10.2 10.2 0 1 0 22.2 12 10.2 10.2 0 0 0 12 1.8Zm0 3.2 1.85 3.85 4.24.58-3.09 2.95.76 4.2L12 14.55l-3.76 2.03.76-4.2-3.09-2.95 4.24-.58L12 5Z"/>
  </symbol>
  <symbol id="ico-seed" viewBox="0 0 24 24">
    <path d="M12 2.2c1.1 2.2 5.9 6.6 5.9 11.4A5.9 5.9 0 0 1 6.1 13.6C6.1 8.8 10.9 4.4 12 2.2Zm0 5.9c-1.4 1.7-2.6 3.5-2.6 5.4a2.6 2.6 0 0 0 5.2 0c0-1.9-1.2-3.7-2.6-5.4Z"/>
  </symbol>
  <symbol id="ico-flag" viewBox="0 0 24 24">
    <path d="M6.2 3a1.3 1.3 0 0 0-1.3 1.3v16.4a1.3 1.3 0 0 0 2.6 0V14h11.1c.86 0 1.35-.98.82-1.66L17.1 9.4l2.32-2.94c.53-.68.04-1.66-.82-1.66H7.5V4.3A1.3 1.3 0 0 0 6.2 3Z"/>
  </symbol>
  <symbol id="ico-sparkle" viewBox="0 0 24 24">
    <path d="M12.5 2.4c.42 4.35 1.95 6.08 6.4 6.5-4.45.42-5.98 2.15-6.4 6.5-.42-4.35-1.95-6.08-6.4-6.5 4.45-.42 5.98-2.15 6.4-6.5ZM5.7 14.8c.24 2.15 1 2.98 3.2 3.2-2.2.22-2.96 1.05-3.2 3.2-.24-2.15-1-2.98-3.2-3.2 2.2-.22 2.96-1.05 3.2-3.2Zm12.8.8c.18 1.5.7 2.08 2.2 2.25-1.5.17-2.02.75-2.2 2.25-.18-1.5-.7-2.08-2.2-2.25 1.5-.17 2.02-.75 2.2-2.25Z"/>
  </symbol>
  <symbol id="ico-arrow-left" viewBox="0 0 24 24">
    <path d="M15.4 4.6a1.4 1.4 0 0 1 0 1.98L10 12l5.4 5.42a1.4 1.4 0 1 1-1.98 1.98l-6.4-6.41a1.4 1.4 0 0 1 0-1.98l6.4-6.41a1.4 1.4 0 0 1 1.98 0Z"/>
  </symbol>
  <symbol id="ico-arrow-right" viewBox="0 0 24 24">
    <path d="M8.6 4.6a1.4 1.4 0 0 1 1.98 0l6.4 6.41a1.4 1.4 0 0 1 0 1.98l-6.4 6.41a1.4 1.4 0 1 1-1.98-1.98L14 12 8.6 6.58a1.4 1.4 0 0 1 0-1.98Z"/>
  </symbol>
  <symbol id="ico-arrow-up" viewBox="0 0 24 24">
    <path d="M12 6.2a1.4 1.4 0 0 1 .99.41l6.41 6.4a1.4 1.4 0 1 1-1.98 1.98L12 9.57l-5.42 5.42a1.4 1.4 0 1 1-1.98-1.98l6.41-6.4a1.4 1.4 0 0 1 .99-.41Z"/>
  </symbol>
  <symbol id="ico-arrow-down" viewBox="0 0 24 24">
    <path d="M12 17.8a1.4 1.4 0 0 1-.99-.41l-6.41-6.4a1.4 1.4 0 1 1 1.98-1.98L12 14.43l5.42-5.42a1.4 1.4 0 1 1 1.98 1.98l-6.41 6.4a1.4 1.4 0 0 1-.99.41Z"/>
  </symbol>
  <symbol id="ico-check" viewBox="0 0 24 24">
    <path d="M20.3 6.3a1.4 1.4 0 0 1 0 1.98l-9.6 9.6a1.4 1.4 0 0 1-1.98 0l-4.6-4.6a1.4 1.4 0 1 1 1.98-1.98l3.61 3.61 8.61-8.61a1.4 1.4 0 0 1 1.98 0Z"/>
  </symbol>
  <symbol id="ico-close" viewBox="0 0 24 24">
    <path d="M6.4 6.4a1.4 1.4 0 0 1 1.98 0L12 10.02l3.62-3.62a1.4 1.4 0 1 1 1.98 1.98L13.98 12l3.62 3.62a1.4 1.4 0 1 1-1.98 1.98L12 13.98 8.38 17.6a1.4 1.4 0 1 1-1.98-1.98L10.02 12 6.4 8.38a1.4 1.4 0 0 1 0-1.98Z"/>
  </symbol>
  <symbol id="ico-crown" viewBox="0 0 24 24">
    <path d="M3.4 8.4a1.3 1.3 0 0 1 2.05-.65L9.2 10.6l2.15-4.7a1.3 1.3 0 0 1 2.36 0l2.14 4.7 3.75-2.85a1.3 1.3 0 0 1 2.05.65l-1.5 9.1A1.6 1.6 0 0 1 18.58 19H5.42a1.6 1.6 0 0 1-1.57-1.5L2.35 8.4h1.05Z"/>
  </symbol>
  <symbol id="ico-heart" viewBox="0 0 24 24">
    <path d="M12 20.4S3.4 15.1 3.4 8.8c0-3.1 2.4-5.2 5.1-5.2 1.7 0 2.9.9 3.5 1.9.6-1 1.8-1.9 3.5-1.9 2.7 0 5.1 2.1 5.1 5.2 0 6.3-8.6 11.6-8.6 11.6Z"/>
  </symbol>
  <symbol id="ico-studio" viewBox="0 0 24 24">
    <path d="M16.8 3.4a2.2 2.2 0 0 1 3.1 3.1l-9.9 9.9-4.3 1.1 1.1-4.3 10-9.8ZM4.5 19.5h15a1.2 1.2 0 1 1 0 2.4h-15a1.2 1.2 0 1 1 0-2.4Z"/>
  </symbol>
  <symbol id="ico-info" viewBox="0 0 24 24">
    <path d="M12 2.2A9.8 9.8 0 1 0 21.8 12 9.81 9.81 0 0 0 12 2.2Zm0 4.4a1.35 1.35 0 1 1-1.35 1.35A1.35 1.35 0 0 1 12 6.6Zm1.4 10.6h-2.8a1 1 0 0 1 0-2h.4v-3h-.3a1 1 0 0 1 0-2H12a1 1 0 0 1 1 1v4h.4a1 1 0 0 1 0 2Z"/>
  </symbol>
</defs>
`;

function createSvgIcon(symbolId: string, cls = 'hud-svg-ico'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.appendChild(use);
  return svg;
}

const LIGHTING_MOOD_DEFS: Array<{ id: LightingPreset; label: string; shortLabel: string }> = [
  { id: 'sunny', label: 'Sunny Meadow', shortLabel: 'Sunny' },
  { id: 'misty_dawn', label: 'Misty Dawn', shortLabel: 'Misty' },
  { id: 'golden_hour', label: 'Golden Hour', shortLabel: 'Golden' },
  { id: 'twilight_dusk', label: 'Twilight Dusk', shortLabel: 'Twilight' },
  { id: 'alpenglow_sunset', label: 'Alpenglow Sunset', shortLabel: 'Alpenglow' },
];

/**
 * Handcrafted storybook clay-and-parchment HUD, Pause/Settings drawer,
 * 3-Star Mastery medals, and multi-touch mobile controls for Sunpetal Meadow.
 */
export class HudUI {
  root: HTMLElement;
  private _onRestart: (() => void) | null;
  private _onTogglePause: ((wantPaused?: boolean, tab?: DrawerTabId) => void) | null;
  private _onSelectStage: ((stageId: string) => void) | null;
  private _onExitPack: (() => void) | null;
  private _onNextStage: (() => void) | null;
  private _onOpenStudio: (() => void) | null;
  private _onSettingsChange:
    | (<K extends keyof GameSettings>(
        key: K,
        value: K extends 'lightingPreset' ? LightingSelection : GameSettings[K]
      ) => void)
    | null;
  private _onTouchModeChange: ((mode: TouchMode) => void) | null;
  private _onVolumeChange: ((channel: VolumeChannel, value: number) => void) | null;
  private _onUiClick: (() => void) | null;
  private _onBindingsChange: ((bindings: ControlBindings) => void) | null;
  private _onResetBindings: (() => void) | null;
  private _onBeginPadCapture: (() => void) | null;
  private _onPollPadCapture: (() => number | null) | null;
  private _touchMode: TouchMode = 'auto';
  private _reducedShake = false;

  private _welcomeDismissed: boolean;
  private _hintFadeScheduled = false;
  private _isShotMode: boolean;
  private _minimalHud: boolean;
  private _toastTimer: ReturnType<typeof setTimeout> | null = null;
  private _hintFadeTimer: ReturnType<typeof setTimeout> | null = null;
  private _scoreRafId: number | null = null;
  private _hearts = 3;
  private _maxHearts = 3;
  private _lives = 3;
  private _score = 0;
  private _displayedScore = 0;
  private _coinsCollected = 0;
  private _totalCoins = 14;
  private _timerVisible = false;
  private _hudVisible: boolean | null = null;
  private _controlsHintVisible: boolean | null = null;
  private _lastTimerText = '';
  private _lastPbText = '';
  private _drawerOpen = false;
  private _wonderInitialized = false;

  private _topBar!: HTMLDivElement;
  private _leftPill!: HTMLDivElement;
  private _rightPill!: HTMLDivElement;
  private _heartImgs: HTMLImageElement[] = [];
  private _livesVal!: HTMLSpanElement;
  private _scoreVal!: HTMLSpanElement;
  private _coinImg!: HTMLImageElement;
  private _coinsCount!: HTMLSpanElement;
  private _timerEl!: HTMLSpanElement;
  private _wonderStrip!: HTMLDivElement;
  private _wonderPill!: HTMLDivElement;
  private _wonderCoinSlots: HTMLSpanElement[] = [];
  private _wonderSeedSlot!: HTMLSpanElement;
  private _wonderActiveBadge!: HTMLSpanElement;
  private _checkpointBadge!: HTMLSpanElement;
  private _checkpointActive = false;
  private _progressTrackEl!: HTMLDivElement;
  private _progressFillEl!: HTMLDivElement;
  private _progressPipEl!: HTMLSpanElement;
  private _progressCpEl!: HTMLSpanElement;
  private _extraProgressCpEls: Array<{ el: HTMLSpanElement; normX: number }> = [];
  private _progressWhimsyEl!: HTMLSpanElement;
  private _progressGoalEl!: HTMLSpanElement;
  private _lastProgressX = -1;
  private _lastProgressCp = false;
  private _lastProgressWhimsy = false;
  private _lastProgressGoal = false;
  private _wonderCoinsCollected = 0;
  private _wonderCoinsTotal = 3;
  private _hasWonderSeed = false;
  private _wonderActive = false;
  private _welcomeEl!: HTMLDivElement;
  private _welcomeTitleEl!: HTMLSpanElement;
  private _welcomeSubEl!: HTMLSpanElement;
  private _phasePillBtn!: HTMLButtonElement;
  private _phasePillCodeEl!: HTMLSpanElement;
  private _phasePillNameEl!: HTMLSpanElement;
  private _drawerTitleEl!: HTMLDivElement;
  private _phasesListEl!: HTMLDivElement;
  private _phaseWorldBannerEl!: HTMLDivElement;
  private _phaseWorldTitleEl!: HTMLSpanElement;
  private _phaseWorldSubEl!: HTMLSpanElement;
  private _exitPackBtn!: HTMLButtonElement;
  private _isCustomStage = false;
  private _isCustomPack = false;
  private _canEditCustomInStudio = true;
  private _isCustomSealed = false;
  private _customCreatorName = '';
  private _customPackInfo: CustomPackHudInfo | null = null;
  private _studioHref = './editor/';
  private _studioLinkEls: HTMLAnchorElement[] = [];
  private _studioLinkTextEls: HTMLSpanElement[] = [];
  private _studioBadgeEls: HTMLSpanElement[] = [];
  private _studioPauseCaptionEl: HTMLSpanElement | null = null;
  private _lastPhaseMeta: {
    phaseCode: string;
    name: string;
    difficulty: 1 | 2 | 3 | 4 | 5;
    worldName?: string;
  } | null = null;
  private _hintEl!: HTMLDivElement;
  private _toastEl!: HTMLDivElement;
  private _modalEl!: HTMLDivElement;
  private _modalTitle!: HTMLDivElement;
  private _modalRankBadge!: HTMLSpanElement;
  private _modalWhimsyRow!: HTMLDivElement;
  private _masteryRow!: HTMLDivElement;
  private _modalStats!: HTMLDivElement;
  private _modalActionsEl!: HTMLDivElement;
  private _replayBtn!: HTMLButtonElement;
  private _modalBtn!: HTMLButtonElement;
  private _drawerBackdrop!: HTMLDivElement;
  private _resumeBtn!: HTMLButtonElement;
  private _pbSummaryEl!: HTMLSpanElement;
  private _phaseWipeEl!: HTMLDivElement;
  private _moodPillBtns: Partial<Record<LightingSelection, HTMLButtonElement>> = {};
  private _tabBtns: Record<string, HTMLButtonElement> = {};
  private _tabPanels: Record<string, HTMLDivElement> = {};
  private _controls: Record<string, HTMLSelectElement | HTMLInputElement> = {};
  private _sliderValueEls: Record<string, HTMLSpanElement> = {};
  private _bindings: ControlBindings;
  private _captureTarget: { kind: 'key' | 'pad'; action: InputAction } | null = null;
  private _captureKeyListener: ((e: KeyboardEvent) => void) | null = null;
  private _padCaptureRaf = 0;
  private _bindKeyBtns: Partial<Record<InputAction, HTMLButtonElement>> = {};
  private _bindPadBtns: Partial<Record<InputAction, HTMLButtonElement>> = {};
  private _controlsPadBannerEl: HTMLDivElement | null = null;
  private _controlsPadTextEl: HTMLSpanElement | null = null;
  private _controlsStatusEl: HTMLDivElement | null = null;
  private _controlsDeadzoneSlider: HTMLInputElement | null = null;
  private _controlsDeadzoneValEl: HTMLSpanElement | null = null;
  private _moveChipJumpKbdEl: HTMLElement | null = null;
  private _moveChipSprintKbdEl: HTMLElement | null = null;
  private _moveChipRollKbdEl: HTMLElement | null = null;
  private _lastFocusedBeforeDialog: HTMLElement | null = null;
  private _touchRoot!: HTMLDivElement;
  private _touchPadEl!: HTMLDivElement;
  private _touchKnobEl!: HTMLDivElement;
  private _touchPadDirs: Record<'left' | 'right' | 'up' | 'down', HTMLSpanElement> = {} as any;
  private _touchRunBtn!: HTMLButtonElement;
  private _touchJumpBtn!: HTMLButtonElement;
  private _padPointerId: number | null = null;
  private _padAutoRun = false;
  private _runBtnDown = false;
  private _actionPointers = new Map<number, 'run' | 'jump'>();
  private _handleGlobalPointerEnd: (e: PointerEvent) => void;

  private _touchState: TouchInputState = {
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    run: false,
  };

  constructor(rootEl: HTMLElement, opts: HudCallbacks = {}) {
    this.root = rootEl;
    this._onRestart = opts.onRestart || null;
    this._onTogglePause = opts.onTogglePause || null;
    this._onSelectStage = opts.onSelectStage || null;
    this._onExitPack = opts.onExitPack || null;
    this._onNextStage = opts.onNextStage || null;
    this._onOpenStudio = opts.onOpenStudio || null;
    this._onSettingsChange = opts.onSettingsChange || null;
    this._onTouchModeChange = opts.onTouchModeChange || null;
    this._onVolumeChange = opts.onVolumeChange || null;
    this._onUiClick = opts.onUiClick || null;
    this._onBindingsChange = opts.onBindingsChange || null;
    this._onResetBindings = opts.onResetBindings || null;
    this._onBeginPadCapture = opts.onBeginPadCapture || null;
    this._onPollPadCapture = opts.onPollPadCapture || null;
    this._bindings = normalizeControlBindings(opts.initialBindings);

    this._welcomeDismissed = Boolean(opts.suppressWelcome);
    this._isShotMode = Boolean(opts.isShotMode);
    this._minimalHud = Boolean(opts.minimalHud);
    this._handleDialogKeyDown = this._handleDialogKeyDown.bind(this);
    this._handleGlobalPointerEnd = this._onGlobalPointerEnd.bind(this);

    this._buildDom();
    if (typeof document !== 'undefined') {
      document.addEventListener('keydown', this._handleDialogKeyDown);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerup', this._handleGlobalPointerEnd, { passive: true });
      window.addEventListener('pointercancel', this._handleGlobalPointerEnd, { passive: true });
    }
    if (this._welcomeDismissed) {
      this._welcomeEl.classList.add('hidden');
    }
  }

  private _getActiveDialog(): HTMLElement | null {
    if (this._modalEl && !this._modalEl.classList.contains('hidden')) {
      return this._modalEl;
    }
    if (this._drawerOpen && this._drawerBackdrop && !this._drawerBackdrop.classList.contains('hidden')) {
      return this._drawerBackdrop;
    }
    return null;
  }

  private _handleDialogKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Tab') return;
    const dialog = this._getActiveDialog();
    if (!dialog) return;

    const candidates = dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    const focusables: HTMLElement[] = [];
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (!el.closest('.hidden') && el.style.display !== 'none' && el.style.visibility !== 'hidden') {
        focusables.push(el);
      }
    }
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (e.shiftKey) {
      if (!active || active === first || !dialog.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialog.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }

  private _captureFocusBeforeDialog(dialog: HTMLElement): void {
    if (typeof document === 'undefined') return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && !dialog.contains(active)) {
      this._lastFocusedBeforeDialog = active;
    }
  }

  private _restoreFocusAfterDialog(): void {
    const prev = this._lastFocusedBeforeDialog;
    this._lastFocusedBeforeDialog = null;
    if (!this._isShotMode && prev && prev.isConnected && typeof prev.focus === 'function') {
      prev.focus({ preventScroll: true });
    }
  }

  private _clickSfx(): void {
    this._onUiClick?.();
  }

  private _buildDom(): void {
    this.root.innerHTML = '';

    // 0. Shared Inline SVG Icon Sprite (eliminates every Unicode tofu box across desktop & mobile!)
    const spriteSvg = document.createElementNS(SVG_NS, 'svg');
    spriteSvg.setAttribute('class', 'hud-icon-sprite');
    spriteSvg.setAttribute('aria-hidden', 'true');
    spriteSvg.setAttribute('focusable', 'false');
    spriteSvg.style.position = 'absolute';
    spriteSvg.style.width = '0';
    spriteSvg.style.height = '0';
    spriteSvg.style.overflow = 'hidden';
    spriteSvg.innerHTML = HUD_ICON_SPRITE_MARKUP;
    this.root.appendChild(spriteSvg);

    // 1. Top Bar (Left: Hearts + Lives, Right: Score + Coins + Timer + Menu button)
    const bar = document.createElement('div');
    bar.className = 'hud-bar';

    const leftPill = document.createElement('div');
    leftPill.className = 'hud-pill';
    this._leftPill = leftPill;

    const heartsGroup = document.createElement('div');
    heartsGroup.className = 'hud-group';
    this._heartImgs = [];
    for (let i = 0; i < this._maxHearts; i++) {
      const img = document.createElement('img');
      img.className = 'hud-icon hud-heart';
      img.src = assetUrl('ui/icon_heart.svg');
      img.alt = 'Heart';
      img.draggable = false;
      heartsGroup.appendChild(img);
      this._heartImgs.push(img);
    }

    const divider = document.createElement('div');
    divider.className = 'hud-divider';

    const livesGroup = document.createElement('div');
    livesGroup.className = 'hud-group';
    const mangoImg = document.createElement('img');
    mangoImg.className = 'hud-icon';
    mangoImg.src = assetUrl('ui/icon_mango.svg');
    mangoImg.alt = 'Lives';
    mangoImg.draggable = false;
    const livesVal = document.createElement('span');
    livesVal.className = 'hud-value';
    livesVal.textContent = '×3';
    this._livesVal = livesVal;
    livesGroup.appendChild(mangoImg);
    livesGroup.appendChild(livesVal);

    leftPill.appendChild(heartsGroup);
    leftPill.appendChild(divider);
    leftPill.appendChild(livesGroup);

    const barRight = document.createElement('div');
    barRight.className = 'hud-bar-right';

    const rightPill = document.createElement('div');
    rightPill.className = 'hud-pill';
    this._rightPill = rightPill;

    const scoreGroup = document.createElement('div');
    scoreGroup.className = 'hud-group hud-score-group';
    const scoreLabel = document.createElement('span');
    scoreLabel.className = 'hud-label';
    scoreLabel.textContent = 'SCORE';
    const scoreLabelMob = document.createElement('span');
    scoreLabelMob.className = 'hud-label-mobile';
    scoreLabelMob.textContent = 'PTS';
    const scoreVal = document.createElement('span');
    scoreVal.className = 'hud-value hud-score-value';
    scoreVal.textContent = '0';
    this._scoreVal = scoreVal;
    scoreGroup.appendChild(scoreLabel);
    scoreGroup.appendChild(scoreLabelMob);
    scoreGroup.appendChild(scoreVal);

    const rightDiv = document.createElement('div');
    rightDiv.className = 'hud-divider hud-divider-score';

    const coinGroup = document.createElement('div');
    coinGroup.className = 'hud-group';
    const coinImg = document.createElement('img');
    coinImg.className = 'hud-icon hud-coin';
    coinImg.src = assetUrl('ui/icon_coin.svg');
    coinImg.alt = 'Coins';
    coinImg.draggable = false;
    this._coinImg = coinImg;

    const coinsCount = document.createElement('span');
    coinsCount.className = 'hud-coins-count';
    coinsCount.textContent = '0/14';
    if (this._minimalHud) coinsCount.style.display = 'none';
    this._coinsCount = coinsCount;
    coinGroup.appendChild(coinImg);
    coinGroup.appendChild(coinsCount);

    const timerEl = document.createElement('span');
    timerEl.className = 'hud-timer';
    timerEl.textContent = '00.0s';
    timerEl.style.display = 'none';
    this._timerEl = timerEl;

    rightPill.appendChild(scoreGroup);
    rightPill.appendChild(rightDiv);
    rightPill.appendChild(coinGroup);
    rightPill.appendChild(timerEl);

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'hud-action-btn';
    menuBtn.setAttribute('aria-label', 'Pause and Settings');
    menuBtn.title = 'Menu / Settings (Esc)';
    menuBtn.appendChild(createSvgIcon('ico-gear', 'hud-svg-ico hud-svg-gear'));
    if (this._minimalHud) menuBtn.style.display = 'none';
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._clickSfx();
      this._onTogglePause?.();
    });

    barRight.appendChild(rightPill);
    barRight.appendChild(menuBtn);

    const barLeft = document.createElement('div');
    barLeft.className = 'hud-bar-left';

    const phasePillBtn = document.createElement('button');
    phasePillBtn.type = 'button';
    phasePillBtn.className = 'phase-pill-btn';
    phasePillBtn.setAttribute('aria-label', 'Select World 1 Phase');
    phasePillBtn.title = 'World 1: Sunpetal Meadow Phases';
    const phaseCodeEl = document.createElement('span');
    phaseCodeEl.className = 'phase-pill-code';
    phaseCodeEl.textContent = '1-1';
    const phaseNameEl = document.createElement('span');
    phaseNameEl.className = 'phase-pill-name';
    phaseNameEl.textContent = 'Sunpetal Outskirts';
    phasePillBtn.appendChild(phaseCodeEl);
    phasePillBtn.appendChild(phaseNameEl);
    if (this._minimalHud) phasePillBtn.style.display = 'none';
    phasePillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._clickSfx();
      this._onTogglePause?.(true, 'phases');
    });
    this._phasePillBtn = phasePillBtn;
    this._phasePillCodeEl = phaseCodeEl;
    this._phasePillNameEl = phaseNameEl;

    barLeft.appendChild(leftPill);
    barLeft.appendChild(phasePillBtn);

    bar.appendChild(barLeft);
    bar.appendChild(barRight);
    this._topBar = bar;

    // 1b. Whimsy Progress Strip (3 Whimsy Coins + Whimsy Seed + pulsing WHIMSY! badge)
    const wonderStrip = document.createElement('div');
    wonderStrip.className = 'hud-wonder-strip';

    const wonderPill = document.createElement('div');
    wonderPill.className = 'hud-wonder-pill';
    this._wonderPill = wonderPill;

    this._wonderCoinSlots = [];
    for (let i = 0; i < 3; i++) {
      const slot = document.createElement('span');
      slot.className = 'wonder-slot wonder-coin-slot';
      slot.dataset.slot = String(i + 1);
      slot.setAttribute('aria-label', `Whimsy Coin ${i + 1} of 3`);
      slot.appendChild(createSvgIcon('ico-whimsy-coin', 'hud-svg-ico hud-svg-whimsy'));
      wonderPill.appendChild(slot);
      this._wonderCoinSlots.push(slot);
    }

    const wDiv = document.createElement('span');
    wDiv.className = 'wonder-dot-divider';
    wonderPill.appendChild(wDiv);

    const seedSlot = document.createElement('span');
    seedSlot.className = 'wonder-slot wonder-seed-slot';
    seedSlot.setAttribute('aria-label', 'Whimsy Seed');
    seedSlot.appendChild(createSvgIcon('ico-seed', 'hud-svg-ico hud-svg-seed'));
    this._wonderSeedSlot = seedSlot;
    wonderPill.appendChild(seedSlot);

    const wonderBadge = document.createElement('span');
    wonderBadge.className = 'wonder-active-badge hidden';
    wonderBadge.appendChild(createSvgIcon('ico-sparkle', 'hud-svg-ico'));
    const wonderTxt = document.createElement('span');
    wonderTxt.textContent = 'WHIMSY!';
    wonderBadge.appendChild(wonderTxt);
    this._wonderActiveBadge = wonderBadge;

    const checkpointBadge = document.createElement('span');
    checkpointBadge.className = 'hud-checkpoint-badge hidden';
    checkpointBadge.setAttribute('aria-label', 'Checkpoint Reached');
    checkpointBadge.title = 'Checkpoint Active';
    checkpointBadge.appendChild(createSvgIcon('ico-flag', 'hud-svg-ico'));
    const cpTxt = document.createElement('span');
    cpTxt.textContent = 'CP';
    checkpointBadge.appendChild(cpTxt);
    this._checkpointBadge = checkpointBadge;

    const wonderRow = document.createElement('div');
    wonderRow.className = 'hud-wonder-row';
    wonderRow.appendChild(wonderPill);
    wonderRow.appendChild(checkpointBadge);
    wonderRow.appendChild(wonderBadge);

    // 1c. Sleek Mini Sunpetal Course Progress Ribbon (Start -> Checkpoint -> Whimsy -> Goal)
    const progressRibbon = document.createElement('div');
    progressRibbon.className = 'hud-progress-ribbon';
    progressRibbon.setAttribute('aria-label', 'Sunpetal Meadow Course Progress');

    const progressTrack = document.createElement('div');
    progressTrack.className = 'hud-progress-track';
    this._progressTrackEl = progressTrack;

    const progressFill = document.createElement('div');
    progressFill.className = 'hud-progress-fill';
    this._progressFillEl = progressFill;

    const cpMark = document.createElement('span');
    cpMark.className = 'hud-progress-mark hud-progress-mark--cp';
    cpMark.style.left = '45%';
    cpMark.appendChild(createSvgIcon('ico-flag', 'hud-svg-ico'));
    cpMark.setAttribute('aria-hidden', 'true');
    this._progressCpEl = cpMark;

    const whimsyMark = document.createElement('span');
    whimsyMark.className = 'hud-progress-mark hud-progress-mark--whimsy';
    whimsyMark.style.left = '54%';
    whimsyMark.appendChild(createSvgIcon('ico-seed', 'hud-svg-ico'));
    whimsyMark.setAttribute('aria-hidden', 'true');
    this._progressWhimsyEl = whimsyMark;

    const goalMark = document.createElement('span');
    goalMark.className = 'hud-progress-mark hud-progress-mark--goal';
    goalMark.style.left = '96%';
    goalMark.appendChild(createSvgIcon('ico-star', 'hud-svg-ico'));
    goalMark.setAttribute('aria-hidden', 'true');
    this._progressGoalEl = goalMark;

    const progressPip = document.createElement('span');
    progressPip.className = 'hud-progress-pip';
    progressPip.style.left = '3%';
    progressPip.setAttribute('aria-hidden', 'true');
    const pipImg = document.createElement('img');
    pipImg.className = 'hud-progress-pip-img';
    pipImg.src = assetUrl('ui/icon_mango.svg');
    pipImg.alt = '';
    pipImg.draggable = false;
    progressPip.appendChild(pipImg);
    this._progressPipEl = progressPip;

    progressTrack.appendChild(progressFill);
    progressTrack.appendChild(cpMark);
    progressTrack.appendChild(whimsyMark);
    progressTrack.appendChild(goalMark);
    progressTrack.appendChild(progressPip);
    progressRibbon.appendChild(progressTrack);

    wonderStrip.appendChild(wonderRow);
    wonderStrip.appendChild(progressRibbon);
    this._wonderStrip = wonderStrip;

    // 2. Hero Storybook Boot Title (sculpted logo in open sky + parchment phase ribbon, instant dismiss)
    const welcome = document.createElement('div');
    welcome.className = 'title-badge welcome-card';
    const welcomeLogo = document.createElement('img');
    welcomeLogo.className = 'title-hero-logo';
    welcomeLogo.src = assetUrl('ui/super_mango_whimsy_logo.webp');
    welcomeLogo.alt = 'Super Mango Whimsy';
    welcomeLogo.draggable = false;
    const welcomePill = document.createElement('div');
    welcomePill.className = 'title-badge-pill';
    const welcomeText = document.createElement('div');
    welcomeText.className = 'title-badge-text';
    const welcomeTitle = document.createElement('span');
    welcomeTitle.className = 'title-badge-title';
    welcomeTitle.textContent = '1-1 · Sunpetal Outskirts';
    const welcomeSub = document.createElement('span');
    welcomeSub.className = 'title-badge-sub';
    welcomeSub.textContent = 'World 1: Sunpetal Meadow · Move or Jump to Play';
    welcomeText.appendChild(welcomeTitle);
    welcomeText.appendChild(welcomeSub);
    welcomePill.appendChild(welcomeText);
    const welcomeAboutLink = document.createElement('a');
    welcomeAboutLink.className = 'welcome-about-link';
    welcomeAboutLink.href = './about/';
    welcomeAboutLink.setAttribute('data-testid', 'welcome-about-link');
    welcomeAboutLink.setAttribute('aria-label', 'About Super Mango Whimsy');
    welcomeAboutLink.title = 'About Super Mango Whimsy: vision, art direction & support';
    welcomeAboutLink.appendChild(createSvgIcon('ico-info', 'hud-svg-ico welcome-about-ico'));
    const welcomeAboutTxt = document.createElement('span');
    welcomeAboutTxt.textContent = 'About';
    welcomeAboutLink.appendChild(welcomeAboutTxt);
    welcomeAboutLink.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    welcomeAboutLink.addEventListener('click', (e) => {
      e.stopPropagation();
      this._clickSfx();
    });
    welcome.appendChild(welcomeLogo);
    welcome.appendChild(welcomePill);
    welcome.appendChild(welcomeAboutLink);
    this._welcomeEl = welcome;
    this._welcomeTitleEl = welcomeTitle;
    this._welcomeSubEl = welcomeSub;

    // 3. Bottom-Center Subtle Controls Hint Pill (dynamically mirrors remapped keys, zero tofu!)
    const hint = document.createElement('div');
    hint.className = 'controls-hint';
    this._hintEl = hint;
    this._updateControlsHint();

    // 5. Floating Status Toast
    const toast = document.createElement('div');
    toast.className = 'hud-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    this._toastEl = toast;

    // 5b. Sleek 280ms CSS Storybook Curtain Wipe for Phase Transitions
    const wipe = document.createElement('div');
    wipe.className = 'phase-wipe-curtain';
    wipe.setAttribute('aria-hidden', 'true');
    const wipeEmblem = document.createElement('img');
    wipeEmblem.className = 'phase-wipe-emblem';
    wipeEmblem.src = assetUrl('ui/icon_mango.svg');
    wipeEmblem.alt = '';
    wipeEmblem.draggable = false;
    wipe.appendChild(wipeEmblem);
    this._phaseWipeEl = wipe;

    // 6. Stage Clear / Game Over Glass Modal (3-Star Mastery Medals + Play Again)
    const modal = document.createElement('div');
    modal.className = 'win-modal hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'win-modal-title');
    const card = document.createElement('div');
    card.className = 'win-modal-card';

    const modalHeader = document.createElement('div');
    modalHeader.className = 'win-modal-header';

    const title = document.createElement('div');
    title.id = 'win-modal-title';
    title.className = 'win-modal-title';
    title.textContent = 'STAGE CLEAR!';
    this._modalTitle = title;

    const rankBadge = document.createElement('span');
    rankBadge.className = 'win-rank-badge hidden';
    rankBadge.textContent = 'RANK S';
    this._modalRankBadge = rankBadge;

    modalHeader.appendChild(title);
    modalHeader.appendChild(rankBadge);

    const whimsyRow = document.createElement('div');
    whimsyRow.className = 'win-whimsy-row hidden';
    this._modalWhimsyRow = whimsyRow;

    const masteryRow = document.createElement('div');
    masteryRow.className = 'mastery-stars';
    this._masteryRow = masteryRow;

    const stats = document.createElement('div');
    stats.className = 'win-modal-stats';
    stats.textContent = 'SCORE: 0';
    this._modalStats = stats;

    const modalActions = document.createElement('div');
    modalActions.className = 'win-modal-actions';
    this._modalActionsEl = modalActions;

    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'win-btn';
    replayBtn.textContent = 'Play Again (R)';
    replayBtn.addEventListener('click', () => {
      this._clickSfx();
      this._onRestart?.();
    });
    this._replayBtn = replayBtn;
    this._modalBtn = replayBtn;

    modalActions.appendChild(replayBtn);

    card.appendChild(modalHeader);
    card.appendChild(whimsyRow);
    card.appendChild(masteryRow);
    card.appendChild(stats);
    card.appendChild(modalActions);
    modal.appendChild(card);
    this._modalEl = modal;

    // 7. Pause & Settings Storybook Clay Drawer
    this._drawerBackdrop = this._buildDrawer();

    // 8. Multi-Touch Mobile Controls
    this._touchRoot = this._buildTouchControls();

    this.root.appendChild(bar);
    this.root.appendChild(wonderStrip);
    this.root.appendChild(welcome);
    this.root.appendChild(toast);
    this.root.appendChild(hint);
    this.root.appendChild(modal);
    this.root.appendChild(this._drawerBackdrop);
    this.root.appendChild(this._touchRoot);
    this.root.appendChild(this._phaseWipeEl);
  }

  private _buildDrawer(): HTMLDivElement {
    const backdrop = document.createElement('div');
    backdrop.className = 'drawer-backdrop hidden';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'drawer-title');

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this._clickSfx();
        this._onTogglePause?.(false);
      }
    });

    const drawer = document.createElement('div');
    drawer.className = 'glass-drawer drawer-card';

    const header = document.createElement('div');
    header.className = 'drawer-header';
    const dTitle = document.createElement('div');
    dTitle.id = 'drawer-title';
    dTitle.className = 'drawer-title';
    dTitle.textContent = 'World 1 · 1-1 Sunpetal Outskirts';
    this._drawerTitleEl = dTitle;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'drawer-close';
    closeBtn.setAttribute('aria-label', 'Resume Game');
    closeBtn.appendChild(createSvgIcon('ico-close', 'hud-svg-ico'));
    closeBtn.addEventListener('click', () => {
      this._clickSfx();
      this._onTogglePause?.(false);
    });
    header.appendChild(dTitle);
    header.appendChild(closeBtn);

    const tabs = document.createElement('div');
    tabs.className = 'drawer-tabs';
    this._tabBtns = {};
    this._tabPanels = {};
    const tabDefs: Array<[DrawerTabId, string]> = [
      ['pause', 'Pause'],
      ['phases', 'World 1'],
      ['controls', 'Controls'],
      ['settings', 'Settings'],
    ];
    for (const [id, label] of tabDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `drawer-tab${id === 'pause' ? ' active' : ''}`;
      btn.textContent = label;
      btn.dataset.tab = id;
      btn.addEventListener('click', () => {
        this._clickSfx();
        this._setDrawerTab(id);
      });
      tabs.appendChild(btn);
      this._tabBtns[id] = btn;
    }

    // Panel 1: Pause & Personal Best
    const pausePanel = document.createElement('div');
    pausePanel.className = 'drawer-panel';

    const pbRow = document.createElement('div');
    pbRow.className = 'setting-row';
    const pbLbl = document.createElement('span');
    pbLbl.className = 'setting-label';
    pbLbl.textContent = 'Personal Best';
    const pbVal = document.createElement('span');
    pbVal.className = 'stage-meta';
    pbVal.textContent = 'Par 28s · Unplayed';
    this._pbSummaryEl = pbVal;
    pbRow.appendChild(pbLbl);
    pbRow.appendChild(pbVal);
    pausePanel.appendChild(pbRow);

    const movesRow = document.createElement('div');
    movesRow.className = 'setting-row setting-row--stack';
    const movesLbl = document.createElement('span');
    movesLbl.className = 'setting-label';
    movesLbl.textContent = 'Moves';
    const movesChips = document.createElement('div');
    movesChips.className = 'moves-chips';

    const makeTextKbd = (txt: string): HTMLElement => {
      const k = document.createElement('kbd');
      k.textContent = txt;
      return k;
    };
    const makeDownKbd = (): HTMLElement => {
      const k = document.createElement('kbd');
      k.className = 'kbd-ico';
      k.appendChild(createSvgIcon('ico-arrow-down', 'hud-svg-ico'));
      return k;
    };
    const addMoveChip = (parts: Array<string | HTMLElement>, name: string) => {
      const chip = document.createElement('span');
      chip.className = 'move-chip';
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (i > 0) {
          const plus = document.createElement('span');
          plus.textContent = '+';
          chip.appendChild(plus);
        }
        chip.appendChild(typeof p === 'string' ? makeTextKbd(p) : p);
      }
      const lbl = document.createElement('span');
      lbl.textContent = name;
      chip.appendChild(lbl);
      movesChips.appendChild(chip);
    };

    const jumpKbd = makeTextKbd(formatKeyCodeLabel(this._bindings.keys.jump));
    const sprintKbd = makeTextKbd(formatKeyCodeLabel(this._bindings.keys.run));
    const rollKbd = makeTextKbd(formatKeyCodeLabel(this._bindings.keys.run));
    this._moveChipJumpKbdEl = jumpKbd;
    this._moveChipSprintKbdEl = sprintKbd;
    this._moveChipRollKbdEl = rollKbd;

    addMoveChip(['Wall', 'Jump'], 'Wall-Jump');
    addMoveChip([sprintKbd], 'Sprint');
    addMoveChip([makeDownKbd(), jumpKbd], 'Backflip');
    addMoveChip([makeDownKbd(), rollKbd], 'Roll');
    addMoveChip(['Turn', 'Jump'], 'Side-Flip');
    addMoveChip(['Air', makeDownKbd()], 'Pound');
    addMoveChip(['Hold Jump'], 'High Spring');
    movesRow.appendChild(movesLbl);
    movesRow.appendChild(movesChips);
    pausePanel.appendChild(movesRow);

    const camRow = document.createElement('div');
    camRow.className = 'setting-row';
    camRow.innerHTML =
      '<span class="setting-label">Shortcuts</span>' +
      '<span class="shortcuts-chips"><kbd>F1</kbd> Controls · <kbd>T</kbd> Timer · <kbd>R</kbd> Restart · <kbd>M</kbd> Mute · <kbd>Esc</kbd> Pause</span>';
    pausePanel.appendChild(camRow);

    const pauseBtnRow = document.createElement('div');
    pauseBtnRow.className = 'win-modal-actions';
    const resumeBtn = document.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'win-btn';
    resumeBtn.textContent = 'Resume (Esc)';
    resumeBtn.addEventListener('click', () => {
      this._clickSfx();
      this._onTogglePause?.(false);
    });
    this._resumeBtn = resumeBtn;
    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'win-btn secondary';
    restartBtn.textContent = 'Restart (R)';
    restartBtn.addEventListener('click', () => {
      this._clickSfx();
      this._onTogglePause?.(false);
      this._onRestart?.();
    });
    pauseBtnRow.appendChild(resumeBtn);
    pauseBtnRow.appendChild(restartBtn);
    pausePanel.appendChild(
      this._createStudioRow({
        id: 'btn-open-studio',
        caption: 'Level Studio · Sculpt & Share',
        captureCaptionRef: true,
      })
    );
    pausePanel.appendChild(pauseBtnRow);
    this._tabPanels.pause = pausePanel;

    // Panel 2: Settings (4 Curated Alpine Lighting Moods, Quality, Effects, Audio)
    const settingsPanel = document.createElement('div');
    settingsPanel.className = 'drawer-panel hidden';
    this._controls = {};

    const addSelect = (
      key: 'quality',
      label: string,
      options: Array<[QualityTier, string]>,
      defaultVal: QualityTier
    ) => {
      const row = document.createElement('label');
      row.className = 'setting-row';
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = label;
      const sel = document.createElement('select');
      sel.className = 'setting-select';
      sel.dataset.setting = key;
      for (const [val, txt] of options) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === defaultVal) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        this._clickSfx();
        this._onSettingsChange?.(key, sel.value as QualityTier);
      });
      row.appendChild(lbl);
      row.appendChild(sel);
      settingsPanel.appendChild(row);
      this._controls[key] = sel;
    };

    const addToggle = <K extends 'gtao' | 'dof' | 'bloom' | 'timer' | 'reducedShake'>(
      key: K,
      label: string,
      checked: boolean
    ) => {
      const row = document.createElement('label');
      row.className = 'setting-row';
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = label;
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.className = 'setting-toggle';
      inp.checked = checked;
      inp.dataset.setting = key;
      inp.addEventListener('change', () => {
        this._clickSfx();
        if (key === 'reducedShake') this._reducedShake = inp.checked;
        (this._onSettingsChange as ((k: K, v: boolean) => void) | null)?.(key, inp.checked);
      });
      row.appendChild(lbl);
      row.appendChild(inp);
      settingsPanel.appendChild(row);
      this._controls[key] = inp;
    };

    const addSlider = (key: VolumeChannel, label: string, value: number) => {
      const row = document.createElement('label');
      row.className = 'setting-row';
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = label;
      const wrap = document.createElement('span');
      wrap.className = 'setting-slider-wrap';
      const pct = Math.round(value * 100);
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = '0';
      inp.max = '100';
      inp.value = String(pct);
      inp.className = 'setting-slider';
      inp.dataset.volume = key;
      inp.setAttribute('aria-label', label);
      const valEl = document.createElement('span');
      valEl.className = 'setting-slider-val';
      valEl.textContent = `${pct}%`;
      inp.addEventListener('input', () => {
        const nextPct = Math.round(Number(inp.value) || 0);
        valEl.textContent = `${nextPct}%`;
        this._onVolumeChange?.(key, nextPct / 100);
      });
      wrap.appendChild(inp);
      wrap.appendChild(valEl);
      row.appendChild(lbl);
      row.appendChild(wrap);
      settingsPanel.appendChild(row);
      this._controls[`vol_${key}`] = inp;
      this._sliderValueEls[`vol_${key}`] = valEl;
    };

    addSelect(
      'quality',
      'Graphics Quality',
      [
        ['ultra', 'Ultra (4K Shadows + Full AO)'],
        ['high', 'High (Balanced 60 FPS)'],
        ['balanced', 'Balanced (Fastest)'],
      ],
      'high'
    );

    // Lighting Mood: tactile clay pills + swatches kept 2-way synced with <select data-setting="lightingPreset">
    {
      const row = document.createElement('div');
      row.className = 'setting-row setting-row--stack';
      const head = document.createElement('div');
      head.className = 'setting-row-head';
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = 'Lighting Mood';

      const sel = document.createElement('select');
      sel.className = 'setting-select setting-select--sr';
      sel.dataset.setting = 'lightingPreset';
      sel.setAttribute('aria-label', 'Lighting Mood');
      sel.tabIndex = -1;
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = 'Phase Default (Auto)';
      autoOpt.selected = true;
      sel.appendChild(autoOpt);
      for (const m of LIGHTING_MOOD_DEFS) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.label;
        sel.appendChild(opt);
      }

      const pillsWrap = document.createElement('div');
      pillsWrap.className = 'mood-pill-group';
      pillsWrap.setAttribute('role', 'radiogroup');
      pillsWrap.setAttribute('aria-label', 'Lighting Mood');
      this._moodPillBtns = {};

      {
        const autoPill = document.createElement('button');
        autoPill.type = 'button';
        autoPill.className = 'mood-pill active';
        autoPill.dataset.mood = 'auto';
        autoPill.setAttribute('role', 'radio');
        autoPill.setAttribute('aria-checked', 'true');
        autoPill.title = 'Follow each phase’s curated default lighting mood';
        const sw = document.createElement('span');
        sw.className = 'mood-swatch mood-swatch--auto';
        sw.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('span');
        txt.textContent = 'Auto';
        autoPill.appendChild(sw);
        autoPill.appendChild(txt);
        autoPill.addEventListener('click', () => {
          this._clickSfx();
          sel.value = 'auto';
          this._syncMoodPills('auto');
          this._onSettingsChange?.('lightingPreset', 'auto');
        });
        pillsWrap.appendChild(autoPill);
        this._moodPillBtns.auto = autoPill;
      }

      for (const m of LIGHTING_MOOD_DEFS) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'mood-pill';
        pill.dataset.mood = m.id;
        pill.setAttribute('role', 'radio');
        pill.setAttribute('aria-checked', 'false');
        const sw = document.createElement('span');
        sw.className = `mood-swatch mood-swatch--${m.id}`;
        sw.setAttribute('aria-hidden', 'true');
        const txt = document.createElement('span');
        txt.textContent = m.shortLabel;
        pill.appendChild(sw);
        pill.appendChild(txt);
        pill.addEventListener('click', () => {
          this._clickSfx();
          sel.value = m.id;
          this._syncMoodPills(m.id);
          this._onSettingsChange?.('lightingPreset', m.id);
        });
        pillsWrap.appendChild(pill);
        this._moodPillBtns[m.id] = pill;
      }

      sel.addEventListener('change', () => {
        const nextPreset = sel.value as LightingSelection;
        this._syncMoodPills(nextPreset);
        this._clickSfx();
        this._onSettingsChange?.('lightingPreset', nextPreset);
      });

      head.appendChild(lbl);
      head.appendChild(sel);
      row.appendChild(head);
      row.appendChild(pillsWrap);
      settingsPanel.appendChild(row);
      this._controls.lightingPreset = sel;
    }
    addToggle('gtao', 'Ambient Occlusion (GTAO)', false);
    addToggle('dof', 'Miniature Bokeh DoF', true);
    addToggle('bloom', 'Soft Bloom Glow', true);
    addToggle('timer', 'Show Speedrun Timer (T)', false);
    addToggle('reducedShake', 'Reduced Camera Shake', false);

    // Touch Controls mode selector (Auto / Always / Off)
    {
      const row = document.createElement('label');
      row.className = 'setting-row';
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = 'Touch Controls';
      const sel = document.createElement('select');
      sel.className = 'setting-select';
      sel.dataset.setting = 'touchMode';
      const touchOpts: Array<[TouchMode, string]> = [
        ['auto', 'Auto (Touch)'],
        ['always', 'Always On'],
        ['off', 'Off'],
      ];
      for (const [val, txt] of touchOpts) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = txt;
        if (val === 'auto') opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        this._clickSfx();
        const mode = (sel.value === 'always' || sel.value === 'off' ? sel.value : 'auto') as TouchMode;
        this.setTouchMode(mode);
        this._onTouchModeChange?.(mode);
        (this._onSettingsChange as ((k: string, v: unknown) => void) | null)?.('touchMode', mode);
      });
      row.appendChild(lbl);
      row.appendChild(sel);
      settingsPanel.appendChild(row);
      this._controls.touchMode = sel;
    }

    addSlider('master', 'Master Volume', 0.78);
    addSlider('music', 'Music Volume', 0.36);
    addSlider('sfx', 'SFX Volume', 0.9);
    addSlider('ambience', 'Ambience Volume', 0.24);
    this._tabPanels.settings = settingsPanel;

    // Panel 2: World 1 Phase Selector (5 Progressively Escalating Phases) or Custom Course Pack Phases
    const phasesPanel = document.createElement('div');
    phasesPanel.className = 'drawer-panel hidden';
    const worldBanner = document.createElement('div');
    worldBanner.className = 'phase-world-banner';
    this._phaseWorldBannerEl = worldBanner;
    const worldMeta = document.createElement('div');
    worldMeta.className = 'phase-world-meta';
    const wbTitle = document.createElement('span');
    wbTitle.className = 'phase-world-title';
    wbTitle.textContent = 'WORLD 1 · SUNPETAL MEADOW';
    this._phaseWorldTitleEl = wbTitle;
    const wbSub = document.createElement('span');
    wbSub.className = 'phase-world-sub';
    wbSub.textContent = '5 Escalating Phases (Same Biome)';
    this._phaseWorldSubEl = wbSub;
    worldMeta.appendChild(wbTitle);
    worldMeta.appendChild(wbSub);
    const exitPackBtn = document.createElement('button');
    exitPackBtn.type = 'button';
    exitPackBtn.id = 'btn-exit-pack-world1';
    exitPackBtn.className = 'phase-world-exit-btn hidden';
    exitPackBtn.textContent = 'World 1 Campaign';
    exitPackBtn.addEventListener('click', () => {
      this._clickSfx();
      this._onTogglePause?.(false);
      this._onExitPack?.();
    });
    this._exitPackBtn = exitPackBtn;
    worldBanner.appendChild(worldMeta);
    worldBanner.appendChild(exitPackBtn);
    const phasesList = document.createElement('div');
    phasesList.className = 'phase-list-grid';
    this._phasesListEl = phasesList;
    phasesPanel.appendChild(worldBanner);
    phasesPanel.appendChild(phasesList);
    phasesPanel.appendChild(
      this._createStudioRow({
        id: 'btn-open-studio-phases',
        caption: 'Build or remix a 3D phase',
      })
    );
    this._tabPanels.phases = phasesPanel;

    const controlsPanel = this._buildControlsPanel();
    this._tabPanels.controls = controlsPanel;

    drawer.appendChild(header);
    drawer.appendChild(tabs);
    drawer.appendChild(pausePanel);
    drawer.appendChild(phasesPanel);
    drawer.appendChild(controlsPanel);
    drawer.appendChild(settingsPanel);

    const footerLinks = document.createElement('div');
    footerLinks.className = 'drawer-footer-links';
    const aboutLink = document.createElement('a');
    aboutLink.className = 'drawer-about-link';
    aboutLink.id = 'drawer-about-link';
    aboutLink.href = './about/';
    aboutLink.textContent = 'About';
    aboutLink.title = 'About Super Mango Whimsy: vision, art direction & support';
    footerLinks.appendChild(aboutLink);
    drawer.appendChild(footerLinks);
    backdrop.appendChild(drawer);
    return backdrop;
  }

  private _buildTouchControls(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'touch-controls';
    wrap.setAttribute('aria-label', 'Touch Controls');

    // Left: Continuous pointer-tracking Virtual Thumb-Pad (supports fluid ◀↔▶ slide,
    // diagonal Crouch-Roll ▶+▼, stationary Crouch ▼, and outer-ring >72% auto-RUN!)
    const pad = document.createElement('div');
    pad.className = 'touch-pad';
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', 'Virtual Thumb-Pad');
    this._touchPadEl = pad;

    const dirs: Array<['left' | 'right' | 'up' | 'down', string]> = [
      ['left', 'ico-arrow-left'],
      ['right', 'ico-arrow-right'],
      ['up', 'ico-arrow-up'],
      ['down', 'ico-arrow-down'],
    ];
    for (const [dir, icoId] of dirs) {
      const sp = document.createElement('span');
      sp.className = `touch-pad-dir touch-pad-dir--${dir}`;
      sp.appendChild(createSvgIcon(icoId, 'hud-svg-ico'));
      sp.setAttribute('aria-hidden', 'true');
      pad.appendChild(sp);
      this._touchPadDirs[dir] = sp;
    }

    const knob = document.createElement('div');
    knob.className = 'touch-pad-knob';
    knob.setAttribute('aria-hidden', 'true');
    pad.appendChild(knob);
    this._touchKnobEl = knob;

    const updatePadFromPoint = (clientX: number, clientY: number) => {
      const rect = pad.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = Math.max(24, rect.width * 0.42);
      const rawDx = clientX - cx;
      const rawDy = clientY - cy;
      const dist = Math.hypot(rawDx, rawDy);
      const scale = dist > maxR ? maxR / dist : 1;
      const clampedX = rawDx * scale;
      const clampedY = rawDy * scale;
      knob.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;

      const nx = rawDx / maxR;
      const ny = rawDy / maxR;
      const normDist = dist / maxR;
      const left = nx < -0.22;
      const right = nx > 0.22;
      const up = ny < -0.34;
      const down = ny > 0.34;
      const prevAutoRun = this._padAutoRun;
      this._padAutoRun = normDist > 0.72 && (left || right);

      this._touchState.left = left;
      this._touchState.right = right;
      this._touchState.up = up;
      this._touchState.down = down;
      this._touchState.run = this._runBtnDown || this._padAutoRun;

      this._touchPadDirs.left.classList.toggle('active', left);
      this._touchPadDirs.right.classList.toggle('active', right);
      this._touchPadDirs.up.classList.toggle('active', up);
      this._touchPadDirs.down.classList.toggle('active', down);
      pad.classList.toggle('running', this._padAutoRun);
      this._touchRunBtn?.classList.toggle('active', this._touchState.run);
      if (this._padAutoRun && !prevAutoRun) {
        this.triggerHaptic('tap');
      }
    };

    const resetPad = () => {
      this._padPointerId = null;
      this._padAutoRun = false;
      this._touchState.left = false;
      this._touchState.right = false;
      this._touchState.up = false;
      this._touchState.down = false;
      this._touchState.run = this._runBtnDown;
      knob.style.transform = 'translate3d(0px, 0px, 0px)';
      pad.classList.remove('active', 'running');
      this._touchPadDirs.left.classList.remove('active');
      this._touchPadDirs.right.classList.remove('active');
      this._touchPadDirs.up.classList.remove('active');
      this._touchPadDirs.down.classList.remove('active');
      this._touchRunBtn?.classList.toggle('active', this._touchState.run);
    };

    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.dismissWelcome();
      if (this._padPointerId !== null && this._padPointerId !== e.pointerId) return;
      this._padPointerId = e.pointerId;
      pad.setPointerCapture?.(e.pointerId);
      pad.classList.add('active');
      this.triggerHaptic('tap');
      updatePadFromPoint(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', (e) => {
      if (this._padPointerId !== e.pointerId) return;
      e.preventDefault();
      updatePadFromPoint(e.clientX, e.clientY);
    });
    const endPad = (e: PointerEvent) => {
      if (this._padPointerId !== e.pointerId) return;
      resetPad();
    };
    pad.addEventListener('pointerup', endPad);
    pad.addEventListener('pointercancel', endPad);
    pad.addEventListener('lostpointercapture', () => {
      if (this._padPointerId !== null) resetPad();
    });

    // Right: Ergonomic RUN / JUMP action cluster WITHOUT button-level setPointerCapture lockouts
    // (smooth single-thumb rocking between RUN & JUMP, plus simultaneous multi-touch support!)
    const actions = document.createElement('div');
    actions.className = 'touch-actions';
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', 'Action Buttons');

    const runBtn = document.createElement('button');
    runBtn.type = 'button';
    runBtn.className = 'touch-btn touch-btn-run';
    runBtn.textContent = 'RUN';
    runBtn.setAttribute('aria-label', 'Run');
    this._touchRunBtn = runBtn;

    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'touch-btn touch-btn-jump';
    jumpBtn.textContent = 'JUMP';
    jumpBtn.setAttribute('aria-label', 'Jump');
    this._touchJumpBtn = jumpBtn;

    const hitTestAction = (x: number, y: number): 'run' | 'jump' | null => {
      const padMargin = 8;
      const jRect = jumpBtn.getBoundingClientRect();
      if (
        x >= jRect.left - padMargin &&
        x <= jRect.right + padMargin &&
        y >= jRect.top - padMargin &&
        y <= jRect.bottom + padMargin
      ) {
        return 'jump';
      }
      const rRect = runBtn.getBoundingClientRect();
      if (
        x >= rRect.left - padMargin &&
        x <= rRect.right + padMargin &&
        y >= rRect.top - padMargin &&
        y <= rRect.bottom + padMargin
      ) {
        return 'run';
      }
      return null;
    };

    const syncActionButtons = () => {
      let runHeld = false;
      let jumpHeld = false;
      for (const act of this._actionPointers.values()) {
        if (act === 'run') runHeld = true;
        else if (act === 'jump') jumpHeld = true;
      }
      this._runBtnDown = runHeld;
      this._touchState.run = this._runBtnDown || this._padAutoRun;
      this._touchState.jump = jumpHeld;
      runBtn.classList.toggle('active', this._touchState.run);
      jumpBtn.classList.toggle('active', jumpHeld);
    };

    actions.addEventListener('pointerdown', (e) => {
      this.dismissWelcome();
      const target = e.target as HTMLElement | null;
      const hit: 'run' | 'jump' | null =
        target === jumpBtn ? 'jump' : target === runBtn ? 'run' : hitTestAction(e.clientX, e.clientY);
      if (!hit) return;
      e.preventDefault();
      this._actionPointers.set(e.pointerId, hit);
      syncActionButtons();
      this.triggerHaptic(hit === 'jump' ? 'jump' : 'tap');
    });
    actions.addEventListener('pointermove', (e) => {
      if (!this._actionPointers.has(e.pointerId)) return;
      e.preventDefault();
      const prev = this._actionPointers.get(e.pointerId);
      const hit = hitTestAction(e.clientX, e.clientY);
      if (hit && hit !== prev) {
        this._actionPointers.set(e.pointerId, hit);
        syncActionButtons();
        this.triggerHaptic(hit === 'jump' ? 'jump' : 'tap');
      } else if (!hit) {
        this._actionPointers.delete(e.pointerId);
        syncActionButtons();
      }
    });
    const endAction = (e: PointerEvent) => {
      if (!this._actionPointers.has(e.pointerId)) return;
      this._actionPointers.delete(e.pointerId);
      syncActionButtons();
    };
    actions.addEventListener('pointerup', endAction);
    actions.addEventListener('pointercancel', endAction);

    actions.appendChild(runBtn);
    actions.appendChild(jumpBtn);

    wrap.appendChild(pad);
    wrap.appendChild(actions);
    return wrap;
  }

  private _onGlobalPointerEnd(e: PointerEvent): void {
    if (this._actionPointers.delete(e.pointerId)) {
      let runHeld = false;
      let jumpHeld = false;
      for (const act of this._actionPointers.values()) {
        if (act === 'run') runHeld = true;
        else if (act === 'jump') jumpHeld = true;
      }
      this._runBtnDown = runHeld;
      this._touchState.run = this._runBtnDown || this._padAutoRun;
      this._touchState.jump = jumpHeld;
      this._touchRunBtn?.classList.toggle('active', this._touchState.run);
      this._touchJumpBtn?.classList.toggle('active', jumpHeld);
    }
    if (this._padPointerId === e.pointerId) {
      this._padPointerId = null;
      this._padAutoRun = false;
      this._touchState.left = false;
      this._touchState.right = false;
      this._touchState.up = false;
      this._touchState.down = false;
      this._touchState.run = this._runBtnDown;
      if (this._touchKnobEl) this._touchKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
      this._touchPadEl?.classList.remove('active', 'running');
      this._touchPadDirs.left?.classList.remove('active');
      this._touchPadDirs.right?.classList.remove('active');
      this._touchPadDirs.up?.classList.remove('active');
      this._touchPadDirs.down?.classList.remove('active');
      this._touchRunBtn?.classList.toggle('active', this._touchState.run);
    }
  }

  setTouchMode(mode: TouchMode): void {
    const next: TouchMode = mode === 'always' || mode === 'off' ? mode : 'auto';
    this._touchMode = next;
    this._touchRoot.classList.toggle('visible', next === 'always');
    this._touchRoot.classList.toggle('force-hidden', next === 'off');
    if (this._controls.touchMode) {
      (this._controls.touchMode as HTMLSelectElement).value = next;
    }
    if (next === 'off') {
      this.clearTouchInput();
    }
  }

  getTouchMode(): TouchMode {
    return this._touchMode;
  }

  /**
   * Safe feature-detected Android/mobile haptic feedback.
   * Automatically suppressed when `reducedShake` or `prefers-reduced-motion` is enabled.
   */
  triggerHaptic(kind: HapticKind = 'light'): void {
    if (this._reducedShake || this._isShotMode) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    let pattern: number | number[] = 8;
    if (kind === 'jump' || kind === 'land') pattern = 12;
    else if (kind === 'medium' || kind === 'wall_jump' || kind === 'water_skim') pattern = [14, 24, 14];
    else if (kind === 'whimsy' || kind === 'secret') pattern = [16, 28, 22];
    else if (kind === 'heavy' || kind === 'hurt') pattern = [28, 30, 18];
    try {
      navigator.vibrate(pattern);
    } catch {}
  }

  getTouchInput(): TouchInputState {
    return this._touchState;
  }

  clearTouchInput(): void {
    this._padPointerId = null;
    this._padAutoRun = false;
    this._runBtnDown = false;
    this._actionPointers.clear();
    this._touchState.left = false;
    this._touchState.right = false;
    this._touchState.up = false;
    this._touchState.down = false;
    this._touchState.jump = false;
    this._touchState.run = false;
    if (this._touchKnobEl) this._touchKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
    this._touchPadEl?.classList.remove('active', 'running');
    this._touchPadDirs.left?.classList.remove('active');
    this._touchPadDirs.right?.classList.remove('active');
    this._touchPadDirs.up?.classList.remove('active');
    this._touchPadDirs.down?.classList.remove('active');
    this._touchRunBtn?.classList.remove('active');
    this._touchJumpBtn?.classList.remove('active');
  }

  private _handleStudioLinkClick(e: MouseEvent): void {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    this._clickSfx();
    if (this._onOpenStudio) {
      e.preventDefault();
      this._onOpenStudio();
    }
  }

  private _isPlayOnlyCustomMode(): boolean {
    return (this._isCustomStage || this._isCustomPack) && !this._canEditCustomInStudio;
  }

  private _getEffectiveStudioHref(): string {
    return this._isPlayOnlyCustomMode() ? './editor/' : this._studioHref;
  }

  private _createStudioLink(label: string, id?: string, compact = false): HTMLAnchorElement {
    const link = document.createElement('a');
    if (id) link.id = id;
    link.className = compact ? 'win-btn secondary drawer-studio-btn' : 'win-btn secondary';
    link.href = this._getEffectiveStudioHref();
    link.appendChild(createSvgIcon('ico-studio', 'hud-svg-ico'));
    const txt = document.createElement('span');
    txt.textContent = label;
    link.appendChild(txt);
    link.addEventListener('click', (e) => this._handleStudioLinkClick(e));
    return link;
  }

  private _createStudioRow(options: {
    id: string;
    caption: string;
    captureCaptionRef?: boolean;
  }): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'drawer-studio-row';

    const meta = document.createElement('div');
    meta.className = 'drawer-studio-meta';

    const badge = document.createElement('span');
    badge.className = `drawer-studio-badge${this._isCustomStage ? '' : ' hidden'}`;
    badge.textContent = 'CUSTOM';
    this._studioBadgeEls.push(badge);

    const cap = document.createElement('span');
    cap.className = 'drawer-studio-caption';
    cap.textContent = options.caption;
    if (options.captureCaptionRef) {
      this._studioPauseCaptionEl = cap;
    }

    meta.appendChild(badge);
    meta.appendChild(cap);

    const link = this._createStudioLink('Open Level Studio', options.id, true);
    this._studioLinkEls.push(link);
    const labelSpan = link.children[link.children.length - 1] as HTMLSpanElement | undefined;
    if (labelSpan) {
      this._studioLinkTextEls.push(labelSpan);
    }

    row.appendChild(meta);
    row.appendChild(link);
    return row;
  }

  private _syncCustomModeChrome(): void {
    const playOnly = this._isPlayOnlyCustomMode();
    const effectiveHref = this._getEffectiveStudioHref();
    const linkLabel = playOnly ? 'Create Your Own' : 'Open Level Studio';

    for (const linkEl of this._studioLinkEls) {
      linkEl.href = effectiveHref;
    }
    for (const textEl of this._studioLinkTextEls) {
      textEl.textContent = linkLabel;
    }
    for (const badgeEl of this._studioBadgeEls) {
      badgeEl.classList.toggle('hidden', !this._isCustomStage && !this._isCustomPack);
      badgeEl.classList.toggle('is-play-only', playOnly);
      badgeEl.classList.toggle('is-sealed', this._isCustomSealed);
      if (this._isCustomPack) {
        badgeEl.textContent = playOnly ? 'PACK · PLAY ONLY' : 'PACK';
      } else {
        badgeEl.textContent = playOnly ? 'PLAY ONLY' : 'CUSTOM';
      }
    }
    if (this._studioPauseCaptionEl) {
      if (playOnly) {
        const attribution = (
          this._customCreatorName ||
          this._customPackInfo?.creatorName ||
          this._customPackInfo?.author ||
          ''
        ).trim();
        this._studioPauseCaptionEl.textContent = attribution
          ? `Shared by ${attribution} · Play Only`
          : 'Creator-Protected · Play Only';
      } else {
        this._studioPauseCaptionEl.textContent = this._customPackInfo
          ? `${this._customPackInfo.name} · Stage ${this._customPackInfo.stageIndex + 1}/${this._customPackInfo.stageCount}`
          : this._isCustomPack
            ? 'Custom Course Pack'
            : this._isCustomStage
              ? 'Custom Studio Stage'
              : 'Level Studio · Sculpt & Share';
      }
    }
    if (this._phasePillBtn) {
      this._phasePillBtn.classList.toggle('is-custom-stage', this._isCustomStage);
      this._phasePillBtn.classList.toggle('is-custom-pack', this._isCustomPack);
      this._phasePillBtn.setAttribute(
        'aria-label',
        this._isCustomPack
          ? 'Custom Course Pack — Open Pack Stages'
          : this._isCustomStage
            ? 'Custom Studio Phase — Open Phase Selector'
            : 'Select World 1 Phase',
      );
      this._phasePillBtn.title = this._isCustomPack
        ? 'Custom Course Pack (Click for Pack Stages & World 1)'
        : this._isCustomStage
          ? 'Custom Studio Phase (Click for World 1 & Studio)'
          : 'World 1: Sunpetal Meadow Phases';
    }
  }

  setCustomStageMode(
    enabled: boolean,
    studioHref?: string,
    creatorInfo?: CustomStageCreatorInfo,
  ): void {
    this._isCustomStage = Boolean(enabled);
    if (!this._isCustomStage) {
      this._canEditCustomInStudio = true;
      this._isCustomSealed = false;
      this._customCreatorName = '';
      this._studioHref = './editor/';
    } else {
      this._canEditCustomInStudio = creatorInfo?.canEditInStudio ?? true;
      this._isCustomSealed = Boolean(creatorInfo?.isSealed);
      this._customCreatorName = (creatorInfo?.creatorName || '').trim();
      if (!this._canEditCustomInStudio) {
        this._studioHref = './editor/';
      } else if (typeof studioHref === 'string' && studioHref.trim()) {
        this._studioHref = studioHref.trim();
      } else {
        this._studioHref = './editor/';
      }
    }
    this._syncCustomModeChrome();
    if (this._lastPhaseMeta) {
      this.setPhaseMeta(this._lastPhaseMeta);
    }
  }

  setCustomPackMode(info: CustomPackHudInfo | null): void {
    this._customPackInfo = info;
    this._isCustomPack = Boolean(info);
    if (info) {
      if (typeof info.canEditInStudio === 'boolean') {
        this._canEditCustomInStudio = info.canEditInStudio;
        if (!info.canEditInStudio) {
          this._studioHref = './editor/';
        }
      }
      if (typeof info.isSealed === 'boolean') {
        this._isCustomSealed = info.isSealed;
      }
      const cName = (info.creatorName || info.author || '').trim();
      if (cName || typeof info.creatorName === 'string') {
        this._customCreatorName = cName;
      }
    } else if (!this._isCustomStage) {
      this._canEditCustomInStudio = true;
      this._isCustomSealed = false;
      this._customCreatorName = '';
      this._studioHref = './editor/';
    }
    const phasesTabBtn = this._tabBtns.phases;
    if (phasesTabBtn) {
      phasesTabBtn.textContent = info ? 'Pack' : 'World 1';
    }
    if (this._phaseWorldBannerEl) {
      this._phaseWorldBannerEl.classList.toggle('is-pack', Boolean(info));
    }
    if (this._phaseWorldTitleEl) {
      this._phaseWorldTitleEl.textContent = info
        ? `PACK · ${info.name.toUpperCase()}`
        : 'WORLD 1 · SUNPETAL MEADOW';
    }
    if (this._phaseWorldSubEl) {
      if (info) {
        const authorStr = (info.creatorName || info.author || '').trim();
        const playOnlySuffix = info.canEditInStudio === false ? ' · Play Only' : '';
        this._phaseWorldSubEl.textContent =
          `Stage ${info.stageIndex + 1} of ${info.stageCount}${authorStr ? ` · by ${authorStr}` : ''}${playOnlySuffix}`;
      } else {
        this._phaseWorldSubEl.textContent = '5 Escalating Phases (Same Biome)';
      }
    }
    if (this._exitPackBtn) {
      this._exitPackBtn.classList.toggle('hidden', !info);
    }
    this._syncCustomModeChrome();
    if (this._lastPhaseMeta) {
      this.setPhaseMeta(this._lastPhaseMeta);
    }
  }

  setPhaseMeta(meta: { phaseCode: string; name: string; difficulty: 1 | 2 | 3 | 4 | 5; worldName?: string }): void {
    this._lastPhaseMeta = meta;
    if (this._phasePillCodeEl) this._phasePillCodeEl.textContent = meta.phaseCode;
    if (this._phasePillNameEl) this._phasePillNameEl.textContent = meta.name;
    if (this._welcomeTitleEl) this._welcomeTitleEl.textContent = `${meta.phaseCode} · ${meta.name}`;
    if (this._welcomeSubEl) {
      this._welcomeSubEl.textContent = `${meta.worldName || 'World 1: Sunpetal Meadow'} · Difficulty ${meta.difficulty}/5`;
    }
    if (this._drawerTitleEl) {
      if (this._isCustomStage) {
        const studioPrefix = meta.worldName || 'Custom Studio';
        this._drawerTitleEl.textContent = `${studioPrefix} · ${meta.name}`;
      } else {
        const worldPrefix = meta.worldName ? meta.worldName.split(':')[0].trim() : 'World 1';
        this._drawerTitleEl.textContent = `${worldPrefix} · ${meta.phaseCode} ${meta.name}`;
      }
    }
  }

  setWorldPhases(phases: WorldPhaseCardInfo[]): void {
    if (!this._phasesListEl) return;
    this._phasesListEl.innerHTML = '';
    for (const p of phases) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `phase-card${p.active ? ' active' : ''}${p.record?.cleared ? ' cleared' : ''}`;
      card.dataset.stageId = p.id;
      card.dataset.phaseCode = p.phaseCode;

      const topRow = document.createElement('div');
      topRow.className = 'phase-card-top';

      const moodId: LightingPreset = p.defaultLighting || 'sunny';
      const moodSwatch = document.createElement('span');
      moodSwatch.className = `phase-mood-swatch mood-swatch--${moodId}`;
      const moodInfo = LIGHTING_MOOD_DEFS.find((m) => m.id === moodId);
      moodSwatch.title = moodInfo ? `${moodInfo.label} lighting` : moodId;
      moodSwatch.setAttribute('aria-hidden', 'true');

      const codeEl = document.createElement('span');
      codeEl.className = 'phase-card-code';
      codeEl.textContent = p.phaseCode;

      const nameEl = document.createElement('span');
      nameEl.className = 'phase-card-name';
      nameEl.textContent = p.name;

      const starsEl = document.createElement('span');
      starsEl.className = 'phase-stars';
      starsEl.setAttribute('aria-label', `Difficulty ${p.difficulty} of 5`);
      for (let s = 0; s < 5; s++) {
        starsEl.appendChild(
          createSvgIcon(
            s < p.difficulty ? 'ico-star' : 'ico-star-empty',
            `hud-svg-ico phase-star-ico${s < p.difficulty ? ' filled' : ' empty'}`
          )
        );
      }

      topRow.appendChild(moodSwatch);
      topRow.appendChild(codeEl);
      topRow.appendChild(nameEl);
      topRow.appendChild(starsEl);

      // Middle collectible & mastery progress row (Whimsy Coins 0/3, Seed, Mastery/Rank)
      const collectRow = document.createElement('div');
      collectRow.className = 'phase-card-collect';

      const wcTotal = Math.max(0, Math.min(3, p.wonderCoinsTotal ?? 3));
      const wcEarned = Math.max(0, Math.min(wcTotal, p.record?.wonderCoins ?? 0));
      if (wcTotal > 0) {
        const wcGroup = document.createElement('span');
        wcGroup.className = 'phase-collect-group';
        wcGroup.setAttribute('aria-label', `Whimsy Coins ${wcEarned} of ${wcTotal}`);
        for (let wi = 0; wi < wcTotal; wi++) {
          const pip = document.createElement('span');
          pip.className = `phase-wcoin${wi < wcEarned ? ' earned' : ''}`;
          pip.appendChild(createSvgIcon('ico-whimsy-coin', 'hud-svg-ico'));
          wcGroup.appendChild(pip);
        }
        const wcLbl = document.createElement('span');
        wcLbl.className = 'phase-collect-count';
        wcLbl.textContent = `${wcEarned}/${wcTotal}`;
        wcGroup.appendChild(wcLbl);
        collectRow.appendChild(wcGroup);
      }

      if (p.hasWonderSeedGoal !== false) {
        const seedBadge = document.createElement('span');
        seedBadge.className = `phase-wseed${p.record?.hasWonderSeed ? ' earned' : ''}`;
        seedBadge.appendChild(createSvgIcon('ico-seed', 'hud-svg-ico'));
        const sTxt = document.createElement('span');
        sTxt.textContent = 'Seed';
        seedBadge.appendChild(sTxt);
        collectRow.appendChild(seedBadge);
      }

      const masteryCount =
        (p.record?.allCoins ? 1 : 0) + (p.record?.noDamage ? 1 : 0) + (p.record?.underPar ? 1 : 0);
      if (p.record?.bestRank) {
        const rBadge = document.createElement('span');
        rBadge.className = `phase-rank-badge rank-${p.record.bestRank.toLowerCase()}`;
        if (p.record.bestRank === 'S') {
          rBadge.appendChild(createSvgIcon('ico-crown', 'hud-svg-ico'));
        }
        const rTxt = document.createElement('span');
        rTxt.textContent = `RANK ${p.record.bestRank}`;
        rBadge.appendChild(rTxt);
        collectRow.appendChild(rBadge);
      } else if (masteryCount > 0) {
        const mBadge = document.createElement('span');
        mBadge.className = 'phase-mastery-pill';
        mBadge.appendChild(createSvgIcon('ico-star', 'hud-svg-ico'));
        const mTxt = document.createElement('span');
        mTxt.textContent = `${masteryCount}/3`;
        mBadge.appendChild(mTxt);
        collectRow.appendChild(mBadge);
      }

      const botRow = document.createElement('div');
      botRow.className = 'phase-card-bot';

      const metaEl = document.createElement('span');
      metaEl.className = 'phase-card-meta';
      const pbTxt =
        p.record && Number.isFinite(p.record.bestTime)
          ? `PB ${Number(p.record.bestTime).toFixed(1)}s`
          : 'Unplayed';
      metaEl.textContent = `${p.screenCount} Screens · Par ${p.parTime}s · ${moodInfo?.shortLabel ?? 'Sunny'} · ${pbTxt}`;

      const statusEl = document.createElement('span');
      statusEl.className = 'phase-card-status';
      if (p.active) {
        statusEl.textContent = 'PLAYING';
      } else if (p.record?.cleared) {
        statusEl.appendChild(createSvgIcon('ico-check', 'hud-svg-ico'));
        const stTxt = document.createElement('span');
        stTxt.textContent = 'CLEARED';
        statusEl.appendChild(stTxt);
      } else {
        const stTxt = document.createElement('span');
        stTxt.textContent = 'PLAY';
        statusEl.appendChild(stTxt);
        statusEl.appendChild(createSvgIcon('ico-arrow-right', 'hud-svg-ico'));
      }

      botRow.appendChild(metaEl);
      botRow.appendChild(statusEl);

      card.appendChild(topRow);
      if (collectRow.childElementCount > 0) {
        card.appendChild(collectRow);
      }
      card.appendChild(botRow);
      card.addEventListener('click', () => {
        this._clickSfx();
        this._onTogglePause?.(false);
        this._onSelectStage?.(p.selectKey ?? p.id);
      });
      this._phasesListEl.appendChild(card);
    }
  }

  private _buildControlsPanel(): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'drawer-panel hidden';
    this._bindKeyBtns = {};
    this._bindPadBtns = {};

    const padBanner = document.createElement('div');
    padBanner.className = 'controls-pad-banner';
    padBanner.setAttribute('data-testid', 'controls-pad-status');
    const padDot = document.createElement('span');
    padDot.className = 'controls-pad-dot';
    padDot.setAttribute('aria-hidden', 'true');
    const padTxt = document.createElement('span');
    padTxt.className = 'controls-pad-text';
    padTxt.textContent = 'No controller connected - press any button';
    padBanner.appendChild(padDot);
    padBanner.appendChild(padTxt);
    this._controlsPadBannerEl = padBanner;
    this._controlsPadTextEl = padTxt;
    panel.appendChild(padBanner);

    const statusMsg = document.createElement('div');
    statusMsg.className = 'controls-status-msg';
    statusMsg.setAttribute('data-testid', 'controls-status-msg');
    statusMsg.setAttribute('role', 'status');
    statusMsg.setAttribute('aria-live', 'polite');
    statusMsg.textContent = 'Arrow keys & Right Shift always stay active in game.';
    this._controlsStatusEl = statusMsg;
    panel.appendChild(statusMsg);

    const grid = document.createElement('div');
    grid.className = 'controls-grid';

    const head = document.createElement('div');
    head.className = 'controls-grid-head';
    for (const hTxt of ['Action', 'Keyboard', 'Controller']) {
      const hCell = document.createElement('span');
      hCell.textContent = hTxt;
      head.appendChild(hCell);
    }
    grid.appendChild(head);

    for (const action of INPUT_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'controls-grid-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'controls-action-name';
      nameEl.textContent = INPUT_ACTION_LABELS[action];

      const keyBtn = document.createElement('button');
      keyBtn.type = 'button';
      keyBtn.className = 'control-bind-btn';
      keyBtn.setAttribute('data-testid', `bind-key-${action}`);
      keyBtn.setAttribute('aria-label', `Remap ${INPUT_ACTION_LABELS[action]} keyboard key`);
      keyBtn.textContent = formatKeyCodeLabel(this._bindings.keys[action]);
      keyBtn.addEventListener('click', () => {
        this._clickSfx();
        if (this._captureTarget?.kind === 'key' && this._captureTarget.action === action) {
          this.cancelBindingCapture();
          return;
        }
        this._startKeyCapture(action);
      });
      this._bindKeyBtns[action] = keyBtn;

      const padBtn = document.createElement('button');
      padBtn.type = 'button';
      padBtn.className = 'control-bind-btn control-bind-btn--pad';
      padBtn.setAttribute('data-testid', `bind-pad-${action}`);
      padBtn.setAttribute('aria-label', `Remap ${INPUT_ACTION_LABELS[action]} controller button`);
      padBtn.textContent = formatPadButtonLabel(this._bindings.buttons[action]);
      padBtn.addEventListener('click', () => {
        this._clickSfx();
        if (this._captureTarget?.kind === 'pad' && this._captureTarget.action === action) {
          this.cancelBindingCapture();
          return;
        }
        this._startPadCapture(action);
      });
      this._bindPadBtns[action] = padBtn;

      row.appendChild(nameEl);
      row.appendChild(keyBtn);
      row.appendChild(padBtn);
      grid.appendChild(row);
    }
    panel.appendChild(grid);

    const dzRow = document.createElement('label');
    dzRow.className = 'setting-row';
    const dzLbl = document.createElement('span');
    dzLbl.className = 'setting-label';
    dzLbl.textContent = 'Stick Dead Zone';
    const dzWrap = document.createElement('span');
    dzWrap.className = 'setting-slider-wrap';
    const dzPct = Math.round(this._bindings.deadZone * 100);
    const dzInput = document.createElement('input');
    dzInput.type = 'range';
    dzInput.min = '5';
    dzInput.max = '85';
    dzInput.step = '1';
    dzInput.value = String(dzPct);
    dzInput.className = 'setting-slider';
    dzInput.setAttribute('data-testid', 'controls-deadzone-slider');
    dzInput.setAttribute('aria-label', 'Stick Dead Zone');
    const dzValEl = document.createElement('span');
    dzValEl.className = 'setting-slider-val';
    dzValEl.textContent = `${dzPct}%`;

    const applyDeadzone = () => {
      const pct = Math.max(5, Math.min(85, Math.round(Number(dzInput.value) || 24)));
      dzValEl.textContent = `${pct}%`;
      this._bindings.deadZone = pct / 100;
      this._onBindingsChange?.(cloneControlBindings(this._bindings));
    };
    dzInput.addEventListener('input', applyDeadzone);
    dzInput.addEventListener('change', applyDeadzone);

    dzWrap.appendChild(dzInput);
    dzWrap.appendChild(dzValEl);
    dzRow.appendChild(dzLbl);
    dzRow.appendChild(dzWrap);
    panel.appendChild(dzRow);
    this._controlsDeadzoneSlider = dzInput;
    this._controlsDeadzoneValEl = dzValEl;

    const footerRow = document.createElement('div');
    footerRow.className = 'controls-actions-row';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'win-btn secondary';
    resetBtn.setAttribute('data-testid', 'controls-reset-btn');
    resetBtn.textContent = 'Restore Defaults';
    resetBtn.addEventListener('click', () => {
      this._clickSfx();
      this.cancelBindingCapture(true);
      this._bindings = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
      this.syncControlsUi(this._bindings);
      this._setControlsStatus('Default controls restored.', 'ok');
      if (this._onResetBindings) {
        this._onResetBindings();
      } else {
        this._onBindingsChange?.(cloneControlBindings(this._bindings));
      }
    });
    footerRow.appendChild(resetBtn);
    panel.appendChild(footerRow);

    return panel;
  }

  private _setControlsStatus(msg: string, tone: 'default' | 'capturing' | 'error' | 'ok' = 'default'): void {
    const el = this._controlsStatusEl;
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-capturing', tone === 'capturing');
    el.classList.toggle('is-error', tone === 'error');
    el.classList.toggle('is-ok', tone === 'ok');
  }

  isCapturingBinding(): boolean {
    return this._captureTarget !== null;
  }

  cancelBindingCapture(preserveStatus = false): void {
    this._captureTarget = null;
    if (this._captureKeyListener && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._captureKeyListener, true);
    }
    this._captureKeyListener = null;
    if (this._padCaptureRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._padCaptureRaf);
    }
    this._padCaptureRaf = 0;
    for (const action of INPUT_ACTIONS) {
      this._bindKeyBtns[action]?.classList.remove('capturing');
      this._bindPadBtns[action]?.classList.remove('capturing');
    }
    if (!preserveStatus) {
      this._setControlsStatus('Arrow keys & Right Shift always stay active in game.', 'default');
    }
  }

  private _startKeyCapture(action: InputAction): void {
    this.cancelBindingCapture(true);
    this._captureTarget = { kind: 'key', action };
    this._bindKeyBtns[action]?.classList.add('capturing');
    this._setControlsStatus(`Press a new key for ${INPUT_ACTION_LABELS[action]} - Esc cancels.`, 'capturing');

    const onCaptureKey = (e: KeyboardEvent) => {
      if (!this._captureTarget || this._captureTarget.kind !== 'key') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape' || e.key === 'Escape') {
        this.cancelBindingCapture();
        return;
      }
      const candidate = cloneControlBindings(this._bindings);
      candidate.keys[action] = e.code;
      const res = validateControlBindings(candidate);
      if (!res.ok) {
        const msg = 'message' in res ? res.message : 'Invalid key binding.';
        this._setControlsStatus(msg, 'error');
        return;
      }
      this._bindings = candidate;
      this.cancelBindingCapture(true);
      this.syncControlsUi(this._bindings);
      this._setControlsStatus(
        `${INPUT_ACTION_LABELS[action]} key set to ${formatKeyCodeLabel(e.code)}.`,
        'ok',
      );
      this._onBindingsChange?.(cloneControlBindings(this._bindings));
    };

    this._captureKeyListener = onCaptureKey;
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onCaptureKey, true);
    }
  }

  private _startPadCapture(action: InputAction): void {
    this.cancelBindingCapture(true);
    this._captureTarget = { kind: 'pad', action };
    this._bindPadBtns[action]?.classList.add('capturing');
    this._setControlsStatus(
      `Press a controller button for ${INPUT_ACTION_LABELS[action]} - Esc cancels.`,
      'capturing',
    );
    this._onBeginPadCapture?.();

    const onEsc = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancelBindingCapture();
      }
    };
    this._captureKeyListener = onEsc;
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onEsc, true);
    }

    const tickPad = () => {
      if (!this._captureTarget || this._captureTarget.kind !== 'pad') return;
      const btn = this._onPollPadCapture?.();
      if (typeof btn === 'number') {
        const candidate = cloneControlBindings(this._bindings);
        candidate.buttons[action] = btn;
        const res = validateControlBindings(candidate);
        if (!res.ok) {
          const msg = 'message' in res ? res.message : 'Invalid controller button.';
          this._setControlsStatus(msg, 'error');
        } else {
          this._bindings = candidate;
          this.cancelBindingCapture(true);
          this.syncControlsUi(this._bindings);
          this._setControlsStatus(
            `${INPUT_ACTION_LABELS[action]} controller set to ${formatPadButtonLabel(btn)}.`,
            'ok',
          );
          this._onBindingsChange?.(cloneControlBindings(this._bindings));
          return;
        }
      }
      if (typeof requestAnimationFrame === 'function') {
        this._padCaptureRaf = requestAnimationFrame(tickPad);
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      this._padCaptureRaf = requestAnimationFrame(tickPad);
    }
  }

  private _updateControlsHint(): void {
    const hint = this._hintEl;
    if (!hint) return;
    hint.innerHTML = '';

    const k = this._bindings.keys;
    const appendKbd = (txt: string) => {
      const el = document.createElement('kbd');
      el.textContent = txt;
      hint.appendChild(el);
    };
    const appendTxt = (txt: string) => {
      const sp = document.createElement('span');
      sp.textContent = txt;
      hint.appendChild(sp);
    };

    const isDefaultDirs =
      k.left === DEFAULT_CONTROL_BINDINGS.keys.left &&
      k.right === DEFAULT_CONTROL_BINDINGS.keys.right &&
      k.up === DEFAULT_CONTROL_BINDINGS.keys.up &&
      k.down === DEFAULT_CONTROL_BINDINGS.keys.down;

    appendKbd('Arrows');
    appendTxt('/');
    if (isDefaultDirs) {
      appendKbd('WASD');
    } else {
      appendKbd(
        `${formatKeyCodeLabel(k.left)}/${formatKeyCodeLabel(k.up)}/${formatKeyCodeLabel(k.down)}/${formatKeyCodeLabel(k.right)}`,
      );
    }
    appendTxt(' Move · ');
    appendKbd(formatKeyCodeLabel(k.jump));
    appendTxt(' Jump (Hold on Springs) · ');
    appendKbd(formatKeyCodeLabel(k.run));
    appendTxt(' Run · ');

    const downKbd = document.createElement('kbd');
    downKbd.className = 'kbd-ico';
    downKbd.setAttribute('aria-label', 'Down');
    downKbd.appendChild(createSvgIcon('ico-arrow-down', 'hud-svg-ico'));
    hint.appendChild(downKbd);
    appendTxt(' Roll / Fast-Fall / Pound · ');
    appendKbd('Esc');
    appendTxt(' Menu · ');
    appendKbd('R');
    appendTxt(' Restart · ');
    appendKbd('M');
    appendTxt(' Mute');

    if (this._moveChipJumpKbdEl) {
      this._moveChipJumpKbdEl.textContent = formatKeyCodeLabel(k.jump);
    }
    if (this._moveChipSprintKbdEl) {
      this._moveChipSprintKbdEl.textContent = formatKeyCodeLabel(k.run);
    }
    if (this._moveChipRollKbdEl) {
      this._moveChipRollKbdEl.textContent = formatKeyCodeLabel(k.run);
    }
  }

  syncControlsUi(bindings: ControlBindings): void {
    this._bindings = normalizeControlBindings(bindings);
    for (const action of INPUT_ACTIONS) {
      const kBtn = this._bindKeyBtns[action];
      if (kBtn) {
        kBtn.textContent = formatKeyCodeLabel(this._bindings.keys[action]);
      }
      const pBtn = this._bindPadBtns[action];
      if (pBtn) {
        pBtn.textContent = formatPadButtonLabel(this._bindings.buttons[action]);
      }
    }
    const dzPct = Math.round(this._bindings.deadZone * 100);
    if (this._controlsDeadzoneSlider) {
      this._controlsDeadzoneSlider.value = String(dzPct);
    }
    if (this._controlsDeadzoneValEl) {
      this._controlsDeadzoneValEl.textContent = `${dzPct}%`;
    }
    this._updateControlsHint();
  }

  setConnectedControllerName(name: string | null): void {
    const clean = typeof name === 'string' && name.trim() ? name.trim() : null;
    if (this._controlsPadBannerEl) {
      this._controlsPadBannerEl.classList.toggle('connected', Boolean(clean));
    }
    if (this._controlsPadTextEl) {
      this._controlsPadTextEl.textContent = clean
        ? `Controller: ${clean}`
        : 'No controller connected - press any button';
    }
  }

  private _setDrawerTab(tabId: DrawerTabId): void {
    this.cancelBindingCapture();
    for (const [id, btn] of Object.entries(this._tabBtns)) {
      btn.classList.toggle('active', id === tabId);
    }
    for (const [id, panel] of Object.entries(this._tabPanels)) {
      panel.classList.toggle('hidden', id !== tabId);
    }
  }

  openDrawer(tabId: DrawerTabId = 'pause'): void {
    this._captureFocusBeforeDialog(this._drawerBackdrop);
    this._drawerOpen = true;
    const nextTab: DrawerTabId =
      tabId === 'controls'
        ? 'controls'
        : tabId === 'settings'
          ? 'settings'
          : tabId === 'phases'
            ? 'phases'
            : 'pause';
    this._setDrawerTab(nextTab);
    this._drawerBackdrop.classList.remove('hidden');
    if (nextTab === 'pause') {
      this._resumeBtn?.focus?.({ preventScroll: true });
    } else {
      this._tabBtns[nextTab]?.focus?.({ preventScroll: true });
    }
  }

  closeDrawer(): void {
    this.cancelBindingCapture();
    const wasOpen = this._drawerOpen;
    this._drawerOpen = false;
    this._drawerBackdrop.classList.add('hidden');
    if (wasOpen && this._modalEl.classList.contains('hidden')) {
      this._restoreFocusAfterDialog();
    }
  }

  isDrawerOpen(): boolean {
    return this._drawerOpen;
  }

  private _syncMoodPills(activeMood: LightingSelection): void {
    for (const [id, btn] of Object.entries(this._moodPillBtns)) {
      if (!btn) continue;
      const on = id === activeMood;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    }
  }

  setPhaseTransition(active: boolean): void {
    if (!this._phaseWipeEl) return;
    this._phaseWipeEl.classList.toggle('active', Boolean(active));
  }

  syncSettingsUi(
    settings?: Partial<GameSettings> & { touchMode?: TouchMode },
    volumes?: { master?: number; music?: number; sfx?: number; ambience?: number }
  ): void {
    if (settings) {
      if (this._controls.quality && settings.quality) {
        (this._controls.quality as HTMLSelectElement).value = settings.quality as QualityTier;
      }
      if (
        this._controls.lightingPreset &&
        (settings.lightingPreset || typeof settings.lightingOverride === 'boolean')
      ) {
        const uiMood: LightingSelection =
          settings.lightingOverride && settings.lightingPreset
            ? (settings.lightingPreset as LightingPreset)
            : 'auto';
        (this._controls.lightingPreset as HTMLSelectElement).value = uiMood;
        this._syncMoodPills(uiMood);
      }
      if (settings.touchMode) {
        this.setTouchMode(settings.touchMode);
      }
      if (typeof settings.reducedShake === 'boolean') {
        this._reducedShake = settings.reducedShake;
      }
      const boolKeys: Array<'gtao' | 'dof' | 'bloom' | 'timer' | 'reducedShake'> = [
        'gtao',
        'dof',
        'bloom',
        'timer',
        'reducedShake',
      ];
      for (const k of boolKeys) {
        if (this._controls[k] && typeof settings[k] === 'boolean') {
          (this._controls[k] as HTMLInputElement).checked = Boolean(settings[k]);
        }
      }
    }
    if (volumes) {
      for (const k of ['master', 'music', 'sfx', 'ambience'] as const) {
        if (this._controls[`vol_${k}`] && typeof volumes[k] === 'number') {
          const pct = Math.round((volumes[k] ?? 0) * 100);
          (this._controls[`vol_${k}`] as HTMLInputElement).value = String(pct);
          const valEl = this._sliderValueEls[`vol_${k}`];
          if (valEl) valEl.textContent = `${pct}%`;
        }
      }
    }
  }

  updatePersonalBest(rec?: StageRecord | null, parTime = 28): void {
    if (!this._pbSummaryEl) return;
    if (rec && Number.isFinite(rec.bestTime)) {
      const stars = (rec.allCoins ? 1 : 0) + (rec.noDamage ? 1 : 0) + (rec.underPar ? 1 : 0);
      const nextKey = `${stars}|${rec.bestTime.toFixed(1)}|${rec.bestScore || 0}`;
      if (nextKey !== this._lastPbText) {
        this._lastPbText = nextKey;
        this._pbSummaryEl.innerHTML = '';
        const starsWrap = document.createElement('span');
        starsWrap.className = 'pb-stars-inline';
        starsWrap.setAttribute('aria-label', `${stars} of 3 mastery stars`);
        for (let i = 0; i < 3; i++) {
          starsWrap.appendChild(
            createSvgIcon(
              i < stars ? 'ico-star' : 'ico-star-empty',
              `hud-svg-ico pb-star-ico${i < stars ? ' filled' : ''}`
            )
          );
        }
        const txt = document.createElement('span');
        txt.textContent = ` · PB ${rec.bestTime.toFixed(1)}s · Best ${rec.bestScore || 0}`;
        this._pbSummaryEl.appendChild(starsWrap);
        this._pbSummaryEl.appendChild(txt);
      }
    } else {
      const nextText = `Par ${parTime}s · Unplayed`;
      if (nextText !== this._lastPbText) {
        this._lastPbText = nextText;
        this._pbSummaryEl.textContent = nextText;
      }
    }
  }

  setTimerVisible(visible: boolean): void {
    const next = Boolean(visible);
    const desiredDisplay = next && !this._isShotMode ? '' : 'none';
    this._timerVisible = next;
    if (this._timerEl.style.display !== desiredDisplay) {
      this._timerEl.style.display = desiredDisplay;
    }
  }

  updateTimer(sec: number): void {
    if (!this._timerVisible) return;
    const mins = Math.floor(sec / 60);
    const rem = (sec % 60).toFixed(1).padStart(4, '0');
    const nextText = mins > 0 ? `${mins}:${rem}` : `${rem}s`;
    if (nextText !== this._lastTimerText) {
      this._lastTimerText = nextText;
      this._timerEl.textContent = nextText;
    }
  }

  setHudVisible(visible: boolean): void {
    const next = Boolean(visible);
    if (this._hudVisible === next) return;
    this._hudVisible = next;
    const display = next ? '' : 'none';
    this._topBar.style.display = display;
    this._wonderStrip.style.display = display;
    this._hintEl.style.display = display;
    if (!next) {
      this._welcomeEl.classList.add('hidden');
      this._toastEl.classList.remove('visible');
    }
  }

  setCheckpointActive(active: boolean): void {
    const next = Boolean(active);
    if (this._checkpointActive === next) return;
    this._checkpointActive = next;
    this._checkpointBadge.classList.toggle('hidden', !next);
    if (next) {
      this._triggerAnim(this._checkpointBadge, 'bloom-in');
    } else {
      this._checkpointBadge.classList.remove('bloom-in');
    }
    if (this._lastProgressCp !== next) {
      this._lastProgressCp = next;
      this._progressCpEl.classList.toggle('reached', next);
    }
    if (!next) {
      for (let i = 0; i < this._extraProgressCpEls.length; i++) {
        this._extraProgressCpEls[i].el.classList.remove('reached');
      }
    }
  }

  configureCourseMarkers(cfg: {
    checkpoints: number[];
    wonderFlower?: number | null;
    goal?: number | null;
  }): void {
    for (let i = 0; i < this._extraProgressCpEls.length; i++) {
      this._extraProgressCpEls[i].el.remove();
    }
    this._extraProgressCpEls = [];

    const cps = (cfg.checkpoints || []).map((v) => Math.max(0.03, Math.min(0.95, v)));
    if (cps.length === 0) {
      this._progressCpEl.style.display = 'none';
    } else {
      this._progressCpEl.style.display = '';
      this._progressCpEl.style.left = `${(cps[0] * 100).toFixed(1)}%`;
      for (let i = 1; i < cps.length; i++) {
        const mark = document.createElement('span');
        mark.className = 'hud-progress-mark hud-progress-mark--cp';
        mark.style.left = `${(cps[i] * 100).toFixed(1)}%`;
        mark.appendChild(createSvgIcon('ico-flag', 'hud-svg-ico'));
        mark.setAttribute('aria-hidden', 'true');
        this._progressTrackEl.insertBefore(mark, this._progressPipEl);
        this._extraProgressCpEls.push({ el: mark, normX: cps[i] });
      }
    }

    if (typeof cfg.wonderFlower === 'number' && Number.isFinite(cfg.wonderFlower)) {
      this._progressWhimsyEl.style.display = '';
      this._progressWhimsyEl.style.left = `${(Math.max(0.04, Math.min(0.95, cfg.wonderFlower)) * 100).toFixed(1)}%`;
    } else {
      this._progressWhimsyEl.style.display = 'none';
    }

    const goalPos =
      typeof cfg.goal === 'number' && Number.isFinite(cfg.goal)
        ? Math.max(0.08, Math.min(0.98, cfg.goal))
        : 0.96;
    this._progressGoalEl.style.left = `${(goalPos * 100).toFixed(1)}%`;
  }

  /**
   * Diff-guarded Sunpetal Meadow mini course progress ribbon update (skips DOM writes
   * whenever `|delta| < 0.004` and milestone flags are unchanged -> 0 per-frame DOM thrash).
   */
  updateProgress(normX: number, flags?: HudProgressFlags): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(normX) ? normX : 0));
    if (this._lastProgressX < 0 || Math.abs(clamped - this._lastProgressX) >= 0.004) {
      this._lastProgressX = clamped;
      const pct = `${(clamped * 100).toFixed(1)}%`;
      this._progressFillEl.style.width = pct;
      this._progressPipEl.style.left = pct;
      for (let i = 0; i < this._extraProgressCpEls.length; i++) {
        const cp = this._extraProgressCpEls[i];
        if (clamped >= cp.normX) cp.el.classList.add('reached');
      }
    }
    if (flags) {
      if (typeof flags.checkpoint === 'boolean' && flags.checkpoint !== this._lastProgressCp) {
        this._lastProgressCp = flags.checkpoint;
        this._progressCpEl.classList.toggle('reached', flags.checkpoint);
      }
      if (typeof flags.whimsy === 'boolean' && flags.whimsy !== this._lastProgressWhimsy) {
        this._lastProgressWhimsy = flags.whimsy;
        this._progressWhimsyEl.classList.toggle('reached', flags.whimsy);
      }
      if (typeof flags.goal === 'boolean' && flags.goal !== this._lastProgressGoal) {
        this._lastProgressGoal = flags.goal;
        this._progressGoalEl.classList.toggle('reached', flags.goal);
      }
    }
  }

  setWonderProgress(
    wonderCoinsCollected: number,
    wonderCoinsTotal: number,
    hasWonderSeed: boolean,
    wonderActive: boolean
  ): void {
    const total = Math.max(0, Math.min(3, Math.round(wonderCoinsTotal || 0)));
    const collected = Math.max(0, Math.min(total, Math.round(wonderCoinsCollected || 0)));
    const nextSeed = Boolean(hasWonderSeed);
    const nextActive = Boolean(wonderActive);

    // Diff-guard: skip all DOM reads/writes when Whimsy progress state is unchanged
    if (
      this._wonderInitialized &&
      collected === this._wonderCoinsCollected &&
      total === this._wonderCoinsTotal &&
      nextSeed === this._hasWonderSeed &&
      nextActive === this._wonderActive
    ) {
      return;
    }

    const prevCoins = this._wonderCoinsCollected;
    const prevSeed = this._hasWonderSeed;
    const prevActive = this._wonderActive;
    const wasInit = this._wonderInitialized;
    this._wonderInitialized = true;

    this._wonderCoinsTotal = total;
    this._wonderCoinsCollected = collected;
    this._hasWonderSeed = nextSeed;
    this._wonderActive = nextActive;

    let anyCoinEarned = false;
    for (let i = 0; i < this._wonderCoinSlots.length; i++) {
      const slot = this._wonderCoinSlots[i];
      const nextDisp = i < total ? '' : 'none';
      if (slot.style.display !== nextDisp) slot.style.display = nextDisp;
      const earned = i < collected;
      slot.classList.toggle('earned', earned);
      if (wasInit && earned && i >= prevCoins) {
        anyCoinEarned = true;
        this._triggerAnim(slot, 'bloom-pop');
      }
    }

    this._wonderPill.classList.toggle('all-whimsy-coins', total > 0 && collected >= total);
    this._wonderSeedSlot.classList.toggle('earned', this._hasWonderSeed);
    if (wasInit && this._hasWonderSeed && !prevSeed) {
      this._triggerAnim(this._wonderSeedSlot, 'bloom-pop');
      this._triggerAnim(this._wonderPill, 'pop');
    } else if (anyCoinEarned) {
      this._triggerAnim(this._wonderPill, 'pop');
    }

    this._wonderActiveBadge.classList.toggle('hidden', !this._wonderActive);
    this._wonderStrip.classList.toggle('wonder-live', this._wonderActive);
    this._topBar.classList.toggle('whimsy-live', this._wonderActive);
    if (wasInit && this._wonderActive && !prevActive) {
      this._triggerAnim(this._wonderActiveBadge, 'bloom-in');
      this._triggerAnim(this._wonderPill, 'pop');
    }
  }

  setControlsHintVisible(visible: boolean): void {
    const next = Boolean(visible);
    if (this._hintFadeTimer) {
      clearTimeout(this._hintFadeTimer);
      this._hintFadeTimer = null;
    }
    if (this._controlsHintVisible === next) return;
    this._controlsHintVisible = next;
    this._hintEl.classList.toggle('hidden', !next);
  }

  markPlayerMoved(): void {
    if (this._isShotMode || this._hintFadeScheduled) return;
    this._hintFadeScheduled = true;
    // Smoothly auto-fade bottom controls hint 4.5s after first movement/jump so players can read moves while keeping the diorama clean
    this._hintFadeTimer = setTimeout(() => {
      this._controlsHintVisible = false;
      this._hintEl.classList.add('hidden');
      this._hintFadeTimer = null;
    }, 4500);
  }

  dismissWelcome(): void {
    this.markPlayerMoved();
    if (this._welcomeDismissed) return;
    this._welcomeDismissed = true;
    this._welcomeEl.classList.add('hidden');
  }

  private _triggerAnim(el: HTMLElement | null | undefined, cls: string): void {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  private _bumpEl(el: HTMLElement | null | undefined): void {
    this._triggerAnim(el, 'bump');
  }

  private _cancelScoreRoll(): void {
    if (this._scoreRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._scoreRafId);
    }
    this._scoreRafId = null;
    this._scoreVal.classList.remove('rolling');
  }

  private _startScoreRoll(): void {
    if (this._scoreRafId !== null || typeof requestAnimationFrame !== 'function') return;
    this._scoreVal.classList.add('rolling');
    const step = () => {
      const remaining = this._score - this._displayedScore;
      if (remaining <= 0) {
        this._displayedScore = this._score;
        this._scoreVal.textContent = String(this._displayedScore);
        this._scoreRafId = null;
        this._scoreVal.classList.remove('rolling');
        return;
      }
      const inc = Math.max(15, Math.ceil(remaining * 0.24));
      const nextVal = Math.min(this._score, this._displayedScore + inc);
      if (nextVal !== this._displayedScore) {
        this._displayedScore = nextVal;
        this._scoreVal.textContent = String(this._displayedScore);
      }
      if (this._displayedScore < this._score) {
        this._scoreRafId = requestAnimationFrame(step);
      } else {
        this._scoreRafId = null;
        this._scoreVal.classList.remove('rolling');
      }
    };
    this._scoreRafId = requestAnimationFrame(step);
  }

  updateStats({ hearts, maxHearts, lives, score, coinsCollected, totalCoins, checkpointActive }: HudStatsUpdate): void {
    if (typeof checkpointActive === 'boolean') {
      this.setCheckpointActive(checkpointActive);
    }
    const maxHeartsChanged = typeof maxHearts === 'number' && maxHearts !== this._maxHearts;
    if (maxHeartsChanged && typeof maxHearts === 'number') this._maxHearts = maxHearts;

    if (typeof hearts === 'number') {
      const prevHearts = this._hearts;
      const nextHearts = Math.max(0, Math.min(this._maxHearts, hearts));
      if (nextHearts !== prevHearts || maxHeartsChanged) {
        const gained = nextHearts > prevHearts;
        this._hearts = nextHearts;
        for (let i = 0; i < this._heartImgs.length; i++) {
          const img = this._heartImgs[i];
          img.classList.toggle('lost', i >= this._hearts);
          img.classList.toggle('low-health', this._hearts === 1 && i === 0);
          if (gained && i >= prevHearts && i < this._hearts) {
            this._triggerAnim(img, 'heart-pulse');
          } else if (i < this._hearts) {
            this._bumpEl(img);
          }
        }
      }
    }

    if (typeof lives === 'number') {
      const nextLives = Math.max(0, lives);
      if (nextLives !== this._lives) {
        this._lives = nextLives;
        this._livesVal.textContent = `×${this._lives}`;
        this._bumpEl(this._livesVal);
      }
    }

    if (typeof score === 'number' && score !== this._score) {
      this._score = score;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (
        this._isShotMode ||
        prefersReducedMotion ||
        score <= this._displayedScore ||
        typeof requestAnimationFrame !== 'function'
      ) {
        this._cancelScoreRoll();
        this._displayedScore = score;
        this._scoreVal.textContent = String(score);
      } else {
        this._startScoreRoll();
      }
      this._bumpEl(this._scoreVal);
    }

    let coinsTextDirty = false;
    if (typeof coinsCollected === 'number' && coinsCollected !== this._coinsCollected) {
      const prevCoins = this._coinsCollected;
      this._coinsCollected = coinsCollected;
      coinsTextDirty = true;
      if (coinsCollected > prevCoins) {
        this._triggerAnim(this._coinImg, 'coin-pop');
      } else {
        this._bumpEl(this._coinImg);
      }
      this._bumpEl(this._coinsCount);
    }
    if (typeof totalCoins === 'number' && totalCoins !== this._totalCoins) {
      this._totalCoins = totalCoins;
      coinsTextDirty = true;
    }
    if (coinsTextDirty && this._coinsCount) {
      this._coinsCount.textContent = `${this._coinsCollected}/${this._totalCoins}`;
    }
  }

  popScore(): void {
    this._triggerAnim(this._rightPill, 'pop');
  }

  pulseHurt(): void {
    this._triggerAnim(this._leftPill, 'hurt');
  }

  popHearts(): void {
    this._triggerAnim(this._leftPill, 'pop');
    for (let i = 0; i < this._heartImgs.length; i++) {
      if (i < this._hearts) {
        this._triggerAnim(this._heartImgs[i], 'heart-pulse');
      }
    }
  }

  popWonderStrip(): void {
    this._triggerAnim(this._wonderPill, 'pop');
  }

  showToast(message: string, durationMs = 1800, variant: ToastVariant = 'default'): void {
    const cleanMsg = message.replace(/[\u2728\u2605\u2606\u2691\u2699\u2726]/g, '').trim();
    this._toastEl.innerHTML = '';
    if (variant === 'whimsy') {
      this._toastEl.appendChild(createSvgIcon('ico-sparkle', 'hud-svg-ico toast-ico'));
    } else if (variant === 'checkpoint') {
      this._toastEl.appendChild(createSvgIcon('ico-flag', 'hud-svg-ico toast-ico'));
    } else if (variant === 'life') {
      this._toastEl.appendChild(createSvgIcon('ico-heart', 'hud-svg-ico toast-ico'));
    }
    const msgSpan = document.createElement('span');
    msgSpan.textContent = cleanMsg;
    this._toastEl.appendChild(msgSpan);

    this._toastEl.classList.remove(
      'hud-toast--default',
      'hud-toast--checkpoint',
      'hud-toast--whimsy',
      'hud-toast--life',
      'toast-pop',
    );
    this._toastEl.classList.add(`hud-toast--${variant}`);
    void this._toastEl.offsetWidth;
    this._toastEl.classList.add('visible', 'toast-pop');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this._toastEl.classList.remove('visible', 'toast-pop');
      this._toastTimer = null;
    }, durationMs);
  }

  private _formatTime(sec: number): string {
    const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const mins = Math.floor(safe / 60);
    const secs = (safe % 60).toFixed(1).padStart(4, '0');
    return mins > 0 ? `${mins}:${secs}` : `${secs}s`;
  }

  private _computeStageRank(
    mastery: StageClearPayload['mastery'],
    wonderCoinsEarned: number,
    hasWonderSeed: boolean,
  ): StageRank {
    const masteryStars =
      (mastery?.allCoins ? 1 : 0) + (mastery?.noDamage ? 1 : 0) + (mastery?.underPar ? 1 : 0);
    const whimsyPts = Math.max(0, Math.min(3, wonderCoinsEarned)) + (hasWonderSeed ? 1 : 0);
    const totalPts = masteryStars + whimsyPts;
    if (totalPts >= 6 || (masteryStars === 3 && wonderCoinsEarned >= 2)) return 'S';
    if (totalPts >= 4) return 'A';
    if (totalPts >= 2) return 'B';
    return 'C';
  }

  private _renderStatChips(
    statPairs: Array<{ key: string; val: string; deltaText?: string; deltaClass?: 'faster' | 'slower' }>,
  ): void {
    this._modalStats.innerHTML = '';
    for (const item of statPairs) {
      const chip = document.createElement('span');
      chip.className = 'win-stat-chip';
      const kEl = document.createElement('span');
      kEl.className = 'win-stat-key';
      kEl.textContent = item.key;
      const vEl = document.createElement('span');
      vEl.className = 'win-stat-val';
      vEl.textContent = item.val;
      chip.appendChild(kEl);
      chip.appendChild(vEl);
      if (item.deltaText) {
        const dEl = document.createElement('span');
        dEl.className = `win-delta-pill${item.deltaClass ? ` ${item.deltaClass}` : ''}`;
        dEl.textContent = item.deltaText;
        chip.appendChild(dEl);
      }
      this._modalStats.appendChild(chip);
    }
  }

  showStageClear({
    score,
    coinsCollected,
    totalCoins,
    timeSec,
    bestTimeSec,
    prevBestTimeSec,
    wonderCoinsCollected = this._wonderCoinsCollected,
    wonderCoinsTotal = this._wonderCoinsTotal,
    hasWonderSeed = this._hasWonderSeed,
    nextPhaseCode = null,
    nextPhaseName = null,
    isWorldComplete = false,
    isCustomStage,
    isCustomPack,
    canEditInStudio,
    mastery,
    isNewPb = false,
  }: StageClearPayload): void {
    const customMode = typeof isCustomStage === 'boolean' ? isCustomStage : this._isCustomStage;
    const packMode = typeof isCustomPack === 'boolean' ? isCustomPack : this._isCustomPack;
    const packComplete = Boolean(isWorldComplete && packMode);
    const worldComplete = Boolean(isWorldComplete && !customMode && !packMode);
    this._modalTitle.textContent = packComplete
      ? isNewPb
        ? 'PACK COMPLETE! · NEW PB!'
        : 'PACK COMPLETE!'
      : worldComplete
        ? isNewPb
          ? 'WORLD 1 COMPLETE · NEW PB!'
          : 'WORLD 1 COMPLETE!'
        : isNewPb
          ? 'STAGE CLEAR · NEW PB!'
          : 'STAGE CLEAR!';
    this._modalTitle.classList.remove('gameover');

    // Proudly display collected Whimsy Coins (X/3) medallions + Whimsy Seed badge
    const wTotal = Math.max(0, Math.min(3, Math.round(wonderCoinsTotal ?? 3)));
    const wEarned = Math.max(0, Math.min(wTotal, Math.round(wonderCoinsCollected || 0)));

    // Overall Stage Rank (S / A / B / C) synthesizing Mastery Stars + Whimsy Coins + Seed
    const rank = this._computeStageRank(mastery, wEarned, hasWonderSeed);
    this._modalRankBadge.className = `win-rank-badge rank-${rank.toLowerCase()}`;
    this._modalRankBadge.innerHTML = '';
    if (rank === 'S') {
      this._modalRankBadge.appendChild(createSvgIcon('ico-crown', 'hud-svg-ico'));
    }
    const rankTxt = document.createElement('span');
    rankTxt.textContent = `RANK ${rank}`;
    this._modalRankBadge.appendChild(rankTxt);
    this._modalRankBadge.setAttribute('aria-label', `Stage Rank ${rank}`);

    this._modalWhimsyRow.innerHTML = '';
    const medalsWrap = document.createElement('div');
    medalsWrap.className = 'win-whimsy-medals';
    for (let i = 0; i < wTotal; i++) {
      const m = document.createElement('span');
      m.className = `win-whimsy-medal${i < wEarned ? ' earned' : ''}`;
      m.style.setProperty('--badge-idx', String(i));
      m.setAttribute('aria-label', `Whimsy Coin ${i + 1} ${i < wEarned ? 'collected' : 'missed'}`);
      m.appendChild(createSvgIcon('ico-whimsy-coin', 'hud-svg-ico'));
      medalsWrap.appendChild(m);
    }
    const wLbl = document.createElement('span');
    wLbl.className = `win-whimsy-label${wEarned >= wTotal && wTotal > 0 ? ' complete' : ''}`;
    wLbl.textContent = `WHIMSY COINS ${wEarned}/${wTotal}`;
    this._modalWhimsyRow.appendChild(medalsWrap);
    this._modalWhimsyRow.appendChild(wLbl);
    if (hasWonderSeed) {
      const seedBadge = document.createElement('span');
      seedBadge.className = 'win-seed-pill';
      seedBadge.appendChild(createSvgIcon('ico-seed', 'hud-svg-ico'));
      const seedTxt = document.createElement('span');
      seedTxt.textContent = 'SEED';
      seedBadge.appendChild(seedTxt);
      this._modalWhimsyRow.appendChild(seedBadge);
    }
    if (wTotal === 0 && !hasWonderSeed) {
      this._modalWhimsyRow.classList.add('hidden');
    } else {
      this._modalWhimsyRow.classList.remove('hidden');
    }

    const timeStr = this._formatTime(timeSec);
    const bestStr = Number.isFinite(bestTimeSec) ? this._formatTime(bestTimeSec as number) : timeStr;
    let deltaText: string | undefined;
    let deltaClass: 'faster' | 'slower' | undefined;
    if (isNewPb) {
      if (typeof prevBestTimeSec === 'number' && Number.isFinite(prevBestTimeSec)) {
        const diff = timeSec - prevBestTimeSec;
        deltaText = `${diff <= 0 ? '' : '+'}${diff.toFixed(1)}s NEW PB!`;
      } else {
        deltaText = 'NEW PB!';
      }
      deltaClass = 'faster';
    } else if (typeof bestTimeSec === 'number' && Number.isFinite(bestTimeSec)) {
      const diff = timeSec - bestTimeSec;
      deltaText = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}s`;
      deltaClass = diff <= 0 ? 'faster' : 'slower';
    }

    this._renderStatChips([
      { key: 'SCORE', val: String(score) },
      { key: 'COINS', val: `${coinsCollected}/${totalCoins}` },
      { key: 'TIME', val: timeStr, deltaText, deltaClass },
      { key: 'BEST', val: bestStr },
    ]);

    this._masteryRow.innerHTML = '';
    const parVal = mastery?.parTime ?? 28;
    const badges: Array<[string, boolean]> = [
      ['All Coins', Boolean(mastery?.allCoins)],
      ['No Damage', Boolean(mastery?.noDamage)],
      [`Par <= ${parVal}s`, Boolean(mastery?.underPar)],
    ];
    badges.forEach(([lbl, earned], idx) => {
      const b = document.createElement('span');
      b.className = `mastery-badge${earned ? ' earned' : ''}`;
      b.style.setProperty('--badge-idx', String(idx));
      b.appendChild(createSvgIcon(earned ? 'ico-star' : 'ico-star-empty', 'hud-svg-ico'));
      const txt = document.createElement('span');
      txt.textContent = lbl;
      b.appendChild(txt);
      this._masteryRow.appendChild(b);
    });

    this._modalActionsEl.innerHTML = '';
    if (nextPhaseCode) {
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'win-btn next-phase';
      const btnTxt = document.createElement('span');
      btnTxt.textContent = nextPhaseName
        ? `Next ${nextPhaseCode}: ${nextPhaseName}`
        : `Next Phase ${nextPhaseCode}`;
      nextBtn.appendChild(btnTxt);
      nextBtn.appendChild(createSvgIcon('ico-arrow-right', 'hud-svg-ico'));
      nextBtn.addEventListener('click', () => {
        this._clickSfx();
        this._onNextStage?.();
      });
      this._replayBtn.className = 'win-btn secondary';
      this._replayBtn.textContent = 'Replay (R)';
      this._modalActionsEl.appendChild(nextBtn);
      this._modalActionsEl.appendChild(this._replayBtn);
      this._modalBtn = nextBtn;
    } else {
      this._replayBtn.className = 'win-btn';
      this._replayBtn.textContent = 'Play Again (R)';
      this._modalActionsEl.appendChild(this._replayBtn);
      const allowStudioEdit =
        typeof canEditInStudio === 'boolean' ? canEditInStudio : this._canEditCustomInStudio;
      if (customMode && allowStudioEdit) {
        this._modalActionsEl.appendChild(this._createStudioLink('Edit in Studio'));
      }
      const phasesBtn = document.createElement('button');
      phasesBtn.type = 'button';
      phasesBtn.className = 'win-btn secondary';
      phasesBtn.textContent = packMode ? 'Custom Pack Phases' : 'World 1 Phases';
      phasesBtn.addEventListener('click', () => {
        this._clickSfx();
        this.hideModal();
        this._onTogglePause?.(true, 'phases');
      });
      this._modalActionsEl.appendChild(phasesBtn);
      this._modalBtn = this._replayBtn;
    }

    this._captureFocusBeforeDialog(this._modalEl);
    this._modalEl.classList.remove('hidden');
    this._modalBtn.focus?.({ preventScroll: true });
  }

  showGameOver({ score, coinsCollected, totalCoins }: { score: number; coinsCollected: number; totalCoins: number }): void {
    this._captureFocusBeforeDialog(this._modalEl);
    this._modalTitle.textContent = 'GAME OVER';
    this._modalTitle.classList.add('gameover');
    this._modalRankBadge.className = 'win-rank-badge hidden';
    this._modalWhimsyRow.classList.add('hidden');
    this._modalWhimsyRow.innerHTML = '';
    this._masteryRow.innerHTML = '';
    this._renderStatChips([
      { key: 'SCORE', val: String(score) },
      { key: 'COINS', val: `${coinsCollected}/${totalCoins}` },
    ]);
    this._modalActionsEl.innerHTML = '';
    this._replayBtn.className = 'win-btn';
    this._replayBtn.textContent = 'Try Again (R / Enter)';
    this._modalActionsEl.appendChild(this._replayBtn);
    this._modalBtn = this._replayBtn;
    this._modalEl.classList.remove('hidden');
    this._modalBtn.focus?.({ preventScroll: true });
  }

  hideModal(): void {
    const wasVisible = !this._modalEl.classList.contains('hidden');
    this._modalEl.classList.add('hidden');
    if (wasVisible && !this._drawerOpen) {
      this._restoreFocusAfterDialog();
    }
  }

  /**
   * Cleanly resets transient timers, score roll-up, toast queue, and pop animations
   * during rapid Restart (R) / Replay so no stale UI animation races with the fresh run.
   */
  resetForRestart(): void {
    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    this._toastEl.classList.remove(
      'visible',
      'toast-pop',
      'hud-toast--default',
      'hud-toast--checkpoint',
      'hud-toast--whimsy',
      'hud-toast--life',
    );
    this._cancelScoreRoll();
    this._lastTimerText = '';
    this._leftPill.classList.remove('pop', 'hurt');
    this._rightPill.classList.remove('pop', 'hurt');
    this._wonderPill.classList.remove('pop', 'all-whimsy-coins');
    this._wonderActiveBadge.classList.remove('bloom-in', 'bump');
    this.setCheckpointActive(false);
    this._lastProgressX = -1;
    this._lastProgressCp = false;
    this._lastProgressWhimsy = false;
    this._lastProgressGoal = false;
    this._progressFillEl.style.width = '3%';
    this._progressPipEl.style.left = '3%';
    this._progressCpEl.classList.remove('reached');
    this._progressWhimsyEl.classList.remove('reached');
    this._progressGoalEl.classList.remove('reached');
    for (const slot of this._wonderCoinSlots) {
      slot.classList.remove('bloom-pop', 'bump');
    }
    this._wonderSeedSlot.classList.remove('bloom-pop', 'bump');
    for (const img of this._heartImgs) {
      img.classList.remove('heart-pulse', 'low-health', 'bump');
    }
    this.closeDrawer();
    this.hideModal();
    this.setPhaseTransition(false);
    this.setHudVisible(true);
    this.clearTouchInput();
  }

  dispose(): void {
    this.cancelBindingCapture();
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', this._handleDialogKeyDown);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerup', this._handleGlobalPointerEnd);
      window.removeEventListener('pointercancel', this._handleGlobalPointerEnd);
    }
    this._lastFocusedBeforeDialog = null;
    if (this._toastTimer) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    if (this._hintFadeTimer) {
      clearTimeout(this._hintFadeTimer);
      this._hintFadeTimer = null;
    }
    this._cancelScoreRoll();
    this.clearTouchInput();
  }
}
