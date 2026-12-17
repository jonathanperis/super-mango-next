import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  TILE_SIZE,
  GAME_H,
  FLOOR_Y,
  FLOOR_GAP_W,
  RAIL_TILE_W,
  RAIL_TILE_H,
  BRIDGE_TILE_W,
  FLOAT_PLATFORM_PIECE_W,
} from '../../level/coordinates';
import { ACTOR_Z, PILLAR_TOP_Z, FLOAT_Z, BOUNCEPAD_ART_X, BOUNCEPAD_ART_W } from '../player';
import { LAYER_PLATFORM_SOLID } from '../../physics/layers';
import { applyStylizedClayShading, type StylizedClayOptions } from '../../render/dioramaScene';

export const CLAY_PRESET_ENEMY: StylizedClayOptions = {
  wrap: 0.44,
  shadowTint: 0x3b1f4c,
  shadowTintStrength: 0.24,
  rimColor: 0xffe4b8,
  coolRimColor: 0x9cd8ff,
  rimStrength: 0.30,
  rimPower: 2.35,
  bottomBounceColor: 0xffd2a8,
  bottomBounceStrength: 0.14,
  envFill: 0.16,
  specStrength: 0.22,
  specSharpness: 24.0,
  bevelSpec: 0.08,
};

export const CLAY_PRESET_COLLECTIBLE: StylizedClayOptions = {
  wrap: 0.48,
  shadowTint: 0x5c2c22,
  shadowTintStrength: 0.20,
  rimColor: 0xfff0a8,
  coolRimColor: 0xffd8a4,
  rimStrength: 0.36,
  rimPower: 2.15,
  bottomBounceColor: 0xffd996,
  bottomBounceStrength: 0.22,
  envFill: 0.22,
  specStrength: 0.36,
  specSharpness: 32.0,
  bevelSpec: 0.12,
};

export const CLAY_PRESET_GOLD: StylizedClayOptions = {
  wrap: 0.50,
  shadowTint: 0x6b2f10,
  shadowTintStrength: 0.22,
  rimColor: 0xfff6b8,
  coolRimColor: 0xffd06e,
  rimStrength: 0.42,
  rimPower: 2.0,
  bottomBounceColor: 0xffcf6a,
  bottomBounceStrength: 0.26,
  envFill: 0.24,
  specStrength: 0.48,
  specSharpness: 38.0,
  bevelSpec: 0.16,
};

export const CLAY_PRESET_HAZARD: StylizedClayOptions = {
  wrap: 0.38,
  shadowTint: 0x22263e,
  shadowTintStrength: 0.28,
  rimColor: 0xffd6b0,
  coolRimColor: 0x86c5ff,
  rimStrength: 0.28,
  rimPower: 2.5,
  bottomBounceColor: 0xc2aa9a,
  bottomBounceStrength: 0.12,
  envFill: 0.14,
  specStrength: 0.34,
  specSharpness: 34.0,
  bevelSpec: 0.14,
};

const _DEFAULT_CLAY_SKIP_RE = /eyecatch|eyegloss|eyepupil|eyewhite|eyeglossy/i;

/**
 * Converts a Three.js surface material (e.g. MeshStandardMaterial / MeshPhysicalMaterial)
 * into a MeshLambertMaterial patched with stylized clay shading, preserving skinning/morphs,
 * maps, vertexColors, emissive, transparency, and material name.
 */
export function toClayLambertMaterial(
  srcMat: THREE.Material | null | undefined,
  clayOpts: StylizedClayOptions = {}
): THREE.MeshLambertMaterial {
  if (!srcMat) {
    const fallback = new THREE.MeshLambertMaterial();
    applyStylizedClayShading(fallback, clayOpts);
    return fallback;
  }
  if ((srcMat as THREE.MeshLambertMaterial).isMeshLambertMaterial) {
    const lambert = srcMat as THREE.MeshLambertMaterial;
    applyStylizedClayShading(lambert, clayOpts);
    return lambert;
  }

  const std = srcMat as THREE.MeshStandardMaterial;
  const lambert = new THREE.MeshLambertMaterial({
    name: std.name,
    color: std.color ? std.color.clone() : new THREE.Color(0xffffff),
    vertexColors: Boolean(std.vertexColors),
    map: std.map ?? null,
    normalMap: std.normalMap ?? null,
    normalScale: std.normalScale ? std.normalScale.clone() : new THREE.Vector2(1, 1),
    emissive: std.emissive ? std.emissive.clone() : new THREE.Color(0x000000),
    emissiveMap: std.emissiveMap ?? null,
    emissiveIntensity: typeof std.emissiveIntensity === 'number' ? std.emissiveIntensity : 1,
    aoMap: std.aoMap ?? null,
    aoMapIntensity: typeof std.aoMapIntensity === 'number' ? std.aoMapIntensity : 1,
    transparent: Boolean(std.transparent),
    opacity: typeof std.opacity === 'number' ? std.opacity : 1,
    side: std.side ?? THREE.FrontSide,
    alphaTest: typeof std.alphaTest === 'number' ? std.alphaTest : 0,
    depthWrite: typeof std.depthWrite === 'boolean' ? std.depthWrite : true,
    depthTest: typeof std.depthTest === 'boolean' ? std.depthTest : true,
    blending: std.blending ?? THREE.NormalBlending,
    fog: typeof std.fog === 'boolean' ? std.fog : true,
  });

  if (std.userData && typeof std.userData === 'object') {
    for (const k of Object.keys(std.userData)) {
      if (k !== 'stylizedClayVersion' && k !== 'stylizedClayOptions' && k !== 'stylizedClayShader') {
        lambert.userData[k] = std.userData[k];
      }
    }
  }

  applyStylizedClayShading(lambert, clayOpts);
  return lambert;
}

/**
 * Traverses a Three.js hierarchy and converts materials to clay-shaded MeshLambertMaterials.
 * Shared materials within `root` are mapped 1:1 to preserve batching and draw counts.
 */
export function convertHierarchyToClay(
  root: THREE.Object3D,
  defaultOpts: StylizedClayOptions = CLAY_PRESET_ENEMY,
  resolveOpts?: (mat: THREE.Material, mesh: THREE.Mesh) => StylizedClayOptions | null,
  disposeReplaced = false
): Map<THREE.Material, THREE.Material> {
  const matCache = new Map<THREE.Material, THREE.Material>();
  const toDispose = new Set<THREE.Material>();

  const convertOne = (mat: THREE.Material, mesh: THREE.Mesh): THREE.Material => {
    const cached = matCache.get(mat);
    if (cached) return cached;

    let opts: StylizedClayOptions | null;
    if (resolveOpts) {
      opts = resolveOpts(mat, mesh);
    } else if (_DEFAULT_CLAY_SKIP_RE.test(mat.name || '')) {
      opts = null;
    } else {
      opts = defaultOpts;
    }

    if (!opts) {
      matCache.set(mat, mat);
      return mat;
    }

    const nextMat = toClayLambertMaterial(mat, opts);
    matCache.set(mat, nextMat);
    if (disposeReplaced && nextMat !== mat) {
      toDispose.add(mat);
    }
    return nextMat;
  };

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh || (!mesh.isMesh && !(obj as THREE.SkinnedMesh).isSkinnedMesh)) return;
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => (m ? convertOne(m, mesh) : m));
    } else if (mesh.material) {
      mesh.material = convertOne(mesh.material, mesh);
    }
  });

  if (disposeReplaced) {
    for (const oldMat of toDispose) {
      oldMat.dispose();
    }
  }
  return matCache;
}

export const _tmpQuat = new THREE.Quaternion();

export const HAZARD_Z = 0.14;
export const WATER_ACTOR_Z = 0.28;
export const SAW_Z = 0.30;
export const AXE_Z = 0.15;

export const FLOAT_PLATFORM_H = 16;
export const CRUMBLE_STAND_LIMIT = 0.75;
export const CRUMBLE_FALL_GRAVITY = 250;
export const CRUMBLE_FALL_INITIAL_VY = 20;

export const BRIDGE_FALL_DELAY = 0.2;
export const BRIDGE_FALL_GRAVITY = 250;
export const BRIDGE_FALL_INITIAL_VY = 20;

export const BOUNCEPAD_SRC_H = 18;

export const _tmpPos3 = new THREE.Vector3();
const _WONDER_CYAN = new THREE.Color(0x2cf2ff);
const _WONDER_AQUA = new THREE.Color(0x88fffe);
const _WONDER_TRIM_GOLD = new THREE.Color(0xc88622);
const _tmpWaveColor = new THREE.Color();

export function to3D(wxPx: number, wyPx: number, zPlane: number): THREE.Vector3 {
  return new THREE.Vector3(wxPx / TILE_SIZE, (GAME_H - wyPx) / TILE_SIZE, zPlane);
}

export function to3DInto(
  wxPx: number,
  wyPx: number,
  zPlane: number,
  out: THREE.Vector3 = _tmpPos3
): THREE.Vector3 {
  return out.set(wxPx / TILE_SIZE, (GAME_H - wyPx) / TILE_SIZE, zPlane);
}

export function rectsIntersect(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function posMod(n, m) {
  return ((n % m) + m) % m;
}

export function createBraidedRopeTexture() {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([215, 178, 120, 255]), 1, 1);
    tex.needsUpdate = true;
    return tex as unknown as THREE.CanvasTexture;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d7b278';
  ctx.fillRect(0, 0, 64, 64);

  for (let i = -64; i < 128; i += 10) {
    ctx.strokeStyle = '#a57a43';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 64, 64);
    ctx.stroke();

    ctx.strokeStyle = '#edd19f';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(i + 4, 0);
    ctx.lineTo(i + 68, 64);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const _THIN_DOUBLE_SIDE_RE = /(leaf|leaves|wing|halo|cloth|banner|ribbon|petal|frond|fern|moss|drape|fin|feather)/i;

export function enforceSolidFrontSide(root) {
  root.traverse((obj) => {
    if (!(obj.isMesh || obj.isSkinnedMesh) || !obj.material) return;
    const objName = String(obj.name || '');
    const objThin = _THIN_DOUBLE_SIDE_RE.test(objName);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m || m.side !== THREE.DoubleSide) continue;
      if (objThin || m.transparent || _THIN_DOUBLE_SIDE_RE.test(String(m.name || ''))) continue;
      m.side = THREE.FrontSide;
    }
  });
}

export function isNearVisual(ctx: any, x3: number, minDist = 12.0): boolean {
  if (typeof ctx?._isNearVisual === 'function') {
    return ctx._isNearVisual(x3, minDist);
  }
  if (typeof ctx?._isNearCamera === 'function') {
    return ctx._isNearCamera(x3, minDist);
  }
  return true;
}

export function enableShadowsAndSkinSafety(root) {
  root.traverse((obj) => {
    if (obj.isMesh || obj.isSkinnedMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.isSkinnedMesh) {
        obj.frustumCulled = false;
      }
    }
  });
  enforceSolidFrontSide(root);
}

export function cloneMaterialsUnique(root) {
  root.traverse((obj) => {
    if ((obj.isMesh || obj.isSkinnedMesh) && obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => (m ? m.clone() : m));
      } else {
        obj.material = obj.material.clone();
      }
    }
  });
}

export function bindMixer(root, animations) {
  if (!Array.isArray(animations) || animations.length === 0) {
    return { mixer: null, actions: {}, clipNames: [] };
  }
  const mixer = new THREE.AnimationMixer(root);
  const actions = {};
  const clipNames = [];
  for (const clip of animations) {
    const action = mixer.clipAction(clip);
    const key = clip.name.toLowerCase();
    actions[key] = action;
    actions[clip.name] = action;
    clipNames.push(clip.name);
  }
  return { mixer, actions, clipNames };
}

export function findAction(actions, name) {
  if (!actions || !name) return null;
  const lower = name.toLowerCase();
  if (actions[lower]) return actions[lower];
  for (const [k, act] of Object.entries(actions)) {
    if (k.toLowerCase().includes(lower)) return act;
  }
  return null;
}

export function buildRailsData(railsRaw) {
  const rails = [];
  for (const r of railsRaw) {
    const layout = String(r.layout || 'RECT').toUpperCase();
    const x0 = Math.floor(Number(r.x ?? 0));
    const y0 = Math.floor(Number(r.y ?? 0));
    const wTiles = Math.max(2, Math.floor(Number(r.w ?? 2)));
    const hTiles = Math.max(2, Math.floor(Number(r.h ?? 2)));
    let endCap = Math.floor(Number(r.end_cap ?? 0));
    const tiles = [];
    let closed = false;

    if (layout === 'RECT') {
      closed = true;
      endCap = 1;
      for (let i = 0; i < wTiles; i++) tiles.push({ x: x0 + i * RAIL_TILE_W, y: y0 });
      for (let j = 1; j < hTiles - 1; j++) {
        tiles.push({ x: x0 + (wTiles - 1) * RAIL_TILE_W, y: y0 + j * RAIL_TILE_H });
      }
      for (let i = wTiles - 1; i >= 0; i--) {
        tiles.push({ x: x0 + i * RAIL_TILE_W, y: y0 + (hTiles - 1) * RAIL_TILE_H });
      }
      for (let j = hTiles - 2; j >= 1; j--) {
        tiles.push({ x: x0, y: y0 + j * RAIL_TILE_H });
      }
    } else {
      closed = false;
      for (let i = 0; i < wTiles; i++) tiles.push({ x: x0 + i * RAIL_TILE_W, y: y0 });
    }

    rails.push({ tiles, count: tiles.length, closed, endCap });
  }
  return rails;
}

export function railWorldPos(rail, tIn) {
  const count = rail.count;
  if (count < 1) return { x: 0, y: 0 };
  const t = rail.closed ? posMod(tIn, count) : Math.max(0, Math.min(count - 1, tIn));
  const i = Math.max(0, Math.min(count - 1, Math.floor(t)));
  const j = rail.closed ? (i + 1) % count : Math.min(i + 1, count - 1);
  const frac = t - i;
  const ti = rail.tiles[i];
  const tj = rail.tiles[j];
  const ciX = ti.x + RAIL_TILE_W * 0.5;
  const ciY = ti.y + RAIL_TILE_H * 0.5;
  const cjX = tj.x + RAIL_TILE_W * 0.5;
  const cjY = tj.y + RAIL_TILE_H * 0.5;
  return { x: ciX + (cjX - ciX) * frac, y: ciY + (cjY - ciY) * frac };
}

const _tmpBridgeMat = new THREE.Matrix4();
const _tmpBridgeFinal = new THREE.Matrix4();
const _tmpBridgeZero = new THREE.Matrix4().makeScale(0, 0, 0);
const _tmpBridgeQuat = new THREE.Quaternion();
const _tmpBridgePos = new THREE.Vector3();
const _tmpBridgeScale = new THREE.Vector3(1, 1, 1);
const _yAxis = new THREE.Vector3(0, 1, 0);

