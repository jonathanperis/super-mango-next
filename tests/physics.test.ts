import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { WORLD_1_PHASES } from '../src/level/world1';
import { FLOOR_Y, GAME_H, TILE_SIZE, fishSwimY, platformTopY, worldWidthPx, wx, wy } from '../src/level/coordinates';
import { LAYER_PLATFORM_SOLID, LAYER_TERRAIN_SOLID } from '../src/physics/layers';
import {
  FRONT_LANE_Z,
  LADDER_FRONT_Z,
  PILLAR_HALF_Z,
  PILLAR_TOP_Z,
  PILLAR_VISUAL_FRONT_Z,
  PILLAR_Z_CENTER,
  PLAYER_CLIMB_Z,
  PLAYER_COLLIDER_HZ,
  PLAYER_WALL_HALF_W,
  PhysicsWorld,
  VINE_ROPE_FRONT_Z,
} from '../src/physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../src/physics/validator';
import { ACTOR_Z, MangoPlayer, PLAYER_FRAME_H, PLAYER_FRAME_W, PLAYER_FLOOR_SINK } from '../src/gameplay/player';
import {
  FISH_RENDER_W,
  SPIDER_ART_H,
  SPIDER_ART_W,
  SPIDER_ART_X,
  testEnemyCollisions,
  updateFish,
  updateJumpingSpiders,
} from '../src/gameplay/entities/enemies';
import {
  WATER_ACTOR_Z,
  syncFloatPassThrough,
  updateBouncepads,
  updateBridges,
  updateFloatPlatforms,
} from '../src/gameplay/entities/platforms';
import { updateWonderEntities } from '../src/gameplay/entities/wonder';
import { SandboxEntities } from '../src/gameplay/entities/index';
import {
  computeFloorPropExclusions,
  computePlatformPropExclusions,
} from '../src/render/worldBuilder';

