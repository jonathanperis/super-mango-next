import * as THREE from 'three';
import { FLOOR_Y } from '../../level/coordinates';
import { ACTOR_Z } from '../player';
import { resolveCollectibleZ } from './collectibles';
import { cloneMaterialsUnique, findAction, rectsIntersect, to3D } from './platforms';

export const WONDER_COIN_W = 24;
export const WONDER_COIN_H = 24;
export const WONDER_BUD_W = 22;
export const WONDER_BUD_H = 22;
export const WONDER_FLOWER_W = 26;
export const WONDER_FLOWER_H = 26;
export const WONDER_SEED_W = 24;
export const WONDER_SEED_H = 24;

export function spawnWonderCoins(ctx, coinsRaw = [], collectedIds = new Set<number>()) {
  for (let i = 0; i < coinsRaw.length; i++) {
    const item = coinsRaw[i];
    const id = Number(item.id ?? i + 1);
    const x = Number(item.x ?? 0);
    const y = Number(item.y ?? 140);
    const active = !collectedIds.has(id);

    const inst = ctx._instantiateAsset('wonder_coin', () => makeFallbackWonderCoin());
    const node = inst.node;
    const zPlane = resolveCollectibleZ(ctx, x + WONDER_COIN_W * 0.5, y + WONDER_COIN_H * 0.5);
    const basePos = to3D(x + WONDER_COIN_W * 0.5, y + WONDER_COIN_H * 0.5, zPlane);
    node.position.copy(basePos);
    node.visible = active;
    ctx.group.add(node);

    const spinAct = findAction(inst.actions, 'spin') || findAction(inst.actions, 'float');
    if (spinAct) {
      spinAct.setLoop(THREE.LoopRepeat, Infinity);
      spinAct.play();
    }

    ctx._wonderCoins.push({
      id,
      x,
      y,
      active,
      popTimer: 0,
      basePos,
      phase: i * 1.15,
      node,
      hasClip: Boolean(spinAct),
      glintTimer: 0.35 + i * 0.2,
    });
  }
}

export function spawnWonderBuds(ctx, budsRaw = []) {
  for (let i = 0; i < budsRaw.length; i++) {
    const item = budsRaw[i];
    const x = Number(item.x ?? 0);
    const y = Number(item.y ?? 232);
    const reward: 'coins' | 'bounce' | 'sparkle' =
      item.reward === 'bounce' || item.reward === 'sparkle' ? item.reward : 'coins';

    const inst = ctx._instantiateAsset('wonder_bud', () => makeFallbackWonderBud(reward));
    const node = inst.node;
    cloneMaterialsUnique(node);
    // Distinct reward telegraphing on WonderBudPetal so players immediately read each bud's payoff!
    const petalPalette =
      reward === 'coins'
        ? { color: 0xffb838, emissive: 0xe67e1e, intensity: 0.18 }
        : reward === 'bounce'
          ? { color: 0x36e680, emissive: 0x12ba64, intensity: 0.20 }
          : { color: 0xf46ee0, emissive: 0xd042be, intensity: 0.18 };
    node.traverse((obj: any) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        const mn = String(m.name || '').toLowerCase();
        if (mn.includes('petal')) {
          m.color.setHex(petalPalette.color);
          if (m.emissive) {
            m.emissive.setHex(petalPalette.emissive);
            m.emissiveIntensity = petalPalette.intensity;
          }
        }
      }
    });
    const zPlane = resolveCollectibleZ(ctx, x + WONDER_BUD_W * 0.5, y + WONDER_BUD_H * 0.5);
    const basePos = to3D(x + WONDER_BUD_W * 0.5, Math.min(FLOOR_Y, y + WONDER_BUD_H), zPlane);
    const groundY3 = ctx.physics?.raycastGroundY?.(basePos.x, basePos.y + 3.0, zPlane);
    if (typeof groundY3 === 'number') {
      basePos.y = groundY3;
    }
    node.position.copy(basePos);
    ctx.group.add(node);

    const idleAct = findAction(inst.actions, 'idle');
    const bloomAct = findAction(inst.actions, 'bloom') || findAction(inst.actions, 'open');
    if (idleAct) {
      idleAct.setLoop(THREE.LoopRepeat, Infinity);
      idleAct.play();
    }
    if (bloomAct) {
      bloomAct.setLoop(THREE.LoopOnce, 1);
      bloomAct.clampWhenFinished = true;
    }

    ctx._wonderBuds.push({
      x,
      y,
      reward,
      bloomed: false,
      bloomProgress: 0,
      phase: i * 1.4,
      wigglePhase: i * 1.4,
      proxBlend: 0,
      basePos,
      node,
      idleAction: idleAct,
      bloomAction: bloomAct,
    });
  }
}

