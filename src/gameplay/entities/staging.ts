import * as THREE from 'three';
import { FLOOR_Y, SAW_DISPLAY_H } from '../../level/coordinates';
import { ACTOR_Z, PILLAR_TOP_Z } from '../player';
import { SAW_Z, to3D } from './platforms';
import { updateLastStarHalo } from './collectibles';
import { SPIDER_ART_X, SPIDER_ART_W, placeShadow } from './enemies';
import { SAW_DISPLAY_W } from './hazards';

export function stageConceptShowcase(ctx) {
  for (const s of ctx._circularSaws) s.node.visible = false;
  for (const sb of ctx._spikeBlocks) sb.node.visible = false;
  for (const bp of ctx._bouncepads) {
    if (bp.x >= 1300) bp.node.visible = false;
  }
  for (const b of [...ctx._birds, ...ctx._fasterBirds]) b.node.visible = false;
  for (const cp of ctx._checkpoints) cp.node.visible = false;

  if (ctx._spiders.length > 0) {
    const heroSpider = ctx._spiders[0];
    const pos3 = to3D(1504, 172, PILLAR_TOP_Z);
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
    { wx: 1412, wy: 106, yaw: -0.48 },
    { wx: 1444, wy: 106, yaw: -0.44 },
    { wx: 1474, wy: 124, yaw: -0.40 },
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
    if (ctx._coins[i].x >= 1200) ctx._coins[i].node.visible = false;
  }

  if (ctx._lastStar) {
    ctx._lastStar.node.visible = false;
    if (ctx._lastStar.haloGroup) ctx._lastStar.haloGroup.visible = false;
  }
}

export function stageStartShot(ctx) {
  if (ctx._jumpingSpiders.length > 0) {
    const js = ctx._jumpingSpiders[0];
    js.x = 198.5;
    js.y = 0;
    js.vx = -55;
    js.onGround = true;
    js.telegraphTimer = 0;
    js.yaw = 0.62;
    const pos3 = to3D(js.x + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
    js.node.position.copy(pos3);
    js.currPos3.copy(pos3);
    js.node.rotation.set(0, js.yaw, 0);
    js.node.scale.set(1, 1, 1);
    placeShadow(js.shadow, pos3.x, pos3.y, pos3.z, 0);
    if (js.walkAction && js.mixer) {
      js.mixer.stopAllAction();
      js.walkAction.reset();
      js.walkAction.enabled = true;
      js.walkAction.setEffectiveWeight(1);
      js.walkAction.play();
      const dur = js.walkAction.getClip().duration || 1;
      js.walkAction.time = dur * 0.25;
      js.walkAction.paused = true;
      js.mixer.update(0);
    }
  }
}

export function stageScreen2Shot(ctx) {
  if (ctx._spiders.length > 0) {
    const sp = ctx._spiders[0];
    sp.x = 638;
    const pos3 = to3D(sp.x + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
    sp.node.position.copy(pos3);
    sp.currPos3.copy(pos3);
    placeShadow(sp.shadow, pos3.x, pos3.y, pos3.z);
    sp.node.rotation.set(0, 0.68, 0);
    if (sp.walkAction) {
      const dur = sp.walkAction.getClip().duration || 1;
      sp.walkAction.time = dur * 0.25;
      sp.mixer?.update(0);
    }
  }
}

export function setupAnimStripActors(ctx) {
  if (ctx._spiders.length > 0) {
    const sp = ctx._spiders[0];
    sp.x = 1510;
    sp.vx = -62;
    sp.patrolX0 = 1445;
    sp.patrolX1 = 1580;
    sp.yaw = 0.56;
    const pos3 = to3D(sp.x + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
    sp.node.position.copy(pos3);
    sp.currPos3.copy(pos3);
    sp.node.rotation.y = sp.yaw;
    placeShadow(sp.shadow, pos3.x, pos3.y, pos3.z);
  }
  if (ctx._birds.length > 1) {
    const b = ctx._birds[1];
    b.x = 1455;
    b.baseY = 40;
    b.vx = -72;
    b.patrolX0 = 1220;
    b.patrolX1 = 1580;
  }
  for (const s of ctx._circularSaws) {
    if (s.patrolX1 >= 1350) {
      s.x = 1440;
      s.direction = -1;
    }
  }
}

export function stageBridgeActionShot(ctx) {
  for (const s of ctx._circularSaws) {
    if (s.patrolX1 >= 1350) {
      s.x = 1368;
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
    if (c.x >= 1200) {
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
}
