/**
 * World 1: Sunpetal Meadow — 5 Progressively Escalating Phases (1-1 -> 1-5).
 *
 * All 5 campaign phases are authored, validated, and exported directly through
 * Super Mango Whimsy Studio (`/editor/`) into `src/level/phases/w1_p1.ts`..`w1_p5.ts`.
 *
 * Each phase escalates internally across a Kishōtenketsu arc (Intro -> Twist -> Whimsy Canyon -> Finale)
 * AND across the campaign from welcoming sunlit terraces (1-1) through saws/ladders/cyan geysers (1-2),
 * pendulum/spin axes & orbiting spike blocks (1-3), spike rows/ember geysers/elevator rails (1-4),
 * to the 10-screen (4000px) Grand Gauntlet finale (1-5 in creatorsPlayground.ts).
 */
import type { LevelData } from './types';
import { CREATORS_PLAYGROUND } from './creatorsPlayground';
import { WORLD1_PHASE_1 } from './phases/w1_p1';
import { WORLD1_PHASE_2 } from './phases/w1_p2';
import { WORLD1_PHASE_3 } from './phases/w1_p3';
import { WORLD1_PHASE_4 } from './phases/w1_p4';

export { CREATORS_PLAYGROUND, WORLD1_PHASE_1, WORLD1_PHASE_2, WORLD1_PHASE_3, WORLD1_PHASE_4 };

export const WORLD_1_META = {
  id: 'world1',
  number: 1,
  name: 'Sunpetal Meadow',
  subtitle: '5 Escalating Phases',
} as const;

/** Ordered 5 escalating phases of World 1: Sunpetal Meadow. */
export const WORLD_1_PHASES: readonly LevelData[] = [
  WORLD1_PHASE_1,
  WORLD1_PHASE_2,
  WORLD1_PHASE_3,
  WORLD1_PHASE_4,
  CREATORS_PLAYGROUND,
];

/** Resolve a World 1 phase by id (`w1_p1`..`00_sandbox_01`), phaseCode (`1-1`..`1-5`), or index (`1`..`5`). */
export function getWorld1Phase(key?: string | null): LevelData {
  if (!key) return WORLD1_PHASE_1;
  const norm = key.trim().toLowerCase();
  for (let i = 0; i < WORLD_1_PHASES.length; i++) {
    const lvl = WORLD_1_PHASES[i];
    if (
      lvl.id.toLowerCase() === norm ||
      (lvl.phaseCode && lvl.phaseCode.toLowerCase() === norm) ||
      String(i + 1) === norm
    ) {
      return lvl;
    }
  }
  return WORLD1_PHASE_1;
}

/** Return the next phase in World 1 after `currentId`, or `null` after Phase 1-5 finale. */
export function getNextWorld1Phase(currentId: string): LevelData | null {
  const idx = WORLD_1_PHASES.findIndex((p) => p.id === currentId || p.phaseCode === currentId);
  if (idx < 0 || idx + 1 >= WORLD_1_PHASES.length) return null;
  return WORLD_1_PHASES[idx + 1];
}
