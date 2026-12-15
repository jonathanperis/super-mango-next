import type { GameSettings, LightingPreset, QualityTier, StageRecord } from '../level/types';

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

export type DrawerTabId = 'pause' | 'phases' | 'settings';

export interface WorldPhaseCardInfo {
  id: string;
  phaseCode: string;
  name: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  parTime: number;
  screenCount: number;
  record?: StageRecord | null;
  active?: boolean;
}

export interface HudCallbacks {
  onRestart?: () => void;
  onTogglePause?: (wantPaused?: boolean, tab?: DrawerTabId) => void;
  onSelectStage?: (stageId: string) => void;
  onNextStage?: () => void;
  onSettingsChange?: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  onTouchModeChange?: (mode: TouchMode) => void;
  onVolumeChange?: (channel: VolumeChannel, value: number) => void;
  onUiClick?: () => void;
  suppressWelcome?: boolean;
  isShotMode?: boolean;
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

/**
 * Handcrafted storybook clay-and-parchment HUD, Pause/Settings drawer,
 * 3-Star Mastery medals, and multi-touch mobile controls for Sunpetal Meadow.
 */
export class HudUI {
  root: HTMLElement;
  private _onRestart: (() => void) | null;
  private _onTogglePause: ((wantPaused?: boolean, tab?: DrawerTabId) => void) | null;
  private _onSelectStage: ((stageId: string) => void) | null;
  private _onNextStage: (() => void) | null;
  private _onSettingsChange: (<K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void) | null;
  private _onTouchModeChange: ((mode: TouchMode) => void) | null;
  private _onVolumeChange: ((channel: VolumeChannel, value: number) => void) | null;
  private _onUiClick: (() => void) | null;
  private _touchMode: TouchMode = 'auto';
  private _reducedShake = false;

  private _welcomeDismissed: boolean;
  private _hintFadeScheduled = false;
  private _isShotMode: boolean;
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
  private _phasePillCodeEl!: HTMLSpanElement;
  private _phasePillNameEl!: HTMLSpanElement;
  private _drawerTitleEl!: HTMLDivElement;
  private _phasesListEl!: HTMLDivElement;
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
  private _tabBtns: Record<string, HTMLButtonElement> = {};
  private _tabPanels: Record<string, HTMLDivElement> = {};
  private _controls: Record<string, HTMLSelectElement | HTMLInputElement> = {};
  private _sliderValueEls: Record<string, HTMLSpanElement> = {};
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
    this._onNextStage = opts.onNextStage || null;
    this._onSettingsChange = opts.onSettingsChange || null;
    this._onTouchModeChange = opts.onTouchModeChange || null;
    this._onVolumeChange = opts.onVolumeChange || null;
    this._onUiClick = opts.onUiClick || null;

    this._welcomeDismissed = Boolean(opts.suppressWelcome);
    this._isShotMode = Boolean(opts.isShotMode);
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
      img.src = './ui/icon_star.svg';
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
    mangoImg.src = './ui/icon_mango.svg';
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

    const scoreLabel = document.createElement('span');
    scoreLabel.className = 'hud-label';
    scoreLabel.textContent = 'SCORE';
    const scoreVal = document.createElement('span');
    scoreVal.className = 'hud-value hud-score-value';
    scoreVal.textContent = '0';
    this._scoreVal = scoreVal;

    const coinImg = document.createElement('img');
    coinImg.className = 'hud-icon hud-coin';
    coinImg.src = './ui/icon_coin.svg';
    coinImg.alt = 'Coins';
    coinImg.draggable = false;
    this._coinImg = coinImg;

    const coinsCount = document.createElement('span');
    coinsCount.className = 'hud-coins-count';
    coinsCount.textContent = '0/14';
    if (this._isShotMode) coinsCount.style.display = 'none';
    this._coinsCount = coinsCount;

    const timerEl = document.createElement('span');
    timerEl.className = 'hud-timer';
    timerEl.textContent = '00.0s';
    timerEl.style.display = 'none';
    this._timerEl = timerEl;

