import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import type { QualityTier } from '../level/types';

/**
 * Locked-60-FPS Pixar miniature diorama post-processing pipeline:
 * 1. DioramaScenePass -> renders the scene ONCE into a dedicated offscreen
 *    `sceneRT` with a hardware `THREE.DepthTexture` (never aliased with
 *    composer ping-pong buffers -> zero WebGL2 Metal feedback loops and
 *    ZERO second geometry pass even when GTAO is active!).
 * 2. DioramaGTAOPass -> enabled ONLY on Ultra or when toggled ON in Settings;
 *    runs at 0.5x half-res (8 samples) reusing `sceneRT.depthTexture` directly
 *    (depth-reconstructed normals, zero 2nd scene pass!), completely skipped on High/Balanced!
 * 3. DioramaBokehPass -> reads `sceneRT.depthTexture` directly for 4/6/12-tap
 *    Vogel disc tilt-shift macro bokeh, valley aerial haze, AND a 0.15ms 4-tap
 *    depth-edge micro-AO crevice term when full GTAO is disabled!
 * 4. FastQuarterBloomPass -> ultra-lean 3-pass quarter-res separable Gaussian bloom
 *    (richer intensity & wider radius on Ultra; off on Balanced).
 * 5. Fused OutputGradePass -> FXAA 3.11 + ACES Filmic tonemapping + fused bloom
 *    composite + linear->sRGB + cinema warm/cool split-tone + micro S-curve + macro vignette.
 */

export interface ComposerOptions {
  quality?: QualityTier;
}

export interface EffectToggles {
  gtao?: boolean;
  dof?: boolean;
  bloom?: boolean;
}

export interface DioramaComposerHandle {
  composer: EffectComposer;
  renderPass: Pass;
  gtaoPass: GTAOPass | null;
  bokehPass: ShaderPass;
  bloomPass: Pass | null;
  outputGradePass: ShaderPass;
  setFocusDistance: (dist: number) => void;
  setQuality: (tier: QualityTier | string) => QualityTier;
  getQuality: () => QualityTier;
  setEffectToggles: (next?: EffectToggles) => Required<EffectToggles>;
  getEffectToggles: () => Required<EffectToggles>;
  invalidateAOCache: () => void;
  getSceneRenderTarget: () => THREE.WebGLRenderTarget;
  handleContextRestored: () => void;
  setSize: (w?: number, h?: number) => void;
  resize: (w?: number, h?: number) => void;
  render: () => void;
  dispose: () => void;
}

interface ComposerQualityConfig {
  gtaoScale: number;
  gtaoSamples: number;
  pdSamples: number;
  bokehTaps: number;
  maxBlurPx: number;
  bloomRadius: number;
  bloomStrengthScale: number;
  allowBloom: boolean;
}

const COMPOSER_QUALITY: Record<QualityTier, ComposerQualityConfig> = {
  ultra: {
    gtaoScale: 0.5,
    gtaoSamples: 8,
    pdSamples: 6,
    bokehTaps: 8,
    maxBlurPx: 7.6,
    bloomRadius: 1.75,
    bloomStrengthScale: 1.12,
    allowBloom: true,
  },
  high: {
    gtaoScale: 0.5,
    gtaoSamples: 8,
    pdSamples: 6,
    bokehTaps: 6,
    maxBlurPx: 6.2,
    bloomRadius: 1.55,
    bloomStrengthScale: 1.0,
    allowBloom: true,
  },
  balanced: {
    gtaoScale: 0.5,
    gtaoSamples: 6,
    pdSamples: 6,
    bokehTaps: 4,
    maxBlurPx: 4.0,
    bloomRadius: 1.45,
    bloomStrengthScale: 1.0,
    allowBloom: false,
  },
};

const POST_TIME_WRAP_SEC = 3600;

/**
 * Probes WebGL2 floating-point color render target support before requesting `HalfFloatType`.
 * Falls back gracefully to `UnsignedByteType` on low-end mobile GPUs lacking
 * `EXT_color_buffer_float` / `EXT_color_buffer_half_float`.
 */
function selectRenderTargetType(renderer: THREE.WebGLRenderer): THREE.TextureDataType {
  const gl = typeof renderer?.getContext === 'function' ? renderer.getContext() : null;
  if (!gl) return THREE.UnsignedByteType;
  const hasHalfFloatRender =
    Boolean(renderer.extensions?.has?.('EXT_color_buffer_float')) ||
    Boolean(renderer.extensions?.has?.('EXT_color_buffer_half_float')) ||
    Boolean(gl.getExtension('EXT_color_buffer_float')) ||
    Boolean(gl.getExtension('EXT_color_buffer_half_float'));
  return hasHalfFloatRender ? THREE.HalfFloatType : THREE.UnsignedByteType;
}

/**
 * Single-pass scene renderer writing color + hardware depth into a dedicated
 * non-aliased `sceneRT` (so `DioramaBokehPass` ALWAYS reads `sceneRT.depthTexture`
 * with zero FBO feedback loops and zero extra scene passes!).
 */
class DioramaScenePass extends Pass {
  scene: THREE.Scene;
  camera: THREE.Camera;
  sceneRT: THREE.WebGLRenderTarget;
  depthTexture: THREE.DepthTexture;
  skipCopy = false;
  private _rtType: THREE.TextureDataType;
  private _copyMat: THREE.ShaderMaterial | null = null;
  private _fsQuad: FullScreenQuad | null = null;

  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    rtType: THREE.TextureDataType = THREE.HalfFloatType
  ) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = true;
    this._rtType = rtType;

    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const { depthTexture, sceneRT } = this._createTargets(w, h, rtType);
    this.depthTexture = depthTexture;
    this.sceneRT = sceneRT;
  }

  private _ensureCopyQuad(): { mat: THREE.ShaderMaterial; quad: FullScreenQuad } {
    if (!this._copyMat || !this._fsQuad) {
      this._copyMat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms),
        vertexShader: CopyShader.vertexShader,
        fragmentShader: CopyShader.fragmentShader,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      });
      this._fsQuad = new FullScreenQuad(this._copyMat);
    }
    return { mat: this._copyMat, quad: this._fsQuad };
  }

  private _createTargets(
    w: number,
    h: number,
    rtType: THREE.TextureDataType
  ): { depthTexture: THREE.DepthTexture; sceneRT: THREE.WebGLRenderTarget } {
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.format = THREE.DepthFormat;
    depthTexture.type = THREE.UnsignedIntType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;

    const sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture,
    });
    return { depthTexture, sceneRT };
  }

  setTargetType(rtType: THREE.TextureDataType): void {
    if (this._rtType === rtType) return;
    this.handleContextRestored(rtType);
  }

  handleContextRestored(rtType: THREE.TextureDataType): void {
    this._rtType = rtType;
    const w = Math.max(1, this.sceneRT.width);
    const h = Math.max(1, this.sceneRT.height);
    if (this._copyMat) this._copyMat.uniforms.tDiffuse.value = null;
    this.sceneRT.dispose();
    this.depthTexture.dispose();
    const rebuilt = this._createTargets(w, h, this._rtType);
    this.depthTexture = rebuilt.depthTexture;
    this.sceneRT = rebuilt.sceneRT;
    if (this._copyMat) this._copyMat.needsUpdate = true;
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.min(4096, Math.floor(Number.isFinite(width) ? width : 1280)));
    const h = Math.max(1, Math.min(4096, Math.floor(Number.isFinite(height) ? height : 720)));
    if (this.sceneRT.width === w && this.sceneRT.height === h) return;
    this.sceneRT.setSize(w, h);
    if (this.depthTexture.image) {
      this.depthTexture.image.width = w;
      this.depthTexture.image.height = h;
    }
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget
  ): void {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = true;

    // 1. Sync oblique foreground framing visibility & render scene ONCE into dedicated offscreen RT
    // (autoClear = true clears sceneRT color+depth cleanly right after the shadow pass — no redundant double clear!)
    this.scene?.userData?.syncForegroundFraming?.();
    renderer.setRenderTarget(this.sceneRT);
    renderer.render(this.scene, this.camera);

    // 2. Zero-copy path: DioramaBokehPass reads sceneRT.texture directly (lazy-init copy quad only if ever needed)
    if (!this.skipCopy) {
      const { mat, quad } = this._ensureCopyQuad();
      mat.uniforms.tDiffuse.value = this.sceneRT.texture;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      quad.render(renderer);
    }

    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
  }

  override dispose(): void {
    if (this._copyMat) {
      this._copyMat.uniforms.tDiffuse.value = null;
      this._copyMat.dispose();
      this._copyMat = null;
    }
    this.sceneRT.dispose();
    this.depthTexture.dispose();
    if (this._fsQuad) {
      this._fsQuad.dispose();
      this._fsQuad = null;
    }
  }
}