export interface SculptPartSpec {
  geo: THREE.BufferGeometry;
  color: THREE.ColorRepresentation;
  bottomShade?: number;
  topLift?: number;
  strataColorLow?: THREE.ColorRepresentation;
  strataColorMid?: THREE.ColorRepresentation;
}

export function trackEntityDisposable(ctx: any, item: { dispose?: () => void } | null | undefined): void {
  if (!item?.dispose) return;
  if (!ctx._levelDisposables) ctx._levelDisposables = [];
  ctx._levelDisposables.push(item);
}

/**
 * Normalizes attributes, bakes smooth vertical + normal clay AO shading (plus optional
 * world-like horizontal strata bands) into vertex `color`, and merges parts into 1 draw call.
 */
export function mergeSculptedParts(parts: SculptPartSpec[]): THREE.BufferGeometry {
  const ready: THREE.BufferGeometry[] = [];
  const baseCol = new THREE.Color();
  const darkCol = new THREE.Color();
  const hiCol = new THREE.Color();
  const lowStrata = new THREE.Color();
  const midStrata = new THREE.Color();
  const strataMix = new THREE.Color();
  const outCol = new THREE.Color();

  for (let pi = 0; pi < parts.length; pi++) {
    const spec = parts[pi];
    const g = spec.geo.index ? spec.geo.toNonIndexed() : spec.geo.clone();
    spec.geo.dispose();
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        g.deleteAttribute(attrName);
      }
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const count = pos.count;
    if (!g.attributes.uv) {
      const uvs = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) {
        const nx = Math.abs(norm.getX(i));
        const ny = Math.abs(norm.getY(i));
        const nz = Math.abs(norm.getZ(i));
        if (ny >= nx && ny >= nz) {
          uvs[i * 2] = pos.getX(i) * 0.5 + 0.5;
          uvs[i * 2 + 1] = pos.getZ(i) * 0.5 + 0.5;
        } else if (nx >= nz) {
          uvs[i * 2] = pos.getZ(i) * 0.5 + 0.5;
          uvs[i * 2 + 1] = pos.getY(i) * 0.5 + 0.5;
        } else {
          uvs[i * 2] = pos.getX(i) * 0.5 + 0.5;
          uvs[i * 2 + 1] = pos.getY(i) * 0.5 + 0.5;
        }
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      const y = pos.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanY = Math.max(0.04, maxY - minY);
    baseCol.set(spec.color);
    const hasStrata = spec.strataColorLow !== undefined && spec.strataColorMid !== undefined;
    if (hasStrata) {
      lowStrata.set(spec.strataColorLow!);
      midStrata.set(spec.strataColorMid!);
    }
    const botShade = spec.bottomShade ?? 0.28;
    const topLift = spec.topLift ?? 0.08;

    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const tY = Math.max(0, Math.min(1, (py - minY) / spanY));
      const ny = norm ? norm.getY(i) : 0;
      const shadeT = Math.max(0, Math.min(1, tY * 0.65 + (ny * 0.5 + 0.5) * 0.35));

      if (hasStrata) {
        const wave = 0.09 * Math.sin(px * 4.2 + pz * 2.8) + 0.04 * Math.cos(px * 8.1 - pz * 5.2);
        const sT = Math.max(0, Math.min(1, tY + wave));
        if (sT < 0.48) {
          strataMix.copy(lowStrata).lerp(midStrata, sT / 0.48);
        } else {
          strataMix.copy(midStrata).lerp(baseCol, (sT - 0.48) / 0.52);
        }
      } else {
        strataMix.copy(baseCol);
      }

      darkCol.copy(strataMix).multiplyScalar(1.0 - botShade);
      hiCol.copy(strataMix).multiplyScalar(1.0 + topLift);
      if (shadeT < 0.55) {
        outCol.copy(darkCol).lerp(strataMix, shadeT / 0.55);
      } else {
        outCol.copy(strataMix).lerp(hiCol, (shadeT - 0.55) / 0.45);
      }
      cols[i * 3] = outCol.r;
      cols[i * 3 + 1] = outCol.g;
      cols[i * 3 + 2] = outCol.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    ready.push(g);
  }

  const merged = ready.length === 1 ? ready[0] : mergeGeometries(ready, false);
  if (ready.length > 1) {
    for (const g of ready) g.dispose();
  }
  if (!merged) {
    const fb = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const cnt = fb.attributes.position.count;
    fb.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cnt * 3).fill(1), 3));
    return fb;
  }
  merged.computeBoundingSphere();
  return merged;
}

export function makeSculptedBoulderGeometry(
  rx: number,
  ry: number,
  rz: number,
  x = 0,
  y = 0,
  z = 0,
  seed = 0,
  detail = 1
): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1.0, detail);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const disp =
      1.0 +
      0.13 * Math.sin(px * 3.1 + seed) * Math.cos(pz * 2.7 - seed * 0.6) +
      0.08 * Math.sin(py * 4.2 + seed * 1.4);
    pos.setXYZ(i, px * disp * rx + x, py * disp * ry + y, pz * disp * rz + z);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

export function makeSculptedMossCushionGeometry(
  rx: number,
  ry: number,
  rz: number,
  x = 0,
  y = 0,
  z = 0,
  seed = 0
): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    let py = pos.getY(i);
    const pz = pos.getZ(i);
    const ang = Math.atan2(pz, px);
    if (py < 0.05) {
      const lobe = 0.5 + 0.5 * Math.sin(ang * 4.0 + seed);
      py = py * 0.78 - lobe * 0.22;
    } else {
      py *= 0.86 + 0.12 * Math.cos(ang * 3.0 - seed);
    }
    pos.setXYZ(i, px * rx + x, py * ry + y, pz * rz + z);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

export function makeSculptedLogGeometry(
  radius: number,
  length: number,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  seed = 0
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius * 0.96, radius * 1.04, length, 10, 3);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const bulge = 1.0 + 0.045 * Math.sin(py * 6.5 + seed);
    pos.setXYZ(i, px * bulge, py, pz * bulge);
  }
  pos.needsUpdate = true;
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  g.computeVertexNormals();
  return g;
}

export function makeBeveledSlabGeo(
  w: number,
  h: number,
  d: number,
  x = 0,
  y = 0,
  z = 0,
  bevel = 0.022
): THREE.BufferGeometry {
  const b = Math.min(bevel, w * 0.28, h * 0.28, d * 0.28);
  const hw = Math.max(0.015, w * 0.5 - b);
  const hh = Math.max(0.015, h * 0.5 - b);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, d - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.center();
  if (x || y || z) geo.translate(x, y, z);
  return geo;
}

/**
 * Hand-sculpted rounded earthen floating island bowl with organic squircle profile,
 * gentle belly bulge beneath turf lip, and tapered rounded keel (zero boxy underside!).
 */
