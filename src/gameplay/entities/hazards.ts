import * as THREE from 'three';
import {
  TILE_SIZE,
  GAME_H,
  FLOOR_Y,
  FLOOR_GAP_W,
  RAIL_TILE_W,
  SPIKE_TILE_W,
  SPIKE_TILE_H,
  SAW_DISPLAY_H,
  WATER_ART_H,
  axeTrapY,
  circularSawY,
} from '../../level/coordinates';
import { ACTOR_Z, GRAVITY, SPIKE_PLAT_SRC_H } from '../player';
import { LAYER_PLATFORM_SOLID } from '../../physics/layers';
import {
  WATER_ACTOR_Z,
  HAZARD_Z,
  SAW_Z,
  AXE_Z,
  to3D,
  to3DInto,
  _tmpPos3,
  rectsIntersect,
  posMod,
  cloneMaterialsUnique,
  findAction,
  railWorldPos,
} from './platforms';

export const AXE_DISPLAY_H = 64;
export const AXE_SWING_AMPLITUDE = 60;
export const AXE_SWING_PERIOD = 2.0;
export const AXE_SPIN_SPEED = 180;

export const SAW_DISPLAY_W = 32;
export const SAW_SPIN_DEG_PER_SEC = 720;
export const SAW_PATROL_SPEED = 180;

export const SPIKE_PLAT_PIECE_W = 16;
export const SPIKE_DISPLAY_W = 24;
export const SPIKE_DISPLAY_H = 24;
export const SPIKE_SPIN_DEG_PER_SEC = 360;

export const FLAME_DISPLAY_W = 48;
export const FLAME_DISPLAY_H = 48;
export const FLAME_LAUNCH_VY = -627;
export const FLAME_RISE_DECEL = 800;
export const FLAME_APEX_Y = 60;
export const FLAME_FLIP_DURATION = 0.12;
export const FLAME_WAIT_DURATION = 1.5;

export function spawnSpikeRows(ctx, rowsRaw) {
  for (const rItem of rowsRaw) {
    const rx = Number(rItem.x ?? 0);
    const rcount = Math.max(1, Math.floor(Number(rItem.count ?? 1)));
    const ry = FLOOR_Y - SPIKE_TILE_H;
    const rowGroup = new THREE.Group();
    rowGroup.name = 'SpikeRow';
    ctx.group.add(rowGroup);
    for (let t = 0; t < rcount; t++) {
      const { node } = ctx._instantiateAsset('spike', () => makeFallbackSpike());
      node.position.copy(to3D(rx + (t + 0.5) * SPIKE_TILE_W, FLOOR_Y, ACTOR_Z));
      rowGroup.add(node);
    }
    ctx._spikeRows.push({ x: rx, y: ry, count: rcount, active: true, node: rowGroup });
  }
}

export function spawnSpikePlatforms(ctx, spsRaw) {
  if (!Array.isArray(spsRaw) || spsRaw.length === 0) return;
  const barMat = new THREE.MeshStandardMaterial({
    color: 0x46505c,
    metalness: 0.72,
    roughness: 0.35,
  });
  for (const spItem of spsRaw) {
    const sx = Number(spItem.x ?? 0);
    const sy = Number(spItem.y ?? 180);
    const tc = Math.max(2, Math.floor(Number(spItem.tile_count ?? 3)));
    const sw = tc * SPIKE_PLAT_PIECE_W;

    const spGroup = new THREE.Group();
    spGroup.name = 'SpikePlatform';
    ctx.group.add(spGroup);

    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(sw / TILE_SIZE, SPIKE_PLAT_SRC_H / TILE_SIZE, 0.88),
      barMat
    );
    bar.castShadow = true;
    bar.receiveShadow = true;
    bar.position.copy(to3D(sx + sw * 0.5, sy + SPIKE_PLAT_SRC_H * 0.5, ACTOR_Z));
    spGroup.add(bar);

    for (let t = 0; t < tc; t++) {
      const { node } = ctx._instantiateAsset('spike', () => makeFallbackSpike());
      node.position.copy(to3D(sx + (t + 0.5) * SPIKE_PLAT_PIECE_W, sy, ACTOR_Z));
      spGroup.add(node);
    }

    ctx._spikePlatforms.push({ x: sx, y: sy, w: sw, active: true, node: spGroup });
  }
}