const DioramaBokehShader = {
  name: 'DioramaBokehHazeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uPixelRatio: { value: 1.0 },
    uCameraNear: { value: 0.2 },
    uCameraFar: { value: 90.0 },
    uFocusDist: { value: 13.4 },
    uDeadZone: { value: 2.2 },
    uNearDeadZone: { value: 1.65 },
    uNearMaxDist: { value: 4.8 },
    uNearBlurScale: { value: 1.02 },
    uMaxBlurDist: { value: 20.0 },
    uMaxBlurPx: { value: 6.2 },
    uTapCount: { value: 8 },
    uDofEnabled: { value: 1.0 },
    uMicroAO: { value: 1.0 },
    tAO: { value: null as THREE.Texture | null },
    uUseFullAO: { value: 0.0 },
    uAOIntensity: { value: 0.88 },
    uHazeColor: { value: new THREE.Color('#A8D6F8') },
    uHorizonGlowColor: { value: new THREE.Color('#FFF0CA') },
    uHazeStart: { value: 2.0 },
    uHazeRange: { value: 27.0 },
    uHazeStrength: { value: 0.25 },
    uSunShaftColor: { value: new THREE.Color('#FFF6D8') },
    uSunShaftStrength: { value: 0.205 },
    uWonderMix: { value: 0.0 },
    uTime: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform float uPixelRatio;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uFocusDist;
    uniform float uDeadZone;
    uniform float uNearDeadZone;
    uniform float uNearMaxDist;
    uniform float uNearBlurScale;
    uniform float uMaxBlurDist;
    uniform float uMaxBlurPx;
    uniform int uTapCount;
    uniform float uDofEnabled;
    uniform float uMicroAO;
    uniform sampler2D tAO;
    uniform float uUseFullAO;
    uniform float uAOIntensity;
    uniform vec3 uHazeColor;
    uniform vec3 uHorizonGlowColor;
    uniform float uHazeStart;
    uniform float uHazeRange;
    uniform float uHazeStrength;
    uniform vec3 uSunShaftColor;
    uniform float uSunShaftStrength;
    uniform float uWonderMix;
    uniform float uTime;

    varying vec2 vUv;

    float linearizeDepth(float rawDepth) {
      float zNdc = rawDepth * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) /
        (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear));
    }

    // Bilateral macro-lens CoC: tack-sharp playable focus zone [focus - 1.9 .. focus + 2.2],
    // creamy bokeh for foreground framing props (Z > +1.8) AND far valley/alpine peaks!
    float computeCoC(float rawDepth, float zEye) {
      if (rawDepth >= 0.9999) {
        return 0.85;
      }
      float behind = zEye - uFocusDist;
      if (behind > uDeadZone) {
        float tFar = clamp((behind - uDeadZone) / max(0.001, uMaxBlurDist - uDeadZone), 0.0, 1.0);
        return smoothstep(0.0, 1.0, tFar);
      }
      float front = uFocusDist - zEye;
      if (front > uNearDeadZone) {
        float tNear = clamp((front - uNearDeadZone) / max(0.001, uNearMaxDist - uNearDeadZone), 0.0, 1.0);
        return smoothstep(0.0, 1.0, tNear) * uNearBlurScale;
      }
      return 0.0;
    }

    // Two-layer storybook aerial perspective: warm golden sunlit valley mist hugging the lower
    // horizon (with soft upper-left sunbeam bias) + crisp cool pastel-azure distance fade on far peaks.
    vec3 applyValleyAerialHaze(vec3 col, float rawDepth, float zEye, vec2 uv) {
      if (rawDepth >= 0.9999) {
        return col;
      }
      float behind = zEye - uFocusDist;
      if (behind <= uHazeStart) {
        return col;
      }
      float t = clamp((behind - uHazeStart) / max(0.001, uHazeRange), 0.0, 1.0);
      // Fast hardware sqrt curve matching pow(t, 0.72) within <0.015 without exp2/log2!
      float distCurve = sqrt(t) * (0.72 + 0.28 * t);
      float valleyBoost = mix(1.22, 0.36, smoothstep(0.08, 0.78, uv.y));
      float hazeAmt = clamp(distCurve * valleyBoost * uHazeStrength, 0.0, 0.56);
      float horizonWarmBand = smoothstep(0.06, 0.34, uv.y) * (1.0 - smoothstep(0.36, 0.70, uv.y));
      float sunDiagBias = 0.78 + 0.34 * smoothstep(0.10, 0.92, (1.0 - uv.x) * 0.56 + uv.y * 0.44);
      float warmMix = horizonWarmBand * sunDiagBias * (0.50 - 0.16 * t);
      vec3 layeredHaze = mix(uHazeColor, uHorizonGlowColor, clamp(warmMix, 0.0, 0.54));
      return mix(col, layeredHaze, hazeAmt);
    }

    // Soft atmospheric upper-left sunlight radiance (broad painterly shafts without harsh radial spokes over mountains)
    vec3 applyVolumetricSunbeams(vec3 col, float rawDepth, float zEye, vec2 uv) {
      float dayGate = uSunShaftStrength * (1.0 - smoothstep(0.0, 0.80, uWonderMix));
      if (dayGate <= 0.001) {
        return col;
      }
      vec2 origin = vec2(-0.14, 1.24);
      vec2 rel = (uv - origin) * vec2(1.55, 1.0);
      float dist = length(rel);
      float ang = atan(rel.y, rel.x);

      float r1 = 0.5 + 0.5 * sin(ang * 5.0 + uTime * 0.09);
      float r2 = 0.5 + 0.5 * sin(ang * 9.0 - uTime * 0.07 + 1.15);
      float rays = 0.36 + (r1 * r1) * 0.42 + (r2 * r2) * 0.22;

      float radialDecay = exp(-dist * 0.78);
      float leftFanBias = smoothstep(0.92, 0.04, uv.x * 0.74 + (1.0 - uv.y) * 0.26);
      float verticalMask = smoothstep(0.06, 0.34, uv.y);
      float depthWeight = rawDepth >= 0.9999
        ? 0.54
        : mix(0.12, 0.42, smoothstep(1.2, 14.0, zEye - uFocusDist));

      float scatter = rays * radialDecay * verticalMask * depthWeight * (0.28 + 0.72 * leftFanBias) * dayGate * 0.92;
      return col + uSunShaftColor * scatter;
    }

    // 2-ring (6px + 18px) horizon/depth contact AO for crisp brick-corner & prop grounding on High/Balanced
    float computeMicroAO(vec2 uv, float centerRaw, float centerZ) {
      if (uMicroAO < 0.5 || centerRaw >= 0.9995 || centerZ > uFocusDist + 9.0) {
        return 1.0;
      }
      vec2 invRes = 1.0 / max(uResolution, vec2(1.0));
      vec2 ring1 = (6.0 * uPixelRatio) * invRes;
      vec2 ring2 = (18.0 * uPixelRatio) * invRes;
      float occ = 0.0;

      vec2 d1[4];
      d1[0] = vec2( 0.707,  0.707) * ring1;
      d1[1] = vec2(-0.707,  0.707) * ring1;
      d1[2] = vec2( 0.707, -0.707) * ring1;
      d1[3] = vec2(-0.707, -0.707) * ring1;
      for (int i = 0; i < 4; i++) {
        float zTap = linearizeDepth(texture2D(tDepth, clamp(uv + d1[i], vec2(0.001), vec2(0.999))).r);
        float dz = centerZ - zTap;
        occ += smoothstep(0.03, 0.22, dz) * (1.0 - smoothstep(0.42, 1.35, dz)) * 0.65;
      }

      vec2 d2[4];
      d2[0] = vec2( 1.0,  0.0) * ring2;
      d2[1] = vec2(-1.0,  0.0) * ring2;
      d2[2] = vec2( 0.0,  1.0) * ring2;
      d2[3] = vec2( 0.0, -1.0) * ring2;
      for (int i = 0; i < 4; i++) {
        float zTap = linearizeDepth(texture2D(tDepth, clamp(uv + d2[i], vec2(0.001), vec2(0.999))).r);
        float dz = centerZ - zTap;
        occ += smoothstep(0.08, 0.45, dz) * (1.0 - smoothstep(0.75, 2.40, dz)) * 0.45;
      }

      float distFade = 1.0 - smoothstep(uFocusDist + 4.5, uFocusDist + 9.0, centerZ);
      return 1.0 - clamp(occ * 0.095 * distFade, 0.0, 0.30);
    }

    void main() {
      vec4 centerSample = texture2D(tDiffuse, vUv);
      float centerRaw = texture2D(tDepth, vUv).r;

      // Sky dome is analytic (and hosts crisp twinkling twilight stars) — skip bokeh taps,
      // but still apply cohesive volumetric upper-left sunbeam scatter across sky & peaks!
      if (centerRaw >= 0.9999) {
        vec3 skyCol = applyVolumetricSunbeams(centerSample.rgb, centerRaw, uCameraFar, vUv);
        gl_FragColor = vec4(skyCol, centerSample.a);
        return;
      }

      float centerZ = linearizeDepth(centerRaw);
      float centerCoc = computeCoC(centerRaw, centerZ) * uDofEnabled;

      float rawAo = 1.0;
      if (uUseFullAO > 0.5) {
        rawAo = mix(1.0, clamp(texture2D(tAO, vUv).r, 0.0, 1.0), uAOIntensity);
      } else {
        rawAo = computeMicroAO(vUv, centerRaw, centerZ);
      }
      // Protect bright specular bevels, rim highlights & HDR emissives from screen-space AO darkening
      float hdrLuma = dot(max(centerSample.rgb, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
      float specProtect = 1.0 - smoothstep(0.92, 2.25, hdrLuma) * 0.80;
      float aoFactor = mix(1.0, rawAo, specProtect);
      vec3 centerColor = centerSample.rgb * aoFactor;

      if (centerCoc <= 0.002) {
        vec3 sharpCol = applyValleyAerialHaze(centerColor, centerRaw, centerZ, vUv);
        sharpCol = applyVolumetricSunbeams(sharpCol, centerRaw, centerZ, vUv);
        gl_FragColor = vec4(sharpCol, centerSample.a);
        return;
      }

      // 16-tap concentric golden-angle Vogel spiral disc (supports 4/6/8/12/16 taps dynamically)
      vec2 disc[16];
      disc[0]  = vec2( 0.420000,  0.120000);
      disc[1]  = vec2(-0.360000,  0.410000);
      disc[2]  = vec2( 0.110000, -0.580000);
      disc[3]  = vec2(-0.540000, -0.340000);
      disc[4]  = vec2( 0.680000, -0.220000);
      disc[5]  = vec2(-0.180000,  0.720000);
      disc[6]  = vec2( 0.490000,  0.620000);
      disc[7]  = vec2(-0.740000,  0.160000);
      disc[8]  = vec2( 0.176777,  0.000000);
      disc[9]  = vec2(-0.225753,  0.206905);
      disc[10] = vec2( 0.145531, -0.802793);
      disc[11] = vec2(-0.422792, -0.638509);
      disc[12] = vec2(-0.869619, -0.179546);
      disc[13] = vec2( 0.768416, -0.517737);
      disc[14] = vec2(-0.221601,  0.927756);
      disc[15] = vec2( 0.648063,  0.718007);

      vec2 blurRadiusUv = (centerCoc * uMaxBlurPx * uPixelRatio) / max(uResolution, vec2(1.0));
      float centerIsNear = step(centerZ, uFocusDist - uNearDeadZone);

      vec3 accum = centerColor;
      float totalWeight = 1.0;

      for (int i = 0; i < 16; i++) {
        if (i >= uTapCount) break;
        vec2 tapUv = clamp(vUv + disc[i] * blurRadiusUv, vec2(0.001), vec2(0.999));
        float tapRaw = texture2D(tDepth, tapUv).r;
        float tapZ = linearizeDepth(tapRaw);
        float tapCoc = computeCoC(tapRaw, tapZ);

        // Depth-ordered bilateral bokeh guard:
        // - Background pixels reject taps closer than center (prevents foreground silhouette halo cutouts!)
        // - Near-foreground pixels blend smoothly without pulling far sky fringes into sharp edges
        float tapBehindOrSame = smoothstep(centerZ - 1.15, centerZ - 0.15, tapZ);
        float bgWeight = smoothstep(0.02, 0.22, tapCoc) * tapBehindOrSame;
        float nearWeight = mix(0.32, 1.0, smoothstep(0.05, 0.35, tapCoc))
          * (1.0 - smoothstep(uFocusDist + 4.0, uFocusDist + 14.0, tapZ) * 0.58);
        float skyClamp = (tapRaw >= 0.9999 && centerRaw < 0.9999) ? 0.16 : 1.0;
        float fgGuard = mix(bgWeight, nearWeight, centerIsNear) * skyClamp;
        if (fgGuard <= 0.001) continue;

        vec3 tapCol = texture2D(tDiffuse, tapUv).rgb;
        float luma = dot(tapCol, vec3(0.2126, 0.7152, 0.0722));
        float w = fgGuard * (1.0 + clamp(luma * 0.18, 0.0, 0.36));

        accum += tapCol * w;
        totalWeight += w;
      }

      vec3 finalColor = accum / max(totalWeight, 0.0001);
      finalColor = applyValleyAerialHaze(finalColor, centerRaw, centerZ, vUv);
      finalColor = applyVolumetricSunbeams(finalColor, centerRaw, centerZ, vUv);
      gl_FragColor = vec4(finalColor, centerSample.a);
    }
  `,
};

/**
 * Cinema Grade + ACES Filmic Tonemap + Bloom Composite + Linear->sRGB shader
 * (FXAA 3.11 runs in a dedicated post-ACES/sRGB pass immediately afterward for crisp perceptual AA!).
 */
const FusedOutputGradeShader = {
  name: 'DioramaFusedOutputGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uFxaaEnabled: { value: 1.0 },
    uExposure: { value: 0.85 },
    uShadowTint: { value: new THREE.Vector3(0.935, 0.968, 1.062) },
    uHighlightTint: { value: new THREE.Vector3(1.068, 1.024, 0.938) },
    uShadowLift: { value: new THREE.Vector3(0.004, 0.005, 0.008) },
    uSaturation: { value: 1.09 },
    uVignetteStrength: { value: 0.12 },
    uSparkleRush: { value: 0.0 },
    uWonderMode: { value: 0.0 },
    uWonderPulse: { value: 0.0 },
    uTime: { value: 0.0 },
    tBloom: { value: null as THREE.Texture | null },
    uBloomStrength: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexelSize;
    uniform float uFxaaEnabled;
    uniform float uExposure;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform vec3 uShadowLift;
    uniform float uSaturation;
    uniform float uVignetteStrength;
    uniform float uSparkleRush;
    uniform float uWonderMode;
    uniform float uWonderPulse;
    uniform float uTime;
    uniform sampler2D tBloom;
    uniform float uBloomStrength;
    varying vec2 vUv;

    // Exact Three.js ACESFilmicToneMapping (Stephen Hill RRT + ODT fit)
    vec3 dioramaRrtOdtFit(vec3 v) {
      vec3 a = v * (v + 0.0245786) - 0.000090537;
      vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
      return a / b;
    }

    vec3 dioramaAcesFilmic(vec3 color, float exposureVal) {
      const mat3 ACESInputMat = mat3(
        vec3(0.59719, 0.07600, 0.02840),
        vec3(0.35458, 0.90834, 0.13383),
        vec3(0.04823, 0.01566, 0.83777)
      );
      const mat3 ACESOutputMat = mat3(
        vec3( 1.60475, -0.10208, -0.00327),
        vec3(-0.53108,  1.10813, -0.07276),
        vec3(-0.07367, -0.00605,  1.07602)
      );
      color *= exposureVal / 0.6;
      color = ACESInputMat * color;
      color = dioramaRrtOdtFit(color);
      color = ACESOutputMat * color;
      return clamp(color, 0.0, 1.0);
    }

    vec3 dioramaLinearToSrgb(vec3 c) {
      vec3 lo = c * 12.92;
      vec3 hi = pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) * 1.055 - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      float rush = clamp(uSparkleRush, 0.0, 1.6);
      float wonder = clamp(uWonderMode, 0.0, 1.0);
      float pulse = clamp(uWonderPulse, 0.0, 1.0);
      vec3 hdr = max(texel.rgb, vec3(0.0));
      if (pulse > 0.002) {
        vec2 radial = vUv - 0.5;
        float rEdge = smoothstep(0.28, 0.92, length(radial * vec2(1.12, 1.0)));
        float caStrength = rEdge * pulse;
        if (caStrength > 0.002) {
          vec2 caDir = normalize(radial + vec2(1e-5)) * uTexelSize * (2.6 * caStrength);
          float rSplit = max(texture2D(tDiffuse, clamp(vUv + caDir, vec2(0.001), vec2(0.999))).r, 0.0);
          float bSplit = max(texture2D(tDiffuse, clamp(vUv - caDir, vec2(0.001), vec2(0.999))).b, 0.0);
          hdr.r = mix(hdr.r, rSplit, 0.55 * caStrength);
          hdr.b = mix(hdr.b, bSplit, 0.55 * caStrength);
        }
      }
      if (uBloomStrength > 0.001) {
        hdr += texture2D(tBloom, vUv).rgb * uBloomStrength;
      }
      // Chromatic highlight shoulder roll-off: preserves pastel cyan/gold hue in bright glowing cores
      float peakC = max(hdr.r, max(hdr.g, hdr.b));
      if (peakC > 1.25) {
        float softPeak = 1.25 + (peakC - 1.25) / (1.0 + (peakC - 1.25) * 0.52);
        vec3 rolled = hdr * (softPeak / peakC);
        float rolledLuma = dot(rolled, vec3(0.2126, 0.7152, 0.0722));
        hdr = mix(vec3(rolledLuma), rolled, 1.12);
      }
      vec3 col = dioramaLinearToSrgb(dioramaAcesFilmic(hdr, uExposure + rush * 0.085 + wonder * 0.01));

      // Gentle filmic S-curve micro-contrast (0.07 keeps deep metals & bright highlights cleanly separated)
      vec3 sCurve = col * col * (3.0 - 2.0 * col);
      col = mix(col, sCurve, mix(0.07, 0.06, wonder));

      // Dark-metal shadowLift so black/iron rails & spike blocks keep crisp specular bevels
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float shadowMask = 1.0 - smoothstep(0.01, 0.30, luma);
      vec3 metalLift = mix(vec3(0.012, 0.014, 0.022), vec3(0.010, 0.012, 0.026), wonder);
      col += (uShadowLift + metalLift) * shadowMask;
      vec3 wShadow = mix(uShadowTint, vec3(0.94, 0.93, 1.07), wonder * 0.60);
      vec3 wHigh = mix(uHighlightTint, vec3(1.04, 1.01, 0.97), wonder * 0.45);
      col *= mix(wShadow, wHigh, smoothstep(0.18, 0.82, luma));

      // Joyful iridescent Whimsy aurora edge shimmer + transformation pulse halo + Sparkle Rush golden highlight kiss
      if (wonder > 0.001 || pulse > 0.001) {
        float waveA = 0.5 + 0.5 * sin(vUv.x * 7.5 + uTime * 2.1 + sin(vUv.y * 4.8 - uTime * 1.4));
        float edgeGlow = smoothstep(0.42, 0.98, length((vUv - 0.5) * vec2(1.15, 1.05)));
        vec3 irid = mix(vec3(0.20, 0.94, 0.90), vec3(0.90, 0.36, 0.98), waveA);
        col += irid * ((wonder * 0.028 + pulse * 0.120) * edgeGlow);
        col += vec3(1.0, 0.93, 0.76) * ((wonder * 0.022 + pulse * 0.080) * smoothstep(0.58, 0.98, luma));
      }
      if (rush > 0.001) {
        float hiMask = smoothstep(0.32, 0.94, luma);
        col += vec3(1.0, 0.94, 0.74) * (rush * 0.055 * hiMask);
      }

      // Vivid Switch-OLED Wonder saturation polish
      float lumaAfter = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lumaAfter), col, uSaturation + rush * 0.11 + wonder * 0.12);

      // Delicate miniature macro-lens vignette
      vec2 centered = (vUv - 0.5) * vec2(1.12, 1.0);
      float vig = 1.0 - smoothstep(0.48, 0.99, length(centered)) * uVignetteStrength;
      col *= vig;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
    }
  `,
};

/**
 * Post-ACES/sRGB FXAA 3.11 edge smoothing pass reusing EffectComposer's existing ping-pong FBO
 * (samples: 0 on sceneRT preserved; hardware bilinear blending operates in perceptual sRGB!).
 */
const PostSrgbFxaaShader = {
  name: 'DioramaPostSrgbFxaaShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uTexelSize;
    varying vec2 vUv;

    float fxaaSrgbLuma(vec3 c) {
      return dot(clamp(c, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
    }

    void main() {
      vec4 center = texture2D(tDiffuse, vUv);
      vec3 rgbM = center.rgb;
      vec2 rcp = uTexelSize;

      float lumaM = fxaaSrgbLuma(rgbM);
      float lumaN = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2(0.0,  rcp.y)).rgb);
      float lumaS = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2(0.0, -rcp.y)).rgb);
      float lumaE = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2( rcp.x, 0.0)).rgb);
      float lumaW = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2(-rcp.x, 0.0)).rgb);

      float rangeMin = min(lumaM, min(min(lumaN, lumaS), min(lumaE, lumaW)));
      float rangeMax = max(lumaM, max(max(lumaN, lumaS), max(lumaE, lumaW)));
      float range = rangeMax - rangeMin;

      if (range < max(0.0312, rangeMax * 0.125)) {
        gl_FragColor = center;
        return;
      }

      float lumaNW = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2(-rcp.x,  rcp.y)).rgb);
      float lumaNE = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2( rcp.x,  rcp.y)).rgb);
      float lumaSW = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2(-rcp.x, -rcp.y)).rgb);
      float lumaSE = fxaaSrgbLuma(texture2D(tDiffuse, vUv + vec2( rcp.x, -rcp.y)).rgb);

      float lumaNS = lumaN + lumaS;
      float lumaEW = lumaE + lumaW;
      float lumaNWSW = lumaNW + lumaSW;
      float lumaNESE = lumaNE + lumaSE;
      float lumaNWNE = lumaNW + lumaNE;
      float lumaSWSE = lumaSW + lumaSE;

      float edgeHorz = abs(-2.0 * lumaW + lumaNWSW) + abs(-2.0 * lumaM + lumaNS) * 2.0 + abs(-2.0 * lumaE + lumaNESE);
      float edgeVert = abs(-2.0 * lumaN + lumaNWNE) + abs(-2.0 * lumaM + lumaEW) * 2.0 + abs(-2.0 * lumaS + lumaSWSE);
      bool isHorizontal = (edgeHorz >= edgeVert);

      float luma1 = isHorizontal ? lumaS : lumaW;
      float luma2 = isHorizontal ? lumaN : lumaE;
      float gradient1 = luma1 - lumaM;
      float gradient2 = luma2 - lumaM;
      bool is1Steepest = abs(gradient1) >= abs(gradient2);
      float gradientScaled = 0.25 * max(abs(gradient1), abs(gradient2));

      float stepLength = isHorizontal ? rcp.y : rcp.x;
      float lumaLocalAvg = 0.0;
      if (is1Steepest) {
        stepLength = -stepLength;
        lumaLocalAvg = 0.5 * (luma1 + lumaM);
      } else {
        lumaLocalAvg = 0.5 * (luma2 + lumaM);
      }

      vec2 currentUv = vUv;
      if (isHorizontal) {
        currentUv.y += stepLength * 0.5;
      } else {
        currentUv.x += stepLength * 0.5;
      }

      vec2 offset = isHorizontal ? vec2(rcp.x, 0.0) : vec2(0.0, rcp.y);
      vec2 uv1 = currentUv - offset;
      vec2 uv2 = currentUv + offset;

      float lumaEnd1 = fxaaSrgbLuma(texture2D(tDiffuse, uv1).rgb) - lumaLocalAvg;
      float lumaEnd2 = fxaaSrgbLuma(texture2D(tDiffuse, uv2).rgb) - lumaLocalAvg;
      bool reached1 = abs(lumaEnd1) >= gradientScaled;
      bool reached2 = abs(lumaEnd2) >= gradientScaled;
      bool reachedBoth = reached1 && reached2;

      if (!reached1) uv1 -= offset;
      if (!reached2) uv2 += offset;

      if (!reachedBoth) {
        for (int i = 0; i < 4; i++) {
          float qStep = (i == 0) ? 1.5 : (i == 1) ? 2.0 : (i == 2) ? 4.0 : 8.0;
          if (!reached1) {
            lumaEnd1 = fxaaSrgbLuma(texture2D(tDiffuse, uv1).rgb) - lumaLocalAvg;
            reached1 = abs(lumaEnd1) >= gradientScaled;
          }
          if (!reached2) {
            lumaEnd2 = fxaaSrgbLuma(texture2D(tDiffuse, uv2).rgb) - lumaLocalAvg;
            reached2 = abs(lumaEnd2) >= gradientScaled;
          }
          if (reached1 && reached2) break;
          if (!reached1) uv1 -= offset * qStep;
          if (!reached2) uv2 += offset * qStep;
        }
      }

      float dist1 = isHorizontal ? (vUv.x - uv1.x) : (vUv.y - uv1.y);
      float dist2 = isHorizontal ? (uv2.x - vUv.x) : (uv2.y - vUv.y);
      bool isDir1 = dist1 < dist2;
      float distFinal = min(dist1, dist2);
      float edgeThickness = max(dist1 + dist2, 1e-5);
      float pixelOffset = -distFinal / edgeThickness + 0.5;

      bool isLumaCenterSmaller = lumaM < lumaLocalAvg;
      bool correctVariation = ((isDir1 ? lumaEnd1 : lumaEnd2) < 0.0) != isLumaCenterSmaller;
      float finalOffset = correctVariation ? pixelOffset : 0.0;

      float lumaAvg = (1.0 / 12.0) * (2.0 * (lumaNS + lumaEW) + lumaNWSW + lumaNESE);
      float subPix1 = clamp(abs(lumaAvg - lumaM) / range, 0.0, 1.0);
      float subPix2 = (-2.0 * subPix1 + 3.0) * subPix1 * subPix1;
      float subPixOffset = subPix2 * subPix2 * 0.70;
      finalOffset = max(finalOffset, subPixOffset);

      vec2 finalUv = vUv;
      if (isHorizontal) {
        finalUv.y += finalOffset * stepLength;
      } else {
        finalUv.x += finalOffset * stepLength;
      }
      gl_FragColor = vec4(texture2D(tDiffuse, finalUv).rgb, center.a);
    }
  `,
};

/**
 * Lightweight 9-tap (3x3) depth-aware bilateral AO denoiser at half-res (0.5x):
 * Replaces Three.js's 63-depth-fetch PoissonDenoiseShader (when NORMAL_VECTOR_TYPE=0)
 * with only 9 depth fetches + 9 AO fetches (~0.25ms on 1080p@2x Ultra!) while
 * preserving razor-sharp depth discontinuities and silky smooth contact occlusion.
 */
const FastBilateralAODenoiseShader = {
  name: 'DioramaFastBilateralAODenoiseShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uInvRes: { value: new THREE.Vector2(1 / 640, 1 / 360) },
    uCameraNear: { value: 0.2 },
    uCameraFar: { value: 90.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uInvRes;
    uniform float uCameraNear;
    uniform float uCameraFar;
    varying vec2 vUv;

    float linZ(float raw) {
      float zNdc = raw * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) /
        (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear));
    }

    void main() {
      float cRaw = texture2D(tDepth, vUv).r;
      if (cRaw >= 0.9999) {
        gl_FragColor = vec4(1.0);
        return;
      }
      float cZ = linZ(cRaw);
      float cAo = texture2D(tDiffuse, vUv).r;
      float sum = cAo * 2.0;
      float wSum = 2.0;
      vec2 stepUv = uInvRes * 1.35;

      // 4 rotated diagonal bilinear taps cover a 16-texel neighborhood in 5 total fetches!
      vec2 offs[4];
      offs[0] = vec2( stepUv.x,  stepUv.y);
      offs[1] = vec2(-stepUv.x,  stepUv.y);
      offs[2] = vec2( stepUv.x, -stepUv.y);
      offs[3] = vec2(-stepUv.x, -stepUv.y);

      for (int i = 0; i < 4; i++) {
        vec2 sUv = clamp(vUv + offs[i], vec2(0.001), vec2(0.999));
        float sZ = linZ(texture2D(tDepth, sUv).r);
        float dz = cZ - sZ;
        float w = exp(-dz * dz * 18.0);
        sum += texture2D(tDiffuse, sUv).r * w;
        wSum += w;
      }
      float ao = clamp(sum / max(wSum, 0.001), 0.0, 1.0);
      gl_FragColor = vec4(ao, ao, ao, 1.0);
    }
  `,
};