export function spawnWonderFlower(ctx, raw) {
  if (!raw) return;
  const x = Number(raw.x ?? 1020);
  const y = Number(raw.y ?? 216);
  const inst = ctx._instantiateAsset('wonder_flower', () => makeFallbackWonderFlower());
  const node = inst.node;
  cloneMaterialsUnique(node);

  // Calibrate emissive & clearcoat so sculpted cyan petals, golden center, eyes & smile read crisply
  // without clipping to blown-out pure white in the bloom pass!
  const glowMats: Array<{ mat: THREE.MeshStandardMaterial; base: number }> = [];
  node.traverse((obj: any) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      const mn = String(m.name || '').toLowerCase();
      if (mn.includes('halo')) {
        m.emissiveIntensity = 0.44;
        if ('clearcoat' in m) m.clearcoat = 0.40;
        m.roughness = Math.max(0.22, m.roughness ?? 0.22);
        glowMats.push({ mat: m, base: 0.44 });
      } else if (mn.includes('petal')) {
        m.emissiveIntensity = 0.50;
        if ('clearcoat' in m) m.clearcoat = 0.45;
        m.roughness = Math.max(0.24, m.roughness ?? 0.24);
        glowMats.push({ mat: m, base: 0.50 });
      } else if (mn.includes('center')) {
        m.emissiveIntensity = 0.42;
        if ('clearcoat' in m) m.clearcoat = 0.32;
        m.roughness = Math.max(0.26, m.roughness ?? 0.26);
        glowMats.push({ mat: m, base: 0.42 });
      } else if (mn.includes('eyecatch')) {
        m.emissiveIntensity = 0.42;
      } else if (m.emissiveIntensity > 0.65) {
        m.emissiveIntensity = 0.52;
      }
    }
  });

  const zPlane = resolveCollectibleZ(ctx, x + WONDER_FLOWER_W * 0.5, y + WONDER_FLOWER_H * 0.5);
  const basePos = to3D(x + WONDER_FLOWER_W * 0.5, y + WONDER_FLOWER_H * 0.5, zPlane);
  node.position.copy(basePos);
  ctx.group.add(node);

  const floatAct = findAction(inst.actions, 'float');
  if (floatAct) {
    floatAct.setLoop(THREE.LoopRepeat, Infinity);
    floatAct.play();
  }

  // Soft pastel cyan-gold rim glow offset cleanly in front (never scorching the flower's glossy face!)
  const glow = new THREE.PointLight(0x64e8ff, 0.72, 4.4, 1.5);
  glow.position.set(0, 0.14, 0.58);
  node.add(glow);

  ctx._wonderFlower = {
    x,
    y,
    active: true,
    popTimer: 0,
    basePos,
    node,
    light: glow,
    glowMats,
    hasClip: Boolean(floatAct),
    glintTimer: 0.25,
  };
}

export function spawnWonderSeed(ctx, raw) {
  if (!raw) return;
  const x = Number(raw.x ?? 1504);
  const y = Number(raw.y ?? 124);
  const inst = ctx._instantiateAsset('wonder_seed', () => makeFallbackWonderSeed());
  const node = inst.node;
  const zPlane = resolveCollectibleZ(ctx, x + WONDER_SEED_W * 0.5, y + WONDER_SEED_H * 0.5);
  const basePos = to3D(x + WONDER_SEED_W * 0.5, y + WONDER_SEED_H * 0.5, zPlane);
  node.position.copy(basePos);
  ctx.group.add(node);

  const floatAct = findAction(inst.actions, 'float');
  if (floatAct) {
    floatAct.setLoop(THREE.LoopRepeat, Infinity);
    floatAct.play();
  }

  const glow = new THREE.PointLight(0x4effd6, 2.0, 4.4, 1.6);
  glow.position.set(0, 0.06, 0.25);
  node.add(glow);

  ctx._wonderSeed = {
    x,
    y,
    active: !ctx._wonderSeedCollected,
    popTimer: 0,
    basePos,
    node,
    light: glow,
    hasClip: Boolean(floatAct),
    glintTimer: 0.3,
  };
  node.visible = ctx._wonderSeed.active;
}

