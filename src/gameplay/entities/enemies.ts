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
import { ACTOR_Z, BOUNCEPAD_ART_W, BOUNCEPAD_ART_X, GRAVITY } from '../player';
import { LAYER_PLATFORM_SOLID } from '../../physics/layers';
import {
  to3D,
  to3DInto,
  _tmpPos3,
  rectsIntersect,
  findAction,
  isNearVisual,
  WATER_ACTOR_Z,
  convertHierarchyToClay,
  CLAY_PRESET_ENEMY,
} from './platforms';
import { applyStylizedClayShading } from '../../render/dioramaScene';

export const SPIDER_FRAME_W = 64;
export const SPIDER_ART_X = 16;
export const SPIDER_ART_W = 32;
export const SPIDER_ART_H = 22;
export const JSPIDER_GRAVITY = 600;
const SPIDER_GAP_MARGIN = 14;
const SPIDER_BOUNCEPAD_PAD = 18;
const SPIDER_BUD_PAD = 18;
const SPIDER_TURN_ANTICIPATION = 0.11;
const ENEMY_Z_TOLERANCE = 0.48;

// Module-level reusable scratch collision boxes (zero per-frame GC allocations!)
const _tmpEnemyBox = { x: 0, y: 0, w: 0, h: 0 };
const _tmpStompBox = { x: 0, y: 0, w: 0, h: 0 };
const _tmpHurtBox = { x: 0, y: 0, w: 0, h: 0 };

export const BIRD_FRAME_W = 48;
export const BIRD_ART_X = 17;
export const BIRD_ART_W = 15;
export const BIRD_ART_H = 14;
export const BIRD_WAVE_AMP = 20;
export const BIRD_WAVE_FREQ = 0.015;
export const FBIRD_WAVE_AMP = 15;
export const FBIRD_WAVE_FREQ = 0.025;

export const FISH_RENDER_W = 48;
export const FISH_HITBOX_PAD_X = 12;
export const FISH_HITBOX_PAD_Y = 13;
export const FISH_JUMP_VY = -430;
export const FISH_JUMP_MIN = 1.6;
export const FISH_JUMP_MAX = 2.8;
export const FFISH_JUMP_VY = -520;
export const FFISH_JUMP_MIN = 1.2;
export const FFISH_JUMP_MAX = 2.2;
const FISH_TELEGRAPH_LEAD = 0.55;

const DEFEAT_DURATION = 0.42;

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

function _findGapWithMargin(ctx, cx: number, margin: number): number {
  const gaps = ctx._floorGaps || [];
  for (let i = 0; i < gaps.length; i++) {
    const gx = gaps[i];
    if (cx + margin >= gx && cx - margin <= gx + FLOOR_GAP_W) return i;
  }
  return -1;
}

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

function _trackDisposable(ctx: any, item: { dispose?: () => void } | null | undefined) {
  if (!item?.dispose) return;
  if (!ctx._levelDisposables) ctx._levelDisposables = [];
  ctx._levelDisposables.push(item);
}

function _recolorSpiderShellBeetleTeal(node: THREE.Object3D, ctx: any) {
  const tealDark = new THREE.Color(0x136a7a);
  const tealBright = new THREE.Color(0x2eb6c9);
  const tmp = new THREE.Color();
  node.traverse((obj: any) => {
    if (!obj || (!obj.isMesh && !obj.isSkinnedMesh) || !obj.geometry) return;
    const matName = String(obj.material?.name || '').toLowerCase();
    if (matName.includes('eyecatch')) return;
    const colAttr = obj.geometry.getAttribute?.('color');
    const posAttr = obj.geometry.getAttribute?.('position');
    if (!colAttr || !posAttr) return;

    const clonedGeo = obj.geometry.clone();
    _trackDisposable(ctx, clonedGeo);
    const col = clonedGeo.getAttribute('color');
    const pos = clonedGeo.getAttribute('position');
    let maxY = -Infinity;
    let minY = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const ySpan = Math.max(0.05, maxY - minY);
    for (let i = 0; i < col.count; i++) {
      const r = col.getX(i);
      const g = col.getY(i);
      const b = col.getZ(i);
      // Beetle carapace in spider.glb is grass-green dominant (g > r * 1.22 && b < g * 0.95)
      if (g > r * 1.22 && g > 0.10 && b < g * 0.95) {
        const hFrac = Math.min(1, Math.max(0, (pos.getY(i) - minY) / ySpan));
        tmp.lerpColors(tealDark, tealBright, 0.25 + hFrac * 0.75);
        col.setXYZ(i, tmp.r, tmp.g, tmp.b);
      }
    }
    col.needsUpdate = true;
    obj.geometry = clonedGeo;
  });
}

function _styleEnemyNode(
  ctx: any,
  node: THREE.Object3D,
  clayOpts = CLAY_PRESET_ENEMY,
  cachePrefix = 'enemy'
) {
  if (!ctx._enemyClayMatCache) ctx._enemyClayMatCache = new Map<string, THREE.Material>();
  node.traverse((obj: any) => {
    if (!obj || (!obj.isMesh && !obj.isSkinnedMesh) || !obj.material) return;
    const applyOne = (srcMat: THREE.Material): THREE.Material => {
      const lower = String(srcMat.name || '').toLowerCase();
      if (lower.includes('eyecatch')) return srcMat;
      const cacheKey = `${cachePrefix}:${srcMat.uuid}`;
      let nextMat = ctx._enemyClayMatCache.get(cacheKey);
      if (!nextMat) {
        const tmpRoot = new THREE.Group();
        const dummy = new THREE.Mesh(undefined, srcMat);
        tmpRoot.add(dummy);
        convertHierarchyToClay(tmpRoot, clayOpts, undefined, false);
        nextMat = dummy.material as THREE.Material;
        ctx._enemyClayMatCache.set(cacheKey, nextMat);
        _trackDisposable(ctx, nextMat);
      }
      return nextMat;
    };
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m: THREE.Material) => (m ? applyOne(m) : m));
    } else {
      obj.material = applyOne(obj.material);
    }
  });
}