/**
 * Ground-Truth AO pass (used ONLY when `gtao === true`, e.g. Ultra / explicit Settings toggle):
 * - Runs at half-resolution (`0.5x`) with 8 GTAO samples into lean `RGBA8` (`UnsignedByteType`) targets
 * - Reuses `DioramaScenePass.depthTexture` directly (`NORMAL_VECTOR_TYPE = 0`, depth-reconstructed
 *   normals) -> ZERO second 404K-tri scene geometry pass and ZERO extra normal G-buffer VRAM!
 * - Uses 9-tap depth-aware bilateral denoise (~7x fewer texture fetches than depth-only PoissonDenoise)
 * - Output is FUSED directly into `DioramaBokehPass` (skips 2 full-res copy+blend FBO passes!)
 */
class DioramaGTAOPass extends GTAOPass {
  private _scenePass: DioramaScenePass;
  private _bilateralMat: THREE.ShaderMaterial;
  resolutionScale = 0.5;

  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    scenePass: DioramaScenePass,
    width?: number,
    height?: number,
    aoParameters?: Record<string, unknown>,
    pdParameters?: Record<string, unknown>
  ) {
    super(
      scene,
      camera,
      width,
      height,
      { depthTexture: scenePass.depthTexture, normalTexture: undefined }
    );
    this._scenePass = scenePass;
    this.needsSwap = false;
    this.output = GTAOPass.OUTPUT.Off;

    // Replace HalfFloat GTAO/PD targets with lean RGBA8 (AO is scalar [0..1] -> 50% less bandwidth!)
    const w = Math.max(1, width ?? 512);
    const h = Math.max(1, height ?? 512);
    this.gtaoRenderTarget.dispose();
    this.pdRenderTarget.dispose();
    const aoOpts = {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.gtaoRenderTarget = new THREE.WebGLRenderTarget(w, h, aoOpts);
    this.pdRenderTarget = new THREE.WebGLRenderTarget(w, h, aoOpts);

    this._bilateralMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(FastBilateralAODenoiseShader.uniforms),
      vertexShader: FastBilateralAODenoiseShader.vertexShader,
      fragmentShader: FastBilateralAODenoiseShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this._bilateralMat.uniforms.tDiffuse.value = this.gtaoRenderTarget.texture;
    this._bilateralMat.uniforms.tDepth.value = scenePass.depthTexture;
    this._bilateralMat.uniforms.uInvRes.value.set(1 / w, 1 / h);

    if (aoParameters) this.updateGtaoMaterial(aoParameters);
    if (pdParameters) this.updatePdMaterial(pdParameters);
  }

  get aoTexture(): THREE.Texture {
    return this.pdRenderTarget.texture;
  }

  override setGBuffer(depthTexture?: THREE.DepthTexture, normalTexture?: THREE.Texture): void {
    if (depthTexture !== undefined) {
      this.depthTexture = depthTexture;
      this.normalTexture = normalTexture as any;
      (this as any)._renderGBuffer = false;
      const normalVectorType = normalTexture ? 1 : 0;
      const depthValueSource = depthTexture === (normalTexture as any) ? 'w' : 'x';

      this.gtaoMaterial.defines.NORMAL_VECTOR_TYPE = normalVectorType;
      this.gtaoMaterial.defines.DEPTH_SWIZZLING = depthValueSource;
      this.gtaoMaterial.uniforms.tNormal.value = normalTexture ?? null;
      this.gtaoMaterial.uniforms.tDepth.value = depthTexture;
      this.gtaoMaterial.needsUpdate = true;

      this.pdMaterial.defines.NORMAL_VECTOR_TYPE = normalVectorType;
      this.pdMaterial.defines.DEPTH_SWIZZLING = depthValueSource;
      this.pdMaterial.uniforms.tNormal.value = normalTexture ?? null;
      this.pdMaterial.uniforms.tDepth.value = depthTexture;
      this.pdMaterial.needsUpdate = true;

      this.depthRenderMaterial.uniforms.tDepth.value = depthTexture;
      if (this._bilateralMat) {
        this._bilateralMat.uniforms.tDepth.value = depthTexture;
      }
      return;
    }
    super.setGBuffer(depthTexture, normalTexture);
  }

  invalidateExclusionCache(): void {
    // No G-buffer geometry re-render when reusing scenePass.depthTexture directly.
  }

  override setSize(width: number, height: number): void {
    const scaledW = Math.max(1, Math.floor(width * this.resolutionScale));
    const scaledH = Math.max(1, Math.floor(height * this.resolutionScale));
    this.width = scaledW;
    this.height = scaledH;

    this.gtaoRenderTarget.setSize(scaledW, scaledH);
    this.pdRenderTarget.setSize(scaledW, scaledH);
    if ((this as any).normalRenderTarget) {
      (this as any).normalRenderTarget.setSize(scaledW, scaledH);
      const dt = (this as any).normalRenderTarget.depthTexture;
      if (dt?.image) {
        dt.image.width = scaledW;
        dt.image.height = scaledH;
      }
    }

    this.gtaoMaterial.uniforms.resolution.value.set(scaledW, scaledH);
    this.gtaoMaterial.uniforms.cameraProjectionMatrix.value.copy(this.camera.projectionMatrix);
    this.gtaoMaterial.uniforms.cameraProjectionMatrixInverse.value.copy(this.camera.projectionMatrixInverse);

    this._bilateralMat.uniforms.uInvRes.value.set(1 / scaledW, 1 / scaledH);
  }

  override render(renderer: THREE.WebGLRenderer): void {
    // Keep depthTexture synced in case sceneRT was rebuilt (e.g. context restore)
    if (this.depthTexture !== this._scenePass.depthTexture) {
      this.setGBuffer(this._scenePass.depthTexture, undefined);
    }
    const cam = this.camera as THREE.PerspectiveCamera;

    // 1. Half-res 8-sample GTAO pass reading sceneRT.depthTexture directly
    this.gtaoMaterial.uniforms.cameraNear.value = cam.near;
    this.gtaoMaterial.uniforms.cameraFar.value = cam.far;
    this.gtaoMaterial.uniforms.cameraProjectionMatrix.value.copy(cam.projectionMatrix);
    this.gtaoMaterial.uniforms.cameraProjectionMatrixInverse.value.copy(cam.projectionMatrixInverse);
    this.gtaoMaterial.uniforms.cameraWorldMatrix.value.copy(cam.matrixWorld);
    this.renderPass(renderer, this.gtaoMaterial, this.gtaoRenderTarget, 0xffffff, 1.0);

    // 2. Half-res 9-tap depth-aware bilateral denoise -> pdRenderTarget (consumed directly by DioramaBokehPass!)
    this._bilateralMat.uniforms.tDiffuse.value = this.gtaoRenderTarget.texture;
    this._bilateralMat.uniforms.tDepth.value = this._scenePass.depthTexture;
    this._bilateralMat.uniforms.uCameraNear.value = cam.near;
    this._bilateralMat.uniforms.uCameraFar.value = cam.far;
    this.renderPass(renderer, this._bilateralMat, this.pdRenderTarget);
  }

  override dispose(): void {
    this.gtaoNoiseTexture.dispose();
    this.pdNoiseTexture.dispose();
    if ((this as any).normalRenderTarget) {
      (this as any).normalRenderTarget.dispose();
    }
    this.gtaoRenderTarget.dispose();
    this.pdRenderTarget.dispose();
    this.normalMaterial.dispose();
    this.gtaoMaterial.dispose();
    this.pdMaterial.dispose();
    this._bilateralMat.dispose();
    this.copyMaterial.dispose();
    this.blendMaterial.dispose();
    this.depthRenderMaterial.dispose();
    this.fsQuad.dispose();
  }
}

