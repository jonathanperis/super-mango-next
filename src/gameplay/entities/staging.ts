import * as THREE from 'three';
import { FLOOR_Y, SAW_DISPLAY_H } from '../../level/coordinates';
import { ACTOR_Z, PILLAR_TOP_Z } from '../player';
import { SAW_Z, to3D } from './platforms';
import { syncCoinInstances, updateLastStarHalo } from './collectibles';
import { SPIDER_ART_X, SPIDER_ART_W, placeShadow } from './enemies';
import { SAW_DISPLAY_W } from './hazards';

export function stageConceptShowcase(ctx) {
  for (const s of ctx._circularSaws) s.node.visible = false;
  for (const sb of ctx._spikeBlocks) sb.node.visible = false;
  for (const bp of ctx._bouncepads) {
    if (bp.x >= 3500) bp.node.visible = false;
  }
  for (const b of [...ctx._birds, ...ctx._fasterBirds]) b.node.visible = false;
  for (const cp of ctx._checkpoints) cp.node.visible = false;
  for (const bud of ctx._wonderBuds || []) bud.node.visible = false;
  for (const wc of ctx._wonderCoins || []) wc.node.visible = false;
  if (ctx._wonderFlower) ctx._wonderFlower.node.visible = false;
  if (ctx._wonderSeed) ctx._wonderSeed.node.visible = false;
  for (let i = 1; i < ctx._spiders.length; i++) {
    ctx._spiders[i].node.visible = false;
    if (ctx._spiders[i].shadow) ctx._spiders[i].shadow.visible = false;
  }
  for (const js of ctx._jumpingSpiders || []) {
    js.node.visible = false;
    if (js.shadow) js.shadow.visible = false;
  }

  if (ctx._spiders.length > 0) {
    const heroSpider = ctx._spiders[0];
    const pos3 = to3D(3772, 172, PILLAR_TOP_Z);
    heroSpider.node.position.copy(pos3);
    heroSpider.currPos3.copy(pos3);
    placeShadow(heroSpider.shadow, pos3.x, pos3.y, pos3.z);
    heroSpider.node.rotation.set(0, 0.72, 0);
    if (heroSpider.walkAction) {
      const dur = heroSpider.walkAction.getClip().duration || 1;
      heroSpider.walkAction.reset();
      heroSpider.walkAction.enabled = true;
      heroSpider.walkAction.play();
      heroSpider.walkAction.time = dur * 0.25;
      heroSpider.walkAction.paused = true;
      heroSpider.mixer?.update(0);
    }
  }

  const arcTargets = [
    { wx: 3680, wy: 108, yaw: -0.48 },
    { wx: 3712, wy: 108, yaw: -0.44 },
    { wx: 3742, wy: 126, yaw: -0.40 },
  ];
  for (let i = 0; i < arcTargets.length && i < ctx._coins.length; i++) {
    const c = ctx._coins[i];
    const t = arcTargets[i];
    c.active = true;
    c.node.visible = true;
    c.basePos.copy(to3D(t.wx, t.wy, PILLAR_TOP_Z + 0.03));
    c.node.position.copy(c.basePos);
    if (c.spinAction && c.mixer) {
      c.spinAction.reset();
      c.spinAction.enabled = true;
      c.spinAction.play();
      c.spinAction.time = 0;
      c.spinAction.paused = true;
      c.mixer.update(0);
      c.hasSpinClip = false;
    }
    c.node.rotation.set(0, t.yaw, 0);
  }

  for (let i = arcTargets.length; i < ctx._coins.length; i++) {
    if (ctx._coins[i].x >= 3520) ctx._coins[i].node.visible = false;
  }
  syncCoinInstances(ctx);

  if (ctx._lastStar) {
    ctx._lastStar.node.visible = false;
    if (ctx._lastStar.haloGroup) ctx._lastStar.haloGroup.visible = false;
  }
}