export function updateWonderEntities(ctx, dt = 0, player = null) {
  const t = ctx._time;
  const POP_DUR = 0.26;
  const px3 = player ? player.getCenterX() / 48 : -999;
  const py3 = player ? (300 - player.getFeetY()) / 48 : -999;

  // 1. Whimsy Coins (stately rhythmic bob, heroic tilt sway, glint pulse & celebratory spin-burst flourish!)
  for (let i = 0; i < ctx._wonderCoins.length; i++) {
    const wc = ctx._wonderCoins[i];
    if (!wc.active) {
      if (wc.popTimer > 0 && dt > 0) {
        wc.popTimer = Math.max(0, wc.popTimer - dt);
        const p = 1 - wc.popTimer / POP_DUR;
        const sc = p < 0.34 ? 1 + Math.sin((p / 0.34) * Math.PI * 0.5) * 0.72 : Math.max(0, 1.72 * Math.pow(1 - (p - 0.34) / 0.66, 1.3));
        wc.node.scale.setScalar(sc);
        wc.node.position.set(wc.basePos.x, wc.basePos.y + 0.56 * Math.sin(p * Math.PI * 0.85), wc.basePos.z);
        wc.node.rotation.y += dt * 22;
        wc.node.rotation.z = Math.sin(p * Math.PI * 2) * 0.16;
        if (wc.popTimer === 0) {
          wc.node.visible = false;
          wc.node.scale.setScalar(1);
          wc.node.rotation.z = 0;
        }
      }
      continue;
    }
    const wcBob = Math.sin(t * 2.9 + wc.phase) * 0.072;
    wc.node.position.set(wc.basePos.x, wc.basePos.y + wcBob, wc.basePos.z);
    if (!wc.hasClip) {
      wc.node.rotation.y = t * 2.25 + wc.phase;
    }
    wc.node.rotation.z = Math.sin(t * 1.9 + wc.phase) * 0.08;
    const wcPulse = 1 + Math.sin(t * 4.4 + wc.phase) * 0.032;
    wc.node.scale.setScalar(wcPulse);
    if (dt > 0 && wc.node.visible) {
      wc.glintTimer -= dt;
      if (wc.glintTimer <= 0) {
        wc.glintTimer = ctx._randRange(0.38, 0.78);
        const p = wc.node.position;
        if (ctx._isNearCamera(p.x, 11.5)) {
          ctx.particles?.emitGlint?.(p.x, p.y + 0.06, p.z + 0.05, 0xffe48a, 0.22);
        }
      }
    }
  }

  // 2. Pop-Up Whimsy Buds (phase-continuous gentle proximity anticipation -> single clean bloom -> calm steady glow!)
  for (let i = 0; i < ctx._wonderBuds.length; i++) {
    const bud = ctx._wonderBuds[i];
    if (!bud.bloomed) {
      // Smooth grounded + horizontal proximity (ignores Mango jumping high overhead; phase-integrated -> zero jitter!)
      const dx = Math.abs(bud.basePos.x - px3);
      const dy = Math.abs(bud.basePos.y - py3);
      const rawProx = dx < 2.2 && dy < 1.15 ? (1 - dx / 2.2) * (1 - dy / 1.15) : 0;
      const damp = dt > 0 ? Math.min(1, dt * 6.0) : 1;
      bud.proxBlend = (bud.proxBlend ?? 0) + (rawProx - (bud.proxBlend ?? 0)) * damp;
      const prox = bud.proxBlend;
      const freq = 3.0 + prox * 2.4;
      bud.wigglePhase = (bud.wigglePhase ?? bud.phase) + (dt > 0 ? dt * freq : 0);
      const wp = bud.wigglePhase;
      const amp = 0.042 + prox * 0.038;
      const idleBob = 1 + Math.sin(wp) * amp;
      bud.node.scale.set(idleBob, 1 / Math.sqrt(idleBob), idleBob);
      bud.node.rotation.z = Math.sin(wp * 0.72) * (0.042 + prox * 0.052);
      // Gentle teaser sparkle when Mango walks close to an un-popped Whimsy Bud
      if (prox > 0.35 && dt > 0 && bud.node.visible) {
        bud.teaseTimer = (bud.teaseTimer ?? 0.35) - dt;
        if (bud.teaseTimer <= 0) {
          bud.teaseTimer = 0.48;
          const p = bud.node.position;
          const col = bud.reward === 'bounce' ? 0x7affeb : bud.reward === 'coins' ? 0xffe866 : 0xff9cf6;
          ctx.particles?.emitGlint?.(p.x, p.y + 0.42, p.z + 0.06, col, 0.16);
        }
      }
    } else if (bud.bloomProgress < 1 && dt > 0) {
      bud.bloomProgress = Math.min(1, bud.bloomProgress + dt * 3.4);
      const p = bud.bloomProgress;
      // Elastic 2-stage bloom overshoot: snappy coil-pop -> springy settle
      const overshoot = p < 0.28
        ? 0.84 + 0.64 * Math.sin((p / 0.28) * Math.PI * 0.5)
        : 1.0 + Math.cos(((p - 0.28) / 0.72) * Math.PI * 2.5) * 0.42 * (1 - p);
      const sxz = Math.max(0.75, overshoot);
      const sy = Math.max(0.75, 1 + (overshoot - 1) * 0.9);
      bud.node.scale.set(sxz, sy, sxz);
      bud.node.rotation.z = Math.sin(p * Math.PI * 3) * 0.10 * (1 - p);
      const crown = bud.node.getObjectByName('WonderBudCrown');
      if (crown) {
        crown.scale.setScalar(0.55 + p * 0.88);
        crown.rotation.y = p * Math.PI * 1.75;
      }
    } else if (bud.bloomed) {
      // Calm, serene post-bloom breath (completely immune to player jumps or re-wiggling!)
      const calmPulse = 1.0 + Math.sin(t * 2.4 + bud.phase) * 0.025;
      bud.node.scale.setScalar(calmPulse);
      bud.node.rotation.z = 0;
    }
  }

  // 3. Wonder Flower
  const wf = ctx._wonderFlower;
  if (wf) {
    if (wf.active) {
      if (!wf.hasClip) {
        wf.node.position.set(wf.basePos.x, wf.basePos.y + Math.sin(t * 3.2) * 0.08, wf.basePos.z);
        wf.node.rotation.y = t * 1.9;
        wf.node.rotation.z = Math.sin(t * 2.6) * 0.12;
      } else {
        wf.node.rotation.y = Math.sin(t * 1.5) * 0.28;
      }
      const sc = 1 + Math.sin(t * 4.6) * 0.065;
      wf.node.scale.setScalar(sc);
      if (wf.glowMats && wf.glowMats.length > 0) {
        const lumPulse = 0.88 + 0.22 * (0.5 + 0.5 * Math.sin(t * 3.4));
        for (let mi = 0; mi < wf.glowMats.length; mi++) {
          wf.glowMats[mi].mat.emissiveIntensity = wf.glowMats[mi].base * lumPulse;
        }
      }
      if (wf.light) {
        wf.light.intensity = 0.62 + 0.18 * (0.5 + 0.5 * Math.sin(t * 3.4));
      }
      if (dt > 0 && wf.node.visible) {
        wf.glintTimer -= dt;
        if (wf.glintTimer <= 0) {
          wf.glintTimer = 0.28;
          ctx.particles?.emitGlint?.(wf.node.position.x, wf.node.position.y, wf.node.position.z, 0x7ef6ff, 0.24);
        }
        // Soft beckoning cyan-gold rising sparkles when within camera range!
        wf.auraTimer = (wf.auraTimer ?? 0.16) - dt;
        if (wf.auraTimer <= 0) {
          wf.auraTimer = 0.24;
          const p = wf.node.position;
          if (ctx._isNearCamera(p.x, 11.5)) {
            const ox = (ctx._rand() - 0.5) * 0.52;
            const oy = (ctx._rand() - 0.3) * 0.36;
            const col = ctx._rand() < 0.55 ? 0x5cf4ff : 0xffe46e;
            ctx.particles?.emitSparkle?.(p.x + ox, p.y + oy, p.z + 0.08, 1, col);
          }
        }
      }
    } else if (wf.popTimer > 0 && dt > 0) {
      wf.popTimer = Math.max(0, wf.popTimer - dt);
      const p = 1 - wf.popTimer / 0.26;
      const sc = 1 + p * 0.9;
      wf.node.scale.setScalar(Math.max(0, sc * (1 - p)));
      wf.node.rotation.y += dt * 20;
      if (wf.light) wf.light.intensity = 2.4 * (1 - p);
      if (wf.popTimer === 0) wf.node.visible = false;
    }
  }

  // 4. Wonder Seed
  const ws = ctx._wonderSeed;
  if (ws) {
    if (ws.active) {
      if (!ws.hasClip) {
        ws.node.position.set(ws.basePos.x, ws.basePos.y + Math.sin(t * 3.0 + 0.8) * 0.085, ws.basePos.z);
      }
      ws.node.rotation.y = t * 2.0;
      const sc = (ctx._wonderActive ? 1.12 : 1.0) + Math.sin(t * 4.8) * 0.06;
      ws.node.scale.setScalar(sc);
      if (ws.light) ws.light.intensity = ctx._wonderActive ? 2.6 : 1.6;
      if (dt > 0 && ws.node.visible) {
        ws.glintTimer -= dt;
        if (ws.glintTimer <= 0) {
          ws.glintTimer = 0.26;
          ctx.particles?.emitGlint?.(ws.node.position.x, ws.node.position.y, ws.node.position.z, 0x80ffd8, 0.22);
        }
        // Soft beckoning emerald-gold sparkles radiating from the Wonder Seed!
        ws.auraTimer = (ws.auraTimer ?? 0.14) - dt;
        if (ws.auraTimer <= 0) {
          ws.auraTimer = 0.22;
          const p = ws.node.position;
          if (ctx._isNearCamera(p.x, 11.5)) {
            const ox = (ctx._rand() - 0.5) * 0.48;
            const oy = (ctx._rand() - 0.3) * 0.36;
            const col = ctx._rand() < 0.55 ? 0x68ffd8 : 0xfff08a;
            ctx.particles?.emitSparkle?.(p.x + ox, p.y + oy, p.z + 0.08, 1, col);
          }
        }
      }
    } else if (ws.popTimer > 0 && dt > 0) {
      ws.popTimer = Math.max(0, ws.popTimer - dt);
      const p = 1 - ws.popTimer / 0.26;
      ws.node.scale.setScalar(Math.max(0, (1 + p * 0.9) * (1 - p)));
      ws.node.rotation.y += dt * 18;
      if (ws.light) ws.light.intensity = 2.8 * (1 - p);
      if (ws.popTimer === 0) ws.node.visible = false;
    }
  }
}

