/**
 * Lazy-loaded deterministic URL query QA screenshot runner (`?shot=...`).
 * Code-split via dynamic `import('./qa/shotRunner')` so normal gameplay loads 0 KB of QA staging.
 */
import * as THREE from 'three';
import { TILE_SIZE } from '../level/coordinates';
import type { GameSettings, LevelData } from '../level/types';
import { updateWorldClouds, updateWorldFoliage } from '../render/worldBuilder';
import { updateWaterTime } from '../render/waterShader';
import { ACTOR_Z, PILLAR_TOP_Z } from '../gameplay/player';
import type { MangoPlayer } from '../gameplay/player';
import type { SandboxEntities } from '../gameplay/entities/index';
import type { ParticleSystem } from '../gameplay/particles';
import type { HudUI } from '../ui/hud';
import type { PhysicsWorld } from '../physics/physicsWorld';
import {
  BASE_CAM_OFFSET_Y,
  BASE_CAM_OFFSET_Z,
  BASE_TARGET_Y,
  CONCEPT_CAM_YAW_DEG,
  LIVE_CAM_YAW_DEG,
  type CameraRig,
} from '../core/cameraRig';

const FIXED_DT = 1 / 60;
const HERO_MANGO_YAW_RAD = -0.87;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface QaShotContext {
  shotMode: string;
  params: URLSearchParams;
  level: LevelData;
  settings: GameSettings;
  state: {
    hearts: number;
    score: number;
    wonderActive: boolean;
  };
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  diorama: {
    setWonderMode: (active: boolean, target?: number, immediate?: boolean) => void;
  };
  composer: {
    render: () => void;
  };
  world: {
    worldGroup: THREE.Group;
    clouds: any;
    waterMeshes: any;
    updateFoliage?: (t: number) => void;
    updateSetpieces?: (t: number) => void;
    updateFoliagePlayer?: (
      px: number,
      py: number,
      pz: number,
      speedNorm: number,
      vxNorm?: number,
      vyNorm?: number,
    ) => void;
  };
  physics: PhysicsWorld;
  entities: SandboxEntities;
  player: MangoPlayer;
  particles: ParticleSystem;
  hud: HudUI;
  cameraRig: CameraRig;
  syncHud: () => void;
}