export function spawnSpiders(ctx, spidersRaw) {
  for (const sItem of spidersRaw) {
    const sx = Number(sItem.x ?? 0);
    const svx = Number(sItem.vx ?? 50);
    const inst = ctx._instantiateAsset('spider', () => makeFallbackSpider(0x1b8b9e, 0xe02f2a));
    const node = inst.node;
    if (!inst.isFallback) {
      _recolorSpiderShellBeetleTeal(node, ctx);
    }
    _styleEnemyNode(ctx, node, CLAY_PRESET_ENEMY, 'spider');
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
    const centerOff = SPIDER_ART_X + SPIDER_ART_W * 0.5;
    const startCenter = sx + centerOff;
    let groundY = FLOOR_Y;
    let p0 = Number(sItem.patrol_x0 ?? sx - 60);
    let p1 = Number(sItem.patrol_x1 ?? sx + 60);
    const terraces = (ctx.physics?.getSolidPillarBoxesPx?.() || []).filter((b: any) => b.surface === 'terrace');
    for (const t of terraces) {
      if (startCenter >= t.x && startCenter <= t.x + t.w) {
        groundY = t.y;
        p0 = Math.max(p0, t.x + 12 - centerOff);
        p1 = Math.min(p1, t.x + t.w - 12 - centerOff + SPIDER_FRAME_W);
        break;
      }
    }

    const pos3 = to3D(startCenter, groundY, ACTOR_Z);
    const hitGroundY = ctx.physics?.raycastGroundY?.(pos3.x, pos3.y + 2.5, ACTOR_Z);
    if (typeof hitGroundY === 'number') {
      pos3.y = hitGroundY;
      groundY = GAME_H - hitGroundY * TILE_SIZE;
    }
    node.position.copy(pos3);
    node.rotation.y = initYaw;
    ctx.group.add(node);

    const shadow = _makeSpiderShadow(ctx);
    placeShadow(shadow, pos3.x, pos3.y, ACTOR_Z);

    ctx._spiders.push({
      initX: sx,
      initVx: svx,
      x: sx,
      groundY,
      vx: svx,
      patrolX0: p0,
      patrolX1: p1,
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
        if (s.stompFlashTimer > 0) {
          s.stompFlashTimer = Math.max(0, s.stompFlashTimer - dt);
          const k = s.stompFlashTimer / 0.055;
          s.node.scale.set(1 + 0.36 * k, Math.max(0.42, 1 - 0.58 * k), 1 + 0.36 * k);
        } else if (!s.defeatAction) {
          s.node.scale.set(1.32, Math.max(0.18, 0.32 * (1 - prog * 0.5)), 1.32);
        } else {
          s.node.scale.set(1, 1, 1);
        }
        if (s.defeatTimer === 0) s.node.visible = false;
      }
      continue;
    }

    s.prevPos3.copy(s.currPos3);
    const centerOff = SPIDER_ART_X + SPIDER_ART_W * 0.5;
    const sGroundY = s.groundY ?? FLOOR_Y;
    let sx = s.x;
    let svx = s.vx;
    let turned = false;

    if ((s.turnTimer ?? 0) > 0) {
      s.turnTimer = Math.max(0, s.turnTimer - dt);
    } else {
      sx = s.x + s.vx * dt;
      if (svx > 0 && sx + SPIDER_FRAME_W >= s.patrolX1) {
        sx = s.patrolX1 - SPIDER_FRAME_W;
        svx = -svx;
        turned = true;
      } else if (svx < 0 && sx <= s.patrolX0) {
        sx = s.patrolX0;
        svx = -svx;
        turned = true;
      }

      let artCenter = sx + centerOff;
      const g = _findGapWithMargin(ctx, artCenter, SPIDER_GAP_MARGIN);
      if (g >= 0) {
        const gx = ctx._floorGaps[g];
        if (svx > 0) {
          sx = gx - SPIDER_GAP_MARGIN - centerOff - 0.5;
          svx = -Math.abs(svx);
        } else {
          sx = gx + FLOOR_GAP_W + SPIDER_GAP_MARGIN - centerOff + 0.5;
          svx = Math.abs(svx);
        }
        artCenter = sx + centerOff;
        turned = true;
      }

      // Turn cleanly outside bouncepad bases so regular spiders never walk through springs
      const bps = ctx._bouncepads || [];
      for (let bi = 0; bi < bps.length; bi++) {
        const bp = bps[bi];
        const bpLeft = bp.x + BOUNCEPAD_ART_X;
        const bpRight = bpLeft + BOUNCEPAD_ART_W;
        if (svx > 0 && artCenter + SPIDER_BOUNCEPAD_PAD >= bpLeft && artCenter < bpRight) {
          sx = bpLeft - SPIDER_BOUNCEPAD_PAD - centerOff - 0.5;
          svx = -Math.abs(svx);
          artCenter = sx + centerOff;
          turned = true;
          break;
        } else if (svx < 0 && artCenter - SPIDER_BOUNCEPAD_PAD <= bpRight && artCenter > bpLeft) {
          sx = bpRight + SPIDER_BOUNCEPAD_PAD - centerOff + 0.5;
          svx = Math.abs(svx);
          artCenter = sx + centerOff;
          turned = true;
          break;
        }
      }

      // Turn cleanly outside active Whimsy Buds on the floor so spiders never clip through buds
      if (sGroundY >= FLOOR_Y - 1) {
        const buds = ctx._wonderBuds || [];
        for (let bi = 0; bi < buds.length; bi++) {
          const bud = buds[bi];
          if (bud.vanished || (bud.vanishTimer ?? 0) > 0) continue;
          const budLeft = bud.x;
          const budRight = bud.x + 22;
          if (svx > 0 && artCenter + SPIDER_BUD_PAD >= budLeft && artCenter < budRight) {
            sx = budLeft - SPIDER_BUD_PAD - centerOff - 0.5;
            svx = -Math.abs(svx);
            artCenter = sx + centerOff;
            turned = true;
            break;
          } else if (svx < 0 && artCenter - SPIDER_BUD_PAD <= budRight && artCenter > budLeft) {
            sx = budRight + SPIDER_BUD_PAD - centerOff + 0.5;
            svx = Math.abs(svx);
            artCenter = sx + centerOff;
            turned = true;
            break;
          }
        }
      }

      // Keep floor-patrolling spiders clear of ALL solid front-lane platform walls (terraces & pillars!)
      if (sGroundY >= FLOOR_Y - 1) {
        const boxes = ctx.physics?.getSolidPillarBoxesPx?.() || [];
        for (let ti = 0; ti < boxes.length; ti++) {
          const t = boxes[ti];
          if (svx > 0 && artCenter + SPIDER_GAP_MARGIN >= t.x && artCenter < t.x + t.w) {
            sx = t.x - SPIDER_GAP_MARGIN - centerOff - 0.5;
            svx = -Math.abs(svx);
            turned = true;
            break;
          } else if (svx < 0 && artCenter - SPIDER_GAP_MARGIN <= t.x + t.w && artCenter > t.x) {
            sx = t.x + t.w + SPIDER_GAP_MARGIN - centerOff + 0.5;
            svx = Math.abs(svx);
            turned = true;
            break;
          }
        }
      }

      if (turned) {
        s.turnTimer = SPIDER_TURN_ANTICIPATION;
      }
    }

    s.x = sx;
    s.vx = svx;
    if ((s.turnTimer ?? 0) <= 0) {
      s.phase += dt * 15;
    }
    const targetYaw = svx > 0 ? Math.PI - 0.52 : 0.52;
    s.yaw = lerpAngle(s.yaw, targetYaw, Math.min(1, dt * 14));

    to3DInto(sx + centerOff, sGroundY, ACTOR_Z, s.currPos3);
    s.node.position.copy(s.currPos3);
    s.node.rotation.y = s.yaw;
    // Expressive step cadence squash-stretch + crisp edge-turn anticipation crouch (rooted at y=0!)
    if ((s.turnTimer ?? 0) > 0) {
      const tp = Math.sin((s.turnTimer / SPIDER_TURN_ANTICIPATION) * Math.PI);
      const sy = 1 - 0.14 * tp;
      const sxz = 1 + 0.10 * tp;
      s.node.scale.set(sxz, sy, sxz);
    } else {
      const stepBob = Math.sin(s.phase * 1.1) * 0.045;
      const sy = 1 + stepBob;
      const sxz = 1 - stepBob * 0.5;
      s.node.scale.set(sxz, sy, sxz);
    }
    placeShadow(s.shadow, s.currPos3.x, s.currPos3.y, s.currPos3.z);
  }
}

