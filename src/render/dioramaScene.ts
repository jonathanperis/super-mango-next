import * as THREE from 'three';
import type { LightingPreset, QualityTier } from '../level/types';

/**
 * Pixar / Nintendo miniature clay diorama scene with:
 * - Adaptive quality tiers ('ultra' | 'high' | 'balanced')
 * - 4 curated Alpine lighting mood presets ('sunny' | 'golden_hour' | 'alpenglow_sunset' | 'misty_dawn')
 * - Contact-hardening PCSS directional shadows + shadow-texel scrolling snap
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
  setQuality: (tier: QualityTier | string) => QualityTier;
  getQuality: () => QualityTier;
  isContextLost: () => boolean;
  resize: (w?: number, h?: number) => void;
  dispose: () => void;
}

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  ultra: { shadowSize: 4096, shadowRadius: 2.3, dprCap: 1.5, shotDprCap: 2.0 },
  high: { shadowSize: 2048, shadowRadius: 2.5, dprCap: 1.35, shotDprCap: 1.5 },
  balanced: { shadowSize: 1024, shadowRadius: 2.7, dprCap: 1.0, shotDprCap: 1.0 },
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
    sunShaftOpacity: 0.065,
    grade: { shadowTint: [0.955, 0.985, 1.045], highlightTint: [1.032, 1.008, 0.962], saturation: 1.05 },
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

let _pcssPatched = false;

/**
 * Installs lightweight contact-hardening PCSS directional shadow filtering into
 * Three.js's built-in `SHADOWMAP_TYPE_PCF_SOFT` path (idempotent).
 * Keeps contact shadows razor-crisp right beneath grass drips & Mango's feet
 * while feathering shadows cast down tall pillars creamily.
 */
function installPCSSShadowPatch(): void {
  if (_pcssPatched) return;
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const startIdx = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )');
  const endIdx = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )', startIdx);
  if (startIdx === -1 || endIdx === -1) return;

  const pcssBlock = `#elif defined( SHADOWMAP_TYPE_PCF_SOFT )
			vec2 texelSize = vec2( 1.0 ) / shadowMapSize;
			float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
			float ang = ign * 6.2831853;
			float sA = sin( ang );
			float cA = cos( ang );
			mat2 rotM = mat2( cA, -sA, sA, cA );

			// 6-tap blocker depth search for contact-hardening penumbra width
			vec2 searchR = texelSize * max( shadowRadius * 2.2, 2.5 );
			float blockerSum = 0.0;
			float blockerCount = 0.0;
			vec2 bOff[6];
			bOff[0] = vec2( 0.41,  0.00 );
			bOff[1] = vec2(-0.46,  0.42 );
			bOff[2] = vec2( 0.07, -0.78 );
			bOff[3] = vec2( 0.66,  0.58 );
			bOff[4] = vec2(-0.88, -0.18 );
			bOff[5] = vec2( 0.24, -0.35 );
			for ( int i = 0; i < 6; i++ ) {
				float sd = unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + ( rotM * bOff[i] ) * searchR ) );
				if ( sd < shadowCoord.z ) {
					blockerSum += sd;
					blockerCount += 1.0;
				}
			}

			if ( blockerCount < 0.5 ) {
				shadow = 1.0;
			} else {
				float avgBlocker = blockerSum / blockerCount;
				float receiverDist = max( shadowCoord.z - avgBlocker, 0.0 );
				// Tight crisp contact shadow near occluder -> silky wide penumbra further down
				float penumbra = clamp( 0.65 + receiverDist * 58.0, 0.65, 2.45 );
				vec2 filterR = texelSize * shadowRadius * penumbra;

				vec2 pOff[8];
				pOff[0] = vec2( 0.25,  0.00 );
				pOff[1] = vec2(-0.32,  0.29 );
				pOff[2] = vec2( 0.05, -0.56 );
				pOff[3] = vec2( 0.44,  0.50 );
				pOff[4] = vec2(-0.74, -0.10 );
				pOff[5] = vec2( 0.62, -0.54 );
				pOff[6] = vec2(-0.10,  0.90 );
				pOff[7] = vec2(-0.58, -0.76 );

				float sum = 0.0;
				for ( int i = 0; i < 8; i++ ) {
					sum += texture2DCompare( shadowMap, shadowCoord.xy + ( rotM * pOff[i] ) * filterR, shadowCoord.z );
				}
				shadow = sum * ( 1.0 / 8.0 );
			}
		`;

  THREE.ShaderChunk.shadowmap_pars_fragment =
    chunk.slice(0, startIdx) + pcssBlock + chunk.slice(endIdx);
  _pcssPatched = true;
}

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
  const skyGeo = new THREE.SphereGeometry(76, 40, 28);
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
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;

        float tLow = smoothstep(-0.38, -0.25, h);
        float tMid = smoothstep(-0.25, -0.14, h);
        float tTop = smoothstep(-0.14, -0.02, h);

        vec3 col = mix(uValleyColor, uHorizonColor, tLow);
        col = mix(col, uMidColor, tMid);
        col = mix(col, uZenithColor, tTop);

        float sunDot = max(dot(d, uSunDir), 0.0);
        float sunHalo = pow(sunDot, 5.0) * uSunGlowStrength;
        col += uSunGlowColor * sunHalo;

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

  installPCSSShadowPatch();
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
    const cap = isShotMode ? prof.shotDprCap : prof.dprCap;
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
  sunLight.shadow.camera.left = -9.5;
  sunLight.shadow.camera.right = 9.5;
  sunLight.shadow.camera.top = 6.5;
  sunLight.shadow.camera.bottom = -6.5;
  sunLight.shadow.camera.near = 2.0;
  sunLight.shadow.camera.far = 36.0;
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

  // Publish active lighting metadata onto scene.userData for postProcess/worldBuilder harmony
  scene.userData.lightingPreset = initPreset;

  const camera = new THREE.PerspectiveCamera(26, lastW / lastH, 0.2, 90);
  camera.position.set(4.5, 5.4, 13.0);
  camera.lookAt(4.5, 2.52, 0.0);

  function updateShadowFocus(focusX: number, focusY = 2.0): void {
    const rawX = Number.isFinite(focusX) ? focusX : 0;
    const rawY = Number.isFinite(focusY) ? focusY : 2.0;
    lastFocusX = rawX;
    lastFocusY = rawY;

    // Texel-snap shadow camera center to eliminate scrolling shimmer on fine foliage & grass drips!
    const shadowRes = sunLight.shadow.mapSize.x || 2048;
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

    // Notify any attached valley mist / sun-shaft materials in scene
    scene.traverse((obj: any) => {
      if (obj.userData?.mistTier === 'near' && obj.material?.uniforms?.uColor) {
        obj.material.uniforms.uColor.value.set(p.mistNear);
      } else if (obj.userData?.mistTier === 'far' && obj.material?.uniforms?.uColor) {
        obj.material.uniforms.uColor.value.set(p.mistFar);
      } else if (obj.userData?.isSunShaft && obj.material?.uniforms?.uColor) {
        obj.material.uniforms.uColor.value.set(p.sunShaftColor);
        obj.material.uniforms.uOpacity.value = p.sunShaftOpacity;
      }
    });

    updateShadowFocus(lastFocusX, lastFocusY);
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
    setQuality,
    getQuality: () => activeQuality,
    isContextLost: () => contextLost,
    resize,
    dispose,
  };
}
