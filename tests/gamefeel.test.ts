import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { FLOOR_Y, GAME_H, GAME_W, TILE_SIZE, platformTopY, wx, wy } from '../src/level/coordinates';
import { CameraRig } from '../src/core/cameraRig';
import { InputController } from '../src/core/input';
import { LAYER_PLATFORM_SOLID, LAYER_TERRAIN_SOLID } from '../src/physics/layers';
import {
  CORNER_SLIP_MAX_PX,
  FRONT_LANE_Z,
  PLATFORM_LIP_PAD_X,
  PLAYER_WALL_HALF_W,
  PhysicsWorld,
} from '../src/physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../src/physics/validator';
import {
  APEX_GRAVITY_MULT,
  APEX_VY_THRESHOLD,
  BACKFLIP_VY_MULT,
  COYOTE_TIME,
  DROP_THROUGH_GRACE_TIME,
  FAST_FALL_INIT_VY,
  GRAVITY,
  GROUND_POUND_SHOCK_RADIUS_PX,
  JUMP_BUFFER_TIME,
  JUMP_VY,
  LEDGE_AUTO_VAULT_TOL_PX,
  MangoPlayer,
  PLAYER_FLOOR_SINK,
  PLAYER_FRAME_H,
  PLAYER_FRAME_W,
  PLAYER_PHYS_PAD_TOP,
  PUSH_SPEED,
  PUSH_VY,
  ROLL_BURST_SPEED,
  SIDE_FLIP_VY_MULT,
  SPRING_HOLD_BOOST,
  WALL_JUMP_VX,
  WALL_JUMP_VY,
  WALL_SLIDE_MAX_VY,
  WATER_SKIM_VY,
  WATER_SKIM_WINDOW,
} from '../src/gameplay/player';
import { SandboxEntities } from '../src/gameplay/entities/index';

const DT = 1 / 60;
const EMPTY_INPUT = { left: false, right: false, up: false, down: false, jump: false, run: false };

