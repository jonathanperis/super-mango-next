/**
 * Exact Super Mango 2D logical pixel <-> 3D diorama world coordinate helpers.
 * 1 tile = 48 logical pixels = 1.0 Three.js world unit.
 */
import type { AxeTrapData, CircularSawData, LevelData, Point2D } from './types';

export const TILE_SIZE = 48;
export const GAME_W = 400;
export const GAME_H = 300;
export const FLOOR_Y = 252;
export const FLOOR_GAP_W = 32;
export const FLOOR_PIECE_W = 16;

export const RAIL_TILE_W = 16;
export const RAIL_TILE_H = 16;
export const BRIDGE_TILE_W = 16;
export const FLOAT_PLATFORM_PIECE_W = 16;
export const SPIKE_TILE_W = 16;
export const SPIKE_TILE_H = 16;

export const LADDER_W = 16;
export const LADDER_H = 22;
export const LADDER_STEP = 8;
export const VINE_W = 16;
export const VINE_H = 32;
export const VINE_STEP = 19;
export const ROPE_W = 16;
export const ROPE_H = 36;
export const ROPE_STEP = 23;

export const SAW_DISPLAY_H = 32;
export const WATER_ART_H = 31;
export const FISH_RENDER_H = 48;

export const DEFAULT_SCREEN_COUNT = 4;

/** Logical 2D pixel X -> 3D world X (1 tile = 48px = 1.0 world unit). */
export function wx(x: number): number {
  return x / TILE_SIZE;
}

/** Logical 2D pixel Y (top=0, bottom=300) -> 3D world Y (up=+Y). */
export function wy(y: number): number {
  return (GAME_H - y) / TILE_SIZE;
}

/** Logical 2D pixel size -> 3D world extent. */
export function wsize(px: number): number {
  return px / TILE_SIZE;
}

/** Top Y (in logical 2D pixels) of a floor-grounded platform of `h` tiles tall. */
export function platformTopY(h: number): number {
  return FLOOR_Y - h * TILE_SIZE + 16;
}

/** Effective screen count for a level. */
export function screenCount(level?: Partial<LevelData> | null): number {
  const sc = Number(level?.screen_count ?? DEFAULT_SCREEN_COUNT);
  return Number.isFinite(sc) && sc > 0 ? Math.floor(sc) : DEFAULT_SCREEN_COUNT;
}

/** Total world width in logical 2D pixels. */
export function worldWidthPx(level?: Partial<LevelData> | null): number {
  return screenCount(level) * GAME_W;
}

/** Total world width in 3D diorama units. */
export function worldWidth3d(level?: Partial<LevelData> | null): number {
  return wx(worldWidthPx(level));
}

/** Effective Y (2D px) for an axe trap entry (defaults to height-3 platform top when y == 0). */
export function axeTrapY(entry?: Partial<AxeTrapData> | null): number {
  const y = Number(entry?.y ?? 0);
  return y !== 0 ? y : platformTopY(3);
}

/** Effective Y (2D px) for a circular saw entry (defaults to height-2 top - SAW_DISPLAY_H when y == 0). */
export function circularSawY(entry?: Partial<CircularSawData> | null): number {
  const y = Number(entry?.y ?? 0);
  return y !== 0 ? y : platformTopY(2) - SAW_DISPLAY_H;
}

/** Water swim baseline Y (2D px) for leaping fish. */
export function fishSwimY(): number {
  return GAME_H - WATER_ART_H - FISH_RENDER_H * 0.5;
}

/** Effective player spawn in logical 2D pixels. */
export function effectiveSpawn(level?: Partial<LevelData> | null): Point2D {
  const sx = Number(level?.player_start_x ?? 0);
  const sy = Number(level?.player_start_y ?? 0);
  if (sx !== 0 || sy !== 0) {
    return { x: sx, y: sy };
  }
  return { x: 80, y: platformTopY(2) };
}
