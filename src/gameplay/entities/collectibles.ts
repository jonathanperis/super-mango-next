import * as THREE from 'three';
import { GAME_H, TILE_SIZE, platformTopY } from '../../level/coordinates';
import { ACTOR_Z, PILLAR_TOP_Z, FLOAT_Z } from '../player';
import {
  to3D,
  rectsIntersect,
  cloneMaterialsUnique,
  enforceSolidFrontSide,
  findAction,
  isNearVisual,
  toClayLambertMaterial,
  convertHierarchyToClay,
  CLAY_PRESET_COLLECTIBLE,
  CLAY_PRESET_GOLD,
} from './platforms';

export const COIN_W = 16;
export const COIN_H = 16;
export const STAR_W = 16;
export const STAR_H = 16;
// Centered 1:1 with star.glb visual radius (~0.24m = 11.5px) + 4px generous touch margin
export const STAR_PICKUP_HALF_W = 16;
export const STAR_PICKUP_HALF_H = 16;
export const LAST_STAR_W = 24;
export const LAST_STAR_H = 24;
export const MAX_HEARTS = 3;

export const GOAL_SUNBURST_VERT = /* glsl */ `
  uniform float uScale;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mvCenter.xy += position.xy * uScale;
    gl_Position = projectionMatrix * mvCenter;
  }
`;

export const GOAL_SUNBURST_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColorInner;
  uniform vec3 uColorMid;
  uniform vec3 uColorOuter;
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float a = atan(p.y, p.x);

    // Radiant sunburst core & rays calibrated crisp beneath saturation ceiling
    float innerCore = exp(-r * r * 10.0) * 0.48;
    float midHalo = exp(-r * r * 3.8) * 0.28;

    // Graceful rotating primary 12 sunbeams + delicate counter-drifting 18 secondary rays
    float a1 = a + uTime * 0.22;
    float a2 = a - uTime * 0.13;
    float raysPrimary = pow(0.5 + 0.5 * cos(a1 * 12.0), 4.6);
    float raysSecondary = pow(0.5 + 0.5 * cos(a2 * 18.0 + 0.65), 6.8);

    float radialFade = smoothstep(1.0, 0.16, r);
    float edgeSoft = smoothstep(1.0, 0.70, r);
    float rayMask = smoothstep(0.18, 0.34, r) * radialFade;

    float breath = 0.90 + 0.10 * sin(uTime * 2.8);
    float shimmer = 0.86 + 0.14 * sin(uTime * 3.8 + a * 3.0 - r * 4.5);

    float rayEnergy = (raysPrimary * 0.58 + raysSecondary * 0.28 * smoothstep(0.86, 0.22, r)) * rayMask * shimmer;
    float totalGlow = (innerCore + midHalo + rayEnergy) * edgeSoft * breath;

    vec3 col = mix(uColorInner, uColorMid, smoothstep(0.10, 0.62, r));
    col = mix(col, uColorOuter, smoothstep(0.58, 0.96, r) * 0.52);

    float alpha = clamp(totalGlow, 0.0, 1.0);
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col * totalGlow, alpha);
  }
