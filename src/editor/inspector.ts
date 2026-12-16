/**
 * Dynamic Property Inspector, Multi-Selection Batch Bar, and Course & Physics Studio
 * for Super Mango Whimsy Studio.
 */
import {
  BRIDGE_TILE_W,
  FLOOR_GAP_W,
  FLOOR_Y,
  SAW_DISPLAY_H,
  SPIKE_TILE_H,
  TILE_SIZE,
  platformTopY,
} from '../level/coordinates';
import type { LevelData, LevelPhysicsOverrides, LightingPreset, PlatformData } from '../level/types';
import {
  ENTITY_CATALOG,
  LIGHTING_MOOD_META,
  PHYSICS_FIELD_SPECS,
  PHYSICS_PRESETS,
  type InspectorFieldSpec,
} from './catalog';
import {
  EditorStore,
  type EntityRef,
  getEntityBoundsPx,
  getEntityData,
} from './state';

export interface PropertyInspectorOptions {
  onFocusEntity?: (ref: EntityRef) => void;
  onPlayFromCursor?: (xPx: number, yPx: number) => void;
  onUiClick?: () => void;
}

const LIGHTING_ORDER: readonly LightingPreset[] = [
  'sunny',
  'misty_dawn',
  'golden_hour',
  'twilight_dusk',
  'alpenglow_sunset',
];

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
    if (!this._txActive) {
      this._txActive = true;
      this._store.beginTransaction();
    }
  }

  private _commitTx(label?: string): void {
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
    const sel = this._store.selection;
    if (sel.length === 0) {
      return `none:${this._courseTab}`;
    }
    if (sel.length > 1) {
      return `multi:${sel.length}`;
    }
    const ref = sel[0];
    if (ref.kind === 'float_platform') {
      const data = getEntityData(this._store.level, ref) as { mode?: string } | null;
      return `single:${ref.kind}:${ref.index}:${String(data?.mode ?? '')}`;
    }
    return `single:${ref.kind}:${ref.index}`;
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

  private _renderFull(structureKey: string): void {
    const prevScroll = this._scrollEl.scrollTop;
    this._structureKey = structureKey;
    this._liveSyncFns = [];
    this._scrollEl.innerHTML = '';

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
      this._opts.onUiClick?.();
      this._store.duplicateSelection(24);
    });
    btnDup.setAttribute('data-testid', 'insp-duplicate');
    if (spec.singleton) btnDup.disabled = true;

    const btnDel = this._makeBtn('Delete', 'smw-btn smw-btn-xs smw-btn-danger', () => {
      this._opts.onUiClick?.();
      this._store.deleteSelection();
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

    if (this._canSnapToGround(ref.kind)) {
      const snapGroundBtn = this._makeBtn('Snap to Ground', 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._snapEntityToGround(this._activeRef ?? ref);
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
        this._opts.onUiClick?.();
        this._snapEntityToNearestGap(this._activeRef ?? ref);
      });
      snapGapBtn.setAttribute('data-testid', 'insp-snap-gap');
      actionGrid.appendChild(snapGapBtn);
    }

    if (ref.kind === 'bridge') {
      const pierBtn = this._makeBtn('Add Twin Piers', 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._addTwinPiersForBridge(this._activeRef ?? ref);
      });
      pierBtn.setAttribute('data-testid', 'insp-add-twin-piers');
      actionGrid.appendChild(pierBtn);
    }

    if (spec.hasPatrol) {
      const centerPatrolBtn = this._makeBtn('Center Patrol Range', 'smw-btn smw-btn-sm', () => {
        this._opts.onUiClick?.();
        this._centerPatrolRange(this._activeRef ?? ref);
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

  private _canSnapToGround(kind: EntityRef['kind']): boolean {
    return (
      kind === 'player_start' ||
      kind === 'last_star' ||
      kind === 'checkpoint' ||
      kind === 'coin' ||
      kind === 'star_yellow' ||
      kind === 'star_green' ||
      kind === 'star_red' ||
      kind === 'wonder_coin' ||
      kind === 'wonder_bud' ||
      kind === 'wonder_flower' ||
      kind === 'wonder_seed' ||
      kind === 'secret_stash' ||
      kind === 'spike_row' ||
      kind === 'circular_saw' ||
      kind === 'bridge' ||
      kind === 'float_platform'
    );
  }

  private _surfaceYBelowX(xPx: number): number {
    let bestY = FLOOR_Y;
    for (const p of this._store.level.platforms || []) {
      const px = Number(p.x ?? 0);
      const pw = Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE;
      if (xPx >= px && xPx <= px + pw) {
        const topY = platformTopY(Math.max(1, Number(p.tile_height ?? 1)));
        if (topY < bestY) bestY = topY;
      }
    }
    return bestY;
  }

  private _snapEntityToGround(ref: EntityRef): void {
    const b = getEntityBoundsPx(this._store.level, ref);
    if (!b) return;
    const cx = b.x + b.w * 0.5;
    const surfY = this._surfaceYBelowX(cx);
    let nextY = surfY;
    switch (ref.kind) {
      case 'player_start':
      case 'checkpoint':
      case 'secret_stash':
      case 'bridge':
        nextY = surfY;
        break;
      case 'circular_saw':
        nextY = surfY - SAW_DISPLAY_H;
        break;
      case 'spike_row':
        nextY = surfY - SPIKE_TILE_H;
        break;
      case 'wonder_bud':
        nextY = surfY - 20;
        break;
      case 'wonder_flower':
      case 'wonder_seed':
        nextY = surfY - 36;
        break;
      case 'float_platform':
        nextY = surfY - 18;
        break;
      default:
        // collectibles & stars sit cleanly 28px above terrain top
        nextY = surfY - 28;
        break;
    }
    this._store.updateEntity(ref, { y: Math.max(16, Math.min(FLOOR_Y, Math.round(nextY))) });
  }

  private _snapEntityToNearestGap(ref: EntityRef): void {
    const gaps = this._store.level.floor_gaps || [];
    if (gaps.length === 0) return;
    const data = getEntityData(this._store.level, ref) as { x?: number } | null;
    const curX = Number(data?.x ?? 0);
    const pool = gaps.filter((g) => g > 0);
    const candidates = pool.length > 0 ? pool : gaps;
    let best = candidates[0];
    let bestD = Infinity;
    for (const g of candidates) {
      const center = g + FLOOR_GAP_W * 0.5;
      const d = Math.abs(center - curX);
      if (d < bestD) {
        bestD = d;
        best = g;
      }
    }
    if (ref.kind === 'fish' || ref.kind === 'faster_fish') {
      this._store.updateEntity(ref, {
        x: best + FLOOR_GAP_W * 0.5,
        patrol_x0: best + 4,
        patrol_x1: best + FLOOR_GAP_W - 4,
      });
    } else {
      this._store.updateEntity(ref, { x: best });
    }
  }

  private _addTwinPiersForBridge(ref: EntityRef): void {
    const data = getEntityData(this._store.level, ref) as { x?: number; y?: number; brick_count?: number } | null;
    if (!data) return;
    const brX = Number(data.x ?? 0);
    const brY = Number(data.y ?? platformTopY(2));
    const brW = Math.max(2, Math.floor(Number(data.brick_count ?? 6))) * BRIDGE_TILE_W;
    const th = Math.max(1, Math.min(4, Math.round((FLOOR_Y + 16 - brY) / TILE_SIZE)));
    const pTop = platformTopY(th);
    const platforms = this._store.level.platforms || [];
    const hasSupport = (edgeX: number, left: boolean) =>
      platforms.some((p) => {
        const pw = Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE;
        const pt = platformTopY(Math.max(1, Number(p.tile_height ?? 1)));
        if (Math.abs(pt - brY) > 20) return false;
        return left ? p.x <= edgeX && p.x + pw >= edgeX - 16 : p.x <= edgeX + 16 && p.x + pw >= edgeX;
      });

    const batch: Array<{ kind: 'platform_pillar' | 'vine'; data: unknown }> = [];
    if (!hasSupport(brX, true)) {
      const pierX = Math.max(0, Math.round(brX - TILE_SIZE));
      batch.push({
        kind: 'platform_pillar',
        data: { x: pierX, tile_height: th, tile_width: 1, surface: 'pillar' } as PlatformData,
      });
      if (FLOOR_Y - pTop > 66) {
        const tileCount = Math.max(3, Math.ceil((FLOOR_Y - pTop - 44) / 19) + 1);
        batch.push({ kind: 'vine', data: { x: pierX + 8, y: pTop, tile_count: tileCount } });
      }
    }
    if (!hasSupport(brX + brW, false)) {
      batch.push({
        kind: 'platform_pillar',
        data: { x: Math.max(0, Math.round(brX + brW)), tile_height: th, tile_width: 1, surface: 'pillar' } as PlatformData,
      });
    }
    if (batch.length > 0) {
      this._store.addEntitiesBatch(batch, { selectNew: false });
    } else {
      this._store.autoBraceBridgesWithPiers();
    }
  }

  private _centerPatrolRange(ref: EntityRef): void {
    const data = getEntityData(this._store.level, ref) as {
      x?: number;
      patrol_x0?: number;
      patrol_x1?: number;
    } | null;
    if (!data) return;
    const x = Number(data.x ?? 0);
    if (ref.kind === 'fish' || ref.kind === 'faster_fish') {
      this._store.updateEntity(ref, {
        patrol_x0: Math.max(0, Math.round(x - 12)),
        patrol_x1: Math.round(x + 12),
      });
      return;
    }
    const curSpan = Math.max(64, Math.abs(Number(data.patrol_x1 ?? x + 64) - Number(data.patrol_x0 ?? x - 64)));
    const half = Math.round(curSpan * 0.5);
    const center = ref.kind === 'spider' || ref.kind === 'jumping_spider' ? x + 32 : x;
    this._store.updateEntity(ref, {
      patrol_x0: Math.max(0, Math.round(center - half)),
      patrol_x1: Math.round(center + half),
    });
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
      this._opts.onUiClick?.();
      this._store.distributeSelectionHoriz();
    });
    btnDist.setAttribute('data-testid', 'insp-distribute-h');
    if (sel.length < 3) btnDist.disabled = true;

    const btnMirror = this._makeBtn('Mirror Horizontally', 'smw-btn smw-btn-sm', () => {
      this._opts.onUiClick?.();
      this._store.mirrorSelectionHoriz();
    });
    btnMirror.setAttribute('data-testid', 'insp-mirror-h');

    const btnDup = this._makeBtn('Duplicate Selection', 'smw-btn smw-btn-sm', () => {
      this._opts.onUiClick?.();
      this._store.duplicateSelection(24);
    });
    btnDup.setAttribute('data-testid', 'insp-dup-multi');

    const btnDel = this._makeBtn('Delete Selection', 'smw-btn smw-btn-sm smw-btn-danger', () => {
      this._opts.onUiClick?.();
      this._store.deleteSelection();
    });
    btnDel.setAttribute('data-testid', 'insp-del-multi');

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
    key: 'name' | 'phaseCode' | 'description',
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

    el.addEventListener('focus', () => this._beginTx());
    el.addEventListener('input', () => {
      this._beginTx();
      this._store.updateLevelMeta({ [key]: el.value } as Partial<LevelData>);
    });
    el.addEventListener('change', () => this._commitTx(label));
    el.addEventListener('blur', () => this._commitTx(label));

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
