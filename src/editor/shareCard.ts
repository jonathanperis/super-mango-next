/**
 * Theatrical 1200x630 Studio Course Share Card PNG Generator
 * for Super Mango Whimsy Studio (`/editor/`).
 *
 * Pure metadata helpers (`buildShareCardMetadata`, `detectPhysicsPreset`) run with zero
 * DOM dependencies so headless Bun unit tests can validate all 5 lighting moods,
 * clamped difficulty stars, creator verification badges, and physics preset detection.
 */
import { assetUrl } from '../core/assetBase';
import { encodeLevelShareCodeSync } from '../level/codec';
import {
  BRIDGE_TILE_W,
  FLOOR_GAP_W,
  FLOOR_Y,
  GAME_H,
  RAIL_TILE_W,
  TILE_SIZE,
  effectiveSpawn,
  platformTopY,
  screenCount,
  worldWidthPx,
} from '../level/coordinates';
import type { LevelData, LevelPhysicsOverrides, LightingPreset } from '../level/types';
import {
  LIGHTING_MOOD_META,
  PHYSICS_FIELD_SPECS,
  PHYSICS_PRESETS,
  type LightingMoodMeta,
} from './catalog';
import { encodeQrMatrix, renderQrSvg } from './qr';
import type { CourseAnalytics } from './state';

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 630;

const FONT_FAMILY = '"Inter", "Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif';

interface BackdropTone {
  topHex: string;
  bottomHex: string;
  borderHex: string;
}

const MOOD_BACKDROP_TONES: Record<LightingPreset, BackdropTone> = {
  sunny: {
    topHex: '#0b1c3a',
    bottomHex: '#132e54',
    borderHex: '#5cc6ff',
  },
  misty_dawn: {
    topHex: '#171936',
    bottomHex: '#2c254d',
    borderHex: '#c298e8',
  },
  golden_hour: {
    topHex: '#121836',
    bottomHex: '#331f2a',
    borderHex: '#ffb24a',
  },
  twilight_dusk: {
    topHex: '#0f1333',
    bottomHex: '#2a1a3d',
    borderHex: '#98d4ff',
  },
  alpenglow_sunset: {
    topHex: '#120d2e',
    bottomHex: '#36152c',
    borderHex: '#f45d68',
  },
};

const DIFFICULTY_STAR_LABELS: Record<number, string> = {
  1: 'Gentle Meadow',
  2: 'Breezy Gorge',
  3: 'Spirited Highlands',
  4: 'Twilight Trial',
  5: 'Grand Gauntlet',
};

export interface ShareCardStatChip {
  id: string;
  label: string;
  value: string;
  accentHex: string;
}

export interface ShareCardMoodPalette {
  skyTopHex: string;
  skyMidHex: string;
  skyBottomHex: string;
  accentHex: string;
  swatchHexes: [string, string, string];
  backdropTopHex: string;
  backdropBottomHex: string;
  borderHex: string;
}

export interface ShareCardMetadata {
  eyebrow: string;
  title: string;
  phaseCode: string;
  descriptionTeaser: string;
  difficultyStars: 1 | 2 | 3 | 4 | 5;
  difficultyLabel: string;
  creatorVerified: boolean;
  verifiedLabel: string | null;
  moodId: LightingPreset;
  moodLabel: string;
  moodShortLabel: string;
  moodPalette: ShareCardMoodPalette;
  physicsPresetId: string;
  physicsPresetName: string;
  screenCount: number;
  widthMeters: number;
  parTimeSec: number;
  statChips: ShareCardStatChip[];
  summaryLines: string[];
  qrCaption: string;
}

export type ShareCardDrawable = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

export interface RenderShareCardOptions {
  level: LevelData;
  analytics: CourseAnalytics;
  thumbUrl?: string;
  dioramaUrl?: string | null;
  dioramaImage?: ShareCardDrawable | null;
  shotMode?: '2d' | '3d';
  qrSvgElement?: SVGElement | null;
  qrUrlFallback?: string;
  creatorVerified?: boolean;
  logoUrl?: string;
}

/**
 * Pure helper returning clean ASCII badge text for 3D diorama vs 2D blueprint showcase shots.
 */
export function selectShareCardBackdropLabel(has3dShot: boolean): string {
  return has3dShot ? 'LIVE 3D DIORAMA' : 'BLUEPRINT MAP';
}

function getDrawableDimensions(
  drawable: ShareCardDrawable | null | undefined,
): { width: number; height: number } | null {
  if (!drawable) return null;
  const img = drawable as Partial<HTMLImageElement>;
  if (typeof img.naturalWidth === 'number' || typeof img.naturalHeight === 'number') {
    const w = Number(img.naturalWidth ?? 0);
    const h = Number(img.naturalHeight ?? 0);
    return Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0 ? { width: w, height: h } : null;
  }
  const box = drawable as Partial<HTMLCanvasElement | ImageBitmap>;
  const w = Number(box.width ?? 0);
  const h = Number(box.height ?? 0);
  return Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0 ? { width: w, height: h } : null;
}

function clampDifficultyStars(raw: unknown, fallbackScore: number): 1 | 2 | 3 | 4 | 5 {
  let num = Number(raw);
  if (raw === undefined || raw === null || raw === '' || !Number.isFinite(num)) {
    const score = Number.isFinite(fallbackScore) ? fallbackScore : 30;
    num = Math.ceil(score / 20);
  }
  const clamped = Math.max(1, Math.min(5, Math.round(num)));
  return clamped as 1 | 2 | 3 | 4 | 5;
}

