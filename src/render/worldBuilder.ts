import * as THREE from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createSharedGltfLoader } from '../core/assetLoader';
import {
  TILE_SIZE,
  FLOOR_Y,
  FLOOR_GAP_W,
  wx,
  wy,
  wsize,
  platformTopY,
  worldWidthPx,
} from '../level/coordinates';
import type { LevelData, LightingPreset, RailData } from '../level/types';
import { applyWonderStylizedShading, LIGHTING_PRESETS } from './dioramaScene';
import { createWaterMesh, createValleyRiverMesh } from './waterShader';

/**
 * Full InstancedMesh Pixar / Nintendo Alpine miniature clay diorama world builder:
 * - Draco-compressed Blender 5.3 GLBs via `createSharedGltfLoader`
 * - Lean WebP clay micro-relief textures (`clay_normal.webp` + `clay_bump.webp`)
 * - Full `THREE.InstancedMesh` batching for 6-row terrain, valley cliffs, pines,
 *   flora, dual-variant mountains, riveted rails, and sculpted climbables
 * - Interactive player-reactive foliage & vine bending (`updateFoliagePlayer`)
 * - Volumetric canyon sun shafts, drifting valley mist, fluttering butterflies,
 *   drifting spring petals, spinning waterwheels, bobbing lilypads & signpost
 * - Leak-free `world.dispose()`
 */

const FLOOR_Z_CENTER = 0.08;
const FLOOR_SCALE_Z = 1.18;
const PLATFORM_Z_CENTER = FLOOR_Z_CENTER - 0.014;
const PLATFORM_SCALE_Z = FLOOR_SCALE_Z - 0.02;
const GRASS_CAP_TOP_OFFSET = 0.045;
const RAIL_Z = -0.22;
const LADDER_Z = 0.54;
const VINE_ROPE_Z = 1.00;
const WATER_SURFACE_Y = 0.72;
const WATER_BODY_H = 5.8;

const RAIL_TILE_W = 16;
const LADDER_W = 16;
const LADDER_H = 22;
const LADDER_STEP = 8;
const VINE_W = 16;
const VINE_H = 32;
const VINE_STEP = 19;
const ROPE_W = 16;
const ROPE_H = 36;
const ROPE_STEP = 23;

const WORLD_BASE_MODELS = [
  'grass_cap_single',
  'grass_cap_left',
  'grass_cap_mid',
  'grass_cap_right',
  'dirt_zigzag_block',
  'dirt_deep_block',
  'dirt_slab_wide',
  'dirt_stone_inlay',
  'cliff_moss_drape',
  'waterfall_rocks',
  'meadow_bush',
  'flower_cluster',
  'tree_round_canopy',
  'hill_mound_striped',
  'stone_arch',
  'mountain_alpine',
  'pine_tree',
  'cloud_puff',
  'fg_fern_frond',
  'daisy',
  'mushroom_tan',
  'mushroom_red',
  'grass_tuft',
  'dewdrop_leaf',
  'pebble',
  'wooden_fence',
  'signpost',
  'waterwheel',
  'butterfly',
  'lilypad',
] as const;

export interface RailTilePx {
  x: number;
  y: number;
}

export interface BuiltRail {
  layout: string;
  x: number;
  y: number;
  w: number;
  h: number;
  end_cap: number;
  closed: boolean;
  tiles: RailTilePx[];
  count: number;
  samplePx: (t: number) => { x: number; y: number };
}

export interface WorldFoliageHandles {
  windUniform: { value: number };
  playerUniform: { value: THREE.Vector4 };
  playerVelUniform: { value: THREE.Vector3 };
  impulseUniform: { value: THREE.Vector4 };
  prevWindTime: number;
  swayingVines: THREE.Group[];
  mistMaterials: THREE.ShaderMaterial[];
}

export interface WaterGapAnchor {
  x: number;
  y: number;
  z: number;
  width: number;
}

export interface SandboxWorldHandle {
  worldGroup: THREE.Group;
  clouds: THREE.Object3D[];
  waterMeshes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  waterGapAnchors: WaterGapAnchor[];
  railsData: BuiltRail[];
  worldW3d: number;
  biome: 'sunny';
  foliageHandles: WorldFoliageHandles;
  updateFoliage: (t: number) => void;
  updateFoliagePlayer: (x: number, y: number, z: number, speed?: number, vx?: number, vy?: number) => void;
  triggerFoliageImpulse: (x3: number, y3: number, z3?: number, strength?: number) => void;
  updateSetpieces: (t: number) => void;
  setViewportAspect: (aspect: number) => void;
  dispose: () => void;
}

interface ClayTextures {
  clayNormal: THREE.Texture | null;
  clayBump: THREE.Texture | null;
  clayRoughMap: THREE.CanvasTexture | null;
  grassRoughMap: THREE.CanvasTexture | null;
  grassTurfAlbedo: THREE.Texture | null;
  grassTurfNormal: THREE.Texture | null;
  grassTurfRough: THREE.Texture | null;
  terracottaAlbedo: THREE.Texture | null;
  terracottaNormal: THREE.Texture | null;
  terracottaRough: THREE.Texture | null;
  carvedWoodAlbedo: THREE.Texture | null;
  carvedWoodNormal: THREE.Texture | null;
  carvedWoodRough: THREE.Texture | null;
  mossyStoneAlbedo: THREE.Texture | null;
  mossyStoneNormal: THREE.Texture | null;
  mossyStoneRough: THREE.Texture | null;
}

interface Disposable {
  dispose: () => void;
}

// Deterministic integer hash -> [0, 1)
function hashUnit(seed: number, a: number, b: number): number {
  let h =
    (Math.imul(seed | 0, 374761393) +
      Math.imul(a | 0, 668265263) +
      Math.imul(b | 0, 2147483647)) |
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// ---- Lean WebP Texture Loading ----------------------------------------------

async function loadTextureSafe(
  texLoader: THREE.TextureLoader,
  urls: string | string[],
  { repeatX = 2, repeatY = 2, srgb = false } = {}
): Promise<THREE.Texture | null> {
  const list = Array.isArray(urls) ? urls : [urls];
  for (const url of list) {
    try {
      const tex = await new Promise<THREE.Texture>((resolve, reject) => {
        texLoader.load(url, resolve, undefined, reject);
      });
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = 4;
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.needsUpdate = true;
      return tex;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function remapGrayscaleToRange(
  srcTex: THREE.Texture | null,
  minVal: number,
  maxVal: number,
  repeatX = 2,
  repeatY = 2
): THREE.CanvasTexture | null {
  const img = srcTex?.image as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!img || typeof document === 'undefined') return null;
  const w = img.width || 256;
  const h = img.height || 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const lo = Math.round(minVal * 255);
  const span = (maxVal - minVal) * 255;
  for (let i = 0; i < data.length; i += 4) {
    const g = Math.min(255, Math.max(0, Math.round(lo + (data[i] / 255) * span)));
    data[i] = g;
    data[i + 1] = g;
    data[i + 2] = g;
    data[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  const out = new THREE.CanvasTexture(canvas);
  out.wrapS = THREE.RepeatWrapping;
  out.wrapT = THREE.RepeatWrapping;
  out.repeat.set(repeatX, repeatY);
  out.anisotropy = 4;
  out.colorSpace = THREE.NoColorSpace;
  out.needsUpdate = true;
  return out;
}

async function loadClayTextures(texLoader: THREE.TextureLoader): Promise<ClayTextures> {
  const [
    clayNormal,
    grassTurfAlbedo,
    grassTurfNormal,
    grassTurfRough,
    terracottaAlbedo,
    terracottaNormal,
    terracottaRough,
    carvedWoodAlbedo,
    carvedWoodNormal,
    carvedWoodRough,
    mossyStoneAlbedo,
    mossyStoneNormal,
    mossyStoneRough,
  ] = await Promise.all([
    loadTextureSafe(texLoader, ['./textures/clay_normal.webp']),
    loadTextureSafe(texLoader, ['./textures/grass_turf_albedo.webp'], { repeatX: 1.5, repeatY: 1.5, srgb: true }),
    loadTextureSafe(texLoader, ['./textures/grass_turf_normal.webp'], { repeatX: 1.5, repeatY: 1.5 }),
    loadTextureSafe(texLoader, ['./textures/grass_turf_rough.webp'], { repeatX: 1.5, repeatY: 1.5 }),
    loadTextureSafe(texLoader, ['./textures/terracotta_clay_albedo.webp'], { repeatX: 1.0, repeatY: 1.0, srgb: true }),
    loadTextureSafe(texLoader, ['./textures/terracotta_clay_normal.webp'], { repeatX: 1.0, repeatY: 1.0 }),
    loadTextureSafe(texLoader, ['./textures/terracotta_clay_rough.webp'], { repeatX: 1.0, repeatY: 1.0 }),
    loadTextureSafe(texLoader, ['./textures/carved_wood_albedo.webp'], { repeatX: 1.0, repeatY: 1.0, srgb: true }),
    loadTextureSafe(texLoader, ['./textures/carved_wood_normal.webp'], { repeatX: 1.0, repeatY: 1.0 }),
    loadTextureSafe(texLoader, ['./textures/carved_wood_rough.webp'], { repeatX: 1.0, repeatY: 1.0 }),
    loadTextureSafe(texLoader, ['./textures/mossy_stone_albedo.webp'], { repeatX: 1.0, repeatY: 1.0, srgb: true }),
    loadTextureSafe(texLoader, ['./textures/mossy_stone_normal.webp'], { repeatX: 1.0, repeatY: 1.0 }),
    loadTextureSafe(texLoader, ['./textures/mossy_stone_rough.webp'], { repeatX: 1.0, repeatY: 1.0 }),
  ]);
  // Skip loading clay_bump.webp and CPU canvas rough-map synthesis when WebP rough maps load (-81 KB wire, -4 MB VRAM!)
  const needClayFallback = !terracottaRough;
  const needGrassFallback = !grassTurfRough;
  const clayBump =
    needClayFallback || needGrassFallback
      ? await loadTextureSafe(texLoader, ['./textures/clay_bump.webp'])
      : null;
  const clayRoughMap = needClayFallback ? remapGrayscaleToRange(clayBump, 0.44, 0.64, 2, 2) : null;
  const grassRoughMap = needGrassFallback ? remapGrayscaleToRange(clayBump, 0.54, 0.72, 2, 2) : null;
  return {
    clayNormal,
    clayBump,
    clayRoughMap,
    grassRoughMap,
    grassTurfAlbedo,
    grassTurfNormal,
    grassTurfRough,
    terracottaAlbedo,
    terracottaNormal,
    terracottaRough,
    carvedWoodAlbedo,
    carvedWoodNormal,
    carvedWoodRough,
    mossyStoneAlbedo,
    mossyStoneNormal,
    mossyStoneRough,
  };
}

async function loadWorldModels(
  gltfLoader: GLTFLoader,
  level?: Partial<LevelData> | null
): Promise<{
  models: Record<string, THREE.Group | null>;
  animations: Record<string, THREE.AnimationClip[]>;
}> {
  const models: Record<string, THREE.Group | null> = {};
  const animations: Record<string, THREE.AnimationClip[]> = {};

  const requiredModels: string[] = [...WORLD_BASE_MODELS];
  if (Array.isArray(level?.vines) && level.vines.length > 0) requiredModels.push('vine_segment');
  if (Array.isArray(level?.ropes) && level.ropes.length > 0) requiredModels.push('rope_segment');
  if (Array.isArray(level?.bridges) && level.bridges.length > 0) requiredModels.push('bridge_anchor_bracket');
  if (Array.isArray(level?.ladders) && level.ladders.length > 0) {
    requiredModels.push('ladder_rung', 'ladder_rail_post');
  }

  const loadOne = async (name: string) => {
    const url = `./models/world/${name}.glb`;
    try {
      const gltf = await gltfLoader.loadAsync(url);
      models[name] = gltf.scene;
      if (gltf.animations && gltf.animations.length > 0) {
        animations[name] = gltf.animations;
      }
    } catch (err: any) {
      console.warn(`[worldBuilder] fallback mesh for ${name}.glb:`, err?.message || err);
      models[name] = null;
    }
  };

  await Promise.all(requiredModels.map((n) => loadOne(n)));
  return { models, animations };
}

// ---- Vertex Color AO & Shader Modifiers -------------------------------------

function promoteBakedAoAttribute(geometry: THREE.BufferGeometry | undefined): void {
  if (!geometry?.attributes) return;
  const c0 = geometry.attributes.color;
  const c1 = geometry.attributes.color_1 || geometry.attributes._color_1;
  if (!c1 || c1.count === 0) return;
  if (!c0 || c0.count === 0) {
    geometry.setAttribute('color', c1);
    return;
  }
  const stride = Math.max(1, Math.floor(c0.count / 64));
  let c0Min = 1.0;
  for (let i = 0; i < c0.count; i += stride) {
    c0Min = Math.min(c0Min, c0.getX(i), c0.getY(i), c0.getZ(i));
  }
  if (c0Min > 0.985) {
    geometry.setAttribute('color', c1);
  }
}

interface WaterGapUniforms {
  xs: { value: Float32Array };
  count: { value: number };
}

function createWaterGapUniforms(gapCentersX: number[]): WaterGapUniforms {
  const arr = new Float32Array(8);
  const count = Math.min(8, gapCentersX.length);
  for (let i = 0; i < count; i++) arr[i] = gapCentersX[i];
  return { xs: { value: arr }, count: { value: count } };
}

function applyGrassClayVariation(
  mat: THREE.MeshStandardMaterial,
  waterGapUniforms: WaterGapUniforms
): void {
  // Constant cache key: world-space seamless grass UVs + sunlit/emerald variation + wet waterfall-edge gloss!
  const key = 'grass-clay-variation-v4';
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') prevCompile.call(mat, shader, renderer);
    shader.uniforms.uWaterGapXs = waterGapUniforms.xs;
    shader.uniforms.uWaterGapCount = waterGapUniforms.count;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrassWorld;\nvarying float vGrassUp;')
      .replace(
        '#include <uv_vertex>',
        [
          '#include <uv_vertex>',
          '#ifdef USE_INSTANCING',
          '  mat4 gUvModel = modelMatrix * instanceMatrix;',
          '#else',
          '  mat4 gUvModel = modelMatrix;',
          '#endif',
          'vec3 wGrassPosUv = (gUvModel * vec4(position, 1.0)).xyz;',
          'vec3 wGrassNrmUv = normalize(mat3(gUvModel) * normal);',
          'vec2 gTopUv = wGrassPosUv.xz * 0.42;',
          'vec2 gSideUv = vec2(wGrassPosUv.x + wGrassPosUv.z * 0.5, wGrassPosUv.y) * 0.42;',
          'vec2 gWorldUv = mix(gSideUv, gTopUv, smoothstep(0.35, 0.72, abs(wGrassNrmUv.y)));',
          '#ifdef USE_MAP',
          '  vMapUv = gWorldUv;',
          '#endif',
          '#ifdef USE_NORMALMAP',
          '  vNormalMapUv = gWorldUv;',
          '#endif',
          '#ifdef USE_ROUGHNESSMAP',
          '  vRoughnessMapUv = gWorldUv;',
          '#endif',
        ].join('\n')
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '#ifdef USE_INSTANCING',
          '  mat4 gModel = modelMatrix * instanceMatrix;',
          '#else',
          '  mat4 gModel = modelMatrix;',
          '#endif',
          'vGrassWorld = (gModel * vec4(transformed, 1.0)).xyz;',
          'vGrassUp = normalize(mat3(gModel) * objectNormal).y;',
        ].join('\n')
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'varying vec3 vGrassWorld;',
          'varying float vGrassUp;',
          'uniform float uWaterGapXs[8];',
          'uniform int uWaterGapCount;',
          'float computeGrassWetMask(vec3 wp) {',
          '  if (uWaterGapCount <= 0 || wp.y > 1.38 || wp.z < -0.95) return 0.0;',
          '  float minD = 99.0;',
          '  for (int i = 0; i < 8; i++) {',
          '    if (i >= uWaterGapCount) break;',
          '    minD = min(minD, abs(wp.x - uWaterGapXs[i]));',
          '  }',
          '  float xBand = 1.0 - smoothstep(0.36, 0.96, minD);',
          '  float yBand = 1.0 - smoothstep(0.95, 1.32, wp.y);',
          '  return xBand * yBand;',
          '}',
        ].join('\n')
      )
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'vec2 gp = vGrassWorld.xz;',
          'float gBroad = sin(gp.x * 1.15 + sin(gp.y * 1.65) * 1.35) * 0.55 + cos(gp.x * 0.62 - gp.y * 0.95 + 0.8) * 0.45;',
          'float gFine = sin(gp.x * 3.1 - gp.y * 2.7 + 1.4) * 0.6 + sin(gp.y * 5.3 + gp.x * 1.8) * 0.4;',
          'float gn = clamp((gBroad * 0.72 + gFine * 0.28) * 0.5 + 0.5, 0.0, 1.0);',
          'vec3 warmSunPatch = vec3(1.09, 1.05, 0.80);',
          'vec3 lushEmeraldDip = vec3(0.84, 0.96, 0.88);',
          'diffuseColor.rgb *= mix(lushEmeraldDip, warmSunPatch, smoothstep(0.12, 0.88, gn));',
          'diffuseColor.rgb *= mix(0.88, 1.05, smoothstep(0.18, 0.92, vGrassUp));',
          'float gWet = computeGrassWetMask(vGrassWorld);',
          'diffuseColor.rgb *= mix(1.0, 0.86, gWet);',
        ].join('\n')
      )
      .replace(
        '#include <roughnessmap_fragment>',
        [
          '#include <roughnessmap_fragment>',
          'float gWetR = computeGrassWetMask(vGrassWorld);',
          'roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.26), gWetR * 0.72);',
        ].join('\n')
      );
  };
  mat.customProgramCacheKey = () => {
    const base = typeof prevCacheKey === 'function' ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${key}` : key;
  };
  mat.needsUpdate = true;
}

function applyWetSplashZoneGloss(
  mat: THREE.MeshStandardMaterial,
  waterGapUniforms: WaterGapUniforms
): void {
  const key = 'wet-splash-clay-v1';
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') prevCompile.call(mat, shader, renderer);
    shader.uniforms.uWaterGapXs = waterGapUniforms.xs;
    shader.uniforms.uWaterGapCount = waterGapUniforms.count;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWetClayWorld;')
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '#ifdef USE_INSTANCING',
          '  vWetClayWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;',
          '#else',
          '  vWetClayWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
          '#endif',
        ].join('\n')
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'varying vec3 vWetClayWorld;',
          'uniform float uWaterGapXs[8];',
          'uniform int uWaterGapCount;',
          'float computeClayWetMask(vec3 wp) {',
          '  if (uWaterGapCount <= 0 || wp.y > 1.25 || wp.z < -0.95) return 0.0;',
          '  float minD = 99.0;',
          '  for (int i = 0; i < 8; i++) {',
          '    if (i >= uWaterGapCount) break;',
          '    minD = min(minD, abs(wp.x - uWaterGapXs[i]));',
          '  }',
          '  float xBand = 1.0 - smoothstep(0.38, 1.06, minD);',
          '  float yBand = 1.0 - smoothstep(0.76, 1.18, wp.y);',
          '  return xBand * yBand;',
          '}',
        ].join('\n')
      )
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'float cWet = computeClayWetMask(vWetClayWorld);',
          'diffuseColor.rgb *= mix(1.0, 0.84, cWet);',
        ].join('\n')
      )
      .replace(
        '#include <roughnessmap_fragment>',
        [
          '#include <roughnessmap_fragment>',
          'float cWetR = computeClayWetMask(vWetClayWorld);',
          'roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.22), cWetR * 0.78);',
        ].join('\n')
      );
  };
  mat.customProgramCacheKey = () => {
    const base = typeof prevCacheKey === 'function' ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${key}` : key;
  };
  mat.needsUpdate = true;
}

interface WindOptions {
  height?: number;
  amp?: number;
  freq?: number;
  reactive?: boolean;
}

/**
 * Convenience helper for `@three-game` / character loaders: applies the shared
 * Super Mario Bros. Wonder stylized wrap-diffuse + pastel bounce + sunlit Fresnel
 * rim shading across all standard/physical meshes in a character or enemy rig.
 */
export function applyWonderShadingToCharacter(root: THREE.Object3D | null | undefined): void {
  if (!root) return;
  root.traverse((child: any) => {
    if (!child.isMesh || !child.material) return;
    const mats: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      applyWonderStylizedShading(mat, {
        wrap: 0.36,
        shadowTint: '#5EC2F8',
        shadowTintStrength: 0.16,
        rimColor: '#FFF6CC',
        coolRimColor: '#98E0FF',
        rimStrength: 0.30,
        rimPower: 2.6,
        bottomBounceColor: '#78D458',
        bottomBounceStrength: 0.06,
      });
    }
  });
}

/**
 * GPU vertex-shader breeze sway + velocity-biased interactive player meadow wake
 * (`uPlayerPos` = vec4(x, y, z, speed), `uPlayerVel` = vec3(vx, vy, wakeStrength))
 * working seamlessly on both InstancedMesh and regular Meshes!
 */
function applyFoliageWindSway(
  mat: THREE.Material | null | undefined,
  windUniform: { value: number } | null,
  playerUniform: { value: THREE.Vector4 } | null,
  playerVelUniform: { value: THREE.Vector3 } | null,
  impulseUniform: { value: THREE.Vector4 } | null,
  { height = 0.25, amp = 0.03, freq = 2.15, reactive = true }: WindOptions = {}
): void {
  if (!mat || !windUniform) return;
  // Constant program cache key: all wind & Ground-Pound radial impulse params are uniforms (0 extra shaders!)
  const key = 'foliage-wind-react-v3';
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') prevCompile.call(mat, shader, renderer);
    shader.uniforms.uWindTime = windUniform;
    shader.uniforms.uPlayerPos = playerUniform || { value: new THREE.Vector4(-999, -999, 0, 0) };
    shader.uniforms.uPlayerVel = playerVelUniform || { value: new THREE.Vector3(0, 0, 0) };
    shader.uniforms.uFoliageImpulse = impulseUniform || { value: new THREE.Vector4(-999, -999, 0, 0) };
    shader.uniforms.uWindHeight = { value: height };
    shader.uniforms.uWindAmp = { value: amp };
    shader.uniforms.uWindFreq = { value: freq };
    shader.uniforms.uReactive = { value: reactive ? 1.0 : 0.0 };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'uniform float uWindTime;',
          'uniform vec4 uPlayerPos;',
          'uniform vec3 uPlayerVel;',
          'uniform vec4 uFoliageImpulse;',
          'uniform float uWindHeight;',
          'uniform float uWindAmp;',
          'uniform float uWindFreq;',
          'uniform float uReactive;',
        ].join('\n')
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '#ifdef USE_INSTANCING',
          '  vec4 wPosWind = modelMatrix * instanceMatrix * vec4(transformed, 1.0);',
          '#else',
          '  vec4 wPosWind = modelMatrix * vec4(transformed, 1.0);',
          '#endif',
          'float wH = clamp(position.y / max(uWindHeight, 0.001), 0.0, 1.0);',
          'float wBend = wH * wH;',
          'float wGust = 0.78 + 0.36 * sin(uWindTime * 0.55 - wPosWind.x * 0.28 + wPosWind.z * 0.16);',
          'float wWave = (sin(uWindTime * uWindFreq + wPosWind.x * 1.45 + wPosWind.z * 0.95)',
          '            + 0.42 * sin(uWindTime * (uWindFreq * 1.73) - wPosWind.x * 2.25 + wPosWind.z * 1.35)) * wGust;',
          'transformed.x += wWave * uWindAmp * wBend;',
          'transformed.z += wWave * (uWindAmp * 0.38) * wBend;',
          'if (uReactive > 0.5) {',
          '  vec3 toBlade = wPosWind.xyz - uPlayerPos.xyz;',
          '  float distXZ = length(vec2(toBlade.x, toBlade.z * 1.15));',
          '  float vGate = 1.0 - smoothstep(0.18, 1.05, abs(toBlade.y));',
          '  float wakeBoost = clamp(0.65 + uPlayerPos.w * 0.32 + uPlayerVel.z * 0.42, 0.65, 1.85);',
          '  float push = (1.0 - smoothstep(0.06, 1.18, distXZ)) * vGate * wakeBoost;',
          '  vec2 pDir = normalize(vec2(toBlade.x, toBlade.z) + vec2(0.0001, 0.0001));',
          '  // Velocity-reactive spring bend + lively trailing meadow rustle!',
          '  float velLean = clamp(uPlayerVel.x * 0.17, -0.34, 0.34);',
          '  float springHarm = sin(uWindTime * 16.0 - distXZ * 5.5 + wPosWind.x * 7.0) * 0.045 * uPlayerVel.z;',
          '  transformed.x += (pDir.x * 0.24 + velLean + springHarm) * push * wBend;',
          '  transformed.z += (pDir.y * 0.20 + springHarm * 0.4) * push * wBend;',
          '  transformed.y += (-0.052 + clamp(uPlayerVel.y * 0.028, -0.024, 0.044)) * push * wBend;',
          '  // Ground-Pound radial turf shockwave rustle (0 draw calls, decays smoothly over ~0.55s!)',
          '  if (uFoliageImpulse.w > 0.01) {',
          '    vec3 toImp = wPosWind.xyz - uFoliageImpulse.xyz;',
          '    float impDist = length(vec2(toImp.x, toImp.z * 1.1));',
          '    float impVGate = 1.0 - smoothstep(0.25, 1.45, abs(toImp.y));',
          '    float waveFront = (1.0 - uFoliageImpulse.w) * 2.8;',
          '    float ringEnv = exp(-pow((impDist - waveFront) * 1.6, 2.0)) * (1.0 - smoothstep(0.0, 3.2, impDist));',
          '    float impAmp = ringEnv * impVGate * uFoliageImpulse.w * 0.36;',
          '    vec2 impDir = normalize(vec2(toImp.x, toImp.z) + vec2(0.0001, 0.0001));',
          '    transformed.x += impDir.x * impAmp * wBend;',
          '    transformed.z += impDir.y * impAmp * 0.72 * wBend;',
          '    transformed.y -= impAmp * 0.28 * wBend;',
          '  }',
          '}',
        ].join('\n')
      );
  };
  mat.customProgramCacheKey = () => {
    const base = typeof prevCacheKey === 'function' ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${key}` : key;
  };
  mat.needsUpdate = true;
}

// ---- Alpine Prototype Material Enhancement ----------------------------------

function applyWorldSpaceTerracottaUv(mat: THREE.MeshStandardMaterial): void {
  const key = 'world-terracotta-uv-v1';
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') prevCompile.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      [
        '#include <uv_vertex>',
        '#ifdef USE_INSTANCING',
        '  vec4 wSlabPos = modelMatrix * instanceMatrix * vec4( position, 1.0 );',
        '  vec3 wSlabNrm = abs( normalize( mat3( modelMatrix * instanceMatrix ) * normal ) );',
        '#else',
        '  vec4 wSlabPos = modelMatrix * vec4( position, 1.0 );',
        '  vec3 wSlabNrm = abs( normalize( mat3( modelMatrix ) * normal ) );',
        '#endif',
        'vec2 wSlabUv = wSlabNrm.x > 0.65 ? wSlabPos.zy : wSlabPos.xy;',
        '#ifdef USE_MAP',
        '  vMapUv = wSlabUv;',
        '#endif',
        '#ifdef USE_NORMALMAP',
        '  vNormalMapUv = wSlabUv;',
        '#endif',
        '#ifdef USE_ROUGHNESSMAP',
        '  vRoughnessMapUv = wSlabUv;',
        '#endif',
      ].join('\n')
    );
  };
  mat.customProgramCacheKey = () => {
    const base = typeof prevCacheKey === 'function' ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${key}` : key;
  };
  mat.needsUpdate = true;
}

