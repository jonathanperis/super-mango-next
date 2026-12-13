import { describe, expect, test } from 'bun:test';

import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { FLOOR_Y, platformTopY, wx, wy } from '../src/level/coordinates';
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

      // Every fish & faster_fish must lie strictly inside a real WaterVolume gap
      const allFish = [...result.level.fish, ...result.level.faster_fish];
      expect(allFish.length).toBe(3);
      for (const f of allFish) {
        expect(physics.isInWaterGapPx(f.x, 0)).toBe(true);
        expect(physics.isInWaterGapPx(f.patrol_x0, 0)).toBe(true);
        expect(physics.isInWaterGapPx(f.patrol_x1, 0)).toBe(true);
      }

      // Health star #1 above float platform #0 (y=200) must have generous clearance (no clipping!)
      expect(result.level.star_yellows[1].y).toBeLessThanOrEqual(176);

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
});