export function spawnSpikeBlocks(ctx, sbsRaw) {
  for (const sbItem of sbsRaw) {
    const ridx = Math.floor(Number(sbItem.rail_index ?? 0));
    const rail = ctx._rails[ridx];
    if (!rail) continue;

    const t0 = Number(sbItem.t_offset ?? 0);
    const speed = Number(sbItem.speed ?? 2);
    const waiting = !rail.closed && rail.endCap === 0;
    const cpos = railWorldPos(rail, t0);
    const bx = cpos.x - SPIKE_DISPLAY_W * 0.5;
    const by = cpos.y - SPIKE_DISPLAY_H * 0.5;

    const inst = ctx._instantiateAsset('spike_block', () => makeFallbackSpikeBlock());
    const node = inst.node;
    const pos3 = to3D(cpos.x, cpos.y, HAZARD_Z);
    node.position.copy(pos3);
    ctx.group.add(node);

    const spinAct = findAction(inst.actions, 'spin');
    if (spinAct) {
      spinAct.setLoop(THREE.LoopRepeat, Infinity);
      spinAct.play();
    }

    ctx._spikeBlocks.push({
      railIndex: ridx,
      initT: t0,
      initWaiting: waiting,
      t: t0,
      speed,
      direction: 1,
      waiting,
      detached: false,
      fallVx: 0,
      fallVy: 0,
      x: bx,
      y: by,
      w: SPIKE_DISPLAY_W,
      h: SPIKE_DISPLAY_H,
      spinAngle: 0,
      active: true,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      hasSpinClip: Boolean(spinAct),
    });
  }
}

export function updateSpikeBlocks(ctx, dt, revealX) {
  for (let i = 0; i < ctx._spikeBlocks.length; i++) {
    const sb = ctx._spikeBlocks[i];
    if (!sb.active) continue;

    sb.prevPos3.copy(sb.currPos3);
    sb.spinAngle = (sb.spinAngle + SPIKE_SPIN_DEG_PER_SEC * dt) % 360;

    if (sb.waiting) {
      if (sb.x < revealX) {
        sb.waiting = false;
      } else {
        if (!sb.hasSpinClip) sb.node.rotation.z = -THREE.MathUtils.degToRad(sb.spinAngle);
        continue;
      }
    }

    if (sb.detached) {
      sb.fallVy += GRAVITY * dt;
      sb.x += sb.fallVx * dt;
      sb.y += sb.fallVy * dt;
      if (sb.y > GAME_H + 128) {
        sb.active = false;
        sb.node.visible = false;
        continue;
      }
    } else {
      const rail = ctx._rails[sb.railIndex];
      if (rail) {
        if (rail.closed) {
          sb.t = posMod(sb.t + sb.speed * dt, rail.count);
        } else {
          sb.t += sb.speed * sb.direction * dt;
          if (sb.t >= rail.count - 1) {
            if (rail.endCap !== 0) {
              sb.t = rail.count - 1;
              sb.direction = -1;
            } else {
              sb.detached = true;
              sb.fallVx = sb.speed * RAIL_TILE_W * sb.direction;
              sb.fallVy = 0;
              if (!sb.hasSpinClip) sb.node.rotation.z = -THREE.MathUtils.degToRad(sb.spinAngle);
              continue;
            }
          } else if (sb.t <= 0) {
            sb.t = 0;
            sb.direction = 1;
          }
        }
        const tSafe = !rail.closed && sb.t >= rail.count - 1 ? rail.count - 1 - 0.0001 : sb.t;
        const cpos = railWorldPos(rail, tSafe);
        sb.x = cpos.x - SPIKE_DISPLAY_W * 0.5;
        sb.y = cpos.y - SPIKE_DISPLAY_H * 0.5;
      }
    }

    to3DInto(sb.x + SPIKE_DISPLAY_W * 0.5, sb.y + SPIKE_DISPLAY_H * 0.5, HAZARD_Z, sb.currPos3);
    sb.node.position.copy(sb.currPos3);
    if (!sb.hasSpinClip) {
      sb.node.rotation.z = -THREE.MathUtils.degToRad(sb.spinAngle);
    }
  }
}

