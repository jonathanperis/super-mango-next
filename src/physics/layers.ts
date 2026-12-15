/**
 * Pure-TS 2.5D physics solid collision layer bitmasks.
 */

export const LAYER_TERRAIN_SOLID = 1 << 0;
export const LAYER_PLATFORM_SOLID = 1 << 1;

export const LAYER_ALL_SOLID = LAYER_TERRAIN_SOLID | LAYER_PLATFORM_SOLID;
