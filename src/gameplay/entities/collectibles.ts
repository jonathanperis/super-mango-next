import * as THREE from 'three';
import { TILE_SIZE, platformTopY } from '../../level/coordinates';
import { isTerracePlatform } from '../../physics/physicsWorld';
import { ACTOR_Z, PILLAR_TOP_Z, FLOAT_Z } from '../player';
import { to3D, rectsIntersect, posMod, cloneMaterialsUnique, findAction } from './platforms';

export const COIN_W = 16;
export const COIN_H = 16;
export const STAR_W = 16;
export const STAR_H = 16;
export const LAST_STAR_W = 24;
export const LAST_STAR_H = 24;
export const MAX_HEARTS = 3;

export function resolveCollectibleZ(ctx, cxPx: number, cyPx: number): number {
  const level = ctx._levelCache;
  for (const fp of level?.float_platforms || []) {
    const x0 = Number(fp.x ?? 0);
    const x1 = x0 + Math.max(1, Number(fp.tile_count ?? 1)) * 16;
    const fy = Number(fp.y ?? 200);
    if (cxPx >= x0 - 12 && cxPx <= x1 + 12 && cyPx <= fy + 8 && cyPx >= fy - 88) {
      return FLOAT_Z;
    }
  }
  for (const p of level?.platforms || []) {
    const x0 = Number(p.x ?? 0);
    const x1 = x0 + Math.max(1, Number(p.tile_width ?? 1)) * TILE_SIZE;
    const pyTop = platformTopY(Math.max(1, Number(p.tile_height ?? 2)));
    if (cxPx >= x0 - 16 && cxPx <= x1 + 16 && cyPx <= pyTop + 12) {
      return ACTOR_Z;
    }
  }
  for (const br of level?.bridges || []) {
    const x0 = Number(br.x ?? 0);
    const x1 = x0 + Math.max(1, Number(br.brick_count ?? 1)) * 16;
    const by = Number(br.y ?? 172);
    if (cxPx >= x0 - 12 && cxPx <= x1 + 12 && cyPx <= by + 12) {
      return PILLAR_TOP_Z;
    }
  }
  return ACTOR_Z;
}

export function collectStarRects(level) {
  const rects = [];
  for (const key of ['star_yellows', 'star_greens', 'star_reds']) {
    for (const s of level?.[key] || []) {
      rects.push({ x: Number(s.x ?? 0), y: Number(s.y ?? 108), w: STAR_W, h: STAR_H });
    }
  }
  return rects;
}

export function spawnCoins(ctx, coinsRaw, collectedSet, starRects = []) {
  for (let i = 0; i < coinsRaw.length; i++) {
    const cItem = coinsRaw[i];
    const cx = Number(cItem.x ?? 0);
    let cy = Number(cItem.y ?? 236);
    for (let k = 0; k < starRects.length; k++) {
      if (rectsIntersect({ x: cx, y: cy, w: COIN_W, h: COIN_H }, starRects[k])) {
        cy -= 28;
        break;
      }
    }
    const active = !collectedSet.has(i);

    const inst = ctx._instantiateAsset('coin', () => makeFallbackCoin());
    const node = inst.node;

    const zPlane = resolveCollectibleZ(ctx, cx + COIN_W * 0.5, cy + COIN_H * 0.5);
    const basePos = to3D(cx + COIN_W * 0.5, cy + COIN_H * 0.5, zPlane);
    basePos.y += 0.16;
    node.position.copy(basePos);
    node.visible = active;
    ctx.group.add(node);

    const phase = cx * 0.025 + i * 0.55;
    const spinAct = findAction(inst.actions, 'spin');
    if (spinAct) {
      spinAct.setLoop(THREE.LoopRepeat, Infinity);
      spinAct.play();
      spinAct.time = posMod(phase * 0.35, spinAct.getClip().duration || 1);
    }

    ctx._coins.push({
      x: cx,
      y: cy,
      active,
      popTimer: 0,
      basePos,
      phase,
      node,
      hasSpinClip: Boolean(spinAct),
      spinAction: spinAct,
      mixer: inst.mixer,
    });
  }
}

