import * as THREE from 'three';

/**
 * Animated 3D Alpine diorama crystal water block & canyon river:
 * - Shared Nano Banana `waterfall_cascade.webp` dual-speed vertical parallax cascade sheet
 *   with instant bright-aqua fallback texture so Frame 0 never renders black
 * - Beer-Lambert optical depth absorption (translucent jewel-turquoise -> deep emerald-teal)
 * - Subtle lateral ripple refraction, wet cliff-edge depth & crisp spillover foam ribbons
 * - Ethereal Act 1 sunlit mist rainbow prism arc (fades smoothly to 0 in Whimsy Mode)
 * - Iridescent magenta-cyan-violet silk aurora currents in Whimsy Mode (Act 3)
 * - Unified cascade water DNA blended subtly across the canyon valley river
 * - `depthWrite: true` so the bokeh/aerial-haze pass treats water as foreground!
 */

const WATERFALL_CASCADE_URL = './textures/waterfall_cascade.webp';

let _cascadeFallbackTex: THREE.DataTexture | null = null;
let _cascadeLoadedTex: THREE.Texture | null = null;
let _cascadeLoadStarted = false;
const _cascadeMaterials = new Set<THREE.ShaderMaterial>();

function getOrCreateCascadeFallback(): THREE.DataTexture {
  if (_cascadeFallbackTex) return _cascadeFallbackTex;
  // Bright luminous jewel-aqua sRGB fallback (#2EC4CF) so Frame-0 water is never black
  const pixel = new Uint8Array([46, 196, 207, 255]);
  const tex = new THREE.DataTexture(pixel, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _cascadeFallbackTex = tex;
  return tex;
}

function releaseCascadeTextureUser(mat: THREE.ShaderMaterial): void {
  if (!_cascadeMaterials.delete(mat)) return;
  if (_cascadeMaterials.size === 0) {
    if (_cascadeLoadedTex) {
      _cascadeLoadedTex.dispose();
      _cascadeLoadedTex = null;
    }
    if (_cascadeFallbackTex) {
      _cascadeFallbackTex.dispose();
      _cascadeFallbackTex = null;
    }
    _cascadeLoadStarted = false;
  }
}

function acquireCascadeTexture(mat: THREE.ShaderMaterial): {
  texture: THREE.Texture;
  loaded: boolean;
} {
  const fallback = getOrCreateCascadeFallback();
  _cascadeMaterials.add(mat);
  mat.addEventListener('dispose', () => {
    releaseCascadeTextureUser(mat);
  });

  if (_cascadeLoadedTex) {
    return { texture: _cascadeLoadedTex, loaded: true };
  }

  if (
    !_cascadeLoadStarted &&
    typeof window !== 'undefined' &&
    typeof Image !== 'undefined'
  ) {
    _cascadeLoadStarted = true;
    try {
      const loader = new THREE.TextureLoader();
      loader.load(
        WATERFALL_CASCADE_URL,
        (tex) => {
          if (_cascadeMaterials.size === 0) {
            tex.dispose();
            _cascadeLoadStarted = false;
            return;
          }
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.anisotropy = 4;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = true;
          tex.needsUpdate = true;
          _cascadeLoadedTex = tex;
          for (const activeMat of _cascadeMaterials) {
            if (activeMat.uniforms?.uCascadeTex) {
              activeMat.uniforms.uCascadeTex.value = tex;
            }
            if (activeMat.uniforms?.uHasCascadeTex) {
              activeMat.uniforms.uHasCascadeTex.value = 1.0;
            }
          }
        },
        undefined,
        () => {
          // Keep bright-aqua fallback silently if texture cannot be fetched
        }
      );
    } catch {
      // Keep bright-aqua fallback in non-browser/test environments
    }
  }

  return { texture: fallback, loaded: false };
}

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uHeight;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormalWorld;
  varying float vWaveHeight;

  float sampleWave(vec2 xz, float t) {
    float w1 = sin(xz.x * 5.2 + t * 2.6 + xz.y * 2.3) * 0.024;
    float w2 = cos(xz.x * 8.4 - t * 3.1 + xz.y * 4.2) * 0.013;
    float w3 = sin((xz.x - xz.y) * 11.2 + t * 4.0) * 0.007;
    return w1 + w2 + w3;
  }

  void main() {
    float t = mod(uTime, 3600.0);
    vec3 pos = position;
    vec4 baseWorld = modelMatrix * vec4(pos, 1.0);

    float normY = clamp(pos.y / max(uHeight, 0.001) + 0.5, 0.0, 1.0);
    float topMask = smoothstep(0.55, 1.0, normY);
    float crestDisp = sampleWave(baseWorld.xz, t);
    pos.y += crestDisp * topMask;

    vec3 n = normal;
    float lipFlat = smoothstep(0.55, 0.95, normal.y);
    if (lipFlat > 0.01) {
      float eps = 0.04;
      float hL = sampleWave(baseWorld.xz - vec2(eps, 0.0), t);
      float hR = sampleWave(baseWorld.xz + vec2(eps, 0.0), t);
      float hD = sampleWave(baseWorld.xz - vec2(0.0, eps), t);
      float hU = sampleWave(baseWorld.xz + vec2(0.0, eps), t);
      vec3 waveGrad = vec3((hL - hR) / (2.0 * eps), 0.0, (hD - hU) / (2.0 * eps));
      n = normalize(n + waveGrad * lipFlat);
    }

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos.xyz;
    vLocalPos = pos;
    vNormalWorld = normalize(mat3(modelMatrix) * n);
    vWaveHeight = crestDisp;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWidth;
  uniform float uHeight;
  uniform float uDepth;
  uniform vec3 uShallowColor;
  uniform vec3 uDeepColor;
  uniform vec3 uFoamColor;
  uniform vec3 uSkyColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunTint;
  uniform float uWonderMix;
  uniform float uRainbowStrength;
  uniform sampler2D uCascadeTex;
  uniform float uHasCascadeTex;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormalWorld;
  varying float vWaveHeight;

  void main() {
    float t = mod(uTime, 3600.0);
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float isTopFace = smoothstep(0.25, 0.85, N.y);
    float isFrontFace = smoothstep(0.20, 0.85, N.z);
    float isSideFace = smoothstep(0.45, 0.85, abs(N.x));
    float lipArch = smoothstep(0.18, 0.72, N.y) * smoothstep(0.18, 0.72, N.z);
    float distTop = max(uHeight * 0.5 - vLocalPos.y, 0.0);
    float halfW = max(uWidth * 0.5, 0.05);
    float halfD = max(uDepth * 0.5, 0.05);
    float distEdgeX = halfW - abs(vLocalPos.x);
    float distFrontZ = halfD - vLocalPos.z;
    float wonder = clamp(uWonderMix, 0.0, 1.0);

    // 1. Crystal-clear glassy Beer-Lambert optical absorption (rich jewel-teal -> luminous turquoise;
    //    shifting smoothly into deep midnight-sapphire #061038 in Whimsy so emissive silk threads sing!)
    vec3 shallowCol = mix(uShallowColor, vec3(0.016, 0.072, 0.24), wonder * 0.94);
    vec3 midEmerald = mix(vec3(0.008, 0.165, 0.245), vec3(0.009, 0.028, 0.145), wonder * 0.95);
    vec3 deepCol = mix(uDeepColor, vec3(0.004, 0.011, 0.078), wonder * 0.96);
    vec3 absorption = exp(-distTop * vec3(2.65, 1.08, 0.58));
    float shallowT = clamp(absorption.g * 0.64 + absorption.r * 0.36, 0.0, 1.0);
    vec3 waterCol = mix(deepCol, midEmerald, smoothstep(0.04, 0.54, shallowT));
    waterCol = mix(waterCol, shallowCol, smoothstep(0.48, 0.98, shallowT));

    // 2. Dual-speed vertical parallax sampling of the Nano Banana crystal waterfall_cascade.webp sheet
    //    blended smoothly across the curved spillover lip normals!
    float latRippleA = sin(vWorldPos.y * 5.6 + t * 3.4 + vWorldPos.x * 4.2) * 0.016;
    float latRippleB = cos(vWorldPos.y * 8.2 - t * 4.1 + vWorldPos.x * 6.4) * 0.010;
    float xUvBase = vLocalPos.x * 0.54 + 0.5 + vWorldPos.x * 0.09;
    vec2 cascUvA = vec2(xUvBase + latRippleA, vWorldPos.y * 0.44 + t * 0.96);
    vec2 cascUvB = vec2(xUvBase * 1.38 + 0.31 - latRippleB, vWorldPos.y * 0.64 + t * 0.64);
    vec3 cascSampleA = texture2D(uCascadeTex, cascUvA).rgb;
    vec3 cascSampleB = texture2D(uCascadeTex, cascUvB).rgb;
    vec3 cascBlend = mix(cascSampleB, cascSampleA, 0.64);

    // Top stream flows forward (+Z toward the waterfall spillover lip) using the same crystal sheet
    vec2 topUvA = vec2(xUvBase + latRippleA * 0.65, -vWorldPos.z * 0.56 + t * 0.46);
    vec2 topUvB = vec2(xUvBase * 1.28 + 0.42 - latRippleB * 0.5, -vWorldPos.z * 0.42 + t * 0.31);
    vec3 topCasc = mix(texture2D(uCascadeTex, topUvB).rgb, texture2D(uCascadeTex, topUvA).rgb, 0.62);

    float lumaA = dot(cascSampleA, vec3(0.2126, 0.7152, 0.0722));
    float lumaB = dot(cascSampleB, vec3(0.2126, 0.7152, 0.0722));
    float lumaTop = dot(topCasc, vec3(0.2126, 0.7152, 0.0722));
    float cascFoamFront = smoothstep(0.16, 0.62, lumaA * 0.66 + lumaB * 0.34) * uHasCascadeTex;
    float cascSparkFront = smoothstep(0.42, 0.80, max(lumaA, lumaB * 0.90)) * uHasCascadeTex;
    float cascFoamTop = smoothstep(0.22, 0.66, lumaTop) * uHasCascadeTex;

    // Enrich Beer-Lambert water body with the real NB crystal cascade jewel-turquoise texture in daylight,
    // while keeping Whimsy base deep midnight-sapphire (#061038) so crisp silk threads pop without milky washout!
    vec3 dayCascadeTint = cascBlend * vec3(0.44, 0.82, 0.92);
    vec3 whimsyCascadeTint = cascBlend * vec3(0.04, 0.08, 0.28);
    vec3 gradedCascade = mix(dayCascadeTint, whimsyCascadeTint, wonder * 0.96);
    float frontTexWeight = isFrontFace * (0.74 * uHasCascadeTex + 0.10) * (1.0 - wonder * 0.90);
    waterCol = mix(waterCol, mix(waterCol * 0.56 + gradedCascade * 0.76, gradedCascade, 0.46), frontTexWeight);

    // Subtle crystal flow veins across the top pool stream & curved lip
    vec3 gradedTopCasc = mix(topCasc * vec3(0.58, 0.88, 0.96), topCasc * vec3(0.05, 0.10, 0.32), wonder * 0.94);
    float topTexWeight = isTopFace * (0.44 * uHasCascadeTex + 0.08) * (1.0 - wonder * 0.88);
    waterCol = mix(waterCol, mix(waterCol, gradedTopCasc, 0.46), topTexWeight);

    // 3. Wet cliff-edge dark-teal absorption along terracotta brick walls & side faces
    float refractWobble = sin(vWorldPos.y * 11.0 - t * 3.6 + vWorldPos.x * 6.8) * 0.024;
    float wetWallDist = max(distEdgeX + refractWobble, 0.0);
    float submergedCliff = clamp(
      (1.0 - smoothstep(0.0, 0.26, wetWallDist)) * smoothstep(0.02, 0.22, distTop) + isSideFace * 0.75,
      0.0,
      1.0
    );
    vec3 wetClayRefract = mix(vec3(0.008, 0.068, 0.115), vec3(0.006, 0.014, 0.090), wonder);
    waterCol = mix(waterCol, wetClayRefract, clamp(submergedCliff * 0.72 * max(isFrontFace, isSideFace), 0.0, 0.76));
    // Subtle translucent emerald-aqua depth glow peeking beneath the spillover lip
    float midGlowMask = smoothstep(0.10, 0.42, distTop) * (1.0 - smoothstep(0.68, 1.25, distTop)) * isFrontFace;
    vec3 depthGlowCol = mix(vec3(0.03, 0.46, 0.56), vec3(0.04, 0.14, 0.52), wonder);
    waterCol += depthGlowCol * midGlowMask * (0.12 + 0.10 * (1.0 - cascFoamFront)) * (1.0 - wonder * 0.45);

    // 4. Shimmering iridescent magenta-cyan-violet silk aurora threads over midnight sapphire in Whimsy Mode
    float flowY = vWorldPos.y * 1.65 + t * 3.8;
    float swayA = sin(flowY * 1.25 + vWorldPos.x * 2.2) * 0.30;
    float sheetSurge = 0.74 + 0.26 * sin(vWorldPos.y * 2.3 + t * 5.2 + vWorldPos.x * 1.5);
    float cascadeDepthFade = smoothstep(0.0, 0.05, distTop) * (1.0 - smoothstep(1.15, 3.6, distTop) * 0.22);

    float auroraCoord = (vLocalPos.x / halfW) * 2.4 + vWorldPos.x * 1.05 + swayA * 1.15 + sin(vWorldPos.y * 1.8 + t * 1.3) * 0.26;
    float auroraBandA = 0.5 + 0.5 * sin(auroraCoord + t * 0.92);
    float auroraBandB = 0.5 + 0.5 * cos(auroraCoord * 1.65 - t * 0.74 + vWorldPos.y * 0.85);
    vec3 auroraCyan = mix(vec3(0.12, 0.95, 1.00), vec3(0.22, 0.82, 1.00), auroraBandB);
    vec3 auroraMagentaViolet = mix(vec3(0.58, 0.28, 1.00), vec3(0.96, 0.28, 0.90), auroraBandB);
    vec3 iridTint = mix(auroraCyan, auroraMagentaViolet, smoothstep(0.20, 0.80, auroraBandA));

    float fineLace = 0.5 + 0.5 * sin(vWorldPos.x * 34.0 + swayA * 1.5 - vWorldPos.y * 3.2 - t * 5.2);
    float microSpark = smoothstep(0.76, 0.95, fineLace) * sheetSurge * (0.30 + 0.70 * cascFoamFront);
    vec3 specRibbonCol = mix(vec3(0.96, 1.00, 1.00), iridTint, wonder * 0.92);
    float dayThreadBoost = cascSparkFront * 0.32 + microSpark * 0.22;
    float silkThreads = pow(clamp(cascFoamFront, 0.0, 1.0), 2.2);
    float silkSparks = pow(clamp(cascSparkFront, 0.0, 1.0), 1.8);
    float crispSilk = smoothstep(0.24, 0.86, silkThreads);
    float whimsyThreadBoost = (crispSilk * 0.62 + silkSparks * 0.46 + microSpark * 0.28) * (0.85 + 0.30 * sheetSurge);
    waterCol += specRibbonCol * mix(dayThreadBoost, whimsyThreadBoost, wonder) * cascadeDepthFade * max(isFrontFace, lipArch * 0.75);

    if (wonder > 0.002) {
      float silkWave = 0.5 + 0.5 * sin(vWorldPos.x * 10.2 + swayA * 1.35 + t * 1.15 + cascFoamFront * 2.4);
      float silkFlow = clamp(crispSilk * 0.78 + 0.18 * pow(silkWave, 2.8), 0.0, 1.0);
      vec3 auroraCascadeCol = mix(iridTint * 0.95, vec3(0.92, 0.36, 1.02), silkSparks * 0.55);
      waterCol += auroraCascadeCol * (silkFlow * 0.54 * cascadeDepthFade * isFrontFace * wonder);

      float poolSilk = 0.5 + 0.5 * sin(vWorldPos.x * 4.4 + vWorldPos.z * 3.4 + t * 1.35);
      float poolThread = smoothstep(0.18, 0.82, pow(clamp(cascFoamTop * 0.78 + poolSilk * 0.30, 0.0, 1.0), 2.2));
      vec3 poolAurora = mix(vec3(0.14, 0.84, 1.0), vec3(0.84, 0.30, 0.98), poolSilk);
      waterCol += poolAurora * (poolThread * 0.44 * isTopFace * wonder);
    }

    // 5. Layered aqua caustics on top pool + frothy lower plunge-spray mist billowing along the base
    float warpA = sin(vWorldPos.y * 4.4 + t * 3.0 + vWorldPos.x * 3.6) * 0.42;
    float rib1 = 1.0 - abs(sin(vWorldPos.x * 7.6 + warpA + t * 1.9 + vWorldPos.z * 3.4));
    float rib2 = 1.0 - abs(sin((vWorldPos.x * 5.4 + vWorldPos.y * 3.2) + t * 3.9 + vWorldPos.z * 4.2));
    float causticNet = smoothstep(0.60, 0.94, rib1 * rib2);

    vec2 refractedXZ = vWorldPos.xz - V.xz * 0.14;
    float deepRib1 = 1.0 - abs(sin(refractedXZ.x * 6.2 - t * 1.55 + refractedXZ.y * 4.8));
    float deepRib2 = 1.0 - abs(cos(refractedXZ.x * 4.4 + t * 2.10 - refractedXZ.y * 6.0));
    float causticDeep = smoothstep(0.58, 0.94, deepRib1 * deepRib2) * smoothstep(0.02, 0.55, shallowT) * isTopFace;

    vec3 causticCol = mix(vec3(0.08, 0.52, 0.62), vec3(0.32, 0.72, 1.0), wonder * 0.75);
    vec3 deepCausticCol = mix(vec3(0.06, 0.62, 0.70), vec3(0.38, 0.86, 1.0), wonder * 0.72);
    waterCol += causticCol * causticNet * (0.14 * isFrontFace + 0.34 * isTopFace) + deepCausticCol * causticDeep * 0.30;

    // Frothy luminous plunge-spray mist billowing cleanly at the lower waterfall base (matching vision_act1_sunlit!)
    // Keeps the mid-cascade jewel-aqua clear so the diagonal rainbow mist prism glows with crisp contrast,
    // then erupts into bubbly white foam clouds right along the lower splash zone!
    float plungeFroth = sin(vWorldPos.x * 16.5 - t * 4.6 + sin(vWorldPos.y * 6.8 + t * 2.1) * 1.05) * 0.5 + 0.5;
    float frothBillow = cos(vWorldPos.x * 11.0 + t * 3.2 - vWorldPos.y * 4.8) * 0.5 + 0.5;
    float foamPuffTex = smoothstep(0.18, 0.78, plungeFroth * 0.54 + frothBillow * 0.28 + cascFoamFront * 0.28);
    float baseWave = sin(vWorldPos.x * 17.0 + t * 5.0) * 0.075 + cos(vWorldPos.x * 10.0 - t * 3.5) * 0.055;
    float baseCollar = smoothstep(uHeight * 0.72 + baseWave, uHeight * 0.96, distTop) * isFrontFace * (0.44 + 0.36 * foamPuffTex) * (1.0 - 0.78 * wonder);
    float lowerSprayPlume = smoothstep(0.72 + baseWave * 0.85, 1.08, distTop) * isFrontFace * (0.34 + 0.52 * foamPuffTex) * (1.0 - 0.84 * wonder);
    float risingMistVeil = smoothstep(0.56 + baseWave * 0.6, 0.98, distTop) * isFrontFace * (0.14 + 0.16 * foamPuffTex) * (1.0 - 0.84 * wonder);
    vec3 plungeCol = mix(vec3(0.97, 0.995, 1.00), vec3(0.03, 0.07, 0.26), wonder * 0.92);
    waterCol = mix(waterCol, plungeCol, clamp(lowerSprayPlume * 0.80 + risingMistVeil * 0.45 + baseCollar * 0.68, 0.0, 0.84));

    float spraySparkle = smoothstep(0.82, 0.97, sin(vWorldPos.x * 32.0 + t * 6.0) * cos(vWorldPos.y * 28.0 - t * 5.2));
    vec3 mistGlowCol = mix(mix(vec3(0.98, 1.0, 1.0), uSunTint, 0.34), iridTint, wonder * 0.80);
    waterCol += mistGlowCol * ((lowerSprayPlume * 0.16 + risingMistVeil * 0.10) * (1.0 - 0.55 * wonder) + spraySparkle * (lowerSprayPlume + cascSparkFront * 0.52) * 0.34);

    // 6. Stylized wrap sunlight & crisp grazing-angle Fresnel sky + Whimsy iridescence
    float ndotl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
    waterCol *= (0.86 + 0.22 * ndotl);

    float ndotv = max(dot(N, V), 0.0);
    float f1 = 1.0 - ndotv;
    float f2 = f1 * f1;
    float fresnel = f2 * f1;
    float fresnelSharp = f2 * f2;
    vec3 skyReflectCol = mix(uSkyColor, iridTint, wonder * 0.58);
    waterCol = mix(waterCol, skyReflectCol, clamp(fresnel * (0.14 + 0.24 * isTopFace), 0.0, 0.34));

    if (wonder > 0.002) {
      vec3 pearlShift = mix(vec3(0.18, 0.94, 0.96), vec3(0.90, 0.34, 1.0), 0.5 + 0.5 * cos(vWorldPos.x * 3.4 - t * 2.1 + ndotv * 4.2));
      waterCol += pearlShift * (fresnel * 0.24 + fresnelSharp * 0.22) * wonder;
    }

    // 7. Crisp spillover lip foam ribbons, organic bank shoreline lace & top-surface ripples
    float bankWobble = sin(vWorldPos.y * 4.8 + vWorldPos.z * 3.8 - t * 2.1) * 0.042
                     + cos(vWorldPos.y * 9.6 - vWorldPos.z * 6.4 + t * 1.5) * 0.022
                     + (cascFoamFront - 0.5) * 0.045;
    float bankEdgeDist = distEdgeX + bankWobble;
    float distBackZ = halfD + vLocalPos.z;
    float backEdgeDist = distBackZ + sin(vWorldPos.x * 7.2 + t * 2.4) * 0.036;

    float foamLace = 0.68 + 0.32 * sin(vWorldPos.z * 19.0 - t * 3.4 + vWorldPos.y * 12.0)
                          * cos(vWorldPos.x * 14.0 + t * 4.1);
    float bankFrothyLace = smoothstep(0.26, 0.84, foamLace * 0.70 + cascFoamFront * 0.38);
    float cornerSoften = smoothstep(0.012, 0.125, bankEdgeDist);
    float edgeBand = (1.0 - smoothstep(0.014, 0.140, bankEdgeDist)) * smoothstep(0.0, 0.038, bankEdgeDist) * bankFrothyLace;
    float backContactFoam = (1.0 - smoothstep(0.012, 0.125, backEdgeDist)) * smoothstep(0.0, 0.035, backEdgeDist) * isTopFace * bankFrothyLace;
    float sideSpray = edgeBand * isFrontFace * (1.0 - smoothstep(0.0, 0.86, distTop)) * (0.72 + 0.28 * sheetSurge);
    float wallFoam = max(max(edgeBand * isTopFace, sideSpray), backContactFoam);

    float lipScallop = sin(vWorldPos.x * 15.0 + t * 4.4) * 0.024
                     + cos(vWorldPos.x * 9.0 - t * 3.2) * 0.016
                     + (cascFoamFront - 0.5) * 0.048;
    float frontLine = isFrontFace * (1.0 - smoothstep(0.020, 0.135 + lipScallop, distTop)) * cornerSoften * (1.0 - wonder * 0.36);
    float lipRibbons = max(isFrontFace, lipArch * 0.85) * smoothstep(0.24, 0.72, cascFoamFront * 0.74 + (0.5 + 0.5 * sin(vWorldPos.x * 22.0 + swayA)) * 0.26)
                     * (1.0 - smoothstep(0.03, 0.38 + 0.24 * cascFoamFront, distTop)) * (0.86 - 0.58 * wonder);
    float topFrontRim = max(isTopFace, lipArch) * (1.0 - smoothstep(0.0, 0.125 + abs(lipScallop), distFrontZ)) * cornerSoften * (0.94 - 0.48 * wonder);
    float crestFoam = smoothstep(0.022, 0.040, vWaveHeight) * isTopFace * (0.72 - 0.34 * wonder);
    float shoreRingWave = sin(bankEdgeDist * 34.0 - t * 4.8 + sin(vWorldPos.z * 5.0) * 0.8);
    float shoreRipples = smoothstep(0.74, 0.93, shoreRingWave) * (1.0 - smoothstep(0.05, 0.34, bankEdgeDist)) * isTopFace * 0.44;
    float texFoamAccent = isFrontFace * smoothstep(0.54, 0.88, cascFoamFront) * (0.36 - 0.24 * wonder);

    float foamMask = clamp(
      max(max(wallFoam, crestFoam), max(max(max(frontLine, lipRibbons), max(topFrontRim, shoreRipples)), texFoamAccent)),
      0.0,
      1.0
    );
    vec3 foamTint = mix(uFoamColor, mix(vec3(0.26, 0.62, 0.98), iridTint, 0.45), wonder * 0.78);
    waterCol = mix(waterCol, foamTint, foamMask * (0.90 - 0.36 * wonder));

    float foamCrestBright = (frontLine * 0.44 + topFrontRim * 0.38 + crestFoam * 0.38) * (0.70 + 0.30 * sheetSurge);
    waterCol += mix(vec3(0.18, 0.18, 0.14), vec3(0.10, 0.16, 0.28), wonder) * foamCrestBright;

    // 8. Glossy cel sun specular band + crisp star-diamond glints on top water & spillover lip
    vec3 H = normalize(L + V);
    float ndoth = max(dot(N, H), 0.0);
    float celSpecSoft = smoothstep(0.84, 0.90, ndoth) * 0.24 * isTopFace;
    float celSpecCrisp = smoothstep(0.952, 0.980, ndoth) * 0.72 * (0.36 + 0.64 * isTopFace);
    float h2 = ndoth * ndoth;
    float h4 = h2 * h2;
    float h8 = h4 * h4;
    float h16 = h8 * h8;
    float smoothGlint = (h16 * h16 * h16) * 0.32 * isFrontFace;
    float fresnelSpec = fresnelSharp * (0.28 + 0.44 * isTopFace) * (0.55 + 0.45 * smoothstep(0.0, 0.036, vWaveHeight + 0.014));

    vec2 spCell = vWorldPos.xz * 3.8 + vec2(t * 0.34, -t * 0.24);
    vec2 spId = floor(spCell);
    vec2 spGv = fract(spCell) - 0.5;
    float spPhase = sin(spId.x * 12.7 + spId.y * 23.1 + t * 4.8) * 0.5 + 0.5;
    float spDiamond = smoothstep(0.20, 0.0, abs(spGv.x) + abs(spGv.y));
    float topStarGlint = spDiamond * smoothstep(0.76, 0.98, spPhase) * smoothstep(0.65, 0.92, isTopFace) * 0.88;

    float lipGlintBand = isFrontFace * (1.0 - smoothstep(0.015, 0.26, distTop));
    float crestSparkleWave = sin(vWorldPos.x * 19.0 + t * 5.2) * cos(vWorldPos.z * 14.0 - t * 3.9);
    float lipTwinkle = sin(vWorldPos.x * 29.0 - t * 6.4) * sin(vWorldPos.y * 20.0 + t * 4.8);
    // Crisp sunlit diamond sparkles catching the curving top spill-lip & upper cascade foam threads
    vec2 lipCell = vec2(vWorldPos.x * 7.5 + t * 0.45, distTop * 9.0 - t * 1.85);
    vec2 lipId = floor(lipCell);
    vec2 lipGv = fract(lipCell) - 0.5;
    float lipPhase = sin(lipId.x * 19.3 + lipId.y * 31.7 + t * 5.4) * 0.5 + 0.5;
    float lipDiamond = smoothstep(0.24, 0.0, abs(lipGv.x) + abs(lipGv.y));
    float lipSunSparkle = lipDiamond * smoothstep(0.74, 0.98, lipPhase) * lipGlintBand * (0.65 + 0.55 * cascFoamFront) * (1.0 - 0.45 * wonder);
    float crestSparkle = smoothstep(0.74, 0.95, crestSparkleWave) * (topFrontRim * 0.82 + fresnel * isTopFace * 0.64) * 0.64
                       + smoothstep(0.76, 0.96, lipTwinkle) * lipGlintBand * 0.58
                       + lipSunSparkle * 0.92;

    vec3 dayGlintCol = mix(vec3(1.0, 0.995, 0.95), uSunTint, 0.48);
    vec3 glintCol = mix(dayGlintCol, mix(vec3(0.78, 0.98, 1.0), vec3(1.0, 0.84, 1.0), 0.5 + 0.5 * sin(vWorldPos.x * 5.0 + t * 3.0)), wonder * 0.72);
    waterCol += glintCol * (celSpecSoft + celSpecCrisp + smoothGlint + fresnelSpec + topStarGlint + crestSparkle);

    // 9. Selective sunlit spray-mist prism driven per instance by uRainbowStrength
    //    (renders softly inside lower spray mist veil rather than stamped across the cascade, fades to 0 in Whimsy).
    float dayRainbowGate = (1.0 - smoothstep(0.0, 0.36, wonder)) * clamp(uRainbowStrength, 0.0, 1.5);
    if (dayRainbowGate > 0.002 && isFrontFace > 0.05) {
      float rbNx = vLocalPos.x / halfW;
      float rbArcCoord = (distTop - 0.86) * 2.15 + rbNx * 0.38 + 0.06 * rbNx * rbNx;
      float rbBand = clamp((rbArcCoord + 0.46) / 0.92, 0.0, 1.0);
      float rbEnvelope = smoothstep(0.0, 0.24, rbBand) * (1.0 - smoothstep(0.76, 1.0, rbBand));

      vec3 cRed = vec3(1.00, 0.24, 0.34);
      vec3 cOrg = vec3(1.00, 0.56, 0.14);
      vec3 cYel = vec3(1.00, 0.94, 0.26);
      vec3 cGrn = vec3(0.26, 0.96, 0.54);
      vec3 cCyn = vec3(0.22, 0.86, 1.00);
      vec3 cVio = vec3(0.72, 0.38, 1.00);
      vec3 prismCol = mix(cRed, cOrg, smoothstep(0.06, 0.26, rbBand));
      prismCol = mix(prismCol, cYel, smoothstep(0.24, 0.43, rbBand));
      prismCol = mix(prismCol, cGrn, smoothstep(0.41, 0.60, rbBand));
      prismCol = mix(prismCol, cCyn, smoothstep(0.58, 0.77, rbBand));
      prismCol = mix(prismCol, cVio, smoothstep(0.75, 0.95, rbBand));

      float rbMistMask = clamp((risingMistVeil * 1.15 + lowerSprayPlume * 0.65) * (0.45 + 0.55 * foamPuffTex), 0.0, 1.0);
      float rbVerticalMask = smoothstep(0.44, 0.72, distTop) * (1.0 - smoothstep(1.12, 1.54, distTop));
      float rbEdgeMask = smoothstep(0.0, 0.08, distEdgeX);
      float rbStrength = clamp(rbEnvelope * rbMistMask * rbVerticalMask * rbEdgeMask * isFrontFace * dayRainbowGate * 0.68, 0.0, 0.72);
      waterCol = mix(waterCol, waterCol * 0.48 + prismCol * 0.92, rbStrength);
      waterCol += prismCol * (rbStrength * (0.20 + 0.16 * foamPuffTex));
    }

    // Translucent crystal body alpha (0.62..0.78) with organic feathered shoreline edge against mossy boulder cheeks
    float edgeAbsorb = clamp(submergedCliff * 0.65 + isSideFace * 0.55 + (1.0 - shallowT) * 0.22 + fresnel * 0.18, 0.0, 1.0);
    float bodyAlpha = mix(0.62, 0.78, edgeAbsorb);
    float alpha = mix(bodyAlpha, 0.95, clamp(foamMask * 0.92 + lowerSprayPlume * 0.75, 0.0, 1.0));
    alpha = clamp(alpha, 0.62, 0.96);

    float bankFade = smoothstep(0.004, 0.068, bankEdgeDist);
    float backFade = mix(1.0, smoothstep(0.004, 0.080, backEdgeDist), isTopFace);
    float sideFade = mix(1.0, smoothstep(0.02, 0.16, distFrontZ), isSideFace);
    float shoreEdgeMask = min(min(bankFade, backFade), sideFade);
    alpha *= shoreEdgeMask * (0.68 + 0.32 * bankFrothyLace);
    if (alpha < 0.08) discard;

    gl_FragColor = vec4(waterCol, alpha);
  }
`;

function curveWaterSpilloverLip(
  geometry: THREE.BoxGeometry,
  safeW: number,
  safeH: number,
  safeD: number
): void {
  const posAttr = geometry.attributes.position as THREE.BufferAttribute;
  const normAttr = geometry.attributes.normal as THREE.BufferAttribute;
  if (!posAttr || !normAttr) return;

  const halfW = safeW * 0.5;
  const halfH = safeH * 0.5;
  const halfD = safeD * 0.5;
  const lipR = Math.min(0.26, safeH * 0.22, safeD * 0.28);
  const innerY = halfH - lipR;
  const innerZ = halfD - lipR;
  const cornerR = Math.min(0.055, safeW * 0.12, safeD * 0.12);
  const innerX = halfW - cornerR;
  const innerCornerZ = halfD - cornerR;

  for (let i = 0; i < posAttr.count; i++) {
    let vx = posAttr.getX(i);
    let vy = posAttr.getY(i);
    let vz = posAttr.getZ(i);
    let nx = normAttr.getX(i);
    let ny = normAttr.getY(i);
    let nz = normAttr.getZ(i);

    // Subtle clustering toward top (+Y) and front (+Z) so 3+ edge rings wrap smoothly around the spillover lip
    if (vy > 0) {
      const ty = Math.min(1, vy / halfH);
      vy = halfH * (1 - Math.pow(1 - ty, 1.32));
    }
    if (vz > 0) {
      const tz = Math.min(1, vz / halfD);
      vz = halfD * (1 - Math.pow(1 - tz, 1.32));
    }

    // Softly round ±X front corners so water nestles organically between mossy boulder cheeks
    if (Math.abs(vx) > innerX && vz > innerCornerZ) {
      const sx = vx >= 0 ? 1 : -1;
      const dx = Math.abs(vx) - innerX;
      const dz = vz - innerCornerZ;
      const len = Math.hypot(dx, dz);
      if (len > 1e-5) {
        const ux = dx / len;
        const uz = dz / len;
        vx = sx * (innerX + ux * cornerR);
        vz = innerCornerZ + uz * cornerR;
        if (Math.abs(ny) < 0.5) {
          nx = sx * ux;
          nz = uz;
        }
      }
    }

    if (vy > innerY && vz > innerZ) {
      const dy = vy - innerY;
      const dz = vz - innerZ;
      const len = Math.hypot(dy, dz);
      if (len > 1e-5) {
        const uy = dy / len;
        const uz = dz / len;
        vy = innerY + uy * lipR;
        vz = innerZ + uz * lipR;
        // Smoothly interpolate top-to-front outward normals across the curved lip (keep ±X side normals intact)
        if (Math.abs(nx) < 0.5) {
          nx = 0;
          ny = uy;
          nz = uz;
        }
      }
    }

    // Clamp slight numerical drift within box width
    vx = Math.max(-safeW * 0.5, Math.min(safeW * 0.5, vx));
    posAttr.setXYZ(i, vx, vy, vz);
    normAttr.setXYZ(i, nx, ny, nz);
  }
  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geometry.computeBoundingSphere();
}

export function createWaterMesh(
  width = 1.0,
  height = 1.8,
  depth = 1.44
): THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial> {
  const safeW = Math.max(0.25, width);
  const safeH = Math.max(0.4, height);
  const safeD = Math.max(0.4, depth);

  const segX = Math.max(8, Math.min(28, Math.ceil(safeW * 12)));
  const segY = 8;
  const segZ = Math.max(8, Math.min(16, Math.ceil(safeD * 8)));

  const geometry = new THREE.BoxGeometry(safeW, safeH, safeD, segX, segY, segZ);
  curveWaterSpilloverLip(geometry, safeW, safeH, safeD);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uWidth: { value: safeW },
      uHeight: { value: safeH },
      uDepth: { value: safeD },
      uShallowColor: { value: new THREE.Color('#108FA6') },
      uDeepColor: { value: new THREE.Color('#042C3F') },
      uFoamColor: { value: new THREE.Color('#F7FDFF') },
      uSkyColor: { value: new THREE.Color('#64C2F8') },
      uSunDir: { value: new THREE.Vector3(-12.5, 11.5, 4.2).normalize() },
      uSunTint: { value: new THREE.Color('#FFF1CC') },
      uWonderMix: { value: 0.0 },
      uRainbowStrength: { value: 0.28 },
      uCascadeTex: { value: null as THREE.Texture | null },
      uHasCascadeTex: { value: 0.0 },
    },
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
  });

  const cascade = acquireCascadeTexture(material);
  material.uniforms.uCascadeTex.value = cascade.texture;
  material.uniforms.uHasCascadeTex.value = cascade.loaded ? 1.0 : 0.0;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'DioramaWaterBlock';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 5;
  mesh.userData.isWaterMesh = true;
  mesh.onBeforeRender = () => {
    const rb = mesh.userData?.rainbowStrength;
    if (typeof rb === 'number' && Number.isFinite(rb)) {
      material.uniforms.uRainbowStrength.value = Math.max(0, Math.min(1.5, rb));
    }
  };

  return mesh;
}

const VALLEY_RIVER_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const VALLEY_RIVER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uRiverShallow;
  uniform vec3 uRiverDeep;
  uniform vec3 uBankGrass;
  uniform vec3 uBankMoss;
  uniform vec3 uBankStone;
  uniform vec3 uFoamColor;
  uniform vec3 uHazeColor;
  uniform vec3 uSkyColor;
  uniform vec3 uSunTint;
  uniform float uWonderMix;
  uniform int uGapCount;
  uniform float uGapXs[8];
  uniform sampler2D uCascadeTex;
  uniform float uHasCascadeTex;

  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    float t = mod(uTime, 3600.0);
    float wx = vWorldPos.x;
    float wz = vWorldPos.z;
    float wonder = clamp(uWonderMix, 0.0, 1.0);

    // 1. Winding main alpine river snaking gracefully through the gorge (Z ~ -4.5 .. -8.8)
    float riverCenterZ = -6.0 + sin(wx * 0.21) * 1.95 + cos(wx * 0.11 + 1.1) * 1.05;
    float riverHalfW = 1.85 + 0.40 * sin(wx * 0.17 + 0.6);
    float riverEdgePerturb = sin(wx * 2.4 + wz * 3.2) * 0.065 + cos(wx * 5.2 - wz * 2.7) * 0.032;
    float distMainRiver = max(0.0, abs(wz - riverCenterZ) / riverHalfW + riverEdgePerturb);

    // 2. Feeder waterfall streams & animated foamy plunge pools + caustic rings connecting EVERY gap into the river
    float feederMask = 0.0;
    float plungePoolRing = 0.0;
    float plungeCausticMask = 0.0;
    for (int i = 0; i < 8; i++) {
      if (i >= uGapCount) break;
      float gx = uGapXs[i];
      float meander = sin((wz + 1.2) * 1.15 + float(i) * 1.7) * 0.22;
      float bankPerturb = sin(wz * 2.8 + wx * 3.6 + float(i)) * 0.085 + cos(wz * 5.4 - wx * 4.2) * 0.042;
      float dx = max(0.0, abs(wx - (gx + meander)) + bankPerturb);
      float inCorridor = smoothstep(0.0, -0.8, wz) * (1.0 - smoothstep(riverCenterZ - 0.5, riverCenterZ - 2.2, wz));
      float stream = (1.0 - smoothstep(0.30, 0.74, dx)) * inCorridor;
      feederMask = max(feederMask, stream);

      // Concentric expanding plunge-pool foam ripples & glowing caustic filaments where each waterfall lands
      float plungeDist = length(vec2(wx - gx, (wz + 1.35) * 0.85));
      float ringWave = sin(plungeDist * 14.0 - t * 5.2 + float(i) * 1.3);
      float rings = smoothstep(0.55, 0.92, ringWave) * (1.0 - smoothstep(0.25, 1.55, plungeDist));
      float coreBoil = (1.0 - smoothstep(0.18, 0.68, plungeDist)) * 0.82;
      plungePoolRing = max(plungePoolRing, max(rings * 0.68, coreBoil));
      plungeCausticMask = max(plungeCausticMask, 1.0 - smoothstep(0.45, 2.35, plungeDist));
    }

    float mainWater = 1.0 - smoothstep(0.74, 1.06, distMainRiver);
    float waterMask = clamp(max(mainWater, feederMask), 0.0, 1.0);

    // 3. Lush layered alpine canyon floor banks (mossy meadow + warm slate shore pebbles)
    float bankNoise = sin(wx * 0.65 + cos(wz * 0.55) * 1.4) * 0.5 + 0.5;
    float fineNoise = sin(wx * 2.3 - wz * 1.9) * cos(wx * 1.4 + wz * 2.7) * 0.5 + 0.5;
    vec3 bankCol = mix(uBankMoss, uBankGrass, smoothstep(0.2, 0.85, bankNoise));
    float shoreDist = min(abs(distMainRiver - 1.0), 1.0 - feederMask);
    float shoreBand = 1.0 - smoothstep(0.0, 0.34, shoreDist);
    bankCol = mix(bankCol, uBankStone, shoreBand * (0.58 + 0.22 * fineNoise));
    bankCol = mix(bankCol, bankCol * vec3(0.68, 0.66, 0.96), wonder * 0.55);
    bankCol *= mix(0.96, 0.78, smoothstep(-2.0, -18.0, wz));

    // 4. Shimmering turquoise river surface unified with Nano Banana waterfall_cascade.webp DNA!
    float flowX = wx * 1.65 - t * 1.45;
    float rip1 = sin(flowX * 2.2 + wz * 3.1 + sin(wz * 1.8 - t * 0.9));
    float rip2 = cos(flowX * 3.4 - wz * 2.6 + t * 1.65);
    float ripVal = clamp((rip1 * 0.55 + rip2 * 0.45) * 0.5 + 0.5, 0.0, 1.0);
    float deepFactor = clamp(1.0 - distMainRiver * 0.85, 0.0, 1.0);

    vec3 shallowCol = mix(uRiverShallow, vec3(0.12, 0.46, 0.76), wonder * 0.82);
    vec3 emeraldMid = mix(vec3(0.06, 0.54, 0.60), vec3(0.09, 0.22, 0.54), wonder * 0.84);
    vec3 deepCol = mix(uRiverDeep, vec3(0.07, 0.06, 0.30), wonder * 0.88);
    vec3 waterCol = mix(shallowCol, emeraldMid, smoothstep(0.08, 0.56, deepFactor));
    waterCol = mix(waterCol, deepCol, smoothstep(0.48, 0.96, deepFactor) * 0.68);

    // Subtle flowing NB cascade sheet blend along main gorge river & waterfall feeder corridors
    float riverWarp = sin(wx * 0.85 - t * 0.9) * 0.04;
    vec2 riverCascUv = vec2((wz - riverCenterZ) * 0.26 + 0.5 + riverWarp, wx * 0.16 - t * 0.26);
    vec2 feederCascUv = vec2(wx * 0.46 + riverWarp, wz * 0.36 + t * 0.52);
    vec3 riverCascCol = texture2D(uCascadeTex, riverCascUv).rgb;
    vec3 feederCascCol = texture2D(uCascadeTex, feederCascUv).rgb;
    vec3 unifiedCasc = mix(riverCascCol, feederCascCol, clamp(feederMask * 0.72, 0.0, 0.72));
    float riverCascLuma = dot(unifiedCasc, vec3(0.2126, 0.7152, 0.0722));
    vec3 gradedRiverCasc = mix(unifiedCasc * vec3(0.84, 1.06, 1.08), unifiedCasc * vec3(0.58, 0.74, 1.16), wonder * 0.82);
    waterCol = mix(waterCol, mix(waterCol, gradedRiverCasc, 0.62), (0.36 + 0.18 * feederMask) * uHasCascadeTex);

    float ripCube = ripVal * ripVal * ripVal;
    waterCol += mix(vec3(0.08, 0.36, 0.46), vec3(0.24, 0.72, 0.96), wonder * 0.75) * ripCube * 0.50;

    // Layered animated river caustics (surface shimmer + refracted secondary current lattice!)
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float cBandA = 1.0 - abs(sin(flowX * 2.8 + wz * 2.2 + sin(wz * 2.6 - t * 1.8) * 0.75));
    float cBandB = 1.0 - abs(sin(flowX * 1.9 - wz * 3.1 + cos(wx * 1.4 + t * 2.1) * 0.65));
    float riverCaustic = smoothstep(0.52, 0.92, cBandA * cBandB);
    float deepFlowX = (wx - viewDir.x * 0.22) * 1.35 - t * 1.05;
    float cDeepA = 1.0 - abs(sin(deepFlowX * 3.1 - wz * 2.5 + t * 1.4));
    float cDeepB = 1.0 - abs(cos(deepFlowX * 2.2 + wz * 3.4 - t * 1.7));
    float riverCausticDeep = smoothstep(0.58, 0.94, cDeepA * cDeepB) * smoothstep(0.15, 0.85, deepFactor);
    float causticBoost = 0.34 + 0.48 * plungeCausticMask;
    vec3 riverCausticCol = mix(vec3(0.18, 0.72, 0.86), vec3(0.46, 0.86, 1.0), wonder * 0.75);
    waterCol += riverCausticCol * (riverCaustic * causticBoost + riverCausticDeep * 0.26);

    // Grazing Fresnel sky sheen & multi-band aurora reflection across canyon river bends
    float rf = 1.0 - clamp(viewDir.y, 0.0, 1.0);
    float riverFresnel = rf * rf;
    if (wonder > 0.002) {
      float rBandA = 0.5 + 0.5 * sin(wx * 0.68 - t * 1.15 + wz * 0.52 + ripVal * 1.6);
      float rBandB = 0.5 + 0.5 * cos(wx * 1.25 + t * 0.92 - wz * 0.85);
      vec3 rEmerCyan = mix(vec3(0.16, 0.96, 0.82), vec3(0.22, 0.86, 1.0), rBandB);
      vec3 riverIrid = mix(rEmerCyan, vec3(0.88, 0.34, 0.98), smoothstep(0.22, 0.78, rBandA));
      float rGoldFlecks = smoothstep(0.80, 0.96, ripVal) * (0.45 + 0.55 * rBandB);
      riverIrid = mix(riverIrid, vec3(1.0, 0.88, 0.48), rGoldFlecks * 0.48);
      waterCol += riverIrid * (0.24 + 0.38 * ripVal) * (0.48 + 0.52 * riverFresnel) * wonder;
    }

    // Smooth cel-ribbon sun glints, crisp mood-tinted specular sparkles & foamy rapids along banks & plunge pools
    float celRibbon = smoothstep(0.66, 0.87, ripVal);
    float sunSparkle = smoothstep(0.86, 0.97, ripVal) * (0.45 + 0.55 * riverFresnel);
    vec3 dayRiverSparkle = mix(vec3(0.86, 0.98, 1.0), uSunTint, 0.42);
    vec3 sparkleCol = mix(dayRiverSparkle, vec3(0.84, 0.94, 1.0), wonder);
    waterCol += sparkleCol * (celRibbon * 0.34 + sunSparkle * 0.50 + plungeCausticMask * 0.14 * (0.5 + 0.5 * ripVal));

    float foamEdgeWave = sin(wx * 4.6 - t * 3.6 + wz * 2.2) * 0.048
                       + cos(wx * 9.2 + t * 2.8 - wz * 4.1) * 0.022;
    float bankFoamLace = 0.64 + 0.36 * sin(wx * 11.5 - t * 4.2 + wz * 6.0);
    float brokenCluster = smoothstep(0.28, 0.85, bankFoamLace * 0.72 + fineNoise * 0.36);
    float foamEdge = (1.0 - smoothstep(0.0, 0.18 + foamEdgeWave, abs(distMainRiver - 0.94))) * (0.60 + 0.20 * ripVal) * brokenCluster;
    float feederShoreEdge = smoothstep(0.16, 0.44, feederMask) * (1.0 - smoothstep(0.55, 0.92, feederMask))
                          * (0.42 + 0.38 * sin(wz * 10.0 + t * 5.2 + wx * 3.5)) * brokenCluster;
    float riverJunctionFoam = feederMask * (1.0 - smoothstep(0.65, 1.15, distMainRiver)) * (0.42 + 0.28 * ripVal);
    float cascadeRapidsFoam = smoothstep(0.42, 0.78, riverCascLuma) * uHasCascadeTex * (0.28 + 0.34 * feederMask);
    float plungeFoam = max(
      max(feederMask * smoothstep(-2.8, -0.8, wz) * (0.42 + 0.26 * ripVal), plungePoolRing),
      max(max(feederShoreEdge * 0.72, riverJunctionFoam), cascadeRapidsFoam)
    );
    vec3 foamCol = mix(uFoamColor, vec3(0.92, 0.94, 1.0), wonder * 0.45);
    waterCol = mix(waterCol, foamCol, clamp(max(foamEdge, plungeFoam), 0.0, 0.90));

    // Subtle sky reflection sheen
    waterCol = mix(waterCol, uSkyColor, 0.14 + 0.12 * riverFresnel);

    vec3 col = mix(bankCol, waterCol, waterMask);

    // 5. Smooth atmospheric canyon mist + soft alpha feather with depthWrite: true
    float farHaze = smoothstep(-6.5, -15.5, wz);
    col = mix(col, uHazeColor, farHaze * 0.55);
    float farAlpha = smoothstep(-16.5, -9.8, wz);
    if (farAlpha < 0.01) discard;

    gl_FragColor = vec4(col, farAlpha);
  }
`;

/**
 * Continuous shimmering misty alpine river gorge floor (`Z = -0.6..-22.0`)
 * connecting every foreground floor-gap waterfall into a winding canyon river
 * between verdant terraced banks (1 draw call, ~672 tris, depthWrite: true for DoF/haze).
 */
export function createValleyRiverMesh(
  width: number,
  depth = 22.0,
  gapCentersX: number[] = []
): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const safeW = Math.max(12, width);
  const safeD = Math.max(10, depth);
  const geo = new THREE.PlaneGeometry(safeW, safeD, 24, 14);
  geo.rotateX(-Math.PI * 0.5);

  const gapXs = [0, 0, 0, 0, 0, 0, 0, 0];
  const gapCount = Math.min(8, gapCentersX.length);
  for (let i = 0; i < gapCount; i++) {
    gapXs[i] = gapCentersX[i];
  }

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uRiverShallow: { value: new THREE.Color('#22BAE8') },
      uRiverDeep: { value: new THREE.Color('#0C65A0') },
      uBankGrass: { value: new THREE.Color('#57B03A') },
      uBankMoss: { value: new THREE.Color('#3B8B38') },
      uBankStone: { value: new THREE.Color('#7C848E') },
      uFoamColor: { value: new THREE.Color('#EFFBFF') },
      uHazeColor: { value: new THREE.Color('#ACD8F8') },
      uSkyColor: { value: new THREE.Color('#6AC4FA') },
      uSunTint: { value: new THREE.Color('#FFF1CC') },
      uWonderMix: { value: 0.0 },
      uGapCount: { value: gapCount },
      uGapXs: { value: gapXs },
      uCascadeTex: { value: null as THREE.Texture | null },
      uHasCascadeTex: { value: 0.0 },
    },
    vertexShader: VALLEY_RIVER_VERTEX_SHADER,
    fragmentShader: VALLEY_RIVER_FRAGMENT_SHADER,
  });

  const cascade = acquireCascadeTexture(mat);
  mat.uniforms.uCascadeTex.value = cascade.texture;
  mat.uniforms.uHasCascadeTex.value = cascade.loaded ? 1.0 : 0.0;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ValleyRiverGorgeFloor';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 1;
  mesh.userData = { isWaterMesh: true, isValleyFloor: true, excludeFromAO: true };
  return mesh;
}