function makeSculptedIslandBowlGeometry(
  width: number,
  depth: number,
  topY: number,
  botY: number,
  seed = 0
): THREE.BufferGeometry {
  const segs = 18;
  const rings = 5;
  const hx = width * 0.5;
  const hz = depth * 0.5;
  const ringPts: THREE.Vector3[][] = [];

  for (let r = 0; r < rings; r++) {
    const t = r / (rings - 1); // 0 at topY -> 1 near bottom keel
    const y = topY + (botY - topY) * Math.pow(t, 0.88);
    // Subtle belly swell near t=0.22, smooth inward bowl taper toward keel
    const belly = t < 0.35 ? 1.0 + 0.055 * Math.sin((t / 0.35) * Math.PI) : 1.0;
    const taper = (1.0 - 0.58 * Math.pow(t, 1.55)) * belly;
    const row: THREE.Vector3[] = [];
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      // Rounded squircle footprint so corners curve softly
      const sqX = Math.sign(ca) * Math.pow(Math.abs(ca), 0.78);
      const sqZ = Math.sign(sa) * Math.pow(Math.abs(sa), 0.78);
      const pinch =
        1.0 +
        0.048 * Math.sin(ang * 3.0 + seed) +
        0.026 * Math.cos(ang * 5.0 - t * 4.2 + seed * 0.7);
      const vx = Math.max(-hx, Math.min(hx, sqX * hx * taper * pinch));
      const vz = Math.max(-hz, Math.min(hz, sqZ * hz * taper * pinch));
      row.push(new THREE.Vector3(vx, y, vz));
    }
    ringPts.push(row);
  }

  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  // Top cap (+Y outward)
  const topCenter = new THREE.Vector3(0, topY, 0);
  for (let s = 0; s < segs; s++) {
    const ns = (s + 1) % segs;
    pushTri(topCenter, ringPts[0][ns], ringPts[0][s]);
  }
  // Side rings (outward normals)
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const ns = (s + 1) % segs;
      const v00 = ringPts[r][s];
      const v01 = ringPts[r][ns];
      const v10 = ringPts[r + 1][s];
      const v11 = ringPts[r + 1][ns];
      pushTri(v00, v01, v10);
      pushTri(v01, v11, v10);
    }
  }
  // Rounded keel bottom cap (-Y outward)
  const botCenter = new THREE.Vector3(0, botY - 0.012, 0);
  const lastRow = ringPts[rings - 1];
  for (let s = 0; s < segs; s++) {
    const ns = (s + 1) % segs;
    pushTri(botCenter, lastRow[s], lastRow[ns]);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

function makeBridgePostCollarGeometry(): THREE.BufferGeometry {
  const parts: SculptPartSpec[] = [];

  // Beveled octagonal stone plinth hugging cedar post shaft (x in [-0.14..+0.11], y in [-0.17..+0.055])
  const plinth = new THREE.CylinderGeometry(0.125, 0.172, 0.225, 8);
  plinth.rotateY(Math.PI / 8);
  plinth.translate(0, -0.055, 0);
  parts.push({ geo: plinth, color: 0x87919a, bottomShade: 0.34, topLift: 0.08 });

  // Pillar-ward (-X) tapered stone corbel shoulder anchoring bridge end snugly into rounded pillar lip
  const corbel = makeSculptedBoulderGeometry(0.115, 0.105, 0.145, -0.078, -0.075, 0.0, 1.3, 1);
  parts.push({ geo: corbel, color: 0x79848e, bottomShade: 0.34, topLift: 0.06 });

  // Ring of rounded river pebbles nestled around the collar perimeter (wide enough in Z to seat into pillar front face)
  const pebbles: Array<[number, number, number, number, number, number, number, number]> = [
    [-0.105, -0.025, 0.115, 0.068, 0.048, 0.064, 0.7, 0x939ea8],
    [0.082, -0.035, 0.118, 0.056, 0.044, 0.058, 1.9, 0x74808a],
    [-0.105, -0.030, -0.112, 0.068, 0.048, 0.068, 2.8, 0x8a959f],
    [0.078, -0.038, -0.116, 0.054, 0.042, 0.056, 3.6, 0x6c7782],
    [0.0, -0.065, -0.145, 0.075, 0.055, 0.065, 4.4, 0x7d8892],
    [0.0, -0.068, 0.140, 0.070, 0.052, 0.058, 5.1, 0x87929c],
  ];
  for (const [px, py, pz, rx, ry, rz, seed, hex] of pebbles) {
    parts.push({
      geo: makeSculptedBoulderGeometry(rx, ry, rz, px, py, pz, seed, 1),
      color: hex,
      bottomShade: 0.30,
      topLift: 0.10,
    });
  }

  // Soft mossy turf cushions hugging the top shoulder of the stone collar
  const mossPads: Array<[number, number, number, number, number, number, number, number]> = [
    [-0.085, 0.032, 0.088, 0.078, 0.038, 0.072, 0.9, 0x5cb844],
    [-0.085, 0.032, -0.088, 0.078, 0.038, 0.076, 2.1, 0x4ea639],
    [0.062, 0.024, 0.086, 0.054, 0.032, 0.054, 3.4, 0x6ac850],
    [0.062, 0.024, -0.086, 0.054, 0.032, 0.054, 4.7, 0x56b240],
  ];
  for (const [mx, my, mz, rx, ry, rz, seed, hex] of mossPads) {
    parts.push({
      geo: makeSculptedMossCushionGeometry(rx, ry, rz, mx, my, mz, seed),
      color: hex,
      bottomShade: 0.22,
      topLift: 0.14,
    });
  }

  return mergeSculptedParts(parts);
}

function buildFloatRailBogieGeometry(w3: number): THREE.BufferGeometry {
  const parts: SculptPartSpec[] = [];
  const hw = w3 * 0.5;
  const deckSpanX = Math.max(0.45, w3 - 0.06);

  // 1. Warm cedar minecart-style side plank rails & corner timber bumpers (strictly <= Y=0 & inside +/-hw)
  for (const zSign of [-1, 1]) {
    parts.push({
      geo: makeBeveledSlabGeo(deckSpanX, 0.115, 0.072, 0, -0.075, zSign * 0.505, 0.016),
      color: 0x9c6238,
      bottomShade: 0.26,
      topLift: 0.10,
    });
  }
  for (const xSign of [-1, 1]) {
    parts.push({
      geo: makeBeveledSlabGeo(0.076, 0.115, 1.01, xSign * (hw - 0.042), -0.075, 0, 0.016),
      color: 0x8a532d,
      bottomShade: 0.26,
      topLift: 0.08,
    });
  }

  // 2. Heavy timber undercarriage cross-beams & central chassis spine
  const axleX = Math.max(0.18, hw * 0.56);
  parts.push({
    geo: makeBeveledSlabGeo(axleX * 2 + 0.16, 0.082, 0.24, 0, -0.225, 0, 0.016),
    color: 0x6f4122,
    bottomShade: 0.30,
    topLift: 0.06,
  });
  for (const xPos of [-axleX, axleX]) {
    parts.push({
      geo: makeBeveledSlabGeo(0.115, 0.105, 0.92, xPos, -0.225, 0, 0.016),
      color: 0x7c4a28,
      bottomShade: 0.30,
      topLift: 0.06,
    });
    // Steel axle rod spanning front-to-rear trolley wheels
    parts.push({
      geo: makeSculptedLogGeometry(0.028, 0.88, xPos, -0.275, 0, Math.PI * 0.5, 0, 0, xPos * 3),
      color: 0x4b5664,
      bottomShade: 0.25,
      topLift: 0.14,
    });
    // Flanged steel trolley wheels + burnished brass axle caps (bottom flush at y=-0.36!)
    for (const zWheel of [-0.37, 0.37]) {
      const wheel = new THREE.CylinderGeometry(0.082, 0.082, 0.054, 14);
      wheel.rotateX(Math.PI * 0.5);
      wheel.translate(xPos, -0.268, zWheel);
      parts.push({ geo: wheel, color: 0x5c6878, bottomShade: 0.28, topLift: 0.16 });

      const flange = new THREE.CylinderGeometry(0.090, 0.090, 0.018, 14);
      flange.rotateX(Math.PI * 0.5);
      flange.translate(xPos, -0.268, zWheel + (zWheel > 0 ? -0.026 : 0.026));
      parts.push({ geo: flange, color: 0x353d49, bottomShade: 0.24, topLift: 0.12 });

      const hub = new THREE.CylinderGeometry(0.036, 0.040, 0.068, 10);
      hub.rotateX(Math.PI * 0.5);
      hub.translate(xPos, -0.268, zWheel + (zWheel > 0 ? 0.008 : -0.008));
      parts.push({ geo: hub, color: 0xd6a44e, bottomShade: 0.20, topLift: 0.18 });
    }
  }

  // 3. Rear rail-clasping iron yoke & guide rollers anchoring onto brushed-chrome track (z ~ -0.54)
  parts.push({
    geo: makeBeveledSlabGeo(Math.min(0.68, w3 * 0.62), 0.11, 0.12, 0, -0.175, -0.495, 0.014),
    color: 0x454f5c,
    bottomShade: 0.28,
    topLift: 0.12,
  });
  for (const xSign of [-1, 1]) {
    const roller = new THREE.CylinderGeometry(0.052, 0.052, 0.058, 12);
    roller.rotateX(Math.PI * 0.5);
    roller.translate(xSign * Math.min(0.24, hw * 0.44), -0.172, -0.525);
    parts.push({ geo: roller, color: 0xcfa04c, bottomShade: 0.22, topLift: 0.16 });
  }

  return mergeSculptedParts(parts);
}

function buildFloatIslandSkirtGeometry(w3: number, mode: string, seed = 0): THREE.BufferGeometry {
  const parts: SculptPartSpec[] = [];
  const isWonder = mode === 'WONDER_WAVE';
  const hw = w3 * 0.5;
  const bowlW = Math.max(0.46, w3 - 0.03);
  const bowlD = 1.02;

  // 1. Continuous hand-sculpted stratified earthen bowl tapering smoothly down to y=-0.352
  const bowlTopY = isWonder ? -0.132 : -0.085;
  const bowlBotY = -0.348;
  parts.push({
    geo: makeSculptedIslandBowlGeometry(bowlW, bowlD, bowlTopY, bowlBotY, seed),
    color: isWonder ? 0xa38972 : 0xd28f58,
    bottomShade: 0.34,
    topLift: 0.06,
    strataColorLow: isWonder ? 0x52455c : 0x6f4226,
    strataColorMid: isWonder ? 0x7e6b62 : 0xb57242,
  });

  // 2. Plush scalloped mossy turf overhang lobes hugging upper lip (keep center rune frieze clear on WONDER_WAVE!)
  if (!isWonder) {
    const segX = Math.max(3, Math.round(w3 * 3.2));
    for (let i = 0; i < segX; i++) {
      const u = (i + 0.5) / segX - 0.5;
      const lx = u * (w3 - 0.22);
      for (const zSign of [-1, 1]) {
        const rx = (w3 / segX) * 0.44;
        const ry = 0.052 + 0.010 * Math.sin(i * 2.1 + seed);
        const rz = 0.092;
        parts.push({
          geo: makeSculptedMossCushionGeometry(rx, ry, rz, lx, -0.078, zSign * 0.435, i * 1.3 + zSign + seed),
          color: (i + (zSign > 0 ? 1 : 0)) % 2 === 0 ? 0x5ec246 : 0x4ca938,
          bottomShade: 0.24,
          topLift: 0.14,
        });
      }
    }
    for (const xSign of [-1, 1]) {
      for (const zOff of [-0.24, 0.0, 0.24]) {
        parts.push({
          geo: makeSculptedMossCushionGeometry(
            0.090,
            0.050,
            0.140,
            xSign * (hw - 0.105),
            -0.080,
            zOff,
            xSign * 2.1 + zOff * 5 + seed
          ),
          color: zOff === 0 ? 0x6ad052 : 0x54b63e,
          bottomShade: 0.24,
          topLift: 0.14,
        });
      }
    }
  } else {
    // On WONDER_WAVE, nestle moss pads cleanly around corners & flanks without obscuring central glowing crystal frieze
    for (const xSign of [-1, 1]) {
      for (const zSign of [-1, 1]) {
        parts.push({
          geo: makeSculptedMossCushionGeometry(
            0.140,
            0.048,
            0.105,
            xSign * (hw - 0.165),
            -0.135,
            zSign * 0.415,
            xSign * 1.7 + zSign + seed
          ),
          color: 0x47a462,
          bottomShade: 0.26,
          topLift: 0.14,
        });
      }
    }
  }

  // 3. Rounded river cobblestones & boulder keel nodules embedded around lower bowl (flush within y >= -0.36!)
  const rockSpecs: Array<[number, number, number, number, number, number, number, number]> = [
    [0.0, -0.295, 0.0, Math.min(0.22, hw * 0.42), 0.048, 0.20, 0.4, isWonder ? 0x6f7484 : 0x7a8590],
    [-hw * 0.42, -0.250, 0.21, 0.125, 0.072, 0.12, 1.5, isWonder ? 0x626778 : 0x89949e],
    [hw * 0.42, -0.250, -0.19, 0.125, 0.072, 0.12, 2.6, isWonder ? 0x777d8e : 0x727d87],
    [-hw * 0.36, -0.255, -0.23, 0.118, 0.068, 0.118, 3.8, isWonder ? 0x666b7b : 0x828d96],
    [hw * 0.38, -0.250, 0.23, 0.118, 0.070, 0.118, 4.9, isWonder ? 0x7d8394 : 0x6c7782],
    [0.0, -0.246, 0.30, 0.135, 0.066, 0.10, 5.7, isWonder ? 0x6e7384 : 0x8a959f],
    [0.0, -0.246, -0.30, 0.135, 0.066, 0.10, 6.4, isWonder ? 0x646a7a : 0x76818b],
  ];
  for (const [bx, by, bz, rx, ry, rz, bSeed, hex] of rockSpecs) {
    parts.push({
      geo: makeSculptedBoulderGeometry(rx, ry, rz, bx, by, bz, bSeed + seed, 1),
      color: hex,
      bottomShade: 0.32,
      topLift: 0.10,
    });
  }

  // 4. Tiny organic exposed rootlets & mossy lower pockets hugging earthen bowl flanks
  if (!isWonder) {
    for (const rSign of [-1, 1]) {
      const root = makeSculptedLogGeometry(
        0.022,
        0.16,
        rSign * (hw * 0.44),
        -0.175,
        0.415,
        0.22,
        0,
        rSign * 0.38,
        rSign * 2.0 + seed
      );
      parts.push({ geo: root, color: 0x744628, bottomShade: 0.30, topLift: 0.08 });
    }
  }

  return mergeSculptedParts(parts);
}

function buildCrumbleSeamGeometry(w3: number): THREE.BufferGeometry {
  const parts: SculptPartSpec[] = [];
  const hw = w3 * 0.5;
  const offsets: Array<[number, number, number, number, number, number]> = [
    [-hw * 0.58, -0.19, 0.42, 0.085, 0.032, 0.048],
    [0.0, -0.20, 0.44, 0.115, 0.034, 0.052],
    [hw * 0.58, -0.19, 0.42, 0.085, 0.032, 0.048],
    [-hw * 0.52, -0.19, -0.42, 0.085, 0.032, 0.048],
    [0.0, -0.20, -0.44, 0.115, 0.034, 0.052],
    [hw * 0.52, -0.19, -0.42, 0.085, 0.032, 0.048],
    [-hw * 0.84, -0.18, 0.0, 0.055, 0.032, 0.14],
    [hw * 0.84, -0.18, 0.0, 0.055, 0.032, 0.14],
  ];
  for (let i = 0; i < offsets.length; i++) {
    const [ox, oy, oz, rx, ry, rz] = offsets[i];
    parts.push({
      geo: makeSculptedBoulderGeometry(rx, ry, rz, ox, oy, oz, i * 1.4, 0),
      color: 0xffbc58,
      bottomShade: 0.15,
      topLift: 0.12,
    });
  }
  return mergeSculptedParts(parts);
}

function _extractSubMeshes(proto: THREE.Object3D) {
  enforceSolidFrontSide(proto);
  proto.updateMatrixWorld(true);
  const subs: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; localMat: THREE.Matrix4 }> = [];
  proto.traverse((child: any) => {
    if (!child.isMesh || !child.geometry || !child.material) return;
    subs.push({
      geometry: child.geometry,
      material: child.material,
      localMat: child.matrixWorld.clone(),
    });
  });
  return subs;
}

function _syncBridgePlankInstances(b) {
  if (!b?.plankInsts || b.plankInsts.length === 0) return;
  const bricks = b.bricks;
  for (let s = 0; s < b.plankInsts.length; s++) {
    const entry = b.plankInsts[s];
    const inst = entry.mesh;
    const localMat = entry.localMat;
    let anyVisible = false;
    for (let k = 0; k < bricks.length; k++) {
      const br = bricks[k];
      const plank = br.node;
      if (!br.active || !plank.visible) {
        inst.setMatrixAt(k, _tmpBridgeZero);
        continue;
      }
      anyVisible = true;
      if (br.falling && br.debrisBody) {
        _tmpBridgeMat.compose(plank.position, plank.quaternion, plank.scale);
      } else {
        _tmpBridgeQuat.setFromEuler(plank.rotation);
        _tmpBridgeMat.compose(plank.position, _tmpBridgeQuat, plank.scale);
      }
      _tmpBridgeFinal.multiplyMatrices(_tmpBridgeMat, localMat);
      inst.setMatrixAt(k, _tmpBridgeFinal);
    }
    inst.visible = anyVisible;
    inst.instanceMatrix.needsUpdate = true;
  }
}

function extractHeroAtlasRopeSubTex(
  srcTex: THREE.Texture | null | undefined,
  srgb: boolean
): THREE.CanvasTexture | null {
  const img = srcTex?.image as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!img || typeof document === 'undefined') return null;
  const srcW = (img as HTMLImageElement).naturalWidth || img.width || 512;
  const srcH = (img as HTMLImageElement).naturalHeight || img.height || 512;
  const halfW = Math.floor(srcW * 0.5);
  const halfH = Math.floor(srcH * 0.5);
  if (halfW < 16 || halfH < 16) return null;
  const pad = 4;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const c = canvas.getContext('2d');
  if (!c) return null;
  // Crop BL Braided Hemp Rope quadrant (image y in [halfH..srcH], x in [0..halfW]) cleanly inside border
  c.drawImage(img, pad, halfH + pad, halfW - pad * 2, halfH - pad * 2, 0, 0, 256, 256);
  const out = new THREE.CanvasTexture(canvas);
  out.wrapS = THREE.RepeatWrapping;
  out.wrapT = THREE.RepeatWrapping;
  out.repeat.set(5.5, 1.0);
  out.anisotropy = 4;
  out.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  out.needsUpdate = true;
  return out;
}

function bindHeroAtlasToSubMeshes(
  subs: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; localMat: THREE.Matrix4 }>,
  atlasAlbedo: THREE.Texture | null | undefined,
  atlasNormal: THREE.Texture | null | undefined
): void {
  if (!atlasAlbedo) return;
  for (let i = 0; i < subs.length; i++) {
    const mat = subs[i].material as THREE.MeshStandardMaterial | undefined;
    if (!mat || !('map' in mat)) continue;
    mat.map = atlasAlbedo;
    if (atlasNormal) {
      mat.normalMap = atlasNormal;
      mat.normalScale?.set(0.58, 0.58);
    }
    mat.color?.setHex(0xffffff);
    mat.vertexColors = false;
    mat.roughness = 0.74;
    mat.metalness = 0.0;
    mat.needsUpdate = true;
  }
}