const _tmpWonderRect = { x: 0, y: 0, w: 0, h: 0 };

export function checkWonderCollisions(ctx, player, phit) {
  // 1. Big Whimsy Coins (3 per course)
  for (let i = 0; i < ctx._wonderCoins.length; i++) {
    const wc = ctx._wonderCoins[i];
    if (!wc.active) continue;
    _tmpWonderRect.x = wc.x;
    _tmpWonderRect.y = wc.y;
    _tmpWonderRect.w = WONDER_COIN_W;
    _tmpWonderRect.h = WONDER_COIN_H;
    if (rectsIntersect(phit, _tmpWonderRect)) {
      wc.active = false;
      wc.popTimer = 0.26;
      wc.node.visible = true;
      const pos = wc.node.position;
      const collected = ctx.getCollectedWonderCoinsCount();
      const total = ctx._wonderCoins.length;
      const isFinalCoin = collected >= total;
      const ringHex = isFinalCoin ? 0x78f5ff : collected === 2 ? 0xff8ef6 : 0xffe468;
      const ringRadius = isFinalCoin ? 1.12 : collected === 2 ? 0.92 : 0.78;
      ctx.particles?.emitShockwave?.(pos.x, pos.y, pos.z + 0.04, ringHex, ringRadius);
      if (isFinalCoin) {
        ctx.particles?.emitShockwave?.(pos.x, pos.y, pos.z + 0.06, 0xffe866, 0.78);
        ctx.particles?.emitCelebrationBurst?.(pos.x, pos.y + 0.08, pos.z);
        ctx.particles?.emitGlint?.(pos.x, pos.y + 0.14, pos.z + 0.08, 0xfff6b8, 0.34);
      } else {
        ctx.particles?.emitGlint?.(pos.x, pos.y + 0.10, pos.z + 0.06, ringHex, 0.26);
      }
      ctx.particles?.emitWonderPetalBurst?.(pos.x, pos.y, pos.z, isFinalCoin ? 24 : 18);
      ctx.particles?.emitSparkle?.(pos.x, pos.y, pos.z, isFinalCoin ? 18 : 14, 0xffd94a);
      ctx.particles?.emitStarBurstGlints?.(pos.x, pos.y, pos.z, isFinalCoin ? 10 : 8, isFinalCoin ? 0x78f5ff : 0xc996ff, isFinalCoin ? 1.2 : 1.05);
      ctx.particles?.emitPopup?.(
        pos.x,
        pos.y + 0.22,
        pos.z,
        isFinalCoin ? `ALL ${total}/${total} WHIMSY!` : `WHIMSY ${collected}/${total}!`,
        isFinalCoin ? '#78f5ff' : '#ffe66e',
        isFinalCoin ? 1.22 : 1.14
      );
      ctx.callbacks.onWonderCoinCollected?.(wc.id, collected, total, pos);
    }
  }

  // 2. Pop-Up Whimsy Buds
  for (let i = 0; i < ctx._wonderBuds.length; i++) {
    const bud = ctx._wonderBuds[i];
    if (bud.bloomed) continue;
    _tmpWonderRect.x = bud.x - 4;
    _tmpWonderRect.y = bud.y - 6;
    _tmpWonderRect.w = WONDER_BUD_W + 8;
    _tmpWonderRect.h = WONDER_BUD_H + 8;
    if (rectsIntersect(phit, _tmpWonderRect)) {
      bud.bloomed = true;
      bud.bloomProgress = 0.01;
      if (bud.bloomAction) {
        bud.idleAction?.stop?.();
        bud.bloomAction.reset().play();
      }
      const pos = bud.node.position;
      ctx.particles?.emitWonderPetalBurst?.(pos.x, pos.y + 0.24, pos.z, 16);
      ctx.particles?.emitSparkle?.(pos.x, pos.y + 0.24, pos.z, 12, 0xff9ef0);
      ctx.particles?.emitStarBurstGlints?.(pos.x, pos.y + 0.26, pos.z, 6, 0xffe878, 0.95);

      if (bud.reward === 'coins') {
        for (let k = 0; k < 5; k++) {
          ctx.particles?.emitSparkle?.(pos.x + (k - 2) * 0.18, pos.y + 0.35 + (k % 2) * 0.14, pos.z, 4, 0xffd848);
        }
        ctx.particles?.emitPopup?.(pos.x, pos.y + 0.45, pos.z, '+500 BLOSSOM!', '#ffe866', 1.08);
        ctx.audio?.playCoin?.(4, ctx._audioPan(pos.x));
      } else if (bud.reward === 'bounce') {
        if (player) {
          player.vy = -425;
          player.onGround = false;
          player.onVine = false;
          player._jumpTrailBoost = true;
          player._jumpTrailColor = 0x7affeb;
        }
        ctx.particles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, 'BLOOM HOP!', '#78ffdf', 1.08);
        ctx.audio?.playBounce?.('medium', ctx._audioPan(pos.x));
      } else {
        ctx.particles?.emitCelebrationBurst?.(pos.x, pos.y + 0.3, pos.z);
        ctx.particles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, '+300 SPARKLE!', '#ff9cf6', 1.08);
        ctx.audio?.playStar?.(ctx._audioPan(pos.x));
      }
      ctx.callbacks.onWonderBudTriggered?.(bud.reward, pos);
    }
  }

  // 3. Whimsy Flower -> activates Whimsy Mode!
  const wf = ctx._wonderFlower;
  if (wf && wf.active) {
    _tmpWonderRect.x = wf.x - 4;
    _tmpWonderRect.y = wf.y - 4;
    _tmpWonderRect.w = WONDER_FLOWER_W + 8;
    _tmpWonderRect.h = WONDER_FLOWER_H + 8;
    if (rectsIntersect(phit, _tmpWonderRect)) {
      wf.active = false;
      wf.popTimer = 0.26;
      ctx._wonderActive = true;
      const pos = wf.node.position;
      ctx.particles?.emitWonderPetalBurst?.(pos.x, pos.y, pos.z, 26);
      ctx.particles?.emitCelebrationBurst?.(pos.x, pos.y, pos.z);
      ctx.particles?.emitPopup?.(pos.x, pos.y + 0.36, pos.z, 'WHIMSY BLOOM!', '#78f5ff', 1.24);
      ctx.callbacks.onWonderFlowerCollected?.(pos);
    }
  }

  // 4. Whimsy Seed -> restores daylight + +1000 celebration!
  const ws = ctx._wonderSeed;
  if (ws && ws.active) {
    _tmpWonderRect.x = ws.x - 4;
    _tmpWonderRect.y = ws.y - 4;
    _tmpWonderRect.w = WONDER_SEED_W + 8;
    _tmpWonderRect.h = WONDER_SEED_H + 8;
    if (rectsIntersect(phit, _tmpWonderRect)) {
      ws.active = false;
      ws.popTimer = 0.26;
      ctx._wonderActive = false;
      ctx._wonderSeedCollected = true;
      const pos = ws.node.position;
      ctx.particles?.emitWonderPetalBurst?.(pos.x, pos.y, pos.z, 28);
      ctx.particles?.emitCelebrationBurst?.(pos.x, pos.y, pos.z);
      ctx.particles?.emitPopup?.(pos.x, pos.y + 0.38, pos.z, 'WHIMSY SEED! +1000', '#7effcf', 1.24);
      ctx.callbacks.onWonderSeedCollected?.(pos);
    }
  }
}

