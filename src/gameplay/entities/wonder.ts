import * as THREE from 'three';
import { FLOOR_Y, GAME_H, TILE_SIZE } from '../../level/coordinates';
import { LAYER_PLATFORM_SOLID } from '../../physics/layers';
import { PLAYER_FOOT_HALF_W } from '../../physics/physicsWorld';
import { ACTOR_Z } from '../player';
import { createSunburstMaterial, resolveCollectibleZ } from './collectibles';
import {
  cloneMaterialsUnique,
  findAction,
  isNearVisual,
  rectsIntersect,
  to3D,
  convertHierarchyToClay,
  CLAY_PRESET_COLLECTIBLE,
  CLAY_PRESET_GOLD,
} from './platforms';
import { applyStylizedClayShading } from '../../render/dioramaScene';

function _trackWonderDisposable(ctx: any, item: { dispose?: () => void } | null | undefined) {
  if (!item?.dispose) return;
  if (!ctx._levelDisposables) ctx._levelDisposables = [];
  ctx._levelDisposables.push(item);
}

export const WONDER_COIN_W = 24;
export const WONDER_COIN_H = 24;
export const WONDER_BUD_W = 22;
export const WONDER_BUD_H = 22;
export const WONDER_BUD_VANISH_DUR = 0.36;
export const WONDER_FLOWER_W = 26;
export const WONDER_FLOWER_H = 26;
export const WONDER_SEED_W = 24;
export const WONDER_SEED_H = 24;