export function spawnBridges(ctx, bridgesRaw) {
  if (!Array.isArray(bridgesRaw) || bridgesRaw.length === 0) return;

  const heroAtlas = ctx._heroPropsAtlas;
  if (heroAtlas?.albedo && !ctx._floatTopMaps.bridgeRopeAlbedo) {
    const ropeAlb = extractHeroAtlasRopeSubTex(heroAtlas.albedo, true);
    if (ropeAlb) ctx._floatTopMaps.bridgeRopeAlbedo = ropeAlb;
  }
  if (heroAtlas?.normal && !ctx._floatTopMaps.bridgeRopeNormal) {
    const ropeNrm = extractHeroAtlasRopeSubTex(heroAtlas.normal, false);
    if (ropeNrm) ctx._floatTopMaps.bridgeRopeNormal = ropeNrm;
  }
  const hasAtlasRope = Boolean(ctx._floatTopMaps.bridgeRopeAlbedo);
  const ropeMat = new THREE.MeshStandardMaterial({
    color: hasAtlasRope ? 0xffffff : 0xe3c28d,
    map: ctx._floatTopMaps.bridgeRopeAlbedo || ctx._ropeTex,
    normalMap: ctx._floatTopMaps.bridgeRopeNormal || null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.82,
    metalness: 0.0,
  });

  const postGltf = ctx._assets?.bridge_post;
  const postIsFallback = !(postGltf && postGltf.scene);
  const postSubs = _extractSubMeshes(postIsFallback ? makeFallbackPost() : postGltf.scene);
  if (!postIsFallback) {
    bindHeroAtlasToSubMeshes(postSubs, heroAtlas?.albedo, heroAtlas?.normal);
  }

  const plankGltf = ctx._assets?.bridge_plank;
  const plankIsFallback = !(plankGltf && plankGltf.scene);
  const plankSubs = _extractSubMeshes(plankIsFallback ? makeFallbackPlank() : plankGltf.scene);
  if (!plankIsFallback) {
    bindHeroAtlasToSubMeshes(plankSubs, heroAtlas?.albedo, heroAtlas?.normal);
  }

  const collarGeo = makeBridgePostCollarGeometry();
  const collarMat = new THREE.MeshLambertMaterial({
    name: 'BridgePostCollarClay',
    color: 0xffffff,
    vertexColors: true,
  });
  applyStylizedClayShading(collarMat, {
    ...CLAY_PRESET_HAZARD,
    wrap: 0.42,
    shadowTint: 0x3b2c3e,
    shadowTintStrength: 0.22,
    rimStrength: 0.26,
    bottomBounceColor: 0x74ce52,
    bottomBounceStrength: 0.16,
    specStrength: 0.06,
  });
  trackEntityDisposable(ctx, collarGeo);
  trackEntityDisposable(ctx, collarMat);

  for (const bItem of bridgesRaw) {
    const bx = Number(bItem.x ?? 0);
    const by = Number(bItem.y ?? 172);
    const bcount = Math.max(2, Math.floor(Number(bItem.brick_count ?? 6)));

    const bridgeGroup = new THREE.Group();
    bridgeGroup.name = 'Bridge3D';
    ctx.group.add(bridgeGroup);
    const disposables: Array<{ dispose?: () => void }> = [];
    if (ctx._bridges.length === 0) {
      disposables.push(ropeMat);
      if (postIsFallback) {
        for (const s of postSubs) disposables.push(s.geometry, s.material);
      }
      if (plankIsFallback) {
        for (const s of plankSubs) disposables.push(s.geometry, s.material);
      }
    }

    const spanW3 = (bcount * BRIDGE_TILE_W) / TILE_SIZE;
    const xLeft3 = bx / TILE_SIZE;
    const xRight3 = xLeft3 + spanW3;
    const yTop3 = (GAME_H - by) / TILE_SIZE;
    const sagDepth = Math.max(0.065, Math.min(0.15, spanW3 * 0.048));

    // Batch all 4 bridge end posts into 1 InstancedMesh per sub-mesh (8 meshes -> 2 instanced calls!)
    // plus 1 batched InstancedMesh of sculpted mossy-stone collar bases anchoring posts onto scalloped corners!
    const endXs = [xLeft3 + 0.04, xRight3 - 0.04];
    const zSides = [-0.45, 0.45];
    const postPositions: Array<[number, number, number, number]> = [];
    for (let ei = 0; ei < endXs.length; ei++) {
      const endX = endXs[ei];
      for (const zSide of zSides) {
        postPositions.push([endX, yTop3 - 0.06, PILLAR_TOP_Z + zSide, ei === 0 ? 0 : Math.PI]);
      }
    }
    _tmpBridgeQuat.identity();
    _tmpBridgeScale.set(1, 1, 1);
    for (let s = 0; s < postSubs.length; s++) {
      const sub = postSubs[s];
      const postInst = new THREE.InstancedMesh(sub.geometry, sub.material, postPositions.length);
      postInst.name = `Inst_BridgePosts_${ctx._bridges.length}_${s}`;
      postInst.castShadow = true;
      postInst.receiveShadow = true;
      for (let pi = 0; pi < postPositions.length; pi++) {
        const [px, py, pz] = postPositions[pi];
        _tmpBridgePos.set(px, py, pz);
        _tmpBridgeMat.compose(_tmpBridgePos, _tmpBridgeQuat, _tmpBridgeScale);
        _tmpBridgeFinal.multiplyMatrices(_tmpBridgeMat, sub.localMat);
        postInst.setMatrixAt(pi, _tmpBridgeFinal);
      }
      postInst.instanceMatrix.needsUpdate = true;
      postInst.computeBoundingSphere();
      bridgeGroup.add(postInst);
      disposables.push(postInst);
    }

    const collarInst = new THREE.InstancedMesh(collarGeo, collarMat, postPositions.length);
    collarInst.name = `Inst_BridgePostCollars_${ctx._bridges.length}`;
    collarInst.castShadow = false;
    collarInst.receiveShadow = true;
    for (let pi = 0; pi < postPositions.length; pi++) {
      const [px, py, pz, rotY] = postPositions[pi];
      _tmpBridgePos.set(px, py, pz);
      _tmpBridgeQuat.setFromAxisAngle(_yAxis, rotY);
      _tmpBridgeMat.compose(_tmpBridgePos, _tmpBridgeQuat, _tmpBridgeScale);
      collarInst.setMatrixAt(pi, _tmpBridgeMat);
    }
    collarInst.instanceMatrix.needsUpdate = true;
    collarInst.computeBoundingSphere();
    bridgeGroup.add(collarInst);
    disposables.push(collarInst);
    _tmpBridgeQuat.identity();

    const ropeSamples = Math.max(10, bcount * 2);
    const ropeDeformers = [];
    const registerRopeDeformer = (geo, scaleWeight) => {
      const posAttr = geo.attributes.position;
      const count = posAttr.count;
      const baseY = new Float32Array(count);
      const uSpan = new Float32Array(count);
      const spanLen = Math.max(0.001, xRight3 - xLeft3 - 0.08);
      for (let vi = 0; vi < count; vi++) {
        baseY[vi] = posAttr.getY(vi);
        const vx = posAttr.getX(vi);
        uSpan[vi] = Math.max(0, Math.min(1, (vx - (xLeft3 + 0.04)) / spanLen));
      }
      ropeDeformers.push({ posAttr, baseY, uSpan, weight: scaleWeight });
    };

    for (const zSide of zSides) {
      const pts = [];
      for (let s = 0; s <= ropeSamples; s++) {
        const u = s / ropeSamples;
        const rx = xLeft3 + 0.04 + (xRight3 - xLeft3 - 0.08) * u;
        const ry = yTop3 + 0.42 - Math.sin(u * Math.PI) * (sagDepth * 1.48);
        pts.push(new THREE.Vector3(rx, ry, PILLAR_TOP_Z + zSide));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.032, 7, false);
      registerRopeDeformer(tubeGeo, 0.72);
      const ropeMesh = new THREE.Mesh(tubeGeo, ropeMat);
      ropeMesh.castShadow = true;
      ropeMesh.receiveShadow = true;
      bridgeGroup.add(ropeMesh);
      disposables.push(tubeGeo);

      const lowPts = [];
      for (let s = 0; s <= ropeSamples; s++) {
        const u = s / ropeSamples;
        const rx = xLeft3 + 0.04 + (xRight3 - xLeft3 - 0.08) * u;
        const ry = yTop3 - 0.04 - Math.sin(u * Math.PI) * sagDepth;
        lowPts.push(new THREE.Vector3(rx, ry, PILLAR_TOP_Z + zSide * 0.88));
      }
      const lowCurve = new THREE.CatmullRomCurve3(lowPts);
      const lowGeo = new THREE.TubeGeometry(lowCurve, 18, 0.018, 6, false);
      registerRopeDeformer(lowGeo, 1.0);
      const lowTube = new THREE.Mesh(lowGeo, ropeMat);
      // Under-plank suspension cable is occluded beneath solid planks -> skip redundant shadow pass
      lowTube.castShadow = false;
      bridgeGroup.add(lowTube);
      disposables.push(lowGeo);
    }

    // Batch all planks of this bridge into 1 InstancedMesh per sub-mesh (14-16 meshes -> 2 instanced calls!)
    const plankInsts: Array<{ mesh: THREE.InstancedMesh; localMat: THREE.Matrix4 }> = [];
    for (let s = 0; s < plankSubs.length; s++) {
      const sub = plankSubs[s];
      const plankInst = new THREE.InstancedMesh(sub.geometry, sub.material, bcount);
      plankInst.name = `Inst_BridgePlanks_${ctx._bridges.length}_${s}`;
      plankInst.castShadow = true;
      plankInst.receiveShadow = true;
      plankInst.frustumCulled = false;
      bridgeGroup.add(plankInst);
      plankInsts.push({ mesh: plankInst, localMat: sub.localMat });
      disposables.push(plankInst);
    }

    const bricks = [];
    const bridgeIdx = ctx._bridges.length;
    const plankHx = (BRIDGE_TILE_W * 0.5) / TILE_SIZE;
    const PLANK_MESH_THICKNESS = 0.12;
    const plankVisualHy = PLANK_MESH_THICKNESS * 0.5;
    for (let k = 0; k < bcount; k++) {
      const u = (k + 0.5) / bcount;
      const sagY = -Math.sin(u * Math.PI) * sagDepth;
      const plank = new THREE.Object3D();
      const px3 = (bx + (k + 0.5) * BRIDGE_TILE_W) / TILE_SIZE;
      const baseY3 = yTop3 + sagY;
      const slopeTilt = -Math.cos(u * Math.PI) * sagDepth * 0.85;
      plank.position.set(px3, baseY3, PILLAR_TOP_Z);
      plank.rotation.set(0, 0, slopeTilt);

      // Span collider flush from walkable bridge top (yTop3) down to visual sagged plank bottom (baseY3 - 0.12m)
      // across full Z depth [-0.80 .. +0.80] so both front-lane and recessed-pillar jumps bonk cleanly!
      const plankColliderHy = (PLANK_MESH_THICKNESS - sagY) * 0.5;
      const colliderId = `bridge_${bridgeIdx}_plank_${k}`;
      ctx.physics?.registerKinematicBox(
        colliderId,
        px3,
        yTop3 - plankColliderHy,
        0.0,
        plankHx,
        plankColliderHy,
        0.80,
        LAYER_PLATFORM_SOLID
      );

      bricks.push({
        colliderId,
        plankHx,
        plankHy: plankVisualHy,
        plankColliderHy,
        debrisBody: null,
        splashedInWater: false,
        yOffset: 0,
        fallVy: 0,
        falling: false,
        active: true,
        fallDelay: -1,
        baseX3: px3,
        baseY3,
        baseTilt: slopeTilt,
        dipY: 0,
        dipVel: 0,
        rotX: 0,
        rotZ: slopeTilt,
        node: plank,
      });
    }

    const bridgeRec = {
      x: bx,
      baseY: by,
      brickCount: bcount,
      bricks,
      plankInsts,
      disposables,
      ropeDeformers,
      lastRiderBrick: -1,
      prevDipBuf: new Float32Array(bcount),
      _planksDirty: false,
      _ropesDirty: false,
      _settled: true,
      root: bridgeGroup,
    };
    _syncBridgePlankInstances(bridgeRec);
    ctx._bridges.push(bridgeRec);
  }
}

export function impulseBridge(ctx, bridgeIdx, brickIdx, strength = 1.0, emitWood = true) {
  const b = ctx._bridges[bridgeIdx];
  if (!b) return;
  b._settled = false;
  const bricks = b.bricks;
  for (let offset = -2; offset <= 2; offset++) {
    const k = brickIdx + offset;
    if (k < 0 || k >= bricks.length) continue;
    const br = bricks[k];
    if (!br.active || br.falling) continue;
    const falloff = offset === 0 ? 1.0 : Math.abs(offset) === 1 ? 0.52 : 0.22;
    br.dipVel -= 1.35 * strength * falloff;
  }
  const center = bricks[brickIdx];
  if (emitWood && center && center.active && !center.falling) {
    ctx.particles?.emitWoodDust(center.baseX3, center.baseY3 + center.dipY, PILLAR_TOP_Z, 4);
  }
}

function _detachBridgePlankToDebris(ctx, br, k, extraDownVy = 0) {
  br.falling = true;
  br.fallVy = BRIDGE_FALL_INITIAL_VY + extraDownVy;
  br.splashedInWater = false;
  br.debrisLife = 0;
  ctx.physics?.setColliderEnabled(br.colliderId, false);
  if (ctx.physics) {
    br.debrisBody?.dispose?.();
    br.debrisBody = ctx.physics.spawnDynamicDebris(
      br.baseX3,
      br.baseY3 + br.dipY - br.plankHy,
      PILLAR_TOP_Z,
      br.plankHx * 0.92,
      br.plankHy,
      0.42,
      {
        vx: (k % 2 === 0 ? 1 : -1) * 0.35,
        vy: -0.6 - extraDownVy / TILE_SIZE,
        vz: (k % 2 === 0 ? 0.22 : -0.18),
        angVelX: 3.4,
        angVelY: (k % 2 === 0 ? 1.2 : -1.2),
        angVelZ: (k % 2 === 0 ? 2.4 : -2.4),
        mass: 1.2,
        restitution: 0.28,
      }
    );
  }
}

export function syncBridgePassThrough(ctx, _playerFeetY, _playerVy) {
  // Intact bridge planks are permanently solid (registered enabled + playerSolid = true);
  // detach, shatter, and reset toggle their PhysicsWorld colliders directly — zero per-tick Map.get() churn.
  if (!ctx?.physics) return;
}

export function syncFloatPassThrough(ctx, _playerFeetY, _playerVy) {
  // Intact floating platforms are permanently solid (registered enabled + playerSolid = true);
  // crumble fall, respawn, and reset toggle their PhysicsWorld colliders directly — zero per-tick Map.get() churn.
  if (!ctx?.physics) return;
}

/**
 * Ground-pound smash: instantly breaks the touched bridge plank and shakes its neighbors!
 */
export function shatterBridgeAt(ctx, bridgeIdx, wxCenter) {
  const b = ctx._bridges[bridgeIdx];
  if (!b) return false;
  const idx = Math.floor((wxCenter - b.x) / BRIDGE_TILE_W);
  if (idx < 0 || idx >= b.bricks.length) return false;
  let brokeAny = false;
  for (let offset = -1; offset <= 1; offset++) {
    const k = idx + offset;
    if (k < 0 || k >= b.bricks.length) continue;
    const br = b.bricks[k];
    if (!br.active || br.falling) continue;
    if (offset === 0) {
      _detachBridgePlankToDebris(ctx, br, k, 70);
      ctx.particles?.emitWoodDust(br.baseX3, br.baseY3 + br.dipY, PILLAR_TOP_Z, 9);
      ctx.audio?.playBridgeCrumble(ctx._audioPan(br.baseX3));
      brokeAny = true;
    } else if (br.fallDelay < 0) {
      br.fallDelay = BRIDGE_FALL_DELAY * 0.45;
      br.dipVel -= 1.8;
    }
  }
  if (brokeAny) {
    b._settled = false;
    b._planksDirty = true;
    _syncBridgePlankInstances(b);
  }
  return brokeAny;
}

export function resetBridgesInPlace(ctx) {
  for (const b of ctx._bridges) {
    b.lastRiderBrick = -1;
    b._ropesDirty = false;
    for (const br of b.bricks) {
      br.debrisBody?.dispose?.();
      br.debrisBody = null;
      br.splashedInWater = false;
      br.debrisLife = 0;
      br.node.scale.set(1, 1, 1);
      ctx.physics?.setColliderEnabled(br.colliderId, true);
      ctx.physics?.setKinematicPlayerSolid?.(br.colliderId, true);
      br.yOffset = 0;
      br.fallVy = 0;
      br.falling = false;
      br.active = true;
      br.fallDelay = -1;
      br.dipY = 0;
      br.dipVel = 0;
      br.rotX = 0;
      br.rotZ = br.baseTilt;
      br.node.visible = true;
      br.node.position.set(br.baseX3, br.baseY3, PILLAR_TOP_Z);
      br.node.rotation.set(0, 0, br.baseTilt);
    }
    b._planksDirty = false;
    b._settled = true;
    _syncBridgePlankInstances(b);
    if (b.ropeDeformers) {
      for (const def of b.ropeDeformers) {
        for (let vi = 0; vi < def.posAttr.count; vi++) {
          def.posAttr.setY(vi, def.baseY[vi]);
        }
        def.posAttr.needsUpdate = true;
      }
    }
  }
}