export function spawnAxeTraps(ctx, axesRaw) {
  for (const aItem of axesRaw) {
    const pillarX = Number(aItem.pillar_x ?? 256);
    const ay = axeTrapY(aItem);
    const ax = pillarX + TILE_SIZE * 0.5;
    const mode = String(aItem.mode || 'PENDULUM').toUpperCase();

    const { node } = ctx._instantiateAsset('axe_trap', () => makeFallbackAxe());
    node.position.copy(to3D(ax, ay + 4, AXE_Z));
    ctx.group.add(node);

    ctx._axeTraps.push({
      x: ax,
      y: ay,
      mode,
      angle: 0,
      prevAngle: 0,
      time: 0,
      active: true,
      node,
    });
  }
}

export function updateAxeTraps(ctx, dt) {
  for (let i = 0; i < ctx._axeTraps.length; i++) {
    const a = ctx._axeTraps[i];
    if (!a.active) continue;
    a.prevAngle = a.angle;
    if (a.mode === 'PENDULUM') {
      a.time = (a.time + dt) % AXE_SWING_PERIOD;
      a.angle = AXE_SWING_AMPLITUDE * Math.sin(((Math.PI * 2) / AXE_SWING_PERIOD) * a.time);
      if ((a.prevAngle < 0 && a.angle >= 0) || (a.prevAngle > 0 && a.angle <= 0)) {
        const ax3 = a.x / TILE_SIZE;
        if (ctx._isNearCamera(ax3, 6.2)) {
          ctx.audio?.playAxeWhoosh(ctx._audioPan(ax3));
        }
      }
    } else {
      a.angle = (a.angle + AXE_SPIN_SPEED * dt) % 360;
      if (a.prevAngle > a.angle) {
        const ax3 = a.x / TILE_SIZE;
        if (ctx._isNearCamera(ax3, 6.2)) {
          ctx.audio?.playAxeWhoosh(ctx._audioPan(ax3));
        }
      }
    }
    a.node.rotation.z = -THREE.MathUtils.degToRad(a.angle);
  }
}

export function spawnCircularSaws(ctx, sawsRaw) {
  for (const sItem of sawsRaw) {
    const sx = Number(sItem.x ?? 0);
    const sy = circularSawY(sItem);
    const inst = ctx._instantiateAsset('circular_saw', () => makeFallbackSaw());
    const node = inst.node;

    const spinAct = findAction(inst.actions, 'spin');
    if (spinAct) {
      spinAct.setLoop(THREE.LoopRepeat, Infinity);
      spinAct.play();
    }

    const pos3 = to3D(sx + SAW_DISPLAY_W * 0.5, sy + SAW_DISPLAY_H * 0.5, SAW_Z);
    node.position.copy(pos3);
    ctx.group.add(node);

    ctx._circularSaws.push({
      initX: sx,
      initDir: Math.floor(Number(sItem.direction ?? 1)) || 1,
      x: sx,
      y: sy,
      w: SAW_DISPLAY_W,
      h: SAW_DISPLAY_H,
      patrolX0: Number(sItem.patrol_x0 ?? sx),
      patrolX1: Number(sItem.patrol_x1 ?? sx + 96),
      direction: Math.floor(Number(sItem.direction ?? 1)) || 1,
      spinAngle: 0,
      active: true,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      hasSpinClip: Boolean(spinAct),
    });
  }
}

export function updateCircularSaws(ctx, dt) {
  let bestIntensity = 0;
  let bestPan = 0;
  for (let i = 0; i < ctx._circularSaws.length; i++) {
    const s = ctx._circularSaws[i];
    if (!s.active) continue;
    s.prevPos3.copy(s.currPos3);
    s.spinAngle = (s.spinAngle + SAW_SPIN_DEG_PER_SEC * dt) % 360;
    s.x += SAW_PATROL_SPEED * s.direction * dt;
    if (s.x >= s.patrolX1) {
      s.x = s.patrolX1;
      s.direction = -1;
    } else if (s.x <= s.patrolX0) {
      s.x = s.patrolX0;
      s.direction = 1;
    }
    to3DInto(s.x + SAW_DISPLAY_W * 0.5, s.y + SAW_DISPLAY_H * 0.5, SAW_Z, s.currPos3);
    s.node.position.copy(s.currPos3);
    if (!s.hasSpinClip) {
      s.node.rotation.z = -THREE.MathUtils.degToRad(s.spinAngle);
    }
    const dist = Math.abs(s.currPos3.x - ctx._camFocusX);
    if (dist < 6.4) {
      const intensity = Math.pow(1 - dist / 6.4, 1.5);
      if (intensity > bestIntensity) {
        bestIntensity = intensity;
        bestPan = ctx._audioPan(s.currPos3.x);
      }
    }
  }
  ctx.audio?.setSawProximity?.(bestIntensity, bestPan);
}