export function resetWonderInPlace(ctx) {
  ctx._wonderActive = false;
  if (ctx._wonderFlower && !ctx._wonderSeedCollected) {
    ctx._wonderFlower.active = true;
    ctx._wonderFlower.popTimer = 0;
    ctx._wonderFlower.node.visible = true;
    ctx._wonderFlower.node.scale.setScalar(1);
    if (ctx._wonderFlower.light) ctx._wonderFlower.light.intensity = 0.72;
  }
  const buds = ctx._wonderBuds || [];
  for (let i = 0; i < buds.length; i++) {
    const bud = buds[i];
    bud.bloomed = false;
    bud.bloomProgress = 0;
    bud.proxBlend = 0;
    bud.node.visible = true;
    bud.node.scale.set(1, 1, 1);
    bud.node.rotation.z = 0;
    const crown = bud.node.getObjectByName('WonderBudCrown');
    if (crown) {
      crown.scale.setScalar(0.68);
      crown.rotation.y = 0;
    }
    if (bud.bloomAction) {
      bud.bloomAction.stop();
      bud.bloomAction.reset();
    }
    if (bud.idleAction) {
      bud.idleAction.reset().play();
    }
  }
}

// ---------------------------------------------------------------------------
// Discoverable Ground-Pound Secret Coin Stashes (1 shared InstancedMesh!)
// ---------------------------------------------------------------------------