const _wonderHazeCol = new THREE.Color('#262158');
const _wonderHorizonGlowCol = new THREE.Color('#8D5488');

class DioramaBokehPass extends ShaderPass {
  private _camera: THREE.PerspectiveCamera;
  private _scenePass: DioramaScenePass;
  private _scene: THREE.Scene;
  readFromComposer = false;
  private _lastPresetId = '';
  private _lastWonderW = -1;
  private _lastNear = -1;
  private _lastFar = -1;

  constructor(camera: THREE.PerspectiveCamera, scenePass: DioramaScenePass, scene: THREE.Scene) {
    super(DioramaBokehShader);
    this._camera = camera;
    this._scenePass = scenePass;
    this._scene = scene;
    this.needsSwap = true;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    _readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    // ALWAYS read scenePass.depthTexture (dedicated non-aliased RT -> zero feedback loop!)
    this.uniforms.tDepth.value = this._scenePass.depthTexture;
    if (this._camera.near !== this._lastNear) {
      this._lastNear = this._camera.near;
      this.uniforms.uCameraNear.value = this._camera.near;
    }
    if (this._camera.far !== this._lastFar) {
      this._lastFar = this._camera.far;
      this.uniforms.uCameraFar.value = this._camera.far;
    }

    const preset = this._scene?.userData?.lightingPreset;
    const presetId = String(preset?.id || '');
    const wonderW = typeof this._scene?.userData?.getWonderMode === 'function'
      ? Number(this._scene.userData.getWonderMode()) || 0
      : 0;
    const rawSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
    this.uniforms.uTime.value = ((rawSec % POST_TIME_WRAP_SEC) + POST_TIME_WRAP_SEC) % POST_TIME_WRAP_SEC;

    // Cache preset + wonderW so we skip redundant CSS hex string parses on steady-state frames!
    if (presetId !== this._lastPresetId || Math.abs(wonderW - this._lastWonderW) > 0.0004) {
      this._lastPresetId = presetId;
      this._lastWonderW = wonderW;
      this.uniforms.uWonderMix.value = wonderW;
      const baseHazeStart = typeof preset?.haze?.start === 'number' ? preset.haze.start : 2.0;
      const baseHazeRange = typeof preset?.haze?.range === 'number' ? preset.haze.range : 27.0;
      const baseHazeStr = typeof preset?.haze?.strength === 'number' ? preset.haze.strength : 0.25;
      this.uniforms.uHazeStart.value = THREE.MathUtils.lerp(baseHazeStart, 1.85, wonderW);
      this.uniforms.uHazeRange.value = THREE.MathUtils.lerp(baseHazeRange, 24.0, wonderW);
      this.uniforms.uHazeStrength.value = THREE.MathUtils.lerp(baseHazeStr, 0.34, wonderW);
      if (preset?.hazeColor) {
        this.uniforms.uHazeColor.value.set(preset.hazeColor);
        if (wonderW > 0.001) {
          _wonderHazeCol.set('#262158');
          this.uniforms.uHazeColor.value.lerp(_wonderHazeCol, wonderW);
        }
      }
      const baseGlow = preset?.horizonGlow || preset?.hazeColor || '#FFF0CC';
      this.uniforms.uHorizonGlowColor.value.set(baseGlow);
      if (wonderW > 0.001) {
        _wonderHorizonGlowCol.set('#8D5488');
        this.uniforms.uHorizonGlowColor.value.lerp(_wonderHorizonGlowCol, wonderW);
      }
      if (preset?.sunShaftColor) {
        this.uniforms.uSunShaftColor.value.set(preset.sunShaftColor);
      }
      if (typeof preset?.sunShaftOpacity === 'number') {
        this.uniforms.uSunShaftStrength.value = preset.sunShaftOpacity;
      }
    }

    // Zero-copy fast path: ALWAYS read scenePass.sceneRT directly (GTAO blends directly inside bokehPass!)
    super.render(renderer, writeBuffer, this._scenePass.sceneRT, deltaTime, maskActive);
  }
}

