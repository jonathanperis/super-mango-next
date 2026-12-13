import { describe, expect, test } from 'bun:test';

import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { FLOOR_Y, platformTopY, wx, wy } from '../src/level/coordinates';
import { LAYER_PLATFORM_SOLID, LAYER_TERRAIN_SOLID } from '../src/physics/layers';
import { PhysicsWorld } from '../src/physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../src/physics/validator';

describe('Rapier3D PhysicsWorld & Volume Validator', () => {
  test('Mango KCC is solidly blocked by terracotta pillar walls and lands cleanly on solid floor/pillar tops', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Pillar 0 occupies x=80..128px (1.6667..2.6667m), yTop=wy(172)=2.6667m, floor=wy(252)=1.0m
      const halfW = 0.24;
      const halfH = 0.32;
      const floorStandY = wy(FLOOR_Y) + halfH + 0.01;

      // Attempt to walk right from x=62px (1.29m) straight into Pillar 0 left wall at x=80px (1.6667m)
      let curX = wx(62);
      let curY = floorStandY;
      let hitRightWall = false;
      for (let i = 0; i < 20; i++) {
        const res = physics.movePlayer(curX, curY, 0.08, -0.02, halfW, halfH);
        curX = res.x3;
        curY = res.y3;
        if (res.hitWallRight) hitRightWall = true;
      }

      expect(hitRightWall).toBe(true);
      // Mango's right edge must NEVER penetrate inside Pillar 0's left wall (1.6667m)
      expect(curX + halfW).toBeLessThanOrEqual(wx(80) + 0.02);

      // Stand on top of Pillar 0 (center x=104px, just above top y=wy(172)) and drop slightly
      const topRes = physics.movePlayer(wx(104), wy(platformTopY(2)) + halfH + 0.05, 0, -0.15, halfW, halfH);
      expect(topRes.grounded).toBe(true);
      expect(topRes.y3 - halfH).toBeGreaterThanOrEqual(wy(platformTopY(2)) - 0.02);

      // Horizontal raycast hits solid Pillar 0 wall cleanly
      const ray = physics.raycastSolid(wx(50), wy(220), 0, 1, 0, 0, 3.0, LAYER_TERRAIN_SOLID);
      expect(ray.hit).toBe(true);
      expect(ray.id).toBe('pillar_0');
      expect(ray.x).toBeGreaterThan(wx(78));
      expect(ray.x).toBeLessThan(wx(82));
    } finally {
      physics.dispose();
    }
  });

  test('validateAndResolveWorldVolumes produces ZERO illegal overlaps, binds all fish to water gaps, and verifies 100% solid-pillar reachability', async () => {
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

      // Every spider & jumping spider must spawn strictly outside solid pillars
      const pillars = physics.getSolidPillarBoxesPx();
      for (const sp of [...result.level.spiders, ...result.level.jumping_spiders]) {
        for (const p of pillars) {
          const inside = sp.x > p.x - 4 && sp.x < p.x + p.w + 4;
          expect(inside).toBe(false);
        }
      }

      // Climbable front Z clears solid pillar face (+0.35) cleanly
      expect(physics.getClimbableFrontZ(88, 200)).toBeGreaterThanOrEqual(0.40);
    } finally {
      physics.dispose();
    }
  });

  test('kinematic float boxes toggle & raycast cleanly, and dynamic bridge debris falls and collides with solid floor', async () => {
    const physics = await PhysicsWorld.create(CREATORS_PLAYGROUND);
    try {
      // Register a kinematic float platform over gap 1 (x=192..224 -> center 208px = 4.333m) at y=wy(200)=2.083m
      physics.registerKinematicBox('float_0', wx(208), wy(200), 0, 0.65, 0.14, 0.54, LAYER_PLATFORM_SOLID);
      const upHit = physics.raycastSolid(wx(208), wy(248), 0, 0, 1, 0, 3.0);
      expect(upHit.hit).toBe(true);
      expect(upHit.id).toBe('float_0');
      expect(upHit.y).toBeLessThan(wy(200));

      // Disable collider -> ray passes cleanly past it
      physics.setColliderEnabled('float_0', false);
      const upMiss = physics.raycastSolid(wx(208), wy(248), 0, 0, 1, 0, 3.0);
      expect(upMiss.hit).toBe(false);

      // Spawn a real dynamic Rapier bridge plank above solid floor (x=400px = 8.33m, y=2.6m -> floor at y=1.0m)
      const debris = physics.spawnDynamicDebris(wx(400), 2.6, 0, 0.16, 0.06, 0.48, {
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