function _styleFlameNode(node, isFire) {
  node.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const nm = String(obj.name || '').toLowerCase();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      const mn = String(m.name || '').toLowerCase();
      const isCore = nm.includes('core') || nm.includes('inner') || mn.includes('core') || mn.includes('inner');
      if (isFire) {
        m.color.setHex(isCore ? 0xfff0a0 : 0xff5410);
        if (m.emissive) {
          m.emissive.setHex(isCore ? 0xffd240 : 0xff6a14);
          m.emissiveIntensity = isCore ? 1.85 : 1.25;
        }
      } else {
        m.color.setHex(isCore ? 0xcdf6ff : 0x099ee8);
        if (m.emissive) {
          m.emissive.setHex(isCore ? 0x70eaff : 0x12c2ff);
          m.emissiveIntensity = isCore ? 1.65 : 1.05;
        }
      }
      m.roughness = isCore ? 0.14 : 0.22;
    }
  });
}

export function spawnFlames(ctx, flamesRaw, isFire) {
  const glowHex = isFire ? 0xff8822 : 0x18c8ff;

  for (let i = 0; i < flamesRaw.length; i++) {
    const fItem = flamesRaw[i];
    const gapX = Number(fItem.x ?? 0);
    const fx = gapX + (FLOOR_GAP_W - FLAME_DISPLAY_W) * 0.5;
    const startY = FLOOR_Y + TILE_SIZE;

    const inst = ctx._instantiateAsset('flame', () => makeFallbackFlame());
    const node = inst.node;
    cloneMaterialsUnique(node);
    _styleFlameNode(node, isFire);

    const flickerAct = findAction(inst.actions, 'flicker') || Object.values(inst.actions)[0];
    if (flickerAct) {
      flickerAct.setLoop(THREE.LoopRepeat, Infinity);
      flickerAct.play();
    }

    const light = new THREE.PointLight(glowHex, 0, 3.6, 1.8);
    light.position.set(0, 0.12, 0.25);
    node.add(light);

    const pos3 = to3D(fx + FLAME_DISPLAY_W * 0.5, startY + FLAME_DISPLAY_H * 0.5, WATER_ACTOR_Z);
    node.position.copy(pos3);
    node.visible = false;
    ctx.group.add(node);

    ctx._flames.push({
      gapX,
      startY,
      initTimer: i * 0.5,
      x: fx,
      y: startY,
      vy: 0,
      angle: 0,
      state: 0,
      timer: i * 0.5,
      telegraphTick: 0,
      isFire,
      active: true,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      light,
      hasFlickerClip: Boolean(flickerAct),
    });
  }
}