export function stageStartShot(ctx) {
  if (ctx._spiders.length > 0) {
    const sp = ctx._spiders[0];
    // Centered cleanly on Terrace #1 (144..288), well clear of the 5th arc coin at x=240
    sp.x = 166;
    sp.vx = -42;
    sp.yaw = 0.62;
    const gy = sp.groundY ?? 220;
    const pos3 = to3D(sp.x + SPIDER_ART_X + SPIDER_ART_W * 0.5, gy, ACTOR_Z);
    sp.node.position.copy(pos3);
    sp.currPos3.copy(pos3);
    sp.node.rotation.set(0, sp.yaw, 0);
    sp.node.scale.set(1, 1, 1);
    placeShadow(sp.shadow, pos3.x, pos3.y, pos3.z, 0);
    if (sp.walkAction && sp.mixer) {
      sp.mixer.stopAllAction();
      sp.walkAction.reset();
      sp.walkAction.enabled = true;
      sp.walkAction.setEffectiveWeight(1);
      sp.walkAction.play();
      const dur = sp.walkAction.getClip().duration || 1;
      sp.walkAction.time = dur * 0.25;
      sp.walkAction.paused = true;
      sp.mixer.update(0);
    }
  }
}

export function stageScreen2Shot(ctx) {
  if (ctx._jumpingSpiders.length > 0) {
    const js = ctx._jumpingSpiders[0];
    js.x = 532;
    const pos3 = to3D(js.x + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
    js.node.position.copy(pos3);
    js.currPos3.copy(pos3);
    js.node.scale.set(1, 1, 1);
    placeShadow(js.shadow, pos3.x, pos3.y, pos3.z);
    js.node.rotation.set(0, 0.68, 0);
    if (js.walkAction) {
      const dur = js.walkAction.getClip().duration || 1;
      js.walkAction.time = dur * 0.25;
      js.mixer?.update(0);
    }
  }
}

export function setupAnimStripActors(ctx) {
  const spiderIdx = ctx._spiders.length > 2 ? 2 : ctx._spiders.length - 1;
  if (spiderIdx >= 0) {
    const sp = ctx._spiders[spiderIdx];
    sp.x = 3636;
    sp.vx = -44;
    sp.patrolX0 = 3612;
    sp.patrolX1 = 3716;
    sp.yaw = 0.56;
    const pos3 = to3D(sp.x + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
    sp.node.position.copy(pos3);
    sp.currPos3.copy(pos3);
    sp.node.rotation.y = sp.yaw;
    placeShadow(sp.shadow, pos3.x, pos3.y, pos3.z);
  }
  const fBirdIdx = ctx._fasterBirds.length > 1 ? 1 : ctx._fasterBirds.length - 1;
  if (fBirdIdx >= 0) {
    const b = ctx._fasterBirds[fBirdIdx];
    b.x = 3740;
    b.baseY = 44;
    b.vx = -76;
    b.patrolX0 = 3480;
    b.patrolX1 = 3920;
  }
}

export function stageBridgeActionShot(ctx) {
  for (const s of ctx._circularSaws) {
    if (s.patrolX1 >= 3350) {
      s.x = 3412;
      s.spinAngle = 28;
      const pos3 = to3D(s.x + SAW_DISPLAY_W * 0.5, s.y + SAW_DISPLAY_H * 0.5, SAW_Z);
      s.node.position.copy(pos3);
      s.currPos3.copy(pos3);
      if (!s.hasSpinClip) {
        s.node.rotation.z = -THREE.MathUtils.degToRad(28);
      }
    }
  }
  if (ctx._lastStar) {
    ctx._lastStar.node.visible = true;
    ctx._lastStar.node.rotation.y = -0.28;
    updateLastStarHalo(ctx, 1.05);
  }
  for (const c of ctx._coins) {
    if (c.x >= 3560) {
      if (c.spinAction && c.mixer) {
        c.spinAction.reset();
        c.spinAction.enabled = true;
        c.spinAction.play();
        c.spinAction.time = 0;
        c.spinAction.paused = true;
        c.mixer.update(0);
        c.hasSpinClip = false;
      }
      c.node.rotation.y = -0.34;
    }
  }
  syncCoinInstances(ctx);
}
