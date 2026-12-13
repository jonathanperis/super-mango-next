import * as THREE from 'three';
import {
  TILE_SIZE,
  GAME_H,
  FLOOR_Y,
  FLOOR_GAP_W,
  WATER_ART_H,
  FISH_RENDER_H,
  fishSwimY,
} from '../../level/coordinates';
import { ACTOR_Z, GRAVITY } from '../player';
import { LAYER_TERRAIN_SOLID } from '../../physics/layers';
import { to3D, to3DInto, _tmpPos3, rectsIntersect, findAction } from './platforms';

function _clampSpiderAgainstPillars(ctx, sx, svx) {
  const pillars = ctx.physics?.getSolidPillarBoxesPx?.();
  if (!pillars || pillars.length === 0) return { sx, svx };
  const artLeft = sx + SPIDER_ART_X;
  const artRight = artLeft + SPIDER_ART_W;
  const pad = 3;
  for (let i = 0; i < pillars.length; i++) {
    const p = pillars[i];
    if (FLOOR_Y <= p.y) continue;
    if (artRight > p.x - pad && artLeft < p.x + p.w + pad) {
      if (svx > 0) {
        return { sx: p.x - pad - SPIDER_ART_X - SPIDER_ART_W, svx: -Math.abs(svx) };
      }
      return { sx: p.x + p.w + pad - SPIDER_ART_X, svx: Math.abs(svx) };
    }
  }
  return { sx, svx };
}

export const SPIDER_FRAME_W = 64;
export const SPIDER_ART_X = 20;
export const SPIDER_ART_W = 25;
export const SPIDER_ART_H = 10;
export const JSPIDER_JUMP_VY = -200;
export const JSPIDER_GRAVITY = 600;

export const BIRD_FRAME_W = 48;
export const BIRD_ART_X = 17;
export const BIRD_ART_W = 15;
export const BIRD_ART_H = 14;
export const BIRD_WAVE_AMP = 20;
export const BIRD_WAVE_FREQ = 0.015;
export const FBIRD_WAVE_AMP = 15;
export const FBIRD_WAVE_FREQ = 0.025;

export const FISH_RENDER_W = 48;
export const FISH_HITBOX_PAD_X = 16;
export const FISH_HITBOX_PAD_Y = 13;
export const FISH_JUMP_VY = -280;
export const FISH_JUMP_MIN = 1.4;
export const FISH_JUMP_MAX = 3.0;
export const FFISH_JUMP_VY = -420;
export const FFISH_JUMP_MIN = 1.0;
export const FFISH_JUMP_MAX = 2.2;

const DEFEAT_DURATION = 0.42;

function _makeSpiderShadow(ctx) {
  const m = new THREE.Mesh(ctx._shadowGeo, ctx._shadowMat);
  m.name = 'SpiderContactShadow';
  m.renderOrder = 2;
  m.castShadow = false;
  m.receiveShadow = false;
  m.userData.excludeFromAO = true;
  ctx.group.add(m);
  return m;
}

export function placeShadow(shadow, x3, groundY3, z3, heightPx = 0) {
  if (!shadow) return;
  const t = Math.min(1, Math.max(0, heightPx) / 120);
  const s = 1.0 - t * 0.45;
  shadow.position.set(x3, groundY3 + 0.014, z3);
  shadow.scale.set(s, 1, s * 0.78);
}