export function spawnHealthStars(ctx, level) {
  const groups = [
    ['star_yellows', 0xffd23f],
    ['star_greens', 0x46de6a],
    ['star_reds', 0xf24455],
  ];
  for (const [key, colorHex] of groups) {
    for (const sItem of level?.[key] || []) {
      const sx = Number(sItem.x ?? 0);
      const sy = Number(sItem.y ?? 108);
      const inst = ctx._instantiateAsset('star', () => makeFallbackStar(0.24));
      const node = inst.node;
      cloneMaterialsUnique(node);
      node.traverse((obj) => {
        if (obj.isMesh && obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            m.color.setHex(colorHex);
            m.roughness = 0.22;
            m.metalness = 0.18;
            if (m.emissive) {
              m.emissive.setHex(colorHex);
              m.emissiveIntensity = 0.22;
            }
          }
        }
      });

      const floatAct = findAction(inst.actions, 'float');
      if (floatAct) {
        floatAct.setLoop(THREE.LoopRepeat, Infinity);
        floatAct.play();
      }

      const zPlane = resolveCollectibleZ(ctx, sx + STAR_W * 0.5, sy + STAR_H * 0.5);
      const basePos = to3D(sx + STAR_W * 0.5, sy + STAR_H * 0.5, zPlane);
      node.position.copy(basePos);
      ctx.group.add(node);

      ctx._healthStars.push({
        x: sx,
        y: sy,
        active: true,
        popTimer: 0,
        colorHex,
        basePos,
        phase: sx * 0.03,
        node,
        hasFloatClip: Boolean(floatAct),
      });
    }
  }
}

