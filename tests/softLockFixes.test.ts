import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

import { STARTER_TEMPLATES } from '../src/editor/catalog';
import { SandboxEntities } from '../src/gameplay/entities/index';
import { MangoPlayer, PLAYER_FLOOR_SINK, PLAYER_FRAME_H, PLAYER_FRAME_W } from '../src/gameplay/player';
import { createBlankLevel } from '../src/level/codec';
import { FLOOR_Y, TILE_SIZE, platformTopY, worldWidthPx } from '../src/level/coordinates';
import { WORLD1_PHASE_1, WORLD1_PHASE_2, WORLD_1_PHASES } from '../src/level/world1';
import { PhysicsWorld } from '../src/physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../src/physics/validator';

const DT = 1 / 60;

describe('End-of-phase anti-soft-lock & boundary pocket validation', () => {
  test('all 5 World 1 phases and all 5 Studio STARTER_TEMPLATES have zero boundary soft-lock pockets', async () => {
    for (const lv of WORLD_1_PHASES) {
      const physics = await PhysicsWorld.create(lv);
      try {
        const res = validateAndResolveWorldVolumes(lv, physics);
        expect(`${lv.phaseCode}:overlaps:${res.overlaps.join('|')}`).toBe(`${lv.phaseCode}:overlaps:`);
        expect(`${lv.phaseCode}:reach:${res.reachabilityIssues.join('|')}`).toBe(`${lv.phaseCode}:reach:`);
      } finally {
        physics.dispose();
      }
    }

    for (const tpl of STARTER_TEMPLATES) {
      const physics = await PhysicsWorld.create(tpl.level);
      try {
        const res = validateAndResolveWorldVolumes(tpl.level, physics);
        expect(`${tpl.id}:reach:${res.reachabilityIssues.join('|')}`).toBe(`${tpl.id}:reach:`);
      } finally {
        physics.dispose();
      }
    }
  });

  test('validator detects inescapable right-edge and left-edge pockets behind tall terraces', async () => {
    const rightTrap = createBlankLevel({
      screen_count: 6,
      platforms: [
        { x: 2192, tile_height: 1, tile_width: 1, surface: 'terrace' },
        { x: 2240, tile_height: 2, tile_width: 2, surface: 'terrace' }, // ends at 2336, leaving 64px hole [2336..2400]
      ],
    });
    const physicsR = await PhysicsWorld.create(rightTrap);
    try {
      const res = validateAndResolveWorldVolumes(rightTrap, physicsR);
      expect(
        res.reachabilityIssues.some((msg) => msg.includes('enclosed pit [2336..2400]') && msg.includes('right world edge')),
      ).toBe(true);
    } finally {
      physicsR.dispose();
    }

    const leftTrap = createBlankLevel({
      screen_count: 4,
      platforms: [{ x: 144, tile_height: 2, tile_width: 2, surface: 'terrace' }], // 144px hole [0..144]
    });
    const physicsL = await PhysicsWorld.create(leftTrap);
    try {
      const res = validateAndResolveWorldVolumes(leftTrap, physicsL);
      expect(
        res.reachabilityIssues.some((msg) => msg.includes('enclosed pit [0..144]') && msg.includes('left world edge')),
      ).toBe(true);
    } finally {
      physicsL.dispose();
    }
  });

  test('running and jumping past the Goal Star in Phases 1-1 and 1-2 cannot drop Mango into a right-boundary hole', async () => {
    for (const phase of [WORLD1_PHASE_1, WORLD1_PHASE_2]) {
      const physics = await PhysicsWorld.create(phase);
      const scene = new THREE.Scene();
      const player = new MangoPlayer(scene, { physics });
      try {
        player.configureLevel(phase);
        const goalX = phase.last_star!.x;
        const goalTopY = platformTopY(2);
        // Place Mango on top of the goal terrace right beside the Goal Star, then run & jump right toward worldW
        player.wx = goalX - PLAYER_FRAME_W * 0.5;
        player.wy = goalTopY - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
        player.vx = 0;
        player.vy = 0;
        player.onGround = true;

        const worldW = worldWidthPx(phase);
        for (let i = 0; i < 90; i++) {
          const inp = {
            left: false,
            right: true,
            up: false,
            down: false,
            jump: i < 12,
            run: true,
          };
          player.step(DT, inp, null, worldW / TILE_SIZE);
          physics.step(DT);
        }

        // Mango must remain elevated on top of the goal terrace (never dropped down to FLOOR_Y = 252)
        expect(player.getFeetY()).toBeLessThanOrEqual(goalTopY + 4);
        expect(player.getFeetY()).toBeLessThan(FLOOR_Y - 40);
      } finally {
        player.dispose();
        physics.dispose();
      }
    }
  });
});

