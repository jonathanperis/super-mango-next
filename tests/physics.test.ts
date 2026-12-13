import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { FLOOR_Y, GAME_H, TILE_SIZE, fishSwimY, platformTopY, wx, wy } from '../src/level/coordinates';
import { LAYER_PLATFORM_SOLID, LAYER_TERRAIN_SOLID } from '../src/physics/layers';
import {
  FRONT_LANE_Z,
  LADDER_FRONT_Z,
  PILLAR_TOP_Z,
  PILLAR_VISUAL_FRONT_Z,
  PILLAR_Z_CENTER,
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
} from '../src/gameplay/entities/platforms';

describe('Rapier3D PhysicsWorld & Volume Validator', () => {
  test('Mango KCC passes freely in front of recessed pillars on the front walkway (FRONT_LANE_Z) while pillars block & support when elevated (PILLAR_TOP_Z)', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Pillar 0 occupies x=80..128px (1.6667..2.6667m), yTop=wy(172)=2.6667m, floor=wy(252)=1.0m
      // Recessed pillar collider spans Z ∈ [-0.92, +0.04], visual front lip +0.07
      const halfW = 0.24;
      const halfH = 0.32;
      const floorStandY = wy(FLOOR_Y) + halfH + 0.01;

      // (a) In the elevated lane (curZ3 = PILLAR_TOP_Z = -0.24), Pillar 0 blocks horizontally & supports on top!
      let curX = wx(62);
      let curY = floorStandY;
      let hitRightWall = false;
      for (let i = 0; i < 20; i++) {
        const res = physics.movePlayer(curX, curY, 0.08, -0.02, halfW, halfH, PILLAR_TOP_Z);
        curX = res.x3;
        curY = res.y3;
        if (res.hitWallRight) hitRightWall = true;
      }

      expect(hitRightWall).toBe(true);
      // Mango's right edge must NEVER penetrate inside Pillar 0's left wall (1.6667m)
      expect(curX + halfW).toBeLessThanOrEqual(wx(80) + 0.02);

      // Stand on top of Pillar 0 at PILLAR_TOP_Z and drop slightly -> lands cleanly on pillar top
      const topRes = physics.movePlayer(
        wx(104),
        wy(platformTopY(2)) + halfH + 0.05,
        0,
        -0.15,
        halfW,
        halfH,
        PILLAR_TOP_Z,
      );
      expect(topRes.grounded).toBe(true);
      expect(topRes.y3 - halfH).toBeGreaterThanOrEqual(wy(platformTopY(2)) - 0.02);

      // Horizontal raycast in the pillar depth lane hits solid Pillar 0 wall cleanly
      const ray = physics.raycastSolid(wx(50), wy(220), PILLAR_Z_CENTER, 1, 0, 0, 3.0, LAYER_TERRAIN_SOLID);
      expect(ray.hit).toBe(true);
      expect(ray.id).toBe('pillar_0');
      expect(ray.x).toBeGreaterThan(wx(78));
      expect(ray.x).toBeLessThan(wx(82));

      // (b) On the sunlit front grass walkway (FRONT_LANE_Z = +0.44), Mango's back (+0.44 - 0.16 = +0.28)
      // clears the recessed pillar front (+0.07) cleanly and passes completely freely in front of Pillar 0!
      expect(FRONT_LANE_Z - 0.16).toBeGreaterThan(PILLAR_VISUAL_FRONT_Z);
      let frontX = wx(62);
      let frontY = floorStandY;
      let frontHitWallRight = false;
      for (let i = 0; i < 24; i++) {
        const res = physics.movePlayer(frontX, frontY, 0.08, -0.02, halfW, halfH, FRONT_LANE_Z);
        frontX = res.x3;
        frontY = res.y3;
        if (res.hitWallRight) frontHitWallRight = true;
      }
      expect(frontHitWallRight).toBe(false);
      expect(frontX).toBeGreaterThan(wx(135));
    } finally {
      physics.dispose();
    }
  });

  test('validateAndResolveWorldVolumes preserves unobstructed spider patrols, binds all fish to water gaps, and verifies solid-pillar reachability', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      const result = validateAndResolveWorldVolumes(CREATORS_PLAYGROUND, physics);

      expect(result.overlaps).toEqual([]);
      expect(result.reachabilityIssues).toEqual([]);

      // Every fish & faster_fish must lie strictly inside a unique interior WaterVolume gap (0 flames!)
      expect(result.level.blue_flames.length).toBe(0);
      expect(result.level.fire_flames.length).toBe(0);
      const allFish = [...result.level.fish, ...result.level.faster_fish];
      expect(allFish.length).toBe(4);
      const fishGapXs = new Set<number>();
      for (const f of allFish) {
        expect(physics.isInWaterGapPx(f.x, 0)).toBe(true);
        expect(physics.isInWaterGapPx(f.patrol_x0, 0)).toBe(true);
        expect(physics.isInWaterGapPx(f.patrol_x1, 0)).toBe(true);
        const w = physics.getWaterVolumes().find((wv) => f.x >= wv.x0Px && f.x <= wv.x1Px);
        expect(w).toBeDefined();
        if (w) fishGapXs.add(w.gapX);
      }
      expect(Array.from(fishGapXs).sort((a, b) => a - b)).toEqual([192, 560, 928, 1152]);

      // Health star #1 hangs cleanly in open air over Gap 1 (y=184) now that static fp_0 is removed
      expect(result.level.star_yellows[1].y).toBe(184);

      // Spiders & jumping spiders patrol freely across their full floor spans on FRONT_LANE_Z
      expect(result.level.spiders[0].patrol_x0).toBe(CREATORS_PLAYGROUND.spiders[0].patrol_x0);
      expect(result.level.spiders[0].patrol_x1).toBe(CREATORS_PLAYGROUND.spiders[0].patrol_x1);
      expect(result.level.jumping_spiders[0].patrol_x0).toBe(CREATORS_PLAYGROUND.jumping_spiders[0].patrol_x0);
      expect(result.level.jumping_spiders[0].patrol_x1).toBe(CREATORS_PLAYGROUND.jumping_spiders[0].patrol_x1);

      // Pillar vine/rope front Z clears recessed pillar face (+0.07) and ladder front Z sits on walkway (+0.36)
      expect(physics.getClimbableFrontZ(88, 200)).toBeCloseTo(VINE_ROPE_FRONT_Z, 3);
      expect(physics.getClimbableFrontZ(88, 200)).toBeGreaterThan(PILLAR_VISUAL_FRONT_Z);
      expect(physics.getClimbableFrontZ(1552, 100)).toBeCloseTo(LADDER_FRONT_Z, 3);
    } finally {
      physics.dispose();
    }
  });

  test('kinematic float boxes toggle & raycast cleanly, and dynamic bridge debris falls and collides with solid floor', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Register a kinematic float platform at FLOAT_Z (+0.12) over gap 1 and raycast upward at flame Z (+0.28)
      physics.registerKinematicBox('float_0', wx(208), wy(200), 0.12, 0.65, 0.14, 0.54, LAYER_PLATFORM_SOLID);
      const upHit = physics.raycastSolid(wx(208), wy(248), 0.28, 0, 1, 0, 3.0);
      expect(upHit.hit).toBe(true);
      expect(upHit.id).toBe('float_0');
      expect(upHit.y).toBeLessThan(wy(200));

      // Disable collider -> ray passes cleanly past it
      physics.setColliderEnabled('float_0', false);
      const upMiss = physics.raycastSolid(wx(208), wy(248), 0.28, 0, 1, 0, 3.0);
      expect(upMiss.hit).toBe(false);

      // Spawn a real dynamic Rapier bridge plank at PILLAR_TOP_Z (-0.24) above solid floor (x=400px = 8.33m, y=2.6m -> floor at y=1.0m)
      const debris = physics.spawnDynamicDebris(wx(400), 2.6, PILLAR_TOP_Z, 0.16, 0.06, 0.42, {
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
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    const scene = new THREE.Scene();
    const dustCalls: number[] = [];
    const player = new MangoPlayer(scene, {
      physics,
      particles: { emitDust: (...args: any[]) => dustCalls.push(args.length) },
    });
    try {
      player.configureLevel(CREATORS_PLAYGROUND);
      // Place Mango climbing near the bottom of the ladder (x=1552, y=0, tile_count=30 -> raw bottom 254 > FLOOR_Y=252)
      player.onVine = true;
      player.climbSource = 1;
      player.vineIndex = 0;
      player.onGround = false;
      player.wx = 1552 + 8 - PLAYER_FRAME_W * 0.5;
      player.wy = FLOOR_Y - 6 - PLAYER_FRAME_H + PLAYER_FLOOR_SINK;

      for (let i = 0; i < 15; i++) {
        player.step(1 / 60, { down: true }, null);
      }
      // Must NEVER sink below FLOOR_Y and must cleanly dismount onto solid ground
      expect(player.getFeetY()).toBeLessThanOrEqual(FLOOR_Y + 0.001);
      expect(player.onVine).toBe(false);
      expect(player.onGround).toBe(true);
      expect(dustCalls.length).toBeGreaterThan(0);

      // Climbing upward clamps cleanly at top >= 16px
      player.onVine = true;
      player.climbSource = 1;
      player.vineIndex = 0;
      player.onGround = false;
      player.wy = 10;
      for (let i = 0; i < 10; i++) {
        player.step(1 / 60, { up: true }, null);
      }
      expect(player.getHitbox().y).toBeGreaterThanOrEqual(16);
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
      // (a) Elevated Mango at PILLAR_TOP_Z (-0.24) overlapping spider X/Y -> ZERO phantom hit!
      const m1 = makeMockCtx();
      player.onGround = true;
      player.vy = 0;
      player.hurtTimer = 0;
      player._currentZ = PILLAR_TOP_Z;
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

  test('float platforms are one-way solid-top for Mango without horizontal penetration freeze, while solid to fish raycasts', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Register fp_0 at x=172..236 (center 204), top y=200px, h=16px, FLOAT_Z=+0.12
      const fpTopPx = 200;
      physics.registerKinematicBox('fp_0', wx(204), wy(fpTopPx + 8), 0.12, 0.67, 0.17, 0.54, LAYER_PLATFORM_SOLID);
      const mockCtx = {
        physics,
        _floatPlatforms: [{ colliderId: 'fp_0', y: fpTopPx, active: true, falling: false }],
      };

      const halfW = 0.19;
      const halfH = 0.28;

      // (a1) Rising from beneath fp_0 (vy < 0, feet below top) passes cleanly UP through without head-bonk
      syncFloatPassThrough(mockCtx, fpTopPx + 24, -260);
      const riseRes = physics.movePlayer(wx(204), wy(fpTopPx + 24) + halfH, 0, 0.45, halfW, halfH, FRONT_LANE_Z);
      expect(riseRes.hitCeiling).toBe(false);
      expect(riseRes.hitWallLeft).toBe(false);
      expect(riseRes.hitWallRight).toBe(false);

      // (a2) Side-approaching fp_0 right corner (x=236) while below top passes cleanly with zero mid-air wedging!
      syncFloatPassThrough(mockCtx, fpTopPx + 14, 15);
      const sideRes = physics.movePlayer(wx(242), wy(fpTopPx + 14) + halfH, -0.35, -0.04, halfW, halfH, FRONT_LANE_Z);
      expect(sideRes.hitWallLeft).toBe(false);
      expect(sideRes.hitWallRight).toBe(false);
      expect(sideRes.hitCeiling).toBe(false);

      // (a3) Feet slightly below fpTopPx (+1.5px) must NEVER lock Mango horizontally inside the collider
      syncFloatPassThrough(mockCtx, fpTopPx + 1.5, 10);
      const penRes = physics.movePlayer(wx(204), wy(fpTopPx + 1.5) + halfH, 0.12, -0.02, halfW, halfH, FRONT_LANE_Z);
      expect(penRes.hitWallRight).toBe(false);
      expect(penRes.x3).toBeGreaterThan(wx(204) + 0.08);

      // Fish upward raycast (LAYER_PLATFORM_SOLID) STILL hits fp_0 even while Mango passes through!
      const fishRay = physics.raycastSolid(wx(204), wy(248), WATER_ACTOR_Z, 0, 1, 0, 3.0, LAYER_PLATFORM_SOLID);
      expect(fishRay.hit).toBe(true);
      expect(fishRay.id).toBe('fp_0');

      // (b) Descending onto fp_0 top (feet <= fpTopPx + 0.5, vy >= 0) lands solidly AND walks freely!
      syncFloatPassThrough(mockCtx, fpTopPx - 2, 120);
      const landRes = physics.movePlayer(wx(204), wy(fpTopPx - 2) + halfH, 0, -0.25, halfW, halfH, FRONT_LANE_Z);
      expect(landRes.grounded).toBe(true);
      expect(landRes.y3 - halfH).toBeGreaterThanOrEqual(wy(fpTopPx) - 0.03);

      const walkFeetY = GAME_H - (landRes.y3 - halfH) * TILE_SIZE;
      syncFloatPassThrough(mockCtx, walkFeetY, 13.3);
      const walkRes = physics.movePlayer(landRes.x3, landRes.y3, 0.10, -0.01, halfW, halfH, FRONT_LANE_Z);
      expect(walkRes.grounded).toBe(true);
      expect(walkRes.hitWallRight).toBe(false);
      expect(walkRes.x3).toBeGreaterThan(landRes.x3 + 0.08);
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
      // Rope 0 is on Pillar 2 (x=452..500, yTop=172) at x=460, y=172
      player.onVine = true;
      player.climbSource = 2;
      player.vineIndex = 0;
      player.onGround = false;
      player.wx = 460 + 8 - PLAYER_FRAME_W * 0.5;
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
});