function enhanceTerrainPrototype(
  proto: THREE.Group | null | undefined,
  kind: 'grass' | 'zigzag' | 'deep' | 'slab' | 'inlay',
  textures: ClayTextures,
  waterGapUniforms: WaterGapUniforms
): THREE.Group | null {
  if (!proto) return null;
  proto.traverse((child: any) => {
    if (!child.isMesh) return;
    const geom = child.geometry as THREE.BufferGeometry;
    promoteBakedAoAttribute(geom);
    const hasColor = Boolean(geom?.attributes?.color);
    const origMat = child.material as THREE.MeshStandardMaterial | undefined;

    let mat: THREE.MeshStandardMaterial;
    if (kind === 'grass') {
      const hasTurfMap = Boolean(textures.grassTurfAlbedo);
      mat = new THREE.MeshStandardMaterial({
        // Calibrated sunlit neutral-lime tint when Nano Banana 3 turf albedo is bound (never double-darkened!)
        color: new THREE.Color(hasTurfMap ? '#EEFFE0' : '#6EC034'),
        map: textures.grassTurfAlbedo || null,
        normalMap: textures.grassTurfNormal || textures.clayNormal || null,
        normalScale: new THREE.Vector2(hasTurfMap ? 0.52 : 0.42, hasTurfMap ? 0.52 : 0.42),
        roughnessMap: textures.grassTurfRough || textures.grassRoughMap || textures.clayRoughMap || null,
        roughness:
          textures.grassTurfRough || textures.grassRoughMap || textures.clayRoughMap ? 1.0 : 0.62,
        metalness: 0.0,
        vertexColors: hasColor,
        envMapIntensity: 0.34,
      });
      applyGrassClayVariation(mat, waterGapUniforms);
      applyWonderStylizedShading(mat, {
        wrap: 0.34,
        shadowTint: '#55C4E8',
        shadowTintStrength: 0.16,
        rimColor: '#FFF7C8',
        coolRimColor: '#8AE4FF',
        rimStrength: 0.24,
        rimPower: 2.7,
        bottomBounceColor: '#66C84E',
        bottomBounceStrength: 0.05,
        dappledLight: 0.075,
      });
    } else {
      const hasClayMap = Boolean(textures.terracottaAlbedo);
      const defaultCol = kind === 'zigzag' ? '#DF9356' : '#CC804B';
      // For dirt_stone_inlay (which bakes slate cobble hues into COLOR_0), use bright neutral tint + normal/rough
      // so slate cobbles stay cool grey-blue while terracotta clay masonry reads rich & tactile!
      const useClayAlbedo = hasClayMap && kind !== 'inlay';
      const baseCol = useClayAlbedo
        ? new THREE.Color(kind === 'zigzag' ? '#FFF6EC' : '#F4E5D8')
        : origMat?.color
          ? origMat.color.clone()
          : new THREE.Color(defaultCol);
      mat = new THREE.MeshStandardMaterial({
        color: baseCol,
        map: useClayAlbedo ? textures.terracottaAlbedo : null,
        vertexColors: hasColor,
        normalMap: textures.terracottaNormal || textures.clayNormal || null,
        normalScale: new THREE.Vector2(hasClayMap ? 0.44 : 0.32, hasClayMap ? 0.44 : 0.32),
        roughnessMap: textures.terracottaRough || textures.clayRoughMap || null,
        roughness: textures.terracottaRough || textures.clayRoughMap ? 1.0 : 0.62,
        metalness: 0.0,
        envMapIntensity: 0.58,
      });
      // World-space XY UV projection on dirt_slab_wide guarantees square terracotta bricks at ANY stretch width!
      if (kind === 'slab' && useClayAlbedo) {
        applyWorldSpaceTerracottaUv(mat);
      }
      applyWetSplashZoneGloss(mat, waterGapUniforms);
      applyWonderStylizedShading(mat, {
        wrap: 0.32,
        shadowTint: '#64B2EC',
        shadowTintStrength: 0.18,
        rimColor: '#FFE8B8',
        coolRimColor: '#8ED0FF',
        rimStrength: 0.21,
        rimPower: 2.9,
        bottomBounceColor: '#C87E4E',
        bottomBounceStrength: 0.06,
      });
    }
      child.material = mat;
      if (origMat && origMat !== mat) origMat.dispose();
    });
  return proto;
}

function enhanceCloudPrototype(proto: THREE.Group | null | undefined): THREE.Group | null {
  if (!proto) return null;
  // Warm sunlit cream-white top -> pastel sky-periwinkle underside (Super Mario Bros. Wonder cumulus!)
  const topCol = new THREE.Color('#FFFDF5');
  const botCol = new THREE.Color('#B8CEF8');
  const tmpCol = new THREE.Color();

  proto.traverse((child: any) => {
    if (!child.isMesh) return;
    const geom = child.geometry as THREE.BufferGeometry;
    if (geom?.attributes?.normal) {
      const normAttr = geom.attributes.normal;
      const colors = new Float32Array(normAttr.count * 3);
      for (let i = 0; i < normAttr.count; i++) {
        const t = clamp(normAttr.getY(i) * 0.5 + 0.52, 0, 1);
        tmpCol.copy(botCol).lerp(topCol, t * t);
        colors[i * 3] = tmpCol.r;
        colors[i * 3 + 1] = tmpCol.g;
        colors[i * 3 + 2] = tmpCol.b;
      }
      geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    const cloudMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#FFFFFF'),
      vertexColors: Boolean(geom?.attributes?.color),
      roughness: 0.86,
      metalness: 0.0,
      emissive: new THREE.Color('#88C8FA'),
      emissiveIntensity: 0.085,
      envMapIntensity: 0.38,
    });
    applyWonderStylizedShading(cloudMat, {
      wrap: 0.42,
      shadowTint: '#9EC2FA',
      shadowTintStrength: 0.20,
      rimColor: '#FFF6D4',
      coolRimColor: '#CBE6FF',
      rimStrength: 0.34,
      rimPower: 2.3,
      bottomBounceColor: '#A8D4FF',
      bottomBounceStrength: 0.08,
    });
    const prevMat = child.material;
    child.material = cloudMat;
    if (Array.isArray(prevMat)) prevMat.forEach((m: any) => m?.dispose?.());
    else prevMat?.dispose?.();
    child.castShadow = false;
    child.receiveShadow = false;
  });
  return proto;
}

function enhanceMountainPrototype(proto: THREE.Group | null | undefined): THREE.Group | null {
  if (!proto) return null;
  proto.traverse((child: any) => {
    if (!child.isMesh) return;
    promoteBakedAoAttribute(child.geometry);
    const hasColor = Boolean(child.geometry?.attributes?.color);
    const mats: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
    const upgraded = mats.map((m) => {
      const cloned: any = m ? m.clone() : new THREE.MeshStandardMaterial({ color: '#5C7C9C' });
      cloned.roughness = Math.max(0.72, cloned.roughness ?? 0.82);
      if (hasColor) cloned.vertexColors = true;
      cloned.flatShading = false;
      cloned.normalMap = null;
      cloned.metalness = 0.0;
      cloned.envMapIntensity = 0.55;
      applyWonderStylizedShading(cloned, {
        wrap: 0.28,
        shadowTint: '#7AB8F2',
        shadowTintStrength: 0.14,
        rimColor: '#FFF6DC',
        coolRimColor: '#A8DCFF',
        rimStrength: 0.16,
        rimPower: 3.0,
        bottomBounceStrength: 0.0,
      });
      cloned.needsUpdate = true;
      return cloned;
    });
    const prevMat = child.material;
    child.material = Array.isArray(child.material) ? upgraded : upgraded[0];
    if (Array.isArray(prevMat)) prevMat.forEach((m: any) => m?.dispose?.());
    else prevMat?.dispose?.();
  });
  return proto;
}

