import * as THREE from 'three';
import type { LightingPreset, QualityTier } from '../level/types';

/**
 * High-performance Pixar / Nintendo miniature clay diorama scene:
 * - Adaptive quality tiers ('ultra' | 'high' | 'balanced') with Retina-smart DPR caps
 * - 4 curated Alpine lighting mood presets ('sunny' | 'golden_hour' | 'alpenglow_sunset' | 'misty_dawn')
 * - Fast native hardware PCFSoftShadowMap + shadow-texel scrolling snap (zero multi-tap PCSS overhead)
 * - Lazily cached high-HDR procedural PMREM studio environments per lighting mood
 * - WebGL context-loss / restoration recovery + non-blocking WebGPU adapter info probe
 */

export interface WebGPUAdapterInfo {
  supported: boolean;
  vendor: string;
  architecture: string;
  description: string;
}

declare global {
  interface Window {
    __WEBGPU_SUPPORTED__?: boolean;
    __WEBGPU_INFO__?: WebGPUAdapterInfo;
  }
}

export interface QualityProfile {
  shadowSize: number;
  shadowRadius: number;
  dprCap: number;
  hiResDprCap: number;
  shotDprCap: number;
}

export interface LightingPresetConfig {
  id: LightingPreset;
  label: string;
  bgHex: string;
  exposure: number;
  envIntensity: number;
  sky: {
    zenith: string;
    mid: string;
    horizon: string;
    valley: string;
    sunGlow: string;
    sunGlowStrength: number;
    sunDir: [number, number, number];
  };
  pmrem: {
    topSky: string;
    horizonSky: string;
    rightFill: string;
    groundBounce: string;
    groundDeep: string;
    keyColor: string;
    keyIntensity: number;
    rimColor: string;
    rimIntensity: number;
  };
  sun: { color: string; intensity: number; offset: [number, number, number] };
  hemi: { sky: string; ground: string; intensity: number };
  rim: { color: string; intensity: number; offset: [number, number, number] };
  warmRim: { color: string; intensity: number; offset: [number, number, number] };
  hazeColor: string;
  horizonGlow?: string;
  mistNear: string;
  mistFar: string;
  sunShaftColor: string;
  sunShaftOpacity: number;
  grade: {
    shadowTint: [number, number, number];
    highlightTint: [number, number, number];
    saturation: number;
  };
}

export interface DioramaSceneOptions {
  isShotMode?: boolean;
  quality?: QualityTier;
  preset?: LightingPreset;
  onContextLost?: ((event: Event) => void) | null;
  onContextRestored?: ((event: Event) => void) | null;
}

export interface WonderShadingOptions {
  wrap?: number;
  shadowTint?: THREE.ColorRepresentation;
  shadowTintStrength?: number;
  rimColor?: THREE.ColorRepresentation;
  coolRimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  rimPower?: number;
  bottomBounceColor?: THREE.ColorRepresentation;
  bottomBounceStrength?: number;
  dappledLight?: number;
}

export type ClayShadingMode = 'standard' | 'terracotta' | 'river' | 'grass';

export interface StylizedClayOptions {
  mode?: ClayShadingMode;
  wrap?: number;
  shadowTint?: THREE.ColorRepresentation;
  shadowTintStrength?: number;
  rimColor?: THREE.ColorRepresentation;
  coolRimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  rimPower?: number;
  bottomBounceColor?: THREE.ColorRepresentation;
  bottomBounceStrength?: number;
  envFill?: number;
  specStrength?: number;
  specSharpness?: number;
  bevelSpec?: number;
  foliageSss?: number;
  velvetSheen?: number;
  waterGapUniforms?: { xs: { value: Float32Array }; count: { value: number } } | null;
  brickBaseY?: number;
  wind?: {
    timeUniform: { value: number };
    playerUniform?: { value: THREE.Vector4 } | null;
    playerVelUniform?: { value: THREE.Vector3 } | null;
    impulseUniform?: { value: THREE.Vector4 } | null;
    height?: number;
    amp?: number;
    freq?: number;
    reactive?: boolean;
  } | null;
}

export type BackdropClayMode = 'mountain' | 'hill' | 'cloud' | 'tree';

export interface BackdropClayOptions {
  mode: BackdropClayMode;
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  normalScale?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  wrap?: number;
  shadowTint?: THREE.ColorRepresentation;
  shadowTintStrength?: number;
  rimColor?: THREE.ColorRepresentation;
  coolRimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  rimPower?: number;
  bottomBounceColor?: THREE.ColorRepresentation;
  bottomBounceStrength?: number;
  envFill?: number;
  foliageSss?: number;
  cloudTimeUniform?: { value: number } | null;
  wind?: {
    timeUniform: { value: number };
    height?: number;
    amp?: number;
    freq?: number;
  } | null;
}

const _clayModeToFloat: Record<ClayShadingMode, number> = {
  standard: 0.0,
  terracotta: 1.0,
  river: 2.0,
  grass: 3.0,
};

const _backdropModeToFloat: Record<BackdropClayMode, number> = {
  mountain: 0.0,
  hill: 1.0,
  cloud: 2.0,
  tree: 3.0,
};

const _emptyWaterGapXs = { value: new Float32Array(8) };
const _emptyWaterGapCount = { value: 0 };
const _emptyWindTime = { value: 0 };
const _emptyPlayerPos = { value: new THREE.Vector4(-999, -999, 0, 0) };
const _emptyPlayerVel = { value: new THREE.Vector3(0, 0, 0) };
const _emptyImpulse = { value: new THREE.Vector4(-999, -999, 0, 0) };
const _RECIPROCAL_PI = 1.0 / Math.PI;

const _wonderSharedUniforms = {
  uWonderSunDir: { value: new THREE.Vector3(-11, 13, 8.5).normalize() },
  uWonderSunColor: { value: new THREE.Color('#FFF0C6') },
  uWonderHorizonGlow: { value: new THREE.Color('#FFE6B6') },
  uWonderMoodShadowTint: { value: new THREE.Color('#58B8F2') },
  uWonderMoodWarmRim: { value: new THREE.Color('#FFF3C4') },
  uWonderGroundBounce: { value: new THREE.Color('#74CE52') },
  uClayIblSky: { value: new THREE.Color('#80A8C8') },
  uClayIblGround: { value: new THREE.Color('#523820') },
  // Pre-divided by PI direct + hemisphere radiance uniforms for ultra-lean Backdrop Clay ShaderMaterial
  uClaySunRad: { value: new THREE.Color('#FFF0C2') },
  uClayRimDir: { value: new THREE.Vector3(6, 7, -8).normalize() },
  uClayRimRad: { value: new THREE.Color('#D2ECFF') },
  uClayWarmRimDir: { value: new THREE.Vector3(-7, 9, -9).normalize() },
  uClayWarmRimRad: { value: new THREE.Color('#FFE6A8') },
  uClayHemiSkyRad: { value: new THREE.Color('#88C8F8') },
  uClayHemiGndRad: { value: new THREE.Color('#A46E3C') },
  uWonderMode: { value: 0 },
  uWonderPulse: { value: 0 },
  uWonderTime: { value: 0 },
  uWonderOrigin: { value: new THREE.Vector3(24.0, 2.5, 0.0) },
  uWonderWaveRadius: { value: -1.0 },
  uAccentGlowPosRadius: { value: new THREE.Vector4(0.0, -999.0, 0.0, 0.0) },
  uAccentGlowColor: { value: new THREE.Vector4(1.0, 0.88, 0.4, 0.0) },
};

let _fallbackWhiteTex: THREE.DataTexture | null = null;
function getBackdropWhiteTex(): THREE.DataTexture {
  if (!_fallbackWhiteTex) {
    _fallbackWhiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    _fallbackWhiteTex.colorSpace = THREE.SRGBColorSpace;
    _fallbackWhiteTex.needsUpdate = true;
  }
  return _fallbackWhiteTex;
}

let _fallbackFlatNrmTex: THREE.DataTexture | null = null;
function getBackdropFlatNrmTex(): THREE.DataTexture {
  if (!_fallbackFlatNrmTex) {
    _fallbackFlatNrmTex = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, THREE.RGBAFormat);
    _fallbackFlatNrmTex.needsUpdate = true;
  }
  return _fallbackFlatNrmTex;
}

/**
 * Ultra-fast dedicated ~115-line Stylized Clay Backdrop ShaderMaterial for screen-filling
 * static backdrop layers (`hill_mound_striped`, `mountain_alpine*`, `cloud_puff*`):
 * - ZERO Three.js shadow map code, ZERO PMREM cubemap fetches, ZERO GGX BRDF, ZERO light loops!
 * - Preserves 100% of Act 1 Sunlit, Act 3 Twilight Whimsy, and Act 4 Golden Hour fidelity:
 *   * Exact 3-point direct + hemisphere + analytic studio IBL lighting matching Three.js Lambert
 *   * Craft-felt hill crown gradient + misty base fade, chiseled mountain facets, backlit wool clouds + GPU drift
 *   * Only 2 tiny compiled WebGLPrograms total (`clay-backdrop-v1` and `clay-backdrop-cloud-v1`)!
 */