describe('Pure-TS 2.5D PhysicsWorld & Volume Validator', () => {
  test('true 2.5D depth layering: terraces block on FRONT_LANE_Z while all 3 recessed climbable pillars let Mango walk cleanly in front and climb/mantle onto PILLAR_TOP_Z', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      const halfW = PLAYER_WALL_HALF_W; // 0.36m matching mango.glb body + arms
      const halfH = 0.32;
      const floorStandY = wy(FLOOR_Y) + halfH + 0.01;

      // Exact 2.5D depth geometry invariants: full 0.24m air gap between front-lane Mango rear edge and recessed pillar front face
      expect(FRONT_LANE_Z).toBeCloseTo(0.52, 3);
      expect(ACTOR_Z).toBeCloseTo(0.52, 3);
      expect(PILLAR_Z_CENTER).toBeCloseTo(-0.34, 3);
      expect(PILLAR_HALF_Z).toBeCloseTo(0.46, 3);
      expect(PILLAR_VISUAL_FRONT_Z).toBeCloseTo(0.12, 3);
      expect(PILLAR_TOP_Z).toBeCloseTo(-0.18, 3);
      expect(VINE_ROPE_FRONT_Z).toBeCloseTo(0.18, 3);
      expect(FRONT_LANE_Z - PLAYER_COLLIDER_HZ).toBeGreaterThan(PILLAR_VISUAL_FRONT_Z + 0.20);
      expect(PLAYER_CLIMB_Z).toBeGreaterThan(PILLAR_VISUAL_FRONT_Z);

      // (a) Clean grounded spawn on flat Act 1 meadow (no opening fall/clip/reposition)
      player.configureLevel(CREATORS_PLAYGROUND);
      expect(player.onGround).toBe(true);
      expect(player.getFeetY()).toBeCloseTo(FLOOR_Y, 1);
      expect(player._currentZ).toBeCloseTo(FRONT_LANE_Z, 3);
      for (let i = 0; i < 6; i++) {
        player.step(1 / 60, {}, null);
      }
      expect(player.onGround).toBe(true);
      expect(Math.abs(player.getFeetY() - FLOOR_Y)).toBeLessThan(1.0);

      // (b) Terrace 0 (surface: 'terrace', x=144..288px, yTop=220): blocks horizontally at FRONT_LANE_Z with zero brick penetration!
      let tX = wx(112);
      let tY = floorStandY;
      let hitTerraceWall = false;
      for (let i = 0; i < 20; i++) {
        const res = physics.movePlayer(tX, tY, 0.08, -0.02, halfW, halfH, FRONT_LANE_Z);
        tX = res.x3;
        tY = res.y3;
        if (res.hitWallRight) hitTerraceWall = true;
      }
      expect(hitTerraceWall).toBe(true);
      expect(tX + halfW).toBeLessThanOrEqual(wx(144) + 0.02);

      // Stand on top of Terrace 0 at FRONT_LANE_Z -> lands solidly!
      const terraceTopRes = physics.movePlayer(
        wx(200),
        wy(platformTopY(1)) + halfH + 0.05,
        0,
        -0.15,
        halfW,
        halfH,
        FRONT_LANE_Z,
      );
      expect(terraceTopRes.grounded).toBe(true);
      expect(terraceTopRes.y3 - halfH).toBeGreaterThanOrEqual(wy(platformTopY(1)) - 0.02);

      // (c) All 7 Recessed Climbable Pillars (`surface: 'pillar'`): 468..516, 592..640, 1584..1632, 1976..2024, 2120..2168, 3572..3620, 3748..3796
      const recessedPillars = physics.getSolidPillarBoxesPx().filter((p) => p.surface === 'pillar');
      expect(recessedPillars.length).toBe(7);
      const walkSpanByPillarX: Record<number, [number, number]> = {
        468: [442, 530],   // clears Pillar #1 (468..516)
        592: [555, 622],   // clears Bridge #1 right-end Pillar #1B (592..640), stopping left of Gap #2 (640)
        1584: [1586, 1648], // clears Act 3 Approach Pillar (1584..1632), well clear of Mill Exit Terrace (1464..1560)
        1976: [1952, 2040], // clears Act 3 Bridge #2 Pier A (1976..2024)
        2120: [2096, 2164], // clears Act 3 Bridge #2 Pier B (2120..2168), stopping left of Checkpoint #2 (2192)
        3572: [3548, 3636], // clears Act 5 Bridge #3 Pier A (3572..3620)
        3748: [3726, 3814], // clears Act 5 Bridge #3 Pier B (3748..3796), stopping left of Finale Stairs (3844)
      };
      for (let pi = 0; pi < recessedPillars.length; pi++) {
        const pillar = recessedPillars[pi];
        const span = walkSpanByPillarX[pillar.x] ?? [pillar.x - 24, pillar.x + pillar.w + 14];
        const [startPx, endPx] = span;
        expect(pillar.maxZ).toBeCloseTo(PILLAR_VISUAL_FRONT_Z, 3);

        // Walking along lower meadow at FRONT_LANE_Z passes 100% cleanly IN FRONT OF the recessed pillar (0 wall blocks!)
        let walkX = wx(startPx);
        let walkY = floorStandY;
        let blocked = false;
        const steps = Math.ceil(wx(endPx - startPx) / 0.08);
        for (let i = 0; i < steps; i++) {
          const res = physics.movePlayer(walkX, walkY, 0.08, -0.02, halfW, halfH, FRONT_LANE_Z);
          walkX = res.x3;
          walkY = res.y3;
          if (res.hitWallLeft || res.hitWallRight) blocked = true;
        }
        expect(blocked).toBe(false);
        expect(walkX).toBeGreaterThanOrEqual(wx(endPx) - 0.05);

        // Standing/landing on top of the recessed pillar at PILLAR_TOP_Z (-0.18) is 100% solid!
        const topRes = physics.movePlayer(
          wx(pillar.x + pillar.w * 0.5),
          wy(pillar.y) + halfH + 0.05,
          0,
          -0.15,
          halfW,
          halfH,
          PILLAR_TOP_Z,
        );
        expect(topRes.grounded).toBe(true);
        expect(topRes.y3 - halfH).toBeGreaterThanOrEqual(wy(pillar.y) - 0.02);
      }

      // Raycast at PILLAR_Z_CENTER (-0.34) still hits recessed pillar_1 cleanly
      const ray = physics.raycastSolid(wx(434), wy(220), PILLAR_Z_CENTER, 1, 0, 0, 3.0, LAYER_TERRAIN_SOLID);
      expect(ray.hit).toBe(true);
      expect(ray.id).toBe('pillar_1');

      // (d) Full MangoPlayer 2.5D walk-past, vine climb (strictly proud of +0.12), top mantle -> PILLAR_TOP_Z (-0.18),
      //     and drop back to meadow -> FRONT_LANE_Z (+0.52)!
      player.resetToSpawn();
      player.wx = 442 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      for (let i = 0; i < 36; i++) {
        player.step(1 / 60, { right: true }, null);
      }
      expect(player.getCenterX()).toBeGreaterThan(522);
      expect(player._currentZ).toBeCloseTo(FRONT_LANE_Z, 2);

      // Grab Vine #0 (x=476) on Pillar #1, climb upward -> stays proud of +0.12 brick face -> mantles onto PILLAR_TOP_Z (-0.18)!
      player.wx = 476 + 8 - PLAYER_FRAME_W * 0.5;
      player.wy = 228 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 0;
      player.onGround = false;
      player.step(1 / 60, { up: true }, null);
      expect(player.onVine).toBe(true);

      let minClimbZ = Infinity;
      let mantled = false;
      for (let i = 0; i < 80; i++) {
        player.step(1 / 60, { up: true }, null);
        if (player.onVine) {
          minClimbZ = Math.min(minClimbZ, player._currentZ);
        } else if (player.lastVineMantled) {
          mantled = true;
          break;
        }
      }
      expect(minClimbZ).toBeGreaterThan(PILLAR_VISUAL_FRONT_Z);
      expect(mantled).toBe(true);

      // Settle on top of Pillar #1 -> squarely grounded at y=172, z -> PILLAR_TOP_Z (-0.18)!
      for (let i = 0; i < 45; i++) {
        player.step(1 / 60, {}, null);
      }
      expect(player.onGround).toBe(true);
      expect(Math.abs(player.getFeetY() - 172)).toBeLessThan(1.5);
      expect(player._activeLaneZ).toBeCloseTo(PILLAR_TOP_Z, 3);
      expect(player._currentZ).toBeCloseTo(PILLAR_TOP_Z, 1);

      // Walk left off Pillar #1 and drop back down to the meadow floor -> smoothly returns to FRONT_LANE_Z (+0.52)!
      for (let i = 0; i < 55; i++) {
        player.step(1 / 60, i < 16 ? { left: true } : {}, null);
      }
      expect(player.onGround).toBe(true);
      expect(Math.abs(player.getFeetY() - FLOOR_Y)).toBeLessThan(1.5);
      expect(player._activeLaneZ).toBeCloseTo(FRONT_LANE_Z, 3);
      expect(player._currentZ).toBeGreaterThan(0.45);

      // (e) Jumping directly from the meadow floor (FRONT_LANE_Z) up above Pillar #1 top (y=172) lands solidly on PILLAR_TOP_Z!
      player.wx = 492 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = -440; // spring-like upward launch clearing y=172 cleanly
      player.onGround = false;
      player.wasOnGround = false;
      let landedOnPillarFromJump = false;
      for (let i = 0; i < 90; i++) {
        player.step(1 / 60, {}, null);
        if (player.onGround && Math.abs(player.getFeetY() - 172) < 1.5) {
          landedOnPillarFromJump = true;
          break;
        }
      }
      expect(landedOnPillarFromJump).toBe(true);
      expect(player._activeLaneZ).toBeCloseTo(PILLAR_TOP_Z, 3);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('validateAndResolveWorldVolumes validates full 5-Act Sunpetal Meadow reachability, 5 gap-bound fish, 2 geyser flames, and Wonder collectibles', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      const result = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);

      expect(result.adjustments).toEqual([]);
      expect(result.overlaps).toEqual([]);
      expect(result.reachabilityIssues).toEqual([]);

      // Every fish & faster_fish must lie strictly inside a unique interior WaterVolume gap, alongside cyan & fire geyser gaps
      expect(result.level.blue_flames.length).toBe(1);
      expect(result.level.fire_flames.length).toBe(1);
      const allFish = [...result.level.fish, ...result.level.faster_fish];
      expect(allFish.length).toBe(5);
      const fishGapXs = new Set<number>();
      for (const f of allFish) {
        expect(physics.isInWaterGapPx(f.x, 0)).toBe(true);
        expect(physics.isInWaterGapPx(f.patrol_x0, 0)).toBe(true);
        expect(physics.isInWaterGapPx(f.patrol_x1, 0)).toBe(true);
        const w = physics.getWaterVolumes().find((wv) => f.x >= wv.x0Px && f.x <= wv.x1Px);
        expect(w).toBeDefined();
        if (w) fishGapXs.add(w.gapX);
      }
      expect(Array.from(fishGapXs).sort((a, b) => a - b)).toEqual([384, 640, 1744, 2304, 2672]);

      // Pillar vine/rope front Z clears recessed pillar face (+0.07)
      expect(physics.getClimbableFrontZ(476, 200)).toBeCloseTo(VINE_ROPE_FRONT_Z, 3);
      expect(physics.getClimbableFrontZ(476, 200)).toBeGreaterThan(PILLAR_VISUAL_FRONT_Z);
    } finally {
      physics.dispose();
    }
  });

  test('kinematic float boxes toggle & raycast cleanly, and dynamic bridge debris falls and collides with solid floor', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Register a kinematic float platform at FLOAT_Z (+0.12) over Gap 1 (x=384..416, center 400) and raycast upward at water Z (+0.28)
      physics.registerKinematicBox('float_0', wx(400), wy(200), 0.12, 0.65, 0.14, 0.54, LAYER_PLATFORM_SOLID);
      const upHit = physics.raycastSolid(wx(400), wy(248), 0.28, 0, 1, 0, 3.0);
      expect(upHit.hit).toBe(true);
      expect(upHit.id).toBe('float_0');
      expect(upHit.y).toBeLessThan(wy(200));

      // Disable collider -> ray passes cleanly past it
      physics.setColliderEnabled('float_0', false);
      const upMiss = physics.raycastSolid(wx(400), wy(248), 0.28, 0, 1, 0, 3.0);
      expect(upMiss.hit).toBe(false);

      // Spawn a ballistic bridge plank at PILLAR_TOP_Z (-0.24) above solid floor (x=320px, y=2.6m -> floor at y=1.0m)
      const debris = physics.spawnDynamicDebris(wx(320), 2.6, PILLAR_TOP_Z, 0.16, 0.06, 0.42, {
        vy: -0.5,
        angVelZ: 2.4,
        mass: 1.2,
        restitution: 0.25,
      });
      const pos = { x: 0, y: 0, z: 0 };
      const quat = { x: 0, y: 0, z: 0, w: 1 };
      for (let i = 0; i < 90; i++) {
        physics.step(1 / 60);
      }
      debris.readTransform(pos, quat);
      // Plank fell under gravity and came to rest ON TOP of the solid floor (y >= 0.98m, not tunneling into void!)
      expect(pos.y).toBeLessThan(2.0);
      expect(pos.y).toBeGreaterThan(0.95);
      expect(debris.isInWater()).toBe(false);
      debris.dispose();
    } finally {
      physics.dispose();
    }
  });

  test('ladder climb clamps strictly to FLOOR_Y with clean floor dismount and top clamp', async () => {
    const ladderLevel = {
      ...CREATORS_PLAYGROUND,
      ladders: [{ x: 724.0, y: 112.0, tile_count: 20 }],
    };
    const physics = await PhysicsWorld.create(ladderLevel);
    const scene = new THREE.Scene();
    const dustCalls: number[] = [];
    const player = new MangoPlayer(scene, {
      physics,
      particles: { emitDust: (...args: any[]) => dustCalls.push(args.length) },
    });
    try {
      expect(physics.getClimbableFrontZ(724, 160)).toBeCloseTo(LADDER_FRONT_Z, 3);
      player.configureLevel(ladderLevel);
      // Place Mango climbing near the bottom of the ladder (x=724, y=112, tile_count=20 -> raw bottom 286 > FLOOR_Y=252)
      player.onVine = true;
      player.climbSource = 1;
      player.vineIndex = 0;
      player.onGround = false;
      player.wx = 724 + 8 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 6 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;

      for (let i = 0; i < 15; i++) {
        player.step(1 / 60, { down: true }, null);
      }
      // Must NEVER sink below FLOOR_Y and must cleanly dismount onto solid ground
      expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.001);
      expect(player.onVine).toBe(false);
      expect(player.onGround).toBe(true);
      expect(dustCalls.length).toBeGreaterThan(0);

      // Climbing upward clamps cleanly at top >= Math.max(ladder.y, 16)
      player.onVine = true;
      player.climbSource = 1;
      player.vineIndex = 0;
      player.onGround = false;
      player.wy = 10;
      for (let i = 0; i < 10; i++) {
        player.step(1 / 60, { up: true }, null);
      }
      expect(player.getHitbox().y).toBeGreaterThanOrEqual(112);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('spider stomp is forgiving at ACTOR_Z and Z-lane gated so elevated Mango at PILLAR_TOP_Z is never phantom-hit', () => {
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene);
    player.configureLevel(CREATORS_PLAYGROUND);

    const makeMockCtx = () => {
      const stomps: number[] = [];
      const damages: string[] = [];
      const spiderNode = new THREE.Group();
      const shadow = new THREE.Group();
      const spider = {
        x: 600,
        vx: 50,
        alive: true,
        defeatTimer: 0,
        node: spiderNode,
        shadow,
        currPos3: new THREE.Vector3(wx(600 + SPIDER_ART_X + SPIDER_ART_W * 0.5), wy(FLOOR_Y), ACTOR_Z),
      };
      return {
        stomps,
        damages,
        spider,
        ctx: {
          _spiders: [spider],
          _jumpingSpiders: [],
          _birds: [],
          _fasterBirds: [],
          _fish: [],
          _fasterFish: [],
          _stompCombo: 0,
          _audioPan: () => 0,
          particles: { emitStompPop() {}, emitPopup() {} },
          audio: { playStomp() {} },
          callbacks: {
            onEnemyStomped: (combo: number) => stomps.push(combo),
            onPlayerDamaged: (_x: number, _y: number, tag: string) => damages.push(tag),
          },
        },
      };
    };

    try {
      // (a) Off-lane Mango at Z = -0.45 overlapping spider X/Y -> ZERO phantom hit!
      const m1 = makeMockCtx();
      player.onGround = true;
      player.vy = 0;
      player.hurtTimer = 0;
      player._currentZ = -0.45;
      player.wx = 600 + SPIDER_ART_X + SPIDER_ART_W * 0.5 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      const hitElevated = testEnemyCollisions(m1.ctx, player, player.getHitbox());
      expect(hitElevated).toBe(false);
      expect(m1.damages.length).toBe(0);
      expect(m1.stomps.length).toBe(0);

      // (b) Airborne descending Mango at ACTOR_Z (+0.44) landing on 3D-tall spider (SPIDER_ART_H=22) -> clean stomp!
      const m2 = makeMockCtx();
      player.onGround = false;
      player.vy = 10; // gentle descent above -15 threshold
      player.hurtTimer = 0;
      player._currentZ = ACTOR_Z;
      player.wx = 600 + SPIDER_ART_X + SPIDER_ART_W * 0.5 - PLAYER_FRAME_W * 0.5;
      const targetFeetY = FLOOR_Y - SPIDER_ART_H + 8;
      player.wy = targetFeetY - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      const hitStomp = testEnemyCollisions(m2.ctx, player, player.getHitbox());
      expect(hitStomp).toBe(true);
      expect(m2.stomps.length).toBe(1);
      expect(m2.damages.length).toBe(0);
      expect(m2.spider.alive).toBe(false);
    } finally {
      player.dispose();
    }
  });

  test('leaping fish stays submerged between jumps, breaches upward, deflects below float ceiling, and sinks cleanly', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Register kinematic Float Platform at x=172..236 (center 204), y=200px (wy(200)=2.083m), FLOAT_Z=+0.12
      physics.registerKinematicBox('fp_0', wx(204), wy(208), 0.12, 0.67, 0.17, 0.54, LAYER_PLATFORM_SOLID);
      const waterY = fishSwimY();
      const submergeY = FLOOR_Y + 34;
      const fishNode = new THREE.Group();
      fishNode.visible = false;
      const splashes: number[] = [];
      const fish = {
        initX: 208 - FISH_RENDER_W * 0.5,
        x: 208 - FISH_RENDER_W * 0.5,
        y: submergeY,
        waterY,
        submergeY,
        vx: 20,
        vy: 0,
        patrolX0: 202 - FISH_RENDER_W * 0.5,
        patrolX1: 214 + FISH_RENDER_W * 0.5,
        jumpTimer: 0.15,
        submerged: true,
        splashedOut: false,
        splashedIn: false,
        telegraphSent: false,
        apexFlipped: false,
        yaw: 0.32,
        prevPos3: new THREE.Vector3(),
        currPos3: new THREE.Vector3(),
        node: fishNode,
      };
      const ctx = {
        physics,
        _worldW: 1600,
        _randRange: (a: number) => a,
        _isNearCamera: () => true,
        _audioPan: () => 0,
        particles: {
          emitSplash: () => splashes.push(1),
          emitSparkle: () => {},
          emitWaterBubbles: () => {},
          emitWaterRipple: () => {},
        },
        audio: { playSplash() {}, playFishBreach() {} },
      };

      // While submerged, fish stays hidden
      updateFish(ctx, [fish], false, 1 / 60);
      expect(fish.submerged).toBe(true);
      expect(fish.node.visible).toBe(false);

      // Step through launch, ceiling deflection, dive, and re-submerge
      let deflected = false;
      let maxCenterY3Seen = -Infinity;
      let resank = false;
      for (let i = 0; i < 120; i++) {
        const prevVy = fish.vy;
        updateFish(ctx, [fish], false, 1 / 60);
        if (!fish.submerged) {
          const centerY3 = (GAME_H - (fish.y + 22.5)) / TILE_SIZE;
          maxCenterY3Seen = Math.max(maxCenterY3Seen, centerY3);
          if (prevVy < 0 && fish.vy > 0 && fish.apexFlipped) {
            deflected = true;
          }
        } else if (deflected) {
          resank = true;
          break;
        }
      }

      // Fish must deflect cleanly below the float platform slab top (wy(200) = 2.083m), splash, and sink back hidden
      expect(deflected).toBe(true);
      expect(maxCenterY3Seen).toBeLessThan(wy(200));
      expect(splashes.length).toBeGreaterThan(0);
      expect(resank).toBe(true);
      expect(fish.node.visible).toBe(false);
    } finally {
      physics.dispose();
    }
  });

  test('solid kinematic float boxes block upward head-bonks and side hits across both 2.5D lanes while supporting top walking & fish raycasts', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Register solid fp_0 at x=172..236 (center 204), top y=200px, h=16px, spanning z=[-0.80..+0.80]
      const fpTopPx = 200;
      physics.registerKinematicBox('fp_0', wx(204), wy(fpTopPx + 8), 0.0, 0.67, 0.17, 0.80, LAYER_PLATFORM_SOLID);

      const halfW = 0.19;
      const halfH = 0.28;

      // (a) Rising from cleanly beneath solid fp_0 bonks against its underside on BOTH FRONT_LANE_Z and PILLAR_TOP_Z!
      for (const laneZ of [FRONT_LANE_Z, PILLAR_TOP_Z]) {
        const riseRes = physics.movePlayer(wx(204), wy(fpTopPx + 48) + halfH, 0, 0.45, halfW, halfH, laneZ);
        expect(riseRes.hitCeiling).toBe(true);
        expect(riseRes.y3 + halfH).toBeLessThanOrEqual(wy(fpTopPx + 16) + 0.03);
      }

      // (b) Fish upward raycast (LAYER_PLATFORM_SOLID) hits fp_0 cleanly!
      const fishRay = physics.raycastSolid(wx(204), wy(248), WATER_ACTOR_Z, 0, 1, 0, 3.0, LAYER_PLATFORM_SOLID);
      expect(fishRay.hit).toBe(true);
      expect(fishRay.id).toBe('fp_0');

      // (c) Descending onto fp_0 top lands solidly AND walks freely across both lanes!
      for (const laneZ of [FRONT_LANE_Z, PILLAR_TOP_Z]) {
        const landRes = physics.movePlayer(wx(204), wy(fpTopPx - 2) + halfH, 0, -0.25, halfW, halfH, laneZ);
        expect(landRes.grounded).toBe(true);
        expect(landRes.y3 - halfH).toBeGreaterThanOrEqual(wy(fpTopPx) - 0.03);

        const walkRes = physics.movePlayer(landRes.x3, landRes.y3, 0.10, -0.01, halfW, halfH, laneZ);
        expect(walkRes.grounded).toBe(true);
        expect(walkRes.hitWallRight).toBe(false);
        expect(walkRes.x3).toBeGreaterThan(landRes.x3 + 0.08);
      }

      // Ensure syncFloatPassThrough helper remains callable without throwing
      syncFloatPassThrough({ physics, _floatPlatforms: [{ colliderId: 'fp_0', y: fpTopPx, active: true, falling: false }] }, fpTopPx - 2, 0);
    } finally {
      physics.dispose();
    }
  });

  test('rope climb faces into rope (+PI/2) and jumping off below pillar top rises cleanly without pillar-wall ceiling bonk', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const player = new MangoPlayer(scene, { physics });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);
      // Rope 0 is on Act 5 Viaduct Pier B (x=3748..3796, yTop=172) at x=3756, y=172
      player.onVine = true;
      player.climbSource = 2;
      player.vineIndex = 0;
      player.onGround = false;
      player.wx = 3756 + 8 - PLAYER_FRAME_W * 0.5;
      // Place feet at y=186 (14px below pillar top 172)
      player.wy = 186 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;

      for (let i = 0; i < 20; i++) {
        player.step(1 / 60, {}, null);
      }
      // Must rotate to face INTO the rope (+PI/2 hemisphere, NOT backwards at -PI/2!)
      expect(player._currentYaw).toBeGreaterThan(0.8);

      // Jump off the rope: must leap cleanly UP above pillar top (y < 172), never stuck/bonked inside Pillar 2!
      player.step(1 / 60, { jump: true }, null);
      expect(player.onVine).toBe(false);
      let minFeetY = player.getFeetY();
      for (let i = 0; i < 22; i++) {
        player.step(1 / 60, { jump: true }, null);
        minFeetY = Math.min(minFeetY, player.getFeetY());
      }
      expect(minFeetY).toBeLessThan(155);
    } finally {
      player.dispose();
      physics.dispose();
    }
  });

  test('jumping spider clears Gap 1 (192..224) completely on a single leap without looping at the edge', () => {
    const node = new THREE.Group();
    const shadow = new THREE.Group();
    const spider = {
      x: 150,
      y: 0,
      vx: 55,
      vy: 0,
      onGround: true,
      telegraphTimer: 0,
      leapCooldown: 0,
      patrolX0: 46,
      patrolX1: 310,
      phase: 0,
      yaw: Math.PI - 0.52,
      currentClip: 'walk',
      alive: true,
      defeatTimer: 0,
      prevPos3: new THREE.Vector3(),
      currPos3: new THREE.Vector3(),
      node,
      shadow,
    };
    const ctx = {
      _jumpingSpiders: [spider],
      _floorGaps: [0, 192, 560, 928, 1152],
      _bouncepads: [],
      _isNearCamera: () => false,
      _audioPan: () => 0,
      particles: { emitDust() {} },
      audio: { playSpiderHop() {} },
    };

    const centerOff = SPIDER_ART_X + SPIDER_ART_W * 0.5;
    let clearedFarEdge = false;
    for (let i = 0; i < 150; i++) {
      updateJumpingSpiders(ctx, 1 / 60);
      if (spider.onGround && spider.x + centerOff > 224 + 16) {
        clearedFarEdge = true;
        break;
      }
    }
    expect(clearedFarEdge).toBe(true);
    expect(spider.vx).toBeGreaterThan(0);
  });

  test('Wonder Flower activates Wonder Mode + WONDER_WAVE oscillation, Wonder Seed restores daylight, and Wonder Coins & Buds trigger cleanly', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const events: string[] = [];
    const entities = new SandboxEntities(scene, {
      physics,
      callbacks: {
        onWonderCoinCollected: (id: number, collected: number, total: number) =>
          events.push(`wcoin:${id}:${collected}/${total}`),
        onWonderBudTriggered: (reward: string) => events.push(`bud:${reward}`),
        onWonderFlowerCollected: () => events.push('flower:on'),
        onWonderSeedCollected: () => events.push('seed:off'),
      },
    });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(CREATORS_PLAYGROUND);
      player.configureLevel(CREATORS_PLAYGROUND);
      expect(entities.getTotalWonderCoins()).toBe(3);
      expect(entities.isWonderActive()).toBe(false);

      // 1. Collect all 3 Big Wonder Coins
      for (const wc of CREATORS_PLAYGROUND.wonder_coins || []) {
        player.wx = wc.x + 12 - PLAYER_FRAME_W * 0.5;
        player.wy = wc.y + 12 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
        entities.step(1 / 60, player, 3, 4000, wc.x / TILE_SIZE);
      }
      expect(entities.getCollectedWonderCoinsCount()).toBe(3);

      // 2. Trigger all 4 Pop-Up Wonder Buds (coins, bounce, sparkle, bounce)
      for (const bud of CREATORS_PLAYGROUND.wonder_buds || []) {
        player.wx = bud.x + 11 - PLAYER_FRAME_W * 0.5;
        player.wy = bud.y + 11 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
        player.vy = 0;
        entities.step(1 / 60, player, 3, 4000, bud.x / TILE_SIZE);
        if (bud.reward === 'bounce') {
          expect(player.vy).toBeLessThan(-350);
        }
      }

      // 3. Touch Wonder Flower -> Wonder Mode ON + WONDER_WAVE platforms surge strongly (> 12px amplitude)
      const wf = CREATORS_PLAYGROUND.wonder_flower!;
      player.wx = wf.x + 13 - PLAYER_FRAME_W * 0.5;
      player.wy = wf.y + 13 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
      entities.step(1 / 60, player, 3, 4000, wf.x / TILE_SIZE);
      expect(entities.isWonderActive()).toBe(true);

      const waveFp = entities.getFloatPlatforms().find((fp) => fp.mode === 'WONDER_WAVE');
      expect(waveFp).toBeDefined();
      let maxWaveDelta = 0;
      for (let i = 0; i < 60; i++) {
        updateFloatPlatforms(entities, 1 / 60, null);
        maxWaveDelta = Math.max(maxWaveDelta, Math.abs(waveFp.y - waveFp.initY));
      }
      expect(maxWaveDelta).toBeGreaterThan(15);

      // 4. Touch Wonder Seed -> restores daylight (Wonder Mode OFF) & records Wonder Seed!
      const ws = CREATORS_PLAYGROUND.wonder_seed!;
      player.wx = ws.x + 12 - PLAYER_FRAME_W * 0.5;
      player.wy = ws.y + 12 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
      entities.step(1 / 60, player, 3, 4000, ws.x / TILE_SIZE);
      expect(entities.isWonderActive()).toBe(false);
      expect(entities.hasWonderSeed()).toBe(true);

      expect(events).toEqual([
        'wcoin:1:1/3',
        'wcoin:2:2/3',
        'wcoin:3:3/3',
        'bud:coins',
        'bud:bounce',
        'bud:sparkle',
        'bud:bounce',
        'flower:on',
        'seed:off',
      ]);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('idle player stays rock-solid grounded for 600 ticks (10s) with active moving entities (zero floor sink regression)', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      const emptyInput = { left: false, right: false, up: false, down: false, run: false, jump: false };
      for (let i = 0; i < 600; i++) {
        player.step(1 / 60, emptyInput, entities, 4.35);
        physics.step(1 / 60);
        entities.step(1 / 60, player, 3, 460, 4.35);
        expect(player.onGround).toBe(true);
        expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.05);
        expect(player.getFeetY()).toBeGreaterThanOrEqual(FLOOR_Y - 1.0);
      }
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('zero-overlap 3D physics placement: grounded entities sit 1:1 on solid PhysicsWorld surfaces and coins/ladders clear spiders & platform overhangs', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      entities.buildLevel(validated.level);

      // 1. Every Whimsy Bud, Bouncepad, Checkpoint, Spider & Jumping Spider rests 1:1 on PhysicsWorld solid ground
      const floorY3 = wy(FLOOR_Y);
      for (const bud of (entities as any)._wonderBuds) {
        expect(bud.node.position.y).toBeCloseTo(floorY3, 2);
      }
      for (const bp of (entities as any)._bouncepads) {
        expect(bp.node.position.y).toBeCloseTo(floorY3, 2);
      }
      for (const cp of (entities as any)._checkpoints) {
        const hit = physics.raycastGroundY(cp.node.position.x, cp.node.position.y + 2.0, cp.node.position.z);
        expect(hit).not.toBeNull();
        expect(cp.node.position.y).toBeCloseTo(hit!, 2);
      }
      for (const s of (entities as any)._spiders) {
        const hit = physics.raycastGroundY(s.node.position.x, s.node.position.y + 2.0, ACTOR_Z);
        expect(hit).not.toBeNull();
        expect(s.node.position.y).toBeCloseTo(hit!, 2);
      }
      for (const js of (entities as any)._jumpingSpiders) {
        expect(js.node.position.y).toBeCloseTo(floorY3, 2);
      }

      // 2. Act 1 coins over Terrace #1 clear the patrolling spider's full 3D height (0.482m + coin radius 0.23m)
      const terrace1Spider = (entities as any)._spiders[0];
      const spiderTopY3 = terrace1Spider.node.position.y + 0.482;
      for (const c of (entities as any)._coins) {
        const cx = c.basePos.x;
        if (cx >= wx(144) - 0.1 && cx <= wx(288) + 0.1) {
          expect(c.basePos.y - 0.23).toBeGreaterThan(spiderTopY3);
        }
      }

      // 3. Every freestanding ladder clears all solid platform grass-cap overhangs (0.106m)
      const platforms = physics.getSolidPillarBoxesPx();
      for (const lad of validated.level.ladders || []) {
        const lx0 = wx(lad.x);
        const lx1 = wx(lad.x + 16);
        for (const p of platforms) {
          const px0 = wx(p.x) - 0.106;
          const px1 = wx(p.x + p.w) + 0.106;
          const overlapsX = lx1 > px0 && lx0 < px1;
          expect(overlapsX).toBe(false);
        }
      }

      // 4. Every Bouncepad & Whimsy Bud clears ALL solid platform overhangs (0.106m) & water gaps
      for (const bp of (entities as any)._bouncepads) {
        const bpX = bp.node.position.x;
        expect(physics.isInWaterGapPx(bpX * TILE_SIZE, -15)).toBe(false);
        for (const p of platforms) {
          const px0 = wx(p.x) - 0.106;
          const px1 = wx(p.x + p.w) + 0.106;
          expect(bpX + 0.312 <= px0 || bpX - 0.312 >= px1).toBe(true);
        }
      }
      for (const bud of (entities as any)._wonderBuds) {
        const budX = bud.node.position.x;
        expect(physics.isInWaterGapPx(budX * TILE_SIZE, -8)).toBe(false);
        for (const p of platforms) {
          // Foreground buds (Z=+0.52) have a 0.24m air gap in front of recessed pillars (maxZ=+0.12)
          if (p.surface !== 'terrace') continue;
          const px0 = wx(p.x) - 0.106;
          const px1 = wx(p.x + p.w) + 0.106;
          expect(budX + 0.16 <= px0 || budX - 0.16 >= px1).toBe(true);
        }
      }

      // 5. All coins clear ALL Big Whimsy Coins (coin r=0.23m + whimsy coin r=0.352m = 0.582m)
      for (const c of (entities as any)._coins) {
        for (const wc of (entities as any)._wonderCoins) {
          const dist = Math.hypot(c.basePos.x - wc.basePos.x, c.basePos.y - wc.basePos.y);
          expect(dist).toBeGreaterThanOrEqual(0.58);
        }
      }

      // 6. Act 2 low-route coin C11 floats cleanly above the Jumping Spider's standing height
      const js0 = (entities as any)._jumpingSpiders[0];
      const jsTopY3 = js0.node.position.y + 0.482;
      for (const c of (entities as any)._coins) {
        if (c.basePos.x >= wx(520) && c.basePos.x <= wx(604) && c.basePos.y < wy(180)) {
          expect(c.basePos.y - 0.23).toBeGreaterThan(jsTopY3);
        }
      }

      // 7. Floor & Platform prop exclusion zones protect every star, bud, bouncepad, bridge post, checkpoint & stepped seam
      const floorEx = computeFloorPropExclusions(validated.level);
      const isExcluded = (list: Array<{ x0: number; x1: number }>, x: number) =>
        list.some((ex) => x >= ex.x0 && x <= ex.x1);
      expect(isExcluded(floorEx, wx(54))).toBe(true); // Act 1 signpost
      expect(isExcluded(floorEx, wx(317))).toBe(true); // Act 1 Whimsy Bud
      expect(isExcluded(floorEx, wx(726))).toBe(true); // Act 2 Wood Bouncepad
      expect(isExcluded(floorEx, wx(2405))).toBe(true); // Act 4 Whimsy Flower
      expect(isExcluded(floorEx, wx(2459))).toBe(true); // Act 4 Whimsy Bud #3
      expect(isExcluded(floorEx, wx(2840))).toBe(true); // Act 4 Floor Health Star
      expect(isExcluded(floorEx, wx(3820))).toBe(true); // Act 5 Red Bouncepad

      // Platform exclusions: P1 bridge post, P3 Vista star, P4 checkpoint + P3/P4 seam, P12/P13 seams & Whimsy Seed, P15/P16 bridge posts, P18 seam
      expect(isExcluded(computePlatformPropExclusions(validated.level, 1), wx(516))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 3), wx(800))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 4), wx(848))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 4), wx(940))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 12), wx(3040))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 13), wx(3100))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 15), wx(3620))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 16), wx(3748))).toBe(true);
      expect(isExcluded(computePlatformPropExclusions(validated.level, 17), wx(3892))).toBe(true);
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });

  test('all patrolling spiders & WONDER_WAVE platforms maintain zero overlap over 300 ticks, and tactile entity animations respond cleanly', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      entities.setWonderActive(true);

      // 1. Step 300 ticks (5s) in active Whimsy Mode: verify zero spider-vs-bud & spider-vs-bouncepad overlap + WONDER_WAVE floor clearance
      const buds = (entities as any)._wonderBuds;
      const bouncepads = (entities as any)._bouncepads;
      const floorSpiders = [(entities as any)._spiders[1], (entities as any)._jumpingSpiders[0]];
      const wavePlats = entities.getFloatPlatforms().filter((fp) => fp.mode === 'WONDER_WAVE');
      let maxWaveY = 0;

      for (let i = 0; i < 300; i++) {
        entities.step(1 / 60, null, 3, 4000, 20);
        for (const sp of floorSpiders) {
          const spCx = sp.x + SPIDER_ART_X + SPIDER_ART_W * 0.5;
          for (const bud of buds) {
            const budCx = bud.x + 11;
            expect(Math.abs(spCx - budCx)).toBeGreaterThanOrEqual(20);
          }
          for (const bp of bouncepads) {
            const bpCx = bp.x + 24;
            expect(Math.abs(spCx - bpCx)).toBeGreaterThanOrEqual(30);
          }
        }
        for (const fp of wavePlats) {
          maxWaveY = Math.max(maxWaveY, fp.y);
          // Slab bottom (fp.y + 16) must stay cleanly clear above FLOOR_Y (252)
          expect(fp.y + 16).toBeLessThanOrEqual(FLOOR_Y - 20);
        }
      }
      expect(maxWaveY).toBeGreaterThan(170);

      // 2. Bouncepad spring-coil squash -> rebound stretch -> clean rest settle
      entities.triggerBouncepad(0);
      const bp0 = (entities as any)._bouncepads[0];
      let minScaleY = Infinity;
      let maxScaleY = -Infinity;
      for (let i = 0; i < 40; i++) {
        updateBouncepads(entities, 1 / 60, null);
        minScaleY = Math.min(minScaleY, bp0.node.scale.y);
        maxScaleY = Math.max(maxScaleY, bp0.node.scale.y);
      }
      expect(minScaleY).toBeLessThan(0.85);
      expect(maxScaleY).toBeGreaterThan(1.10);
      expect(bp0.node.scale.y).toBeCloseTo(1.0, 2);

      // 3. Suspension bridge plank wave propagates cleanly to neighboring planks when Mango runs across
      const mockRunner = {
        landedBridgeIdx: 0,
        wasOnGround: true,
        vx: 190,
        getCenterX: () => 516 + 40,
      };
      updateBridges(entities, 1 / 60, mockRunner);
      updateBridges(entities, 1 / 60, mockRunner);
      const b0 = entities.getBridges()[0];
      expect(b0.bricks[2].dipY).toBeLessThan(0);
      expect(Math.abs(b0.bricks[1].dipY) + Math.abs(b0.bricks[3].dipY)).toBeGreaterThan(0.001);

      // 4. Wave 2 instancing & Whimsy Flower bloom / Checkpoint unfurl verification
      expect((entities as any)._coinInstancedMeshes.length).toBeGreaterThan(0);
      expect((entities as any)._coinInstancedMeshes[0].mesh.count).toBe(44);
      expect(b0.plankInsts.length).toBeGreaterThan(0);
      expect(b0.plankInsts[0].mesh.count).toBe(b0.brickCount);
      const wf = (entities as any)._wonderFlower;
      if (wf.light) {
        expect(wf.light.intensity).toBeLessThanOrEqual(0.85);
      }

      const cp0 = entities.getCheckpoints()[0];
      expect(cp0.activated).toBe(false);
      cp0.activated = true;
      cp0.raiseTimer = 0.01;
      let peakCpScaleY = 1.0;
      for (let i = 0; i < 45; i++) {
        entities.step(1 / 60, null, 3, 4000, 19.5);
        peakCpScaleY = Math.max(peakCpScaleY, cp0.node.scale.y);
      }
      expect(peakCpScaleY).toBeGreaterThan(1.12);
      expect(cp0.node.scale.y).toBeCloseTo(1.0, 2);

      // Clean resetFull() & dispose() without throwing or leaking entities
      entities.resetFull();
      expect(entities.getTotalCoins()).toBe(44);
      expect((entities as any)._coinInstancedMeshes.length).toBeGreaterThan(0);
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });

  test('Act 5 lower meadow walks cleanly in front of recessed Viaduct Pier B to open-sky Red Bouncepad (zero bridge head-bonk) and Whimsy Bud wiggle stays phase-smooth', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      // (a) No bouncepad sits underneath solid Bridge #3 (x = 3620..3748)!
      const underBridgePad = entities.getBouncepads().find((bp: any) => bp.x + 24 >= 3620 && bp.x + 24 <= 3748);
      expect(underBridgePad).toBeUndefined();

      // Walk from Act 5 lower meadow (x = 3720) straight past recessed Pillar #16 (3748..3796) onto open-sky Red Bouncepad (x = 3796)!
      player.wx = 3720 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;
      player.vx = 0;
      player.vy = 0;
      player.onGround = true;

      let minFeetY = player.getFeetY();
      let bounced = false;
      for (let i = 0; i < 95; i++) {
        const input = !bounced ? { right: true } : {};
        player.step(1 / 60, input, entities, wx(3810));
        physics.step(1 / 60);
        entities.step(1 / 60, player, 3, 4000, wx(3810));
        if (player.vy < -500) bounced = true;
        minFeetY = Math.min(minFeetY, player.getFeetY());
      }
      expect(bounced).toBe(true);
      expect(player.getCenterX()).toBeGreaterThan(3796);
      // Red Bouncepad in open sky launches cleanly ABOVE Finale Stairs (y = 172) with generous headroom!
      expect(minFeetY).toBeLessThan(120);

      // (b) Whimsy Bud nearby-jump stability: phase-continuous while un-popped, completely calm once bloomed
      const bud0 = (entities as any)._wonderBuds[0];
      expect(bud0.bloomed).toBe(false);
      let prevRotZ = bud0.node.rotation.z;
      let prevScaleX = bud0.node.scale.x;
      let maxRotJump = 0;
      let maxScaleJump = 0;

      // Simulate Mango jumping up and down rapidly right beside bud0
      for (let i = 0; i < 90; i++) {
        const jumpHeightPx = Math.abs(Math.sin(i * 0.22)) * 120;
        const mockJumper = {
          getCenterX: () => bud0.x + 11 + Math.sin(i * 0.14) * 32,
          getFeetY: () => FLOOR_Y - jumpHeightPx,
        };
        (entities as any)._time += 1 / 60;
        updateWonderEntities(entities, 1 / 60, mockJumper);
        if (i > 0) {
          maxRotJump = Math.max(maxRotJump, Math.abs(bud0.node.rotation.z - prevRotZ));
          maxScaleJump = Math.max(maxScaleJump, Math.abs(bud0.node.scale.x - prevScaleX));
        }
        prevRotZ = bud0.node.rotation.z;
        prevScaleX = bud0.node.scale.x;
      }
      // Smooth continuous wiggle (zero phase-snap spikes!)
      expect(maxRotJump).toBeLessThan(0.025);
      expect(maxScaleJump).toBeLessThan(0.02);

      // Once bloomed & settled, subsequent jumps nearby must NEVER re-wiggle or tilt the bud
      bud0.bloomed = true;
      bud0.bloomProgress = 1;
      for (let i = 0; i < 30; i++) {
        const mockJumper = {
          getCenterX: () => bud0.x + 11,
          getFeetY: () => FLOOR_Y - (i % 2 === 0 ? 0 : 90),
        };
        (entities as any)._time += 1 / 60;
        updateWonderEntities(entities, 1 / 60, mockJumper);
        expect(bud0.node.rotation.z).toBe(0);
        expect(bud0.node.scale.x).toBeGreaterThanOrEqual(0.97);
        expect(bud0.node.scale.x).toBeLessThanOrEqual(1.03);
      }
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('full 4-Act 3D AABB overlap & pit-escape invariant sweep + CRUMBLE shimmer respawn & WONDER_WAVE crest glow', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      expect(validated.overlaps).toEqual([]);
      expect(validated.reachabilityIssues).toEqual([]);
      // Confirm validator catches a synthetic front-lane soft-lock pit between two tall terraces AND a bouncepad under a solid bridge
      const brokenPitLevel = {
        ...CREATORS_PLAYGROUND,
        platforms: [
          ...CREATORS_PLAYGROUND.platforms,
          { x: 1620, tile_height: 2, tile_width: 1, surface: 'terrace' as const },
        ],
        ropes: [],
        vines: CREATORS_PLAYGROUND.vines.filter((v) => v.x < 1500),
        bouncepads_high: [],
      };
      const brokenPitPhys = await PhysicsWorld.create(brokenPitLevel);
      try {
        const brokenCheck = validateAndResolveWorldVolumes(brokenPitLevel, brokenPitPhys);
        expect(brokenCheck.reachabilityIssues.some((msg) => msg.includes('enclosed pit'))).toBe(true);
      } finally {
        brokenPitPhys.dispose();
      }
      const underBridgeLevel = {
        ...CREATORS_PLAYGROUND,
        bouncepads_medium: [...CREATORS_PLAYGROUND.bouncepads_medium, { x: 3698.0, launch_vy: -510.0, pad_type: 'WOOD' as const }],
      };
      const underBridgeCheck = validateAndResolveWorldVolumes(underBridgeLevel, physics);
      expect(underBridgeCheck.overlaps.some((msg) => msg.includes('solid bridge'))).toBe(true);

      entities.buildLevel(validated.level);

      // Build explicit 3D AABBs (x0, x1, y0, y1, z0, z1 in meters) for ALL solid platforms (incl. ±0.106m grass-cap overhang)
      const solidPlatforms = physics.getSolidPillarBoxesPx().map((p) => ({
        label: `platform[${p.x}..${p.x + p.w}]`,
        surface: p.surface,
        x0: wx(p.x) - 0.106,
        x1: wx(p.x + p.w) + 0.106,
        y0: wy(p.y + p.h),
        y1: wy(p.y),
        z0: p.surface === 'terrace' ? -0.74 : -0.80,
        z1: p.maxZ,
      }));

      // Build 3D AABBs for ALL foreground grounded & hovering gameplay entities
      type EntityBox = { label: string; kind: string; x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
      const boxes: EntityBox[] = [];
      for (const [i, bp] of ((entities as any)._bouncepads as any[]).entries()) {
        const p = bp.node.position;
        boxes.push({ label: `bouncepad[${i}]`, kind: 'ground', x0: p.x - 0.31, x1: p.x + 0.31, y0: p.y, y1: p.y + 0.31, z0: p.z - 0.28, z1: p.z + 0.28 });
      }
      for (const [i, bud] of ((entities as any)._wonderBuds as any[]).entries()) {
        const p = bud.node.position;
        boxes.push({ label: `bud[${i}]`, kind: 'ground', x0: p.x - 0.16, x1: p.x + 0.16, y0: p.y, y1: p.y + 0.52, z0: p.z - 0.16, z1: p.z + 0.16 });
      }
      for (const [i, cp] of ((entities as any)._checkpoints as any[]).entries()) {
        const p = cp.node.position;
        boxes.push({ label: `checkpoint[${i}]`, kind: 'ground', x0: p.x - 0.18, x1: p.x + 0.18, y0: p.y, y1: p.y + 0.92, z0: p.z - 0.18, z1: p.z + 0.18 });
      }
      for (const [i, c] of ((entities as any)._coins as any[]).entries()) {
        const p = c.basePos;
        boxes.push({ label: `coin[${i}]`, kind: 'collectible', x0: p.x - 0.21, x1: p.x + 0.21, y0: p.y - 0.21, y1: p.y + 0.21, z0: p.z - 0.12, z1: p.z + 0.12 });
      }
      for (const [i, wc] of ((entities as any)._wonderCoins as any[]).entries()) {
        const p = wc.basePos;
        boxes.push({ label: `wcoin[${i}]`, kind: 'collectible', x0: p.x - 0.33, x1: p.x + 0.33, y0: p.y - 0.33, y1: p.y + 0.33, z0: p.z - 0.16, z1: p.z + 0.16 });
      }
      for (const [i, st] of ((entities as any)._healthStars as any[]).entries()) {
        const p = st.basePos;
        boxes.push({ label: `star[${i}]`, kind: 'collectible', x0: p.x - 0.22, x1: p.x + 0.22, y0: p.y - 0.22, y1: p.y + 0.22, z0: p.z - 0.14, z1: p.z + 0.14 });
      }

      const aabbOverlap = (a: { x0: number; x1: number; y0: number; y1: number }, b: { x0: number; x1: number; y0: number; y1: number }) =>
        a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

      // 1. ZERO entity-vs-entity 3D AABB overlaps across the entire 4-Act course
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(aabbOverlap(boxes[i], boxes[j])).toBe(false);
        }
      }

      // 2. ZERO ground/collectible entities clipping inside any solid platform in 3D (including ±0.106m overhangs!)
      for (const b of boxes) {
        for (const p of solidPlatforms) {
          // Ground checkpoints sitting ON TOP of a platform have b.y0 === p.y1 (touching, not penetrating!)
          const zOverlap = b.z0 < p.z1 && b.z1 > p.z0;
          const clipped = zOverlap && b.x0 < p.x1 && b.x1 > p.x0 && b.y0 < p.y1 - 0.02 && b.y1 > p.y0;
          expect(clipped).toBe(false);
        }
      }

      // 3. CRUMBLE float platform: anticipation shake -> drop -> automatic shimmer respawn
      const crumbleIdx = entities.getFloatPlatforms().findIndex((fp: any) => fp.mode === 'CRUMBLE');
      expect(crumbleIdx).toBeGreaterThanOrEqual(0);
      const crumbleFp = entities.getFloatPlatforms()[crumbleIdx];
      const mockRider = { landedFpIdx: crumbleIdx, carryBy() {} };
      let maxShakeRot = 0;
      for (let i = 0; i < 45; i++) {
        (entities as any)._time += 1 / 60;
        updateFloatPlatforms(entities, 1 / 60, mockRider);
        if (!crumbleFp.falling) {
          maxShakeRot = Math.max(maxShakeRot, Math.abs(crumbleFp.node.rotation.z));
        }
      }
      expect(maxShakeRot).toBeGreaterThan(0.01);
      expect(crumbleFp.falling).toBe(true);

      // Step through debris fall + 3.8s respawn delay + shimmer scale-in back to active solid state
      for (let i = 0; i < 360; i++) {
        (entities as any)._time += 1 / 60;
        physics.step(1 / 60);
        updateFloatPlatforms(entities, 1 / 60, null);
      }
      expect(crumbleFp.active).toBe(true);
      expect(crumbleFp.falling).toBe(false);
      expect(crumbleFp.node.visible).toBe(true);
      expect(crumbleFp.node.scale.x).toBeCloseTo(1.0, 1);

      // 4. WONDER_WAVE crystal rune glow peaks at wave crest (highest point / min screen Y)
      entities.setWonderActive(true);
      const waveFp = entities.getFloatPlatforms().find((fp: any) => fp.mode === 'WONDER_WAVE');
      expect(waveFp).toBeDefined();
      const testMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x000000, emissiveIntensity: 0 });
      waveFp.wonderMats = [{ mat: testMat, isRune: true, baseEmissive: new THREE.Color(0), baseIntensity: 0, effBaseIntensity: 0 }];
      waveFp.wonderGlow = 1.0;
      // Crest: sin(wavePhase) = -1 -> highest Y
      waveFp.wavePhase = -Math.PI * 0.5;
      updateFloatPlatforms(entities, 0.001, null);
      const crestIntensity = testMat.emissiveIntensity;
      // Trough: sin(wavePhase) = +1 -> lowest Y
      waveFp.wavePhase = Math.PI * 0.5;
      updateFloatPlatforms(entities, 0.001, null);
      const troughIntensity = testMat.emissiveIntensity;
      expect(crestIntensity).toBeGreaterThan(troughIntensity + 0.8);
      testMat.dispose();
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });

  test('repeated buildLevel/resetFull rebuilds leak zero Three.js nodes/mixers or PhysicsWorld colliders, and tactile enemy/collectible bursts fire cleanly', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const shockwaves: number[] = [];
    const sparkles: number[] = [];
    const glints: number[] = [];
    const entities = new SandboxEntities(scene, {
      physics,
      particles: {
        emitShockwave: (_x: number, _y: number, _z: number, col: number) => shockwaves.push(col),
        emitSparkle: (_x: number, _y: number, _z: number, count: number) => sparkles.push(count),
        emitGlint: (_x: number, _y: number, _z: number, col: number) => glints.push(col),
        emitSplash() {},
        emitWaterRipple() {},
        emitWaterBubbles() {},
        emitDust() {},
        emitWoodDust() {},
        emitWonderPetalBurst() {},
        emitStarBurstGlints() {},
        emitCelebrationBurst() {},
        emitPopup() {},
      },
    });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      const baseChildren = entities.group.children.length;
      const baseMixers = entities._mixers.length;
      const baseKinematics = (physics as any)._kinematics.size;
      const baseColliderIds = (physics as any)._colliderIds.size;
      expect(baseChildren).toBeGreaterThan(10);
      expect(baseKinematics).toBeGreaterThan(10);

      // Simulate 10 full Restart (R) rebuild cycles including active debris!
      for (let cycle = 0; cycle < 10; cycle++) {
        entities.shatterBridgeAt(0, validated.level.bridges![0].x + 24);
        entities.step(1 / 60, null, 3, 2000, 12);
        entities.resetFull();
        expect(entities.group.children.length).toBe(baseChildren);
        expect(entities._mixers.length).toBe(baseMixers);
        expect((physics as any)._kinematics.size).toBe(baseKinematics);
        expect((physics as any)._colliderIds.size).toBe(baseColliderIds);
        expect((physics as any)._debris.size).toBe(0);
      }

      // Whimsy Coin 1/3 -> 2/3 -> 3/3 fires escalating shockwave rings (including double ring on 3/3)
      player.configureLevel(validated.level);
      shockwaves.length = 0;
      for (const wc of validated.level.wonder_coins || []) {
        player.wx = wc.x + 12 - PLAYER_FRAME_W * 0.5;
        player.wy = wc.y + 12 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
        entities.step(1 / 60, player, 3, 2000, wc.x / TILE_SIZE);
      }
      expect(shockwaves.length).toBe(4); // 1 + 1 + 2 celebratory double ring on 3/3!

      // Jumping Spider hop-anticipation crouch squash & forward lean right before leap
      const js0 = (entities as any)._jumpingSpiders[0];
      js0.telegraphTimer = 0.09;
      js0.onGround = true;
      updateJumpingSpiders(entities, 1 / 60);
      expect(js0.node.scale.y).toBeLessThan(0.82);
      expect(js0.node.rotation.x).toBeGreaterThan(0.08);

      // Leaping Fish emits sunlit surface sparkles & glints on breach AND re-entry
      sparkles.length = 0;
      glints.length = 0;
      const f0 = (entities as any)._fish[0];
      f0.jumpTimer = 0.01;
      (entities as any)._camFocusX = f0.initX / TILE_SIZE;
      for (let i = 0; i < 120; i++) {
        updateFish(entities, [f0], false, 1 / 60);
      }
      expect(sparkles.length).toBeGreaterThanOrEqual(2);
      expect(glints.length).toBeGreaterThanOrEqual(2);

      // Final dispose leaves zero children, zero mixers, and zero active debris
      entities.dispose();
      expect(entities.group.children.length).toBe(0);
      expect(entities._mixers.length).toBe(0);
      expect((physics as any)._debris.size).toBe(0);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Track A world-eng P0 fixes: float PBR stone binding, Health Star eye preservation, jumping spider hops, Whimsy bud reset/tinting & no duplicate audio', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const audioLog: string[] = [];
    const entities = new SandboxEntities(scene, {
      physics,
      audio: {
        playStar: () => audioLog.push('star'),
        playCheckpoint: () => audioLog.push('checkpoint'),
        playCoin: () => audioLog.push('coin'),
        playBounce: () => audioLog.push('bounce'),
        playSpiderHop: () => audioLog.push('hop'),
      },
    });
    const player = new MangoPlayer(scene, { physics });
    try {
      // Seed mock GLB prototypes matching exact Blender material names
      const floatGeo = new THREE.BoxGeometry(1, 0.36, 1);
      const floatStoneMat = new THREE.MeshStandardMaterial({ name: 'FloatWonderStone', color: 0xf4ece0 });
      const floatRuneMat = new THREE.MeshStandardMaterial({
        name: 'FloatCrystalRune',
        color: 0x32f0e8,
        emissive: 0x20ecfa,
        emissiveIntensity: 1.0,
      });
      const floatScene = new THREE.Group();
      floatScene.add(new THREE.Mesh(floatGeo, floatStoneMat), new THREE.Mesh(floatGeo, floatRuneMat));
      entities._assets.float_platform = { scene: floatScene, animations: [] };
      const dummyTex = new THREE.DataTexture(new Uint8Array([200, 180, 160, 255]), 1, 1);
      const dummyNormal = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
      entities._heroPropsAtlas = {
        albedo: dummyTex,
        normal: dummyNormal,
      };

      const starGeo = new THREE.BoxGeometry(0.4, 0.4, 0.1);
      const starBaseMat = new THREE.MeshStandardMaterial({ name: 'StarCandyBase', color: 0xfff8e4 });
      const eyeWhiteMat = new THREE.MeshStandardMaterial({ name: 'EyeWhite', color: 0xffffff });
      const eyePupilMat = new THREE.MeshStandardMaterial({ name: 'EyePupil', color: 0x0b0b11 });
      const eyeCatchMat = new THREE.MeshStandardMaterial({ name: 'EyeCatch', color: 0xffffff });
      const starScene = new THREE.Group();
      starScene.add(
        new THREE.Mesh(starGeo, starBaseMat),
        new THREE.Mesh(starGeo, eyeWhiteMat),
        new THREE.Mesh(starGeo, eyePupilMat),
        new THREE.Mesh(starGeo, eyeCatchMat)
      );
      entities._assets.star = { scene: starScene, animations: [] };

      const budGeo = new THREE.SphereGeometry(0.12, 8, 6);
      const budPetalMat = new THREE.MeshStandardMaterial({ name: 'WonderBudPetal', color: 0xf24486 });
      const budStemMat = new THREE.MeshStandardMaterial({ name: 'WonderBudStem', color: 0x6ad44a });
      const budScene = new THREE.Group();
      budScene.add(new THREE.Mesh(budGeo, budPetalMat), new THREE.Mesh(budGeo, budStemMat));
      entities._assets.wonder_bud = { scene: budScene, animations: [] };

      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      // 1. All 10 float platforms bind shared NB3 hero_props_atlas albedo & normalMap onto FloatWonderStone
      expect(entities.getFloatPlatforms().length).toBe(10);
      for (const fp of entities.getFloatPlatforms()) {
        let foundStone = false;
        fp.node.traverse((obj: any) => {
          if (obj.isMesh && obj.material?.name === 'FloatWonderStone') {
            foundStone = true;
            expect(obj.material.map).toBe(dummyTex);
            expect(obj.material.normalMap).toBe(dummyNormal);
            expect(obj.material.color.getHex()).toBe(0xffffff);
            expect(obj.material.vertexColors).toBe(false);
          }
        });
        expect(foundStone).toBe(true);
      }

      // 2. Health Stars tint StarCandyBase yellow while preserving glossy EyeWhite/EyePupil/EyeCatch!
      for (const st of (entities as any)._healthStars) {
        st.node.traverse((obj: any) => {
          if (!obj.isMesh || !obj.material) return;
          if (obj.material.name === 'StarCandyBase') expect(obj.material.color.getHex()).toBe(0xffd23f);
          if (obj.material.name === 'EyeWhite') expect(obj.material.color.getHex()).toBe(0xffffff);
          if (obj.material.name === 'EyePupil') expect(obj.material.color.getHex()).toBe(0x0b0b11);
          if (obj.material.name === 'EyeCatch') expect(obj.material.color.getHex()).toBe(0xffffff);
        });
      }

      // 3. Whimsy Buds have 3 distinct reward petal colors AND reset cleanly on resetToCheckpoint()
      const petalHexes = new Set<number>();
      for (const bud of (entities as any)._wonderBuds) {
        bud.node.traverse((obj: any) => {
          if (obj.isMesh && obj.material?.name === 'WonderBudPetal') {
            petalHexes.add(obj.material.color.getHex());
          }
        });
        bud.bloomed = true;
        bud.bloomProgress = 1;
      }
      expect(petalHexes.size).toBe(3);
      entities.resetToCheckpoint();
      for (const bud of (entities as any)._wonderBuds) {
        expect(bud.bloomed).toBe(false);
        expect(bud.bloomProgress).toBe(0);
      }

      // 4. Collecting Whimsy Coin, Whimsy Flower, and Whimsy Seed must NOT fire duplicate playStar/playCheckpoint inside wonder.ts
      audioLog.length = 0;
      const wc0 = validated.level.wonder_coins![0];
      player.wx = wc0.x + 12 - PLAYER_FRAME_W * 0.5;
      player.wy = wc0.y + 12 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
      entities.step(1 / 60, player, 3, 4000, wc0.x / TILE_SIZE);
      const wf = validated.level.wonder_flower!;
      player.wx = wf.x + 13 - PLAYER_FRAME_W * 0.5;
      player.wy = wf.y + 13 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
      entities.step(1 / 60, player, 3, 4000, wf.x / TILE_SIZE);
      const ws = validated.level.wonder_seed!;
      player.wx = ws.x + 12 - PLAYER_FRAME_W * 0.5;
      player.wy = ws.y + 12 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK) * 0.5;
      entities.step(1 / 60, player, 3, 4000, ws.x / TILE_SIZE);
      expect(audioLog.filter((e) => e === 'star' || e === 'checkpoint')).toEqual([]);

      // 5. Act 2 jumping spider actively telegraphs & leaps airborne within 180 ticks while staying clear of Pillar #1 & Bud #2!
      const js0 = (entities as any)._jumpingSpiders[0];
      let sawTelegraph = false;
      let minAirY = 0;
      for (let i = 0; i < 180; i++) {
        updateJumpingSpiders(entities, 1 / 60, null);
        if (js0.telegraphTimer > 0) sawTelegraph = true;
        if (!js0.onGround) minAirY = Math.min(minAirY, js0.y);
      }
      expect(sawTelegraph).toBe(true);
      expect(minAirY).toBeLessThan(-20);

      dummyTex.dispose();
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Track B world-eng GPU optimization: procedural collectibles skip AnimationMixers and idle bouncepad mixers sleep until triggered', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      const dummyClip = new THREE.AnimationClip('Float', 1.0, [
        new THREE.NumberKeyframeTrack('.scale[0]', [0, 1], [1, 1.05]),
      ]);
      const bounceClip = new THREE.AnimationClip('Bounce', 0.5, [
        new THREE.NumberKeyframeTrack('.scale[1]', [0, 0.5], [1, 1.2]),
      ]);
      const walkClip = new THREE.AnimationClip('Walk', 1.0, [
        new THREE.NumberKeyframeTrack('.position[1]', [0, 1], [0, 0.1]),
      ]);
      const makeProto = (clips: THREE.AnimationClip[]) => ({
        scene: new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial())),
        animations: clips,
      });

      // Seed collectibles + bouncepad + 1 skinned enemy with real AnimationClips
      for (const k of ['star', 'last_star', 'wonder_coin', 'wonder_bud', 'wonder_flower', 'wonder_seed']) {
        entities._assets[k] = makeProto([dummyClip]);
      }
      entities._assets.bouncepad = makeProto([bounceClip]);
      entities._assets.spider = makeProto([walkClip]);
      entities._assets.checkpoint_flag = makeProto([walkClip]);

      entities.buildLevel(CREATORS_PLAYGROUND);
      // Only 3 spiders + 3 checkpoints register active mixers (0 for collectibles, 0 for idle bouncepads!)
      expect(entities._mixers.length).toBe(6);

      // Bouncepad mixer sleeps when idle, steps ONLY when triggered!
      const bp0 = (entities as any)._bouncepads[0];
      expect(bp0.mixer).toBeDefined();
      const tBefore = bp0.mixer.time;
      updateBouncepads(entities, 1 / 60, null);
      expect(bp0.mixer.time).toBe(tBefore);

      entities.triggerBouncepad(0);
      updateBouncepads(entities, 1 / 60, null);
      expect(bp0.mixer.time).toBeGreaterThan(tBefore);
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });

  test('Track C world-eng: Whimsy Mode stompable faster_fish fountains & zero confusing yellow floor secret_stash rings in Sunpetal Meadow', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    expect(validated.overlaps).toEqual([]);
    const scene = new THREE.Scene();
    const stomps: Array<{ combo: number; points: number }> = [];
    const entities = new SandboxEntities(scene, {
      physics,
      particles: {
        emitShockwave() {},
        emitSparkle() {},
        emitStarBurstGlints() {},
        emitCelebrationBurst() {},
        emitGlint() {},
        emitSplash() {},
        emitWaterRipple() {},
        emitWaterBubbles() {},
        emitDust() {},
        emitWoodDust() {},
        emitWonderPetalBurst() {},
        emitPopup() {},
      },
      callbacks: {
        onEnemyStomped: (combo: number, points: number) => stomps.push({ combo, points }),
      },
    });
    const player = new MangoPlayer(scene, { physics });
    try {
      entities.buildLevel(validated.level);
      player.configureLevel(validated.level);

      // 1. Confusing flat yellow floor rings (`secret_stashes`) are cleanly removed from Sunpetal Meadow!
      expect(validated.level.secret_stashes).toEqual([]);
      expect(entities.getSecretStashes().length).toBe(0);

      // 2. Whimsy Mode makes breaching Act 3 faster_fish stompable with golden-cyan halo & skyward +250 bounce!
      entities.setWonderActive(true);
      const ff0 = (entities as any)._fasterFish[0];
      ff0.submerged = false;
      ff0.y = 148;
      ff0.vy = -80;
      ff0.node.visible = true;
      updateFish(entities, [ff0], true, 1 / 60);
      expect(ff0.whimsyHalo.visible).toBe(true);

      player.wx = ff0.x + FISH_RENDER_W * 0.5 - PLAYER_FRAME_W * 0.5;
      player.wy = ff0.y + 4 - (PLAYER_FRAME_H - PLAYER_FLOOR_SINK);
      player.onGround = false;
      player.vy = 110;
      (player as any)._currentZ = WATER_ACTOR_Z;
      const hit = testEnemyCollisions(entities, player, player.getHitbox());
      expect(hit).toBe(true);
      expect(stomps.length).toBe(1);
      expect(stomps[0].points).toBe(250);
      expect(player.vy).toBeLessThanOrEqual(-350);
      expect(ff0.vy).toBeGreaterThan(100);
    } finally {
      entities.dispose();
      player.dispose();
      physics.dispose();
    }
  });

  test('Art Pass 5 entity FX: WhimsyLightRibbons visibility toggle, GoalStarSunburst billboard, Fresnel Whimsy Seed, cyan-gold runes & 10-cycle zero-leak rebuild', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const validated = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics });
    try {
      // Seed mock wonder_seed & float_platform prototypes matching GLB material names
      const seedScene = new THREE.Group();
      seedScene.add(
        new THREE.Mesh(
          new THREE.OctahedronGeometry(0.24, 1),
          new THREE.MeshPhysicalMaterial({ name: 'WonderSeedCrystal', color: 0x4effc8 })
        ),
        new THREE.Mesh(
          new THREE.SphereGeometry(0.10, 8, 6),
          new THREE.MeshStandardMaterial({ name: 'WonderSeedHeart', color: 0xffd84a, emissive: 0xffc830 })
        ),
        new THREE.Mesh(
          new THREE.TorusGeometry(0.18, 0.02, 6, 12),
          new THREE.MeshStandardMaterial({ name: 'WonderSeedGold', color: 0xffd23f })
        )
      );
      entities._assets.wonder_seed = { scene: seedScene, animations: [] };

      const floatGeo = new THREE.BoxGeometry(1, 0.36, 1);
      const floatScene = new THREE.Group();
      floatScene.add(
        new THREE.Mesh(floatGeo, new THREE.MeshStandardMaterial({ name: 'FloatWonderStone', color: 0xf4ece0 })),
        new THREE.Mesh(floatGeo, new THREE.MeshStandardMaterial({ name: 'FloatGoldTrim', color: 0xe6b84c })),
        new THREE.Mesh(
          floatGeo,
          new THREE.MeshStandardMaterial({
            name: 'FloatCrystalRune',
            color: 0x32f0e8,
            emissive: 0x20ecfa,
            emissiveIntensity: 0.9,
          })
        )
      );
      entities._assets.float_platform = { scene: floatScene, animations: [] };

      entities.buildLevel(validated.level);

      // 1. WhimsyLightRibbons: hidden in daylight (0 extra draw calls!), visible ONLY when wonderActive is true
      const ribbons = entities.group.getObjectByName('WhimsyLightRibbons') as THREE.Mesh | undefined;
      expect(ribbons).toBeDefined();
      expect(ribbons!.visible).toBe(false);
      const ribbonMat = ribbons!.material as THREE.ShaderMaterial;
      expect(ribbonMat.depthWrite).toBe(false);
      expect(ribbonMat.blending).toBe(THREE.AdditiveBlending);
      expect(ribbonMat.uniforms.uOpacity.value).toBe(0);

      // Verify all ribbon vertices sit safely behind Mango & WONDER_WAVE platforms (Z <= -0.34)
      const posAttr = ribbons!.geometry.attributes.position;
      let maxZ = -Infinity;
      for (let i = 0; i < posAttr.count; i++) {
        maxZ = Math.max(maxZ, posAttr.getZ(i));
      }
      expect(maxZ).toBeLessThanOrEqual(-0.34);

      entities.setWonderActive(true);
      expect(ribbons!.visible).toBe(true);
      entities.step(1 / 60, null, 3, 4000, wx(2745));
      expect(ribbons!.visible).toBe(true);
      expect(ribbonMat.uniforms.uOpacity.value).toBeGreaterThan(0);

      // Turning off Whimsy Mode or resetting to checkpoint immediately hides WhimsyLightRibbons
      entities.setWonderActive(false);
      expect(ribbons!.visible).toBe(false);
      expect(ribbonMat.uniforms.uOpacity.value).toBe(0);

      entities.setWonderActive(true);
      expect(ribbons!.visible).toBe(true);
      entities.resetToCheckpoint();
      expect(ribbons!.visible).toBe(false);

      // 2. GoalStarSunburst: additive ShaderMaterial radial sunburst tucked behind last_star, culled when offscreen
      const sunburst = entities.group.getObjectByName('GoalStarSunburst') as THREE.Mesh | undefined;
      expect(sunburst).toBeDefined();
      expect(sunburst!.position.z).toBeLessThan(0);
      const sbMat = sunburst!.material as THREE.ShaderMaterial;
      expect(sbMat.depthWrite).toBe(false);
      expect(sbMat.blending).toBe(THREE.AdditiveBlending);
      entities.step(0.1, null, 3, 4000, wx(3900));
      expect((entities as any)._lastStar.haloGroup.visible).toBe(true);
      expect(sbMat.uniforms.uTime.value).toBeGreaterThan(0);
      // Offscreen camera in Act 1 culls haloGroup + GoalStarSunburst
      entities.step(1 / 60, null, 3, 4000, 4.35);
      expect((entities as any)._lastStar.haloGroup.visible).toBe(false);

      // 3. Translucent Fresnel Whimsy Seed + floating halo ring
      const ws = (entities as any)._wonderSeed;
      expect(ws.haloRing).toBeDefined();
      expect(ws.haloRing.name).toBe('WhimsySeedHaloRing');
      let foundCrystalFresnel = false;
      ws.node.traverse((obj: any) => {
        if (obj.isMesh && obj.material?.name === 'WonderSeedCrystal') {
          foundCrystalFresnel =
            obj.material.transparent === true &&
            typeof obj.material.onBeforeCompile === 'function' &&
            obj.material.customProgramCacheKey?.() === 'whimsy_seed_fresnel_v1';
        }
      });
      expect(foundCrystalFresnel).toBe(true);

      // 4. Act 3 WONDER_WAVE FloatCrystalRune shines vivid electric aqua-cyan without yellow mud or white blowout (< 1.75)
      entities.setWonderActive(true);
      const waveFp = entities.getFloatPlatforms().find((fp: any) => fp.mode === 'WONDER_WAVE');
      expect(waveFp).toBeDefined();
      waveFp.wonderGlow = 1.0;
      waveFp.wavePhase = -Math.PI * 0.5;
      updateFloatPlatforms(entities, 0.001, null);
      const runeEntry = waveFp.wonderMats.find((e: any) => e.isRune);
      expect(runeEntry).toBeDefined();
      expect(runeEntry.mat.emissiveIntensity).toBeGreaterThan(1.5);
      expect(runeEntry.mat.emissiveIntensity).toBeLessThan(1.75);
      expect(runeEntry.mat.emissive.b).toBeGreaterThan(0.85);
      expect(runeEntry.mat.emissive.g).toBeGreaterThan(0.85);
      expect(runeEntry.mat.emissive.r).toBeLessThan(0.55);

      // 5. Clean 10-cycle rebuild zero-leak invariance (including WhimsyLightRibbons, GoalStarSunburst & WhimsySeedHaloRing)
      const baseChildren = entities.group.children.length;
      const baseMixers = entities._mixers.length;
      for (let cycle = 0; cycle < 10; cycle++) {
        entities.setWonderActive(cycle % 2 === 0);
        entities.step(1 / 60, null, 3, 4000, wx(2745));
        entities.resetFull();
        expect(entities.group.children.length).toBe(baseChildren);
        expect(entities._mixers.length).toBe(baseMixers);
        const curRibbon = entities.group.getObjectByName('WhimsyLightRibbons');
        expect(curRibbon).toBeDefined();
        expect(curRibbon!.visible).toBe(false);
      }

      entities.dispose();
      expect(entities.group.children.length).toBe(0);
      expect((entities as any)._whimsyRibbons).toBeNull();
      expect((entities as any)._lastStar).toBeNull();
      expect((entities as any)._wonderSeed).toBeNull();
    } finally {
      entities.dispose();
      physics.dispose();
    }
  });

  test('World 1 5-Phase Invariant Sweep: zero volume adjustments/overlaps/reachability bugs, unique fish/flame gaps, zero 3D AABB overlaps, and 120-tick stability across phases 1-1 -> 1-5', async () => {
    for (const phase of WORLD_1_PHASES) {
      const physics = await PhysicsWorld.create(phase);
      const scene = new THREE.Scene();
      const entities = new SandboxEntities(scene, { physics });
      try {
        const res = validateAndResolveWorldVolumes(phase, physics);
        expect(res.adjustments).toEqual([]);
        expect(res.overlaps).toEqual([]);
        expect(res.reachabilityIssues).toEqual([]);
        expect(res.level.floor_gaps[0]).toBe(0);
        expect(res.level.floor_gaps.length).toBeLessThanOrEqual(8);
        expect(res.level.secret_stashes ?? []).toEqual([]);

        const platforms = physics.getSolidPillarBoxesPx();
        for (const lad of res.level.ladders || []) {
          const lx0 = wx(lad.x);
          const lx1 = wx(lad.x + 16);
          expect(physics.isInWaterGapPx(lad.x + 8, 0)).toBe(false);
          for (const p of platforms) {
            const px0 = wx(p.x) - 0.106;
            const px1 = wx(p.x + p.w) + 0.106;
            expect(lx1 > px0 && lx0 < px1).toBe(false);
          }
        }

        // Unique non-overlapping fish/flame water gaps
        const fishGaps = new Set<number>();
        for (const f of [...res.level.fish, ...res.level.faster_fish]) {
          const w = physics.getWaterVolumes().find((wv) => f.x >= wv.x0Px && f.x <= wv.x1Px);
          expect(w).toBeDefined();
          if (w) {
            expect(fishGaps.has(w.gapX)).toBe(false);
            fishGaps.add(w.gapX);
          }
        }
        for (const fl of [...res.level.blue_flames, ...res.level.fire_flames]) {
          expect(fishGaps.has(fl.x)).toBe(false);
        }

        entities.buildLevel(res.level);
        for (const bp of (entities as any)._bouncepads) {
          const bx = bp.node.position.x;
          expect(physics.isInWaterGapPx(bx * TILE_SIZE, -15)).toBe(false);
          for (const p of platforms) {
            const px0 = wx(p.x) - 0.106;
            const px1 = wx(p.x + p.w) + 0.106;
            expect(bx + 0.312 <= px0 || bx - 0.312 >= px1).toBe(true);
          }
        }

        const solidPlatforms = platforms.map((p) => ({
          surface: p.surface,
          x0: wx(p.x) - 0.106,
          x1: wx(p.x + p.w) + 0.106,
          y0: wy(p.y + p.h),
          y1: wy(p.y),
          z0: p.surface === 'terrace' ? -0.74 : -0.80,
          z1: p.maxZ,
        }));
        const boxes: Array<{ x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }> = [];
        for (const bp of (entities as any)._bouncepads) {
          const p = bp.node.position;
          boxes.push({ x0: p.x - 0.31, x1: p.x + 0.31, y0: p.y, y1: p.y + 0.31, z0: p.z - 0.28, z1: p.z + 0.28 });
        }
        for (const b of (entities as any)._wonderBuds) {
          const p = b.node.position;
          boxes.push({ x0: p.x - 0.16, x1: p.x + 0.16, y0: p.y, y1: p.y + 0.52, z0: p.z - 0.16, z1: p.z + 0.16 });
        }
        for (const cp of (entities as any)._checkpoints) {
          const p = cp.node.position;
          boxes.push({ x0: p.x - 0.18, x1: p.x + 0.18, y0: p.y, y1: p.y + 0.92, z0: p.z - 0.18, z1: p.z + 0.18 });
        }
        for (const c of (entities as any)._coins) {
          const p = c.basePos;
          boxes.push({ x0: p.x - 0.21, x1: p.x + 0.21, y0: p.y - 0.21, y1: p.y + 0.21, z0: p.z - 0.12, z1: p.z + 0.12 });
        }
        for (const wc of (entities as any)._wonderCoins) {
          const p = wc.basePos;
          boxes.push({ x0: p.x - 0.33, x1: p.x + 0.33, y0: p.y - 0.33, y1: p.y + 0.33, z0: p.z - 0.16, z1: p.z + 0.16 });
        }
        for (const st of (entities as any)._healthStars) {
          const p = st.basePos;
          boxes.push({ x0: p.x - 0.22, x1: p.x + 0.22, y0: p.y - 0.22, y1: p.y + 0.22, z0: p.z - 0.14, z1: p.z + 0.14 });
        }
        for (let i = 0; i < boxes.length; i++) {
          const a = boxes[i];
          for (let j = i + 1; j < boxes.length; j++) {
            const b = boxes[j];
            expect(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0).toBe(false);
          }
          for (const p of solidPlatforms) {
            const zOverlap = a.z0 < p.z1 && a.z1 > p.z0;
            expect(zOverlap && a.x0 < p.x1 && a.x1 > p.x0 && a.y0 < p.y1 - 0.02 && a.y1 > p.y0).toBe(false);
          }
        }

        let pointLightCount = 0;
        scene.traverse((obj: any) => {
          if (obj.isPointLight || obj instanceof THREE.PointLight) pointLightCount++;
        });
        expect(pointLightCount).toBe(0);

        const wPx = worldWidthPx(res.level);
        for (let i = 0; i < 120; i++) {
          entities.step(1 / 60, null, 3, wPx, 12);
          physics.step(1 / 60);
        }
        expect(Number.isFinite((entities as any)._lastStar?.node?.position?.x)).toBe(true);
      } finally {
        entities.dispose();
        physics.dispose();
      }
    }
  });
});