export function updateBridges(ctx, dt, player) {
  const landedIdx = player ? player.landedBridgeIdx : -1;
  const pcx = player ? player.getCenterX() : 0;
  const pSpeed = player ? Math.abs(player.vx || 0) : 0;
  const pDir = player ? Math.sign(player.vx || 0) : 0;

  const SPRING_K = 148.0;
  const COUPLE_K = 68.0;
  const DAMP = 7.8;
  const RIDER_LOAD_Y = -0.115;

  for (let bi = 0; bi < ctx._bridges.length; bi++) {
    const b = ctx._bridges[bi];
    // Fast-path skip when no rider is on this bridge and all planks/ropes are completely at rest!
    if (landedIdx !== bi && b._settled && !b._planksDirty && !b._ropesDirty) {
      b.lastRiderBrick = -1;
      continue;
    }
    const bricks = b.bricks;
    const n = bricks.length;
    let riderBrick = -1;

    if (landedIdx === bi) {
      const idx = Math.floor((pcx - b.x) / BRIDGE_TILE_W);
      if (idx >= 0 && idx < n) {
        riderBrick = idx;
        const touched = bricks[idx];
        if (touched.active && !touched.falling) {
          if (b.lastRiderBrick !== idx) {
            const landedHard = player && !player.wasOnGround;
            const runBoost = 0.85 + Math.min(0.65, pSpeed / 220);
            impulseBridge(ctx, bi, idx, landedHard ? 1.55 : runBoost, true);
            // Send a playful forward wave crest 1-2 planks ahead of Mango's stride!
            if (pDir !== 0 && pSpeed > 45) {
              const aheadIdx = idx + pDir;
              if (aheadIdx >= 0 && aheadIdx < n && bricks[aheadIdx].active && !bricks[aheadIdx].falling) {
                bricks[aheadIdx].dipVel += 0.55 * Math.min(1.2, pSpeed / 180);
              }
            }
          }
          if (touched.fallDelay < 0) {
            touched.fallDelay = 0;
            ctx.audio?.playBridgeCreak(ctx._audioPan(touched.baseX3));
          }
        }
      }
    }
    b.lastRiderBrick = riderBrick;

    for (let k = 0; k < n; k++) {
      b.prevDipBuf[k] = bricks[k].active && !bricks[k].falling ? bricks[k].dipY : 0;
    }

    let maxAbsDip = 0;
    let anyPlankMoving = false;
    for (let k = 0; k < n; k++) {
      const br = bricks[k];
      if (!br.active) continue;
      const plank = br.node;

      if (!br.falling) {
        const curDip = b.prevDipBuf[k];
        const leftDip = k > 0 ? b.prevDipBuf[k - 1] : 0;
        const rightDip = k + 1 < n ? b.prevDipBuf[k + 1] : 0;
        const distToRider = riderBrick >= 0 ? Math.abs(k - riderBrick) : 99;
        const weightTarget =
          distToRider === 0
            ? RIDER_LOAD_Y
            : distToRider === 1
              ? RIDER_LOAD_Y * 0.52
              : distToRider === 2
                ? RIDER_LOAD_Y * 0.20
                : 0;

        const accel =
          SPRING_K * (weightTarget - curDip) +
          COUPLE_K * ((leftDip + rightDip) * 0.5 - curDip) -
          DAMP * br.dipVel;
        br.dipVel += accel * dt;
        br.dipY = Math.max(-0.24, Math.min(0.16, curDip + br.dipVel * dt));
        if (Math.abs(br.dipY) < 0.0004 && Math.abs(br.dipVel) < 0.002 && weightTarget === 0) {
          br.dipY = 0;
          br.dipVel = 0;
        }
        if (Math.abs(br.dipY) > maxAbsDip) maxAbsDip = Math.abs(br.dipY);
        if (Math.abs(br.dipY) > 0.0001 || Math.abs(br.dipVel) > 0.001 || br.fallDelay >= 0) {
          anyPlankMoving = true;
        }

        const wavePitch = (rightDip - leftDip) * 0.72;
        const waveRollX = br.dipVel * 0.045;
        let rattleX = 0;
        let rattleY = 0;
        let rattleZ = 0;
        let rattlePitchX = 0;

        if (br.fallDelay >= 0) {
          br.fallDelay += dt;
          const prog = Math.min(1, br.fallDelay / BRIDGE_FALL_DELAY);
          const amp = 0.45 + 0.95 * prog;
          rattleX = Math.sin(ctx._time * 82 + k * 2.1) * 0.014 * amp;
          rattleY = Math.sin(ctx._time * 68 + k) * 0.026 * amp;
          rattleZ = Math.sin(ctx._time * 74 + k * 1.3) * 0.115 * amp;
          rattlePitchX = Math.cos(ctx._time * 64 + k) * 0.08 * amp;
          if (br.fallDelay >= BRIDGE_FALL_DELAY) {
            _detachBridgePlankToDebris(ctx, br, k, 0);
            ctx.particles?.emitWoodDust(br.baseX3, br.baseY3 + br.dipY, PILLAR_TOP_Z, 6);
            ctx.audio?.playBridgeCrumble(ctx._audioPan(br.baseX3));
          }
        }

        plank.position.set(br.baseX3 + rattleX, br.baseY3 + br.dipY + rattleY, PILLAR_TOP_Z);
        plank.rotation.set(waveRollX + rattlePitchX, 0, br.baseTilt + wavePitch + rattleZ);
      } else if (br.debrisBody) {
        anyPlankMoving = true;
        br.debrisLife = (br.debrisLife ?? 0) + dt;
        br.debrisBody.readTransform(_tmpPos3, _tmpQuat);
        plank.position.copy(_tmpPos3);
        plank.quaternion.copy(_tmpQuat);
        if (!br.splashedInWater && br.debrisBody.isInWater()) {
          br.splashedInWater = true;
          ctx.particles?.emitSplash(_tmpPos3.x, _tmpPos3.y, PILLAR_TOP_Z, 6);
          ctx.particles?.emitWaterRipple(_tmpPos3.x, _tmpPos3.y, PILLAR_TOP_Z, 1, 0.48);
        }
        // Smoothly shrink & dispose tumbling planks after 1.2s so debris never piles into spiders/Whimsy Buds!
        if (br.debrisLife > 0.85) {
          const fadeT = Math.max(0.001, 1 - (br.debrisLife - 0.85) / 0.35);
          plank.scale.setScalar(fadeT);
        }
        if (br.debrisLife >= 1.2 || _tmpPos3.y < -2.0) {
          br.active = false;
          plank.visible = false;
          plank.scale.set(1, 1, 1);
          br.debrisBody.dispose();
          br.debrisBody = null;
        }
      } else {
        anyPlankMoving = true;
        br.fallVy += BRIDGE_FALL_GRAVITY * dt;
        br.yOffset += br.fallVy * dt;
        br.rotX += dt * 3.8;
        br.rotZ += dt * (k % 2 === 0 ? 2.6 : -2.6);
        plank.position.y = br.baseY3 + br.dipY - br.yOffset / TILE_SIZE;
        plank.rotation.set(br.rotX, 0, br.rotZ);
        if (b.baseY + br.yOffset > GAME_H + 64) {
          br.active = false;
          plank.visible = false;
        }
      }
    }

    if (anyPlankMoving || b._planksDirty) {
      b._planksDirty = anyPlankMoving;
      _syncBridgePlankInstances(b);
    }

    if (b.ropeDeformers && (maxAbsDip > 0.0005 || b._ropesDirty)) {
      b._ropesDirty = maxAbsDip > 0.0005;
      for (let r = 0; r < b.ropeDeformers.length; r++) {
        const def = b.ropeDeformers[r];
        const { posAttr, baseY, uSpan, weight } = def;
        for (let vi = 0; vi < posAttr.count; vi++) {
          const u = uSpan[vi];
          const fIdx = u * (n - 1);
          const i0 = Math.max(0, Math.min(n - 1, Math.floor(fIdx)));
          const i1 = Math.min(n - 1, i0 + 1);
          const frac = fIdx - i0;
          const d0 = bricks[i0].active && !bricks[i0].falling ? bricks[i0].dipY : 0;
          const d1 = bricks[i1].active && !bricks[i1].falling ? bricks[i1].dipY : 0;
          const pinMask = Math.sin(u * Math.PI);
          const dip = (d0 + (d1 - d0) * frac) * pinMask * weight;
          posAttr.setY(vi, baseY[vi] + dip);
        }
        posAttr.needsUpdate = true;
      }
    }

    b._settled = riderBrick < 0 && !anyPlankMoving && !b._planksDirty && !b._ropesDirty && maxAbsDip <= 0.0005;
  }
}

export function spawnFloatPlatforms(ctx, fpsRaw) {
  const sandMat = new THREE.MeshStandardMaterial({
    color: 0xd9a872,
    roughness: 0.76,
    metalness: 0.0,
    ...(ctx._floatTopMaps.map ? { map: ctx._floatTopMaps.map } : {}),
    ...(ctx._floatTopMaps.normalMap
      ? { normalMap: ctx._floatTopMaps.normalMap, normalScale: new THREE.Vector2(0.85, 0.85) }
      : {}),
    ...(ctx._floatTopMaps.roughnessMap ? { roughnessMap: ctx._floatTopMaps.roughnessMap } : {}),
    ...(ctx._floatTopMaps.aoMap ? { aoMap: ctx._floatTopMaps.aoMap } : {}),
  });

  const skirtClayMat = new THREE.MeshLambertMaterial({
    name: 'FloatIslandSkirtClay',
    color: 0xffffff,
    vertexColors: true,
  });
  applyStylizedClayShading(skirtClayMat, {
    ...CLAY_PRESET_HAZARD,
    wrap: 0.42,
    shadowTint: 0x3b2a3e,
    shadowTintStrength: 0.22,
    rimStrength: 0.26,
    bottomBounceColor: 0x74ce52,
    bottomBounceStrength: 0.16,
    specStrength: 0.08,
  });
  let usedSandMat = false;
  let usedSkirtMat = false;

  for (let fpLoopIdx = 0; fpLoopIdx < fpsRaw.length; fpLoopIdx++) {
    const fpItem = fpsRaw[fpLoopIdx];
    const mode = String(fpItem.mode || 'STATIC').toUpperCase();
    const tileCount = Math.max(2, Math.floor(Number(fpItem.tile_count ?? 3)));
    const wPx = tileCount * FLOAT_PLATFORM_PIECE_W;
    const hPx = FLOAT_PLATFORM_H;
    let xPx = Number(fpItem.x ?? 0);
    let yPx = Number(fpItem.y ?? 180);
    const railIndex = Math.floor(Number(fpItem.rail_index ?? 0));
    const tOffset = Number(fpItem.t_offset ?? 0);
    const speed = Number(fpItem.speed ?? 0);

    if (mode === 'RAIL' && railIndex >= 0 && railIndex < ctx._rails.length) {
      const cpos = railWorldPos(ctx._rails[railIndex], tOffset);
      xPx = cpos.x - wPx * 0.5;
      yPx = cpos.y - hPx * 0.5;
    }

    const fpGroup = new THREE.Group();
    fpGroup.name = `FloatPlatform_${mode}`;
    const w3 = wPx / TILE_SIZE;
    const h3 = hPx / TILE_SIZE;

    const fpDisposables: Array<{ dispose?: () => void }> = [];
    const { node: slab, isFallback } = ctx._instantiateAsset('float_platform', () => {
      usedSandMat = true;
      return makeFallbackFloatPlatform(w3, h3, sandMat);
    });
    if (mode === 'WONDER_WAVE') {
      cloneMaterialsUnique(slab);
    }
    if (!isFallback) {
      slab.scale.set(w3, 1.0, 1.0);
      // Cast directional shadow ONLY from the primary slab mesh (flush rune/trim inlays share the exact silhouette -> -2 shadow calls!)
      let primaryShadowMesh: THREE.Mesh | null = null;
      let maxVerts = -1;
      slab.traverse((obj: any) => {
        if (!obj.isMesh) return;
        obj.castShadow = false;
        const vCount = obj.geometry?.attributes?.position?.count ?? 0;
        if (vCount > maxVerts) {
          maxVerts = vCount;
          primaryShadowMesh = obj;
        }
        if (obj.material) {
          const isArray = Array.isArray(obj.material);
          const mats = isArray ? obj.material : [obj.material];
          const updatedMats = mats.map((origMat: any) => {
            if (!origMat) return origMat;
            const mname = String(origMat.name || '').toLowerCase();
            if (
              mname.includes('stone') ||
              mname.includes('sand') ||
              mname.includes('paver') ||
              mname.includes('top')
            ) {
              // WONDER_WAVE already cloned all slab materials uniquely above; avoid double-cloning!
              const targetMat = mode === 'WONDER_WAVE' ? origMat : origMat.clone();
              const atlasAlb = ctx._heroPropsAtlas?.albedo;
              const atlasNrm = ctx._heroPropsAtlas?.normal;
              if (atlasAlb) {
                targetMat.map = atlasAlb;
                targetMat.normalMap = atlasNrm || null;
                targetMat.normalScale?.set(0.62, 0.62);
                targetMat.roughnessMap = null;
                targetMat.aoMap = null;
                targetMat.roughness = 0.68;
                targetMat.metalness = 0.0;
                targetMat.color.setHex(0xffffff);
                targetMat.vertexColors = false;
                targetMat.needsUpdate = true;
              } else {
                targetMat.color.multiply(new THREE.Color(0xf2d9bc));
              }
              if (mode !== 'WONDER_WAVE') fpDisposables.push(targetMat);
              return targetMat;
            }
            return origMat;
          });
          obj.material = isArray ? updatedMats : updatedMats[0];
        }
      });
      if (primaryShadowMesh) (primaryShadowMesh as THREE.Mesh).castShadow = true;
    }
    const wonderMats: Array<{
      mat: THREE.MeshStandardMaterial;
      isRune: boolean;
      isGoldTrim: boolean;
      baseEmissive: THREE.Color;
      baseIntensity: number;
      effBaseIntensity: number;
    }> = [];
    let hasDedicatedRune = false;
    if (mode === 'WONDER_WAVE') {
      slab.traverse((obj: any) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || !m.emissive) continue;
          const mname = String(m.name || '').toLowerCase();
          const oname = String(obj.name || '').toLowerCase();
          const emissiveLum = (m.emissive.r + m.emissive.g + m.emissive.b) * (Number(m.emissiveIntensity) || 0);
          const isRune =
            mname.includes('rune') ||
            mname.includes('crystal') ||
            mname.includes('gem') ||
            mname.includes('inlay') ||
            mname.includes('glow') ||
            oname.includes('rune') ||
            oname.includes('crystal') ||
            emissiveLum > 0.05;
          const isGoldTrim = !isRune && (mname.includes('gold') || mname.includes('trim') || mname.includes('bevel'));
          if (isRune) {
            hasDedicatedRune = true;
            if (m.color) m.color.setHex(0x4ff6ff);
            m.roughness = Math.min(0.10, Number.isFinite(m.roughness) ? m.roughness : 0.10);
            if ('clearcoat' in m) {
              m.clearcoat = 1.0;
              m.clearcoatRoughness = 0.05;
            }
          }
          const rawIntensity = Number.isFinite(m.emissiveIntensity) ? m.emissiveIntensity : 0;
          wonderMats.push({
            mat: m,
            isRune,
            isGoldTrim,
            baseEmissive: m.emissive.clone(),
            baseIntensity: rawIntensity,
            effBaseIntensity: emissiveLum > 0.01 ? rawIntensity : 0,
          });
        }
      });
    }
    fpGroup.add(slab);

    // Sculpted organic under-skirt matching exact w3 scale & solid collider AABB 1:1:
    // - RAIL: minecart timber plank bolsters + steel/brass bogie trolley wheels & rear rail yoke
    // - STATIC / CRUMBLE / WONDER_WAVE: mossy earthen-and-rock floating island bowl under turf rim
    const skirtGeo =
      mode === 'RAIL'
        ? buildFloatRailBogieGeometry(w3)
        : buildFloatIslandSkirtGeometry(w3, mode, fpLoopIdx * 1.37);
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtClayMat);
    skirtMesh.name = mode === 'RAIL' ? 'FloatRailBogie' : 'FloatIslandSkirt';
    skirtMesh.castShadow = false;
    skirtMesh.receiveShadow = true;
    fpGroup.add(skirtMesh);
    fpDisposables.push(skirtGeo);
    if (!usedSkirtMat) {
      usedSkirtMat = true;
      trackEntityDisposable(ctx, skirtClayMat);
    }

    let crumbleTrimMatInst: THREE.MeshLambertMaterial | null = null;
    if (mode === 'CRUMBLE') {
      const trimGeo = buildCrumbleSeamGeometry(w3);
      crumbleTrimMatInst = new THREE.MeshLambertMaterial({
        name: 'FloatCrumbleSeamClay',
        color: 0xffffff,
        vertexColors: true,
        emissive: new THREE.Color(0xff9c38),
        emissiveIntensity: 0.0,
      });
      applyStylizedClayShading(crumbleTrimMatInst, {
        ...CLAY_PRESET_HAZARD,
        wrap: 0.44,
        specStrength: 0.18,
      });
      const trim = new THREE.Mesh(trimGeo, crumbleTrimMatInst);
      trim.name = 'FloatCrumbleSeams';
      trim.castShadow = false;
      trim.receiveShadow = true;
      fpGroup.add(trim);
      fpDisposables.push(trimGeo, crumbleTrimMatInst);
    }

    const initPos3 = to3D(xPx + wPx * 0.5, yPx, FLOAT_Z);
    fpGroup.position.copy(initPos3);
    ctx.group.add(fpGroup);

    const fpIdx = ctx._floatPlatforms.length;
    const colliderId = `fp_${fpIdx}`;
    const fpColliderHy = Math.max(h3 * 0.5, 0.18);
    ctx.physics?.registerKinematicBox(
      colliderId,
      initPos3.x,
      initPos3.y - fpColliderHy,
      0.0,
      w3 * 0.5,
      fpColliderHy,
      0.80,
      LAYER_PLATFORM_SOLID
    );

    ctx._floatPlatforms.push({
      colliderId,
      colliderHy: fpColliderHy,
      debrisBody: null,
      splashedInWater: false,
      mode,
      initX: xPx,
      initY: yPx,
      initT: tOffset,
      x: xPx,
      y: yPx,
      prevX: xPx,
      prevY: yPx,
      w: wPx,
      h: hPx,
      active: true,
      standTimer: 0,
      standLimit: mode === 'CRUMBLE' ? CRUMBLE_STAND_LIMIT : 0,
      falling: false,
      fallVy: 0,
      respawnDelay: 0,
      respawnFade: 0,
      crumbleTrimMat: crumbleTrimMatInst,
      crumbleDustTimer: 0,
      disposables: fpDisposables,
      railIndex,
      t: tOffset,
      speed,
      direction: 1,
      wavePhase: tOffset,
      waveAmp: 5,
      wonderGlow: 0,
      hasDedicatedRune,
      wonderSparkleTimer: 0.08 + (fpIdx % 3) * 0.06,
      prevWaveSin: Math.sin(tOffset),
      wonderMats,
      debrisLife: 0,
      prevPos3: initPos3.clone(),
      currPos3: initPos3.clone(),
      node: fpGroup,
    });
  }
  if (!usedSandMat) sandMat.dispose();
  if (!usedSkirtMat) skirtClayMat.dispose();
}

