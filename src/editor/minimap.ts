/**
 * Responsive Full-Course Minimap Scrubber for Super Mango Whimsy Studio.
 *
 * Displays mood sky backdrop, clay floor & waterfall gaps, platforms, bridges,
 * rails, float platforms, enemies, hazards, checkpoints, Whimsy Flower, Goal Star,
 * Ghost Trail, validation issue ticks, and interactive viewport camera brackets.
 */
import {
  FLOOR_GAP_W,
  FLOOR_Y,
  GAME_H,
  worldWidthPx,
} from '../level/coordinates';
import { isTerracePlatform } from '../physics/physicsWorld';
import { ENTITY_CATALOG, LIGHTING_MOOD_META, evalRailPositionPx } from './catalog';
import { EditorStore, getEntityBoundsPx } from './state';

export interface CourseMinimapOptions {
  onPanToX: (xPx: number) => void;
  onUiClick?: () => void;
}

export class CourseMinimap {
  private readonly _container: HTMLElement;
  private readonly _store: EditorStore;
  private readonly _opts: CourseMinimapOptions;
  private readonly _canvas: HTMLCanvasElement;
  private readonly _ctx: CanvasRenderingContext2D | null;
  private _resizeObserver: ResizeObserver | null = null;
  private _unsub: (() => void) | null = null;
  private _rafId = 0;
  private _disposed = false;
  private _dragging = false;
  private _camCenterXPx = 260;
  private _visibleWPx = 520;
  private _cssW = 640;
  private _cssH = 68;

  constructor(container: HTMLElement, store: EditorStore, opts: CourseMinimapOptions) {
    this._container = container;
    this._store = store;
    this._opts = opts;

    this._canvas = document.createElement('canvas');
    this._canvas.className = 'smw-minimap-canvas';
    this._canvas.setAttribute('data-testid', 'minimap-canvas');
    this._canvas.setAttribute('aria-label', 'Course minimap navigation scrubber');
    this._container.appendChild(this._canvas);
    this._ctx = this._canvas.getContext('2d');

    this._canvas.addEventListener('pointerdown', this._onPointerDown);
    this._canvas.addEventListener('pointermove', this._onPointerMove);
    this._canvas.addEventListener('pointerup', this._onPointerUp);
    this._canvas.addEventListener('pointercancel', this._onPointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => {
        this._measure();
        this._scheduleDraw();
      });
      this._resizeObserver.observe(this._container);
    }
    window.addEventListener('resize', this._onWindowResize);

    this._unsub = this._store.subscribe(() => {
      this._scheduleDraw();
    });

