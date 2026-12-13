import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { QualityTier } from '../level/types';

/**
 * High-performance Pixar miniature diorama post-processing pipeline:
 * 1. RenderPass -> HalfFloat HDR buffer
 * 2. DioramaGTAOPass -> half-res (0.5x) on High/Balanced, full-res on Ultra, with
 *    cached AO-exclusion list (zero per-frame scene.traverse!) and fast depth-only
 *    bypass when GTAO is toggled off while DoF remains enabled.
 * 3. DioramaBokehPass -> 8/12/16-tap concentric golden-angle Vogel disc macro bokeh
 *    + mood-aware valley aerial haze reading GTAO's disjoint G-buffer depth texture.
 * 4. UnrealBloomPass -> delicate sunlit highlight glow.
 * 5. Fused OutputGradePass -> ACES Filmic tonemapping + linear->sRGB + cinema
 *    warm/cool split-tone + micro S-curve + macro vignette in a SINGLE pass!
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
  renderPass: RenderPass;
  gtaoPass: GTAOPass;
  bokehPass: ShaderPass;
  bloomPass: UnrealBloomPass;
  outputGradePass: ShaderPass;
  setFocusDistance: (dist: number) => void;
  setQuality: (tier: QualityTier | string) => QualityTier;
  getQuality: () => QualityTier;
  setEffectToggles: (next?: EffectToggles) => Required<EffectToggles>;
  getEffectToggles: () => Required<EffectToggles>;
  invalidateAOCache: () => void;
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
}

const COMPOSER_QUALITY: Record<QualityTier, ComposerQualityConfig> = {
  ultra: { gtaoScale: 1.0, gtaoSamples: 14, pdSamples: 12, bokehTaps: 16, maxBlurPx: 4.4 },
  high: { gtaoScale: 0.5, gtaoSamples: 10, pdSamples: 8, bokehTaps: 12, maxBlurPx: 3.8 },
  balanced: { gtaoScale: 0.5, gtaoSamples: 6, pdSamples: 6, bokehTaps: 8, maxBlurPx: 3.0 },
};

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
    uMaxBlurDist: { value: 24.0 },
    uMaxBlurPx: { value: 3.8 },
    uTapCount: { value: 12 },
    uDofEnabled: { value: 1.0 },
    uHazeColor: { value: new THREE.Color('#9ED8FF') },
    uHazeStart: { value: 2.8 },
    uHazeRange: { value: 28.0 },
    uHazeStrength: { value: 0.38 },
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
    uniform float uMaxBlurDist;
    uniform float uMaxBlurPx;
    uniform int uTapCount;
    uniform float uDofEnabled;
    uniform vec3 uHazeColor;
    uniform float uHazeStart;
    uniform float uHazeRange;
    uniform float uHazeStrength;

    varying vec2 vUv;

    float linearizeDepth(float rawDepth) {
      float zNdc = rawDepth * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) /
        (uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear));
    }

    float computeCoC(float rawDepth, float zEye) {
      if (rawDepth >= 0.9999) {
        return 0.85;
      }
      float behind = zEye - uFocusDist;
      if (behind <= uDeadZone) {
        return 0.0;
      }
      float t = clamp((behind - uDeadZone) / max(0.001, uMaxBlurDist - uDeadZone), 0.0, 1.0);
      return smoothstep(0.0, 1.0, t);
    }

    vec3 applyValleyAerialHaze(vec3 col, float rawDepth, float zEye, vec2 uv) {
      if (rawDepth >= 0.9999) {
        return col;
      }
      float behind = zEye - uFocusDist;
      if (behind <= uHazeStart) {
        return col;
      }
      float t = clamp((behind - uHazeStart) / max(0.001, uHazeRange), 0.0, 1.0);
      float distCurve = pow(t, 0.72);
      float valleyBoost = mix(1.32, 0.14, smoothstep(0.08, 0.76, uv.y));
      float hazeAmt = clamp(distCurve * valleyBoost * uHazeStrength, 0.0, 0.56);
      return mix(col, uHazeColor, hazeAmt);
    }

    void main() {
      vec4 centerSample = texture2D(tDiffuse, vUv);
      float centerRaw = texture2D(tDepth, vUv).r;
      float centerZ = linearizeDepth(centerRaw);
      float centerCoc = computeCoC(centerRaw, centerZ) * uDofEnabled;

      vec3 centerColor = applyValleyAerialHaze(centerSample.rgb, centerRaw, centerZ, vUv);

      if (centerCoc <= 0.002) {
        gl_FragColor = vec4(centerColor, centerSample.a);
        return;
      }

      // 16-tap concentric golden-angle Vogel spiral disc (supports 8/12/16 taps dynamically)
      vec2 disc[16];
      disc[0]  = vec2( 0.176777,  0.000000);
      disc[1]  = vec2(-0.225753,  0.206905);
      disc[2]  = vec2( 0.034555, -0.393779);
      disc[3]  = vec2( 0.309561,  0.350600);
      disc[4]  = vec2(-0.525690, -0.069546);
      disc[5]  = vec2( 0.440894, -0.386416);
      disc[6]  = vec2(-0.072531,  0.633159);
      disc[7]  = vec2(-0.422792, -0.538509);
      disc[8]  = vec2( 0.720497,  0.110218);
      disc[9]  = vec2(-0.625878,  0.449438);
      disc[10] = vec2( 0.145531, -0.802793);
      disc[11] = vec2( 0.491016,  0.692441);
      disc[12] = vec2(-0.869619, -0.179546);
      disc[13] = vec2( 0.768416, -0.517737);
      disc[14] = vec2(-0.221601,  0.927756);
      disc[15] = vec2(-0.548063, -0.818007);

      vec2 blurRadiusUv = (centerCoc * uMaxBlurPx * uPixelRatio) / max(uResolution, vec2(1.0));

      vec3 accum = centerColor;
      float totalWeight = 1.0;

      for (int i = 0; i < 16; i++) {
        if (i >= uTapCount) break;
        vec2 tapUv = clamp(vUv + disc[i] * blurRadiusUv, vec2(0.001), vec2(0.999));
        float tapRaw = texture2D(tDepth, tapUv).r;
        float tapZ = linearizeDepth(tapRaw);
        float tapCoc = computeCoC(tapRaw, tapZ);

        float fgGuard = smoothstep(0.02, 0.22, tapCoc);
        if (fgGuard <= 0.001) continue;

        vec3 tapCol = texture2D(tDiffuse, tapUv).rgb;
        tapCol = applyValleyAerialHaze(tapCol, tapRaw, tapZ, tapUv);

        float luma = dot(tapCol, vec3(0.2126, 0.7152, 0.0722));
        float w = fgGuard * (1.0 + clamp(luma * 0.28, 0.0, 0.55));

        accum += tapCol * w;
        totalWeight += w;
      }

      vec3 finalColor = accum / max(totalWeight, 0.0001);
      gl_FragColor = vec4(finalColor, centerSample.a);
    }
  `,
};

/**
 * Fused ACES Filmic Tonemap + Linear->sRGB + Cinema Warm/Cool Split-Tone +
 * Macro Vignette shader (replaces OutputPass + separate CinemaGradePass, saving
 * one full-resolution HalfFloat FBO read/write every frame!).
 */