export function runQaShotMode(ctx: QaShotContext): void {
  const {
    shotMode,
    params,
    level,
    settings,
    state,
    scene,
    camera,
    renderer,
    diorama,
    composer,
    world,
    physics,
    entities,
    player,
    particles,
    hud,
    cameraRig,
    syncHud,
  } = ctx;

  let elapsedQa = 0;

  if (shotMode === 'concept') {
    hud.setHudVisible(false);
    const railsObj = world.worldGroup.getObjectByName('SteelRails');
    if (railsObj) railsObj.visible = false;
    const climbObj = world.worldGroup.getObjectByName('Climbables');
    if (climbObj) climbObj.visible = false;

    entities.stageConceptShowcase();
    player.setHeroPose({
      wx: 3628,
      wy: 112,
      facingLeft: false,
      animName: 'Jump',
      animFraction: 0.25,
      yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
      rollRad: -0.08,
      z: PILLAR_TOP_Z + 0.02,
      entities,
    });

    particles.clearDynamic();
    particles.seed(20261213);
    particles.emitDust(75.62, 2.74, PILLAR_TOP_Z, 5, 0.9);
    for (let k = 0; k < 5; k++) particles.update(FIXED_DT, 76.82);

    cameraRig.applyPose(76.82, 2.74, 2.55, 11.6, CONCEPT_CAM_YAW_DEG);
    elapsedQa = 1.25;
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
  } else if (shotMode === 'start') {
    hud.setHudVisible(true);
    const hasCustomCam = params.has('camX') && Number.isFinite(Number(params.get('camX')));
    const targetCamX = hasCustomCam ? Number(params.get('camX')) : 4.35;
    const targetWx =
      params.has('wx') && Number.isFinite(Number(params.get('wx')))
        ? Number(params.get('wx'))
        : hasCustomCam
          ? targetCamX * TILE_SIZE
          : player.wx;
    const targetWy =
      params.has('wy') && Number.isFinite(Number(params.get('wy')))
        ? Number(params.get('wy'))
        : hasCustomCam
          ? 220
          : player.wy;
    const revealPx = Math.max(460, targetWx + 360);
    for (let t = 0; t < 32; t++) {
      elapsedQa += FIXED_DT;
      entities.step(FIXED_DT, player, state.hearts, revealPx, targetCamX);
      if (!hasCustomCam) player.step(FIXED_DT, {}, entities);
      particles.update(FIXED_DT, targetCamX);
    }
    player.setHeroPose({
      wx: hasCustomCam ? targetWx : player.wx,
      wy: hasCustomCam ? targetWy : player.wy,
      facingLeft: false,
      animName: 'Idle',
      animFraction: 0.25,
      yawDeg: -50,
      z: hasCustomCam ? ACTOR_Z : player._currentZ,
      entities,
    });
    if (!hasCustomCam) {
      entities.stageStartShot();
    } else {
      entities.step(FIXED_DT, player, state.hearts, revealPx, targetCamX);
    }
    particles.clearDynamic();
    cameraRig.applyPose(targetCamX, BASE_TARGET_Y, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
  } else if (shotMode === 'screen2') {
    hud.setHudVisible(true);
    for (let t = 0; t < 44; t++) {
      elapsedQa += FIXED_DT;
      entities.step(FIXED_DT, player, state.hearts, 960);
      particles.update(FIXED_DT, 13.5);
    }
    entities.stageScreen2Shot();
    player.setHeroPose({
      wx: 738,
      wy: 140,
      facingLeft: false,
      animName: 'Run',
      animFraction: 0.22,
      yawDeg: -50,
      z: ACTOR_Z,
      entities,
    });
    particles.emitStepDust(player.getFeet3D().x, player.getFeet3D().y, ACTOR_Z, 1);
    for (let k = 0; k < 4; k++) particles.update(FIXED_DT, 13.5);

    state.score = 200;
    syncHud();
    cameraRig.applyPose(13.5, BASE_TARGET_Y, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
  } else if (shotMode === 'gauntlet') {
    hud.setHudVisible(true);
    for (let t = 0; t < 36; t++) {
      elapsedQa += FIXED_DT;
      physics.step(FIXED_DT);
      entities.step(FIXED_DT, player, state.hearts, 2100, 35.5);
      particles.update(FIXED_DT, 35.5);
    }
    player.setHeroPose({
      wx: 1604,
      wy: 118,
      facingLeft: false,
      animName: 'Jump',
      animFraction: 0.25,
      yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
      rollRad: -0.06,
      z: ACTOR_Z,
      entities,
    });
    state.score = 1200;
    syncHud();
    cameraRig.applyPose(35.5, 2.55, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
  } else if (shotMode === 'bridge' || shotMode === 'mood_golden') {
    hud.setHudVisible(true);
    for (let t = 0; t < 24; t++) {
      elapsedQa += FIXED_DT;
      entities.step(FIXED_DT, player, state.hearts, 4000);
    }
    entities.stageBridgeActionShot();
    player.setHeroPose({
      wx: 3656,
      wy: 96,
      facingLeft: false,
      animName: 'Jump',
      animFraction: 0.25,
      yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
      rollRad: -0.075,
      z: PILLAR_TOP_Z,
      entities,
    });

    particles.clearDynamic();
    particles.seed(404042);
    particles.emitDust(76.47, 2.98, PILLAR_TOP_Z, 4, 0.64);
    particles.emitJumpTrail(76.59, 3.24, PILLAR_TOP_Z + 0.04, 0xffe87a);
    particles.emitJumpTrail(76.87, 3.56, PILLAR_TOP_Z + 0.04, 0xfff4b0);
    particles.emitJumpTrail(77.15, 3.74, PILLAR_TOP_Z + 0.04, 0xffe87a);
    for (let k = 0; k < 4; k++) particles.update(FIXED_DT, 77.87);

    state.score = 400;
    syncHud();
    cameraRig.applyPose(77.87, 2.62, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
  } else if (shotMode === 'wonder') {
    hud.setHudVisible(true);
    state.wonderActive = true;
    entities.setWonderActive(true);
    diorama.setWonderMode(true, 1, true);
    for (let t = 0; t < 48; t++) {
      elapsedQa += FIXED_DT;
      physics.step(FIXED_DT);
      entities.step(FIXED_DT, player, state.hearts, 3150, 55.5);
      particles.update(FIXED_DT, 55.5);
    }
    player.setHeroPose({
      wx: 2616,
      wy: 108,
      facingLeft: false,
      animName: 'Jump',
      animFraction: 0.25,
      yawDeg: THREE.MathUtils.radToDeg(HERO_MANGO_YAW_RAD),
      z: ACTOR_Z,
      entities,
    });
    syncHud();
    cameraRig.applyPose(55.5, 2.65, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
  } else if (shotMode === 'anim_frame') {
    const rawF = Number.parseInt(params.get('f') || '0', 10);
    const frameIdx = clamp(Number.isFinite(rawF) ? rawF : 0, 0, 3);
    const targetTicks = [8, 19, 25, 38][frameIdx];

    hud.setHudVisible(true);
    particles.clearDynamic();
    particles.seed(909090);
    entities.setupAnimStripActors();

    player.clearHeroPoseOverride();
    player.wx = 3594;
    player.wy = 140;
    player.vx = 215;
    player.vy = 0;
    player.onGround = true;
    player.wasOnGround = true;
    player.facingLeft = false;
    player.hurtTimer = 0;

    const redPadIdx = entities.getBouncepads().findIndex((bp: any) => bp.padType === 'RED');
    for (let t = 0; t < targetTicks; t++) {
      elapsedQa += FIXED_DT;
      if (t === 6 && redPadIdx >= 0) {
        entities.triggerBouncepad(redPadIdx);
      }
      const jumpNow = t >= 13;
      player.step(FIXED_DT, { right: true, run: true, jump: jumpNow }, entities, 77.27);
      player.hurtTimer = 0;
      physics.step(FIXED_DT);
      entities.step(FIXED_DT, player, state.hearts, 4000, 77.27);
      particles.update(FIXED_DT, 77.27);
      updateWorldClouds(world.clouds, FIXED_DT, elapsedQa);
    }

    const feet = player.getFeet3D();
    world.updateFoliagePlayer?.(feet.x, feet.y, feet.z, Math.abs(player.vx) / 250);
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
    state.score = 400;
    syncHud();
    cameraRig.applyPose(77.27, 2.62, BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z, LIVE_CAM_YAW_DEG);
  } else if (shotMode === 'motion') {
    hud.setHudVisible(true);
    for (let t = 0; t < 54; t++) {
      elapsedQa += FIXED_DT;
      player.step(FIXED_DT, { right: true, run: true }, entities);
      entities.step(FIXED_DT, player, state.hearts, 650);
      particles.update(FIXED_DT, player.getCenterX() / TILE_SIZE);
      updateWorldClouds(world.clouds, FIXED_DT, elapsedQa);
    }
    cameraRig.snapToPlayer(player);
    world.updateFoliage?.(elapsedQa) ?? updateWorldFoliage(world as any, elapsedQa);
    world.updateSetpieces?.(elapsedQa);
    updateWaterTime(world.waterMeshes, elapsedQa);
  } else {
    cameraRig.snapToPlayer(player);
  }

  entities.setCullingEnabled(true);
  (entities as { _applyOffscreenCulling?: (camX: number) => void })._applyOffscreenCulling?.(
    cameraRig.camTarget.x,
  );

  const requestedWarmup = Number.parseInt(params.get('warmup') || '', 10);
  const targetWarmupFrames =
    Number.isFinite(requestedWarmup) && requestedWarmup > 0 ? clamp(requestedWarmup, 1, 30) : 15;
  let warmupFrames = 0;
  function qaRenderLoop(): void {
    scene.updateMatrixWorld(true);
    composer.render();
    warmupFrames++;
    if (warmupFrames >= targetWarmupFrames) {
      window.__SANDBOX_INFO__ = {
        shot: shotMode,
        stageId: level.id,
        quality: settings.quality,
        lightingPreset: settings.lightingPreset,
        mangoClips: player.clipNames,
        mangoActiveClip: player.currentClipName,
        entities: entities.getSummary(),
        cameraPos: camera.position.toArray(),
        focusDist: cameraRig.getFocusDistance(),
        renderInfo: renderer.info?.render || null,
      };
      window.__SANDBOX_READY__ = true;
      return;
    }
    requestAnimationFrame(qaRenderLoop);
  }
  requestAnimationFrame(qaRenderLoop);
}