export function spawnJumpingSpiders(ctx, spidersRaw) {
  if (!ctx._jspiderCrestGeo && spidersRaw.length > 0) {
    ctx._jspiderCrestGeo = new THREE.ConeGeometry(0.058, 0.145, 9);
    ctx._jspiderCrestMat = new THREE.MeshLambertMaterial({
      name: 'JumpingSpiderCrestClay',
      color: 0xff7a22,
      emissive: 0x3b1200,
      emissiveIntensity: 0.25,
    });
    applyStylizedClayShading(ctx._jspiderCrestMat, CLAY_PRESET_ENEMY);
    ctx._jspiderGlintGeo = new THREE.OctahedronGeometry(0.056, 0);
    ctx._jspiderGlintMat = new THREE.MeshBasicMaterial({
      color: 0xffe44a,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    _trackDisposable(ctx, ctx._jspiderCrestGeo);
    _trackDisposable(ctx, ctx._jspiderCrestMat);
    _trackDisposable(ctx, ctx._jspiderGlintGeo);
    _trackDisposable(ctx, ctx._jspiderGlintMat);
  }
  for (const sItem of spidersRaw) {
    const sx = Number(sItem.x ?? 0);
    const svx = Number(sItem.vx ?? 55);
    const inst = ctx._instantiateAsset('jumping_spider', () => makeFallbackSpider(0x2f4568, 0xff7a1a));
    const node = inst.node;
    _styleEnemyNode(
      ctx,
      node,
      {
        ...CLAY_PRESET_ENEMY,
        rimColor: 0xffc078,
        coolRimColor: 0x86b8ff,
      },
      'jspider'
    );

    // Sculpted dorsal clay horn crest so jumping spiders read distinctly at a glance
    const crestHost = node.getObjectByName?.('Body') || node;
    const crest = new THREE.Mesh(ctx._jspiderCrestGeo, ctx._jspiderCrestMat);
    crest.name = 'JumpingSpiderClayCrest';
    crest.position.set(0.02, 0.34, 0);
    crest.rotation.z = -0.34;
    crest.castShadow = true;
    crestHost.add(crest);

    // Telegraph warning eye-glint flare pair (zero draw calls unless telegraphTimer > 0)
    const eyeGlint = new THREE.Group();
    eyeGlint.name = 'JumpingSpiderTelegraphGlint';
    eyeGlint.visible = false;
    eyeGlint.userData.excludeFromAO = true;
    for (const zSide of [-0.055, 0.055]) {
      const sp = new THREE.Mesh(ctx._jspiderGlintGeo, ctx._jspiderGlintMat);
      sp.position.set(-0.20, 0.23, zSide);
      sp.scale.set(1.25, 1.5, 0.85);
      sp.userData.excludeFromAO = true;
      eyeGlint.add(sp);
    }
    node.add(eyeGlint);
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
    const hitGroundY = ctx.physics?.raycastGroundY?.(pos3.x, pos3.y + 2.5, ACTOR_Z);
    if (typeof hitGroundY === 'number') {
      pos3.y = hitGroundY;
    }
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
      leapCooldown: 0,
      hopTimer: 0.85,
      isGapLeap: false,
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
      eyeGlint,
      mixer: inst.mixer,
      walkAction: walkAct,
      jumpAction: jumpAct,
      telegraphAction: teleAct,
      defeatAction: defeatAct,
    });
  }
}