const WATER_TIME_WRAP_SEC = 3600;

export function updateWaterTime(meshes: THREE.Object3D[] | null | undefined, t: number): void {
  if (!Array.isArray(meshes)) return;
  const rawTime = Number.isFinite(t) ? t : 0;
  const time = ((rawTime % WATER_TIME_WRAP_SEC) + WATER_TIME_WRAP_SEC) % WATER_TIME_WRAP_SEC;
  for (let i = 0; i < meshes.length; i++) {
    const item = meshes[i] as any;
    if (!item) continue;
    const mat = item.material;
    if (mat && mat.uniforms) {
      if (mat.uniforms.uTime && Math.abs(mat.uniforms.uTime.value - time) > 1e-6) {
        mat.uniforms.uTime.value = time;
      }
      if (mat.uniforms.uRainbowStrength && typeof item.userData?.rainbowStrength === 'number') {
        const rb = Math.max(0, Math.min(1.5, item.userData.rainbowStrength));
        if (Math.abs(mat.uniforms.uRainbowStrength.value - rb) > 1e-6) {
          mat.uniforms.uRainbowStrength.value = rb;
        }
      }
    } else if (typeof item.traverse === 'function') {
      item.traverse((child: any) => {
        if (child.isMesh && child.material?.uniforms) {
          if (child.material.uniforms.uTime && Math.abs(child.material.uniforms.uTime.value - time) > 1e-6) {
            child.material.uniforms.uTime.value = time;
          }
          if (child.material.uniforms.uRainbowStrength && typeof child.userData?.rainbowStrength === 'number') {
            const rb = Math.max(0, Math.min(1.5, child.userData.rainbowStrength));
            if (Math.abs(child.material.uniforms.uRainbowStrength.value - rb) > 1e-6) {
              child.material.uniforms.uRainbowStrength.value = rb;
            }
          }
        }
      });
    }
  }
}