export function spawnWonderCoins(ctx, coinsRaw = [], collectedIds = new Set<number>()) {
  if (coinsRaw.length > 0 && !ctx._wcAuraGeo) {
    ctx._wcAuraGeo = new THREE.OctahedronGeometry(0.065, 0);
    ctx._wcAuraGeo.scale(0.85, 1.45, 0.85);
    ctx._wcAuraMat = new THREE.MeshBasicMaterial({
      color: 0xffe478,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    _trackWonderDisposable(ctx, ctx._wcAuraGeo);
    _trackWonderDisposable(ctx, ctx._wcAuraMat);
  }
  for (let i = 0; i < coinsRaw.length; i++) {
    const item = coinsRaw[i];
    const id = Number(item.id ?? i + 1);
    const x = Number(item.x ?? 0);
    const y = Number(item.y ?? 140);
    const active = !collectedIds.has(id);

    const inst = ctx._instantiateAsset('wonder_coin', () => makeFallbackWonderCoin());
    const node = inst.node;
    cloneMaterialsUnique(node);
    convertHierarchyToClay(
      node,
      {
        ...CLAY_PRESET_GOLD,
        shadowTint: 0x5c226e,
        shadowTintStrength: 0.24,
        rimColor: 0xfff6b8,
        coolRimColor: 0xe688ff,
      },
      undefined,
      true
    );
    node.traverse((obj: any) => {
      if (obj.isMesh && obj.material) _trackWonderDisposable(ctx, obj.material);
    });

    const zPlane = resolveCollectibleZ(ctx, x + WONDER_COIN_W * 0.5, y + WONDER_COIN_H * 0.5);
    const basePos = to3D(x + WONDER_COIN_W * 0.5, y + WONDER_COIN_H * 0.5, zPlane);
    node.position.copy(basePos);
    node.visible = active;
    ctx.group.add(node);

    // Radiant behind-coin aura glints (synced sibling group so coin spin never turns glints edge-on)
    const auraGroup = new THREE.Group();
    auraGroup.name = 'WonderCoinAuraGlints';
    auraGroup.userData.excludeFromAO = true;
    auraGroup.position.copy(basePos);
    auraGroup.visible = active;
    let auraSpriteMat: THREE.SpriteMaterial | null = null;
    if (ctx._glintTex) {
      auraSpriteMat = new THREE.SpriteMaterial({
        map: ctx._glintTex,
        color: 0xffe880,
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      _trackWonderDisposable(ctx, auraSpriteMat);
      const sp = new THREE.Sprite(auraSpriteMat);
      sp.position.set(0, 0, -0.18);
      sp.scale.setScalar(1.05);
      sp.userData.excludeFromAO = true;
      auraGroup.add(sp);
    }
    if (ctx._wcAuraGeo && ctx._wcAuraMat) {
      for (let k = 0; k < 4; k++) {
        const ang = (k / 4) * Math.PI * 2;
        const dm = new THREE.Mesh(ctx._wcAuraGeo, ctx._wcAuraMat);
        dm.position.set(Math.cos(ang) * 0.34, Math.sin(ang) * 0.34, -0.14);
        dm.userData.excludeFromAO = true;
        auraGroup.add(dm);
      }
    }
    ctx.group.add(auraGroup);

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
      auraGroup,
      auraSpriteMat,
      hasClip: Boolean(spinAct),
      glintTimer: 0.35 + i * 0.2,
    });
  }
}

export function spawnWonderBuds(ctx, budsRaw = []) {
  if (budsRaw.length > 0 && !ctx._budCrownPetalGeo) {
    ctx._budCrownPetalGeo = new THREE.SphereGeometry(0.088, 12, 10);
    ctx._budCrownPetalGeo.scale(0.86, 1.38, 0.44);
    ctx._budCrownPetalGeo.translate(0, 0.082, 0);
    ctx._budPollenPadGeo = new THREE.SphereGeometry(0.082, 12, 10);
    ctx._budPollenPadGeo.scale(1.0, 0.46, 1.0);
    _trackWonderDisposable(ctx, ctx._budCrownPetalGeo);
    _trackWonderDisposable(ctx, ctx._budPollenPadGeo);
  }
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
    convertHierarchyToClay(
      node,
      {
        ...CLAY_PRESET_COLLECTIBLE,
        foliageSss: 0.34,
        rimColor: 0xffe8b8,
      },
      undefined,
      true
    );

    // Procedural 5-petal clay bloom crown + glowing pollen pad that smoothly splays open when bloomed!
    let crown = node.getObjectByName('WonderBudCrown') as THREE.Group | undefined;
    let crownPivots: THREE.Group[] = [];
    let pollenMat: THREE.MeshLambertMaterial | null = null;
    if (!crown && ctx._budCrownPetalGeo && ctx._budPollenPadGeo) {
      crown = new THREE.Group();
      crown.name = 'WonderBudCrown';
      crown.position.set(0, 0.34, 0);
      crown.scale.setScalar(0.58);

      const crownPetalMat = new THREE.MeshLambertMaterial({
        name: 'WonderBudPetal',
        color: petalPalette.color,
        emissive: petalPalette.emissive,
        emissiveIntensity: petalPalette.intensity,
      });
      applyStylizedClayShading(crownPetalMat, {
        ...CLAY_PRESET_COLLECTIBLE,
        foliageSss: 0.38,
      });

      pollenMat = new THREE.MeshLambertMaterial({
        name: 'WonderBudPollenPad',
        color: 0xfff6b8,
        emissive: 0xffd84a,
        emissiveIntensity: 0.48,
      });
      applyStylizedClayShading(pollenMat, {
        ...CLAY_PRESET_GOLD,
        rimStrength: 0.44,
      });

      const pad = new THREE.Mesh(ctx._budPollenPadGeo, pollenMat);
      pad.name = 'WonderBudPollenPadMesh';
      pad.position.set(0, 0.03, 0);
      crown.add(pad);

      for (let k = 0; k < 5; k++) {
        const ang = (k / 5) * Math.PI * 2;
        const pivot = new THREE.Group();
        pivot.position.set(Math.cos(ang) * 0.052, 0.015, Math.sin(ang) * 0.052);
        pivot.rotation.y = -ang;
        pivot.rotation.z = 0.44;
        const petalMesh = new THREE.Mesh(ctx._budCrownPetalGeo, crownPetalMat);
        petalMesh.rotation.y = Math.PI * 0.5;
        petalMesh.castShadow = true;
        pivot.add(petalMesh);
        crown.add(pivot);
        crownPivots.push(pivot);
      }
      node.add(crown);
    } else if (crown?.userData?.petalPivots) {
      crownPivots = crown.userData.petalPivots;
      pollenMat = crown.userData.pollenMat || null;
    }

    const zPlane = resolveCollectibleZ(ctx, x + WONDER_BUD_W * 0.5, y + WONDER_BUD_H * 0.5);
    const basePos = to3D(x + WONDER_BUD_W * 0.5, Math.min(FLOOR_Y, y + WONDER_BUD_H), zPlane);
    const groundY3 = ctx.physics?.raycastGroundY?.(basePos.x, basePos.y + 3.0, zPlane);
    if (typeof groundY3 === 'number') {
      basePos.y = groundY3;
    }
    node.position.copy(basePos);
    ctx.group.add(node);

    // Register a solid PhysicsWorld collider sized tightly to wonder_bud.glb (0.32m wide x 0.52m tall)
    // spanning Z = [-0.80 .. +0.80] so Mango NEVER walks through a Whimsy Bud before OR after blooming!
    const colliderHx = 0.16;
    const colliderHy = 0.26;
    const colliderId = `wonder_bud_${i}`;
    ctx.physics?.registerKinematicBox(
      colliderId,
      basePos.x,
      basePos.y + colliderHy,
      0.0,
      colliderHx,
      colliderHy,
      0.80,
      LAYER_PLATFORM_SOLID
    );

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
      vanishTimer: 0,
      vanished: false,
      phase: i * 1.4,
      wigglePhase: i * 1.4,
      proxBlend: 0,
      reBounceCooldown: 0,
      bouncePopTimer: 0,
      colliderId,
      colliderHx,
      colliderHy,
      basePos,
      node,
      crown,
      crownPivots,
      pollenMat,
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

  // Calibrate emissive warmth before clay conversion, keeping EyeWhite/EyePupil/EyeCatch crisp
  node.traverse((obj: any) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      const mn = String(m.name || '').toLowerCase();
      if (mn.includes('halo')) {
        m.emissiveIntensity = 0.48;
        m.roughness = Math.max(0.22, m.roughness ?? 0.22);
      } else if (mn.includes('petal')) {
        m.emissiveIntensity = 0.54;
        m.roughness = Math.max(0.24, m.roughness ?? 0.24);
      } else if (mn.includes('center')) {
        m.emissiveIntensity = 0.46;
        m.roughness = Math.max(0.26, m.roughness ?? 0.26);
      } else if (mn.includes('eyecatch')) {
        m.emissiveIntensity = 0.42;
      } else if (m.emissiveIntensity > 0.65) {
        m.emissiveIntensity = 0.52;
      }
    }
  });
  convertHierarchyToClay(
    node,
    {
      ...CLAY_PRESET_COLLECTIBLE,
      rimColor: 0x9efaff,
      coolRimColor: 0xf48aff,
      rimStrength: 0.46,
      foliageSss: 0.30,
    },
    undefined,
    true
  );

  const glowMats: Array<{ mat: THREE.MeshLambertMaterial; base: number }> = [];
  node.traverse((obj: any) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      const mn = String(m.name || '').toLowerCase();
      if (mn.includes('halo')) glowMats.push({ mat: m, base: 0.48 });
      else if (mn.includes('petal')) glowMats.push({ mat: m, base: 0.54 });
      else if (mn.includes('center')) glowMats.push({ mat: m, base: 0.46 });
    }
  });

  const zPlane = resolveCollectibleZ(ctx, x + WONDER_FLOWER_W * 0.5, y + WONDER_FLOWER_H * 0.5);
  const basePos = to3D(x + WONDER_FLOWER_W * 0.5, y + WONDER_FLOWER_H * 0.5, zPlane);
  node.position.copy(basePos);
  ctx.group.add(node);

  // Mossy stone shrine plinth resting cleanly on terrain under the Wonder Flower
  const rayGround = ctx.physics?.raycastGroundY?.(basePos.x, basePos.y + 0.4, zPlane);
  const floorY3 = (GAME_H - FLOOR_Y) / TILE_SIZE;
  const plinthBaseY = typeof rayGround === 'number' ? rayGround : Math.min(floorY3, basePos.y - 0.35);
  const plinthNode = new THREE.Group();
  plinthNode.name = 'WonderFlowerShrinePlinth';
  plinthNode.position.set(basePos.x, plinthBaseY, zPlane);
  const stoneMat = new THREE.MeshLambertMaterial({ name: 'WonderShrineStoneClay', color: 0x7b808e });
  const mossMat = new THREE.MeshLambertMaterial({ name: 'WonderShrineMossClay', color: 0x4db854 });
  applyStylizedClayShading(stoneMat, { ...CLAY_PRESET_COLLECTIBLE, mode: 'terracotta', shadowTint: 0x303648 });
  applyStylizedClayShading(mossMat, { ...CLAY_PRESET_COLLECTIBLE, mode: 'grass', foliageSss: 0.45 });
  const baseGeo = new THREE.CylinderGeometry(0.32, 0.40, 0.14, 8);
  const capGeo = new THREE.CylinderGeometry(0.24, 0.29, 0.14, 8);
  const mossGeo = new THREE.TorusGeometry(0.24, 0.044, 6, 12);
  mossGeo.rotateX(Math.PI * 0.5);
  _trackWonderDisposable(ctx, stoneMat);
  _trackWonderDisposable(ctx, mossMat);
  _trackWonderDisposable(ctx, baseGeo);
  _trackWonderDisposable(ctx, capGeo);
  _trackWonderDisposable(ctx, mossGeo);
  const baseMesh = new THREE.Mesh(baseGeo, stoneMat);
  baseMesh.position.y = 0.07;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  plinthNode.add(baseMesh);
  const capMesh = new THREE.Mesh(capGeo, stoneMat);
  capMesh.position.y = 0.21;
  capMesh.castShadow = true;
  capMesh.receiveShadow = true;
  plinthNode.add(capMesh);
  const mossRing = new THREE.Mesh(mossGeo, mossMat);
  mossRing.position.y = 0.27;
  mossRing.castShadow = true;
  mossRing.receiveShadow = true;
  plinthNode.add(mossRing);
  ctx.group.add(plinthNode);

  // Cyan-magenta radial sunburst behind WonderFlower (reuses GOAL_SUNBURST_FRAG shader)
  const sunburstGroup = new THREE.Group();
  sunburstGroup.name = 'WonderFlowerSunburstGroup';
  sunburstGroup.position.copy(basePos);
  sunburstGroup.userData.excludeFromAO = true;
  const sunburstGeo = new THREE.PlaneGeometry(2.15, 2.15);
  const sunburstMat = createSunburstMaterial(0xb4fcff, 0x3ef0ff, 0xf264ff);
  _trackWonderDisposable(ctx, sunburstGeo);
  _trackWonderDisposable(ctx, sunburstMat);
  const sunburst = new THREE.Mesh(sunburstGeo, sunburstMat);
  sunburst.name = 'WonderFlowerSunburst';
  sunburst.position.set(0, 0.02, -0.32);
  sunburst.renderOrder = 5;
  sunburst.userData.excludeFromAO = true;
  sunburstGroup.add(sunburst);
  ctx.group.add(sunburstGroup);

  const floatAct = findAction(inst.actions, 'float');
  if (floatAct) {
    floatAct.setLoop(THREE.LoopRepeat, Infinity);
    floatAct.play();
  }

  // Zero-recompile radiant emissive glow (no dynamic THREE.PointLight so NUM_POINT_LIGHTS stays 0!)
  ctx._wonderFlower = {
    x,
    y,
    active: true,
    popTimer: 0,
    basePos,
    node,
    plinthNode,
    sunburstGroup,
    sunburstMat,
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
  cloneMaterialsUnique(node);

  // Translucent aqua-gold Fresnel crystal rim glow so wonder_seed.glb reads like a luminous dewdrop gem!
  const fresnelUniforms = {
    uTime: { value: 0 },
    uWonderBoost: { value: 0 },
  };
  node.traverse((obj: any) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      const mn = String(m.name || '').toLowerCase();
      if (mn.includes('crystal') || (!mn && inst.isFallback)) {
        if (m.color) m.color.setHex(0x22e6d2);
        m.transparent = true;
        m.opacity = 0.88;
        m.depthWrite = false;
        m.side = THREE.FrontSide;
        m.roughness = 0.06;
        m.metalness = 0.08;
        if ('clearcoat' in m) {
          m.clearcoat = 1.0;
          m.clearcoatRoughness = 0.04;
        }
        if ('ior' in m) m.ior = 1.48;
        if (m.emissive) {
          m.emissive.setHex(0x0ec8b4);
          m.emissiveIntensity = 0.28;
        }
        obj.renderOrder = 4;
        m.customProgramCacheKey = () => 'whimsy_seed_fresnel_v1';
        m.onBeforeCompile = (shader: any) => {
          shader.uniforms.uSeedTime = fresnelUniforms.uTime;
          shader.uniforms.uSeedBoost = fresnelUniforms.uWonderBoost;
          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <emissivemap_pars_fragment>',
              `#include <emissivemap_pars_fragment>
               uniform float uSeedTime;
               uniform float uSeedBoost;`
            )
            .replace(
              '#include <emissivemap_fragment>',
              `#include <emissivemap_fragment>
               vec3 wsViewDir = normalize(vViewPosition);
               float wsNdotV = clamp(abs(dot(normalize(normal), wsViewDir)), 0.0, 1.0);
               float wsFresnel = pow(1.0 - wsNdotV, 2.5);
               float wsPulse = 0.86 + 0.14 * sin(uSeedTime * 3.4);
               vec3 wsAqua = vec3(0.16, 0.96, 0.88);
               vec3 wsGold = vec3(1.0, 0.86, 0.36);
               vec3 wsRimCol = mix(wsAqua, wsGold, 0.28 + 0.24 * sin(uSeedTime * 2.1 + wsFresnel * 2.2));
               totalEmissiveRadiance += wsRimCol * wsFresnel * (0.64 + 0.32 * uSeedBoost) * wsPulse;`
            );
        };
        m.needsUpdate = true;
      } else if (mn.includes('heart')) {
        if (m.emissive) {
          m.emissive.setHex(0xffd84a);
          m.emissiveIntensity = 0.72;
        }
        m.roughness = 0.08;
        obj.renderOrder = 2;
      } else if (mn.includes('gold')) {
        m.roughness = 0.12;
        m.metalness = 0.88;
        if (m.emissive) {
          m.emissive.setHex(0xffc942);
          m.emissiveIntensity = 0.18;
        }
        obj.renderOrder = 3;
      }
    }
  });

  // Delicate floating golden-aqua filigree halo ring hugging the crystal Whimsy Seed
  let haloRing: THREE.Mesh | null = null;
  let haloGeo: THREE.TorusGeometry | null = null;
  let haloMat: THREE.MeshBasicMaterial | null = null;
  if (!inst.isFallback) {
    haloGeo = new THREE.TorusGeometry(0.265, 0.012, 10, 32);
    haloMat = new THREE.MeshBasicMaterial({
      color: 0xffdf68,
      transparent: true,
      opacity: 0.78,
      forceSinglePass: true,
      depthWrite: false,
    });
    haloRing = new THREE.Mesh(haloGeo, haloMat);
    haloRing.name = 'WhimsySeedHaloRing';
    haloRing.position.set(0, -0.02, 0);
    haloRing.rotation.set(Math.PI * 0.40, 0, 0.18);
    haloRing.castShadow = false;
    haloRing.receiveShadow = false;
    haloRing.renderOrder = 5;
    haloRing.userData.excludeFromAO = true;
    node.add(haloRing);
  }

  const zPlane = resolveCollectibleZ(ctx, x + WONDER_SEED_W * 0.5, y + WONDER_SEED_H * 0.5);
  const basePos = to3D(x + WONDER_SEED_W * 0.5, y + WONDER_SEED_H * 0.5, zPlane);
  node.position.copy(basePos);
  ctx.group.add(node);

  const floatAct = findAction(inst.actions, 'float');
  if (floatAct) {
    floatAct.setLoop(THREE.LoopRepeat, Infinity);
    floatAct.play();
  }

  // Zero-recompile Fresnel crystal rim + halo ring radiance (no dynamic THREE.PointLight!)
  ctx._wonderSeed = {
    x,
    y,
    active: !ctx._wonderSeedCollected,
    popTimer: 0,
    basePos,
    node,
    haloRing,
    haloGeo,
    haloMat,
    fresnelUniforms,
    hasClip: Boolean(floatAct),
    glintTimer: 0.3,
  };
  node.visible = ctx._wonderSeed.active;
}

