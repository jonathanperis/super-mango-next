import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

import {
  BASE_CAM_OFFSET_Z,
  CameraRig,
  DEFAULT_ACTOR_FOCUS_Z,
  DEFAULT_ENTITY_CULL_MARGIN,
  MIN_ENTITY_CULL_HALF_WIDTH,
} from '../src/core/cameraRig';
import {
  AMBIENT_BUTTERFLY_COUNT,
  AMBIENT_WRAP_HALF,
  AMBIENT_WRAP_SPAN,
  computeAmbientMoteWrappedX,
} from '../src/gameplay/particles';
import { DEFAULT_ENTITY_CULL_HALF_WIDTH, SandboxEntities } from '../src/gameplay/entities/index';
import { BOUNCEPAD_ART_W, BOUNCEPAD_ART_X } from '../src/gameplay/player';
import { CREATORS_PLAYGROUND } from '../src/level/creatorsPlayground';
import { TILE_SIZE } from '../src/level/coordinates';

const ROOT = path.resolve(import.meta.dir, '..');
const readSource = (relPath: string): string => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('World-space butterfly parallax & wrapping', () => {
  test('computeAmbientMoteWrappedX keeps butterflies anchored in world space across camera scroll', () => {
    expect(AMBIENT_WRAP_HALF).toBeGreaterThanOrEqual(14.0);
    expect(AMBIENT_WRAP_SPAN).toBe(AMBIENT_WRAP_HALF * 2);
    expect(AMBIENT_BUTTERFLY_COUNT).toBeGreaterThanOrEqual(24);

    // Stationary check (driftTime = 0): as Mango walks right and camFocusX advances,
    // a butterfly inside the wrap window must keep the exact same worldX coordinate!
    const seedX = 6.25;
    for (const camX of [4.0, 6.0, 9.5, 13.0, 17.5]) {
      const res = computeAmbientMoteWrappedX(seedX, 0.38, 0.0, camX);
      expect(res.worldX).toBeCloseTo(seedX, 6);
      expect(res.offsetX).toBeCloseTo(seedX - camX, 6);
      expect(res.offsetX).toBeGreaterThanOrEqual(-AMBIENT_WRAP_HALF);
      expect(res.offsetX).toBeLessThan(AMBIENT_WRAP_HALF);
    }

    // With non-zero flutter velocity, worldX = seedX + speedX * driftTime while inside window
    const speedX = -0.42;
    const driftTime = 2.5;
    const expectedWorldX = seedX + speedX * driftTime;
    const a = computeAmbientMoteWrappedX(seedX, speedX, driftTime, 5.0);
    const b = computeAmbientMoteWrappedX(seedX, speedX, driftTime, 11.0);
    expect(a.worldX).toBeCloseTo(expectedWorldX, 6);
    expect(b.worldX).toBeCloseTo(expectedWorldX, 6);
    // Offset shifts negatively opposite to camFocusX delta, never walking along with Mango
    expect(b.offsetX - a.offsetX).toBeCloseTo(-6.0, 6);

    // Once far past -wrapHalf relative to camera, it cleanly wraps off-screen ahead (+wrapHalf region)
    const wrapped = computeAmbientMoteWrappedX(seedX, 0.0, 0.0, seedX + AMBIENT_WRAP_HALF + 1.25);
    expect(wrapped.offsetX).toBeGreaterThanOrEqual(AMBIENT_WRAP_HALF - 2.0);
    expect(wrapped.offsetX).toBeLessThan(AMBIENT_WRAP_HALF);
  });

  test('ambient mote shader subtracts uCamFocusX inside mod() with wide wrapHalf and gentle edgeFade', () => {
    const src = readSource('src/gameplay/particles.ts');
    expect(src).toContain('float wrapHalf = 15.0;');
    expect(src).toContain('float wrapSpan = 30.0;');
    expect(src).toContain('mod((worldDriftX - uCamFocusX) + wrapHalf, wrapSpan) - wrapHalf');
    expect(src).toContain('smoothstep(0.0, 2.2, wrapHalf - abs(offsetX))');
  });
});

