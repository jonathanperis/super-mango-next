/**
 * Pure palette + color helpers for the /about/ diorama (no DOM, no editor imports).
 * Keeps the About bundle tiny and unit-testable.
 */

export type AboutMoodId = 'sunny' | 'misty_dawn' | 'golden_hour' | 'twilight_dusk' | 'alpenglow_sunset';

export interface AboutMood {
  id: AboutMoodId;
  label: string;
  blurb: string;
  skyTop: string;
  skyMid: string;
  skyBot: string;
  accent: string;
  glow: string;
  /** Deep page background tint used under frosted cards. */
  deep: string;
  celestial: string;
  hillFar: string;
  hillMid: string;
  hillNear: string;
  pine: string;
  grass: string;
  cloud: string;
  petal: string;
  /** 0..1: how starry the sky is. */
  night: number;
  /** 0..1: moon instead of sun. */
  moon: number;
  /** Celestial center height as a fraction of the horizon height (0 = top). */
  celestialY: number;
  celestialX: number;
  /** Aurora ribbons on by default for this mood. */
  aurora: boolean;
}

export const ABOUT_MOODS: readonly AboutMood[] = [
  {
    id: 'sunny',
    label: 'Sunny Alpine',
    blurb: 'Crisp azure sky, sunlit terracotta bounce and golden sun shafts.',
    skyTop: '#2576d6',
    skyMid: '#4fa0eb',
    skyBot: '#9bd2f8',
    accent: '#ffd23f',
    glow: '#fff0c2',
    deep: '#0f2a4d',
    celestial: '#fff2b0',
    hillFar: '#7fb4d8',
    hillMid: '#4f9a78',
    hillNear: '#2f7d55',
    pine: '#1e5a42',
    grass: '#6fcf5a',
    cloud: '#ffffff',
    petal: '#ffc4d6',
    night: 0,
    moon: 0,
    celestialY: 0.34,
    celestialX: 0.78,
    aurora: false,
  },
  {
    id: 'misty_dawn',
    label: 'Misty Dawn',
    blurb: 'Soft lavender haze, a pastel peach horizon and cool slate mist.',
    skyTop: '#36529a',
    skyMid: '#7c8cd6',
    skyBot: '#e8cce8',
    accent: '#ffc9a3',
    glow: '#ffe0bc',
    deep: '#1b2349',
    celestial: '#ffe6c8',
    hillFar: '#a9a6d6',
    hillMid: '#6f8fa8',
    hillNear: '#486f7e',
    pine: '#2f4a5f',
    grass: '#8bcf9c',
    cloud: '#f6e8f4',
    petal: '#ffd9e6',
    night: 0.1,
    moon: 0,
    celestialY: 0.7,
    celestialX: 0.24,
    aurora: false,
  },
  {
    id: 'golden_hour',
    label: 'Golden Hour',
    blurb: 'Deep cobalt zenith melting into molten apricot light and amber rim glow.',
    skyTop: '#1c3b78',
    skyMid: '#4c4f8e',
    skyBot: '#f28a52',
    accent: '#ffb24a',
    glow: '#ffc070',
    deep: '#1a2147',
    celestial: '#ffd07a',
    hillFar: '#9b6f88',
    hillMid: '#7c6a4a',
    hillNear: '#4f6a3a',
    pine: '#2c3f2c',
    grass: '#a8c750',
    cloud: '#ffd8b0',
    petal: '#ffc08a',
    night: 0.18,
    moon: 0,
    celestialY: 0.78,
    celestialX: 0.7,
    aurora: false,
  },
  {
    id: 'twilight_dusk',
    label: 'Twilight Dusk',
    blurb: 'Indigo canyon twilight, a rose-plum horizon band and cool crystal glints.',
    skyTop: '#18205c',
    skyMid: '#4c3d8c',
    skyBot: '#de8698',
    accent: '#98d4ff',
    glow: '#b9a6ff',
    deep: '#10143a',
    celestial: '#e9f0ff',
    hillFar: '#5c4a8a',
    hillMid: '#3f3f75',
    hillNear: '#2b3560',
    pine: '#141c3f',
    grass: '#4f9c8a',
    cloud: '#c8b4e8',
    petal: '#b9d4ff',
    night: 0.85,
    moon: 1,
    celestialY: 0.3,
    celestialX: 0.72,
    aurora: true,
  },
  {
    id: 'alpenglow_sunset',
    label: 'Alpenglow Sunset',
    blurb: 'Dramatic violet-indigo ridges ignited by coral-crimson sunset glow.',
    skyTop: '#16164a',
    skyMid: '#6a307e',
    skyBot: '#f45d68',
    accent: '#ffa274',
    glow: '#ff8a7a',
    deep: '#170f3a',
    celestial: '#ffd27a',
    hillFar: '#8a4a7a',
    hillMid: '#5d3a6a',
    hillNear: '#3a2f5c',
    pine: '#1b1540',
    grass: '#8aa84a',
    cloud: '#ff9fa0',
    petal: '#ffb2a0',
    night: 0.5,
    moon: 0,
    celestialY: 0.82,
    celestialX: 0.3,
    aurora: true,
  },
];

export const DEFAULT_MOOD_ID: AboutMoodId = 'sunny';

export function getMood(id: string): AboutMood {
  return ABOUT_MOODS.find((m) => m.id === id) ?? ABOUT_MOODS[0];
}

/** Aurora ribbons render in twilight_dusk, alpenglow_sunset, or whenever Whimsy Mode is on. */
export function auroraEnabled(mood: AboutMood, whimsy: boolean): boolean {
  return whimsy || mood.id === 'twilight_dusk' || mood.id === 'alpenglow_sunset';
}

export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToCss(c: RGB, a = 1): string {
  return a >= 1
    ? `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`
    : `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
}

export function rgbToHex(c: RGB): string {
  const p = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${p(c[0])}${p(c[1])}${p(c[2])}`;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

export function mixHex(a: string, b: string, t: number): string {
  return rgbToHex(lerpRgb(hexToRgb(a), hexToRgb(b), t));
}

export function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/**
 * Squash-and-stretch hop curve. `t` in [0,1) over one hop cycle.
 * Returns vertical lift (0..1) plus scale x/y for the Mango sprite.
 */
export function hopPose(t: number): { lift: number; sx: number; sy: number } {
  const u = ((t % 1) + 1) % 1;
  // anticipation squash 0..0.18, launch/air 0.18..0.78, landing squash 0.78..0.92, settle 0.92..1
  if (u < 0.18) {
    const k = easeInOut(u / 0.18);
    return { lift: 0, sx: 1 + 0.16 * k, sy: 1 - 0.2 * k };
  }
  if (u < 0.78) {
    const k = (u - 0.18) / 0.6;
    const lift = 4 * k * (1 - k);
    const stretch = Math.sin(k * Math.PI);
    // stretched on the way out and in, rounded at apex
    const edge = Math.abs(k - 0.5) * 2;
    const s = 0.14 * edge * stretch + 0.04 * stretch;
    return { lift, sx: 1 - s * 0.7, sy: 1 + s };
  }
  if (u < 0.92) {
    const k = easeInOut((u - 0.78) / 0.14);
    return { lift: 0, sx: 1 + 0.2 * (1 - k) * 1.0 + 0.0, sy: 1 - 0.24 * (1 - k) };
  }
  const k = (u - 0.92) / 0.08;
  return { lift: 0, sx: 1 + 0.02 * Math.sin(k * Math.PI), sy: 1 - 0.02 * Math.sin(k * Math.PI) };
}