describe('Movement & Game-Feel Foundations', () => {
  test('upward head-bonk corner-slip nudges Mango cleanly around outer left & right ceiling edges while preserving upward momentum', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // Register an overhead solid block in open meadow: x = 56..104px (width 48px), underside y = 216px, top y = 200px
      // (clear of Gap 0 [0..32] on the left and Terrace 0 [144..288] on the right!)
      physics.registerKinematicBox(
        'overhead_solid',
        wx(80),
        wy(208),
        FRONT_LANE_Z,
        24 / TILE_SIZE,
        8 / TILE_SIZE,
        0.54,
        LAYER_TERRAIN_SOLID,
      );

      // (a) Left corner graze (~5px overlap): Mango foot/head halfW = 9.6px, block left = 56px.
      // Put Mango center at 51.5px -> right edge at 61.1px (~5.1px overlap <= CORNER_SLIP_MAX_PX=8px)
      player.wx = 51.5 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 0;
      player.onGround = true;

      const startCenterX = player.getCenterX();
      let slippedLeft = false;
      let minFeetY = player.getFeetY();
      let preservedUpwardVy = false;

      // Press jump and hold for 16 frames
      for (let i = 0; i < 16; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
        if (player.lastCornerSlipDir === -1) {
          slippedLeft = true;
          if (player.vy < -100) preservedUpwardVy = true;
        }
        minFeetY = Math.min(minFeetY, player.getFeetY());
      }

      expect(slippedLeft).toBe(true);
      expect(preservedUpwardVy).toBe(true);
      expect(player.getCenterX()).toBeLessThan(startCenterX - 3);
      expect(player.getCenterX()).toBeGreaterThanOrEqual(startCenterX - CORNER_SLIP_MAX_PX - 2);
      // Mango rises well past the overhead underside (216px -> head cleared 216, feet rose well above 210)
      expect(minFeetY).toBeLessThan(202);

      // (b) Right corner graze (~5px overlap): block right = 104px.
      // Put Mango center at 108.5px -> left edge at 98.9px (~5.1px overlap), plenty of room before Terrace 0 (144px)!
      player.resetToSpawn();
      player.wx = 108.5 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = true;

      const startRightCx = player.getCenterX();
      let slippedRight = false;
      let minFeetYRight = player.getFeetY();

      for (let i = 0; i < 16; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
        if (player.lastCornerSlipDir === 1) slippedRight = true;
        minFeetYRight = Math.min(minFeetYRight, player.getFeetY());
      }

      expect(slippedRight).toBe(true);
      expect(player.getCenterX()).toBeGreaterThan(startRightCx + 3);
      expect(minFeetYRight).toBeLessThan(202);

      // (c) Center head-bonk (center at 80px, 24px from either edge > 8px): MUST dead-stop, zero slip!
      player.resetToSpawn();
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = true;

      let centerSlipped = false;
      let hitDeadStop = false;
      for (let i = 0; i < 14; i++) {
        const prevVy = player.vy;
        player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
        if (player.lastCornerSlipDir !== 0) centerSlipped = true;
        if (prevVy < -120 && player.vy === 0) hitDeadStop = true;
      }

      expect(centerSlipped).toBe(false);
      expect(hitDeadStop).toBe(true);
      // Head must stay cleanly at or below the underside y = 216px
      expect(player.wy + PLAYER_PHYS_PAD_TOP).toBeGreaterThanOrEqual(215);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('corner-slip never nudges Mango into an adjacent solid wall', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // Overhead block left edge at x=104px, underside y=216px
      physics.registerKinematicBox(
        'overhead_walled',
        wx(128),
        wy(208),
        FRONT_LANE_Z,
        24 / TILE_SIZE,
        8 / TILE_SIZE,
        0.54,
        LAYER_PLATFORM_SOLID,
      );
      // Solid vertical wall immediately on the left so Mango (wallHalfW = 0.36m = 17.28px) cannot shift left
      // Mango center at 99px -> left wall edge at 99 - 17.28 = 81.72px -> put wall right face at 81px
      physics.registerKinematicBox(
        'left_blocker_wall',
        wx(71),
        wy(228),
        FRONT_LANE_Z,
        10 / TILE_SIZE,
        24 / TILE_SIZE,
        0.54,
        LAYER_TERRAIN_SOLID,
      );

      player.wx = 99 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = true;

      let slipped = false;
      let minCenterX = player.getCenterX();
      for (let i = 0; i < 12; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
        if (player.lastCornerSlipDir !== 0) slipped = true;
        minCenterX = Math.min(minCenterX, player.getCenterX());
      }

      expect(slipped).toBe(false);
      // Never clips into the left blocker wall (right face 81px + wallHalfW 17.28px = 98.28px)
      expect(minCenterX - PLAYER_WALL_HALF_W * TILE_SIZE).toBeGreaterThanOrEqual(80.0);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('expressive jump arc provides apex hang-time, sharper apex air control, snappy variable jump cut, coyote time, and jump buffering', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Held jump: measure apex gravity reduction and apex hang frames
      let apexDeltaVySamples: number[] = [];
      let heldApexFrames = 0;
      let heldMinFeetY = FLOOR_Y;
      for (let i = 0; i < 65; i++) {
        const prevVy = player.vy;
        const wasAirborne = !player.onGround;
        player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
        if (wasAirborne && Math.abs(prevVy) < APEX_VY_THRESHOLD && !player.onGround) {
          heldApexFrames++;
          apexDeltaVySamples.push((player.vy - prevVy) / DT);
        }
        heldMinFeetY = Math.min(heldMinFeetY, player.getFeetY());
        if (i > 10 && player.onGround) break;
      }

      expect(heldApexFrames).toBeGreaterThanOrEqual(6);
      expect(apexDeltaVySamples.length).toBeGreaterThan(0);
      // Effective gravity near apex while holding jump matches GRAVITY * APEX_GRAVITY_MULT
      const avgApexG = apexDeltaVySamples.reduce((a, b) => a + b, 0) / apexDeltaVySamples.length;
      expect(avgApexG).toBeCloseTo(GRAVITY * APEX_GRAVITY_MULT, -1);

      // (b) Early-release short hop: release jump after 3 frames -> crisp jump cut & much lower peak
      player.resetToSpawn();
      let shortMinFeetY = FLOOR_Y;
      let vyBeforeCut = 0;
      let vyAfterCut = 0;
      for (let i = 0; i < 45; i++) {
        if (i === 3) vyBeforeCut = player.vy;
        player.step(DT, { ...EMPTY_INPUT, jump: i < 3 }, null);
        if (i === 3) vyAfterCut = player.vy;
        shortMinFeetY = Math.min(shortMinFeetY, player.getFeetY());
        if (i > 5 && player.onGround) break;
      }

      expect(vyBeforeCut).toBeLessThan(-240);
      expect(vyAfterCut).toBeGreaterThan(vyBeforeCut * 0.6); // cut sharply toward 0
      const heldHeight = FLOOR_Y - heldMinFeetY;
      const shortHeight = FLOOR_Y - shortMinFeetY;
      expect(heldHeight).toBeGreaterThan(62);
      expect(shortHeight).toBeLessThan(heldHeight * 0.55);

      // (c) Apex air acceleration boost when holding jump vs mid-rise air acceleration
      player.resetToSpawn();
      player.onGround = false;
      player.wasOnGround = false;
      player.jumpHeld = true;
      player.vx = 0;
      player.vy = -20; // right inside apex window
      player.wy = 160;
      player.step(DT, { ...EMPTY_INPUT, jump: true, right: true }, null);
      const apexAirVx = player.vx;

      player.resetToSpawn();
      player.onGround = false;
      player.wasOnGround = false;
      player.jumpHeld = true;
      player.vx = 0;
      player.vy = -220; // outside apex window
      player.wy = 160;
      player.step(DT, { ...EMPTY_INPUT, jump: true, right: true }, null);
      const normalAirVx = player.vx;
      expect(apexAirVx).toBeGreaterThan(normalAirVx * 1.04);

      // (d) Coyote time: step off Terrace 0 right lip (x = 288 + 4.8px lip + 9.6px foot = 302.4px -> place at 306px),
      // jump 4 frames after leaving ledge
      player.resetToSpawn();
      player.wx = 306 - PLAYER_FRAME_W * 0.5;
      player.wy = platformTopY(1) - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = true;
      player.coyoteTimer = COYOTE_TIME;
      // Fall off ledge for 4 frames (~0.067s < COYOTE_TIME=0.10s)
      for (let i = 0; i < 4; i++) {
        player.step(DT, EMPTY_INPUT, null);
      }
      expect(player.onGround).toBe(false);
      expect(player.coyoteTimer).toBeGreaterThan(0);
      // Now press Jump -> coyote jump fires!
      player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
      expect(player.vy).toBeLessThan(-280);

      // (e) Jump buffering: press jump 4 frames (~0.067s < JUMP_BUFFER_TIME=0.12s) before touching ground
      player.resetToSpawn();
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 14 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.coyoteTimer = 0;
      player.vy = 210;
      let bufferedJumpFired = false;
      for (let i = 0; i < 10; i++) {
        // Tap jump while still airborne (tick 0) and keep held
        player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
        if (player.vy < -280) {
          bufferedJumpFired = true;
          break;
        }
      }
      expect(JUMP_BUFFER_TIME).toBeGreaterThanOrEqual(0.10);
      expect(bufferedJumpFired).toBe(true);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('tactile ground turnaround skid triggers dust/SFX, faster braking than passive coasting, and symmetric lean', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    let skidDustCount = 0;
    let skidSfxCount = 0;
    const player = new MangoPlayer(scene, {
      physics,
      particles: {
        emitSkidDust: () => skidDustCount++,
        emitStepDust: () => {},
        emitDust: () => {},
      },
      audio: {
        playSkid: () => skidSfxCount++,
        playStep: () => {},
      },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);
      // Start at open meadow center x=340px (plenty of room from Terrace 0 wall at 310px and Gap 1 at 384px!)
      player.wx = 340 - PLAYER_FRAME_W * 0.5;
      player.vx = 240;
      player.onGround = true;

      // Measure passive coast deceleration over 6 frames
      const coastStartVx = player.vx;
      for (let i = 0; i < 6; i++) {
        player.step(DT, EMPTY_INPUT, null);
      }
      const coastDrop = coastStartVx - player.vx;

      // Now measure turnaround skid deceleration over 6 frames (holding Left while moving Right)
      player.wx = 340 - PLAYER_FRAME_W * 0.5;
      player.vx = 240;
      player._currentLean = 0;
      player.onGround = true;
      let sawSkid = false;
      let peakSkidLeanRightToLeft = 0;
      for (let i = 0; i < 6; i++) {
        player.step(DT, { ...EMPTY_INPUT, left: true, run: true }, null);
        if (player.isSkidding) sawSkid = true;
        peakSkidLeanRightToLeft = Math.min(peakSkidLeanRightToLeft, player._currentLean);
      }
      const skidDrop = 240 - player.vx;

      expect(sawSkid).toBe(true);
      expect(skidDustCount).toBeGreaterThan(0);
      expect(skidSfxCount).toBeGreaterThan(0);
      expect(skidDrop).toBeGreaterThan(coastDrop * 1.18);
      expect(Math.abs(peakSkidLeanRightToLeft)).toBeGreaterThan(0.08);

      // Verify symmetric lean when skidding left -> right
      player.wx = 340 - PLAYER_FRAME_W * 0.5;
      player.vx = -240;
      player._currentLean = 0;
      player.onGround = true;
      let sawReverseSkid = false;
      let peakSkidLeanLeftToRight = 0;
      for (let i = 0; i < 6; i++) {
        player.step(DT, { ...EMPTY_INPUT, right: true, run: true }, null);
        if (player.isSkidding) sawReverseSkid = true;
        peakSkidLeanLeftToRight = Math.min(peakSkidLeanLeftToRight, player._currentLean);
      }
      expect(sawReverseSkid).toBe(true);
      // Both directions tilt symmetrically in local lean space
      expect(peakSkidLeanLeftToRight).toBeCloseTo(peakSkidLeanRightToLeft, 2);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('crouch-roll / tumble-dash delivers speed burst, curl & spin, respects PhysicsWorld walls & FLOOR_Y, supports roll-jump, and never hijacks ladders', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    let rollCallbacks = 0;
    const player = new MangoPlayer(scene, {
      physics,
      callbacks: { onRoll: () => rollCallbacks++ },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Trigger via Down + Run from standstill on open flat floor (x = 56px, plenty of room to x = 144 Terrace 0)
      player.wx = 56 - PLAYER_FRAME_W * 0.5;
      player.step(DT, { ...EMPTY_INPUT, down: true, run: true }, null);
      expect(player.isRolling).toBe(true);
      expect(rollCallbacks).toBe(1);
      expect(Math.abs(player.vx)).toBeGreaterThanOrEqual(ROLL_BURST_SPEED - 5);

      let maxVisualPivotLift = 0;
      let minVisualScaleY = 1;
      let sawSpin = false;
      for (let i = 0; i < 10; i++) {
        player.step(DT, EMPTY_INPUT, null);
        // Zero floor sink on every tick of the roll!
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);
        expect(player.visualPivot.position.y).toBeGreaterThanOrEqual(0);
        maxVisualPivotLift = Math.max(maxVisualPivotLift, player.visualPivot.position.y);
        minVisualScaleY = Math.min(minVisualScaleY, player.visualPivot.scale.y);
        if (player.visualPivot.rotation.z < -0.5) sawSpin = true;
      }
      expect(maxVisualPivotLift).toBeGreaterThan(0.1);
      expect(minVisualScaleY).toBeLessThan(0.9);
      expect(sawSpin).toBe(true);

      // (b) Bare Down while walking does NOT trigger involuntary roll; explicit Down + Run rolls into Terrace 0 (x = 144px)
      player.resetToSpawn();
      player.wx = 104 - PLAYER_FRAME_W * 0.5;
      player.vx = 180;
      player.onGround = true;
      player.step(DT, { ...EMPTY_INPUT, right: true, down: true }, null);
      expect(player.isRolling).toBe(false);

      player.step(DT, { ...EMPTY_INPUT, right: true, down: true, run: true }, null);
      expect(player.isRolling).toBe(true);

      let rollCanceledAtWall = false;
      for (let i = 0; i < 20; i++) {
        player.step(DT, { ...EMPTY_INPUT, right: true }, null);
        // Zero brick wall penetration! Visual edge (centerX + 0.36*48) must stop cleanly at Terrace 0 wall (144px)
        expect(player.getCenterX() / TILE_SIZE + PLAYER_WALL_HALF_W).toBeLessThanOrEqual(wx(144) + 0.03);
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        if (!player.isRolling && player.vx === 0) {
          rollCanceledAtWall = true;
          break;
        }
      }
      expect(rollCanceledAtWall).toBe(true);

      // Opposite-direction input cancels an active roll immediately
      player.resetToSpawn();
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.step(DT, { ...EMPTY_INPUT, down: true, run: true, right: true }, null);
      expect(player.isRolling).toBe(true);
      player.step(DT, { ...EMPTY_INPUT, left: true }, null);
      expect(player.isRolling).toBe(false);

      // (c) Roll-jump cancel: jumping mid-roll exits roll immediately and carries boosted horizontal speed
      player.resetToSpawn();
      player.wx = 64 - PLAYER_FRAME_W * 0.5;
      player.step(DT, { ...EMPTY_INPUT, down: true, run: true }, null);
      expect(player.isRolling).toBe(true);
      player.step(DT, { ...EMPTY_INPUT, jump: true, right: true }, null);
      expect(player.isRolling).toBe(false);
      expect(player.onGround).toBe(false);
      expect(player.vy).toBeLessThan(-280);
      expect(player.vx).toBeGreaterThanOrEqual(240);
      expect(player.visualPivot.position.y).toBe(0);

      // (d) Ladder descent priority: pressing Down on top of a ladder grabs the ladder instead of rolling
      const ladderLevel = {
        ...CREATORS_PLAYGROUND,
        ladders: [{ x: 200, y: platformTopY(1), tile_count: 6 }],
      };
      const ladPhysics = await PhysicsWorld.create(ladderLevel);
      const ladPlayer = new MangoPlayer(scene, { physics: ladPhysics });
      try {
        ladPlayer.configureLevel(ladderLevel);
        ladPlayer.wx = 200 + 8 - PLAYER_FRAME_W * 0.5;
        ladPlayer.wy = platformTopY(1) - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
        ladPlayer.onGround = true;
        ladPlayer.step(DT, { ...EMPTY_INPUT, down: true, run: true }, null);
        expect(ladPlayer.onVine).toBe(true);
        expect(ladPlayer.isRolling).toBe(false);
      } finally {
        ladPlayer.dispose();
        ladPhysics.dispose();
      }
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('cliff-edge teeter pose activates near waterfall gaps and terrace ledges with zero position drift', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Flat spawn meadow: NOT teetering
      player.step(DT, EMPTY_INPUT, null);
      expect(player.isTeetering).toBe(false);
      expect(player.teeterDir).toBe(0);

      // (b) Right edge before Waterfall Gap 1 (gap starts at x = 384px): place center at 378px
      player.wx = 378 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.onGround = true;
      // Let PhysicsWorld settle exact skin offset on tick 0, then verify zero drift across 30 teeter ticks!
      player.step(DT, EMPTY_INPUT, null);
      const startWx = player.wx;
      const startWy = player.wy;

      const leans: number[] = [];
      for (let i = 0; i < 30; i++) {
        player.step(DT, EMPTY_INPUT, null);
        leans.push(player._currentLean);
      }

      expect(player.isTeetering).toBe(true);
      expect(player.teeterDir).toBe(1);
      // Teeter wobbles visually while keeping horizontal position frozen & feet seated on FLOOR_Y
      expect(Math.max(...leans) - Math.min(...leans)).toBeGreaterThan(0.05);
      expect(Math.abs(player.wx - startWx)).toBeLessThan(0.001);
      expect(player.onGround).toBe(true);
      expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
      expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);

      // (c) Left edge of Terrace 0 (x = 144..288, y = 220): place center at 148px
      player.wx = 148 - PLAYER_FRAME_W * 0.5;
      player.wy = platformTopY(1) - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.onGround = true;
      player.step(DT, EMPTY_INPUT, null);
      expect(player.isTeetering).toBe(true);
      expect(player.teeterDir).toBe(-1);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('InputController preserves exact 6-key PlayerInput contract and supports X/J sprint keys + last-pressed turnaround priority', () => {
    const ic = new InputController();
    try {
      // Exact 6-key backwards compatibility
      expect(ic.readInput({ right: true, jump: true })).toEqual({
        left: false,
        right: true,
        up: false,
        down: false,
        jump: true,
        run: false,
      });

      // Simulate keydown/keyup handlers directly to verify X/J sprint & SOCD turnaround priority in headless Bun
      const onKeyDown = (ic as any)._onKeyDown as (e: any) => void;
      const onKeyUp = (ic as any)._onKeyUp as (e: any) => void;
      const mkEvent = (code: string) => ({ code, preventDefault() {} });

      onKeyDown(mkEvent('KeyX'));
      expect(ic.readInput().run).toBe(true);
      onKeyUp(mkEvent('KeyX'));
      expect(ic.readInput().run).toBe(false);

      onKeyDown(mkEvent('KeyJ'));
      expect(ic.readInput().run).toBe(true);
      onKeyUp(mkEvent('KeyJ'));

      // Hold Right then press Left without releasing Right -> Left takes priority for instant skid!
      onKeyDown(mkEvent('ArrowRight'));
      expect(ic.readInput().right).toBe(true);
      expect(ic.readInput().left).toBe(false);

      onKeyDown(mkEvent('ArrowLeft'));
      expect(ic.readInput().left).toBe(true);
      expect(ic.readInput().right).toBe(false);

      // Release Left -> cleanly falls back to still-held Right
      onKeyUp(mkEvent('ArrowLeft'));
      expect(ic.readInput().right).toBe(true);
      expect(ic.readInput().left).toBe(false);
    } finally {
      ic.dispose();
    }
  });

  test('600-tick idle stability regression guard with active moving entities remains 100% grounded', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      for (let i = 0; i < 600; i++) {
        player.step(DT, EMPTY_INPUT, entities, 4.35);
        physics.step(DT);
        entities.step(DT, player, 3, 460, 4.35);
        expect(player.onGround).toBe(true);
        expect(player.isRolling).toBe(false);
        expect(player.isSkidding).toBe(false);
        expect(player.isTeetering).toBe(false);
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);
      }
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('velocity-scaled spring landing squash-and-recover, bouncepad stretch, sprint lean, idle breathe/blink, and apex flutter kick', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Soft drop vs hard drop landing squash scaling + spring rebound overshoot
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 4 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 140;
      player.step(DT, EMPTY_INPUT, entities);
      const softSquashY = player.visualPivot.scale.y;

      player.resetToSpawn();
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 6 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 380;
      player.step(DT, EMPTY_INPUT, entities);
      const hardSquashY = player.visualPivot.scale.y;
      expect(hardSquashY).toBeLessThan(softSquashY - 0.05);

      let maxReboundY = hardSquashY;
      for (let i = 0; i < 24; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        maxReboundY = Math.max(maxReboundY, player.visualPivot.scale.y);
      }
      // Spring-damped recovery rebounds subtly past 1.0 before settling!
      expect(maxReboundY).toBeGreaterThan(1.015);
      expect(player.visualPivot.scale.y).toBeGreaterThan(0.95);
      expect(player.visualPivot.scale.y).toBeLessThan(1.05);

      // (b) Bouncepad launch applies joyous vertical stretch impulse
      const smallPad = CREATORS_PLAYGROUND.bouncepads_small[0];
      player.resetToSpawn();
      player.wx = smallPad.x + 24 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 4 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 120;
      player.step(DT, EMPTY_INPUT, entities);
      expect(player.vy).toBeLessThan(-350);
      expect(player.visualPivot.scale.y).toBeGreaterThan(1.25);

      // (c) Apex flutter kick triggers while holding jump near apex
      player.resetToSpawn();
      let sawFlutter = false;
      for (let i = 0; i < 40; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
        if (player.isApexFluttering) sawFlutter = true;
      }
      expect(sawFlutter).toBe(true);

      // (d) Sprint lean is deeper than walk lean
      player.resetToSpawn();
      player.wx = 64 - PLAYER_FRAME_W * 0.5;
      player.vx = player.physics.walk_max_speed;
      player._currentLean = 0;
      for (let i = 0; i < 20; i++) {
        player.wx = 64 - PLAYER_FRAME_W * 0.5;
        player.vx = player.physics.walk_max_speed;
        player.step(DT, { ...EMPTY_INPUT, right: true }, null);
      }
      const walkLeanAbs = Math.abs(player._currentLean);

      player._currentLean = 0;
      for (let i = 0; i < 20; i++) {
        player.wx = 64 - PLAYER_FRAME_W * 0.5;
        player.vx = player.physics.run_max_speed;
        player.step(DT, { ...EMPTY_INPUT, right: true, run: true }, null);
      }
      const sprintLeanAbs = Math.abs(player._currentLean);
      expect(sprintLeanAbs).toBeGreaterThan(walkLeanAbs + 0.02);

      // (e) Playful idle breathing + natural blink after 2.6s (pure during first 1.0s)
      player.resetToSpawn();
      let blinkedEarly = false;
      let blinkedLater = false;
      let minBreatheY = 2;
      let maxBreatheY = 0;
      for (let i = 0; i < 200; i++) {
        player.step(DT, EMPTY_INPUT, null);
        if (i < 60 && player.isBlinking) blinkedEarly = true;
        if (i >= 150 && player.isBlinking) blinkedLater = true;
        minBreatheY = Math.min(minBreatheY, player.visualPivot.scale.y);
        maxBreatheY = Math.max(maxBreatheY, player.visualPivot.scale.y);
      }
      expect(blinkedEarly).toBe(false);
      expect(blinkedLater).toBe(true);
      expect(maxBreatheY - minBreatheY).toBeGreaterThan(0.015);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('mid-air fast-fall stomp-drop accelerates descent with steering and strict PhysicsWorld floor safety while Down+Run preserves ground pound', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    let gpCount = 0;
    const player = new MangoPlayer(scene, {
      physics,
      callbacks: { onGroundPound: () => gpCount++ },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Neutral fall time from y = 120px to FLOOR_Y
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = 120 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 0;
      let neutralTicks = 0;
      for (let i = 0; i < 60; i++) {
        player.step(DT, EMPTY_INPUT, null);
        neutralTicks++;
        if (player.onGround) break;
      }

      // (b) Controlled Fast-Fall (holding Down + steering Right) from y = 120px to FLOOR_Y
      player.resetToSpawn();
      player.wx = 64 - PLAYER_FRAME_W * 0.5;
      player.wy = 120 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 0;
      const startX = player.getCenterX();
      let fastTicks = 0;
      let sawFastFall = false;
      let peakFastVy = 0;
      for (let i = 0; i < 60; i++) {
        player.step(DT, { ...EMPTY_INPUT, down: true, right: true }, null);
        fastTicks++;
        if (player.isFastFalling) sawFastFall = true;
        peakFastVy = Math.max(peakFastVy, player.vy);
        // Zero floor sink on every tick!
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        if (player.onGround) break;
      }

      expect(sawFastFall).toBe(true);
      expect(player.isGroundPounding).toBe(false);
      expect(peakFastVy).toBeGreaterThanOrEqual(FAST_FALL_INIT_VY);
      expect(fastTicks).toBeLessThan(neutralTicks);
      // Preserves crisp horizontal air steering during fast-fall
      expect(player.getCenterX()).toBeGreaterThan(startX + 4);
      expect(player.onGround).toBe(true);
      expect(player.isFastFalling).toBe(false);
      expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
      expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);

      // (c) Mid-air Down + Run triggers full Ground Pound slam cleanly with zero floor sink
      player.resetToSpawn();
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = 120 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 0;
      player.step(DT, { ...EMPTY_INPUT, down: true, run: true }, null);
      expect(player.isGroundPounding).toBe(true);
      for (let i = 0; i < 45; i++) {
        player.step(DT, EMPTY_INPUT, null);
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        if (player.onGround) break;
      }
      expect(gpCount).toBe(1);
      expect(player.onGround).toBe(true);
      // Settle 2 ticks post-slam and verify rock-solid 1:1 FLOOR_Y seating (zero floor sink!)
      player.step(DT, EMPTY_INPUT, null);
      player.step(DT, EMPTY_INPUT, null);
      expect(player.onGround).toBe(true);
      expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
      expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('Mango rides surging WONDER_WAVE platforms smoothly with zero detachment/jitter and steps cleanly onto micro-missed ledges', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      // Trigger Whimsy Mode so WONDER_WAVE platforms surge at full 26px amplitude!
      const wf = validated.level.wonder_flower!;
      player.wx = wf.x + 13 - PLAYER_FRAME_W * 0.5;
      player.wy = wf.y + 13 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
      entities.step(DT, player, 3, 4000, wf.x / TILE_SIZE);
      expect(entities.isWonderActive()).toBe(true);

      const fps = entities.getFloatPlatforms();
      const waveIdx = fps.findIndex((fp: any) => fp.mode === 'WONDER_WAVE');
      expect(waveIdx).toBeGreaterThanOrEqual(0);
      const waveFp = fps[waveIdx];

      // Seat Mango cleanly on top of the surging WONDER_WAVE platform and ride for 180 ticks (3 full seconds!)
      player.wx = waveFp.x + waveFp.w * 0.5 - PLAYER_FRAME_W * 0.5;
      player.wy = waveFp.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 0;
      player.onGround = true;
      player.landedFpIdx = waveIdx;
      player.prevFpLandedIdx = waveIdx;

      let minWaveY = waveFp.y;
      let maxWaveY = waveFp.y;
      let maxRideErrorPx = 0;
      for (let i = 0; i < 180; i++) {
        player.step(DT, EMPTY_INPUT, entities, waveFp.x / TILE_SIZE);
        physics.step(DT);
        entities.step(DT, player, 3, 4000, waveFp.x / TILE_SIZE);
        expect(player.onGround).toBe(true);
        expect(player.landedFpIdx).toBe(waveIdx);
        minWaveY = Math.min(minWaveY, waveFp.y);
        maxWaveY = Math.max(maxWaveY, waveFp.y);
        const rideErr = Math.abs(player.getFeetY() - waveFp.y);
        maxRideErrorPx = Math.max(maxRideErrorPx, rideErr);
        // Verify 3D interpolation _currPos3.y stays phase-locked to platform top!
        const expectedY3 = (GAME_H - waveFp.y) / TILE_SIZE;
        expect(Math.abs(player._currPos3.y - expectedY3)).toBeLessThan(0.05);
      }
      // Platform genuinely surged through crests & troughs (> 30px peak-to-peak) with razor-tight ride adhesion!
      expect(maxWaveY - minWaveY).toBeGreaterThan(30);
      expect(maxRideErrorPx).toBeLessThan(1.5);

      // Ledge-step micro-tolerance: approaching Terrace 0 (x=144, collider left 139.2, top y=220) from the left
      // with toes barely 2.5px below the lip while pressing right smoothly mantles up onto Terrace 0!
      player.resetToSpawn();
      player.wx = 121 - PLAYER_FRAME_W * 0.5;
      player.wy = platformTopY(1) + 2.5 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.wasOnGround = false;
      player.vx = 140;
      player.vy = 20;
      player.step(DT, { ...EMPTY_INPUT, right: true }, null);
      expect(player.onGround).toBe(true);
      expect(player.getFeetY()).toBeCloseTo(platformTopY(1), 1);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('hardening soak: bad dt guards, idempotent dispose(), and 1200-tick zero-drift stability', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    const ic = new InputController();
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // Bad dt values must never corrupt coordinates or velocities
      player.step(NaN, EMPTY_INPUT, null);
      player.step(0, EMPTY_INPUT, null);
      player.step(-0.2, EMPTY_INPUT, null);
      player.step(2.5, EMPTY_INPUT, null);
      expect(Number.isFinite(player.wx)).toBe(true);
      expect(Number.isFinite(player.wy)).toBe(true);
      expect(Number.isFinite(player.vx)).toBe(true);
      expect(Number.isFinite(player.vy)).toBe(true);
      expect(player.onGround).toBe(true);

      // 1,200-tick (20s) zero-drift idle soak
      const startWx = player.wx;
      for (let i = 0; i < 1200; i++) {
        player.step(DT, EMPTY_INPUT, null);
        physics.step(DT);
        expect(player.onGround).toBe(true);
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);
        expect(player.visualPivot.scale.y).toBeGreaterThan(0.95);
        expect(player.visualPivot.scale.y).toBeLessThan(1.05);
      }
      expect(Math.abs(player.wx - startWx)).toBeLessThan(0.001);

      // Double dispose() is 100% safe & idempotent
      ic.dispose();
      ic.dispose();
      player.dispose();
      player.dispose();
      physics.dispose();
      physics.dispose();
    } finally {
      ic.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('hold-jump spring super-boost grants ~12% faster launch and higher apex while neutral contact keeps standard bounce', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);

      const smallPad = CREATORS_PLAYGROUND.bouncepads_small[0];

      // (a) Neutral contact on bouncepad -> reliable standard launch velocity
      player.wx = smallPad.x + 24 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 4 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 120;
      player.step(DT, EMPTY_INPUT, entities);
      const neutralLaunchVy = player.vy;
      expect(player.lastBounceSuperBoosted).toBe(false);
      expect(neutralLaunchVy).toBeCloseTo(smallPad.launch_vy, 1);

      let neutralMinFeetY = player.getFeetY();
      for (let i = 0; i < 45; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        neutralMinFeetY = Math.min(neutralMinFeetY, player.getFeetY());
      }

      // (b) Holding Jump on bouncepad contact -> joyful ~12% super-boost launch & noticeably taller apex!
      player.resetToSpawn();
      player.wx = smallPad.x + 24 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 4 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.jumpHeld = true;
      player.vy = 120;
      player.step(DT, { ...EMPTY_INPUT, jump: true }, entities);
      const boostedLaunchVy = player.vy;
      expect(player.lastBounceSuperBoosted).toBe(true);
      expect(boostedLaunchVy).toBeCloseTo(smallPad.launch_vy * SPRING_HOLD_BOOST, 1);
      expect(player.visualPivot.scale.y).toBeGreaterThan(1.3);

      let boostedMinFeetY = player.getFeetY();
      for (let i = 0; i < 55; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true }, entities);
        boostedMinFeetY = Math.min(boostedMinFeetY, player.getFeetY());
      }

      const neutralHeight = FLOOR_Y - neutralMinFeetY;
      const boostedHeight = FLOOR_Y - boostedMinFeetY;
      expect(boostedHeight).toBeGreaterThan(neutralHeight * 1.2);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('roll-jump transfers forward momentum past run_max_speed across mid-air frames with playful tuck flourish', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);
      // Place in open Act 2 meadow (x = 530px, open until Gap 2 at 640px)
      player.wx = 530 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = true;

      // Start Crouch-Roll right, then jump out on tick 2 while holding Right + Jump
      player.step(DT, { ...EMPTY_INPUT, down: true, run: true, right: true }, null);
      expect(player.isRolling).toBe(true);
      player.step(DT, { ...EMPTY_INPUT, jump: true, right: true, run: true }, null);
      expect(player.isRolling).toBe(false);
      expect(player.isRollJumping).toBe(true);
      expect(player.onGround).toBe(false);
      expect(player.vx).toBeGreaterThan(player.physics.run_max_speed + 20);

      let sawFlourishSpin = false;
      for (let i = 0; i < 10; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true, right: true, run: true }, null);
        // Carried momentum is preserved cleanly above run_max_speed (never clamped down to 250 on frame 1!)
        expect(player.vx).toBeGreaterThan(player.physics.run_max_speed + 10);
        expect(player.visualPivot.position.y).toBeGreaterThanOrEqual(0);
        if (player.visualPivot.rotation.z < -0.5) sawFlourishSpin = true;
      }
      expect(sawFlourishSpin).toBe(true);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('vine and rope top mantle smoothly vaults Mango onto adjacent pillar tops (y=172) without falling off', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Act 2 Vine 0 (x=476, y=172) on Pillar 1 (468..516, y=172)
      player.onVine = true;
      player.climbSource = 0;
      player.vineIndex = 0;
      player.onGround = false;
      player.wx = 476 + 8 - PLAYER_FRAME_W * 0.5;
      player.wy = 176 - PLAYER_PHYS_PAD_TOP; // just below crest

      let vineMantled = false;
      for (let i = 0; i < 12; i++) {
        player.step(DT, { ...EMPTY_INPUT, up: true }, null);
        if (player.lastVineMantled) {
          vineMantled = true;
          break;
        }
      }
      expect(vineMantled).toBe(true);
      expect(player.onVine).toBe(false);
      expect(player.vy).toBeLessThan(-80);

      // Let Mango finish the smooth upward vault and land solidly on Pillar 1 top (y = 172)
      for (let i = 0; i < 30; i++) {
        player.step(DT, EMPTY_INPUT, null);
        if (player.onGround) break;
      }
      expect(player.onGround).toBe(true);
      expect(Math.abs(player.getFeetY() - 172)).toBeLessThan(1.2);
      expect(player.getCenterX()).toBeGreaterThanOrEqual(468);
      expect(player.getCenterX()).toBeLessThanOrEqual(516);

      // (b) Act 5 Rope 0 (x=3756, y=172) on Viaduct Pier B (3748..3796, y=172)
      player.resetToSpawn();
      player.onVine = true;
      player.climbSource = 2;
      player.vineIndex = 0;
      player.onGround = false;
      player.wx = 3756 + 8 - PLAYER_FRAME_W * 0.5;
      player.wy = 176 - PLAYER_PHYS_PAD_TOP;

      let ropeMantled = false;
      for (let i = 0; i < 12; i++) {
        player.step(DT, { ...EMPTY_INPUT, up: true }, null);
        if (player.lastVineMantled) {
          ropeMantled = true;
          break;
        }
      }
      expect(ropeMantled).toBe(true);
      expect(player.onVine).toBe(false);

      for (let i = 0; i < 30; i++) {
        player.step(DT, EMPTY_INPUT, null);
        if (player.onGround) break;
      }
      expect(player.onGround).toBe(true);
      expect(Math.abs(player.getFeetY() - 172)).toBeLessThan(1.2);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('fast-fall stomp forgiveness and PhysicsWorld NaN / extreme-dt / rapid-respawn resilience', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Fast-fall stomp bounce grants extra crisp rebound velocity vs normal stomp
      player.isFastFalling = false;
      player.jumpHeld = false;
      player.applyStompBounce();
      const normalStompVy = player.vy;

      player.isFastFalling = true;
      player.jumpHeld = false;
      player.applyStompBounce();
      const fastFallStompVy = player.vy;
      expect(fastFallStompVy).toBeLessThan(normalStompVy);

      // (b) PhysicsWorld guards against NaN, Infinity & extreme dt without crashing or corrupting state
      const nanMove = physics.movePlayer(NaN, NaN, NaN, Infinity, NaN, NaN, NaN);
      expect(Number.isFinite(nanMove.x3)).toBe(true);
      expect(Number.isFinite(nanMove.y3)).toBe(true);

      const nanSlip = physics.tryCeilingCornerSlip(NaN, 2, 0.2, 0.36, 0.2, FRONT_LANE_Z);
      expect(nanSlip.slipped).toBe(false);
      expect(physics.hasHeadroomAt(NaN, 2, 0.36, 0.2)).toBe(false);

      const nanRay = physics.raycastSolid(NaN, 1, 0, 1, 0, 0, 5);
      expect(nanRay.hit).toBe(false);
      physics.setKinematicBoxPos('missing', NaN, Infinity, 0);
      physics.step(NaN);
      physics.step(-1);
      physics.step(10); // extreme dt spike clamped cleanly

      // (c) 25 rapid respawn resets (including NaN overridePos) keep Mango 100% grounded on FLOOR_Y
      for (let i = 0; i < 25; i++) {
        player.step(DT, { ...EMPTY_INPUT, right: true, jump: i % 2 === 0, down: i % 3 === 0, run: true }, null);
        player.resetToSpawn(i === 5 ? { x: NaN, y: NaN } : null);
        player.step(DT, EMPTY_INPUT, null);
        physics.step(DT);
        expect(Number.isFinite(player.wx)).toBe(true);
        expect(Number.isFinite(player.wy)).toBe(true);
        expect(player.onGround).toBe(true);
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);
      }
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('skid side-flip triggers ~6% extra hop, 360-deg arc spin, and sparkle/dust burst when jumping out of a turnaround skid', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    let dustCount = 0;
    let sparkleCount = 0;
    const player = new MangoPlayer(scene, {
      physics,
      particles: {
        emitDust: () => dustCount++,
        emitSparkle: () => sparkleCount++,
        emitSkidDust: () => {},
        emitJumpTrail: () => {},
      },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);
      // Running right at full speed in open meadow (x = 340px), initiate skid left, then immediately jump!
      player.wx = 340 - PLAYER_FRAME_W * 0.5;
      player.vx = 240;
      player.onGround = true;

      player.step(DT, { ...EMPTY_INPUT, left: true, run: true }, null);
      expect(player.isSkidding).toBe(true);

      dustCount = 0;
      sparkleCount = 0;
      player.step(DT, { ...EMPTY_INPUT, left: true, jump: true, run: true }, null);
      expect(player.isSideFlipping).toBe(true);
      expect(player.onGround).toBe(false);
      // ~6% higher crisp initial launch than standard JUMP_VY (-325 + GRAVITY*DT = -311.67 vs -344.5 + GRAVITY*DT = -331.17)
      expect(player.vy).toBeCloseTo(JUMP_VY * SIDE_FLIP_VY_MULT + GRAVITY * DT, 1);
      expect(player.vy).toBeLessThan(JUMP_VY + GRAVITY * DT - 15);
      expect(player.vx).toBeLessThan(-90); // cleanly redirected left!
      expect(dustCount).toBeGreaterThan(0);
      expect(sparkleCount).toBeGreaterThan(0);

      let sawBackflipSpin = false;
      for (let i = 0; i < 16; i++) {
        player.step(DT, { ...EMPTY_INPUT, left: true, jump: true }, null);
        expect(player.visualPivot.position.y).toBeGreaterThanOrEqual(0);
        if (player.visualPivot.rotation.z > 0.5) sawBackflipSpin = true;
      }
      expect(sawBackflipSpin).toBe(true);

      // Landing clears isSideFlipping cleanly
      for (let i = 0; i < 60; i++) {
        player.step(DT, EMPTY_INPUT, null);
        if (player.onGround) break;
      }
      expect(player.onGround).toBe(true);
      expect(player.isSideFlipping).toBe(false);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('airChainCount escalates across consecutive stomps & bouncepads with livelier stretch and resets cleanly on ground/respawn', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);
      expect(player.airChainCount).toBe(0);

      // 1st aerial stomp
      player.onGround = false;
      player.applyStompBounce();
      expect(player.airChainCount).toBe(1);
      const stretch1 = player._squashScale.y;

      // 2nd consecutive stomp without touching ground -> livelier bounce stretch!
      player.applyStompBounce();
      expect(player.airChainCount).toBe(2);
      const stretch2 = player._squashScale.y;
      expect(stretch2).toBeGreaterThan(stretch1);

      // 3rd consecutive chain via bouncepad launch without touching normal ground
      const smallPad = CREATORS_PLAYGROUND.bouncepads_small[0];
      player.wx = smallPad.x + 24 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 4 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 120;
      player.step(DT, EMPTY_INPUT, entities);
      expect(player.airChainCount).toBe(3);
      expect(player.onGround).toBe(false);

      // Touching normal solid floor resets airChainCount to 0!
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 4 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vy = 150;
      for (let i = 0; i < 10; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        if (player.onGround) break;
      }
      expect(player.onGround).toBe(true);
      expect(player.airChainCount).toBe(0);

      // Respawn also resets airChainCount cleanly
      player.applyStompBounce();
      expect(player.airChainCount).toBe(1);
      player.resetToSpawn();
      expect(player.airChainCount).toBe(0);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('InputController hardens blur/stuck-key clearing, captures rapid sub-frame micro-taps, and reuses scratch object with 0 allocs', () => {
    const ic = new InputController();
    try {
      const onKeyDown = (ic as any)._onKeyDown as (e: any) => void;
      const onKeyUp = (ic as any)._onKeyUp as (e: any) => void;
      const onBlur = (ic as any)._onBlur as () => void;
      const mkEvent = (code: string) => ({ code, preventDefault() {} });

      // (a) Zero per-frame allocation: readInput() reuses its internal scratch object
      const r1 = ic.readInput();
      const r2 = ic.readInput({ jump: true });
      expect(r1).toBe(r2);
      expect(Object.keys(r2).sort()).toEqual(['down', 'jump', 'left', 'right', 'run', 'up']);

      // (b) Rapid sub-frame micro-tap (keydown + keyup before readInput) is never dropped!
      onKeyDown(mkEvent('ArrowLeft'));
      onKeyUp(mkEvent('ArrowLeft'));
      expect(ic.readInput().left).toBe(true);
      // Consumed cleanly on the next tick (never sticks!)
      expect(ic.readInput().left).toBe(false);

      // (c) Window blur immediately clears held keys and any latched micro-tap
      onKeyDown(mkEvent('ArrowRight'));
      onKeyDown(mkEvent('Space'));
      expect(ic.readInput().right).toBe(true);
      onBlur();
      const afterBlur = ic.readInput();
      expect(afterBlur.left).toBe(false);
      expect(afterBlur.right).toBe(false);
      expect(afterBlur.jump).toBe(false);
      expect(afterBlur.run).toBe(false);
    } finally {
      ic.dispose();
    }
  });

  test('50-cycle rapid respawn/reset stability soak maintains zero drift and clean state across all moves', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);
      const baseWx = player.wx;

      for (let cycle = 0; cycle < 50; cycle++) {
        // Drive varied expressive moves before each reset
        player.step(DT, { ...EMPTY_INPUT, right: true, run: true, down: cycle % 2 === 0 }, entities);
        player.step(DT, { ...EMPTY_INPUT, left: true, jump: true, run: true }, entities);
        if (cycle % 3 === 0) player.applyStompBounce();
        player.step(DT, { ...EMPTY_INPUT, down: true }, entities);

        // Rapid respawn reset
        player.resetToSpawn();
        expect(player.wx).toBeCloseTo(baseWx, 5);
        expect(player.vx).toBe(0);
        expect(player.vy).toBe(0);
        expect(player.onGround).toBe(true);
        expect(player.airChainCount).toBe(0);
        expect(player.isRolling).toBe(false);
        expect(player.isRollJumping).toBe(false);
        expect(player.isSideFlipping).toBe(false);
        expect(player.isFastFalling).toBe(false);
        expect(player.visualPivot.position.y).toBe(0);

        // Step 2 idle ticks after respawn to verify rock-solid FLOOR_Y seating
        for (let t = 0; t < 2; t++) {
          player.step(DT, EMPTY_INPUT, entities);
          physics.step(DT);
          expect(player.onGround).toBe(true);
          expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
          expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);
        }
      }
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Goal Star victory celebration drives rhythmic bounce, beaming morphs, front-facing yaw, and leaf wiggle while keeping idle pure', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);
      // Attach fallback mesh so _leafNode stem wiggle is exercised cleanly in headless Bun
      player.modelRoot = player._buildFallbackMango();
      player.visualPivot.add(player.modelRoot);
      expect(player._leafNode).not.toBeNull();

      // Idle frame stays pure (zero leaf wiggle, zero victory bounce)
      player.step(DT, EMPTY_INPUT, entities);
      expect(player._victoryMode).toBe(false);
      expect(player._leafNode!.rotation.z).toBeCloseTo(player._leafBaseRotZ, 5);
      expect(player.visualPivot.position.y).toBe(0);

      // Trigger Goal Star victory celebration
      player.startVictoryCelebration();
      let maxBounceY = 0;
      let maxLeafDelta = 0;
      let groundedWy: number | null = null;
      for (let i = 0; i < 90; i++) {
        player.stepVictory(DT, entities);
        if (player.onGround) {
          if (groundedWy === null) groundedWy = player.wy;
          // Physical wy stays locked on surface while visualPivot bounces joyously!
          expect(player.wy).toBeCloseTo(groundedWy, 4);
          maxBounceY = Math.max(maxBounceY, player.visualPivot.position.y);
          maxLeafDelta = Math.max(maxLeafDelta, Math.abs(player._leafNode!.rotation.z - player._leafBaseRotZ));
        }
      }

      expect(player._victoryJumpDone).toBe(true);
      expect(player.onGround).toBe(true);
      expect(maxBounceY).toBeGreaterThan(0.10);
      expect(maxLeafDelta).toBeGreaterThan(0.12);
      expect(player._morphTargets.EyeHappyArc).toBe(1.0);
      expect(player._morphTargets.MouthSmile).toBe(1.0);
      // Facing front-camera (-PI/2) within sway range (not pulled back to RIGHT_YAW -0.86)
      expect(Math.abs(player._currentYaw - -Math.PI * 0.5)).toBeLessThan(0.28);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('gold-master continuous movement chain: sprint -> skid -> side-flip -> roll-jump -> fast-fall -> spring super-boost -> vine mantle -> 600-tick zero-drift soak', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      const tick = (inp: Partial<typeof EMPTY_INPUT>) => {
        player.step(DT, { ...EMPTY_INPUT, ...inp }, entities, player.getCenterX() / TILE_SIZE);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, player.getCenterX() / TILE_SIZE);
        expect(Number.isFinite(player.wx)).toBe(true);
        expect(Number.isFinite(player.wy)).toBe(true);
        expect(Number.isFinite(player.vx)).toBe(true);
        expect(Number.isFinite(player.vy)).toBe(true);
      };

      // 1. Sprint right in Act 1 open spawn meadow (x=68 -> 122, clear of Gap 0 [0..32] & Terrace 0 [144..288])
      player.wx = 68 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      let peakSprintVx = 0;
      for (let i = 0; i < 16; i++) {
        tick({ right: true, run: true });
        peakSprintVx = Math.max(peakSprintVx, player.vx);
        if (player.getCenterX() > 122) break;
      }
      expect(peakSprintVx).toBeGreaterThan(150);

      // 2. Skid hard left -> 3. Skid Side-Flip!
      tick({ left: true, run: true });
      expect(player.isSkidding).toBe(true);
      tick({ left: true, run: true, jump: true });
      expect(player.isSideFlipping).toBe(true);
      for (let i = 0; i < 55; i++) {
        tick(i < 12 ? { left: true } : {});
        if (player.onGround) break;
      }
      expect(player.onGround).toBe(true);
      expect(player.isSideFlipping).toBe(false);

      // 4. Crouch-Roll -> Roll-Jump right toward small bouncepad (x=334, center=358)
      // Position at open Act 1 meadow left of bouncepad with rollCooldown ready
      player.rollCooldown = 0;
      tick({ right: true, down: true, run: true });
      expect(player.isRolling).toBe(true);
      tick({ right: true, jump: true, run: true });
      expect(player.isRollJumping).toBe(true);
      expect(player.vx).toBeGreaterThan(player.physics.run_max_speed + 10);

      // Rise past apex, then 5. Fast-Fall straight onto small bouncepad (x=334..350)
      for (let i = 0; i < 10; i++) {
        tick({ right: true, jump: true });
      }
      const smallPad = validated.level.bouncepads_small[0];
      player.wx = smallPad.x + 24 - PLAYER_FRAME_W * 0.5;
      player.vx = 0;
      player.vy = 20;
      let sawFastFall = false;
      let sawSuperBoost = false;
      for (let i = 0; i < 45; i++) {
        const nearPad = FLOOR_Y - player.getFeetY() < 26;
        // Fast-fall down, then hold Jump on spring contact for 6. Hold-Jump Spring Super-Boost!
        tick(nearPad ? { jump: true } : { down: true });
        if (player.isFastFalling) sawFastFall = true;
        if (player.lastBounceSuperBoosted) {
          sawSuperBoost = true;
          break;
        }
      }
      expect(sawFastFall).toBe(true);
      expect(sawSuperBoost).toBe(true);
      expect(player.airChainCount).toBeGreaterThanOrEqual(1);
      expect(player.vy).toBeLessThan(smallPad.launch_vy * 1.05);

      // 7. Vine Top Mantle on Act 2 Vine 0 (x=476, y=172 -> Pillar 1 top y=172)
      player.wx = 476 + 8 - PLAYER_FRAME_W * 0.5;
      player.wy = 190 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 0;
      player._climbRegrabLock = 0;
      let grabbedVine = false;
      let mantledVine = false;
      for (let i = 0; i < 35; i++) {
        tick({ up: true });
        if (player.onVine) grabbedVine = true;
        if (player.lastVineMantled) {
          mantledVine = true;
          break;
        }
      }
      expect(grabbedVine).toBe(true);
      expect(mantledVine).toBe(true);

      // Settle cleanly onto Pillar 1 top (y = 172)
      for (let i = 0; i < 30; i++) {
        tick({});
        if (player.onGround) break;
      }
      expect(player.onGround).toBe(true);
      expect(player.airChainCount).toBe(0);
      expect(Math.abs(player.getFeetY() - 172)).toBeLessThan(1.2);

      // 8. 600-tick zero-drift idle soak right on Pillar 1 top!
      const settleWx = player.wx;
      for (let i = 0; i < 600; i++) {
        tick({});
        expect(player.onGround).toBe(true);
        expect(Math.abs(player.wx - settleWx)).toBeLessThan(0.001);
        expect(player.getFeetY()).toBeLessThanOrEqual(172 + 0.05);
        expect(player.getFeetY()).toBeGreaterThanOrEqual(172 - 1.0);
      }
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });
});

describe('Track A Physics, Character Controller & Input P0 Regression Guards', () => {
  test('P0-1: Ground-Pound + buffered Jump executes slam cleanly without swallowing impact or corrupting mid-air state', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    let gpSlams = 0;
    let jumpCalls = 0;
    const player = new MangoPlayer(scene, {
      physics,
      callbacks: {
        onGroundPound: () => gpSlams++,
        onJump: () => jumpCalls++,
      },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // Start airborne in open Act 1 meadow and trigger Ground-Pound
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = 170 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 20;
      player.step(DT, { ...EMPTY_INPUT, down: true, run: true }, null);
      expect(player.isGroundPounding).toBe(true);

      // Step through windup into high-speed slam dive, then tap Jump within 120ms of floor impact!
      let tappedJumpNearFloor = false;
      for (let i = 0; i < 40; i++) {
        const distToFloor = FLOOR_Y - player.getFeetY();
        const pressJumpNow = !tappedJumpNearFloor && distToFloor < 45 && player._gpWindupTimer <= 0;
        if (pressJumpNow) tappedJumpNearFloor = true;
        player.step(DT, { ...EMPTY_INPUT, jump: pressJumpNow }, null);
        if (gpSlams > 0) break;
      }

      expect(tappedJumpNearFloor).toBe(true);
      expect(gpSlams).toBe(1);
      expect(jumpCalls).toBe(0);
      expect(player.isGroundPounding).toBe(false);
      expect(player._gpWindupTimer).toBe(0);
      expect(player.onGround).toBe(true);
      expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);

      // Subsequent normal jump after slam settles works cleanly and never re-enters Ground-Pound
      player.step(DT, EMPTY_INPUT, null);
      player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
      expect(jumpCalls).toBe(1);
      expect(player.isGroundPounding).toBe(false);
      expect(player.onGround).toBe(false);
      expect(player.vy).toBeLessThan(-280);

      // Direct _startJump() defense-in-depth clears stale isGroundPounding & _gpWindupTimer
      player.isGroundPounding = true;
      player._gpWindupTimer = 0.08;
      player._startJump();
      expect(player.isGroundPounding).toBe(false);
      expect(player._gpWindupTimer).toBe(0);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('P0-2: applyKnockbackAndHurt always pushes horizontally AWAY from srcCx with bounded PUSH_VY and cancels Ground-Pound', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Running RIGHT away from a spider on the LEFT -> MUST push RIGHT (+PUSH_SPEED), never back into spider!
      player.wx = 200 - PLAYER_FRAME_W * 0.5;
      player.vx = 180;
      player.vy = 0;
      player.applyKnockbackAndHurt(160, true);
      expect(player.vx).toBe(PUSH_SPEED);
      expect(player.vy).toBe(PUSH_VY);

      // (b) Running LEFT away from a spider on the RIGHT -> MUST push LEFT (-PUSH_SPEED)!
      player.wx = 200 - PLAYER_FRAME_W * 0.5;
      player.vx = -180;
      player.vy = 0;
      player.applyKnockbackAndHurt(240, true);
      expect(player.vx).toBe(-PUSH_SPEED);
      expect(player.vy).toBe(PUSH_VY);

      // (c) Falling straight down onto hazard -> MUST use PUSH_VY (-150), NEVER sky-launch at -370!
      player.wx = 200 - PLAYER_FRAME_W * 0.5;
      player.vx = 0;
      player.vy = 420;
      player.isGroundPounding = true;
      player._gpWindupTimer = 0.06;
      player.applyKnockbackAndHurt(185, true);
      expect(player.vx).toBe(PUSH_SPEED);
      expect(player.vy).toBe(PUSH_VY);
      expect(player.isGroundPounding).toBe(false);
      expect(player._gpWindupTimer).toBe(0);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('P0-3: KCC filterPredicate eliminates double world.step() thrashing (exact 1x step/frame during active WONDER_WAVE + bridge/float toggling)', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);
      entities.setWonderActive(true);

      // Prime initial BVH sync after buildLevel + initial WONDER_WAVE sin(tOffset) snap
      for (let p = 0; p < 3; p++) {
        player.step(DT, EMPTY_INPUT, entities, 4.35);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, 4.35);
      }
      physics.step(DT);

      const stepsBefore = physics.getStepCount();
      const N = 180;
      for (let i = 0; i < N; i++) {
        // Alternate jumping & landing to exercise syncBridgePassThrough + syncFloatPassThrough every arc!
        const jumpNow = i % 60 < 8;
        player.step(DT, { ...EMPTY_INPUT, jump: jumpNow }, entities, 4.35);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, 4.35);
      }
      const stepsDelta = physics.getStepCount() - stepsBefore;
      // Debris-gated step() eliminates per-frame world.step() thrashing (only BVH syncs on drift, strictly <= 1x/frame!)
      expect(stepsDelta).toBeLessThanOrEqual(N);
      expect(stepsDelta).toBeLessThan(N);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('P0-4: Water gap horizontal wallHalfW clamping prevents double-wall penetration inside 32px waterfall gaps', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Waterfall Gap 1 spans x = 384..416px (width 32px, center 400px), FLOOR_Y = 252px
      const halfH3 = 0.25;
      const gapCenterX3 = wx(400);
      const belowFloorCenterY3 = wy(FLOOR_Y + 12) + halfH3; // feet at 264px (> FLOOR_Y + 2)

      // Steer right inside the 32px gap: hits right wall cleanly without ALSO triggering left wall!
      const moveRight = physics.movePlayer(
        gapCenterX3,
        belowFloorCenterY3,
        0.30,
        -0.05,
        PLAYER_WALL_HALF_W,
        halfH3,
        FRONT_LANE_Z,
      );
      expect(moveRight.hitWallRight).toBe(true);
      expect(moveRight.hitWallLeft).toBe(false);
      expect(moveRight.x3 * TILE_SIZE).toBeGreaterThan(384);
      expect(moveRight.x3 * TILE_SIZE).toBeLessThan(416);

      // Steer left inside the 32px gap: hits left wall cleanly without ALSO triggering right wall!
      const moveLeft = physics.movePlayer(
        gapCenterX3,
        belowFloorCenterY3,
        -0.30,
        -0.05,
        PLAYER_WALL_HALF_W,
        halfH3,
        FRONT_LANE_Z,
      );
      expect(moveLeft.hitWallLeft).toBe(true);
      expect(moveLeft.hitWallRight).toBe(false);
      expect(moveLeft.x3 * TILE_SIZE).toBeGreaterThan(384);
      expect(moveLeft.x3 * TILE_SIZE).toBeLessThan(416);
    } finally {
      physics.dispose();
    }
  });

  test('P0-5: Vine jump keeps horizontal wall KCC sweeps active so Mango NEVER Z-ghosts through solid terraces', async () => {
    // Custom test level: freestanding vine at x = 708 right beside front-lane Vista Terrace (x = 752..848, top y = 172)
    const testLevel = {
      ...CREATORS_PLAYGROUND,
      vines: [...CREATORS_PLAYGROUND.vines, { x: 708, y: 172, tile_count: 3 }],
    };
    const physics = await PhysicsWorld.create(testLevel);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(testLevel);

      // Mount the vine at x = 708 (center 716), feet at y = 228 (well below Vista Terrace top y = 172)
      player.onVine = true;
      player.climbSource = 0;
      player.vineIndex = testLevel.vines.length - 1;
      player.onGround = false;
      player.wx = 716 - PLAYER_FRAME_W * 0.5;
      player.wy = 228 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;

      // Jump OFF the vine while holding Right + Run straight toward Vista Terrace (x = 752)!
      player.step(DT, { ...EMPTY_INPUT, jump: true, right: true, run: true }, null);
      expect(player.onVine).toBe(false);
      expect(player._climbJumpClearTimer).toBeGreaterThan(0);

      for (let i = 0; i < 12; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true, right: true, run: true }, null);
        // While feet are still below Vista Terrace top (172), Mango MUST NEVER penetrate its left wall (x = 752)!
        if (player.getFeetY() > 174) {
          expect(player.getCenterX() + PLAYER_WALL_HALF_W * TILE_SIZE).toBeLessThanOrEqual(752 + 1.5);
        }
      }
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('P0-6: Falling CRUMBLE platforms never cast ghost shadows or register fake ground support', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // Place Mango directly above Waterfall Gap 2 (x = 640..672 -> no floor underneath) over a falling CRUMBLE slab
      const fallingFp = {
        x: 638,
        y: 168,
        prevY: 168,
        w: 64,
        h: 16,
        active: true,
        falling: true,
      };
      const mockEntities = {
        getFloatPlatforms: () => [fallingFp],
        getBridges: () => [],
        getBouncepads: () => [],
        getSpikePlatforms: () => [],
      };

      player.wx = 656 - PLAYER_FRAME_W * 0.5;
      player.wy = 160 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 40;

      // 1. Contact shadow must NOT project onto the falling slab
      player._updateContactShadow(mockEntities);
      expect(player._shadowMesh.visible).toBe(false);

      // 2. Ground probe must ignore the falling slab
      expect(player._hasSolidGroundAt(656, 168, mockEntities)).toBe(false);

      // 3. Platform collision & grounded support detection must ignore the falling slab
      player.wy = 168 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.prevFpLandedIdx = 0;
      player._resolvePlatformCollisions([fallingFp], 164);
      expect(player.onGround).toBe(false);
      expect(player.landedFpIdx).toBe(-1);

      player._detectGroundedSupport([fallingFp], [], []);
      expect(player.landedFpIdx).toBe(-1);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('P0-7: InputController pollPauseButton() pauses & unpauses cleanly, latches Jump/Down/Run sub-frame taps, ignores modifier keys & disconnected gamepads', () => {
    let paused = false;
    let startToggles = 0;
    const ic = new InputController({
      isPaused: () => paused,
      onStartButton: () => {
        startToggles++;
        paused = !paused;
      },
    });
    const origGetGamepads = navigator.getGamepads;
    try {
      const onKeyDown = (ic as any)._onKeyDown as (e: any) => void;
      const onKeyUp = (ic as any)._onKeyUp as (e: any) => void;

      // (a) 1-tick edge latches for Jump, Down, and Run sub-frame taps (keydown + keyup before readInput)
      const mkEv = (code: string, extra: Record<string, any> = {}) => {
        let prevented = false;
        return {
          code,
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          preventDefault() {
            prevented = true;
          },
          get prevented() {
            return prevented;
          },
          ...extra,
        };
      };

      onKeyDown(mkEv('Space'));
      onKeyUp(mkEv('Space'));
      onKeyDown(mkEv('ArrowDown'));
      onKeyUp(mkEv('ArrowDown'));
      onKeyDown(mkEv('ShiftLeft'));
      onKeyUp(mkEv('ShiftLeft'));

      const latched = ic.readInput();
      expect(latched.jump).toBe(true);
      expect(latched.down).toBe(true);
      expect(latched.run).toBe(true);
      // Consumed cleanly on the next tick (zero stuck keys!)
      const nextTick = ic.readInput();
      expect(nextTick.jump).toBe(false);
      expect(nextTick.down).toBe(false);
      expect(nextTick.run).toBe(false);

      // (b) Browser modifier shortcuts (metaKey / ctrlKey / altKey) are ignored and never call preventDefault()
      for (const mod of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) {
        const ev = mkEv('Space', mod);
        onKeyDown(ev);
        expect(ev.prevented).toBe(false);
        expect(ic.readInput().jump).toBe(false);
      }

      // (c) Gamepad Start button: pauses AND unpauses cleanly via pollPauseButton(), with zero double-toggle from readInput()
      let padConnected = true;
      let startDown = false;
      let jumpDown = false;
      (navigator as any).getGamepads = () => [
        {
          connected: padConnected,
          axes: [0, 0],
          buttons: Array.from({ length: 16 }, (_, idx) => ({
            pressed: (idx === 9 && startDown) || (idx === 0 && jumpDown),
          })),
        },
      ];

      // Press Start while unpaused -> pauses cleanly (rising edge)
      startDown = true;
      expect(ic.pollPauseButton()).toBe(true);
      expect(paused).toBe(true);
      expect(startToggles).toBe(1);

      // Calling readInput() while Start is still held must NOT double-toggle!
      ic.readInput();
      expect(ic.pollPauseButton()).toBe(false);
      expect(paused).toBe(true);
      expect(startToggles).toBe(1);

      // Release Start while paused, then press Start again -> UNPAUSES cleanly!
      startDown = false;
      expect(ic.pollPauseButton()).toBe(false);
      startDown = true;
      expect(ic.pollPauseButton()).toBe(true);
      expect(paused).toBe(false);
      expect(startToggles).toBe(2);

      // (d) Disconnected gamepad (`connected: false`) is ignored by both pollPauseButton() and readInput()
      startDown = false;
      ic.pollPauseButton();
      padConnected = false;
      startDown = true;
      jumpDown = true;
      expect(ic.pollPauseButton()).toBe(false);
      expect(startToggles).toBe(2);
      expect(ic.readInput().jump).toBe(false);
    } finally {
      (navigator as any).getGamepads = origGetGamepads;
      ic.dispose();
    }
  });

  test('P0-8: validator.ts un-nested float overlap audit runs with empty pillars and exports single-source PLATFORM_LIP_PAD_X', async () => {
    expect(PLATFORM_LIP_PAD_X).toBe(0.10);

    // Level with ZERO solid pillars and one star clipping a float platform (yBot=186, yTop=168 -> star at y=170)
    // Note: resolveCollectible lifts stars above float platforms first, so verify 0 overlaps AND structuredClone non-mutation!
    const noPillarLevel = {
      ...CREATORS_PLAYGROUND,
      platforms: [],
      star_yellows: [{ x: 432, y: 172 }],
    };
    const origStarY = noPillarLevel.star_yellows[0].y;
    const physics = await PhysicsWorld.create(noPillarLevel);
    try {
      const res = validateAndResolveWorldVolumes(noPillarLevel, physics);
      // Original level object was cleanly cloned (never mutated!)
      expect(noPillarLevel.star_yellows[0].y).toBe(origStarY);
      expect(res.level.star_yellows[0].y).toBeLessThan(168 - 20);
      expect(res.overlaps.filter((o) => o.includes('clips float platform')).length).toBe(0);
    } finally {
      physics.dispose();
    }
  });
});

describe('Track B Gameplay Depth, Momentum & Unbroken Full-Course Playthrough', () => {
  test('Ground-Pound shockwave AoE passes (impact, cx, cy, 68px) and pops nearby spiders & Whimsy Buds without hitting distant ones', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    let stompedCount = 0;
    let budsTriggered = 0;
    const gpCalls: Array<{ impact: any; cx?: number; cy?: number; r?: number }> = [];
    const entities = new SandboxEntities(scene, {
      physics,
      callbacks: {
        onEnemyStomped: () => stompedCount++,
        onWonderBudTriggered: () => budsTriggered++,
      },
    });
    const player = new MangoPlayer(scene, {
      physics,
      callbacks: {
        onGroundPound: (impact, cx, cy, r) => gpCalls.push({ impact, cx, cy, r }),
      },
    });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      // Position Act 2 Jumping Spider (index 0) and Act 2 Whimsy Bud #2 (x=616) within 68px of slam at x=580!
      const js0 = (entities as any)._jumpingSpiders[0];
      const bud1 = (entities as any)._wonderBuds[1];
      const farSpider = (entities as any)._spiders[0]; // Act 1 Terrace spider at x~188 (> 350px away)
      js0.x = 550 - 32; // center at 550 (30px left of 580)
      js0.y = 0;
      js0.alive = true;
      bud1.bloomed = false; // center at 616 + 11 = 627 (47px right of 580)

      player.wx = 580 - PLAYER_FRAME_W * 0.5;
      // Start cleanly below solid Bridge #1 (yTop=172, sag bottom ~183) so slam impacts FLOOR_Y cleanly!
      player.wy = 204 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 10;

      player.step(DT, { ...EMPTY_INPUT, down: true, run: true }, entities);
      expect(player.isGroundPounding).toBe(true);
      for (let i = 0; i < 40; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        if (gpCalls.length > 0) break;
      }

      expect(gpCalls.length).toBe(1);
      const call = gpCalls[0];
      expect(call.r).toBe(GROUND_POUND_SHOCK_RADIUS_PX);
      expect(call.impact.shockRadiusPx).toBe(GROUND_POUND_SHOCK_RADIUS_PX);
      expect(call.cx).toBeCloseTo(580, 0);
      expect(call.cy).toBeCloseTo(FLOOR_Y, 0);
      expect(call.impact.enemiesHit).toBe(1);
      expect(call.impact.budsPopped).toBe(1);
      expect(js0.alive).toBe(false);
      expect(bud1.bloomed).toBe(true);
      expect(stompedCount).toBe(1);
      expect(budsTriggered).toBe(1);
      // Distant spider outside 68px radius stays completely unaffected!
      expect(farSpider.alive).toBe(true);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Stationary Crouch, Solid Float Platform Top & High Crouch-Backflip work seamlessly with zero jitter', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    let sparkleCount = 0;
    const player = new MangoPlayer(scene, {
      physics,
      particles: {
        emitDust: () => {},
        emitSparkle: () => sparkleCount++,
        emitJumpTrail: () => {},
      },
    });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      // (a) Stationary Crouch: holding Down while grounded & slow ducks cleanly with zero horizontal drift
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.onGround = true;
      const startWx = player.wx;
      for (let i = 0; i < 12; i++) {
        player.step(DT, { ...EMPTY_INPUT, down: true }, entities);
        expect(player.isCrouching).toBe(true);
        expect(player.isRolling).toBe(false);
        expect(player.onGround).toBe(true);
        expect(Math.abs(player.wx - startWx)).toBeLessThan(0.001);
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
      }
      expect(player.visualPivot.scale.y).toBeLessThan(0.85);

      // (b) Crouch-Backflip on solid ground: ~10% higher reach, backward hop arc, reverse spin & sparkle puff!
      sparkleCount = 0;
      player.facingLeft = false;
      player.step(DT, { ...EMPTY_INPUT, down: true, jump: true }, entities);
      expect(player.isBackflipping).toBe(true);
      expect(player.isCrouching).toBe(false);
      expect(player.onGround).toBe(false);
      expect(player.vy).toBeCloseTo(JUMP_VY * BACKFLIP_VY_MULT + GRAVITY * DT, 1);
      expect(player.vx).toBeLessThan(-40); // arcs gracefully backward from right-facing stance
      expect(sparkleCount).toBeGreaterThan(0);

      let backflipMinFeetY = FLOOR_Y;
      let sawReverseSpin = false;
      for (let i = 0; i < 70; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true }, entities);
        backflipMinFeetY = Math.min(backflipMinFeetY, player.getFeetY());
        if (player.visualPivot.rotation.z > 0.5) sawReverseSpin = true;
        if (i > 5 && player.onGround) break;
      }
      expect(sawReverseSpin).toBe(true);
      expect(player.onGround).toBe(true);
      expect(player.isBackflipping).toBe(false);
      // Compare against standard held jump apex -> backflip reaches noticeably higher!
      player.resetToSpawn();
      let normalMinFeetY = FLOOR_Y;
      for (let i = 0; i < 65; i++) {
        player.step(DT, { ...EMPTY_INPUT, jump: true }, entities);
        normalMinFeetY = Math.min(normalMinFeetY, player.getFeetY());
        if (i > 5 && player.onGround) break;
      }
      expect(FLOOR_Y - backflipMinFeetY).toBeGreaterThan((FLOOR_Y - normalMinFeetY) * 1.12);

      // (c) Intact Float Platform #0 (x=416..464, y=168) stays 100% SOLID on crouch & Down+Jump (zero pass-through!)
      const fp0 = entities.getFloatPlatforms()[0];
      player.resetToSpawn();
      player.wx = fp0.x + fp0.w * 0.5 - PLAYER_FRAME_W * 0.5;
      player.wy = fp0.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 0;
      player.onGround = true;
      player.landedFpIdx = 0;
      player.prevFpLandedIdx = 0;

      // Hold Down to crouch on float platform, then press Jump -> NEVER passes through solid float platform!
      player.step(DT, { ...EMPTY_INPUT, down: true }, entities);
      expect(player.isCrouching).toBe(true);
      expect(player.landedFpIdx).toBe(0);

      player.step(DT, { ...EMPTY_INPUT, down: true, jump: true }, entities);
      const graceTicks = Math.ceil(DROP_THROUGH_GRACE_TIME / DT) + 2;
      for (let i = 0; i < graceTicks; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        physics.step(DT);
        // Mango MUST stay on or above the solid float platform top (never clip through its underside!)
        expect(player.getFeetY()).toBeLessThanOrEqual(fp0.y + 6);
      }
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Sprint-jump enforces C11 committed air_accel_run, jumping inherits moving platform momentum, and dual KCC colliders make 0 redundant setHalfExtents calls', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Sprint-Jump Air-Control: C11 air_accel_run (180 px/s²) carries committed arc vs walk air_accel_walk (350 px/s²)
      player.onGround = false;
      player.wasOnGround = false;
      player.airIsRunning = false;
      player.vx = 0;
      player.vy = -180;
      player.wy = 160;
      player.step(DT, { ...EMPTY_INPUT, right: true, jump: true }, null);
      const walkAirVx = player.vx;

      player.resetToSpawn();
      player.onGround = false;
      player.wasOnGround = false;
      player.airIsRunning = true;
      player.vx = 0;
      player.vy = -180;
      player.wy = 160;
      player.step(DT, { ...EMPTY_INPUT, right: true, run: true, jump: true }, null);
      const sprintAirVx = player.vx;
      expect(sprintAirVx).toBeCloseTo(180 * DT, 2);
      expect(walkAirVx).toBeCloseTo(350 * DT, 2);
      expect(sprintAirVx).toBeLessThan(walkAirVx);

      // (b) Platform Momentum Inheritance: rising + horizontal carry boosts jump; descending NEVER drags jump down!
      const fp0 = entities.getFloatPlatforms()[0];
      player.resetToSpawn();
      player.wx = fp0.x + fp0.w * 0.5 - PLAYER_FRAME_W * 0.5;
      player.wy = fp0.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = true;
      player.landedFpIdx = 0;
      player.prevFpLandedIdx = 0;
      player.carryBy(2.0, -1.6); // platform moving +120px/s right, -96px/s upward
      player.step(DT, { ...EMPTY_INPUT, jump: true }, entities);
      expect(player.vx).toBeGreaterThan(80);
      expect(player.vy).toBeLessThan(JUMP_VY - 25);

      player.resetToSpawn();
      player.wx = fp0.x + fp0.w * 0.5 - PLAYER_FRAME_W * 0.5;
      player.wy = fp0.y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = true;
      player.landedFpIdx = 0;
      player.prevFpLandedIdx = 0;
      player.carryBy(0, 1.8); // platform descending -> jump MUST NOT lose vertical launch height!
      player.step(DT, { ...EMPTY_INPUT, jump: true }, entities);
      expect(player.vy).toBeLessThanOrEqual(JUMP_VY + GRAVITY * DT + 2);

      // (c) Zero redundant KCC setHalfExtents calls during steady-state running & jumping!
      player.resetToSpawn();
      player.step(DT, { ...EMPTY_INPUT, right: true }, entities);
      const extentsBefore = physics.getSetHalfExtentsCount();
      for (let i = 0; i < 60; i++) {
        player.step(DT, { ...EMPTY_INPUT, right: true, run: true, jump: i % 20 < 4 }, entities);
        physics.step(DT);
      }
      expect(physics.getSetHalfExtentsCount() - extentsBefore).toBe(0);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Unbroken full-course Sunpetal Meadow playthrough simulation: Spawn -> Act 1-4 -> Checkpoint -> Whimsy Flower/Seed -> Act 4 Pit Escape -> Goal Star Victory', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    let checkpointReached = false;
    let wonderFlowerCollected = false;
    let wonderSeedCollected = false;
    let goalStarCollected = false;
    let fellInGapCount = 0;
    let reachedAct1Terrace = false;
    let visitedAct4Pit = false;
    let escapedAct4Pit = false;

    const entities = new SandboxEntities(scene, {
      physics,
      callbacks: {
        onCheckpointReached: () => {
          checkpointReached = true;
        },
        onWonderFlowerCollected: () => {
          wonderFlowerCollected = true;
        },
        onWonderSeedCollected: () => {
          wonderSeedCollected = true;
        },
        onLastStarCollected: () => {
          goalStarCollected = true;
        },
      },
    });
    const player = new MangoPlayer(scene, {
      physics,
      callbacks: {
        onFellInGap: () => fellInGapCount++,
      },
    });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      // Unbroken scripted controller using ONLY real PlayerInput (zero teleports!) across all 4000px!
      const gaps = validated.level.floor_gaps;
      let jumpHoldTicks = 0;
      let prevJumpPressed = false;
      let startedBridgeShatter = false;
      const triggerJump = (holdTicks = 20) => {
        if (!prevJumpPressed) {
          jumpHoldTicks = holdTicks;
        }
      };

      const MAX_TICKS = 3600; // <= 60s simulated full 5-act Grand Gauntlet course run
      for (let tick = 0; tick < MAX_TICKS && !goalStarCollected; tick++) {
        const cx = player.getCenterX();
        const feetY = player.getFeetY();

        if (cx >= 150 && cx <= 286 && feetY <= 222 && player.onGround) {
          reachedAct1Terrace = true;
        }
        if (cx >= 3630 && cx <= 3742 && feetY >= 240) {
          visitedAct4Pit = true;
        }
        if (visitedAct4Pit && cx >= 3748 && feetY <= 178) {
          escapedAct4Pit = true;
        }

        // Default: crisp run right across Sunpetal Meadow
        let inp: Partial<typeof EMPTY_INPUT> = { right: true, run: true };

        // General floor gap-leap safety before every waterfall gap
        if (player.onGround && feetY > 235) {
          for (let gi = 0; gi < gaps.length; gi++) {
            const gx = gaps[gi];
            if (gx > 0 && cx >= gx - 34 && cx < gx - 2) {
              triggerJump(22);
              break;
            }
          }
        }

        // Act 1: Jump onto Terrace #0 (144..288), hop Bud #0 (306) -> Green Bouncepad (334) -> Static Float (416..464) -> Pillar #1 (468..516)
        if (player.onGround && cx >= 104 && cx < 138 && feetY > 230) {
          triggerJump(20);
        }
        if (player.onGround && cx >= 282 && cx < 306 && feetY > 230) {
          triggerJump(12);
        }
        if (cx >= 260 && cx < 368) {
          inp.run = false;
        }
        if (player.onGround && cx >= 446 && cx < 466 && feetY <= 174) {
          triggerJump(14);
        }

        // Act 2A: Vine #0 fallback (476) or Bridge #1 (516..596) -> Pillar #1B (592..640) -> Crumble (652..700) -> Vista (752..848) -> CP #1 (940)
        if (cx >= 436 && cx <= 496 && feetY > 184) {
          inp = { right: cx < 476, up: true, run: false };
          if (player.onGround && cx >= 445 && cx <= 476) triggerJump(10);
        }
        if (player.onVine && cx < 1400) {
          inp = { up: true };
        }
        if (player.onGround && cx >= 624 && cx <= 642 && feetY <= 176) {
          triggerJump(16);
        }
        if (player.onGround && cx >= 686 && cx <= 704 && feetY <= 174) {
          triggerJump(20);
        }
        if (cx >= 635 && cx < 735 && feetY > 180) {
          inp.run = false;
        }
        if (cx >= 714 && cx <= 748 && !player.onGround && player.vy < -250) {
          jumpHoldTicks = Math.max(jumpHoldTicks, 14);
        }
        if (player.onGround && cx >= 730 && cx < 752 && feetY > 235) {
          inp = { left: true, run: false };
        }

        // Act 2B: Hop from CP #1 Plateau (848..992) or climb Ladder #0 (1006) onto Timber Mill Saw Terrace (1032..1176)
        if (player.onGround && cx >= 970 && cx <= 994 && feetY <= 224) {
          triggerJump(20);
        }
        if (cx >= 992 && cx <= 1028 && feetY > 176) {
          if (player.onVine) {
            if (feetY <= 190) {
              inp = { right: true, jump: true, up: false, run: false };
            } else {
              inp = { up: true, right: false, run: false };
            }
          } else {
            inp = { right: cx < 1014, left: cx > 1018, up: true, run: false };
          }
        }
        // Leap cleanly over Saw #0 (1052..1144) and across Gap #3 (1184)
        if (player.onGround && cx >= 1042 && cx < 1110 && feetY <= 176) {
          triggerJump(20);
        }
        if (player.onGround && cx >= 1152 && cx < 1178 && feetY <= 176) {
          triggerJump(20);
        }
        // Hop Spider #1 on floor (1232..1384) & hop onto Mill Exit Terrace (1464..1560)
        if (player.onGround && cx >= 1228 && cx < 1390 && feetY > 230) {
          triggerJump(16);
        }
        if (player.onGround && cx >= 1438 && cx < 1466 && feetY > 230) {
          triggerJump(18);
        }

        // Act 3: Climb Vine #1 (1592) onto Pillar (1584..1632) -> Jump onto Grand Spire (1696..1744, y=124)
        if (cx >= 1560 && cx <= 1628 && feetY > 178) {
          if (player.onVine) {
            inp = { up: true };
          } else {
            inp = { right: cx < 1598, left: cx > 1606, up: true, run: false };
            if (player.onGround && cx >= 1574 && cx <= 1612) triggerJump(10);
          }
        }
        if (cx >= 1632 && cx < 1696 && feetY > 180) {
          // Walk cleanly left to Vine #1 if below Grand Spire (terrace blocks front lane!)
          inp = { left: true, run: false };
        }
        if (player.onGround && cx >= 1612 && cx < 1634 && feetY <= 176) {
          triggerJump(22);
        }
        // Jump from Grand Spire (1696..1744) over Gap #4 -> Crumble #3/#4 -> Bridge #2 (2024..2120) -> CP #2 (2192..2288)
        if (player.onGround && cx >= 1720 && cx <= 1746 && feetY <= 130) {
          triggerJump(20);
        }
        if (player.onGround && cx >= 1812 && cx <= 1834 && feetY <= 168) {
          triggerJump(16);
        }
        if (player.onGround && cx >= 1906 && cx <= 1926 && feetY <= 154) {
          triggerJump(16);
        }
        if (player.onGround && cx >= 1995 && cx <= 2140 && feetY > 230) {
          triggerJump(16);
        }
        if (player.onGround && cx >= 2166 && cx < 2194 && feetY > 230) {
          triggerJump(18);
        }

        // Act 4: Gap #5 (2304) -> Whimsy Flower (2392) -> WONDER_WAVE Canyon (2480..2920) -> Shrine (2992..3136) -> Whimsy Seed (3088, 124)
        if (player.onGround && cx >= 2272 && cx <= 2292 && feetY <= 224) {
          triggerJump(12);
        }
        if (cx >= 2295 && cx <= 2416 && !wonderFlowerCollected) {
          inp.run = false;
          if (cx >= 2350) jumpHoldTicks = 0;
        }
        if (!wonderFlowerCollected && cx >= 2414 && cx <= 2445) {
          inp = { left: true, run: false };
        }
        // Hop cleanly onto/over solid Whimsy Buds #2 (2448) & #3 (2584) + jump onto WONDER_WAVE platforms
        if (player.onGround && cx >= 2420 && cx < 2444 && feetY > 230) {
          triggerJump(12);
        }
        if (player.onGround && cx >= 2554 && cx < 2578 && feetY > 230) {
          triggerJump(14);
        }
        if (player.onGround && cx >= 2450 && cx < 2480 && feetY > 230) {
          triggerJump(16);
        }
        if (player.onGround && cx >= 2520 && cx < 2918 && feetY < 205) {
          if ((cx >= 2524 && cx <= 2546) || (cx >= 2644 && cx <= 2666) || (cx >= 2772 && cx <= 2794)) {
            triggerJump(18);
          }
        }
        if (player.onGround && cx >= 2964 && cx < 2992 && feetY > 230) {
          triggerJump(18);
        }
        if (player.onGround && cx >= 3004 && cx < 3042 && feetY <= 224 && feetY > 180) {
          triggerJump(22);
        }
        if (!wonderSeedCollected && cx >= 3042 && cx <= 3132 && feetY <= 176) {
          inp = { right: cx < 3090, left: cx > 3108, run: false };
          if (player.onGround) triggerJump(22);
        }
        if (wonderSeedCollected && !player.onGround && cx >= 3120 && cx <= 3240) {
          inp = { right: false, run: false };
        }

        // Act 5: Ride Elevator or climb Ladder #1 (3340) onto Skyforge Terrace (3364..3508) -> hop Saw #1 -> Vine #2 (3580) -> Bridge #3 (3620..3748)
        if (cx >= 3328 && cx <= 3362 && feetY > 176) {
          if (player.onVine) {
            if (feetY <= 190) {
              inp = { right: true, run: false };
              triggerJump(16);
            } else {
              inp = { up: true, right: false, run: false };
            }
          } else if (!player.onGround && player.vy < 0 && cx >= 3340) {
            inp = { right: true, jump: true, run: false };
          } else {
            inp = { right: cx < 3348, left: cx > 3352, up: true, run: false };
          }
        }
        // Small hop over Circular Saw #1 (3392..3476) below overhead spikes (y=84)
        if (player.onGround && cx >= 3376 && cx < 3452 && feetY <= 176) {
          triggerJump(11);
        }
        // Climb Vine #2 (3580) onto Bridge #3 Pier A (3572..3620)
        if (!visitedAct4Pit && cx >= 3550 && cx <= 3616 && feetY > 178) {
          if (player.onVine) {
            inp = { up: true };
          } else {
            inp = { right: cx < 3586, left: cx > 3594, up: true, run: false };
            if (player.onGround && cx >= 3562 && cx <= 3600) triggerJump(10);
          }
        }

        // Shatter Bridge #3 (3620..3748) to visit Act 5 pit, then walk past Pier B (3748..3796) onto Red Bouncepad (3796)
        if (!visitedAct4Pit && cx >= 3640 && cx <= 3685 && feetY <= 180) {
          if (player.onGround && !startedBridgeShatter) {
            startedBridgeShatter = true;
            inp = { right: false, run: false };
            triggerJump(8);
          } else if (!player.onGround && !player.isGroundPounding && player.vy > -180) {
            inp = { down: true, run: true };
          } else {
            inp = { right: false, run: false };
          }
        }
        if (cx >= 3620 && cx < 3794 && feetY > 210) {
          inp = { right: true, run: false };
        }
        if (cx >= 3808 && cx <= 3848 && !player.onGround && player.vy < -300) {
          jumpHoldTicks = Math.max(jumpHoldTicks, 18);
        }
        if (player.onGround && cx >= 3844 && cx < 3888 && feetY <= 224 && feetY > 180) {
          triggerJump(22);
        }
        if (player.onGround && cx >= 3884 && cx <= 3945 && feetY <= 176) {
          inp = { right: cx < 3906, left: cx > 3916, run: false };
          triggerJump(24);
        }
        if (cx > 3935) {
          inp = { left: true, run: false };
        }

        if (jumpHoldTicks > 0) {
          inp.jump = true;
          jumpHoldTicks--;
        }
        prevJumpPressed = Boolean(inp.jump);

        const fullInp = { ...EMPTY_INPUT, ...inp };
        player.step(DT, fullInp, entities, cx / TILE_SIZE);
        physics.step(DT);
        entities.step(DT, player, 3, 4000, cx / TILE_SIZE);
        expect(Number.isFinite(player.wx)).toBe(true);
        expect(Number.isFinite(player.wy)).toBe(true);
      }

      expect(fellInGapCount).toBe(0);
      expect(reachedAct1Terrace).toBe(true);
      expect(checkpointReached).toBe(true);
      expect(wonderFlowerCollected).toBe(true);
      expect(wonderSeedCollected).toBe(true);
      expect(visitedAct4Pit).toBe(true);
      expect(escapedAct4Pit).toBe(true);
      expect(goalStarCollected).toBe(true);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });
});

describe('Track C Signature Movement Expansions (Wall-Slide/Jump, Mid-Air Twirl, Ledge Auto-Vault & Water-Skim)', () => {
  test('Wall-Slide caps descent with wall dust & Wall-Jump kicks cleanly off solid pillars with 100ms wall-coyote', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    let dustCount = 0;
    let sparkleCount = 0;
    const player = new MangoPlayer(scene, {
      physics,
      particles: {
        emitDust: () => dustCount++,
        emitSparkle: () => sparkleCount++,
        emitJumpTrail: () => {},
      },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Airborne falling beside front-lane Vista Terrace left face (x=752, collider left=747.2, top y=172) at feetY=205
      player.wx = 729.5 - PLAYER_FRAME_W * 0.5;
      player.wy = 205 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.wasOnGround = false;
      player.vx = 60;
      player.vy = 180;

      let sawWallSlide = false;
      for (let i = 0; i < 6; i++) {
        player.step(DT, { ...EMPTY_INPUT, right: true }, null);
        if (player.isWallSliding) {
          sawWallSlide = true;
          expect(player.wallSlideDir).toBe(1);
          expect(player.vy).toBeLessThanOrEqual(WALL_SLIDE_MAX_VY + 0.1);
        }
      }
      expect(sawWallSlide).toBe(true);
      expect(dustCount).toBeGreaterThan(0);

      // (b) Press Jump while Wall-Sliding -> crisp outward Wall-Jump with 120ms kick steer grace!
      sparkleCount = 0;
      player.step(DT, { ...EMPTY_INPUT, right: true, jump: true }, null);
      expect(player.isWallJumping).toBe(true);
      expect(player.isWallSliding).toBe(false);
      expect(player.vx).toBe(-WALL_JUMP_VX);
      expect(player.vy).toBeCloseTo(WALL_JUMP_VY + GRAVITY * DT, 1);
      expect(sparkleCount).toBeGreaterThan(0);

      // Outward kick velocity stays intact during 120ms kick-lock even while player still holds Right!
      player.step(DT, { ...EMPTY_INPUT, right: true, jump: true }, null);
      expect(player.vx).toBe(-WALL_JUMP_VX);

      // (c) 100ms wall-coyote: release direction off wall for 3 frames (~50ms), then press Jump -> Wall-Jump fires!
      player.resetToSpawn();
      player.wx = 729.5 - PLAYER_FRAME_W * 0.5;
      player.wy = 205 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.wasOnGround = false;
      player.vx = 60;
      player.vy = 120;
      player.step(DT, { ...EMPTY_INPUT, right: true }, null);
      expect(player.isWallSliding).toBe(true);
      for (let i = 0; i < 3; i++) {
        player.step(DT, EMPTY_INPUT, null);
      }
      expect(player.isWallSliding).toBe(false);
      player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
      expect(player.isWallJumping).toBe(true);
      expect(player.vx).toBe(-WALL_JUMP_VX);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('C11 Movement Parity & Anti-Hijack Guards: air_accel_run enforcement, same-frame Run+Jump, smooth Run release decay, left+right cancellation, contextmenu/pagehide clear, and direct CameraRig lookahead', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Pressing Run mid-air NEVER triggers Mid-Air Spin-Twirl, NEVER alters vy vs clean gravity, and NEVER changes airIsRunning
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.step(DT, { ...EMPTY_INPUT, jump: true }, null); // walk-jump takeoff
      expect(player.airIsRunning).toBe(false);
      player.step(DT, EMPTY_INPUT, null);
      const vyBeforeRunTap = player.vy;
      player.step(DT, { ...EMPTY_INPUT, run: true }, null);
      expect(player.isMidAirTwirling).toBe(false);
      expect(player.airIsRunning).toBe(false);
      expect(player.vy).toBeCloseTo(vyBeforeRunTap + GRAVITY * DT, 2);

      // (b) Same-frame Run + Jump from standstill snapshots airIsRunning = true & genuinely enforces air_accel_run < air_accel_walk
      player.resetToSpawn();
      player.wx = 80 - PLAYER_FRAME_W * 0.5;
      player.step(DT, { ...EMPTY_INPUT, right: true, run: true, jump: true }, null);
      expect(player.onGround).toBe(false);
      expect(player.airIsRunning).toBe(true);

      // Compare 3 ticks of opposing air steering under sprint-jump (180 px/s²) vs walk-jump (350 px/s²)
      player.resetToSpawn();
      player.onGround = false;
      player.wasOnGround = false;
      player.airIsRunning = true;
      player.vx = 220;
      player.vy = -220;
      player.wy = 160;
      for (let i = 0; i < 3; i++) {
        player.step(DT, { ...EMPTY_INPUT, left: true, run: true }, null);
      }
      const runAirDelta = 220 - player.vx;

      player.resetToSpawn();
      player.onGround = false;
      player.wasOnGround = false;
      player.airIsRunning = false;
      player.vx = 220;
      player.vy = -220;
      player.wy = 160;
      for (let i = 0; i < 3; i++) {
        player.step(DT, { ...EMPTY_INPUT, left: true }, null);
      }
      const walkAirDelta = 220 - player.vx;
      expect(runAirDelta).toBeCloseTo(180 * DT * 3, 1);
      expect(walkAirDelta).toBeCloseTo(350 * DT * 3, 1);
      expect(runAirDelta).toBeLessThan(walkAirDelta * 0.6);

      // (c) Releasing Shift while sprinting on ground decays smoothly toward walk_max_speed via ground_friction (no 1-frame snap to 100!)
      player.resetToSpawn();
      player.wx = 340 - PLAYER_FRAME_W * 0.5;
      player.vx = player.physics.run_max_speed;
      player.onGround = true;
      player.step(DT, { ...EMPTY_INPUT, right: true, run: false }, null);
      expect(player.vx).toBeCloseTo(
        player.physics.run_max_speed - player.physics.ground_friction * DT,
        2,
      );
      expect(player.vx).toBeGreaterThan(player.physics.walk_max_speed + 100);

      // (d) Simultaneous left + right cancels cleanly (decelerates toward 0, never defaults right!)
      player.resetToSpawn();
      player.wx = 340 - PLAYER_FRAME_W * 0.5;
      player.vx = 140;
      player.onGround = true;
      player.step(DT, { ...EMPTY_INPUT, left: true, right: true }, null);
      expect(player.moveDir).toBe(0);
      expect(player.vx).toBeCloseTo(140 - player.physics.ground_friction * DT, 2);

      // (e) InputController binds & clears stuck keys on contextmenu and pagehide
      const prevWin = (globalThis as any).window;
      const winListeners = new Map<string, Set<() => void>>();
      (globalThis as any).window = {
        addEventListener(type: string, fn: () => void) {
          if (!winListeners.has(type)) winListeners.set(type, new Set());
          winListeners.get(type)!.add(fn);
        },
        removeEventListener(type: string, fn: () => void) {
          winListeners.get(type)?.delete(fn);
        },
      };
      const ic = new InputController();
      try {
        const onKeyDown = (ic as any)._onKeyDown as (e: any) => void;
        onKeyDown({ code: 'ArrowRight', preventDefault() {} });
        expect(ic.readInput().right).toBe(true);
        winListeners.get('contextmenu')?.forEach((fn) => fn());
        expect(ic.readInput().right).toBe(false);

        onKeyDown({ code: 'ArrowLeft', preventDefault() {} });
        expect(ic.readInput().left).toBe(true);
        winListeners.get('pagehide')?.forEach((fn) => fn());
        expect(ic.readInput().left).toBe(false);
      } finally {
        ic.dispose();
        expect(winListeners.get('contextmenu')?.size ?? 0).toBe(0);
        expect(winListeners.get('pagehide')?.size ?? 0).toBe(0);
        if (prevWin === undefined) delete (globalThis as any).window;
        else (globalThis as any).window = prevWin;
      }

      // (f) CameraRig tracks vx * 0.20 (clamped ±50px) directly with zero 0.48s commit lag
      const cam = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 100);
      const rig = new CameraRig({
        camera: cam,
        worldWidthPx: 4000,
        updateShadowFocus: () => {},
        setFocusDistance: () => {},
      });
      const camPlayer = {
        vx: 0,
        vy: 0,
        onGround: true,
        onVine: false,
        getCenterX: () => 600,
        getFeetY: () => FLOOR_Y,
        getCenter3D: () => ({ x: 600 / TILE_SIZE, y: (GAME_H - FLOOR_Y) / TILE_SIZE, z: 0.52 }),
        getFeet3D: () => ({ x: 600 / TILE_SIZE, y: (GAME_H - FLOOR_Y) / TILE_SIZE, z: 0.52 }),
      };
      rig.snapToPlayer(camPlayer);
      camPlayer.vx = 250;
      const followTargetPx = (rig as any)._computeFollowTargetPx(camPlayer, DT);
      expect(followTargetPx).toBeCloseTo(600 + 50 - GAME_W * 0.5, 1);
      camPlayer.vx = -400;
      const clampedLeftPx = (rig as any)._computeFollowTargetPx(camPlayer, DT);
      expect(clampedLeftPx).toBeCloseTo(600 - 50 - GAME_W * 0.5, 1);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('Generous Hands-On Ledge Auto-Vault smoothly catches near-miss jumps up to ~10.5px below terrace lips while respecting overhead headroom', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);
      expect(LEDGE_AUTO_VAULT_TOL_PX).toBeGreaterThanOrEqual(10);

      // (a) Approach Terrace #0 (x=144, yTop=220) with toes 8.5px below the lip (228.5px) while pressing Right -> smooth auto-vault!
      player.wx = 121 - PLAYER_FRAME_W * 0.5;
      player.wy = platformTopY(1) + 8.5 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.wasOnGround = false;
      player.vx = 140;
      player.vy = 10;
      player.step(DT, { ...EMPTY_INPUT, right: true }, null);
      expect(player.onGround).toBe(true);
      expect(player.lastLedgeVaulted).toBe(true);
      expect(player.getFeetY()).toBeCloseTo(platformTopY(1), 1);

      // (b) Block headroom directly above Terrace #0 left lip -> auto-vault MUST NOT clip into overhead solid ceiling!
      physics.registerKinematicBox(
        'low_ceiling_blocker',
        wx(148),
        wy(platformTopY(1) - 10),
        FRONT_LANE_Z,
        20 / TILE_SIZE,
        8 / TILE_SIZE,
        0.54,
        LAYER_TERRAIN_SOLID,
      );
      player.resetToSpawn();
      player.wx = 121 - PLAYER_FRAME_W * 0.5;
      player.wy = platformTopY(1) + 8.0 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.wasOnGround = false;
      player.vx = 140;
      player.vy = 10;
      player.step(DT, { ...EMPTY_INPUT, right: true }, null);
      expect(player.lastLedgeVaulted).toBe(false);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('Emergency Water-Skim Recovery grants 1-chance 180ms splash-hop rescue and falls back to normal drowning if missed or repeated', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    let splashStarts = 0;
    let fellInGaps = 0;
    let splashFx = 0;
    const player = new MangoPlayer(scene, {
      physics,
      particles: {
        emitSplash: () => splashFx++,
        emitWaterRipple: () => {},
        emitSparkle: () => {},
        emitJumpTrail: () => {},
      },
      callbacks: {
        onSplashStart: () => splashStarts++,
        onFellInGap: () => fellInGaps++,
      },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);

      // (a) Drop into Waterfall Gap 1 (x=384..416, center=400) past water surface (GAME_H - WATER_ART_H = 269 -> wy > 245)
      player.wx = 400 - PLAYER_FRAME_W * 0.5;
      player.wy = 248;
      player.onGround = false;
      player.wasOnGround = false;
      player.vx = 0;
      player.vy = 120;
      expect(player.canWaterSkim).toBe(true);

      // Tick 1: enters 180ms Water-Skim window (NOT immediately drowning!)
      player.step(DT, EMPTY_INPUT, null);
      expect(player.isDrowning).toBe(false);
      expect(player._waterSkimTimer).toBeGreaterThan(0);
      expect(splashFx).toBeGreaterThan(0);

      // Press Jump 3 frames later (~50ms < 180ms) -> Emergency Water-Skim launches Mango cleanly out!
      for (let i = 0; i < 3; i++) {
        player.step(DT, EMPTY_INPUT, null);
      }
      player.step(DT, { ...EMPTY_INPUT, jump: true }, null);
      expect(player.lastWaterSkimmed).toBe(true);
      expect(player.isDrowning).toBe(false);
      expect(player.canWaterSkim).toBe(false); // strictly 1-chance until solid ground!
      expect(player.vy).toBeLessThanOrEqual(WATER_SKIM_VY + GRAVITY * DT + 2);

      // (b) Falling straight back into water WITHOUT landing on solid ground -> drowns immediately (no infinite bounce!)
      player.wx = 400 - PLAYER_FRAME_W * 0.5;
      player.wy = 248;
      player.vy = 80;
      player.step(DT, EMPTY_INPUT, null);
      expect(player.isDrowning).toBe(true);
      expect(splashStarts).toBe(1);

      // (c) Fresh respawn restores canWaterSkim; missing the 180ms window cleanly falls back to drowning + onFellInGap!
      player.resetToSpawn();
      expect(player.canWaterSkim).toBe(true);
      player.wx = 400 - PLAYER_FRAME_W * 0.5;
      player.wy = 248;
      player.onGround = false;
      player.wasOnGround = false;
      player.vy = 90;

      const totalTicks = Math.ceil((WATER_SKIM_WINDOW + 0.55) / DT);
      for (let i = 0; i < totalTicks && fellInGaps === 0; i++) {
        player.step(DT, EMPTY_INPUT, null);
      }
      expect(splashStarts).toBe(2);
      expect(fellInGaps).toBe(1);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });
});

describe('Track 2 Playtest Fixes: 100% Solid Bridges/Floats/Whimsy Buds + Full-HP Heal Stars + Zero Entity PointLights', () => {
  test('intact suspension bridges & floating platforms remain 100% solid from below and sides on all Z lanes while shattered planks disable cleanly', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);

      const b0 = entities.getBridges()[0]; // x=516..596, y=172
      const fp0 = entities.getFloatPlatforms()[0]; // x=416..464, y=168

      // Even when Mango is strictly below and rising fast (vy = -320), intact bridge planks & floats stay playerSolid === true!
      entities.syncBridgePassThrough(b0.baseY + 40, -320);
      entities.syncFloatPassThrough(fp0.y + 40, -320);

      const halfW = PLAYER_WALL_HALF_W;
      const halfH = 0.28;

      // (a) Upward jump beneath Bridge #1 bonks cleanly on BOTH FRONT_LANE_Z (+0.52) and recessed PILLAR_TOP_Z (-0.18)!
      for (const zLane of [0.52, -0.18]) {
        const bridgeCenterX = wx(b0.x + 48);
        const startY = wy(b0.baseY + 46) + halfH;
        const upRes = physics.movePlayer(bridgeCenterX, startY, 0, 0.85, halfW, halfH, zLane);
        expect(upRes.hitCeiling).toBe(true);
        // Head top must stop cleanly at or below visual plank underside (never clip above bridge top!)
        expect(upRes.y3 + halfH).toBeLessThan(wy(b0.baseY));
      }

      // (b) Upward jump beneath Float Platform #0 bonks cleanly on BOTH FRONT_LANE_Z (+0.52) and recessed PILLAR_TOP_Z (-0.18)!
      for (const zLane of [0.52, -0.18]) {
        const fpCenterX = wx(fp0.x + fp0.w * 0.5);
        const startY = wy(fp0.y + 48) + halfH;
        const upRes = physics.movePlayer(fpCenterX, startY, 0, 0.90, halfW, halfH, zLane);
        expect(upRes.hitCeiling).toBe(true);
        expect(upRes.y3 + halfH).toBeLessThan(wy(fp0.y));
      }

      // (c) Side approach against Float Platform #0 blocks horizontally (no side clipping!)
      const sideRes = physics.movePlayer(
        wx(fp0.x - 22),
        wy(fp0.y + 8),
        0.5,
        0,
        halfW,
        0.14,
        FRONT_LANE_Z,
      );
      expect(sideRes.hitWallRight).toBe(true);

      // (d) Shattering a bridge plank disables ONLY that detached plank's collider cleanly!
      const shattered = entities.shatterBridgeAt(0, b0.x + 24);
      expect(shattered).toBe(true);
      const brokenPlank = b0.bricks[1];
      expect(brokenPlank.falling).toBe(true);
      entities.syncBridgePassThrough(b0.baseY + 40, -320);
      const throughHole = physics.movePlayer(
        brokenPlank.baseX3,
        wy(b0.baseY + 46) + halfH,
        0,
        0.85,
        0.10,
        halfH,
        FRONT_LANE_Z,
      );
      expect(throughHole.hitCeiling).toBe(false);
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });

  test('Non-bounce Whimsy Buds (coins & sparkle) disable collider and vanish cleanly after top-touch or ground-pound pop, while bounce bud stays permanent & springy, and reset restores all buds', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const budEvents: string[] = [];
    const entities = new SandboxEntities(scene, {
      physics,
      callbacks: {
        onWonderBudTriggered: (reward: string) => budEvents.push(reward),
      },
    });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);

      const budCoins = (entities as any)._wonderBuds[0]; // Act 1: x=306, coins
      const budBounce = (entities as any)._wonderBuds[1]; // Act 2: x=616, bounce
      const budSparkle = (entities as any)._wonderBuds[2]; // Act 3: x=1184, sparkle
      expect(budCoins.colliderId).toBe('wonder_bud_0');
      expect(budBounce.colliderId).toBe('wonder_bud_1');
      expect(budSparkle.colliderId).toBe('wonder_bud_2');

      const budCoinsCx = budCoins.basePos.x * TILE_SIZE;
      const budBounceCx = budBounce.basePos.x * TILE_SIZE;
      const budSparkleCx = budSparkle.basePos.x * TILE_SIZE;

      // (a) Walking horizontally into UNBLOOMED Whimsy Bud #0 stops cleanly at its solid side (never walks through!)
      player.wx = budCoinsCx - 34 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.onGround = true;
      for (let i = 0; i < 20; i++) {
        player.step(DT, { ...EMPTY_INPUT, right: true }, entities);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, budCoins.basePos.x);
      }
      expect(player.getCenterX()).toBeLessThan(budCoinsCx - 16);

      // (b) Jumping onto TOP of Act 1 'coins' Whimsy Bud #0 blooms it, immediately disables its solid collider,
      //     plays the elastic bloom-pop vanish (scales up ~1.32x then spin-shrinks to 0) & hides node cleanly!
      const budTopY = GAME_H - (budCoins.basePos.y + budCoins.colliderHy * 2) * TILE_SIZE;
      player.wx = budCoinsCx - PLAYER_FRAME_W * 0.5;
      player.wy = budTopY - 8 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 140;
      player.onGround = false;
      for (let i = 0; i < 6 && !budCoins.bloomed; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, budCoins.basePos.x);
      }
      expect(budCoins.bloomed).toBe(true);
      expect(budCoins.vanishTimer).toBeGreaterThan(0);
      expect(budEvents).toContain('coins');
      expect(player.vy).toBeLessThan(-100);

      // Immediately after popping, collider is disabled -> Mango walks freely through where the bud was!
      const passCoinsRes = physics.movePlayer(
        budCoins.basePos.x - 0.55,
        wy(FLOOR_Y) + 0.25,
        1.1,
        0,
        PLAYER_WALL_HALF_W,
        0.24,
        FRONT_LANE_Z,
      );
      expect(passCoinsRes.hitWallRight).toBe(false);

      // Step through 0.36s vanish animation: peaks > 1.2x then shrinks to 0 and hides cleanly
      let peakScaleX = 0;
      for (let i = 0; i < 30; i++) {
        entities.step(DT, null, 3, 2000, budCoins.basePos.x);
        peakScaleX = Math.max(peakScaleX, budCoins.node.scale.x);
      }
      expect(peakScaleX).toBeGreaterThan(1.20);
      expect(budCoins.vanished).toBe(true);
      expect(budCoins.vanishTimer).toBe(0);
      expect(budCoins.node.scale.x).toBe(0);
      expect(budCoins.node.visible).toBe(false);

      // (c) Act 3 'sparkle' Whimsy Bud #2 popped via ground-pound shockwave ALSO immediately disables collider & vanishes!
      player.resetToSpawn();
      player.wx = budSparkleCx - 36 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 56 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.onGround = false;
      player.vy = 0;
      player.step(DT, { ...EMPTY_INPUT, down: true, run: true }, entities);
      expect(player.isGroundPounding).toBe(true);
      for (let i = 0; i < 40 && !budSparkle.bloomed; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, budSparkle.basePos.x);
      }
      expect(budSparkle.bloomed).toBe(true);
      // Step vanish animation to completion
      for (let i = 0; i < 30; i++) {
        entities.step(DT, null, 3, 2000, budSparkle.basePos.x);
      }
      expect(budSparkle.vanished).toBe(true);
      expect(budSparkle.node.scale.x).toBe(0);
      expect(budSparkle.node.visible).toBe(false);
      const passSparkleRes = physics.movePlayer(
        budSparkle.basePos.x - 0.55,
        wy(FLOOR_Y) + 0.25,
        1.1,
        0,
        PLAYER_WALL_HALF_W,
        0.24,
        FRONT_LANE_Z,
      );
      expect(passSparkleRes.hitWallRight).toBe(false);

      // (d) Act 2 'bounce' Whimsy Bud #1 stays PERMANENTLY solid & visible after blooming and bounces endlessly!
      const bounceTopY = GAME_H - (budBounce.basePos.y + budBounce.colliderHy * 2) * TILE_SIZE;
      player.resetToSpawn();
      player.wx = budBounceCx - PLAYER_FRAME_W * 0.5;
      player.wy = bounceTopY - 6 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 120;
      player.onGround = false;
      for (let i = 0; i < 6 && !budBounce.bloomed; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, budBounce.basePos.x);
      }
      expect(budBounce.bloomed).toBe(true);
      expect(budBounce.vanished).toBe(false);
      expect(budBounce.vanishTimer).toBe(0);
      expect(player.vy).toBeLessThan(-350);

      // Advance past 0.45s -> 'bounce' bud stays visible, solid from the side, and endlessly bouncy on top!
      for (let i = 0; i < 30; i++) {
        entities.step(DT, null, 3, 2000, budBounce.basePos.x);
      }
      expect(budBounce.vanished).toBe(false);
      expect(budBounce.node.visible).toBe(true);
      expect(budBounce.node.scale.x).toBeGreaterThan(0.9);

      const blockBounceRes = physics.movePlayer(
        budBounce.basePos.x - 0.65,
        wy(FLOOR_Y) + 0.25,
        0.5,
        0,
        PLAYER_WALL_HALF_W,
        0.24,
        FRONT_LANE_Z,
      );
      expect(blockBounceRes.hitWallRight).toBe(true);

      player.wx = budBounceCx - PLAYER_FRAME_W * 0.5;
      player.wy = bounceTopY - 6 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 120;
      player.onGround = false;
      let rebounced = false;
      for (let i = 0; i < 6; i++) {
        player.step(DT, EMPTY_INPUT, entities);
        physics.step(DT);
        entities.step(DT, player, 3, 2000, budBounce.basePos.x);
        if (player.vy < -350) {
          rebounced = true;
          break;
        }
      }
      expect(rebounced).toBe(true);

      // (e) resetToCheckpoint() cleanly restores vanished buds (vanishTimer=0, visible=true, scale=1, solid collider re-enabled!)
      entities.resetToCheckpoint();
      for (const bud of [budCoins, budBounce, budSparkle]) {
        expect(bud.bloomed).toBe(false);
        expect(bud.vanished).toBe(false);
        expect(bud.vanishTimer).toBe(0);
        expect(bud.node.visible).toBe(true);
        expect(bud.node.scale.x).toBe(1);
        expect(bud.node.scale.y).toBe(1);
        expect(bud.node.scale.z).toBe(1);
      }
      const restoredBlockRes = physics.movePlayer(
        budCoins.basePos.x - 0.65,
        wy(FLOOR_Y) + 0.25,
        0.5,
        0,
        PLAYER_WALL_HALF_W,
        0.24,
        FRONT_LANE_Z,
      );
      expect(restoredBlockRes.hitWallRight).toBe(true);

      // (f) Disposing entities disables bud colliders cleanly so Mango passes freely through where the bud was!
      entities.dispose();
      const afterDispose = physics.movePlayer(
        budBounce.basePos.x - 0.55,
        wy(FLOOR_Y) + 0.25,
        1.1,
        0,
        PLAYER_WALL_HALF_W,
        0.24,
        FRONT_LANE_Z,
      );
      expect(afterDispose.hitWallRight).toBe(false);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Act 2 Bridge #1 has twin recessed support pillars at BOTH ends and Gap 1 Fish #0 breaches into 100% open sky beside Static Float Platform #0', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      expect(validated.overlaps).toEqual([]);
      expect(validated.reachabilityIssues).toEqual([]);
      entities.buildLevel(validated.level);

      // (a) Suspension Bridge #1 (x=516..596, brick_count=5, y=172) is anchored by recessed pillars at BOTH left & right ends!
      const bridge1 = validated.level.bridges[0];
      expect(bridge1.x).toBe(516);
      expect(bridge1.brick_count).toBe(5);
      const b1Left = bridge1.x;
      const b1Right = bridge1.x + bridge1.brick_count * 16; // 596
      const pillars = physics.getSolidPillarBoxesPx();

      const leftPier = pillars.find(
        (p) => p.surface === 'pillar' && p.y === bridge1.y && p.x <= b1Left && p.x + p.w >= b1Left - 4,
      );
      const rightPier = pillars.find(
        (p) => p.surface === 'pillar' && p.y === bridge1.y && p.x <= b1Right + 4 && p.x + p.w >= b1Right,
      );
      expect(leftPier).toBeDefined();
      expect(rightPier).toBeDefined();
      expect(leftPier!.x).toBe(468);
      expect(rightPier!.x).toBe(592);
      expect(rightPier!.x + rightPier!.w).toBe(640); // flush with Gap 2's left lip!

      // Foreground lane in front of Pillar #1B (x=592..640) stays 100% open at FRONT_LANE_Z (+0.52) while top is solid at PILLAR_TOP_Z!
      const walkPast1B = physics.movePlayer(wx(560), wy(FLOOR_Y) + 0.33, 0.85, -0.02, PLAYER_WALL_HALF_W, 0.32, FRONT_LANE_Z);
      expect(walkPast1B.hitWallRight).toBe(false);
      const standOn1B = physics.movePlayer(wx(616), wy(172) + 0.36, 0, -0.15, PLAYER_WALL_HALF_W, 0.32, -0.18);
      expect(standOn1B.grounded).toBe(true);

      // (b) Gap 1 Fish #0 (x=394) has 100% open sky clearance beside Static Float Platform #0 (416..464, y=168)!
      const fp0 = validated.level.float_platforms[0];
      expect(fp0.x).toBe(416);
      expect(fp0.tile_count).toBe(3);
      const wc1 = validated.level.wonder_coins![0];
      expect(wc1.x).toBe(432);
      expect(wc1.y).toBe(126);

      const fish0 = (entities as any)._fish[0];
      const fish0CenterPx = fish0.initX + 24; // FISH_RENDER_W * 0.5 = 24
      expect(fish0CenterPx).toBeCloseTo(394, 1);
      expect(fish0CenterPx).toBeLessThan(fp0.x - 16);

      // Upward PhysicsWorld raycast from water surface straight up at Fish #0's breach X must hit ZERO overhead platforms!
      const skyRay = physics.raycastSolid(wx(fish0CenterPx), wy(FLOOR_Y), 0.28, 0, 1, 0, 4.5, LAYER_PLATFORM_SOLID);
      expect(skyRay.hit).toBe(false);

      // Simulate Fish #0 breaching through its entire arc -> crests high above Float Platform #0 (y < 168) without bonking!
      fish0.jumpTimer = 0.01;
      let minFishY = Infinity;
      let bonkedEarly = false;
      for (let i = 0; i < 120; i++) {
        const prevVy = fish0.vy;
        entities.step(DT, null, 3, 2000, wx(fish0CenterPx));
        if (!fish0.submerged) {
          minFishY = Math.min(minFishY, fish0.y + 22.5);
          // A ceiling bonk flips vy abruptly from < -120 to > 40 while still below y=185
          if (prevVy < -120 && fish0.vy > 40) bonkedEarly = true;
        }
      }
      expect(bonkedEarly).toBe(false);
      // Natural unobstructed apex with FISH_JUMP_VY=-430 from submergeY=286 reaches center Y < 200px (vs >208px when bonking overhead!)
      expect(minFishY).toBeLessThan(200);
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });

  test('Heal Stars collect cleanly at full 3/3 HP with wasFullHealth=true (+300 BONUS!), heal at <3 HP, and use a centered 1:1 hitbox', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const popups: string[] = [];
    const starCallbacks: Array<{ wasFullHealth: boolean }> = [];
    let starSfxCount = 0;
    const entities = new SandboxEntities(scene, {
      physics,
      particles: {
        emitSparkle: () => {},
        emitStarBurstGlints: () => {},
        emitPopup: (_x: number, _y: number, _z: number, text: string) => popups.push(text),
        emitGlint: () => {},
      },
      audio: {
        playStar: () => starSfxCount++,
      },
      callbacks: {
        onHealthStarCollected: (_pos: unknown, wasFullHealth: boolean) => {
          starCallbacks.push({ wasFullHealth });
        },
      },
    });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);

      const stars = (entities as any)._healthStars;
      expect(stars.length).toBe(3);

      // (a) Full 3/3 HP touching Star #0 from side edge (12px left of star center!) collects cleanly -> wasFullHealth = true!
      const st0 = stars[0];
      const st0Cx = st0.basePos.x * TILE_SIZE;
      const st0Cy = GAME_H - st0.basePos.y * TILE_SIZE;
      player.wx = st0Cx - 18 - PLAYER_FRAME_W * 0.5;
      player.wy = st0Cy - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK + PLAYER_PHYS_PAD_TOP) * 0.5;
      entities.step(DT, player, 3, 4000, st0.basePos.x);

      expect(st0.active).toBe(false);
      expect(starCallbacks.length).toBe(1);
      expect(starCallbacks[0].wasFullHealth).toBe(true);
      expect(popups).toContain('+300 BONUS!');
      expect(starSfxCount).toBe(1);

      // (b) Damaged 2/3 HP touching Star #1 collects cleanly -> wasFullHealth = false & HEAL!
      const st1 = stars[1];
      const st1Cx = st1.basePos.x * TILE_SIZE;
      const st1Cy = GAME_H - st1.basePos.y * TILE_SIZE;
      player.wx = st1Cx - PLAYER_FRAME_W * 0.5;
      player.wy = st1Cy - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK + PLAYER_PHYS_PAD_TOP) * 0.5;
      entities.step(DT, player, 2, 4000, st1.basePos.x);

      expect(st1.active).toBe(false);
      expect(starCallbacks.length).toBe(2);
      expect(starCallbacks[1].wasFullHealth).toBe(false);
      expect(popups).toContain('HEAL!');
      expect(starSfxCount).toBe(2);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('zero THREE.PointLight instances are spawned inside SandboxEntities (even with flames, wonder flower, wonder seed & goal star)', async () => {
    const levelWithFlames = {
      ...CREATORS_PLAYGROUND,
      blue_flames: [{ x: 384 }],
      fire_flames: [{ x: 640 }],
    };
    const physics = await PhysicsWorld.create(levelWithFlames);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      entities.buildLevel(levelWithFlames);
      // Step flames & wonder entities so every branch runs cleanly without dead .light references
      for (let i = 0; i < 120; i++) {
        entities.step(DT, null, 3, 4000, 12);
      }
      entities.resetToCheckpoint();

      let pointLightCount = 0;
      scene.traverse((obj: any) => {
        if (obj.isPointLight || obj instanceof THREE.PointLight) {
          pointLightCount++;
        }
      });
      expect(pointLightCount).toBe(0);
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });
});
