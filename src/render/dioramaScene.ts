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

const _wonderSharedUniforms = {
  uWonderSunDir: { value: new THREE.Vector3(-11, 13, 8.5).normalize() },
  uWonderMoodShadowTint: { value: new THREE.Color('#58B8F2') },
  uWonderMoodWarmRim: { value: new THREE.Color('#FFF3C4') },
  uWonderTime: { value: 0 },
};

/**
 * Shared Super Mario Bros. Wonder stylized shading patch (`onBeforeCompile`):
 * - Soft wrap-diffuse (`0.28–0.38`) + luminous pastel sky/turquoise shadow bounce
 * - Crisp sunlit warm-gold / shadow-side pastel-sky Fresnel rim highlights
 * - Subtle upward warm-turf / terracotta floor bounce on undersides
 * - Optional gently drifting sunlit dappled-canopy meadow light pools (`dappledLight`)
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
  const wonderKey = `wonder-style-v2-${wrap.toFixed(2)}-${shadowTintStrength.toFixed(2)}-${rimStrength.toFixed(2)}-${rimPower.toFixed(1)}-${dappledLight.toFixed(2)}`;

  const shadowTintCol = new THREE.Color(shadowTint);
  const warmRimCol = new THREE.Color(rimColor);
  const coolRimCol = new THREE.Color(coolRimColor);
  const bounceCol = new THREE.Color(bottomBounceColor);

  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(mat, shader, renderer);
    }

    shader.uniforms.uWonderSunDir = _wonderSharedUniforms.uWonderSunDir;
    shader.uniforms.uWonderMoodShadowTint = _wonderSharedUniforms.uWonderMoodShadowTint;
    shader.uniforms.uWonderMoodWarmRim = _wonderSharedUniforms.uWonderMoodWarmRim;
    shader.uniforms.uWonderTime = _wonderSharedUniforms.uWonderTime;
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
            'uniform vec3 uWonderMoodShadowTint;',
            'uniform vec3 uWonderMoodWarmRim;',
            'uniform float uWonderTime;',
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
            '  vec3 wN = normalize( normal );',
            '  vec3 wV = normalize( vViewPosition );',
            '  vec3 wL = normalize( vWonderSunDirView );',
            '  vec3 wUp = normalize( vWonderUpView );',
            '  float wNdotL = dot( wN, wL );',
            '  float wWrap = clamp( ( wNdotL + uWonderWrap ) / ( 1.0 + uWonderWrap ), 0.0, 1.0 );',
            '  float wTerminator = max( 0.0, wWrap - max( wNdotL, 0.0 ) );',
            '  float wShade = smoothstep( 0.25, -0.65, wNdotL );',
            '  vec3 wShadowCol = mix( uWonderShadowTint, uWonderMoodShadowTint, 0.45 );',
            '  outgoingLight += diffuseColor.rgb * wShadowCol * ( wTerminator * 0.42 + wShade * uWonderShadowStrength );',
            '  float wFresnel = pow( clamp( 1.0 - max( dot( wN, wV ), 0.0 ), 0.0, 1.0 ), uWonderRimPower );',
            '  float wSunMask = smoothstep( -0.35, 0.55, wNdotL );',
            '  vec3 wWarmCol = mix( uWonderWarmRim, uWonderMoodWarmRim, 0.40 );',
            '  vec3 wRimCol = mix( uWonderCoolRim, wWarmCol, wSunMask );',
            '  float wUpBias = smoothstep( -0.45, 0.35, dot( wN, wUp ) );',
            '  outgoingLight += wRimCol * wFresnel * uWonderRimStrength * ( 0.42 + 0.58 * wUpBias );',
            '  float wDownMask = smoothstep( 0.15, -0.85, dot( wN, wUp ) );',
            '  outgoingLight += diffuseColor.rgb * uWonderBounceColor * wDownMask * uWonderBounceStrength;',
            '  if ( uWonderDappleStrength > 0.001 ) {',
            '    float wTopMask = smoothstep( 0.42, 0.88, dot( wN, wUp ) );',
            '    vec2 wDp = vWonderWorldPos.xz * 0.54 + vec2( uWonderTime * 0.11, -uWonderTime * 0.07 );',
            '    float wD1 = sin( wDp.x * 1.45 + sin( wDp.y * 1.25 + uWonderTime * 0.22 ) * 1.15 );',
            '    float wD2 = cos( wDp.x * 0.85 - wDp.y * 1.65 + uWonderTime * 0.18 );',
            '    float wDapple = smoothstep( 0.26, 0.86, ( wD1 * 0.55 + wD2 * 0.45 ) * 0.5 + 0.5 );',
            '    outgoingLight += diffuseColor.rgb * vec3( 1.12, 1.04, 0.74 ) * ( wDapple * wTopMask * uWonderDappleStrength );',
            '  }',
            '}',
            '#include <opaque_fragment>',
          ].join('\n')
        );
    }
  };

  mat.customProgramCacheKey = () => {
    const base = typeof prevCacheKey === 'function' ? prevCacheKey.call(mat) : '';
    return base ? `${base}|${wonderKey}` : wonderKey;
  };
  anyMat.userData = anyMat.userData || {};
  anyMat.userData.__wonderShadingApplied = true;
  mat.needsUpdate = true;
  return mat;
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
  getWonderMode: () => number;
  triggerSparkleRush: (intensity?: number) => void;
  getSparkleRush: () => number;
  setQuality: (tier: QualityTier | string) => QualityTier;
  getQuality: () => QualityTier;
  isContextLost: () => boolean;
  resize: (w?: number, h?: number) => void;
  dispose: () => void;
}

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  ultra: { shadowSize: 2048, shadowRadius: 2.4, dprCap: 1.5, hiResDprCap: 1.5, shotDprCap: 2.0 },
  high: { shadowSize: 1536, shadowRadius: 2.5, dprCap: 1.25, hiResDprCap: 1.0, shotDprCap: 1.5 },
  balanced: { shadowSize: 1024, shadowRadius: 2.6, dprCap: 1.0, hiResDprCap: 1.0, shotDprCap: 1.0 },
};

export const LIGHTING_PRESETS: Record<LightingPreset, LightingPresetConfig> = {
  sunny: {
    id: 'sunny',
    label: 'Sunny Alpine',
    bgHex: '#2E9BF5',
    exposure: 1.04,
    envIntensity: 0.52,
    sky: {
      zenith: '#095CD4',
      mid: '#1A86EE',
      horizon: '#7AC8FF',
      valley: '#B4E4FF',
      sunGlow: '#FFF8E6',
      sunGlowStrength: 0.032,
      sunDir: [-0.52, 0.14, -0.84],
    },
    pmrem: {
      topSky: '#258FF2',
      horizonSky: '#8ED4FF',
      rightFill: '#9FD8FF',
      groundBounce: '#B86636',
      groundDeep: '#94512A',
      keyColor: '#FFF4DC',
      keyIntensity: 12.0,
      rimColor: '#E4F3FF',
      rimIntensity: 6.4,
    },
    sun: { color: '#FFF1CC', intensity: 3.25, offset: [-11, 13, 8.5] },
    hemi: { sky: '#9DD4FF', ground: '#C47746', intensity: 0.50 },
    rim: { color: '#D4ECFF', intensity: 0.36, offset: [6, 7, -8] },
    warmRim: { color: '#FFE7B0', intensity: 0.65, offset: [-7, 9, -9] },
    hazeColor: '#9ED8FF',
    mistNear: '#C2EBFF',
    mistFar: '#B2E2FF',
    sunShaftColor: '#FFF4CE',
    sunShaftOpacity: 0.105,
    grade: { shadowTint: [0.96, 0.99, 1.065], highlightTint: [1.045, 1.015, 0.955], saturation: 1.09 },
  },
  golden_hour: {
    id: 'golden_hour',
    label: 'Golden Hour',
    bgHex: '#467ED4',
    exposure: 1.06,
    envIntensity: 0.54,
    sky: {
      zenith: '#184CAD',
      mid: '#4B86DC',
      horizon: '#FFB673',
      valley: '#FFE0AE',
      sunGlow: '#FFD996',
      sunGlowStrength: 0.11,
      sunDir: [-0.66, 0.08, -0.74],
    },
    pmrem: {
      topSky: '#2E6CD4',
      horizonSky: '#FFB77A',
      rightFill: '#8DB8F0',
      groundBounce: '#C46830',
      groundDeep: '#8E4420',
      keyColor: '#FFD692',
      keyIntensity: 13.5,
      rimColor: '#FFCE84',
      rimIntensity: 7.4,
    },
    sun: { color: '#FFD08A', intensity: 3.55, offset: [-14, 9.5, 8.5] },
    hemi: { sky: '#8CB6F0', ground: '#B86332', intensity: 0.46 },
    rim: { color: '#B8D4FF', intensity: 0.32, offset: [6, 7, -8] },
    warmRim: { color: '#FFC46B', intensity: 0.96, offset: [-8, 8.5, -8.5] },
    hazeColor: '#FFD4A6',
    mistNear: '#FFE1B8',
    mistFar: '#FFC794',
    sunShaftColor: '#FFD88E',
    sunShaftOpacity: 0.13,
    grade: { shadowTint: [0.94, 0.96, 1.06], highlightTint: [1.07, 1.01, 0.91], saturation: 1.08 },
  },
  alpenglow_sunset: {
    id: 'alpenglow_sunset',
    label: 'Alpenglow',
    bgHex: '#5C4A98',
    exposure: 1.06,
    envIntensity: 0.50,
    sky: {
      zenith: '#1D286B',
      mid: '#674FA4',
      horizon: '#F2867C',
      valley: '#FFC29C',
      sunGlow: '#FFB092',
      sunGlowStrength: 0.12,
      sunDir: [-0.62, 0.06, -0.78],
    },
    pmrem: {
      topSky: '#323A8A',
      horizonSky: '#F08882',
      rightFill: '#9B8AE0',
      groundBounce: '#A85240',
      groundDeep: '#6B302C',
      keyColor: '#FFBA90',
      keyIntensity: 12.5,
      rimColor: '#FF92A8',
      rimIntensity: 7.0,
    },
    sun: { color: '#FFB68A', intensity: 3.10, offset: [-13.5, 9.0, 8.2] },
    hemi: { sky: '#8488D8', ground: '#9E4C40', intensity: 0.48 },
    rim: { color: '#C0B6FF', intensity: 0.36, offset: [6, 7, -8] },
    warmRim: { color: '#FF8A9A', intensity: 0.88, offset: [-7.5, 8.5, -8.5] },
    hazeColor: '#F5AEAD',
    mistNear: '#FFC4B4',
    mistFar: '#F09EA6',
    sunShaftColor: '#FFB89A',
    sunShaftOpacity: 0.11,
    grade: { shadowTint: [0.94, 0.94, 1.08], highlightTint: [1.06, 0.98, 0.95], saturation: 1.09 },
  },
  misty_dawn: {
    id: 'misty_dawn',
    label: 'Misty Dawn',
    bgHex: '#6EB2EE',
    exposure: 1.05,
    envIntensity: 0.56,
    sky: {
      zenith: '#3274D2',
      mid: '#70B4F0',
      horizon: '#C6EAFF',
      valley: '#E4F6FF',
      sunGlow: '#FFF4E2',
      sunGlowStrength: 0.06,
      sunDir: [-0.46, 0.18, -0.87],
    },
    pmrem: {
      topSky: '#5298E8',
      horizonSky: '#C4E8FF',
      rightFill: '#D4EEFF',
      groundBounce: '#B08266',
      groundDeep: '#84604B',
      keyColor: '#FFF4E2',
      keyIntensity: 10.5,
      rimColor: '#DDF2FF',
      rimIntensity: 6.2,
    },
    sun: { color: '#FFF0DA', intensity: 2.85, offset: [-10, 12.5, 9.0] },
    hemi: { sky: '#B6DCFF', ground: '#A87D62', intensity: 0.58 },
    rim: { color: '#D8F0FF', intensity: 0.42, offset: [6, 7, -8] },
    warmRim: { color: '#FFEED4', intensity: 0.58, offset: [-7, 9, -9] },
    hazeColor: '#C8EAFF',
    mistNear: '#DEF4FF',
    mistFar: '#CBEBFF',
    sunShaftColor: '#FFF8E8',
    sunShaftOpacity: 0.09,
    grade: { shadowTint: [0.96, 0.99, 1.05], highlightTint: [1.02, 1.01, 0.98], saturation: 1.02 },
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
  pmremGenerator.compileEquirectangularShader();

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
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 worldPos = vec4(position + cameraPosition, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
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
      uniform float uTime;
      varying vec3 vDir;

      float skyHash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float skyStarLayer(vec2 uv, float scale, float t) {
        vec2 gv = fract(uv * scale) - 0.5;
        vec2 id = floor(uv * scale);
        float rnd = skyHash21(id);
        if (rnd < 0.80) return 0.0;
        vec2 offs = vec2(skyHash21(id + 17.3) - 0.5, skyHash21(id + 31.7) - 0.5) * 0.56;
        vec2 d = gv - offs;
        // Crisp 4-point storybook star diamond
        float core = smoothstep(0.11, 0.0, length(d));
        float diamond = smoothstep(0.16, 0.0, abs(d.x) * 1.45 + abs(d.y) * 1.45);
        float twinkle = 0.52 + 0.48 * sin(t * (2.6 + rnd * 4.2) + rnd * 37.0);
        return max(core, diamond * 0.72) * twinkle * smoothstep(0.80, 0.98, rnd);
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;

        float tLow = smoothstep(-0.38, -0.25, h);
        float tMid = smoothstep(-0.25, -0.14, h);
        float tTop = smoothstep(-0.14, -0.02, h);

        vec3 col = mix(uValleyColor, uHorizonColor, tLow);
        col = mix(col, uMidColor, tMid);
        col = mix(col, uZenithColor, tTop);

        // Soft painterly sunlit horizon cloud-bank mist band in daylight
        float bankWave = sin(d.x * 11.0 + uTime * 0.05) * 0.018 + cos(d.x * 23.0 - uTime * 0.03) * 0.010;
        float bankBand = (1.0 - smoothstep(-0.17 + bankWave, -0.02 + bankWave, h))
                       * smoothstep(-0.32, -0.19, h);
        vec3 cloudBankCol = mix(uHorizonColor, vec3(0.92, 0.97, 1.0), 0.52);
        col = mix(col, cloudBankCol, bankBand * 0.34 * (1.0 - uWonderMix * 0.72));

        float sunDot = max(dot(d, uSunDir), 0.0);
        float sunHalo = pow(sunDot, 5.0) * uSunGlowStrength;
        col += uSunGlowColor * sunHalo;

        // Wonder Mode: Sweeping translucent iridescent aurora ribbon + twinkling storybook stars!
        if (uWonderMix > 0.002) {
          float az = atan(d.x, -d.z);
          float el = asin(clamp(d.y, -1.0, 1.0));
          vec2 skyUv = vec2(az * 1.35, el * 2.2);

          // 1. Sweeping pastel cyan-magenta-gold aurora ribbon across the upper sky
          float waveA = -0.01 + 0.055 * sin(az * 3.2 + uTime * 0.45) + 0.028 * cos(az * 5.8 - uTime * 0.32);
          float distA = abs(h - waveA);
          float ribbonA = exp(-distA * 18.0) * (0.68 + 0.32 * sin(az * 16.0 + uTime * 1.35 + h * 12.0));
          float waveB = 0.065 + 0.045 * cos(az * 2.6 - uTime * 0.38);
          float distB = abs(h - waveB);
          float ribbonB = exp(-distB * 22.0) * (0.64 + 0.36 * cos(az * 21.0 - uTime * 1.15));

          vec3 auroraColA = mix(vec3(0.32, 0.96, 1.0), vec3(1.0, 0.46, 0.88), 0.5 + 0.5 * sin(az * 2.4 + uTime * 0.5));
          vec3 auroraColB = mix(vec3(1.0, 0.90, 0.42), vec3(0.42, 1.0, 0.78), 0.5 + 0.5 * cos(az * 3.1 - uTime * 0.4));
          float upperMask = smoothstep(-0.14, 0.02, h);
          col += (auroraColA * ribbonA * 0.42 + auroraColB * ribbonB * 0.30) * upperMask * uWonderMix;

          // 2. Twinkling crisp storybook stars across twilight dome
          float starMask = smoothstep(-0.10, 0.12, h);
          float stars = skyStarLayer(skyUv, 11.0, uTime) * 1.15 + skyStarLayer(skyUv + 0.37, 21.0, uTime * 1.2) * 0.75;
          vec3 starTint = mix(vec3(0.86, 0.96, 1.0), vec3(1.0, 0.95, 0.74), 0.5 + 0.5 * sin(az * 9.0));
          col += starTint * stars * starMask * uWonderMix;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = 'DioramaSkyDome';
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -100;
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

  const getEffectiveDpr = (): number => {
    const prof = QUALITY_PROFILES[activeQuality];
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
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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
  sunLight.shadow.camera.left = -8.5;
  sunLight.shadow.camera.right = 8.5;
  sunLight.shadow.camera.top = 6.0;
  sunLight.shadow.camera.bottom = -5.5;
  sunLight.shadow.camera.near = 2.0;
  sunLight.shadow.camera.far = 34.0;
  sunLight.shadow.bias = -0.00032;
  sunLight.shadow.normalBias = 0.02;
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

  const syncWonderMoodUniforms = (p: LightingPresetConfig): void => {
    _wonderSharedUniforms.uWonderSunDir.value.set(...p.sun.offset).normalize();
    _wonderSharedUniforms.uWonderMoodShadowTint.value.set(p.hemi.sky);
    _wonderSharedUniforms.uWonderMoodWarmRim.value.set(p.warmRim.color);
  };
  syncWonderMoodUniforms(initPreset);

  // ---- Wonder Mode Smooth Visual Transformation (~0.8s spring transition) ----
  const wonderState = {
    active: false,
    target: 0,
    startVal: 0,
    current: 0,
    lastApplied: -1,
    startMs: -10000,
    durationMs: 800,
  };
  const wonderPalette = {
    bg: new THREE.Color('#422082'),
    zenith: new THREE.Color('#1B1666'),
    mid: new THREE.Color('#7A2EA8'),
    horizon: new THREE.Color('#FF78BE'),
    valley: new THREE.Color('#FFD68A'),
    sunGlow: new THREE.Color('#FFE878'),
    sunLight: new THREE.Color('#FFE69A'),
    hemiSky: new THREE.Color('#86EAFF'),
    hemiGround: new THREE.Color('#C868B8'),
    rim: new THREE.Color('#58F4FF'),
    warmRim: new THREE.Color('#FFD854'),
    haze: new THREE.Color('#C894FF'),
    mistNear: new THREE.Color('#E8B8FF'),
    mistFar: new THREE.Color('#CE9CFF'),
    sunShaft: new THREE.Color('#FFE682'),
    moodShadow: new THREE.Color('#70DCFF'),
    moodWarmRim: new THREE.Color('#FFE066'),
  };
  const _wBaseColor = new THREE.Color();
  const _wBaseColor2 = new THREE.Color();
  let cachedSceneFxRefs: {
    mistNear: THREE.ShaderMaterial[];
    mistFar: THREE.ShaderMaterial[];
    sunShafts: THREE.ShaderMaterial[];
    valleyFloors: THREE.ShaderMaterial[];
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
      if (obj.userData?.isForegroundFraming) {
        refs.fgFraming.push(obj);
      }
    });
    cachedSceneFxRefs = refs;
    return refs;
  };

  // Hide foreground bokeh ferns in 3/4 oblique Photo Mode, Balanced quality, or compact mobile viewports
  const syncForegroundFramingVisibility = (): void => {
    const refs = refreshSceneFxRefs();
    if (refs.fgFraming.length === 0) return;
    const isObliquePhotoAngle = Math.abs(camera.rotation.y) > 0.12;
    const showFg = activeQuality !== 'balanced' && lastW > 640 && !isObliquePhotoAngle;
    for (let i = 0; i < refs.fgFraming.length; i++) {
      refs.fgFraming[i].visible = showFg;
    }
  };

  const applyWonderBlend = (w: number): void => {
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
    su.uSunGlowStrength.value = p.sky.sunGlowStrength + (0.24 - p.sky.sunGlowStrength) * w;
    su.uWonderMix.value = w;

    sunLight.color.set(p.sun.color).lerp(wonderPalette.sunLight, w);
    sunLight.intensity = p.sun.intensity + 0.35 * w;

    hemiLight.color.set(p.hemi.sky).lerp(wonderPalette.hemiSky, w);
    hemiLight.groundColor.set(p.hemi.ground).lerp(wonderPalette.hemiGround, w);
    hemiLight.intensity = p.hemi.intensity + 0.16 * w;

    rimLight.color.set(p.rim.color).lerp(wonderPalette.rim, w);
    rimLight.intensity = p.rim.intensity + 0.85 * w;

    warmRimLight.color.set(p.warmRim.color).lerp(wonderPalette.warmRim, w);
    warmRimLight.intensity = p.warmRim.intensity + 0.75 * w;

    _wonderSharedUniforms.uWonderMoodShadowTint.value.set(p.hemi.sky).lerp(wonderPalette.moodShadow, w);
    _wonderSharedUniforms.uWonderMoodWarmRim.value.set(p.warmRim.color).lerp(wonderPalette.moodWarmRim, w);

    const refs = refreshSceneFxRefs();
    _wBaseColor.set(p.mistNear).lerp(wonderPalette.mistNear, w);
    for (let i = 0; i < refs.mistNear.length; i++) refs.mistNear[i].uniforms.uColor.value.copy(_wBaseColor);
    _wBaseColor.set(p.mistFar).lerp(wonderPalette.mistFar, w);
    for (let i = 0; i < refs.mistFar.length; i++) refs.mistFar[i].uniforms.uColor.value.copy(_wBaseColor);
    _wBaseColor.set(p.sunShaftColor).lerp(wonderPalette.sunShaft, w);
    const shaftOp = p.sunShaftOpacity + 0.075 * w;
    for (let i = 0; i < refs.sunShafts.length; i++) {
      refs.sunShafts[i].uniforms.uColor.value.copy(_wBaseColor);
      refs.sunShafts[i].uniforms.uOpacity.value = shaftOp;
    }
    _wBaseColor.set(p.hazeColor).lerp(wonderPalette.haze, w);
    _wBaseColor2.set(p.sky.horizon).lerp(wonderPalette.horizon, w);
    for (let i = 0; i < refs.valleyFloors.length; i++) {
      refs.valleyFloors[i].uniforms.uHazeColor.value.copy(_wBaseColor);
      if (refs.valleyFloors[i].uniforms.uSkyColor) {
        refs.valleyFloors[i].uniforms.uSkyColor.value.copy(_wBaseColor2);
      }
    }
  };

  const getWonderMode = (forceApply = false): number => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const elapsed = now - wonderState.startMs;
    let nextW = wonderState.target;
    if (elapsed >= 0 && elapsed < wonderState.durationMs) {
      const t = elapsed / wonderState.durationMs;
      const smooth = t * t * (3 - 2 * t);
      nextW = wonderState.startVal + (wonderState.target - wonderState.startVal) * smooth;
    }
    wonderState.current = nextW;
    if (forceApply || Math.abs(nextW - wonderState.lastApplied) > 0.0005) {
      wonderState.lastApplied = nextW;
      applyWonderBlend(nextW);
    }
    return nextW;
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
      wonderState.startMs = -1e9;
      wonderState.lastApplied = -1;
    } else {
      wonderState.startVal = cur;
      wonderState.target = nextTarget;
      wonderState.startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    scene.userData.isWonderModeActive = wonderState.active;
    getWonderMode(true);
  }

  // Pre-warm Whimsy Bloom shader references & uniforms at boot (zero mid-gameplay stutter!)
  const prewarmWhimsyShaders = (): void => {
    refreshSceneFxRefs();
    syncForegroundFramingVisibility();
    const nowSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
    _wonderSharedUniforms.uWonderTime.value = nowSec;
    skyDome.material.uniforms.uTime.value = nowSec;
  };

  scene.userData.lightingPreset = initPreset;
  scene.userData.getSparkleRush = getSparkleRush;
  scene.userData.triggerSparkleRush = triggerSparkleRush;
  scene.userData.setWonderMode = setWonderMode;
  scene.userData.getWonderMode = () => getWonderMode(false);
  scene.userData.syncForegroundFraming = syncForegroundFramingVisibility;
  scene.userData.prewarmWhimsyShaders = prewarmWhimsyShaders;
  scene.userData.isWonderModeActive = false;

  const camera = new THREE.PerspectiveCamera(26, lastW / lastH, 0.2, 90);
  camera.position.set(4.5, 5.4, 13.0);
  camera.lookAt(4.5, 2.52, 0.0);

  function updateShadowFocus(focusX: number, focusY = 2.0): void {
    const rawX = Number.isFinite(focusX) ? focusX : 0;
    const rawY = Number.isFinite(focusY) ? focusY : 2.0;
    lastFocusX = rawX;
    lastFocusY = rawY;

    // Texel-snap shadow camera center to eliminate scrolling shimmer on fine foliage & grass drips
    const shadowRes = sunLight.shadow.mapSize.x || 1536;
    const frustumW = sunLight.shadow.camera.right - sunLight.shadow.camera.left;
    const frustumH = sunLight.shadow.camera.top - sunLight.shadow.camera.bottom;
    const texelX = frustumW / shadowRes;
    const texelY = frustumH / shadowRes;
    const snapX = Math.round(rawX / texelX) * texelX;
    const snapY = Math.round(rawY / texelY) * texelY;

    sunLight.target.position.set(snapX, snapY, 0);
    sunLight.position.set(snapX + sunOffset.x, snapY + sunOffset.y, sunOffset.z);
    sunLight.target.updateMatrixWorld();

    rimLight.target.position.set(rawX, rawY, 0);
    rimLight.position.set(rawX + rimOffset.x, rawY + rimOffset.y, rimOffset.z);
    rimLight.target.updateMatrixWorld();

    warmRimLight.target.position.set(rawX, rawY, 0);
    warmRimLight.position.set(rawX + warmRimOffset.x, rawY + warmRimOffset.y, warmRimOffset.z);
    warmRimLight.target.updateMatrixWorld();

    skyDome.position.x = rawX;
    const nowSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
    _wonderSharedUniforms.uWonderTime.value = nowSec;
    skyDome.material.uniforms.uTime.value = nowSec;
    getWonderMode(false);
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

    // Notify any attached valley mist / sun-shaft / valley-floor materials in scene
    scene.traverse((obj: any) => {
      if (obj.userData?.mistTier === 'near' && obj.material?.uniforms?.uColor) {
        obj.material.uniforms.uColor.value.set(p.mistNear);
      } else if (obj.userData?.mistTier === 'far' && obj.material?.uniforms?.uColor) {
        obj.material.uniforms.uColor.value.set(p.mistFar);
      } else if (obj.userData?.isSunShaft && obj.material?.uniforms?.uColor) {
        obj.material.uniforms.uColor.value.set(p.sunShaftColor);
        obj.material.uniforms.uOpacity.value = p.sunShaftOpacity;
      } else if (obj.userData?.isValleyFloor && obj.material?.uniforms?.uHazeColor) {
        obj.material.uniforms.uHazeColor.value.set(p.hazeColor);
        if (obj.material.uniforms.uSkyColor) {
          obj.material.uniforms.uSkyColor.value.set(p.sky.horizon);
        }
      }
    });

    cachedSceneFxRefs = null;
    updateShadowFocus(lastFocusX, lastFocusY);
    getWonderMode(true);
    return p;
  }

  function setQuality(tier: QualityTier | string): QualityTier {
    const key: QualityTier = tier in QUALITY_PROFILES ? (tier as QualityTier) : 'high';
    if (key === activeQuality && renderer.getPixelRatio() === getEffectiveDpr()) {
      return activeQuality;
    }
    activeQuality = key;
    const prof = QUALITY_PROFILES[key];

    if (sunLight.shadow.mapSize.x !== prof.shadowSize) {
      sunLight.shadow.mapSize.set(prof.shadowSize, prof.shadowSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
    sunLight.shadow.radius = prof.shadowRadius;
    syncForegroundFramingVisibility();
    renderer.setPixelRatio(getEffectiveDpr());
    renderer.setSize(lastW, lastH, false);
    updateShadowFocus(lastFocusX, lastFocusY);
    return activeQuality;
  }

  function resize(w?: number, h?: number): void {
    lastW = Math.max(1, Math.floor(w || window.innerWidth || 1280));
    lastH = Math.max(1, Math.floor(h || window.innerHeight || 720));
    camera.aspect = lastW / lastH;
    camera.updateProjectionMatrix();
    syncForegroundFramingVisibility();
    renderer.setPixelRatio(getEffectiveDpr());
    renderer.setSize(lastW, lastH, false);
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
    getWonderMode: () => getWonderMode(false),
    triggerSparkleRush,
    getSparkleRush,
    setQuality,
    getQuality: () => activeQuality,
    isContextLost: () => contextLost,
    resize,
    dispose,
  };
}
