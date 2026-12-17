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
  isNearVisual,
  convertHierarchyToClay,
  CLAY_PRESET_HAZARD,
  mergeSculptedParts,
  makeSculptedBoulderGeometry,
  makeSculptedMossCushionGeometry,
  makeSculptedLogGeometry,
  makeBeveledSlabGeo,
  type SculptPartSpec,
} from './platforms';
import { applyStylizedClayShading } from '../../render/dioramaScene';

function _trackHazardDisposable(ctx: any, item: { dispose?: () => void } | null | undefined) {
  if (!item?.dispose) return;
  if (!ctx._levelDisposables) ctx._levelDisposables = [];
  ctx._levelDisposables.push(item);
}

function _createFlameCoronaTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([255, 244, 188, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const c = canvas.getContext('2d')!;
  const grad = c.createRadialGradient(size * 0.5, size * 0.5, 2, size * 0.5, size * 0.5, size * 0.5);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.28, 'rgba(255, 232, 160, 0.72)');
  grad.addColorStop(0.62, 'rgba(255, 150, 40, 0.24)');
  grad.addColorStop(1.0, 'rgba(255, 90, 0, 0.0)');
  c.fillStyle = grad;
  c.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function _makeBeveledSlabGeometry(w: number, h: number, d: number, bevel = 0.028): THREE.BufferGeometry {
  return makeBeveledSlabGeo(w, h, d, 0, 0, 0, bevel);
}

function _buildSpikeRockBedGeometry(rowW3: number): THREE.BufferGeometry {
  const parts: SculptPartSpec[] = [];
  const bedW = rowW3 + 0.14;
  // Grounded carved stone cradle tucked -0.04m into turf beneath SpikeBase plates
  parts.push({
    geo: makeBeveledSlabGeo(bedW, 0.072, 0.34, 0, -0.008, 0, 0.022),
    color: 0x76808b,
    bottomShade: 0.34,
    topLift: 0.08,
  });

  // Ring of organic rounded river pebbles framing front, back & ends of the spike strip
  const cols = Math.max(3, Math.round(rowW3 * 3.0));
  for (let i = 0; i < cols; i++) {
    const u = cols === 1 ? 0 : i / (cols - 1) - 0.5;
    const px = u * (bedW - 0.14);
    for (const zSign of [-1, 1]) {
      const pebble = makeSculptedBoulderGeometry(
        0.075 + 0.018 * ((i + (zSign > 0 ? 1 : 0)) % 2),
        0.046,
        0.068,
        px,
        0.016,
        zSign * 0.148,
        i * 1.9 + zSign,
        1
      );
      parts.push({
        geo: pebble,
        color: (i + (zSign > 0 ? 1 : 0)) % 2 === 0 ? 0x89949e : 0x6d7884,
        bottomShade: 0.30,
        topLift: 0.10,
      });
    }
  }
  for (const xSign of [-1, 1]) {
    parts.push({
      geo: makeSculptedBoulderGeometry(0.074, 0.052, 0.105, xSign * (bedW * 0.5 - 0.03), 0.016, 0, xSign * 2.3, 1),
      color: 0x828d98,
      bottomShade: 0.30,
      topLift: 0.10,
    });
    parts.push({
      geo: makeSculptedMossCushionGeometry(0.085, 0.038, 0.115, xSign * (bedW * 0.5 + 0.01), 0.008, 0.02, xSign * 3.1),
      color: 0x58b842,
      bottomShade: 0.24,
      topLift: 0.14,
    });
  }
  const mossCount = Math.max(2, Math.round(rowW3 * 1.8));
  for (let m = 0; m < mossCount; m++) {
    const u = mossCount === 1 ? 0 : m / (mossCount - 1) - 0.5;
    const mx = u * (bedW - 0.18);
    const zSign = m % 2 === 0 ? 1 : -1;
    parts.push({
      geo: makeSculptedMossCushionGeometry(0.095, 0.034, 0.065, mx, 0.012, zSign * 0.165, m * 2.4 + zSign),
      color: m % 2 === 0 ? 0x64c44b : 0x4ca638,
      bottomShade: 0.24,
      topLift: 0.14,
    });
  }

  return mergeSculptedParts(parts);
}

function _buildAxeCrestBracketGeometry(): THREE.BufferGeometry {
  const parts: SculptPartSpec[] = [];

  // 1. Carved arched stone crest plaque (matching Concept 2 right-spire bracket)
  const bevel = 0.020;
  const shieldShape = new THREE.Shape();
  shieldShape.moveTo(-0.14, -0.14);
  shieldShape.lineTo(0.14, -0.14);
  shieldShape.quadraticCurveTo(0.22, -0.04, 0.21, 0.22);
  shieldShape.quadraticCurveTo(0.20, 0.34, 0.0, 0.36);
  shieldShape.quadraticCurveTo(-0.20, 0.34, -0.21, 0.22);
  shieldShape.quadraticCurveTo(-0.22, -0.04, -0.14, -0.14);
  shieldShape.closePath();
  const shieldGeo = new THREE.ExtrudeGeometry(shieldShape, {
    depth: 0.095,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });
  shieldGeo.translate(0, 0, -0.165);
  parts.push({ geo: shieldGeo, color: 0x9b9282, bottomShade: 0.28, topLift: 0.10 });

  // 2. Stepped carved stone cornice brow + 5 decorative stone studs across the crest top
  parts.push({
    geo: makeBeveledSlabGeo(0.50, 0.095, 0.15, 0, 0.33, -0.105, 0.018),
    color: 0xb0a694,
    bottomShade: 0.24,
    topLift: 0.12,
  });
  for (let i = -2; i <= 2; i++) {
    const stud = new THREE.CylinderGeometry(0.025, 0.030, 0.042, 10);
    stud.rotateX(Math.PI * 0.5);
    stud.translate(i * 0.088, 0.33, -0.025);
    parts.push({ geo: stud, color: 0xc9bfa8, bottomShade: 0.20, topLift: 0.14 });
  }

  // 3. Warm weathered timber cross-beam, vertical crest post & cap behind plaque
  parts.push({
    geo: makeBeveledSlabGeo(0.56, 0.105, 0.115, 0, 0.18, -0.14, 0.016),
    color: 0x8b5532,
    bottomShade: 0.28,
    topLift: 0.08,
  });
  parts.push({
    geo: makeBeveledSlabGeo(0.14, 0.64, 0.115, 0, 0.27, -0.165, 0.016),
    color: 0x764526,
    bottomShade: 0.30,
    topLift: 0.08,
  });

  // 4. Stepped stone & bronze pivot hub collar cradling the axe axle
  const stoneRing = new THREE.CylinderGeometry(0.150, 0.162, 0.085, 16);
  stoneRing.rotateX(Math.PI * 0.5);
  stoneRing.translate(0, 0, -0.068);
  parts.push({ geo: stoneRing, color: 0x7b7468, bottomShade: 0.26, topLift: 0.10 });

  const brassCollar = new THREE.CylinderGeometry(0.112, 0.130, 0.125, 16);
  brassCollar.rotateX(Math.PI * 0.5);
  brassCollar.translate(0, 0, -0.042);
  parts.push({ geo: brassCollar, color: 0xc99642, bottomShade: 0.22, topLift: 0.16 });

  // 5. Subtle mossy stone shoulders atop crest corners
  for (const xSign of [-1, 1]) {
    parts.push({
      geo: makeSculptedMossCushionGeometry(0.085, 0.036, 0.072, xSign * 0.19, 0.39, -0.105, xSign * 1.7),
      color: 0x5bb842,
      bottomShade: 0.24,
      topLift: 0.14,
    });
  }

  return mergeSculptedParts(parts);
}

function _buildSawTimberBedGeometry(spanW: number): THREE.BufferGeometry {
  const parts: SculptPartSpec[] = [];
  const halfSpan = spanW * 0.5;
  const pierX = Math.max(0.16, halfSpan - 0.10);
  const logLen = Math.max(0.28, spanW - 0.04);

  // 1. Carved mossy stone foundation piers anchoring left & right ends onto the terrace turf
  for (const xSign of [-1, 1]) {
    const px = xSign * pierX;
    parts.push({
      geo: makeBeveledSlabGeo(0.22, 0.23, 0.30, px, 0.09, -0.045, 0.020),
      color: 0x858d94,
      bottomShade: 0.32,
      topLift: 0.08,
    });
    // Rounded river cobbles & moss cushions around stone pier base
    parts.push({
      geo: makeSculptedBoulderGeometry(0.085, 0.062, 0.095, px + xSign * 0.06, 0.018, 0.065, xSign * 1.4, 1),
      color: 0x747e88,
      bottomShade: 0.30,
      topLift: 0.10,
    });
    parts.push({
      geo: makeSculptedMossCushionGeometry(0.092, 0.040, 0.095, px + xSign * 0.04, 0.025, -0.135, xSign * 2.2),
      color: 0x58b842,
      bottomShade: 0.24,
      topLift: 0.14,
    });
    // Burnished brass track end stopper & axle bumper bolt atop each pier
    const stopBolt = new THREE.CylinderGeometry(0.056, 0.064, 0.115, 12);
    stopBolt.rotateX(Math.PI * 0.5);
    stopBolt.translate(px, 0.235, -0.055);
    parts.push({ geo: stopBolt, color: 0xd09e48, bottomShade: 0.20, topLift: 0.16 });
  }

  // 2. Twin warm cedar saw-bed cradle logs + golden heartwood end-grain caps (matching Concept 2 left saw bed!)
  parts.push({
    geo: makeSculptedLogGeometry(0.078, logLen, 0, 0.105, -0.105, 0, 0, Math.PI * 0.5, 0.6),
    color: 0x8e5732,
    bottomShade: 0.28,
    topLift: 0.10,
  });
  parts.push({
    geo: makeSculptedLogGeometry(0.048, Math.max(0.24, spanW - 0.12), 0, 0.036, 0.075, 0, 0, Math.PI * 0.5, 1.9),
    color: 0x99603a,
    bottomShade: 0.26,
    topLift: 0.10,
  });
  // Warm heartwood log ends poking crisply out of pier cheeks
  for (const xSign of [-1, 1]) {
    const endGrain = new THREE.CylinderGeometry(0.068, 0.068, 0.024, 10);
    endGrain.rotateZ(Math.PI * 0.5);
    endGrain.translate(xSign * (logLen * 0.5 + 0.006), 0.105, -0.105);
    parts.push({ geo: endGrain, color: 0xcfa068, bottomShade: 0.18, topLift: 0.10 });
  }

  // 3. Rear cedar backing rail supporting saw blade center height + dark recessed iron saw slot
  parts.push({
    geo: makeBeveledSlabGeo(Math.max(0.26, spanW - 0.10), 0.105, 0.095, 0, 0.235, -0.135, 0.016),
    color: 0x7b4929,
    bottomShade: 0.28,
    topLift: 0.08,
  });
  const slotGeo = new THREE.BoxGeometry(Math.max(0.24, spanW - 0.22), 0.056, 0.058);
  slotGeo.translate(0, 0.056, -0.018);
  parts.push({
    geo: slotGeo,
    color: 0x161b22,
    bottomShade: 0.15,
    topLift: 0.05,
  });

  return mergeSculptedParts(parts);
}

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
  if (!Array.isArray(rowsRaw) || rowsRaw.length === 0) return;
  const spikeBedMat = new THREE.MeshLambertMaterial({
    name: 'SpikeRockBedClay',
    color: 0xffffff,
    vertexColors: true,
  });
  applyStylizedClayShading(spikeBedMat, {
    ...CLAY_PRESET_HAZARD,
    wrap: 0.40,
    specStrength: 0.08,
    bottomBounceColor: 0x74ce52,
    bottomBounceStrength: 0.14,
  });
  _trackHazardDisposable(ctx, spikeBedMat);

  for (const rItem of rowsRaw) {
    const rx = Number(rItem.x ?? 0);
    const rcount = Math.max(1, Math.floor(Number(rItem.tile_count ?? rItem.count ?? 1)));
    const ry = FLOOR_Y - SPIKE_TILE_H;
    const rowGroup = new THREE.Group();
    rowGroup.name = 'SpikeRow';
    ctx.group.add(rowGroup);

    // Organic mossy pebble & river-stone rim pad beneath ground spike strip
    const rowW3 = (rcount * SPIKE_TILE_W) / TILE_SIZE;
    const bedGeo = _buildSpikeRockBedGeometry(rowW3);
    _trackHazardDisposable(ctx, bedGeo);
    const bedMesh = new THREE.Mesh(bedGeo, spikeBedMat);
    bedMesh.name = 'SpikeRockBed';
    bedMesh.position.copy(to3D(rx + rcount * SPIKE_TILE_W * 0.5, FLOOR_Y, ACTOR_Z));
    bedMesh.castShadow = false;
    bedMesh.receiveShadow = true;
    rowGroup.add(bedMesh);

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
  const girderMat = new THREE.MeshLambertMaterial({
    name: 'SpikeGirderClay',
    color: 0x525d6c,
  });
  const trimMat = new THREE.MeshLambertMaterial({
    name: 'SpikeGirderTrimClay',
    color: 0x303742,
  });
  const rivetMat = new THREE.MeshLambertMaterial({
    name: 'SpikeRivetsClay',
    color: 0xd4a45c,
  });
  const chainMat = new THREE.MeshLambertMaterial({
    name: 'SpikeChainClay',
    color: 0x3b434f,
  });
  applyStylizedClayShading(girderMat, CLAY_PRESET_HAZARD);
  applyStylizedClayShading(trimMat, CLAY_PRESET_HAZARD);
  applyStylizedClayShading(rivetMat, { ...CLAY_PRESET_HAZARD, specStrength: 0.45 });
  applyStylizedClayShading(chainMat, CLAY_PRESET_HAZARD);

  const rivetGeo = new THREE.SphereGeometry(0.026, 8, 6);
  const chainLinkGeo = new THREE.TorusGeometry(0.044, 0.014, 6, 12);
  chainLinkGeo.scale(0.74, 1.32, 1.0);
  const collarGeo = new THREE.CylinderGeometry(0.068, 0.082, 0.06, 10);
  _trackHazardDisposable(ctx, girderMat);
  _trackHazardDisposable(ctx, trimMat);
  _trackHazardDisposable(ctx, rivetMat);
  _trackHazardDisposable(ctx, chainMat);
  _trackHazardDisposable(ctx, rivetGeo);
  _trackHazardDisposable(ctx, chainLinkGeo);
  _trackHazardDisposable(ctx, collarGeo);

  const dummy = new THREE.Object3D();
  const chainHeight3 = 4.6;
  const linkStep = 0.095;
  const linksPerChain = Math.ceil(chainHeight3 / linkStep);

  for (const spItem of spsRaw) {
    const sx = Number(spItem.x ?? 0);
    const sy = Number(spItem.y ?? 180);
    const tc = Math.max(2, Math.floor(Number(spItem.tile_count ?? 3)));
    const sw = tc * SPIKE_PLAT_PIECE_W;
    const w3 = sw / TILE_SIZE;
    const h3 = SPIKE_PLAT_SRC_H / TILE_SIZE;

    const spGroup = new THREE.Group();
    spGroup.name = 'SpikePlatform';
    ctx.group.add(spGroup);

    const centerPos = to3D(sx + sw * 0.5, sy + SPIKE_PLAT_SRC_H * 0.5, ACTOR_Z);

    // Beveled iron-stone girder web + top/bottom flanged iron girder plates
    const webGeo = _makeBeveledSlabGeometry(w3 - 0.03, h3 * 0.64, 0.80, 0.020);
    const flangeGeo = _makeBeveledSlabGeometry(w3 + 0.02, h3 * 0.24, 0.89, 0.018);
    _trackHazardDisposable(ctx, webGeo);
    _trackHazardDisposable(ctx, flangeGeo);

    const webMesh = new THREE.Mesh(webGeo, girderMat);
    webMesh.position.copy(centerPos);
    webMesh.castShadow = true;
    webMesh.receiveShadow = true;
    spGroup.add(webMesh);

    const topFlange = new THREE.Mesh(flangeGeo, trimMat);
    topFlange.position.set(centerPos.x, centerPos.y + h3 * 0.36, centerPos.z);
    topFlange.castShadow = true;
    topFlange.receiveShadow = true;
    spGroup.add(topFlange);

    const botFlange = new THREE.Mesh(flangeGeo, trimMat);
    botFlange.position.set(centerPos.x, centerPos.y - h3 * 0.36, centerPos.z);
    botFlange.castShadow = true;
    botFlange.receiveShadow = true;
    spGroup.add(botFlange);

    // Front & back brass-iron rivets along girder span
    const rivetCount = tc * 2;
    const rivetInst = new THREE.InstancedMesh(rivetGeo, rivetMat, rivetCount);
    rivetInst.castShadow = false;
    rivetInst.receiveShadow = true;
    let rIdx = 0;
    for (let t = 0; t < tc; t++) {
      const rx = centerPos.x - w3 * 0.5 + (t + 0.5) * (w3 / tc);
      for (const zOff of [0.405, -0.405]) {
        dummy.position.set(rx, centerPos.y, centerPos.z + zOff);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 0.72);
        dummy.updateMatrix();
        rivetInst.setMatrixAt(rIdx++, dummy.matrix);
      }
    }
    rivetInst.instanceMatrix.needsUpdate = true;
    rivetInst.computeBoundingSphere();
    if (rivetInst.boundingSphere) rivetInst.boundingSphere.radius += 0.5;
    spGroup.add(rivetInst);

    // Twin vertical iron support chains extending cleanly upward into overhead rafters
    const chainSpanX = Math.max(0.18, w3 * 0.36);
    const totalChainLinks = linksPerChain * 2;
    const chainInst = new THREE.InstancedMesh(chainLinkGeo, chainMat, totalChainLinks);
    chainInst.castShadow = true;
    chainInst.receiveShadow = true;
    let cIdx = 0;
    const topY = centerPos.y + h3 * 0.46;
    for (const sideSign of [-1, 1]) {
      const cx = centerPos.x + sideSign * chainSpanX;
      const collar = new THREE.Mesh(collarGeo, trimMat);
      collar.position.set(cx, topY + 0.025, centerPos.z);
      collar.castShadow = true;
      spGroup.add(collar);
      for (let l = 0; l < linksPerChain; l++) {
        dummy.position.set(cx, topY + 0.07 + l * linkStep, centerPos.z);
        dummy.rotation.set(0, l % 2 === 0 ? 0 : Math.PI * 0.5, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        chainInst.setMatrixAt(cIdx++, dummy.matrix);
      }
    }
    chainInst.instanceMatrix.needsUpdate = true;
    chainInst.computeBoundingSphere();
    if (chainInst.boundingSphere) chainInst.boundingSphere.radius += 0.5;
    spGroup.add(chainInst);

    for (let t = 0; t < tc; t++) {
      const { node } = ctx._instantiateAsset('spike', () => makeFallbackSpike());
      convertHierarchyToClay(node, { ...CLAY_PRESET_HAZARD, specStrength: 0.44 });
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
  if (!Array.isArray(axesRaw) || axesRaw.length === 0) return;
  const crestMat = new THREE.MeshLambertMaterial({
    name: 'AxeCrestMountClay',
    color: 0xffffff,
    vertexColors: true,
  });
  applyStylizedClayShading(crestMat, {
    ...CLAY_PRESET_HAZARD,
    wrap: 0.40,
    specStrength: 0.24,
    bevelSpec: 0.12,
    bottomBounceColor: 0x74ce52,
    bottomBounceStrength: 0.12,
  });
  const crestGeo = _buildAxeCrestBracketGeometry();
  const smearGeo = new THREE.RingGeometry(0.74, 1.18, 22, 1, -Math.PI * 0.5 - 0.55, 0.55);
  _trackHazardDisposable(ctx, crestMat);
  _trackHazardDisposable(ctx, crestGeo);
  _trackHazardDisposable(ctx, smearGeo);

  for (const aItem of axesRaw) {
    const pillarX = Number(aItem.pillar_x ?? 256);
    const ay = axeTrapY(aItem);
    const ax = pillarX + TILE_SIZE * 0.5;
    const mode = String(aItem.mode || 'PENDULUM').toUpperCase();

    const { node } = ctx._instantiateAsset('axe_trap', () => makeFallbackAxe());
    cloneMaterialsUnique(node);
    convertHierarchyToClay(
      node,
      CLAY_PRESET_HAZARD,
      (mat) => {
        const mn = String(mat.name || '').toLowerCase();
        if (mn.includes('shaft')) {
          (mat as THREE.MeshStandardMaterial).color?.setHex(0x825132);
          return { ...CLAY_PRESET_HAZARD, shadowTint: 0x3a1d0d, rimColor: 0xffd59e, specStrength: 0.26 };
        }
        if (mn.includes('rivet') || mn.includes('pivot')) {
          (mat as THREE.MeshStandardMaterial).color?.setHex(0xd4a24a);
          return { ...CLAY_PRESET_HAZARD, specStrength: 0.48 };
        }
        return { ...CLAY_PRESET_HAZARD, specStrength: 0.48, bevelSpec: 0.18 };
      },
      true
    );
    node.traverse((obj: any) => {
      if (obj.isMesh && obj.material) _trackHazardDisposable(ctx, obj.material);
    });

    const pivotPos = to3D(ax, ay + 4, AXE_Z);
    node.position.copy(pivotPos);
    ctx.group.add(node);

    // Carved stone-and-timber arched mounting crest & bronze axle collar behind pivot
    const bracket = new THREE.Mesh(crestGeo, crestMat);
    bracket.name = 'AxeMountingBracket';
    bracket.position.copy(pivotPos);
    bracket.castShadow = true;
    bracket.receiveShadow = true;
    ctx.group.add(bracket);

    // Additive velocity-scaled crescent swing smear attached to blade pivot
    const smearMat = new THREE.MeshBasicMaterial({
      color: 0xffe8a8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    _trackHazardDisposable(ctx, smearMat);
    const smear = new THREE.Mesh(smearGeo, smearMat);
    smear.name = 'AxeSwingSmear';
    smear.position.set(0, 0, -0.02);
    smear.visible = false;
    smear.userData.excludeFromAO = true;
    node.add(smear);

    ctx._axeTraps.push({
      x: ax,
      y: ay,
      mode,
      angle: 0,
      prevAngle: 0,
      time: 0,
      active: true,
      node,
      smear,
      smearMat,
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

    if (a.smear && a.smearMat) {
      let dAng = a.angle - a.prevAngle;
      if (dAng > 180) dAng -= 360;
      if (dAng < -180) dAng += 360;
      const angVel = dt > 1e-5 ? Math.abs(dAng) / dt : 0;
      const speedNorm = Math.min(1, angVel / 185);
      if (speedNorm > 0.14) {
        a.smear.visible = true;
        a.smear.scale.x = dAng >= 0 ? 1 : -1;
        a.smearMat.opacity = 0.44 * (speedNorm - 0.14) / 0.86;
      } else {
        a.smear.visible = false;
      }
    }
  }
}

export function spawnCircularSaws(ctx, sawsRaw) {
  if (!Array.isArray(sawsRaw) || sawsRaw.length === 0) return;
  const sawBedMat = new THREE.MeshLambertMaterial({
    name: 'SawTimberBedClay',
    color: 0xffffff,
    vertexColors: true,
  });
  const sawHaloGeo = new THREE.RingGeometry(0.24, 0.41, 24);
  applyStylizedClayShading(sawBedMat, {
    ...CLAY_PRESET_HAZARD,
    wrap: 0.40,
    specStrength: 0.20,
    bevelSpec: 0.08,
    bottomBounceColor: 0x74ce52,
    bottomBounceStrength: 0.14,
  });
  _trackHazardDisposable(ctx, sawBedMat);
  _trackHazardDisposable(ctx, sawHaloGeo);

  for (const sItem of sawsRaw) {
    const sx = Number(sItem.x ?? 0);
    const sy = circularSawY(sItem);
    const p0 = Number(sItem.patrol_x0 ?? sx);
    const p1 = Number(sItem.patrol_x1 ?? sx + 96);
    const inst = ctx._instantiateAsset('circular_saw', () => makeFallbackSaw());
    const node = inst.node;
    cloneMaterialsUnique(node);
    convertHierarchyToClay(node, { ...CLAY_PRESET_HAZARD, specStrength: 0.46 }, undefined, true);
    node.traverse((obj: any) => {
      if (obj.isMesh && obj.material) _trackHazardDisposable(ctx, obj.material);
    });

    const spinAct = findAction(inst.actions, 'spin');
    if (spinAct) {
      spinAct.setLoop(THREE.LoopRepeat, Infinity);
      spinAct.play();
    }

    const pos3 = to3D(sx + SAW_DISPLAY_W * 0.5, sy + SAW_DISPLAY_H * 0.5, SAW_Z);
    node.position.copy(pos3);
    ctx.group.add(node);

    // Warm timber-and-stone saw bed housing grounded on terrace top beneath saw patrol span
    const trackMinX = (Math.min(p0, p1) + SAW_DISPLAY_W * 0.5) / TILE_SIZE - 0.18;
    const trackMaxX = (Math.max(p0, p1) + SAW_DISPLAY_W * 0.5) / TILE_SIZE + 0.18;
    const trackSpanW = Math.max(0.46, trackMaxX - trackMinX);
    const trackMidX = (trackMinX + trackMaxX) * 0.5;
    const groundY = pos3.y - (SAW_DISPLAY_H * 0.5) / TILE_SIZE;
    const bedGeo = _buildSawTimberBedGeometry(trackSpanW);
    _trackHazardDisposable(ctx, bedGeo);
    const sawBed = new THREE.Mesh(bedGeo, sawBedMat);
    sawBed.name = 'SawTrackSlot';
    sawBed.position.set(trackMidX, groundY, SAW_Z);
    sawBed.castShadow = true;
    sawBed.receiveShadow = true;
    ctx.group.add(sawBed);

    // Additive radial speed-blur halo
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffd078,
      transparent: true,
      opacity: 0.30,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    _trackHazardDisposable(ctx, haloMat);
    const blurHalo = new THREE.Mesh(sawHaloGeo, haloMat);
    blurHalo.name = 'SawSpeedBlurHalo';
    blurHalo.position.set(0, 0, -0.025);
    blurHalo.userData.excludeFromAO = true;
    node.add(blurHalo);

    ctx._circularSaws.push({
      initX: sx,
      initDir: Math.floor(Number(sItem.direction ?? 1)) || 1,
      x: sx,
      y: sy,
      w: SAW_DISPLAY_W,
      h: SAW_DISPLAY_H,
      patrolX0: p0,
      patrolX1: p1,
      direction: Math.floor(Number(sItem.direction ?? 1)) || 1,
      spinAngle: 0,
      sparkTimer: (ctx._circularSaws.length % 3) * 0.03,
      active: true,
      prevPos3: pos3.clone(),
      currPos3: pos3.clone(),
      node,
      blurHalo,
      haloMat,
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
    if (s.haloMat) {
      s.haloMat.opacity = 0.26 + 0.08 * Math.sin((ctx._time || 0) * 26 + i);
    }
    s.sparkTimer = (s.sparkTimer ?? 0.09) - dt;
    if (s.sparkTimer <= 0) {
      s.sparkTimer = 0.095;
      if (isNearVisual(ctx, s.currPos3.x, 12.0)) {
        const sx3 = s.currPos3.x - s.direction * 0.14;
        const sy3 = s.currPos3.y - 0.10;
        ctx.particles?.emitSparkle?.(sx3, sy3, SAW_Z + 0.05, 2, 0xffaa38);
        ctx.particles?.emitGlint?.(sx3, sy3, SAW_Z + 0.06, 0xffde70, 0.14);
      }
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
        m.color.setHex(isCore ? 0xfff8dc : 0xff5a12);
        if (m.emissive) {
          m.emissive.setHex(isCore ? 0xffe488 : 0xff7016);
          m.emissiveIntensity = isCore ? 2.35 : 1.45;
        }
      } else {
        m.color.setHex(isCore ? 0xeaffff : 0x0ea4f0);
        if (m.emissive) {
          m.emissive.setHex(isCore ? 0x9cf4ff : 0x1ac8ff);
          m.emissiveIntensity = isCore ? 2.25 : 1.35;
        }
      }
      if (!isCore) {
        m.transparent = true;
        m.opacity = 0.56;
        m.depthWrite = false;
        m.blending = THREE.NormalBlending;
        obj.userData.excludeFromAO = true;
      } else {
        m.transparent = false;
        m.opacity = 1.0;
        m.depthWrite = true;
      }
      m.roughness = isCore ? 0.12 : 0.22;
    }
  });
}

export function spawnFlames(ctx, flamesRaw, isFire) {
  if (flamesRaw.length > 0 && !ctx._flameCoronaTex) {
    ctx._flameCoronaTex = _createFlameCoronaTexture();
    _trackHazardDisposable(ctx, ctx._flameCoronaTex);
  }
  for (let i = 0; i < flamesRaw.length; i++) {
    const fItem = flamesRaw[i];
    const gapX = Number(fItem.x ?? 0);
    const fx = gapX + (FLOOR_GAP_W - FLAME_DISPLAY_W) * 0.5;
    const startY = FLOOR_Y + TILE_SIZE;

    const inst = ctx._instantiateAsset('flame', () => makeFallbackFlame());
    const node = inst.node;
    cloneMaterialsUnique(node);
    _styleFlameNode(node, isFire);

    // Additive glowing corona sprite around white-hot FlameInnerCore (ZERO PointLight!)
    const coronaMat = new THREE.SpriteMaterial({
      map: ctx._flameCoronaTex,
      color: isFire ? 0xffae3a : 0x4ae8ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    _trackHazardDisposable(ctx, coronaMat);
    const coronaSprite = new THREE.Sprite(coronaMat);
    coronaSprite.name = 'FlameCoronaGlint';
    coronaSprite.position.set(0, 0, 0.04);
    coronaSprite.scale.set(0.95, 1.15, 1.0);
    coronaSprite.userData.excludeFromAO = true;
    node.add(coronaSprite);

    const flickerAct = findAction(inst.actions, 'flicker') || Object.values(inst.actions)[0];
    if (flickerAct) {
      flickerAct.setLoop(THREE.LoopRepeat, Infinity);
      flickerAct.play();
    }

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
      coronaSprite,
      coronaMat,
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
          if (isNearVisual(ctx, surfPos.x, 12.0)) {
            ctx.particles?.emitFlameVortex?.(surfPos.x, surfPos.y, surfPos.z, f.isFire);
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

      // Solid platform ceiling deflection via PhysicsWorld raycast (never phases through float platforms!)
      let hitCeiling = false;
      if (ctx.physics && f.vy < 0) {
        const fx3 = (f.x + FLAME_DISPLAY_W * 0.5) / TILE_SIZE;
        const fy3 = (GAME_H - (f.y + FLAME_DISPLAY_H * 0.5)) / TILE_SIZE;
        const ray = ctx.physics.raycastSolid(fx3, fy3, WATER_ACTOR_Z, 0, 1, 0, 0.52, LAYER_PLATFORM_SOLID);
        if (ray.hit) {
          const capY = GAME_H - (ray.y - 0.36) * TILE_SIZE - FLAME_DISPLAY_H * 0.5;
          f.y = Math.max(f.y, capY);
          hitCeiling = true;
          ctx.particles?.emitFlameSpark?.(ray.x, ray.y - 0.06, WATER_ACTOR_Z, f.isFire);
          ctx.particles?.emitGlint?.(ray.x, ray.y - 0.06, WATER_ACTOR_Z, f.isFire ? 0xffae34 : 0x5aefff, 0.24);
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

    const visible = f.state !== 0 && (!ctx._cullingEnabled || Math.abs((f.x + FLAME_DISPLAY_W * 0.5) / TILE_SIZE - ctx._camFocusX) <= Math.max(18.0, (ctx._cullHalfWidth ?? 14.0) + 4.0));
    f.node.visible = visible;
    if (visible) {
      to3DInto(f.x + FLAME_DISPLAY_W * 0.5, f.y + FLAME_DISPLAY_H * 0.5, WATER_ACTOR_Z, f.currPos3);
      f.node.position.copy(f.currPos3);
      f.node.rotation.z = -THREE.MathUtils.degToRad(f.angle);
      if (!f.hasFlickerClip) {
        const flick = 1 + Math.sin(ctx._time * 28 + f.gapX) * 0.08;
        const inv = 1 / Math.sqrt(flick);
        f.node.scale.set(inv, flick, inv);
      }
      if (f.coronaSprite) {
        const pulse = 0.88 + Math.sin((ctx._time || 0) * 18 + f.gapX) * 0.16;
        f.coronaSprite.scale.set(0.95 * pulse, 1.15 * pulse, 1.0);
        if (f.coronaMat) f.coronaMat.opacity = 0.62 + 0.16 * Math.sin((ctx._time || 0) * 24 + f.gapX);
      }
      f.sparkTimer = (f.sparkTimer ?? 0.025) - dt;
      if (f.sparkTimer <= 0) {
        f.sparkTimer = 0.038;
        ctx.particles?.emitFlameSpark?.(f.currPos3.x, f.currPos3.y, f.currPos3.z, f.isFire);
        ctx.particles?.emitFlameSpark?.(
          f.currPos3.x + ((Math.sin((ctx._time || 0) * 31) > 0 ? 1 : -1) * 0.06),
          f.currPos3.y - 0.05,
          f.currPos3.z,
          f.isFire
        );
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