export function resetFloatPlatformsInPlace(ctx) {
  for (const fp of ctx._floatPlatforms) {
    fp.debrisBody?.dispose?.();
    fp.debrisBody = null;
    fp.splashedInWater = false;
    fp.debrisLife = 0;
    fp.node.scale.set(1, 1, 1);
    fp.x = fp.initX;
    fp.y = fp.initY;
    fp.prevX = fp.initX;
    fp.prevY = fp.initY;
    fp.t = fp.initT;
    fp.direction = 1;
    fp.wavePhase = fp.initT;
    fp.waveAmp = 5;
    if (fp.wonderGlow > 0 && fp.wonderMats) {
      for (let mi = 0; mi < fp.wonderMats.length; mi++) {
        const entry = fp.wonderMats[mi];
        entry.mat.emissive.copy(entry.baseEmissive);
        entry.mat.emissiveIntensity = entry.baseIntensity;
      }
    }
    fp.wonderGlow = 0;
    fp.active = true;
    fp.standTimer = 0;
    fp.falling = false;
    fp.fallVy = 0;
    fp.respawnDelay = 0;
    fp.respawnFade = 0;
    fp.crumbleDustTimer = 0;
    if (fp.crumbleTrimMat) fp.crumbleTrimMat.emissiveIntensity = 0;
    fp.node.visible = true;
    const pos3 = to3D(fp.x + fp.w * 0.5, fp.y, FLOAT_Z);
    fp.node.position.copy(pos3);
    fp.node.rotation.set(0, 0, 0);
    const fpHy = fp.colliderHy ?? (fp.h / TILE_SIZE) * 0.5;
    ctx.physics?.setKinematicBoxPos(fp.colliderId, pos3.x, pos3.y - fpHy, 0.0);
    ctx.physics?.setColliderEnabled(fp.colliderId, true);
    ctx.physics?.setKinematicPlayerSolid?.(fp.colliderId, true);
  }
}

