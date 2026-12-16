/**
 * Canvas2D living clay diorama for the /about/ hero.
 * Layers: baked sky gradient, batched stars, cached sun/moon sprite + rays, low-res aurora,
 * stamped clouds, parallax cached hills + pines, ambient fireflies/petals,
 * baked terracotta ledge + swaying tufts, bitmap coins and a squash-and-stretch hopping Mango.
 * Pure Canvas2D (no WebGL, no three.js) so the About bundle stays tiny and silky smooth.
 */
import {
  type AboutMood,
  type RGB,
  auroraEnabled,
  getMood,
  hexToRgb,
  hopPose,
  lerp,
  lerpRgb,
  rgbToCss,
  rgbToHex,
} from './moods';

type ColorKey =
  | 'skyTop'
  | 'skyMid'
  | 'skyBot'
  | 'accent'
  | 'glow'
  | 'deep'
  | 'celestial'
  | 'hillFar'
  | 'hillMid'
  | 'hillNear'
  | 'pine'
  | 'grass'
  | 'cloud'
  | 'petal';

const COLOR_KEYS: ColorKey[] = [
  'skyTop',
  'skyMid',
  'skyBot',
  'accent',
  'glow',
  'deep',
  'celestial',
  'hillFar',
  'hillMid',
  'hillNear',
  'pine',
  'grass',
  'cloud',
  'petal',
];

type NumKey = 'night' | 'moon' | 'celestialX' | 'celestialY' | 'aurora' | 'whimsy';

const NUM_KEYS: NumKey[] = ['night', 'moon', 'celestialX', 'celestialY', 'aurora', 'whimsy'];