const _stashTmpMat = new THREE.Matrix4();
const _stashTmpPos = new THREE.Vector3();
const _stashTmpQuat = new THREE.Quaternion();
const _stashTmpScale = new THREE.Vector3();
const _stashZeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

export function spawnSecretStashes(ctx, stashesRaw = []) {
  ctx._secretStashes = [];
  ctx._secretStashInst = null;
  if (!Array.isArray(stashesRaw) || stashesRaw.length === 0) return;

  const ringGeo = new THREE.RingGeometry(0.16, 0.25, 22);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffe266,
    transparent: true,
    opacity: 0.84,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const inst = new THREE.InstancedMesh(ringGeo, ringMat, stashesRaw.length);
  inst.name = 'SecretStashRings';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.renderOrder = 3;

  for (let i = 0; i < stashesRaw.length; i++) {
    const item = stashesRaw[i];
    const id = Number(item.id ?? i + 1);
    const x = Number(item.x ?? 822);
    const y = Number(item.y ?? FLOOR_Y);
    const rewardScore = Number(item.reward_score ?? 500);
    const pos3 = to3D(x, y, ACTOR_Z);
    const hitGroundY = ctx.physics?.raycastGroundY?.(pos3.x, pos3.y + 3.0, ACTOR_Z);
    if (typeof hitGroundY === 'number') {
      pos3.y = hitGroundY + 0.016;
    } else {
      pos3.y += 0.016;
    }

    _stashTmpPos.copy(pos3);
    _stashTmpQuat.identity();
    _stashTmpScale.set(1, 1, 1);
    _stashTmpMat.compose(_stashTmpPos, _stashTmpQuat, _stashTmpScale);
    inst.setMatrixAt(i, _stashTmpMat);

    ctx._secretStashes.push({
      id,
      x,
      y,
      rewardScore,
      popped: false,
      phase: i * 1.9,
      glintTimer: 0.45 + i * 0.25,
      pos3,
    });
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  ctx.group.add(inst);
  ctx._secretStashInst = { mesh: inst, geo: ringGeo, mat: ringMat };
}

export function updateSecretStashes(ctx, dt = 0, player = null) {
  const stashes = ctx._secretStashes || [];
  const bundle = ctx._secretStashInst;
  if (!bundle || stashes.length === 0) return;

  const t = ctx._time;
  const px3 = player ? player.getCenterX() / 48 : -999;
  const py3 = player ? (300 - player.getFeetY()) / 48 : -999;
  let anyActive = false;

  for (let i = 0; i < stashes.length; i++) {
    const st = stashes[i];
    if (st.popped) {
      bundle.mesh.setMatrixAt(i, _stashZeroMat);
      continue;
    }
    anyActive = true;
    const near = Math.abs(st.pos3.x - px3) < 2.2 && Math.abs(st.pos3.y - py3) < 1.5;
    const pulse = 1.0 + Math.sin(t * (near ? 6.8 : 3.4) + st.phase) * (near ? 0.14 : 0.07);
    _stashTmpPos.copy(st.pos3);
    _stashTmpQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, t * 0.9 + st.phase);
    _stashTmpScale.set(pulse, 1, pulse);
    _stashTmpMat.compose(_stashTmpPos, _stashTmpQuat, _stashTmpScale);
    bundle.mesh.setMatrixAt(i, _stashTmpMat);

    if (dt > 0 && ctx._isNearCamera(st.pos3.x, 10.5)) {
      st.glintTimer -= dt * (near ? 2.2 : 1.0);
      if (st.glintTimer <= 0) {
        st.glintTimer = near ? 0.36 : 0.92;
        ctx.particles?.emitGlint?.(st.pos3.x, st.pos3.y + 0.08, st.pos3.z + 0.04, 0xffe878, near ? 0.22 : 0.15);
      }
    }
  }

  bundle.mesh.visible = anyActive;
  if (anyActive) {
    bundle.mesh.instanceMatrix.needsUpdate = true;
  }
}