    this._measure();
    this.render();
  }

  syncViewport(centerXPx: number, visibleWPx: number): void {
    const nextCenter = Number.isFinite(centerXPx) ? centerXPx : this._camCenterXPx;
    const nextVis = Number.isFinite(visibleWPx) && visibleWPx > 0 ? visibleWPx : this._visibleWPx;
    if (Math.abs(nextCenter - this._camCenterXPx) < 0.5 && Math.abs(nextVis - this._visibleWPx) < 0.5) {
      return;
    }
    this._camCenterXPx = nextCenter;
    this._visibleWPx = nextVis;
    this._scheduleDraw();
  }

  private _onWindowResize = (): void => {
    this._measure();
    this._scheduleDraw();
  };

  private _measure(): void {
    const rect = this._container.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width || this._container.clientWidth || 640));
    const h = Math.max(44, Math.round(rect.height || this._container.clientHeight || 68));
    this._cssW = w;
    this._cssH = h;
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (this._canvas.width !== targetW || this._canvas.height !== targetH) {
      this._canvas.width = targetW;
      this._canvas.height = targetH;
    }
  }

  private _scheduleDraw(): void {
    if (this._disposed || this._rafId !== 0) return;
    if (typeof requestAnimationFrame === 'undefined') {
      this.render();
      return;
    }
    this._rafId = requestAnimationFrame(() => {
      this._rafId = 0;
      if (!this._disposed) this.render();
    });
  }

  private _clientXToWorldX(clientX: number): number {
    const rect = this._canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width || this._cssW);
    const u = Math.max(0, Math.min(1, (clientX - rect.left) / w));
    const totalW = Math.max(400, worldWidthPx(this._store.level));
    return u * totalW;
  }

  private _onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    this._opts.onUiClick?.();
    this._dragging = true;
    try {
      this._canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    this._opts.onPanToX(this._clientXToWorldX(e.clientX));
  };

  private _onPointerMove = (e: PointerEvent): void => {
    if (!this._dragging) return;
    this._opts.onPanToX(this._clientXToWorldX(e.clientX));
  };

  private _onPointerUp = (e: PointerEvent): void => {
    if (!this._dragging) return;
    this._dragging = false;
    try {
      if (this._canvas.hasPointerCapture(e.pointerId)) {
        this._canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  render(): void {
    const ctx = this._ctx;
    if (!ctx || this._disposed) return;

    const w = this._cssW;
    const h = this._cssH;
    const dpr = this._canvas.width / Math.max(1, w);
    const level = this._store.level;
    const totalW = Math.max(400, worldWidthPx(level));
    const sx = w / totalW;
    const sy = h / GAME_H;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 1. Sky mood gradient
    const mood = LIGHTING_MOOD_META[level.defaultLighting ?? 'sunny'] ?? LIGHTING_MOOD_META.sunny;
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    skyGrad.addColorStop(0, mood.skyTopHex);
    skyGrad.addColorStop(0.6, mood.skyMidHex);
    skyGrad.addColorStop(1, mood.skyBottomHex);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle dark studio overlay for crisp readability of entities & brackets
    ctx.fillStyle = 'rgba(10, 16, 28, 0.30)';
    ctx.fillRect(0, 0, w, h);

    // 2. Screen dividers (400px)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    const screens = Math.max(1, Math.round(totalW / 400));
    ctx.font = '600 9px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
    for (let i = 0; i < screens; i++) {
      const gx = Math.round(i * 400 * sx) + 0.5;
      if (i > 0) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      ctx.fillText(`S${i + 1}`, gx + 3, 10);
    }

    // 3. Clay Floor & Waterfall Gaps
    const floorY = FLOOR_Y * sy;
    const floorH = Math.max(4, h - floorY);
    ctx.fillStyle = '#9b5a34';
    ctx.fillRect(0, floorY, w, floorH);
    ctx.fillStyle = '#4ec446';
    ctx.fillRect(0, floorY, w, Math.max(1.5, 4 * sy));

    for (const gx of level.floor_gaps || []) {
      const xPx = gx * sx;
      const gw = Math.max(3, FLOOR_GAP_W * sx);
      ctx.fillStyle = '#18b8ff';
      ctx.fillRect(xPx, floorY - 1, gw, floorH + 1);
      ctx.fillStyle = 'rgba(230, 252, 255, 0.72)';
      ctx.fillRect(xPx + gw * 0.25, floorY, Math.max(1, gw * 0.5), floorH);
    }

    // 4. Platforms (Terraces & Recessed Pillars)
    for (let i = 0; i < (level.platforms || []).length; i++) {
      const p = level.platforms[i];
      const terrace = isTerracePlatform(p);
      const b = ENTITY_CATALOG[terrace ? 'platform_terrace' : 'platform_pillar'].getBoundsPx(p, level);
      const rx = b.x * sx;
      const ry = b.y * sy;
      const rw = Math.max(2, b.w * sx);
      const rh = Math.max(2, b.h * sy);
      if (terrace) {
        ctx.fillStyle = '#c97644';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.fillStyle = '#5ad44a';
        ctx.fillRect(rx, ry, rw, Math.max(1.5, 4 * sy));
      } else {
        ctx.fillStyle = 'rgba(214, 146, 92, 0.66)';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = 'rgba(255, 224, 178, 0.5)';
        ctx.lineWidth = 1;
        ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
      }
    }

    // 5. Rails
    ctx.strokeStyle = 'rgba(152, 198, 238, 0.75)';
    ctx.lineWidth = 1.2;
    for (const r of level.rails || []) {
      const b = ENTITY_CATALOG.rail.getBoundsPx(r, level);
      if (String(r.layout).toUpperCase() === 'RECT') {
        ctx.strokeRect(b.x * sx, b.y * sy, Math.max(3, b.w * sx), Math.max(3, b.h * sy));
      } else if (String(r.layout).toUpperCase() === 'VERT') {
        ctx.beginPath();
        ctx.moveTo((b.x + b.w * 0.5) * sx, b.y * sy);
        ctx.lineTo((b.x + b.w * 0.5) * sx, (b.y + b.h) * sy);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(b.x * sx, (b.y + b.h * 0.5) * sy);
        ctx.lineTo((b.x + b.w) * sx, (b.y + b.h * 0.5) * sy);
        ctx.stroke();
      }
    }

    // 6. Bridges & Float Platforms & Bouncepads
    for (const br of level.bridges || []) {
      const b = ENTITY_CATALOG.bridge.getBoundsPx(br, level);
      ctx.fillStyle = '#d99652';
      ctx.fillRect(b.x * sx, b.y * sy, Math.max(3, b.w * sx), Math.max(2, b.h * sy));
    }

    for (const fp of level.float_platforms || []) {
      const b = ENTITY_CATALOG.float_platform.getBoundsPx(fp, level);
      const mode = String(fp.mode).toUpperCase();
      ctx.fillStyle =
        mode === 'WONDER_WAVE'
          ? '#43f0ff'
          : mode === 'RAIL'
            ? '#74b9ff'
            : mode === 'CRUMBLE'
              ? '#f39c12'
              : '#e5a952';
      ctx.fillRect(b.x * sx, b.y * sy, Math.max(3, b.w * sx), Math.max(2, b.h * sy));
    }

    for (const bp of level.bouncepads_small || []) {
      ctx.fillStyle = '#52cc44';
      ctx.fillRect((bp.x + 8) * sx, floorY - 3, Math.max(2, 32 * sx), 3);
    }
    for (const bp of level.bouncepads_medium || []) {
      ctx.fillStyle = '#ffd23f';
      ctx.fillRect((bp.x + 8) * sx, floorY - 3, Math.max(2, 32 * sx), 3);
    }
    for (const bp of level.bouncepads_high || []) {
      ctx.fillStyle = '#eb3b48';
      ctx.fillRect((bp.x + 8) * sx, floorY - 3, Math.max(2, 32 * sx), 3);
    }

    // 7. Coins & Stars (lightweight dots)
    ctx.fillStyle = 'rgba(255, 222, 89, 0.85)';
    for (const c of level.coins || []) {
      ctx.fillRect(c.x * sx, c.y * sy, 1.8, 1.8);
    }
    ctx.fillStyle = '#f062ff';
    for (const wc of level.wonder_coins || []) {
      ctx.fillRect(wc.x * sx - 1, wc.y * sy - 1, 3, 3);
    }

    // 8. Enemies & Hazards ticks
    const drawTick = (x: number, y: number, color: string, size = 3) => {
      ctx.fillStyle = color;
      ctx.fillRect(x * sx - size * 0.5, y * sy - size * 0.5, size, size);
    };

    for (const sp of level.spiders || []) {
      const b = ENTITY_CATALOG.spider.getBoundsPx(sp, level);
      drawTick(b.x + b.w * 0.5, b.y + b.h * 0.5, '#ff6b6b', 3);
    }
    for (const sp of level.jumping_spiders || []) {
      const b = ENTITY_CATALOG.jumping_spider.getBoundsPx(sp, level);
      drawTick(b.x + b.w * 0.5, b.y + b.h * 0.5, '#ff8e42', 3.2);
    }
    for (const brd of level.birds || []) {
      drawTick(brd.x + 20, brd.base_y, '#ff9f43', 3);
    }
    for (const brd of level.faster_birds || []) {
      drawTick(brd.x + 20, brd.base_y, '#ff52d9', 3);
    }
    for (const f of level.fish || []) {
      drawTick(f.x, FLOOR_Y + 8, '#a87bff', 3);
    }
    for (const f of level.faster_fish || []) {
      drawTick(f.x, FLOOR_Y + 8, '#4ea8ff', 3);
    }
    for (const ax of level.axe_traps || []) {
      const b = ENTITY_CATALOG.axe_trap.getBoundsPx(ax, level);
      drawTick(b.x + b.w * 0.5, b.y + 14, '#ff4757', 3.5);
    }
    for (const sw of level.circular_saws || []) {
      const b = ENTITY_CATALOG.circular_saw.getBoundsPx(sw, level);
      drawTick(b.x + b.w * 0.5, b.y + b.h * 0.5, '#e2e8f0', 3.2);
    }
    for (const sb of level.spike_blocks || []) {
      const rail = level.rails?.[sb.rail_index];
      const pt = evalRailPositionPx(rail, sb.t_offset);
      drawTick(pt.x, pt.y, '#c084fc', 3.2);
    }
    for (const sr of level.spike_rows || []) {
      const b = ENTITY_CATALOG.spike_row.getBoundsPx(sr, level);
      ctx.fillStyle = '#f87171';
      ctx.fillRect(b.x * sx, b.y * sy, Math.max(2, b.w * sx), 2.5);
    }
    for (const sp of level.spike_platforms || []) {
      const b = ENTITY_CATALOG.spike_platform.getBoundsPx(sp, level);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(b.x * sx, b.y * sy, Math.max(2, b.w * sx), 2.5);
    }
    for (const fl of level.blue_flames || []) {
      drawTick(fl.x + 16, FLOOR_Y - 10, '#1ac8ff', 3.2);
    }
    for (const fl of level.fire_flames || []) {
      drawTick(fl.x + 16, FLOOR_Y - 10, '#ff6b1a', 3.2);
    }

    // 9. Checkpoints, Whimsy Flower, Whimsy Seed, Spawn & Goal Star
    for (const cp of level.checkpoints || []) {
      const cy = (cp.y ?? FLOOR_Y) * sy;
      ctx.fillStyle = '#3be06e';
      ctx.fillRect(cp.x * sx - 1, cy - 10, 2, 10);
      ctx.fillStyle = '#ff595e';
      ctx.fillRect(cp.x * sx + 1, cy - 10, 4, 3);
    }

    if (level.wonder_flower) {
      ctx.fillStyle = '#3ef0ff';
      ctx.beginPath();
      ctx.arc(level.wonder_flower.x * sx, level.wonder_flower.y * sy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (level.wonder_seed) {
      ctx.fillStyle = '#22e6d2';
      ctx.beginPath();
      ctx.arc(level.wonder_seed.x * sx, level.wonder_seed.y * sy, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Spawn marker
    ctx.fillStyle = '#ff9d2e';
    ctx.beginPath();
    ctx.arc((level.player_start_x + 16) * sx, (level.player_start_y - 14) * sy, 3.3, 0, Math.PI * 2);
    ctx.fill();

    // Goal Star marker
    if (level.last_star) {
      const gx = (level.last_star.x + 12) * sx;
      const gy = (level.last_star.y + 12) * sy;
      ctx.fillStyle = '#ffe047';
      ctx.beginPath();
      ctx.arc(gx, gy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#a65e00';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 10. Ghost Trail
    if (this._store.ghostTrail.length > 1) {
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(60, 230, 210, 0.78)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < this._store.ghostTrail.length; i++) {
        const pt = this._store.ghostTrail[i];
        const px = pt.x * sx;
        const py = pt.y * sy;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // 11. Selected Entity highlight
    for (const ref of this._store.selection) {
      const b = getEntityBoundsPx(level, ref);
      if (!b) continue;
      ctx.strokeStyle = '#ffb938';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(b.x * sx - 1, b.y * sy - 1, Math.max(4, b.w * sx + 2), Math.max(4, b.h * sy + 2));
    }

    // 12. Validation Issue ticks
    for (const issue of this._store.validation.issues) {
      let ix = issue.xPx;
      if (ix === undefined && issue.ref) {
        const b = getEntityBoundsPx(level, issue.ref);
        if (b) ix = b.x + b.w * 0.5;
      }
      if (ix === undefined || !Number.isFinite(ix)) continue;
      const tx = Math.max(1, Math.min(w - 2, ix * sx));
      ctx.fillStyle = issue.severity === 'error' ? '#ff4d5e' : '#fbbf24';
      ctx.fillRect(tx - 1, 0, 2, 7);
      ctx.fillRect(tx - 1, h - 4, 2, 4);
    }

    // 13. Bright cyan/gold Viewport Camera Bracket Rectangle
    const visW = Math.min(totalW, Math.max(120, this._visibleWPx));
    const halfVis = visW * 0.5;
    const clampedCenter = Math.max(halfVis, Math.min(totalW - halfVis, this._camCenterXPx));
    const vx0 = Math.max(0, (clampedCenter - halfVis) * sx);
    const vw = Math.max(14, Math.min(w - vx0, visW * sx));

    // Dim outside viewport slightly
    ctx.fillStyle = 'rgba(7, 11, 20, 0.36)';
    if (vx0 > 0) ctx.fillRect(0, 0, vx0, h);
    if (vx0 + vw < w) ctx.fillRect(vx0 + vw, 0, w - (vx0 + vw), h);

    // Viewport rectangle border & corner brackets
    ctx.strokeStyle = '#3ce6d2';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx0 + 0.75, 1, Math.max(4, vw - 1.5), h - 2);

    ctx.strokeStyle = '#ffb938';
    ctx.lineWidth = 2;
    const arm = Math.min(8, vw * 0.28);
    // Top-left & Top-right golden brackets
    ctx.beginPath();
    ctx.moveTo(vx0 + 1, 8);
    ctx.lineTo(vx0 + 1, 1.5);
    ctx.lineTo(vx0 + arm, 1.5);
    ctx.moveTo(vx0 + vw - arm, 1.5);
    ctx.lineTo(vx0 + vw - 1, 1.5);
    ctx.lineTo(vx0 + vw - 1, 8);
    // Bottom-left & Bottom-right golden brackets
    ctx.moveTo(vx0 + 1, h - 8);
    ctx.lineTo(vx0 + 1, h - 1.5);
    ctx.lineTo(vx0 + arm, h - 1.5);
    ctx.moveTo(vx0 + vw - arm, h - 1.5);
    ctx.lineTo(vx0 + vw - 1, h - 1.5);
    ctx.lineTo(vx0 + vw - 1, h - 8);
    ctx.stroke();

    ctx.restore();
  }

  dispose(): void {
    this._disposed = true;
    if (this._rafId !== 0 && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    window.removeEventListener('resize', this._onWindowResize);
    this._canvas.removeEventListener('pointerdown', this._onPointerDown);
    this._canvas.removeEventListener('pointermove', this._onPointerMove);
    this._canvas.removeEventListener('pointerup', this._onPointerUp);
    this._canvas.removeEventListener('pointercancel', this._onPointerUp);
    this._unsub?.();
    this._unsub = null;
    this._canvas.remove();
  }
}

export default CourseMinimap;