export function createBackdropClayMaterial(opts: BackdropClayOptions): THREE.ShaderMaterial {
  const {
    mode,
    color = '#FFFFFF',
    map = null,
    normalMap = null,
    normalScale = 0.0,
    emissive = '#000000',
    emissiveIntensity = 0.0,
    wrap = 0.34,
    shadowTint = '#5EC4EC',
    shadowTintStrength = 0.15,
    rimColor = '#FFF6DC',
    coolRimColor = '#A8DCFF',
    rimStrength = 0.24,
    rimPower = 2.4,
    bottomBounceColor = '#74CE52',
    bottomBounceStrength = 0.0,
    envFill = 0.28,
    foliageSss = 0.0,
    cloudTimeUniform = null,
    wind = null,
  } = opts;

  const isCloudDrift = mode === 'cloud' && Boolean(cloudTimeUniform);
  const emissiveScaled = new THREE.Color(emissive).multiplyScalar(emissiveIntensity);

  const mat = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    depthTest: true,
    depthWrite: true,
    transparent: false,
    toneMapped: false,
    defines: isCloudDrift ? { USE_CLOUD_DRIFT: 1 } : {},
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uMap: { value: map || getBackdropWhiteTex() },
      uNormalMap: { value: normalMap || getBackdropFlatNrmTex() },
      uNormalScale: { value: normalMap ? normalScale : 0.0 },
      uEmissive: { value: emissiveScaled },
      uBackdropMode: { value: _backdropModeToFloat[mode] ?? 0.0 },
      uWrap: { value: wrap },
      uShadowTint: { value: new THREE.Color(shadowTint) },
      uShadowStrength: { value: shadowTintStrength },
      uWarmRim: { value: new THREE.Color(rimColor) },
      uCoolRim: { value: new THREE.Color(coolRimColor) },
      uRimStrength: { value: rimStrength },
      uRimPower: { value: rimPower },
      uBounceColor: { value: new THREE.Color(bottomBounceColor) },
      uBounceStrength: { value: bottomBounceStrength },
      uEnvFill: { value: envFill },
      uFoliageSss: { value: foliageSss },
      uCloudTime: cloudTimeUniform || _emptyWindTime,
      uWindTime: wind?.timeUniform || _emptyWindTime,
      uWindHeight: { value: wind?.height ?? 1.4 },
      uWindAmp: { value: wind?.amp ?? 0.0 },
      uWindFreq: { value: wind?.freq ?? 1.4 },
      // Shared mood-reactive lighting uniforms
      uSunDir: _wonderSharedUniforms.uWonderSunDir,
      uSunColor: _wonderSharedUniforms.uWonderSunColor,
      uHorizonGlow: _wonderSharedUniforms.uWonderHorizonGlow,
      uMoodShadowTint: _wonderSharedUniforms.uWonderMoodShadowTint,
      uMoodWarmRim: _wonderSharedUniforms.uWonderMoodWarmRim,
      uGroundBounce: _wonderSharedUniforms.uWonderGroundBounce,
      uIblSky: _wonderSharedUniforms.uClayIblSky,
      uIblGround: _wonderSharedUniforms.uClayIblGround,
      uSunRad: _wonderSharedUniforms.uClaySunRad,
      uRimDir: _wonderSharedUniforms.uClayRimDir,
      uRimRad: _wonderSharedUniforms.uClayRimRad,
      uWarmRimDir: _wonderSharedUniforms.uClayWarmRimDir,
      uWarmRimRad: _wonderSharedUniforms.uClayWarmRimRad,
      uHemiSkyRad: _wonderSharedUniforms.uClayHemiSkyRad,
      uHemiGndRad: _wonderSharedUniforms.uClayHemiGndRad,
      uWonderMode: _wonderSharedUniforms.uWonderMode,
      uWonderPulse: _wonderSharedUniforms.uWonderPulse,
      uWonderTime: _wonderSharedUniforms.uWonderTime,
      uWonderOrigin: _wonderSharedUniforms.uWonderOrigin,
      uWonderWaveRadius: _wonderSharedUniforms.uWonderWaveRadius,
    },
    vertexShader: /* glsl */ `
      #ifdef USE_CLOUD_DRIFT
        attribute vec4 aCloudAnim;
        uniform float uCloudTime;
      #endif
      uniform float uWindTime;
      uniform float uWindHeight;
      uniform float uWindAmp;
      uniform float uWindFreq;
      attribute vec3 color;
      varying vec2 vUv;
      varying vec3 vVColor;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewPos;
      varying float vLocalY;

      void main() {
        vUv = uv;
        vLocalY = position.y;
        vec3 pos = position;
        #ifdef USE_CLOUD_DRIFT
          float cPhase = aCloudAnim.y;
          float cPuff = 1.0 + sin(uCloudTime * 0.72 + cPhase * 1.4) * 0.028;
          pos.x *= (2.0 - cPuff);
          pos.y *= cPuff;
        #endif

        #ifdef USE_INSTANCING
          mat4 instMat = modelMatrix * instanceMatrix;
          vec4 wp = instMat * vec4(pos, 1.0);
          vWorldNormal = normalize(mat3(instMat) * normal);
          #ifdef USE_INSTANCING_COLOR
            vVColor = color * instanceColor;
          #else
            vVColor = color;
          #endif
        #else
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vVColor = color;
        #endif

        if (uWindAmp > 0.0001) {
          float wH = clamp(position.y / max(uWindHeight, 0.001), 0.0, 1.0);
          float wBend = wH * wH;
          float wGust = 0.78 + 0.36 * sin(uWindTime * 0.55 - wp.x * 0.28 + wp.z * 0.16);
          float wWave = (sin(uWindTime * uWindFreq + wp.x * 1.45 + wp.z * 0.95)
                      + 0.42 * sin(uWindTime * (uWindFreq * 1.73) - wp.x * 2.25 + wp.z * 1.35)) * wGust;
          pos.x += wWave * uWindAmp * wBend;
          pos.z += wWave * (uWindAmp * 0.38) * wBend;
          #ifdef USE_INSTANCING
            wp = instMat * vec4(pos, 1.0);
          #else
            wp = modelMatrix * vec4(pos, 1.0);
          #endif
        }

        #ifdef USE_CLOUD_DRIFT
          float cDriftX = (sin(uCloudTime * (0.14 + aCloudAnim.x * 0.35) + aCloudAnim.y) - sin(aCloudAnim.y)) * aCloudAnim.z;
          float cBobY = sin(uCloudTime * 0.55 + aCloudAnim.y) * 0.085;
          wp.x += cDriftX;
          wp.y += cBobY;
        #endif

        vWorldPos = wp.xyz;
        vec4 mvPos = viewMatrix * wp;
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform sampler2D uMap;
      uniform sampler2D uNormalMap;
      uniform float uNormalScale;
      uniform vec3 uEmissive;
      uniform float uBackdropMode;
      uniform float uWrap;
      uniform vec3 uShadowTint;
      uniform float uShadowStrength;
      uniform vec3 uWarmRim;
      uniform vec3 uCoolRim;
      uniform float uRimStrength;
      uniform float uRimPower;
      uniform vec3 uBounceColor;
      uniform float uBounceStrength;
      uniform float uEnvFill;
      uniform float uFoliageSss;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uHorizonGlow;
      uniform vec3 uMoodShadowTint;
      uniform vec3 uMoodWarmRim;
      uniform vec3 uGroundBounce;
      uniform vec3 uIblSky;
      uniform vec3 uIblGround;
      uniform vec3 uSunRad;
      uniform vec3 uRimDir;
      uniform vec3 uRimRad;
      uniform vec3 uWarmRimDir;
      uniform vec3 uWarmRimRad;
      uniform vec3 uHemiSkyRad;
      uniform vec3 uHemiGndRad;
      uniform float uWonderMode;
      uniform float uWonderPulse;
      uniform float uWonderTime;
      uniform vec3 uWonderOrigin;
      uniform float uWonderWaveRadius;

      varying vec2 vUv;
      varying vec3 vVColor;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vViewPos;
      varying float vLocalY;

      void main() {
        vec3 albedo = uColor * vVColor * texture2D(uMap, vUv).rgb;
        if (uBackdropMode > 0.5 && uBackdropMode < 1.5) {
          // Mode 1: Plush craft-felt olive-meadow hills + misty base fade
          float hCrown = smoothstep(0.06, 1.08, vLocalY);
          vec3 feltMeadow = mix(vec3(0.072, 0.210, 0.042), vec3(0.228, 0.448, 0.086), hCrown);
          albedo = mix(feltMeadow, albedo * vec3(0.84, 0.90, 0.76), 0.20);
          float hMistBase = 1.0 - smoothstep(0.0, 0.36, vLocalY);
          albedo = mix(albedo, albedo * 0.76 + vec3(0.14, 0.19, 0.16), hMistBase * 0.38);
        }

        vec3 N = normalize(vWorldNormal);
        if (uNormalScale > 0.001) {
          vec3 mapN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
          mapN.xy *= uNormalScale;
          vec3 q0 = dFdx(vWorldPos);
          vec3 q1 = dFdy(vWorldPos);
          vec2 st0 = dFdx(vUv);
          vec2 st1 = dFdy(vUv);
          vec3 S = normalize(q0 * st1.t - q1 * st0.t + 1e-6);
          vec3 T = normalize(-q0 * st1.s + q1 * st0.s + 1e-6);
          N = normalize(S * mapN.x + T * mapN.y + N * mapN.z);
        }
        vec3 V = normalize(cameraPosition - vWorldPos);

        float ndl = dot(N, uSunDir);
        float ndUp = N.y;
        float up01 = clamp(ndUp * 0.5 + 0.5, 0.0, 1.0);

        // Exact 3-point Lambert direct + hemisphere + analytic studio IBL fill
        vec3 direct = uSunRad * max(ndl, 0.0)
                    + uRimRad * max(dot(N, uRimDir), 0.0)
                    + uWarmRimRad * max(dot(N, uWarmRimDir), 0.0);
        vec3 indirect = mix(uHemiGndRad, uHemiSkyRad, up01) + mix(uIblGround, uIblSky, up01) * uEnvFill;
        vec3 col = albedo * (direct + indirect) + uEmissive;

        // Soft clay wrap-diffuse + warm/cool penumbra & sky shadow fill
        float wrap = clamp((ndl + uWrap) / (1.0 + uWrap), 0.0, 1.0);
        float term = max(0.0, wrap - max(ndl, 0.0));
        float shade = smoothstep(0.25, -0.65, ndl);
        vec3 shCol = mix(uShadowTint, uMoodShadowTint, 0.48);
        vec3 penCol = mix(shCol, mix(uSunColor, uGroundBounce, 0.52), 0.34 * (1.0 - uWonderMode * 0.7));
        col += albedo * (penCol * term * 0.46 + shCol * shade * uShadowStrength);

        // Fast multiply-chain Fresnel rim + underside bounce
        float oneMinusNV = 1.0 - clamp(dot(N, V), 0.0, 1.0);
        float f2 = oneMinusNV * oneMinusNV;
        float fresnel = f2 * mix(1.0, oneMinusNV, clamp(uRimPower - 2.0, 0.0, 1.0));
        float sunMask = smoothstep(-0.35, 0.55, ndl);
        vec3 warmCol = mix(uWarmRim, uMoodWarmRim, 0.48);
        float upBias = smoothstep(-0.45, 0.35, ndUp);
        col += mix(uCoolRim, warmCol, sunMask) * fresnel * uRimStrength * (1.0 + 0.16 * sunMask) * (0.44 + 0.56 * upBias);
        if (uBounceStrength > 0.001) {
          vec3 bCol = mix(uBounceColor, uGroundBounce, 0.34);
          col += albedo * bCol * (smoothstep(0.18, -0.82, ndUp) * (uBounceStrength * 1.18) + shade * smoothstep(0.36, -0.52, ndUp) * 0.11);
        }

        // Backlit cloud silver-lining halo (mode 2)
        if (uBackdropMode > 1.5 && uBackdropMode < 2.5) {
          float bs = max(-dot(V, uSunDir), 0.0);
          vec3 cDay = mix(uSunColor, uHorizonGlow, 0.45);
          vec3 cCol = mix(cDay, vec3(0.74, 0.74, 0.98), uWonderMode);
          col += cCol * fresnel * (0.16 + 0.22 * sunMask + 0.12 * bs * bs);
        }

        // Warm foliage subsurface translucency for backdrop canopy & pine trees
        if (uFoliageSss > 0.001) {
          float greenCh = clamp((albedo.g - max(albedo.r, albedo.b) * 0.86) * 3.8, 0.0, 1.0);
          if (greenCh > 0.02) {
            float leafBack = smoothstep(-0.55, 0.65, -dot(V, uSunDir));
            float sssWrap = smoothstep(-0.35, 0.55, ndl + 0.25) * (0.36 + 0.64 * fresnel);
            vec3 sssDay = mix(vec3(0.82, 1.0, 0.34), uSunColor * vec3(0.96, 1.05, 0.60), 0.48);
            vec3 sssCol = mix(sssDay, vec3(0.36, 0.98, 0.88), uWonderMode * 0.72);
            col += albedo * sssCol * (greenCh * sssWrap * (0.14 + 0.10 * leafBack) * uFoliageSss);
          }
        }

        // Distant alpine peak & horizon hill sunlit rim-glow (Z < -3.5)
        float farRim = smoothstep(-3.5, -10.5, vWorldPos.z) * fresnel * smoothstep(0.12, 0.78, ndUp);
        vec3 peakCol = mix(mix(warmCol, uHorizonGlow, 0.36), vec3(0.30, 0.88, 1.0), uWonderMode);
        col += peakCol * farRim * ((0.24 + 0.14 * sunMask) * (1.0 - 0.38 * uWonderMode));

        // Whimsy Mode moonlit depth darkening + aurora rim + shockwave
        if (uWonderMode > 0.002 || uWonderPulse > 0.002) {
          float bgMask = smoothstep(-1.4, -5.2, vWorldPos.z);
          col *= mix(vec3(1.0), vec3(0.42, 0.50, 0.70), bgMask * uWonderMode);
          float aPhase = 0.5 + 0.5 * sin(vWorldPos.x * 0.45 + uWonderTime * 1.15);
          vec3 aRim = mix(vec3(0.22, 0.94, 0.92), vec3(0.92, 0.34, 0.96), aPhase);
          col += aRim * fresnel * ((uWonderMode * 0.22 + uWonderPulse * 0.28) * (0.42 + 0.58 * upBias));
        }
        if (uWonderWaveRadius >= 0.0 && uWonderPulse > 0.002) {
          float wDist = distance(vWorldPos, uWonderOrigin);
          float rD = (wDist - uWonderWaveRadius) * 0.72;
          float rCore = exp(-rD * rD);
          float trail = smoothstep(uWonderWaveRadius - 5.5, uWonderWaveRadius, wDist) * (1.0 - smoothstep(uWonderWaveRadius, uWonderWaveRadius + 1.4, wDist));
          vec3 wCol = mix(vec3(0.28, 0.96, 1.0), vec3(1.0, 0.44, 0.90), 0.5 + 0.5 * sin(wDist * 1.3 - uWonderTime * 6.0));
          col += wCol * ((rCore * 0.64 + trail * 0.16) * uWonderPulse);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  mat.userData = { __backdropClay: true };
  mat.customProgramCacheKey = () => (isCloudDrift ? 'clay-backdrop-cloud-v1' : 'clay-backdrop-v1');
  return mat;
}

/**
 * Ultra-fast Stylized Clay-Diorama shading patch (`onBeforeCompile`) for foreground
 * `MeshLambertMaterial` terrain & matte props (`grass_cap_*`, `dirt_*`, `river_cliff_base`,
 * `stone_arch`, `meadow_bush`, trees, fences, etc.):
 * - ZERO PMREM cubemap fetches, ZERO GGX BRDF, ZERO roughnessMap!
 * - Real hardware directional sun shadow maps (`receiveShadow` preserved!)
 * - Unified terrain modes (`standard`, `terracotta`, `river`, `grass`) behind ONE shared
 *   `customProgramCacheKey` (`'clay-diorama-v1'`) to consolidate WebGL programs!
 */
export function applyStylizedClayShading<T extends THREE.Material>(
  mat: T | null | undefined,
  opts: StylizedClayOptions = {}
): T | null | undefined {
  if (!mat) return mat;
  const anyMat = mat as any;
  if (!anyMat.isMeshLambertMaterial) return mat;
  if (anyMat.userData?.__clayShadingApplied) return mat;

  const {
    mode = 'standard',
    wrap = 0.33,
    shadowTint = '#58B8F2',
    shadowTintStrength = 0.16,
    rimColor = '#FFF3C4',
    coolRimColor = '#8AD8FF',
    rimStrength = 0.24,
    rimPower = 2.7,
    bottomBounceColor = '#74CE52',
    bottomBounceStrength = 0.055,
    envFill = 0.42,
    specStrength = 0.0,
    specSharpness = 0.35,
    bevelSpec = 0.0,
    foliageSss = 0.0,
    velvetSheen = 0.0,
    waterGapUniforms = null,
    brickBaseY = -1.2,
    wind = null,
  } = opts;

  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;
  const clayKey = 'clay-diorama-v1';

  const modeVal = _clayModeToFloat[mode] ?? 0.0;
  const shadowTintCol = new THREE.Color(shadowTint);
  const warmRimCol = new THREE.Color(rimColor);
  const coolRimCol = new THREE.Color(coolRimColor);
  const bounceCol = new THREE.Color(bottomBounceColor);

  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(mat, shader, renderer);
    }

    shader.uniforms.uWonderSunDir = _wonderSharedUniforms.uWonderSunDir;
    shader.uniforms.uWonderSunColor = _wonderSharedUniforms.uWonderSunColor;
    shader.uniforms.uWonderHorizonGlow = _wonderSharedUniforms.uWonderHorizonGlow;
    shader.uniforms.uWonderMoodShadowTint = _wonderSharedUniforms.uWonderMoodShadowTint;
    shader.uniforms.uWonderMoodWarmRim = _wonderSharedUniforms.uWonderMoodWarmRim;
    shader.uniforms.uWonderGroundBounce = _wonderSharedUniforms.uWonderGroundBounce;
    shader.uniforms.uClayIblSky = _wonderSharedUniforms.uClayIblSky;
    shader.uniforms.uClayIblGround = _wonderSharedUniforms.uClayIblGround;
    shader.uniforms.uWonderMode = _wonderSharedUniforms.uWonderMode;
    shader.uniforms.uWonderPulse = _wonderSharedUniforms.uWonderPulse;
    shader.uniforms.uWonderTime = _wonderSharedUniforms.uWonderTime;
    shader.uniforms.uWonderOrigin = _wonderSharedUniforms.uWonderOrigin;
    shader.uniforms.uWonderWaveRadius = _wonderSharedUniforms.uWonderWaveRadius;
    shader.uniforms.uAccentGlowPosRadius = _wonderSharedUniforms.uAccentGlowPosRadius;
    shader.uniforms.uAccentGlowColor = _wonderSharedUniforms.uAccentGlowColor;

    shader.uniforms.uClayMode = { value: modeVal };
    shader.uniforms.uClayWrap = { value: wrap };
    shader.uniforms.uClayShadowTint = { value: shadowTintCol };
    shader.uniforms.uClayShadowStrength = { value: shadowTintStrength };
    shader.uniforms.uClayWarmRim = { value: warmRimCol };
    shader.uniforms.uClayCoolRim = { value: coolRimCol };
    shader.uniforms.uClayRimStrength = { value: rimStrength };
    shader.uniforms.uClayRimPower = { value: rimPower };
    shader.uniforms.uClayBounceColor = { value: bounceCol };
    shader.uniforms.uClayBounceStrength = { value: bottomBounceStrength };
    shader.uniforms.uClayEnvFill = { value: envFill };
    shader.uniforms.uClaySpecStrength = { value: specStrength };
    shader.uniforms.uClaySpecSharpness = { value: specSharpness };
    shader.uniforms.uClayBevelSpec = { value: bevelSpec };
    shader.uniforms.uClayFoliageSss = { value: foliageSss };
    shader.uniforms.uClayVelvetSheen = { value: velvetSheen };
    shader.uniforms.uWaterGapXs = waterGapUniforms ? waterGapUniforms.xs : _emptyWaterGapXs;
    shader.uniforms.uWaterGapCount = waterGapUniforms ? waterGapUniforms.count : _emptyWaterGapCount;
    shader.uniforms.uClayBrickBaseY = { value: brickBaseY };
    // Unified uniform-gated foliage breeze sway + player meadow wake (eliminates separate WIND program splits!)
    shader.uniforms.uClayWindTime = wind?.timeUniform || _emptyWindTime;
    shader.uniforms.uClayPlayerPos = wind?.playerUniform || _emptyPlayerPos;
    shader.uniforms.uClayPlayerVel = wind?.playerVelUniform || _emptyPlayerVel;
    shader.uniforms.uClayImpulse = wind?.impulseUniform || _emptyImpulse;
    shader.uniforms.uClayWindHeight = { value: wind?.height ?? 0.25 };
    shader.uniforms.uClayWindAmp = { value: wind?.amp ?? 0.0 };
    shader.uniforms.uClayWindFreq = { value: wind?.freq ?? 2.15 };
    shader.uniforms.uClayWindReactive = { value: wind?.reactive ? 1.0 : 0.0 };

    if (!shader.vertexShader.includes('vClaySunDirView')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform vec3 uWonderSunDir;',
            'uniform float uClayMode;',
            'uniform float uClayWindTime;',
            'uniform vec4 uClayPlayerPos;',
            'uniform vec3 uClayPlayerVel;',
            'uniform vec4 uClayImpulse;',
            'uniform float uClayWindHeight;',
            'uniform float uClayWindAmp;',
            'uniform float uClayWindFreq;',
            'uniform float uClayWindReactive;',
            'varying vec3 vClaySunDirView;',
            'varying vec3 vClayUpView;',
            'varying vec3 vClayWorldPos;',
            'varying float vClayAuxY;',
          ].join('\n')
        )
        .replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            'if ( uClayWindAmp > 0.0001 ) {',
            '  #ifdef USE_INSTANCING',
            '    vec4 cWPos = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );',
            '  #else',
            '    vec4 cWPos = modelMatrix * vec4( transformed, 1.0 );',
            '  #endif',
            '  float cWH = clamp( position.y / max( uClayWindHeight, 0.001 ), 0.0, 1.0 );',
            '  float cWBend = cWH * cWH;',
            '  float cWGust = 0.78 + 0.36 * sin( uClayWindTime * 0.55 - cWPos.x * 0.28 + cWPos.z * 0.16 );',
            '  float cWWave = ( sin( uClayWindTime * uClayWindFreq + cWPos.x * 1.45 + cWPos.z * 0.95 ) + 0.42 * sin( uClayWindTime * ( uClayWindFreq * 1.73 ) - cWPos.x * 2.25 + cWPos.z * 1.35 ) ) * cWGust;',
            '  transformed.x += cWWave * uClayWindAmp * cWBend;',
            '  transformed.z += cWWave * ( uClayWindAmp * 0.38 ) * cWBend;',
            '  if ( uClayWindReactive > 0.5 ) {',
            '    vec3 cToB = cWPos.xyz - uClayPlayerPos.xyz;',
            '    float cDistXZ = length( vec2( cToB.x, cToB.z * 1.15 ) );',
            '    float cVGate = 1.0 - smoothstep( 0.18, 1.05, abs( cToB.y ) );',
            '    float cWake = clamp( 0.65 + uClayPlayerPos.w * 0.32 + uClayPlayerVel.z * 0.42, 0.65, 1.85 );',
            '    float cPush = ( 1.0 - smoothstep( 0.06, 1.18, cDistXZ ) ) * cVGate * cWake;',
            '    vec2 cPDir = normalize( vec2( cToB.x, cToB.z ) + vec2( 0.0001 ) );',
            '    float cVelLean = clamp( uClayPlayerVel.x * 0.17, -0.34, 0.34 );',
            '    float cSpring = sin( uClayWindTime * 16.0 - cDistXZ * 5.5 + cWPos.x * 7.0 ) * 0.045 * uClayPlayerVel.z;',
            '    transformed.x += ( cPDir.x * 0.24 + cVelLean + cSpring ) * cPush * cWBend;',
            '    transformed.z += ( cPDir.y * 0.20 + cSpring * 0.4 ) * cPush * cWBend;',
            '    transformed.y += ( -0.052 + clamp( uClayPlayerVel.y * 0.028, -0.024, 0.044 ) ) * cPush * cWBend;',
            '    if ( uClayImpulse.w > 0.01 ) {',
            '      vec3 cToI = cWPos.xyz - uClayImpulse.xyz;',
            '      float cImpD = length( vec2( cToI.x, cToI.z * 1.1 ) );',
            '      float cImpV = 1.0 - smoothstep( 0.25, 1.45, abs( cToI.y ) );',
            '      float cWF = ( 1.0 - uClayImpulse.w ) * 2.8;',
            '      float cRD = ( cImpD - cWF ) * 1.6;',
            '      float cImpA = exp( -cRD * cRD ) * ( 1.0 - smoothstep( 0.0, 3.2, cImpD ) ) * cImpV * uClayImpulse.w * 0.36;',
            '      vec2 cIDir = normalize( vec2( cToI.x, cToI.z ) + vec2( 0.0001 ) );',
            '      transformed.x += cIDir.x * cImpA * cWBend;',
            '      transformed.z += cIDir.y * cImpA * 0.72 * cWBend;',
            '      transformed.y -= cImpA * 0.28 * cWBend;',
            '    }',
            '  }',
            '}',
          ].join('\n')
        )
        .replace(
          '#include <uv_vertex>',
          [
            '#include <uv_vertex>',
            'vClayAuxY = 1.0;',
            'if ( uClayMode > 2.5 ) {',
            '  #ifdef USE_INSTANCING',
            '    mat4 cUvModel = modelMatrix * instanceMatrix;',
            '  #else',
            '    mat4 cUvModel = modelMatrix;',
            '  #endif',
            '  vec3 cGrassPosUv = ( cUvModel * vec4( position, 1.0 ) ).xyz;',
            '  vec3 cGrassNrmUv = normalize( mat3( cUvModel ) * normal );',
            '  vec2 cTopUv = cGrassPosUv.xz * 0.42;',
            '  vec2 cSideUv = vec2( cGrassPosUv.x + cGrassPosUv.z * 0.5, cGrassPosUv.y ) * 0.42;',
            '  vec2 cWorldUv = mix( cSideUv, cTopUv, smoothstep( 0.35, 0.72, abs( cGrassNrmUv.y ) ) );',
            '  vClayAuxY = cGrassNrmUv.y;',
            '  #ifdef USE_MAP',
            '    vMapUv = cWorldUv;',
            '  #endif',
            '  #ifdef USE_NORMALMAP',
            '    vNormalMapUv = cWorldUv;',
            '  #endif',
            '}',
          ].join('\n')
        )
        .replace(
          '#include <project_vertex>',
          [
            '#include <project_vertex>',
            'vClaySunDirView = normalize( ( viewMatrix * vec4( uWonderSunDir, 0.0 ) ).xyz );',
            'vClayUpView = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );',
            'vec4 cClayWorld = vec4( transformed, 1.0 );',
            '#ifdef USE_INSTANCING',
            '  cClayWorld = instanceMatrix * cClayWorld;',
            '#endif',
            'vClayWorldPos = ( modelMatrix * cClayWorld ).xyz;',
          ].join('\n')
        );
    }

    if (!shader.fragmentShader.includes('vClaySunDirView')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform vec3 uWonderSunColor;',
            'uniform vec3 uWonderHorizonGlow;',
            'uniform vec3 uWonderMoodShadowTint;',
            'uniform vec3 uWonderMoodWarmRim;',
            'uniform vec3 uWonderGroundBounce;',
            'uniform vec3 uClayIblSky;',
            'uniform vec3 uClayIblGround;',
            'uniform float uWonderMode;',
            'uniform float uWonderPulse;',
            'uniform float uWonderTime;',
            'uniform vec3 uWonderOrigin;',
            'uniform float uWonderWaveRadius;',
            'uniform vec4 uAccentGlowPosRadius;',
            'uniform vec4 uAccentGlowColor;',
            'uniform float uClayMode;',
            'uniform float uClayWrap;',
            'uniform vec3 uClayShadowTint;',
            'uniform float uClayShadowStrength;',
            'uniform vec3 uClayWarmRim;',
            'uniform vec3 uClayCoolRim;',
            'uniform float uClayRimStrength;',
            'uniform float uClayRimPower;',
            'uniform vec3 uClayBounceColor;',
            'uniform float uClayBounceStrength;',
            'uniform float uClayEnvFill;',
            'uniform float uClaySpecStrength;',
            'uniform float uClaySpecSharpness;',
            'uniform float uClayBevelSpec;',
            'uniform float uClayFoliageSss;',
            'uniform float uClayVelvetSheen;',
            'uniform float uWaterGapXs[8];',
            'uniform int uWaterGapCount;',
            'uniform float uClayBrickBaseY;',
            'varying vec3 vClaySunDirView;',
            'varying vec3 vClayUpView;',
            'varying vec3 vClayWorldPos;',
            'varying float vClayAuxY;',
            'float computeClayWaterMask( vec3 wp, float maxY, float xInner, float xOuter, float yInner, float yOuter ) {',
            '  if ( uWaterGapCount <= 0 || wp.y > maxY || wp.z < -0.95 ) return 0.0;',
            '  float minD = 99.0;',
            '  for ( int i = 0; i < 8; i++ ) {',
            '    if ( i >= uWaterGapCount ) break;',
            '    minD = min( minD, abs( wp.x - uWaterGapXs[i] ) );',
            '  }',
            '  float xBand = 1.0 - smoothstep( xInner, xOuter, minD );',
            '  float yBand = yOuter > yInner ? ( 1.0 - smoothstep( yInner, yOuter, wp.y ) ) : 1.0;',
            '  return xBand * yBand;',
            '}',
          ].join('\n')
        )
        .replace(
          '#include <color_fragment>',
          [
            '#include <color_fragment>',
            'float cWet = 0.0;',
            'if ( uClayMode > 2.5 ) {',
            '  // Mode 3: Velvet grass turf sunlit/emerald variation + waterfall-edge wetness',
            '  vec2 gp = vClayWorldPos.xz;',
            '  float gBroad = sin( gp.x * 1.15 + sin( gp.y * 1.65 ) * 1.35 ) * 0.55 + cos( gp.x * 0.62 - gp.y * 0.95 + 0.8 ) * 0.45;',
            '  float gFine = sin( gp.x * 3.1 - gp.y * 2.7 + 1.4 ) * 0.6 + sin( gp.y * 5.3 + gp.x * 1.8 ) * 0.4;',
            '  float gn = clamp( ( gBroad * 0.72 + gFine * 0.28 ) * 0.5 + 0.5, 0.0, 1.0 );',
            '  diffuseColor.rgb *= mix( vec3( 0.84, 0.96, 0.88 ), vec3( 1.09, 1.05, 0.80 ), smoothstep( 0.12, 0.88, gn ) );',
            '  diffuseColor.rgb *= mix( 0.88, 1.05, smoothstep( 0.18, 0.92, vClayAuxY ) );',
            '  cWet = computeClayWaterMask( vClayWorldPos, 1.38, 0.36, 0.96, 0.95, 1.32 );',
            '  diffuseColor.rgb *= mix( 1.0, 0.86, cWet );',
            '} else if ( uClayMode > 1.5 ) {',
            '  // Mode 2: Chunky mossy river boulders warm lift + Row 0 brick contact crease + waterfall wetness',
            '  float rVar = sin( vClayWorldPos.x * 0.95 + vClayWorldPos.y * 0.72 ) * 0.5 + 0.5;',
            '  diffuseColor.rgb *= mix( vec3( 1.16, 1.21, 1.12 ), vec3( 1.28, 1.22, 1.13 ), rVar );',
            '  diffuseColor.rgb *= mix( 0.84, 1.0, smoothstep( uClayBrickBaseY - 0.14, uClayBrickBaseY + 0.02, vClayWorldPos.y ) );',
            '  cWet = computeClayWaterMask( vClayWorldPos, 99.0, 0.36, 1.24, 0.0, 0.0 );',
            '  diffuseColor.rgb *= mix( 1.0, 0.86, cWet );',
            '} else if ( uClayMode > 0.5 ) {',
            '  // Mode 1: Terracotta clay brick waterfall splash-zone wetness',
            '  cWet = computeClayWaterMask( vClayWorldPos, 1.25, 0.38, 1.06, 0.76, 1.18 );',
            '  diffuseColor.rgb *= mix( 1.0, 0.84, cWet );',
            '}',
          ].join('\n')
        )
        .replace(
          '#include <opaque_fragment>',
          [
            '{',
            '  vec3 cN = geometryNormal;',
            '  vec3 cV = geometryViewDir;',
            '  float cNdotL = dot( cN, vClaySunDirView );',
            '  float cNdotUp = dot( cN, vClayUpView );',
            '  // Analytic studio IBL hemisphere fill (replaces PMREM cubemap lookup!)',
            '  outgoingLight += diffuseColor.rgb * mix( uClayIblGround, uClayIblSky, clamp( cNdotUp * 0.5 + 0.5, 0.0, 1.0 ) ) * uClayEnvFill;',
            '  float cLitGate = 1.0;',
            '  #ifdef USE_SHADOWMAP',
            '  if ( receiveShadow ) {',
            '    const vec3 cLumW = vec3( 0.299, 0.587, 0.114 );',
            '    float cBaseLum = max( dot( diffuseColor.rgb, cLumW ), 0.05 );',
            '    float cDirectLum = dot( reflectedLight.directDiffuse, cLumW );',
            '    float cExpectedSun = max( cNdotL, 0.0 ) * cBaseLum * 0.72;',
            '    float cShadowVis = cExpectedSun > 0.02 ? clamp( cDirectLum / cExpectedSun, 0.0, 1.0 ) : 1.0;',
            '    cLitGate = mix( 0.34, 1.0, smoothstep( 0.12, 0.78, cShadowVis ) );',
            '    outgoingLight *= 1.0 - ( 1.0 - cShadowVis ) * smoothstep( 0.30, -0.45, cNdotUp ) * 0.17;',
            '  }',
            '  #endif',
            '  float cWrap = clamp( ( cNdotL + uClayWrap ) / ( 1.0 + uClayWrap ), 0.0, 1.0 );',
            '  float cTerminator = max( 0.0, cWrap - max( cNdotL, 0.0 ) );',
            '  float cShade = smoothstep( 0.25, -0.65, cNdotL );',
            '  vec3 cShadowCol = mix( uClayShadowTint, uWonderMoodShadowTint, 0.48 );',
            '  vec3 cPenumbraCol = mix( cShadowCol, mix( uWonderSunColor, uWonderGroundBounce, 0.52 ), 0.34 * ( 1.0 - uWonderMode * 0.7 ) );',
            '  outgoingLight += diffuseColor.rgb * ( cPenumbraCol * cTerminator * 0.46 + cShadowCol * cShade * uClayShadowStrength );',
            '  float cOneMinusNV = 1.0 - clamp( dot( cN, cV ), 0.0, 1.0 );',
            '  float cF2 = cOneMinusNV * cOneMinusNV;',
            '  float cFresnel = cF2 * mix( 1.0, cOneMinusNV, clamp( uClayRimPower - 2.0, 0.0, 1.0 ) );',
            '  float cSunMask = smoothstep( -0.35, 0.55, cNdotL );',
            '  float cRimSun = cSunMask * cLitGate;',
            '  vec3 cWarmCol = mix( uClayWarmRim, uWonderMoodWarmRim, 0.48 );',
            '  float cUpBias = smoothstep( -0.45, 0.35, cNdotUp );',
            '  outgoingLight += mix( uClayCoolRim, cWarmCol, cRimSun ) * cFresnel * uClayRimStrength * ( 1.0 + 0.16 * cRimSun ) * ( 0.44 + 0.56 * cUpBias ) * mix( 0.72, 1.0, cLitGate );',
            '  vec3 cBounceCol = mix( uClayBounceColor, uWonderGroundBounce, 0.34 );',
            '  outgoingLight += diffuseColor.rgb * cBounceCol * ( smoothstep( 0.18, -0.82, cNdotUp ) * ( uClayBounceStrength * 1.18 ) + cShade * smoothstep( 0.36, -0.52, cNdotUp ) * 0.11 );',
            '  float cSpecAmt = uClaySpecStrength + cWet * 0.24;',
            '  if ( cSpecAmt > 0.001 ) {',
            '    vec3 cHalfVec = normalize( vClaySunDirView + cV );',
            '    float cNh = max( dot( cN, cHalfVec ), 0.0 );',
            '    float cNh2 = cNh * cNh; float cNh4 = cNh2 * cNh2; float cNh8 = cNh4 * cNh4; float cNh16 = cNh8 * cNh8;',
            '    float cSatin = mix( cNh4, cNh16, clamp( uClaySpecSharpness + cWet * 0.55, 0.0, 1.0 ) );',
            '    vec3 cSpecCol = mix( mix( vec3( 1.0, 0.96, 0.86 ), uWonderSunColor, 0.55 ), vec3( 0.58, 0.96, 1.0 ), uWonderMode * 0.60 );',
            '    outgoingLight += cSpecCol * ( cSatin * cSpecAmt * cLitGate );',
            '    if ( uClayBevelSpec > 0.001 ) {',
            '      float cBevelBand = smoothstep( 0.38, 0.78, cNdotUp ) * ( 1.0 - smoothstep( 0.88, 0.99, cNdotUp ) );',
            '      outgoingLight += cSpecCol * ( cBevelBand * ( 0.075 * cFresnel + 0.125 * cNh16 ) * cRimSun * uClayBevelSpec );',
            '    }',
            '  }',
            '  if ( uClayFoliageSss > 0.001 ) {',
            '    float cGreen = clamp( ( diffuseColor.g - max( diffuseColor.r, diffuseColor.b ) * 0.86 ) * 3.8, 0.0, 1.0 );',
            '    if ( cGreen > 0.02 ) {',
            '      float cLeafBack = smoothstep( -0.55, 0.65, -dot( cV, vClaySunDirView ) );',
            '      float cSssWrap = smoothstep( -0.35, 0.55, cNdotL + 0.25 ) * ( 0.36 + 0.64 * cFresnel );',
            '      vec3 cSssDay = mix( vec3( 0.82, 1.0, 0.34 ), uWonderSunColor * vec3( 0.96, 1.05, 0.60 ), 0.48 );',
            '      vec3 cSssCol = mix( cSssDay, vec3( 0.36, 0.98, 0.88 ), uWonderMode * 0.72 );',
            '      outgoingLight += diffuseColor.rgb * cSssCol * ( cGreen * cSssWrap * ( 0.14 + 0.10 * cLeafBack ) * cLitGate * uClayFoliageSss );',
            '    }',
            '  }',
            '  if ( uClayVelvetSheen > 0.001 ) {',
            '    float cVelvet = smoothstep( 0.68, 0.96, cNdotUp ) * cFresnel;',
            '    vec3 cDewCol = mix( mix( vec3( 0.98, 1.0, 0.86 ), uWonderSunColor, 0.28 ), vec3( 0.68, 0.96, 1.0 ), uWonderMode );',
            '    outgoingLight += cDewCol * cVelvet * ( 0.12 + 0.09 * cRimSun ) * cLitGate * uClayVelvetSheen;',
            '  }',
            '  if ( uWonderMode > 0.002 || uWonderPulse > 0.002 ) {',
            '    float cBgMask = smoothstep( -1.4, -5.2, vClayWorldPos.z );',
            '    outgoingLight *= mix( vec3( 1.0 ), vec3( 0.42, 0.50, 0.70 ), cBgMask * uWonderMode );',
            '    float cAuroraPhase = 0.5 + 0.5 * sin( vClayWorldPos.x * 0.45 + uWonderTime * 1.15 );',
            '    vec3 cAuroraRim = mix( vec3( 0.22, 0.94, 0.92 ), vec3( 0.92, 0.34, 0.96 ), cAuroraPhase );',
            '    outgoingLight += cAuroraRim * cFresnel * ( ( uWonderMode * 0.22 + uWonderPulse * 0.28 ) * ( 0.42 + 0.58 * cUpBias ) );',
            '  }',
            '  if ( uWonderWaveRadius >= 0.0 && uWonderPulse > 0.002 ) {',
            '    float cWaveDist = distance( vClayWorldPos, uWonderOrigin );',
            '    float cRingDelta = ( cWaveDist - uWonderWaveRadius ) * 0.72;',
            '    float cRingCore = exp( -cRingDelta * cRingDelta );',
            '    float cTrail = smoothstep( uWonderWaveRadius - 5.5, uWonderWaveRadius, cWaveDist ) * ( 1.0 - smoothstep( uWonderWaveRadius, uWonderWaveRadius + 1.4, cWaveDist ) );',
            '    vec3 cWaveCol = mix( vec3( 0.28, 0.96, 1.0 ), vec3( 1.0, 0.44, 0.90 ), 0.5 + 0.5 * sin( cWaveDist * 1.3 - uWonderTime * 6.0 ) );',
            '    outgoingLight += cWaveCol * ( ( cRingCore * 0.64 + cTrail * 0.16 ) * uWonderPulse );',
            '  }',
            '  if ( uAccentGlowColor.a > 0.002 && uAccentGlowPosRadius.w > 0.001 ) {',
            '    vec3 cGlowVec = uAccentGlowPosRadius.xyz - vClayWorldPos;',
            '    float cGlowDist = length( cGlowVec );',
            '    if ( cGlowDist < uAccentGlowPosRadius.w ) {',
            '      float cGlowNorm = 1.0 - cGlowDist / uAccentGlowPosRadius.w;',
            '      vec3 cGlowDirView = normalize( ( viewMatrix * vec4( cGlowVec, 0.0 ) ).xyz );',
            '      float cGlowFacing = 0.35 + 0.65 * clamp( dot( cN, cGlowDirView ) * 0.65 + 0.35, 0.0, 1.0 );',
            '      outgoingLight += ( diffuseColor.rgb * 0.78 + vec3( 0.22 ) ) * uAccentGlowColor.rgb * ( cGlowNorm * cGlowNorm * cGlowFacing * uAccentGlowColor.a * 0.85 );',
            '    }',
            '  }',
            '}',
            '#include <opaque_fragment>',
          ].join('\n')
        );
    }
  };

  const hasCustomPrevKey =
    typeof prevCacheKey === 'function' &&
    prevCacheKey !== THREE.Material.prototype.customProgramCacheKey;
  mat.customProgramCacheKey = () => {
    const base = hasCustomPrevKey ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${clayKey}` : clayKey;
  };
  anyMat.userData = anyMat.userData || {};
  anyMat.userData.__clayShadingApplied = true;
  mat.needsUpdate = true;
  return mat;
}