export function handleGroundPoundShockwave(ctx, cx: number, cy: number, radiusPx = 76): number {
  const stashes = ctx._secretStashes || [];
  let poppedCount = 0;
  const r = Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 76;

  for (let i = 0; i < stashes.length; i++) {
    const st = stashes[i];
    if (st.popped) continue;
    const dist = Math.hypot(cx - st.x, cy - st.y);
    if (dist <= r) {
      st.popped = true;
      poppedCount++;
      const pos = st.pos3;
      ctx.particles?.emitShockwave?.(pos.x, pos.y + 0.04, pos.z, 0xffe252, 1.15);
      ctx.particles?.emitCelebrationBurst?.(pos.x, pos.y + 0.24, pos.z);
      ctx.particles?.emitStarBurstGlints?.(pos.x, pos.y + 0.28, pos.z, 8, 0xfff08a, 1.15);
      // 5-coin golden fountain burst!
      for (let k = 0; k < 5; k++) {
        ctx.particles?.emitSparkle?.(
          pos.x + (k - 2) * 0.20,
          pos.y + 0.30 + (k % 2) * 0.16,
          pos.z + 0.04,
          5,
          0xffd848
        );
      }
      ctx.particles?.emitPopup?.(pos.x, pos.y + 0.44, pos.z, `+${st.rewardScore} SECRET STASH!`, '#ffe866', 1.18);
      ctx.callbacks.onSecretStashFound?.(st.id, st.rewardScore, pos);
    }
  }

  if (poppedCount > 0) {
    updateSecretStashes(ctx, 0, null);
  }
  return poppedCount;
}