describe('Frustum-aware render range & camera cull bounds', () => {
  test('CameraRig.getCullHalfWidth clears both foreground Z=0 and midground Z=-2.5 view frustums across aspect ratios', () => {
    const aspects = [16 / 9, 21 / 9, 32 / 9, 0.56];
    for (const aspect of aspects) {
      const camera = new THREE.PerspectiveCamera(28, aspect, 0.2, 90);
      const rig = new CameraRig({
        camera,
        worldWidthPx: 4000,
        focusZ: DEFAULT_ACTOR_FOCUS_Z,
        updateShadowFocus: () => {},
        setFocusDistance: () => {},
      });
      rig.applyViewportAspect(aspect);
      rig.applyPose(20.0, 2.4, 3.2, BASE_CAM_OFFSET_Z, 3.0);

      const cullW = rig.getCullHalfWidth();
      expect(cullW).toBeGreaterThanOrEqual(MIN_ENTITY_CULL_HALF_WIDTH);
      expect(cullW).toBeGreaterThanOrEqual(14.0);

      const halfH0 = rig.camPos.z * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const visibleHalfW0 = halfH0 * aspect;
      const halfHMid = (rig.camPos.z - -2.5) * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const visibleHalfWMid = halfHMid * aspect;

      expect(cullW - visibleHalfW0).toBeGreaterThanOrEqual(6.0);
      expect(cullW - visibleHalfWMid).toBeGreaterThanOrEqual(DEFAULT_ENTITY_CULL_MARGIN - 0.5);
    }
  });

  test('SandboxEntities keeps near-boundary entities visible across wide ranges and computes SpikePlatform InstancedMesh bounds', () => {
    const scene = new THREE.Scene();
    const entities = new SandboxEntities(scene, { physics: null });
    const camFocusX = 20.0;
    const camPx = camFocusX * TILE_SIZE;

    const bpCenterOffsetPx = BOUNCEPAD_ART_X + BOUNCEPAD_ART_W * 0.5;
    const syntheticLevel = {
      ...CREATORS_PLAYGROUND,
      width: 4000,
      spiders: [],
      jumping_spiders: [],
      birds: [],
      faster_birds: [],
      fish: [],
      faster_fish: [],
      axe_traps: [],
      circular_saws: [],
      blue_flames: [],
      fire_flames: [],
      bridges: [],
      float_platforms: [],
      wonder_coins: [],
      wonder_buds: [],
      wonder_flower: null,
      wonder_seed: null,
      secret_stashes: [],
      health_stars: [],
      bouncepads_small: [
        { x: (camFocusX - 7.0) * TILE_SIZE - bpCenterOffsetPx, y: 230 },
        { x: (camFocusX + 10.0) * TILE_SIZE - bpCenterOffsetPx, y: 230 },
        { x: (camFocusX + 13.0) * TILE_SIZE - bpCenterOffsetPx, y: 230 },
        { x: (camFocusX + 17.0) * TILE_SIZE - bpCenterOffsetPx, y: 230 },
      ],
      bouncepads_medium: [],
      bouncepads_high: [],
      checkpoints: [],
      coins: [
        { x: (camFocusX - 13.0) * TILE_SIZE, y: 210 },
        { x: (camFocusX + 7.0) * TILE_SIZE, y: 210 },
        { x: (camFocusX + 10.0) * TILE_SIZE, y: 210 },
        { x: (camFocusX + 13.0) * TILE_SIZE, y: 210 },
        { x: (camFocusX + 17.0) * TILE_SIZE, y: 210 },
      ],
      spike_platforms: [{ x: Math.round((camFocusX + 1.5) * TILE_SIZE), y: 180, tile_count: 4 }],
      last_star: { x: 3800, y: 200 },
    };

    entities.buildLevel(syntheticLevel);
    expect(DEFAULT_ENTITY_CULL_HALF_WIDTH).toBeGreaterThanOrEqual(14.0);

    // Default cull half-width (>= 14m) keeps ±7m, ±10m, ±13m visible, while far Act 4 star (~59m away) culls
    entities.step(1 / 60, null, 3, camPx + 400, camFocusX);
    expect((entities as any)._coins[0].node.visible).toBe(true); // -13m
    expect((entities as any)._coins[1].node.visible).toBe(true); // +7m
    expect((entities as any)._coins[2].node.visible).toBe(true); // +10m
    expect((entities as any)._coins[3].node.visible).toBe(true); // +13m
    expect((entities as any)._bouncepads[0].node.visible).toBe(true); // -7m
    expect((entities as any)._bouncepads[1].node.visible).toBe(true); // +10m
    expect((entities as any)._bouncepads[2].node.visible).toBe(true); // +13m
    expect((entities as any)._lastStar.node.visible).toBe(false); // ~59m away still culls

    // Custom wider cullHalfWidth (18.0m, e.g. ultrawide) keeps +17m entities visible while still culling Act 4 end
    entities.step(1 / 60, null, 3, camPx + 400, camFocusX, 18.0);
    expect((entities as any)._coins[4].node.visible).toBe(true); // +17m
    expect((entities as any)._bouncepads[3].node.visible).toBe(true); // +17m
    expect((entities as any)._lastStar.node.visible).toBe(false);

    // SpikePlatform InstancedMesh rivets & chains must have valid boundingSphere near the platform center
    const spGroup: THREE.Group = (entities as any)._spikePlatforms[0].node;
    const instMeshes: THREE.InstancedMesh[] = [];
    spGroup.traverse((obj: any) => {
      if (obj?.isInstancedMesh) instMeshes.push(obj);
    });
    expect(instMeshes.length).toBe(2);
    for (const inst of instMeshes) {
      expect(inst.boundingSphere).not.toBeNull();
      expect(inst.boundingSphere!.center.x).toBeGreaterThan(15.0);
      expect(inst.boundingSphere!.radius).toBeGreaterThan(0.5);
    }

    entities.dispose();
  });

  test('worldBuilder setpieces use wide camera-centered thresholds & dioramaScene sun shadow frustum covers wide screens', () => {
    const wbSrc = readSource('src/render/worldBuilder.ts');
    expect(wbSrc).toContain('const wheelCullDist = Math.max(22.0, baseCull + 6.0);');
    expect(wbSrc).toContain('const butterflyCullDist = Math.max(20.0, baseCull + 5.0);');
    expect(wbSrc).toContain('updateSetpieces(t: number, focusX?: number | null, cullHalfWidth?: number)');

    const dsSrc = readSource('src/render/dioramaScene.ts');
    const leftMatch = dsSrc.match(/sunLight\.shadow\.camera\.left\s*=\s*(-?\d+(?:\.\d+)?)/);
    const rightMatch = dsSrc.match(/sunLight\.shadow\.camera\.right\s*=\s*(-?\d+(?:\.\d+)?)/);
    const topMatch = dsSrc.match(/sunLight\.shadow\.camera\.top\s*=\s*(-?\d+(?:\.\d+)?)/);
    const bottomMatch = dsSrc.match(/sunLight\.shadow\.camera\.bottom\s*=\s*(-?\d+(?:\.\d+)?)/);
    expect(leftMatch).not.toBeNull();
    expect(rightMatch).not.toBeNull();
    expect(topMatch).not.toBeNull();
    expect(bottomMatch).not.toBeNull();
    expect(Number(leftMatch![1])).toBeLessThanOrEqual(-10.5);
    expect(Number(rightMatch![1])).toBeGreaterThanOrEqual(10.5);
    expect(Number(topMatch![1])).toBeGreaterThanOrEqual(8.0);
    expect(Number(bottomMatch![1])).toBeLessThanOrEqual(-8.0);
  });
});