describe('BLOOM HOP! Whimsy Bud ground-pound bounce recovery', () => {
  test('ground-pounding onto a bounce Whimsy Bud (both initial bloom and re-bounce) clears isGroundPounding and preserves full horizontal steering', async () => {
    const physics = await PhysicsWorld.create(WORLD1_PHASE_1);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });

    try {
      entities.buildLevel(WORLD1_PHASE_1);
      player.configureLevel(WORLD1_PHASE_1);

      const bounceBud = (WORLD1_PHASE_1.wonder_buds || []).find((b) => b.reward === 'bounce' && b.x > 1000)!;
      expect(bounceBud).toBeDefined();
      const budCx = bounceBud.x + 11;

      const testGroundPoundBounce = (label: string) => {
        // Position Mango mid-air right above the bounce Whimsy Bud and actively Ground-Pounding downward
        player.wx = budCx - PLAYER_FRAME_W * 0.5;
        player.wy = bounceBud.y - 52 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK);
        player.vx = 0;
        player.vy = 420;
        player.onGround = false;
        player.isGroundPounding = true;
        player._gpWindupTimer = 0;

        let bouncedUp = false;
        for (let tick = 0; tick < 30; tick++) {
          const inp = { left: false, right: true, up: false, down: false, jump: false, run: true };
          player.step(DT, inp, entities, budCx / TILE_SIZE);
          physics.step(DT);
          entities.step(DT, player, 3, budCx + 400, budCx / TILE_SIZE);
          if (player.vy < -300) {
            bouncedUp = true;
            expect(`${label}:gpCleared:${player.isGroundPounding}`).toBe(`${label}:gpCleared:false`);
            break;
          }
        }
        expect(`${label}:bouncedUp:${bouncedUp}`).toBe(`${label}:bouncedUp:true`);

        // Continue holding Right for 45 frames (0.75s, one bounce arc): Mango must steer cleanly onto the neighboring platform!
        const startX = player.getCenterX();
        for (let tick = 0; tick < 45; tick++) {
          const inp = { left: false, right: true, up: false, down: false, jump: false, run: true };
          player.step(DT, inp, entities, budCx / TILE_SIZE);
          physics.step(DT);
          entities.step(DT, player, 3, budCx + 400, budCx / TILE_SIZE);
        }
        const deltaX = player.getCenterX() - startX;
        expect(player.isGroundPounding).toBe(false);
        expect(deltaX).toBeGreaterThan(45);
        expect(player.getCenterX()).toBeGreaterThan(1384);
      };

      // 1. First slam triggers initial bloom + BLOOM HOP!
      testGroundPoundBounce('initial_bloom');

      // Advance cooldown so the same bloomed bounce bud can re-bounce
      for (let t = 0; t < 20; t++) {
        entities.step(DT, null, 3, budCx + 400, budCx / TILE_SIZE);
      }

      // 2. Second slam onto the already-bloomed bounce bud also clears Ground Pound & restores steering!
      testGroundPoundBounce('rebounce');
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });
});