export function makeFallbackWonderCoin() {
  const g = new THREE.Group();
  g.name = 'WonderCoinFallback';
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.28, 0.065, 14, 28),
    new THREE.MeshPhysicalMaterial({
      color: 0xffd23f,
      emissive: 0xd98a12,
      emissiveIntensity: 0.28,
      metalness: 0.52,
      roughness: 0.2,
      clearcoat: 0.7,
    })
  );
  g.add(rim);

  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.24, 0.075, 22),
    new THREE.MeshPhysicalMaterial({
      color: 0xb968ff,
      emissive: 0x7038d8,
      emissiveIntensity: 0.34,
      metalness: 0.35,
      roughness: 0.22,
      clearcoat: 0.8,
    })
  );
  disc.rotation.x = Math.PI / 2;
  g.add(disc);

  const gem = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.14, 0),
    new THREE.MeshStandardMaterial({
      color: 0xfff094,
      emissive: 0xffc838,
      emissiveIntensity: 0.55,
      roughness: 0.16,
      metalness: 0.25,
    })
  );
  g.add(gem);
  return g;
}

export function makeFallbackWonderBud(reward: 'coins' | 'bounce' | 'sparkle') {
  const g = new THREE.Group();
  g.name = 'WonderBudFallback';
  const petalHex = reward === 'coins' ? 0xffb838 : reward === 'bounce' ? 0x36e680 : 0xf46ee0;

  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.06, 0.28, 10),
    new THREE.MeshStandardMaterial({ color: 0x45bd4b, roughness: 0.45 })
  );
  stem.position.y = 0.14;
  g.add(stem);

  const crown = new THREE.Group();
  crown.name = 'WonderBudCrown';
  crown.position.y = 0.32;
  const petalMat = new THREE.MeshPhysicalMaterial({
    color: petalHex,
    emissive: petalHex,
    emissiveIntensity: 0.22,
    roughness: 0.24,
    clearcoat: 0.65,
  });
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), petalMat);
    p.scale.set(1.0, 0.72, 1.15);
    p.position.set(Math.cos(a) * 0.12, 0.04, Math.sin(a) * 0.12);
    crown.add(p);
  }
  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.095, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0xfff8c2, emissive: 0xffe26a, emissiveIntensity: 0.45, roughness: 0.2 })
  );
  core.position.y = 0.06;
  crown.add(core);
  crown.scale.setScalar(0.68);
  g.add(crown);
  return g;
}

export function makeFallbackWonderFlower() {
  const g = new THREE.Group();
  g.name = 'WonderFlowerFallback';
  const petalMat = new THREE.MeshPhysicalMaterial({
    color: 0x4ae8ff,
    emissive: 0x2688ff,
    emissiveIntensity: 0.48,
    roughness: 0.18,
    clearcoat: 0.85,
  });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10), petalMat);
    p.scale.set(1.25, 0.82, 0.55);
    p.position.set(Math.cos(a) * 0.21, Math.sin(a) * 0.21, 0);
    p.rotation.z = a;
    g.add(p);
  }
  const center = new THREE.Mesh(
    new THREE.SphereGeometry(0.15, 16, 12),
    new THREE.MeshStandardMaterial({
      color: 0xfff59e,
      emissive: 0xffce3b,
      emissiveIntensity: 0.65,
      roughness: 0.16,
    })
  );
  g.add(center);
  return g;
}

export function makeFallbackWonderSeed() {
  const g = new THREE.Group();
  g.name = 'WonderSeedFallback';
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.28, 1),
    new THREE.MeshPhysicalMaterial({
      color: 0x4effc8,
      emissive: 0x16b892,
      emissiveIntensity: 0.52,
      roughness: 0.14,
      metalness: 0.18,
      clearcoat: 0.9,
    })
  );
  crystal.scale.set(0.86, 1.18, 0.86);
  g.add(crystal);

  const halo = new THREE.Mesh(
    new THREE.TorusGeometry(0.32, 0.032, 10, 24),
    new THREE.MeshStandardMaterial({
      color: 0xfff094,
      emissive: 0xffd24a,
      emissiveIntensity: 0.65,
      roughness: 0.2,
    })
  );
  halo.rotation.x = Math.PI * 0.38;
  g.add(halo);
  return g;
}