    rightPill.appendChild(scoreLabel);
    rightPill.appendChild(scoreVal);
    rightPill.appendChild(coinImg);
    rightPill.appendChild(coinsCount);
    rightPill.appendChild(timerEl);

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'hud-action-btn';
    menuBtn.setAttribute('aria-label', 'Pause and Settings');
    menuBtn.title = 'Menu / Settings (Esc)';
    menuBtn.textContent = '⚙';
    if (this._isShotMode) menuBtn.style.display = 'none';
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
    if (this._isShotMode) phasePillBtn.style.display = 'none';
    phasePillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._clickSfx();
      this._onTogglePause?.(true, 'phases');
    });
    this._phasePillCodeEl = phaseCodeEl;
    this._phasePillNameEl = phaseNameEl;

    barLeft.appendChild(leftPill);
    barLeft.appendChild(phasePillBtn);

    bar.appendChild(barLeft);
    bar.appendChild(barRight);
    this._topBar = bar;

    // 1b. Whimsy Progress Strip (3 Whimsy Coins + Whimsy Seed + pulsing ✨ WHIMSY! badge)
    // Visible from frame 1 on both desktop (centered cleanly in top bar) and mobile (sleek compact row)!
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
      slot.textContent = '★';
      wonderPill.appendChild(slot);
      this._wonderCoinSlots.push(slot);
    }

    const wDiv = document.createElement('span');
    wDiv.className = 'wonder-dot-divider';
    wonderPill.appendChild(wDiv);

    const seedSlot = document.createElement('span');
    seedSlot.className = 'wonder-slot wonder-seed-slot';
    seedSlot.setAttribute('aria-label', 'Whimsy Seed');
    seedSlot.textContent = '✦';
    this._wonderSeedSlot = seedSlot;
    wonderPill.appendChild(seedSlot);

    const wonderBadge = document.createElement('span');
    wonderBadge.className = 'wonder-active-badge hidden';
    wonderBadge.textContent = '✨ WHIMSY!';
    this._wonderActiveBadge = wonderBadge;

    const checkpointBadge = document.createElement('span');
    checkpointBadge.className = 'hud-checkpoint-badge hidden';
    checkpointBadge.setAttribute('aria-label', 'Checkpoint Reached');
    checkpointBadge.title = 'Checkpoint Active';
    checkpointBadge.textContent = '⚑ CP';
    this._checkpointBadge = checkpointBadge;

    const wonderRow = document.createElement('div');
    wonderRow.className = 'hud-wonder-row';
    wonderRow.appendChild(wonderPill);
    wonderRow.appendChild(checkpointBadge);
    wonderRow.appendChild(wonderBadge);

    // 1c. Sleek Mini Sunpetal Course Progress Ribbon (Start -> ⚑ Checkpoint -> ✦ Whimsy -> ★ Goal)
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
    cpMark.textContent = '⚑';
    cpMark.setAttribute('aria-hidden', 'true');
    this._progressCpEl = cpMark;

    const whimsyMark = document.createElement('span');
    whimsyMark.className = 'hud-progress-mark hud-progress-mark--whimsy';
    whimsyMark.style.left = '54%';
    whimsyMark.textContent = '✦';
    whimsyMark.setAttribute('aria-hidden', 'true');
    this._progressWhimsyEl = whimsyMark;

    const goalMark = document.createElement('span');
    goalMark.className = 'hud-progress-mark hud-progress-mark--goal';
    goalMark.style.left = '96%';
    goalMark.textContent = '★';
    goalMark.setAttribute('aria-hidden', 'true');
    this._progressGoalEl = goalMark;

    const progressPip = document.createElement('span');
    progressPip.className = 'hud-progress-pip';
    progressPip.style.left = '3%';
    progressPip.setAttribute('aria-hidden', 'true');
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

    // 2. Compact Sunlit Storybook Welcome Ribbon (auto-dismisses on first input)
    const welcome = document.createElement('div');
    welcome.className = 'title-badge';
    const welcomeLogo = document.createElement('img');
    welcomeLogo.src = './ui/super_mango_whimsy_logo.webp';
    welcomeLogo.alt = 'Super Mango Whimsy';
    welcomeLogo.draggable = false;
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
    welcome.appendChild(welcomeLogo);
    welcome.appendChild(welcomeText);
    this._welcomeEl = welcome;
    this._welcomeTitleEl = welcomeTitle;
    this._welcomeSubEl = welcomeSub;

    // 3. Bottom-Center Subtle Controls Hint Pill
    const hint = document.createElement('div');
    hint.className = 'controls-hint';
    hint.innerHTML =
      '<kbd>Arrows</kbd>/<kbd>WASD</kbd> Move · ' +
      '<kbd>Space</kbd> Jump (Hold on Springs) · ' +
      '<kbd>Shift</kbd> Run · ' +
      '<kbd>↓</kbd> Roll / Fast-Fall / Pound · ' +
      '<kbd>Esc</kbd> Menu · ' +
      '<kbd>R</kbd> Restart · ' +
      '<kbd>M</kbd> Mute';
    this._hintEl = hint;

    // 5. Floating Status Toast
    const toast = document.createElement('div');
    toast.className = 'hud-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    this._toastEl = toast;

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
    closeBtn.textContent = '✕';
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
    movesRow.className = 'setting-row';
    movesRow.innerHTML =
      '<span class="setting-label">Moves</span>' +
      '<span class="stage-meta">Wall-Jump · Mid-Air Twirl (Shift in air) · Crouch / Backflip (↓ + Jump) · Crouch-Roll · Skid Side-Flip · ↓ Ground-Pound Secrets · Hold Jump on Springs</span>';
    pausePanel.appendChild(movesRow);

    const camRow = document.createElement('div');
    camRow.className = 'setting-row';
    camRow.innerHTML =
      '<span class="setting-label">Shortcuts</span>' +
      '<span class="stage-meta">T Timer · R Restart · M Mute</span>';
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
    pausePanel.appendChild(pauseBtnRow);
    this._tabPanels.pause = pausePanel;

    // Panel 2: Settings (4 Curated Alpine Lighting Moods, Quality, Effects, Audio)
    const settingsPanel = document.createElement('div');
    settingsPanel.className = 'drawer-panel hidden';
    this._controls = {};

    const addSelect = <K extends 'quality' | 'lightingPreset'>(
      key: K,
      label: string,
      options: Array<[GameSettings[K], string]>,
      defaultVal: GameSettings[K]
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
        this._onSettingsChange?.(key, sel.value as GameSettings[K]);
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
        this._onSettingsChange?.(key, inp.checked);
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
    addSelect(
      'lightingPreset',
      'Lighting Mood',
      [
        ['sunny', 'Sunny Meadow'],
        ['golden_hour', 'Golden Hour'],
        ['alpenglow_sunset', 'Alpenglow Sunset'],
        ['misty_dawn', 'Misty Dawn'],
      ],
      'sunny'
    );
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

    // Panel 2: World 1 Phase Selector (5 Progressively Escalating Phases)
    const phasesPanel = document.createElement('div');
    phasesPanel.className = 'drawer-panel hidden';
    const worldBanner = document.createElement('div');
    worldBanner.className = 'phase-world-banner';
    const wbTitle = document.createElement('span');
    wbTitle.className = 'phase-world-title';
    wbTitle.textContent = 'WORLD 1 · SUNPETAL MEADOW';
    const wbSub = document.createElement('span');
    wbSub.className = 'phase-world-sub';
    wbSub.textContent = '5 Escalating Phases (Same Biome)';
    worldBanner.appendChild(wbTitle);
    worldBanner.appendChild(wbSub);
    const phasesList = document.createElement('div');
    phasesList.className = 'phase-list-grid';
    this._phasesListEl = phasesList;
    phasesPanel.appendChild(worldBanner);
    phasesPanel.appendChild(phasesList);
    this._tabPanels.phases = phasesPanel;

    drawer.appendChild(header);
    drawer.appendChild(tabs);
    drawer.appendChild(pausePanel);
    drawer.appendChild(phasesPanel);
    drawer.appendChild(settingsPanel);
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
      ['left', '◀'],
      ['right', '▶'],
      ['up', '▲'],
      ['down', '▼'],
    ];
    for (const [dir, glyph] of dirs) {
      const sp = document.createElement('span');
      sp.className = `touch-pad-dir touch-pad-dir--${dir}`;
      sp.textContent = glyph;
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
    runBtn.setAttribute('aria-label', 'Run or Twirl');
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

  setPhaseMeta(meta: { phaseCode: string; name: string; difficulty: 1 | 2 | 3 | 4 | 5; worldName?: string }): void {
    if (this._phasePillCodeEl) this._phasePillCodeEl.textContent = meta.phaseCode;
    if (this._phasePillNameEl) this._phasePillNameEl.textContent = meta.name;
    if (this._welcomeTitleEl) this._welcomeTitleEl.textContent = `${meta.phaseCode} · ${meta.name}`;
    if (this._welcomeSubEl) {
      this._welcomeSubEl.textContent = `${meta.worldName || 'World 1: Sunpetal Meadow'} · Difficulty ${meta.difficulty}/5`;
    }
    if (this._drawerTitleEl) {
      this._drawerTitleEl.textContent = `World 1 · ${meta.phaseCode} ${meta.name}`;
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

      const codeEl = document.createElement('span');
      codeEl.className = 'phase-card-code';
      codeEl.textContent = p.phaseCode;

      const nameEl = document.createElement('span');
      nameEl.className = 'phase-card-name';
      nameEl.textContent = p.name;

      const starsEl = document.createElement('span');
      starsEl.className = 'phase-stars';
      starsEl.setAttribute('aria-label', `Difficulty ${p.difficulty} of 5`);
      starsEl.textContent = `${'★'.repeat(p.difficulty)}${'☆'.repeat(5 - p.difficulty)}`;

      topRow.appendChild(codeEl);
      topRow.appendChild(nameEl);
      topRow.appendChild(starsEl);

      const botRow = document.createElement('div');
      botRow.className = 'phase-card-bot';

      const metaEl = document.createElement('span');
      metaEl.className = 'phase-card-meta';
      const pbTxt =
        p.record && Number.isFinite(p.record.bestTime)
          ? `PB ${Number(p.record.bestTime).toFixed(1)}s`
          : 'Unplayed';
      metaEl.textContent = `${p.screenCount} Screens · Par ${p.parTime}s · ${pbTxt}`;

      const statusEl = document.createElement('span');
      statusEl.className = 'phase-card-status';
      if (p.active) {
        statusEl.textContent = 'PLAYING';
      } else if (p.record?.cleared) {
        statusEl.textContent = p.record.bestRank ? `✓ RANK ${p.record.bestRank}` : '✓ CLEARED';
      } else {
        statusEl.textContent = 'PLAY →';
      }

      botRow.appendChild(metaEl);
      botRow.appendChild(statusEl);

      card.appendChild(topRow);
      card.appendChild(botRow);
      card.addEventListener('click', () => {
        this._clickSfx();
        this._onTogglePause?.(false);
        this._onSelectStage?.(p.id);
      });
      this._phasesListEl.appendChild(card);
    }
  }

  private _setDrawerTab(tabId: DrawerTabId): void {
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
      tabId === 'settings' ? 'settings' : tabId === 'phases' ? 'phases' : 'pause';
    this._setDrawerTab(nextTab);
    this._drawerBackdrop.classList.remove('hidden');
    if (nextTab === 'pause') {
      this._resumeBtn?.focus?.({ preventScroll: true });
    } else {
      this._tabBtns[nextTab]?.focus?.({ preventScroll: true });
    }
  }

  closeDrawer(): void {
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

  syncSettingsUi(
    settings?: Partial<GameSettings> & { touchMode?: TouchMode },
    volumes?: { master?: number; music?: number; sfx?: number; ambience?: number }
  ): void {
    if (settings) {
      if (this._controls.quality && settings.quality) {
        (this._controls.quality as HTMLSelectElement).value = settings.quality as QualityTier;
      }
      if (this._controls.lightingPreset && settings.lightingPreset) {
        (this._controls.lightingPreset as HTMLSelectElement).value =
          settings.lightingPreset as LightingPreset;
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
    let nextText: string;
    if (rec && Number.isFinite(rec.bestTime)) {
      const stars = (rec.allCoins ? 1 : 0) + (rec.noDamage ? 1 : 0) + (rec.underPar ? 1 : 0);
      nextText =
        `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)} · PB ${rec.bestTime.toFixed(1)}s · Best ${rec.bestScore || 0}`;
    } else {
      nextText = `Par ${parTime}s · Unplayed`;
    }
    if (nextText !== this._lastPbText) {
      this._lastPbText = nextText;
      this._pbSummaryEl.textContent = nextText;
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
        mark.textContent = '⚑';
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
    this._toastEl.textContent = message;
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
    mastery,
    isNewPb = false,
  }: StageClearPayload): void {
    this._modalTitle.textContent = isWorldComplete
      ? isNewPb
        ? 'WORLD 1 COMPLETE · NEW PB!'
        : 'WORLD 1 COMPLETE!'
      : isNewPb
        ? 'STAGE CLEAR · NEW PB!'
        : 'STAGE CLEAR!';
    this._modalTitle.classList.remove('gameover');

    // Proudly display collected Whimsy Coins (X/3) medallions + Whimsy Seed badge
    const wTotal = Math.max(0, Math.min(3, Math.round(wonderCoinsTotal || 3)));
    const wEarned = Math.max(0, Math.min(wTotal, Math.round(wonderCoinsCollected || 0)));

    // Overall Stage Rank (S / A / B / C) synthesizing Mastery Stars + Whimsy Coins + Seed
    const rank = this._computeStageRank(mastery, wEarned, hasWonderSeed);
    this._modalRankBadge.className = `win-rank-badge rank-${rank.toLowerCase()}`;
    this._modalRankBadge.textContent = `RANK ${rank}`;
    this._modalRankBadge.setAttribute('aria-label', `Stage Rank ${rank}`);

    this._modalWhimsyRow.innerHTML = '';
    const medalsWrap = document.createElement('div');
    medalsWrap.className = 'win-whimsy-medals';
    for (let i = 0; i < wTotal; i++) {
      const m = document.createElement('span');
      m.className = `win-whimsy-medal${i < wEarned ? ' earned' : ''}`;
      m.style.setProperty('--badge-idx', String(i));
      m.setAttribute('aria-label', `Whimsy Coin ${i + 1} ${i < wEarned ? 'collected' : 'missed'}`);
      m.textContent = '★';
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
      seedBadge.textContent = '✦ SEED';
      this._modalWhimsyRow.appendChild(seedBadge);
    }
    this._modalWhimsyRow.classList.remove('hidden');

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
      ['★ All Coins', Boolean(mastery?.allCoins)],
      ['★ No Damage', Boolean(mastery?.noDamage)],
      [`★ Par ≤ ${parVal}s`, Boolean(mastery?.underPar)],
    ];
    badges.forEach(([lbl, earned], idx) => {
      const b = document.createElement('span');
      b.className = `mastery-badge${earned ? ' earned' : ''}`;
      b.style.setProperty('--badge-idx', String(idx));
      b.textContent = lbl;
      this._masteryRow.appendChild(b);
    });

    this._modalActionsEl.innerHTML = '';
    if (nextPhaseCode) {
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'win-btn next-phase';
      nextBtn.textContent = nextPhaseName
        ? `Next ${nextPhaseCode}: ${nextPhaseName} →`
        : `Next Phase ${nextPhaseCode} →`;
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
      const phasesBtn = document.createElement('button');
      phasesBtn.type = 'button';
      phasesBtn.className = 'win-btn secondary';
      phasesBtn.textContent = 'World 1 Phases';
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
    this.setHudVisible(true);
    this.clearTouchInput();
  }

  dispose(): void {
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
