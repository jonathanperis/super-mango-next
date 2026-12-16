/**
 * Canvas2D living clay diorama for the /about/ hero.
 * Layers: sky gradient, stars, sun/moon, aurora, clouds, hills + pines, ambient fireflies/petals,
 * terraced ledge with strata, spinning coins and a squash-and-stretch hopping Mango.
 * Pure Canvas2D (no WebGL, no three.js) so the About bundle stays tiny.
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
  private readonly cur = {} as Record<ColorKey, RGB>;
  private readonly num: Record<NumKey, number> = {
    night: 0,
    moon: 0,
    celestialX: 0.78,
    celestialY: 0.34,
    aurora: 0,
    whimsy: 0,
  };

  private readonly clouds: Cloud[];
  private readonly flies: Firefly[];
  private readonly petals: Petal[];
  private readonly stars: Array<[number, number, number, number]>;
  private readonly pineSeed: number[];
  private dust: Dust[] = [];
  private lastHopIdx = -1;

  private readonly mango = new Image();
  private readonly coin = new Image();
  private mangoReady = false;
  private coinReady = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly reducedMotion: boolean,
    initialMood: string,
  ) {
    this.ctx = canvas.getContext('2d');
    this.target = getMood(initialMood);
    for (const k of COLOR_KEYS) this.cur[k] = hexToRgb(this.target[k]);
    this.num.night = this.target.night;
    this.num.moon = this.target.moon;
    this.num.celestialX = this.target.celestialX;
    this.num.celestialY = this.target.celestialY;
    this.num.aurora = auroraEnabled(this.target, false) ? 1 : 0;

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

    this.mango.onload = () => {
      this.mangoReady = true;
      this.renderOnce();
    };
    this.coin.onload = () => {
      this.coinReady = true;
      this.renderOnce();
    };
    this.mango.src = new URL('../ui/icon_mango.svg', document.baseURI).href;
    this.coin.src = new URL('../ui/icon_coin.svg', document.baseURI).href;
    this.publish();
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
    this.publish();
    if (this.reducedMotion) {
      this.snap();
      this.renderOnce();
    }
  }

  setWhimsy(on: boolean): void {
    this.whimsyTarget = on;
    this.publish();
    if (this.reducedMotion) {
      this.snap();
      this.renderOnce();
    }
  }

  private snap(): void {
    for (const k of COLOR_KEYS) this.cur[k] = hexToRgb(this.target[k]);
    this.num.night = this.target.night;
    this.num.moon = this.target.moon;
    this.num.celestialX = this.target.celestialX;
    this.num.celestialY = this.target.celestialY;
    this.num.aurora = auroraEnabled(this.target, this.whimsyTarget) ? 1 : 0;
    this.num.whimsy = this.whimsyTarget ? 1 : 0;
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
    const maxDpr = w < 600 ? 1.5 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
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
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.step(dt);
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

  private step(dt: number): void {
    this.time += dt;
    const k = 1 - Math.exp(-dt * 3.2);
    for (const key of COLOR_KEYS) this.cur[key] = lerpRgb(this.cur[key], hexToRgb(this.target[key]), k);
    this.num.night = lerp(this.num.night, this.target.night, k);
    this.num.moon = lerp(this.num.moon, this.target.moon, k);
    this.num.celestialX = lerp(this.num.celestialX, this.target.celestialX, k);
    this.num.celestialY = lerp(this.num.celestialY, this.target.celestialY, k);
    this.num.aurora = lerp(this.num.aurora, auroraEnabled(this.target, this.whimsyTarget) ? 1 : 0, 1 - Math.exp(-dt * 2.2));
    this.num.whimsy = lerp(this.num.whimsy, this.whimsyTarget ? 1 : 0, 1 - Math.exp(-dt * 2.6));
    const pk = 1 - Math.exp(-dt * 5);
    this.px = lerp(this.px, this.tpx, pk);
    this.py = lerp(this.py, this.tpy, pk);
    for (const d of this.dust) {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vy += 30 * dt;
      d.life -= dt * 1.8;
    }
    this.dust = this.dust.filter((d) => d.life > 0);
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
      amp * (0.55 * Math.sin(x * freq + phase) + 0.3 * Math.sin(x * freq * 2.3 + phase * 1.7) + 0.15 * Math.sin(x * freq * 4.1 + phase * 0.6) + 0.55)
    );
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx || this.w === 0) return;
    const { w, h, time: t } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const small = w < 640;
    const ledgeH = Math.max(100, Math.min(190, h * 0.2));
    const groundY = h - ledgeH;
    const scr = Math.min(this.scrollY, h);
    const night = this.num.night;
    const whimsy = this.num.whimsy;

    // 1. Sky
    const sky = ctx.createLinearGradient(0, 0, 0, groundY + 40);
    sky.addColorStop(0, this.c('skyTop'));
    sky.addColorStop(0.5, this.c('skyMid'));
    sky.addColorStop(1, this.c('skyBot'));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // 2. Stars
    if (night > 0.02) {
      ctx.fillStyle = '#ffffff';
      for (const [sx, sy, sr, sp] of this.stars) {
        const tw = 0.55 + 0.45 * Math.sin(t * 1.6 + sp * 3);
        ctx.globalAlpha = night * tw * (1 - sy * 0.7) * 0.9;
        ctx.beginPath();
        ctx.arc(sx * w + this.px * -6, sy * groundY * 0.85 - scr * 0.03, sr * 0.7, 0, 6.283);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // 3. Sun / moon
    this.drawCelestial(ctx, groundY, small, scr);

    // 4. Aurora
    if (this.num.aurora > 0.01) this.drawAurora(ctx, groundY, scr);

    // 5. Clouds
    for (const cl of this.clouds) this.drawCloud(ctx, cl, groundY, scr);

    // 6. Hills + pines
    const par = (d: number) => this.px * d * 26;
    this.drawHill(ctx, 'hillFar', groundY - 120 + scr * 0.05, 90, 0.0042, 1.3, par(0.5), 0.45);
    this.drawHill(ctx, 'hillMid', groundY - 52 + scr * 0.09, 74, 0.0058, 4.1, par(0.9), 0.3);
    this.drawPines(ctx, groundY - 52 + scr * 0.09, 74, 0.0058, 4.1, par(0.9), small);
    this.drawHill(ctx, 'hillNear', groundY + 2 + scr * 0.13, 44, 0.0085, 2.2, par(1.4), 0.2);

    // 7. Ambient (behind ledge)
    this.drawPetals(ctx, groundY);
    this.drawFireflies(ctx, groundY);

    // 8. Ledge, coins, Mango
    const ledge = this.drawLedge(ctx, groundY, small);
    this.drawCoins(ctx, ledge, groundY, small);
    this.drawMango(ctx, ledge, groundY, small);
    this.drawDust(ctx);

    // 9. Whimsy overlay
    if (whimsy > 0.01) this.drawWhimsy(ctx, ledge, groundY);

    // 10. Fade to page tone so the next section blends in
    const fade = ctx.createLinearGradient(0, h - 56, 0, h);
    fade.addColorStop(0, this.c('deep', 0));
    fade.addColorStop(1, this.c('deep', 1));
    ctx.fillStyle = fade;
    ctx.fillRect(0, h - 56, w, 56);
  }

  private drawCelestial(ctx: CanvasRenderingContext2D, groundY: number, small: boolean, scr: number): void {
    const r = small ? 34 : 50;
    const cx = this.w * this.num.celestialX - this.px * 12;
    const cy = groundY * this.num.celestialY + this.py * 6 + scr * 0.06;
    const moon = this.num.moon;
    const bob = Math.sin(this.time * 0.6) * 2;
    const glow = ctx.createRadialGradient(cx, cy + bob, r * 0.4, cx, cy + bob, r * 5);
    glow.addColorStop(0, this.c('glow', 0.55));
    glow.addColorStop(0.35, this.c('glow', 0.18));
    glow.addColorStop(1, this.c('glow', 0));
    ctx.fillStyle = glow;
    ctx.fillRect(cx - r * 5, cy + bob - r * 5, r * 10, r * 10);

    const disk = ctx.createRadialGradient(cx - r * 0.3, cy + bob - r * 0.3, r * 0.1, cx, cy + bob, r);
    disk.addColorStop(0, '#ffffff');
    disk.addColorStop(0.4, this.c('celestial'));
    disk.addColorStop(1, rgbToCss(lerpRgb(this.cur.celestial, this.cur.glow, 0.55)));
    ctx.fillStyle = disk;
    ctx.beginPath();
    ctx.arc(cx, cy + bob, r, 0, 6.283);
    ctx.fill();

    if (moon > 0.05) {
      ctx.fillStyle = `rgba(120,130,175,${0.22 * moon})`;
      for (const [dx, dy, dr] of [
        [-0.3, -0.1, 0.22],
        [0.25, 0.25, 0.16],
        [0.1, -0.4, 0.12],
        [-0.15, 0.4, 0.1],
      ]) {
        ctx.beginPath();
        ctx.arc(cx + dx * r, cy + bob + dy * r, dr * r, 0, 6.283);
        ctx.fill();
      }
    } else {
      // sun rays
      ctx.save();
      ctx.translate(cx, cy + bob);
      ctx.rotate(this.time * 0.08);
      ctx.strokeStyle = this.c('celestial', 0.32 * (1 - moon));
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = 0; i < 12; i++) {
        ctx.rotate(Math.PI / 6);
        ctx.beginPath();
        ctx.moveTo(r * 1.25, 0);
        ctx.lineTo(r * (1.55 + 0.18 * Math.sin(this.time * 1.5 + i)), 0);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawAurora(ctx: CanvasRenderingContext2D, groundY: number, scr: number): void {
    const amt = this.num.aurora;
    const w = this.w;
    const t = this.time;
    const cols: RGB[] = [
      lerpRgb(this.cur.accent, [109, 255, 208], 0.55),
      lerpRgb(this.cur.glow, [255, 156, 224], 0.35),
      lerpRgb(this.cur.accent, [180, 140, 255], 0.6),
    ];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const base = groundY * (0.16 + i * 0.1) + scr * 0.04 + this.py * 8;
      const col = cols[i];
      const step = 12;
      const tops: number[] = [];
      const hs: number[] = [];
      for (let x = -step; x <= w + step; x += step) {
        const xo = x + this.px * -14 * (i + 1);
        tops.push(
          base + Math.sin(xo * 0.004 + t * 0.32 + i * 1.7) * 34 + Math.sin(xo * 0.011 - t * 0.5 + i) * 13,
        );
        hs.push(90 + 46 * Math.sin(xo * 0.006 + t * 0.4 + i * 2.1) + 16 * Math.sin(xo * 0.02 + t * 0.9));
      }
      const g = ctx.createLinearGradient(0, base - 70, 0, base + 190);
      g.addColorStop(0, rgbToCss(col, 0));
      g.addColorStop(0.3, rgbToCss(col, 0.34 * amt));
      g.addColorStop(1, rgbToCss(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      let xi = 0;
      for (let x = -step; x <= w + step; x += step, xi++) {
        if (xi === 0) ctx.moveTo(x, tops[xi]);
        else ctx.lineTo(x, tops[xi]);
      }
      for (let x = w + step, k = tops.length - 1; k >= 0; x -= step, k--) {
        ctx.lineTo(x, tops[k] + hs[k]);
      }
      ctx.closePath();
      ctx.fill();
      // curtain rays
      ctx.strokeStyle = g;
      ctx.lineWidth = 5;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      xi = 0;
      for (let x = -step; x <= w + step; x += step, xi++) {
        if (xi % 2) continue;
        ctx.moveTo(x, tops[xi]);
        ctx.lineTo(x, tops[xi] + hs[xi] * 0.9);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  private drawCloud(ctx: CanvasRenderingContext2D, cl: Cloud, groundY: number, scr: number): void {
    const span = this.w + 440;
    const x = (((cl.x0 * span + this.time * cl.speed + this.px * cl.depth * 34) % span) + span) % span - 220;
    const y = groundY * cl.y + this.py * cl.depth * 8 + scr * 0.05 * cl.depth;
    const s = cl.s * (this.w < 640 ? 0.7 : 1);
    const wCloud = 150 * s;
    const hCloud = 52 * s;
    const g = ctx.createLinearGradient(0, y - hCloud, 0, y + hCloud * 0.4);
    g.addColorStop(0, this.c('cloud', 0.98));
    g.addColorStop(1, rgbToCss(lerpRgb(this.cur.cloud, this.cur.skyBot, 0.38), 0.95));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x - wCloud * 0.28, y, hCloud * 0.46, 0, 6.283);
    ctx.arc(x - wCloud * 0.04, y - hCloud * 0.3, hCloud * 0.62, 0, 6.283);
    ctx.arc(x + wCloud * 0.24, y - hCloud * 0.06, hCloud * 0.52, 0, 6.283);
    ctx.arc(x + wCloud * 0.42, y + hCloud * 0.08, hCloud * 0.36, 0, 6.283);
    ctx.fill();
    // flat clay base
    ctx.beginPath();
    ctx.roundRect(x - wCloud * 0.5, y, wCloud, hCloud * 0.42, hCloud * 0.21);
    ctx.fill();
    // top highlight
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x - wCloud * 0.04, y - hCloud * 0.3, hCloud * 0.55, Math.PI * 1.1, Math.PI * 1.65);
    ctx.stroke();
  }

  private drawHill(
    ctx: CanvasRenderingContext2D,
    key: ColorKey,
    base: number,
    amp: number,
    freq: number,
    phase: number,
    offX: number,
    fog: number,
  ): void {
    const { w, h } = this;
    const g = ctx.createLinearGradient(0, base - amp, 0, base + 60);
    g.addColorStop(0, this.c(key));
    g.addColorStop(1, rgbToCss(lerpRgb(this.cur[key], this.cur.skyBot, fog), 1));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w + 8; x += 8) ctx.lineTo(x, this.hillY(x - offX, base, amp, freq, phase));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  }

  private drawPines(
    ctx: CanvasRenderingContext2D,
    base: number,
    amp: number,
    freq: number,
    phase: number,
    offX: number,
    small: boolean,
  ): void {
    const step = small ? 30 : 38;
    ctx.fillStyle = this.c('pine');
    let i = 0;
    for (let x = 12; x < this.w; x += step, i++) {
      const r = this.pineSeed[i % this.pineSeed.length];
      if (r < 0.32) continue;
      const px = x + (r - 0.5) * 16;
      const y = this.hillY(px - offX, base, amp, freq, phase) + 6;
      const ph = (small ? 26 : 34) + r * 28;
      const sway = Math.sin(this.time * 1.1 + i) * 1.6;
      for (let k = 0; k < 3; k++) {
        const ty = y - ph * (0.32 * k + 0.08);
        const tw = ph * (0.42 - k * 0.09);
        const th = ph * (0.46 - k * 0.04);
        ctx.beginPath();
        ctx.moveTo(px + sway * (k + 1) * 0.5, ty - th);
        ctx.lineTo(px + tw, ty);
        ctx.lineTo(px - tw, ty);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillRect(px - 1.5, y - 4, 3, 6);
    }
  }

  private drawPetals(ctx: CanvasRenderingContext2D, groundY: number): void {
    const t = this.time;
    ctx.fillStyle = this.c('petal', 0.85 - this.num.night * 0.3);
    for (const p of this.petals) {
      const span = groundY + 60;
      const y = (((p.off * span + t * p.speed) % span) + span) % span - 20;
      const x = p.bx * this.w + Math.sin(t * 0.7 * p.spin + p.ph) * 46 + this.px * 18;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * p.spin + p.ph);
      ctx.scale(1, 0.55 + 0.45 * Math.sin(t * 1.3 + p.ph));
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, 6.283);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFireflies(ctx: CanvasRenderingContext2D, groundY: number): void {
    const t = this.time;
    const bright = 0.28 + this.num.night * 0.7 + this.num.whimsy * 0.35;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.flies.length; i++) {
      const f = this.flies[i];
      const x = f.bx * this.w + Math.sin(t * f.sp + f.ph) * 38 + this.px * f.depth * 22;
      const y = f.by * groundY + Math.cos(t * f.sp * 0.8 + f.ph) * 22 + this.py * f.depth * 10;
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.1 + f.ph * 2);
      const a = Math.min(1, bright) * pulse;
      const rad = f.r * (5 + this.num.whimsy * 2);
      const color: RGB = this.num.whimsy > 0.05
        ? lerpRgb(lerpRgb(this.cur.accent, [255, 246, 160], 0.5), hslToRgb((t * 40 + i * 33) % 360, 0.9, 0.7), this.num.whimsy)
        : lerpRgb(this.cur.accent, [255, 246, 160], 0.5);
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, rgbToCss(color, 0.9 * a));
      g.addColorStop(1, rgbToCss(color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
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
    const { x0, x1, mainX0, mainX1 } = g;
    const h = this.h;
    const lowL = groundY + 30;
    const lowR = groundY + 16;
    const rad = 16;

    const profile = new Path2D();
    profile.moveTo(x0, h + 20);
    profile.lineTo(x0, lowL + rad);
    profile.quadraticCurveTo(x0, lowL, x0 + rad, lowL);
    profile.lineTo(mainX0 - rad, lowL);
    profile.quadraticCurveTo(mainX0, lowL, mainX0, lowL - rad);
    profile.lineTo(mainX0, groundY + rad);
    profile.quadraticCurveTo(mainX0, groundY, mainX0 + rad, groundY);
    profile.lineTo(mainX1 - rad, groundY);
    profile.quadraticCurveTo(mainX1, groundY, mainX1, groundY + rad);
    profile.lineTo(mainX1, lowR - rad * 0.5);
    profile.quadraticCurveTo(mainX1, lowR, mainX1 + rad, lowR);
    profile.lineTo(x1 - rad, lowR);
    profile.quadraticCurveTo(x1, lowR, x1, lowR + rad);
    profile.lineTo(x1, h + 20);
    profile.closePath();

    // soft contact shadow / glow
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = -4;
    ctx.fillStyle = '#7a3d22';
    ctx.fill(profile);
    ctx.restore();

    // strata
    ctx.save();
    ctx.clip(profile);
    const bands = ['#7a4326', '#c8693a', '#a8502a', '#dc9a5b', '#8a4526', '#bf5f33', '#6a3720'];
    let y = groundY - 6;
    const night = this.num.night;
    for (let i = 0; i < bands.length; i++) {
      const bh = 20 + (i % 3) * 8;
      ctx.fillStyle = bands[i];
      ctx.beginPath();
      ctx.moveTo(x0 - 4, y);
      for (let x = x0 - 4; x <= x1 + 4; x += 14) {
        ctx.lineTo(x, y + Math.sin(x * 0.03 + i * 1.7) * 2.6);
      }
      ctx.lineTo(x1 + 4, y + bh + 4);
      ctx.lineTo(x0 - 4, y + bh + 4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,230,190,0.18)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      y += bh;
    }
    ctx.fillStyle = 'rgba(70,35,20,0.4)';
    for (let i = 0; i < 40; i++) {
      const px = x0 + ((i * 97) % Math.max(10, x1 - x0));
      const py = groundY + 22 + ((i * 53) % Math.max(10, h - groundY - 10));
      ctx.beginPath();
      ctx.ellipse(px, py, 4 + (i % 3) * 2, 2.5 + (i % 2), 0, 0, 6.283);
      ctx.fill();
    }
    // night tint on soil
    if (night > 0.02) {
      ctx.fillStyle = `rgba(16,20,60,${night * 0.32})`;
      ctx.fillRect(x0 - 4, groundY - 10, x1 - x0 + 8, h);
    }
    ctx.restore();

    // grass cap along top edge
    const cap = new Path2D();
    cap.moveTo(x0 + 2, lowL);
    cap.lineTo(mainX0 - rad, lowL);
    cap.quadraticCurveTo(mainX0, lowL, mainX0, lowL - rad);
    cap.lineTo(mainX0, groundY + rad);
    cap.quadraticCurveTo(mainX0, groundY, mainX0 + rad, groundY);
    cap.lineTo(mainX1 - rad, groundY);
    cap.quadraticCurveTo(mainX1, groundY, mainX1, groundY + rad);
    cap.lineTo(mainX1, lowR - rad * 0.5);
    cap.quadraticCurveTo(mainX1, lowR, mainX1 + rad, lowR);
    cap.lineTo(x1 - 2, lowR);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgbToCss(lerpRgb(this.cur.grass, [10, 20, 40], 0.3 + night * 0.25));
    ctx.lineWidth = 20;
    ctx.stroke(cap);
    ctx.strokeStyle = rgbToCss(lerpRgb(this.cur.grass, [10, 20, 60], night * 0.3));
    ctx.lineWidth = 15;
    ctx.stroke(cap);
    ctx.translate(0, -3);
    ctx.strokeStyle = 'rgba(255,255,255,0.32)';
    ctx.lineWidth = 3;
    ctx.stroke(cap);
    ctx.restore();

    // tufts + flowers on the main terrace
    ctx.fillStyle = rgbToCss(lerpRgb(this.cur.grass, [255, 255, 200], 0.25));
    for (let x = mainX0 + 20; x < mainX1 - 10; x += 22) {
      const sway = Math.sin(this.time * 1.8 + x * 0.05) * 1.8;
      ctx.beginPath();
      ctx.moveTo(x - 3, groundY - 6);
      ctx.lineTo(x + sway, groundY - 17);
      ctx.lineTo(x + 3, groundY - 6);
      ctx.fill();
    }
    const flowerX = [0.12, 0.34, 0.82, 0.93];
    flowerX.forEach((f, i) => {
      const x = mainX0 + (mainX1 - mainX0) * f;
      const sway = Math.sin(this.time * 1.4 + i) * 1.5;
      ctx.strokeStyle = '#3f9a52';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, groundY - 5);
      ctx.lineTo(x + sway, groundY - 22);
      ctx.stroke();
      ctx.fillStyle = i % 2 ? this.c('petal') : this.c('accent');
      ctx.beginPath();
      ctx.arc(x + sway, groundY - 24, 5, 0, 6.283);
      ctx.fill();
      ctx.fillStyle = '#fff6c8';
      ctx.beginPath();
      ctx.arc(x + sway, groundY - 24, 2, 0, 6.283);
      ctx.fill();
    });
    return g;
  }

  private drawCoins(
    ctx: CanvasRenderingContext2D,
    ledge: { mainX0: number; mainX1: number },
    groundY: number,
    small: boolean,
  ): void {
    if (!this.coinReady) return;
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
      ctx.save();
      ctx.translate(x, y);
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, size * 1.1);
      glow.addColorStop(0, this.c('accent', 0.4));
      glow.addColorStop(1, this.c('accent', 0));
      ctx.fillStyle = glow;
      ctx.fillRect(-size * 1.1, -size * 1.1, size * 2.2, size * 2.2);
      ctx.scale(Math.max(0.08, Math.abs(sx)), 1);
      ctx.drawImage(this.coin, -size / 2, -size / 2, size, size);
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

    if (this.lastHopIdx !== idx && u > 0.0) {
      this.lastHopIdx = idx;
    }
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
    // shadow
    ctx.fillStyle = `rgba(30,15,10,${0.32 - pose.lift * 0.16})`;
    ctx.beginPath();
    ctx.ellipse(x, feetY, size * 0.34 * (1 - pose.lift * 0.35) * pose.sx, size * 0.07, 0, 0, 6.283);
    ctx.fill();

    if (!this.mangoReady) return;
    ctx.save();
    ctx.translate(x, feetY - lift);
    ctx.rotate(dir * (Math.sin(airK * Math.PI) * 0.12) + this.px * 0.04);
    ctx.scale(pose.sx * dir, pose.sy);
    ctx.drawImage(this.mango, -size / 2, -size * 0.96, size, size);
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
    const g = ctx.createRadialGradient(cx, groundY - 40, 10, cx, groundY - 40, Math.max(this.w, this.h) * 0.6);
    g.addColorStop(0, this.c('glow', 0.22 * a));
    g.addColorStop(1, this.c('glow', 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    // sparkles
    for (let i = 0; i < 18; i++) {
      const ph = i * 1.91;
      const sx = cx + Math.sin(this.time * 0.5 + ph) * (120 + i * 22);
      const sy = groundY - 40 - ((this.time * 26 + i * 47) % 200);
      const tw = Math.max(0, Math.sin(this.time * 3 + ph));
      const sz = 3 + tw * 5;
      ctx.fillStyle = rgbToCss(hslToRgb((this.time * 50 + i * 40) % 360, 0.9, 0.75), 0.8 * a * tw);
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