export function spawnLastStar(ctx, lsRaw) {
  if (!lsRaw) return;
  const lx = Number(lsRaw.x ?? 1492);
  const ly = Number(lsRaw.y ?? 100);
  const inst = ctx._instantiateAsset('last_star', () => makeFallbackStar(0.36));
  const node = inst.node;
  cloneMaterialsUnique(node);

  const shimmerMats = [];
  node.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (m.emissive) {
        const baseEmissive = Number.isFinite(m.emissiveIntensity) ? m.emissiveIntensity : 0.2;
        if (m.emissive.r + m.emissive.g + m.emissive.b < 0.05) {
          m.emissive.setHex(0xffc830);
        }
        shimmerMats.push({ mat: m, base: Math.max(0.14, baseEmissive) });
      }
    }
  });

  const floatAct = findAction(inst.actions, 'float');
  if (floatAct) {
    floatAct.setLoop(THREE.LoopRepeat, Infinity);
    floatAct.play();
  }

  const zPlane = resolveCollectibleZ(ctx, lx + LAST_STAR_W * 0.5, ly + LAST_STAR_H * 0.5);
  const basePos = to3D(lx + LAST_STAR_W * 0.5, ly + LAST_STAR_H * 0.5, zPlane);
  node.position.copy(basePos);
  ctx.group.add(node);

  const glow = new THREE.PointLight(0xffe066, 2.2, 4.2, 1.6);
  glow.position.set(0, 0.05, 0.25);
  node.add(glow);

  const haloGroup = new THREE.Group();
  haloGroup.name = 'LastStarGlintHalo';
  haloGroup.userData.excludeFromAO = true;
  haloGroup.position.copy(basePos);
  ctx.group.add(haloGroup);

  const haloStars = [];
  const glintCount = 6;
  for (let k = 0; k < glintCount; k++) {
    const mat = new THREE.SpriteMaterial({
      map: ctx._glintTex,
      color: k % 2 === 0 ? 0xfff4b0 : 0xffdf68,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 8;
    sprite.userData.excludeFromAO = true;
    haloGroup.add(sprite);
    haloStars.push({
      sprite,
      mat,
      phase: (k / glintCount) * Math.PI * 2,
      twinkleFreq: 3.2 + (k % 3) * 0.9,
      twinklePhase: k * 1.15,
      baseScale: k % 2 === 0 ? 0.34 : 0.25,
      rx: k % 2 === 0 ? 0.56 : 0.48,
      ry: k % 2 === 0 ? 0.45 : 0.38,
    });
  }

  ctx._lastStar = {
    x: lx,
    y: ly,
    active: true,
    collected: false,
    basePos,
    node,
    haloGroup,
    haloStars,
    shimmerMats,
    hasFloatClip: Boolean(floatAct),
  };
  updateLastStarHalo(ctx, 0);
}

export function updateLastStarHalo(ctx, t) {
  const ls = ctx._lastStar;
  if (!ls || !ls.haloGroup) return;
  ls.haloGroup.visible = ls.active && ls.node.visible;
  if (!ls.haloGroup.visible) return;
  ls.haloGroup.position.copy(ls.node.position);

  const shimmer = 0.5 + 0.5 * Math.sin(t * 3.6);
  for (let i = 0; i < ls.shimmerMats.length; i++) {
    const entry = ls.shimmerMats[i];
    entry.mat.emissiveIntensity = entry.base + 0.16 * shimmer;
  }

  const tilt = 0.34;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  for (let k = 0; k < ls.haloStars.length; k++) {
    const h = ls.haloStars[k];
    const ang = t * 1.35 + h.phase;
    const ex = Math.cos(ang) * h.rx;
    const ey = Math.sin(ang) * h.ry;
    const rx = ex * cosT - ey * sinT;
    const ry = ex * sinT + ey * cosT;
    const rz = 0.14 + Math.sin(ang + 0.6) * 0.10;
    h.sprite.position.set(rx, ry, rz);

    const tw = 0.5 + 0.5 * Math.sin(t * h.twinkleFreq + h.twinklePhase);
    h.sprite.scale.setScalar(h.baseScale * (0.68 + 0.52 * tw));
    h.mat.opacity = 0.56 + 0.42 * tw;
    h.mat.rotation = Math.sin(t * 0.9 + h.twinklePhase) * 0.18;
  }
}

export function updateCollectiblesVisuals(ctx, dt = 0) {
  const POP_DUR = 0.18;
  for (let i = 0; i < ctx._coins.length; i++) {
    const c = ctx._coins[i];
    if (!c.active) {
      if (c.popTimer > 0 && dt > 0) {
        c.popTimer = Math.max(0, c.popTimer - dt);
        const p = 1 - c.popTimer / POP_DUR;
        // Lively elastic collect flourish: snappy scale pop -> graceful spin-rise vanish
        const sc = p < 0.30 ? 1 + Math.sin((p / 0.30) * Math.PI * 0.5) * 0.56 : Math.max(0, 1.56 * Math.pow(1 - (p - 0.30) / 0.70, 1.35));
        c.node.scale.set(sc * (1 + 0.08 * Math.sin(p * Math.PI * 2)), sc, sc);
        c.node.position.set(c.basePos.x, c.basePos.y + 0.42 * Math.sin(p * Math.PI * 0.85), c.basePos.z);
        c.node.rotation.y += dt * 24;
        c.node.rotation.z = Math.sin(p * Math.PI * 2) * 0.18;
        if (c.popTimer === 0) {
          c.node.visible = false;
          c.node.scale.setScalar(1);
          c.node.rotation.z = 0;
        }
      }
      continue;
    }
    // Lively bob + subtle glint sway on ALL coins (both GLB spin-clip and fallback!)
    const bob = 0.048 * (0.5 + 0.5 * Math.sin(ctx._time * 3.3 + c.phase));
    c.node.position.set(c.basePos.x, c.basePos.y + bob, c.basePos.z);
    if (!c.hasSpinClip) {
      c.node.rotation.y = ctx._time * 2.7 + c.phase;
    }
    c.node.rotation.z = Math.sin(ctx._time * 2.2 + c.phase) * 0.065;
    if (dt > 0 && c.node.visible) {
      c.glintTimer = (c.glintTimer ?? ctx._randRange(0.35, 1.8)) - dt;
      if (c.glintTimer <= 0) {
        c.glintTimer = ctx._randRange(1.05, 2.25);
        const p = c.node.position;
        if (ctx._isNearCamera(p.x, 10.5)) {
          ctx.particles?.emitGlint(p.x, p.y + 0.05, p.z + 0.04, 0xfff5ad, 0.19);
        }
      }
    }
  }

  for (let i = 0; i < ctx._healthStars.length; i++) {
    const st = ctx._healthStars[i];
    if (!st.active) {
      if (st.popTimer > 0 && dt > 0) {
        st.popTimer = Math.max(0, st.popTimer - dt);
        const p = 1 - st.popTimer / POP_DUR;
        const sc = p < 0.38 ? 1 + (p / 0.38) * 0.56 : Math.max(0, 1.56 * (1 - (p - 0.38) / 0.62));
        st.node.scale.setScalar(sc);
        st.node.position.set(st.basePos.x, st.basePos.y + 0.42 * Math.sin(p * Math.PI), st.basePos.z);
        st.node.rotation.y += dt * 16;
        if (st.popTimer === 0) {
          st.node.visible = false;
          st.node.scale.setScalar(1);
        }
      }
      continue;
    }
    if (!st.hasFloatClip) {
      st.node.position.set(
        st.basePos.x,
        st.basePos.y + Math.sin(ctx._time * 2.8 + st.phase) * 0.06,
        st.basePos.z
      );
    }
    st.node.rotation.y = ctx._time * 1.85 + st.phase;
  }

  if (ctx._lastStar && ctx._lastStar.active) {
    const ls = ctx._lastStar;
    if (!ls.hasFloatClip) {
      ls.node.position.set(
        ls.basePos.x,
        ls.basePos.y + Math.sin(ctx._time * 2.4) * 0.075,
        ls.basePos.z
      );
    }
    ls.node.rotation.y = ctx._time * 1.35;
    const pulse = 1 + Math.sin(ctx._time * 3.8) * 0.05;
    ls.node.scale.setScalar(pulse);
    if (dt > 0 && ls.node.visible) {
      ls.glintTimer = (ls.glintTimer ?? 0.42) - dt;
      if (ls.glintTimer <= 0) {
        ls.glintTimer = ctx._randRange(0.36, 0.64);
        const p = ls.node.position;
        ctx.particles?.emitGlint(p.x, p.y, p.z, 0xfff2a6, 0.20);
      }
    }
    updateLastStarHalo(ctx, ctx._time);
  } else if (ctx._lastStar?.haloGroup) {
    ctx._lastStar.haloGroup.visible = false;
  }
}

const _tmpCollectRect = { x: 0, y: 0, w: 0, h: 0 };

export function checkCollectibleCollisions(ctx, phit, playerHearts) {
  for (let i = 0; i < ctx._coins.length; i++) {
    const c = ctx._coins[i];
    if (!c.active) continue;
    _tmpCollectRect.x = c.x;
    _tmpCollectRect.y = c.y;
    _tmpCollectRect.w = COIN_W;
    _tmpCollectRect.h = COIN_H;
    if (rectsIntersect(phit, _tmpCollectRect)) {
      c.active = false;
      c.popTimer = 0.18;
      c.node.visible = true;
      c.node.scale.setScalar(1.36);
      const pos = c.node.position;
      ctx.particles?.emitSparkle(pos.x, pos.y, pos.z, 10, 0xffd645);
      ctx.particles?.emitStarBurstGlints(pos.x, pos.y, pos.z, 5, 0xfff0a0, 0.78);
      ctx.particles?.emitPopup(pos.x, pos.y + 0.12, pos.z, `+${ctx._coinScore}`, '#ffe252', 0.92);
      ctx.audio?.playCoin(ctx._coinStreak, ctx._audioPan(pos.x));
      ctx._coinStreak = Math.min(8, ctx._coinStreak + 1);
      ctx._coinStreakTimer = 1.4;
      ctx.callbacks.onCoinCollected?.(ctx._coinScore, pos);
    }
  }

  let curHearts = playerHearts;
  if (curHearts < MAX_HEARTS) {
    for (let i = 0; i < ctx._healthStars.length; i++) {
      const st = ctx._healthStars[i];
      if (!st.active) continue;
      _tmpCollectRect.x = st.x;
      _tmpCollectRect.y = st.y;
      _tmpCollectRect.w = STAR_W;
      _tmpCollectRect.h = STAR_H;
      if (rectsIntersect(phit, _tmpCollectRect)) {
        st.active = false;
        st.popTimer = 0.14;
        st.node.visible = true;
        st.node.scale.setScalar(1.38);
        curHearts++;
        const pos = st.node.position;
        ctx.particles?.emitSparkle(pos.x, pos.y, pos.z, 14, st.colorHex);
        ctx.particles?.emitStarBurstGlints(pos.x, pos.y, pos.z, 6, st.colorHex, 0.92);
        ctx.particles?.emitPopup(pos.x, pos.y + 0.16, pos.z, 'HEAL!', '#6eff9a', 1.08);
        ctx.audio?.playStar(ctx._audioPan(pos.x));
        ctx.callbacks.onHealthStarCollected?.(pos);
        if (curHearts >= MAX_HEARTS) break;
      }
    }
  }

  if (ctx._lastStar && ctx._lastStar.active) {
    const ls = ctx._lastStar;
    _tmpCollectRect.x = ls.x;
    _tmpCollectRect.y = ls.y;
    _tmpCollectRect.w = LAST_STAR_W;
    _tmpCollectRect.h = LAST_STAR_H;
    if (rectsIntersect(phit, _tmpCollectRect)) {
      ls.active = false;
      ls.collected = true;
      ls.node.visible = false;
      if (ls.haloGroup) ls.haloGroup.visible = false;
      const pos = ls.node.position;
      ctx.particles?.emitCelebrationBurst(pos.x, pos.y, pos.z);
      ctx.particles?.emitStarBurstGlints(pos.x, pos.y, pos.z, 10, 0xfff29a, 1.25);
      ctx.audio?.playWin();
      ctx.callbacks.onLastStarCollected?.(pos);
    }
  }
}

export function makeFallbackCoin() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.10, 20),
    new THREE.MeshStandardMaterial({ color: 0xffce32, metalness: 0.76, roughness: 0.22 })
  );
  m.rotation.x = Math.PI / 2;
  g.add(m);
  return g;
}

export function makeFallbackStar(radius) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.OctahedronGeometry(radius, 1),
    new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.22, metalness: 0.25 })
  );
  g.add(m);
  return g;
}