export function updateFlames(ctx, dt) {
  for (let i = 0; i < ctx._flames.length; i++) {
    const f = ctx._flames[i];
    if (!f.active) continue;
    f.prevPos3.copy(f.currPos3);

    if (f.state === 0) {
      f.timer -= dt;
      // 0.45s glowing cyan/ember vortex warning on the gap surface before eruption!
      if (f.timer <= 0.45 && f.timer > 0) {
        f.telegraphTick -= dt;
        if (f.telegraphTick <= 0) {
          f.telegraphTick = 0.14;
          const surfPos = to3DInto(f.x + FLAME_DISPLAY_W * 0.5, GAME_H - WATER_ART_H, WATER_ACTOR_Z, _tmpPos3);
          if (ctx._isNearCamera(surfPos.x, 8.5)) {
            ctx.particles?.emitFlameVortex(surfPos.x, surfPos.y, surfPos.z, f.isFire);
          }
        }
      }
      if (f.timer <= 0) {
        f.state = 1;
        f.y = f.startY;
        f.vy = FLAME_LAUNCH_VY;
        // Rising flame: 180° puts round fireball head UP and wispy flame tips trailing DOWN!
        f.angle = 180;
        f.timer = 0;
        f.telegraphTick = 0;
        const fx3 = (f.x + FLAME_DISPLAY_W * 0.5) / TILE_SIZE;
        if (ctx._isNearCamera(fx3, 6.2)) {
          ctx.audio?.playFlameErupt(ctx._audioPan(fx3));
        }
      }
    } else if (f.state === 1) {
      f.vy += FLAME_RISE_DECEL * dt;
      f.y += f.vy * dt;
      f.angle = 180;

      // Solid platform ceiling deflection via Rapier raycast (never phases through float platforms!)
      let hitCeiling = false;
      if (ctx.physics && f.vy < 0) {
        const fx3 = (f.x + FLAME_DISPLAY_W * 0.5) / TILE_SIZE;
        const fy3 = (GAME_H - (f.y + FLAME_DISPLAY_H * 0.5)) / TILE_SIZE;
        const ray = ctx.physics.raycastSolid(fx3, fy3, WATER_ACTOR_Z, 0, 1, 0, 0.52, LAYER_PLATFORM_SOLID);
        if (ray.hit) {
          const capY = GAME_H - (ray.y - 0.36) * TILE_SIZE - FLAME_DISPLAY_H * 0.5;
          f.y = Math.max(f.y, capY);
          hitCeiling = true;
          ctx.particles?.emitFlameSpark(ray.x, ray.y - 0.06, WATER_ACTOR_Z, f.isFire);
          ctx.particles?.emitGlint(ray.x, ray.y - 0.06, WATER_ACTOR_Z, f.isFire ? 0xffae34 : 0x5aefff, 0.24);
        }
      }

      if (hitCeiling || f.y <= FLAME_APEX_Y || f.vy >= 0) {
        f.y = Math.max(f.y, FLAME_APEX_Y);
        f.vy = 0;
        f.state = 2;
        f.timer = 0;
      }
    } else if (f.state === 2) {
      f.timer += dt;
      // Smooth 180° -> 0° apex flip so head rotates downward before plunging!
      f.angle = 180 * (1 - Math.min(1, f.timer / FLAME_FLIP_DURATION));
      if (f.timer >= FLAME_FLIP_DURATION) {
        f.angle = 0;
        f.vy = 0;
        f.state = 3;
      }
    } else {
      f.vy += GRAVITY * dt;
      f.y += f.vy * dt;
      f.angle = 0;
      if (f.y >= f.startY) {
        f.y = f.startY;
        f.vy = 0;
        f.angle = 180;
        f.state = 0;
        f.timer = FLAME_WAIT_DURATION;
      }
    }

    const visible = f.state !== 0 && (!ctx._cullingEnabled || Math.abs((f.x + FLAME_DISPLAY_W * 0.5) / TILE_SIZE - ctx._camFocusX) <= 15.0);
    f.node.visible = visible;
    f.light.intensity = visible ? (f.isFire ? 2.4 : 2.0) : 0;
    if (visible) {
      to3DInto(f.x + FLAME_DISPLAY_W * 0.5, f.y + FLAME_DISPLAY_H * 0.5, WATER_ACTOR_Z, f.currPos3);
      f.node.position.copy(f.currPos3);
      f.node.rotation.z = -THREE.MathUtils.degToRad(f.angle);
      if (!f.hasFlickerClip) {
        const flick = 1 + Math.sin(ctx._time * 28 + f.gapX) * 0.08;
        const inv = 1 / Math.sqrt(flick);
        f.node.scale.set(inv, flick, inv);
      }
      f.sparkTimer = (f.sparkTimer ?? 0.04) - dt;
      if (f.sparkTimer <= 0) {
        f.sparkTimer = 0.075;
        ctx.particles?.emitFlameSpark(f.currPos3.x, f.currPos3.y, f.currPos3.z, f.isFire);
      }
    }
  }
}

