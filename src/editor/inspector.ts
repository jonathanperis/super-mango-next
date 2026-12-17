/**
 * Dynamic Property Inspector, Multi-Selection Batch Bar, and Course & Physics Studio
 * for Super Mango Whimsy Studio.
 */
import { FLOOR_Y, TILE_SIZE } from '../level/coordinates';
import { getCreatorDisplayName, setCreatorDisplayName } from '../level/creatorAuth';
import type { LevelData, LevelPhysicsOverrides, LightingPreset } from '../level/types';
import {
  ENGINE_PHYSICS_DEFAULTS,
  ENTITY_CATALOG,
  LIGHTING_MOOD_META,
  PHYSICS_FIELD_SPECS,
  PHYSICS_PRESETS,
  type InspectorFieldSpec,
} from './catalog';
import {
  EditorStore,
  canSnapEntityToGround,
  getEntityBoundsPx,
  getEntityData,
  supportsCoinArc,
  type EntityRef,
} from './state';

export interface PropertyInspectorOptions {
  onFocusEntity?: (ref: EntityRef) => void;
  onPlayFromCursor?: (xPx: number, yPx: number) => void;
  onUiClick?: () => void;
  onEntityAudioCue?: (cue: 'place' | 'erase' | 'undo' | 'redo' | 'assist' | 'prefab') => void;
  onToast?: (msg: string, variant?: 'default' | 'ok' | 'warn') => void;
}

const LIGHTING_ORDER: readonly LightingPreset[] = [
  'sunny',
  'misty_dawn',
  'golden_hour',
  'twilight_dusk',
  'alpenglow_sunset',
];

const LOCK_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

const ALLOWED_LOCKED_TESTIDS = new Set([
  'insp-tab-rules',
  'insp-tab-physics',
  'insp-focus',
  'insp-play-here',
]);

function getFieldValue(obj: unknown, path: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined;
  return (obj as Record<string, unknown>)[path];
}

function clampVal(n: number, min?: number, max?: number): number {
  let out = n;
  if (typeof min === 'number' && Number.isFinite(min)) out = Math.max(min, out);
  if (typeof max === 'number' && Number.isFinite(max)) out = Math.min(max, out);
  return out;
}

function approxEq(a: number, b: number, eps = 1e-4): boolean {
  return Math.abs(a - b) <= eps;
}

// Engine jump constants matching src/gameplay/player.ts & src/editor/canvas2d.ts
const JUMP_GRAVITY = 800;
const JUMP_INIT_VY = -325;
const JUMP_APEX_VY_THRESHOLD = 48;
const JUMP_APEX_GRAVITY_MULT = 0.88;
const JUMP_FALL_GRAVITY_MULT = 1.05;
const JUMP_MAX_FALL_SPEED = 560;

export interface PhysicsCurvePoint {
  xPx: number;
  yPx: number;
  svgX: number;
  svgY: number;
}

export interface PhysicsJumpCurveSummary {
  defaultMaxHeightPx: number;
  customMaxHeightPx: number;
  defaultMaxHeightTiles: number;
  customMaxHeightTiles: number;
  defaultReachPx: number;
  customReachPx: number;
  defaultReachTiles: number;
  customReachTiles: number;
  defaultWalkReachPx: number;
  customWalkReachPx: number;
  defaultGlideReachPx: number;
  customGlideReachPx: number;
  defaultGlideReachTiles: number;
  customGlideReachTiles: number;
  defaultSprintPoints: PhysicsCurvePoint[];
  customSprintPoints: PhysicsCurvePoint[];
  defaultWalkPoints: PhysicsCurvePoint[];
  customWalkPoints: PhysicsCurvePoint[];
  customGlidePoints: PhysicsCurvePoint[];
  defaultSprintPath: string;
  customSprintPath: string;
  defaultWalkPath: string;
  customWalkPath: string;
  customGlidePath: string;
  viewBoxW: number;
  viewBoxH: number;
  baselineY: number;
  maxTilesX: number;
  tileTicks: Array<{ tiles: number; px: number; svgX: number }>;
}

function resolveEffectivePhysicsOverrides(
  raw?: LevelPhysicsOverrides | null,
): Required<LevelPhysicsOverrides> {
  const out = { ...ENGINE_PHYSICS_DEFAULTS };
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(ENGINE_PHYSICS_DEFAULTS) as Array<keyof LevelPhysicsOverrides>) {
    const val = Number(raw[key]);
    if (Number.isFinite(val) && val >= 0) {
      out[key] = val;
    }
  }
  return out;
}

function simulateRawJumpArc(
  initVx: number,
  airFriction = 0,
): { pts: Array<{ xPx: number; yPx: number }>; maxHeightPx: number; reachPx: number } {
  const dt = 1 / 60;
  let x = 0;
  let y = 0; // 0 = baseline floor, negative = up
  let vx = Math.max(0, Number.isFinite(initVx) ? initVx : 0);
  let vy = JUMP_INIT_VY;
  let minY = 0;
  const pts: Array<{ xPx: number; yPx: number }> = [{ xPx: 0, yPx: 0 }];

  for (let step = 0; step < 140; step++) {
    let effG = JUMP_GRAVITY;
    if (Math.abs(vy) < JUMP_APEX_VY_THRESHOLD) {
      effG = JUMP_GRAVITY * JUMP_APEX_GRAVITY_MULT;
    } else if (vy > JUMP_APEX_VY_THRESHOLD) {
      effG = JUMP_GRAVITY * JUMP_FALL_GRAVITY_MULT;
    }
    vy = Math.min(JUMP_MAX_FALL_SPEED, vy + effG * dt);
    if (airFriction > 0) {
      vx = Math.max(0, vx - airFriction * dt);
    }

    const prevX = x;
    const prevY = y;
    x += vx * dt;
    y += vy * dt;

    if (y < minY) minY = y;

    if (y >= 0 && vy > 0 && step > 4) {
      const frac = Math.max(0, Math.min(1, (0 - prevY) / Math.max(1e-6, y - prevY)));
      const landX = prevX + (x - prevX) * frac;
      pts.push({ xPx: landX, yPx: 0 });
      return {
        pts,
        maxHeightPx: Math.max(0, Math.round(-minY)),
        reachPx: Math.max(0, Math.round(landX)),
      };
    }

    pts.push({ xPx: x, yPx: Math.max(0, -y) });
  }

  const last = pts[pts.length - 1];
  return {
    pts,
    maxHeightPx: Math.max(0, Math.round(-minY)),
    reachPx: Math.max(0, Math.round(last.xPx)),
  };
}