function applyWonderHillStripes(mat: THREE.MeshStandardMaterial): void {
  const key = 'wonder-hill-stripes-v1';
  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') prevCompile.call(mat, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHillLocalPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHillLocalPos = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHillLocalPos;')
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          '// Crisp Super Mario Bros. Wonder vertical scalloped stripes + sunlit crown lift',
          'float hAng = atan(vHillLocalPos.x, max(abs(vHillLocalPos.z), 0.12));',
          'float hStripe = smoothstep(-0.18, 0.18, sin(hAng * 10.0));',
          'vec3 hLight = vec3(1.10, 1.12, 0.94);',
          'vec3 hDeep = vec3(0.82, 0.95, 0.88);',
          'diffuseColor.rgb *= mix(hDeep, hLight, hStripe);',
          'float hCrown = smoothstep(0.15, 1.15, vHillLocalPos.y);',
          'diffuseColor.rgb *= mix(0.88, 1.06, hCrown);',
        ].join('\n')
      );
  };
  mat.customProgramCacheKey = () => {
    const base = typeof prevCacheKey === 'function' ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${key}` : key;
  };
  mat.needsUpdate = true;
}

function enhancePropPrototype(
  proto: THREE.Group | null | undefined,
  textures: ClayTextures,
  {
    windUniform = null,
    playerUniform = null,
    playerVelUniform = null,
    impulseUniform = null,
    windOpts = null,
    pbrKind = 'clay',
    usePbrAlbedo = false,
  }: {
    windUniform?: { value: number } | null;
    playerUniform?: { value: THREE.Vector4 } | null;
    playerVelUniform?: { value: THREE.Vector3 } | null;
    impulseUniform?: { value: THREE.Vector4 } | null;
    windOpts?: WindOptions | null;
    pbrKind?: 'clay' | 'wood' | 'stone' | 'foliage';
    usePbrAlbedo?: boolean;
  } = {}
): THREE.Group | null {
  if (!proto) return null;
  proto.traverse((child: any) => {
    if (!child.isMesh) return;
    promoteBakedAoAttribute(child.geometry);
    const hasColor = Boolean(child.geometry?.attributes?.color);
    const mats: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
    const upgraded = mats.map((m) => {
      const cloned: any = m ? m.clone() : new THREE.MeshStandardMaterial({ color: '#66C94F' });
      if (hasColor) cloned.vertexColors = true;
      const matTag = `${child.name || ''} ${cloned.name || ''}`.toLowerCase();
      const isGlossyOrMetal =
        (cloned.metalness ?? 0) > 0.25 ||
        (cloned.clearcoat ?? 0) > 0.3 ||
        matTag.includes('iron') ||
        matTag.includes('metal') ||
        matTag.includes('dew') ||
        matTag.includes('bead') ||
        matTag.includes('petal');

      if (!isGlossyOrMetal) {
        if (pbrKind === 'wood' && textures.carvedWoodNormal) {
          if (usePbrAlbedo && textures.carvedWoodAlbedo && !cloned.map) {
            cloned.map = textures.carvedWoodAlbedo;
            cloned.color?.set('#FFF6EA');
          }
          cloned.normalMap = textures.carvedWoodNormal;
          cloned.normalScale = new THREE.Vector2(0.38, 0.38);
          if (textures.carvedWoodRough) {
            cloned.roughnessMap = textures.carvedWoodRough;
            cloned.roughness = 1.0;
          }
        } else if (pbrKind === 'stone' && textures.mossyStoneNormal) {
          if (usePbrAlbedo && textures.mossyStoneAlbedo && !cloned.map) {
            cloned.map = textures.mossyStoneAlbedo;
            cloned.color?.set('#FFFDF6');
          }
          cloned.normalMap = textures.mossyStoneNormal;
          cloned.normalScale = new THREE.Vector2(0.42, 0.42);
          if (textures.mossyStoneRough) {
            cloned.roughnessMap = textures.mossyStoneRough;
            cloned.roughness = 1.0;
          }
        } else if (textures.clayNormal && !cloned.normalMap) {
          cloned.normalMap = textures.clayNormal;
          cloned.normalScale = new THREE.Vector2(0.18, 0.18);
        }
      }
      cloned.metalness = cloned.metalness ?? 0.0;
      cloned.roughness = cloned.roughness ?? 0.58;
      if (windUniform && windOpts) {
        applyFoliageWindSway(cloned, windUniform, playerUniform, playerVelUniform, impulseUniform, windOpts);
      }
      applyWonderStylizedShading(cloned, {
        wrap: 0.36,
        shadowTint: '#56BFE8',
        shadowTintStrength: 0.16,
        rimColor: '#FFF5C2',
        coolRimColor: '#90DCFF',
        rimStrength: 0.25,
        rimPower: 2.7,
        bottomBounceColor: '#72CF4A',
        bottomBounceStrength: 0.05,
      });
      return cloned;
    });
    const prevMat = child.material;
    child.material = Array.isArray(child.material) ? upgraded : upgraded[0];
    if (Array.isArray(prevMat)) prevMat.forEach((m: any) => m?.dispose?.());
    else prevMat?.dispose?.();
  });
  return proto;
}

// ---- Lightweight Fallback Factory (only if a .glb fails to load) ------------

function createFallbackModel(name: string): THREE.Group {
  const g = new THREE.Group();
  if (name.startsWith('grass_cap')) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 0.24, 1.5),
      new THREE.MeshStandardMaterial({ color: '#6EC034', roughness: 0.62 })
    );
    m.position.y = -0.11;
    g.add(m);
  } else if (name.startsWith('dirt_')) {
    const w = name === 'dirt_slab_wide' ? 1.98 : 0.98;
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.98, 1.42),
      new THREE.MeshStandardMaterial({ color: '#C77B4A', roughness: 0.72 })
    );
    m.position.y = -0.5;
    g.add(m);
  } else if (name.startsWith('mountain_')) {
    const rock = new THREE.Mesh(
      new THREE.ConeGeometry(0.95, 1.0, 7),
      new THREE.MeshStandardMaterial({ color: '#5C7C9C', flatShading: true })
    );
    rock.position.y = 0.5;
    g.add(rock);
  } else if (name === 'cloud_puff') {
    const mat = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.9 });
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), mat);
    s.scale.set(2.0, 0.9, 0.9);
    g.add(s);
  } else {
    const s = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.14, 0),
      new THREE.MeshStandardMaterial({ color: '#68CC4E', roughness: 0.7 })
    );
    s.position.y = 0.1;
    g.add(s);
  }
  return g;
}

// ---- Universal Static InstancedMesh Batcher ---------------------------------

const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();
const _tmpMat = new THREE.Matrix4();
const _whiteColor = new THREE.Color('#FFFFFF');

function composeMatrixInto(
  out: THREE.Matrix4,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.Matrix4 {
  _tmpPos.set(x, y, z);
  _tmpEuler.set(rx, ry, rz);
  _tmpQuat.setFromEuler(_tmpEuler);
  _tmpScale.set(sx, sy, sz);
  return out.compose(_tmpPos, _tmpQuat, _tmpScale);
}

function composeMatrix(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.Matrix4 {
  return composeMatrixInto(new THREE.Matrix4(), x, y, z, rx, ry, rz, sx, sy, sz);
}

interface InstanceBucket {
  modelKey: string;
  castShadow: boolean;
  receiveShadow: boolean;
  items: Array<{ matrix: THREE.Matrix4; color: THREE.Color | null; petalOnly: boolean }>;
  hasColor: boolean;
}

const SPATIAL_CHUNK_WIDTH = 14.8;
// Spatially chunk the heaviest bulk terrain/grass/foliage/tree models so off-screen Acts 3-5 are cleanly
// frustum-culled (<480K tris/frame!), while keeping sparse props unchunked (<110 draw calls!)
const CHUNKED_MODEL_KEYS = new Set<string>([
  'grass_cap_single',
  'grass_cap_left',
  'grass_cap_mid',
  'grass_cap_right',
  'dirt_zigzag_block',
  'dirt_deep_block',
  'dirt_slab_wide',
  'dirt_stone_inlay',
  'grass_tuft',
  'pine_tree',
  'tree_round_canopy',
  'meadow_bush',
  'flower_cluster',
  'hill_mound_striped',
]);

class ModelInstanceBatcher {
  private buckets = new Map<string, InstanceBucket>();
  private spatialChunking: boolean;

  constructor(spatialChunking = true) {
    this.spatialChunking = spatialChunking;
  }

  add(
    modelKey: string,
    matrix: THREE.Matrix4,
    {
      color = null,
      petalOnly = false,
      castShadow = true,
      receiveShadow = true,
    }: {
      color?: THREE.Color | null;
      petalOnly?: boolean;
      castShadow?: boolean;
      receiveShadow?: boolean;
    } = {}
  ): void {
    const useChunk = this.spatialChunking && CHUNKED_MODEL_KEYS.has(modelKey);
    // Align chunk seam at X = -3.6 (past the -3.33m left apron) so ALL of Screen 1 ([-3.33..+11.2)) lives in ONE chunk!
    const chunkTag = useChunk
      ? `|c${Math.floor((matrix.elements[12] + 3.6) / SPATIAL_CHUNK_WIDTH)}`
      : '';
    const bKey = `${modelKey}${chunkTag}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}`;
    let bucket = this.buckets.get(bKey);
    if (!bucket) {
      bucket = { modelKey, castShadow, receiveShadow, items: [], hasColor: false };
      this.buckets.set(bKey, bucket);
    }
    if (color) bucket.hasColor = true;
    bucket.items.push({ matrix, color, petalOnly });
  }

  build(
    parent: THREE.Object3D,
    models: Record<string, THREE.Group | null>,
    disposables: Disposable[]
  ): THREE.InstancedMesh[] {
    const created: THREE.InstancedMesh[] = [];
    for (const bucket of this.buckets.values()) {
      const { modelKey, castShadow, receiveShadow, items, hasColor } = bucket;
      if (items.length === 0) continue;

      let proto = models[modelKey];
      if (!proto) {
        proto = createFallbackModel(modelKey);
        models[modelKey] = proto;
      }
      proto.updateMatrixWorld(true);

      proto.traverse((child: any) => {
        if (!child.isMesh || !child.geometry) return;
        const localMat = child.matrixWorld.clone();
        const matName = `${child.name || ''} ${child.material?.name || ''}`.toLowerCase();
        const isPetalMesh =
          matName.includes('petal') ||
          matName.includes('flower') ||
          (child.material?.color &&
            child.material.color.r > 0.78 &&
            child.material.color.g > 0.78 &&
            child.material.color.b > 0.72 &&
            !matName.includes('center') &&
            !matName.includes('stem'));

        const inst = new THREE.InstancedMesh(child.geometry, child.material, items.length);
        inst.name = `Inst_${modelKey}_${child.name || 'mesh'}`;
        inst.castShadow = castShadow;
        inst.receiveShadow = receiveShadow;

        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          _tmpMat.multiplyMatrices(it.matrix, localMat);
          inst.setMatrixAt(i, _tmpMat);
          if (hasColor) {
            const useTint = it.color && (!it.petalOnly || isPetalMesh);
            inst.setColorAt(i, useTint && it.color ? it.color : _whiteColor);
          }
        }
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.computeBoundingSphere();

        parent.add(inst);
        created.push(inst);
        disposables.push(inst);
      });
    }
    return created;
  }
}

// ---- Floor Span & Gap Calculation -------------------------------------------

interface SpanInterval {
  a: number;
  b: number;
}

function computeGapIntervals(rawGaps: number[] | undefined, worldWPx: number): SpanInterval[] {
  const starts: number[] = [];
  if (Array.isArray(rawGaps)) {
    for (const g of rawGaps) {
      const gx = Number(g);
      if (Number.isFinite(gx) && gx >= 0 && gx < worldWPx) starts.push(gx);
    }
  }
  starts.sort((a, b) => a - b);
  const merged: SpanInterval[] = [];
  for (const gx of starts) {
    const a = clamp(gx, 0, worldWPx);
    const b = clamp(gx + FLOOR_GAP_W, 0, worldWPx);
    if (b <= a) continue;
    if (merged.length === 0) {
      merged.push({ a, b });
    } else {
      const prev = merged[merged.length - 1];
      if (a <= prev.b + 0.5) prev.b = Math.max(prev.b, b);
      else merged.push({ a, b });
    }
  }
  return merged;
}

function computeFloorSpans(gapIntervals: SpanInterval[], worldWPx: number): SpanInterval[] {
  const spans: SpanInterval[] = [];
  let cursor = 0;
  for (const gap of gapIntervals) {
    if (gap.a > cursor + 0.5) spans.push({ a: cursor, b: gap.a });
    cursor = Math.max(cursor, gap.b);
  }
  if (cursor < worldWPx - 0.5) spans.push({ a: cursor, b: worldWPx });

  const apronPx = 160;
  if (spans.length === 0) {
    spans.push({ a: -apronPx, b: 0 }, { a: worldWPx, b: worldWPx + apronPx });
  } else {
    if (spans[0].a <= 0.5) spans[0].a = -apronPx;
    else spans.unshift({ a: -apronPx, b: 0 });
    const last = spans[spans.length - 1];
    if (last.b >= worldWPx - 0.5) last.b = worldWPx + apronPx;
    else spans.push({ a: worldWPx, b: worldWPx + apronPx });
  }
  return spans;
}

// ---- Per-Brick Warm Variation & Valley Cool Atmosphere Tints ----------------

const BRICK_TONES = [0.945, 0.975, 1.005, 1.032, 1.055];
const VALLEY_COOL_ALPINE = new THREE.Color('#8FC4E8');

function computeBrickColor(
  seed: number,
  a: number,
  b: number,
  rowDarken = 1.0,
  valleyBlend = 0
): THREE.Color {
  const k = Math.min(BRICK_TONES.length - 1, Math.floor(hashUnit(seed, a, b) * BRICK_TONES.length));
  const f = BRICK_TONES[k] * rowDarken;
  const col = new THREE.Color(f, f, f);
  if (valleyBlend > 0) {
    col.lerp(VALLEY_COOL_ALPINE, valleyBlend);
  }
  return col;
}

function enqueueTerrainSpan(
  batcher: ModelInstanceBatcher,
  {
    x0,
    x1,
    topY,
    rows,
    zCenter,
    scaleZ,
    hasZigzagB,
    hasWideSlab,
    hasGrassMidB = false,
    hasStoneInlay = false,
    hasMossDrape = false,
    hasWonderFlora = false,
    seed,
    isFloor = true,
    castShadows = true,
    receiveShadows = true,
    scatterProps = true,
    valleyBlend = 0,
    excludeX = [],
    deepBatcher = null,
    contactAoSpecs = null,
  }: {
    x0: number;
    x1: number;
    topY: number;
    rows: number;
    zCenter: number;
    scaleZ: number;
    hasZigzagB: boolean;
    hasWideSlab: boolean;
    hasGrassMidB?: boolean;
    hasStoneInlay?: boolean;
    hasMossDrape?: boolean;
    hasWonderFlora?: boolean;
    seed: number;
    isFloor?: boolean;
    castShadows?: boolean;
    receiveShadows?: boolean;
    scatterProps?: boolean;
    valleyBlend?: number;
    excludeX?: Array<{ x0: number; x1: number }>;
    deepBatcher?: ModelInstanceBatcher | null;
    contactAoSpecs?: ContactAoSpec[] | null;
  }
): void {
  const spanW = x1 - x0;
  if (spanW <= 0.02) return;

  const nCols = Math.max(1, Math.round(spanW));
  const colW = spanW / nCols;
  // Offset grass cap downward by its +0.045m domed peak so the highest rendered turf pixel matches Rapier3D's topY 1:1!
  const capY = topY - GRASS_CAP_TOP_OFFSET;
  const blockTopY = capY - 0.04;
  const floorGroundY = wy(FLOOR_Y);
  const capColor =
    valleyBlend > 0 ? new THREE.Color('#FFFFFF').lerp(VALLEY_COOL_ALPINE, valleyBlend) : null;

  for (let ci = 0; ci < nCols; ci++) {
    const cx = x0 + (ci + 0.5) * colW;
    let capName = 'grass_cap_single';
    if (nCols > 1) {
      if (ci === 0) capName = 'grass_cap_left';
      else if (ci === nCols - 1) capName = 'grass_cap_right';
      else capName = 'grass_cap_mid';
    }
    // Elevated platforms cast crisp grass-overhang shadows onto the floor below;
    // floor-level caps sit at ground bottom and share the castShadow=0 bucket (-5 draw calls, -70K shadow tris!)
    batcher.add(capName, composeMatrix(cx, capY, zCenter, 0, 0, 0, colW, 1, scaleZ), {
      color: capColor,
      castShadow: castShadows && !isFloor,
      receiveShadow: receiveShadows,
    });

    // Keep one-sided sculpted chevron relief facing +Z toward the camera; use subtle depth-scale + hue variation!
    const zigKey = 'dirt_zigzag_block';
    const zigScaleZ = scaleZ * (0.985 + hashUnit(seed, ci, 577) * 0.03);
    const zJit = (hashUnit(seed, ci, 602) - 0.5) * 0.028;
    const tilt = (hashUnit(seed, ci, 603) - 0.5) * 0.014;
    batcher.add(zigKey, composeMatrix(cx, blockTopY, zCenter + zJit, 0, 0, tilt, colW, 1, zigScaleZ), {
      color: computeBrickColor(seed, ci, 601, 1.0, valleyBlend),
      castShadow: castShadows && !isFloor && blockTopY > floorGroundY + 0.05,
      receiveShadow: receiveShadows,
    });

    // Living grass-to-dirt seam: hanging mossy roots tucked strictly snug under Row 0 grass overhang lip
    if (
      hasMossDrape &&
      valleyBlend === 0 &&
      scatterProps &&
      (nCols <= 2 || (ci > 0 && ci < nCols - 1)) &&
      hashUnit(seed, ci, 619) > 0.68
    ) {
      const mx = cx + (hashUnit(seed, ci, 621) - 0.5) * colW * 0.34;
      const mz = zCenter + 0.68 * scaleZ;
      const ms = 0.82 + hashUnit(seed, ci, 627) * 0.32;
      batcher.add('cliff_moss_drape', composeMatrix(mx, capY - 0.09, mz, 0, 0, 0, ms, ms, ms), {
        castShadow: false,
        receiveShadow: true,
      });
    }
  }

  const enqueueBrick = (
    key: string,
    cx: number,
    rowY: number,
    sx: number,
    idx: number,
    rowDarken: number,
    rowCastShadow: boolean,
    targetBatcher: ModelInstanceBatcher = batcher
  ) => {
    // Mix ~22% sculpted river-cobble stone inlay blocks into foreground deep dirt rows!
    const useInlay =
      key === 'dirt_deep_block' &&
      hasStoneInlay &&
      valleyBlend === 0 &&
      sx >= 0.85 &&
      sx <= 1.15 &&
      hashUnit(seed, idx, 719) < 0.23;
    const finalKey = useInlay ? 'dirt_stone_inlay' : key;
    const zJit = (hashUnit(seed, idx, 702) - 0.5) * 0.028;
    const tilt = (hashUnit(seed, idx, 703) - 0.5) * 0.014;
    // Keep one-sided sculpted clay relief facing +Z toward the camera; vary depth-scale & color subtly instead!
    const brickScaleZ = scaleZ * (0.985 + hashUnit(seed, idx, 704) * 0.03);
    targetBatcher.add(finalKey, composeMatrix(cx, rowY, zCenter + zJit, 0, 0, tilt, sx, 1, brickScaleZ), {
      color: computeBrickColor(seed, idx, 701, rowDarken, valleyBlend),
      castShadow: rowCastShadow,
      receiveShadow: receiveShadows,
    });
  };

  for (let r = 1; r < rows; r++) {
    const rowY = blockTopY - r;
    const rowDarken = Math.max(0.76, 1.0 - r * 0.055);
    const isSlabRow = r % 2 === 1 && nCols >= 2;
    const isStaggeredRow = r % 2 === 0 && nCols >= 2;
    // Row 0 zigzag bricks & grass caps cast crisp platform shadows; lower rows (r >= 1) merge cleanly into castShadow=0 buckets (-6 calls!)
    const rowCastShadow = false;

    if (isFloor && r >= 3) {
      // Deep portrait-only subterranean masonry (rows 4..6): routed to PortraitSubterraneanMasonry (culled on landscape desktop!)
      const subTarget = deepBatcher || batcher;
      const stride = 6;
      const offset = r % 2 === 0 ? 1 : 0;
      let ci = 0;
      if (offset > 0 && nCols > 2) {
        enqueueBrick('dirt_slab_wide', x0 + colW, rowY, colW, r * 47, rowDarken, false, subTarget);
        ci = 2;
      }
      while (ci < nCols) {
        const take = Math.min(stride, nCols - ci);
        const cx = x0 + (ci + take * 0.5) * colW;
        if (hasWideSlab && take >= 2) {
          enqueueBrick('dirt_slab_wide', cx, rowY, (take * colW) * 0.5, r * 47 + ci + 1, rowDarken, false, subTarget);
        } else {
          enqueueBrick('dirt_deep_block', cx, rowY, take * colW, r * 47 + ci + 1, rowDarken, false, subTarget);
        }
        ci += take;
      }
    } else if (isSlabRow) {
      let ci = 0;
      if (nCols >= 3 && hashUnit(seed, r, 503) > 0.5) {
        enqueueBrick('dirt_deep_block', x0 + 0.5 * colW, rowY, colW, r * 41, rowDarken, rowCastShadow);
        ci = 1;
      }
      while (ci < nCols) {
        if (ci + 1 < nCols) {
          enqueueBrick(
            hasWideSlab ? 'dirt_slab_wide' : 'dirt_deep_block',
            x0 + (ci + 1) * colW,
            rowY,
            hasWideSlab ? colW : colW * 2,
            r * 41 + ci + 1,
            rowDarken,
            rowCastShadow
          );
          ci += 2;
        } else {
          enqueueBrick('dirt_deep_block', x0 + (ci + 0.5) * colW, rowY, colW, r * 41 + ci + 1, rowDarken, rowCastShadow);
          ci += 1;
        }
      }
    } else if (isStaggeredRow) {
      const halfW = colW * 0.5;
      enqueueBrick('dirt_deep_block', x0 + halfW * 0.5, rowY, halfW, r * 37, rowDarken, rowCastShadow);
      for (let ci = 0; ci < nCols - 1; ci++) {
        enqueueBrick('dirt_deep_block', x0 + halfW + (ci + 0.5) * colW, rowY, colW, r * 37 + ci + 1, rowDarken, rowCastShadow);
      }
      enqueueBrick('dirt_deep_block', x1 - halfW * 0.5, rowY, halfW, r * 37 + nCols, rowDarken, rowCastShadow);
    } else {
      for (let ci = 0; ci < nCols; ci++) {
        enqueueBrick('dirt_deep_block', x0 + (ci + 0.5) * colW, rowY, colW, r * 43 + ci, rowDarken, rowCastShadow);
      }
    }
  }

  if (scatterProps) {
    enqueueSurfaceProps(batcher, {
      x0,
      x1,
      topY,
      zCenter,
      scaleZ,
      seed,
      isFloor,
      castShadows,
      hasWonderFlora,
      excludeX,
      contactAoSpecs,
    });
  }
}

// ---- Deterministic Instanced Surface Flora ----------------------------------

const DAISY_YELLOW = new THREE.Color('#FFE04A');
const DAISY_CORAL = new THREE.Color('#FF8678');

export interface PropExclusionInterval {
  x0: number;
  x1: number;
}

/**
 * Pure physics-aligned X exclusion intervals for foreground floor surface flora/bushes/tufts.
 * Exported so automated zero-overlap physics tests can assert 1:1 surface clearances.
 */
export function computeFloorPropExclusions(level: Partial<LevelData> | null | undefined): PropExclusionInterval[] {
  const exclusions: PropExclusionInterval[] = [
    // Act 1 wooden signpost landmark behind spawn
    { x0: wx(54) - 0.48, x1: wx(54) + 0.48 },
  ];
  for (const p of level?.platforms || []) {
    const px0 = wx(Number(p.x ?? 0));
    const pw = Math.max(1, Math.round(Number(p.tile_width ?? 1)));
    // Accounts for ±0.106m grass-cap overhang + flora radius
    exclusions.push({ x0: px0 - 0.24, x1: px0 + pw + 0.24 });
  }
  for (const bp of [
    ...(level?.bouncepads_small || []),
    ...(level?.bouncepads_medium || []),
    ...(level?.bouncepads_high || []),
  ]) {
    const cx = wx(Number(bp.x ?? 0) + 24);
    exclusions.push({ x0: cx - 0.50, x1: cx + 0.50 });
  }
  for (const bud of level?.wonder_buds || []) {
    const cx = wx(Number(bud.x ?? 0) + 11);
    exclusions.push({ x0: cx - 0.40, x1: cx + 0.40 });
  }
  for (const cp of level?.checkpoints || []) {
    if (Number(cp.y ?? FLOOR_Y) >= FLOOR_Y - 12) {
      const cx = wx(Number(cp.x ?? 0));
      exclusions.push({ x0: cx - 0.44, x1: cx + 0.44 });
    }
  }
  for (const lad of level?.ladders || []) {
    const cx = wx(Number(lad.x ?? 0) + 8);
    exclusions.push({ x0: cx - 0.36, x1: cx + 0.36 });
  }
  for (const v of level?.vines || []) {
    const cx = wx(Number(v.x ?? 0) + 8);
    exclusions.push({ x0: cx - 0.32, x1: cx + 0.32 });
  }
  for (const r of level?.ropes || []) {
    const cx = wx(Number(r.x ?? 0) + 8);
    exclusions.push({ x0: cx - 0.32, x1: cx + 0.32 });
  }
  // Keep floor-level health stars, Whimsy Flower, and low coins strictly clear of bushes & tall flora
  for (const s of [
    ...(level?.star_yellows || []),
    ...(level?.star_greens || []),
    ...(level?.star_reds || []),
  ]) {
    if (Number(s.y ?? 0) >= FLOOR_Y - 56) {
      const cx = wx(Number(s.x ?? 0) + 8);
      exclusions.push({ x0: cx - 0.52, x1: cx + 0.52 });
    }
  }
  if (level?.wonder_flower && Number(level.wonder_flower.y ?? 0) >= FLOOR_Y - 56) {
    const cx = wx(Number(level.wonder_flower.x ?? 0) + 13);
    exclusions.push({ x0: cx - 0.52, x1: cx + 0.52 });
  }
  for (const c of level?.coins || []) {
    if (Number(c.y ?? 0) >= FLOOR_Y - 40) {
      const cx = wx(Number(c.x ?? 0) + 8);
      exclusions.push({ x0: cx - 0.32, x1: cx + 0.32 });
    }
  }
  return exclusions;
}

/**
 * Pure physics-aligned X exclusion intervals for decorative flora/bushes/tufts atop a solid platform.
 * Keeps adjacent taller walls, bridge anchor posts, vines/ropes, checkpoints & low stars 100% overlap-free.
 */
export function computePlatformPropExclusions(
  level: Partial<LevelData> | null | undefined,
  platformIndex: number
): PropExclusionInterval[] {
  const platforms = level?.platforms || [];
  const p = platforms[platformIndex];
  if (!p) return [];
  const px0 = wx(Number(p.x ?? 0));
  const tw = Math.max(1, Math.round(Number(p.tile_width ?? 1)));
  const th = Math.max(1, Math.round(Number(p.tile_height ?? 2)));
  const px1 = px0 + tw;
  const pTopPx = platformTopY(th);
  const exclusions: PropExclusionInterval[] = [];

  // 1. Adjacent taller platforms whose brick wall + grass-cap overhang border this platform
  for (let j = 0; j < platforms.length; j++) {
    if (j === platformIndex) continue;
    const o = platforms[j];
    if (!o) continue;
    const oth = Math.max(1, Math.round(Number(o.tile_height ?? 2)));
    const oTopPx = platformTopY(oth);
    if (oTopPx >= pTopPx) continue; // only exclude taller neighbors
    const ox0 = wx(Number(o.x ?? 0));
    const ox1 = ox0 + Math.max(1, Math.round(Number(o.tile_width ?? 1)));
    if (Math.abs(ox1 - px0) <= 0.36) {
      exclusions.push({ x0: px0 - 0.12, x1: px0 + 0.36 });
    }
    if (Math.abs(ox0 - px1) <= 0.36) {
      exclusions.push({ x0: px1 - 0.36, x1: px1 + 0.12 });
    }
  }

  // 2. Suspension bridge end posts & anchor brackets resting on this platform top
  for (const b of level?.bridges || []) {
    if (!b) continue;
    const byPx = Number(b.y ?? FLOOR_Y);
    if (Math.abs(byPx - pTopPx) > 18) continue;
    const bx0 = wx(Number(b.x ?? 0));
    const bx1 = wx(Number(b.x ?? 0) + Math.max(1, Number(b.brick_count ?? 5)) * 16);
    if (bx0 >= px0 - 0.25 && bx0 <= px1 + 0.25) {
      exclusions.push({ x0: bx0 - 0.42, x1: bx0 + 0.42 });
    }
    if (bx1 >= px0 - 0.25 && bx1 <= px1 + 0.25) {
      exclusions.push({ x0: bx1 - 0.42, x1: bx1 + 0.42 });
    }
  }

  // 3. Vines & ropes anchored to the front edge of this platform
  for (const cl of [...(level?.vines || []), ...(level?.ropes || [])]) {
    const cx = wx(Number(cl.x ?? 0) + 8);
    if (cx >= px0 - 0.2 && cx <= px1 + 0.2 && Math.abs(Number(cl.y ?? 0) - pTopPx) <= 16) {
      exclusions.push({ x0: cx - 0.34, x1: cx + 0.34 });
    }
  }

  // 4. Checkpoints seated on this platform top
  for (const cp of level?.checkpoints || []) {
    const cx = wx(Number(cp.x ?? 0));
    if (cx >= px0 - 0.15 && cx <= px1 + 0.15 && Math.abs(Number(cp.y ?? FLOOR_Y) - pTopPx) <= 16) {
      exclusions.push({ x0: cx - 0.46, x1: cx + 0.46 });
    }
  }

  // 5. Low-hovering health stars, Whimsy Seed & collectibles right above this platform top
  const platformHoverItems: Array<{ cx: number; yPx: number; pad: number }> = [];
  for (const s of [
    ...(level?.star_yellows || []),
    ...(level?.star_greens || []),
    ...(level?.star_reds || []),
  ]) {
    platformHoverItems.push({ cx: wx(Number(s.x ?? 0) + 8), yPx: Number(s.y ?? 0), pad: 0.56 });
  }
  if (level?.wonder_seed) {
    platformHoverItems.push({
      cx: wx(Number(level.wonder_seed.x ?? 0) + 12),
      yPx: Number(level.wonder_seed.y ?? 0),
      pad: 0.56,
    });
  }
  for (const item of platformHoverItems) {
    if (item.cx >= px0 - 0.2 && item.cx <= px1 + 0.2 && item.yPx >= pTopPx - 64 && item.yPx <= pTopPx + 8) {
      exclusions.push({ x0: item.cx - item.pad, x1: item.cx + item.pad });
    }
  }

  return exclusions;
}

function enqueueSurfaceProps(
  batcher: ModelInstanceBatcher,
  {
    x0,
    x1,
    topY,
    zCenter,
    scaleZ,
    seed,
    isFloor,
    castShadows,
    hasWonderFlora = false,
    excludeX = [],
    contactAoSpecs = null,
  }: {
    x0: number;
    x1: number;
    topY: number;
    zCenter: number;
    scaleZ: number;
    seed: number;
    isFloor: boolean;
    castShadows: boolean;
    hasWonderFlora?: boolean;
    excludeX?: Array<{ x0: number; x1: number }>;
    contactAoSpecs?: ContactAoSpec[] | null;
  }
): void {
  const margin = isFloor ? 0.28 : 0.22;
  const usableW = x1 - x0 - margin * 2;
  if (usableW <= 0.08) return;
  const halfDepth = 0.62 * scaleZ;
  const isExcludedX = (x: number, pad = 0.08): boolean => {
    for (let i = 0; i < excludeX.length; i++) {
      if (x + pad >= excludeX[i].x0 && x - pad <= excludeX[i].x1) return true;
    }
    return false;
  };

  // 1. Lush multi-bloom flower clusters, dewdrop clovers, mushrooms & pebbles
  // Pushed strictly BEHIND Mango's walkable front corridor (Z <= -0.32) and strictly ON solid grass turf!
  const step = isFloor ? 0.58 : 0.52;
  const slots = Math.max(1, Math.floor(usableW / step));
  for (let s = 0; s < slots; s++) {
    if (hashUnit(seed, s, 11) < 0.28) continue;
    const jitterX = (hashUnit(seed, s, 17) - 0.5) * step * 0.55;
    const px = clamp(x0 + margin + ((s + 0.5) * usableW) / slots + jitterX, x0 + margin, x1 - margin);
    if (isExcludedX(px, 0.16)) continue;
    const pz = zCenter - halfDepth * (0.54 + hashUnit(seed, s, 29) * 0.36);

    const hKind = hashUnit(seed, s, 37);
    const yaw = hashUnit(seed, s, 41) * Math.PI * 2;
    const sc = 0.84 + hashUnit(seed, s, 43) * 0.34;

    if (hasWonderFlora && hKind < 0.24) {
      // Multi-bloom Whimsy flower & clover patch (pink/butter/sky blossoms!)
      batcher.add('flower_cluster', composeMatrix(px, topY + 0.002, pz, 0, yaw, 0, sc * 0.90, sc * 0.90, sc * 0.90), {
        castShadow: false,
        receiveShadow: true,
      });
    } else if (hKind < 0.46) {
      const ht = hashUnit(seed, s, 47);
      const daisyCol = ht > 0.67 ? DAISY_CORAL : ht > 0.34 ? DAISY_YELLOW : null;
      batcher.add('daisy', composeMatrix(px, topY + 0.004, pz, 0, yaw, 0, sc, sc, sc), {
        color: daisyCol,
        petalOnly: true,
        castShadow: false,
        receiveShadow: true,
      });
    } else if (hasWonderFlora && hKind < 0.58) {
      // Glossy ceramic dewdrop clover leaf tucked near sunlit grass edges
      batcher.add('dewdrop_leaf', composeMatrix(px, topY + 0.004, pz, 0, yaw, 0, sc * 1.10, sc * 1.10, sc * 1.10), {
        castShadow: false,
        receiveShadow: true,
      });
    } else if (hKind < 0.85) {
      const mKey = hKind < 0.72 ? 'mushroom_tan' : 'mushroom_red';
      batcher.add(mKey, composeMatrix(px, topY + 0.004, pz, 0, yaw, 0, sc, sc, sc), {
        castShadow: false,
        receiveShadow: true,
      });
      if (contactAoSpecs) {
        contactAoSpecs.push({
          x: px,
          y: sampleGrassCapWorldTopY(topY, pz, zCenter, scaleZ) + 0.012,
          z: pz,
          rx: 0.19 * sc,
          rz: 0.17 * sc,
          strength: 0.36,
          isPill: false,
        });
      }
      if (hashUnit(seed, s, 59) > 0.52) {
        const bx = clamp(px + 0.14, x0 + margin, x1 - margin);
        if (!isExcludedX(bx, 0.14)) {
          const bs = sc * 0.6;
          batcher.add(mKey, composeMatrix(bx, topY + 0.004, pz + 0.06, 0, yaw + 1.15, 0, bs, bs, bs), {
            castShadow: false,
            receiveShadow: true,
          });
        }
      }
    } else {
      batcher.add('pebble', composeMatrix(px, topY + 0.004, pz, 0, yaw, 0, sc, sc, sc), {
        castShadow: false,
        receiveShadow: true,
      });
    }
  }

  // 1b. Chunky pastel meadow bushes softening rear -Z cliff shoulders
  // Strictly inset from waterfall/platform edges (0.56m margin > 0.48m bush radius) & seated 100% on turf!
  const bushMargin = 0.56;
  const bushUsableW = x1 - x0 - bushMargin * 2;
  if (hasWonderFlora && bushUsableW >= 0.40) {
    const bushStep = isFloor ? 2.45 : 1.95;
    const bushSlots = Math.max(1, Math.floor(bushUsableW / bushStep));
    for (let bi = 0; bi < bushSlots; bi++) {
      if (hashUnit(seed, bi, 311) < 0.34) continue;
      const bx = clamp(
        x0 + bushMargin + ((bi + 0.5) * bushUsableW) / bushSlots + (hashUnit(seed, bi, 317) - 0.5) * 0.42,
        x0 + bushMargin,
        x1 - bushMargin
      );
      if (isExcludedX(bx, 0.48)) continue;
      const bz = clamp(zCenter - halfDepth * (0.74 + hashUnit(seed, bi, 331) * 0.14), zCenter - 0.62, -0.44);
      const bs = (isFloor ? 0.84 : 0.70) + hashUnit(seed, bi, 337) * 0.26;
      batcher.add('meadow_bush', composeMatrix(bx, topY, bz, 0, hashUnit(seed, bi, 347) * Math.PI * 2, 0, bs, bs * 0.94, bs), {
        castShadow: false,
        receiveShadow: true,
      });
      if (contactAoSpecs) {
        contactAoSpecs.push({
          x: bx,
          y: sampleGrassCapWorldTopY(topY, bz, zCenter, scaleZ) + 0.012,
          z: bz,
          rx: 0.44 * bs,
          rz: 0.36 * bs,
          strength: 0.34,
          isPill: false,
        });
      }
    }
  }

  // 2. Crisp instanced grass tufts strictly behind Mango's corridor or inset cleanly on the front turf rim!
  const tuftMargin = isFloor ? 0.22 : 0.18;
  const tuftW = x1 - x0 - tuftMargin * 2;
  if (tuftW <= 0.05) return;
  const tuftStep = 0.32;
  const tuftSlots = Math.max(2, Math.floor(tuftW / tuftStep));
  const ty = topY;

  for (let s = 0; s < tuftSlots; s++) {
    const baseX = x0 + tuftMargin + ((s + 0.5) * tuftW) / tuftSlots;
    if (hashUnit(seed, s, 211) > 0.28) {
      const px = clamp(baseX + (hashUnit(seed, s, 223) - 0.5) * tuftStep * 0.68, x0 + tuftMargin, x1 - tuftMargin);
      if (!isExcludedX(px, 0.14)) {
        const pz = zCenter - halfDepth * (0.56 + hashUnit(seed, s, 227) * 0.34);
        const sc = 0.92 + hashUnit(seed, s, 233) * 0.36;
        batcher.add('grass_tuft', composeMatrix(px, ty, pz, 0, hashUnit(seed, s, 229) * Math.PI * 2, 0, sc, sc * 1.06, sc), {
          castShadow: false,
          receiveShadow: true,
        });
      }
    }
    if (s % 2 === 0 && hashUnit(seed, s, 239) > (isFloor ? 0.54 : 0.72)) {
      const px = clamp(baseX + (hashUnit(seed, s, 241) - 0.5) * tuftStep * 0.76, x0 + tuftMargin, x1 - tuftMargin);
      if (!isExcludedX(px, 0.18)) {
        const pz = zCenter + halfDepth * (0.86 + hashUnit(seed, s, 251) * 0.12);
        const sc = isFloor ? 0.60 + hashUnit(seed, s, 263) * 0.22 : 0.46 + hashUnit(seed, s, 263) * 0.16;
        batcher.add('grass_tuft', composeMatrix(px, ty, pz, 0, hashUnit(seed, s, 257) * Math.PI * 2, 0, sc, sc * 1.02, sc), {
          castShadow: false,
          receiveShadow: true,
        });
      }
    }
  }
}

function enqueueCuratedHeroProps(
  batcher: ModelInstanceBatcher,
  level: LevelData,
  models: Record<string, THREE.Group | null>,
  platformExclusions: PropExclusionInterval[][] = [],
  contactAoSpecs: ContactAoSpec[] | null = null
): void {
  const floorTopY = wy(FLOOR_Y);
  const maxX = wx(worldWidthPx(level));

  // Dynamically anchor curated twin-mushroom landmarks atop wide terraces only (tw >= 2),
  // strictly respecting platform exclusion zones & seated flush on solid turf (pz = -0.52)!
  if (Array.isArray(level?.platforms)) {
    for (let i = 0; i < level.platforms.length; i++) {
      const p = level.platforms[i];
      if (!p || i % 2 !== 0) continue;
      const tw = Math.max(1, Math.round(Number(p.tile_width ?? 1)));
      if (tw < 2) continue;
      const th = Math.max(1, Math.round(Number(p.tile_height ?? 1)));
      const x0 = wx(Number(p.x ?? 0));
      const x1 = x0 + tw;
      const px = clamp(x0 + tw * 0.72, x0 + 0.34, x1 - 0.44);
      const exList = platformExclusions[i] || [];
      const blocked = exList.some((ex) => px + 0.26 >= ex.x0 && px - 0.16 <= ex.x1);
      if (blocked) continue;
      const py = wy(platformTopY(th)) + 0.004;
      const pz = PLATFORM_Z_CENTER - 0.52;
      const mKey = i % 4 === 0 ? 'mushroom_red' : 'mushroom_tan';
      batcher.add(mKey, composeMatrix(px, py, pz, 0, i * 0.9, 0, 1.04, 1.04, 1.04), {
        castShadow: false,
        receiveShadow: true,
      });
      batcher.add('mushroom_tan', composeMatrix(px + 0.14, py, pz + 0.05, 0, i * 1.4, 0, 0.64, 0.64, 0.64), {
        castShadow: false,
        receiveShadow: true,
      });
      if (contactAoSpecs) {
        contactAoSpecs.push({
          x: px + 0.05,
          y: sampleGrassCapWorldTopY(wy(platformTopY(th)), pz + 0.02, PLATFORM_Z_CENTER, PLATFORM_SCALE_Z) + 0.012,
          z: pz + 0.02,
          rx: 0.28,
          rz: 0.22,
          strength: 0.38,
          isPill: false,
        });
      }
    }
  }

  // Charming wooden signpost landmark welcoming players into Act 1 Sunpetal Meadow
  // Seated cleanly BEHIND Mango's spawn (wx(54), Z = -0.62) so zero overlap with coins, fences, or Mango!
  if (models.signpost && maxX > 3.5) {
    const signX = wx(54);
    batcher.add('signpost', composeMatrix(signX, floorTopY, -0.62, 0, 0.26, 0, 1.0, 1.0, 1.0), {
      castShadow: false,
      receiveShadow: true,
    });
    if (contactAoSpecs) {
      contactAoSpecs.push({
        x: signX,
        y: sampleGrassCapWorldTopY(floorTopY, -0.62, FLOOR_Z_CENTER, FLOOR_SCALE_Z) + 0.012,
        z: -0.62,
        rx: 0.34,
        rz: 0.30,
        strength: 0.44,
        isPill: false,
      });
    }
  }

  // Sculpted cedar & iron anchor brackets ONLY on bridge ends that actually abut a solid platform!
  if (models.bridge_anchor_bracket && Array.isArray(level?.bridges)) {
    const platforms = level?.platforms || [];
    const hasSolidAnchorAt = (edgeX3: number, yPx: number): boolean =>
      platforms.some((p) => {
        if (!p) return false;
        const pTopPx = platformTopY(Math.max(1, Math.round(Number(p.tile_height ?? 2))));
        if (Math.abs(pTopPx - yPx) > 16) return false;
        const p0 = wx(Number(p.x ?? 0));
        const p1 = p0 + Math.max(1, Math.round(Number(p.tile_width ?? 1)));
        return Math.abs(edgeX3 - p0) <= 0.24 || Math.abs(edgeX3 - p1) <= 0.24;
      });

    for (let i = 0; i < level.bridges.length; i++) {
      const b = level.bridges[i];
      if (!b) continue;
      const bY = Number(b.y ?? FLOOR_Y);
      const bx0Raw = wx(Number(b.x ?? 0));
      const bx1Raw = wx(Number(b.x ?? 0) + Math.max(1, Number(b.brick_count ?? 5)) * 16);
      const by = wy(bY) - 0.04;
      if (hasSolidAnchorAt(bx0Raw, bY)) {
        batcher.add('bridge_anchor_bracket', composeMatrix(bx0Raw - 0.04, by, 0.44, 0, 0, 0, 0.95, 0.95, 0.95), {
          castShadow: false,
          receiveShadow: true,
        });
      }
      if (hasSolidAnchorAt(bx1Raw, bY)) {
        batcher.add('bridge_anchor_bracket', composeMatrix(bx1Raw + 0.04, by, 0.44, 0, Math.PI, 0, 0.95, 0.95, 0.95), {
          castShadow: false,
          receiveShadow: true,
        });
      }
    }
  }
}

// ---- Instanced 3D Riveted Steel Rails ---------------------------------------

export function sampleRailPx(
  rail: { tiles?: RailTilePx[]; closed?: boolean } | null | undefined,
  t: number
): { x: number; y: number } {
  const tiles = rail?.tiles;
  if (!Array.isArray(tiles) || tiles.length === 0) return { x: 0, y: 0 };
  const count = tiles.length;
  const closed = Boolean(rail?.closed);
  let tt = Number.isFinite(t) ? t : 0;
  tt = closed ? ((tt % count) + count) % count : clamp(tt, 0, count - 1);
  const idxI = Math.floor(tt);
  const idxJ = closed ? (idxI + 1) % count : Math.min(idxI + 1, count - 1);
  const frac = tt - idxI;
  const ti = tiles[idxI];
  const tj = tiles[idxJ];
  const half = RAIL_TILE_W * 0.5;
  return { x: lerp(ti.x + half, tj.x + half, frac), y: lerp(ti.y + half, tj.y + half, frac) };
}

function buildSteelRailsInstanced(
  parent: THREE.Object3D,
  rawRails: RailData[] | undefined,
  textures: ClayTextures,
  disposables: Disposable[]
): BuiltRail[] {
  const railsData: BuiltRail[] = [];
  if (!Array.isArray(rawRails) || rawRails.length === 0) return railsData;

  const boxMatrices: THREE.Matrix4[] = [];
  const hubMatrices: THREE.Matrix4[] = [];
  const rivetMatrices: THREE.Matrix4[] = [];

  const barThick = 0.12;
  const barDepth = 0.14;
  const halfPx = RAIL_TILE_W * 0.5;
  const rearAnchorZ = -1.52;
  const terraceFootY = wy(FLOOR_Y) - 0.34;

  // Ground each rail cleanly into the stepped rear hillside terrace with dark-iron struts,
  // stanchion posts, angled gusset braces & cast-iron footing plates (0 extra draw calls!)
  const addRearAnchor = (ax: number, ayTop: number, ayBot: number) => {
    const strutDepth = Math.abs(RAIL_Z - rearAnchorZ);
    const midZ = (RAIL_Z + rearAnchorZ) * 0.5;
    // Upper rear strut arm
    boxMatrices.push(composeMatrix(ax, ayTop, midZ, 0, 0, 0, 0.095, 0.095, strutDepth));
    rivetMatrices.push(composeMatrix(ax, ayTop, rearAnchorZ + 0.06));
    if (Math.abs(ayTop - ayBot) > 0.15) {
      // Lower rear strut arm for RECT frames
      boxMatrices.push(composeMatrix(ax, ayBot, midZ, 0, 0, 0, 0.095, 0.095, strutDepth));
      rivetMatrices.push(composeMatrix(ax, ayBot, rearAnchorZ + 0.06));
    }
    // Vertical iron stanchion descending from top strut straight into the rear hillside terrace
    const postTop = ayTop + 0.06;
    const postH = Math.max(0.4, postTop - terraceFootY);
    const postMidY = (postTop + terraceFootY) * 0.5;
    boxMatrices.push(composeMatrix(ax, postMidY, rearAnchorZ, 0, 0, 0, 0.12, postH, 0.12));
    // Diagonal structural knee brace under lower strut
    const braceY = ayBot - 0.26;
    boxMatrices.push(composeMatrix(ax, braceY, midZ - 0.14, 0.68, 0, 0, 0.075, 0.075, 0.78));
    // Cast-iron footing anchor plate embedded in rear terrace grass
    boxMatrices.push(composeMatrix(ax, terraceFootY + 0.08, rearAnchorZ, 0, 0, 0, 0.28, 0.14, 0.28));
  };

  for (let rIdx = 0; rIdx < rawRails.length; rIdx++) {
    const r = rawRails[rIdx];
    if (!r || typeof r !== 'object') continue;
    const layout = String(r.layout ?? 'HORIZ').toUpperCase();
    const rx = Math.round(Number(r.x ?? 0));
    const ry = Math.round(Number(r.y ?? 0));
    const rw = Math.max(2, Math.round(Number(r.w ?? 2)));
    const rh = Math.max(2, Math.round(Number(r.h ?? 2)));
    const endCap = Math.round(Number(r.end_cap ?? 0));
    const closed = layout === 'RECT';

    const tiles: RailTilePx[] = [];
    if (closed) {
      for (let i = 0; i < rw; i++) tiles.push({ x: rx + i * RAIL_TILE_W, y: ry });
      for (let j = 1; j < rh - 1; j++) tiles.push({ x: rx + (rw - 1) * RAIL_TILE_W, y: ry + j * RAIL_TILE_W });
      for (let i = rw - 1; i >= 0; i--) tiles.push({ x: rx + i * RAIL_TILE_W, y: ry + (rh - 1) * RAIL_TILE_W });
      for (let j = rh - 2; j >= 1; j--) tiles.push({ x: rx, y: ry + j * RAIL_TILE_W });

      const xL = wx(rx + halfPx);
      const xR = wx(rx + (rw - 1) * RAIL_TILE_W + halfPx);
      const yT = wy(ry + halfPx);
      const yB = wy(ry + (rh - 1) * RAIL_TILE_W + halfPx);
      const spanX = Math.max(0.1, xR - xL);
      const spanY = Math.max(0.1, yT - yB);
      const midX = (xL + xR) * 0.5;
      const midY = (yT + yB) * 0.5;

      boxMatrices.push(
        composeMatrix(midX, yT, RAIL_Z, 0, 0, 0, spanX, barThick, barDepth),
        composeMatrix(midX, yB, RAIL_Z, 0, 0, 0, spanX, barThick, barDepth),
        composeMatrix(xL, midY, RAIL_Z, 0, 0, 0, barThick, spanY, barDepth),
        composeMatrix(xR, midY, RAIL_Z, 0, 0, 0, barThick, spanY, barDepth)
      );
      for (const [cx, cy] of [
        [xL, yT],
        [xR, yT],
        [xR, yB],
        [xL, yB],
      ]) {
        hubMatrices.push(composeMatrix(cx, cy, RAIL_Z, 0, 0, 0, 1, 1, 1));
      }
      addRearAnchor(xL, yT, yB);
      addRearAnchor(xR, yT, yB);
    } else {
      for (let i = 0; i < rw; i++) tiles.push({ x: rx + i * RAIL_TILE_W, y: ry });
      const xL = wx(rx + halfPx);
      const xR = wx(rx + (rw - 1) * RAIL_TILE_W + halfPx);
      const yM = wy(ry + halfPx);
      const spanX = Math.max(0.1, xR - xL);
      boxMatrices.push(
        composeMatrix((xL + xR) * 0.5, yM, RAIL_Z, 0, 0, 0, spanX + 0.14, barThick, barDepth),
        composeMatrix(xL - 0.08, yM, RAIL_Z, 0, 0, 0, 0.11, 0.24, barDepth + 0.05)
      );
      if (endCap === 1) {
        boxMatrices.push(composeMatrix(xR + 0.08, yM, RAIL_Z, 0, 0, 0, 0.11, 0.24, barDepth + 0.05));
      }
      addRearAnchor(xL + 0.08, yM, yM);
      if (spanX > 2.2) {
        addRearAnchor((xL + xR) * 0.5, yM, yM);
      }
      addRearAnchor(xR - 0.08, yM, yM);
    }

    for (const tile of tiles) {
      rivetMatrices.push(
        composeMatrix(wx(tile.x + halfPx), wy(tile.y + halfPx), RAIL_Z + barDepth * 0.5 + 0.012)
      );
    }

    const railInfo: BuiltRail = {
      layout,
      x: rx,
      y: ry,
      w: rw,
      h: rh,
      end_cap: endCap,
      closed,
      tiles,
      count: tiles.length,
      samplePx: (t: number) => sampleRailPx(railInfo, t),
    };
    railsData.push(railInfo);
  }

  // Warm sculpted Pixar satin cast-iron rails + burnished brass rivets (0 extra draw calls)
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#46566A',
    metalness: 0.42,
    roughness: 0.36,
    normalMap: textures.clayNormal || null,
    normalScale: new THREE.Vector2(0.14, 0.14),
    envMapIntensity: 1.05,
  });
  const rivetMat = new THREE.MeshStandardMaterial({
    color: '#E6B96E',
    metalness: 0.72,
    roughness: 0.26,
    envMapIntensity: 1.15,
  });
  disposables.push(steelMat, rivetMat);

  const addInst = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    mats: THREE.Matrix4[],
    cast: boolean
  ) => {
    if (mats.length === 0) {
      geo.dispose();
      return;
    }
    const inst = new THREE.InstancedMesh(geo, mat, mats.length);
    for (let i = 0; i < mats.length; i++) inst.setMatrixAt(i, mats[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    inst.castShadow = cast;
    inst.receiveShadow = true;
    parent.add(inst);
    disposables.push(geo, inst);
  };

  addInst(new THREE.BoxGeometry(1, 1, 1), steelMat, boxMatrices, true);
  const hubGeo = new THREE.CylinderGeometry(0.095, 0.095, barDepth + 0.03, 12);
  hubGeo.rotateX(Math.PI * 0.5);
  addInst(hubGeo, steelMat, hubMatrices, true);
  addInst(new THREE.SphereGeometry(0.032, 8, 6), rivetMat, rivetMatrices, false);

  return railsData;
}

// ---- Sculpted / Instanced 3D Climbables (Ladders, Reactive Vines, Ropes) ----

function effectiveClimbSpanPx(
  yPx: number,
  stepPx: number,
  tileHPx: number,
  tileCount: number
): { top: number; bottom: number } {
  let eff = 0;
  const count = Math.max(1, Math.floor(tileCount));
  for (let t = 0; t < count; t++) {
    if (yPx + t * stepPx >= FLOOR_Y) break;
    eff++;
  }
  if (eff <= 0) return { top: yPx, bottom: yPx };
  return { top: yPx, bottom: Math.min(FLOOR_Y, yPx + (eff - 1) * stepPx + tileHPx) };
}

function buildClimbables(
  parent: THREE.Object3D,
  level: Partial<LevelData>,
  models: Record<string, THREE.Group | null>,
  textures: ClayTextures,
  swayingVines: THREE.Group[],
  disposables: Disposable[]
): void {
  // Keep sculpted climbable instances inside the Climbables group so visibility toggles
  // (e.g. ?shot=concept hiding Climbables) hide rails, rungs, vines, and ropes cleanly together!
  const climbBatcher = new ModelInstanceBatcher(false);

  // 1. Warm-wood 3D Ladders (sculpted ladder_rail_post.glb side rails + sculpted ladder_rung.glb!)
  if (Array.isArray(level.ladders) && level.ladders.length > 0) {
    const railMatrices: THREE.Matrix4[] = [];
    const rungMatrices: THREE.Matrix4[] = [];
    const hasSculptedRail = Boolean(models.ladder_rail_post);
    const hasSculptedRung = Boolean(models.ladder_rung);

    for (const d of level.ladders) {
      const lx = Number(d.x ?? 0);
      const ly = Number(d.y ?? 0);
      const tc = Number(d.tile_count ?? 1);
      const span = effectiveClimbSpanPx(ly, LADDER_STEP, LADDER_H, tc);
      if (span.bottom <= span.top + 1) continue;
      const cx = wx(lx + LADDER_W * 0.5);
      const topY = wy(span.top);
      // Rest ladder rails strictly flush atop FLOOR_Y grass cap (never poking below floorTopY)
      const botY = Math.max(wy(FLOOR_Y), wy(span.bottom));
      const totalH = Math.max(0.25, topY - botY);
      const midY = (topY + botY) * 0.5;

      if (hasSculptedRail) {
        // ladder_rail_post.glb spans local Y ∈ [0, 1], pivot at bottom -> scale Y by totalH from botY!
        climbBatcher.add('ladder_rail_post', composeMatrix(cx - 0.145, botY, LADDER_Z, 0, 0, 0, 1, totalH, 1), {
          castShadow: true,
          receiveShadow: true,
        });
        climbBatcher.add('ladder_rail_post', composeMatrix(cx + 0.145, botY, LADDER_Z, 0, Math.PI, 0, 1, totalH, 1), {
          castShadow: true,
          receiveShadow: true,
        });
      } else {
        railMatrices.push(
          composeMatrix(cx - 0.145, midY, LADDER_Z, 0, 0, 0, 1, totalH, 1),
          composeMatrix(cx + 0.145, midY, LADDER_Z, 0, 0, 0, 1, totalH, 1)
        );
      }

      const nRungs = Math.max(2, Math.floor(totalH / 0.24));
      for (let ri = 0; ri < nRungs; ri++) {
        const ry = botY + 0.14 + ri * ((totalH - 0.26) / Math.max(1, nRungs - 1));
        if (hasSculptedRung) {
          climbBatcher.add('ladder_rung', composeMatrix(cx, ry, LADDER_Z, 0, 0, 0, 1, 1, 1), {
            castShadow: true,
            receiveShadow: true,
          });
        } else {
          rungMatrices.push(composeMatrix(cx, ry, LADDER_Z, 0, 0, 0, 1, 1, 1));
        }
      }
    }

    const woodRailMat = new THREE.MeshStandardMaterial({
      color: '#8C5332',
      normalMap: textures.clayNormal || null,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: textures.clayRoughMap || null,
      roughness: textures.clayRoughMap ? 1.0 : 0.62,
      metalness: 0.0,
    });
    const sideGeo = new THREE.CylinderGeometry(0.036, 0.036, 1.0, 10);
    if (railMatrices.length > 0) {
      const railInst = new THREE.InstancedMesh(sideGeo, woodRailMat, railMatrices.length);
      for (let i = 0; i < railMatrices.length; i++) railInst.setMatrixAt(i, railMatrices[i]);
      railInst.instanceMatrix.needsUpdate = true;
      railInst.computeBoundingSphere();
      railInst.castShadow = true;
      railInst.receiveShadow = true;
      parent.add(railInst);
      disposables.push(sideGeo, woodRailMat, railInst);
    } else {
      sideGeo.dispose();
      woodRailMat.dispose();
    }

    if (rungMatrices.length > 0) {
      const woodRungMat = new THREE.MeshStandardMaterial({
        color: '#BD7844',
        normalMap: textures.clayNormal || null,
        normalScale: new THREE.Vector2(0.22, 0.22),
        roughnessMap: textures.clayRoughMap || null,
        roughness: textures.clayRoughMap ? 1.0 : 0.58,
        metalness: 0.0,
      });
      const rungGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.29, 8);
      rungGeo.rotateZ(Math.PI * 0.5);
      const rungInst = new THREE.InstancedMesh(rungGeo, woodRungMat, rungMatrices.length);
      for (let i = 0; i < rungMatrices.length; i++) rungInst.setMatrixAt(i, rungMatrices[i]);
      rungInst.instanceMatrix.needsUpdate = true;
      rungInst.computeBoundingSphere();
      rungInst.castShadow = true;
      rungInst.receiveShadow = true;
      parent.add(rungInst);
      disposables.push(rungGeo, woodRungMat, rungInst);
    }
  }

  // 2. Swaying & Player-Reactive Leafy Clay Vines (uses sculpted vine_segment.glb!)
  if (Array.isArray(level.vines) && level.vines.length > 0) {
    const hasSculptedVine = Boolean(models.vine_segment);
    const stemGreen = new THREE.MeshStandardMaterial({ color: '#3E9C38', roughness: 0.60 });
    const leafGreen = new THREE.MeshStandardMaterial({ color: '#68CE4F', roughness: 0.54 });
    const stemBrown = new THREE.MeshStandardMaterial({ color: '#7D4E2F', roughness: 0.68 });
    const leafBrown = new THREE.MeshStandardMaterial({ color: '#AC7140', roughness: 0.62 });
    const segGeo = new THREE.CapsuleGeometry(0.034, 0.16, 4, 8);
    const leafGeo = new THREE.SphereGeometry(0.088, 8, 6);
    disposables.push(stemGreen, leafGreen, stemBrown, leafBrown, segGeo, leafGeo);

    for (const d of level.vines) {
      const vx = Number(d.x ?? 0);
      const vy = Number(d.y ?? 0);
      const tc = Number(d.tile_count ?? 1);
      const isBrown = Number((d as any).vine_type ?? 0) === 1;
      const span = effectiveClimbSpanPx(vy, VINE_STEP, VINE_H, tc);
      if (span.bottom <= span.top + 1) continue;

      const cx = wx(vx + VINE_W * 0.5);
      const topY = wy(span.top);
      const botY = wy(span.bottom);
      const totalH = Math.max(0.25, topY - botY);

      const vine = new THREE.Group();
      vine.name = 'ClayVine';
      vine.position.set(cx, topY, VINE_ROPE_Z);
      vine.userData = {
        swayPhase: cx * 1.37 + topY * 0.71,
        swayAmp: 0.032,
        midY: (topY + botY) * 0.5,
        pushAngle: 0,
      };
      parent.add(vine);
      swayingVines.push(vine);

      if (hasSculptedVine && models.vine_segment) {
        // Instance all segments of this swaying vine inside its pivot group (-50% non-instanced vine draw calls!)
        const nSegs = Math.max(1, Math.round(totalH));
        const stepH = totalH / nSegs;
        const vineBatcher = new ModelInstanceBatcher(false);
        for (let si = 0; si < nSegs; si++) {
          const syLocal = -(si + 1) * stepH;
          vineBatcher.add(
            'vine_segment',
            composeMatrix(Math.sin(si * 1.4) * 0.014, syLocal, 0, 0, si % 2 === 0 ? 0 : Math.PI, 0, 1.0, stepH, 1.0),
            { castShadow: false, receiveShadow: true }
          );
        }
        const builtVineMeshes = vineBatcher.build(vine, models, disposables);
        if (isBrown) {
          for (let mi = 0; mi < builtVineMeshes.length; mi++) {
            const bm = builtVineMeshes[mi];
            const isLeaf = ((bm.material as any)?.name || '').toLowerCase().includes('leaf');
            bm.material = isLeaf ? leafBrown : stemBrown;
          }
        }
      } else {
        const sMat = isBrown ? stemBrown : stemGreen;
        const lMat = isBrown ? leafBrown : leafGreen;
        const nSegs = Math.max(3, Math.ceil(totalH / 0.155));
        for (let si = 0; si < nSegs; si++) {
          const frac = (si + 0.5) / nSegs;
          const syLocal = lerp(0, botY - topY, frac);
          const sway = Math.sin(frac * totalH * 4.2) * 0.045;

          const seg = new THREE.Mesh(segGeo, sMat);
          seg.position.set(sway, syLocal, 0);
          seg.rotation.z = Math.cos(frac * totalH * 4.2) * 0.22;
          seg.castShadow = true;
          seg.receiveShadow = true;
          vine.add(seg);

          if (si % 2 === 0) {
            const side = Math.floor(si / 2) % 2 === 0 ? 1 : -1;
            const leaf = new THREE.Mesh(leafGeo, lMat);
            leaf.position.set(sway + side * 0.095, syLocal, 0.02);
            leaf.scale.set(1.18, 0.52, 0.72);
            leaf.rotation.set(0.26, side * -0.32, side * -0.48);
            leaf.castShadow = true;
            leaf.receiveShadow = true;
            vine.add(leaf);
          }
        }
      }
    }
  }

  // 3. Instanced Braided Hemp Ropes (uses sculpted rope_segment.glb!)
  if (Array.isArray(level.ropes) && level.ropes.length > 0) {
    const hasSculptedRope = Boolean(models.rope_segment);
    const beadMatrices: THREE.Matrix4[] = [];
    const knotMatrices: THREE.Matrix4[] = [];

    for (const d of level.ropes) {
      const rx = Number(d.x ?? 0);
      const ry = Number(d.y ?? 0);
      const tc = Number(d.tile_count ?? 1);
      const span = effectiveClimbSpanPx(ry, ROPE_STEP, ROPE_H, tc);
      if (span.bottom <= span.top + 1) continue;
      const cx = wx(rx + ROPE_W * 0.5);
      const topY = wy(span.top);
      const botY = wy(span.bottom);
      const totalH = Math.max(0.25, topY - botY);

      if (hasSculptedRope) {
        // rope_segment.glb spans local y=[0..1.0], pivot at bottom -> tile flush from topY to botY+0.06
        const ropeSpan = Math.max(0.22, totalH - 0.06);
        const nSegs = Math.max(1, Math.round(ropeSpan));
        const stepH = ropeSpan / nSegs;
        for (let si = 0; si < nSegs; si++) {
          const by = topY - (si + 1) * stepH;
          climbBatcher.add('rope_segment', composeMatrix(cx, by, VINE_ROPE_Z, 0, si * 0.9, 0, 1, stepH, 1), {
            castShadow: true,
            receiveShadow: true,
          });
        }
      } else {
        const nBeads = Math.max(4, Math.ceil(totalH / 0.092));
        for (let bi = 0; bi < nBeads; bi++) {
          const frac = (bi + 0.5) / nBeads;
          const by = lerp(topY, botY + 0.08, frac);
          const twistX = Math.sin(bi * 1.6) * 0.012;
          beadMatrices.push(composeMatrix(cx + twistX, by, VINE_ROPE_Z, 0, bi * 0.56, bi % 2 === 0 ? 0.24 : -0.24));
        }
      }
      knotMatrices.push(composeMatrix(cx, botY + 0.07, VINE_ROPE_Z, 0, 0, 0, 1, 0.88, 1));
    }

    const hempMat = new THREE.MeshStandardMaterial({ color: '#DDB882', roughness: 0.78 });
    disposables.push(hempMat);

    if (beadMatrices.length > 0) {
      const beadGeo = new THREE.CapsuleGeometry(0.038, 0.068, 4, 8);
      const beadInst = new THREE.InstancedMesh(beadGeo, hempMat, beadMatrices.length);
      for (let i = 0; i < beadMatrices.length; i++) beadInst.setMatrixAt(i, beadMatrices[i]);
      beadInst.instanceMatrix.needsUpdate = true;
      beadInst.computeBoundingSphere();
      beadInst.castShadow = true;
      beadInst.receiveShadow = true;
      parent.add(beadInst);
      disposables.push(beadGeo, beadInst);
    }
    if (knotMatrices.length > 0) {
      const knotGeo = new THREE.SphereGeometry(0.068, 10, 8);
      const knotInst = new THREE.InstancedMesh(knotGeo, hempMat, knotMatrices.length);
      for (let i = 0; i < knotMatrices.length; i++) knotInst.setMatrixAt(i, knotMatrices[i]);
      knotInst.instanceMatrix.needsUpdate = true;
      knotInst.computeBoundingSphere();
      knotInst.castShadow = true;
      knotInst.receiveShadow = true;
      parent.add(knotInst);
      disposables.push(knotGeo, knotInst);
    }
  }

  climbBatcher.build(parent, models, disposables);
}

// ---- Valley Mist Planes & Volumetric Golden Sun Shafts ----------------------

function createValleyMistPlane({
  width,
  height,
  centerX,
  centerY,
  z,
  colorHex,
  opacity,
  driftSpeed,
  tier,
}: {
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  z: number;
  colorHex: string;
  opacity: number;
  driftSpeed: number;
  tier: 'near' | 'far';
}) {
  const geo = new THREE.PlaneGeometry(width, height, 1, 1);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: opacity },
      uDriftSpeed: { value: driftSpeed },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uDriftSpeed;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        float vFade = pow(clamp(1.0 - smoothstep(0.06, 0.86, vUv.y), 0.0, 1.0), 1.45);
        float x = vWorldPos.x * 0.24 + uTime * uDriftSpeed;
        float wisp = 0.84 + 0.16 * sin(x * 1.7 + vUv.y * 5.0) * cos(x * 0.9 - vUv.y * 3.0);
        float alpha = clamp(vFade * wisp * uOpacity, 0.0, 0.65);
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `ValleyMistPlane_${tier}`;
  mesh.position.set(centerX, centerY, z);
  mesh.renderOrder = 2;
  mesh.userData = { excludeFromAO: true, mistTier: tier };
  return { mesh, geo, mat };
}

function createVolumetricSunShafts(
  parent: THREE.Object3D,
  worldW3d: number,
  disposables: Disposable[],
  mistMaterials: THREE.ShaderMaterial[]
): void {
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#FFF4CE') },
      uOpacity: { value: 0.105 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        // Warm pulsing painterly Wonder sunbeams nestled across the misty alpine valley
        float across = sin(vUv.x * 3.14159265);
        float along = smoothstep(0.0, 0.26, vUv.y) * (1.0 - smoothstep(0.42, 0.94, vUv.y));
        float streak = 0.78 + 0.22 * sin(vUv.x * 11.0 + uTime * 0.45);
        float pulse = 0.84 + 0.16 * sin(uTime * 0.65 + vUv.y * 2.4 + vUv.x * 1.8);
        float a = pow(clamp(across, 0.0, 1.0), 2.0) * along * streak * pulse * uOpacity;
        if (a < 0.001) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  const shaftGeo = new THREE.PlaneGeometry(3.2, 9.6);
  disposables.push(shaftGeo, shaftMat);
  mistMaterials.push(shaftMat);

  const count = Math.max(3, Math.floor(worldW3d / 9.2));
  const shaftInst = new THREE.InstancedMesh(shaftGeo, shaftMat, count);
  shaftInst.name = 'VolumetricSunShafts';
  shaftInst.renderOrder = 3;
  shaftInst.userData = { excludeFromAO: true, isSunShaft: true };
  for (let i = 0; i < count; i++) {
    const sx = 3.2 + i * (worldW3d / count) + (hashUnit(911, i, 3) - 0.5) * 1.8;
    const sz = -5.6 - hashUnit(911, i, 7) * 6.5;
    shaftInst.setMatrixAt(i, composeMatrixInto(_tmpMat, sx, 2.05, sz, 0, 0, -0.44, 1, 1, 1));
  }
  shaftInst.instanceMatrix.needsUpdate = true;
  shaftInst.computeBoundingSphere();
  parent.add(shaftInst);
  disposables.push(shaftInst);
}

// ---- Pixar Diorama Fluffy Velvet Shell-Grass, Contact-AO & Wet River Stones --

const GRASS_CAP_HALF_Z = 0.785;
const GRASS_CAP_BEVEL_R = 0.130;

function sampleGrassCapLocalTopY(gz: number): number {
  const absZ = Math.min(GRASS_CAP_HALF_Z, Math.abs(gz));
  const dzOpen = GRASS_CAP_HALF_Z - absZ;
  const rzIn = Math.max(0, GRASS_CAP_BEVEL_R - dzOpen);
  const edgeT = Math.min(1, rzIn / GRASS_CAP_BEVEL_R);
  const crownZ = Math.pow(Math.cos(0.5 * Math.PI * (absZ / GRASS_CAP_HALF_Z)), 1.35);
  const topCushion = 0.023 * crownZ;
  const pillowRidge = 0.017 + topCushion + 0.015 * Math.sin(Math.PI * Math.pow(edgeT, 0.85));
  const topRoll = 0.032 * Math.pow(edgeT, 2.4);
  return pillowRidge - topRoll;
}

function sampleGrassCapWorldTopY(
  topY: number,
  worldZ: number,
  zCenter: number,
  scaleZ: number
): number {
  const gz = (worldZ - zCenter) / Math.max(0.01, scaleZ);
  return topY - GRASS_CAP_TOP_OFFSET + sampleGrassCapLocalTopY(gz);
}

interface FluffyGrassSpan {
  x0: number;
  x1: number;
  topY: number;
  zCenter: number;
  scaleZ: number;
  valleyBlend: number;
}

interface ContactAoSpec {
  x: number;
  y: number;
  z: number;
  rx: number;
  rz: number;
  strength: number;
  isPill: boolean;
}

function createFluffyGrassShellGeometry(): THREE.BufferGeometry {
  // 4 soft-feathered bottom-to-top dome-hugging shell layers (+0.005m .. +0.028m)
  // Rendered in strict ascending layer order (0 -> 3) for silky anti-aliased velvety felt compositing!
  const layerHeights = [0.005, 0.012, 0.020, 0.028];
  const layerTs = [0.22, 0.48, 0.74, 1.0];
  const segX = 2;
  const segZ = 10;
  const maxZ = 0.750; // hugs cleanly right up to the rolled grass cap shoulder

  const vertsPerLayer = (segX + 1) * (segZ + 1);
  const totalVerts = vertsPerLayer * layerHeights.length;
  const indicesPerLayer = segX * segZ * 6;
  const totalIndices = indicesPerLayer * layerHeights.length;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const shells = new Float32Array(totalVerts * 2);
  const indices = new Uint16Array(totalIndices);

  let vCursor = 0;
  let iCursor = 0;

  for (let li = 0; li < layerHeights.length; li++) {
    const h = layerHeights[li];
    const shellT = layerTs[li];
    const baseVert = li * vertsPerLayer;

    for (let iz = 0; iz <= segZ; iz++) {
      const vFrac = iz / segZ;
      const gz = (vFrac * 2 - 1) * maxZ;
      const ySurf = sampleGrassCapLocalTopY(gz);
      const eps = 0.015;
      const dyDz =
        (sampleGrassCapLocalTopY(Math.min(maxZ, gz + eps)) -
          sampleGrassCapLocalTopY(Math.max(-maxZ, gz - eps))) /
        (2 * eps);
      const nLen = Math.hypot(1, dyDz) || 1;
      const ny = 1 / nLen;
      const nz = -dyDz / nLen;
      // Gently taper height right along the front/rear rolled shoulder so grass hugs the cushion
      const edgeTaper = 1.0 - clamp((Math.abs(gz) - 0.64) / (maxZ - 0.64), 0, 1) * 0.24;

      for (let ix = 0; ix <= segX; ix++) {
        const uFrac = ix / segX;
        const gx = uFrac - 0.5;
        const p3 = vCursor * 3;
        const p2 = vCursor * 2;
        positions[p3] = gx;
        positions[p3 + 1] = ySurf + h * edgeTaper * ny;
        positions[p3 + 2] = gz + h * edgeTaper * nz * 0.35;
        normals[p3] = 0;
        normals[p3 + 1] = ny;
        normals[p3 + 2] = nz;
        uvs[p2] = uFrac;
        uvs[p2 + 1] = vFrac;
        shells[p2] = shellT;
        shells[p2 + 1] = edgeTaper;
        vCursor++;
      }
    }

    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = baseVert + iz * (segX + 1) + ix;
        const b = a + 1;
        const c = a + (segX + 1);
        const d = c + 1;
        // FrontSide facing +Y (counter-clockwise looking from +Y down toward XZ)
        indices[iCursor++] = a;
        indices[iCursor++] = c;
        indices[iCursor++] = b;
        indices[iCursor++] = b;
        indices[iCursor++] = c;
        indices[iCursor++] = d;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aShell', new THREE.BufferAttribute(shells, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

function buildFluffyGrassShells(
  parent: THREE.Object3D,
  spans: FluffyGrassSpan[],
  level: Partial<LevelData> | null | undefined,
  windUniform: { value: number },
  playerUniform: { value: THREE.Vector4 },
  playerVelUniform: { value: THREE.Vector3 },
  impulseUniform: { value: THREE.Vector4 },
  waterGapUniforms: WaterGapUniforms,
  scene: THREE.Scene | null,
  disposables: Disposable[]
): THREE.ShaderMaterial | null {
  if (spans.length === 0) return null;

  const geo = createFluffyGrassShellGeometry();

  // Pack secret stash clear zones so golden SecretStashRings shine cleanly through parted velvet turf
  const clearArr: THREE.Vector4[] = [
    new THREE.Vector4(-999, -999, 0, 0),
    new THREE.Vector4(-999, -999, 0, 0),
    new THREE.Vector4(-999, -999, 0, 0),
    new THREE.Vector4(-999, -999, 0, 0),
  ];
  let clearCount = 0;
  for (const st of level?.secret_stashes || []) {
    if (clearCount >= 4) break;
    clearArr[clearCount++].set(wx(Number(st.x ?? 0)), wy(Number(st.y ?? FLOOR_Y)), 0.44, 0.34);
  }

  const initPresetKey = ((scene?.userData?.lightingPreset as LightingPreset) || 'sunny') as LightingPreset;
  const initPreset = LIGHTING_PRESETS[initPresetKey] || LIGHTING_PRESETS.sunny;
  const initWonder =
    typeof scene?.userData?.getWonderMode === 'function' ? Number(scene.userData.getWonderMode()) || 0 : 0;
  const initSunDir = new THREE.Vector3(
    initPreset.sun.offset[0],
    initPreset.sun.offset[1],
    initPreset.sun.offset[2]
  ).normalize();

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    uniforms: {
      uWindTime: windUniform,
      uPlayerPos: playerUniform,
      uPlayerVel: playerVelUniform,
      uFoliageImpulse: impulseUniform,
      uWaterGapXs: waterGapUniforms.xs,
      uWaterGapCount: waterGapUniforms.count,
      uClearZones: { value: clearArr },
      uClearZoneCount: { value: clearCount },
      uSunDir: { value: initSunDir },
      uSunColor: { value: new THREE.Color(initPreset.sun.color) },
      uShadowTint: { value: new THREE.Color(initPreset.hemi.sky) },
      uWarmRim: { value: new THREE.Color(initPreset.warmRim.color) },
      uMoodWarmth: {
        value: initPresetKey === 'golden_hour' || initPresetKey === 'alpenglow_sunset' ? 1.0 : 0.0,
      },
      uWonderMode: { value: initWonder },
      uValleyTint: { value: VALLEY_COOL_ALPINE.clone() },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aShell;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying vec2 vShell;
      varying float vValleyBlend;

      void main() {
        vUv = uv;
        vShell = aShell;
        #ifdef USE_INSTANCING
          mat4 instModel = modelMatrix * instanceMatrix;
        #else
          mat4 instModel = modelMatrix;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vValleyBlend = instanceColor.r;
        #else
          vValleyBlend = 0.0;
        #endif
        vec4 wp = instModel * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(instModel) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uWindTime;
      uniform vec4 uPlayerPos;
      uniform vec3 uPlayerVel;
      uniform vec4 uFoliageImpulse;
      uniform float uWaterGapXs[8];
      uniform int uWaterGapCount;
      uniform vec4 uClearZones[4];
      uniform int uClearZoneCount;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShadowTint;
      uniform vec3 uWarmRim;
      uniform float uMoodWarmth;
      uniform float uWonderMode;
      uniform vec3 uValleyTint;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying vec2 vShell;
      varying float vValleyBlend;

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
      }

      float hash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float computeWetEdge(vec3 wp) {
        if (uWaterGapCount <= 0 || wp.y > 1.38 || wp.z < -0.95) return 0.0;
        float minD = 99.0;
        for (int i = 0; i < 8; i++) {
          if (i >= uWaterGapCount) break;
          minD = min(minD, abs(wp.x - uWaterGapXs[i]));
        }
        return (1.0 - smoothstep(0.36, 0.96, minD)) * (1.0 - smoothstep(0.95, 1.32, wp.y));
      }

      void main() {
        float shellT = vShell.x;
        float bendT = shellT * shellT;

        // Gentle organic meadow breeze + Mango foot-wake parting + Ground-Pound radial shockwave
        float gust = 0.78 + 0.34 * sin(uWindTime * 0.62 - vWorldPos.x * 0.32 + vWorldPos.z * 0.18);
        float wWave = (sin(uWindTime * 2.35 + vWorldPos.x * 1.55 + vWorldPos.z * 1.05)
                     + 0.42 * sin(uWindTime * 3.95 - vWorldPos.x * 2.35 + vWorldPos.z * 1.4)) * gust;
        vec2 dispXZ = vec2(wWave * 0.022, wWave * 0.009) * bendT;

        // Interactive Mango foot-wake parting + clean shoe clearance (never buries Mango's shoes!)
        float footContactAO = 1.0;
        float shoeTrim = 0.0;
        if (uPlayerPos.x > -500.0) {
          vec3 toBlade = vWorldPos - uPlayerPos.xyz;
          float vGate = 1.0 - smoothstep(0.08, 0.56, abs(toBlade.y));
          float dXZ = length(vec2(toBlade.x, toBlade.z * 1.12));
          float wakeBoost = clamp(0.75 + uPlayerPos.w * 0.35 + uPlayerVel.z * 0.42, 0.75, 1.75);
          float push = (1.0 - smoothstep(0.06, 0.76, dXZ)) * vGate * wakeBoost;
          vec2 pDir = normalize(toBlade.xz + vec2(0.0001, 0.0001));
          float velLean = clamp(uPlayerVel.x * 0.012, -0.024, 0.024);
          dispXZ += (pDir * 0.048 + vec2(velLean, 0.0)) * push * bendT;
          shoeTrim = (1.0 - smoothstep(0.11, 0.27, dXZ)) * vGate;
          footContactAO = mix(1.0, 0.76, (1.0 - smoothstep(0.06, 0.36, dXZ)) * vGate);
        }

        // Ground-Pound radial shockwave ripple across the velvet turf
        if (uFoliageImpulse.w > 0.01) {
          vec3 toImp = vWorldPos - uFoliageImpulse.xyz;
          float impDist = length(vec2(toImp.x, toImp.z * 1.1));
          float impVGate = 1.0 - smoothstep(0.22, 1.35, abs(toImp.y));
          float waveFront = (1.0 - uFoliageImpulse.w) * 2.8;
          float ringEnv = exp(-pow((impDist - waveFront) * 1.65, 2.0)) * (1.0 - smoothstep(0.0, 3.2, impDist));
          vec2 impDir = normalize(toImp.xz + vec2(0.0001, 0.0001));
          dispXZ += impDir * (ringEnv * impVGate * uFoliageImpulse.w * 0.085 * bendT);
        }

        // Trim upper blade tips cleanly inside Secret Stash golden rings so rings shine unobstructed
        float stashClear = 0.0;
        for (int i = 0; i < 4; i++) {
          if (i >= uClearZoneCount) break;
          vec3 ds = vWorldPos - uClearZones[i].xyz;
          float vG = 1.0 - smoothstep(0.10, 0.42, abs(ds.y));
          float dR = length(ds.xz);
          stashClear = max(stashClear, (1.0 - smoothstep(uClearZones[i].w * 0.55, uClearZones[i].w, dR)) * vG);
        }

        // Organic wavy front/rear rim taper so plush velvet rolls seamlessly onto the clay grass lip (zero hard seam!)
        float edgeWave = sin(vWorldPos.x * 11.5) * 0.036 + cos(vWorldPos.x * 23.0 + vWorldPos.z * 6.5) * 0.018;
        float rimDistZ = abs(vUv.y * 2.0 - 1.0) + edgeWave;
        float rimFade = 1.0 - smoothstep(0.80, 1.02, rimDistZ);
        float rimTrim = (1.0 - rimFade) * 0.52;

        float effShell = shellT + shoeTrim * 0.58 + stashClear * 0.75 + rimTrim;
        if (effShell > 1.04) discard;

        // Soft domain-warped broader velvet felt micro-tufts (anti-aliased soft alpha, ZERO salt-and-pepper stipple!)
        vec2 p = vWorldPos.xz - dispXZ;
        vec2 warp = vec2(sin(p.y * 7.8 + p.x * 2.1), cos(p.x * 7.8 - p.y * 2.4)) * 0.068;
        vec2 pw = p + warp;

        // Primary broad velvety meadow tufts (~14.5 tufts/m -> plush soft Astro Bot / Pixar felt pile!)
        vec2 gA = pw * 14.5;
        vec2 idA = floor(gA);
        vec2 fA = fract(gA) - 0.5;
        vec2 rndA = hash22(idA);
        vec2 offA = (rndA - 0.5) * 0.30;
        float hVarA = 0.84 + 0.22 * hash21(idA + vec2(17.3, 41.7));
        float dA = length(fA - offA);
        float rA = clamp((0.49 - effShell * 0.27) * hVarA, 0.0, 0.48);

        // Secondary fine plush velvet pile rotated 38 deg (~21.5 tufts/m)
        vec2 rotP = vec2(pw.x * 0.788 - pw.y * 0.616, pw.x * 0.616 + pw.y * 0.788) + vec2(0.37, 0.61);
        vec2 gB = rotP * 21.5;
        vec2 idB = floor(gB);
        vec2 fB = fract(gB) - 0.5;
        vec2 rndB = hash22(idB + vec2(73.1, 19.4));
        vec2 offB = (rndB - 0.5) * 0.30;
        float hVarB = 0.82 + 0.22 * hash21(idB + vec2(5.9, 89.2));
        float dB = length(fB - offB);
        float rB = clamp((0.47 - effShell * 0.28) * hVarB, 0.0, 0.46);

        float bladeSdf = max(rA - dA, rB - dB);
        // Silky soft-feathered alpha transition eliminates harsh binary pixel aliasing across all resolutions!
        float bladeAlpha = smoothstep(-0.075, 0.135, bladeSdf) * mix(0.84, 0.52, shellT) * rimFade;
        // Softly fade under Mango's soles & Secret Stash rings so shoes & rings stay 100% crisp
        bladeAlpha *= (1.0 - shoeTrim * 0.72 * smoothstep(0.35, 0.90, shellT)) * (1.0 - stashClear * 0.92);

        // Crisp recognizable 5-petal miniature white daisies & golden buttercups nestled in upper velvet (Layer 2)
        float flowerAlpha = 0.0;
        vec3 flowerCol = vec3(0.96, 0.95, 0.86);
        if (shellT > 0.60 && shellT < 0.86 && shoeTrim < 0.1 && stashClear < 0.1 && rimFade > 0.55 && vValleyBlend < 0.02) {
          vec2 flGrid = p * 2.15;
          vec2 flId = floor(flGrid);
          vec2 flF = fract(flGrid) - 0.5;
          vec2 flRnd = hash22(flId + vec2(127.1, 311.7));
          if (flRnd.x > 0.78) {
            vec2 flCenter = (flRnd - 0.5) * 0.50;
            vec2 fv = flF - flCenter;
            float flD = length(fv);
            float flAng = atan(fv.y, fv.x);
            float petalR = 0.074 + 0.026 * cos(flAng * 5.0 + flRnd.y * 6.28318);
            flowerAlpha = smoothstep(petalR + 0.016, petalR - 0.014, flD) * 0.94;
            if (flowerAlpha > 0.02) {
              float isButtercup = step(0.915, flRnd.x);
              vec3 petal = mix(vec3(0.98, 0.97, 0.90), vec3(1.0, 0.86, 0.14), isButtercup);
              vec3 center = mix(vec3(1.0, 0.76, 0.06), vec3(0.96, 0.52, 0.04), isButtercup);
              flowerCol = mix(petal, center, 1.0 - smoothstep(0.022, 0.038, flD));
            }
          }
        }

        float finalAlpha = max(bladeAlpha, flowerAlpha);
        if (finalAlpha < 0.015) discard;

        // World-space meadow sunlit/emerald patch harmony matching applyGrassClayVariation
        vec2 gp = vWorldPos.xz;
        float gBroad = sin(gp.x * 1.15 + sin(gp.y * 1.65) * 1.35) * 0.55 + cos(gp.x * 0.62 - gp.y * 0.95 + 0.8) * 0.45;
        float gFine = sin(gp.x * 2.4 - gp.y * 2.1 + 1.4) * 0.6 + sin(gp.y * 3.8 + gp.x * 1.5) * 0.4;
        float gn = clamp((gBroad * 0.74 + gFine * 0.26) * 0.5 + 0.5, 0.0, 1.0);
        // Gentle felt-tuft tonal variation (much softer than stipple noise!)
        float microTint = 0.965 + 0.07 * hash21(idA + idB * 0.5);

        // Calibrated Pixar velvet meadow felt vertical gradient:
        // Daylight: lush warm sunlit meadow emerald #4aa628 -> #82d945
        vec3 rootDay = vec3(0.068, 0.355, 0.020);
        vec3 midDay = vec3(0.125, 0.505, 0.032);
        vec3 tipDay = vec3(0.222, 0.685, 0.058);

        // Whimsy Mode: rich velvety moonlit emerald-teal #1f6e4a -> #3db87a (ZERO chalky stipple!)
        vec3 rootWhimsy = vec3(0.014, 0.156, 0.068);
        vec3 midWhimsy = vec3(0.027, 0.296, 0.117);
        vec3 tipWhimsy = vec3(0.047, 0.479, 0.194);

        vec3 rootCol = mix(rootDay, rootWhimsy, uWonderMode * 0.88);
        vec3 midCol = mix(midDay, midWhimsy, uWonderMode * 0.88);
        vec3 tipCol = mix(tipDay, tipWhimsy, uWonderMode * 0.88);

        vec3 bladeAlbedo = shellT < 0.55
          ? mix(rootCol, midCol, clamp((shellT - 0.20) / 0.35, 0.0, 1.0))
          : mix(midCol, tipCol, clamp((shellT - 0.55) / 0.45, 0.0, 1.0));

        vec3 warmSunPatch = mix(vec3(1.07, 1.04, 0.84), vec3(0.92, 1.05, 0.98), uWonderMode * 0.75);
        vec3 lushEmeraldDip = mix(vec3(0.88, 0.97, 0.90), vec3(0.76, 0.92, 0.88), uWonderMode * 0.75);
        bladeAlbedo *= mix(lushEmeraldDip, warmSunPatch, smoothstep(0.14, 0.86, gn)) * microTint;

        // Wet waterfall-edge darkening
        float wetEdge = computeWetEdge(vWorldPos);
        bladeAlbedo *= mix(1.0, 0.84, wetEdge);

        // Blend crisp recognizable daisy/buttercup blossoms cleanly over velvet blades
        float flMix = clamp(flowerAlpha / max(finalAlpha, 0.001), 0.0, 1.0);
        vec3 baseCol = mix(bladeAlbedo, flowerCol, flMix);

        // Stylized Pixar sunlit wrap + gentle backlit tip translucency + silky velvet Fresnel sheen
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotl = clamp((dot(N, L) + 0.38) / 1.38, 0.0, 1.0);
        float fresnel = pow(max(0.0, 1.0 - max(dot(N, V), 0.0)), 2.6);
        float backlit = smoothstep(-0.35, 0.85, dot(-V, L) * 0.5 + 0.5);

        // Gentle velvety self-shadowing across shell depth (soft lush roots -> sunlit felt tips)
        float shellAO = mix(0.84, 1.04, smoothstep(0.18, 0.96, shellT)) * footContactAO;

        vec3 sunKey = uSunColor * (0.76 + 0.28 * ndotl);
        vec3 skyFill = uShadowTint * (0.24 + 0.10 * (1.0 - ndotl));
        vec3 col = baseCol * (sunKey + skyFill) * shellAO;

        // Soft sunlit backlit tip sheen (warm golden-lime in daylight; subtle moonlit emerald-teal in Whimsy Mode)
        vec3 tipTransDay = mix(vec3(0.38, 0.72, 0.10), uWarmRim * vec3(0.98, 0.86, 0.42), 0.36 + 0.44 * uMoodWarmth);
        vec3 tipTransWhimsy = vec3(0.08, 0.46, 0.34);
        vec3 tipTransCol = mix(tipTransDay, tipTransWhimsy, uWonderMode * 0.85);
        float tipMask = smoothstep(0.50, 1.0, shellT) * (1.0 - flMix * 0.85);
        col += tipTransCol * (tipMask * (0.045 + 0.068 * fresnel + 0.036 * backlit) * footContactAO);

        // Subtle alpine valley atmosphere blend for Tier A rear grassy shelf
        if (vValleyBlend > 0.001) {
          col = mix(col, col * uValleyTint, vValleyBlend);
        }

        gl_FragColor = vec4(col, finalAlpha);
      }
    `,
  });
  mat.customProgramCacheKey = () => 'fluffy-grass-shells-v1';

  const inst = new THREE.InstancedMesh(geo, mat, spans.length);
  inst.name = 'FluffyGrassShells';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.frustumCulled = false;
  inst.renderOrder = 1;
  inst.userData = { excludeFromAO: true, isFluffyGrassShells: true };

  const tmpTint = new THREE.Color();
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    const spanW = Math.max(0.08, sp.x1 - sp.x0);
    const cx = (sp.x0 + sp.x1) * 0.5;
    composeMatrixInto(
      _tmpMat,
      cx,
      sp.topY - GRASS_CAP_TOP_OFFSET,
      sp.zCenter,
      0,
      0,
      0,
      spanW,
      1,
      sp.scaleZ
    );
    inst.setMatrixAt(i, _tmpMat);
    tmpTint.setRGB(sp.valleyBlend, 0, 0);
    inst.setColorAt(i, tmpTint);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();

  parent.add(inst);
  disposables.push(geo, mat, inst);
  return mat;
}