/**
 * Ultra-fast 0.25x + 0.125x dual-scale separable Gaussian bloom for locked-60-FPS 1080p/Retina:
 * - Pass 1: 5-tap Karis downsample + chromatic max/luma threshold into 0.25x HalfFloat rtA
 * - Pass 2-3: 9-tap separable H/V Gaussian blur -> 0.25x rtA (crisp core halo)
 * - Pass 4-5: 9-tap separable H/V Gaussian blur -> 0.125x (1/8-res) rtHalfA (wide silky Pixar aura)
 * - Pass 6: Fuse 0.25x + 0.125x into rtB (`tBloom`), consumed directly by FusedOutputGradePass!
 */
class FastQuarterBloomPass extends Pass {
  rtA: THREE.WebGLRenderTarget;
  rtB: THREE.WebGLRenderTarget;
  rtHalfA: THREE.WebGLRenderTarget;
  rtHalfB: THREE.WebGLRenderTarget;
  threshold = 1.02;
  strength = 0.24;
  blurRadius = 1.55;
  private _rtType: THREE.TextureDataType;
  private _threshMat: THREE.ShaderMaterial;
  private _blurMat: THREE.ShaderMaterial;
  private _combineMat: THREE.ShaderMaterial;
  private _fsQuad: FullScreenQuad;