function truncateText(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3)).trimEnd()}...`;
}

/**
 * Detect which Studio physics preset matches `level.physics` (or `'Custom Physics'`
 * when custom overrides diverge from all 5 curated presets).
 */
export function detectPhysicsPreset(
  physics?: LevelPhysicsOverrides | null,
): { id: string; name: string } {
  const phys = physics ?? {};
  const allAuto = PHYSICS_FIELD_SPECS.every((s) => {
    const raw = phys[s.key];
    if (raw === undefined || raw === null) return true;
    const num = Number(raw);
    return !Number.isFinite(num) || num < 0;
  });
  if (allAuto) {
    return { id: PHYSICS_PRESETS[0].id, name: PHYSICS_PRESETS[0].name };
  }

  for (const preset of PHYSICS_PRESETS) {
    const matches = PHYSICS_FIELD_SPECS.every((s) => {
      const raw = phys[s.key];
      const num = raw === undefined || raw === null ? -1 : Number(raw);
      const eff = !Number.isFinite(num) || num < 0 ? s.defaultVal : num;
      return Math.abs(eff - preset.values[s.key]) <= 1e-3;
    });
    if (matches) {
      return { id: preset.id, name: preset.name };
    }
  }

  return { id: 'custom', name: 'Custom Physics' };
}

/**
 * Pure-TS helper constructing crisp Share Card metadata, stat chips, mood palette,
 * difficulty rating, and physics feel detection without touching the DOM.
 */
export function buildShareCardMetadata(
  level: LevelData,
  analytics: CourseAnalytics,
  creatorVerified = false,
): ShareCardMetadata {
  const rawMood = level.defaultLighting;
  const moodId: LightingPreset =
    rawMood && rawMood in LIGHTING_MOOD_META ? rawMood : 'sunny';
  const mood: LightingMoodMeta = LIGHTING_MOOD_META[moodId];
  const backdrop = MOOD_BACKDROP_TONES[moodId];

  const screens = screenCount(level);
  const widthMeters = Number.isFinite(analytics?.widthMeters)
    ? Math.max(1, Math.round(analytics.widthMeters))
    : Math.round((worldWidthPx(level) / TILE_SIZE) * 1.25);
  const parTimeSec = Math.max(
    1,
    Math.round(Number(level.par_time || analytics?.estimatedParSec || 45)),
  );
  const totalCoins = Math.max(0, Math.round(Number(analytics?.totalCoins ?? 0)));
  const totalWonderCoins = Math.max(0, Math.round(Number(analytics?.totalWonderCoins ?? 0)));
  const totalEnemies = Math.max(0, Math.round(Number(analytics?.totalEnemies ?? 0)));
  const totalHazards = Math.max(0, Math.round(Number(analytics?.totalHazards ?? 0)));
  const waterGapCount = Math.max(0, Math.round(Number(analytics?.waterGapCount ?? 0)));
  const waterGapMax = Math.max(1, Math.round(Number(analytics?.waterGapMax ?? 8)));

  const difficultyStars = clampDifficultyStars(level.difficulty, analytics?.difficultyScore ?? 30);
  const difficultyLabel =
    analytics?.difficultyLabel?.trim() || DIFFICULTY_STAR_LABELS[difficultyStars] || 'Breezy';

  const title = truncateText(level.name || 'Untitled Course', 48);
  const phaseCode = truncateText(level.phaseCode || 'C-1', 16) || 'C-1';
  const rawDesc = typeof level.description === 'string' ? level.description.trim() : '';
  const descriptionTeaser = truncateText(rawDesc || mood.description, 114);
  const verified = Boolean(creatorVerified);
  const physicsPreset = detectPhysicsPreset(level.physics);

  const statChips: ShareCardStatChip[] = [
    {
      id: 'screens',
      label: 'COURSE',
      value: `${screens} Scr (${widthMeters}m)`,
      accentHex: '#38bdf8',
    },
    {
      id: 'par',
      label: 'PAR TIME',
      value: `${parTimeSec}s`,
      accentHex: '#ffb938',
    },
    {
      id: 'coins',
      label: 'COINS',
      value: `${totalCoins}`,
      accentHex: '#facc15',
    },
    {
      id: 'whimsy',
      label: 'WHIMSY COINS',
      value: `${totalWonderCoins}`,
      accentHex: '#f472b6',
    },
    {
      id: 'threats',
      label: 'ENEMIES / HAZARDS',
      value: `${totalEnemies} / ${totalHazards}`,
      accentHex: '#fb7185',
    },
    {
      id: 'waterfalls',
      label: 'WATERFALLS',
      value: `${waterGapCount}/${waterGapMax}`,
      accentHex: '#2dd4bf',
    },
    {
      id: 'mood',
      label: 'MOOD',
      value: mood.label,
      accentHex: mood.swatchHexes[1],
    },
    {
      id: 'physics',
      label: 'PHYSICS',
      value: physicsPreset.name,
      accentHex: '#a78bfa',
    },
  ];

  const summaryLines = [
    `Phase ${phaseCode} | ${difficultyStars}/5 Stars (${difficultyLabel}) | ${screens} Screens (${widthMeters}m) | Par ${parTimeSec}s`,
    `Coins: ${totalCoins} | Whimsy Coins: ${totalWonderCoins} | Enemies: ${totalEnemies} | Hazards: ${totalHazards}`,
    `Waterfalls: ${waterGapCount}/${waterGapMax} | Mood: ${mood.label} | Physics: ${physicsPreset.name}`,
  ];

  return {
    eyebrow: 'STUDIO COURSE CARD',
    title,
    phaseCode,
    descriptionTeaser,
    difficultyStars,
    difficultyLabel,
    creatorVerified: verified,
    verifiedLabel: verified ? 'CREATOR VERIFIED' : null,
    moodId,
    moodLabel: mood.label,
    moodShortLabel: mood.shortLabel,
    moodPalette: {
      skyTopHex: mood.skyTopHex,
      skyMidHex: mood.skyMidHex,
      skyBottomHex: mood.skyBottomHex,
      accentHex: mood.accentHex,
      swatchHexes: [...mood.swatchHexes] as [string, string, string],
      backdropTopHex: backdrop.topHex,
      backdropBottomHex: backdrop.bottomHex,
      borderHex: backdrop.borderHex,
    },
    physicsPresetId: physicsPreset.id,
    physicsPresetName: physicsPreset.name,
    screenCount: screens,
    widthMeters,
    parTimeSec,
    statChips,
    summaryLines,
    qrCaption: 'Scan or open link to play on Web & Mobile',
  };
}

// ---------------------------------------------------------------------------
// Canvas Vector Helpers (Zero Unicode Tofu Dependencies)
// ---------------------------------------------------------------------------

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

function drawVectorStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  filled: boolean,
  fillStyle: string,
  strokeStyle: string,
  lineWidth = 1.6,
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * rad;
    const py = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  if (filled) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  } else {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fill();
  }
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = strokeStyle;
  ctx.stroke();
}

function drawVectorCheckShield(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  strokeColor: string,
  fillColor: string,
): void {
  const half = size * 0.5;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy - half);
  ctx.lineTo(cx + half * 0.85, cy - half * 0.58);
  ctx.lineTo(cx + half * 0.78, cy + half * 0.2);
  ctx.quadraticCurveTo(cx + half * 0.5, cy + half * 0.76, cx, cy + half);
  ctx.quadraticCurveTo(cx - half * 0.5, cy + half * 0.76, cx - half * 0.78, cy + half * 0.2);
  ctx.lineTo(cx - half * 0.85, cy - half * 0.58);
  ctx.closePath();
  ctx.fillStyle = fillColor;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx - half * 0.34, cy + half * 0.02);
  ctx.lineTo(cx - half * 0.08, cy + half * 0.3);
  ctx.lineTo(cx + half * 0.4, cy - half * 0.24);
  ctx.lineWidth = Math.max(1.8, size * 0.14);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = strokeColor;
  ctx.stroke();
  ctx.restore();
}

function fitTextWithEllipsis(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${text.slice(0, mid).trimEnd()}...`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo).trimEnd()}...` : '...';
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  opts: {
    height?: number;
    padX?: number;
    font?: string;
    fill?: string | CanvasGradient;
    stroke?: string;
    textColor?: string;
    prefixWidth?: number;
    drawPrefix?: (px: number, py: number, h: number) => void;
  } = {},
): number {
  const height = opts.height ?? 28;
  const padX = opts.padX ?? 12;
  const font = opts.font ?? `700 12px ${FONT_FAMILY}`;
  const prefixWidth = opts.prefixWidth ?? 0;

  ctx.save();
  ctx.font = font;
  const textW = ctx.measureText(text).width;
  const width = Math.ceil(padX * 2 + prefixWidth + textW);

  roundRectPath(ctx, x, y, width, height, height * 0.5);
  ctx.fillStyle = opts.fill ?? 'rgba(15, 23, 42, 0.72)';
  ctx.fill();
  if (opts.stroke) {
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = opts.stroke;
    ctx.stroke();
  }

  if (opts.drawPrefix) {
    opts.drawPrefix(x + padX, y, height);
  }

  ctx.fillStyle = opts.textColor ?? '#f8fafc';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX + prefixWidth, y + height * 0.5 + 0.5);
  ctx.restore();
  return width;
}

async function loadOptionalImage(
  src: string | null | undefined,
  timeoutMs = 1500,
): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === 'undefined') return null;
  return await new Promise<HTMLImageElement | null>((resolve) => {
    let settled = false;
    const img = new Image();
    if (!src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      resolve(null);
    }, timeoutMs);

    const done = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };

    img.onload = () => done(img.naturalWidth > 0 ? img : null);
    img.onerror = () => done(null);
    img.src = src;
  });
}

function drawCourseSilhouetteFallback(
  ctx: CanvasRenderingContext2D,
  level: LevelData,
  meta: ShareCardMetadata,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const worldW = Math.max(400, worldWidthPx(level));
  const mapX = (wxPx: number) => x + 16 + (Math.max(0, Math.min(worldW, wxPx)) / worldW) * (w - 32);
  const mapY = (wyPx: number) => y + 14 + (Math.max(0, Math.min(GAME_H, wyPx)) / GAME_H) * (h - 24);
  const scaleX = (w - 32) / worldW;
  const scaleY = (h - 24) / GAME_H;

  // Soft silhouette hill bands
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  for (let i = 0; i <= 16; i++) {
    const px = x + (i / 16) * w;
    const py = y + h * 0.64 - Math.sin(i * 0.55) * 18 - Math.cos(i * 0.25) * 12;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
  ctx.fill();

  // Architectural blueprint reference grid inside preview
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
  ctx.lineWidth = 1;
  for (let gx = x + 32; gx < x + w; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
  }
  for (let gy = y + 32; gy < y + h; gy += 40) {
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }

  // Ground slab minus water gaps
  const floorTop = mapY(FLOOR_Y);
  const floorH = Math.max(8, y + h - floorTop);
  const gaps = [...(level.floor_gaps || [])]
    .filter((g) => Number.isFinite(g) && g > 0)
    .sort((a, b) => a - b);

  ctx.fillStyle = 'rgba(34, 197, 94, 0.34)';
  ctx.fillRect(x, floorTop, w, 5);
  ctx.fillStyle = 'rgba(146, 94, 58, 0.52)';
  ctx.fillRect(x, floorTop + 5, w, floorH - 5);

  for (const gapX of gaps) {
    const gx = mapX(gapX);
    const gw = Math.max(4, FLOOR_GAP_W * scaleX);
    ctx.fillStyle = '#06b6d4';
    ctx.fillRect(gx, floorTop - 2, gw, floorH + 2);
    ctx.fillStyle = 'rgba(165, 243, 252, 0.72)';
    ctx.fillRect(gx, floorTop - 2, gw, 3);
  }

  // Platforms (terrace / pillar)
  for (const p of level.platforms || []) {
    const px = mapX(p.x);
    const pw = Math.max(6, Math.max(1, p.tile_width || 1) * TILE_SIZE * scaleX);
    const py = mapY(platformTopY(Math.max(1, p.tile_height || 1)));
    const ph = Math.max(6, floorTop - py);
    ctx.fillStyle = p.surface === 'terrace' ? 'rgba(56, 189, 248, 0.55)' : 'rgba(148, 163, 184, 0.48)';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = p.surface === 'terrace' ? '#7dd3fc' : '#cbd5e1';
    ctx.fillRect(px, py, pw, 3);
  }

  // Bridges
  for (const br of level.bridges || []) {
    const bx = mapX(br.x);
    const by = mapY(br.y);
    const bw = Math.max(8, Math.max(1, br.brick_count || 2) * BRIDGE_TILE_W * scaleX);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(bx, by, bw, Math.max(4, 8 * scaleY));
  }

  // Rails & Floating platforms
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.lineWidth = 2;
  for (const r of level.rails || []) {
    const rx = mapX(r.x);
    const ry = mapY(r.y);
    const rw = Math.max(6, Math.max(1, r.w || 1) * RAIL_TILE_W * scaleX);
    const rh = Math.max(6, Math.max(1, r.h || 1) * RAIL_TILE_W * scaleY);
    if (r.layout === 'HORIZ') {
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx + rw, ry);
      ctx.stroke();
    } else if (r.layout === 'VERT') {
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx, ry + rh);
      ctx.stroke();
    } else {
      ctx.strokeRect(rx, ry, rw, rh);
    }
  }
  for (const fp of level.float_platforms || []) {
    const fx = mapX(fp.x);
    const fy = mapY(fp.y);
    const fw = Math.max(8, Math.max(1, fp.tile_count || 2) * 16 * scaleX);
    ctx.fillStyle = fp.mode === 'CRUMBLE' ? '#fb923c' : '#38bdf8';
    ctx.fillRect(fx, fy, fw, Math.max(4, 8 * scaleY));
  }

  // Coins & Whimsy Coins
  ctx.fillStyle = '#fde047';
  for (const c of level.coins || []) {
    ctx.beginPath();
    ctx.arc(mapX(c.x + 8), mapY(c.y + 8), 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const wc of level.wonder_coins || []) {
    const wcx = mapX(wc.x + 12);
    const wcy = mapY(wc.y + 12);
    ctx.fillStyle = '#f472b6';
    ctx.beginPath();
    ctx.arc(wcx, wcy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Enemies & Hazards markers
  ctx.fillStyle = '#fb7185';
  for (const sp of [...(level.spiders || []), ...(level.jumping_spiders || [])]) {
    ctx.fillRect(mapX(sp.x + 16) - 3, floorTop - 6, 6, 6);
  }
  for (const b of [...(level.birds || []), ...(level.faster_birds || [])]) {
    ctx.fillRect(mapX(b.x + 12) - 3, mapY(b.base_y) - 3, 6, 6);
  }
  for (const saw of level.circular_saws || []) {
    ctx.beginPath();
    ctx.arc(mapX(saw.x + 16), mapY(saw.y || FLOOR_Y - 32), 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Spawn beacon & Goal Star
  const spawn = effectiveSpawn(level);
  ctx.fillStyle = '#22d3ee';
  ctx.beginPath();
  ctx.arc(mapX(spawn.x + 12), mapY(spawn.y - 12), 5.5, 0, Math.PI * 2);
  ctx.fill();

  if (level.last_star) {
    drawVectorStar(
      ctx,
      mapX(level.last_star.x + 12),
      mapY(level.last_star.y + 12),
      9,
      4.2,
      true,
      '#fde047',
      '#f59e0b',
      1.4,
    );
  }

  // Subtle silhouette badge in bottom-right
  drawPill(ctx, x + w - 210, y + h - 32, 'COURSE BLUEPRINT SILHOUETTE', {
    height: 22,
    padX: 10,
    font: `700 10px ${FONT_FAMILY}`,
    fill: 'rgba(15, 23, 42, 0.78)',
    stroke: meta.moodPalette.accentHex,
    textColor: '#e2e8f0',
  });
  ctx.restore();
}

function drawQrMatrixDirect(
  ctx: CanvasRenderingContext2D,
  qrText: string,
  x: number,
  y: number,
  size: number,
): boolean {
  const qr = encodeQrMatrix(qrText);
  if (!qr) return false;
  const quiet = 4;
  const total = qr.size + quiet * 2;
  const cell = size / total;
  ctx.fillStyle = '#fffdf4';
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = '#0d131f';
  for (let r = 0; r < qr.size; r++) {
    const row = qr.modules[r];
    for (let c = 0; c < qr.size; c++) {
      if (row[c]) {
        ctx.fillRect(
          Math.floor(x + (c + quiet) * cell),
          Math.floor(y + (r + quiet) * cell),
          Math.ceil(cell),
          Math.ceil(cell),
        );
      }
    }
  }
  return true;
}

/**
 * Render a theatrical 1200x630 Studio Course Card PNG `Blob`.
 */
export async function renderShareCardPngBlob(
  opts: RenderShareCardOptions,
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('DOM canvas is unavailable for Share Card PNG rendering.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D unavailable for share card export.');
  }

  const meta = buildShareCardMetadata(
    opts.level,
    opts.analytics,
    Boolean(opts.creatorVerified),
  );
  const { moodPalette } = meta;

  // Prepare parallel non-blocking image loads (Logo, Blueprint Thumb, QR SVG)
  const resolvedLogoUrl = opts.logoUrl ?? assetUrl('ui/super_mango_whimsy_logo.webp');
  let qrSvgMarkup = '';
  if (opts.qrSvgElement && typeof XMLSerializer !== 'undefined') {
    try {
      qrSvgMarkup = new XMLSerializer().serializeToString(opts.qrSvgElement);
    } catch {
      qrSvgMarkup = '';
    }
  }
  const fallbackQrText = opts.qrUrlFallback?.trim() || encodeLevelShareCodeSync(opts.level);
  if (!qrSvgMarkup && fallbackQrText) {
    qrSvgMarkup = renderQrSvg(fallbackQrText, {
      size: 220,
      darkColor: '#0d131f',
      lightColor: '#fffdf4',
    });
  }
  const qrDataUrl = qrSvgMarkup
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgMarkup)}`
    : undefined;

  const directDiorama =
    opts.shotMode !== '2d' && getDrawableDimensions(opts.dioramaImage)
      ? opts.dioramaImage!
      : null;
  const shouldLoadDioramaUrl =
    opts.shotMode !== '2d' && !directDiorama && Boolean(opts.dioramaUrl?.trim());

  const [logoImg, dioramaUrlImg, thumbImg, qrImg] = await Promise.all([
    loadOptionalImage(resolvedLogoUrl, 1500),
    shouldLoadDioramaUrl ? loadOptionalImage(opts.dioramaUrl, 1500) : Promise.resolve(null),
    loadOptionalImage(opts.thumbUrl, 1500),
    loadOptionalImage(qrDataUrl, 1500),
  ]);

  // -------------------------------------------------------------------------
  // 1. Theatrical Mood-Tinted Backdrop & Glows
  // -------------------------------------------------------------------------
  const bgGrad = ctx.createLinearGradient(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);
  bgGrad.addColorStop(0, moodPalette.backdropTopHex);
  bgGrad.addColorStop(0.58, moodPalette.skyTopHex);
  bgGrad.addColorStop(1, moodPalette.backdropBottomHex);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);

  // Darken slightly so text contrast stays ultra-crisp across bright sunny sky too
  ctx.fillStyle = 'rgba(7, 11, 22, 0.56)';
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);

  const leftGlow = ctx.createRadialGradient(260, 180, 20, 260, 180, 520);
  leftGlow.addColorStop(0, `${moodPalette.skyMidHex}55`);
  leftGlow.addColorStop(0.6, `${moodPalette.skyBottomHex}1f`);
  leftGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = leftGlow;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);

  const rightGlow = ctx.createRadialGradient(1020, 240, 24, 1020, 240, 400);
  rightGlow.addColorStop(0, `${moodPalette.accentHex}40`);
  rightGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = rightGlow;
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT);

  // Subtle architectural studio grid lines
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.032)';
  ctx.lineWidth = 1;
  for (let gx = 40; gx < SHARE_CARD_WIDTH; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, SHARE_CARD_HEIGHT);
    ctx.stroke();
  }
  for (let gy = 40; gy < SHARE_CARD_HEIGHT; gy += 40) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(SHARE_CARD_WIDTH, gy);
    ctx.stroke();
  }
  ctx.restore();

  // Outer card frame + mood top ribbon
  const frameGrad = ctx.createLinearGradient(16, 16, SHARE_CARD_WIDTH - 16, SHARE_CARD_HEIGHT - 16);
  frameGrad.addColorStop(0, moodPalette.swatchHexes[0]);
  frameGrad.addColorStop(0.5, '#ffb938');
  frameGrad.addColorStop(1, moodPalette.swatchHexes[2]);
  roundRectPath(ctx, 14, 14, SHARE_CARD_WIDTH - 28, SHARE_CARD_HEIGHT - 28, 24);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = frameGrad;
  ctx.stroke();

  roundRectPath(ctx, 20, 20, SHARE_CARD_WIDTH - 40, SHARE_CARD_HEIGHT - 40, 19);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.stroke();

  const ribbonGrad = ctx.createLinearGradient(44, 24, SHARE_CARD_WIDTH - 44, 24);
  ribbonGrad.addColorStop(0, moodPalette.swatchHexes[0]);
  ribbonGrad.addColorStop(0.5, moodPalette.swatchHexes[1]);
  ribbonGrad.addColorStop(1, moodPalette.swatchHexes[2]);
  roundRectPath(ctx, 44, 25, SHARE_CARD_WIDTH - 88, 4, 2);
  ctx.fillStyle = ribbonGrad;
  ctx.fill();

  // -------------------------------------------------------------------------
  // 2. Left Header: Eyebrow, Phase, Mood, Creator Verified Seal, Title, Stars
  // -------------------------------------------------------------------------
  const LEFT_X = 44;
  const LEFT_W = 804;
  let pillX = LEFT_X;
  const pillY = 44;

  pillX +=
    drawPill(ctx, pillX, pillY, meta.eyebrow, {
      height: 28,
      padX: 12,
      font: `800 11px ${FONT_FAMILY}`,
      fill: 'rgba(255, 185, 56, 0.16)',
      stroke: 'rgba(255, 185, 56, 0.65)',
      textColor: '#ffd166',
    }) + 8;

  pillX +=
    drawPill(ctx, pillX, pillY, `PHASE ${meta.phaseCode}`, {
      height: 28,
      padX: 12,
      font: `700 12px ${FONT_FAMILY}`,
      fill: 'rgba(56, 189, 248, 0.16)',
      stroke: 'rgba(56, 189, 248, 0.55)',
      textColor: '#bae6fd',
    }) + 8;

  pillX +=
    drawPill(ctx, pillX, pillY, meta.moodLabel.toUpperCase(), {
      height: 28,
      padX: 11,
      font: `700 11px ${FONT_FAMILY}`,
      fill: 'rgba(15, 23, 42, 0.72)',
      stroke: 'rgba(255, 255, 255, 0.22)',
      textColor: '#e2e8f0',
      prefixWidth: 26,
      drawPrefix: (px, py, h) => {
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(px + 4 + i * 7, py + h * 0.5, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = moodPalette.swatchHexes[i];
          ctx.fill();
          ctx.lineWidth = 0.8;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
          ctx.stroke();
        }
      },
    }) + 8;

  if (meta.creatorVerified && meta.verifiedLabel) {
    const sealGrad = ctx.createLinearGradient(pillX, pillY, pillX + 165, pillY + 28);
    sealGrad.addColorStop(0, '#f59e0b');
    sealGrad.addColorStop(1, '#fde047');
    drawPill(ctx, pillX, pillY, meta.verifiedLabel, {
      height: 28,
      padX: 11,
      font: `800 11px ${FONT_FAMILY}`,
      fill: sealGrad,
      stroke: '#fef9c3',
      textColor: '#1e1b0d',
      prefixWidth: 19,
      drawPrefix: (px, py, h) => {
        drawVectorCheckShield(ctx, px + 7, py + h * 0.5, 14, '#fef08a', '#1e1b0d');
      },
    });
  }

  // Course Title
  ctx.save();
  ctx.font = `800 38px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 10;
  const fittedTitle = fitTextWithEllipsis(ctx, meta.title, LEFT_W);
  ctx.fillText(fittedTitle, LEFT_X, 86);
  ctx.restore();

  // Difficulty Vector Stars + Difficulty Label + Physics Feel Badge
  const starRowY = 148;
  for (let i = 0; i < 5; i++) {
    const filled = i < meta.difficultyStars;
    drawVectorStar(
      ctx,
      LEFT_X + 10 + i * 24,
      starRowY,
      10,
      4.6,
      filled,
      '#fbbf24',
      filled ? '#fef08a' : 'rgba(148, 163, 184, 0.45)',
      1.4,
    );
  }

  let tagX = LEFT_X + 134;
  ctx.save();
  ctx.font = `700 15px ${FONT_FAMILY}`;
  ctx.fillStyle = '#fde68a';
  ctx.textBaseline = 'middle';
  const diffText = `${meta.difficultyLabel} (${meta.difficultyStars}/5)`;
  ctx.fillText(diffText, tagX, starRowY + 0.5);
  tagX += ctx.measureText(diffText).width + 14;
  ctx.restore();

  drawPill(ctx, tagX, starRowY - 12, `Feel: ${meta.physicsPresetName}`, {
    height: 24,
    padX: 10,
    font: `700 11px ${FONT_FAMILY}`,
    fill: 'rgba(167, 139, 250, 0.16)',
    stroke: 'rgba(167, 139, 250, 0.5)',
    textColor: '#ddd6fe',
  });

  // Description Teaser
  ctx.save();
  ctx.font = `500 15px ${FONT_FAMILY}`;
  ctx.fillStyle = '#cbd5e1';
  ctx.textBaseline = 'top';
  const fittedDesc = fitTextWithEllipsis(ctx, meta.descriptionTeaser, LEFT_W);
  ctx.fillText(fittedDesc, LEFT_X, 174);
  ctx.restore();

  // -------------------------------------------------------------------------
  // 3. Stylized Blueprint Strip Preview (`788 x 240` inside `804 x 256` frame)
  // -------------------------------------------------------------------------
  const PREVIEW_X = LEFT_X;
  const PREVIEW_Y = 212;
  const PREVIEW_W = LEFT_W;
  const PREVIEW_H = 258;
  const INNER_PAD = 8;
  const INNER_X = PREVIEW_X + INNER_PAD;
  const INNER_Y = PREVIEW_Y + INNER_PAD;
  const INNER_W = PREVIEW_W - INNER_PAD * 2;
  const INNER_H = PREVIEW_H - INNER_PAD * 2;

  roundRectPath(ctx, PREVIEW_X, PREVIEW_Y, PREVIEW_W, PREVIEW_H, 16);
  ctx.fillStyle = 'rgba(8, 13, 24, 0.88)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = `${moodPalette.borderHex}88`;
  ctx.stroke();

  ctx.save();
  roundRectPath(ctx, INNER_X, INNER_Y, INNER_W, INNER_H, 11);
  ctx.clip();

  // Mood-tinted sky wash inside preview strip
  const previewSky = ctx.createLinearGradient(INNER_X, INNER_Y, INNER_X, INNER_Y + INNER_H);
  previewSky.addColorStop(0, moodPalette.skyTopHex);
  previewSky.addColorStop(0.6, moodPalette.skyMidHex);
  previewSky.addColorStop(1, moodPalette.skyBottomHex);
  ctx.fillStyle = previewSky;
  ctx.fillRect(INNER_X, INNER_Y, INNER_W, INNER_H);
  ctx.fillStyle = 'rgba(9, 14, 26, 0.42)';
  ctx.fillRect(INNER_X, INNER_Y, INNER_W, INNER_H);

  const resolved3dImg =
    directDiorama ??
    (opts.shotMode !== '2d' && getDrawableDimensions(dioramaUrlImg) ? dioramaUrlImg : null);
  const resolved2dImg = getDrawableDimensions(thumbImg) ? thumbImg : null;
  const showcaseImg = resolved3dImg ?? resolved2dImg;
  const showcaseSize = getDrawableDimensions(showcaseImg);
  const has3dShot = Boolean(resolved3dImg && showcaseSize);

  if (showcaseImg && showcaseSize) {
    const imgAspect = showcaseSize.width / showcaseSize.height;
    const boxAspect = INNER_W / INNER_H;
    let drawW = INNER_W;
    let drawH = INNER_H;
    let drawX = INNER_X;
    let drawY = INNER_Y;
    if (imgAspect > boxAspect) {
      drawH = INNER_H;
      drawW = drawH * imgAspect;
      drawX = INNER_X + (INNER_W - drawW) * 0.5;
    } else {
      drawW = INNER_W;
      drawH = drawW / imgAspect;
      drawY = INNER_Y + (INNER_H - drawH) * 0.5;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(showcaseImg, drawX, drawY, drawW, drawH);

    const backdropLabel = selectShareCardBackdropLabel(has3dShot);
    drawPill(ctx, INNER_X + 12, INNER_Y + 10, backdropLabel, {
      height: 22,
      padX: 10,
      font: `700 10px ${FONT_FAMILY}`,
      fill: 'rgba(10, 15, 28, 0.8)',
      stroke: has3dShot ? 'rgba(251, 191, 36, 0.72)' : 'rgba(60, 230, 210, 0.45)',
      textColor: has3dShot ? '#fde68a' : '#a5f3fc',
    });
  } else {
    drawCourseSilhouetteFallback(ctx, opts.level, meta, INNER_X, INNER_Y, INNER_W, INNER_H);
  }
  ctx.restore();

  // -------------------------------------------------------------------------
  // 4. Stat Chips Grid (2 rows x 4 cols)
  // -------------------------------------------------------------------------
  const CHIPS_Y = 486;
  const COLS = 4;
  const GAP_X = 12;
  const GAP_Y = 10;
  const CHIP_W = Math.floor((LEFT_W - GAP_X * (COLS - 1)) / COLS);
  const CHIP_H = 46;

  meta.statChips.forEach((chip, idx) => {
    const col = idx % COLS;
    const row = Math.floor(idx / COLS);
    const cx = LEFT_X + col * (CHIP_W + GAP_X);
    const cy = CHIPS_Y + row * (CHIP_H + GAP_Y);

    roundRectPath(ctx, cx, cy, CHIP_W, CHIP_H, 10);
    ctx.fillStyle = 'rgba(12, 19, 34, 0.84)';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();

    // Left accent bar
    roundRectPath(ctx, cx + 6, cy + 8, 4, CHIP_H - 16, 2);
    ctx.fillStyle = chip.accentHex;
    ctx.fill();

    ctx.save();
    ctx.font = `700 10px ${FONT_FAMILY}`;
    ctx.fillStyle = '#94a3b8';
    ctx.textBaseline = 'top';
    ctx.fillText(chip.label, cx + 17, cy + 8);

    ctx.font = `700 14px ${FONT_FAMILY}`;
    ctx.fillStyle = '#f8fafc';
    const fittedVal = fitTextWithEllipsis(ctx, chip.value, CHIP_W - 24);
    ctx.fillText(fittedVal, cx + 17, cy + 23);
    ctx.restore();
  });

  // -------------------------------------------------------------------------
  // 5. Right Column: Super Mango Whimsy Logo + QR Code Block
  // -------------------------------------------------------------------------
  const RIGHT_X = 876;
  const RIGHT_W = 280;

  if (logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
    const maxLogoW = RIGHT_W - 12;
    const maxLogoH = 74;
    const scale = Math.min(maxLogoW / logoImg.naturalWidth, maxLogoH / logoImg.naturalHeight);
    const lw = logoImg.naturalWidth * scale;
    const lh = logoImg.naturalHeight * scale;
    const lx = RIGHT_X + (RIGHT_W - lw) * 0.5;
    const ly = 36 + (maxLogoH - lh) * 0.5;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 12;
    ctx.drawImage(logoImg, lx, ly, lw, lh);
    ctx.restore();
  } else {
    drawPill(ctx, RIGHT_X + 24, 56, 'SUPER MANGO WHIMSY', {
      height: 36,
      padX: 16,
      font: `800 14px ${FONT_FAMILY}`,
      fill: 'rgba(255, 185, 56, 0.2)',
      stroke: '#ffb938',
      textColor: '#fef08a',
    });
  }

  // QR Container Panel
  const QR_CARD_Y = 126;
  const QR_CARD_H = 462;
  roundRectPath(ctx, RIGHT_X, QR_CARD_Y, RIGHT_W, QR_CARD_H, 18);
  ctx.fillStyle = 'rgba(10, 17, 32, 0.84)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = `${moodPalette.borderHex}66`;
  ctx.stroke();

  // White QR Pedestal
  const PED_SIZE = 236;
  const PED_X = RIGHT_X + Math.round((RIGHT_W - PED_SIZE) * 0.5);
  const PED_Y = QR_CARD_Y + 22;
  roundRectPath(ctx, PED_X, PED_Y, PED_SIZE, PED_SIZE, 14);
  ctx.fillStyle = '#fffdf4';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 185, 56, 0.55)';
  ctx.stroke();

  const QR_DRAW_SIZE = 212;
  const QR_DRAW_X = PED_X + Math.round((PED_SIZE - QR_DRAW_SIZE) * 0.5);
  const QR_DRAW_Y = PED_Y + Math.round((PED_SIZE - QR_DRAW_SIZE) * 0.5);

  let drewQr = false;
  if (qrImg && qrImg.naturalWidth > 0 && qrImg.naturalHeight > 0) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrImg, QR_DRAW_X, QR_DRAW_Y, QR_DRAW_SIZE, QR_DRAW_SIZE);
    ctx.restore();
    drewQr = true;
  } else if (fallbackQrText) {
    drewQr = drawQrMatrixDirect(ctx, fallbackQrText, QR_DRAW_X, QR_DRAW_Y, QR_DRAW_SIZE);
  }

  if (!drewQr) {
    ctx.save();
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Share Link Ready', RIGHT_X + RIGHT_W * 0.5, PED_Y + PED_SIZE * 0.5);
    ctx.restore();
  }

  // Play badge & caption below QR
  const badgePadX = 14;
  ctx.save();
  ctx.font = `800 11px ${FONT_FAMILY}`;
  const badgeTextW = ctx.measureText('PLAY IN BROWSER').width;
  ctx.restore();
  const badgeW = Math.ceil(badgePadX * 2 + badgeTextW);
  const badgeX = RIGHT_X + Math.round((RIGHT_W - badgeW) * 0.5);
  drawPill(ctx, badgeX, PED_Y + PED_SIZE + 22, 'PLAY IN BROWSER', {
    height: 26,
    padX: badgePadX,
    font: `800 11px ${FONT_FAMILY}`,
    fill: 'rgba(16, 185, 129, 0.18)',
    stroke: 'rgba(52, 211, 153, 0.65)',
    textColor: '#6ee7b7',
  });

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = `700 15px ${FONT_FAMILY}`;
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('Scan or open link to play', RIGHT_X + RIGHT_W * 0.5, PED_Y + PED_SIZE + 62);
  ctx.font = `600 14px ${FONT_FAMILY}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('on Web & Mobile', RIGHT_X + RIGHT_W * 0.5, PED_Y + PED_SIZE + 84);

  // Divider & compact footer inside QR panel
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(RIGHT_X + 22, QR_CARD_Y + QR_CARD_H - 60);
  ctx.lineTo(RIGHT_X + RIGHT_W - 22, QR_CARD_Y + QR_CARD_H - 60);
  ctx.stroke();

  ctx.font = `600 11px ${FONT_FAMILY}`;
  ctx.fillStyle = '#cbd5e1';
  const idLabel = fitTextWithEllipsis(ctx, `Course ID: ${opts.level.id || 'custom'}`, RIGHT_W - 44);
  ctx.fillText(idLabel, RIGHT_X + RIGHT_W * 0.5, QR_CARD_Y + QR_CARD_H - 44);

  ctx.font = `700 11px ${FONT_FAMILY}`;
  ctx.fillStyle = meta.creatorVerified ? '#fde047' : '#64748b';
  ctx.fillText(
    meta.creatorVerified ? 'Creator Playtest Verified' : 'Super Mango Whimsy Studio',
    RIGHT_X + RIGHT_W * 0.5,
    QR_CARD_Y + QR_CARD_H - 25,
  );
  ctx.restore();

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode share card PNG.'));
    }, 'image/png');
  });
}