export function updateJumpingSpiders(ctx, dt, player = null) {
  const playerCx = player ? player.getCenterX() : -9999;
  const playerFeetY = player ? player.getFeetY() : -9999;
  for (let i = 0; i < ctx._jumpingSpiders.length; i++) {
    const s = ctx._jumpingSpiders[i];
    if (!s.alive) {
      if (s.defeatTimer > 0) {
        s.defeatTimer = Math.max(0, s.defeatTimer - dt);
        const prog = 1 - s.defeatTimer / DEFEAT_DURATION;
        if (s.stompFlashTimer > 0) {
          s.stompFlashTimer = Math.max(0, s.stompFlashTimer - dt);
          const k = s.stompFlashTimer / 0.055;
          s.node.scale.set(1 + 0.36 * k, Math.max(0.42, 1 - 0.58 * k), 1 + 0.36 * k);
        } else if (!s.defeatAction) {
          s.node.scale.set(1.32, Math.max(0.18, 0.32 * (1 - prog * 0.5)), 1.32);
        } else {
          s.node.scale.set(1, 1, 1);
        }
        if (s.defeatTimer === 0) s.node.visible = false;
      }
      continue;
    }

    s.prevPos3.copy(s.currPos3);
    let sx = s.x;
    let svx = s.vx;
    let onG = s.onGround;
    if (!Number.isFinite(s.hopTimer)) s.hopTimer = 1.05;

    // 0.18s anticipation crouch telegraph right before leaping over gaps, bouncepads, or lively patrol hops!
    const centerOff = SPIDER_ART_X + SPIDER_ART_W * 0.5;
    if (s.leapCooldown > 0) s.leapCooldown = Math.max(0, s.leapCooldown - dt);
    if ((s.landSquashTimer ?? 0) > 0) s.landSquashTimer = Math.max(0, s.landSquashTimer - dt);
    if ((s.turnTimer ?? 0) > 0) {
      s.turnTimer = Math.max(0, s.turnTimer - dt);
    } else if (s.telegraphTimer > 0) {
      s.telegraphTimer -= dt;
      if (s.telegraphTimer <= 0) {
        s.telegraphTimer = 0;
        s.vy = s.isGapLeap ? -245 : -215;
        onG = false;
        const jx3 = (sx + centerOff) / TILE_SIZE;
        ctx.particles?.emitDust(jx3, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 3, 0.58);
        if (ctx._isNearCamera(jx3)) {
          ctx.audio?.playSpiderHop(ctx._audioPan(jx3));
        }
      }
    } else {
      // Strong horizontal leap velocity (108 px/s -> ~88px arc) clears 32px gaps; regular hops glide naturally at patrol vx!
      const stepVx = !onG && s.isGapLeap ? Math.sign(svx || 1) * Math.max(Math.abs(svx), 108) : svx;
      sx = s.x + stepVx * dt;
      let turned = false;
      if (svx > 0 && sx + SPIDER_FRAME_W >= s.patrolX1) {
        sx = s.patrolX1 - SPIDER_FRAME_W;
        svx = -svx;
        turned = onG;
      } else if (svx < 0 && sx <= s.patrolX0) {
        sx = s.patrolX0;
        svx = -svx;
        turned = onG;
      }

      if (onG && !turned) {
        const artCenter = sx + centerOff;
        // Turn cleanly outside active Whimsy Buds so jumping spiders never clip into ground buds
        const buds = ctx._wonderBuds || [];
        for (let bi = 0; bi < buds.length; bi++) {
          const bud = buds[bi];
          if (bud.vanished || (bud.vanishTimer ?? 0) > 0) continue;
          const budLeft = bud.x;
          const budRight = bud.x + 22;
          if (svx > 0 && artCenter + SPIDER_BUD_PAD >= budLeft && artCenter < budRight) {
            sx = budLeft - SPIDER_BUD_PAD - centerOff - 0.5;
            svx = -Math.abs(svx);
            turned = true;
            break;
          } else if (svx < 0 && artCenter - SPIDER_BUD_PAD <= budRight && artCenter > budLeft) {
            sx = budRight + SPIDER_BUD_PAD - centerOff + 0.5;
            svx = Math.abs(svx);
            turned = true;
            break;
          }
        }
      }

      if (turned) {
        s.turnTimer = SPIDER_TURN_ANTICIPATION;
      } else if (onG && s.leapCooldown <= 0) {
        const artCenter = sx + centerOff;
        let triggeredLeap = false;
        const g = _findGapWithMargin(ctx, artCenter, SPIDER_GAP_MARGIN);
        if (g >= 0) {
          const gx = ctx._floorGaps[g];
          const gapMid = gx + FLOOR_GAP_W * 0.5;
          // Only trigger telegraph when approaching the gap from its near side (never teleport backward!)
          if (svx > 0 && artCenter < gapMid) {
            sx = gx - SPIDER_GAP_MARGIN - centerOff;
            s.isGapLeap = true;
            s.telegraphTimer = 0.18;
            triggeredLeap = true;
            ctx.particles?.emitDust?.((sx + centerOff) / TILE_SIZE, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 2, 0.42);
          } else if (svx < 0 && artCenter > gapMid) {
            sx = gx + FLOOR_GAP_W + SPIDER_GAP_MARGIN - centerOff;
            s.isGapLeap = true;
            s.telegraphTimer = 0.18;
            triggeredLeap = true;
            ctx.particles?.emitDust?.((sx + centerOff) / TILE_SIZE, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 2, 0.42);
          }
        } else {
          // Smoothly telegraph & leap cleanly over bouncepads on the walkway
          const bps = ctx._bouncepads || [];
          for (let bi = 0; bi < bps.length; bi++) {
            const bp = bps[bi];
            const bpLeft = bp.x + BOUNCEPAD_ART_X;
            const bpRight = bpLeft + BOUNCEPAD_ART_W;
            if (svx > 0 && artCenter + SPIDER_BOUNCEPAD_PAD >= bpLeft && artCenter < bpLeft) {
              sx = bpLeft - SPIDER_BOUNCEPAD_PAD - centerOff;
              s.isGapLeap = true;
              s.telegraphTimer = 0.18;
              triggeredLeap = true;
              ctx.particles?.emitDust?.((sx + centerOff) / TILE_SIZE, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 2, 0.42);
              break;
            } else if (svx < 0 && artCenter - SPIDER_BOUNCEPAD_PAD <= bpRight && artCenter > bpRight) {
              sx = bpRight + SPIDER_BOUNCEPAD_PAD - centerOff;
              s.isGapLeap = true;
              s.telegraphTimer = 0.18;
              triggeredLeap = true;
              ctx.particles?.emitDust?.((sx + centerOff) / TILE_SIZE, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 2, 0.42);
              break;
            }
          }
        }

        // Lively periodic & player-proximity hops so jumping spiders actively crouch-telegraph & leap along patrol!
        if (!triggeredLeap) {
          const nearPlayer =
            player !== null &&
            Math.abs(artCenter - playerCx) < 120 &&
            Math.abs(FLOOR_Y - playerFeetY) < 96;
          s.hopTimer -= dt * (nearPlayer ? 2.2 : 1.0);
          if (s.hopTimer <= 0) {
            s.isGapLeap = false;
            s.telegraphTimer = 0.18;
            s.hopTimer = ctx._randRange ? ctx._randRange(0.95, 1.45) : 1.15;
            ctx.particles?.emitDust?.((sx + centerOff) / TILE_SIZE, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 2, 0.42);
          }
        }
      }
    }

    if (!onG) {
      s.vy += JSPIDER_GRAVITY * dt;
      s.y += s.vy * dt;
      if (s.y >= 0) {
        s.y = 0;
        s.vy = 0;
        onG = true;
        s.leapCooldown = 0.32;
        s.landSquashTimer = 0.18;
        const lx3 = (sx + centerOff) / TILE_SIZE;
        ctx.particles?.emitDust(lx3, (GAME_H - FLOOR_Y) / TILE_SIZE, ACTOR_Z, 3, 0.52);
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
    if ((s.turnTimer ?? 0) <= 0) {
      s.phase += dt * 16;
    }
    // Subtle Whimsy 3/4 camera-bias yaw during Telegraph so pounce expression pops toward the lens
    const teleBias = s.telegraphTimer > 0 ? (svx > 0 ? -0.14 : 0.14) : 0;
    const targetYaw = (svx > 0 ? Math.PI - 0.52 : 0.52) + teleBias;
    s.yaw = lerpAngle(s.yaw, targetYaw, Math.min(1, dt * 14));

    to3DInto(sx + centerOff, FLOOR_Y + s.y, ACTOR_Z, s.currPos3);
    s.node.position.copy(s.currPos3);
    s.node.rotation.y = s.yaw;
    placeShadow(s.shadow, s.currPos3.x, (GAME_H - FLOOR_Y) / TILE_SIZE, s.currPos3.z, -s.y);

    // Telegraph warning eye-glint pop + expressive hop crouch -> mid-air stretch -> landing squash
    if (s.eyeGlint) {
      const showGlint = s.telegraphTimer > 0 && s.alive;
      s.eyeGlint.visible = showGlint;
      if (showGlint) {
        const prog = 1 - s.telegraphTimer / 0.18;
        const gScale = 0.75 + Math.sin(prog * Math.PI) * 1.15;
        s.eyeGlint.scale.setScalar(gScale);
        for (let gi = 0; gi < s.eyeGlint.children.length; gi++) {
          s.eyeGlint.children[gi].rotation.z = (ctx._time || 0) * 14 + gi * 0.7;
        }
      }
    }
    if (s.telegraphTimer > 0) {
      const p = 1 - s.telegraphTimer / 0.18;
      const tc = Math.sin(p * Math.PI * 0.5);
      const coilJitter = Math.sin((ctx._time || 0) * 58) * 0.025 * p;
      s.node.scale.set(1 + 0.24 * tc + coilJitter, 1 - 0.30 * tc, 1 + 0.24 * tc - coilJitter);
      s.node.rotation.x = 0.20 * tc;
    } else if (!onG) {
      const airStretch = Math.min(0.20, Math.abs(s.vy) / 1300);
      const sy = 1 + airStretch;
      const sxz = 1 / Math.sqrt(sy);
      s.node.scale.set(sxz, sy, sxz);
      s.node.rotation.x = Math.max(-0.24, Math.min(0.24, s.vy * 0.00085));
    } else if ((s.landSquashTimer ?? 0) > 0) {
      const lp = s.landSquashTimer / 0.18;
      const sy = 1 - 0.22 * Math.sin(lp * Math.PI);
      const sxz = 1 / Math.sqrt(sy);
      s.node.scale.set(sxz, sy, sxz);
      s.node.rotation.x *= 0.72;
    } else if ((s.turnTimer ?? 0) > 0) {
      const tp = Math.sin((s.turnTimer / SPIDER_TURN_ANTICIPATION) * Math.PI);
      s.node.scale.set(1 + 0.10 * tp, 1 - 0.14 * tp, 1 + 0.10 * tp);
      s.node.rotation.x = 0;
    } else {
      const stepBob = Math.sin(s.phase * 1.15) * 0.048;
      s.node.scale.set(1 - stepBob * 0.5, 1 + stepBob, 1 - stepBob * 0.5);
      s.node.rotation.x = 0;
    }
  }
}

export function spawnBirds(ctx, birdsRaw, isFaster) {
  const assetKey = isFaster ? 'faster_bird' : 'bird';
  const targetArr = isFaster ? ctx._fasterBirds : ctx._birds;
  const waveAmp = isFaster ? FBIRD_WAVE_AMP : BIRD_WAVE_AMP;
  const waveFreq = isFaster ? FBIRD_WAVE_FREQ : BIRD_WAVE_FREQ;

  if (isFaster && !ctx._birdWispGeo && birdsRaw.length > 0) {
    ctx._birdWispGeo = new THREE.ConeGeometry(0.036, 0.24, 6);
    ctx._birdWispGeo.rotateZ(Math.PI / 2);
    ctx._birdWispMat = new THREE.MeshBasicMaterial({
      color: 0xff8df6,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    _trackDisposable(ctx, ctx._birdWispGeo);
    _trackDisposable(ctx, ctx._birdWispMat);
  }

  for (const bItem of birdsRaw) {
    const bx = Number(bItem.x ?? 100);
    const baseY = Number(bItem.base_y ?? 60);
    const bvx = Number(bItem.vx ?? (isFaster ? -80 : 45));
    const inst = ctx._instantiateAsset(assetKey, () =>
      makeFallbackBird(isFaster ? 0xd438a8 : 0xf28c28)
    );
    const node = inst.node;
    _styleEnemyNode(
      ctx,
      node,
      isFaster
        ? { ...CLAY_PRESET_ENEMY, rimColor: 0xff9ef2, coolRimColor: 0x7af2ff, rimStrength: 0.36 }
        : CLAY_PRESET_ENEMY,
      assetKey
    );

    const wispNodes: THREE.Mesh[] = [];
    if (isFaster && ctx._birdWispGeo && ctx._birdWispMat) {
      const tipNames = ['WingLTip', 'WingRTip'];
      for (let ti = 0; ti < tipNames.length; ti++) {
        const host = node.getObjectByName?.(tipNames[ti]) || node;
        const wisp = new THREE.Mesh(ctx._birdWispGeo, ctx._birdWispMat);
        wisp.name = `FasterBirdWingWisp${ti}`;
        wisp.userData.excludeFromAO = true;
        if (host === node) {
          wisp.position.set(0.14, 0.04, ti === 0 ? 0.20 : -0.20);
        } else {
          wisp.position.set(0.10, 0, 0);
        }
        host.add(wisp);
        wispNodes.push(wisp);
      }
    }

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
      wispNodes,
      wispTimer: (targetArr.length % 4) * 0.025,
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
    const yawDiff = targetYaw - b.yaw;
    b.yaw += yawDiff * Math.min(1, dt * 12);

    const dyDx = Math.cos(bx * waveFreq) * waveAmp * waveFreq;
    const pitch = Math.max(-0.34, Math.min(0.34, -dyDx * Math.sign(bvx) * 0.64));
    // Aerodynamic banking roll into wave turns & direction pivots + buoyant wingbeat breath
    const flapFreq = isFaster ? 13.5 : 10.2;
    const flapWave = Math.sin(ctx._time * flapFreq + i * 1.7);
    const bankRoll = Math.max(-0.34, Math.min(0.34, -dyDx * 0.36 + yawDiff * 0.22 + flapWave * 0.055));
    const flapSy = 1 + flapWave * 0.042;
    to3DInto(bx + BIRD_ART_X + BIRD_ART_W * 0.5, by + BIRD_ART_H * 0.5, ACTOR_Z, b.currPos3);
    b.node.position.copy(b.currPos3);
    b.node.rotation.set(bankRoll, b.yaw, pitch);
    b.node.scale.set(1 / Math.sqrt(flapSy), flapSy, 1 / Math.sqrt(flapSy));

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

    if (isFaster) {
      if (b.wispNodes && b.wispNodes.length > 0) {
        const pulse = 0.85 + Math.abs(flapWave) * 0.45;
        for (let wi = 0; wi < b.wispNodes.length; wi++) {
          b.wispNodes[wi].scale.set(pulse, 1, 1);
        }
      }
      b.wispTimer = (b.wispTimer ?? 0.08) - dt;
      if (b.wispTimer <= 0) {
        b.wispTimer = 0.095;
        if (isNearVisual(ctx, b.currPos3.x, 12.0)) {
          const tailSign = b.vx >= 0 ? -1 : 1;
          const col = ((ctx._time * 10) | 0) % 2 === 0 ? 0xff7ef4 : 0x76f2ff;
          ctx.particles?.emitGlint?.(
            b.currPos3.x + tailSign * 0.16,
            b.currPos3.y + flapWave * 0.08,
            b.currPos3.z + (i % 2 === 0 ? 0.12 : -0.12),
            col,
            0.14
          );
        }
      }
    }
  }
}

export function spawnFish(ctx, fishRaw, isFaster) {
  const assetKey = isFaster ? 'faster_fish' : 'fish';
  const fishClayOpts = {
    ...CLAY_PRESET_ENEMY,
    wrap: 0.48,
    rimColor: 0x5efbff,
    coolRimColor: 0x3ae8ff,
    rimStrength: isFaster ? 0.68 : 0.56,
    rimPower: 1.70,
    specStrength: 0.48,
    specSharpness: 38.0,
    bevelSpec: 0.18,
  };
  if (fishRaw.length > 0 && !ctx._fishFinGlowGeo) {
    ctx._fishFinGlowGeo = new THREE.OctahedronGeometry(0.055, 0);
    ctx._fishFinGlowGeo.scale(1.6, 0.9, 0.35);
    ctx._fishFinGlowMat = new THREE.MeshBasicMaterial({
      color: 0x5efbff,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    _trackDisposable(ctx, ctx._fishFinGlowGeo);
    _trackDisposable(ctx, ctx._fishFinGlowMat);
  }
  const targetArr = isFaster ? ctx._fasterFish : ctx._fish;
  const waterY = fishSwimY();
  if (!ctx._fishUsedGaps) ctx._fishUsedGaps = new Set<number>();

  for (const fItem of fishRaw) {
    const fx = Number(fItem.x ?? 600);
    const fvx = Number(fItem.vx ?? (isFaster ? 48 : 38));
    const inst = ctx._instantiateAsset(assetKey, () =>
      makeFallbackFish(isFaster ? 0x2672e0 : 0x7a3cc9)
    );
    const node = inst.node;
    _styleEnemyNode(ctx, node, fishClayOpts, assetKey);
    if (ctx._fishFinGlowGeo && ctx._fishFinGlowMat) {
      for (const finName of ['FinL', 'FinR', 'TailTip']) {
        const finHost = node.getObjectByName?.(finName);
        if (finHost) {
          const glow = new THREE.Mesh(ctx._fishFinGlowGeo, ctx._fishFinGlowMat);
          glow.name = `${finName}AquaGlow`;
          glow.userData.excludeFromAO = true;
          finHost.add(glow);
        }
      }
    }

    const swimAct = findAction(inst.actions, 'swim') || Object.values(inst.actions)[0];
    const breachAct = findAction(inst.actions, 'breach');
    const apexFlipAct = findAction(inst.actions, 'apexflip') || findAction(inst.actions, 'apex_flip');
    if (swimAct) {
      swimAct.setLoop(THREE.LoopRepeat, Infinity);
      swimAct.setEffectiveTimeScale(isFaster ? 1.35 : 1.0);
      swimAct.play();
    }
    if (breachAct) breachAct.setLoop(THREE.LoopOnce, 1);
    if (apexFlipAct) apexFlipAct.setLoop(THREE.LoopOnce, 1);

    const initYaw = fvx > 0 ? Math.PI - 0.32 : 0.32;
    const waters = ctx.physics?.getWaterVolumes?.() || [];
    let p0 = Number(fItem.patrol_x0 ?? 400);
    let p1 = Number(fItem.patrol_x1 ?? 900);
    let boundFx = fx - FISH_RENDER_W * 0.5;
    const gapOrder = ctx._fishUsedGaps.size;

    if (waters.length > 0) {
      // Bind each fish strictly 1-to-1 inside its own interior WaterVolume floor gap!
      const interior = waters.filter((w) => w.x0Px > 0);
      const pool = interior.length > 0 ? interior : waters;
      let bestW = pool[0];
      let bestDist = Infinity;
      for (let wi = 0; wi < pool.length; wi++) {
        const w = pool[wi];
        const penalty = ctx._fishUsedGaps.has(w.index) ? 10000 : 0;
        const d = Math.abs(w.centerXPx - fx) + penalty;
        if (d < bestDist) {
          bestDist = d;
          bestW = w;
        }
      }
      ctx._fishUsedGaps.add(bestW.index);
      const minAnchor = bestW.x0Px + 4;
      const maxAnchor = bestW.x1Px - 4;
      // Preserve authored breach X when cleanly inside the water gap (e.g., Gap 1 Fish #0 at x=394 clearing Float Platform #0!)
      const anchorX = fx >= minAnchor && fx <= maxAnchor ? fx : bestW.centerXPx;
      const halfSpan = 6;
      const rawP0 = Number.isFinite(fItem.patrol_x0)
        ? Math.max(minAnchor, Math.min(anchorX, Number(fItem.patrol_x0)))
        : Math.max(minAnchor, anchorX - halfSpan);
      const rawP1 = Number.isFinite(fItem.patrol_x1)
        ? Math.min(maxAnchor, Math.max(anchorX, Number(fItem.patrol_x1)))
        : Math.min(maxAnchor, anchorX + halfSpan);
      p0 = rawP0 - FISH_RENDER_W * 0.5;
      p1 = rawP1 + FISH_RENDER_W * 0.5;
      boundFx = anchorX - FISH_RENDER_W * 0.5;
    }

    // Stagger initial breach timers cleanly across the 4 interior water gaps;
    // fish stay cleanly submerged below the waterfall between breaches (no jittery surface pacing!)
    const initTimer = 0.65 + gapOrder * 0.58;
    const submergeY = FLOOR_Y + 34;
    const pos3 = to3D(boundFx + FISH_RENDER_W * 0.5, submergeY + 22.5, WATER_ACTOR_Z);
    node.position.copy(pos3);
    node.rotation.order = 'YXZ';
    node.rotation.set(0, initYaw, 0);
    node.visible = false;
    ctx.group.add(node);

    const morphMeshes: any[] = [];
    node.traverse((obj: any) => {
      if ((obj.isMesh || obj.isSkinnedMesh) && obj.morphTargetDictionary && obj.morphTargetInfluences) {
        morphMeshes.push(obj);
      }
    });

    // Attach animated starlight-water sparkle crown on faster_fish (visible ONLY when breaching in Wonder Mode!)
    let whimsyHalo: THREE.Group | null = null;
    if (isFaster) {
      if (!ctx._fishHaloGeo) {
        ctx._fishHaloGeo = new THREE.OctahedronGeometry(0.044, 0);
      }
      if (!ctx._fishHaloMat) {
        ctx._fishHaloMat = new THREE.MeshBasicMaterial({
          color: 0x8efaff,
          transparent: true,
          opacity: 0.90,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
      }
      whimsyHalo = new THREE.Group();
      whimsyHalo.name = 'FishWhimsyHalo';
      whimsyHalo.visible = false;
      whimsyHalo.userData.excludeFromAO = true;
      const starCount = 5;
      for (let si = 0; si < starCount; si++) {
        const ang = (si / starCount) * Math.PI * 2;
        const star = new THREE.Mesh(ctx._fishHaloGeo, ctx._fishHaloMat);
        star.position.set(Math.cos(ang) * 0.27, Math.sin(ang) * 0.27, (si % 2 === 0 ? 1 : -1) * 0.05);
        star.scale.set(0.85, 1.35, 0.85);
        star.userData.excludeFromAO = true;
        whimsyHalo.add(star);
      }
      node.add(whimsyHalo);
    }

    targetArr.push({
      initX: boundFx,
      initVx: fvx,
      initTimer,
      x: boundFx,
      y: submergeY,
      waterY,
      submergeY,
      morphMeshes,
      morphGasp: 0,
      morphWide: 0,
      vx: fvx,
      vy: 0,
      patrolX0: p0,
      patrolX1: p1,
      jumpTimer: initTimer,
      submerged: true,
      splashedOut: false,
      splashedIn: false,
      telegraphSent: false,
      apexFlipped: false,
      stompBounceCooldown: 0,
      yaw: initYaw,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      whimsyHalo,
      mixer: inst.mixer,
      breachAction: breachAct,
      apexFlipAction: apexFlipAct,
    });
  }
}

export function updateFish(ctx, arr, isFaster, dt) {
  const jVy = isFaster ? FFISH_JUMP_VY : FISH_JUMP_VY;
  const jMin = isFaster ? FFISH_JUMP_MIN : FISH_JUMP_MIN;
  const jMax = isFaster ? FFISH_JUMP_MAX : FISH_JUMP_MAX;
  const surfaceY = GAME_H - WATER_ART_H;

  for (let i = 0; i < arr.length; i++) {
    const f = arr[i];
    f.prevPos3.copy(f.currPos3);

    if ((f.stompBounceCooldown ?? 0) > 0) {
      f.stompBounceCooldown = Math.max(0, f.stompBounceCooldown - dt);
    }
    if (f.submerged) {
      if (f.whimsyHalo) f.whimsyHalo.visible = false;
      f.node.visible = false;
      f.jumpTimer -= dt;
      // 0.55s pre-breach surface bubble + ripple telegraph at WATER_ACTOR_Z!
      if (f.jumpTimer <= FISH_TELEGRAPH_LEAD && f.jumpTimer > 0 && !f.telegraphSent) {
        f.telegraphSent = true;
        const surfPos = to3DInto(f.initX + FISH_RENDER_W * 0.5, surfaceY, WATER_ACTOR_Z, _tmpPos3);
        if (isNearVisual(ctx, surfPos.x, 12.0)) {
          ctx.particles?.emitWaterBubbles(surfPos.x, surfPos.y, surfPos.z, 7);
          ctx.particles?.emitWaterRipple(surfPos.x, surfPos.y, surfPos.z, 2, 0.52);
        }
      }
      if (f.jumpTimer <= 0) {
        // Launch cleanly straight up out of the waterfall gap center, alternating facing between jumps!
        f.submerged = false;
        f.x = f.initX;
        f.y = f.submergeY;
        f.vx = -f.vx;
        f.vy = jVy;
        f.yaw = f.vx >= 0 ? Math.PI - 0.32 : 0.32;
        f.splashedOut = false;
        f.splashedIn = false;
        f.telegraphSent = false;
        f.apexFlipped = false;
        f.node.visible = true;
        to3DInto(f.x + FISH_RENDER_W * 0.5, f.y + 22.5, WATER_ACTOR_Z, f.currPos3);
        f.prevPos3.copy(f.currPos3);
        f.node.position.copy(f.currPos3);
        if (f.breachAction) f.breachAction.reset().setEffectiveWeight(0.95).play();
      }
      continue;
    }

    const prevY = f.y;
    const prevVy = f.vy;
    f.vy += GRAVITY * dt;
    f.y += f.vy * dt;

    // Breach splash burst + sunlit aqua surface sparkle as fish bursts upward through the waterfall!
    if (!f.splashedOut && f.vy < 0 && f.y + 22.5 <= surfaceY + 8) {
      f.splashedOut = true;
      const splashPos = to3DInto(f.x + FISH_RENDER_W * 0.5, surfaceY, WATER_ACTOR_Z, _tmpPos3);
      if (isNearVisual(ctx, splashPos.x, 12.0)) {
        ctx.particles?.emitSplash(splashPos.x, splashPos.y, splashPos.z, 11);
        ctx.particles?.emitWaterRipple(splashPos.x, splashPos.y, splashPos.z, 2, 0.68);
        ctx.particles?.emitSparkle?.(splashPos.x, splashPos.y + 0.06, splashPos.z + 0.04, 5, 0x8ef6ff);
        ctx.particles?.emitGlint?.(splashPos.x, splashPos.y + 0.08, splashPos.z + 0.06, 0xd8fcff, 0.22);
      }
      if (ctx._isNearCamera(splashPos.x)) {
        ctx.audio?.playFishBreach(ctx._audioPan(splashPos.x));
      }
    }

    // PhysicsWorld upward raycast ceiling check: smoothly deflect below intact overhead float platforms!
    if (f.vy < 0 && ctx.physics?.raycastSolid) {
      const fx3 = (f.x + FISH_RENDER_W * 0.5) / TILE_SIZE;
      const fy3 = (GAME_H - (f.y + 22.5)) / TILE_SIZE;
      const ray = ctx.physics.raycastSolid(fx3, fy3, WATER_ACTOR_Z, 0, 1, 0, 0.52, LAYER_PLATFORM_SOLID);
      if (ray.hit) {
        const maxCenterY3 = ray.y - 0.36;
        const minFishY = GAME_H - maxCenterY3 * TILE_SIZE - 22.5;
        if (f.y < minFishY) {
          f.y = minFishY;
        }
        f.vy = Math.max(48, Math.abs(f.vy) * 0.25);
        f.apexFlipped = true;
        if (f.apexFlipAction) f.apexFlipAction.reset().setEffectiveWeight(0.95).play();
        if (isNearVisual(ctx, fx3, 12.0)) {
          ctx.particles?.emitSplash(fx3, ray.y - 0.06, WATER_ACTOR_Z, 6);
          ctx.particles?.emitSparkle?.(fx3, ray.y - 0.06, WATER_ACTOR_Z, 5, 0x8ef4ff);
        }
      }
    }

    // Natural apex turn clip + sunlit water-droplet shimmer at crest!
    if (!f.apexFlipped && prevVy < 0 && f.vy >= 0) {
      f.apexFlipped = true;
      if (f.apexFlipAction) f.apexFlipAction.reset().setEffectiveWeight(0.9).play();
      const apexPos = to3DInto(f.x + FISH_RENDER_W * 0.5, f.y + 22.5, WATER_ACTOR_Z, _tmpPos3);
      if (isNearVisual(ctx, apexPos.x, 12.0)) {
        ctx.particles?.emitSparkle?.(apexPos.x, apexPos.y + 0.08, apexPos.z, 4, 0x9cf6ff);
      }
    }

    // Re-entry splash + crisp droplet sparkle when diving back through waterfall surface
    if (!f.splashedIn && f.vy > 0 && prevY + 22.5 < surfaceY && f.y + 22.5 >= surfaceY) {
      f.splashedIn = true;
      const splashPos = to3DInto(f.x + FISH_RENDER_W * 0.5, surfaceY, WATER_ACTOR_Z, _tmpPos3);
      if (isNearVisual(ctx, splashPos.x, 12.0)) {
        ctx.particles?.emitSplash(splashPos.x, splashPos.y, splashPos.z, 10);
        ctx.particles?.emitWaterRipple(splashPos.x, splashPos.y, splashPos.z, 2, 0.72);
        ctx.particles?.emitSparkle?.(splashPos.x, splashPos.y + 0.05, splashPos.z + 0.04, 4, 0x9cf8ff);
        ctx.particles?.emitGlint?.(splashPos.x, splashPos.y + 0.06, splashPos.z + 0.05, 0xe4feff, 0.18);
      }
      if (ctx._isNearCamera(splashPos.x)) {
        ctx.audio?.playSplash(0.85, ctx._audioPan(splashPos.x));
      }
    }

    // Fully sunk below waterfall -> hide until next telegraphed breach!
    if (f.vy > 0 && f.y >= f.submergeY) {
      f.y = f.submergeY;
      f.vy = 0;
      f.submerged = true;
      f.jumpTimer = ctx._randRange(jMin, jMax);
      f.node.visible = false;
      if (f.whimsyHalo) f.whimsyHalo.visible = false;
      continue;
    }

    // Starlight-water sparkle crown & falling droplets during Wonder Mode breach + airborne water droplets
    if (f.whimsyHalo) {
      const showHalo = Boolean(ctx._wonderActive) && !f.submerged && f.node.visible;
      f.whimsyHalo.visible = showHalo;
      if (showHalo) {
        const pulse = 0.94 + Math.sin(ctx._time * 10.5 + i * 1.7) * 0.16;
        f.whimsyHalo.scale.setScalar(pulse);
        f.whimsyHalo.rotation.z = ctx._time * 3.4 + i;
        for (let si = 0; si < f.whimsyHalo.children.length; si++) {
          const ch = f.whimsyHalo.children[si];
          const tw = 0.72 + 0.45 * Math.sin(ctx._time * 14.0 + si * 1.9);
          ch.scale.set(0.85 * tw, 1.35 * tw, 0.85 * tw);
          ch.rotation.y = ctx._time * 6.0 + si;
        }
        f.whimsySparkleTimer = (f.whimsySparkleTimer ?? 0.08) - dt;
        if (f.whimsySparkleTimer <= 0 && isNearVisual(ctx, f.currPos3.x, 12.0)) {
          f.whimsySparkleTimer = 0.075;
          const col = ctx._rand() < 0.5 ? 0xffe866 : 0x6cf6ff;
          ctx.particles?.emitSparkle?.(f.currPos3.x, f.currPos3.y - 0.04, WATER_ACTOR_Z, 2, col);
          ctx.particles?.emitSplash?.(f.currPos3.x, f.currPos3.y - 0.06, WATER_ACTOR_Z, 2);
        }
      }
    } else if (!f.submerged && f.node.visible && f.y < f.waterY - 4) {
      f.dropletTimer = (f.dropletTimer ?? 0.12) - dt;
      if (f.dropletTimer <= 0 && isNearVisual(ctx, f.currPos3.x, 12.0)) {
        f.dropletTimer = 0.14;
        ctx.particles?.emitSplash?.(f.currPos3.x, f.currPos3.y - 0.06, WATER_ACTOR_Z, 1);
      }
    }

    to3DInto(f.x + FISH_RENDER_W * 0.5, f.y + 22.5, WATER_ACTOR_Z, f.currPos3);
    // True 3D ballistic pitch + lively tail-whip roll & streamlined breach/dive stretch!
    const pitchUp = Math.max(-1.26, Math.min(1.26, Math.atan2(-f.vy, 95)));
    const speedRatio = Math.min(1, Math.abs(f.vy) / 480);
    const tailRoll = Math.sin(ctx._time * (isFaster ? 19 : 15) + i * 2.1) * (0.08 + 0.10 * (1 - speedRatio));
    const stretch = 1.0 + speedRatio * 0.14;
    const invS = 1 / Math.sqrt(stretch);
    f.node.position.copy(f.currPos3);
    f.node.rotation.set(tailRoll, f.yaw, -pitchUp);
    f.node.scale.set(stretch, invS, invS);

    // Defensively drive Wonder fish morphs (MouthGasp & EyeWide) peaking during Breach / ApexFlip!
    if (f.morphMeshes && f.morphMeshes.length > 0) {
      const isAirborne = !f.submerged && f.y < f.waterY;
      const nearApex = isAirborne && (Math.abs(f.vy) < 220 || f.apexFlipped);
      const targetGasp = nearApex ? 1.0 : isAirborne ? 0.55 : 0.0;
      const targetWide = nearApex ? 0.95 : isAirborne ? 0.50 : 0.0;
      const mRate = Math.min(1, dt * 16);
      f.morphGasp += (targetGasp - f.morphGasp) * mRate;
      f.morphWide += (targetWide - f.morphWide) * mRate;
      for (let mi = 0; mi < f.morphMeshes.length; mi++) {
        const m = f.morphMeshes[mi];
        const dict = m.morphTargetDictionary;
        const infl = m.morphTargetInfluences;
        if (dict.MouthGasp !== undefined) infl[dict.MouthGasp] = f.morphGasp;
        if (dict.EyeWide !== undefined) infl[dict.EyeWide] = f.morphWide;
      }
    }
  }
}

export function resetEnemiesInPlace(ctx) {
  for (const s of ctx._spiders) {
    s.x = s.initX;
    s.vx = s.initVx;
    s.turnTimer = 0;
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
    s.leapCooldown = 0;
    s.hopTimer = 0.85;
    s.isGapLeap = false;
    s.turnTimer = 0;
    s.landSquashTimer = 0;
    s.alive = true;
    s.defeatTimer = 0;
    s.currentClip = 'walk';
    s.node.visible = true;
    s.node.scale.set(1, 1, 1);
    if (s.eyeGlint) s.eyeGlint.visible = false;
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
  for (const f of [...ctx._fish, ...ctx._fasterFish]) {
    f.x = f.initX;
    f.y = f.submergeY ?? FLOOR_Y + 34;
    f.vx = f.initVx;
    f.vy = 0;
    f.jumpTimer = f.initTimer ?? 1.0;
    f.submerged = true;
    f.splashedOut = false;
    f.splashedIn = false;
    f.telegraphSent = false;
    f.apexFlipped = false;
    f.node.visible = false;
  }
}

function _defeatEnemy(ctx, enemy, player, kind, box) {
  enemy.alive = false;
  enemy.defeatTimer = DEFEAT_DURATION;
  enemy.stompFlashTimer = 0.055;
  if (enemy.node?.scale) {
    enemy.node.scale.set(1.36, 0.42, 1.36);
  }
  if (enemy.shadow) enemy.shadow.visible = false;
  if (enemy.eyeGlint) enemy.eyeGlint.visible = false;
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
  const playerZ = player._currentZ ?? ACTOR_Z;
  const isStomping = !player.onGround && (player.vy > -15 || player.isGroundPounding);
  const inActorLane = Math.abs(playerZ - ACTOR_Z) <= ENEMY_Z_TOLERANCE;
  const inWaterLane = Math.abs(playerZ - WATER_ACTOR_Z) <= ENEMY_Z_TOLERANCE;

  // 1. Spiders (stompable! 3D-matched bounds + Z-lane gated, zero per-frame allocations!)
  if (inActorLane) {
    for (let i = 0; i < ctx._spiders.length; i++) {
      const s = ctx._spiders[i];
      if (!s.alive) continue;
      _tmpEnemyBox.x = s.x + SPIDER_ART_X;
      _tmpEnemyBox.y = (s.groundY ?? FLOOR_Y) - SPIDER_ART_H;
      _tmpEnemyBox.w = SPIDER_ART_W;
      _tmpEnemyBox.h = SPIDER_ART_H;
      _tmpStompBox.x = _tmpEnemyBox.x - 5;
      _tmpStompBox.y = _tmpEnemyBox.y - 10;
      _tmpStompBox.w = _tmpEnemyBox.w + 10;
      _tmpStompBox.h = _tmpEnemyBox.h + 10;
      if (isStomping && rectsIntersect(phit, _tmpStompBox) && (feetY <= _tmpEnemyBox.y + _tmpEnemyBox.h * 0.92 || player.isGroundPounding)) {
        _defeatEnemy(ctx, s, player, 'spider', _tmpEnemyBox);
        return true;
      }
      _tmpHurtBox.x = _tmpEnemyBox.x + 3;
      _tmpHurtBox.y = _tmpEnemyBox.y + 4;
      _tmpHurtBox.w = _tmpEnemyBox.w - 6;
      _tmpHurtBox.h = _tmpEnemyBox.h - 4;
      if (player.hurtTimer <= 0 && rectsIntersect(phit, _tmpHurtBox)) {
        ctx.callbacks.onPlayerDamaged?.(_tmpEnemyBox.x + _tmpEnemyBox.w * 0.5, _tmpEnemyBox.y + _tmpEnemyBox.h * 0.5, 'spider');
        return true;
      }
    }

    // 2. Jumping Spiders (stompable! 3D-matched bounds + Z-lane gated!)
    for (let i = 0; i < ctx._jumpingSpiders.length; i++) {
      const js = ctx._jumpingSpiders[i];
      if (!js.alive) continue;
      _tmpEnemyBox.x = js.x + SPIDER_ART_X;
      _tmpEnemyBox.y = FLOOR_Y - SPIDER_ART_H + js.y;
      _tmpEnemyBox.w = SPIDER_ART_W;
      _tmpEnemyBox.h = SPIDER_ART_H;
      _tmpStompBox.x = _tmpEnemyBox.x - 5;
      _tmpStompBox.y = _tmpEnemyBox.y - 10;
      _tmpStompBox.w = _tmpEnemyBox.w + 10;
      _tmpStompBox.h = _tmpEnemyBox.h + 10;
      if (isStomping && rectsIntersect(phit, _tmpStompBox) && (feetY <= _tmpEnemyBox.y + _tmpEnemyBox.h * 0.92 || player.isGroundPounding)) {
        _defeatEnemy(ctx, js, player, 'spider', _tmpEnemyBox);
        return true;
      }
      _tmpHurtBox.x = _tmpEnemyBox.x + 3;
      _tmpHurtBox.y = _tmpEnemyBox.y + 4;
      _tmpHurtBox.w = _tmpEnemyBox.w - 6;
      _tmpHurtBox.h = _tmpEnemyBox.h - 4;
      if (player.hurtTimer <= 0 && rectsIntersect(phit, _tmpHurtBox)) {
        ctx.callbacks.onPlayerDamaged?.(_tmpEnemyBox.x + _tmpEnemyBox.w * 0.5, _tmpEnemyBox.y + _tmpEnemyBox.h * 0.5, 'jumping_spider');
        return true;
      }
    }

    // 3. Birds & Faster Birds (stompable!)
    for (let g = 0; g < 2; g++) {
      const arr = g === 0 ? ctx._birds : ctx._fasterBirds;
      const freq = g === 0 ? BIRD_WAVE_FREQ : FBIRD_WAVE_FREQ;
      const amp = g === 0 ? BIRD_WAVE_AMP : FBIRD_WAVE_AMP;
      const tag = g === 0 ? 'bird' : 'faster_bird';
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (!b.alive) continue;
        const by = b.baseY + Math.sin(b.x * freq) * amp;
        _tmpEnemyBox.x = b.x + BIRD_ART_X;
        _tmpEnemyBox.y = by;
        _tmpEnemyBox.w = BIRD_ART_W;
        _tmpEnemyBox.h = BIRD_ART_H;
        _tmpStompBox.x = _tmpEnemyBox.x - 4;
        _tmpStompBox.y = _tmpEnemyBox.y - 8;
        _tmpStompBox.w = _tmpEnemyBox.w + 8;
        _tmpStompBox.h = _tmpEnemyBox.h + 8;
        if (isStomping && rectsIntersect(phit, _tmpStompBox) && (feetY <= _tmpEnemyBox.y + _tmpEnemyBox.h * 0.85 || player.isGroundPounding)) {
          _defeatEnemy(ctx, b, player, 'bird', _tmpEnemyBox);
          return true;
        }
        if (player.hurtTimer <= 0 && rectsIntersect(phit, _tmpEnemyBox)) {
          ctx.callbacks.onPlayerDamaged?.(_tmpEnemyBox.x + _tmpEnemyBox.w * 0.5, _tmpEnemyBox.y + _tmpEnemyBox.h * 0.5, tag);
          return true;
        }
      }
    }
  }

  // 4. Fish & Faster Fish (stompable musical Whimsy fountains on faster_fish in Whimsy Mode; contact damage otherwise!)
  if (inWaterLane) {
    for (let g = 0; g < 2; g++) {
      const arr = g === 0 ? ctx._fish : ctx._fasterFish;
      const canWhimsyStomp = g === 1 && Boolean(ctx._wonderActive);
      for (let i = 0; i < arr.length; i++) {
        const f = arr[i];
        if (f.submerged || f.y >= FLOOR_Y + 12) continue;
        _tmpEnemyBox.x = f.x + FISH_HITBOX_PAD_X;
        _tmpEnemyBox.y = f.y + FISH_HITBOX_PAD_Y;
        _tmpEnemyBox.w = FISH_RENDER_W - 2 * FISH_HITBOX_PAD_X;
        _tmpEnemyBox.h = FISH_RENDER_H - FISH_HITBOX_PAD_Y - 16;

        if (canWhimsyStomp && isStomping && (f.stompBounceCooldown ?? 0) <= 0) {
          _tmpStompBox.x = _tmpEnemyBox.x - 6;
          _tmpStompBox.y = _tmpEnemyBox.y - 12;
          _tmpStompBox.w = _tmpEnemyBox.w + 12;
          _tmpStompBox.h = _tmpEnemyBox.h + 14;
          if (rectsIntersect(phit, _tmpStompBox) && (feetY <= _tmpEnemyBox.y + _tmpEnemyBox.h * 0.96 || player.isGroundPounding)) {
            f.stompBounceCooldown = 0.22;
            f.vy = Math.max(165, Math.abs(f.vy) * 0.65);
            f.apexFlipped = true;
            ctx._stompCombo = Math.min(8, ctx._stompCombo + 1);
            const combo = ctx._stompCombo;
            const pos3 = f.currPos3 || to3D(_tmpEnemyBox.x + _tmpEnemyBox.w * 0.5, _tmpEnemyBox.y + _tmpEnemyBox.h * 0.5, WATER_ACTOR_Z);
            ctx.particles?.emitShockwave?.(pos3.x, pos3.y, WATER_ACTOR_Z + 0.04, 0x6cf6ff, 0.88);
            ctx.particles?.emitSparkle?.(pos3.x, pos3.y, WATER_ACTOR_Z, 14, 0xffe866);
            ctx.particles?.emitStarBurstGlints?.(pos3.x, pos3.y, WATER_ACTOR_Z, 6, 0x78f5ff, 1.05);
            ctx.particles?.emitPopup?.(pos3.x, pos3.y + 0.24, WATER_ACTOR_Z, 'WHIMSY BOUNCE +250!', '#78f5ff', 1.14);
            ctx.audio?.playStomp?.(combo, ctx._audioPan(pos3.x));
            player.applyStompBounce?.();
            // Boost skyward slightly higher so chained fish bounces launch straight into Big Whimsy Coin #3!
            if (typeof player.vy === 'number') {
              player.vy = Math.min(player.vy, -375);
            }
            ctx.callbacks.onEnemyStomped?.(combo, 250, pos3);
            return true;
          }
        }

        if (player.hurtTimer <= 0 && rectsIntersect(phit, _tmpEnemyBox)) {
          ctx.callbacks.onPlayerDamaged?.(_tmpEnemyBox.x + _tmpEnemyBox.w * 0.5, _tmpEnemyBox.y + _tmpEnemyBox.h * 0.5, 'fish');
          return true;
        }
      }
    }
  }

  return false;
}

function _lerpEnemyList(arr, alpha) {
  for (let i = 0; i < arr.length; i++) {
    const e = arr[i];
    if (e.alive === false || !e.prevPos3 || !e.currPos3) continue;
    e.node.position.lerpVectors(e.prevPos3, e.currPos3, alpha);
  }
}

export function interpolateEnemies(ctx, alpha) {
  _lerpEnemyList(ctx._spiders, alpha);
  _lerpEnemyList(ctx._jumpingSpiders, alpha);
  _lerpEnemyList(ctx._birds, alpha);
  _lerpEnemyList(ctx._fasterBirds, alpha);
  _lerpEnemyList(ctx._fish, alpha);
  _lerpEnemyList(ctx._fasterFish, alpha);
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