export function updateFloatPlatforms(ctx, dt, player) {
  const landedIdx = player ? player.landedFpIdx : -1;
  const hasCamFocus = typeof ctx._camFocusX === 'number' && Number.isFinite(ctx._camFocusX);
  const camXPx = hasCamFocus ? ctx._camFocusX * TILE_SIZE : NaN;
  const playerXPx = typeof player?.getCenterX === 'function' ? player.getCenterX() : NaN;
  for (let i = 0; i < ctx._floatPlatforms.length; i++) {
    const fp = ctx._floatPlatforms[i];
    if (!fp.active) {
      // Gentle Nintendo-grade crumble respawn with shimmer fade-in so fallen stones cleanly regenerate!
      if (fp.mode === 'CRUMBLE' && fp.respawnDelay > 0) {
        fp.respawnDelay = Math.max(0, fp.respawnDelay - dt);
        if (fp.respawnDelay === 0) {
          fp.active = true;
          fp.falling = false;
          fp.fallVy = 0;
          fp.standTimer = 0;
          fp.crumbleDustTimer = 0;
          fp.x = fp.initX;
          fp.y = fp.initY;
          fp.prevX = fp.initX;
          fp.prevY = fp.initY;
          fp.respawnFade = 0.001;
          fp.node.visible = true;
          fp.node.rotation.set(0, 0, 0);
          fp.node.scale.setScalar(0.2);
          const pos3 = to3DInto(fp.x + fp.w * 0.5, fp.y, FLOAT_Z, _tmpPos3);
          fp.node.position.copy(pos3);
          fp.prevPos3?.copy(pos3);
          fp.currPos3?.copy(pos3);
          const fpHy = fp.colliderHy ?? (fp.h / TILE_SIZE) * 0.5;
          ctx.physics?.setKinematicBoxPos(fp.colliderId, pos3.x, pos3.y - fpHy, 0.0);
          ctx.physics?.setColliderEnabled(fp.colliderId, true);
          ctx.physics?.setKinematicPlayerSolid?.(fp.colliderId, true);
          if (isNearVisual(ctx, pos3.x, 12.0)) {
            ctx.particles?.emitSparkle?.(pos3.x, pos3.y, FLOAT_Z, 8, 0xffe48a);
            ctx.particles?.emitGlint?.(pos3.x, pos3.y + 0.08, FLOAT_Z + 0.06, 0xfff2b0, 0.28);
          }
        }
      }
      continue;
    }

    fp.prevX = fp.x;
    fp.prevY = fp.y;
    if (fp.prevPos3 && fp.currPos3) fp.prevPos3.copy(fp.currPos3);
    let shakeX = 0;
    let shakeY = 0;
    let shakeRotZ = 0;

    if (fp.mode === 'CRUMBLE') {
      // Smooth elastic shimmer pop-in when regenerating
      if (fp.respawnFade > 0) {
        fp.respawnFade = Math.min(1, fp.respawnFade + dt * 2.8);
        const p = fp.respawnFade;
        const sc = p < 0.72
          ? 0.2 + 0.88 * Math.sin((p / 0.72) * Math.PI * 0.5)
          : 1.0 + Math.cos(((p - 0.72) / 0.28) * Math.PI * 1.5) * 0.08 * (1 - p);
        fp.node.scale.setScalar(sc);
        if (fp.crumbleTrimMat) fp.crumbleTrimMat.emissiveIntensity = (1 - p) * 0.95;
        if (p >= 1) {
          fp.respawnFade = 0;
          fp.node.scale.set(1, 1, 1);
          if (fp.crumbleTrimMat) fp.crumbleTrimMat.emissiveIntensity = 0;
        }
      }
      if (!fp.falling) {
        if (landedIdx === i) {
          const fpx3 = (fp.x + fp.w * 0.5) / TILE_SIZE;
          if (fp.standTimer === 0) ctx.audio?.playBridgeCreak(ctx._audioPan(fpx3));
          fp.standTimer += dt;
          const prog = Math.max(0, Math.min(1, fp.standTimer / CRUMBLE_STAND_LIMIT));
          // Clear 2-stage anticipation: warm warning tremble -> urgent high-freq rattle + amber pulse + dust crumbles
          const amp = prog < 0.55 ? 0.35 + prog * 0.7 : 0.74 + (prog - 0.55) * 1.65;
          const freq = prog < 0.55 ? 46 : 74;
          shakeX = Math.sin(ctx._time * freq) * 0.032 * amp;
          shakeY = Math.cos(ctx._time * (freq * 0.83)) * 0.018 * amp - prog * 0.035;
          shakeRotZ = Math.sin(ctx._time * (freq * 0.7)) * 0.048 * prog * prog;
          if (fp.crumbleTrimMat) {
            fp.crumbleTrimMat.emissiveIntensity = (0.28 + 0.72 * prog) * (0.65 + 0.35 * Math.sin(ctx._time * 28));
          }
          fp.crumbleDustTimer = (fp.crumbleDustTimer ?? 0.08) - dt;
          if (fp.crumbleDustTimer <= 0) {
            fp.crumbleDustTimer = prog > 0.55 ? 0.08 : 0.16;
            ctx.particles?.emitWoodDust?.(
              fpx3 + (ctx._rand() - 0.5) * 0.7,
              (GAME_H - (fp.y + fp.h)) / TILE_SIZE,
              FLOAT_Z,
              2
            );
          }
          if (fp.standTimer >= fp.standLimit) {
            fp.falling = true;
            fp.fallVy = CRUMBLE_FALL_INITIAL_VY;
            fp.splashedInWater = false;
            fp.respawnFade = 0;
            if (fp.crumbleTrimMat) fp.crumbleTrimMat.emissiveIntensity = 0;
            ctx.physics?.setColliderEnabled(fp.colliderId, false);
            if (ctx.physics) {
              const fy3 = (GAME_H - fp.y) / TILE_SIZE;
              const hw3 = (fp.w / TILE_SIZE) * 0.5;
              const hh3 = (fp.h / TILE_SIZE) * 0.5;
              fp.debrisBody?.dispose?.();
              fp.debrisBody = ctx.physics.spawnDynamicDebris(fpx3, fy3 - hh3, FLOAT_Z, hw3 * 0.9, hh3, 0.48, {
                vx: 0.15,
                vy: -0.7,
                vz: 0.12,
                angVelX: 1.4,
                angVelZ: -1.8,
                mass: 3.0,
                restitution: 0.22,
              });
            }
            ctx.audio?.playFloatCrumble(ctx._audioPan(fpx3));
            ctx.particles?.emitWoodDust(fpx3, (GAME_H - fp.y) / TILE_SIZE, FLOAT_Z, 6);
          }
        } else {
          fp.standTimer = Math.max(0, fp.standTimer - dt * 2.4);
          if (fp.crumbleTrimMat && fp.respawnFade === 0) {
            fp.crumbleTrimMat.emissiveIntensity = fp.standTimer > 0 ? 0.2 * (fp.standTimer / CRUMBLE_STAND_LIMIT) : 0;
          }
        }
      } else if (fp.debrisBody) {
        fp.debrisLife = (fp.debrisLife ?? 0) + dt;
        fp.debrisBody.readTransform(_tmpPos3, _tmpQuat);
        fp.node.position.set(_tmpPos3.x, _tmpPos3.y + (fp.h / TILE_SIZE) * 0.5, _tmpPos3.z);
        fp.node.quaternion.copy(_tmpQuat);
        if (!fp.splashedInWater && fp.debrisBody.isInWater()) {
          fp.splashedInWater = true;
          ctx.particles?.emitSplash(_tmpPos3.x, _tmpPos3.y, FLOAT_Z, 8);
          ctx.particles?.emitWaterRipple(_tmpPos3.x, _tmpPos3.y, FLOAT_Z, 2, 0.62);
        }
        if (fp.debrisLife > 0.85) {
          const fadeT = Math.max(0.001, 1 - (fp.debrisLife - 0.85) / 0.35);
          fp.node.scale.setScalar(fadeT);
        }
        if (fp.debrisLife >= 1.2 || _tmpPos3.y < -2.0) {
          fp.active = false;
          fp.respawnDelay = 3.8;
          fp.node.visible = false;
          fp.node.scale.set(1, 1, 1);
          fp.debrisBody.dispose();
          fp.debrisBody = null;
        }
        continue;
      } else {
        fp.fallVy += CRUMBLE_FALL_GRAVITY * dt;
        fp.y += fp.fallVy * dt;
        if (fp.y > GAME_H + 64) {
          fp.active = false;
          fp.respawnDelay = 3.8;
          fp.node.visible = false;
          continue;
        }
      }
    } else if (fp.mode === 'RAIL') {
      const rail = ctx._rails[fp.railIndex];
      if (rail) {
        if (rail.closed) {
          fp.t = posMod(fp.t + fp.speed * dt, rail.count);
        } else {
          fp.t += fp.speed * fp.direction * dt;
          if (fp.t >= rail.count - 1) {
            fp.t = rail.count - 1;
            fp.direction = -1;
          } else if (fp.t <= 0) {
            fp.t = 0;
            fp.direction = 1;
          }
        }
        const tSafe = !rail.closed && fp.t >= rail.count - 1 ? rail.count - 1 - 0.0001 : fp.t;
        const cpos = railWorldPos(rail, tSafe);
        fp.x = cpos.x - fp.w * 0.5;
        fp.y = cpos.y - fp.h * 0.5;
      }
    } else if (fp.mode === 'WONDER_WAVE') {
      // Gentle hover normally; surges into a musical rhythmic vertical sine-wave ride during Whimsy Mode,
      // strictly clamped above FLOOR_Y so platform slabs NEVER kiss waterfall grass lips!
      const activeWonder = Boolean(ctx._wonderActive);
      const targetAmp = activeWonder ? 26 : 5;
      const targetFreq = activeWonder ? Math.max(2.0, fp.speed || 2.2) : 1.1;
      fp.waveAmp = (fp.waveAmp ?? 5) + (targetAmp - (fp.waveAmp ?? 5)) * Math.min(1, dt * 3.5);
      fp.wavePhase = (fp.wavePhase ?? fp.initT) + targetFreq * dt;

      // Skip offscreen kinematic oscillation when Wonder Mode is off & platform is outside cull range from both camera & player
      // (syncs cleanly immediately when approaching or when Wonder Mode activates!).
      const offscreenSkipPx = Math.max(840, (ctx._cullHalfWidth ?? 14.0) * TILE_SIZE);
      const farOffscreen =
        !activeWonder &&
        landedIdx !== i &&
        hasCamFocus &&
        Math.abs(fp.x - camXPx) > offscreenSkipPx &&
        !(Number.isFinite(playerXPx) && Math.abs(fp.x - playerXPx) <= offscreenSkipPx);

      const prevGlow = fp.wonderGlow ?? 0;
      const targetGlow = activeWonder ? 1.0 : 0.0;
      let nextGlow = prevGlow + (targetGlow - prevGlow) * Math.min(1, dt * 4.2);
      if (Math.abs(nextGlow - targetGlow) < 1e-4) nextGlow = targetGlow;
      fp.wonderGlow = nextGlow;
      const glowChanged = Math.abs(nextGlow - prevGlow) > 1e-4;

      if (farOffscreen && nextGlow <= 0.005 && !glowChanged) {
        continue;
      }

      const maxSafeTopY = FLOOR_Y - FLOAT_PLATFORM_H - 22; // >= 22px (0.46m) crisp clearance above floor turf
      const waveSin = Math.sin(fp.wavePhase);
      fp.y = Math.min(maxSafeTopY, fp.initY + waveSin * fp.waveAmp);

      // Animate musical Whimsy crystal rune glow synchronized directly to wave CREST (min screen Y -> sin = -1)!
      if (fp.wonderMats && fp.wonderMats.length > 0 && (nextGlow > 0.005 || glowChanged)) {
        const g = nextGlow;
        const crest = 0.5 - 0.5 * waveSin; // 1.0 at peak height, 0.0 at trough
        const crestGlow = crest * crest;
        // Electric aqua-cyan filigree glow (#4ff6ff -> #9efffe) on carved crystal runes contrasting
        // crisply against warm antique-gold bronze corners (zero yellow mud, zero flat-white blowout!)
        const breath = 0.5 + 0.5 * Math.sin(ctx._time * 2.8 + fp.initT * 1.15);
        _tmpWaveColor.lerpColors(_WONDER_CYAN, _WONDER_AQUA, crestGlow * 0.55 + breath * 0.22);

        const hasDedicatedRune = Boolean(fp.hasDedicatedRune);
        for (let mi = 0; mi < fp.wonderMats.length; mi++) {
          const entry = fp.wonderMats[mi];
          if (g <= 0.005) {
            entry.mat.emissive.copy(entry.baseEmissive);
            entry.mat.emissiveIntensity = entry.baseIntensity;
          } else if (entry.isRune) {
            entry.mat.emissive.lerpColors(entry.baseEmissive, _tmpWaveColor, g);
            const boost = 0.84 + 0.84 * crestGlow + 0.04 * breath;
            entry.mat.emissiveIntensity = entry.effBaseIntensity * (1 - g) + boost * g;
          } else if (entry.isGoldTrim) {
            entry.mat.emissive.lerpColors(entry.baseEmissive, _WONDER_TRIM_GOLD, g);
            const trimBoost = 0.05 + 0.08 * crestGlow;
            entry.mat.emissiveIntensity = entry.effBaseIntensity * (1 - g) + trimBoost * g;
          } else {
            entry.mat.emissive.lerpColors(entry.baseEmissive, _tmpWaveColor, g);
            const boost = hasDedicatedRune
              ? 0.02 + 0.03 * crestGlow
              : 0.14 + 0.16 * crestGlow;
            entry.mat.emissiveIntensity = entry.effBaseIntensity * (1 - g) + boost * g;
          }
        }
      }

      // Emit crest glint pop when crossing peak height + celebratory surf burst when Mango rides the wave!
      const prevSin = fp.prevWaveSin ?? waveSin;
      fp.prevWaveSin = waveSin;
      if (activeWonder && prevSin > -0.94 && waveSin <= -0.94 && fp.node.visible) {
        const cx3 = (fp.x + fp.w * 0.5) / TILE_SIZE;
        const cy3 = (GAME_H - fp.y) / TILE_SIZE;
        if (isNearVisual(ctx, cx3, 12.0)) {
          ctx.particles?.emitGlint?.(cx3, cy3 + 0.08, FLOAT_Z + 0.08, 0x78f5ff, 0.24);
          if (landedIdx === i && player) {
            ctx.particles?.emitSparkle?.(cx3, cy3 + 0.14, FLOAT_Z + 0.06, 8, 0xffe866);
            ctx.particles?.emitStarBurstGlints?.(cx3, cy3 + 0.16, FLOAT_Z + 0.06, 4, 0x78f5ff, 0.92);
          }
        }
      }
      // Surfing sky-sparkle ribbon while Mango rides surging WONDER_WAVE platforms toward the Whimsy Seed Shrine!
      if (activeWonder && landedIdx === i && player && fp.node.visible) {
        fp.surfSparkleTimer = (fp.surfSparkleTimer ?? 0.10) - dt;
        if (fp.surfSparkleTimer <= 0) {
          fp.surfSparkleTimer = 0.14;
          const px3 = player.getCenterX() / TILE_SIZE;
          const py3 = (GAME_H - fp.y) / TILE_SIZE;
          const surfCol = ctx._rand() < 0.5 ? 0xffe866 : 0x78f5ff;
          ctx.particles?.emitSparkle?.(px3, py3 + 0.08, FLOAT_Z + 0.06, 3, surfCol);
        }
      }

      // Emit subtle trailing iridescent sparkles beneath rising WONDER_WAVE platforms!
      if (activeWonder && fp.y < fp.prevY - 0.02 && fp.node.visible) {
        fp.wonderSparkleTimer = (fp.wonderSparkleTimer ?? 0.12) - dt;
        if (fp.wonderSparkleTimer <= 0) {
          fp.wonderSparkleTimer = 0.13;
          const sx3 = (fp.x + fp.w * (0.2 + 0.6 * ctx._rand())) / TILE_SIZE;
          const sy3 = (GAME_H - (fp.y + fp.h + 4)) / TILE_SIZE;
          if (isNearVisual(ctx, sx3, 12.0)) {
            const colHex = ctx._rand() < 0.5 ? 0x5cf2ff : ctx._rand() < 0.6 ? 0xff7ae8 : 0xffe266;
            ctx.particles?.emitSparkle?.(sx3, sy3, FLOAT_Z, 2, colHex);
          }
        }
      }
    }

    if (landedIdx === i && player) {
      const dx = fp.x - fp.prevX;
      const dy = fp.y - fp.prevY;
      if (Math.abs(dx) > 0.0001 || Math.abs(dy) > 0.0001) {
        player.carryBy(dx, dy);
      }
    }

    const pos3 = to3DInto(fp.x + fp.w * 0.5, fp.y, FLOAT_Z, _tmpPos3);
    if (fp.currPos3) fp.currPos3.set(pos3.x + shakeX, pos3.y + shakeY, pos3.z);
    fp.node.position.set(pos3.x + shakeX, pos3.y + shakeY, pos3.z);
    if (fp.mode === 'CRUMBLE' && !fp.falling) {
      fp.node.rotation.z = shakeRotZ;
    }
    if ((fp.mode === 'RAIL' || fp.mode === 'WONDER_WAVE') && ctx.physics) {
      const fpHy = fp.colliderHy ?? (fp.h / TILE_SIZE) * 0.5;
      ctx.physics.setKinematicBoxPos(fp.colliderId, pos3.x, pos3.y - fpHy, 0.0);
    }
  }
}

export function interpolatePlatforms(ctx, alpha) {
  for (let i = 0; i < ctx._floatPlatforms.length; i++) {
    const fp = ctx._floatPlatforms[i];
    if (!fp.active || fp.falling || !fp.prevPos3 || !fp.currPos3) continue;
    if (fp.mode === 'WONDER_WAVE' || fp.mode === 'RAIL') {
      fp.node.position.lerpVectors(fp.prevPos3, fp.currPos3, alpha);
    }
  }
}

export function spawnBouncepads(ctx, level) {
  const groups = [
    ['bouncepads_small', 0x52cc44, -380, 'small'],
    ['bouncepads_medium', 0xffd23f, -536.25, 'medium'],
    ['bouncepads_high', 0xeb3b48, -700, 'high'],
  ];

  for (const [key, defaultColor, defaultVy, tier] of groups) {
    const arr = level?.[key] || [];
    for (const pItem of arr) {
      const px = Number(pItem.x ?? 0);
      const launchVy = Number(pItem.launch_vy ?? defaultVy);
      const ptype = String(pItem.pad_type || '').toUpperCase();
      let capHex = defaultColor;
      if (ptype === 'GREEN') capHex = 0x52cc44;
      else if (ptype === 'WOOD') capHex = 0xffd23f;
      else if (ptype === 'RED') capHex = 0xeb3b48;

      const inst = ctx._instantiateAsset('bouncepad', () => makeFallbackBouncepad());
      const node = inst.node;
      cloneMaterialsUnique(node);

      let capObj = null;
      let springObj = null;
      node.traverse((obj) => {
        const nm = String(obj.name || '').toLowerCase();
        if (nm.includes('cap') || nm.includes('cushion') || nm.includes('pad')) {
          if (!capObj) capObj = obj;
        }
        if (nm.includes('spring') || nm.includes('coil') || nm.includes('helix')) {
          if (!springObj) springObj = obj;
        }
        if (obj.isMesh && obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            const mn = String(m.name || '').toLowerCase();
            const isCap =
              nm.includes('cap') ||
              nm.includes('cushion') ||
              mn.includes('cap') ||
              mn.includes('cushion') ||
              mn.includes('vinyl');
            if (isCap) {
              m.color.setHex(capHex);
              m.roughness = 0.24;
              m.metalness = 0.04;
            }
          }
        }
      });

      const idleAct = findAction(inst.actions, 'idle');
      const bounceAct = findAction(inst.actions, 'bounce');
      // Sleep idle bouncepad mixers until actively triggered (procedural breathe runs when Mango approaches!)
      if (bounceAct) {
        bounceAct.setLoop(THREE.LoopOnce, 1);
        bounceAct.clampWhenFinished = false;
      }

      const bpPos = to3D(px + BOUNCEPAD_ART_X + BOUNCEPAD_ART_W * 0.5, FLOOR_Y, ACTOR_Z);
      const bpGroundY = ctx.physics?.raycastGroundY?.(bpPos.x, bpPos.y + 3.0, ACTOR_Z);
      if (typeof bpGroundY === 'number') bpPos.y = bpGroundY;
      node.position.copy(bpPos);
      ctx.group.add(node);

      ctx._bouncepads.push({
        x: px,
        y: FLOOR_Y - BOUNCEPAD_SRC_H,
        launchVy,
        tier,
        bounceTimer: 0,
        node,
        mixer: inst.mixer,
        idleAction: idleAct,
        bounceAction: bounceAct,
        capObj,
        springObj,
        capRestY: capObj ? capObj.position.y : 0.36,
        springRestScaleY: springObj ? springObj.scale.y : 1,
      });
    }
  }
}

export function triggerBouncepad(ctx, padIndex) {
  const bp = ctx._bouncepads[padIndex];
  if (!bp) return;
  bp.bounceTimer = 0.52;
  if (bp.bounceAction) {
    bp.bounceAction.reset();
    bp.bounceAction.enabled = true;
    bp.bounceAction.setEffectiveWeight(1);
    bp.bounceAction.play();
  }
  const ringHex = bp.tier === 'small' ? 0x7eff6e : bp.tier === 'high' ? 0xff6b78 : 0xffe468;
  const maxR = bp.tier === 'high' ? 0.88 : bp.tier === 'medium' ? 0.74 : 0.62;
  const pos3 = to3D(bp.x + BOUNCEPAD_ART_X + BOUNCEPAD_ART_W * 0.5, FLOOR_Y - 12, ACTOR_Z);
  ctx.particles?.emitShockwave(pos3.x, pos3.y - 0.14, pos3.z, ringHex, maxR);
  ctx.particles?.emitSparkle(pos3.x, pos3.y, pos3.z, 8, 0xfff08a);
}