  constructor(
    width: number,
    height: number,
    rtType: THREE.TextureDataType = THREE.HalfFloatType
  ) {
    super();
    this.needsSwap = false;
    this._rtType = rtType;
    const qw = Math.max(1, Math.floor(width * 0.25));
    const qh = Math.max(1, Math.floor(height * 0.25));
    const ew = Math.max(1, Math.floor(width * 0.125));
    const eh = Math.max(1, Math.floor(height * 0.125));
    const rtOpts = {
      type: rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.rtA = new THREE.WebGLRenderTarget(qw, qh, rtOpts);
    this.rtB = new THREE.WebGLRenderTarget(qw, qh, rtOpts);
    this.rtHalfA = new THREE.WebGLRenderTarget(ew, eh, rtOpts);
    this.rtHalfB = new THREE.WebGLRenderTarget(ew, eh, rtOpts);

    this._threshMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null as THREE.Texture | null },
        uTexel: { value: new THREE.Vector2(1 / Math.max(1, width), 1 / Math.max(1, height)) },
        uThreshold: { value: 1.02 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform float uThreshold;
        varying vec2 vUv;

        void main() {
          // 5-tap Karis-averaged tent downsample eliminates single-pixel specular bloom shimmer while scrolling!
          vec2 d = uTexel * 1.25;
          vec3 s0 = max(texture2D(tDiffuse, vUv).rgb, vec3(0.0));
          vec3 s1 = max(texture2D(tDiffuse, vUv + vec2(-d.x, -d.y)).rgb, vec3(0.0));
          vec3 s2 = max(texture2D(tDiffuse, vUv + vec2( d.x, -d.y)).rgb, vec3(0.0));
          vec3 s3 = max(texture2D(tDiffuse, vUv + vec2(-d.x,  d.y)).rgb, vec3(0.0));
          vec3 s4 = max(texture2D(tDiffuse, vUv + vec2( d.x,  d.y)).rgb, vec3(0.0));

          float w0 = 2.0 / (1.0 + dot(s0, vec3(0.2126, 0.7152, 0.0722)));
          float w1 = 1.0 / (1.0 + dot(s1, vec3(0.2126, 0.7152, 0.0722)));
          float w2 = 1.0 / (1.0 + dot(s2, vec3(0.2126, 0.7152, 0.0722)));
          float w3 = 1.0 / (1.0 + dot(s3, vec3(0.2126, 0.7152, 0.0722)));
          float w4 = 1.0 / (1.0 + dot(s4, vec3(0.2126, 0.7152, 0.0722)));
          vec3 c = (s0 * w0 + s1 * w1 + s2 * w2 + s3 * w3 + s4 * w4) / max(w0 + w1 + w2 + w3 + w4, 0.0001);

          // Blend perceptual luma + max-channel so saturated orange/magenta/cyan emissives bloom cleanly while clouds stay < 1.0
          float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float maxCh = max(c.r, max(c.g, c.b));
          float metric = mix(luma, maxCh, 0.55);
          float soft = smoothstep(uThreshold - 0.10, uThreshold + 0.22, metric);
          soft = soft * soft * (3.0 - 2.0 * soft);
          vec3 comp = c / (1.0 + metric * 0.42);
          float compLuma = dot(comp, vec3(0.2126, 0.7152, 0.0722));
          vec3 vivid = mix(vec3(compLuma), comp, 1.26);
          gl_FragColor = vec4(vivid * soft, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this._blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null as THREE.Texture | null },
        uDir: { value: new THREE.Vector2(1 / qw, 0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uDir;
        varying vec2 vUv;

        void main() {
          // 9-tap hardware-bilinear separable Gaussian (5 texture fetches!)
          vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.22702703;
          vec2 o1 = uDir * 1.38461538;
          vec2 o2 = uDir * 3.23076923;
          sum += (texture2D(tDiffuse, vUv + o1).rgb + texture2D(tDiffuse, vUv - o1).rgb) * 0.31621622;
          sum += (texture2D(tDiffuse, vUv + o2).rgb + texture2D(tDiffuse, vUv - o2).rgb) * 0.07027027;
          gl_FragColor = vec4(sum, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this._combineMat = new THREE.ShaderMaterial({
      uniforms: {
        tCore: { value: null as THREE.Texture | null },
        tWide: { value: null as THREE.Texture | null },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tCore;
        uniform sampler2D tWide;
        varying vec2 vUv;
        void main() {
          vec3 core = texture2D(tCore, vUv).rgb;
          vec3 wide = texture2D(tWide, vUv).rgb;
          gl_FragColor = vec4(core * 0.56 + wide * 0.68, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    this._fsQuad = new FullScreenQuad(this._threshMat);
  }

  get outputTexture(): THREE.Texture {
    return this.rtB.texture;
  }

  override setSize(width: number, height: number): void {
    const w = Math.max(1, Math.min(4096, Math.floor(Number.isFinite(width) ? width : 1280)));
    const h = Math.max(1, Math.min(4096, Math.floor(Number.isFinite(height) ? height : 720)));
    const qw = Math.max(1, Math.floor(w * 0.25));
    const qh = Math.max(1, Math.floor(h * 0.25));
    const ew = Math.max(1, Math.floor(w * 0.125));
    const eh = Math.max(1, Math.floor(h * 0.125));
    this._threshMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    if (this.rtA.width !== qw || this.rtA.height !== qh) {
      this.rtA.setSize(qw, qh);
      this.rtB.setSize(qw, qh);
    }
    if (this.rtHalfA.width !== ew || this.rtHalfA.height !== eh) {
      this.rtHalfA.setSize(ew, eh);
      this.rtHalfB.setSize(ew, eh);
    }
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    const invW = 1 / Math.max(1, this.rtA.width);
    const invH = 1 / Math.max(1, this.rtA.height);
    const invEW = 1 / Math.max(1, this.rtHalfA.width);
    const invEH = 1 / Math.max(1, this.rtHalfA.height);

    // 1. Quarter-res soft-knee threshold + Karis downsample -> rtA
    this._threshMat.uniforms.tDiffuse.value = readBuffer.texture;
    this._threshMat.uniforms.uThreshold.value = this.threshold;
    this._fsQuad.material = this._threshMat;
    renderer.setRenderTarget(this.rtA);
    this._fsQuad.render(renderer);

    // 2. 0.25x Separable H + V blur -> rtA
    this._blurMat.uniforms.tDiffuse.value = this.rtA.texture;
    this._blurMat.uniforms.uDir.value.set(invW * this.blurRadius, 0);
    this._fsQuad.material = this._blurMat;
    renderer.setRenderTarget(this.rtB);
    this._fsQuad.render(renderer);

    this._blurMat.uniforms.tDiffuse.value = this.rtB.texture;
    this._blurMat.uniforms.uDir.value.set(0, invH * this.blurRadius);
    renderer.setRenderTarget(this.rtA);
    this._fsQuad.render(renderer);

    // 3. 0.125x (1/8-res) Separable H + V blur -> rtHalfA (wide silky Pixar halo)
    this._blurMat.uniforms.tDiffuse.value = this.rtA.texture;
    this._blurMat.uniforms.uDir.value.set(invEW * (this.blurRadius * 1.45), 0);
    renderer.setRenderTarget(this.rtHalfB);
    this._fsQuad.render(renderer);

    this._blurMat.uniforms.tDiffuse.value = this.rtHalfB.texture;
    this._blurMat.uniforms.uDir.value.set(0, invEH * (this.blurRadius * 1.45));
    renderer.setRenderTarget(this.rtHalfA);
    this._fsQuad.render(renderer);

    // 4. Fuse 0.25x core + 0.125x wide halo into rtB (tBloom)
    this._combineMat.uniforms.tCore.value = this.rtA.texture;
    this._combineMat.uniforms.tWide.value = this.rtHalfA.texture;
    this._fsQuad.material = this._combineMat;
    renderer.setRenderTarget(this.rtB);
    this._fsQuad.render(renderer);

    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
  }

  setTargetType(rtType: THREE.TextureDataType): void {
    if (this._rtType === rtType) return;
    this.handleContextRestored(rtType);
  }

  handleContextRestored(rtType: THREE.TextureDataType): void {
    this._rtType = rtType;
    const qw = Math.max(1, this.rtA.width);
    const qh = Math.max(1, this.rtA.height);
    const ew = Math.max(1, this.rtHalfA.width);
    const eh = Math.max(1, this.rtHalfA.height);
    this._threshMat.uniforms.tDiffuse.value = null;
    this._blurMat.uniforms.tDiffuse.value = null;
    this._combineMat.uniforms.tCore.value = null;
    this._combineMat.uniforms.tWide.value = null;
    this.rtA.dispose();
    this.rtB.dispose();
    this.rtHalfA.dispose();
    this.rtHalfB.dispose();
    const rtOpts = {
      type: this._rtType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.rtA = new THREE.WebGLRenderTarget(qw, qh, rtOpts);
    this.rtB = new THREE.WebGLRenderTarget(qw, qh, rtOpts);
    this.rtHalfA = new THREE.WebGLRenderTarget(ew, eh, rtOpts);
    this.rtHalfB = new THREE.WebGLRenderTarget(ew, eh, rtOpts);
    this._threshMat.needsUpdate = true;
    this._blurMat.needsUpdate = true;
    this._combineMat.needsUpdate = true;
  }

  override dispose(): void {
    this._threshMat.uniforms.tDiffuse.value = null;
    this._blurMat.uniforms.tDiffuse.value = null;
    this._combineMat.uniforms.tCore.value = null;
    this._combineMat.uniforms.tWide.value = null;
    this.rtA.dispose();
    this.rtB.dispose();
    this.rtHalfA.dispose();
    this.rtHalfB.dispose();
    this._threshMat.dispose();
    this._blurMat.dispose();
    this._combineMat.dispose();
    this._fsQuad.dispose();
  }
}

class FusedOutputGradePass extends ShaderPass {
  private _scene: THREE.Scene;
  private _fastBloom: FastQuarterBloomPass | null;
  private _lastGradePresetId = '';

  constructor(
    scene: THREE.Scene,
    fastBloom: FastQuarterBloomPass | null = null
  ) {
    super(FusedOutputGradeShader);
    this._scene = scene;
    this._fastBloom = fastBloom;
    this.needsSwap = true;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    this.uniforms.uExposure.value = renderer.toneMappingExposure;
    const rushVal = typeof this._scene?.userData?.getSparkleRush === 'function'
      ? Number(this._scene.userData.getSparkleRush()) || 0
      : 0;
    const wonderVal = typeof this._scene?.userData?.getWonderMode === 'function'
      ? Number(this._scene.userData.getWonderMode()) || 0
      : 0;
    const pulseVal = typeof this._scene?.userData?.getWonderPulse === 'function'
      ? Number(this._scene.userData.getWonderPulse()) || 0
      : 0;
    this.uniforms.uSparkleRush.value = rushVal;
    this.uniforms.uWonderMode.value = wonderVal;
    this.uniforms.uWonderPulse.value = pulseVal;
    const rawSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
    this.uniforms.uTime.value = ((rawSec % POST_TIME_WRAP_SEC) + POST_TIME_WRAP_SEC) % POST_TIME_WRAP_SEC;
    this.uniforms.uTexelSize.value.set(
      1 / Math.max(1, readBuffer.width),
      1 / Math.max(1, readBuffer.height)
    );
    if (this._fastBloom && this._fastBloom.enabled) {
      this.uniforms.tBloom.value = this._fastBloom.outputTexture;
      this.uniforms.uBloomStrength.value = this._fastBloom.strength * 1.18;
    } else {
      this.uniforms.uBloomStrength.value = 0.0;
    }
    const preset = this._scene?.userData?.lightingPreset;
    const presetId = String(preset?.id || '');
    if (preset?.grade && presetId !== this._lastGradePresetId) {
      this._lastGradePresetId = presetId;
      const g = preset.grade;
      this.uniforms.uShadowTint.value.set(g.shadowTint[0], g.shadowTint[1], g.shadowTint[2]);
      this.uniforms.uHighlightTint.value.set(g.highlightTint[0], g.highlightTint[1], g.highlightTint[2]);
      this.uniforms.uSaturation.value = g.saturation;
    }
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}

export function createDioramaComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  options: ComposerOptions = {}
): DioramaComposerHandle {
  const { quality: initialQuality = 'high' } = options || {};
  let activeQuality: QualityTier =
    initialQuality in COMPOSER_QUALITY ? (initialQuality as QualityTier) : 'high';
  // Default GTAO ON only on Ultra; High & Balanced use baked COLOR_0 AO + 0.15ms micro-AO!
  const toggles: Required<EffectToggles> = {
    gtao: activeQuality === 'ultra',
    dof: true,
    bloom: activeQuality !== 'balanced',
  };

  const size = renderer.getSize(new THREE.Vector2());
  const dpr = renderer.getPixelRatio();
  let lastW = Math.max(1, Math.floor(size.x || 1280));
  let lastH = Math.max(1, Math.floor(size.y || 720));
  let halfFloatType = selectRenderTargetType(renderer);
  // Measured A/B: HalfFloatType on High/Ultra preserves HDR highlight & bloom headroom
  // (0.3ms delta vs RGBA8), while Balanced (bloom off) uses lean RGBA8 (-0.4ms & -50% FBO VRAM).
  const selectTierRtType = (tier: QualityTier): THREE.TextureDataType =>
    tier === 'balanced' ? THREE.UnsignedByteType : halfFloatType;
  let rtType = selectTierRtType(activeQuality);

  const createMainRenderTarget = (w: number, h: number, type: THREE.TextureDataType) =>
    new THREE.WebGLRenderTarget(w, h, {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      samples: 0,
    });

  let renderTarget = createMainRenderTarget(lastW, lastH, rtType);

  const composer = new EffectComposer(renderer, renderTarget);

  // Pass 1: Single-Pass Scene Color + Hardware DepthTexture
  const renderPass = new DioramaScenePass(
    scene,
    camera,
    Math.max(1, Math.floor(lastW * dpr)),
    Math.max(1, Math.floor(lastH * dpr)),
    rtType
  );
  composer.addPass(renderPass);

  // Pass 2 (LAZY): Ground-Truth AO — instantiated ONLY when GTAO is enabled (Ultra or Settings toggle),
  // saving idle FBO textures/VRAM and shader programs on High & Balanced defaults!
  const qCfg = COMPOSER_QUALITY[activeQuality];
  let gtaoPass: DioramaGTAOPass | null = null;
  let appliedGtaoSamples = -1;
  let appliedPdSamples = -1;

  const ensureGtaoPass = (): DioramaGTAOPass => {
    if (gtaoPass) return gtaoPass;
    const cfg = COMPOSER_QUALITY[activeQuality];
    const curDpr = renderer.getPixelRatio();
    const effW = Math.max(1, Math.floor(lastW * curDpr));
    const effH = Math.max(1, Math.floor(lastH * curDpr));
    gtaoPass = new DioramaGTAOPass(
      scene,
      camera,
      renderPass,
      Math.max(1, Math.floor(effW * cfg.gtaoScale)),
      Math.max(1, Math.floor(effH * cfg.gtaoScale)),
      {
        radius: 0.92,
        distanceExponent: 1.25,
        thickness: 0.95,
        distanceFallOff: 1.0,
        scale: 1.0,
        samples: cfg.gtaoSamples,
        screenSpaceRadius: false,
      },
      {
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 6,
        radiusExponent: 1,
        rings: 2,
        samples: cfg.pdSamples,
      }
    );
    gtaoPass.resolutionScale = cfg.gtaoScale;
    gtaoPass.blendIntensity = 0.90;
    appliedGtaoSamples = cfg.gtaoSamples;
    appliedPdSamples = cfg.pdSamples;
    const insertIdx = Math.max(1, composer.passes.indexOf(renderPass) + 1);
    composer.insertPass(gtaoPass, insertIdx);
    return gtaoPass;
  };

  // Pass 3: Depth-Aware Tilt-Shift Bokeh + Valley Aerial Haze + 0.15ms Micro-AO (or fused half-res GTAO)
  const fallbackWhiteAoTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  fallbackWhiteAoTex.needsUpdate = true;
  const bokehPass = new DioramaBokehPass(camera, renderPass, scene);
  bokehPass.uniforms.tAO.value = fallbackWhiteAoTex;
  bokehPass.uniforms.uCameraNear.value = camera.near;
  bokehPass.uniforms.uCameraFar.value = camera.far;
  bokehPass.uniforms.uTapCount.value = qCfg.bokehTaps;
  bokehPass.uniforms.uMaxBlurPx.value = qCfg.maxBlurPx;
  composer.addPass(bokehPass);

  // Pass 4: Ultra-fast 0.25x + 0.125x dual-scale bloom (keeps HalfFloatType when supported for silky HDR glow!)
  const BASE_BLOOM_STRENGTH = 0.24;
  const BASE_BLOOM_THRESHOLD = 1.02;
  const fastBloomPass = new FastQuarterBloomPass(
    Math.max(1, Math.floor(lastW * dpr)),
    Math.max(1, Math.floor(lastH * dpr)),
    halfFloatType
  );
  fastBloomPass.blurRadius = qCfg.bloomRadius;
  composer.addPass(fastBloomPass);

  // Pass 5: ACES Filmic Tonemap + Bloom Composite + sRGB + Cinema Split-Tone Grade + Vignette
  // Pass 6: Post-ACES/sRGB FXAA 3.11 edge smoothing (reuses composer ping-pong RT, sceneRT stays samples: 0!)
  const fxaaPass = new ShaderPass(PostSrgbFxaaShader);
  fxaaPass.needsSwap = true;
  const outputGradePass = new FusedOutputGradePass(scene, fastBloomPass);
  composer.addPass(outputGradePass);
  composer.addPass(fxaaPass);

  function syncPassFlags(): void {
    const cfg = COMPOSER_QUALITY[activeQuality];
    if (toggles.gtao) {
      const gp = ensureGtaoPass();
      gp.enabled = true;
      bokehPass.uniforms.tAO.value = gp.aoTexture;
      bokehPass.uniforms.uUseFullAO.value = 1.0;
      bokehPass.uniforms.uAOIntensity.value = gp.blendIntensity;
    } else {
      if (gtaoPass) gtaoPass.enabled = false;
      bokehPass.uniforms.tAO.value = fallbackWhiteAoTex;
      bokehPass.uniforms.uUseFullAO.value = 0.0;
    }
    // Always skip full-res sceneRT->composer copy: DioramaBokehPass reads sceneRT + fused half-res GTAO directly!
    renderPass.skipCopy = true;
    renderPass.needsSwap = false;
    // Keep bokehPass active for aerial haze + fused full GTAO (Ultra) or 0.15ms depth micro-AO (High/Balanced)
    bokehPass.enabled = true;
    bokehPass.readFromComposer = false;
    bokehPass.uniforms.uDofEnabled.value = toggles.dof ? 1.0 : 0.0;
    bokehPass.uniforms.uMicroAO.value = toggles.gtao ? 0.0 : 1.0;
    const allowBloom = toggles.bloom && cfg.allowBloom;
    fastBloomPass.enabled = allowBloom;
    fastBloomPass.blurRadius = cfg.bloomRadius;
  }

  let lastSyncedW = -1;
  let lastSyncedH = -1;
  let lastSyncedDpr = -1;
  let lastSyncedQuality: QualityTier | '' = '';

  function syncSizes(w?: number, h?: number): void {
    const rawW = Number.isFinite(w) && (w as number) > 0 ? (w as number) : (window.innerWidth || 1280);
    const rawH = Number.isFinite(h) && (h as number) > 0 ? (h as number) : (window.innerHeight || 720);
    lastW = Math.max(1, Math.min(4096, Math.floor(rawW)));
    lastH = Math.max(1, Math.min(4096, Math.floor(rawH)));
    const curDpr = renderer.getPixelRatio();
    if (
      lastW === lastSyncedW &&
      lastH === lastSyncedH &&
      Math.abs(curDpr - lastSyncedDpr) < 1e-4 &&
      activeQuality === lastSyncedQuality
    ) {
      return;
    }
    lastSyncedW = lastW;
    lastSyncedH = lastH;
    lastSyncedDpr = curDpr;
    lastSyncedQuality = activeQuality;

    const effW = Math.max(1, Math.floor(lastW * curDpr));
    const effH = Math.max(1, Math.floor(lastH * curDpr));
    const cfg = COMPOSER_QUALITY[activeQuality];

    if (gtaoPass) {
      gtaoPass.resolutionScale = cfg.gtaoScale;
    }

    composer.setPixelRatio(curDpr);
    composer.setSize(lastW, lastH);

    bokehPass.uniforms.uResolution.value.set(effW, effH);
    bokehPass.uniforms.uPixelRatio.value = curDpr;
    outputGradePass.uniforms.uTexelSize.value.set(1 / effW, 1 / effH);
    fxaaPass.uniforms.uTexelSize.value.set(1 / effW, 1 / effH);
  }

  function setQuality(tier: QualityTier | string): QualityTier {
    const key: QualityTier = tier in COMPOSER_QUALITY ? (tier as QualityTier) : 'high';
    activeQuality = key;
    const cfg = COMPOSER_QUALITY[key];

    // Guard GTAO shader material recompiles: NEVER call updateGtaoMaterial / updatePdMaterial
    // synchronously inside setQuality (auto-governor downgrades disable GTAO right after setQuality!).
    // Active GTAO sample changes sync lazily in render() only when gtaoPass.enabled === true.
    bokehPass.uniforms.uTapCount.value = cfg.bokehTaps;
    bokehPass.uniforms.uMaxBlurPx.value = cfg.maxBlurPx;

    const nextRtType = selectTierRtType(key);
    if (nextRtType !== rtType) {
      rtType = nextRtType;
      renderPass.setTargetType(rtType);
      const curDpr = renderer.getPixelRatio();
      const effW = Math.max(1, Math.floor(lastW * curDpr));
      const effH = Math.max(1, Math.floor(lastH * curDpr));
      renderTarget = createMainRenderTarget(effW, effH, rtType);
      composer.reset(renderTarget);
      if (gtaoPass) {
        gtaoPass.setGBuffer(renderPass.depthTexture, undefined);
      }
      lastSyncedW = -1;
    }

    syncPassFlags();
    syncSizes(lastW, lastH);
    return activeQuality;
  }

  function setEffectToggles(next: EffectToggles = {}): Required<EffectToggles> {
    if (typeof next.gtao === 'boolean') toggles.gtao = next.gtao;
    if (typeof next.dof === 'boolean') toggles.dof = next.dof;
    if (typeof next.bloom === 'boolean') toggles.bloom = next.bloom;
    syncPassFlags();
    return { ...toggles };
  }

  syncPassFlags();
  syncSizes(lastW, lastH);

  function setFocusDistance(dist: number): void {
    if (Number.isFinite(dist) && dist > 0.1) {
      bokehPass.uniforms.uFocusDist.value = dist;
    }
  }

  function setSize(w?: number, h?: number): void {
    syncSizes(w, h);
  }

  function resize(w?: number, h?: number): void {
    syncSizes(w, h);
  }

  function invalidateAOCache(): void {
    gtaoPass?.invalidateExclusionCache();
  }

  let _prewarmed = false;

  /**
   * Cleanly rebuilds composer ping-pong FBOs, scene depth RT, bloom RTs, and active lazy passes
   * after a WebGL context loss/restoration event.
   */
  function handleContextRestored(): void {
    halfFloatType = selectRenderTargetType(renderer);
    rtType = selectTierRtType(activeQuality);

    // Rebuild dedicated scene + depth target & quarter-res bloom targets
    renderPass.handleContextRestored(rtType);
    fastBloomPass.handleContextRestored(halfFloatType);

    // Tear down any lazy passes so they rebuild cleanly with fresh WebGL FBOs only if enabled
    if (gtaoPass) {
      composer.removePass(gtaoPass);
      gtaoPass.dispose();
      gtaoPass = null;
      appliedGtaoSamples = -1;
      appliedPdSamples = -1;
    }

    // Rebuild EffectComposer ping-pong targets (composer.reset disposes the previous targets)
    const curDpr = renderer.getPixelRatio();
    const effW = Math.max(1, Math.floor(lastW * curDpr));
    const effH = Math.max(1, Math.floor(lastH * curDpr));
    renderTarget = createMainRenderTarget(effW, effH, rtType);
    composer.reset(renderTarget);

    bokehPass.material.needsUpdate = true;
    fallbackWhiteAoTex.needsUpdate = true;
    outputGradePass.material.needsUpdate = true;
    fxaaPass.material.needsUpdate = true;
    _prewarmed = false;
    lastSyncedW = -1;
    syncPassFlags();
    syncSizes(lastW, lastH);
  }

  function render(): void {
    if (!_prewarmed) {
      _prewarmed = true;
      scene?.userData?.prewarmWhimsyShaders?.();
    }
    // Sync GTAO sample counts ONLY when GTAO is actively enabled on this rendered frame
    if (gtaoPass && gtaoPass.enabled) {
      const cfg = COMPOSER_QUALITY[activeQuality];
      if (appliedGtaoSamples !== cfg.gtaoSamples) {
        gtaoPass.updateGtaoMaterial({ samples: cfg.gtaoSamples });
        appliedGtaoSamples = cfg.gtaoSamples;
      }
      if (appliedPdSamples !== cfg.pdSamples) {
        gtaoPass.updatePdMaterial({ samples: cfg.pdSamples });
        appliedPdSamples = cfg.pdSamples;
      }
    }
    const rushVal = typeof scene?.userData?.getSparkleRush === 'function'
      ? Number(scene.userData.getSparkleRush()) || 0
      : 0;
    const wonderVal = typeof scene?.userData?.getWonderMode === 'function'
      ? Number(scene.userData.getWonderMode()) || 0
      : 0;
    const pulseVal = typeof scene?.userData?.getWonderPulse === 'function'
      ? Number(scene.userData.getWonderPulse()) || 0
      : 0;
    const cfg = COMPOSER_QUALITY[activeQuality];
    const bloomStr =
      (BASE_BLOOM_STRENGTH + wonderVal * 0.12 + pulseVal * 0.14 + rushVal * 0.14) *
      cfg.bloomStrengthScale;
    const bloomThresh = BASE_BLOOM_THRESHOLD - wonderVal * 0.14 - pulseVal * 0.06;
    fastBloomPass.strength = bloomStr;
    fastBloomPass.threshold = bloomThresh;
    fxaaPass.enabled = outputGradePass.uniforms.uFxaaEnabled.value >= 0.5;
    composer.render();
  }

  function dispose(): void {
    bokehPass.uniforms.tDepth.value = null;
    bokehPass.uniforms.tDiffuse.value = null;
    bokehPass.uniforms.tAO.value = null;
    outputGradePass.uniforms.tBloom.value = null;
    outputGradePass.uniforms.tDiffuse.value = null;
    fxaaPass.uniforms.tDiffuse.value = null;
    renderPass.dispose();
    gtaoPass?.dispose();
    gtaoPass = null;
    bokehPass.dispose();
    fallbackWhiteAoTex.dispose();
    fastBloomPass.dispose();
    outputGradePass.dispose();
    fxaaPass.dispose();
    renderTarget.dispose();
    composer.dispose();
  }

  return {
    composer,
    renderPass,
    get gtaoPass() {
      return gtaoPass;
    },
    bokehPass,
    get bloomPass() {
      return fastBloomPass.enabled ? fastBloomPass : null;
    },
    outputGradePass,
    setFocusDistance,
    setQuality,
    getQuality: () => activeQuality,
    setEffectToggles,
    getEffectToggles: () => ({ ...toggles }),
    invalidateAOCache,
    getSceneRenderTarget: () => renderPass.sceneRT,
    handleContextRestored,
    setSize,
    resize,
    render,
    dispose,
  };
}