export function resetHazardsInPlace(ctx) {
  for (const sb of ctx._spikeBlocks) {
    const rail = ctx._rails[sb.railIndex];
    sb.t = sb.initT;
    sb.direction = 1;
    sb.waiting = sb.initWaiting;
    sb.detached = false;
    sb.fallVx = 0;
    sb.fallVy = 0;
    sb.active = true;
    sb.node.visible = true;
    if (rail) {
      const cpos = railWorldPos(rail, sb.t);
      sb.x = cpos.x - SPIKE_DISPLAY_W * 0.5;
      sb.y = cpos.y - SPIKE_DISPLAY_H * 0.5;
      const pos3 = to3D(cpos.x, cpos.y, HAZARD_Z);
      sb.prevPos3.copy(pos3);
      sb.currPos3.copy(pos3);
      sb.node.position.copy(pos3);
    }
  }
  for (const s of ctx._circularSaws) {
    s.x = s.initX;
    s.direction = s.initDir;
    const pos3 = to3D(s.x + SAW_DISPLAY_W * 0.5, s.y + SAW_DISPLAY_H * 0.5, SAW_Z);
    s.prevPos3.copy(pos3);
    s.currPos3.copy(pos3);
    s.node.position.copy(pos3);
  }
  for (const f of ctx._flames) {
    f.y = f.startY;
    f.vy = 0;
    f.angle = 0;
    f.state = 0;
    f.timer = f.initTimer;
    f.node.visible = false;
    f.light.intensity = 0;
  }
}

const _tmpHazBox = { x: 0, y: 0, w: 0, h: 0 };

export function testHazardDamage(ctx, phit) {
  for (let i = 0; i < ctx._axeTraps.length; i++) {
    const a = ctx._axeTraps[i];
    if (!a.active) continue;
    const arm = (AXE_DISPLAY_H - 4) * 0.7;
    const rad = THREE.MathUtils.degToRad(a.angle);
    const bladeCx = a.x - arm * Math.sin(rad);
    const bladeCy = a.y + 4 + arm * Math.cos(rad);
    _tmpHazBox.x = bladeCx - 14;
    _tmpHazBox.y = bladeCy - 14;
    _tmpHazBox.w = 28;
    _tmpHazBox.h = 28;
    if (rectsIntersect(phit, _tmpHazBox)) {
      ctx.callbacks.onPlayerDamaged?.(bladeCx, bladeCy, 'axe');
      return true;
    }
  }

  for (let i = 0; i < ctx._circularSaws.length; i++) {
    const s = ctx._circularSaws[i];
    if (!s.active) continue;
    _tmpHazBox.x = s.x + 4;
    _tmpHazBox.y = s.y + 4;
    _tmpHazBox.w = SAW_DISPLAY_W - 8;
    _tmpHazBox.h = SAW_DISPLAY_H - 8;
    if (rectsIntersect(phit, _tmpHazBox)) {
      ctx.callbacks.onPlayerDamaged?.(_tmpHazBox.x + _tmpHazBox.w * 0.5, _tmpHazBox.y + _tmpHazBox.h * 0.5, 'saw');
      return true;
    }
  }

  for (let i = 0; i < ctx._spikeBlocks.length; i++) {
    const sb = ctx._spikeBlocks[i];
    if (!sb.active) continue;
    _tmpHazBox.x = sb.x;
    _tmpHazBox.y = sb.y;
    _tmpHazBox.w = sb.w;
    _tmpHazBox.h = sb.h;
    if (rectsIntersect(phit, _tmpHazBox)) {
      ctx.callbacks.onPlayerDamaged?.(_tmpHazBox.x + _tmpHazBox.w * 0.5, _tmpHazBox.y + _tmpHazBox.h * 0.5, 'spike_block');
      return true;
    }
  }

  for (let i = 0; i < ctx._spikeRows.length; i++) {
    const sr = ctx._spikeRows[i];
    if (!sr.active) continue;
    for (let t = 0; t < sr.count; t++) {
      _tmpHazBox.x = sr.x + t * SPIKE_TILE_W;
      _tmpHazBox.y = sr.y;
      _tmpHazBox.w = SPIKE_TILE_W;
      _tmpHazBox.h = SPIKE_TILE_H;
      if (rectsIntersect(phit, _tmpHazBox)) {
        ctx.callbacks.onPlayerDamaged?.(_tmpHazBox.x + _tmpHazBox.w * 0.5, _tmpHazBox.y + _tmpHazBox.h * 0.5, 'spike');
        return true;
      }
    }
  }

  for (let i = 0; i < ctx._spikePlatforms.length; i++) {
    const sp = ctx._spikePlatforms[i];
    if (!sp.active) continue;
    _tmpHazBox.x = sp.x;
    _tmpHazBox.y = sp.y - 2;
    _tmpHazBox.w = sp.w;
    _tmpHazBox.h = SPIKE_PLAT_SRC_H + 2;
    if (rectsIntersect(phit, _tmpHazBox)) {
      ctx.callbacks.onPlayerDamaged?.(_tmpHazBox.x + _tmpHazBox.w * 0.5, _tmpHazBox.y + _tmpHazBox.h * 0.5, 'spike_platform');
      return true;
    }
  }

  for (let i = 0; i < ctx._flames.length; i++) {
    const f = ctx._flames[i];
    if (!f.active || f.state === 0) continue;
    _tmpHazBox.x = f.x + 17;
    _tmpHazBox.y = f.y + 17;
    _tmpHazBox.w = 14;
    _tmpHazBox.h = 15;
    if (rectsIntersect(phit, _tmpHazBox)) {
      ctx.callbacks.onPlayerDamaged?.(_tmpHazBox.x + _tmpHazBox.w * 0.5, _tmpHazBox.y + _tmpHazBox.h * 0.5, 'flame');
      return true;
    }
  }

  return false;
}