function buildGroundContactAO(
  parent: THREE.Object3D,
  specs: ContactAoSpec[],
  scene: THREE.Scene | null,
  disposables: Disposable[]
): THREE.ShaderMaterial | null {
  if (specs.length === 0) return null;

  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI * 0.5);

  const initWonder =
    typeof scene?.userData?.getWonderMode === 'function' ? Number(scene.userData.getWonderMode()) || 0 : 0;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
    uniforms: {
      uWonderMode: { value: initWonder },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vAoParams;
      void main() {
        vUv = uv;
        #ifdef USE_INSTANCING
          mat4 instModel = modelMatrix * instanceMatrix;
        #else
          mat4 instModel = modelMatrix;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vAoParams = instanceColor;
        #else
          vAoParams = vec3(0.36, 0.0, 0.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * instModel * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uWonderMode;
      varying vec2 vUv;
      varying vec3 vAoParams;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float strength = vAoParams.r;
        float isPill = vAoParams.g;

        // Smooth circular radial AO for props vs rounded-rectangle seam AO for terrace/pillar brick bases
        float dCircle = length(p);
        vec2 q = max(abs(p) - vec2(0.56, 0.44), 0.0);
        float dPill = length(q) / 0.44;
        float d = mix(dCircle, dPill, step(0.5, isPill));

        float falloff = 1.0 - smoothstep(0.06, 1.0, d);
        float alpha = falloff * falloff * strength * 0.82;
        if (alpha < 0.004) discard;

        // Warm deep earth-olive shadow in daylight, cool deep twilight indigo-teal in Whimsy Mode
        vec3 aoCol = mix(vec3(0.026, 0.048, 0.012), vec3(0.012, 0.036, 0.066), uWonderMode * 0.75);
        gl_FragColor = vec4(aoCol, alpha);
      }
    `,
  });
  mat.customProgramCacheKey = () => 'ground-contact-ao-v1';

  const inst = new THREE.InstancedMesh(geo, mat, specs.length);
  inst.name = 'GroundContactAO';
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.frustumCulled = false;
  inst.renderOrder = 2;
  inst.userData = { excludeFromAO: true };

  const tmpParam = new THREE.Color();
  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    // Seat gently atop the velvet canopy (+0.021 above base offset -> surfaceY + 0.033) while solid props depth-occlude the center!
    composeMatrixInto(_tmpMat, sp.x, sp.y + 0.021, sp.z, 0, 0, 0, sp.rx * 2, 1, sp.rz * 2);
    inst.setMatrixAt(i, _tmpMat);
    tmpParam.setRGB(sp.strength, sp.isPill ? 1.0 : 0.0, 0.0);
    inst.setColorAt(i, tmpParam);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.computeBoundingSphere();

  parent.add(inst);
  disposables.push(geo, mat, inst);
  return mat;
}

function createRiverBoulderGeometry(): THREE.BufferGeometry {
  // Organic rounded sculpted wet river boulder with natural geological facets & smooth water-worn shoulders
  const geo = new THREE.SphereGeometry(0.52, 12, 8);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  // Subtle planar rock-cleave normals so each boulder feels hand-carved organic stone (never a smooth ball or flat brick!)
  const planes: Array<[number, number, number, number]> = [
    [0.18, 0.96, 0.22, 0.39],
    [-0.25, -0.92, 0.30, 0.40],
    [0.86, 0.28, 0.42, 0.44],
    [-0.84, 0.32, 0.44, 0.44],
    [0.12, 0.24, 0.96, 0.43],
  ];

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Multi-frequency organic river-rock swell
    const swell =
      1.0 +
      0.11 * Math.sin(x * 5.8 + y * 4.2 + 0.6) +
      0.08 * Math.cos(z * 6.4 - x * 4.6) +
      0.05 * Math.sin(y * 8.5 + z * 7.2);
    x *= swell * 1.06;
    y *= swell * 0.88;
    z *= swell * 0.94;

    // Softly press against organic cleave planes (preserving rounded water-worn shoulders!)
    for (let pi = 0; pi < planes.length; pi++) {
      const [nx, ny, nz, limit] = planes[pi];
      const d = x * nx + y * ny + z * nz;
      if (d > limit) {
        const push = (d - limit) * 0.58;
        x -= nx * push;
        y -= ny * push;
        z -= nz * push;
      }
    }
    pos.setXYZ(i, x, y, z);

    // Rich wet river-rock AO: deep dark crevices underneath, warm river-slate mid, subtle damp moss on upper shoulders!
    const upT = clamp(y * 1.55 + 0.52, 0, 1);
    const sideAO = clamp(1.0 - (Math.abs(x) * 0.26 + Math.max(0, -y) * 0.34), 0.56, 1.0);
    const mossMask =
      clamp((y - 0.14) * 3.0, 0, 1) *
      clamp(0.42 + 0.58 * Math.sin(x * 7.2 + z * 5.4 + 0.9), 0, 1);
    const shade = (0.52 + 0.48 * upT) * sideAO;
    colors[i * 3] = shade * (1.0 - mossMask * 0.22);
    colors[i * 3 + 1] = shade * (1.0 + mossMask * 0.20);
    colors[i * 3 + 2] = shade * (1.0 - mossMask * 0.36);
  }
  pos.needsUpdate = true;
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildWetRiverStoneFoundation(
  mainParent: THREE.Object3D,
  subterraneanParent: THREE.Object3D,
  floorSpans: SpanInterval[],
  worldW3d: number,
  floorTopY: number,
  textures: ClayTextures,
  disposables: Disposable[]
): void {
  const upperMatrices: THREE.Matrix4[] = [];
  const upperColors: THREE.Color[] = [];
  const deepMatrices: THREE.Matrix4[] = [];
  const deepColors: THREE.Color[] = [];

  // Dark wet mossy river-boulder palette matching Act 1 Nano Banana vision foundation!
  const stonePalette = [
    new THREE.Color('#7A6E62'),
    new THREE.Color('#6B6157'),
    new THREE.Color('#86796B'),
    new THREE.Color('#666A5D'),
    new THREE.Color('#74675B'),
  ];
  const deepTint = new THREE.Color('#47403A');

  // Row 0 terracotta brick ends at blockTopY - 1.0 = floorTopY - 0.045 - 0.04 - 1.0 = floorTopY - 1.085 (~ -0.085m).
  // Seat staggered organic rounded wet river boulders snugly beneath Row 0 brick (zero waterfall overlap!)
  const brickBaseY = floorTopY - GRASS_CAP_TOP_OFFSET - 0.04 - 1.0;
  const frontZ = FLOOR_Z_CENTER + 0.68 * FLOOR_SCALE_Z;

  for (let si = 0; si < floorSpans.length; si++) {
    const sp = floorSpans[si];
    const x0 = clamp(wx(sp.a), -3.2, worldW3d + 3.2) + 0.22;
    const x1 = clamp(wx(sp.b), -3.2, worldW3d + 3.2) - 0.22;
    const w = x1 - x0;
    if (w < 0.35) continue;

    // Upper organic wet river-boulder shelf visible right under Row 0 terracotta bricks (16:9 + portrait!)
    const step = 0.66;
    const count = Math.max(1, Math.round(w / step));
    const dx = w / count;
    for (let i = 0; i < count; i++) {
      const seed = 3100 + si * 97 + i * 13;
      const isBig = hashUnit(seed, i, 2) > 0.42;
      const bx = x0 + (i + 0.5) * dx + (hashUnit(seed, i, 3) - 0.5) * dx * 0.16;
      const sx = dx * (isBig ? 1.28 + hashUnit(seed, i, 5) * 0.24 : 1.08 + hashUnit(seed, i, 5) * 0.20);
      const sy = isBig ? 0.68 + hashUnit(seed, i, 7) * 0.16 : 0.56 + hashUnit(seed, i, 7) * 0.14;
      const sz = isBig ? 0.54 + hashUnit(seed, i, 11) * 0.14 : 0.46 + hashUnit(seed, i, 11) * 0.12;
      const by = brickBaseY - (isBig ? 0.22 : 0.26) - hashUnit(seed, i, 13) * 0.08;
      const bz = frontZ + (hashUnit(seed, i, 17) - 0.35) * 0.12;
      const pitch = 0.04 + (hashUnit(seed, i, 18) - 0.5) * 0.16;
      const yaw = (hashUnit(seed, i, 19) - 0.5) * 1.45;
      const roll = (hashUnit(seed, i, 23) - 0.5) * 0.22;

      upperMatrices.push(composeMatrix(bx, by, bz, pitch, yaw, roll, sx, sy, sz));
      upperColors.push(stonePalette[Math.floor(hashUnit(seed, i, 29) * stonePalette.length)]);
    }

    // Deeper portrait-only subterranean stacked rounded river-boulder bedrock (6 staggered courses culled on desktop landscape!)
    const deepRows = [
      { dy: -0.78, sy: 0.68, step: 0.84, darken: 0.22 },
      { dy: -1.36, sy: 0.72, step: 0.92, darken: 0.34 },
      { dy: -1.96, sy: 0.76, step: 1.00, darken: 0.46 },
      { dy: -2.58, sy: 0.80, step: 1.08, darken: 0.56 },
      { dy: -3.22, sy: 0.84, step: 1.14, darken: 0.64 },
      { dy: -3.88, sy: 0.88, step: 1.20, darken: 0.70 },
    ];
    for (let ri = 0; ri < deepRows.length; ri++) {
      const dr = deepRows[ri];
      const dCount = Math.max(1, Math.round(w / dr.step));
      const ddx = w / dCount;
      const stagger = ri % 2 === 0 ? 0.0 : ddx * 0.22;
      for (let i = 0; i < dCount; i++) {
        const seed = 3700 + si * 89 + ri * 41 + i * 17;
        const bx = clamp(
          x0 + (i + 0.5) * ddx + stagger + (hashUnit(seed, i, 3) - 0.5) * ddx * 0.14,
          x0 + ddx * 0.32,
          x1 - ddx * 0.32
        );
        const sx = ddx * (1.32 + hashUnit(seed, i, 5) * 0.22);
        const sy = dr.sy * 1.12 + hashUnit(seed, i, 7) * 0.12;
        const sz = 0.52 + hashUnit(seed, i, 11) * 0.12;
        const by = brickBaseY + dr.dy - hashUnit(seed, i, 13) * 0.06;
        const bz = frontZ - 0.02 + (hashUnit(seed, i, 17) - 0.45) * 0.10;
        const yaw = (hashUnit(seed, i, 19) - 0.5) * 1.6;
        const roll = (hashUnit(seed, i, 23) - 0.5) * 0.20;

        deepMatrices.push(composeMatrix(bx, by, bz, 0.04, yaw, roll, sx, sy, sz));
        const baseC = stonePalette[Math.floor(hashUnit(seed, i, 29) * stonePalette.length)];
        deepColors.push(baseC.clone().lerp(deepTint, dr.darken));
      }
    }
  }

  if (upperMatrices.length === 0 && deepMatrices.length === 0) return;

  const geo = createRiverBoulderGeometry();
  const mat = new THREE.MeshStandardMaterial({
    // Pure organic river-stone mineral grain (zero brick-mortar lines!) + baked crevice AO & mossy shoulders
    color: new THREE.Color('#9E9284'),
    vertexColors: true,
    normalMap: textures.clayNormal || null,
    normalScale: new THREE.Vector2(0.48, 0.48),
    roughness: 0.44,
    metalness: 0.04,
    envMapIntensity: 0.86,
  });
  applyWonderStylizedShading(mat, {
    wrap: 0.28,
    shadowTint: '#4C8AB8',
    shadowTintStrength: 0.18,
    rimColor: '#EAF6FF',
    coolRimColor: '#90D4FF',
    rimStrength: 0.24,
    rimPower: 2.6,
    bottomBounceColor: '#485A4A',
    bottomBounceStrength: 0.06,
  });
  disposables.push(geo, mat);

  const commitCourse = (
    targetParent: THREE.Object3D,
    name: string,
    matrices: THREE.Matrix4[],
    colors: THREE.Color[]
  ) => {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    inst.name = name;
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.userData = { excludeFromAO: true };
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
      inst.setColorAt(i, colors[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    targetParent.add(inst);
    disposables.push(inst);
  };

  commitCourse(mainParent, 'WetRiverStoneFoundation', upperMatrices, upperColors);
  commitCourse(subterraneanParent, 'WetRiverStoneSubterranean', deepMatrices, deepColors);
}

// ---- Ambient Living Wildlife & Diorama Setpieces ----------------------------

interface SetpieceState {
  waterwheels: Array<{ node: THREE.Object3D; speed: number }>;
  lilypads: Array<{ node: THREE.Object3D; baseY: number; phase: number }>;
  butterflies: THREE.Object3D[];
  butterflyMixers: THREE.AnimationMixer[];
  petalMesh: THREE.InstancedMesh | null;
  petalMat: THREE.MeshBasicMaterial | null;
  grassShellMat: THREE.ShaderMaterial | null;
  contactAoMat: THREE.ShaderMaterial | null;
  lastSyncedPreset: string;
  petalSeeds: Array<{
    baseX: number;
    baseY: number;
    baseZ: number;
    speed: number;
    phase: number;
    scale: number;
  }>;
}

function buildWildlifeAndSetpieces(
  parent: THREE.Object3D,
  worldW3d: number,
  gapIntervals: SpanInterval[],
  models: Record<string, THREE.Group | null>,
  animations: Record<string, THREE.AnimationClip[]>,
  disposables: Disposable[]
): SetpieceState {
  const setpieces: SetpieceState = {
    waterwheels: [],
    lilypads: [],
    butterflies: [],
    butterflyMixers: [],
    petalMesh: null,
    petalMat: null,
    grassShellMat: null,
    contactAoMat: null,
    lastSyncedPreset: '',
    petalSeeds: [],
  };

  // 1. Drifting Spring Petals (scales cleanly for 5-screen courses, glows luminously in Wonder Mode!)
  const petalCount = Math.max(28, Math.min(52, Math.round(worldW3d * 0.95)));
  const petalGeo = new THREE.CircleGeometry(0.044, 6);
  const petalMat = new THREE.MeshBasicMaterial({
    color: '#FFF3F8',
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  setpieces.petalMat = petalMat;
  const petalInst = new THREE.InstancedMesh(petalGeo, petalMat, petalCount);
  petalInst.name = 'DriftingSpringPetals';
  petalInst.userData.excludeFromAO = true;
  petalInst.renderOrder = 4;

  const petalPalette = [
    new THREE.Color('#FFE878'),
    new THREE.Color('#FFD1E4'),
    new THREE.Color('#FFF6BF'),
    new THREE.Color('#FFFFFF'),
  ];
  for (let i = 0; i < petalCount; i++) {
    const seed = {
      baseX: hashUnit(811, i, 3) * (worldW3d + 4) - 2,
      baseY: 1.4 + hashUnit(811, i, 5) * 3.1,
      baseZ: -1.8 + hashUnit(811, i, 7) * 2.8,
      speed: 0.25 + hashUnit(811, i, 11) * 0.42,
      phase: hashUnit(811, i, 13) * Math.PI * 2,
      scale: 0.75 + hashUnit(811, i, 17) * 0.55,
    };
    setpieces.petalSeeds.push(seed);
    petalInst.setColorAt(i, petalPalette[i % petalPalette.length]);
    petalInst.setMatrixAt(
      i,
      composeMatrix(seed.baseX, seed.baseY, seed.baseZ, 0, 0, 0, seed.scale, seed.scale, seed.scale)
    );
  }
  petalInst.instanceMatrix.needsUpdate = true;
  if (petalInst.instanceColor) petalInst.instanceColor.needsUpdate = true;
  petalInst.computeBoundingSphere();
  parent.add(petalInst);
  disposables.push(petalGeo, petalMat, petalInst);
  setpieces.petalMesh = petalInst;

  // 2. Fluttering Butterflies (3 iconic butterflies across Screen 1, mid-level & Screen 4 bridge)
  const bCount = Math.min(3, Math.max(2, Math.round(worldW3d / 11.0)));
  const wingGeo = new THREE.CircleGeometry(0.068, 7);
  const bColors = ['#FFE066', '#FF99B8', '#8EE6FF', '#C4A6FF'];
  disposables.push(wingGeo);

  for (let i = 0; i < bCount; i++) {
    const cx = 2.2 + i * (worldW3d / bCount) + (hashUnit(977, i, 3) - 0.5) * 2.0;
    const cy = 1.65 + hashUnit(977, i, 5) * 1.45;
    const cz = -0.8 - hashUnit(977, i, 7) * 2.2;
    const phase = hashUnit(977, i, 11) * Math.PI * 2;

    let bNode: THREE.Object3D;
    let wingL: THREE.Mesh | null = null;
    let wingR: THREE.Mesh | null = null;
    if (models.butterfly) {
      bNode = models.butterfly.clone(true);
      bNode.scale.setScalar(0.72 + hashUnit(977, i, 13) * 0.28);
      if (animations.butterfly && animations.butterfly.length > 0) {
        const mixer = new THREE.AnimationMixer(bNode);
        const clip = animations.butterfly.find((c) => /flutter/i.test(c.name)) || animations.butterfly[0];
        const act = mixer.clipAction(clip);
        act.time = (phase / (Math.PI * 2)) * clip.duration;
        act.play();
        setpieces.butterflyMixers.push(mixer);
      }
    } else {
      bNode = new THREE.Group();
      const bMat = new THREE.MeshBasicMaterial({
        color: bColors[i % bColors.length],
        side: THREE.DoubleSide,
      });
      disposables.push(bMat);
      wingL = new THREE.Mesh(wingGeo, bMat);
      wingL.position.x = -0.052;
      wingL.scale.set(1.1, 0.78, 1);
      wingR = new THREE.Mesh(wingGeo, bMat);
      wingR.position.x = 0.052;
      wingR.scale.set(1.1, 0.78, 1);
      bNode.add(wingL, wingR);
    }
    bNode.name = `Butterfly_${i}`;
    bNode.position.set(cx, cy, cz);
    bNode.userData = { excludeFromAO: true, cx, cy, cz, phase, wingL, wingR };
    parent.add(bNode);
    setpieces.butterflies.push(bNode);
  }

  // 3. Rustic Spinning Waterwheels tucked beside canyon streams (Screen 1 & Screen 3 valleys)
  if (models.waterwheel) {
    const wheelXs = worldW3d > 20 ? [8.4, 18.8] : [worldW3d * 0.5];
    for (let i = 0; i < wheelXs.length; i++) {
      const wheel = models.waterwheel.clone(true);
      wheel.name = `CanyonWaterwheel_${i}`;
      wheel.position.set(wheelXs[i], 0.14, -4.15);
      wheel.rotation.y = 0.16;
      wheel.scale.setScalar(0.88);
      wheel.traverse((c: any) => {
        if (c.isMesh) {
          c.castShadow = false;
          c.receiveShadow = false;
        }
      });
      parent.add(wheel);
      setpieces.waterwheels.push({ node: wheel, speed: 0.72 + i * 0.14 });
    }
  }

  // 4. Instanced Bobbing Lilypads tucked gently near the back of floor water gaps (3 draw calls total)
  if (models.lilypad && Array.isArray(gapIntervals) && gapIntervals.length > 0) {
    const padBatcher = new ModelInstanceBatcher(false);
    for (let i = 0; i < gapIntervals.length; i++) {
      const gap = gapIntervals[i];
      const cx = (wx(gap.a) + wx(gap.b)) * 0.5;
      const sc = 0.75 + hashUnit(941, i, 5) * 0.25;
      padBatcher.add(
        'lilypad',
        composeMatrix(
          cx + (i % 2 === 0 ? -0.10 : 0.10),
          WATER_SURFACE_Y + 0.015,
          FLOOR_Z_CENTER - 0.34,
          0,
          hashUnit(941, i, 3) * Math.PI * 2,
          0,
          sc,
          sc,
          sc
        ),
        { castShadow: false, receiveShadow: true }
      );
    }
    const padGroup = new THREE.Group();
    padGroup.name = 'GapLilypads';
    padBatcher.build(padGroup, models, disposables);
    parent.add(padGroup);
    setpieces.lilypads.push({ node: padGroup, baseY: 0, phase: 0.4 });
  }

  return setpieces;
}

// ---- Panoramic Backdrop (Mountains, Canyon Pillars, Clouds, Mist, Shafts) ---

function enqueuePanoramicBackdrop(
  parent: THREE.Object3D,
  worldW3d: number,
  models: Record<string, THREE.Group | null>,
  batcher: ModelInstanceBatcher,
  clouds: THREE.Object3D[],
  mistMaterials: THREE.ShaderMaterial[],
  disposables: Disposable[],
  gapCentersX: number[] = []
): void {
  const minX = -10.0;
  const maxX = worldW3d + 10.0;
  const hasWideSlab = Boolean(models.dirt_slab_wide);
  const hasRoundTree = Boolean(models.tree_round_canopy);
  const hasStripedHill = Boolean(models.hill_mound_striped);
  const hasStoneArch = Boolean(models.stone_arch);

  // 1. Broad Faceted Snow-Capped Alpine Peaks across 2 Staggered Depth Planes
  const heroXs: number[] = [];
  let curX = -3.4;
  let idxA = 0;
  while (curX <= maxX + 6.0) {
    heroXs.push(curX);
    const zA = -17.6 - hashUnit(401, idxA, 3) * 2.2;
    const syA = 7.0 + hashUnit(401, idxA, 7) * 1.1;
    const sxA = 6.0 + hashUnit(401, idxA, 11) * 1.3;
    const baseYA = -5.3 + hashUnit(401, idxA, 13) * 0.4;
    // Unified alpine peak InstancedMesh with varied yaw & aspect silhouette (-2 draw calls behind DoF!)
    const mKey = 'mountain_alpine';
    batcher.add(
      mKey,
      composeMatrix(curX, baseYA, zA, 0, (hashUnit(401, idxA, 19) - 0.5) * Math.PI * 2, 0, sxA, syA, sxA * 0.92),
      { castShadow: false, receiveShadow: false }
    );
    curX += 12.8 + hashUnit(401, idxA, 23) * 1.6;
    idxA++;
  }

  const valleyPeakXs = [heroXs[0] - 6.8];
  for (let i = 0; i < heroXs.length - 1; i++) valleyPeakXs.push((heroXs[i] + heroXs[i + 1]) * 0.5);
  valleyPeakXs.push(heroXs[heroXs.length - 1] + 6.8);

  for (let idxB = 0; idxB < valleyPeakXs.length; idxB++) {
    const zB = -26.5 - hashUnit(509, idxB, 5) * 3.0;
    const syB = 5.6 + hashUnit(509, idxB, 9) * 1.3;
    const sxB = 5.8 + hashUnit(509, idxB, 15) * 1.3;
    const baseYB = -8.1 + hashUnit(509, idxB, 21) * 0.55;
    const mKey = 'mountain_alpine';
    batcher.add(
      mKey,
      composeMatrix(
        valleyPeakXs[idxB] + (hashUnit(509, idxB, 25) - 0.5) * 0.9,
        baseYB,
        zB,
        0,
        (hashUnit(509, idxB, 29) - 0.5) * Math.PI * 2,
        0,
        sxB,
        syB,
        sxB * 0.94
      ),
      { castShadow: false, receiveShadow: false }
    );
  }

  // 2. Soft Translucent Valley Mist Planes (Z = -6.5 & Z = -13.5) + Golden Sun Shafts
  const mistSpanW = worldW3d + 36.0;
  const mistCenterX = worldW3d * 0.5;
  const nearMist = createValleyMistPlane({
    width: mistSpanW,
    height: 6.4,
    centerX: mistCenterX,
    centerY: -1.1,
    z: -6.5,
    colorHex: '#C2EBFF',
    opacity: 0.36,
    driftSpeed: 0.14,
    tier: 'near',
  });
  const farMist = createValleyMistPlane({
    width: mistSpanW + 12.0,
    height: 7.4,
    centerX: mistCenterX,
    centerY: -0.7,
    z: -13.5,
    colorHex: '#B2E2FF',
    opacity: 0.44,
    driftSpeed: 0.09,
    tier: 'far',
  });
  parent.add(nearMist.mesh, farMist.mesh);
  disposables.push(nearMist.geo, nearMist.mat, farMist.geo, farMist.mat);
  mistMaterials.push(nearMist.mat, farMist.mat);

  createVolumetricSunShafts(parent, worldW3d, disposables, mistMaterials);

  // 3. Multi-Plane Wonder Midground: Iconic Rounded Striped Hills, Viaduct Stone Arches & Selective Pine/Canopy Islands
  // 3a. Iconic Super Mario Bros. Wonder pastel striped hills (replaces boxy background cube clutter!)
  if (hasStripedHill) {
    let xH = minX + 0.8;
    let idxH = 0;
    while (xH <= maxX + 1.5) {
      const farTier = idxH % 2 === 1;
      const hz = farTier
        ? -10.4 - hashUnit(641, idxH, 3) * 2.8
        : -6.8 - hashUnit(641, idxH, 5) * 2.2;
      const hy = farTier
        ? -2.35 + hashUnit(641, idxH, 7) * 0.65
        : -2.55 + hashUnit(641, idxH, 11) * 0.55;
      const hs = farTier
        ? 2.25 + hashUnit(641, idxH, 13) * 0.95
        : 1.65 + hashUnit(641, idxH, 17) * 0.72;
      const valleyBlend = clamp((Math.abs(hz) - 4.0) / 10.0, 0, 1) * 0.18 + 0.06;
      const hCol = new THREE.Color('#FFFFFF').lerp(VALLEY_COOL_ALPINE, valleyBlend);
      batcher.add(
        'hill_mound_striped',
        composeMatrix(xH, hy, hz, 0, (hashUnit(641, idxH, 19) - 0.5) * 0.45, 0, hs * 1.08, hs * (0.92 + hashUnit(641, idxH, 23) * 0.34), hs),
        { color: hCol, castShadow: false, receiveShadow: false }
      );
      // Crown select striped hills with a joyful broadleaf canopy tree / pine + perched pastel meadow bushes!
      const hScaleY = hs * (0.92 + hashUnit(641, idxH, 23) * 0.34);
      const crownY = hy + 1.18 * hScaleY - 0.08;
      if (hashUnit(641, idxH, 29) > 0.34) {
        const tKey = hasRoundTree && idxH % 2 === 0 ? 'tree_round_canopy' : 'pine_tree';
        const ts = 0.92 + hashUnit(641, idxH, 31) * 0.42;
        const tx = xH + (hashUnit(641, idxH, 37) - 0.5) * 0.35;
        batcher.add(
          tKey,
          composeMatrix(tx, crownY, hz + 0.12, 0, hashUnit(641, idxH, 41) * Math.PI * 2, 0, ts, ts, ts),
          { color: hCol, castShadow: false, receiveShadow: false }
        );
        if (models.meadow_bush && hashUnit(641, idxH, 47) > 0.45) {
          const bs = 0.88 + hashUnit(641, idxH, 53) * 0.36;
          batcher.add(
            'meadow_bush',
            composeMatrix(tx + (idxH % 2 === 0 ? 0.52 : -0.52), crownY - 0.08, hz + 0.24, 0, idxH * 1.3, 0, bs, bs * 0.92, bs),
            { color: hCol, castShadow: false, receiveShadow: true }
          );
        }
      }
      xH += 3.9 + hashUnit(641, idxH, 43) * 1.9;
      idxH++;
    }
  }

  // 3b. Storybook Mossy Limestone Viaduct Arches framing midground canyon waterfall passes!
  if (hasStoneArch) {
    const archXs =
      gapCentersX.length > 0
        ? gapCentersX
        : [worldW3d * 0.25, worldW3d * 0.58, worldW3d * 0.84];
    for (let ai = 0; ai < archXs.length; ai++) {
      const ax = archXs[ai] + (ai % 2 === 0 ? 0.35 : -0.35);
      const az = -4.8 - (ai % 2) * 1.55;
      const asc = 1.55 + (ai % 2) * 0.28;
      const aCol = new THREE.Color('#FFFFFF').lerp(VALLEY_COOL_ALPINE, 0.10 + (ai % 2) * 0.05);
      batcher.add(
        'stone_arch',
        composeMatrix(ax, -2.18, az, 0, (ai % 2 === 0 ? 0.08 : -0.08), 0, asc * 1.08, asc, asc * 0.95),
        { color: aCol, castShadow: false, receiveShadow: true }
      );
    }
  }

  // 3c. Selective Near-Mid Valley Islands (airier spacing so Wonder striped hills & stone arches shine & tris stay < 1.5M!)
  let xI = minX + 1.8;
  let idxI = 0;
  while (xI <= maxX) {
    const tier = idxI % 2;
    const cz =
      tier === 0
        ? -3.9 - hashUnit(613, idxI, 3) * 1.5
        : -6.5 - hashUnit(613, idxI, 5) * 1.8;
    const topY =
      tier === 0
        ? -0.58 + hashUnit(613, idxI, 7) * 1.05
        : -0.22 + hashUnit(613, idxI, 11) * 1.05;
    const widthU = 1.60 + hashUnit(613, idxI, 13) * 0.95;
    const seed = 2100 + idxI * 67;
    const x0 = xI - widthU * 0.5;
    const x1 = xI + widthU * 0.5;
    const rows = 1;
    const valleyBlend = cz <= -3.8 ? clamp((Math.abs(cz) - 3.6) / 7.8, 0, 1) * 0.14 + 0.08 : 0;
    const vCol =
      valleyBlend > 0 ? new THREE.Color('#FFFFFF').lerp(VALLEY_COOL_ALPINE, valleyBlend) : null;

    // Lean single-bucket valley island ledge (shares rear Tier A/B grass_cap_mid + dirt_slab_wide -> saves 3 draw calls!)
    const islandCapY = topY - GRASS_CAP_TOP_OFFSET;
    batcher.add('grass_cap_mid', composeMatrix(xI, islandCapY, cz, 0, 0, 0, widthU, 1, 0.92), {
      color: vCol,
      castShadow: false,
      receiveShadow: true,
    });
    const islandBrickKey = hasWideSlab ? 'dirt_slab_wide' : 'dirt_deep_block';
    const islandBrickSx = hasWideSlab ? widthU * 0.5 : widthU;
    const islandBrickSz = 0.92 * (0.985 + hashUnit(seed, idxI, 604) * 0.03);
    batcher.add(islandBrickKey, composeMatrix(xI, islandCapY - 0.04, cz, 0, 0, 0, islandBrickSx, 1, islandBrickSz), {
      color: computeBrickColor(seed, idxI, 601, 0.94, valleyBlend),
      castShadow: false,
      receiveShadow: true,
    });

    const treeCount = widthU > 2.25 ? 2 : 1;
    for (let ti = 0; ti < treeCount; ti++) {
      const frac = treeCount === 1 ? 0.5 + (hashUnit(seed, ti, 9) - 0.5) * 0.18 : 0.27 + ti * 0.46;
      const tx = lerp(x0 + 0.28, x1 - 0.28, frac);
      const tz = cz + (hashUnit(seed, ti, 11) - 0.5) * 0.34;
      const ps = 0.86 + hashUnit(seed, ti, 17) * 0.44;
      const treeKey = hasRoundTree && (idxI + ti) % 2 === 1 ? 'tree_round_canopy' : 'pine_tree';
      batcher.add(
        treeKey,
        composeMatrix(
          tx,
          topY + 0.004,
          tz,
          0,
          hashUnit(seed, ti, 13) * Math.PI * 2,
          0,
          ps,
          ps * (0.95 + hashUnit(seed, ti, 19) * 0.20),
          ps
        ),
        { color: vCol, castShadow: false, receiveShadow: false }
      );
    }

    if (hashUnit(seed, 7, 61) < 0.35) {
      const side = hashUnit(seed, 7, 67) > 0.5 ? 1 : -1;
      const rx = clamp(xI + side * (widthU * (0.26 + hashUnit(seed, 3, 29) * 0.16)), x0 + 0.20, x1 - 0.20);
      const rs = 0.75 + hashUnit(seed, 4, 31) * 0.70;
      batcher.add(
        'pebble',
        composeMatrix(rx, topY + 0.004, cz + (hashUnit(seed, 3, 33) - 0.3) * 0.42, 0, hashUnit(seed, 5, 37) * Math.PI * 2, 0, rs, rs, rs),
        { color: vCol, castShadow: false, receiveShadow: true }
      );
    }
    if (hashUnit(seed, 11, 71) < 0.45) {
      const mKey = hashUnit(seed, 11, 73) > 0.45 ? 'mushroom_tan' : 'mushroom_red';
      const mx = lerp(x0 + 0.22, x1 - 0.22, hashUnit(seed, 11, 79));
      const mz = cz + 0.16 + hashUnit(seed, 11, 83) * 0.24;
      const ms = 0.85 + hashUnit(seed, 11, 89) * 0.32;
      batcher.add(mKey, composeMatrix(mx, topY + 0.004, mz, 0, hashUnit(seed, 11, 97) * Math.PI * 2, 0, ms, ms, ms), {
        color: vCol,
        castShadow: false,
        receiveShadow: true,
      });
    }

    xI += 7.2 + hashUnit(613, idxI, 17) * 2.4;
    idxI++;
  }

  // 4. Single Instanced Drifting Cumulus Cloud Mesh with 3 sculpted aspect profiles (-2 calls & 1 matrix upload/frame!)
  const cloudGroup = new THREE.Group();
  cloudGroup.name = 'DioramaClouds';
  parent.add(cloudGroup);
  const wrapMinX = minX - 4.0;
  const wrapMaxX = maxX + 4.0;
  const cloudVariantKeys = ['cloud_puff'];
  const cloudAspectProfiles: Array<[number, number]> = [
    [1.0, 0.94],
    [1.26, 0.80],
    [0.88, 1.12],
  ];

  const cloudSpecsByVariant: Array<
    Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      driftSpeed: number;
      phase: number;
    }>
  > = [[]];

  let xC = minX - 1.8;
  let idxC = 0;
  while (xC <= maxX + 2.0) {
    const [ax, ay] = cloudAspectProfiles[idxC % cloudAspectProfiles.length];
    const baseS = 0.72 + hashUnit(727, idxC, 11) * 0.46;
    cloudSpecsByVariant[0].push({
      x: xC,
      y: 3.85 + hashUnit(727, idxC, 7) * 1.38,
      z: -9.2 - hashUnit(727, idxC, 3) * 6.4,
      sx: baseS * ax,
      sy: baseS * ay,
      sz: baseS,
      driftSpeed: 0.10 + hashUnit(727, idxC, 13) * 0.14,
      phase: hashUnit(727, idxC, 19) * Math.PI * 2,
    });
    xC += 4.4 + hashUnit(727, idxC, 23) * 2.1;
    idxC++;
  }

  for (let vi = 0; vi < cloudVariantKeys.length; vi++) {
    const specs = cloudSpecsByVariant[vi];
    if (specs.length === 0) continue;
    const protoKey = cloudVariantKeys[vi];
    const cloudProto = models[protoKey] || createFallbackModel('cloud_puff');
    cloudProto.updateMatrixWorld(true);

    let cloudSrcMesh: THREE.Mesh | null = null;
    cloudProto.traverse((c: any) => {
      if (!cloudSrcMesh && c.isMesh && c.geometry) cloudSrcMesh = c;
    });
    if (!cloudSrcMesh) continue;

    const src = cloudSrcMesh as THREE.Mesh;
    const cloudInst = new THREE.InstancedMesh(src.geometry, src.material, specs.length);
    cloudInst.name = `Inst_DioramaClouds_${vi}`;
    cloudInst.castShadow = false;
    cloudInst.receiveShadow = false;
    cloudInst.frustumCulled = false;
    const localMat = src.matrixWorld.clone();

    for (let i = 0; i < specs.length; i++) {
      const sp = specs[i];
      const proxy = new THREE.Object3D();
      proxy.position.set(sp.x, sp.y, sp.z);
      proxy.scale.set(sp.sx, sp.sy, sp.sz);
      proxy.userData = {
        driftSpeed: sp.driftSpeed,
        baseY: sp.y,
        phase: sp.phase,
        minX: wrapMinX,
        maxX: wrapMaxX,
        cloudInst,
        cloudIndex: i,
        cloudLocalMat: localMat,
      };
      composeMatrixInto(_tmpMat, sp.x, sp.y, sp.z, 0, 0, 0, sp.sx, sp.sy, sp.sz);
      _tmpMat.multiply(localMat);
      cloudInst.setMatrixAt(i, _tmpMat);
      clouds.push(proxy);
    }
    cloudInst.instanceMatrix.needsUpdate = true;
    cloudGroup.add(cloudInst);
    disposables.push(cloudInst);
  }
}

// ---- Per-Frame Living World Updaters ----------------------------------------

const _dirtyCloudInsts: THREE.InstancedMesh[] = [];

export function updateWorldClouds(
  clouds: THREE.Object3D[] | null | undefined,
  dt: number,
  elapsed = 0
): void {
  if (!Array.isArray(clouds) || clouds.length === 0) return;
  const safeDt = Number.isFinite(dt) ? dt : 0;
  const t = Number.isFinite(elapsed) ? elapsed : 0;
  _dirtyCloudInsts.length = 0;
  for (let i = 0; i < clouds.length; i++) {
    const cld = clouds[i];
    if (!cld || !cld.userData) continue;
    const {
      driftSpeed = 0.14,
      baseY = cld.position.y,
      phase = 0,
      minX = -14,
      maxX = 48,
      cloudInst,
      cloudIndex,
      cloudLocalMat,
    } = cld.userData;
    cld.position.x += driftSpeed * safeDt;
    if (cld.position.x > maxX) cld.position.x = minX;
    const bob = Math.sin(t * 0.55 + phase);
    const puff = 1 + Math.sin(t * 0.72 + phase * 1.4) * 0.028;
    cld.position.y = baseY + bob * 0.085;
    if (cloudInst && typeof cloudIndex === 'number') {
      composeMatrixInto(
        _tmpMat,
        cld.position.x,
        cld.position.y,
        cld.position.z,
        0,
        0,
        0,
        cld.scale.x * (2 - puff),
        cld.scale.y * puff,
        cld.scale.z
      );
      if (cloudLocalMat) _tmpMat.multiply(cloudLocalMat);
      cloudInst.setMatrixAt(cloudIndex, _tmpMat);
      if (_dirtyCloudInsts.indexOf(cloudInst) === -1) {
        _dirtyCloudInsts.push(cloudInst);
      }
    }
  }
  for (let i = 0; i < _dirtyCloudInsts.length; i++) {
    _dirtyCloudInsts[i].instanceMatrix.needsUpdate = true;
  }
}

export function updateFoliagePlayer(
  worldHandles: SandboxWorldHandle | WorldFoliageHandles | null | undefined,
  x: number,
  y: number,
  z: number,
  speed = 0,
  vx?: number,
  vy?: number
): void {
  const handles = (worldHandles as SandboxWorldHandle)?.foliageHandles || (worldHandles as WorldFoliageHandles);
  if (!handles?.playerUniform) return;
  const pu = handles.playerUniform.value;
  const pv = handles.playerVelUniform?.value;
  const tx = Number.isFinite(x) ? x : -999;
  const ty = Number.isFinite(y) ? y : -999;
  const tz = Number.isFinite(z) ? z : 0;
  const sp = Number.isFinite(speed) ? Math.abs(speed) : 0;
  // Smooth spring follow + damped directional velocity wake for Wonder meadow rustle
  if (pu.x < -500) {
    pu.set(tx, ty, tz, sp);
    if (pv) pv.set(0, 0, 0);
  } else {
    const rawVx = typeof vx === 'number' && Number.isFinite(vx) ? vx : (tx - pu.x) * 14.0;
    const rawVy = typeof vy === 'number' && Number.isFinite(vy) ? vy : (ty - pu.y) * 14.0;
    pu.x += (tx - pu.x) * 0.32;
    pu.y += (ty - pu.y) * 0.32;
    pu.z += (tz - pu.z) * 0.32;
    pu.w += (sp - pu.w) * 0.25;
    if (pv) {
      const targetWake = clamp(Math.hypot(rawVx, rawVy) * 0.32 + sp * 0.18, 0, 1.5);
      pv.x += (clamp(rawVx, -6, 6) - pv.x) * 0.22;
      pv.y += (clamp(rawVy, -6, 6) - pv.y) * 0.22;
      pv.z += (targetWake - pv.z) * 0.18;
    }
  }
}

export function triggerFoliageImpulse(
  worldHandles: SandboxWorldHandle | WorldFoliageHandles | null | undefined,
  x3: number,
  y3: number,
  z3 = 0.44,
  strength = 1.0
): void {
  const handles = (worldHandles as SandboxWorldHandle)?.foliageHandles || (worldHandles as WorldFoliageHandles);
  if (!handles?.impulseUniform) return;
  const s = clamp(Number.isFinite(strength) ? strength : 1.0, 0.1, 1.5);
  handles.impulseUniform.value.set(
    Number.isFinite(x3) ? x3 : 0,
    Number.isFinite(y3) ? y3 : 1,
    Number.isFinite(z3) ? z3 : 0.44,
    s
  );
}

export function updateWorldFoliage(
  worldHandles: SandboxWorldHandle | WorldFoliageHandles | null | undefined,
  t: number
): void {
  if (!worldHandles) return;
  const time = Number.isFinite(t) ? t : 0;
  const handles = (worldHandles as SandboxWorldHandle).foliageHandles || (worldHandles as WorldFoliageHandles);
  const dt = Math.max(0, Math.min(0.1, time - (handles.prevWindTime ?? time)));
  handles.prevWindTime = time;
  if (handles.windUniform) {
    handles.windUniform.value = time;
  }
  if (handles.impulseUniform && handles.impulseUniform.value.w > 0) {
    handles.impulseUniform.value.w = Math.max(0, handles.impulseUniform.value.w - dt * 1.85);
  }
  const pu = handles.playerUniform?.value;
  if (Array.isArray(handles.swayingVines)) {
    for (let i = 0; i < handles.swayingVines.length; i++) {
      const vine = handles.swayingVines[i];
      if (!vine) continue;
      const ud = vine.userData || {};
      const phase = ud.swayPhase || 0;
      const amp = ud.swayAmp || 0.032;
      let targetPush = 0;
      if (pu && pu.x > -500) {
        const dx = vine.position.x - pu.x;
        const dy = (ud.midY ?? vine.position.y) - pu.y;
        const dist = Math.hypot(dx, dy * 0.65);
        if (dist < 0.85) {
          targetPush = Math.sign(dx || 1) * (1.0 - dist / 0.85) * 0.14;
        }
      }
      ud.pushAngle = (ud.pushAngle || 0) + (targetPush - (ud.pushAngle || 0)) * 0.18;
      const gust = 0.85 + 0.30 * Math.sin(time * 0.6 + phase * 0.5);
      vine.rotation.z =
        (Math.sin(time * 1.85 + phase) * amp +
        Math.sin(time * 3.1 + phase * 1.7) * (amp * 0.35)) * gust +
        ud.pushAngle;
      vine.rotation.y = Math.sin(time * 1.15 + phase) * 0.065 + ud.pushAngle * 0.35;
    }
  }
  if (Array.isArray(handles.mistMaterials)) {
    for (let i = 0; i < handles.mistMaterials.length; i++) {
      const mat = handles.mistMaterials[i];
      if (mat?.uniforms?.uTime) mat.uniforms.uTime.value = time;
    }
  }
}

function stepSetpieces(
  setpieces: SetpieceState | null | undefined,
  t: number,
  lastState: { prevT: number | null },
  scene?: THREE.Scene | null,
  playerX?: number
): void {
  if (!setpieces) return;
  const time = Number.isFinite(t) ? t : 0;
  const dt = lastState.prevT === null ? 0.016 : clamp(time - lastState.prevT, 0, 0.05);
  lastState.prevT = time;
  const focusX = typeof playerX === 'number' && playerX > -500 ? playerX : null;

  // Spinning valley waterwheels (skip off-screen wheels for lower CPU!)
  for (let i = 0; i < setpieces.waterwheels.length; i++) {
    const w = setpieces.waterwheels[i];
    const isNear = focusX === null || Math.abs(w.node.position.x - focusX) <= 13.0;
    w.node.visible = isNear;
    if (isNear) w.node.rotation.z = -time * w.speed;
  }
  // Bobbing water-gap lilypads (vertical bob only — never rotate instanced group around world origin!)
  for (let i = 0; i < setpieces.lilypads.length; i++) {
    const p = setpieces.lilypads[i];
    p.node.position.y = p.baseY + Math.sin(time * 2.4 + p.phase) * 0.014;
  }
  // Fluttering valley butterflies (lemniscate flight path; skip off-screen mixer skinning for lower CPU!)
  for (let i = 0; i < setpieces.butterflies.length; i++) {
    const b = setpieces.butterflies[i];
    const { cx, cy, cz, phase, wingL, wingR } = b.userData;
    const isNear = focusX === null || Math.abs(cx - focusX) <= 11.5;
    b.visible = isNear;
    if (!isNear) continue;
    if (setpieces.butterflyMixers[i]) {
      setpieces.butterflyMixers[i].update(dt);
    }
    const a = time * 0.72 + phase;
    const nx = cx + Math.sin(a) * 1.15;
    const ny = cy + Math.sin(a * 2.0) * 0.34;
    const nz = cz + Math.cos(a) * 0.45;
    const dx = Math.cos(a) * 1.15;
    b.position.set(nx, ny, nz);
    b.rotation.y = dx >= 0 ? 0.35 : Math.PI - 0.35;
    if (wingL && wingR) {
      const flap = Math.sin(time * 16.0 + phase * 3.0) * 0.92;
      wingL.rotation.y = flap;
      wingR.rotation.y = -flap;
    }
  }
  // Sync Pixar FluffyGrassShells & GroundContactAO with active Lighting Preset & Whimsy Mode (zero allocs!)
  const wonderW =
    typeof scene?.userData?.getWonderMode === 'function'
      ? Number(scene.userData.getWonderMode()) || 0
      : 0;
  if (setpieces.grassShellMat) {
    const gu = setpieces.grassShellMat.uniforms;
    gu.uWonderMode.value = wonderW;
    const presetKey = ((scene?.userData?.lightingPreset as LightingPreset) || 'sunny') as LightingPreset;
    if (presetKey !== setpieces.lastSyncedPreset) {
      setpieces.lastSyncedPreset = presetKey;
      const p = LIGHTING_PRESETS[presetKey] || LIGHTING_PRESETS.sunny;
      gu.uSunDir.value.set(p.sun.offset[0], p.sun.offset[1], p.sun.offset[2]).normalize();
      gu.uSunColor.value.set(p.sun.color);
      gu.uShadowTint.value.set(p.hemi.sky);
      gu.uWarmRim.value.set(p.warmRim.color);
      gu.uMoodWarmth.value =
        presetKey === 'golden_hour' || presetKey === 'alpenglow_sunset' ? 1.0 : 0.0;
    }
  }
  if (setpieces.contactAoMat) {
    setpieces.contactAoMat.uniforms.uWonderMode.value = wonderW;
  }

  // Drifting golden sunlit pollen + sakura blossoms (transforming into cyan-gold star sparks in Wonder Mode!)
  if (setpieces.petalMesh) {
    if (setpieces.petalMat) {
      setpieces.petalMat.opacity = 0.76 + wonderW * 0.22;
      setpieces.petalMat.color.setRGB(
        1.0 + wonderW * 0.32,
        0.96 + wonderW * 0.68,
        0.94 + wonderW * 0.96
      );
    }
    const seeds = setpieces.petalSeeds;
    const speedDir = wonderW > 0.25 ? -0.52 : 0.35; // float gracefully upward like magic petals during Wonder Mode!
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i];
      const px = s.baseX + Math.sin(time * (0.75 + wonderW * 0.5) + s.phase) * (0.65 + wonderW * 0.3);
      const py = 1.2 + (((s.baseY - time * s.speed * speedDir) % 3.6) + 3.6) % 3.6;
      const pz = s.baseZ + Math.cos(time * 0.6 + s.phase) * 0.32;
      const sc = s.scale * (1.0 + wonderW * (0.35 + 0.18 * Math.sin(time * 5.0 + s.phase)));
      setpieces.petalMesh.setMatrixAt(
        i,
        composeMatrixInto(_tmpMat, px, py, pz, time * 1.2 + s.phase, time * 0.9 + s.phase, time * 0.7, sc, sc, sc)
      );
    }
    setpieces.petalMesh.instanceMatrix.needsUpdate = true;
  }
}

// ---- Public Entry Point -----------------------------------------------------

export async function buildSandboxWorld(
  scene: THREE.Scene | null,
  level: LevelData,
  gltfLoader?: GLTFLoader | null,
  texLoader?: THREE.TextureLoader | null
): Promise<SandboxWorldHandle> {
  const activeGltfLoader = (gltfLoader as any)?.dracoLoader
    ? (gltfLoader as GLTFLoader)
    : createSharedGltfLoader();
  const activeTexLoader = texLoader || new THREE.TextureLoader();

  const disposables: Disposable[] = [];
  const [textures, { models, animations }] = await Promise.all([
    loadClayTextures(activeTexLoader),
    loadWorldModels(activeGltfLoader, level),
  ]);
  for (const t of Object.values(textures)) {
    if (t) disposables.push(t);
  }

  const windUniform = { value: 0 };
  const playerUniform = { value: new THREE.Vector4(-999, -999, 0, 0) };
  const playerVelUniform = { value: new THREE.Vector3(0, 0, 0) };
  const impulseUniform = { value: new THREE.Vector4(-999, -999, 0, 0) };
  const swayingVines: THREE.Group[] = [];
  const mistMaterials: THREE.ShaderMaterial[] = [];

  const worldWPx = worldWidthPx(level);
  const gapIntervals = computeGapIntervals(level?.floor_gaps, worldWPx);
  const waterGapUniforms = createWaterGapUniforms(
    gapIntervals.map((g) => (wx(g.a) + wx(g.b)) * 0.5)
  );

  // Upgrade loaded Blender prototypes with Nano Banana 3 PBR sets, Wonder shading, wet waterfall gloss & wind sway
  for (const capKey of [
    'grass_cap_single',
    'grass_cap_left',
    'grass_cap_mid',
    'grass_cap_mid_b',
    'grass_cap_right',
  ]) {
    enhanceTerrainPrototype(models[capKey], 'grass', textures, waterGapUniforms);
  }
  enhanceTerrainPrototype(models.dirt_zigzag_block, 'zigzag', textures, waterGapUniforms);
  enhanceTerrainPrototype(models.dirt_zigzag_block_b, 'zigzag', textures, waterGapUniforms);
  enhanceTerrainPrototype(models.dirt_deep_block, 'deep', textures, waterGapUniforms);
  enhanceTerrainPrototype(models.dirt_slab_wide, 'slab', textures, waterGapUniforms);
  enhanceTerrainPrototype(models.dirt_stone_inlay, 'inlay', textures, waterGapUniforms);
  enhanceCloudPrototype(models.cloud_puff);
  enhanceCloudPrototype(models.cloud_puff_wide);
  enhanceCloudPrototype(models.cloud_puff_tall);
  enhanceMountainPrototype(models.mountain_alpine);
  enhanceMountainPrototype(models.mountain_alpine_b);
  enhancePropPrototype(models.grass_tuft, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.25, amp: 0.028, freq: 2.35, reactive: true },
  });
  enhancePropPrototype(models.daisy, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.20, amp: 0.022, freq: 2.05, reactive: true },
  });
  enhancePropPrototype(models.flower_cluster, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.28, amp: 0.022, freq: 2.15, reactive: true },
  });
  enhancePropPrototype(models.meadow_bush, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.52, amp: 0.016, freq: 1.75, reactive: true },
  });
  enhancePropPrototype(models.dewdrop_leaf, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.12, amp: 0.012, freq: 2.40, reactive: true },
  });
  enhancePropPrototype(models.fg_fern_frond, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.88, amp: 0.036, freq: 1.55, reactive: false },
  });
  enhancePropPrototype(models.pine_tree, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 1.38, amp: 0.048, freq: 1.35, reactive: false },
  });
  enhancePropPrototype(models.tree_round_canopy, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 1.44, amp: 0.042, freq: 1.45, reactive: false },
  });
  enhancePropPrototype(models.mushroom_tan, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.24, amp: 0.008, freq: 1.85, reactive: true },
  });
  enhancePropPrototype(models.mushroom_red, textures, {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    windOpts: { height: 0.24, amp: 0.008, freq: 1.95, reactive: true },
  });
  enhancePropPrototype(models.cliff_moss_drape, textures);
  if (models.hill_mound_striped) {
    models.hill_mound_striped.traverse((c: any) => {
      if (!c.isMesh) return;
      promoteBakedAoAttribute(c.geometry);
      const hasColor = Boolean(c.geometry?.attributes?.color);
      const mat: any = c.material ? c.material.clone() : new THREE.MeshStandardMaterial({ color: '#78DA64' });
      if (hasColor) mat.vertexColors = true;
      mat.metalness = 0.0;
      mat.roughness = 0.66;
      applyWonderHillStripes(mat);
      applyWonderStylizedShading(mat, {
        wrap: 0.36,
        shadowTint: '#5EC4EC',
        shadowTintStrength: 0.16,
        rimColor: '#FFF9C8',
        coolRimColor: '#9AE2FF',
        rimStrength: 0.30,
        rimPower: 2.5,
        dappledLight: 0.065,
      });
      c.material = mat;
    });
  }
  enhancePropPrototype(models.stone_arch, textures, { pbrKind: 'stone', usePbrAlbedo: true });
  enhancePropPrototype(models.waterfall_rocks, textures, { pbrKind: 'stone', usePbrAlbedo: false });
  enhancePropPrototype(models.pebble, textures, { pbrKind: 'stone', usePbrAlbedo: false });
  enhancePropPrototype(models.ladder_rung, textures, { pbrKind: 'wood', usePbrAlbedo: true });
  enhancePropPrototype(models.ladder_rail_post, textures, { pbrKind: 'wood', usePbrAlbedo: true });
  enhancePropPrototype(models.wooden_fence, textures, { pbrKind: 'wood', usePbrAlbedo: true });
  enhancePropPrototype(models.signpost, textures, { pbrKind: 'wood', usePbrAlbedo: false });
  enhancePropPrototype(models.waterwheel, textures, { pbrKind: 'wood', usePbrAlbedo: false });
  enhancePropPrototype(models.bridge_anchor_bracket, textures, { pbrKind: 'wood', usePbrAlbedo: false });
  for (const optKey of ['lilypad', 'rope_segment', 'vine_segment']) {
    enhancePropPrototype(models[optKey], textures);
  }

  const worldGroup = new THREE.Group();
  worldGroup.name = 'SandboxDioramaWorld';
  if (scene) scene.add(worldGroup);

  const worldW3d = wsize(worldWPx);
  const clouds: THREE.Object3D[] = [];
  const waterMeshes: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  const batcher = new ModelInstanceBatcher();
  const deepSubterraneanBatcher = new ModelInstanceBatcher();
  const fluffyGrassSpans: FluffyGrassSpan[] = [];
  const contactAoSpecs: ContactAoSpec[] = [];
  const hasZigzagB = Boolean(models.dirt_zigzag_block_b);
  const hasWideSlab = Boolean(models.dirt_slab_wide);
  const hasGrassMidB = Boolean(models.grass_cap_mid_b);
  const hasStoneInlay = Boolean(models.dirt_stone_inlay);
  const hasMossDrape = Boolean(models.cliff_moss_drape);
  const hasWonderFlora = Boolean(models.flower_cluster && models.meadow_bush);

  // ---- 1. Ground Floor Terrain (6 rows deep for desktop + portrait phones) --
  const floorSpans = computeFloorSpans(gapIntervals, worldWPx);
  const floorTopY = wy(FLOOR_Y);

  // Build strict physics-aligned X exclusion intervals so zero decorative floor flora spawn inside
  // solid terraces, pillars, bouncepads, Whimsy buds, checkpoints, ladders, stars, or the Act 1 signpost!
  const floorPropExclusions = computeFloorPropExclusions(level);

  for (let i = 0; i < floorSpans.length; i++) {
    const span = floorSpans[i];
    const sx0 = wx(span.a);
    const sx1 = wx(span.b);
    enqueueTerrainSpan(batcher, {
      x0: sx0,
      x1: sx1,
      topY: floorTopY,
      rows: 6,
      zCenter: FLOOR_Z_CENTER,
      scaleZ: FLOOR_SCALE_Z,
      hasZigzagB,
      hasWideSlab,
      hasGrassMidB,
      hasStoneInlay,
      hasMossDrape,
      hasWonderFlora,
      seed: 100 + i * 37,
      isFloor: true,
      castShadows: true,
      receiveShadows: true,
      scatterProps: true,
      excludeX: floorPropExclusions,
      deepBatcher: deepSubterraneanBatcher,
      contactAoSpecs,
    });
    // Fluffy velvet micro-blade grass strictly seated over solid foreground floor spans (zero waterfall overhang!)
    const gx0 = clamp(sx0, -3.6, worldW3d + 3.6) + 0.02;
    const gx1 = clamp(sx1, -3.6, worldW3d + 3.6) - 0.02;
    if (gx1 - gx0 > 0.12) {
      fluffyGrassSpans.push({
        x0: gx0,
        x1: gx1,
        topY: floorTopY,
        zCenter: FLOOR_Z_CENTER,
        scaleZ: FLOOR_SCALE_Z,
        valleyBlend: 0,
      });
    }
  }

  // ---- 1b. Stepped Rear Grassy Hillside Terraces (Z = -1.2..-3.6) --
  // Uses lean 2u-wide stretched grass caps + single wide clay masonry band anchored onto a
  // low-poly retaining skirt (+1 call, ~90K tris total) while leaving waterfall troughs open!
  const enqueueRearTerraceLedge = (
    tx0: number,
    tx1: number,
    topY: number,
    zCenter: number,
    scaleZ: number,
    seed: number,
    valleyBlend: number
  ) => {
    const spanW = tx1 - tx0;
    if (spanW < 0.6) return;
    const nCols = Math.max(1, Math.round(spanW * 0.34));
    const colW = spanW / nCols;
    const capColor =
      valleyBlend > 0 ? new THREE.Color('#FFFFFF').lerp(VALLEY_COOL_ALPINE, valleyBlend) : null;
    for (let ci = 0; ci < nCols; ci++) {
      const cx = tx0 + (ci + 0.5) * colW;
      // Unify rear hillside ledges onto grass_cap_mid (eliminates 3 extra castShadow=0 cap buckets!)
      batcher.add('grass_cap_mid', composeMatrix(cx, topY - GRASS_CAP_TOP_OFFSET, zCenter, 0, 0, 0, colW, 1, scaleZ), {
        color: capColor,
        castShadow: false,
        receiveShadow: true,
      });
      // Lean wide clay block directly under the plush grass overhang (keep sculpted relief facing +Z!)
      const brickKey = hasWideSlab ? 'dirt_slab_wide' : 'dirt_deep_block';
      const brickScaleX = hasWideSlab ? colW * 0.5 : colW;
      const brickScaleZ = scaleZ * (0.985 + hashUnit(seed, ci, 604) * 0.03);
      batcher.add(brickKey, composeMatrix(cx, topY - GRASS_CAP_TOP_OFFSET - 0.04, zCenter, 0, 0, 0, brickScaleX, 1, brickScaleZ), {
        color: computeBrickColor(seed, ci, 601, 0.94, valleyBlend),
        castShadow: false,
        receiveShadow: true,
      });
    }
  };

  // Curated Act 1–4 Storybook Environmental Storytelling Landmarks on Tier A Rear Shelf (Z = -1.56..-1.92)
  // Safely behind the Z = 0..+0.44 front walk lane & strictly anchored on solid floorSpans (+0 draw calls!).
  const tierATopY = floorTopY - 0.16;
  const tierAExclusions: PropExclusionInterval[] = [];
  const isOnSolidTierASpan = (x3: number, halfSpan = 0.55): boolean =>
    floorSpans.some((sp) => {
      const sx0 = clamp(wx(sp.a), -3.5, worldW3d + 3.5);
      const sx1 = clamp(wx(sp.b), -3.5, worldW3d + 3.5);
      return x3 - halfSpan >= sx0 + 0.18 && x3 + halfSpan <= sx1 - 0.18;
    });
  const isExcludedTierA = (x3: number, pad = 0.45): boolean =>
    tierAExclusions.some((ex) => x3 + pad >= ex.x0 && x3 - pad <= ex.x1);

  if (worldW3d >= 38) {
    // Act 1 — Cozy Sunpetal Meadow Entrance: welcome mushrooms/daisy behind signpost, bouquet & storybook broadleaf framing
    if (models.mushroom_red && isOnSolidTierASpan(wx(46), 0.35)) {
      batcher.add('mushroom_red', composeMatrix(wx(46), tierATopY + 0.004, -1.56, 0, 0.7, 0, 1.08, 1.08, 1.08), {
        castShadow: false,
        receiveShadow: true,
      });
      contactAoSpecs.push({
        x: wx(46),
        y: sampleGrassCapWorldTopY(tierATopY, -1.56, -1.56, 0.90) + 0.012,
        z: -1.56,
        rx: 0.22,
        rz: 0.18,
        strength: 0.36,
        isPill: false,
      });
      if (models.daisy) {
        batcher.add('daisy', composeMatrix(wx(56), tierATopY + 0.004, -1.62, 0, 1.3, 0, 1.12, 1.12, 1.12), {
          color: DAISY_YELLOW,
          petalOnly: true,
          castShadow: false,
          receiveShadow: true,
        });
      }
      tierAExclusions.push({ x0: wx(46) - 0.42, x1: wx(56) + 0.42 });
    }
    if (models.flower_cluster && isOnSolidTierASpan(wx(92), 0.35)) {
      batcher.add('flower_cluster', composeMatrix(wx(92), tierATopY + 0.004, -1.58, 0, 0.4, 0, 1.05, 1.05, 1.05), {
        castShadow: false,
        receiveShadow: true,
      });
      tierAExclusions.push({ x0: wx(92) - 0.45, x1: wx(92) + 0.45 });
    }
    if (models.tree_round_canopy && isOnSolidTierASpan(wx(262), 0.65)) {
      batcher.add('tree_round_canopy', composeMatrix(wx(262), tierATopY + 0.004, -1.94, 0, 0.55, 0, 0.96, 1.02, 0.96), {
        castShadow: false,
        receiveShadow: false,
      });
      contactAoSpecs.push({
        x: wx(262),
        y: sampleGrassCapWorldTopY(tierATopY, -1.94, -1.56, 0.90) + 0.012,
        z: -1.94,
        rx: 0.48,
        rz: 0.38,
        strength: 0.38,
        isPill: false,
      });
      tierAExclusions.push({ x0: wx(262) - 0.72, x1: wx(262) + 0.72 });
    }

    // Act 2 — Sightline Craft: stepped blossoms, Vista Terrace framing & Checkpoint welcome grove
    if (models.flower_cluster && isOnSolidTierASpan(wx(726), 0.35)) {
      batcher.add('flower_cluster', composeMatrix(wx(726), tierATopY + 0.004, -1.56, 0, 1.1, 0, 1.02, 1.02, 1.02), {
        castShadow: false,
        receiveShadow: true,
      });
      tierAExclusions.push({ x0: wx(726) - 0.45, x1: wx(726) + 0.45 });
    }
    if (models.flower_cluster && isOnSolidTierASpan(wx(804), 0.40)) {
      batcher.add('flower_cluster', composeMatrix(wx(804), tierATopY + 0.004, -1.58, 0, 2.0, 0, 1.06, 1.06, 1.06), {
        castShadow: false,
        receiveShadow: true,
      });
      if (models.wooden_fence) {
        batcher.add('wooden_fence', composeMatrix(wx(804), tierATopY + 0.002, -1.86, 0, -0.02, 0, 1.0, 1.0, 1.0), {
          castShadow: false,
          receiveShadow: true,
        });
        const fenceAoY = sampleGrassCapWorldTopY(tierATopY, -1.86, -1.56, 0.90) + 0.012;
        contactAoSpecs.push(
          { x: wx(804) - 0.38, y: fenceAoY, z: -1.86, rx: 0.20, rz: 0.16, strength: 0.34, isPill: false },
          { x: wx(804) + 0.38, y: fenceAoY, z: -1.86, rx: 0.20, rz: 0.16, strength: 0.34, isPill: false }
        );
      }
      tierAExclusions.push({ x0: wx(804) - 0.60, x1: wx(804) + 0.60 });
    }
    if (models.tree_round_canopy && isOnSolidTierASpan(wx(836), 0.65)) {
      batcher.add('tree_round_canopy', composeMatrix(wx(836), tierATopY + 0.004, -1.92, 0, -0.45, 0, 1.04, 1.08, 1.04), {
        castShadow: false,
        receiveShadow: false,
      });
      contactAoSpecs.push({
        x: wx(836),
        y: sampleGrassCapWorldTopY(tierATopY, -1.92, -1.56, 0.90) + 0.012,
        z: -1.92,
        rx: 0.50,
        rz: 0.40,
        strength: 0.38,
        isPill: false,
      });
      tierAExclusions.push({ x0: wx(836) - 0.72, x1: wx(836) + 0.72 });
    }
    if (models.daisy && isOnSolidTierASpan(wx(940), 0.40)) {
      batcher.add('daisy', composeMatrix(wx(940) - 0.28, tierATopY + 0.004, -1.56, 0, 0.5, 0, 1.15, 1.15, 1.15), {
        color: DAISY_CORAL,
        petalOnly: true,
        castShadow: false,
        receiveShadow: true,
      });
      batcher.add('daisy', composeMatrix(wx(940) + 0.28, tierATopY + 0.004, -1.56, 0, 2.1, 0, 1.12, 1.12, 1.12), {
        color: DAISY_YELLOW,
        petalOnly: true,
        castShadow: false,
        receiveShadow: true,
      });
      tierAExclusions.push({ x0: wx(940) - 0.55, x1: wx(940) + 0.55 });
    }

    // Act 3 — Whimsy Shrine Framing: botanical sanctuary behind Whimsy Flower + mossy stone arch behind Whimsy Seed
    if (level?.wonder_flower && isOnSolidTierASpan(wx(level.wonder_flower.x + 13), 0.65)) {
      const wfX = wx(level.wonder_flower.x + 13);
      if (models.flower_cluster) {
        batcher.add('flower_cluster', composeMatrix(wfX - 0.42, tierATopY + 0.004, -1.54, 0, 0.3, 0, 1.06, 1.06, 1.06), {
          castShadow: false,
          receiveShadow: true,
        });
        batcher.add('flower_cluster', composeMatrix(wfX + 0.42, tierATopY + 0.004, -1.54, 0, 2.2, 0, 1.02, 1.02, 1.02), {
          castShadow: false,
          receiveShadow: true,
        });
      }
      if (models.meadow_bush) {
        if (isOnSolidTierASpan(wfX - 0.94, 0.35)) {
          batcher.add('meadow_bush', composeMatrix(wfX - 0.94, tierATopY - 0.02, -1.78, 0, 0.8, 0, 0.86, 0.82, 0.86), {
            castShadow: false,
            receiveShadow: true,
          });
        }
        if (isOnSolidTierASpan(wfX + 0.94, 0.35)) {
          batcher.add('meadow_bush', composeMatrix(wfX + 0.94, tierATopY - 0.02, -1.78, 0, 2.4, 0, 0.84, 0.80, 0.84), {
            castShadow: false,
            receiveShadow: true,
          });
        }
      }
      if (models.daisy) {
        batcher.add('daisy', composeMatrix(wfX, tierATopY + 0.004, -1.68, 0, 0.8, 0, 1.18, 1.18, 1.18), {
          color: DAISY_YELLOW,
          petalOnly: true,
          castShadow: false,
          receiveShadow: true,
        });
      }
      tierAExclusions.push({ x0: wfX - 1.25, x1: wfX + 1.25 });
    }
    if (level?.wonder_seed && models.stone_arch && isOnSolidTierASpan(wx(level.wonder_seed.x + 12), 1.3)) {
      const wsX = wx(level.wonder_seed.x + 12);
      const shrineArchCol = new THREE.Color('#FFFFFF').lerp(VALLEY_COOL_ALPINE, 0.05);
      batcher.add('stone_arch', composeMatrix(wsX, tierATopY - 0.04, -1.86, 0, 0.02, 0, 1.48, 1.46, 1.25), {
        color: shrineArchCol,
        castShadow: false,
        receiveShadow: true,
      });
      const wsArchAoY = sampleGrassCapWorldTopY(tierATopY, -1.86, -1.56, 0.90) + 0.012;
      contactAoSpecs.push(
        { x: wsX - 0.94, y: wsArchAoY, z: -1.86, rx: 0.44, rz: 0.36, strength: 0.44, isPill: false },
        { x: wsX + 0.94, y: wsArchAoY, z: -1.86, rx: 0.44, rz: 0.36, strength: 0.44, isPill: false }
      );
      if (models.flower_cluster) {
        batcher.add('flower_cluster', composeMatrix(wsX - 1.18, tierATopY + 0.004, -1.60, 0, 0.6, 0, 1.08, 1.08, 1.08), {
          castShadow: false,
          receiveShadow: true,
        });
        batcher.add('flower_cluster', composeMatrix(wsX + 1.18, tierATopY + 0.004, -1.60, 0, 2.5, 0, 1.08, 1.08, 1.08), {
          castShadow: false,
          receiveShadow: true,
        });
      }
      if (models.daisy) {
        batcher.add('daisy', composeMatrix(wsX - 0.80, tierATopY + 0.004, -1.54, 0, 1.2, 0, 1.14, 1.14, 1.14), {
          color: DAISY_YELLOW,
          petalOnly: true,
          castShadow: false,
          receiveShadow: true,
        });
        batcher.add('daisy', composeMatrix(wsX + 0.80, tierATopY + 0.004, -1.54, 0, 2.7, 0, 1.14, 1.14, 1.14), {
          color: DAISY_CORAL,
          petalOnly: true,
          castShadow: false,
          receiveShadow: true,
        });
      }
      tierAExclusions.push({ x0: wsX - 1.55, x1: wsX + 1.55 });
    }

    // Act 4 — Celebratory Viaduct -> Crowned Goal Star Finale Shrine!
    if (level?.last_star && isOnSolidTierASpan(wx(level.last_star.x + 16), 1.5)) {
      const goalX = wx(level.last_star.x + 16);
      const finaleArchCol = new THREE.Color('#FFFFFF').lerp(VALLEY_COOL_ALPINE, 0.04);
      if (models.stone_arch) {
        batcher.add('stone_arch', composeMatrix(goalX, tierATopY - 0.04, -1.86, 0, -0.02, 0, 1.62, 1.62, 1.32), {
          color: finaleArchCol,
          castShadow: false,
          receiveShadow: true,
        });
        const goalArchAoY = sampleGrassCapWorldTopY(tierATopY, -1.86, -1.56, 0.90) + 0.012;
        contactAoSpecs.push(
          { x: goalX - 1.04, y: goalArchAoY, z: -1.86, rx: 0.48, rz: 0.38, strength: 0.44, isPill: false },
          { x: goalX + 1.04, y: goalArchAoY, z: -1.86, rx: 0.48, rz: 0.38, strength: 0.44, isPill: false }
        );
      }
      if (models.tree_round_canopy) {
        const treeAoY = sampleGrassCapWorldTopY(tierATopY, -1.94, -1.56, 0.90) + 0.012;
        if (isOnSolidTierASpan(goalX - 1.95, 0.6)) {
          batcher.add('tree_round_canopy', composeMatrix(goalX - 1.95, tierATopY + 0.004, -1.94, 0, 0.4, 0, 1.04, 1.10, 1.04), {
            castShadow: false,
            receiveShadow: false,
          });
          contactAoSpecs.push({ x: goalX - 1.95, y: treeAoY, z: -1.94, rx: 0.50, rz: 0.40, strength: 0.38, isPill: false });
        }
        if (isOnSolidTierASpan(goalX + 1.95, 0.6)) {
          batcher.add('tree_round_canopy', composeMatrix(goalX + 1.95, tierATopY + 0.004, -1.94, 0, 2.1, 0, 1.08, 1.14, 1.08), {
            castShadow: false,
            receiveShadow: false,
          });
          contactAoSpecs.push({ x: goalX + 1.95, y: treeAoY, z: -1.94, rx: 0.52, rz: 0.42, strength: 0.38, isPill: false });
        }
      }
      if (models.flower_cluster) {
        batcher.add('flower_cluster', composeMatrix(goalX - 1.35, tierATopY + 0.004, -1.58, 0, 0.9, 0, 1.12, 1.12, 1.12), {
          castShadow: false,
          receiveShadow: true,
        });
        batcher.add('flower_cluster', composeMatrix(goalX + 1.35, tierATopY + 0.004, -1.58, 0, 2.6, 0, 1.12, 1.12, 1.12), {
          castShadow: false,
          receiveShadow: true,
        });
      }
      if (models.daisy) {
        batcher.add('daisy', composeMatrix(goalX - 0.88, tierATopY + 0.004, -1.54, 0, 0.4, 0, 1.18, 1.18, 1.18), {
          color: DAISY_YELLOW,
          petalOnly: true,
          castShadow: false,
          receiveShadow: true,
        });
        batcher.add('daisy', composeMatrix(goalX + 0.88, tierATopY + 0.004, -1.54, 0, 2.2, 0, 1.18, 1.18, 1.18), {
          color: DAISY_CORAL,
          petalOnly: true,
          castShadow: false,
          receiveShadow: true,
        });
      }
      tierAExclusions.push({ x0: goalX - 2.35, x1: goalX + 2.35 });
    }
  }

  const skirtMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < floorSpans.length; i++) {
    const span = floorSpans[i];
    const rx0 = clamp(wx(span.a), -3.5, worldW3d + 3.5);
    const rx1 = clamp(wx(span.b), -3.5, worldW3d + 3.5);
    const rw = rx1 - rx0;
    if (rw < 0.8) continue;

    // Tier A: Immediate rear grassy tabletop shelf seamlessly backing the foreground floor track
    enqueueRearTerraceLedge(rx0 + 0.08, rx1 - 0.08, tierATopY, -1.56, 0.90, 1400 + i * 71, 0.04);
    if (rx1 - rx0 > 0.4) {
      fluffyGrassSpans.push({
        x0: rx0 + 0.12,
        x1: rx1 - 0.12,
        topY: tierATopY,
        zCenter: -1.56,
        scaleZ: 0.90,
        valleyBlend: 0.04,
      });
    }
    // Solid clay-stone retaining foundation skirt anchoring Tier A down into the river gorge
    skirtMatrices.push(
      composeMatrix((rx0 + rx1) * 0.5, -0.92, -1.50, 0, 0, 0, Math.max(0.2, rw - 0.12), 3.3, 1.38)
    );

    // Sparse surface pebbles, tufts, meadow bushes & rustic pasture fences along Tier A terrace!
    const tSlots = Math.max(1, Math.floor(rw / 2.35));
    for (let s = 0; s < tSlots; s++) {
      const px = lerp(rx0 + 0.35, rx1 - 0.35, (s + 0.5) / tSlots);
      if (isExcludedTierA(px, 0.36)) continue;
      const pz = -1.54 + (hashUnit(1410 + i, s, 3) - 0.5) * 0.42;
      const ts = 0.80 + hashUnit(1410 + i, s, 7) * 0.38;
      batcher.add('grass_tuft', composeMatrix(px, tierATopY - 0.004, pz, 0, hashUnit(1410 + i, s, 11) * Math.PI * 2, 0, ts, ts, ts), {
        castShadow: false,
        receiveShadow: true,
      });
      if (models.meadow_bush && hashUnit(1410 + i, s, 13) > 0.72 && !isExcludedTierA(px, 0.62)) {
        const bs = 0.82 + hashUnit(1410 + i, s, 15) * 0.34;
        batcher.add('meadow_bush', composeMatrix(px, tierATopY - 0.02, -1.78, 0, s * 1.3, 0, bs, bs, bs), {
          castShadow: false,
          receiveShadow: true,
        });
        contactAoSpecs.push({
          x: px,
          y: sampleGrassCapWorldTopY(tierATopY, -1.78, -1.56, 0.90) + 0.012,
          z: -1.78,
          rx: 0.42 * bs,
          rz: 0.34 * bs,
          strength: 0.32,
          isPill: false,
        });
      }
      if (hashUnit(1410 + i, s, 17) > 0.68) {
        const ps = 0.72 + hashUnit(1410 + i, s, 19) * 0.45;
        batcher.add('pebble', composeMatrix(px + 0.22, tierATopY + 0.004, pz - 0.14, 0, s * 1.1, 0, ps, ps, ps), {
          castShadow: false,
          receiveShadow: true,
        });
      }
    }
    if (models.wooden_fence && rw >= 3.2) {
      const fStart = rx0 + 0.85;
      const fCount = Math.min(3, Math.floor((rw - 1.5) / 1.0));
      for (let fi = 0; fi < fCount; fi++) {
        const fx = fStart + fi * 0.98;
        if (isExcludedTierA(fx, 0.58)) continue;
        batcher.add(
          'wooden_fence',
          composeMatrix(fx, tierATopY + 0.002, -1.86, 0, 0.03 * (fi % 2 === 0 ? 1 : -1), 0, 1.0, 1.0, 1.0),
          { castShadow: false, receiveShadow: true }
        );
        const fAoY = sampleGrassCapWorldTopY(tierATopY, -1.86, -1.56, 0.90) + 0.012;
        contactAoSpecs.push(
          { x: fx - 0.38, y: fAoY, z: -1.86, rx: 0.20, rz: 0.16, strength: 0.34, isPill: false },
          { x: fx + 0.38, y: fAoY, z: -1.86, rx: 0.20, rz: 0.16, strength: 0.34, isPill: false }
        );
      }
    }

    // Tier B: Staggered mid-hillside retaining ledges stepping down into the alpine river gorge (Z ~ -2.65)
    if (rw >= 2.4) {
      const nSub = Math.max(1, Math.floor(rw / 4.2));
      const subW = rw / nSub;
      for (let j = 0; j < nSub; j++) {
        const sx0 = rx0 + j * subW + 0.22;
        const sx1 = rx0 + (j + 1) * subW - 0.22;
        if (sx1 - sx0 < 1.2) continue;
        const tSeed = 1700 + i * 97 + j * 31;
        const tierBTopY = floorTopY - 0.56 - hashUnit(tSeed, 1, 3) * 0.42;
        const tierBZ = -2.58 - hashUnit(tSeed, 2, 5) * 0.46;
        enqueueRearTerraceLedge(sx0, sx1, tierBTopY, tierBZ, 0.90, tSeed, 0.08);
        skirtMatrices.push(
          composeMatrix((sx0 + sx1) * 0.5, -1.28, tierBZ, 0, 0, 0, Math.max(0.2, sx1 - sx0 - 0.08), 2.5, 1.16)
        );
        // Rooted broadleaf canopy tree or alpine pine on alternating hillside shelves
        if (hashUnit(tSeed, 3, 7) > 0.42) {
          const pScale = 0.78 + hashUnit(tSeed, 4, 11) * 0.34;
          const tKey = models.tree_round_canopy && (i + j) % 2 === 0 ? 'tree_round_canopy' : 'pine_tree';
          const treeX = lerp(sx0 + 0.35, sx1 - 0.35, hashUnit(tSeed, 5, 13));
          batcher.add(
            tKey,
            composeMatrix(
              treeX,
              tierBTopY + 0.004,
              tierBZ - 0.08,
              0,
              hashUnit(tSeed, 6, 17) * Math.PI * 2,
              0,
              pScale,
              pScale,
              pScale
            ),
            { castShadow: false, receiveShadow: false }
          );
          contactAoSpecs.push({
            x: treeX,
            y: sampleGrassCapWorldTopY(tierBTopY, tierBZ - 0.08, tierBZ, 0.90) + 0.012,
            z: tierBZ - 0.08,
            rx: 0.46 * pScale,
            rz: 0.36 * pScale,
            strength: 0.32,
            isPill: false,
          });
        }
      }
    }
  }

  if (skirtMatrices.length > 0) {
    const skirtGeo = new THREE.BoxGeometry(1, 1, 1);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: textures.terracottaAlbedo ? '#D6B69C' : '#9A6542',
      map: textures.terracottaAlbedo || null,
      normalMap: textures.terracottaNormal || textures.clayNormal || null,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: textures.terracottaRough || textures.clayRoughMap || null,
      roughness: textures.terracottaRough || textures.clayRoughMap ? 1.0 : 0.76,
      metalness: 0.0,
      envMapIntensity: 0.42,
    });
    applyWonderStylizedShading(skirtMat, {
      wrap: 0.30,
      shadowTint: '#64B2EC',
      shadowTintStrength: 0.16,
      rimStrength: 0.14,
    });
    const skirtInst = new THREE.InstancedMesh(skirtGeo, skirtMat, skirtMatrices.length);
    skirtInst.name = 'Inst_RearHillsideFoundation';
    for (let i = 0; i < skirtMatrices.length; i++) skirtInst.setMatrixAt(i, skirtMatrices[i]);
    skirtInst.instanceMatrix.needsUpdate = true;
    skirtInst.computeBoundingSphere();
    skirtInst.castShadow = false;
    skirtInst.receiveShadow = true;
    worldGroup.add(skirtInst);
    disposables.push(skirtGeo, skirtMat, skirtInst);
  }

  // ---- 2. Translucent Crystal Water in Floor Gaps + Mossy Waterfall Rocks + River Gorge --
  const waterGroup = new THREE.Group();
  waterGroup.name = 'WaterGaps';
  worldGroup.add(waterGroup);

  const gapCentersX: number[] = [];
  const waterGapAnchors: WaterGapAnchor[] = [];
  for (let i = 0; i < gapIntervals.length; i++) {
    const gap = gapIntervals[i];
    const x0 = wx(gap.a) - 0.05;
    const x1 = wx(gap.b) + 0.05;
    const cx = (x0 + x1) * 0.5;
    gapCentersX.push(cx);
    const w = Math.max(0.3, x1 - x0);
    waterGapAnchors.push({ x: cx, y: WATER_SURFACE_Y, z: FLOOR_Z_CENTER, width: w });
    // Match foreground tabletop Z depth centered on FLOOR_Z_CENTER
    const liquidMesh = createWaterMesh(w, WATER_BODY_H, 1.68);
    liquidMesh.position.set(cx, WATER_SURFACE_Y - WATER_BODY_H * 0.5, FLOOR_Z_CENTER);
    waterGroup.add(liquidMesh);
    waterMeshes.push(liquidMesh);
    disposables.push(liquidMesh.geometry, liquidMesh.material);

    // Sculpted mossy river boulders framing both cliff lips & rear gorge plunge of every waterfall!
    if (models.waterfall_rocks) {
      batcher.add(
        'waterfall_rocks',
        composeMatrix(x0 - 0.06, WATER_SURFACE_Y - 0.10, FLOOR_Z_CENTER + 0.62, 0, 0.25 + i * 0.8, 0, 0.72, 0.78, 0.72),
        { castShadow: false, receiveShadow: true }
      );
      batcher.add(
        'waterfall_rocks',
        composeMatrix(x1 + 0.06, WATER_SURFACE_Y - 0.10, FLOOR_Z_CENTER + 0.62, 0, Math.PI - 0.3 + i * 0.7, 0, 0.72, 0.78, 0.72),
        { castShadow: false, receiveShadow: true }
      );
      batcher.add(
        'waterfall_rocks',
        composeMatrix(cx, WATER_SURFACE_Y - 0.18, FLOOR_Z_CENTER - 0.78, 0, i * 1.1, 0, 0.96, 0.88, 0.85),
        { castShadow: false, receiveShadow: true }
      );
    }
  }

  const valleyRiver = createValleyRiverMesh(worldW3d + 36.0, 22.0, gapCentersX);
  valleyRiver.position.set(worldW3d * 0.5, -2.22, -11.5);
  waterGroup.add(valleyRiver);
  waterMeshes.push(valleyRiver);
  disposables.push(valleyRiver.geometry, valleyRiver.material);

  // ---- 3. Unified Front-Lane 1:1 Solid Platforms (Terraces & Pillars alike!) --
  // Every rendered platform sits flush on the front playable collision plane (Z = FLOOR_Z_CENTER - 0.014)
  // matching Rapier3D's unified solid collider 1:1 — zero ghost recessed pillars!
  const platformExclusions: PropExclusionInterval[][] = [];
  if (Array.isArray(level?.platforms)) {
    for (let i = 0; i < level.platforms.length; i++) {
      const p = level.platforms[i];
      if (!p) {
        platformExclusions.push([]);
        continue;
      }
      const px = Number(p.x ?? 0);
      const th = Math.max(1, Math.round(Number(p.tile_height ?? 2)));
      const tw = Math.max(1, Math.round(Number(p.tile_width ?? 1)));
      const pEx = computePlatformPropExclusions(level, i);
      // Reserve space for curated twin-mushroom landmarks on wide even-indexed terraces so random flora never stack
      if (i % 2 === 0 && tw >= 2) {
        const x0 = wx(px);
        const x1 = x0 + tw;
        const mPx = clamp(x0 + tw * 0.72, x0 + 0.34, x1 - 0.44);
        const blocked = pEx.some((ex) => mPx + 0.26 >= ex.x0 && mPx - 0.16 <= ex.x1);
        if (!blocked) {
          pEx.push({ x0: mPx - 0.24, x1: mPx + 0.36 });
        }
      }
      platformExclusions.push(pEx);
      const platX0 = wx(px);
      const platX1 = wx(px + tw * TILE_SIZE);
      const platTopY = wy(platformTopY(th));
      enqueueTerrainSpan(batcher, {
        x0: platX0,
        x1: platX1,
        topY: platTopY,
        rows: th + 1,
        zCenter: PLATFORM_Z_CENTER,
        scaleZ: PLATFORM_SCALE_Z,
        hasZigzagB,
        hasWideSlab,
        hasGrassMidB,
        hasStoneInlay,
        hasMossDrape,
        hasWonderFlora,
        seed: 900 + i * 53,
        isFloor: false,
        castShadows: true,
        receiveShadows: true,
        scatterProps: true,
        excludeX: pEx,
        contactAoSpecs,
      });

      // Fluffy velvet micro-blade grass seated cleanly atop every solid elevated terrace & pillar
      fluffyGrassSpans.push({
        x0: platX0 - 0.02,
        x1: platX1 + 0.02,
        topY: platTopY,
        zCenter: PLATFORM_Z_CENTER,
        scaleZ: PLATFORM_SCALE_Z,
        valleyBlend: 0,
      });

      // Grounding brick base seam Contact-AO decal where every solid terrace/pillar meets the meadow floor!
      contactAoSpecs.push({
        x: (platX0 + platX1) * 0.5,
        y: sampleGrassCapWorldTopY(floorTopY, PLATFORM_Z_CENTER, FLOOR_Z_CENTER, FLOOR_SCALE_Z) + 0.012,
        z: PLATFORM_Z_CENTER,
        rx: tw * 0.5 + 0.18,
        rz: 0.88 * PLATFORM_SCALE_Z,
        strength: 0.44,
        isPill: true,
      });
    }
  }

  // Grounding Contact-AO decals under bouncepads, Whimsy Buds, and Checkpoints (100% Rapier-aligned!)
  for (const bp of [
    ...(level?.bouncepads_small || []),
    ...(level?.bouncepads_medium || []),
    ...(level?.bouncepads_high || []),
  ]) {
    const cx = wx(Number(bp.x ?? 0) + 24);
    contactAoSpecs.push({
      x: cx,
      y: sampleGrassCapWorldTopY(floorTopY, 0.44, FLOOR_Z_CENTER, FLOOR_SCALE_Z) + 0.012,
      z: 0.44,
      rx: 0.44,
      rz: 0.36,
      strength: 0.44,
      isPill: false,
    });
  }
  for (const bud of level?.wonder_buds || []) {
    const cx = wx(Number(bud.x ?? 0) + 11);
    contactAoSpecs.push({
      x: cx,
      y: sampleGrassCapWorldTopY(floorTopY, 0.44, FLOOR_Z_CENTER, FLOOR_SCALE_Z) + 0.012,
      z: 0.44,
      rx: 0.30,
      rz: 0.25,
      strength: 0.38,
      isPill: false,
    });
  }
  for (const cp of level?.checkpoints || []) {
    const cpX = wx(Number(cp.x ?? 0));
    const cpYPx = Number(cp.y ?? FLOOR_Y);
    const cpTopY = wy(cpYPx);
    const onFloor = cpYPx >= FLOOR_Y - 12;
    const zCtr = onFloor ? FLOOR_Z_CENTER : PLATFORM_Z_CENTER;
    const zSc = onFloor ? FLOOR_SCALE_Z : PLATFORM_SCALE_Z;
    contactAoSpecs.push({
      x: cpX,
      y: sampleGrassCapWorldTopY(cpTopY, 0.30, zCtr, zSc) + 0.012,
      z: 0.30,
      rx: 0.36,
      rz: 0.30,
      strength: 0.40,
      isPill: false,
    });
  }

  // Pass pre-curated exclusions (excluding only the reserved mushroom self-slot) to curated hero props
  enqueueCuratedHeroProps(
    batcher,
    level,
    models,
    (level?.platforms || []).map((_, i) => computePlatformPropExclusions(level, i)),
    contactAoSpecs
  );

  // ---- 4. Instanced 3D Riveted Steel Rails ----------------------------------
  const railsGroup = new THREE.Group();
  railsGroup.name = 'SteelRails';
  worldGroup.add(railsGroup);
  const railsData = buildSteelRailsInstanced(railsGroup, level?.rails, textures, disposables);

  // ---- 5. Sculpted & Instanced 3D Climbables --------------------------------
  const climbGroup = new THREE.Group();
  climbGroup.name = 'Climbables';
  worldGroup.add(climbGroup);
  buildClimbables(climbGroup, level || {}, models, textures, swayingVines, disposables);

  // ---- 6. Panoramic Mountains, Mist, Sun Shafts, Striped Hills, Arches & Clouds -----
  const backdropGroup = new THREE.Group();
  backdropGroup.name = 'DioramaBackdrop';
  worldGroup.add(backdropGroup);
  enqueuePanoramicBackdrop(
    backdropGroup,
    worldW3d,
    models,
    batcher,
    clouds,
    mistMaterials,
    disposables,
    gapCentersX
  );

  // Commit ALL static terrain, flora, pines, mountains, and props into compact InstancedMeshes!
  const instancedGroup = new THREE.Group();
  instancedGroup.name = 'InstancedDioramaWorld';
  worldGroup.add(instancedGroup);
  batcher.build(instancedGroup, models, disposables);

  // Portrait-only subterranean masonry (floor rows r >= 3): hidden on landscape desktop (>= 1.0) to save ~60K-85K tris!
  const subterraneanGroup = new THREE.Group();
  subterraneanGroup.name = 'PortraitSubterraneanMasonry';
  const initAspect =
    typeof window !== 'undefined' && window.innerHeight > 0
      ? window.innerWidth / window.innerHeight
      : 16 / 9;
  subterraneanGroup.visible = initAspect < 1.0;
  worldGroup.add(subterraneanGroup);
  deepSubterraneanBatcher.build(subterraneanGroup, models, disposables);

  // ---- 6a. Pixar Diorama Fluffy Shell-Grass, Ground Contact-AO & Wet River-Stone Foundation --
  const grassShellMat = buildFluffyGrassShells(
    worldGroup,
    fluffyGrassSpans,
    level,
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    waterGapUniforms,
    scene,
    disposables
  );
  const contactAoMat = buildGroundContactAO(worldGroup, contactAoSpecs, scene, disposables);
  buildWetRiverStoneFoundation(
    worldGroup,
    subterraneanGroup,
    floorSpans,
    worldW3d,
    floorTopY,
    textures,
    disposables
  );

  // ---- 6b. Foreground Soft-Focus Diorama Framing (1 lean InstancedMesh blurred by bilateral DoF!) --
  if (models.fg_fern_frond) {
    const fgGroup = new THREE.Group();
    fgGroup.name = 'ForegroundFraming';
    fgGroup.userData.isForegroundFraming = true;
    fgGroup.userData.excludeFromAO = true;
    const isCompactViewport = typeof window !== 'undefined' && window.innerWidth <= 640;
    fgGroup.visible = !isCompactViewport;
    const fgBatcher = new ModelInstanceBatcher(false);
    const isNearWaterGap = (x3: number): boolean => {
      for (let gi = 0; gi < gapIntervals.length; gi++) {
        const g0 = wx(gapIntervals[gi].a) - 1.35;
        const g1 = wx(gapIntervals[gi].b) + 1.35;
        if (x3 >= g0 && x3 <= g1) return true;
      }
      return false;
    };
    let xF = -1.2;
    let idxF = 0;
    while (xF <= worldW3d + 2.5) {
      if (!isNearWaterGap(xF)) {
        const fz = 2.42 + hashUnit(863, idxF, 3) * 0.44;
        const fy = -0.56 + hashUnit(863, idxF, 5) * 0.18;
        const fs = 1.02 + hashUnit(863, idxF, 7) * 0.34;
        const yaw = (idxF % 2 === 0 ? 0.28 : -0.32) + (hashUnit(863, idxF, 11) - 0.5) * 0.22;
        fgBatcher.add('fg_fern_frond', composeMatrix(xF, fy, fz, 0.10, yaw, 0, fs, fs, fs), {
          castShadow: false,
          receiveShadow: false,
        });
      }
      xF += 7.2 + hashUnit(863, idxF, 13) * 2.4;
      idxF++;
    }
    fgBatcher.build(fgGroup, models, disposables);
    fgGroup.traverse((c: any) => {
      c.userData = c.userData || {};
      c.userData.excludeFromAO = true;
    });
    worldGroup.add(fgGroup);
  }

  // ---- 7. Ambient Living Wildlife & Animated Diorama Setpieces --------------
  const setpieceGroup = new THREE.Group();
  setpieceGroup.name = 'LivingSetpieces';
  worldGroup.add(setpieceGroup);
  const setpieces = buildWildlifeAndSetpieces(
    setpieceGroup,
    worldW3d,
    gapIntervals,
    models,
    animations,
    disposables
  );
  setpieces.grassShellMat = grassShellMat;
  setpieces.contactAoMat = contactAoMat;

  const foliageHandles: WorldFoliageHandles = {
    windUniform,
    playerUniform,
    playerVelUniform,
    impulseUniform,
    prevWindTime: 0,
    swayingVines,
    mistMaterials,
  };
  const setpieceState = { prevT: null as number | null };

  const worldHandle: SandboxWorldHandle = {
    worldGroup,
    clouds,
    waterMeshes,
    waterGapAnchors,
    railsData,
    worldW3d,
    biome: 'sunny',
    foliageHandles,
    updateFoliage(t: number) {
      updateWorldFoliage(foliageHandles, t);
    },
    updateFoliagePlayer(x: number, y: number, z: number, speed = 0, vx?: number, vy?: number) {
      updateFoliagePlayer(foliageHandles, x, y, z, speed, vx, vy);
    },
    triggerFoliageImpulse(x3: number, y3: number, z3 = 0.44, strength = 1.0) {
      triggerFoliageImpulse(foliageHandles, x3, y3, z3, strength);
    },
    updateSetpieces(t: number) {
      stepSetpieces(setpieces, t, setpieceState, scene, playerUniform.value.x);
    },
    setViewportAspect(aspect: number) {
      subterraneanGroup.visible = Number.isFinite(aspect) ? aspect < 1.0 : false;
    },
    dispose() {
      for (const mixer of setpieces.butterflyMixers) {
        mixer.stopAllAction();
      }
      if (worldGroup.parent) {
        worldGroup.parent.remove(worldGroup);
      }
      const seen = new Set<unknown>();
      const disposeObj = (obj: any) => {
        if (!obj || seen.has(obj)) return;
        seen.add(obj);
        if (typeof obj.dispose === 'function') {
          obj.dispose();
        }
      };
      for (const item of disposables) disposeObj(item);
      for (const proto of Object.values(models)) {
        if (!proto) continue;
        proto.traverse((c: any) => {
          if (c.isMesh) {
            disposeObj(c.geometry);
            if (Array.isArray(c.material)) c.material.forEach(disposeObj);
            else disposeObj(c.material);
          }
        });
      }
      clouds.length = 0;
      waterMeshes.length = 0;
      swayingVines.length = 0;
      mistMaterials.length = 0;
    },
  };

  return worldHandle;
}