const HILL_PAD_X = 44;
const LEDGE_SIDE_PAD = 36;
const LEDGE_TOP_PAD = 40;
const LEDGE_BOTTOM_PAD = 20;
const CLOUD_PAD_X = 84;
const CLOUD_TOP_PAD = 56;
const CLOUD_W = 176;
const CLOUD_H = 88;
const AURORA_STEP = 12;
const WHIMSY_SPARKLE_COLORS = [
  'rgb(249,134,134)',
  'rgb(249,211,134)',
  'rgb(172,249,134)',
  'rgb(134,249,211)',
  'rgb(134,172,249)',
  'rgb(211,134,249)',
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function bakeRadialSprite(size: number, stops: Array<[number, string]>): HTMLCanvasElement | null {
  const c = makeCanvas(size, size);
  const gctx = c?.getContext('2d');
  if (!c || !gctx) return c;
  const half = size * 0.5;
  const g = gctx.createRadialGradient(half, half, 0, half, half, half);
  for (const [off, col] of stops) g.addColorStop(off, col);
  gctx.fillStyle = g;
  gctx.fillRect(0, 0, size, size);
  return c;
}

interface Cloud {
  x0: number;
  y: number;
  s: number;
  speed: number;
  depth: number;
}
interface Firefly {
  bx: number;
  by: number;
  sp: number;
  ph: number;
  r: number;
  depth: number;
}
interface Petal {
  bx: number;
  speed: number;
  ph: number;
  size: number;
  spin: number;
  off: number;
}
interface Dust {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  r: number;
}
interface HillLayerCache {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  cssW: number;
  cssH: number;
  topY: number;
  endCss: string;
}

export interface DioramaPublicState {
  mood: string;
  whimsy: boolean;
  aurora: boolean;
}

export class Diorama {
  private readonly ctx: CanvasRenderingContext2D | null;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private time = 0;
  private running = false;
  private visible = true;
  private px = 0;
  private py = 0;
  private tpx = 0;
  private tpy = 0;
  private scrollY = 0;

  private target: AboutMood;
  private whimsyTarget = false;
  private targetAuroraNum = 0;
  private targetWhimsyNum = 0;
  private readonly targetRgb = {} as Record<ColorKey, RGB>;
  private readonly cur = {} as Record<ColorKey, RGB>;
  private readonly num: Record<NumKey, number> = {
    night: 0,
    moon: 0,
    celestialX: 0.78,
    celestialY: 0.34,
    aurora: 0,
    whimsy: 0,
  };
  private transitioning = false;
  private transitionElapsed = 0;
  private cacheDirty = true;
  private cacheRebuildAccum = 0;
  private cachedW = 0;
  private cachedH = 0;
  private cachedDpr = 0;

  private readonly clouds: Cloud[];
  private readonly flies: Firefly[];
  private readonly petals: Petal[];
  private readonly stars: Array<[number, number, number, number]>;
  private readonly pineSeed: number[];
  private dust: Dust[] = [];

  private readonly mango = new Image();
  private readonly coin = new Image();
  private mangoBmp: HTMLCanvasElement | null = null;
  private coinBmp: HTMLCanvasElement | null = null;
  private mangoReady = false;
  private coinReady = false;

  // Offscreen layer caches (rebuilt on resize or ~15Hz during mood crossfades)
  private skyStrip: HTMLCanvasElement | null = null;
  private fadeStrip: HTMLCanvasElement | null = null;
  private hillFarCache: HillLayerCache | null = null;
  private hillMidCache: HillLayerCache | null = null;
  private hillNearCache: HillLayerCache | null = null;
  private hillsComposite: HTMLCanvasElement | null = null;
  private hillsCompositeCtx: CanvasRenderingContext2D | null = null;
  private hillsCompositeTopY = 0;
  private hillsCompositeCssH = 0;
  private hillsBakedPx = 999;
  private hillsBakedScr = -1;
  private soilBaseCache: HTMLCanvasElement | null = null;
  private ledgeCache: HTMLCanvasElement | null = null;
  private ledgeCacheCssW = 0;
  private ledgeCacheCssH = 0;
  private ledgeCachedL = 0;
  private cloudSprite: HTMLCanvasElement | null = null;
  private celestialSprite: HTMLCanvasElement | null = null;
  private glowSprite: HTMLCanvasElement | null = null;
  private coinGlowSprite: HTMLCanvasElement | null = null;
  private whimsyWashSprite: HTMLCanvasElement | null = null;
  private readonly whimsyGlowSprites: Array<HTMLCanvasElement | null> = [];
  private auroraCanvas: HTMLCanvasElement | null = null;
  private auroraCtx: CanvasRenderingContext2D | null = null;
  private auroraTops = new Float32Array(0);
  private auroraHs = new Float32Array(0);
  private auroraLastTime = -1;
  private auroraLastPx = 999;
  private auroraLastAmt = -1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly reducedMotion: boolean,
    initialMood: string,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.target = getMood(initialMood);
    this.syncTargetState();
    this.snap();

    const rnd = mulberry32(20260116);
    this.clouds = Array.from({ length: 7 }, (_, i) => ({
      x0: rnd(),
      y: 0.1 + rnd() * 0.5,
      s: 0.7 + rnd() * 0.9,
      speed: 5 + rnd() * 9 + (i % 3) * 3,
      depth: 0.3 + rnd() * 0.7,
    }));
    this.flies = Array.from({ length: 30 }, () => ({
      bx: rnd(),
      by: 0.35 + rnd() * 0.6,
      sp: 0.3 + rnd() * 0.9,
      ph: rnd() * 6.28,
      r: 1.4 + rnd() * 2.2,
      depth: 0.4 + rnd() * 1.1,
    }));
    this.petals = Array.from({ length: 16 }, () => ({
      bx: rnd(),
      speed: 14 + rnd() * 18,
      ph: rnd() * 6.28,
      size: 3 + rnd() * 3.5,
      spin: 0.8 + rnd() * 1.6,
      off: rnd(),
    }));
    this.stars = Array.from({ length: 110 }, () => [rnd(), rnd() * 0.8, 0.5 + rnd() * 1.4, rnd() * 6.28]);
    this.pineSeed = Array.from({ length: 80 }, () => rnd());

    // Static rainbow glow sprites for Whimsy fireflies (invariant across moods)
    for (let i = 0; i < 6; i++) {
      const col = hslToRgb(i * 60, 0.9, 0.7);
      this.whimsyGlowSprites.push(
        bakeRadialSprite(48, [
          [0, rgbToCss(col, 0.9)],
          [1, rgbToCss(col, 0)],
        ]),
      );
    }

    this.mango.onload = () => {
      const bmp = makeCanvas(256, 256);
      const bctx = bmp?.getContext('2d');
      if (bmp && bctx) bctx.drawImage(this.mango, 0, 0, 256, 256);
      this.mangoBmp = bmp;
      this.mangoReady = true;
      this.renderOnce();
    };
    this.coin.onload = () => {
      const bmp = makeCanvas(128, 128);
      const bctx = bmp?.getContext('2d');
      if (bmp && bctx) bctx.drawImage(this.coin, 0, 0, 128, 128);
      this.coinBmp = bmp;
      this.coinReady = true;
      this.renderOnce();
    };
    this.mango.src = new URL('../ui/icon_mango.svg', document.baseURI).href;
    this.coin.src = new URL('../ui/icon_coin.svg', document.baseURI).href;
    this.publish();
  }

  private syncTargetState(): void {
    for (const k of COLOR_KEYS) this.targetRgb[k] = hexToRgb(this.target[k]);
    this.targetAuroraNum = auroraEnabled(this.target, this.whimsyTarget) ? 1 : 0;
    this.targetWhimsyNum = this.whimsyTarget ? 1 : 0;
  }

  getState(): DioramaPublicState {
    return {
      mood: this.target.id,
      whimsy: this.whimsyTarget,
      aurora: auroraEnabled(this.target, this.whimsyTarget),
    };
  }

  private publish(): void {
    const s = this.getState();
    this.canvas.dataset.mood = s.mood;
    this.canvas.dataset.whimsy = s.whimsy ? 'on' : 'off';
    this.canvas.dataset.aurora = s.aurora ? 'on' : 'off';
  }

  setMood(mood: AboutMood): void {
    this.target = mood;
    this.syncTargetState();
    this.publish();
    if (this.reducedMotion) {
      this.snap();
      this.cacheDirty = true;
      this.renderOnce();
    } else {
      this.transitioning = true;
      this.transitionElapsed = 0;
      this.cacheRebuildAccum = 0.1;
    }
  }

  setWhimsy(on: boolean): void {
    this.whimsyTarget = on;
    this.syncTargetState();
    this.publish();
    if (this.reducedMotion) {
      this.snap();
      this.cacheDirty = true;
      this.renderOnce();
    } else {
      this.transitioning = true;
      this.transitionElapsed = 0;
      this.cacheRebuildAccum = 0.1;
    }
  }

  private snap(): void {
    for (const k of COLOR_KEYS) {
      const t = this.targetRgb[k];
      this.cur[k] = [t[0], t[1], t[2]];
    }
    this.num.night = this.target.night;
    this.num.moon = this.target.moon;
    this.num.celestialX = this.target.celestialX;
    this.num.celestialY = this.target.celestialY;
    this.num.aurora = this.targetAuroraNum;
    this.num.whimsy = this.targetWhimsyNum;
    this.transitioning = false;
    this.transitionElapsed = 0;
  }

  setPointer(nx: number, ny: number): void {
    if (this.reducedMotion) return;
    this.tpx = Math.max(-1, Math.min(1, nx));
    this.tpy = Math.max(-1, Math.min(1, ny));
  }

  setScroll(y: number): void {
    if (this.reducedMotion) return;
    this.scrollY = y;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.syncLoop();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const rect = (parent ?? this.canvas).getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const maxDpr = w < 640 ? 1.5 : 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.cacheDirty = true;
    this.renderOnce();
  }

  start(): void {
    this.running = true;
    this.syncLoop();
  }

  stop(): void {
    this.running = false;
    this.syncLoop();
  }

  dispose(): void {
    this.stop();
  }

  private syncLoop(): void {
    const shouldRun = this.running && this.visible && !this.reducedMotion && !document.hidden;
    if (shouldRun && !this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else if (!shouldRun && this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  private frame = (now: number): void => {
    this.raf = 0;
    const rawDt = Math.max(0.001, (now - this.last) / 1000);
    const dt = Math.min(0.05, rawDt);
    const wallDt = Math.min(0.2, rawDt);
    this.last = now;
    this.step(dt, wallDt);
    this.draw();
    this.syncLoop();
  };

  /** Draw one frame (also used for static reduced-motion rendering and resizes). */
  renderOnce(): void {
    if (this.reducedMotion) {
      this.time = 3.35;
      this.px = this.py = 0;
    }
    if (this.w === 0 || this.h === 0) return;
    this.draw();
  }

  private step(dt: number, wallDt = dt): void {
    this.time += dt;

    if (this.transitioning) {
      this.transitionElapsed += wallDt;
      const k = 1 - Math.exp(-wallDt * 4.5);
      const ak = 1 - Math.exp(-wallDt * 3.8);
      const wk = 1 - Math.exp(-wallDt * 4.0);
      let maxRgbDelta = 0;
      for (const key of COLOR_KEYS) {
        const c = this.cur[key];
        const t = this.targetRgb[key];
        c[0] = lerp(c[0], t[0], k);
        c[1] = lerp(c[1], t[1], k);
        c[2] = lerp(c[2], t[2], k);
        const d0 = Math.abs(c[0] - t[0]);
        const d1 = Math.abs(c[1] - t[1]);
        const d2 = Math.abs(c[2] - t[2]);
        if (d0 > maxRgbDelta) maxRgbDelta = d0;
        if (d1 > maxRgbDelta) maxRgbDelta = d1;
        if (d2 > maxRgbDelta) maxRgbDelta = d2;
      }
      this.num.night = lerp(this.num.night, this.target.night, k);
      this.num.moon = lerp(this.num.moon, this.target.moon, k);
      this.num.celestialX = lerp(this.num.celestialX, this.target.celestialX, k);
      this.num.celestialY = lerp(this.num.celestialY, this.target.celestialY, k);
      this.num.aurora = lerp(this.num.aurora, this.targetAuroraNum, ak);
      this.num.whimsy = lerp(this.num.whimsy, this.targetWhimsyNum, wk);

      const maxNumDelta = Math.max(
        Math.abs(this.num.night - this.target.night),
        Math.abs(this.num.moon - this.target.moon),
        Math.abs(this.num.celestialX - this.target.celestialX),
        Math.abs(this.num.celestialY - this.target.celestialY),
        Math.abs(this.num.aurora - this.targetAuroraNum),
        Math.abs(this.num.whimsy - this.targetWhimsyNum),
      );

      if (this.transitionElapsed >= 0.7 || (maxRgbDelta < 0.8 && maxNumDelta < 0.004)) {
        this.snap();
        this.cacheDirty = true;
        this.cacheRebuildAccum = 0;
      } else {
        this.cacheRebuildAccum += wallDt;
        if (this.cacheRebuildAccum >= 0.1) {
          this.cacheDirty = true;
          this.cacheRebuildAccum = 0;
        }
      }
      void NUM_KEYS;
    }

    if (Math.abs(this.px - this.tpx) > 1e-4 || Math.abs(this.py - this.tpy) > 1e-4) {
      const pk = 1 - Math.exp(-dt * 5);
      this.px = lerp(this.px, this.tpx, pk);
      this.py = lerp(this.py, this.tpy, pk);
    } else {
      this.px = this.tpx;
      this.py = this.tpy;
    }

    for (const d of this.dust) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 30 * dt;
      d.life -= dt * 1.8;
    }
    if (this.dust.length > 0) this.dust = this.dust.filter((d) => d.life > 0);
  }

  /** Current interpolated hex (exposed for syncing CSS during transitions if needed). */
  currentHex(key: ColorKey): string {
    return rgbToHex(this.cur[key]);
  }

  private c(key: ColorKey, a = 1): string {
    return rgbToCss(this.cur[key], a);
  }

  private hillY(x: number, base: number, amp: number, freq: number, phase: number): number {
    return (
      base -
      amp *
        (0.55 * Math.sin(x * freq + phase) +
          0.3 * Math.sin(x * freq * 2.3 + phase * 1.7) +
          0.15 * Math.sin(x * freq * 4.1 + phase * 0.6) +
          0.55)
    );
  }

  private ensureSizeCaches(): void {
    const { w, h, dpr } = this;
    const ledgeH = Math.max(100, Math.min(190, h * 0.2));
    const groundY = h - ledgeH;
    const small = w < 640;

    if (!this.skyStrip || this.skyStrip.height !== Math.max(1, Math.ceil(h * dpr))) {
      this.skyStrip = makeCanvas(1, Math.ceil(h * dpr));
    }
    const fadeH = Math.max(1, Math.ceil(56 * dpr));
    if (!this.fadeStrip || this.fadeStrip.height !== fadeH) {
      this.fadeStrip = makeCanvas(1, fadeH);
    }

    this.hillFarCache = this.allocHillCache(this.hillFarCache, groundY - 120, 90, false, dpr, w);
    this.hillMidCache = this.allocHillCache(this.hillMidCache, groundY - 52, 74, true, dpr, w);
    this.hillNearCache = this.allocHillCache(this.hillNearCache, groundY + 2, 44, false, dpr, w);

    const L = small ? w * 1.06 : Math.min(w * 0.9, 1180);
    const lCssW = Math.ceil(L + LEDGE_SIDE_PAD * 2);
    const lCssH = Math.ceil(ledgeH + LEDGE_TOP_PAD + LEDGE_BOTTOM_PAD);
    const lw = Math.ceil(lCssW * dpr);
    const lh = Math.ceil(lCssH * dpr);
    this.ledgeCacheCssW = lCssW;
    this.ledgeCacheCssH = lCssH;
    this.ledgeCachedL = L;
    if (!this.soilBaseCache || this.soilBaseCache.width !== lw || this.soilBaseCache.height !== lh) {
      this.soilBaseCache = makeCanvas(lw, lh);
      this.bakeSoilBaseCache(ledgeH);
    }
    if (!this.ledgeCache || this.ledgeCache.width !== lw || this.ledgeCache.height !== lh) {
      this.ledgeCache = makeCanvas(lw, lh);
    }

    const cw = Math.ceil(CLOUD_W * dpr);
    const ch = Math.ceil(CLOUD_H * dpr);
    if (!this.cloudSprite || this.cloudSprite.width !== cw || this.cloudSprite.height !== ch) {
      this.cloudSprite = makeCanvas(cw, ch);
    }

    const r = small ? 34 : 50;
    const celSize = Math.min(512, Math.ceil(r * 10 * dpr));
    if (!this.celestialSprite || this.celestialSprite.width !== celSize) {
      this.celestialSprite = makeCanvas(celSize, celSize);
    }

    const aw = Math.max(320, Math.round(w * 0.5));
    const ah = Math.max(140, Math.round(groundY * 0.72 * 0.5));
    if (!this.auroraCanvas || this.auroraCanvas.width !== aw || this.auroraCanvas.height !== ah) {
      this.auroraCanvas = makeCanvas(aw, ah);
      this.auroraCtx = this.auroraCanvas?.getContext('2d') ?? null;
      const nPts = Math.ceil((w + AURORA_STEP * 2) / AURORA_STEP) + 2;
      this.auroraTops = new Float32Array(nPts);
      this.auroraHs = new Float32Array(nPts);
      this.auroraLastTime = -1;
    }

    const farTop = this.hillFarCache?.topY ?? Math.max(0, groundY - 270);
    const midTop = this.hillMidCache?.topY ?? Math.max(0, groundY - 230);
    const hTopY = Math.max(0, Math.min(farTop, midTop));
    const hCssH = Math.max(1, Math.ceil(h - hTopY));
    const hpw = Math.ceil(w * dpr);
    const hph = Math.ceil(hCssH * dpr);
    if (!this.hillsComposite || this.hillsComposite.width !== hpw || this.hillsComposite.height !== hph) {
      this.hillsComposite = makeCanvas(hpw, hph);
      this.hillsCompositeCtx = this.hillsComposite?.getContext('2d') ?? null;
    }
    this.hillsCompositeTopY = hTopY;
    this.hillsCompositeCssH = hCssH;
    this.hillsBakedPx = 999;

    this.cachedW = w;
    this.cachedH = h;
    this.cachedDpr = dpr;
  }

  private allocHillCache(
    existing: HillLayerCache | null,
    base: number,
    amp: number,
    hasPines: boolean,
    dpr: number,
    w: number,
  ): HillLayerCache | null {
    const topPad = Math.ceil(1.6 * amp + (hasPines ? 70 : 8));
    const botPad = 64;
    const topY = Math.floor(base - topPad);
    const cssW = Math.ceil(w + HILL_PAD_X * 2);
    const cssH = Math.ceil(base + botPad - topY);
    const pw = Math.ceil(cssW * dpr);
    const ph = Math.ceil(cssH * dpr);
    if (existing && existing.canvas.width === pw && existing.canvas.height === ph) {
      existing.cssW = cssW;
      existing.cssH = cssH;
      existing.topY = topY;
      return existing;
    }
    const canvas = makeCanvas(pw, ph);
    if (!canvas) return null;
    return {
      canvas,
      ctx: canvas.getContext('2d'),
      cssW,
      cssH,
      topY,
      endCss: '',
    };
  }

  private rebuildStaticCaches(): void {
    const { w, h, dpr } = this;
    if (w === 0 || h === 0) return;
    if (this.cachedW !== w || this.cachedH !== h || this.cachedDpr !== dpr || !this.skyStrip) {
      this.ensureSizeCaches();
    }

    const small = w < 640;
    const ledgeH = Math.max(100, Math.min(190, h * 0.2));
    const groundY = h - ledgeH;
    const night = this.num.night;

    // 1. Sky strip
    if (this.skyStrip) {
      const sctx = this.skyStrip.getContext('2d');
      if (sctx) {
        const sh = this.skyStrip.height;
        const g = sctx.createLinearGradient(0, 0, 0, (groundY + 40) * dpr);
        g.addColorStop(0, this.c('skyTop'));
        g.addColorStop(0.5, this.c('skyMid'));
        g.addColorStop(1, this.c('skyBot'));
        sctx.fillStyle = g;
        sctx.fillRect(0, 0, 1, sh);
      }
    }

    // 2. Bottom fade strip
    if (this.fadeStrip) {
      const fctx = this.fadeStrip.getContext('2d');
      if (fctx) {
        const fh = this.fadeStrip.height;
        fctx.clearRect(0, 0, 1, fh);
        const fg = fctx.createLinearGradient(0, 0, 0, fh);
        fg.addColorStop(0, this.c('deep', 0));
        fg.addColorStop(1, this.c('deep', 1));
        fctx.fillStyle = fg;
        fctx.fillRect(0, 0, 1, fh);
      }
    }

    // 3. Hills + baked mid-hill pines
    this.bakeHillLayer(this.hillFarCache, 'hillFar', groundY - 120, 90, 0.0042, 1.3, 0.45, false, small);
    this.bakeHillLayer(this.hillMidCache, 'hillMid', groundY - 52, 74, 0.0058, 4.1, 0.3, true, small);
    this.bakeHillLayer(this.hillNearCache, 'hillNear', groundY + 2, 44, 0.0085, 2.2, 0.2, false, small);

    // 4. Terracotta soil ledge (drop shadow + strata + pebbles + night tint + 3-pass grass cap)
    this.bakeLedgeCache(groundY, ledgeH, night);

    // 5. Cloud sprite (single normalized cloud stamped across all 7 drifting clouds)
    this.bakeCloudSprite();

    // 6. Celestial halo + disk + moon craters
    this.bakeCelestialSprite();

    // 7. Ambient glow sprites (replaces all per-frame createRadialGradient calls)
    const glowCol = lerpRgb(this.cur.accent, [255, 246, 160], 0.5);
    this.glowSprite = bakeRadialSprite(48, [
      [0, rgbToCss(glowCol, 0.9)],
      [1, rgbToCss(glowCol, 0)],
    ]);
    this.coinGlowSprite = bakeRadialSprite(64, [
      [0, this.c('accent', 0.4)],
      [1, this.c('accent', 0)],
    ]);
    this.whimsyWashSprite = bakeRadialSprite(96, [
      [0, this.c('glow', 0.22)],
      [1, this.c('glow', 0)],
    ]);

    this.hillsBakedPx = 999;
    this.auroraLastTime = -1;
    this.cacheDirty = false;
  }

  private bakeHillLayer(
    cache: HillLayerCache | null,
    key: ColorKey,
    base: number,
    amp: number,
    freq: number,
    phase: number,
    fog: number,
    withPines: boolean,
    small: boolean,
  ): void {
    const hctx = cache?.ctx;
    if (!cache || !hctx) return;
    const { cssW, cssH, topY } = cache;
    const dpr = this.dpr;
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.clearRect(0, 0, cssW, cssH);

    const endCss = rgbToCss(lerpRgb(this.cur[key], this.cur.skyBot, fog), 1);
    cache.endCss = endCss;

    const g = hctx.createLinearGradient(0, base - amp - topY, 0, base + 60 - topY);
    g.addColorStop(0, this.c(key));
    g.addColorStop(1, endCss);
    hctx.fillStyle = g;
    hctx.beginPath();
    hctx.moveTo(0, cssH);
    for (let cx = 0; cx <= cssW + 8; cx += 8) {
      const worldX = cx - HILL_PAD_X;
      hctx.lineTo(cx, this.hillY(worldX, base, amp, freq, phase) - topY);
    }
    hctx.lineTo(cssW, cssH);
    hctx.closePath();
    hctx.fill();

    if (withPines) {
      const step = small ? 30 : 38;
      hctx.fillStyle = this.c('pine');
      let i = 0;
      for (let wx = 12; wx < this.w; wx += step, i++) {
        const r = this.pineSeed[i % this.pineSeed.length];
        if (r < 0.32) continue;
        const pwx = wx + (r - 0.5) * 16;
        const cx = pwx + HILL_PAD_X;
        const y = this.hillY(pwx, base, amp, freq, phase) - topY + 6;
        const ph = (small ? 26 : 34) + r * 28;
        hctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const ty = y - ph * (0.32 * k + 0.08);
          const tw = ph * (0.42 - k * 0.09);
          const th = ph * (0.46 - k * 0.04);
          hctx.moveTo(cx, ty - th);
          hctx.lineTo(cx + tw, ty);
          hctx.lineTo(cx - tw, ty);
          hctx.closePath();
        }
        hctx.fill();
        hctx.fillRect(cx - 1.5, y - 4, 3, 6);
      }
    }
  }

  private bakeSoilBaseCache(ledgeH: number): void {
    const sctx = this.soilBaseCache?.getContext('2d');
    if (!this.soilBaseCache || !sctx) return;
    const dpr = this.dpr;
    const L = this.ledgeCachedL;
    const x0 = LEDGE_SIDE_PAD;
    const x1 = x0 + L;
    const mainX0 = x0 + L * 0.36;
    const mainX1 = x0 + L * 0.93;
    const gy = LEDGE_TOP_PAD;
    const lowL = gy + 30;
    const lowR = gy + 16;
    const bottomY = gy + ledgeH + LEDGE_BOTTOM_PAD;
    const rad = 16;

    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sctx.clearRect(0, 0, this.ledgeCacheCssW, this.ledgeCacheCssH);

    const profile = new Path2D();
    profile.moveTo(x0, bottomY);
    profile.lineTo(x0, lowL + rad);
    profile.quadraticCurveTo(x0, lowL, x0 + rad, lowL);
    profile.lineTo(mainX0 - rad, lowL);
    profile.quadraticCurveTo(mainX0, lowL, mainX0, lowL - rad);
    profile.lineTo(mainX0, gy + rad);
    profile.quadraticCurveTo(mainX0, gy, mainX0 + rad, gy);
    profile.lineTo(mainX1 - rad, gy);
    profile.quadraticCurveTo(mainX1, gy, mainX1, gy + rad);
    profile.lineTo(mainX1, lowR - rad * 0.5);
    profile.quadraticCurveTo(mainX1, lowR, mainX1 + rad, lowR);
    profile.lineTo(x1 - rad, lowR);
    profile.quadraticCurveTo(x1, lowR, x1, lowR + rad);
    profile.lineTo(x1, bottomY);
    profile.closePath();

    // Soft contact shadow + strata + pebbles baked once per resize (mood-invariant)
    sctx.save();
    sctx.shadowColor = 'rgba(0,0,0,0.35)';
    sctx.shadowBlur = 24;
    sctx.shadowOffsetY = -4;
    sctx.fillStyle = '#7a3d22';
    sctx.fill(profile);
    sctx.restore();

    sctx.save();
    sctx.clip(profile);
    const bands = ['#7a4326', '#c8693a', '#a8502a', '#dc9a5b', '#8a4526', '#bf5f33', '#6a3720'];
    let y = gy - 6;
    const baseWorldX0 = (this.w - L) / 2;
    for (let i = 0; i < bands.length; i++) {
      const bh = 20 + (i % 3) * 8;
      sctx.fillStyle = bands[i];
      sctx.beginPath();
      sctx.moveTo(x0 - 4, y);
      for (let lx = -4; lx <= L + 4; lx += 14) {
        sctx.lineTo(x0 + lx, y + Math.sin((baseWorldX0 + lx) * 0.03 + i * 1.7) * 2.6);
      }
      sctx.lineTo(x1 + 4, y + bh + 4);
      sctx.lineTo(x0 - 4, y + bh + 4);
      sctx.closePath();
      sctx.fill();
      sctx.strokeStyle = 'rgba(255,230,190,0.18)';
      sctx.lineWidth = 1.5;
      sctx.stroke();
      y += bh;
    }

    sctx.fillStyle = 'rgba(70,35,20,0.4)';
    sctx.beginPath();
    const pebSpanW = Math.max(10, L);
    const pebSpanH = Math.max(10, ledgeH - 10);
    for (let i = 0; i < 40; i++) {
      const px = x0 + ((i * 97) % pebSpanW);
      const py = gy + 22 + ((i * 53) % pebSpanH);
      const rx = 4 + (i % 3) * 2;
      sctx.moveTo(px + rx, py);
      sctx.ellipse(px, py, rx, 2.5 + (i % 2), 0, 0, 6.283);
    }
    sctx.fill();
    sctx.restore();
  }

  private bakeLedgeCache(groundY: number, ledgeH: number, night: number): void {
    const lctx = this.ledgeCache?.getContext('2d');
    if (!this.ledgeCache || !lctx) return;
    const dpr = this.dpr;
    const L = this.ledgeCachedL;
    const x0 = LEDGE_SIDE_PAD;
    const x1 = x0 + L;
    const mainX0 = x0 + L * 0.36;
    const mainX1 = x0 + L * 0.93;
    const gy = LEDGE_TOP_PAD;
    const lowL = gy + 30;
    const lowR = gy + 16;
    const bottomY = gy + ledgeH + LEDGE_BOTTOM_PAD;
    const rad = 16;

    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lctx.clearRect(0, 0, this.ledgeCacheCssW, this.ledgeCacheCssH);

    if (this.soilBaseCache) {
      lctx.drawImage(this.soilBaseCache, 0, 0, this.ledgeCacheCssW, this.ledgeCacheCssH);
    }

    if (night > 0.02) {
      const profile = new Path2D();
      profile.moveTo(x0, bottomY);
      profile.lineTo(x0, lowL + rad);
      profile.quadraticCurveTo(x0, lowL, x0 + rad, lowL);
      profile.lineTo(mainX0 - rad, lowL);
      profile.quadraticCurveTo(mainX0, lowL, mainX0, lowL - rad);
      profile.lineTo(mainX0, gy + rad);
      profile.quadraticCurveTo(mainX0, gy, mainX0 + rad, gy);
      profile.lineTo(mainX1 - rad, gy);
      profile.quadraticCurveTo(mainX1, gy, mainX1, gy + rad);
      profile.lineTo(mainX1, lowR - rad * 0.5);
      profile.quadraticCurveTo(mainX1, lowR, mainX1 + rad, lowR);
      profile.lineTo(x1 - rad, lowR);
      profile.quadraticCurveTo(x1, lowR, x1, lowR + rad);
      profile.lineTo(x1, bottomY);
      profile.closePath();
      lctx.save();
      lctx.clip(profile);
      lctx.fillStyle = `rgba(16,20,60,${night * 0.32})`;
      lctx.fillRect(x0 - 4, gy - 10, L + 8, ledgeH + LEDGE_BOTTOM_PAD + 10);
      lctx.restore();
    }

    // Grass cap along top edge
    const cap = new Path2D();
    cap.moveTo(x0 + 2, lowL);
    cap.lineTo(mainX0 - rad, lowL);
    cap.quadraticCurveTo(mainX0, lowL, mainX0, lowL - rad);
    cap.lineTo(mainX0, gy + rad);
    cap.quadraticCurveTo(mainX0, gy, mainX0 + rad, gy);
    cap.lineTo(mainX1 - rad, gy);
    cap.quadraticCurveTo(mainX1, gy, mainX1, gy + rad);
    cap.lineTo(mainX1, lowR - rad * 0.5);
    cap.quadraticCurveTo(mainX1, lowR, mainX1 + rad, lowR);
    cap.lineTo(x1 - 2, lowR);
    lctx.save();
    lctx.lineJoin = 'round';
    lctx.lineCap = 'round';
    lctx.strokeStyle = rgbToCss(lerpRgb(this.cur.grass, [10, 20, 40], 0.3 + night * 0.25));
    lctx.lineWidth = 20;
    lctx.stroke(cap);
    lctx.strokeStyle = rgbToCss(lerpRgb(this.cur.grass, [10, 20, 60], night * 0.3));
    lctx.lineWidth = 15;
    lctx.stroke(cap);
    lctx.translate(0, -3);
    lctx.strokeStyle = 'rgba(255,255,255,0.32)';
    lctx.lineWidth = 3;
    lctx.stroke(cap);
    lctx.restore();

    void groundY;
  }

  private bakeCloudSprite(): void {
    const cctx = this.cloudSprite?.getContext('2d');
    if (!this.cloudSprite || !cctx) return;
    const dpr = this.dpr;
    cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cctx.clearRect(0, 0, CLOUD_W, CLOUD_H);

    const wCloud = 150;
    const hCloud = 52;
    const cx = CLOUD_PAD_X;
    const cy = CLOUD_TOP_PAD;
    const g = cctx.createLinearGradient(0, cy - hCloud, 0, cy + hCloud * 0.4);
    g.addColorStop(0, this.c('cloud', 0.98));
    g.addColorStop(1, rgbToCss(lerpRgb(this.cur.cloud, this.cur.skyBot, 0.38), 0.95));
    cctx.fillStyle = g;
    cctx.beginPath();
    cctx.arc(cx - wCloud * 0.28, cy, hCloud * 0.46, 0, 6.283);
    cctx.arc(cx - wCloud * 0.04, cy - hCloud * 0.3, hCloud * 0.62, 0, 6.283);
    cctx.arc(cx + wCloud * 0.24, cy - hCloud * 0.06, hCloud * 0.52, 0, 6.283);
    cctx.arc(cx + wCloud * 0.42, cy + hCloud * 0.08, hCloud * 0.36, 0, 6.283);
    cctx.fill();

    cctx.beginPath();
    cctx.roundRect(cx - wCloud * 0.5, cy, wCloud, hCloud * 0.42, hCloud * 0.21);
    cctx.fill();

    cctx.strokeStyle = 'rgba(255,255,255,0.45)';
    cctx.lineWidth = 2;
    cctx.beginPath();
    cctx.arc(cx - wCloud * 0.04, cy - hCloud * 0.3, hCloud * 0.55, Math.PI * 1.1, Math.PI * 1.65);
    cctx.stroke();
  }

  private bakeCelestialSprite(): void {
    const cctx = this.celestialSprite?.getContext('2d');
    if (!this.celestialSprite || !cctx) return;
    const size = this.celestialSprite.width;
    const small = this.w < 640;
    const r = small ? 34 : 50;
    const scale = size / (r * 10);
    const half = r * 5;

    cctx.setTransform(scale, 0, 0, scale, 0, 0);
    cctx.clearRect(0, 0, r * 10, r * 10);

    const glow = cctx.createRadialGradient(half, half, r * 0.4, half, half, r * 5);
    glow.addColorStop(0, this.c('glow', 0.55));
    glow.addColorStop(0.35, this.c('glow', 0.18));
    glow.addColorStop(1, this.c('glow', 0));
    cctx.fillStyle = glow;
    cctx.fillRect(0, 0, r * 10, r * 10);

    const disk = cctx.createRadialGradient(half - r * 0.3, half - r * 0.3, r * 0.1, half, half, r);
    disk.addColorStop(0, '#ffffff');
    disk.addColorStop(0.4, this.c('celestial'));
    disk.addColorStop(1, rgbToCss(lerpRgb(this.cur.celestial, this.cur.glow, 0.55)));
    cctx.fillStyle = disk;
    cctx.beginPath();
    cctx.arc(half, half, r, 0, 6.283);
    cctx.fill();

    const moon = this.num.moon;
    if (moon > 0.05) {
      cctx.fillStyle = `rgba(120,130,175,${0.22 * moon})`;
      cctx.beginPath();
      for (const [dx, dy, dr] of [
        [-0.3, -0.1, 0.22],
        [0.25, 0.25, 0.16],
        [0.1, -0.4, 0.12],
        [-0.15, 0.4, 0.1],
      ]) {
        const cr = dr * r;
        const cx = half + dx * r;
        const cy = half + dy * r;
        cctx.moveTo(cx + cr, cy);
        cctx.arc(cx, cy, cr, 0, 6.283);
      }
      cctx.fill();
    }
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx || this.w === 0) return;
    if (this.cacheDirty || this.cachedW !== this.w || this.cachedH !== this.h || this.cachedDpr !== this.dpr) {
      this.rebuildStaticCaches();
    }

    const { w, h, time: t } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const small = w < 640;
    const ledgeH = Math.max(100, Math.min(190, h * 0.2));
    const groundY = h - ledgeH;
    const scr = Math.min(this.scrollY, h);
    const night = this.num.night;
    const whimsy = this.num.whimsy;

    // 1. Baked Sky
    if (this.skyStrip) {
      ctx.drawImage(this.skyStrip, 0, 0, w, h);
    }

    // 2. Stars (crisp batched fillRect twinkles across 3 alpha buckets -> ~0.1ms)
    if (night > 0.02) {
      ctx.fillStyle = '#ffffff';
      const starXOff = this.px * -6;
      const starYSpan = groundY * 0.85;
      const starYOff = -scr * 0.03;
      for (let bucket = 0; bucket < 3; bucket++) {
        ctx.globalAlpha = night * (0.28 + bucket * 0.26);
        for (let i = 0; i < this.stars.length; i++) {
          const [sx, sy, sr, sp] = this.stars[i];
          const tw = 0.55 + 0.45 * Math.sin(t * 1.6 + sp * 3);
          const b = tw * (1 - sy * 0.7);
          const idx = b < 0.35 ? 0 : b < 0.65 ? 1 : 2;
          if (idx !== bucket) continue;
          const x = sx * w + starXOff;
          const y = sy * starYSpan + starYOff;
          const sz = Math.max(1, sr * 1.35);
          ctx.fillRect(x - sz * 0.5, y - sz * 0.5, sz, sz);
        }
      }
      ctx.globalAlpha = 1;
    }

    // 3. Celestial (baked sprite + 1 batched sun-ray stroke)
    this.drawCelestial(ctx, groundY, small, scr);

    // 4. Low-res ~15Hz aurora ribbons
    if (this.num.aurora > 0.01) this.drawAurora(ctx, groundY, scr);

    // 5. Stamped clouds
    this.drawClouds(ctx, groundY, scr);

    // 6. Cached parallax hills + baked pines (single composite blit when idle)
    const par = (d: number) => this.px * d * 26;
    if (
      this.hillsComposite &&
      this.hillsCompositeCtx &&
      Math.abs(this.px - this.hillsBakedPx) < 0.002 &&
      Math.abs(scr - this.hillsBakedScr) < 0.5
    ) {
      ctx.drawImage(this.hillsComposite, 0, this.hillsCompositeTopY, w, this.hillsCompositeCssH);
    } else if (this.hillsComposite && this.hillsCompositeCtx && Math.abs(this.px - this.tpx) < 0.001) {
      const hctx = this.hillsCompositeCtx;
      const topY = this.hillsCompositeTopY;
      hctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      hctx.clearRect(0, 0, w, this.hillsCompositeCssH);
      hctx.save();
      hctx.translate(0, -topY);
      this.blitHillLayer(hctx, this.hillFarCache, par(0.5), scr * 0.05);
      this.blitHillLayer(hctx, this.hillMidCache, par(0.9), scr * 0.09);
      this.blitHillLayer(hctx, this.hillNearCache, par(1.4), scr * 0.13);
      hctx.restore();
      this.hillsBakedPx = this.px;
      this.hillsBakedScr = scr;
      ctx.drawImage(this.hillsComposite, 0, topY, w, this.hillsCompositeCssH);
    } else {
      this.blitHillLayer(ctx, this.hillFarCache, par(0.5), scr * 0.05);
      this.blitHillLayer(ctx, this.hillMidCache, par(0.9), scr * 0.09);
      this.blitHillLayer(ctx, this.hillNearCache, par(1.4), scr * 0.13);
    }

    // 7. Ambient (behind ledge)
    this.drawPetals(ctx, groundY);
    this.drawFireflies(ctx, groundY);

    // 8. Baked ledge + swaying tufts + bitmap coins + bitmap Mango + dust
    const ledge = this.drawLedge(ctx, groundY, small);
    this.drawCoins(ctx, ledge, groundY, small);
    this.drawMango(ctx, ledge, groundY, small);
    if (this.dust.length > 0) this.drawDust(ctx);

    // 9. Whimsy overlay (baked radial wash + sparkles)
    if (whimsy > 0.01) this.drawWhimsy(ctx, ledge, groundY);

    // 10. Fade to page tone
    if (this.fadeStrip) {
      ctx.drawImage(this.fadeStrip, 0, h - 56, w, 56);
    }
  }

  private drawCelestial(ctx: CanvasRenderingContext2D, groundY: number, small: boolean, scr: number): void {
    const r = small ? 34 : 50;
    const cx = this.w * this.num.celestialX - this.px * 12;
    const cy = groundY * this.num.celestialY + this.py * 6 + scr * 0.06 + Math.sin(this.time * 0.6) * 2;
    const moon = this.num.moon;

    if (this.celestialSprite) {
      const box = r * 10;
      ctx.drawImage(this.celestialSprite, cx - r * 5, cy - r * 5, box, box);
    }

    if (moon <= 0.05) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.time * 0.08);
      ctx.strokeStyle = this.c('celestial', 0.32 * (1 - moon));
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const ang = (i * Math.PI) / 6;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const r0 = r * 1.25;
        const r1 = r * (1.55 + 0.18 * Math.sin(this.time * 1.5 + i));
        ctx.moveTo(cos * r0, sin * r0);
        ctx.lineTo(cos * r1, sin * r1);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawAurora(ctx: CanvasRenderingContext2D, groundY: number, scr: number): void {
    const ac = this.auroraCanvas;
    const actx = this.auroraCtx;
    if (!ac || !actx) return;

    const amt = this.num.aurora;
    const w = this.w;
    const vh = Math.max(120, groundY * 0.72);
    const t = this.time;

    const needsRedraw =
      this.auroraLastTime < 0 ||
      t - this.auroraLastTime >= 0.095 ||
      Math.abs(this.px - this.auroraLastPx) > 0.008 ||
      Math.abs(amt - this.auroraLastAmt) > 0.03;

    if (needsRedraw) {
      const cols: RGB[] = [
        lerpRgb(this.cur.accent, [109, 255, 208], 0.55),
        lerpRgb(this.cur.glow, [255, 156, 224], 0.35),
        lerpRgb(this.cur.accent, [180, 140, 255], 0.6),
      ];

      actx.setTransform(1, 0, 0, 1, 0, 0);
      actx.clearRect(0, 0, ac.width, ac.height);
      actx.setTransform(ac.width / w, 0, 0, ac.height / vh, 0, 0);
      actx.save();
      actx.globalCompositeOperation = 'lighter';

      const step = AURORA_STEP;
      const tops = this.auroraTops;
      const hs = this.auroraHs;
      let count = 0;
      for (let x = -step; x <= w + step; x += step) count++;

      for (let i = 0; i < 3; i++) {
        const base = groundY * (0.16 + i * 0.1);
        const col = cols[i];
        let xi = 0;
        for (let x = -step; x <= w + step; x += step, xi++) {
          const xo = x + this.px * -14 * (i + 1);
          tops[xi] =
            base + Math.sin(xo * 0.004 + t * 0.32 + i * 1.7) * 34 + Math.sin(xo * 0.011 - t * 0.5 + i) * 13;
          hs[xi] = 90 + 46 * Math.sin(xo * 0.006 + t * 0.4 + i * 2.1) + 16 * Math.sin(xo * 0.02 + t * 0.9);
        }

        const g = actx.createLinearGradient(0, base - 70, 0, base + 190);
        g.addColorStop(0, rgbToCss(col, 0));
        g.addColorStop(0.3, rgbToCss(col, 0.34 * amt));
        g.addColorStop(1, rgbToCss(col, 0));
        actx.fillStyle = g;
        actx.beginPath();
        for (let k = 0; k < count; k++) {
          const x = -step + k * step;
          if (k === 0) actx.moveTo(x, tops[k]);
          else actx.lineTo(x, tops[k]);
        }
        for (let k = count - 1; k >= 0; k--) {
          const x = -step + k * step;
          actx.lineTo(x, tops[k] + hs[k]);
        }
        actx.closePath();
        actx.fill();

        actx.strokeStyle = g;
        actx.lineWidth = 5;
        actx.globalAlpha = 0.55;
        actx.beginPath();
        for (let k = 0; k < count; k += 2) {
          const x = -step + k * step;
          actx.moveTo(x, tops[k]);
          actx.lineTo(x, tops[k] + hs[k] * 0.9);
        }
        actx.stroke();
        actx.globalAlpha = 1;
      }
      actx.restore();

      this.auroraLastTime = t;
      this.auroraLastPx = this.px;
      this.auroraLastAmt = amt;
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(ac, 0, scr * 0.04 + this.py * 8, w, vh);
    ctx.restore();
  }

  private drawClouds(ctx: CanvasRenderingContext2D, groundY: number, scr: number): void {
    const sprite = this.cloudSprite;
    if (!sprite) return;
    const span = this.w + 440;
    const small = this.w < 640 ? 0.7 : 1;
    for (const cl of this.clouds) {
      const x = (((cl.x0 * span + this.time * cl.speed + this.px * cl.depth * 34) % span) + span) % span - 220;
      const y = groundY * cl.y + this.py * cl.depth * 8 + scr * 0.05 * cl.depth;
      const s = cl.s * small;
      ctx.drawImage(sprite, x - CLOUD_PAD_X * s, y - CLOUD_TOP_PAD * s, CLOUD_W * s, CLOUD_H * s);
    }
  }

  private blitHillLayer(
    ctx: CanvasRenderingContext2D,
    cache: HillLayerCache | null,
    offX: number,
    offY: number,
  ): void {
    if (!cache) return;
    const dy = cache.topY + offY;
    ctx.drawImage(cache.canvas, offX - HILL_PAD_X, dy, cache.cssW, cache.cssH);
    const botY = dy + cache.cssH - 1;
    if (botY < this.h) {
      ctx.fillStyle = cache.endCss;
      ctx.fillRect(0, botY, this.w, this.h - botY);
    }
  }

  private drawPetals(ctx: CanvasRenderingContext2D, groundY: number): void {
    const t = this.time;
    const span = groundY + 60;
    ctx.fillStyle = this.c('petal', 0.85 - this.num.night * 0.3);
    ctx.beginPath();
    for (const p of this.petals) {
      const y = (((p.off * span + t * p.speed) % span) + span) % span - 20;
      const x = p.bx * this.w + Math.sin(t * 0.7 * p.spin + p.ph) * 46 + this.px * 18;
      const rot = t * p.spin + p.ph;
      const sy = Math.max(0.1, 0.55 + 0.45 * Math.sin(t * 1.3 + p.ph));
      const rx = p.size;
      const ry = p.size * 0.55 * sy;
      ctx.moveTo(x + Math.cos(rot) * rx, y + Math.sin(rot) * rx);
      ctx.ellipse(x, y, rx, ry, rot, 0, 6.283);
    }
    ctx.fill();
  }

  private drawFireflies(ctx: CanvasRenderingContext2D, groundY: number): void {
    const glow = this.glowSprite;
    if (!glow) return;
    const t = this.time;
    const bright = Math.min(1, 0.28 + this.num.night * 0.7 + this.num.whimsy * 0.35);
    const useRainbow = this.num.whimsy > 0.05;
    const whimsyPhase = Math.floor(t * 2);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.flies.length; i++) {
      const f = this.flies[i];
      const x = f.bx * this.w + Math.sin(t * f.sp + f.ph) * 38 + this.px * f.depth * 22;
      const y = f.by * groundY + Math.cos(t * f.sp * 0.8 + f.ph) * 22 + this.py * f.depth * 10;
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.1 + f.ph * 2);
      const a = bright * pulse;
      if (a <= 0.01) continue;
      const rad = f.r * (5 + this.num.whimsy * 2);
      const sprite = useRainbow ? (this.whimsyGlowSprites[(i + whimsyPhase) % 6] ?? glow) : glow;
      ctx.globalAlpha = a;
      ctx.drawImage(sprite, x - rad, y - rad, rad * 2, rad * 2);
    }
    ctx.restore();
  }

  private ledgeGeom(small: boolean): { x0: number; x1: number; mainX0: number; mainX1: number } {
    const L = small ? this.w * 1.06 : Math.min(this.w * 0.9, 1180);
    const x0 = (this.w - L) / 2 + this.px * -10;
    return { x0, x1: x0 + L, mainX0: x0 + L * 0.36, mainX1: x0 + L * 0.93 };
  }

  private drawLedge(
    ctx: CanvasRenderingContext2D,
    groundY: number,
    small: boolean,
  ): { x0: number; x1: number; mainX0: number; mainX1: number } {
    const g = this.ledgeGeom(small);
    const { x0, mainX0, mainX1 } = g;

    if (this.ledgeCache) {
      ctx.drawImage(
        this.ledgeCache,
        x0 - LEDGE_SIDE_PAD,
        groundY - LEDGE_TOP_PAD,
        this.ledgeCacheCssW,
        this.ledgeCacheCssH,
      );
    }

    // Swaying grass tufts batched in a single path
    ctx.fillStyle = rgbToCss(lerpRgb(this.cur.grass, [255, 255, 200], 0.25));
    ctx.beginPath();
    for (let x = mainX0 + 20; x < mainX1 - 10; x += 22) {
      const sway = Math.sin(this.time * 1.8 + x * 0.05) * 1.8;
      ctx.moveTo(x - 3, groundY - 6);
      ctx.lineTo(x + sway, groundY - 17);
      ctx.lineTo(x + 3, groundY - 6);
    }
    ctx.fill();

    // 4 gentle flowers along main terrace
    const flowerX = [0.12, 0.34, 0.82, 0.93];
    const span = mainX1 - mainX0;
    ctx.strokeStyle = '#3f9a52';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < flowerX.length; i++) {
      const x = mainX0 + span * flowerX[i];
      const sway = Math.sin(this.time * 1.4 + i) * 1.5;
      ctx.moveTo(x, groundY - 5);
      ctx.lineTo(x + sway, groundY - 22);
    }
    ctx.stroke();

    for (let i = 0; i < flowerX.length; i++) {
      const x = mainX0 + span * flowerX[i];
      const sway = Math.sin(this.time * 1.4 + i) * 1.5;
      ctx.fillStyle = i % 2 ? this.c('petal') : this.c('accent');
      ctx.beginPath();
      ctx.arc(x + sway, groundY - 24, 5, 0, 6.283);
      ctx.fill();
      ctx.fillStyle = '#fff6c8';
      ctx.beginPath();
      ctx.arc(x + sway, groundY - 24, 2, 0, 6.283);
      ctx.fill();
    }

    return g;
  }

  private drawCoins(
    ctx: CanvasRenderingContext2D,
    ledge: { mainX0: number; mainX1: number },
    groundY: number,
    small: boolean,
  ): void {
    if (!this.coinReady) return;
    const coinSrc = this.coinBmp ?? this.coin;
    const glow = this.coinGlowSprite;
    const span = ledge.mainX1 - ledge.mainX0;
    const size = small ? 28 : 38;
    const defs = [
      [0.12, 78, 0],
      [0.88, 96, 1.6],
      [0.72, 62, 3.1],
    ];
    for (const [fx, hy, ph] of defs) {
      const x = ledge.mainX0 + span * fx;
      const y = groundY - hy + Math.sin(this.time * 1.6 + ph) * 6;
      const sx = Math.cos(this.time * 2.6 + ph);
      if (glow) {
        ctx.drawImage(glow, x - size * 1.1, y - size * 1.1, size * 2.2, size * 2.2);
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(Math.max(0.08, Math.abs(sx)), 1);
      ctx.drawImage(coinSrc, -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }

  private drawMango(
    ctx: CanvasRenderingContext2D,
    ledge: { mainX0: number; mainX1: number },
    groundY: number,
    small: boolean,
  ): void {
    const size = small ? 78 : 104;
    const period = 1.7;
    const cyc = this.time / period;
    const idx = Math.floor(cyc);
    const u = cyc - idx;
    const pose = hopPose(u);
    const span = (ledge.mainX1 - ledge.mainX0) * 0.5;
    const center = ledge.mainX0 + (ledge.mainX1 - ledge.mainX0) * 0.5;
    const dx = Math.min(100, span * 0.4);
    const posA = center - dx;
    const posB = center + dx;
    const from = idx % 2 === 0 ? posA : posB;
    const to = idx % 2 === 0 ? posB : posA;
    const airK = u < 0.18 ? 0 : u > 0.78 ? 1 : (u - 0.18) / 0.6;
    const e = airK * airK * (3 - 2 * airK);
    const x = lerp(from, to, e);
    const dir = to > from ? 1 : -1;

    if (u > 0.78 && u < 0.8 && this.dust.length < 24 && !this.reducedMotion) {
      for (let i = 0; i < 6; i++) {
        this.dust.push({
          x: to + (i - 2.5) * 6,
          y: groundY - 2,
          vx: (i - 2.5) * 16,
          vy: -18 - (i % 3) * 8,
          life: 1,
          r: 3 + (i % 3),
        });
      }
    }

    const lift = pose.lift * size * 0.85;
    const feetY = groundY + 4;
    ctx.fillStyle = `rgba(30,15,10,${0.32 - pose.lift * 0.16})`;
    ctx.beginPath();
    ctx.ellipse(x, feetY, size * 0.34 * (1 - pose.lift * 0.35) * pose.sx, size * 0.07, 0, 0, 6.283);
    ctx.fill();

    if (!this.mangoReady) return;
    const mangoSrc = this.mangoBmp ?? this.mango;
    ctx.save();
    ctx.translate(x, feetY - lift);
    ctx.rotate(dir * (Math.sin(airK * Math.PI) * 0.12) + this.px * 0.04);
    ctx.scale(pose.sx * dir, pose.sy);
    ctx.drawImage(mangoSrc, -size / 2, -size * 0.96, size, size);
    ctx.restore();
  }

  private drawDust(ctx: CanvasRenderingContext2D): void {
    for (const d of this.dust) {
      ctx.fillStyle = `rgba(255,236,200,${Math.max(0, d.life) * 0.5})`;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r * (1.4 - d.life * 0.4), 0, 6.283);
      ctx.fill();
    }
  }

  private drawWhimsy(
    ctx: CanvasRenderingContext2D,
    ledge: { mainX0: number; mainX1: number },
    groundY: number,
  ): void {
    const a = this.num.whimsy;
    const cx = (ledge.mainX0 + ledge.mainX1) / 2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (this.whimsyWashSprite) {
      const washR = Math.min(460, Math.max(this.w, this.h) * 0.36);
      ctx.globalAlpha = a;
      ctx.drawImage(this.whimsyWashSprite, cx - washR, groundY - 40 - washR, washR * 2, washR * 2);
      ctx.globalAlpha = 1;
    }
    for (let i = 0; i < 18; i++) {
      const ph = i * 1.91;
      const sx = cx + Math.sin(this.time * 0.5 + ph) * (120 + i * 22);
      const sy = groundY - 40 - ((this.time * 26 + i * 47) % 200);
      const tw = Math.max(0, Math.sin(this.time * 3 + ph));
      if (tw <= 0.02) continue;
      const sz = 3 + tw * 5;
      ctx.globalAlpha = 0.8 * a * tw;
      ctx.fillStyle = WHIMSY_SPARKLE_COLORS[(i + Math.floor(this.time * 0.83)) % 6];
      ctx.beginPath();
      ctx.moveTo(sx, sy - sz);
      ctx.lineTo(sx + sz * 0.28, sy - sz * 0.28);
      ctx.lineTo(sx + sz, sy);
      ctx.lineTo(sx + sz * 0.28, sy + sz * 0.28);
      ctx.lineTo(sx, sy + sz);
      ctx.lineTo(sx - sz * 0.28, sy + sz * 0.28);
      ctx.lineTo(sx - sz, sy);
      ctx.lineTo(sx - sz * 0.28, sy - sz * 0.28);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

export function hslToRgb(hDeg: number, s: number, l: number): RGB {
  const h = ((hDeg % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