const FusedOutputGradeShader = {
  name: 'DioramaFusedOutputGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uExposure: { value: 1.04 },
    uShadowTint: { value: new THREE.Vector3(0.955, 0.985, 1.045) },
    uHighlightTint: { value: new THREE.Vector3(1.032, 1.008, 0.962) },
    uSaturation: { value: 1.05 },
    uVignetteStrength: { value: 0.14 },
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
    uniform float uExposure;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uSaturation;
    uniform float uVignetteStrength;
    varying vec2 vUv;

    // Exact Three.js ACESFilmicToneMapping (Stephen Hill RRT + ODT fit)
    vec3 dioramaRrtOdtFit(vec3 v) {
      vec3 a = v * (v + 0.0245786) - 0.000090537;
      vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
      return a / b;
    }

    vec3 dioramaAcesFilmic(vec3 color) {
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
      color *= uExposure / 0.6;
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
      vec3 col = dioramaLinearToSrgb(dioramaAcesFilmic(max(texel.rgb, vec3(0.0))));

      // Gentle filmic S-curve micro-contrast
      vec3 sCurve = col * col * (3.0 - 2.0 * col);
      col = mix(col, sCurve, 0.11);

      // Mood-aware warm-highlight / cool-shadow split-tone
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(uShadowTint, uHighlightTint, smoothstep(0.18, 0.82, luma));

      // Subtle saturation polish
      float lumaAfter = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lumaAfter), col, uSaturation);

      // Delicate miniature macro-lens vignette
      vec2 centered = (vUv - 0.5) * vec2(1.12, 1.0);
      float vig = 1.0 - smoothstep(0.46, 0.98, length(centered)) * uVignetteStrength;
      col *= vig;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
    }
  `,
};

/**
 * Optimized Ground-Truth AO pass:
 * - Caches AO-excluded scene objects (eliminates per-frame double scene.traverse!)
 * - Supports half-resolution (0.5x) AO rendering independently of main FBO size
 * - Supports depth-only pass-through when GTAO is toggled off while DoF is on
 * - Skips redundant shadow-map re-renders during G-buffer pass
 */
class DioramaGTAOPass extends GTAOPass {
  private _excludedObjects: THREE.Object3D[] = [];
  private _excludedVisState: boolean[] = [];
  private _cacheFrame = -999;
  private _frameCounter = 0;
  private _cachedChildCount = -1;
  resolutionScale = 1.0;
  aoEnabled = true;
  depthNeeded = true;

  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    width?: number,
    height?: number,
    parameters?: Record<string, unknown>,
    aoParameters?: Record<string, unknown>,
    pdParameters?: Record<string, unknown>
  ) {
    super(scene, camera, width, height, parameters);
    if (aoParameters) this.updateGtaoMaterial(aoParameters);
    if (pdParameters) this.updatePdMaterial(pdParameters);
  }

  invalidateExclusionCache(): void {
    this._cacheFrame = -999;
    this._cachedChildCount = -1;
  }

  private _refreshExclusionCache(): void {
    const childCount = this.scene.children.length;
    if (childCount === this._cachedChildCount && this._frameCounter - this._cacheFrame < 90) {
      return;
    }
    this._excludedObjects.length = 0;
    this.scene.traverse((obj: any) => {
      if (obj.isPoints || obj.isLine || obj.isSprite || obj.userData?.excludeFromAO) {
        this._excludedObjects.push(obj);
      }
    });
    this._cachedChildCount = childCount;
    this._cacheFrame = this._frameCounter;
  }

  overrideVisibility(): void {
    this._refreshExclusionCache();
    this._excludedVisState.length = this._excludedObjects.length;
    for (let i = 0; i < this._excludedObjects.length; i++) {
      const obj = this._excludedObjects[i];
      this._excludedVisState[i] = obj.visible;
      obj.visible = false;
    }
  }

  restoreVisibility(): void {
    for (let i = 0; i < this._excludedObjects.length; i++) {
      this._excludedObjects[i].visible = this._excludedVisState[i];
    }
  }

  override setSize(width: number, height: number): void {
    const scaledW = Math.max(1, Math.floor(width * this.resolutionScale));
    const scaledH = Math.max(1, Math.floor(height * this.resolutionScale));
    super.setSize(scaledW, scaledH);
    const dt = (this as any).depthTexture;
    if (dt?.image) {
      dt.image.width = scaledW;
      dt.image.height = scaledH;
    }
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    this._frameCounter++;
    const prevAutoUpdate = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    try {
      if (!this.aoEnabled) {
        const self = this as any;
        // GTAO disabled, but still refresh depth buffer cleanly if DoF/haze is enabled
        if (this.depthNeeded && self._renderGBuffer) {
          this.overrideVisibility();
          self.renderOverride(renderer, self.normalMaterial, self.normalRenderTarget, 0x7777ff, 1.0);
          this.restoreVisibility();
        }
        // Pass diffuse straight through without running AO or PD denoise shaders
        self.copyMaterial.uniforms.tDiffuse.value = readBuffer.texture;
        self.copyMaterial.blending = THREE.NoBlending;
        self.renderPass(renderer, self.copyMaterial, this.renderToScreen ? null : writeBuffer);
        return;
      }
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      renderer.shadowMap.autoUpdate = prevAutoUpdate;
    }
  }
}

class DioramaBokehPass extends ShaderPass {
  private _camera: THREE.PerspectiveCamera;
  private _gtaoPass: DioramaGTAOPass;
  private _scene: THREE.Scene;

  constructor(camera: THREE.PerspectiveCamera, gtaoPass: DioramaGTAOPass, scene: THREE.Scene) {
    super(DioramaBokehShader);
    this._camera = camera;
    this._gtaoPass = gtaoPass;
    this._scene = scene;
    this.needsSwap = true;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    this.uniforms.tDepth.value = (this._gtaoPass as any).depthTexture;
    this.uniforms.uCameraNear.value = this._camera.near;
    this.uniforms.uCameraFar.value = this._camera.far;

    const preset = this._scene?.userData?.lightingPreset;
    if (preset?.hazeColor) {
      this.uniforms.uHazeColor.value.set(preset.hazeColor);
    }

    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}

class FusedOutputGradePass extends ShaderPass {
  private _scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    super(FusedOutputGradeShader);
    this._scene = scene;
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
    const grade = this._scene?.userData?.lightingPreset?.grade;
    if (grade) {
      this.uniforms.uShadowTint.value.set(...grade.shadowTint);
      this.uniforms.uHighlightTint.value.set(...grade.highlightTint);
      this.uniforms.uSaturation.value = grade.saturation;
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
  const toggles: Required<EffectToggles> = { gtao: true, dof: true, bloom: true };

  const size = renderer.getSize(new THREE.Vector2());
  const dpr = renderer.getPixelRatio();
  let lastW = Math.max(1, Math.floor(size.x || 1280));
  let lastH = Math.max(1, Math.floor(size.y || 720));

  const renderTarget = new THREE.WebGLRenderTarget(lastW, lastH, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples: 0,
  });

  const composer = new EffectComposer(renderer, renderTarget);

  // Pass 1: Scene Color
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // Pass 2: Optimized Ground-Truth AO (half-res on High/Balanced, full-res on Ultra)
  const qCfg = COMPOSER_QUALITY[activeQuality];
  const gtaoPass = new DioramaGTAOPass(
    scene,
    camera,
    Math.max(1, Math.floor(lastW * dpr * qCfg.gtaoScale)),
    Math.max(1, Math.floor(lastH * dpr * qCfg.gtaoScale)),
    undefined,
    {
      radius: 0.48,
      distanceExponent: 1.8,
      thickness: 0.8,
      distanceFallOff: 1.0,
      scale: 1.0,
      samples: qCfg.gtaoSamples,
      screenSpaceRadius: false,
    },
    {
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 6,
      radiusExponent: 1,
      rings: 2,
      samples: qCfg.pdSamples,
    }
  );
  gtaoPass.resolutionScale = qCfg.gtaoScale;
  gtaoPass.blendIntensity = 0.88;
  composer.addPass(gtaoPass);

  // Pass 3: Depth-Aware Tilt-Shift Bokeh + Valley Aerial Haze
  const bokehPass = new DioramaBokehPass(camera, gtaoPass, scene);
  bokehPass.uniforms.uCameraNear.value = camera.near;
  bokehPass.uniforms.uCameraFar.value = camera.far;
  bokehPass.uniforms.uTapCount.value = qCfg.bokehTaps;
  bokehPass.uniforms.uMaxBlurPx.value = qCfg.maxBlurPx;
  composer.addPass(bokehPass);

  // Pass 4: Delicate sunlit highlight bloom
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(lastW * dpr)), Math.max(1, Math.floor(lastH * dpr))),
    0.20,
    0.45,
    0.90
  );
  composer.addPass(bloomPass);

  // Pass 5: Fused ACES Filmic Tonemap + sRGB + Cinema Split-Tone Grade + Vignette
  const outputGradePass = new FusedOutputGradePass(scene);
  composer.addPass(outputGradePass);

  function syncPassFlags(): void {
    gtaoPass.aoEnabled = toggles.gtao;
    gtaoPass.depthNeeded = toggles.dof;
    // Skip GTAO pass completely only if BOTH GTAO and DoF are disabled
    gtaoPass.enabled = toggles.gtao || toggles.dof;
    bokehPass.enabled = toggles.dof;
    bokehPass.uniforms.uDofEnabled.value = toggles.dof ? 1.0 : 0.0;
    bloomPass.enabled = toggles.bloom;
  }

  function syncSizes(w?: number, h?: number): void {
    lastW = Math.max(1, Math.floor(w || window.innerWidth || 1280));
    lastH = Math.max(1, Math.floor(h || window.innerHeight || 720));
    const curDpr = renderer.getPixelRatio();
    const effW = Math.max(1, Math.floor(lastW * curDpr));
    const effH = Math.max(1, Math.floor(lastH * curDpr));

    composer.setPixelRatio(curDpr);
    composer.setSize(lastW, lastH);

    bokehPass.uniforms.uResolution.value.set(effW, effH);
    bokehPass.uniforms.uPixelRatio.value = curDpr;
    bloomPass.setSize(effW, effH);
  }

  function setQuality(tier: QualityTier | string): QualityTier {
    const key: QualityTier = tier in COMPOSER_QUALITY ? (tier as QualityTier) : 'high';
    activeQuality = key;
    const cfg = COMPOSER_QUALITY[key];

    gtaoPass.resolutionScale = cfg.gtaoScale;
    gtaoPass.updateGtaoMaterial({ samples: cfg.gtaoSamples });
    gtaoPass.updatePdMaterial({ samples: cfg.pdSamples });
    bokehPass.uniforms.uTapCount.value = cfg.bokehTaps;
    bokehPass.uniforms.uMaxBlurPx.value = cfg.maxBlurPx;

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
    gtaoPass.invalidateExclusionCache();
  }

  function render(): void {
    composer.render();
  }

  function dispose(): void {
    gtaoPass.dispose();
    bokehPass.dispose();
    bloomPass.dispose();
    outputGradePass.dispose();
    composer.dispose();
  }

  return {
    composer,
    renderPass,
    gtaoPass,
    bokehPass,
    bloomPass,
    outputGradePass,
    setFocusDistance,
    setQuality,
    getQuality: () => activeQuality,
    setEffectToggles,
    getEffectToggles: () => ({ ...toggles }),
    invalidateAOCache,
    setSize,
    resize,
    render,
    dispose,
  };
}