// ---------------------------------------------------------------------------
// Sweeping Whimsy Starlight Bézier Light Ribbons (1 merged mesh, +1 draw call ONLY in Whimsy Mode!)
// ---------------------------------------------------------------------------

const WHIMSY_RIBBON_VERT = /* glsl */ `
  attribute float aRibbonId;
  uniform float uTime;
  varying vec2 vUv;
  varying float vRibbonId;

  void main() {
    vUv = uv;
    vRibbonId = aRibbonId;
    vec3 pos = position;
    float env = sin(uv.x * 3.14159265);
    pos.y += sin(uv.x * 10.5 - uTime * 1.65 + aRibbonId * 2.15) * 0.055 * env;
    pos.z += cos(uv.x * 7.5 - uTime * 1.15 + aRibbonId * 1.7) * 0.025 * env;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const WHIMSY_RIBBON_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vRibbonId;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float diamondFleck(vec2 q, float sizeScale) {
    vec2 s = q * sizeScale;
    vec2 a = abs(s);
    float r = length(s);
    // Crisp 4-point diamond star cross + luminous pinpoint core
    float crossArms = exp(-(a.x * 28.0 + a.y * 5.8)) + exp(-(a.x * 5.8 + a.y * 28.0));
    float diamond = exp(-(a.x + a.y) * 10.5);
    float core = smoothstep(0.14, 0.02, r);
    return (core * 0.92 + crossArms * 0.42 + diamond * 0.34) * smoothstep(0.48, 0.10, r);
  }

  void main() {
    // Graceful tapered feathering from whisper-thin ends to luminous silky midsection
    float endFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    float midSwell = 0.55 + 0.45 * sin(vUv.x * 3.14159265);
    float yCentered = (vUv.y - 0.5) * 2.0;
    float d = abs(yCentered);
    float edgeFade = smoothstep(1.0, 0.16, d);

    // Feathered slender golden-cream core filament meandering softly through the gossamer veil
    float coreOff = sin(vUv.x * 13.0 - uTime * 1.9 + vRibbonId * 2.4) * 0.11;
    float dCore = abs(yCentered - coreOff);
    float coreThread = exp(-dCore * dCore * (128.0 / (0.65 + 0.35 * midSwell)));

    // Secondary airy aqua-gold gossamer wisp
    float secOff = cos(vUv.x * 10.5 - uTime * 1.45 + vRibbonId * 3.1) * 0.22;
    float dSec = abs(yCentered - secOff);
    float secThread = exp(-dSec * dSec * 44.0) * 0.34;

    // Rich HDR cyan-magenta-gold aurora ribbon veil
    float silkWave = 0.72 + 0.28 * sin(vUv.x * 15.0 - uTime * 2.1 + vRibbonId * 1.9);
    float gossamer = exp(-d * d * 4.8) * 0.44 * silkWave * midSwell;

    // Layer 1: Sparkling golden diamond star-flecks twinkling closely along the sweeping curve
    vec2 spUv1 = vec2(vUv.x * 48.0 - uTime * 0.38 + vRibbonId * 7.3, vUv.y * 4.8);
    vec2 c1 = floor(spUv1);
    vec2 f1 = fract(spUv1) - 0.5;
    float h1 = hash21(c1);
    float h1b = hash21(c1 + 19.7);
    vec2 j1 = vec2(h1 - 0.5, h1b - 0.5) * 0.52;
    float tw1 = pow(0.5 + 0.5 * sin(uTime * (3.6 + h1 * 3.2) + h1b * 6.2831), 2.2);
    float spark1 = diamondFleck(f1 - j1, 1.15) * step(0.42, h1) * (0.28 + 0.72 * tw1);

    // Layer 2: Larger hero 4-point diamond stardust glints drifting gently along the gossamer trail
    vec2 spUv2 = vec2(vUv.x * 26.0 - uTime * 0.22 + vRibbonId * 13.7, vUv.y * 3.2);
    vec2 c2 = floor(spUv2);
    vec2 f2 = fract(spUv2) - 0.5;
    float h2 = hash21(c2 + 7.1);
    float h2b = hash21(c2 + 31.3);
    vec2 j2 = vec2(h2 - 0.5, h2b - 0.5) * 0.46;
    float tw2 = pow(0.5 + 0.5 * sin(uTime * (2.8 + h2 * 2.4) + h2b * 6.2831), 2.0);
    float spark2 = diamondFleck(f2 - j2, 0.92) * step(0.56, h2) * (0.34 + 0.66 * tw2);

    float goldSparkles = spark1 * 1.05 * edgeFade;
    float heroSparkles = spark2 * 1.15 * edgeFade;

    vec3 colCreamGold = vec3(1.0, 0.92, 0.50);
    vec3 colWarmGold = vec3(1.0, 0.76, 0.22);
    vec3 colCyan = vec3(0.20, 0.96, 1.0);
    vec3 colOrchid = vec3(0.96, 0.36, 1.0);
    float flowMix = 0.5 + 0.5 * sin(vUv.x * 7.0 - uTime * 0.95 + vRibbonId * 2.1);
    vec3 auraCol = mix(colCyan, colOrchid, 0.35 + 0.42 * sin(vUv.x * 5.2 - uTime * 0.65 + vRibbonId * 1.8));
    vec3 baseCol = mix(colWarmGold, auraCol, smoothstep(0.04, 0.55, d) * (0.58 + 0.34 * flowMix));

    vec3 rgb = baseCol * (gossamer * 1.45 + secThread * 0.78)
             + colCreamGold * (coreThread * 0.85 * midSwell)
             + colCreamGold * (goldSparkles * 1.25)
             + vec3(1.0, 0.94, 0.80) * (heroSparkles * 1.32);

    float fade = endFade * uOpacity;
    float alpha = clamp(
      (gossamer + secThread * 0.48 + coreThread * 0.58 * midSwell + (goldSparkles + heroSparkles) * 0.90) * fade,
      0.0,
      1.0
    );
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(rgb * fade, alpha);
  }
`;