export function updateBouncepads(ctx, dt, player = null) {
  const px3 = player ? player.getCenterX() / TILE_SIZE : -999;
  const BOUNCE_DUR = 0.52;

  for (let i = 0; i < ctx._bouncepads.length; i++) {
    const bp = ctx._bouncepads[i];
    if (bp.bounceTimer > 0) {
      bp.bounceTimer = Math.max(0, bp.bounceTimer - dt);
      if (bp.mixer && bp.bounceAction) {
        bp.mixer.update(dt);
      }
      const progress = 1 - bp.bounceTimer / BOUNCE_DUR;
      // Snappy compression -> tall elastic spring launch -> 3-cycle damped coil ring-out (rooted at y=0!)
      let springY: number;
      if (progress < 0.12) {
        // Fast initial squash compression
        const k = progress / 0.12;
        springY = 1.0 - 0.42 * Math.sin(k * Math.PI * 0.5);
      } else if (progress < 0.28) {
        // Explosive upward spring rebound
        const k = (progress - 0.12) / 0.16;
        springY = 0.58 + 0.80 * Math.sin(k * Math.PI * 0.5);
      } else {
        // Damped harmonic coil oscillation back to rest
        const k = (progress - 0.28) / 0.72;
        const decay = Math.pow(1 - k, 1.65);
        springY = 1.0 + Math.cos(k * Math.PI * 4.5) * 0.38 * decay;
      }
      const clampedY = Math.max(0.56, Math.min(1.42, springY));
      const invXZ = 1 / Math.sqrt(clampedY);
      // Apply subtle additive squash-stretch to root (y=0 pivot -> base plate stays 1:1 flush on ground!)
      const rootMix = bp.bounceAction ? 0.58 : 1.0;
      const sy = 1 + (clampedY - 1) * rootMix;
      const sxz = 1 + (invXZ - 1) * rootMix;
      bp.node.scale.set(sxz, sy, sxz);

      if (!bp.bounceAction) {
        if (bp.springObj) {
          bp.springObj.scale.y = bp.springRestScaleY * clampedY;
        }
        if (bp.capObj) {
          bp.capObj.position.y = bp.capRestY * Math.max(0.65, Math.min(1.42, clampedY));
        }
      }
      if (bp.bounceTimer === 0) {
        bp.node.scale.set(1, 1, 1);
        if (bp.bounceAction) bp.bounceAction.stop();
      }
    } else if (bp.node) {
      // Subtle inviting spring breathe when Mango approaches within 2.4m (0 drift at ground base!)
      const dist = Math.abs(bp.node.position.x - px3);
      if (dist < 2.4) {
        const prox = 1 - dist / 2.4;
        const breathe = 1 + Math.sin(ctx._time * 6.4 + i * 1.3) * 0.045 * prox;
        const inv = 1 / Math.sqrt(breathe);
        bp.node.scale.set(inv, breathe, inv);
      } else if (bp.node.scale.y !== 1) {
        bp.node.scale.set(1, 1, 1);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Interactive 3D Checkpoints (`checkpoint_flag.glb`, Screens 2 & 3 + TOML)
// ---------------------------------------------------------------------------

function isOverGap(gaps, xPx) {
  for (let i = 0; i < gaps.length; i++) {
    if (xPx >= gaps[i] - 24 && xPx <= gaps[i] + FLOOR_GAP_W + 24) return true;
  }
  return false;
}

export function spawnCheckpoints(ctx, level, activatedSet = new Set()) {
  const specs = [];
  if (Array.isArray(level?.checkpoints) && level.checkpoints.length > 0) {
    for (const cp of level.checkpoints) {
      specs.push({ x: Number(cp.x ?? 640), y: Number(cp.y ?? FLOOR_Y) });
    }
  } else {
    // Auto-place interactive checkpoint flags cleanly on safe floor ground around Screens 2 & 3+
    const screenCount = Math.max(1, Math.floor(Number(level?.screen_count ?? 4)));
    if (screenCount >= 4) {
      const candidates =
        screenCount === 4
          ? [518, 1006] // Safe lush floor grass on Screen 2 (clear of pillar/spider) & Screen 3
          : Array.from({ length: Math.min(4, Math.floor(screenCount / 2)) }, (_, k) =>
              Math.round(((k + 1) / (Math.min(4, Math.floor(screenCount / 2)) + 1)) * ctx._worldW)
            );
      for (const cx of candidates) {
        let safeX = cx;
        for (let shift = 0; shift < 8 && isOverGap(ctx._floorGaps, safeX); shift++) {
          safeX += 48;
        }
        if (!isOverGap(ctx._floorGaps, safeX) && safeX < ctx._worldW - 140) {
          specs.push({ x: safeX, y: FLOOR_Y });
        }
      }
    }
  }

  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    const activated = activatedSet.has(i);
    const inst = ctx._instantiateAsset('checkpoint_flag', () => makeFallbackCheckpointFlag());
    const node = inst.node;
    cloneMaterialsUnique(node);

    const idleAct = findAction(inst.actions, 'idlewave') || findAction(inst.actions, 'idle');
    const raiseAct = findAction(inst.actions, 'raise');
    if (raiseAct) {
      raiseAct.setLoop(THREE.LoopOnce, 1);
      raiseAct.clampWhenFinished = true;
    }
    if (idleAct) {
      idleAct.setLoop(THREE.LoopRepeat, Infinity);
      idleAct.play();
    }

    // Place checkpoint right along the front grass walkway seated 1:1 on PhysicsWorld solid ground
    const pos3 = to3D(sp.x, sp.y, ACTOR_Z - 0.14);
    const cpGroundY = ctx.physics?.raycastGroundY?.(pos3.x, pos3.y + 3.0, pos3.z);
    if (typeof cpGroundY === 'number') pos3.y = cpGroundY;
    node.position.copy(pos3);
    ctx.group.add(node);

    const bannerMats: THREE.MeshStandardMaterial[] = [];
    const finialMats: THREE.MeshStandardMaterial[] = [];
    node.traverse((obj: any) => {
      if (!obj.isMesh || !obj.material) return;
      const nm = String(obj.name || '').toLowerCase();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        const mn = String(m.name || '').toLowerCase();
        if (
          nm.includes('banner') ||
          nm.includes('cloth') ||
          nm.includes('pennant') ||
          ((nm.includes('flag') || mn.includes('flag')) && !nm.includes('pole') && !nm.includes('rig'))
        ) {
          bannerMats.push(m);
        } else if (nm.includes('finial') || mn.includes('gold') || mn.includes('finial')) {
          finialMats.push(m);
        }
      }
    });

    const cpObj = {
      index: i,
      x: sp.x,
      y: sp.y,
      activated,
      raiseTimer: activated ? 1 : 0,
      flutterPhase: i * 1.4,
      glintTimer: 0.35,
      bannerMats,
      finialMats,
      node,
      idleAction: idleAct,
      raiseAction: raiseAct,
      pos3,
    };
    _tintCheckpointFlag(cpObj, activated);
    ctx._checkpoints.push(cpObj);
  }
}

const _CP_GREEN_EMISSIVE = new THREE.Color(0x1ea84a);
const _CP_GOLD_EMISSIVE = new THREE.Color(0xffd64a);

function _tintCheckpointFlag(cp, activated) {
  const mats = cp.bannerMats || [];
  for (let i = 0; i < mats.length; i++) {
    const m = mats[i];
    m.color.setHex(activated ? 0x3be06e : 0xf2524a);
    if (m.emissive) {
      m.emissive.setHex(activated ? 0x1ea84a : 0x000000);
      m.emissiveIntensity = activated ? 0.35 : 0.0;
    }
  }
}

export function updateCheckpoints(ctx, dt = 0) {
  const t = ctx._time;
  for (let i = 0; i < ctx._checkpoints.length; i++) {
    const cp = ctx._checkpoints[i];
    if (!cp.activated) {
      // Gentle unactivated breeze sway
      cp.node.rotation.y = Math.sin(t * 2.1 + cp.flutterPhase) * 0.05;
      continue;
    }
    if (cp.raiseTimer > 0 && cp.raiseTimer < 1 && dt > 0) {
      cp.raiseTimer = Math.min(1, cp.raiseTimer + dt * 1.85);
      const p = cp.raiseTimer;
      // Elastic celebratory pole unfurl spring (rooted at y=0 so base stays 1:1 flush on terrace!)
      const bounce = p < 0.30
        ? 1.0 + 0.22 * Math.sin((p / 0.30) * Math.PI * 0.5)
        : 1.0 + Math.cos(((p - 0.30) / 0.70) * Math.PI * 3.0) * 0.16 * (1 - p);
      const invXZ = 1 / Math.sqrt(Math.max(0.7, bounce));
      cp.node.scale.set(invXZ, bounce, invXZ);
      cp.node.rotation.y = Math.sin(p * Math.PI * 5.0) * 0.24 * (1 - p * 0.5);

      // Golden celebratory unfurl flash blending smoothly into warm emerald shimmer
      const flash = Math.max(0, 1 - p * 1.35);
      for (let m = 0; m < cp.bannerMats.length; m++) {
        const mat = cp.bannerMats[m];
        if (mat.emissive) {
          mat.emissive.lerpColors(_CP_GREEN_EMISSIVE, _CP_GOLD_EMISSIVE, flash);
          mat.emissiveIntensity = 0.34 + 0.55 * flash;
        }
      }
      for (let m = 0; m < cp.finialMats.length; m++) {
        const mat = cp.finialMats[m];
        if (mat.emissive) {
          mat.emissive.copy(_CP_GOLD_EMISSIVE);
          mat.emissiveIntensity = 0.25 + 0.65 * flash;
        }
      }
      if (cp.raiseTimer >= 1) {
        cp.node.scale.set(1, 1, 1);
      }
    } else {
      // Ongoing joyful golden-emerald flutter once raised!
      const flutter = Math.sin(t * 4.4 + cp.flutterPhase) * 0.11 + Math.sin(t * 7.8 + cp.flutterPhase) * 0.035;
      cp.node.rotation.y = flutter;
      const shimmer = 0.5 + 0.5 * Math.sin(t * 3.8 + cp.flutterPhase);
      for (let m = 0; m < cp.bannerMats.length; m++) {
        const mat = cp.bannerMats[m];
        if (mat.emissive) {
          mat.emissive.lerpColors(_CP_GREEN_EMISSIVE, _CP_GOLD_EMISSIVE, 0.22 * shimmer);
          mat.emissiveIntensity = 0.30 + 0.18 * shimmer;
        }
      }
      if (dt > 0 && cp.node.visible) {
        cp.glintTimer -= dt;
        if (cp.glintTimer <= 0) {
          cp.glintTimer = 0.95;
          if (isNearVisual(ctx, cp.pos3.x, 12.0)) {
            ctx.particles?.emitGlint?.(cp.pos3.x + 0.18, cp.pos3.y + 1.02, cp.pos3.z + 0.08, 0xffe878, 0.17);
          }
        }
      }
    }
  }
}

const _tmpCpBox = { x: 0, y: 0, w: 36, h: 72 };

export function checkCheckpoints(ctx, player) {
  if (!player || ctx._checkpoints.length === 0) return;
  const phit = player.getHitbox();
  for (let i = 0; i < ctx._checkpoints.length; i++) {
    const cp = ctx._checkpoints[i];
    if (cp.activated) continue;
    _tmpCpBox.x = cp.x - 18;
    _tmpCpBox.y = cp.y - 68;
    if (rectsIntersect(phit, _tmpCpBox)) {
      cp.activated = true;
      cp.raiseTimer = 0.01;
      _tintCheckpointFlag(cp, true);
      if (cp.raiseAction) {
        cp.raiseAction.reset();
        cp.raiseAction.enabled = true;
        cp.raiseAction.setEffectiveWeight(1);
        cp.raiseAction.play();
      }
      ctx._activeCheckpoint = { x: cp.x - 16, y: cp.y };
      ctx.particles?.emitCheckpointBurst(cp.pos3.x, cp.pos3.y, ACTOR_Z);
      ctx.particles?.emitPopup(cp.pos3.x, cp.pos3.y + 0.85, ACTOR_Z, 'CHECKPOINT!', '#6cff9a', 1.12);
      ctx.audio?.playCheckpoint?.(ctx._audioPan(cp.pos3.x));
      ctx.callbacks.onCheckpointReached?.(cp);
    }
  }
}

export function makeFallbackPlank() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 0.095, 0.94),
    new THREE.MeshStandardMaterial({ color: 0xb06b3e, roughness: 0.72 })
  );
  m.position.y = -0.048;
  g.add(m);
  return g;
}

export function makeFallbackPost() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(0.072, 0.078, 0.56, 10),
    new THREE.MeshStandardMaterial({ color: 0x8c5332, roughness: 0.76 })
  );
  m.position.y = 0.28;
  g.add(m);
  return g;
}

export function makeFallbackFloatPlatform(w3, h3, topMat) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    makeSculptedIslandBowlGeometry(w3 * 0.94, 1.02, -h3 * 0.34, -0.35),
    new THREE.MeshStandardMaterial({ color: 0xb87a4a, roughness: 0.78 })
  );
  g.add(body);
  const cap = new THREE.Mesh(makeBeveledSlabGeo(w3, h3 * 0.44, 1.08, 0, -h3 * 0.22, 0, 0.024), topMat);
  g.add(cap);
  return g;
}

export function makeFallbackBouncepad() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.07, 0.46),
    new THREE.MeshStandardMaterial({ color: 0x606c7a, metalness: 0.75, roughness: 0.3 })
  );
  base.name = 'Base';
  base.position.y = 0.035;
  g.add(base);

  const spring = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 0.28, 12),
    new THREE.MeshStandardMaterial({ color: 0xc2ccd6, metalness: 0.85, roughness: 0.24 })
  );
  spring.name = 'Spring';
  spring.position.y = 0.2;
  g.add(spring);

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25, 0.25, 0.12, 16),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.24 })
  );
  cap.name = 'Cap';
  cap.position.y = 0.36;
  g.add(cap);
  return g;
}

export function makeFallbackCheckpointFlag() {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.042, 1.15, 10),
    new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.42 })
  );
  pole.position.y = 0.58;
  g.add(pole);
  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0xffd23f, metalness: 0.6, roughness: 0.22 })
  );
  finial.position.y = 1.18;
  g.add(finial);
  const flag = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.26, 0.04),
    new THREE.MeshStandardMaterial({ color: 0xf2524a, roughness: 0.38 })
  );
  flag.name = 'FlagCloth';
  flag.position.set(0.22, 0.96, 0);
  g.add(flag);
  return g;
}