`;

export function createSunburstMaterial(
  innerHex = 0xfff8c8,
  midHex = 0xffcf3e,
  outerHex = 0xff9826
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: GOAL_SUNBURST_VERT,
    fragmentShader: GOAL_SUNBURST_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 1 },
      uColorInner: { value: new THREE.Color(innerHex) },
      uColorMid: { value: new THREE.Color(midHex) },
      uColorOuter: { value: new THREE.Color(outerHex) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: true,
  });
}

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

const _tmpCoinQuat = new THREE.Quaternion();
const _tmpCoinMat = new THREE.Matrix4();
const _tmpCoinFinal = new THREE.Matrix4();
const _tmpZeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

export function syncCoinInstances(ctx) {
  const batches = ctx._coinInstancedMeshes;
  if (!Array.isArray(batches) || batches.length === 0) return;
  const coins = ctx._coins;
  let anyVisible = false;
  for (let i = 0; i < coins.length; i++) {
    if (coins[i].node.visible) {
      anyVisible = true;
      break;
    }
  }
  const batchCount = batches.length;
  if (!anyVisible) {
    for (let b = 0; b < batchCount; b++) {
      batches[b].mesh.visible = false;
    }
    return;
  }

  for (let i = 0; i < coins.length; i++) {
    const c = coins[i];
    if (!c.node.visible) {
      if (!c._instZeroed) {
        c._instZeroed = true;
        for (let b = 0; b < batchCount; b++) {
          batches[b].mesh.setMatrixAt(i, _tmpZeroMat);
        }
      }
      continue;
    }
    c._instZeroed = false;
    _tmpCoinQuat.setFromEuler(c.node.rotation);
    _tmpCoinMat.compose(c.node.position, _tmpCoinQuat, c.node.scale);
    for (let b = 0; b < batchCount; b++) {
      const entry = batches[b];
      _tmpCoinFinal.multiplyMatrices(_tmpCoinMat, entry.localMat);
      entry.mesh.setMatrixAt(i, _tmpCoinFinal);
    }
  }
  for (let b = 0; b < batchCount; b++) {
    const inst = batches[b].mesh;
    inst.visible = true;
    inst.instanceMatrix.needsUpdate = true;
  }
}

export function spawnCoins(ctx, coinsRaw, collectedSet, starRects = []) {
  ctx._coinInstancedMeshes = [];
  if (!Array.isArray(coinsRaw) || coinsRaw.length === 0) return;

  // Build compact InstancedMesh batches from coin.glb (2 draw calls total for all 21+ coins, 0 AnimationMixers!)
  const gltf = ctx._assets?.coin;
  const isFallback = !(gltf && gltf.scene);
  const proto: THREE.Object3D = isFallback ? makeFallbackCoin() : gltf.scene;
  enforceSolidFrontSide(proto);
  proto.updateMatrixWorld(true);

  const subMeshes: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; localMat: THREE.Matrix4 }> = [];
  proto.traverse((child: any) => {
    if (!child.isMesh || !child.geometry || !child.material) return;
    subMeshes.push({
      geometry: child.geometry,
      material: child.material,
      localMat: child.matrixWorld.clone(),
    });
  });

  for (let b = 0; b < subMeshes.length; b++) {
    const sub = subMeshes[b];
    const localMat = sub.localMat.clone();
    localMat.scale(new THREE.Vector3(0.85, 0.85, 0.85));
    const clayMat = toClayLambertMaterial(sub.material, {
      ...CLAY_PRESET_GOLD,
      shadowTint: 0x7c360c,
      shadowTintStrength: 0.20,
      rimColor: 0xfff8c4,
      coolRimColor: 0xffd058,
      rimStrength: 0.46,
      rimPower: 1.9,
      bottomBounceColor: 0xffcf60,
      bottomBounceStrength: 0.30,
      envFill: 0.28,
      specStrength: 0.48,
      specSharpness: 36.0,
    });
    clayMat.color.setHex(0xffda46);
    clayMat.emissive.setHex(0x6e4208);
    clayMat.emissiveIntensity = 0.24;
    if (!isFallback) {
      if (!ctx._levelDisposables) ctx._levelDisposables = [];
      ctx._levelDisposables.push(clayMat);
    }
    const inst = new THREE.InstancedMesh(sub.geometry, clayMat, coinsRaw.length);
    inst.name = `Inst_Coins_${b}`;
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    ctx.group.add(inst);
    ctx._coinInstancedMeshes.push({
      mesh: inst,
      localMat,
      disposeGeoMat: isFallback,
    });
  }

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

    const node = new THREE.Object3D();
    const zPlane = resolveCollectibleZ(ctx, cx + COIN_W * 0.5, cy + COIN_H * 0.5);
    const basePos = to3D(cx + COIN_W * 0.5, cy + COIN_H * 0.5, zPlane);
    basePos.y += 0.16;
    node.position.copy(basePos);
    node.visible = active;

    const phase = cx * 0.025 + i * 0.55;
    node.rotation.y = phase;

    ctx._coins.push({
      x: cx,
      y: cy,
      active,
      popTimer: 0,
      basePos,
      phase,
      node,
      _instZeroed: false,
      hasSpinClip: false,
      spinAction: null,
      mixer: null,
    });
  }

  syncCoinInstances(ctx);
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
            const mn = String(m.name || '').toLowerCase();
            // Restrict runtime tinting strictly to StarCandyBase (preserve sculpted glossy EyeWhite/EyePupil/EyeCatch!)
            if (mn.includes('eye') || mn.includes('pupil') || mn.includes('catch')) continue;
            if (mn && !mn.includes('starcandybase') && !mn.includes('star')) continue;
            m.color.setHex(colorHex);
            m.roughness = 0.22;
            m.metalness = 0.18;
            if (m.emissive) {
              m.emissive.setHex(colorHex);
              m.emissiveIntensity = 0.24;
            }
          }
        }
      });
      convertHierarchyToClay(node, CLAY_PRESET_COLLECTIBLE, undefined, true);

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
        glintTimer: 0.35 + ((sx * 0.07) % 0.45),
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

  const canaryGold = new THREE.Color(0xffe14a);
  const warmAmber = new THREE.Color(0xf6aa20);
  const tmpCol = new THREE.Color();
  node.traverse((obj: any) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    let hasCoralMat = false;
    for (const m of mats) {
      const mn = String(m?.name || '').toLowerCase();
      if (mn.includes('coral') || (!mn && inst.isFallback)) {
        hasCoralMat = true;
        if (m.color) m.color.setHex(0xffe14a);
        if (m.emissive) {
          m.emissive.setHex(0xf4a81e);
          m.emissiveIntensity = 0.36;
        }
      }
    }
    if (hasCoralMat && obj.geometry?.getAttribute?.('color')) {
      const clonedGeo = obj.geometry.clone();
      if (!ctx._levelDisposables) ctx._levelDisposables = [];
      ctx._levelDisposables.push(clonedGeo);
      const col = clonedGeo.getAttribute('color');
      const pos = clonedGeo.getAttribute('position');
      for (let i = 0; i < col.count; i++) {
        const yFrac = pos ? Math.min(1, Math.max(0, (pos.getY(i) + 0.3) / 0.6)) : 0.5;
        tmpCol.lerpColors(warmAmber, canaryGold, 0.35 + yFrac * 0.65);
        col.setXYZ(i, tmpCol.r, tmpCol.g, tmpCol.b);
      }
      col.needsUpdate = true;
      obj.geometry = clonedGeo;
    }
  });
  convertHierarchyToClay(node, CLAY_PRESET_GOLD, undefined, true);

  const shimmerMats = [];
  node.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m || !m.emissive) continue;
      const mn = String(m.name || '').toLowerCase();
      // Preserve crisp glossy obsidian EyePupil, EyeWhite, and EyeCatch!
      if (mn.includes('eye') || mn.includes('pupil') || mn.includes('catch')) continue;
      const hadEmissive = m.emissive.r + m.emissive.g + m.emissive.b >= 0.05;
      if (!hadEmissive) {
        m.emissive.setHex(0xe8a41c);
        m.emissiveIntensity = 0.14;
        shimmerMats.push({ mat: m, base: 0.14, amp: 0.12 });
      } else {
        const rawInt = Number.isFinite(m.emissiveIntensity) ? m.emissiveIntensity : 0.35;
        const clampedBase = Math.min(0.48, Math.max(0.18, rawInt * 0.55));
        m.emissiveIntensity = clampedBase;
        shimmerMats.push({ mat: m, base: clampedBase, amp: 0.16 });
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

  // Zero-recompile radiant halo via GoalStarSunburst + haloStars + shimmerMats (no dynamic THREE.PointLight!)
  const haloGroup = new THREE.Group();
  haloGroup.name = 'LastStarGlintHalo';
  haloGroup.userData.excludeFromAO = true;
  haloGroup.position.copy(basePos);
  ctx.group.add(haloGroup);

  // Radiant golden radial sunburst-ray billboard tucked cleanly behind last_star.glb (+1 draw call when visible!)
  const sunburstGeo = new THREE.PlaneGeometry(2.55, 2.55);
  const sunburstMat = createSunburstMaterial(0xfff8c8, 0xffcf3e, 0xff9826);
  const sunburst = new THREE.Mesh(sunburstGeo, sunburstMat);
  sunburst.name = 'GoalStarSunburst';
  sunburst.position.set(0, 0.04, -0.34);
  sunburst.castShadow = false;
  sunburst.receiveShadow = false;
  sunburst.renderOrder = 5;
  sunburst.userData.excludeFromAO = true;
  haloGroup.add(sunburst);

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

  const orbitals = node.getObjectByName('LastStarOrbitals') || null;
  ctx._lastStar = {
    x: lx,
    y: ly,
    active: true,
    collected: false,
    basePos,
    node,
    orbitals,
    haloGroup,
    sunburst,
    sunburstGeo,
    sunburstMat,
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

  if (ls.sunburstMat) {
    ls.sunburstMat.uniforms.uTime.value = t;
    ls.sunburstMat.uniforms.uScale.value = 1.0 + Math.sin(t * 2.4) * 0.045;
  }

  // Double-harmonic radiant crown pulse (golden glow + royal breath)
  const shimmer = 0.5 + 0.35 * Math.sin(t * 3.6) + 0.15 * Math.sin(t * 7.2 + 0.8);
  for (let i = 0; i < ls.shimmerMats.length; i++) {
    const entry = ls.shimmerMats[i];
    entry.mat.emissiveIntensity = entry.base + (entry.amp ?? 0.14) * shimmer;
  }

  const tilt = 0.34 + Math.sin(t * 1.1) * 0.08;
  const orbitBreath = 1.0 + Math.sin(t * 2.6) * 0.075;
  const cosT = Math.cos(tilt);
  const sinT = Math.sin(tilt);
  for (let k = 0; k < ls.haloStars.length; k++) {
    const h = ls.haloStars[k];
    const ang = t * 1.42 + h.phase;
    const ex = Math.cos(ang) * h.rx * orbitBreath;
    const ey = Math.sin(ang) * h.ry * orbitBreath;
    const rx = ex * cosT - ey * sinT;
    const ry = ex * sinT + ey * cosT;
    const rz = 0.14 + Math.sin(ang + 0.6) * 0.10;
    h.sprite.position.set(rx, ry, rz);

    const tw = 0.5 + 0.5 * Math.sin(t * h.twinkleFreq + h.twinklePhase);
    h.sprite.scale.setScalar(h.baseScale * (0.72 + 0.54 * tw));
    h.mat.opacity = 0.58 + 0.40 * tw;
    h.mat.rotation = Math.sin(t * 1.05 + h.twinklePhase) * 0.22;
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
    if (!c.node.visible) continue;
    // Lively bob + subtle glint sway on visible coins (both GLB spin-clip and fallback!)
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
        if (isNearVisual(ctx, p.x, 12.0)) {
          ctx.particles?.emitGlint(p.x, p.y + 0.05, p.z + 0.04, 0xfff5ad, 0.19);
        }
      }
    }
  }
  syncCoinInstances(ctx);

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
      st.node.rotation.z = Math.sin(ctx._time * 2.8 + st.phase) * 0.09;
      const hb = 1 + Math.sin(ctx._time * 5.6 + st.phase) * 0.045;
      st.node.scale.set(1 / Math.sqrt(hb), hb, 1 / Math.sqrt(hb));
    }
    st.node.rotation.y = ctx._time * 1.85 + st.phase;
    if (dt > 0 && st.node.visible) {
      st.glintTimer = (st.glintTimer ?? 0.5) - dt;
      if (st.glintTimer <= 0) {
        st.glintTimer = ctx._randRange(0.46, 0.84);
        const p = st.node.position;
        if (isNearVisual(ctx, p.x, 12.0)) {
          ctx.particles?.emitGlint?.(p.x, p.y + 0.04, p.z + 0.05, st.colorHex, 0.17);
        }
      }
    }
  }

  if (ctx._lastStar && ctx._lastStar.active) {
    const ls = ctx._lastStar;
    if (!ls.hasFloatClip) {
      ls.node.position.set(
        ls.basePos.x,
        ls.basePos.y + Math.sin(ctx._time * 2.4) * 0.075,
        ls.basePos.z
      );
      if (ls.orbitals) {
        ls.orbitals.rotation.y = -ctx._time * 2.1;
        ls.orbitals.rotation.x = Math.sin(ctx._time * 2.4) * 0.16;
      }
    }
    ls.node.rotation.y = ctx._time * 1.35;
    ls.node.rotation.z = Math.sin(ctx._time * 1.9) * 0.065;
    const pulse = 1 + Math.sin(ctx._time * 3.8) * 0.06 + Math.sin(ctx._time * 7.6) * 0.015;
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
      ctx.particles?.emitPickupArc?.(pos.x, pos.y, pos.z, pos.x - 0.55, pos.y + 1.25, 0xffe45e);
      ctx.particles?.emitPopup(pos.x, pos.y + 0.12, pos.z, `+${ctx._coinScore}`, '#ffe252', 0.92);
      ctx.audio?.playCoin(ctx._coinStreak, ctx._audioPan(pos.x));
      ctx._coinStreak = Math.min(8, ctx._coinStreak + 1);
      ctx._coinStreakTimer = 1.4;
      ctx.callbacks.onCoinCollected?.(ctx._coinScore, pos);
    }
  }

  let curHearts = playerHearts;
  for (let i = 0; i < ctx._healthStars.length; i++) {
    const st = ctx._healthStars[i];
    if (!st.active) continue;
    // Align pickup rect 1:1 with the star's exact rendered 3D center + full visual radius (+4px margin)
    const starCx = (st.node?.position?.x ?? st.basePos.x) * TILE_SIZE;
    const starCy = GAME_H - (st.node?.position?.y ?? st.basePos.y) * TILE_SIZE;
    _tmpCollectRect.x = starCx - STAR_PICKUP_HALF_W;
    _tmpCollectRect.y = starCy - STAR_PICKUP_HALF_H;
    _tmpCollectRect.w = STAR_PICKUP_HALF_W * 2;
    _tmpCollectRect.h = STAR_PICKUP_HALF_H * 2;
    if (rectsIntersect(phit, _tmpCollectRect)) {
      st.active = false;
      st.popTimer = 0.14;
      st.node.visible = true;
      st.node.scale.setScalar(1.38);
      const pos = st.node.position;
      const wasFullHealth = curHearts >= MAX_HEARTS;
      if (wasFullHealth) {
        ctx.particles?.emitSparkle(pos.x, pos.y, pos.z, 16, 0xffe866);
        ctx.particles?.emitStarBurstGlints(pos.x, pos.y, pos.z, 8, 0xfff09a, 1.02);
        ctx.particles?.emitPopup(pos.x, pos.y + 0.16, pos.z, '+300 BONUS!', '#ffe866', 1.08);
      } else {
        curHearts++;
        ctx.particles?.emitSparkle(pos.x, pos.y, pos.z, 14, st.colorHex);
        ctx.particles?.emitStarBurstGlints(pos.x, pos.y, pos.z, 6, st.colorHex, 0.92);
        ctx.particles?.emitPopup(pos.x, pos.y + 0.16, pos.z, 'HEAL!', '#6eff9a', 1.08);
      }
      ctx.audio?.playStar(ctx._audioPan(pos.x));
      ctx.callbacks.onHealthStarCollected?.(pos, wasFullHealth);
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