function buildSvgPathFromPoints(points: PhysicsCurvePoint[]): string {
  if (points.length === 0) return '';
  return points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.svgX.toFixed(1)},${pt.svgY.toFixed(1)}`)
    .join(' ');
}

/**
 * Simulates Mango's Walk, Sprint, and Coast/Glide jump trajectories under
 * default engine physics vs custom `level.physics` overrides and maps them to SVG space.
 */
export function computePhysicsJumpCurves(
  levelPhysics?: LevelPhysicsOverrides | null,
): PhysicsJumpCurveSummary {
  const def = ENGINE_PHYSICS_DEFAULTS;
  const custom = resolveEffectivePhysicsOverrides(levelPhysics);

  const defSprint = simulateRawJumpArc(def.run_max_speed, 0);
  const custSprint = simulateRawJumpArc(custom.run_max_speed, 0);
  const defWalk = simulateRawJumpArc(def.walk_max_speed, 0);
  const custWalk = simulateRawJumpArc(custom.walk_max_speed, 0);
  const defGlide = simulateRawJumpArc(def.run_max_speed, def.air_friction);
  const custGlide = simulateRawJumpArc(custom.run_max_speed, custom.air_friction);

  const viewBoxW = 280;
  const viewBoxH = 112;
  const padL = 14;
  const padR = 12;
  const padT = 18;
  const padB = 20;
  const baselineY = viewBoxH - padB;
  const plotW = viewBoxW - padL - padR;
  const plotH = baselineY - padT;

  const maxSpanPx = Math.max(defSprint.reachPx, custSprint.reachPx, custWalk.reachPx, custGlide.reachPx, 240);
  const maxTilesX = Math.max(6, Math.ceil((maxSpanPx + 16) / TILE_SIZE));
  const maxWorldX = maxTilesX * TILE_SIZE;
  const maxWorldY = Math.max(TILE_SIZE * 2, defSprint.maxHeightPx + 20, custSprint.maxHeightPx + 20);

  const mapPts = (rawPts: Array<{ xPx: number; yPx: number }>): PhysicsCurvePoint[] =>
    rawPts.map((pt) => ({
      xPx: Number(pt.xPx.toFixed(2)),
      yPx: Number(pt.yPx.toFixed(2)),
      svgX: Number((padL + (pt.xPx / maxWorldX) * plotW).toFixed(2)),
      svgY: Number((baselineY - (pt.yPx / maxWorldY) * plotH).toFixed(2)),
    }));

  const defaultSprintPoints = mapPts(defSprint.pts);
  const customSprintPoints = mapPts(custSprint.pts);
  const defaultWalkPoints = mapPts(defWalk.pts);
  const customWalkPoints = mapPts(custWalk.pts);
  const customGlidePoints = mapPts(custGlide.pts);

  const tileTicks: Array<{ tiles: number; px: number; svgX: number }> = [];
  for (let t = 1; t <= maxTilesX; t++) {
    const px = t * TILE_SIZE;
    tileTicks.push({
      tiles: t,
      px,
      svgX: Number((padL + (px / maxWorldX) * plotW).toFixed(2)),
    });
  }

  const toTiles = (px: number) => Number((px / TILE_SIZE).toFixed(2));

  return {
    defaultMaxHeightPx: defSprint.maxHeightPx,
    customMaxHeightPx: custSprint.maxHeightPx,
    defaultMaxHeightTiles: toTiles(defSprint.maxHeightPx),
    customMaxHeightTiles: toTiles(custSprint.maxHeightPx),
    defaultReachPx: defSprint.reachPx,
    customReachPx: custSprint.reachPx,
    defaultReachTiles: toTiles(defSprint.reachPx),
    customReachTiles: toTiles(custSprint.reachPx),
    defaultWalkReachPx: defWalk.reachPx,
    customWalkReachPx: custWalk.reachPx,
    defaultGlideReachPx: defGlide.reachPx,
    customGlideReachPx: custGlide.reachPx,
    defaultGlideReachTiles: toTiles(defGlide.reachPx),
    customGlideReachTiles: toTiles(custGlide.reachPx),
    defaultSprintPoints,
    customSprintPoints,
    defaultWalkPoints,
    customWalkPoints,
    customGlidePoints,
    defaultSprintPath: buildSvgPathFromPoints(defaultSprintPoints),
    customSprintPath: buildSvgPathFromPoints(customSprintPoints),
    defaultWalkPath: buildSvgPathFromPoints(defaultWalkPoints),
    customWalkPath: buildSvgPathFromPoints(customWalkPoints),
    customGlidePath: buildSvgPathFromPoints(customGlidePoints),
    viewBoxW,
    viewBoxH,
    baselineY,
    maxTilesX,
    tileTicks,
  };
}

function buildJumpComparisonSvgMarkup(curves: PhysicsJumpCurveSummary): string {
  const { viewBoxW, viewBoxH, baselineY, tileTicks } = curves;
  const padL = 14;
  const padR = 12;
  const rightX = viewBoxW - padR;

  const customApex = curves.customSprintPoints.reduce(
    (best, pt) => (pt.svgY < best.svgY ? pt : best),
    curves.customSprintPoints[0],
  );
  const customLand = curves.customSprintPoints[curves.customSprintPoints.length - 1];
  const defaultLand = curves.defaultSprintPoints[curves.defaultSprintPoints.length - 1];

  const tickSvg = tileTicks
    .map((tk) => {
      const showLbl = curves.maxTilesX <= 7 || tk.tiles % 2 === 0 || tk.tiles === curves.maxTilesX;
      return (
        `<line x1="${tk.svgX}" y1="16" x2="${tk.svgX}" y2="${baselineY}" stroke="rgba(148,163,184,0.12)" stroke-width="1"/>` +
        `<line x1="${tk.svgX}" y1="${baselineY}" x2="${tk.svgX}" y2="${baselineY + 4}" stroke="rgba(148,163,184,0.45)" stroke-width="1"/>` +
        (showLbl
          ? `<text x="${tk.svgX}" y="${baselineY + 13}" fill="#64748b" font-size="8" font-family="ui-monospace, monospace" text-anchor="middle">${tk.tiles}t</text>`
          : '')
      );
    })
    .join('');

  const fillAreaPath =
    curves.customSprintPath && customLand
      ? `${curves.customSprintPath} L${customLand.svgX.toFixed(1)},${baselineY} L${padL},${baselineY} Z`
      : '';

  return (
    `<svg viewBox="0 0 ${viewBoxW} ${viewBoxH}" width="100%" height="112" style="display:block;background:#090e18;border:1px solid rgba(255,255,255,0.09);border-radius:7px;" aria-label="Jump Envelope Comparison">` +
    tickSvg +
    `<line x1="${padL}" y1="${baselineY}" x2="${rightX}" y2="${baselineY}" stroke="rgba(226,232,240,0.42)" stroke-width="1.2"/>` +
    `<circle cx="${padL}" cy="${baselineY}" r="2.2" fill="#e2e8f0"/>` +
    (fillAreaPath ? `<path d="${fillAreaPath}" fill="rgba(255,185,56,0.08)"/>` : '') +
    `<path d="${curves.defaultSprintPath}" fill="none" stroke="#3ce6d2" stroke-width="1.6" stroke-dasharray="4 3" stroke-linecap="round"/>` +
    `<path d="${curves.customWalkPath}" fill="none" stroke="rgba(255,185,56,0.38)" stroke-width="1.2" stroke-dasharray="2 2.5" stroke-linecap="round"/>` +
    `<path d="${curves.customGlidePath}" fill="none" stroke="rgba(167,139,250,0.72)" stroke-width="1.3" stroke-dasharray="1.5 2.5" stroke-linecap="round"/>` +
    `<path d="${curves.customSprintPath}" fill="none" stroke="#ffb938" stroke-width="2.2" stroke-linecap="round"/>` +
    (defaultLand
      ? `<circle cx="${defaultLand.svgX}" cy="${baselineY}" r="2.3" fill="#3ce6d2" opacity="0.85"/>`
      : '') +
    (customApex
      ? `<circle cx="${customApex.svgX}" cy="${customApex.svgY}" r="2.8" fill="#ffb938" stroke="#090e18" stroke-width="1"/>`
      : '') +
    (customLand
      ? `<rect x="${(customLand.svgX - 2.6).toFixed(1)}" y="${(baselineY - 2.6).toFixed(1)}" width="5.2" height="5.2" transform="rotate(45 ${customLand.svgX.toFixed(1)} ${baselineY})" fill="#ffb938" stroke="#090e18" stroke-width="0.9"/>`
      : '') +
    `</svg>`
  );
}

export class PropertyInspector {
  private readonly _container: HTMLElement;
  private readonly _store: EditorStore;
  private readonly _opts: PropertyInspectorOptions;
  private readonly _scrollEl: HTMLElement;
  private _unsub: (() => void) | null = null;
  private _disposed = false;
  private _courseTab: 'rules' | 'physics' = 'rules';
  private _structureKey = '';
  private _activeRef: EntityRef | null = null;
  private _txActive = false;
  private _dragging = false;
  private _liveSyncFns: Array<() => void> = [];

  constructor(container: HTMLElement, store: EditorStore, opts: PropertyInspectorOptions = {}) {
    this._container = container;
    this._store = store;
    this._opts = opts;

    this._scrollEl = document.createElement('div');
    this._scrollEl.className = 'smw-inspector-scroll';
    this._scrollEl.setAttribute('data-testid', 'inspector-scroll');
    this._container.appendChild(this._scrollEl);

    window.addEventListener('pointerup', this._onWindowPointerUp);
    window.addEventListener('pointercancel', this._onWindowPointerUp);

    this._unsub = this._store.subscribe(() => {
      if (!this._disposed) this._syncOrRender();
    });

    this._syncOrRender();
  }

  private _beginTx(): void {
    if (this._store.isCreatorLocked) return;
    if (!this._txActive) {
      this._txActive = true;
      this._store.beginTransaction();
    }
  }

  private _commitTx(label?: string): void {
    if (this._store.isCreatorLocked) {
      this._txActive = false;
      return;
    }
    if (this._txActive) {
      this._txActive = false;
      this._store.commitTransaction(label);
    }
  }

  private _onWindowPointerUp = (): void => {
    if (this._dragging) {
      this._dragging = false;
      this._commitTx('slider');
    }
  };

  private _computeStructureKey(): string {
    const lockSuffix = this._store.isCreatorLocked ? ':locked' : '';
    const sel = this._store.selection;
    if (sel.length === 0) {
      return `none:${this._courseTab}${lockSuffix}`;
    }
    if (sel.length > 1) {
      return `multi:${sel.length}:${sel.some((r) => supportsCoinArc(r.kind)) ? 1 : 0}${lockSuffix}`;
    }
    const ref = sel[0];
    if (ref.kind === 'float_platform') {
      const data = getEntityData(this._store.level, ref) as { mode?: string } | null;
      return `single:${ref.kind}:${ref.index}:${String(data?.mode ?? '')}${lockSuffix}`;
    }
    return `single:${ref.kind}:${ref.index}${lockSuffix}`;
  }

  private _syncOrRender(): void {
    const nextKey = this._computeStructureKey();
    const isInteracting =
      this._dragging ||
      this._txActive ||
      (typeof document !== 'undefined' &&
        document.activeElement !== null &&
        this._scrollEl.contains(document.activeElement));

    if (nextKey === this._structureKey && isInteracting && this._liveSyncFns.length > 0) {
      for (const fn of this._liveSyncFns) fn();
      return;
    }

    // Even when not interacting, update in place if structure is identical to preserve focus & scroll
    if (nextKey === this._structureKey && this._liveSyncFns.length > 0) {
      for (const fn of this._liveSyncFns) fn();
      return;
    }

    this._renderFull(nextKey);
  }

  private _applyLockToSubtree(rootEl: HTMLElement): void {
    const kids = (rootEl as unknown as { children?: Iterable<HTMLElement> }).children;
    if (!kids) return;
    for (const child of Array.from(kids)) {
      const tag = (child.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        (child as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).disabled = true;
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
          (child as HTMLInputElement | HTMLTextAreaElement).readOnly = true;
        }
        child.setAttribute('aria-disabled', 'true');
      } else if (tag === 'BUTTON') {
        const tid = child.getAttribute('data-testid') ?? '';
        if (!ALLOWED_LOCKED_TESTIDS.has(tid)) {
          (child as HTMLButtonElement).disabled = true;
          child.setAttribute('aria-disabled', 'true');
        }
      }
      this._applyLockToSubtree(child);
    }
  }

  private _renderFull(structureKey: string): void {
    const prevScroll = this._scrollEl.scrollTop;
    this._structureKey = structureKey;
    this._liveSyncFns = [];
    this._scrollEl.innerHTML = '';

    const locked = this._store.isCreatorLocked;
    this._scrollEl.classList.toggle('smw-inspector-locked', locked);
    this._container.classList.toggle('smw-inspector-locked', locked);

    if (locked) {
      const lockBanner = document.createElement('div');
      lockBanner.className = 'smw-insp-lock-banner';
      lockBanner.setAttribute('data-testid', 'inspector-lock-banner');
      lockBanner.innerHTML = `${LOCK_ICON_SVG}<span>Read-Only · Locked to Creator</span>`;
      this._scrollEl.appendChild(lockBanner);
    }

    const sel = this._store.selection;
    if (sel.length === 0) {
      this._activeRef = null;
      this._renderCourseStudio();
    } else if (sel.length === 1) {
      this._activeRef = sel[0];
      this._renderSingleSelection(sel[0]);
    } else {
      this._activeRef = null;
      this._renderMultiSelection(sel);
    }

    if (locked) {
      this._applyLockToSubtree(this._scrollEl);
    }

    this._scrollEl.scrollTop = prevScroll;
  }

  // -------------------------------------------------------------------------
  // Single Entity Inspector
  // -------------------------------------------------------------------------

  private _renderSingleSelection(ref: EntityRef): void {
    const spec = ENTITY_CATALOG[ref.kind];
    const data = getEntityData(this._store.level, ref);
    if (!spec || data === null) {
      this._renderCourseStudio();
      return;
    }

    // Header
    const header = document.createElement('div');
    header.className = 'smw-insp-header';

    const badgeRow = document.createElement('div');
    badgeRow.className = 'smw-insp-title-row';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'smw-insp-icon';
    iconWrap.style.borderColor = spec.accentColor;
    iconWrap.innerHTML = spec.iconSvg;

    const titleWrap = document.createElement('div');
    titleWrap.className = 'smw-insp-title-text';
    const titleEl = document.createElement('div');
    titleEl.className = 'smw-insp-title';
    titleEl.textContent = spec.label;
    const subEl = document.createElement('div');
    subEl.className = 'smw-insp-sub';
    subEl.textContent = spec.singleton
      ? `${spec.category.toUpperCase()} · Singleton`
      : `${spec.category.toUpperCase()} · #${ref.index + 1}`;
    titleWrap.append(titleEl, subEl);
    badgeRow.append(iconWrap, titleWrap);

    const headerActions = document.createElement('div');
    headerActions.className = 'smw-insp-header-actions';

    const btnFocus = this._makeBtn('Focus', 'smw-btn smw-btn-xs', () => {
      this._opts.onUiClick?.();
      this._opts.onFocusEntity?.(this._activeRef ?? ref);
    });
    btnFocus.setAttribute('data-testid', 'insp-focus');

    const btnDup = this._makeBtn('Duplicate', 'smw-btn smw-btn-xs', () => {
      if (this._store.duplicateSelection(24).length > 0 && this._opts.onEntityAudioCue) {
        this._opts.onEntityAudioCue('place');
      } else {
        this._opts.onUiClick?.();
      }
    });
    btnDup.setAttribute('data-testid', 'insp-duplicate');
    if (spec.singleton) btnDup.disabled = true;

    const btnDel = this._makeBtn('Delete', 'smw-btn smw-btn-xs smw-btn-danger', () => {
      if (this._store.deleteSelection() > 0 && this._opts.onEntityAudioCue) {
        this._opts.onEntityAudioCue('erase');
      } else {
        this._opts.onUiClick?.();
      }
    });
    btnDel.setAttribute('data-testid', 'insp-delete');
    if (ref.kind === 'player_start') btnDel.disabled = true;

    headerActions.append(btnFocus, btnDup, btnDel);
    header.append(badgeRow, headerActions);
    this._scrollEl.appendChild(header);

    // Fields section
    const fieldsCard = document.createElement('div');
    fieldsCard.className = 'smw-insp-section';
    const secTitle = document.createElement('div');
    secTitle.className = 'smw-insp-section-title';
    secTitle.textContent = 'Parameters';
    fieldsCard.appendChild(secTitle);

    for (const field of spec.fields) {
      fieldsCard.appendChild(this._createEntityFieldControl(field));
    }

    if (ref.kind === 'spike_block' || (ref.kind === 'float_platform' && (data as { mode?: string }).mode === 'RAIL')) {
      const railCount = this._store.level.rails?.length ?? 0;
      const hint = document.createElement('div');
      hint.className = 'smw-field-help';
      hint.textContent =
        railCount > 0
          ? `Available rail indices: 0 .. ${railCount - 1}`
          : 'No Steel Rails placed yet - add a Rail or switch mode.';
      fieldsCard.appendChild(hint);
    }

    this._scrollEl.appendChild(fieldsCard);

    // Contextual Quick Actions
    const actionsCard = document.createElement('div');
    actionsCard.className = 'smw-insp-section';
    const actTitle = document.createElement('div');
    actTitle.className = 'smw-insp-section-title';
    actTitle.textContent = 'Quick Actions';
    actionsCard.appendChild(actTitle);

    const actionGrid = document.createElement('div');
    actionGrid.className = 'smw-quick-actions';

    if (supportsCoinArc(ref.kind)) {
      actionGrid.appendChild(this._makeCoinArcButton());
    }

    if (canSnapEntityToGround(ref.kind)) {
      const snapGroundBtn = this._makeBtn('Snap to Ground', 'smw-btn smw-btn-sm', () => {
        if (this._store.snapEntityToGround(this._activeRef ?? ref) && this._opts.onEntityAudioCue) {
          this._opts.onEntityAudioCue('assist');
        } else {
          this._opts.onUiClick?.();
        }
      });
      snapGroundBtn.setAttribute('data-testid', 'insp-snap-ground');
      actionGrid.appendChild(snapGroundBtn);
    }

    if (
      ref.kind === 'fish' ||
      ref.kind === 'faster_fish' ||
      ref.kind === 'blue_flame' ||
      ref.kind === 'fire_flame'
    ) {
      const snapGapBtn = this._makeBtn('Snap to Nearest Water Gap', 'smw-btn smw-btn-sm smw-btn-cyan', () => {
        if (this._store.snapEntityToNearestGap(this._activeRef ?? ref) && this._opts.onEntityAudioCue) {
          this._opts.onEntityAudioCue('assist');
        } else {
          this._opts.onUiClick?.();
        }
      });
      snapGapBtn.setAttribute('data-testid', 'insp-snap-gap');
      actionGrid.appendChild(snapGapBtn);
    }

    if (ref.kind === 'bridge') {
      const pierBtn = this._makeBtn('Add Twin Piers', 'smw-btn smw-btn-sm', () => {
        this._store.addTwinPiersForBridge(this._activeRef ?? ref);
        if (this._opts.onEntityAudioCue) this._opts.onEntityAudioCue('assist');
        else this._opts.onUiClick?.();
      });
      pierBtn.setAttribute('data-testid', 'insp-add-twin-piers');
      actionGrid.appendChild(pierBtn);
    }

    if (spec.hasPatrol) {
      const centerPatrolBtn = this._makeBtn('Center Patrol Range', 'smw-btn smw-btn-sm', () => {
        if (this._store.centerPatrolRange(this._activeRef ?? ref) && this._opts.onEntityAudioCue) {
          this._opts.onEntityAudioCue('assist');
        } else {
          this._opts.onUiClick?.();
        }
      });
      centerPatrolBtn.setAttribute('data-testid', 'insp-center-patrol');
      actionGrid.appendChild(centerPatrolBtn);
    }

    const playHereBtn = this._makeBtn('Playtest From Here', 'smw-btn smw-btn-sm smw-btn-emerald', () => {
      this._opts.onUiClick?.();
      const targetRef = this._activeRef ?? ref;
      const b = getEntityBoundsPx(this._store.level, targetRef);
      if (b) {
        const isPlat =
          targetRef.kind === 'platform_terrace' ||
          targetRef.kind === 'platform_pillar' ||
          targetRef.kind === 'bridge' ||
          targetRef.kind === 'float_platform';
        const px = Math.max(0, Math.round(b.x + Math.max(0, b.w * 0.5 - 16)));
        const py = isPlat
          ? Math.max(32, Math.min(FLOOR_Y, Math.round(b.y)))
          : Math.max(32, Math.min(FLOOR_Y, Math.round(b.y + b.h)));
        this._opts.onPlayFromCursor?.(px, py);
      } else {
        this._opts.onPlayFromCursor?.(this._store.level.player_start_x, this._store.level.player_start_y);
      }
    });
    playHereBtn.setAttribute('data-testid', 'insp-play-here');
    actionGrid.appendChild(playHereBtn);

    actionsCard.appendChild(actionGrid);
    this._scrollEl.appendChild(actionsCard);
  }

  private _createEntityFieldControl(field: InspectorFieldSpec): HTMLElement {
    const row = document.createElement('div');
    row.className = 'smw-field-row';
    row.title = field.help;

    const labelRow = document.createElement('div');
    labelRow.className = 'smw-field-label-row';
    const labelEl = document.createElement('label');
    labelEl.className = 'smw-field-label';
    labelEl.textContent = field.label;
    labelRow.appendChild(labelEl);
    row.appendChild(labelRow);

    const readCurrentVal = (): unknown => {
      const ref = this._activeRef;
      if (!ref) return undefined;
      const cur = getEntityData(this._store.level, ref);
      return getFieldValue(cur, field.path);
    };

    const applyValue = (rawVal: unknown) => {
      const ref = this._activeRef;
      if (!ref) return;
      const updated = this._store.updateEntity(ref, { [field.path]: rawVal });
      if (updated) {
        this._activeRef = updated;
        this._structureKey = this._computeStructureKey();
      }
    };

    if (field.type === 'select') {
      const select = document.createElement('select');
      select.className = 'smw-select';
      select.setAttribute('data-testid', `insp-field-${field.path}`);
      const options = field.options ?? [];
      const firstIsNum = options.some((o) => typeof o.value === 'number');
      for (const opt of options) {
        const optEl = document.createElement('option');
        optEl.value = String(opt.value);
        optEl.textContent = opt.label;
        select.appendChild(optEl);
      }
      const syncSelect = () => {
        const val = readCurrentVal();
        if (val !== undefined && document.activeElement !== select) {
          select.value = String(val);
        }
      };
      syncSelect();
      this._liveSyncFns.push(syncSelect);

      select.addEventListener('change', () => {
        this._opts.onUiClick?.();
        const parsed = firstIsNum ? Number(select.value) : select.value;
        applyValue(parsed);
      });
      row.appendChild(select);
    } else if (field.type === 'checkbox') {
      const checkWrap = document.createElement('label');
      checkWrap.className = 'smw-checkbox-wrap';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('data-testid', `insp-field-${field.path}`);
      const syncCheck = () => {
        cb.checked = Boolean(readCurrentVal());
      };
      syncCheck();
      this._liveSyncFns.push(syncCheck);
      cb.addEventListener('change', () => {
        this._opts.onUiClick?.();
        applyValue(cb.checked);
      });
      checkWrap.append(cb, document.createTextNode(field.help));
      row.appendChild(checkWrap);
    } else if (field.type === 'slider') {
      const ctrlWrap = document.createElement('div');
      ctrlWrap.className = 'smw-slider-pair';

      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'smw-range';
      if (field.min !== undefined) range.min = String(field.min);
      if (field.max !== undefined) range.max = String(field.max);
      if (field.step !== undefined) range.step = String(field.step);
      range.setAttribute('data-testid', `insp-slider-${field.path}`);

      const num = document.createElement('input');
      num.type = 'number';
      num.className = 'smw-input smw-input-num';
      if (field.min !== undefined) num.min = String(field.min);
      if (field.max !== undefined) num.max = String(field.max);
      if (field.step !== undefined) num.step = String(field.step);
      num.setAttribute('data-testid', `insp-field-${field.path}`);

      const syncSlider = () => {
        const val = Number(readCurrentVal() ?? 0);
        if (!Number.isFinite(val)) return;
        if (document.activeElement !== range) range.value = String(val);
        if (document.activeElement !== num) num.value = String(val);
      };
      syncSlider();
      this._liveSyncFns.push(syncSlider);

      range.addEventListener('pointerdown', () => {
        this._dragging = true;
        this._beginTx();
      });
      range.addEventListener('focus', () => this._beginTx());
      range.addEventListener('input', () => {
        this._beginTx();
        const v = Number(range.value);
        if (Number.isFinite(v)) {
          num.value = String(v);
          applyValue(v);
        }
      });
      range.addEventListener('change', () => {
        this._dragging = false;
        this._commitTx(field.label);
      });
      range.addEventListener('blur', () => {
        if (!this._dragging) this._commitTx(field.label);
      });

      num.addEventListener('focus', () => this._beginTx());
      num.addEventListener('input', () => {
        this._beginTx();
        const raw = num.value.trim();
        if (raw === '' || raw === '-') return;
        const v = Number(raw);
        if (Number.isFinite(v)) {
          range.value = String(clampVal(v, field.min, field.max));
          applyValue(v);
        }
      });
      num.addEventListener('change', () => {
        const v = Number(num.value);
        if (Number.isFinite(v)) {
          const clamped = clampVal(v, field.min, field.max);
          num.value = String(clamped);
          range.value = String(clamped);
          applyValue(clamped);
        }
        this._commitTx(field.label);
      });
      num.addEventListener('blur', () => this._commitTx(field.label));

      ctrlWrap.append(range, num);
      row.appendChild(ctrlWrap);
    } else {
      // 'number' or 'id'
      const num = document.createElement('input');
      num.type = 'number';
      num.className = 'smw-input';
      if (field.min !== undefined) num.min = String(field.min);
      if (field.max !== undefined) num.max = String(field.max);
      if (field.step !== undefined) num.step = String(field.step);
      num.setAttribute('data-testid', `insp-field-${field.path}`);

      const syncNum = () => {
        const val = readCurrentVal();
        if (val !== undefined && document.activeElement !== num) {
          num.value = String(val);
        }
      };
      syncNum();
      this._liveSyncFns.push(syncNum);

      num.addEventListener('focus', () => this._beginTx());
      num.addEventListener('input', () => {
        this._beginTx();
        const raw = num.value.trim();
        if (raw === '' || raw === '-') return;
        const v = Number(raw);
        if (Number.isFinite(v)) {
          applyValue(v);
        }
      });
      num.addEventListener('change', () => {
        const v = Number(num.value);
        if (Number.isFinite(v)) {
          const clamped = clampVal(v, field.min, field.max);
          num.value = String(clamped);
          applyValue(clamped);
        }
        this._commitTx(field.label);
      });
      num.addEventListener('blur', () => this._commitTx(field.label));
      row.appendChild(num);
    }

    const helpEl = document.createElement('div');
    helpEl.className = 'smw-field-help';
    helpEl.textContent = field.help;
    row.appendChild(helpEl);

    return row;
  }

  // -------------------------------------------------------------------------
  // Multi-Selection Batch Inspector
  // -------------------------------------------------------------------------

  private _renderMultiSelection(sel: EntityRef[]): void {
    const header = document.createElement('div');
    header.className = 'smw-insp-header';

    const badge = document.createElement('div');
    badge.className = 'smw-multi-badge';
    badge.setAttribute('data-testid', 'insp-multi-badge');
    badge.textContent = `${sel.length} Entities Selected`;

    const clearBtn = this._makeBtn('Clear', 'smw-btn smw-btn-xs', () => {
      this._opts.onUiClick?.();
      this._store.clearSelection();
    });
    const headerRow = document.createElement('div');
    headerRow.className = 'smw-insp-title-row';
    headerRow.append(badge, clearBtn);
    header.appendChild(headerRow);
    this._scrollEl.appendChild(header);

    // Nudge
    const nudgeSec = document.createElement('div');
    nudgeSec.className = 'smw-insp-section';
    nudgeSec.innerHTML = `<div class="smw-insp-section-title">Batch Nudge (16px)</div>`;
    const nudgeGrid = document.createElement('div');
    nudgeGrid.className = 'smw-btn-grid-2';
    nudgeGrid.append(
      this._makeBtn('X -16', 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._store.nudgeSelection(-16, 0);
      }),
      this._makeBtn('X +16', 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._store.nudgeSelection(16, 0);
      }),
      this._makeBtn('Y -16', 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._store.nudgeSelection(0, -16);
      }),
      this._makeBtn('Y +16', 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._store.nudgeSelection(0, 16);
      }),
    );
    nudgeSec.appendChild(nudgeGrid);
    this._scrollEl.appendChild(nudgeSec);

    // Align
    const alignSec = document.createElement('div');
    alignSec.className = 'smw-insp-section';
    alignSec.innerHTML = `<div class="smw-insp-section-title">Align Selection</div>`;
    const alignGrid = document.createElement('div');
    alignGrid.className = 'smw-align-grid';
    const alignModes: Array<{ mode: 'left' | 'center' | 'right' | 'top' | 'bottom'; label: string }> = [
      { mode: 'left', label: 'Left' },
      { mode: 'center', label: 'Center' },
      { mode: 'right', label: 'Right' },
      { mode: 'top', label: 'Top' },
      { mode: 'bottom', label: 'Bottom' },
    ];
    for (const a of alignModes) {
      const b = this._makeBtn(a.label, 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._store.alignSelection(a.mode);
      });
      b.setAttribute('data-testid', `insp-align-${a.mode}`);
      alignGrid.appendChild(b);
    }
    alignSec.appendChild(alignGrid);
    this._scrollEl.appendChild(alignSec);

    // Transform & Actions
    const opsSec = document.createElement('div');
    opsSec.className = 'smw-insp-section';
    opsSec.innerHTML = `<div class="smw-insp-section-title">Batch Operations</div>`;
    const opsCol = document.createElement('div');
    opsCol.className = 'smw-quick-actions';

    const btnDist = this._makeBtn('Distribute Horizontally', 'smw-btn smw-btn-sm', () => {
      this._store.distributeSelectionHoriz();
      if (this._opts.onEntityAudioCue) this._opts.onEntityAudioCue('assist');
      else this._opts.onUiClick?.();
    });
    btnDist.setAttribute('data-testid', 'insp-distribute-h');
    if (sel.length < 3) btnDist.disabled = true;

    const btnMirror = this._makeBtn('Mirror Horizontally', 'smw-btn smw-btn-sm', () => {
      this._store.mirrorSelectionHoriz();
      if (this._opts.onEntityAudioCue) this._opts.onEntityAudioCue('assist');
      else this._opts.onUiClick?.();
    });
    btnMirror.setAttribute('data-testid', 'insp-mirror-h');

    const btnDup = this._makeBtn('Duplicate Selection', 'smw-btn smw-btn-sm', () => {
      if (this._store.duplicateSelection(24).length > 0 && this._opts.onEntityAudioCue) {
        this._opts.onEntityAudioCue('place');
      } else {
        this._opts.onUiClick?.();
      }
    });
    btnDup.setAttribute('data-testid', 'insp-dup-multi');

    const btnDel = this._makeBtn('Delete Selection', 'smw-btn smw-btn-sm smw-btn-danger', () => {
      if (this._store.deleteSelection() > 0 && this._opts.onEntityAudioCue) {
        this._opts.onEntityAudioCue('erase');
      } else {
        this._opts.onUiClick?.();
      }
    });
    btnDel.setAttribute('data-testid', 'insp-del-multi');

    if (sel.some((r) => supportsCoinArc(r.kind))) {
      opsCol.appendChild(this._makeCoinArcButton('insp-coin-arc-multi'));
    }
    opsCol.append(btnDist, btnMirror, btnDup, btnDel);
    opsSec.appendChild(opsCol);
    this._scrollEl.appendChild(opsSec);
  }

  // -------------------------------------------------------------------------
  // No Selection: Course Rules & Physics Studio
  // -------------------------------------------------------------------------

  private _renderCourseStudio(): void {
    const tabBar = document.createElement('div');
    tabBar.className = 'smw-insp-tabs';

    const tabRules = this._makeBtn('Course Rules', `smw-tab-btn${this._courseTab === 'rules' ? ' active' : ''}`, () => {
      this._opts.onUiClick?.();
      if (this._courseTab !== 'rules') {
        this._courseTab = 'rules';
        this._renderFull(this._computeStructureKey());
      }
    });
    tabRules.setAttribute('data-testid', 'insp-tab-rules');

    const tabPhys = this._makeBtn(
      'Physics & Camera',
      `smw-tab-btn${this._courseTab === 'physics' ? ' active' : ''}`,
      () => {
        this._opts.onUiClick?.();
        if (this._courseTab !== 'physics') {
          this._courseTab = 'physics';
          this._renderFull(this._computeStructureKey());
        }
      },
    );
    tabPhys.setAttribute('data-testid', 'insp-tab-physics');

    tabBar.append(tabRules, tabPhys);
    this._scrollEl.appendChild(tabBar);

    if (this._courseTab === 'rules') {
      this._renderCourseRulesTab();
    } else {
      this._renderPhysicsStudioTab();
    }
  }

  private _renderCourseRulesTab(): void {
    const identitySec = document.createElement('div');
    identitySec.className = 'smw-insp-section';
    identitySec.innerHTML = `<div class="smw-insp-section-title">Stage Identity</div>`;

    // Name
    identitySec.appendChild(this._createMetaTextInput('name', 'Course Name', 'text', 'Display title in HUD and Share packages.'));
    // Creator Name (optional)
    const vaultAuthor = getCreatorDisplayName();
    identitySec.appendChild(
      this._createMetaTextInput(
        'creatorName',
        'Creator Name',
        'text',
        vaultAuthor ? `Creator credit (default: ${vaultAuthor})` : 'Optional creator credit (e.g. Chef Mango)',
      ),
    );
    // Phase Code + World row
    const pairRow = document.createElement('div');
    pairRow.className = 'smw-btn-grid-2';
    pairRow.appendChild(this._createMetaTextInput('phaseCode', 'Phase Code', 'text', 'e.g. 1-1 or C-1'));
    pairRow.appendChild(this._createMetaNumberInput('world', 'World', 1, 99, 1, 'Campaign world number.'));
    identitySec.appendChild(pairRow);

    // Description
    identitySec.appendChild(
      this._createMetaTextInput('description', 'Course Description', 'textarea', 'Stage overview, mechanics, and secrets.'),
    );

    // Interactive Difficulty Stars (1..5)
    const diffRow = document.createElement('div');
    diffRow.className = 'smw-field-row';
    const diffLabel = document.createElement('label');
    diffLabel.className = 'smw-field-label';
    diffLabel.textContent = 'Difficulty Rating';
    const starsWrap = document.createElement('div');
    starsWrap.className = 'smw-stars-picker';
    const starBtns: HTMLButtonElement[] = [];
    for (let s = 1; s <= 5; s++) {
      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = 'smw-star-btn';
      starBtn.setAttribute('data-testid', `meta-difficulty-${s}`);
      starBtn.setAttribute('aria-label', `${s} star${s === 1 ? '' : 's'}`);
      starBtn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18"><polygon points="12,2.5 15,8.5 21.5,9.3 16.7,13.9 18,20.5 12,17.2 6,20.5 7.3,13.9 2.5,9.3 9,8.5"/></svg>`;
      starBtn.addEventListener('click', () => {
        this._opts.onUiClick?.();
        this._store.updateLevelMeta({ difficulty: s as 1 | 2 | 3 | 4 | 5 });
      });
      starBtns.push(starBtn);
      starsWrap.appendChild(starBtn);
    }
    const syncStars = () => {
      const cur = Number(this._store.level.difficulty ?? 1);
      starBtns.forEach((btn, idx) => {
        btn.classList.toggle('active', idx + 1 <= cur);
      });
    };
    syncStars();
    this._liveSyncFns.push(syncStars);
    diffRow.append(diffLabel, starsWrap);
    identitySec.appendChild(diffRow);

    this._scrollEl.appendChild(identitySec);

    // Lighting Mood Gradient Cards (5 moods)
    const moodSec = document.createElement('div');
    moodSec.className = 'smw-insp-section';
    moodSec.innerHTML = `<div class="smw-insp-section-title">Atmosphere & Sky Mood</div>`;
    const moodGrid = document.createElement('div');
    moodGrid.className = 'smw-mood-grid';
    const moodCards = new Map<LightingPreset, HTMLButtonElement>();
    for (const preset of LIGHTING_ORDER) {
      const meta = LIGHTING_MOOD_META[preset];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'smw-mood-card';
      card.setAttribute('data-testid', `mood-card-${preset}`);
      card.title = meta.description;
      const swatch = document.createElement('span');
      swatch.className = 'smw-mood-swatch';
      swatch.style.background = meta.gradientCss;
      const nameSpan = document.createElement('span');
      nameSpan.className = 'smw-mood-name';
      nameSpan.textContent = meta.label;
      card.append(swatch, nameSpan);
      card.addEventListener('click', () => {
        this._opts.onUiClick?.();
        this._store.setLightingPreset(preset);
      });
      moodCards.set(preset, card);
      moodGrid.appendChild(card);
    }
    const syncMood = () => {
      const cur = this._store.level.defaultLighting ?? 'sunny';
      moodCards.forEach((btn, key) => btn.classList.toggle('active', key === cur));
    };
    syncMood();
    this._liveSyncFns.push(syncMood);
    moodSec.appendChild(moodGrid);
    this._scrollEl.appendChild(moodSec);

    // Course Dimensions, Par Time, Spawn & Rules
    const rulesSec = document.createElement('div');
    rulesSec.className = 'smw-insp-section';
    rulesSec.innerHTML = `<div class="smw-insp-section-title">Course Rules & Spawn</div>`;

    // screen_count (2..20) slider + number
    rulesSec.appendChild(this._createMetaSlider('screen_count', 'Course Length (Screens)', 2, 20, 1, 'Each screen = 400px (8.33m).'));

    // par_time + Auto-Estimate button
    const parRow = document.createElement('div');
    parRow.className = 'smw-field-row';
    const parHeader = document.createElement('div');
    parHeader.className = 'smw-field-label-row';
    const parLabel = document.createElement('label');
    parLabel.className = 'smw-field-label';
    parLabel.textContent = 'Par Time (sec)';
    const autoParBtn = this._makeBtn('Auto-Estimate', 'smw-chip-btn', () => {
      this._opts.onUiClick?.();
      this._store.applyEstimatedParTime();
    });
    autoParBtn.setAttribute('data-testid', 'btn-auto-par-time');
    parHeader.append(parLabel, autoParBtn);
    const parInput = document.createElement('input');
    parInput.type = 'number';
    parInput.className = 'smw-input';
    parInput.min = '10';
    parInput.max = '600';
    parInput.step = '1';
    parInput.setAttribute('data-testid', 'meta-par-time');
    const syncPar = () => {
      if (document.activeElement !== parInput) {
        parInput.value = String(this._store.level.par_time);
      }
      autoParBtn.textContent = `Auto-Estimate (${this._store.analytics.estimatedParSec}s)`;
    };
    syncPar();
    this._liveSyncFns.push(syncPar);
    parInput.addEventListener('focus', () => this._beginTx());
    parInput.addEventListener('input', () => {
      this._beginTx();
      const v = Number(parInput.value);
      if (Number.isFinite(v) && v >= 5) {
        this._store.updateLevelMeta({ par_time: v });
      }
    });
    parInput.addEventListener('change', () => this._commitTx('par_time'));
    parInput.addEventListener('blur', () => this._commitTx('par_time'));
    parRow.append(parHeader, parInput);
    rulesSec.appendChild(parRow);

    // Spawn X / Y
    const spawnPair = document.createElement('div');
    spawnPair.className = 'smw-btn-grid-2';
    spawnPair.appendChild(this._createMetaNumberInput('player_start_x', 'Spawn X (px)', 0, 9600, 8, 'Mango spawn horizontal px.'));
    spawnPair.appendChild(this._createMetaNumberInput('player_start_y', 'Spawn Y (px)', 32, 252, 4, 'Mango spawn feet Y (252=floor).'));
    rulesSec.appendChild(spawnPair);

    // Hearts / Lives
    const vitalityPair = document.createElement('div');
    vitalityPair.className = 'smw-btn-grid-2';
    vitalityPair.appendChild(this._createMetaNumberInput('initial_hearts', 'Initial Hearts', 1, 5, 1, 'Starting HP hearts.'));
    vitalityPair.appendChild(this._createMetaNumberInput('initial_lives', 'Initial Lives', 1, 99, 1, 'Starting life stock.'));
    rulesSec.appendChild(vitalityPair);

    // Score Per Life / Coin Score
    const scorePair = document.createElement('div');
    scorePair.className = 'smw-btn-grid-2';
    scorePair.appendChild(this._createMetaNumberInput('coin_score', 'Coin Score', 10, 1000, 10, 'Points per coin.'));
    scorePair.appendChild(this._createMetaNumberInput('score_per_life', 'Score Per 1-UP', 100, 10000, 100, 'Points per extra life.'));
    rulesSec.appendChild(scorePair);

    this._scrollEl.appendChild(rulesSec);
  }

  private _createMetaTextInput(
    key: 'name' | 'phaseCode' | 'description' | 'creatorName',
    label: string,
    kind: 'text' | 'textarea',
    help: string,
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'smw-field-row';
    const lbl = document.createElement('label');
    lbl.className = 'smw-field-label';
    lbl.textContent = label;
    const el = kind === 'textarea' ? document.createElement('textarea') : document.createElement('input');
    if (el instanceof HTMLInputElement) el.type = 'text';
    if (el instanceof HTMLTextAreaElement) el.rows = 3;
    if (key === 'creatorName') el.maxLength = 80;
    el.className = kind === 'textarea' ? 'smw-textarea' : 'smw-input';
    el.placeholder = help;
    el.setAttribute('data-testid', `meta-${key}`);

    const sync = () => {
      if (document.activeElement !== el) {
        el.value = String((this._store.level[key] as string | undefined) ?? '');
      }
    };
    sync();
    this._liveSyncFns.push(sync);

    const applyCreatorName = (commit: boolean) => {
      const raw = el.value.slice(0, 80);
      const nextVal = commit ? raw.trim() : raw;
      if (commit && el.value !== nextVal) {
        el.value = nextVal;
      }
      this._store.updateLevelMeta({ creatorName: nextVal });
      setCreatorDisplayName(nextVal);
    };

    el.addEventListener('focus', () => this._beginTx());
    el.addEventListener('input', () => {
      if (this._store.isCreatorLocked) return;
      this._beginTx();
      if (key === 'creatorName') {
        applyCreatorName(false);
      } else {
        this._store.updateLevelMeta({ [key]: el.value } as Partial<LevelData>);
      }
    });
    el.addEventListener('change', () => {
      if (this._store.isCreatorLocked) return;
      if (key === 'creatorName') applyCreatorName(true);
      this._commitTx(label);
    });
    el.addEventListener('blur', () => {
      if (this._store.isCreatorLocked) return;
      if (key === 'creatorName') applyCreatorName(true);
      this._commitTx(label);
    });

    row.append(lbl, el);
    return row;
  }

  private _createMetaNumberInput(
    key: 'world' | 'player_start_x' | 'player_start_y' | 'initial_hearts' | 'initial_lives' | 'score_per_life' | 'coin_score',
    label: string,
    min: number,
    max: number,
    step: number,
    help: string,
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'smw-field-row';
    row.title = help;
    const lbl = document.createElement('label');
    lbl.className = 'smw-field-label';
    lbl.textContent = label;
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'smw-input';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.setAttribute('data-testid', `meta-${key}`);

    const sync = () => {
      if (document.activeElement !== input) {
        input.value = String(this._store.level[key] ?? min);
      }
    };
    sync();
    this._liveSyncFns.push(sync);

    input.addEventListener('focus', () => this._beginTx());
    input.addEventListener('input', () => {
      this._beginTx();
      const raw = input.value.trim();
      if (raw === '' || raw === '-') return;
      const v = Number(raw);
      if (Number.isFinite(v)) {
        this._store.updateLevelMeta({ [key]: v } as Partial<LevelData>);
      }
    });
    input.addEventListener('change', () => {
      const v = Number(input.value);
      if (Number.isFinite(v)) {
        const clamped = clampVal(v, min, max);
        input.value = String(clamped);
        this._store.updateLevelMeta({ [key]: clamped } as Partial<LevelData>);
      }
      this._commitTx(label);
    });
    input.addEventListener('blur', () => this._commitTx(label));

    row.append(lbl, input);
    return row;
  }

  private _createMetaSlider(
    key: 'screen_count',
    label: string,
    min: number,
    max: number,
    step: number,
    help: string,
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'smw-field-row';
    row.title = help;
    const lbl = document.createElement('label');
    lbl.className = 'smw-field-label';
    lbl.textContent = label;
    const wrap = document.createElement('div');
    wrap.className = 'smw-slider-pair';

    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'smw-range';
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);

    const num = document.createElement('input');
    num.type = 'number';
    num.className = 'smw-input smw-input-num';
    num.min = String(min);
    num.max = String(max);
    num.step = String(step);
    num.setAttribute('data-testid', `meta-${key}`);

    const sync = () => {
      const val = Number(this._store.level[key] ?? min);
      if (document.activeElement !== range) range.value = String(val);
      if (document.activeElement !== num) num.value = String(val);
    };
    sync();
    this._liveSyncFns.push(sync);

    range.addEventListener('pointerdown', () => {
      this._dragging = true;
      this._beginTx();
    });
    range.addEventListener('input', () => {
      this._beginTx();
      const v = clampVal(Number(range.value), min, max);
      num.value = String(v);
      this._store.updateLevelMeta({ [key]: v } as Partial<LevelData>);
    });
    range.addEventListener('change', () => {
      this._dragging = false;
      this._commitTx(label);
    });

    num.addEventListener('focus', () => this._beginTx());
    num.addEventListener('input', () => {
      this._beginTx();
      const v = Number(num.value);
      if (Number.isFinite(v) && v >= min) {
        const clamped = clampVal(v, min, max);
        range.value = String(clamped);
        this._store.updateLevelMeta({ [key]: clamped } as Partial<LevelData>);
      }
    });
    num.addEventListener('change', () => {
      const v = clampVal(Number(num.value) || min, min, max);
      num.value = String(v);
      range.value = String(v);
      this._store.updateLevelMeta({ [key]: v } as Partial<LevelData>);
      this._commitTx(label);
    });
    num.addEventListener('blur', () => this._commitTx(label));

    wrap.append(range, num);
    const helpEl = document.createElement('div');
    helpEl.className = 'smw-field-help';
    helpEl.textContent = help;
    row.append(lbl, wrap, helpEl);
    return row;
  }

  private _renderPhysicsStudioTab(): void {
    // Presets
    const presetSec = document.createElement('div');
    presetSec.className = 'smw-insp-section';
    const presetHeader = document.createElement('div');
    presetHeader.className = 'smw-insp-section-title-row';
    presetHeader.innerHTML = `<span class="smw-insp-section-title">Feel Presets</span>`;
    const resetBtn = this._makeBtn('Reset All to Defaults', 'smw-chip-btn smw-chip-warn', () => {
      this._opts.onUiClick?.();
      this._store.resetAllPhysics();
    });
    resetBtn.setAttribute('data-testid', 'btn-reset-physics');
    presetHeader.appendChild(resetBtn);
    presetSec.appendChild(presetHeader);

    const pillsWrap = document.createElement('div');
    pillsWrap.className = 'smw-preset-pills';
    const presetBtns = new Map<string, HTMLButtonElement>();
    for (const preset of PHYSICS_PRESETS) {
      const pill = this._makeBtn(preset.name, 'smw-preset-pill', () => {
        this._opts.onUiClick?.();
        this._store.applyPhysicsPreset(preset.id);
      });
      pill.title = preset.tagline;
      pill.setAttribute('data-testid', `physics-preset-${preset.id}`);
      presetBtns.set(preset.id, pill);
      pillsWrap.appendChild(pill);
    }
    const syncPresetPills = () => {
      const phys = this._store.level.physics || {};
      const allAuto = PHYSICS_FIELD_SPECS.every((s) => Number(phys[s.key] ?? -1) < 0);
      for (const preset of PHYSICS_PRESETS) {
        const matchesExact = PHYSICS_FIELD_SPECS.every((s) => {
          const cur = Number(phys[s.key] ?? -1);
          const eff = cur < 0 ? s.defaultVal : cur;
          return approxEq(eff, preset.values[s.key]);
        });
        const active = preset.id === 'classic_mango' ? allAuto || matchesExact : matchesExact;
        presetBtns.get(preset.id)?.classList.toggle('active', active);
      }
    };
    syncPresetPills();
    this._liveSyncFns.push(syncPresetPills);
    presetSec.appendChild(pillsWrap);
    this._scrollEl.appendChild(presetSec);

    // Jump Envelope Comparison SVG (Default Sprint vs Custom Overrides)
    const graphSec = document.createElement('div');
    graphSec.className = 'smw-insp-section';

    const graphHeader = document.createElement('div');
    graphHeader.className = 'smw-insp-section-title-row';
    graphHeader.innerHTML = `<span class="smw-insp-section-title">Jump Envelope</span>`;

    const legendRow = document.createElement('div');
    legendRow.style.display = 'flex';
    legendRow.style.alignItems = 'center';
    legendRow.style.gap = '8px';
    legendRow.style.fontSize = '10px';
    legendRow.style.color = 'var(--smw-text-soft)';
    legendRow.innerHTML =
      `<span style="display:inline-flex;align-items:center;gap:3px;"><span style="width:11px;border-top:1.8px dashed #3ce6d2;display:inline-block;"></span>Default</span>` +
      `<span style="display:inline-flex;align-items:center;gap:3px;"><span style="width:11px;border-top:2px solid #ffb938;display:inline-block;"></span>Custom</span>` +
      `<span style="display:inline-flex;align-items:center;gap:3px;"><span style="width:10px;border-top:1.5px dotted #a78bfa;display:inline-block;"></span>Glide</span>`;
    graphHeader.appendChild(legendRow);

    const svgHost = document.createElement('div');
    svgHost.style.width = '100%';

    const metricsBar = document.createElement('div');
    metricsBar.setAttribute('data-testid', 'physics-graph-metrics');
    metricsBar.style.display = 'flex';
    metricsBar.style.flexWrap = 'wrap';
    metricsBar.style.justifyContent = 'space-between';
    metricsBar.style.gap = '4px 8px';
    metricsBar.style.fontFamily = 'var(--smw-mono)';
    metricsBar.style.fontSize = '10.5px';
    metricsBar.style.fontVariantNumeric = 'tabular-nums';
    metricsBar.style.color = 'var(--smw-text)';

    const syncComparisonGraph = () => {
      const curves = computePhysicsJumpCurves(this._store.level.physics || {});
      svgHost.innerHTML = buildJumpComparisonSvgMarkup(curves);
      const svgEl = svgHost.children[0] as HTMLElement | undefined;
      if (svgEl) {
        svgEl.setAttribute('data-testid', 'physics-comparison-graph');
      }

      const reachDeltaTiles = curves.customReachTiles - curves.defaultReachTiles;
      const deltaSign = reachDeltaTiles > 0.01 ? '+' : '';
      const deltaColor =
        Math.abs(reachDeltaTiles) < 0.02
          ? 'var(--smw-text-soft)'
          : reachDeltaTiles > 0
            ? '#4ade80'
            : '#f87171';
      const deltaStr =
        Math.abs(reachDeltaTiles) < 0.02
          ? '0.0t'
          : `${deltaSign}${reachDeltaTiles.toFixed(1)}t`;

      metricsBar.innerHTML =
        `<span>Max H: <strong>${curves.customMaxHeightTiles.toFixed(1)}t</strong> <span style="color:var(--smw-text-dim)">(${curves.customMaxHeightPx}px)</span></span>` +
        `<span>Reach: <strong>${curves.customReachTiles.toFixed(1)}t</strong> <span style="color:${deltaColor}">(${deltaStr})</span></span>` +
        `<span style="color:var(--smw-text-soft)">Walk ${(curves.customWalkReachPx / TILE_SIZE).toFixed(1)}t · Glide ${curves.customGlideReachTiles.toFixed(1)}t</span>`;
    };
    syncComparisonGraph();
    this._liveSyncFns.push(syncComparisonGraph);

    graphSec.append(graphHeader, svgHost, metricsBar);
    this._scrollEl.appendChild(graphSec);

    // 11 Physics Override Sliders + Auto (-1) Chips
    const slidersSec = document.createElement('div');
    slidersSec.className = 'smw-insp-section';
    slidersSec.innerHTML = `<div class="smw-insp-section-title">Custom Physics & Camera (11 Parameters)</div>`;

    for (const spec of PHYSICS_FIELD_SPECS) {
      const row = document.createElement('div');
      row.className = 'smw-field-row';
      row.title = spec.description;

      const labelRow = document.createElement('div');
      labelRow.className = 'smw-field-label-row';
      const lbl = document.createElement('label');
      lbl.className = 'smw-field-label';
      lbl.textContent = `${spec.label} (${spec.unit})`;

      const autoChip = document.createElement('button');
      autoChip.type = 'button';
      autoChip.className = 'smw-chip-btn';
      autoChip.textContent = 'Auto (-1)';
      autoChip.setAttribute('data-testid', `physics-auto-${spec.key}`);
      labelRow.append(lbl, autoChip);

      const pair = document.createElement('div');
      pair.className = 'smw-slider-pair';

      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'smw-range';
      range.min = String(spec.min);
      range.max = String(spec.max);
      range.step = String(spec.step);
      range.setAttribute('data-testid', `physics-slider-${spec.key}`);

      const num = document.createElement('input');
      num.type = 'number';
      num.className = 'smw-input smw-input-num';
      num.min = String(spec.min);
      num.max = String(spec.max);
      num.step = String(spec.step);
      num.setAttribute('data-testid', `physics-input-${spec.key}`);

      const readRaw = (): number => {
        const val = this._store.level.physics?.[spec.key as keyof LevelPhysicsOverrides];
        return typeof val === 'number' && Number.isFinite(val) ? val : -1;
      };

      const syncField = () => {
        const raw = readRaw();
        const isAuto = raw < 0;
        const effective = isAuto ? spec.defaultVal : raw;
        autoChip.classList.toggle('active', isAuto);
        row.classList.toggle('is-auto', isAuto);
        if (document.activeElement !== range) range.value = String(effective);
        if (document.activeElement !== num) num.value = String(effective);
      };
      syncField();
      this._liveSyncFns.push(syncField);

      autoChip.addEventListener('click', () => {
        this._opts.onUiClick?.();
        const raw = readRaw();
        this._store.setPhysicsOverride(spec.key, raw < 0 ? spec.defaultVal : -1);
      });

      range.addEventListener('pointerdown', () => {
        this._dragging = true;
        this._beginTx();
      });
      range.addEventListener('input', () => {
        this._beginTx();
        const v = Number(range.value);
        if (Number.isFinite(v)) {
          num.value = String(v);
          this._store.setPhysicsOverride(spec.key, v);
        }
      });
      range.addEventListener('change', () => {
        this._dragging = false;
        this._commitTx(spec.label);
      });

      num.addEventListener('focus', () => this._beginTx());
      num.addEventListener('input', () => {
        this._beginTx();
        const rawStr = num.value.trim();
        if (rawStr === '' || rawStr === '-') return;
        const v = Number(rawStr);
        if (Number.isFinite(v) && v >= 0) {
          range.value = String(clampVal(v, spec.min, spec.max));
          this._store.setPhysicsOverride(spec.key, v);
        }
      });
      num.addEventListener('change', () => {
        const v = Number(num.value);
        if (Number.isFinite(v)) {
          if (v < 0) {
            this._store.setPhysicsOverride(spec.key, -1);
          } else {
            const clamped = clampVal(v, spec.min, spec.max);
            num.value = String(clamped);
            range.value = String(clamped);
            this._store.setPhysicsOverride(spec.key, clamped);
          }
        }
        this._commitTx(spec.label);
      });
      num.addEventListener('blur', () => this._commitTx(spec.label));

      pair.append(range, num);
      const helpEl = document.createElement('div');
      helpEl.className = 'smw-field-help';
      helpEl.textContent = spec.description;

      row.append(labelRow, pair, helpEl);
      slidersSec.appendChild(row);
    }

    this._scrollEl.appendChild(slidersSec);
  }

  private _makeCoinArcButton(testId = 'insp-coin-arc'): HTMLButtonElement {
    const btn = this._makeBtn('Coin Arc Above', 'smw-btn smw-btn-sm smw-btn-amber', () => {
      const added = this._store.generateCoinArcForSelection();
      if (added > 0) {
        if (this._opts.onEntityAudioCue) this._opts.onEntityAudioCue('assist');
        else this._opts.onUiClick?.();
        this._opts.onToast?.(`Added ${added} coin(s) in parabolic arc`, 'ok');
      } else {
        this._opts.onUiClick?.();
        this._opts.onToast?.('Coins already present along selection arc', 'default');
      }
    });
    btn.setAttribute('data-testid', testId);
    return btn;
  }

  private _makeBtn(label: string, className: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  dispose(): void {
    this._disposed = true;
    this._commitTx('dispose');
    window.removeEventListener('pointerup', this._onWindowPointerUp);
    window.removeEventListener('pointercancel', this._onWindowPointerUp);
    this._unsub?.();
    this._unsub = null;
    this._liveSyncFns = [];
    this._scrollEl.remove();
  }
}

export default PropertyInspector;
