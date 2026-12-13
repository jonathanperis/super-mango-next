/**
 * Rapier3D collision layer bitmasks & interaction-group packing helper.
 *
 * Rapier encodes 32-bit interaction groups as:
 *   upper 16 bits = collider membership bitmask
 *   lower 16 bits = collider filter bitmask (which layers it interacts with)
 */

export const LAYER_TERRAIN_SOLID = 1 << 0;
export const LAYER_PLATFORM_SOLID = 1 << 1;
export const LAYER_WATER_VOLUME = 1 << 2;
export const LAYER_PLAYER = 1 << 3;
export const LAYER_ENEMY = 1 << 4;
export const LAYER_HAZARD = 1 << 5;
export const LAYER_COLLECTIBLE = 1 << 6;
export const LAYER_CLIMBABLE = 1 << 7;
export const LAYER_DEBRIS = 1 << 8;

export const LAYER_ALL_SOLID = LAYER_TERRAIN_SOLID | LAYER_PLATFORM_SOLID;
export const LAYER_ALL = 0xffff;

/**
 * Pack Rapier 32-bit InteractionGroups (`(membership << 16) | filter`).
 */
export function makeCollisionGroups(membership: number, filter: number): number {
  return (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
}