export function spawnSpiders(ctx, spidersRaw) {
  for (const sItem of spidersRaw) {
    const sx = Number(sItem.x ?? 0);
    const svx = Number(sItem.vx ?? 50);
    const inst = ctx._instantiateAsset('spider', () => makeFallbackSpider(0x36a84c, 0xe02f2a));
    const node = inst.node;
    const walkAct = findAction(inst.actions, 'walk') || findAction(inst.actions, 'idle');
    const defeatAct = findAction(inst.actions, 'defeat');
    if (walkAct) {
      walkAct.setLoop(THREE.LoopRepeat, Infinity);
      walkAct.play();
      walkAct.time = (Number(sItem.frame_index ?? 0) * 0.27) % (walkAct.getClip().duration || 1);
    }
    if (defeatAct) {
      defeatAct.setLoop(THREE.LoopOnce, 1);
      defeatAct.clampWhenFinished = true;
    }

    const initYaw = svx > 0 ? Math.PI - 0.52 : 0.52;
    const pos3 = to3D(sx + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
    node.position.copy(pos3);
    node.rotation.y = initYaw;
    ctx.group.add(node);

    const shadow = _makeSpiderShadow(ctx);
    placeShadow(shadow, pos3.x, pos3.y, ACTOR_Z);

    ctx._spiders.push({
      initX: sx,
      initVx: svx,
      x: sx,
      vx: svx,
      patrolX0: Number(sItem.patrol_x0 ?? sx - 60),
      patrolX1: Number(sItem.patrol_x1 ?? sx + 60),
      phase: Number(sItem.frame_index ?? 0) * 2.0,
      yaw: initYaw,
      alive: true,
      defeatTimer: 0,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      shadow,
      mixer: inst.mixer,
      walkAction: walkAct,
      defeatAction: defeatAct,
    });
  }
}

export function updateSpiders(ctx, dt) {
  for (let i = 0; i < ctx._spiders.length; i++) {
    const s = ctx._spiders[i];
    if (!s.alive) {
      if (s.defeatTimer > 0) {
        s.defeatTimer = Math.max(0, s.defeatTimer - dt);
        const prog = 1 - s.defeatTimer / DEFEAT_DURATION;
        if (!s.defeatAction) {
          s.node.scale.set(1.32, Math.max(0.18, 0.32 * (1 - prog * 0.5)), 1.32);
        }
        if (s.defeatTimer === 0) s.node.visible = false;
      }
      continue;
    }

    s.prevPos3.copy(s.currPos3);
    let sx = s.x + s.vx * dt;
    let svx = s.vx;
    if (svx > 0 && sx + SPIDER_FRAME_W >= s.patrolX1) {
      sx = s.patrolX1 - SPIDER_FRAME_W;
      svx = -svx;
    } else if (svx < 0 && sx <= s.patrolX0) {
      sx = s.patrolX0;
      svx = -svx;
    }

    const artCenter = sx + SPIDER_ART_X + SPIDER_ART_W * 0.5;
    const g = ctx._findGap(artCenter);
    if (g >= 0) {
      const gx = ctx._floorGaps[g];
      if (svx > 0) {
        sx = gx - SPIDER_ART_X - SPIDER_ART_W * 0.5 - 1;
        svx = -Math.abs(svx);
      } else {
        sx = gx + FLOOR_GAP_W - SPIDER_ART_X - SPIDER_ART_W * 0.5 + 1;
        svx = Math.abs(svx);
      }
    }

    const blocked = _clampSpiderAgainstPillars(ctx, sx, svx);
    sx = blocked.sx;
    svx = blocked.svx;

    s.x = sx;
    s.vx = svx;
    s.phase += dt * 15;
    const targetYaw = svx > 0 ? Math.PI - 0.52 : 0.52;
    s.yaw += (targetYaw - s.yaw) * Math.min(1, dt * 12);

    to3DInto(sx + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z, s.currPos3);
    s.node.position.copy(s.currPos3);
    s.node.rotation.y = s.yaw;
    placeShadow(s.shadow, s.currPos3.x, s.currPos3.y, s.currPos3.z);
  }
}

export function spawnJumpingSpiders(ctx, spidersRaw) {
  for (const sItem of spidersRaw) {
    const sx = Number(sItem.x ?? 0);
    const svx = Number(sItem.vx ?? 55);
    const inst = ctx._instantiateAsset('jumping_spider', () => makeFallbackSpider(0x2f4568, 0xff7a1a));
    const node = inst.node;
    const walkAct = findAction(inst.actions, 'walk') || findAction(inst.actions, 'idle');
    const jumpAct = findAction(inst.actions, 'jump');
    const teleAct = findAction(inst.actions, 'telegraph');
    const defeatAct = findAction(inst.actions, 'defeat');
    if (walkAct) {
      walkAct.setLoop(THREE.LoopRepeat, Infinity);
      walkAct.play();
    }
    if (jumpAct) jumpAct.setLoop(THREE.LoopRepeat, Infinity);
    if (teleAct) {
      teleAct.setLoop(THREE.LoopOnce, 1);
      teleAct.clampWhenFinished = true;
    }
    if (defeatAct) {
      defeatAct.setLoop(THREE.LoopOnce, 1);
      defeatAct.clampWhenFinished = true;
    }

    const initYaw = svx > 0 ? Math.PI - 0.52 : 0.52;
    const pos3 = to3D(sx + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
    node.position.copy(pos3);
    node.rotation.y = initYaw;
    ctx.group.add(node);

    const shadow = _makeSpiderShadow(ctx);
    placeShadow(shadow, pos3.x, pos3.y, ACTOR_Z);

    ctx._jumpingSpiders.push({
      initX: sx,
      initVx: svx,
      x: sx,
      y: 0,
      vx: svx,
      vy: 0,
      onGround: true,
      telegraphTimer: 0,
      patrolX0: Number(sItem.patrol_x0 ?? sx - 80),
      patrolX1: Number(sItem.patrol_x1 ?? sx + 80),
      phase: 0,
      yaw: initYaw,
      currentClip: 'walk',
      alive: true,
      defeatTimer: 0,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      shadow,
      mixer: inst.mixer,
      walkAction: walkAct,
      jumpAction: jumpAct,
      telegraphAction: teleAct,
      defeatAction: defeatAct,
    });
  }
}

export function updateJumpingSpiders(ctx, dt) {
  for (let i = 0; i < ctx._jumpingSpiders.length; i++) {
    const s = ctx._jumpingSpiders[i];
    if (!s.alive) {
      if (s.defeatTimer > 0) {
        s.defeatTimer = Math.max(0, s.defeatTimer - dt);
        const prog = 1 - s.defeatTimer / DEFEAT_DURATION;
        if (!s.defeatAction) {
          s.node.scale.set(1.32, Math.max(0.18, 0.32 * (1 - prog * 0.5)), 1.32);
        }
        if (s.defeatTimer === 0) s.node.visible = false;
      }
      continue;
    }

    s.prevPos3.copy(s.currPos3);
    let sx = s.x;
    let svx = s.vx;
    let onG = s.onGround;

    // 0.22s anticipation crouch telegraph right at gap edge before leaping!
    if (s.telegraphTimer > 0) {
      s.telegraphTimer -= dt;
      if (s.telegraphTimer <= 0) {
        s.telegraphTimer = 0;
        s.vy = JSPIDER_JUMP_VY;
        onG = false;
        const jx3 = (sx + SPIDER_ART_X + SPIDER_ART_W * 0.5) / TILE_SIZE;
        ctx.particles?.emitDust(jx3, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 3, 0.58);
        if (ctx._isNearCamera(jx3)) {
          ctx.audio?.playSpiderHop(ctx._audioPan(jx3));
        }
      }
    } else {
      sx = s.x + s.vx * dt;
      if (svx > 0 && sx + SPIDER_FRAME_W >= s.patrolX1) {
        sx = s.patrolX1 - SPIDER_FRAME_W;
        svx = -svx;
      } else if (svx < 0 && sx <= s.patrolX0) {
        sx = s.patrolX0;
        svx = -svx;
      }

      const blocked = _clampSpiderAgainstPillars(ctx, sx, svx);
      sx = blocked.sx;
      svx = blocked.svx;

      const artCenter = sx + SPIDER_ART_X + SPIDER_ART_W * 0.5;
      const g = onG ? ctx._findGap(artCenter) : -1;
      if (g >= 0) {
        const gx = ctx._floorGaps[g];
        if (svx > 0) sx = gx - SPIDER_ART_X - SPIDER_ART_W * 0.5;
        else sx = gx + FLOOR_GAP_W - SPIDER_ART_X - SPIDER_ART_W * 0.5;
        s.telegraphTimer = 0.20;
      }
    }

    if (!onG) {
      s.vy += JSPIDER_GRAVITY * dt;
      s.y += s.vy * dt;
      if (s.y >= 0) {
        s.y = 0;
        s.vy = 0;
        onG = true;
      }
    }

    const wantClip = s.telegraphTimer > 0 ? 'telegraph' : onG ? 'walk' : 'jump';
    if (wantClip !== s.currentClip) {
      const targetAct =
        wantClip === 'telegraph'
          ? s.telegraphAction || s.walkAction
          : wantClip === 'jump'
            ? s.jumpAction || s.walkAction
            : s.walkAction;
      const prevAct =
        s.currentClip === 'telegraph'
          ? s.telegraphAction || s.walkAction
          : s.currentClip === 'jump'
            ? s.jumpAction || s.walkAction
            : s.walkAction;
      if (targetAct && targetAct !== prevAct) {
        targetAct.reset().enabled = true;
        targetAct.setEffectiveWeight(1);
        targetAct.play();
        if (prevAct) prevAct.crossFadeTo(targetAct, 0.08, false);
      }
      s.currentClip = wantClip;
    }

    s.x = sx;
    s.vx = svx;
    s.onGround = onG;
    s.phase += dt * 16;
    const targetYaw = svx > 0 ? Math.PI - 0.52 : 0.52;
    s.yaw += (targetYaw - s.yaw) * Math.min(1, dt * 12);

    to3DInto(sx + SPIDER_ART_X + SPIDER_ART_W * 0.5, FLOOR_Y + s.y, ACTOR_Z, s.currPos3);
    s.node.position.copy(s.currPos3);
    s.node.rotation.y = s.yaw;
    placeShadow(s.shadow, s.currPos3.x, (GAME_H - FLOOR_Y) / TILE_SIZE, s.currPos3.z, -s.y);

    if (s.telegraphTimer > 0) {
      s.node.scale.set(1.16, 0.78, 1.16);
    } else if (!s.jumpAction) {
      s.node.scale.set(onG ? 1 : 0.92, onG ? 1 : 1.12, onG ? 1 : 0.92);
    } else {
      s.node.scale.set(1, 1, 1);
    }
  }
}

export function spawnBirds(ctx, birdsRaw, isFaster) {
  const assetKey = isFaster ? 'faster_bird' : 'bird';
  const targetArr = isFaster ? ctx._fasterBirds : ctx._birds;
  const waveAmp = isFaster ? FBIRD_WAVE_AMP : BIRD_WAVE_AMP;
  const waveFreq = isFaster ? FBIRD_WAVE_FREQ : BIRD_WAVE_FREQ;

  for (const bItem of birdsRaw) {
    const bx = Number(bItem.x ?? 100);
    const baseY = Number(bItem.base_y ?? 60);
    const bvx = Number(bItem.vx ?? (isFaster ? -80 : 45));
    const inst = ctx._instantiateAsset(assetKey, () =>
      makeFallbackBird(isFaster ? 0xd438a8 : 0xf28c28)
    );
    const node = inst.node;

    const flyAct = findAction(inst.actions, 'fly') || Object.values(inst.actions)[0];
    const chirpAct = findAction(inst.actions, 'chirp');
    const defeatAct = findAction(inst.actions, 'defeat');
    if (flyAct) {
      flyAct.setLoop(THREE.LoopRepeat, Infinity);
      flyAct.setEffectiveTimeScale(isFaster ? 1.35 : 1.0);
      flyAct.play();
      flyAct.time = (Number(bItem.frame_index ?? 0) * 0.19) % (flyAct.getClip().duration || 1);
    }
    if (chirpAct) chirpAct.setLoop(THREE.LoopOnce, 1);
    if (defeatAct) {
      defeatAct.setLoop(THREE.LoopOnce, 1);
      defeatAct.clampWhenFinished = true;
    }

    const by = baseY + Math.sin(bx * waveFreq) * waveAmp;
    const initYaw = bvx > 0 ? Math.PI - 0.34 : 0.34;
    const pos3 = to3D(bx + BIRD_ART_X + BIRD_ART_W * 0.5, by + BIRD_ART_H * 0.5, ACTOR_Z);
    node.position.copy(pos3);
    node.rotation.y = initYaw;
    ctx.group.add(node);

    targetArr.push({
      initX: bx,
      initVx: bvx,
      x: bx,
      baseY,
      vx: bvx,
      patrolX0: Number(bItem.patrol_x0 ?? 0),
      patrolX1: Number(bItem.patrol_x1 ?? 600),
      yaw: initYaw,
      alive: true,
      defeatTimer: 0,
      defeatVy: 0,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      mixer: inst.mixer,
      flyAction: flyAct,
      chirpAction: chirpAct,
      defeatAction: defeatAct,
    });
  }
}

export function updateBirds(ctx, arr, isFaster, dt) {
  const waveAmp = isFaster ? FBIRD_WAVE_AMP : BIRD_WAVE_AMP;
  const waveFreq = isFaster ? FBIRD_WAVE_FREQ : BIRD_WAVE_FREQ;

  for (let i = 0; i < arr.length; i++) {
    const b = arr[i];
    if (!b.alive) {
      if (b.defeatTimer > 0) {
        b.defeatTimer = Math.max(0, b.defeatTimer - dt);
        b.defeatVy -= 9.5 * dt;
        b.currPos3.y += b.defeatVy * dt;
        b.node.position.copy(b.currPos3);
        b.node.rotation.z += 9.0 * dt;
        if (b.defeatTimer === 0) b.node.visible = false;
      }
      continue;
    }

    b.prevPos3.copy(b.currPos3);
    let bx = b.x + b.vx * dt;
    let bvx = b.vx;
    if (bvx > 0 && bx + BIRD_FRAME_W >= b.patrolX1) {
      bx = b.patrolX1 - BIRD_FRAME_W;
      bvx = -bvx;
    } else if (bvx < 0 && bx <= b.patrolX0) {
      bx = b.patrolX0;
      bvx = -bvx;
    }
    b.x = bx;
    b.vx = bvx;

    const by = b.baseY + Math.sin(bx * waveFreq) * waveAmp;
    const targetYaw = bvx > 0 ? Math.PI - 0.34 : 0.34;
    b.yaw += (targetYaw - b.yaw) * Math.min(1, dt * 12);

    const dyDx = Math.cos(bx * waveFreq) * waveAmp * waveFreq;
    const pitch = Math.max(-0.32, Math.min(0.32, -dyDx * Math.sign(bvx) * 0.6));
    to3DInto(bx + BIRD_ART_X + BIRD_ART_W * 0.5, by + BIRD_ART_H * 0.5, ACTOR_Z, b.currPos3);
    b.node.position.copy(b.currPos3);
    b.node.rotation.set(0, b.yaw, pitch);

    b.chirpTimer = (b.chirpTimer ?? ctx._randRange(1.8, 4.8)) - dt;
    if (b.chirpTimer <= 0) {
      b.chirpTimer = ctx._randRange(3.6, 6.8);
      if (ctx._isNearCamera(b.currPos3.x, 5.8)) {
        ctx.audio?.playBirdChirp(ctx._audioPan(b.currPos3.x));
        if (b.chirpAction) {
          b.chirpAction.reset().setEffectiveWeight(0.85).play();
        }
      }
    }
  }
}

export function spawnFish(ctx, fishRaw, isFaster) {
  const assetKey = isFaster ? 'faster_fish' : 'fish';
  const targetArr = isFaster ? ctx._fasterFish : ctx._fish;
  const waterY = fishSwimY();
  const jMin = isFaster ? FFISH_JUMP_MIN : FISH_JUMP_MIN;
  const jMax = isFaster ? FFISH_JUMP_MAX : FISH_JUMP_MAX;

  for (const fItem of fishRaw) {
    const fx = Number(fItem.x ?? 600);
    const fvx = Number(fItem.vx ?? (isFaster ? 120 : 70));
    const inst = ctx._instantiateAsset(assetKey, () =>
      makeFallbackFish(isFaster ? 0x2672e0 : 0x7a3cc9)
    );
    const node = inst.node;

    const swimAct = findAction(inst.actions, 'swim') || Object.values(inst.actions)[0];
    const breachAct = findAction(inst.actions, 'breach');
    if (swimAct) {
      swimAct.setLoop(THREE.LoopRepeat, Infinity);
      swimAct.setEffectiveTimeScale(isFaster ? 1.35 : 1.0);
      swimAct.play();
    }
    if (breachAct) breachAct.setLoop(THREE.LoopOnce, 1);

    const initYaw = fvx > 0 ? Math.PI - 0.32 : 0.32;
    const waters = ctx.physics?.getWaterVolumes?.() || [];
    let p0 = Number(fItem.patrol_x0 ?? 400);
    let p1 = Number(fItem.patrol_x1 ?? 900);
    let boundFx = fx;
    if (waters.length > 0) {
      // Bind fish strictly inside its assigned WaterVolume floor gap (zero solid-ground clipping!)
      let bestW = waters[0];
      let bestDist = Infinity;
      for (let wi = 0; wi < waters.length; wi++) {
        const w = waters[wi];
        if (w.x0Px <= 0 && waters.length > 1) continue;
        const d = Math.abs(w.centerXPx - (fx + FISH_RENDER_W * 0.5));
        if (d < bestDist) {
          bestDist = d;
          bestW = w;
        }
      }
      const centerMin = bestW.x0Px + 8;
      const centerMax = bestW.x1Px - 8;
      p0 = centerMin - FISH_RENDER_W * 0.5;
      p1 = centerMax + FISH_RENDER_W * 0.5;
      boundFx = Math.max(p0, Math.min(p1 - FISH_RENDER_W, bestW.centerXPx - FISH_RENDER_W * 0.5));
    }

    const pos3 = to3D(boundFx + FISH_RENDER_W * 0.5, waterY + 22.5, ACTOR_Z);
    node.position.copy(pos3);
    node.rotation.order = 'YXZ';
    node.rotation.set(0, initYaw, 0);
    ctx.group.add(node);

    targetArr.push({
      initX: boundFx,
      initVx: fvx,
      x: boundFx,
      y: waterY,
      waterY,
      vx: fvx,
      vy: 0,
      patrolX0: p0,
      patrolX1: p1,
      jumpTimer: ctx._randRange(jMin, jMax),
      telegraphSent: false,
      yaw: initYaw,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      mixer: inst.mixer,
      breachAction: breachAct,
    });
  }
}

export function updateFish(ctx, arr, isFaster, dt) {
  const jVy = isFaster ? FFISH_JUMP_VY : FISH_JUMP_VY;
  const jMin = isFaster ? FFISH_JUMP_MIN : FISH_JUMP_MIN;
  const jMax = isFaster ? FFISH_JUMP_MAX : FISH_JUMP_MAX;

  for (let i = 0; i < arr.length; i++) {
    const f = arr[i];
    f.prevPos3.copy(f.currPos3);
    const wasInWater = f.y >= f.waterY && f.vy === 0;
    if (wasInWater) {
      f.jumpTimer -= dt;
      // 0.35s pre-breach water surface bubble telegraph!
      if (f.jumpTimer <= 0.35 && f.jumpTimer > 0 && !f.telegraphSent) {
        f.telegraphSent = true;
        const surfPos = to3DInto(f.x + FISH_RENDER_W * 0.5, GAME_H - WATER_ART_H, ACTOR_Z, _tmpPos3);
        if (ctx._isNearCamera(surfPos.x, 8.5)) {
          ctx.particles?.emitWaterBubbles(surfPos.x, surfPos.y, surfPos.z, 5);
        }
      }
      if (f.jumpTimer <= 0) {
        f.vy = jVy;
        f.jumpTimer = ctx._randRange(jMin, jMax);
        f.telegraphSent = false;
        const splashPos = to3DInto(f.x + FISH_RENDER_W * 0.5, GAME_H - WATER_ART_H, ACTOR_Z, _tmpPos3);
        if (ctx._isNearCamera(splashPos.x, 12)) {
          ctx.particles?.emitSplash(splashPos.x, splashPos.y, splashPos.z, 9);
          ctx.particles?.emitWaterRipple(splashPos.x, splashPos.y, splashPos.z, 2, 0.62);
        }
        if (f.breachAction) f.breachAction.reset().setEffectiveWeight(0.9).play();
        if (ctx._isNearCamera(splashPos.x)) {
          ctx.audio?.playFishBreach(ctx._audioPan(splashPos.x));
        }
      }
    }

    let fx = f.x + f.vx * dt;
    let fvx = f.vx;
    if (fvx > 0 && fx + FISH_RENDER_W >= f.patrolX1) {
      fx = f.patrolX1 - FISH_RENDER_W;
      fvx = -fvx;
    } else if (fvx < 0 && fx <= f.patrolX0) {
      fx = f.patrolX0;
      fvx = -fvx;
    }
    if (fx < 0) {
      fx = 0;
      fvx = Math.abs(fvx);
    } else if (fx > ctx._worldW - FISH_RENDER_W) {
      fx = ctx._worldW - FISH_RENDER_W;
      fvx = -Math.abs(fvx);
    }

    if (f.y < f.waterY || f.vy !== 0) {
      f.vy += GRAVITY * dt;
      f.y += f.vy * dt;
      if (f.y >= f.waterY) {
        f.y = f.waterY;
        f.vy = 0;
        const splashPos = to3DInto(fx + FISH_RENDER_W * 0.5, GAME_H - WATER_ART_H, ACTOR_Z, _tmpPos3);
        if (ctx._isNearCamera(splashPos.x, 12)) {
          ctx.particles?.emitSplash(splashPos.x, splashPos.y, splashPos.z, 9);
          ctx.particles?.emitWaterRipple(splashPos.x, splashPos.y, splashPos.z, 2, 0.68);
        }
        if (ctx._isNearCamera(splashPos.x)) {
          ctx.audio?.playSplash(0.8, ctx._audioPan(splashPos.x));
        }
      }
    }

    f.x = fx;
    f.vx = fvx;
    const targetYaw = fvx > 0 ? Math.PI - 0.32 : 0.32;
    f.yaw += (targetYaw - f.yaw) * Math.min(1, dt * 10);

    to3DInto(fx + FISH_RENDER_W * 0.5, f.y + 22.5, ACTOR_Z, f.currPos3);
    // True 3D ballistic pitch for -X-facing fish.glb:
    // ascending (-f.vy > 0) => pitchUp > 0 => local rz = -pitchUp rotates -X nose UPWARD;
    // diving (-f.vy < 0) => pitchUp < 0 => local rz = -pitchUp rotates -X nose DOWNWARD!
    const isAirborne = f.y < f.waterY - 0.5 || Math.abs(f.vy) > 1;
    const pitchUp = isAirborne
      ? Math.max(-1.12, Math.min(1.12, Math.atan2(-f.vy, Math.max(58, Math.abs(f.vx)))))
      : 0;
    f.node.position.copy(f.currPos3);
    f.node.rotation.set(0, f.yaw, -pitchUp);
  }
}

export function resetEnemiesInPlace(ctx) {
  for (const s of ctx._spiders) {
    s.x = s.initX;
    s.vx = s.initVx;
    s.alive = true;
    s.defeatTimer = 0;
    s.node.visible = true;
    s.node.scale.set(1, 1, 1);
    s.shadow.visible = true;
    if (s.walkAction) {
      s.mixer?.stopAllAction();
      s.walkAction.reset().play();
    }
  }
  for (const s of ctx._jumpingSpiders) {
    s.x = s.initX;
    s.y = 0;
    s.vx = s.initVx;
    s.vy = 0;
    s.onGround = true;
    s.telegraphTimer = 0;
    s.alive = true;
    s.defeatTimer = 0;
    s.currentClip = 'walk';
    s.node.visible = true;
    s.node.scale.set(1, 1, 1);
    s.shadow.visible = true;
    if (s.walkAction) {
      s.mixer?.stopAllAction();
      s.walkAction.reset().play();
    }
  }
  for (const b of [...ctx._birds, ...ctx._fasterBirds]) {
    b.x = b.initX;
    b.vx = b.initVx;
    b.alive = true;
    b.defeatTimer = 0;
    b.defeatVy = 0;
    b.node.visible = true;
    b.node.scale.set(1, 1, 1);
    if (b.flyAction) {
      b.mixer?.stopAllAction();
      b.flyAction.reset().play();
    }
  }
}

function _defeatEnemy(ctx, enemy, player, kind, box) {
  enemy.alive = false;
  enemy.defeatTimer = DEFEAT_DURATION;
  if (enemy.shadow) enemy.shadow.visible = false;
  if (enemy.defeatAction) {
    enemy.mixer?.stopAllAction();
    enemy.defeatAction.reset().setEffectiveWeight(1).play();
  }
  if (kind === 'bird') {
    enemy.defeatVy = 1.8;
  }

  ctx._stompCombo = Math.min(8, (ctx._stompCombo || 0) + 1);
  const combo = ctx._stompCombo;
  const points = combo >= 4 ? 800 : combo === 3 ? 400 : combo === 2 ? 200 : 100;
  const pos3 = enemy.currPos3 || to3D(box.x + box.w * 0.5, box.y + box.h * 0.5, ACTOR_Z);

  ctx.particles?.emitStompPop(pos3.x, pos3.y, ACTOR_Z, combo);
  const label = combo >= 4 ? '×4 SUPER!' : combo > 1 ? `×${combo} +${points}` : `+${points}`;
  const col = combo >= 3 ? '#ff85ea' : combo === 2 ? '#68f0ff' : '#ffe85c';
  ctx.particles?.emitPopup(pos3.x, pos3.y + 0.22, ACTOR_Z, label, col, combo > 1 ? 1.15 : 1.0);
  ctx.audio?.playStomp?.(combo, ctx._audioPan(pos3.x));
  player.applyStompBounce?.();
  ctx.callbacks.onEnemyStomped?.(combo, points, pos3);
}

/**
 * Checks stomp-bounce combat first (descending Mango over spiders/birds),
 * then falls back to enemy contact damage if not a clean top stomp.
 */
export function testEnemyCollisions(ctx, player, phit) {
  const feetY = player.getFeetY();
  const isStomping = !player.onGround && (player.vy > 25 || player.isGroundPounding);

  // 1. Spiders (stompable!)
  for (let i = 0; i < ctx._spiders.length; i++) {
    const s = ctx._spiders[i];
    if (!s.alive) continue;
    const box = {
      x: s.x + SPIDER_ART_X,
      y: FLOOR_Y - SPIDER_ART_H,
      w: SPIDER_ART_W,
      h: SPIDER_ART_H,
    };
    const stompBox = { x: box.x - 4, y: box.y - 10, w: box.w + 8, h: box.h + 10 };
    if (isStomping && rectsIntersect(phit, stompBox) && (feetY <= box.y + box.h * 0.85 || player.isGroundPounding)) {
      _defeatEnemy(ctx, s, player, 'spider', box);
      return true;
    }
    if (player.hurtTimer <= 0 && rectsIntersect(phit, box)) {
      ctx.callbacks.onPlayerDamaged?.(box.x + box.w * 0.5, box.y + box.h * 0.5, 'spider');
      return true;
    }
  }

  // 2. Jumping Spiders (stompable!)
  for (let i = 0; i < ctx._jumpingSpiders.length; i++) {
    const js = ctx._jumpingSpiders[i];
    if (!js.alive) continue;
    const box = {
      x: js.x + SPIDER_ART_X,
      y: FLOOR_Y - SPIDER_ART_H + js.y,
      w: SPIDER_ART_W,
      h: SPIDER_ART_H,
    };
    const stompBox = { x: box.x - 4, y: box.y - 10, w: box.w + 8, h: box.h + 10 };
    if (isStomping && rectsIntersect(phit, stompBox) && (feetY <= box.y + box.h * 0.85 || player.isGroundPounding)) {
      _defeatEnemy(ctx, js, player, 'spider', box);
      return true;
    }
    if (player.hurtTimer <= 0 && rectsIntersect(phit, box)) {
      ctx.callbacks.onPlayerDamaged?.(box.x + box.w * 0.5, box.y + box.h * 0.5, 'jumping_spider');
      return true;
    }
  }

  // 3. Birds & Faster Birds (stompable!)
  const birdGroups = [
    [ctx._birds, BIRD_WAVE_FREQ, BIRD_WAVE_AMP, 'bird'],
    [ctx._fasterBirds, FBIRD_WAVE_FREQ, FBIRD_WAVE_AMP, 'faster_bird'],
  ];
  for (const [arr, freq, amp, tag] of birdGroups) {
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (!b.alive) continue;
      const by = b.baseY + Math.sin(b.x * freq) * amp;
      const box = { x: b.x + BIRD_ART_X, y: by, w: BIRD_ART_W, h: BIRD_ART_H };
      const stompBox = { x: box.x - 4, y: box.y - 8, w: box.w + 8, h: box.h + 8 };
      if (isStomping && rectsIntersect(phit, stompBox) && (feetY <= box.y + box.h * 0.82 || player.isGroundPounding)) {
        _defeatEnemy(ctx, b, player, 'bird', box);
        return true;
      }
      if (player.hurtTimer <= 0 && rectsIntersect(phit, box)) {
        ctx.callbacks.onPlayerDamaged?.(box.x + box.w * 0.5, box.y + box.h * 0.5, tag);
        return true;
      }
    }
  }

  // 4. Fish & Faster Fish (contact damage)
  if (player.hurtTimer <= 0) {
    for (const arr of [ctx._fish, ctx._fasterFish]) {
      for (let i = 0; i < arr.length; i++) {
        const f = arr[i];
        const box = {
          x: f.x + FISH_HITBOX_PAD_X,
          y: f.y + FISH_HITBOX_PAD_Y,
          w: FISH_RENDER_W - 2 * FISH_HITBOX_PAD_X,
          h: FISH_RENDER_H - FISH_HITBOX_PAD_Y - 16,
        };
        if (rectsIntersect(phit, box)) {
          ctx.callbacks.onPlayerDamaged?.(box.x + box.w * 0.5, box.y + box.h * 0.5, 'fish');
          return true;
        }
      }
    }
  }

  return false;
}

export function interpolateEnemies(ctx, alpha) {
  const lists = [ctx._spiders, ctx._jumpingSpiders, ctx._birds, ctx._fasterBirds, ctx._fish, ctx._fasterFish];
  for (const arr of lists) {
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (e.alive === false || !e.prevPos3 || !e.currPos3) continue;
      e.node.position.lerpVectors(e.prevPos3, e.currPos3, alpha);
    }
  }
}

export function makeFallbackSpider(shellColor, legColor) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.24, 16, 12),
    new THREE.MeshStandardMaterial({ color: shellColor, roughness: 0.34 })
  );
  body.position.y = 0.20;
  g.add(body);
  const lmat = new THREE.MeshStandardMaterial({ color: legColor, roughness: 0.3 });
  for (const side of [-0.22, 0.22]) {
    for (let k = -1; k <= 1; k++) {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.18, 4, 8), lmat);
      leg.position.set(k * 0.14, 0.13, side);
      g.add(leg);
    }
  }
  return g;
}

export function makeFallbackBird(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.28 });
  g.add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 12), mat));
  return g;
}

export function makeFallbackFish(color) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.24 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 12), mat);
  body.scale.set(1.25, 0.9, 0.72);
  g.add(body);
  return g;
}