export function interpolateHazards(ctx, alpha) {
  for (let i = 0; i < ctx._spikeBlocks.length; i++) {
    const sb = ctx._spikeBlocks[i];
    if (sb.active && sb.prevPos3 && sb.currPos3) sb.node.position.lerpVectors(sb.prevPos3, sb.currPos3, alpha);
  }
  for (let i = 0; i < ctx._circularSaws.length; i++) {
    const s = ctx._circularSaws[i];
    if (s.active && s.prevPos3 && s.currPos3) s.node.position.lerpVectors(s.prevPos3, s.currPos3, alpha);
  }
  for (let i = 0; i < ctx._flames.length; i++) {
    const f = ctx._flames[i];
    if (f.active && f.state !== 0 && f.prevPos3 && f.currPos3) {
      f.node.position.lerpVectors(f.prevPos3, f.currPos3, alpha);
    }
  }
}

export function makeFallbackSpike() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.ConeGeometry(0.11, 0.32, 10),
    new THREE.MeshStandardMaterial({ color: 0xc8d6e4, metalness: 0.84, roughness: 0.25 })
  );
  m.position.y = 0.16;
  g.add(m);
  return g;
}

export function makeFallbackSpikeBlock() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(0.48, 0.48, 0.48),
    new THREE.MeshStandardMaterial({ color: 0x566270, metalness: 0.72, roughness: 0.32 })
  );
  g.add(m);
  return g;
}

export function makeFallbackAxe() {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.045, 1.15, 8),
    new THREE.MeshStandardMaterial({ color: 0x454e59, metalness: 0.7, roughness: 0.35 })
  );
  shaft.position.y = -0.57;
  g.add(shaft);
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.34, 0.08),
    new THREE.MeshStandardMaterial({ color: 0xcad6e2, metalness: 0.85, roughness: 0.22 })
  );
  blade.position.y = -1.06;
  g.add(blade);
  return g;
}

export function makeFallbackSaw() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.35, 0.08, 16),
    new THREE.MeshStandardMaterial({ color: 0xc2d0de, metalness: 0.86, roughness: 0.22 })
  );
  m.rotation.x = Math.PI / 2;
  g.add(m);
  return g;
}

export function makeFallbackFlame() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 10),
    new THREE.MeshStandardMaterial({
      color: 0x099ee8,
      emissive: 0x12c2ff,
      emissiveIntensity: 1.2,
      roughness: 0.2,
    })
  );
  m.scale.set(0.85, 1.4, 0.85);
  g.add(m);
  return g;
}