export function spawnWhimsyLightRibbons(ctx) {
  const xStart = Number(ctx._wonderFlower?.x ?? 1020);
  const xEndRaw = ctx._wonderSeed ? Number(ctx._wonderSeed.x) + 16 : xStart + 500;
  const xSpan = Math.max(240, xEndRaw - xStart);
  const mapX = (origX: number): number => xStart + ((origX - 1020) / 500) * xSpan;
  const ribbonSpecs: Array<{
    halfW: number;
    pts: Array<[number, number, number]>;
  }> = [
    // Primary sweeping gossamer golden-cyan ribbon curving behind Act 4 floating platforms (Z = -0.38..-0.46)
    {
      halfW: 0.31,
      pts: [
        [mapX(1020), 198, -0.38],
        [mapX(1092), 162, -0.42],
        [mapX(1168), 144, -0.39],
        [mapX(1238), 162, -0.45],
        [mapX(1318), 134, -0.40],
        [mapX(1392), 160, -0.46],
        [mapX(1464), 146, -0.42],
        [mapX(1520), 126, -0.39],
      ],
    },
    // Secondary counter-weaving lower golden-aqua fairy-dust ribbon gliding gracefully beneath the wave platforms (Z = -0.47..-0.54)
    {
      halfW: 0.26,
      pts: [
        [mapX(1048), 152, -0.48],
        [mapX(1128), 194, -0.52],
        [mapX(1212), 188, -0.47],
        [mapX(1288), 166, -0.52],
        [mapX(1366), 200, -0.49],
        [mapX(1442), 174, -0.54],
        [mapX(1514), 152, -0.48],
      ],
    },
  ];

  const SEGMENTS = 72;
  const vertsPerRibbon = (SEGMENTS + 1) * 2;
  const indicesPerRibbon = SEGMENTS * 6;
  const totalVerts = ribbonSpecs.length * vertsPerRibbon;
  const totalIndices = ribbonSpecs.length * indicesPerRibbon;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const ribbonIds = new Float32Array(totalVerts);
  const indices = new Uint16Array(totalIndices);

  const zAxis = new THREE.Vector3(0, 0, 1);
  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const side = new THREE.Vector3();

  let vCursor = 0;
  let iCursor = 0;

  for (let r = 0; r < ribbonSpecs.length; r++) {
    const spec = ribbonSpecs[r];
    const ctrlPts = spec.pts.map(([xPx, yPx, z3]) => to3D(xPx, yPx, z3));
    const curve = new THREE.CatmullRomCurve3(ctrlPts, false, 'centripetal', 0.5);
    const baseVertex = vCursor;

    for (let s = 0; s <= SEGMENTS; s++) {
      const u = s / SEGMENTS;
      curve.getPoint(u, pt);
      curve.getTangent(u, tan);
      side.crossVectors(tan, zAxis);
      if (side.lengthSq() < 1e-6) side.set(0, 1, 0);
      else side.normalize();

      // Gentle 3D ribbon twist for silky volume without edge-on pinching
      const zTwist = Math.sin(u * Math.PI * 3.0 + r * 1.4) * 0.032;
      const hw = spec.halfW * (0.78 + 0.22 * Math.sin(u * Math.PI));

      // Bottom edge (v = 0)
      positions[vCursor * 3] = pt.x - side.x * hw;
      positions[vCursor * 3 + 1] = pt.y - side.y * hw;
      positions[vCursor * 3 + 2] = pt.z - zTwist;
      uvs[vCursor * 2] = u;
      uvs[vCursor * 2 + 1] = 0;
      ribbonIds[vCursor] = r;
      vCursor++;

      // Top edge (v = 1)
      positions[vCursor * 3] = pt.x + side.x * hw;
      positions[vCursor * 3 + 1] = pt.y + side.y * hw;
      positions[vCursor * 3 + 2] = pt.z + zTwist;
      uvs[vCursor * 2] = u;
      uvs[vCursor * 2 + 1] = 1;
      ribbonIds[vCursor] = r;
      vCursor++;
    }

    for (let s = 0; s < SEGMENTS; s++) {
      const a = baseVertex + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[iCursor++] = a;
      indices[iCursor++] = c;
      indices[iCursor++] = b;
      indices[iCursor++] = b;
      indices[iCursor++] = c;
      indices[iCursor++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aRibbonId', new THREE.BufferAttribute(ribbonIds, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();

  const mat = new THREE.ShaderMaterial({
    vertexShader: WHIMSY_RIBBON_VERT,
    fragmentShader: WHIMSY_RIBBON_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: true,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'WhimsyLightRibbons';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 6;
  mesh.userData.excludeFromAO = true;
  mesh.visible = Boolean(ctx._wonderActive);
  ctx.group.add(mesh);

  ctx._whimsyRibbons = {
    mesh,
    geo,
    mat,
    opacity: ctx._wonderActive ? 1 : 0,
    centerX3: ((xStart + xStart + xSpan) * 0.5) / 48,
    halfSpanX3: Math.max(4, (xSpan * 0.5) / 48),
  };
}

export function syncWhimsyLightRibbonsVisibility(ctx) {
  const rb = ctx._whimsyRibbons;
  if (!rb) return;
  const active = Boolean(ctx._wonderActive);
  if (!active) {
    rb.opacity = 0;
    rb.mat.uniforms.uOpacity.value = 0;
    rb.mesh.visible = false;
  } else {
    if (rb.opacity < 0.05) rb.opacity = 1;
    rb.mat.uniforms.uOpacity.value = rb.opacity;
    rb.mesh.visible = true;
  }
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
      if (wc.auraGroup) wc.auraGroup.visible = false;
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
    if (wc.auraGroup) {
      wc.auraGroup.visible = wc.node.visible;
      if (wc.auraGroup.visible) {
        wc.auraGroup.position.copy(wc.node.position);
        wc.auraGroup.rotation.z = t * 1.15 + wc.phase;
        if (wc.auraSpriteMat) {
          wc.auraSpriteMat.opacity = 0.52 + 0.16 * Math.sin(t * 4.8 + wc.phase);
        }
      }
    }
    if (dt > 0 && wc.node.visible) {
      wc.glintTimer -= dt;
      if (wc.glintTimer <= 0) {
        wc.glintTimer = ctx._randRange(0.38, 0.78);
        const p = wc.node.position;
        if (isNearVisual(ctx, p.x, 12.0)) {
          ctx.particles?.emitGlint?.(p.x, p.y + 0.06, p.z + 0.05, 0xffe48a, 0.22);
        }
      }
    }
  }

  // 2. Pop-Up Whimsy Buds (phase-continuous gentle proximity anticipation -> bloom; 'bounce' stays permanent & springy, non-bounce pops & vanishes cleanly!)
  for (let i = 0; i < ctx._wonderBuds.length; i++) {
    const bud = ctx._wonderBuds[i];
    if (dt > 0 && (bud.reBounceCooldown ?? 0) > 0) {
      bud.reBounceCooldown = Math.max(0, bud.reBounceCooldown - dt);
    }
    // Catch non-bounce buds bloomed externally (e.g., player.ts ground-pound shockwave) and trigger immediate collider disable + vanish!
    if (
      bud.bloomed &&
      bud.reward !== 'bounce' &&
      !bud.vanished &&
      (bud.vanishTimer ?? 0) <= 0 &&
      bud.bloomProgress < 0.99
    ) {
      _startNonBounceBudVanish(ctx, bud);
    }
    if (bud.vanished) {
      bud.node.visible = false;
      bud.node.scale.setScalar(0);
      continue;
    }
    if ((bud.vanishTimer ?? 0) > 0) {
      if (dt > 0) {
        bud.vanishTimer = Math.max(0, bud.vanishTimer - dt);
        const p = 1 - bud.vanishTimer / WONDER_BUD_VANISH_DUR;
        if (p < 0.32) {
          // Stage 1: snappy elastic pop-swell up to ~1.32x
          const k = p / 0.32;
          const swell = 1.0 + Math.sin(k * Math.PI * 0.5) * 0.32;
          bud.node.scale.set(swell, 1.0 + (swell - 1.0) * 1.08, swell);
          bud.node.rotation.y += dt * 7.5;
          bud.node.rotation.z = Math.sin(k * Math.PI) * 0.08;
        } else {
          // Stage 2: joyful spin-shrink smoothly down to 0
          const k = (p - 0.32) / 0.68;
          const shrink = Math.max(0, 1.32 * Math.pow(1 - k, 1.45));
          bud.node.scale.setScalar(shrink);
          bud.node.rotation.y += dt * 16.0;
          bud.node.rotation.z = Math.sin(k * Math.PI * 2) * 0.14 * (1 - k);
        }
        const crown = bud.node.getObjectByName('WonderBudCrown');
        if (crown) {
          crown.scale.setScalar(0.55 + p * 0.95);
          crown.rotation.y = p * Math.PI * 2.5;
        }
        if (bud.vanishTimer === 0) {
          const pos = bud.basePos;
          const col = bud.reward === 'coins' ? 0xffe866 : 0xff9cf6;
          ctx.particles?.emitSparkle?.(pos.x, pos.y + 0.24, pos.z + 0.04, 8, col);
          bud.vanished = true;
          bud.node.visible = false;
          bud.node.scale.setScalar(0);
          bud.node.rotation.set(0, 0, 0);
        }
      }
      continue;
    }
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
      const crown = bud.crown || bud.node.getObjectByName('WonderBudCrown');
      if (crown) {
        crown.scale.setScalar(0.58 + p * 0.62);
        crown.rotation.y = p * Math.PI * 1.75;
      }
      if (bud.crownPivots) {
        const splay = 0.44 - p * 1.26 + Math.sin(p * Math.PI) * 0.14;
        for (let k = 0; k < bud.crownPivots.length; k++) {
          bud.crownPivots[k].rotation.z = splay;
        }
      }
      if (bud.pollenMat) {
        bud.pollenMat.emissiveIntensity = 0.48 + p * 0.44;
      }
    } else if (bud.bloomed) {
      if ((bud.bouncePopTimer ?? 0) > 0 && dt > 0) {
        bud.bouncePopTimer = Math.max(0, bud.bouncePopTimer - dt);
        const p = 1 - bud.bouncePopTimer / 0.28;
        const spring = 1 + Math.sin(p * Math.PI * 2.5) * 0.26 * (1 - p);
        const sxz = 1 / Math.sqrt(Math.max(0.7, spring));
        bud.node.scale.set(sxz, spring, sxz);
        bud.node.rotation.z = 0;
      } else {
        // Calm, serene post-bloom breath (completely immune to player jumps or re-wiggling!)
        const calmPulse = 1.0 + Math.sin(t * 2.4 + bud.phase) * 0.025;
        bud.node.scale.setScalar(calmPulse);
        bud.node.rotation.z = 0;
      }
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
      if (wf.sunburstGroup) {
        wf.sunburstGroup.visible = wf.node.visible;
        if (wf.sunburstGroup.visible) {
          wf.sunburstGroup.position.copy(wf.node.position);
          if (wf.sunburstMat) {
            wf.sunburstMat.uniforms.uTime.value = t;
            wf.sunburstMat.uniforms.uScale.value = 1.0 + Math.sin(t * 2.9) * 0.06;
          }
        }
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
          if (isNearVisual(ctx, p.x, 12.0)) {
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
      if (wf.popTimer === 0) wf.node.visible = false;
      if (wf.sunburstGroup) wf.sunburstGroup.visible = false;
    } else if (wf.sunburstGroup) {
      wf.sunburstGroup.visible = false;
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
      if (ws.fresnelUniforms) {
        ws.fresnelUniforms.uTime.value = t;
        ws.fresnelUniforms.uWonderBoost.value = ctx._wonderActive ? 1.0 : 0.0;
      }
      if (ws.haloRing && ws.haloMat) {
        ws.haloRing.rotation.x = Math.PI * 0.37 + Math.sin(t * 1.9) * 0.14;
        ws.haloRing.rotation.z = 0.2 + Math.cos(t * 1.5) * 0.18;
        const ringPulse = 1.0 + Math.sin(t * 3.6) * 0.055;
        ws.haloRing.scale.setScalar(ringPulse);
        ws.haloMat.opacity = (ctx._wonderActive ? 0.86 : 0.68) + 0.12 * Math.sin(t * 4.2);
      }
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
          if (isNearVisual(ctx, p.x, 12.0)) {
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
      if (ws.popTimer === 0) ws.node.visible = false;
    }
  }

  // 5. Sweeping Whimsy Starlight Bézier Light Ribbons (visible ONLY in Whimsy Mode!)
  const rb = ctx._whimsyRibbons;
  if (rb) {
    if (ctx._wonderActive) {
      rb.opacity = dt > 0 ? Math.min(1, rb.opacity + dt * 3.2) : 1;
      rb.mat.uniforms.uTime.value = t;
      rb.mat.uniforms.uOpacity.value = rb.opacity;
      rb.mesh.visible = true;
    } else {
      rb.opacity = 0;
      rb.mat.uniforms.uOpacity.value = 0;
      rb.mesh.visible = false;
    }
  }
}

const _tmpWonderRect = { x: 0, y: 0, w: 0, h: 0 };

function _startNonBounceBudVanish(ctx, bud) {
  if (!bud || bud.reward === 'bounce' || bud.vanished || (bud.vanishTimer ?? 0) > 0) return;
  if (bud.colliderId) {
    ctx.physics?.setColliderEnabled?.(bud.colliderId, false);
    ctx.physics?.setKinematicPlayerSolid?.(bud.colliderId, false);
  }
  bud.vanishTimer = WONDER_BUD_VANISH_DUR;
  bud.vanished = false;
}

function _launchPlayerFromBud(
  player: any,
  launchVy: number,
  opts?: { trailColor?: number; groundPoundBoost?: number },
) {
  if (!player) return;
  if (typeof player.applyBudBounce === 'function') {
    player.applyBudBounce(launchVy, opts);
    return;
  }
  const boost = player.isGroundPounding && opts?.groundPoundBoost ? opts.groundPoundBoost : 1.0;
  player.isGroundPounding = false;
  player._gpWindupTimer = 0;
  player.isFastFalling = false;
  player.isRolling = false;
  player.vy = launchVy * boost;
  player.onGround = false;
  player.onVine = false;
  if (opts?.trailColor !== undefined) {
    player._jumpTrailBoost = true;
    player._jumpTrailColor = opts.trailColor;
  }
}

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

  // 2. Pop-Up Whimsy Buds ('bounce' stays permanent & endlessly springy; 'coins'/'sparkle' pop, disable collider & vanish cleanly!)
  const playerCx = player ? player.getCenterX() : phit.x + phit.w * 0.5;
  const playerFeetY = player ? player.getFeetY() : phit.y + phit.h;
  const playerVy = player ? player.vy : 0;
  for (let i = 0; i < ctx._wonderBuds.length; i++) {
    const bud = ctx._wonderBuds[i];
    if (bud.vanished || (bud.vanishTimer ?? 0) > 0) continue;
    const budCx = bud.basePos.x * TILE_SIZE;
    const budHalfWPx = (bud.colliderHx ?? 0.16) * TILE_SIZE;
    const budTopY = GAME_H - (bud.basePos.y + (bud.colliderHy ?? 0.26) * 2) * TILE_SIZE;
    const onTop =
      Math.abs(playerCx - budCx) <= budHalfWPx + PLAYER_FOOT_HALF_W * TILE_SIZE + 2.5 &&
      playerFeetY >= budTopY - 6 &&
      playerFeetY <= budTopY + 12 &&
      playerVy >= -20;

    if (!bud.bloomed) {
      // Tightly matches rendered bulb/stem so bumping the solid side stops Mango cleanly without triggering walk-through,
      // while jumping onto the top (or direct overlap) blooms and pops joyfully!
      _tmpWonderRect.x = budCx - 11;
      _tmpWonderRect.y = budTopY - 4;
      _tmpWonderRect.w = 22;
      _tmpWonderRect.h = FLOOR_Y - (budTopY - 4) + 2;
      if (onTop || rectsIntersect(phit, _tmpWonderRect)) {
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
          _startNonBounceBudVanish(ctx, bud);
          for (let k = 0; k < 5; k++) {
            ctx.particles?.emitSparkle?.(pos.x + (k - 2) * 0.18, pos.y + 0.35 + (k % 2) * 0.14, pos.z, 4, 0xffd848);
          }
          if (player && onTop) {
            _launchPlayerFromBud(player, -215);
          }
          ctx.particles?.emitPopup?.(pos.x, pos.y + 0.45, pos.z, '+500 BLOSSOM!', '#ffe866', 1.08);
          ctx.audio?.playCoin?.(4, ctx._audioPan(pos.x));
        } else if (bud.reward === 'bounce') {
          if (player) {
            _launchPlayerFromBud(player, -425, { trailColor: 0x7affeb, groundPoundBoost: 1.12 });
          }
          bud.reBounceCooldown = 0.25;
          ctx.particles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, 'BLOOM HOP!', '#78ffdf', 1.08);
          ctx.audio?.playBounce?.('medium', ctx._audioPan(pos.x));
        } else {
          _startNonBounceBudVanish(ctx, bud);
          if (player && onTop) {
            _launchPlayerFromBud(player, -215);
          }
          ctx.particles?.emitCelebrationBurst?.(pos.x, pos.y + 0.3, pos.z);
          ctx.particles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, '+300 SPARKLE!', '#ff9cf6', 1.08);
          ctx.audio?.playStar?.(ctx._audioPan(pos.x));
        }
        ctx.callbacks.onWonderBudTriggered?.(bud.reward, pos);
      }
    } else if (onTop && bud.reward === 'bounce' && (bud.reBounceCooldown ?? 0) <= 0 && player) {
      // Keep bloomed 'bounce' buds playfully springy on subsequent top jumps (never pass through!)
      _launchPlayerFromBud(player, -425, { trailColor: 0x7affeb, groundPoundBoost: 1.12 });
      bud.reBounceCooldown = 0.25;
      bud.bouncePopTimer = 0.28;
      const pos = bud.node.position;
      ctx.particles?.emitSparkle?.(pos.x, pos.y + 0.32, pos.z, 10, 0x7affeb);
      ctx.particles?.emitStarBurstGlints?.(pos.x, pos.y + 0.34, pos.z, 5, 0x7affeb, 0.85);
      ctx.particles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, 'BLOOM HOP!', '#78ffdf', 1.04);
      ctx.audio?.playBounce?.('medium', ctx._audioPan(pos.x));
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
      syncWhimsyLightRibbonsVisibility(ctx);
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
      syncWhimsyLightRibbonsVisibility(ctx);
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
  syncWhimsyLightRibbonsVisibility(ctx);
  if (ctx._wonderFlower && !ctx._wonderSeedCollected) {
    ctx._wonderFlower.active = true;
    ctx._wonderFlower.popTimer = 0;
    ctx._wonderFlower.node.visible = true;
    ctx._wonderFlower.node.scale.setScalar(1);
    if (ctx._wonderFlower.sunburstGroup) ctx._wonderFlower.sunburstGroup.visible = true;
  }
  const buds = ctx._wonderBuds || [];
  for (let i = 0; i < buds.length; i++) {
    const bud = buds[i];
    bud.bloomed = false;
    bud.bloomProgress = 0;
    bud.vanishTimer = 0;
    bud.vanished = false;
    bud.proxBlend = 0;
    bud.reBounceCooldown = 0;
    bud.bouncePopTimer = 0;
    bud.node.visible = true;
    bud.node.scale.set(1, 1, 1);
    bud.node.rotation.set(0, 0, 0);
    if (bud.colliderId) {
      ctx.physics?.setColliderEnabled?.(bud.colliderId, true);
      ctx.physics?.setKinematicPlayerSolid?.(bud.colliderId, true);
    }
    const crown = bud.crown || bud.node.getObjectByName('WonderBudCrown');
    if (crown) {
      crown.scale.setScalar(0.58);
      crown.rotation.y = 0;
    }
    if (bud.crownPivots) {
      for (let k = 0; k < bud.crownPivots.length; k++) {
        bud.crownPivots[k].rotation.z = 0.44;
      }
    }
    if (bud.pollenMat) {
      bud.pollenMat.emissiveIntensity = 0.48;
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
    forceSinglePass: true,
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

    if (dt > 0 && isNearVisual(ctx, st.pos3.x, 12.0)) {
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

  // Also ensure any nearby non-bounce Whimsy Bud popped by the ground-pound shockwave immediately disables its collider & vanishes!
  const buds = ctx._wonderBuds || [];
  for (let i = 0; i < buds.length; i++) {
    const bud = buds[i];
    if (!bud || bud.reward === 'bounce' || bud.vanished) continue;
    const bcx = bud.x + WONDER_BUD_W * 0.5;
    const bcy = bud.y + WONDER_BUD_H * 0.5;
    if (Math.abs(bcx - cx) <= r && Math.abs(bcy - cy) <= 44) {
      if (!bud.bloomed) {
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
          ctx.particles?.emitPopup?.(pos.x, pos.y + 0.45, pos.z, '+500 BLOSSOM!', '#ffe866', 1.08);
          ctx.audio?.playCoin?.(4, ctx._audioPan(pos.x));
        } else {
          ctx.particles?.emitCelebrationBurst?.(pos.x, pos.y + 0.3, pos.z);
          ctx.particles?.emitPopup?.(pos.x, pos.y + 0.42, pos.z, '+300 SPARKLE!', '#ff9cf6', 1.08);
          ctx.audio?.playStar?.(ctx._audioPan(pos.x));
        }
        ctx.callbacks.onWonderBudTriggered?.(bud.reward, pos);
      }
      _startNonBounceBudVanish(ctx, bud);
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
  const petalMat = new THREE.MeshLambertMaterial({
    name: 'WonderBudPetal',
    color: petalHex,
    emissive: petalHex,
    emissiveIntensity: 0.22,
  });
  const petalPivots: THREE.Group[] = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.position.set(Math.cos(a) * 0.052, 0.015, Math.sin(a) * 0.052);
    pivot.rotation.y = -a;
    pivot.rotation.z = 0.44;
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), petalMat);
    p.scale.set(0.86, 1.38, 0.44);
    p.position.set(0, 0.08, 0);
    pivot.add(p);
    crown.add(pivot);
    petalPivots.push(pivot);
  }
  const pollenMat = new THREE.MeshLambertMaterial({
    name: 'WonderBudPollenPad',
    color: 0xfff8c2,
    emissive: 0xffe26a,
    emissiveIntensity: 0.45,
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), pollenMat);
  core.position.y = 0.04;
  crown.add(core);
  crown.scale.setScalar(0.58);
  crown.userData.petalPivots = petalPivots;
  crown.userData.pollenMat = pollenMat;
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