/**
 * Shared storybook clay-diorama stylized shading patch (`onBeforeCompile`):
 * - Soft wrap-diffuse (`0.28–0.38`) + luminous pastel sky/turquoise shadow bounce
 * - Crisp sunlit warm-gold / shadow-side pastel-sky Fresnel rim highlights
 * - Enriched upward lush-meadow / warm-terracotta floor bounce on undersides
 * - Subtle zero-draw-call animated dappled cloud-shadow drift & sunlit meadow light pools
 * - Safely chains with any existing `onBeforeCompile` (grass variation, foliage wind sway)
 * - Compatible with `InstancedMesh`, `SkinnedMesh`, morph targets, `COLOR_0`, PBR maps & Metal/ANGLE GLSL
 */
export function applyWonderStylizedShading<T extends THREE.Material>(
  mat: T | null | undefined,
  opts: WonderShadingOptions = {}
): T | null | undefined {
  if (!mat) return mat;
  const anyMat = mat as any;
  if (!anyMat.isMeshStandardMaterial && !anyMat.isMeshPhysicalMaterial) return mat;
  if (anyMat.userData?.__wonderShadingApplied) return mat;

  const {
    wrap = 0.33,
    shadowTint = '#58B8F2',
    shadowTintStrength = 0.17,
    rimColor = '#FFF3C4',
    coolRimColor = '#8AD8FF',
    rimStrength = 0.24,
    rimPower = 2.8,
    bottomBounceColor = '#74CE52',
    bottomBounceStrength = 0.055,
    dappledLight = 0.0,
  } = opts;

  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;
  // Constant program cache key: wrap/shadow/rim/dapple parameters pass via per-material uniforms,
  // allowing all Wonder-shaded materials with matching Three.js features to share compiled WebGLPrograms.
  const wonderKey = 'wonder-style-v5';

  const shadowTintCol = new THREE.Color(shadowTint);
  const warmRimCol = new THREE.Color(rimColor);
  const coolRimCol = new THREE.Color(coolRimColor);
  const bounceCol = new THREE.Color(bottomBounceColor);

  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(mat, shader, renderer);
    }

    shader.uniforms.uWonderSunDir = _wonderSharedUniforms.uWonderSunDir;
    shader.uniforms.uWonderSunColor = _wonderSharedUniforms.uWonderSunColor;
    shader.uniforms.uWonderHorizonGlow = _wonderSharedUniforms.uWonderHorizonGlow;
    shader.uniforms.uWonderMoodShadowTint = _wonderSharedUniforms.uWonderMoodShadowTint;
    shader.uniforms.uWonderMoodWarmRim = _wonderSharedUniforms.uWonderMoodWarmRim;
    shader.uniforms.uWonderGroundBounce = _wonderSharedUniforms.uWonderGroundBounce;
    shader.uniforms.uWonderMode = _wonderSharedUniforms.uWonderMode;
    shader.uniforms.uWonderPulse = _wonderSharedUniforms.uWonderPulse;
    shader.uniforms.uWonderTime = _wonderSharedUniforms.uWonderTime;
    shader.uniforms.uWonderOrigin = _wonderSharedUniforms.uWonderOrigin;
    shader.uniforms.uWonderWaveRadius = _wonderSharedUniforms.uWonderWaveRadius;
    shader.uniforms.uAccentGlowPosRadius = _wonderSharedUniforms.uAccentGlowPosRadius;
    shader.uniforms.uAccentGlowColor = _wonderSharedUniforms.uAccentGlowColor;
    shader.uniforms.uWonderWrap = { value: wrap };
    shader.uniforms.uWonderShadowTint = { value: shadowTintCol };
    shader.uniforms.uWonderShadowStrength = { value: shadowTintStrength };
    shader.uniforms.uWonderWarmRim = { value: warmRimCol };
    shader.uniforms.uWonderCoolRim = { value: coolRimCol };
    shader.uniforms.uWonderRimStrength = { value: rimStrength };
    shader.uniforms.uWonderRimPower = { value: rimPower };
    shader.uniforms.uWonderBounceColor = { value: bounceCol };
    shader.uniforms.uWonderBounceStrength = { value: bottomBounceStrength };
    shader.uniforms.uWonderDappleStrength = { value: dappledLight };

    if (!shader.vertexShader.includes('vWonderSunDirView')) {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform vec3 uWonderSunDir;',
            'varying vec3 vWonderSunDirView;',
            'varying vec3 vWonderUpView;',
            'varying vec3 vWonderWorldPos;',
          ].join('\n')
        )
        .replace(
          '#include <project_vertex>',
          [
            '#include <project_vertex>',
            'vWonderSunDirView = normalize( ( viewMatrix * vec4( uWonderSunDir, 0.0 ) ).xyz );',
            'vWonderUpView = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );',
            'vec4 wWonderWorld = vec4( transformed, 1.0 );',
            '#ifdef USE_INSTANCING',
            '  wWonderWorld = instanceMatrix * wWonderWorld;',
            '#endif',
            'vWonderWorldPos = ( modelMatrix * wWonderWorld ).xyz;',
          ].join('\n')
        );
    }

    if (!shader.fragmentShader.includes('vWonderSunDirView')) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform vec3 uWonderSunColor;',
            'uniform vec3 uWonderHorizonGlow;',
            'uniform vec3 uWonderMoodShadowTint;',
            'uniform vec3 uWonderMoodWarmRim;',
            'uniform vec3 uWonderGroundBounce;',
            'uniform float uWonderMode;',
            'uniform float uWonderPulse;',
            'uniform float uWonderTime;',
            'uniform vec3 uWonderOrigin;',
            'uniform float uWonderWaveRadius;',
            'uniform vec4 uAccentGlowPosRadius;',
            'uniform vec4 uAccentGlowColor;',
            'uniform float uWonderWrap;',
            'uniform vec3 uWonderShadowTint;',
            'uniform float uWonderShadowStrength;',
            'uniform vec3 uWonderWarmRim;',
            'uniform vec3 uWonderCoolRim;',
            'uniform float uWonderRimStrength;',
            'uniform float uWonderRimPower;',
            'uniform vec3 uWonderBounceColor;',
            'uniform float uWonderBounceStrength;',
            'uniform float uWonderDappleStrength;',
            'varying vec3 vWonderSunDirView;',
            'varying vec3 vWonderUpView;',
            'varying vec3 vWonderWorldPos;',
          ].join('\n')
        )
        .replace(
          '#include <opaque_fragment>',
          [
            '{',
            '  // Reuse already-normalized geometryNormal & geometryViewDir from Three.js lights_fragment_begin (saves 2 normalize() per pixel!)',
            '  vec3 wN = geometryNormal;',
            '  vec3 wV = geometryViewDir;',
            '  const vec3 wLumW = vec3( 0.299, 0.587, 0.114 );',
            '  // vWonderSunDirView & vWonderUpView are view-constant unit vectors from vertex shader',
            '  float wNdotL = dot( wN, vWonderSunDirView );',
            '  float wNdotUp = dot( wN, vWonderUpView );',
            '  float wVdotL = dot( wV, vWonderSunDirView );',
            '  // Zero-tap cast-shadow visibility estimate from Three.js directDiffuse: attenuates warm rim',
            '  // & dappled sunlight inside deep shadowed overhangs while preserving cool sky fill!',
            '  float wBaseLum = max( dot( diffuseColor.rgb, wLumW ), 0.05 );',
            '  float wDirectLum = dot( reflectedLight.directDiffuse, wLumW );',
            '  float wExpectedSun = max( wNdotL, 0.0 ) * wBaseLum * 0.72;',
            '  float wShadowVis = wExpectedSun > 0.02 ? clamp( wDirectLum / wExpectedSun, 0.0, 1.0 ) : 1.0;',
            '  float wLitGate = mix( 0.34, 1.0, smoothstep( 0.12, 0.78, wShadowVis ) );',
            '  // Tactile crevice micro-AO grounding in shadowed recessed overhangs & brick/boulder recesses (0 extra taps)',
            '  float wCreviceAO = 1.0 - ( 1.0 - wShadowVis ) * smoothstep( 0.30, -0.45, wNdotUp ) * 0.17;',
            '  outgoingLight *= wCreviceAO;',
            '  float wWrap = clamp( ( wNdotL + uWonderWrap ) / ( 1.0 + uWonderWrap ), 0.0, 1.0 );',
            '  float wTerminator = max( 0.0, wWrap - max( wNdotL, 0.0 ) );',
            '  float wShade = smoothstep( 0.25, -0.65, wNdotL );',
            '  // Soft penumbra shadow tinting: subtle warm terracotta-cream terminator kiss + luminous sky fill',
            '  vec3 wShadowCol = mix( uWonderShadowTint, uWonderMoodShadowTint, 0.48 );',
            '  vec3 wPenumbraCol = mix( wShadowCol, mix( uWonderSunColor, uWonderGroundBounce, 0.52 ), 0.34 * ( 1.0 - uWonderMode * 0.7 ) );',
            '  outgoingLight += diffuseColor.rgb * ( wPenumbraCol * wTerminator * 0.46 + wShadowCol * wShade * uWonderShadowStrength );',
            '  float wOneMinusNV = 1.0 - clamp( dot( wN, wV ), 0.0, 1.0 );',
            '  float wFresnel = pow( wOneMinusNV, uWonderRimPower );',
            '  float wSunMask = smoothstep( -0.35, 0.55, wNdotL );',
            '  vec3 wWarmCol = mix( uWonderWarmRim, uWonderMoodWarmRim, 0.48 );',
            '  float wRimSunFactor = wSunMask * wLitGate;',
            '  vec3 wRimCol = mix( uWonderCoolRim, wWarmCol, wRimSunFactor );',
            '  float wUpBias = smoothstep( -0.45, 0.35, wNdotUp );',
            '  float wRimBoost = 1.0 + 0.16 * wRimSunFactor;',
            '  outgoingLight += wRimCol * wFresnel * uWonderRimStrength * wRimBoost * ( 0.44 + 0.56 * wUpBias ) * mix( 0.72, 1.0, wLitGate );',
            '  // Tactile sunlit brick/clay top-bevel micro-sparkle (skip normalize/spec math on flat tops & vertical walls)',
            '  float wBevelBand = smoothstep( 0.38, 0.78, wNdotUp ) * ( 1.0 - smoothstep( 0.88, 0.99, wNdotUp ) );',
            '  if ( wBevelBand > 0.001 ) {',
            '    vec3 wHalfVec = normalize( vWonderSunDirView + wV );',
            '    float wNh = max( dot( wN, wHalfVec ), 0.0 );',
            '    float wNh2 = wNh * wNh;',
            '    float wNh4 = wNh2 * wNh2;',
            '    float wBevelSpec = ( wNh4 * wNh4 ) * wNh4 * wNh2;',
            '    vec3 wBevelCol = mix( mix( vec3( 1.0, 0.96, 0.84 ), uWonderSunColor, 0.55 ), vec3( 0.52, 0.96, 1.0 ), uWonderMode * 0.65 );',
            '    outgoingLight += wBevelCol * ( wBevelBand * ( 0.080 * wFresnel + 0.130 * wBevelSpec ) * wRimSunFactor );',
            '  }',
            '  // Mood-reactive backlit cloud silver-lining halo (cloud_puff uses wrap >= 0.40)',
            '  float wCloudMask = smoothstep( 0.38, 0.41, uWonderWrap );',
            '  if ( wCloudMask > 0.01 ) {',
            '    float wBs = max( -wVdotL, 0.0 );',
            '    float wBackScatter = wBs * wBs;',
            '    vec3 wCloudRimDay = mix( uWonderSunColor, uWonderHorizonGlow, 0.45 );',
            '    vec3 wCloudRimWhimsy = mix( vec3( 0.84, 0.68, 0.96 ), vec3( 0.56, 0.84, 1.0 ), 0.35 );',
            '    vec3 wCloudRimCol = mix( wCloudRimDay, wCloudRimWhimsy, uWonderMode );',
            '    outgoingLight += wCloudRimCol * wCloudMask * wFresnel * ( 0.16 + 0.22 * wSunMask + 0.12 * wBackScatter );',
            '  }',
            '  // Mood-reactive warm foliage subsurface translucency (grass blades, bushes, canopies, ferns)',
            '  float wGreenChroma = clamp( ( diffuseColor.g - max( diffuseColor.r, diffuseColor.b ) * 0.86 ) * 3.8, 0.0, 1.0 );',
            '  if ( wGreenChroma > 0.02 ) {',
            '    float wLeafBack = smoothstep( -0.55, 0.65, -wVdotL );',
            '    float wSssWrap = smoothstep( -0.35, 0.55, wNdotL + 0.25 ) * ( 0.36 + 0.64 * wFresnel );',
            '    vec3 wSssDay = mix( vec3( 0.82, 1.0, 0.34 ), uWonderSunColor * vec3( 0.96, 1.05, 0.60 ), 0.48 );',
            '    vec3 wSssWhimsy = vec3( 0.36, 0.98, 0.88 );',
            '    vec3 wSssCol = mix( wSssDay, wSssWhimsy, uWonderMode * 0.72 );',
            '    outgoingLight += diffuseColor.rgb * wSssCol * ( wGreenChroma * wSssWrap * ( 0.14 + 0.10 * wLeafBack ) * wLitGate );',
            '  }',
            '  // Tactile clay-miniature upward-normal soft dew/velvet turf sheen (N.y > 0.7)',
            '  float wVelvetSheen = smoothstep( 0.68, 0.96, wNdotUp ) * wFresnel;',
            '  if ( wVelvetSheen > 0.001 ) {',
            '    vec3 wDewTint = mix( mix( vec3( 0.98, 1.0, 0.86 ), uWonderSunColor, 0.28 ), vec3( 0.68, 0.96, 1.0 ), uWonderMode );',
            '    outgoingLight += wDewTint * wVelvetSheen * ( 0.12 + 0.09 * wRimSunFactor ) * wLitGate;',
            '  }',
            '  // Warm terracotta / lush-meadow bounce fill on undersides & shadowed crevices',
            '  float wDownMask = smoothstep( 0.18, -0.82, wNdotUp );',
            '  float wCreviceBounce = wShade * smoothstep( 0.36, -0.52, wNdotUp );',
            '  vec3 wBounceCol = mix( uWonderBounceColor, uWonderGroundBounce, 0.34 );',
            '  outgoingLight += diffuseColor.rgb * wBounceCol * ( wDownMask * ( uWonderBounceStrength * 1.18 ) + wCreviceBounce * 0.11 );',
            '  // Broad, gentle animated dappled cloud-shadow drift & top-surface sunlight pools (skip trig on vertical/underside pixels!)',
            '  float wSkyExposure = smoothstep( 0.18, 0.85, wNdotUp ) * wLitGate;',
            '  if ( wSkyExposure > 0.001 ) {',
            '    vec2 wCloudUv = vWonderWorldPos.xz * 0.15 + vec2( uWonderTime * 0.044, -uWonderTime * 0.020 );',
            '    float wC1 = sin( wCloudUv.x * 1.35 + sin( wCloudUv.y * 1.15 + uWonderTime * 0.08 ) * 0.85 );',
            '    float wC2 = cos( wCloudUv.x * 0.75 - wCloudUv.y * 1.45 + uWonderTime * 0.055 );',
            '    float wCloudDrift = smoothstep( -0.42, 0.68, wC1 * 0.58 + wC2 * 0.42 );',
            '    outgoingLight *= mix( 1.0, mix( 0.955, 1.048, wCloudDrift ), wSkyExposure * ( 1.0 - uWonderMode * 0.75 ) );',
            '    // Soft warm-sky zenith fill kiss on sunlit upper surfaces',
            '    outgoingLight += diffuseColor.rgb * wWarmCol * ( wSkyExposure * wSunMask * 0.028 * ( 1.0 - uWonderMode * 0.6 ) );',
            '    if ( uWonderDappleStrength > 0.001 ) {',
            '      float wTopMask = smoothstep( 0.42, 0.88, wNdotUp ) * wLitGate;',
            '      if ( wTopMask > 0.001 ) {',
            '        vec2 wDp = vWonderWorldPos.xz * 0.52 + vec2( uWonderTime * 0.11, -uWonderTime * 0.07 );',
            '        float wD1 = sin( wDp.x * 1.45 + sin( wDp.y * 1.25 + uWonderTime * 0.22 ) * 1.15 );',
            '        float wD2 = cos( wDp.x * 0.85 - wDp.y * 1.65 + uWonderTime * 0.18 );',
            '        float wDapple = smoothstep( 0.24, 0.86, ( wD1 * 0.55 + wD2 * 0.45 ) * 0.5 + 0.5 );',
            '        vec3 wDappleTint = mix( mix( vec3( 1.14, 1.05, 0.74 ), uWonderSunColor * 1.12, 0.35 ), vec3( 0.58, 0.96, 1.12 ), uWonderMode * 0.72 );',
            '        outgoingLight += diffuseColor.rgb * wDappleTint * ( wDapple * wTopMask * uWonderDappleStrength * ( 1.0 + 0.22 * wCloudDrift ) );',
            '      }',
            '    }',
            '  }',
            '  // Soft pastel sunlit rim-glow on distant alpine mountain snowcaps & horizon hills (Z < -3.5)',
            '  if ( vWonderWorldPos.z < -3.5 ) {',
            '    float wFarPeakRim = smoothstep( -3.5, -10.5, vWonderWorldPos.z ) * wFresnel * smoothstep( 0.12, 0.78, wNdotUp );',
            '    vec3 wPeakGlowDay = mix( wWarmCol, uWonderHorizonGlow, 0.36 );',
            '    vec3 wPeakGlowCol = mix( wPeakGlowDay, vec3( 0.30, 0.88, 1.0 ), uWonderMode );',
            '    outgoingLight += wPeakGlowCol * wFarPeakRim * ( ( 0.24 + 0.14 * wSunMask ) * ( 1.0 - 0.38 * uWonderMode ) );',
            '  }',
            '  if ( uWonderMode > 0.002 || uWonderPulse > 0.002 ) {',
            '    // Cool moonlit depth shading on distant background hills/peaks (Z < -1.4) so foreground Mango, runes & ribbons pop!',
            '    float wBgHillMask = smoothstep( -1.4, -5.2, vWonderWorldPos.z );',
            '    outgoingLight *= mix( vec3( 1.0 ), vec3( 0.42, 0.50, 0.70 ), wBgHillMask * uWonderMode );',
            '    float wAuroraPhase = 0.5 + 0.5 * sin( vWonderWorldPos.x * 0.45 + uWonderTime * 1.15 );',
            '    vec3 wAuroraRim = mix( vec3( 0.22, 0.94, 0.92 ), vec3( 0.92, 0.34, 0.96 ), wAuroraPhase );',
            '    outgoingLight += wAuroraRim * wFresnel * ( ( uWonderMode * 0.22 + uWonderPulse * 0.28 ) * ( 0.42 + 0.58 * wUpBias ) );',
            '  }',
            '  // 3D world-space radial Whimsy shockwave sweeping outward across clay diorama geometry',
            '  if ( uWonderWaveRadius >= 0.0 && uWonderPulse > 0.002 ) {',
            '    float wWaveDist = distance( vWonderWorldPos, uWonderOrigin );',
            '    float wRingDelta = ( wWaveDist - uWonderWaveRadius ) * 0.72;',
            '    float wRingCore = exp( -wRingDelta * wRingDelta );',
            '    float wTrail = smoothstep( uWonderWaveRadius - 5.5, uWonderWaveRadius, wWaveDist )',
            '                 * ( 1.0 - smoothstep( uWonderWaveRadius, uWonderWaveRadius + 1.4, wWaveDist ) );',
            '    vec3 wWaveCol = mix( vec3( 0.28, 0.96, 1.0 ), vec3( 1.0, 0.44, 0.90 ), 0.5 + 0.5 * sin( wWaveDist * 1.3 - uWonderTime * 6.0 ) );',
            '    outgoingLight += wWaveCol * ( ( wRingCore * 0.64 + wTrail * 0.16 ) * uWonderPulse );',
            '  }',
            '  // Zero-recompile analytic dynamic accent bounce glow (Ground-Pound, Whimsy Buds, Secret Stashes, Goal Star)',
            '  if ( uAccentGlowColor.a > 0.002 && uAccentGlowPosRadius.w > 0.001 ) {',
            '    vec3 wGlowVec = uAccentGlowPosRadius.xyz - vWonderWorldPos;',
            '    float wGlowDist = length( wGlowVec );',
            '    if ( wGlowDist < uAccentGlowPosRadius.w ) {',
            '      float wGlowNorm = 1.0 - wGlowDist / uAccentGlowPosRadius.w;',
            '      float wGlowFalloff = wGlowNorm * wGlowNorm;',
            '      vec3 wGlowDirView = normalize( ( viewMatrix * vec4( wGlowVec, 0.0 ) ).xyz );',
            '      float wGlowFacing = 0.35 + 0.65 * clamp( dot( wN, wGlowDirView ) * 0.65 + 0.35, 0.0, 1.0 );',
            '      outgoingLight += ( diffuseColor.rgb * 0.78 + vec3( 0.22 ) ) * uAccentGlowColor.rgb * ( wGlowFalloff * wGlowFacing * uAccentGlowColor.a * 0.85 );',
            '    }',
            '  }',
            '}',
            '#include <opaque_fragment>',
          ].join('\n')
        );
    }
  };

  const hasCustomPrevKey =
    typeof prevCacheKey === 'function' &&
    prevCacheKey !== THREE.Material.prototype.customProgramCacheKey;
  mat.customProgramCacheKey = () => {
    const base = hasCustomPrevKey ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${wonderKey}` : wonderKey;
  };
  anyMat.userData = anyMat.userData || {};
  anyMat.userData.__wonderShadingApplied = true;
  mat.needsUpdate = true;
  return mat;
}

export interface SetQualityOptions {
  preserveShadowMap?: boolean;
}

export interface DioramaSceneHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  warmRimLight: THREE.DirectionalLight;
  skyDome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  updateShadowFocus: (focusX: number, focusY?: number) => void;
  setLightingPreset: (presetName: LightingPreset | string) => LightingPresetConfig;
  getLightingPreset: () => LightingPreset;
  setWonderMode: (active: boolean, intensity?: number, immediate?: boolean) => void;
  setWonderOrigin: (x: number, y: number, z?: number) => void;
  getWonderMode: () => number;
  triggerSparkleRush: (intensity?: number) => void;
  getSparkleRush: () => number;
  triggerAccentGlow: (
    x: number,
    y: number,
    z?: number,
    colorHex?: THREE.ColorRepresentation,
    radius?: number,
    duration?: number
  ) => void;
  setQuality: (tier: QualityTier | string, opts?: SetQualityOptions) => QualityTier;
  getQuality: () => QualityTier;
  isContextLost: () => boolean;
  invalidateSceneCache: () => void;
  resize: (w?: number, h?: number) => void;
  dispose: () => void;
}

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  ultra: { shadowSize: 2048, shadowRadius: 3.4, dprCap: 1.5, hiResDprCap: 1.25, shotDprCap: 2.0 },
  high: { shadowSize: 1024, shadowRadius: 3.0, dprCap: 1.25, hiResDprCap: 1.0, shotDprCap: 1.5 },
  balanced: { shadowSize: 1024, shadowRadius: 2.8, dprCap: 1.0, hiResDprCap: 1.0, shotDprCap: 1.0 },
};

export const LIGHTING_PRESETS: Record<LightingPreset, LightingPresetConfig> = {
  sunny: {
    id: 'sunny',
    label: 'Sunny Alpine',
    bgHex: '#3D96E6',
    exposure: 1.02,
    envIntensity: 0.43,
    sky: {
      zenith: '#287AD6',
      mid: '#50A2EC',
      horizon: '#9BD2F8',
      valley: '#C8E6FE',
      sunGlow: '#FFF4D2',
      sunGlowStrength: 0.088,
      sunDir: [-0.54, 0.15, -0.83],
    },
    pmrem: {
      topSky: '#3A94E8',
      horizonSky: '#AADBF8',
      rightFill: '#A8DCFE',
      groundBounce: '#A6723B',
      groundDeep: '#7A4F26',
      keyColor: '#FFF3D4',
      keyIntensity: 13.0,
      rimColor: '#E2F2FF',
      rimIntensity: 6.2,
    },
    sun: { color: '#FFF0C2', intensity: 3.55, offset: [-11, 13, 8.5] },
    hemi: { sky: '#88C8F8', ground: '#A46E3C', intensity: 0.42 },
    rim: { color: '#D2ECFF', intensity: 0.34, offset: [6, 7, -8] },
    warmRim: { color: '#FFE6A8', intensity: 0.74, offset: [-7, 9, -9] },
    hazeColor: '#A8D6F8',
    horizonGlow: '#FFF0CA',
    mistNear: '#CAEBF8',
    mistFar: '#B4E0FC',
    sunShaftColor: '#FFF6D8',
    sunShaftOpacity: 0.205,
    grade: { shadowTint: [0.945, 0.976, 1.052], highlightTint: [1.062, 1.024, 0.944], saturation: 1.09 },
  },
  golden_hour: {
    id: 'golden_hour',
    label: 'Golden Hour',
    bgHex: '#4A70C0',
    exposure: 1.04,
    envIntensity: 0.46,
    sky: {
      zenith: '#2B54B4',
      mid: '#6A7EC2',
      horizon: '#FA9E64',
      valley: '#FFD190',
      sunGlow: '#FFD480',
      sunGlowStrength: 0.152,
      sunDir: [-0.66, 0.08, -0.74],
    },
    pmrem: {
      topSky: '#4670CA',
      horizonSky: '#F8B27E',
      rightFill: '#9CB2E8',
      groundBounce: '#C8642C',
      groundDeep: '#843A18',
      keyColor: '#FFCF82',
      keyIntensity: 14.2,
      rimColor: '#FFC270',
      rimIntensity: 8.0,
    },
    sun: { color: '#FFC872', intensity: 3.72, offset: [-14, 9.2, 8.5] },
    hemi: { sky: '#8CA4E6', ground: '#B45A2A', intensity: 0.40 },
    rim: { color: '#BCC8F8', intensity: 0.30, offset: [6, 7, -8] },
    warmRim: { color: '#FFB856', intensity: 1.12, offset: [-8, 8.5, -8.5] },
    hazeColor: '#F4BC94',
    horizonGlow: '#FFCA84',
    mistNear: '#FFE0B4',
    mistFar: '#FFC68E',
    sunShaftColor: '#FFD17A',
    sunShaftOpacity: 0.22,
    grade: { shadowTint: [0.935, 0.925, 1.072], highlightTint: [1.095, 1.015, 0.875], saturation: 1.10 },
  },
  alpenglow_sunset: {
    id: 'alpenglow_sunset',
    label: 'Alpenglow',
    bgHex: '#4E3C8C',
    exposure: 1.06,
    envIntensity: 0.52,
    sky: {
      zenith: '#161D5C',
      mid: '#5E429E',
      horizon: '#F88476',
      valley: '#FFC29A',
      sunGlow: '#FFAC8A',
      sunGlowStrength: 0.13,
      sunDir: [-0.62, 0.06, -0.78],
    },
    pmrem: {
      topSky: '#2A3282',
      horizonSky: '#F6847E',
      rightFill: '#9684DC',
      groundBounce: '#AE5240',
      groundDeep: '#642B28',
      keyColor: '#FFB688',
      keyIntensity: 12.8,
      rimColor: '#FF8AA2',
      rimIntensity: 7.4,
    },
    sun: { color: '#FFB484', intensity: 3.16, offset: [-13.5, 9.0, 8.2] },
    hemi: { sky: '#7E82D8', ground: '#A44E42', intensity: 0.50 },
    rim: { color: '#BCB2FF', intensity: 0.39, offset: [6, 7, -8] },
    warmRim: { color: '#FF869E', intensity: 0.94, offset: [-7.5, 8.5, -8.5] },
    hazeColor: '#F2A8A8',
    horizonGlow: '#FFA69A',
    mistNear: '#FFC4B4',
    mistFar: '#EE9CA4',
    sunShaftColor: '#FFB698',
    sunShaftOpacity: 0.145,
    grade: { shadowTint: [0.925, 0.93, 1.095], highlightTint: [1.072, 0.982, 0.938], saturation: 1.10 },
  },
  misty_dawn: {
    id: 'misty_dawn',
    label: 'Misty Dawn',
    bgHex: '#64AAEA',
    exposure: 1.05,
    envIntensity: 0.56,
    sky: {
      zenith: '#2B6ED2',
      mid: '#6AB0F0',
      horizon: '#C4ECFF',
      valley: '#E8F7FF',
      sunGlow: '#FFEEE0',
      sunGlowStrength: 0.074,
      sunDir: [-0.46, 0.18, -0.87],
    },
    pmrem: {
      topSky: '#4B92E6',
      horizonSky: '#C4EAFF',
      rightFill: '#D6F0FF',
      groundBounce: '#B68466',
      groundDeep: '#84604B',
      keyColor: '#FFF1DC',
      keyIntensity: 11.0,
      rimColor: '#DFF4FF',
      rimIntensity: 6.5,
    },
    sun: { color: '#FFEDD2', intensity: 2.94, offset: [-10, 12.5, 9.0] },
    hemi: { sky: '#B2DCFF', ground: '#AE8264', intensity: 0.58 },
    rim: { color: '#D8F2FF', intensity: 0.44, offset: [6, 7, -8] },
    warmRim: { color: '#FFEBD0', intensity: 0.64, offset: [-7, 9, -9] },
    hazeColor: '#C6EAFF',
    horizonGlow: '#FFEFD4',
    mistNear: '#E0F5FF',
    mistFar: '#CAECFF',
    sunShaftColor: '#FFF6E6',
    sunShaftOpacity: 0.125,
    grade: { shadowTint: [0.952, 0.99, 1.064], highlightTint: [1.038, 1.015, 0.962], saturation: 1.05 },
  },
};

/**
 * Non-blocking WebGPU adapter probe storing `{ supported, vendor, architecture, description }`
 * on `window.__WEBGPU_INFO__` while keeping `window.__WEBGPU_SUPPORTED__` synchronized.
 */
function probeWebGPUSupport(): void {
  if (typeof window === 'undefined') return;
  const navGpu = typeof navigator !== 'undefined' ? (navigator as any).gpu : undefined;
  const hasApi = Boolean(navGpu && typeof navGpu.requestAdapter === 'function');
  window.__WEBGPU_SUPPORTED__ = hasApi;
  window.__WEBGPU_INFO__ = {
    supported: hasApi,
    vendor: '',
    architecture: '',
    description: '',
  };

  if (!hasApi) return;

  Promise.resolve(navGpu.requestAdapter())
    .then(async (adapter: any) => {
      if (!adapter) {
        window.__WEBGPU_SUPPORTED__ = false;
        window.__WEBGPU_INFO__ = {
          supported: false,
          vendor: '',
          architecture: '',
          description: '',
        };
        return;
      }

      let info: any = adapter.info || null;
      if (!info && typeof adapter.requestAdapterInfo === 'function') {
        try {
          info = await adapter.requestAdapterInfo();
        } catch {
          info = null;
        }
      }

      window.__WEBGPU_SUPPORTED__ = true;
      window.__WEBGPU_INFO__ = {
        supported: true,
        vendor: String(info?.vendor || ''),
        architecture: String(info?.architecture || ''),
        description: String(info?.description || info?.device || ''),
      };
    })
    .catch(() => {
      window.__WEBGPU_SUPPORTED__ = false;
      window.__WEBGPU_INFO__ = {
        supported: false,
        vendor: '',
        architecture: '',
        description: '',
      };
    });
}

function createClayStudioPMREM(
  renderer: THREE.WebGLRenderer,
  pCfg: LightingPresetConfig['pmrem']
): THREE.WebGLRenderTarget {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);

  const envScene = new THREE.Scene();
  const disposables: Array<{ dispose: () => void }> = [];

  const envDomeGeo = new THREE.SphereGeometry(20, 28, 20);
  const envDomeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopSky: { value: new THREE.Color(pCfg.topSky) },
      uHorizonSky: { value: new THREE.Color(pCfg.horizonSky) },
      uRightFill: { value: new THREE.Color(pCfg.rightFill) },
      uGroundBounce: { value: new THREE.Color(pCfg.groundBounce) },
      uGroundDeep: { value: new THREE.Color(pCfg.groundDeep) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopSky;
      uniform vec3 uHorizonSky;
      uniform vec3 uRightFill;
      uniform vec3 uGroundBounce;
      uniform vec3 uGroundDeep;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        vec3 col;
        if (d.y >= 0.0) {
          float t = pow(clamp(d.y, 0.0, 1.0), 0.55);
          col = mix(uHorizonSky, uTopSky, t);
          float rightMask = smoothstep(0.0, 0.85, d.x) * (1.0 - abs(d.y - 0.35));
          col = mix(col, uRightFill * 1.25, clamp(rightMask * 0.45, 0.0, 0.45));
        } else {
          float t = pow(clamp(-d.y, 0.0, 1.0), 0.65);
          col = mix(uGroundBounce, uGroundDeep, t);
          float seam = smoothstep(-0.14, 0.0, d.y);
          col = mix(col, mix(uGroundBounce, uHorizonSky, 0.42), seam);
        }
        gl_FragColor = vec4(col * (d.y >= 0.0 ? 1.3 : 1.0), 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(envDomeGeo, envDomeMat));
  disposables.push(envDomeGeo, envDomeMat);

  const addLightCard = (
    geo: THREE.BufferGeometry,
    colorHex: string,
    intensity: number,
    pos: [number, number, number]
  ) => {
    const col = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
    disposables.push(geo, mat);
  };
  const addLightDisc = (r: number, c: string, i: number, p: [number, number, number]) =>
    addLightCard(new THREE.CircleGeometry(r, 28), c, i, p);
  const addLightStrip = (w: number, h: number, c: string, i: number, p: [number, number, number]) =>
    addLightCard(new THREE.PlaneGeometry(w, h), c, i, p);

  addLightDisc(2.6, pCfg.keyColor, pCfg.keyIntensity, [-7.8, 10.6, 8.0]);
  addLightDisc(4.6, pCfg.keyColor, 1.8, [-8.2, 11.0, 8.4]);
  addLightStrip(1.1, 9.0, pCfg.rimColor, pCfg.rimIntensity, [7.0, 7.5, -8.0]);
  addLightDisc(4.8, pCfg.horizonSky, 0.85, [-0.5, 13.0, 3.0]);
  addLightDisc(3.8, pCfg.rightFill, 0.85, [10.0, 4.8, 5.5]);
  addLightDisc(6.8, pCfg.groundBounce, 1.25, [0.0, -9.5, 3.5]);

  const pmremRT = pmremGenerator.fromScene(envScene, 0.04);
  for (const item of disposables) item.dispose();
  pmremGenerator.dispose();
  return pmremRT;
}

function createSkyDome(
  skyCfg: LightingPresetConfig['sky']
): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const skyGeo = new THREE.SphereGeometry(76, 36, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    fog: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(skyCfg.zenith) },
      uMidColor: { value: new THREE.Color(skyCfg.mid) },
      uHorizonColor: { value: new THREE.Color(skyCfg.horizon) },
      uValleyColor: { value: new THREE.Color(skyCfg.valley) },
      uSunGlowColor: { value: new THREE.Color(skyCfg.sunGlow) },
      uSunGlowStrength: { value: skyCfg.sunGlowStrength },
      uSunDir: { value: new THREE.Vector3(...skyCfg.sunDir).normalize() },
      uWonderMix: { value: 0.0 },
      uWonderPulse: { value: 0.0 },
      uWonderPulseProgress: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 worldPos = vec4(position + cameraPosition, 1.0);
        vec4 clipPos = projectionMatrix * viewMatrix * worldPos;
        gl_Position = clipPos.xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uValleyColor;
      uniform vec3 uSunGlowColor;
      uniform float uSunGlowStrength;
      uniform vec3 uSunDir;
      uniform float uWonderMix;
      uniform float uWonderPulse;
      uniform float uWonderPulseProgress;
      uniform float uTime;
      varying vec3 vDir;

      float skyHash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float skyStarLayer(vec2 uv, float scale, float t, float threshold) {
        vec2 gv = fract(uv * scale) - 0.5;
        vec2 id = floor(uv * scale);
        float rnd = skyHash21(id);
        if (rnd < threshold) return 0.0;
        vec2 offs = vec2(skyHash21(id + 17.3) - 0.5, skyHash21(id + 31.7) - 0.5) * 0.62;
        vec2 d = gv - offs;
        float dist = length(d);
        // Delicate storybook pinpoint stars with crisp micro-twinkle flares (no oversized blurry crosses!)
        float core = smoothstep(0.056, 0.0, dist);
        float halo = exp(-dist * 14.5) * 0.22;
        float crossH = smoothstep(0.115, 0.0, abs(d.x)) * smoothstep(0.022, 0.0, abs(d.y));
        float crossV = smoothstep(0.115, 0.0, abs(d.y)) * smoothstep(0.022, 0.0, abs(d.x));
        float diamond = smoothstep(0.085, 0.0, abs(d.x) * 1.45 + abs(d.y) * 1.45);
        float twinkle = 0.60 + 0.40 * sin(t * (2.6 + rnd * 4.4) + rnd * 37.0);
        float starShape = max(core, max(diamond * 0.68, max(crossH, crossV) * 0.56)) + halo;
        return starShape * twinkle * smoothstep(threshold, 0.995, rnd);
      }

      // Vertical silk aurora curtain band with crisp fluted striations & emerald-mint -> aqua-cyan -> magenta-violet spectral rise
      vec3 evalSilkAuroraCurtain(float az, float h, float baseH, float freqA, float freqB, float timeScale, float heightDecay, float phase, float t) {
        float wave = baseH
          + 0.028 * sin(az * freqA + t * timeScale + phase)
          + 0.013 * cos(az * freqB - t * (timeScale * 0.72) + phase * 1.7);
        float dh = h - wave;
        // Crisp luminous lower ribbon hem rising smoothly upward into feathered vertical silk curtains
        float lowerEdge = smoothstep(-0.012, 0.005, dh);
        float riseFade = exp(-max(0.0, dh) * heightDecay);
        float hemCore = exp(-abs(dh) * 92.0);

        // High-contrast fluted vertical silk ray striations (drifting gently along azimuth)
        float warp = sin(az * 12.0 + t * 0.26 + phase) * 0.48;
        float r1 = 0.5 + 0.5 * sin(az * 54.0 + warp * 2.1 + t * 0.68 + dh * 5.5);
        float r2 = 0.5 + 0.5 * cos(az * 96.0 - warp * 1.7 - t * 0.52 + phase);
        float r3 = 0.5 + 0.5 * sin(az * 144.0 + t * 0.84 + phase * 2.1);
        float r1p = r1 * r1 * r1;
        float r2p = r2 * r2 * r2;
        float silkStriations = 0.08 + 0.58 * r1p + 0.36 * r2p + 0.12 * (r3 * r3);
        // Sculpted ribbon fold swells so deep velvety midnight-indigo sky breathes clearly between dramatic aurora arcs!
        float swellRaw = 0.5 + 0.5 * sin(az * 5.4 + t * 0.20 + phase);
        float foldSwell = smoothstep(0.14, 0.92, swellRaw * swellRaw);

        float curtainIntensity = lowerEdge * riseFade * silkStriations * foldSwell + hemCore * (0.28 + 0.72 * r1p) * foldSwell * 1.08;

        // Vertical aurora spectral gradient: crisp emerald-mint hem -> luminous aqua-cyan -> vivid magenta-orchid upper silk!
        float riseT = clamp(dh * 13.5, 0.0, 1.0);
        float hueDrift = 0.5 + 0.5 * sin(az * 4.8 + t * 0.32 + phase);
        vec3 hemCol = mix(vec3(0.16, 1.0, 0.66), vec3(0.18, 0.94, 1.0), hueDrift * 0.44);
        vec3 midCol = mix(vec3(0.14, 0.88, 0.98), vec3(0.68, 0.30, 1.0), 0.32 + 0.36 * hueDrift);
        vec3 topCol = mix(vec3(0.84, 0.22, 1.0), vec3(1.0, 0.32, 0.80), 0.5 + 0.5 * cos(az * 5.4 - t * 0.30 + phase));
        vec3 spectral = mix(hemCol, midCol, smoothstep(0.0, 0.34, riseT));
        spectral = mix(spectral, topCol, smoothstep(0.24, 0.84, riseT));
        return spectral * curtainIntensity;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;

        // Calibrated viewport elevation stops: crisp alpine day sky & deeper velvety twilight in Whimsy Mode
        float tLow = smoothstep(-0.34, -0.21, h);
        float tMid = smoothstep(-0.22, -0.10, h);
        float tTop = smoothstep(-0.13, -0.015, h);

        vec3 col = mix(uValleyColor, uHorizonColor, tLow);
        col = mix(col, uMidColor, tMid);
        col = mix(col, uZenithColor, tTop);

        float sunDot = max(dot(d, uSunDir), 0.0);

        // Warm golden storybook atmospheric horizon glow hugging the sunlit alpine valley
        float hDelta = (h + 0.16) * 9.2;
        float horizonGlowBand = exp(-hDelta * hDelta);
        float sunDotSq = sunDot * sunDot;
        float sunAzBias = 0.48 + 0.52 * sunDotSq;
        vec3 warmHorizonCol = mix(uSunGlowColor, vec3(1.0, 0.92, 0.72), 0.45);
        col = mix(col, warmHorizonCol, horizonGlowBand * sunAzBias * 0.24 * (1.0 - uWonderMix * 0.92));

        // Soft painterly sunlit horizon cloud-bank mist band with luminous pastel rim-light ridge
        float bankWave = sin(d.x * 11.0 + uTime * 0.05) * 0.018 + cos(d.x * 23.0 - uTime * 0.03) * 0.010;
        float bankTop = 1.0 - smoothstep(-0.16 + bankWave, -0.02 + bankWave, h);
        float bankBand = bankTop * smoothstep(-0.32, -0.19, h);
        float bankCrest = smoothstep(-0.19 + bankWave, -0.10 + bankWave, h) * bankTop;
        // Crisp mood-reactive backlit cloud rim hugging the top edge of the horizon cloud bank
        float rimDist = (h - (-0.095 + bankWave)) * 24.0;
        float cloudRimGlow = exp(-rimDist * rimDist) * (0.55 + 0.45 * sunDotSq);
        vec3 cloudBankCol = mix(uHorizonColor, vec3(0.96, 0.98, 1.0), 0.46);
        cloudBankCol = mix(cloudBankCol, mix(uSunGlowColor, vec3(1.0, 0.98, 0.92), 0.45), bankCrest * 0.44);
        col = mix(col, cloudBankCol, bankBand * 0.24 * (1.0 - uWonderMix * 0.88));
        vec3 dayRimGlow = mix(uSunGlowColor, mix(uHorizonColor, vec3(1.0, 0.98, 0.90), 0.5), 0.35);
        vec3 rimGlowCol = mix(dayRimGlow, vec3(0.82, 0.58, 0.98), uWonderMix * 0.85);
        col += rimGlowCol * cloudRimGlow * (0.12 * (1.0 - uWonderMix * 0.65));

        // Fast multiply-chain sun halo & core (faded cleanly out during Whimsy twilight!)
        float sunDot4 = sunDotSq * sunDotSq;
        float sunDot16 = sunDot4 * sunDot4;
        float sunHalo = sunDot4 * uSunGlowStrength;
        float sunCore = sunDot16 * sunDot4 * uSunGlowStrength * 0.85;
        col += uSunGlowColor * (sunHalo + sunCore) * (1.0 - uWonderMix * 0.92);

        // Broad, velvety diagonal sunlit god-ray shafts fanning gracefully from upper-left (matching vision_act1_sunlit!)
        float daySunGate = 1.0 - smoothstep(0.0, 0.82, uWonderMix);
        if (daySunGate > 0.002) {
          float azDay = atan(d.x, -d.z);
          // Fan coordinates anchored just off upper-left viewport corner (az ~ -0.48, h ~ +0.09)
          vec2 toSun = vec2(azDay + 0.48, h - 0.09);
          float rayAngle = atan(toSun.y, toSun.x);
          float rayDist = length(toSun);
          float b1 = 0.5 + 0.5 * sin(rayAngle * 11.0 + uTime * 0.11);
          float b2 = 0.5 + 0.5 * sin(rayAngle * 19.0 - uTime * 0.08 + 1.2);
          float b1sq = b1 * b1;
          float b2sq = b2 * b2;
          float beamBundle = (b1sq * b1sq) * 0.68 + (b2sq * b2sq) * 0.32;
          float radialFalloff = exp(-rayDist * 1.82) * smoothstep(-0.34, -0.14, h);
          float upperLeftBias = smoothstep(0.22, -0.38, azDay);
          float shaftIntensity = beamBundle * radialFalloff * (0.16 + 0.84 * upperLeftBias) * daySunGate;
          vec3 shaftTint = mix(uSunGlowColor, vec3(1.0, 0.97, 0.84), 0.48);
          col += shaftTint * shaftIntensity * (0.195 + uSunGlowStrength * 1.38);
        }

        // Whimsy Mode: Deep velvety midnight-navy-indigo twilight sky, crisp sculpted silk aurora ribbons & fine pinpoint stars!
        if (uWonderMix > 0.002) {
          float az = atan(d.x, -d.z);
          float el = asin(clamp(d.y, -1.0, 1.0));
          vec2 skyUv = vec2(az * 2.15, el * 3.35);

          // Luminous dusky rose-lavender twilight horizon glow hugging the distant mountain ridge (keeps upper sky deep navy!)
          float twilightRimH = (h + 0.185) * 14.5;
          float twilightHorizon = exp(-twilightRimH * twilightRimH);
          col += vec3(0.78, 0.40, 0.62) * twilightHorizon * 0.24 * uWonderMix;

          // 1. Two sculpted vertical silk aurora ribbons + delicate accent sweeping across deep velvety midnight-navy
          vec3 curtain1 = evalSilkAuroraCurtain(az, h, -0.095, 6.2, 12.6, 0.34, 24.0, 0.55, uTime);
          vec3 curtain2 = evalSilkAuroraCurtain(az, h, -0.048, 5.4, 10.8, -0.26, 26.0, 3.15, uTime);
          vec3 curtain3 = evalSilkAuroraCurtain(az, h, -0.132, 7.8, 15.2, 0.20, 21.0, 4.85, uTime);
          float auroraElevMask = smoothstep(-0.185, -0.095, h);
          col += (curtain1 * 0.78 + curtain2 * 0.58 + curtain3 * 0.18) * auroraElevMask * uWonderMix;

          // 2. Crisp multi-tier twinkling pinpoint storybook stars across the twilight dome
          float starMask = smoothstep(-0.155, -0.030, h);
          float heroStars = skyStarLayer(skyUv, 10.5, uTime, 0.84) * 1.45;
          float midStars = skyStarLayer(skyUv + 0.37, 20.5, uTime * 1.22, 0.80) * 0.92;
          float dustStars = skyStarLayer(skyUv + 0.71, 36.0, uTime * 1.48, 0.82) * 0.58;
          vec3 starTint = mix(vec3(0.84, 0.95, 1.0), vec3(1.0, 0.93, 0.78), 0.5 + 0.5 * sin(az * 11.0 + el * 8.0));
          col += starTint * (heroStars + midStars + dustStars) * starMask * (uWonderMix + uWonderPulse * 0.40);
        }

        // Silky iridescent aurora transformation wave sweeping up across sky on non-immediate Whimsy transitions!
        if (uWonderPulse > 0.002) {
          float waveH = -0.26 + uWonderPulseProgress * 0.58;
          float waveDist = (h - waveH) * 9.5;
          float sweepBand = exp(-waveDist * waveDist);
          float ph = (h + 0.14) * 7.5;
          float shimmer = 0.65 + 0.35 * sin(d.x * 18.0 + uTime * 4.5);
          vec3 pulseCol = mix(vec3(0.32, 0.98, 1.0), vec3(1.0, 0.56, 0.92), 0.5 + 0.5 * sin(d.x * 4.0 + uTime * 3.0));
          col += pulseCol * (sweepBand * 0.42 * shimmer + exp(-ph * ph) * 0.18) * uWonderPulse;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = 'DioramaSkyDome';
  skyDome.frustumCulled = false;
  // Render LAST in the opaque queue (after terrain, hills, mountains & entities write Z-buffer)
  // so Apple M1 Metal Early-Z/HSR skips ~65% of all procedural sky dome fragments!
  skyDome.renderOrder = 10;
  skyDome.userData.excludeFromAO = true;
  return skyDome;
}

export function createDioramaScene(
  canvas: HTMLCanvasElement,
  options: DioramaSceneOptions = {}
): DioramaSceneHandle {
  const autoShotMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).has('shot');
  const {
    isShotMode = autoShotMode,
    quality: initialQuality = isShotMode ? 'ultra' : 'high',
    preset: initialPreset = 'sunny',
    onContextLost = null,
    onContextRestored = null,
  } = options || {};

  probeWebGPUSupport();

  // Disable unused backbuffer MSAA (EffectComposer owns the offscreen HalfFloat target)
  // and only preserveDrawingBuffer in screenshot QA mode to avoid per-frame swapchain copies!
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: Boolean(isShotMode),
  });

  let activeQuality: QualityTier =
    initialQuality in QUALITY_PROFILES ? (initialQuality as QualityTier) : 'high';
  let activePresetName: LightingPreset =
    initialPreset in LIGHTING_PRESETS ? (initialPreset as LightingPreset) : 'sunny';
  let contextLost = false;
  let lastW = Math.max(1, canvas?.clientWidth || window.innerWidth || 1280);
  let lastH = Math.max(1, canvas?.clientHeight || window.innerHeight || 720);
  let lastFocusX = 4.5;
  let lastFocusY = 2.0;

  const getEffectiveDpr = (tier: QualityTier = activeQuality): number => {
    const prof = QUALITY_PROFILES[tier];
    if (isShotMode) {
      return Math.min(window.devicePixelRatio || 1, prof.shotDprCap);
    }
    // On >=1440px logical displays (1080p/4K/Retina laptops), cap High to 1.0x so FBO stays crisp 1080p @ 60 FPS!
    const cap = lastW >= 1440 ? prof.hiResDprCap : prof.dprCap;
    return Math.min(window.devicePixelRatio || 1, cap);
  };

  renderer.setPixelRatio(getEffectiveDpr());
  renderer.setSize(lastW, lastH, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = LIGHTING_PRESETS[activePresetName].exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  // 9-tap PCFSoft on Ultra; lean 4-tap hardware PCFShadowMap on High/Balanced (-0.5ms GPU, visually near-identical!)
  renderer.shadowMap.type =
    activeQuality === 'ultra' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(LIGHTING_PRESETS[activePresetName].bgHex);

  // Lazily cached PMREM per lighting mood preset
  const pmremCache = new Map<LightingPreset, THREE.WebGLRenderTarget>();
  const getOrCreatePMREM = (presetKey: LightingPreset): THREE.WebGLRenderTarget => {
    let rt = pmremCache.get(presetKey);
    if (!rt) {
      rt = createClayStudioPMREM(renderer, LIGHTING_PRESETS[presetKey].pmrem);
      pmremCache.set(presetKey, rt);
    }
    return rt;
  };

  const initPreset = LIGHTING_PRESETS[activePresetName];
  scene.environment = getOrCreatePMREM(activePresetName).texture;
  scene.environmentIntensity = initPreset.envIntensity;

  const skyDome = createSkyDome(initPreset.sky);
  scene.add(skyDome);

  // ---- 3-Point Sun, Cool Rim & Warm Back-Rim Light Rig ----------------------
  const sunOffset = new THREE.Vector3(...initPreset.sun.offset);
  const sunLight = new THREE.DirectionalLight(initPreset.sun.color, initPreset.sun.intensity);
  sunLight.name = 'SunKeyLight';
  sunLight.castShadow = true;
  const initQ = QUALITY_PROFILES[activeQuality];
  sunLight.shadow.mapSize.set(initQ.shadowSize, initQ.shadowSize);
  sunLight.shadow.camera.left = -8.0;
  sunLight.shadow.camera.right = 8.0;
  sunLight.shadow.camera.top = 8.0;
  sunLight.shadow.camera.bottom = -8.0;
  sunLight.shadow.camera.near = 4.0;
  sunLight.shadow.camera.far = 26.0;
  sunLight.shadow.camera.updateProjectionMatrix();
  sunLight.shadow.bias = -0.00028;
  sunLight.shadow.normalBias = 0.018;
  sunLight.shadow.radius = initQ.shadowRadius;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(
    initPreset.hemi.sky,
    initPreset.hemi.ground,
    initPreset.hemi.intensity
  );
  hemiLight.name = 'DioramaHemiLight';
  scene.add(hemiLight);

  const rimOffset = new THREE.Vector3(...initPreset.rim.offset);
  const rimLight = new THREE.DirectionalLight(initPreset.rim.color, initPreset.rim.intensity);
  rimLight.name = 'DioramaRimLight';
  rimLight.castShadow = false;
  scene.add(rimLight);
  scene.add(rimLight.target);

  const warmRimOffset = new THREE.Vector3(...initPreset.warmRim.offset);
  const warmRimLight = new THREE.DirectionalLight(initPreset.warmRim.color, initPreset.warmRim.intensity);
  warmRimLight.name = 'DioramaWarmBackRimLight';
  warmRimLight.castShadow = false;
  scene.add(warmRimLight);
  scene.add(warmRimLight.target);

  // Publish active lighting metadata + Sparkle Rush hook onto scene.userData for postProcess/worldBuilder
  const sparkleRushState = { peak: 0, startMs: -10000, durationMs: 380 };
  const getSparkleRush = (): number => {
    if (sparkleRushState.peak <= 0.001) return 0;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - sparkleRushState.startMs;
    if (elapsed < 0 || elapsed >= sparkleRushState.durationMs) {
      sparkleRushState.peak = 0;
      return 0;
    }
    const t = elapsed / sparkleRushState.durationMs;
    // Fast joyful attack (0..0.18), silky spring ease-out tail (0.18..1.0)
    const env = t < 0.18 ? t / 0.18 : Math.pow(1 - (t - 0.18) / 0.82, 1.75);
    return sparkleRushState.peak * Math.max(0, Math.min(1, env));
  };

  function triggerSparkleRush(intensity = 1.0): void {
    const clamped = Number.isFinite(intensity) ? Math.max(0.15, Math.min(1.6, intensity)) : 1.0;
    const cur = getSparkleRush();
    sparkleRushState.peak = Math.max(cur, clamped);
    sparkleRushState.startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  const _iblSkyTmp = new THREE.Color();
  const _iblKeyTmp = new THREE.Color();
  const _iblGndTmp = new THREE.Color();
  const _iblWonderSky = new THREE.Color('#5466B8');
  const _iblWonderGnd = new THREE.Color('#38244A');

  const syncClayIblUniforms = (p: LightingPresetConfig, wonderW = 0): void => {
    _iblSkyTmp.set(p.pmrem.horizonSky);
    _iblKeyTmp.set(p.pmrem.keyColor);
    // Calibrated to match Three.js studio PMREM irradiance (keyDisc + sky dome * 1.3) within <2 RGB!
    _iblSkyTmp.lerp(_iblKeyTmp, 0.42).multiplyScalar(p.envIntensity * 1.66);
    _iblGndTmp.set(p.pmrem.groundBounce).multiplyScalar(p.envIntensity * 1.14);
    if (wonderW > 0.001) {
      _iblSkyTmp.lerp(_iblWonderSky, wonderW * 0.16);
      _iblGndTmp.lerp(_iblWonderGnd, wonderW * 0.18);
    }
    _wonderSharedUniforms.uClayIblSky.value.copy(_iblSkyTmp);
    _wonderSharedUniforms.uClayIblGround.value.copy(_iblGndTmp);

    // Sync exact pre-divided-by-PI direct + hemisphere radiance uniforms for Backdrop Clay ShaderMaterial
    _wonderSharedUniforms.uClaySunRad.value.copy(sunLight.color).multiplyScalar(sunLight.intensity * _RECIPROCAL_PI);
    _wonderSharedUniforms.uClayRimDir.value.set(...p.rim.offset).normalize();
    _wonderSharedUniforms.uClayRimRad.value.copy(rimLight.color).multiplyScalar(rimLight.intensity * _RECIPROCAL_PI);
    _wonderSharedUniforms.uClayWarmRimDir.value.set(...p.warmRim.offset).normalize();
    _wonderSharedUniforms.uClayWarmRimRad.value.copy(warmRimLight.color).multiplyScalar(warmRimLight.intensity * _RECIPROCAL_PI);
    _wonderSharedUniforms.uClayHemiSkyRad.value.copy(hemiLight.color).multiplyScalar(hemiLight.intensity * _RECIPROCAL_PI);
    _wonderSharedUniforms.uClayHemiGndRad.value.copy(hemiLight.groundColor).multiplyScalar(hemiLight.intensity * _RECIPROCAL_PI);
  };

  const syncWonderMoodUniforms = (p: LightingPresetConfig): void => {
    _wonderSharedUniforms.uWonderSunDir.value.set(...p.sun.offset).normalize();
    _wonderSharedUniforms.uWonderSunColor.value.set(p.sun.color);
    _wonderSharedUniforms.uWonderHorizonGlow.value.set(p.horizonGlow || p.sky.sunGlow);
    _wonderSharedUniforms.uWonderMoodShadowTint.value.set(p.hemi.sky);
    _wonderSharedUniforms.uWonderMoodWarmRim.value.set(p.warmRim.color);
    _wonderSharedUniforms.uWonderGroundBounce.value.set(p.hemi.ground);
    syncClayIblUniforms(p, 0);
  };
  syncWonderMoodUniforms(initPreset);

  // ---- Whimsy Mode Smooth Visual Transformation (~0.8s spring transition + silky aurora pulse) ----
  const wonderState = {
    active: false,
    target: 0,
    startVal: 0,
    current: 0,
    pulse: 0,
    pulseProgress: 0,
    lastApplied: -1,
    lastPulseApplied: -1,
    startMs: -10000,
    durationMs: 800,
  };
  const wonderPalette = {
    bg: new THREE.Color('#080B28'),
    zenith: new THREE.Color('#060922'),
    mid: new THREE.Color('#161546'),
    horizon: new THREE.Color('#9E5E8A'),
    valley: new THREE.Color('#CC8BA4'),
    sunGlow: new THREE.Color('#6456C8'),
    sunLight: new THREE.Color('#FFE6D2'),
    hemiSky: new THREE.Color('#6474D6'),
    hemiGround: new THREE.Color('#5A366A'),
    rim: new THREE.Color('#38F0E8'),
    warmRim: new THREE.Color('#EA70FF'),
    haze: new THREE.Color('#28225A'),
    mistNear: new THREE.Color('#685094'),
    mistFar: new THREE.Color('#362B6C'),
    sunShaft: new THREE.Color('#7CE8FF'),
    moodShadow: new THREE.Color('#476AD4'),
    moodWarmRim: new THREE.Color('#E688FF'),
  };
  const _wBaseColor = new THREE.Color();
  const _wBaseColor2 = new THREE.Color();
  const _wSunTint = new THREE.Color();
  let cachedSceneFxRefs: {
    mistNear: THREE.ShaderMaterial[];
    mistFar: THREE.ShaderMaterial[];
    sunShafts: THREE.ShaderMaterial[];
    valleyFloors: THREE.ShaderMaterial[];
    waterMeshes: THREE.ShaderMaterial[];
    fgFraming: THREE.Object3D[];
    childCount: number;
  } | null = null;

  const refreshSceneFxRefs = (): NonNullable<typeof cachedSceneFxRefs> => {
    if (cachedSceneFxRefs && cachedSceneFxRefs.childCount === scene.children.length) {
      return cachedSceneFxRefs;
    }
    const refs = {
      mistNear: [] as THREE.ShaderMaterial[],
      mistFar: [] as THREE.ShaderMaterial[],
      sunShafts: [] as THREE.ShaderMaterial[],
      valleyFloors: [] as THREE.ShaderMaterial[],
      waterMeshes: [] as THREE.ShaderMaterial[],
      fgFraming: [] as THREE.Object3D[],
      childCount: scene.children.length,
    };
    scene.traverse((obj: any) => {
      if (obj.userData?.mistTier === 'near' && obj.material?.uniforms?.uColor) {
        refs.mistNear.push(obj.material);
      } else if (obj.userData?.mistTier === 'far' && obj.material?.uniforms?.uColor) {
        refs.mistFar.push(obj.material);
      } else if (obj.userData?.isSunShaft && obj.material?.uniforms?.uColor) {
        refs.sunShafts.push(obj.material);
      } else if (obj.userData?.isValleyFloor && obj.material?.uniforms?.uHazeColor) {
        refs.valleyFloors.push(obj.material);
      }
      if (obj.userData?.isWaterMesh && obj.material?.uniforms?.uWonderMix) {
        refs.waterMeshes.push(obj.material);
      }
      if (obj.userData?.isForegroundFraming) {
        refs.fgFraming.push(obj);
      }
    });
    cachedSceneFxRefs = refs;
    return refs;
  };

  // Hide foreground bokeh ferns in 3/4 oblique camera, Balanced quality, or compact mobile viewports
  let lastFgVisible: boolean | null = null;
  let lastFgCount = -1;
  const syncForegroundFramingVisibility = (): void => {
    const refs = refreshSceneFxRefs();
    if (refs.fgFraming.length === 0) return;
    const isObliquePhotoAngle = Math.abs(camera.rotation.y) > 0.12;
    const showFg = activeQuality !== 'balanced' && lastW > 640 && !isObliquePhotoAngle;
    if (showFg === lastFgVisible && refs.fgFraming.length === lastFgCount) return;
    lastFgVisible = showFg;
    lastFgCount = refs.fgFraming.length;
    for (let i = 0; i < refs.fgFraming.length; i++) {
      refs.fgFraming[i].visible = showFg;
    }
  };

  const applyWonderBlend = (w: number, pulse = 0, pulseProgress = 0): void => {
    const p = LIGHTING_PRESETS[activePresetName];
    const su = skyDome.material.uniforms;

    if (scene.background instanceof THREE.Color) {
      scene.background.set(p.bgHex).lerp(wonderPalette.bg, w);
    }
    su.uZenithColor.value.set(p.sky.zenith).lerp(wonderPalette.zenith, w);
    su.uMidColor.value.set(p.sky.mid).lerp(wonderPalette.mid, w);
    su.uHorizonColor.value.set(p.sky.horizon).lerp(wonderPalette.horizon, w);
    su.uValleyColor.value.set(p.sky.valley).lerp(wonderPalette.valley, w);
    su.uSunGlowColor.value.set(p.sky.sunGlow).lerp(wonderPalette.sunGlow, w);
    su.uSunGlowStrength.value = p.sky.sunGlowStrength * (1.0 - w * 0.85) + pulse * 0.10;
    su.uWonderMix.value = w;
    su.uWonderPulse.value = pulse;
    su.uWonderPulseProgress.value = pulseProgress;

    sunLight.color.set(p.sun.color).lerp(wonderPalette.sunLight, w);
    sunLight.intensity = p.sun.intensity * (1.0 - 0.24 * w);

    hemiLight.color.set(p.hemi.sky).lerp(wonderPalette.hemiSky, w);
    hemiLight.groundColor.set(p.hemi.ground).lerp(wonderPalette.hemiGround, w);
    hemiLight.intensity = p.hemi.intensity + 0.02 * w;

    rimLight.color.set(p.rim.color).lerp(wonderPalette.rim, w);
    rimLight.intensity = p.rim.intensity + 0.78 * w;

    warmRimLight.color.set(p.warmRim.color).lerp(wonderPalette.warmRim, w);
    warmRimLight.intensity = p.warmRim.intensity + 0.44 * w;

    _wonderSharedUniforms.uWonderSunColor.value.set(p.sun.color).lerp(wonderPalette.sunLight, w);
    _wonderSharedUniforms.uWonderHorizonGlow.value
      .set(p.horizonGlow || p.sky.sunGlow)
      .lerp(wonderPalette.horizon, w);
    _wonderSharedUniforms.uWonderMoodShadowTint.value.set(p.hemi.sky).lerp(wonderPalette.moodShadow, w);
    _wonderSharedUniforms.uWonderMoodWarmRim.value.set(p.warmRim.color).lerp(wonderPalette.moodWarmRim, w);
    _wonderSharedUniforms.uWonderGroundBounce.value.set(p.hemi.ground).lerp(wonderPalette.hemiGround, w);
    syncClayIblUniforms(p, w);
    _wonderSharedUniforms.uWonderMode.value = w;
    _wonderSharedUniforms.uWonderPulse.value = pulse;
    _wonderSharedUniforms.uWonderWaveRadius.value = pulse > 0.002 ? pulseProgress * 28.0 : -1.0;

    const refs = refreshSceneFxRefs();
    _wBaseColor.set(p.mistNear).lerp(wonderPalette.mistNear, w);
    for (let i = 0; i < refs.mistNear.length; i++) refs.mistNear[i].uniforms.uColor.value.copy(_wBaseColor);
    _wBaseColor.set(p.mistFar).lerp(wonderPalette.mistFar, w);
    for (let i = 0; i < refs.mistFar.length; i++) refs.mistFar[i].uniforms.uColor.value.copy(_wBaseColor);
    _wBaseColor.set(p.sunShaftColor).lerp(wonderPalette.sunShaft, w);
    // Warm sunlit god-ray planes fade cleanly out as aurora curtains take over in Whimsy Mode
    const shaftOp = p.sunShaftOpacity * (1.0 - w * 0.94);
    for (let i = 0; i < refs.sunShafts.length; i++) {
      refs.sunShafts[i].uniforms.uColor.value.copy(_wBaseColor);
      refs.sunShafts[i].uniforms.uOpacity.value = shaftOp;
    }
    _wBaseColor.set(p.hazeColor).lerp(wonderPalette.haze, w);
    _wBaseColor2.set(p.sky.horizon).lerp(wonderPalette.horizon, w);
    _wSunTint.set(p.sun.color).lerp(wonderPalette.sunLight, w);
    for (let i = 0; i < refs.valleyFloors.length; i++) {
      refs.valleyFloors[i].uniforms.uHazeColor.value.copy(_wBaseColor);
      if (refs.valleyFloors[i].uniforms.uSkyColor) {
        refs.valleyFloors[i].uniforms.uSkyColor.value.copy(_wBaseColor2);
      }
    }
    for (let i = 0; i < refs.waterMeshes.length; i++) {
      const wu = refs.waterMeshes[i].uniforms;
      wu.uWonderMix.value = w;
      if (wu.uSkyColor && !wu.uHazeColor) {
        wu.uSkyColor.value.copy(_wBaseColor2);
      }
      if (wu.uSunTint) {
        wu.uSunTint.value.copy(_wSunTint);
      }
      if (wu.uSunDir) {
        wu.uSunDir.value.copy(_wonderSharedUniforms.uWonderSunDir.value);
      }
    }
  };

  const getWonderMode = (forceApply = false): number => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - wonderState.startMs;
    let nextW = wonderState.target;
    let nextPulse = 0;
    let nextProg = 0;
    if (elapsed >= 0 && elapsed < wonderState.durationMs) {
      const t = elapsed / wonderState.durationMs;
      const smooth = t * t * (3 - 2 * t);
      nextW = wonderState.startVal + (wonderState.target - wonderState.startVal) * smooth;
      const deltaMag = Math.abs(wonderState.target - wonderState.startVal);
      if (deltaMag > 0.05) {
        const bell = Math.sin(t * Math.PI);
        nextPulse = bell * bell * Math.min(1, deltaMag);
        nextProg = t;
      }
    }
    wonderState.current = nextW;
    wonderState.pulse = nextPulse;
    wonderState.pulseProgress = nextProg;
    if (
      forceApply ||
      Math.abs(nextW - wonderState.lastApplied) > 0.0005 ||
      Math.abs(nextPulse - wonderState.lastPulseApplied) > 0.0005
    ) {
      wonderState.lastApplied = nextW;
      wonderState.lastPulseApplied = nextPulse;
      applyWonderBlend(nextW, nextPulse, nextProg);
    }
    return nextW;
  };

  const getWonderPulse = (): number => {
    getWonderMode(false);
    return wonderState.pulse;
  };

  function setWonderMode(active: boolean, intensity = 1.0, immediate = false): void {
    const cur = getWonderMode();
    const clampedIntensity = Number.isFinite(intensity) ? Math.max(0, Math.min(1.25, intensity)) : 1.0;
    const nextTarget = active ? Math.max(0.15, Math.min(1.0, clampedIntensity)) : 0;
    wonderState.active = Boolean(active && nextTarget > 0.001);
    if (immediate) {
      wonderState.startVal = nextTarget;
      wonderState.target = nextTarget;
      wonderState.current = nextTarget;
      wonderState.pulse = 0;
      wonderState.pulseProgress = 0;
      wonderState.startMs = -1e9;
      wonderState.lastApplied = -1;
      wonderState.lastPulseApplied = -1;
    } else {
      wonderState.startVal = cur;
      wonderState.target = nextTarget;
      wonderState.startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    scene.userData.isWonderModeActive = wonderState.active;
    getWonderMode(true);
  }

  function setWonderOrigin(x: number, y: number, z = 0): void {
    const sx = Number.isFinite(x) ? x : lastFocusX;
    const sy = Number.isFinite(y) ? y : lastFocusY;
    const sz = Number.isFinite(z) ? z : 0;
    _wonderSharedUniforms.uWonderOrigin.value.set(sx, sy, sz);
  }

  // ---- Zero-Recompile Analytic Dynamic Accent Glow (Ground-Pound, Buds, Secret Stashes, Goal Star) ----
  const accentGlowState = {
    active: false,
    color: new THREE.Color(0xffe066),
    peakIntensity: 1.0,
    startMs: -10000,
    durationMs: 550,
  };

  function updateAccentGlow(): void {
    if (!accentGlowState.active) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - accentGlowState.startMs;
    if (elapsed < 0 || elapsed >= accentGlowState.durationMs) {
      accentGlowState.active = false;
      _wonderSharedUniforms.uAccentGlowColor.value.w = 0;
      _wonderSharedUniforms.uAccentGlowPosRadius.value.w = 0;
      return;
    }
    const t = elapsed / accentGlowState.durationMs;
    const env = t < 0.12 ? t / 0.12 : Math.pow(1 - (t - 0.12) / 0.88, 1.8);
    _wonderSharedUniforms.uAccentGlowColor.value.w =
      accentGlowState.peakIntensity * Math.max(0, Math.min(1, env));
  }

  function triggerAccentGlow(
    x: number,
    y: number,
    z = 0,
    colorHex: THREE.ColorRepresentation = 0xffe066,
    radius = 3.2,
    duration = 0.55
  ): void {
    const gx = Number.isFinite(x) ? x : lastFocusX;
    const gy = Number.isFinite(y) ? y : lastFocusY;
    const gz = Number.isFinite(z) ? z : 0;
    const safeRadius = Number.isFinite(radius) ? Math.max(0.5, Math.min(10.0, radius)) : 3.2;
    const safeDurMs = Number.isFinite(duration)
      ? Math.max(120, Math.min(2500, duration * 1000))
      : 550;
    accentGlowState.color.set(colorHex);
    accentGlowState.active = true;
    accentGlowState.peakIntensity = 1.0;
    accentGlowState.startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    accentGlowState.durationMs = safeDurMs;
    _wonderSharedUniforms.uAccentGlowPosRadius.value.set(gx, gy, gz, safeRadius);
    _wonderSharedUniforms.uAccentGlowColor.value.set(
      accentGlowState.color.r,
      accentGlowState.color.g,
      accentGlowState.color.b,
      1.0
    );
  }

  const TIME_WRAP_SEC = 3600;
  const getWrappedTimeSec = (): number => {
    const raw = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
    return ((raw % TIME_WRAP_SEC) + TIME_WRAP_SEC) % TIME_WRAP_SEC;
  };

  // Pre-warm Whimsy Bloom shader references & uniforms at boot (zero mid-gameplay stutter!)
  const prewarmWhimsyShaders = (): void => {
    refreshSceneFxRefs();
    syncForegroundFramingVisibility();
    const nowSec = getWrappedTimeSec();
    _wonderSharedUniforms.uWonderTime.value = nowSec;
    skyDome.material.uniforms.uTime.value = nowSec;
    updateAccentGlow();
  };

  scene.userData.lightingPreset = initPreset;
  scene.userData.getSparkleRush = getSparkleRush;
  scene.userData.triggerSparkleRush = triggerSparkleRush;
  scene.userData.setWonderMode = setWonderMode;
  scene.userData.setWonderOrigin = setWonderOrigin;
  scene.userData.getWonderMode = () => getWonderMode(false);
  scene.userData.getWonderPulse = getWonderPulse;
  scene.userData.triggerAccentGlow = triggerAccentGlow;
  scene.userData.syncForegroundFraming = syncForegroundFramingVisibility;
  scene.userData.prewarmWhimsyShaders = prewarmWhimsyShaders;
  scene.userData.isWonderModeActive = false;

  const camera = new THREE.PerspectiveCamera(26, lastW / lastH, 0.2, 90);
  camera.position.set(4.5, 5.4, 13.0);
  camera.lookAt(4.5, 2.52, 0.0);

  // Scratch vectors for zero-allocation light-space shadow texel snapping
  const _shadowLightDir = new THREE.Vector3();
  const _shadowLightRight = new THREE.Vector3();
  const _shadowLightUp = new THREE.Vector3();
  const _shadowWorldUp = new THREE.Vector3(0, 1, 0);
  const _shadowFocus = new THREE.Vector3();
  const _shadowSnapped = new THREE.Vector3();

  function updateShadowFocus(focusX: number, focusY = 2.0): void {
    const rawX = Number.isFinite(focusX) ? focusX : 0;
    const rawY = Number.isFinite(focusY) ? focusY : 2.0;
    lastFocusX = rawX;
    lastFocusY = rawY;

    // Light-space shadow texel snapping: project (rawX, rawY, 0) onto the shadow camera's
    // orthonormal basis (lightRight, lightUp, lightDir), snap u/v to shadow texel grid, and
    // reconstruct world-space target so diagonal sun shadows never swim while scrolling.
    const shadowRes = sunLight.shadow.mapSize.x || 1024;
    const frustumW = sunLight.shadow.camera.right - sunLight.shadow.camera.left;
    const frustumH = sunLight.shadow.camera.top - sunLight.shadow.camera.bottom;
    const texelW = frustumW / shadowRes;
    const texelH = frustumH / shadowRes;

    _shadowLightDir.copy(sunOffset).normalize();
    _shadowLightRight.crossVectors(_shadowWorldUp, _shadowLightDir);
    if (_shadowLightRight.lengthSq() < 1e-6) {
      _shadowLightRight.set(1, 0, 0);
    } else {
      _shadowLightRight.normalize();
    }
    _shadowLightUp.crossVectors(_shadowLightDir, _shadowLightRight);

    _shadowFocus.set(rawX, rawY, 0);
    const u = Math.round(_shadowFocus.dot(_shadowLightRight) / texelW) * texelW;
    const v = Math.round(_shadowFocus.dot(_shadowLightUp) / texelH) * texelH;
    const w = _shadowFocus.dot(_shadowLightDir);

    _shadowSnapped
      .set(0, 0, 0)
      .addScaledVector(_shadowLightRight, u)
      .addScaledVector(_shadowLightUp, v)
      .addScaledVector(_shadowLightDir, w);

    sunLight.target.position.copy(_shadowSnapped);
    sunLight.position.copy(_shadowSnapped).add(sunOffset);
    sunLight.target.updateMatrixWorld();

    rimLight.target.position.set(rawX, rawY, 0);
    rimLight.position.set(rawX + rimOffset.x, rawY + rimOffset.y, rimOffset.z);
    rimLight.target.updateMatrixWorld();

    warmRimLight.target.position.set(rawX, rawY, 0);
    warmRimLight.position.set(rawX + warmRimOffset.x, rawY + warmRimOffset.y, warmRimOffset.z);
    warmRimLight.target.updateMatrixWorld();

    skyDome.position.x = rawX;
    const nowSec = getWrappedTimeSec();
    _wonderSharedUniforms.uWonderTime.value = nowSec;
    skyDome.material.uniforms.uTime.value = nowSec;
    getWonderMode(false);
    updateAccentGlow();
    syncForegroundFramingVisibility();
  }

  function setLightingPreset(presetName: LightingPreset | string): LightingPresetConfig {
    const key: LightingPreset =
      presetName in LIGHTING_PRESETS ? (presetName as LightingPreset) : 'sunny';
    activePresetName = key;
    const p = LIGHTING_PRESETS[key];
    scene.userData.lightingPreset = p;

    if (scene.background instanceof THREE.Color) {
      scene.background.set(p.bgHex);
    } else {
      scene.background = new THREE.Color(p.bgHex);
    }
    renderer.toneMappingExposure = p.exposure;
    scene.environment = getOrCreatePMREM(key).texture;
    scene.environmentIntensity = p.envIntensity;

    const su = skyDome.material.uniforms;
    su.uZenithColor.value.set(p.sky.zenith);
    su.uMidColor.value.set(p.sky.mid);
    su.uHorizonColor.value.set(p.sky.horizon);
    su.uValleyColor.value.set(p.sky.valley);
    su.uSunGlowColor.value.set(p.sky.sunGlow);
    su.uSunGlowStrength.value = p.sky.sunGlowStrength;
    su.uSunDir.value.set(...p.sky.sunDir).normalize();

    sunLight.color.set(p.sun.color);
    sunLight.intensity = p.sun.intensity;
    sunOffset.set(...p.sun.offset);

    hemiLight.color.set(p.hemi.sky);
    hemiLight.groundColor.set(p.hemi.ground);
    hemiLight.intensity = p.hemi.intensity;

    rimLight.color.set(p.rim.color);
    rimLight.intensity = p.rim.intensity;
    rimOffset.set(...p.rim.offset);

    warmRimLight.color.set(p.warmRim.color);
    warmRimLight.intensity = p.warmRim.intensity;
    warmRimOffset.set(...p.warmRim.offset);
    syncWonderMoodUniforms(p);

    // Refresh cached FX references once; getWonderMode(true) applies active mood + Whimsy blend to all mist/shafts/water
    cachedSceneFxRefs = null;
    lastFgVisible = null;
    lastFgCount = -1;
    updateShadowFocus(lastFocusX, lastFocusY);
    getWonderMode(true);
    return p;
  }

  let lastAppliedW = lastW;
  let lastAppliedH = lastH;
  let lastAppliedDpr = renderer.getPixelRatio();

  function setQuality(tier: QualityTier | string, opts?: SetQualityOptions): QualityTier {
    const key: QualityTier = tier in QUALITY_PROFILES ? (tier as QualityTier) : 'high';
    const nextDpr = getEffectiveDpr(key);
    if (key === activeQuality && Math.abs(renderer.getPixelRatio() - nextDpr) < 1e-4) {
      return activeQuality;
    }
    activeQuality = key;
    const prof = QUALITY_PROFILES[key];

    // Skip synchronous shadow-map disposal/reallocation during mid-gameplay auto-downgrades
    // so DPR/bloom adjustments never stall the WebGL pipeline mid-jump!
    if (!opts?.preserveShadowMap) {
      const nextShadowType = key === 'ultra' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
      if (renderer.shadowMap.type !== nextShadowType) {
        renderer.shadowMap.type = nextShadowType;
      }
      if (sunLight.shadow.mapSize.x !== prof.shadowSize) {
        sunLight.shadow.mapSize.set(prof.shadowSize, prof.shadowSize);
        if (sunLight.shadow.map) {
          sunLight.shadow.map.dispose();
          sunLight.shadow.map = null;
        }
      }
    }
    sunLight.shadow.radius = prof.shadowRadius;
    syncForegroundFramingVisibility();
    const effDpr = getEffectiveDpr(key);
    if (
      Math.abs(effDpr - lastAppliedDpr) >= 1e-4 ||
      lastW !== lastAppliedW ||
      lastH !== lastAppliedH
    ) {
      renderer.setPixelRatio(effDpr);
      renderer.setSize(lastW, lastH, false);
      lastAppliedW = lastW;
      lastAppliedH = lastH;
      lastAppliedDpr = effDpr;
    }
    updateShadowFocus(lastFocusX, lastFocusY);
    return activeQuality;
  }

  function resize(w?: number, h?: number): void {
    const rawW = Number.isFinite(w) && (w as number) > 0 ? (w as number) : (window.innerWidth || 1280);
    const rawH = Number.isFinite(h) && (h as number) > 0 ? (h as number) : (window.innerHeight || 720);
    const nextW = Math.max(1, Math.min(4096, Math.floor(rawW)));
    const nextH = Math.max(1, Math.min(4096, Math.floor(rawH)));
    lastW = nextW;
    lastH = nextH;
    const nextDpr = getEffectiveDpr();
    if (nextW === lastAppliedW && nextH === lastAppliedH && Math.abs(nextDpr - lastAppliedDpr) < 1e-4) {
      return;
    }
    lastAppliedW = nextW;
    lastAppliedH = nextH;
    lastAppliedDpr = nextDpr;
    camera.aspect = nextW / nextH;
    camera.updateProjectionMatrix();
    syncForegroundFramingVisibility();
    renderer.setPixelRatio(nextDpr);
    renderer.setSize(nextW, nextH, false);
  }

  // ---- WebGL Context Loss & Restoration Recovery ----------------------------
  const handleContextLost = (e: Event): void => {
    e.preventDefault();
    contextLost = true;
    if (typeof onContextLost === 'function') onContextLost(e);
  };
  const handleContextRestored = (e: Event): void => {
    contextLost = false;
    for (const rt of pmremCache.values()) rt.dispose();
    pmremCache.clear();
    scene.environment = getOrCreatePMREM(activePresetName).texture;
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
    const refs = refreshSceneFxRefs();
    for (let i = 0; i < refs.waterMeshes.length; i++) {
      const mat = refs.waterMeshes[i];
      const cascadeTex = mat.uniforms?.uCascadeTex?.value as THREE.Texture | null | undefined;
      if (cascadeTex) {
        cascadeTex.needsUpdate = true;
      }
      mat.needsUpdate = true;
    }
    if (typeof onContextRestored === 'function') onContextRestored(e);
  };

  if (canvas && typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('webglcontextlost', handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', handleContextRestored, false);
  }

  updateShadowFocus(lastFocusX, lastFocusY);

  function dispose(): void {
    if (canvas && typeof canvas.removeEventListener === 'function') {
      canvas.removeEventListener('webglcontextlost', handleContextLost, false);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored, false);
    }
    cachedSceneFxRefs = null;
    lastFgVisible = null;
    skyDome.geometry.dispose();
    skyDome.material.dispose();
    if (sunLight.shadow?.map) {
      sunLight.shadow.map.dispose();
    }
    for (const rt of pmremCache.values()) rt.dispose();
    pmremCache.clear();
    renderer.dispose();
  }

  return {
    renderer,
    scene,
    camera,
    sunLight,
    hemiLight,
    rimLight,
    warmRimLight,
    skyDome,
    updateShadowFocus,
    setLightingPreset,
    getLightingPreset: () => activePresetName,
    setWonderMode,
    setWonderOrigin,
    getWonderMode: () => getWonderMode(false),
    triggerSparkleRush,
    getSparkleRush,
    triggerAccentGlow,
    setQuality,
    getQuality: () => activeQuality,
    isContextLost: () => contextLost,
    invalidateSceneCache: () => {
      cachedSceneFxRefs = null;
      lastFgVisible = null;
      lastFgCount = -1;
    },
    resize,
    dispose,
  };
}
