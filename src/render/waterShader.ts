import * as THREE from 'three';

/**
 * Animated 3D Alpine diorama crystal water block:
 * - Beer-Lambert optical depth absorption (bright shallow turquoise -> deep sapphire)
 * - Underwater ripple refraction of wet terracotta cliff edges
 * - Dancing jewel-turquoise caustic ribbons & lattice filaments
 * - Upper-left sun specular highlights + wave-crest sparkles
 * - Crisp curling white seafoam strictly along cliff edges & waterline
 * - `depthWrite: true` so the bokeh/aerial-haze pass treats water as foreground!
 */

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uHeight;

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormalWorld;
  varying float vWaveHeight;

  float sampleWave(vec2 xz, float t) {
    float w1 = sin(xz.x * 5.2 + t * 2.6 + xz.y * 2.3) * 0.026;
    float w2 = cos(xz.x * 8.4 - t * 3.1 + xz.y * 4.2) * 0.014;
    float w3 = sin((xz.x - xz.y) * 11.2 + t * 4.0) * 0.008;
    return w1 + w2 + w3;
  }

  void main() {
    vec3 pos = position;
    vec4 baseWorld = modelMatrix * vec4(pos, 1.0);

    float normY = clamp(pos.y / max(uHeight, 0.001) + 0.5, 0.0, 1.0);
    float topMask = smoothstep(0.55, 1.0, normY);
    float crestDisp = sampleWave(baseWorld.xz, uTime);
    pos.y += crestDisp * topMask;

    vec3 n = normal;
    if (normal.y > 0.5) {
      float eps = 0.04;
      float hL = sampleWave(baseWorld.xz - vec2(eps, 0.0), uTime);
      float hR = sampleWave(baseWorld.xz + vec2(eps, 0.0), uTime);
      float hD = sampleWave(baseWorld.xz - vec2(0.0, eps), uTime);
      float hU = sampleWave(baseWorld.xz + vec2(0.0, eps), uTime);
      n = normalize(vec3((hL - hR) / (2.0 * eps), 1.0, (hD - hU) / (2.0 * eps)));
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

  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vNormalWorld;
  varying float vWaveHeight;

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float isTopFace = smoothstep(0.45, 0.85, N.y);
    float isFrontFace = smoothstep(0.5, 0.9, N.z);
    float distTop = max(uHeight * 0.5 - vLocalPos.y, 0.0);
    float halfW = max(uWidth * 0.5, 0.05);
    float halfD = max(uDepth * 0.5, 0.05);
    float distEdgeX = halfW - abs(vLocalPos.x);
    float distFrontZ = halfD - vLocalPos.z;
    float wonder = clamp(uWonderMix, 0.0, 1.0);

    // 1. Crystal-clear glassy Beer-Lambert optical absorption (translucent jewel-teal #0f768a -> glassy turquoise #2ec4cf;
    // shifting smoothly into deep moonlit sapphire-indigo in Whimsy so aurora reflections pop!)
    vec3 shallowCol = mix(uShallowColor, vec3(0.04, 0.20, 0.44), wonder * 0.92);
    vec3 midEmerald = mix(vec3(0.016, 0.23, 0.29), vec3(0.04, 0.12, 0.38), wonder * 0.92);
    vec3 deepCol = mix(uDeepColor, vec3(0.03, 0.03, 0.19), wonder * 0.94);
    vec3 absorption = exp(-distTop * vec3(2.65, 1.08, 0.58));
    float shallowT = clamp(absorption.g * 0.68 + absorption.r * 0.32, 0.0, 1.0);
    vec3 waterCol = mix(deepCol, midEmerald, smoothstep(0.04, 0.56, shallowT));
    waterCol = mix(waterCol, shallowCol, smoothstep(0.50, 0.98, shallowT));

    // 2. Glassy wet-stone depth refraction behind the transparent waterfall curtain & along cliff edges
    float refractWobble = sin(vWorldPos.y * 12.0 - uTime * 3.8 + vWorldPos.x * 7.0) * 0.028;
    float wetWallDist = max(distEdgeX + refractWobble, 0.0);
    float submergedCliff = (1.0 - smoothstep(0.0, 0.22, wetWallDist)) * smoothstep(0.02, 0.24, distTop);
    float glassDepthVar = 0.5 + 0.5 * sin(vWorldPos.x * 7.5 + sin(vWorldPos.y * 5.2 + uTime * 2.4) * 0.7);
    vec3 wetClayRefract = mix(vec3(0.025, 0.12, 0.17), vec3(0.06, 0.06, 0.22), wonder);
    waterCol = mix(waterCol, wetClayRefract, clamp((submergedCliff * 0.48 + glassDepthVar * 0.14 * (1.0 - wonder * 0.5)) * isFrontFace, 0.0, 0.58));

    // 3. Storybook glassy turquoise cascade ribbons, sparkling bright-white vertical streaks & dancing aqua caustics
    float warpA = sin(vWorldPos.y * 4.6 + uTime * 3.2 + vWorldPos.x * 3.8) * 0.48;
    float rib1 = 1.0 - abs(sin(vWorldPos.x * 7.8 + warpA + uTime * 2.0 + vWorldPos.z * 3.6));
    float rib2 = 1.0 - abs(sin((vWorldPos.x * 5.6 + vWorldPos.y * 3.4) + uTime * 4.2 + vWorldPos.z * 4.4));
    float causticNet = smoothstep(0.58, 0.93, rib1 * rib2);
    float ribbonBand = smoothstep(0.64, 0.94, rib1) * (1.0 - smoothstep(0.05, 1.15, distTop));

    // Continuous multi-frequency scrolling vertical glassy ribbons & razor-crisp sparkling white cascade streaks
    float flowY = vWorldPos.y * 1.65 + uTime * 4.1;
    float swayA = sin(flowY * 1.35 + vWorldPos.x * 2.4) * 0.34;
    float swayB = cos(flowY * 0.95 - vWorldPos.x * 1.9) * 0.26;
    float ribbonWaveA = 0.5 + 0.5 * sin(vWorldPos.x * 12.0 + swayA);
    float ribbonWaveB = 0.5 + 0.5 * sin(vWorldPos.x * 23.0 + swayB + 1.4);
    float fineLaceWave = 0.5 + 0.5 * sin(vWorldPos.x * 38.0 + swayA * 1.6 - vWorldPos.y * 3.4 - uTime * 5.6);
    float microThread = 0.5 + 0.5 * cos(vWorldPos.x * 52.0 - swayB * 1.4 + vWorldPos.y * 4.2 + uTime * 6.8);
    float sheetSurge = 0.70 + 0.30 * sin(vWorldPos.y * 2.4 + uTime * 5.8 + vWorldPos.x * 1.6);

    // High-contrast glassy turquoise core ribbons + crisp bright-white sparkling cascade filaments
    float celRibbonAqua = smoothstep(0.46, 0.68, ribbonWaveA * 0.62 + ribbonWaveB * 0.38);
    float crispThread = smoothstep(0.74, 0.91, ribbonWaveA * 0.42 + ribbonWaveB * 0.30 + fineLaceWave * 0.28) * sheetSurge;
    float fineSparkThread = smoothstep(0.84, 0.96, fineLaceWave * 0.55 + microThread * 0.45) * (0.65 + 0.35 * sheetSurge);
    float celRibbonSpec = clamp(crispThread + fineSparkThread * 0.72, 0.0, 1.25);
    float cascadeDepthFade = smoothstep(0.0, 0.05, distTop) * (1.0 - smoothstep(1.05, 3.6, distTop) * 0.24);

    // Iridescent emerald-cyan -> orchid-violet -> golden-starlight vertical aurora reflection bands during Whimsy Mode
    float auroraCoord = (vLocalPos.x / halfW) * 2.8 + vWorldPos.x * 1.15 + swayA * 1.2 + sin(vWorldPos.y * 1.9 + uTime * 1.35) * 0.28;
    float auroraBandA = 0.5 + 0.5 * sin(auroraCoord + uTime * 0.95);
    float auroraBandB = 0.5 + 0.5 * cos(auroraCoord * 1.75 - uTime * 0.78 + vWorldPos.y * 0.9);
    vec3 auroraEmerCyan = mix(vec3(0.10, 0.96, 0.70), vec3(0.14, 0.82, 1.00), auroraBandB);
    vec3 iridTint = mix(auroraEmerCyan, vec3(0.84, 0.28, 1.00), smoothstep(0.22, 0.78, auroraBandA));
    vec3 aquaRibbonCol = mix(vec3(0.08, 0.58, 0.68), iridTint, wonder * 0.94);
    vec3 specRibbonCol = mix(vec3(0.96, 1.00, 1.00), mix(vec3(0.32, 0.82, 1.0), iridTint, 0.82), wonder);
    vec3 cascadeGlow = (aquaRibbonCol * celRibbonAqua * (0.24 - 0.04 * wonder)
                      + specRibbonCol * celRibbonSpec * (0.58 - 0.34 * wonder)) * cascadeDepthFade * isFrontFace;

    // Vibrant vertical aurora reflection silk bands cascading down the waterfall & shimmering across top pools in Whimsy Mode
    if (wonder > 0.002) {
      float silkStreakA = 0.5 + 0.5 * sin(vWorldPos.x * 12.5 + swayA * 1.4 + uTime * 1.15);
      float silkStreakB = 0.5 + 0.5 * cos(vWorldPos.x * 20.0 + swayB * 1.2 - uTime * 0.85);
      float auroraFallSilk = smoothstep(0.24, 0.88, silkStreakA * 0.60 + silkStreakB * 0.40);
      float auroraGoldGlint = smoothstep(0.80, 0.96, silkStreakA * silkStreakB) * (0.55 + 0.45 * sheetSurge);
      vec3 auroraCascadeCol = mix(iridTint, vec3(1.0, 0.84, 0.36), auroraGoldGlint * 0.72);
      // Rich jewel-contrast blend (avoids ACES white-clipping so cyan, emerald & orchid ribbons read vividly!)
      float fallBandWeight = clamp((auroraFallSilk * 0.62 + auroraGoldGlint * 0.36) * cascadeDepthFade * isFrontFace * wonder, 0.0, 0.80);
      waterCol = mix(waterCol, auroraCascadeCol * 0.92, fallBandWeight);
      // Top pool iridescent aurora reflection shimmer
      float poolSilk = 0.5 + 0.5 * sin(vWorldPos.x * 4.8 + vWorldPos.z * 3.6 + uTime * 1.45);
      vec3 poolAurora = mix(vec3(0.14, 0.96, 0.74), vec3(0.86, 0.32, 1.00), poolSilk);
      waterCol = mix(waterCol, poolAurora * 0.86, (0.26 + 0.22 * poolSilk) * isTopFace * wonder);
    }

    // Thick frothy sparkling plunge-spray foam billowing cleanly along the lower waterfall zone (distTop ~ 0.54..1.15)
    float plungeFroth = sin(vWorldPos.x * 18.0 - uTime * 4.8 + sin(vWorldPos.y * 7.0 + uTime * 2.2) * 1.1) * 0.5 + 0.5;
    float frothBillow = cos(vWorldPos.x * 11.5 + uTime * 3.4 - vWorldPos.y * 5.0) * 0.5 + 0.5;
    float foamPuffTex = smoothstep(0.24, 0.82, plungeFroth * 0.62 + frothBillow * 0.38);
    float baseWave = sin(vWorldPos.x * 19.0 + uTime * 5.4) * 0.08 + cos(vWorldPos.x * 11.0 - uTime * 3.8) * 0.06;
    float baseCollar = smoothstep(uHeight * 0.72 + baseWave, uHeight * 0.96, distTop) * isFrontFace * (0.38 + 0.28 * plungeFroth);
    float lowerSprayPlume = smoothstep(0.56 + baseWave * 0.8, 0.92, distTop) * isFrontFace * (0.34 + 0.44 * foamPuffTex) * (1.0 - 0.62 * wonder);
    float plungeMistBand = smoothstep(0.82, 2.2, distTop) * isFrontFace * (0.14 + 0.10 * foamPuffTex) * (1.0 - 0.72 * wonder);
    vec3 plungeCol = mix(vec3(0.94, 0.99, 1.00), vec3(0.24, 0.24, 0.58), wonder * 0.92);
    waterCol = mix(waterCol, plungeCol, clamp(lowerSprayPlume * 0.72 + plungeMistBand + baseCollar * 0.62, 0.0, 0.74));
    // Sparkling sunlit spray pinpoints dancing in the frothy lower plunge foam
    float spraySparkle = smoothstep(0.84, 0.97, sin(vWorldPos.x * 32.0 + uTime * 6.2) * cos(vWorldPos.y * 28.0 - uTime * 5.4));
    float mistShimmer = (lowerSprayPlume * 0.75 + plungeMistBand + baseCollar * 0.55) * (0.55 + 0.45 * sin(vWorldPos.x * 12.0 + uTime * 3.2 + vWorldPos.y * 5.0));
    vec3 mistGlowCol = mix(mix(vec3(0.96, 1.0, 1.0), uSunTint, 0.42), iridTint, wonder * 0.82);
    waterCol += mistGlowCol * (mistShimmer * (0.16 - 0.08 * wonder) + spraySparkle * lowerSprayPlume * 0.34);

    // Layered aqua caustics: primary surface lattice + refracted deep parallax caustic layer!
    vec2 refractedXZ = vWorldPos.xz - V.xz * 0.14;
    float deepRib1 = 1.0 - abs(sin(refractedXZ.x * 6.2 - uTime * 1.55 + refractedXZ.y * 4.8));
    float deepRib2 = 1.0 - abs(cos(refractedXZ.x * 4.4 + uTime * 2.10 - refractedXZ.y * 6.0));
    float causticDeep = smoothstep(0.58, 0.94, deepRib1 * deepRib2) * smoothstep(0.02, 0.55, shallowT) * isTopFace;

    vec3 causticCol = mix(vec3(0.06, 0.44, 0.54), vec3(0.30, 0.68, 1.0), wonder * 0.75);
    vec3 deepCausticCol = mix(vec3(0.05, 0.58, 0.66), vec3(0.36, 0.86, 1.0), wonder * 0.7);
    vec3 causticGlow = causticCol * causticNet * (0.34 + 0.30 * isTopFace)
                     + deepCausticCol * causticDeep * 0.32
                     + mix(vec3(0.10, 0.56, 0.68), iridTint, wonder * 0.68) * ribbonBand * (0.20 * isFrontFace + 0.26 * isTopFace);
    waterCol += causticGlow + cascadeGlow;
    waterCol = mix(waterCol, deepCol, 0.08 * isTopFace);

    // 4. Stylized wrap sunlight & crisp grazing-angle Fresnel sky + iridescent sheen
    float ndotl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
    waterCol *= (0.86 + 0.24 * ndotl);

    float ndotv = max(dot(N, V), 0.0);
    // Fast multiply-chain Fresnel (eliminates 2 pow() calls per water pixel!)
    float f1 = 1.0 - ndotv;
    float f2 = f1 * f1;
    float fresnel = f2 * f1;
    float fresnelSharp = f2 * f2;
    vec3 skyReflectCol = mix(uSkyColor, iridTint, wonder * 0.62);
    waterCol = mix(waterCol, skyReflectCol, clamp(fresnel * (0.16 + 0.24 * isTopFace), 0.0, 0.36));

    // Iridescent cyan-violet Fresnel edge pearlescence during Whimsy Mode
    if (wonder > 0.002) {
      vec3 pearlShift = mix(vec3(0.18, 0.96, 0.84), vec3(0.88, 0.36, 1.0), 0.5 + 0.5 * cos(vWorldPos.x * 3.6 - uTime * 2.2 + ndotv * 4.5));
      waterCol += pearlShift * (fresnel * 0.28 + fresnelSharp * 0.24) * wonder;
    }

    // 5. Crisp modulated shoreline contact-foam lace, animated foamy crest highlights & shoreline ripples
    float foamWave = sin(vWorldPos.z * 11.0 + uTime * 4.2 + vWorldPos.x * 4.5) * 0.018;
    float foamLace = 0.68 + 0.32 * sin(vWorldPos.z * 19.0 - uTime * 3.4 + vWorldPos.y * 12.0)
                          * cos(vWorldPos.x * 14.0 + uTime * 4.1);
    float edgeBand = (1.0 - smoothstep(0.0, 0.076 + foamWave, distEdgeX)) * foamLace;
    float distBackZ = halfD + vLocalPos.z;
    float backContactFoam = (1.0 - smoothstep(0.0, 0.082 + abs(foamWave), distBackZ)) * isTopFace * (0.72 + 0.28 * foamLace);
    float sideSpray = edgeBand * isFrontFace * (1.0 - smoothstep(0.0, 0.76, distTop)) * (0.80 + 0.20 * sheetSurge);
    float wallFoam = max(max(edgeBand * isTopFace, sideSpray), backContactFoam);
    float lipScallop = sin(vWorldPos.x * 15.0 + uTime * 4.4) * 0.026
                     + cos(vWorldPos.x * 9.0 - uTime * 3.2) * 0.018
                     + sin(vWorldPos.x * 23.0 + uTime * 5.8) * 0.009;
    float frontLine = isFrontFace * (1.0 - smoothstep(0.022, 0.125 + lipScallop, distTop));
    float frontCollar = isFrontFace * (1.0 - smoothstep(0.08, 0.25 + abs(lipScallop), distTop)) * (0.44 + 0.14 * sheetSurge);
    // Crisp layered vertical foam streaks streaming over the waterfall lip
    float streakWaveA = 0.5 + 0.5 * sin(vWorldPos.x * 24.0 + sin(vWorldPos.y * 3.6 + uTime * 5.2) * 0.55);
    float streakWaveB = 0.5 + 0.5 * cos(vWorldPos.x * 37.0 - uTime * 1.4 + vWorldPos.y * 2.2);
    float lipStreakReach = 0.26 + 0.42 * streakWaveA;
    float lipStreaks = isFrontFace * smoothstep(0.56, 0.84, streakWaveA * 0.65 + streakWaveB * 0.35)
                     * (1.0 - smoothstep(0.04, lipStreakReach, distTop)) * (0.78 - 0.44 * wonder);
    float topFrontRim = isTopFace * (1.0 - smoothstep(0.0, 0.115 + abs(lipScallop), distFrontZ)) * 0.98;
    float crestFoam = smoothstep(0.024, 0.042, vWaveHeight) * isTopFace * 0.76;

    // Animated shoreline ripple rings radiating smoothly off the left & right cliff edges
    float shoreRingWave = sin(distEdgeX * 34.0 - uTime * 4.8 + sin(vWorldPos.z * 5.0) * 0.8);
    float shoreRipples = smoothstep(0.74, 0.93, shoreRingWave) * (1.0 - smoothstep(0.06, 0.36, distEdgeX)) * isTopFace * 0.46;

    float foamMask = clamp(max(max(wallFoam, crestFoam), max(max(max(frontLine, max(frontCollar * (1.0 - 0.45 * wonder), lipStreaks)), topFrontRim), shoreRipples)), 0.0, 1.0);
    vec3 foamTint = mix(uFoamColor, vec3(0.74, 0.88, 1.0), wonder * 0.62);
    waterCol = mix(waterCol, foamTint, foamMask * (0.96 - 0.20 * wonder));

    // Bright sunlit foam-crest highlight along the spillover lip & animated wave peaks
    float foamCrestBright = (frontLine * 0.45 + topFrontRim * 0.40 + crestFoam * 0.45) * (0.65 + 0.35 * sheetSurge);
    waterCol += mix(vec3(0.18, 0.17, 0.12), vec3(0.14, 0.20, 0.32), wonder) * foamCrestBright;

    // 6. Glossy 2-step cel sun specular band + Fresnel crest sparkles + crisp star-diamond sun glints!
    vec3 H = normalize(L + V);
    float ndoth = max(dot(N, H), 0.0);
    float celSpecSoft = smoothstep(0.83, 0.89, ndoth) * 0.26 * isTopFace;
    float celSpecCrisp = smoothstep(0.950, 0.978, ndoth) * 0.74 * (0.38 + 0.62 * isTopFace);
    // Fast repeated-squaring specular (ndoth^48 in 6 muls, replaces pow(ndoth, 56.0)!)
    float h2 = ndoth * ndoth;
    float h4 = h2 * h2;
    float h8 = h4 * h4;
    float h16 = h8 * h8;
    float smoothGlint = (h16 * h16 * h16) * 0.34 * isFrontFace;
    float fresnelSpec = fresnelSharp * (0.32 + 0.48 * isTopFace) * (0.55 + 0.45 * smoothstep(0.0, 0.038, vWaveHeight + 0.015));

    // Two-tier crisp 4-point diamond star sparkles dancing on calm top water pools (ZERO polka-dots on vertical waterfall!)
    vec2 spCell = vWorldPos.xz * 3.8 + vec2(uTime * 0.34, -uTime * 0.24);
    vec2 spId = floor(spCell);
    vec2 spGv = fract(spCell) - 0.5;
    float spPhase = sin(spId.x * 12.7 + spId.y * 23.1 + uTime * 4.8) * 0.5 + 0.5;
    float spDiamond = smoothstep(0.21, 0.0, abs(spGv.x) + abs(spGv.y));
    float topStarGlint = spDiamond * smoothstep(0.76, 0.98, spPhase) * smoothstep(0.65, 0.92, isTopFace) * 0.92;

    // Tiny animated sunlit sparkles hugging the curved waterfall crest & spillover lip
    float lipGlintBand = isFrontFace * (1.0 - smoothstep(0.02, 0.24, distTop));
    float crestSparkleWave = sin(vWorldPos.x * 19.0 + uTime * 5.2) * cos(vWorldPos.z * 14.0 - uTime * 3.9);
    float lipTwinkle = sin(vWorldPos.x * 27.0 - uTime * 6.4) * sin(vWorldPos.y * 18.0 + uTime * 4.8);
    float crestSparkle = smoothstep(0.76, 0.96, crestSparkleWave) * (topFrontRim * 0.78 + fresnel * isTopFace * 0.65) * 0.62
                       + smoothstep(0.78, 0.97, lipTwinkle) * lipGlintBand * 0.54;

    vec3 dayGlintCol = mix(vec3(1.0, 0.99, 0.94), uSunTint, 0.55);
    vec3 glintCol = mix(dayGlintCol, mix(vec3(0.78, 0.98, 1.0), vec3(1.0, 0.88, 1.0), 0.5 + 0.5 * sin(vWorldPos.x * 5.0 + uTime * 3.0)), wonder * 0.72);
    waterCol += glintCol * (celSpecSoft + celSpecCrisp + smoothGlint + fresnelSpec + topStarGlint + crestSparkle);

    // 7. Dreamy Pixar sunlit 5-band optical mist rainbow prism arc in the foreground spray veil!
    // Applied AFTER foam & caustics (like real optical refraction in airborne water-droplet spray in front of the cascade),
    // strongest on sunlit right-facing plunge falls (matching Act 1 concept) and fading cleanly to 0 in Whimsy twilight (+0 draw calls!).
    float dayRainbowGate = 1.0 - smoothstep(0.0, 0.38, wonder);
    if (dayRainbowGate > 0.002 && isFrontFace > 0.05) {
      // Curved diagonal rainbow bow sweeping upward-right across the sunlit spray (distTop ~ 0.14..0.82)
      float rbNx = vLocalPos.x / halfW;
      float rbArcCoord = (distTop - 0.52) * 1.92 + rbNx * 0.42 + 0.16 * rbNx * rbNx;
      float rbBand = clamp((rbArcCoord + 0.34) / 0.68, 0.0, 1.0);
      // Flat-topped optical envelope: keeps all 5 spectral bands crisp & luminous with silky outer feathering!
      float rbSoft = smoothstep(0.0, 0.16, rbBand) * (1.0 - smoothstep(0.84, 1.0, rbBand));

      // Luminous 6-stop sunlit optical prism spectrum (coral-red -> amber-orange -> sunlit gold -> emerald-mint -> sky-cyan -> orchid-violet)
      vec3 cRed = vec3(1.00, 0.16, 0.20);
      vec3 cOrg = vec3(1.00, 0.54, 0.08);
      vec3 cYel = vec3(1.00, 0.90, 0.14);
      vec3 cGrn = vec3(0.16, 0.94, 0.40);
      vec3 cCyn = vec3(0.10, 0.82, 1.00);
      vec3 cVio = vec3(0.60, 0.22, 1.00);
      vec3 prismCol = mix(cRed, cOrg, smoothstep(0.04, 0.24, rbBand));
      prismCol = mix(prismCol, cYel, smoothstep(0.20, 0.40, rbBand));
      prismCol = mix(prismCol, cGrn, smoothstep(0.38, 0.58, rbBand));
      prismCol = mix(prismCol, cCyn, smoothstep(0.56, 0.76, rbBand));
      prismCol = mix(prismCol, cVio, smoothstep(0.74, 0.94, rbBand));
      // Subtle warm sunlight kiss so the prism glows organically inside water-droplet spray
      prismCol = mix(prismCol, mix(prismCol, uSunTint, 0.25), 0.16);

      float rbVerticalMask = smoothstep(0.12, 0.26, distTop) * (1.0 - smoothstep(0.88, 1.28, distTop));
      float rbEdgeMask = smoothstep(0.005, 0.10, distEdgeX);
      // Subtle natural variation so right-side sunlight waterfalls bloom brightest while every sunlit cascade shimmers tastefully
      float sunFallBoost = mix(0.82, 1.18, smoothstep(3.5, 6.2, vWorldPos.x));
      float rbSprayShimmer = 0.88 + 0.12 * plungeFroth + 0.06 * sin(vWorldPos.x * 9.0 + uTime * 2.2);
      float rbStrength = clamp(rbSoft * rbVerticalMask * rbEdgeMask * rbSprayShimmer * isFrontFace * dayRainbowGate * sunFallBoost * 0.66, 0.0, 0.74);
      waterCol = mix(waterCol, waterCol * 0.42 + prismCol * 0.96, rbStrength);
    }

    float alpha = mix(0.94, 0.92, isTopFace);
    alpha = max(alpha, mix(0.90, 0.98, foamMask));
    alpha = clamp(alpha + fresnel * 0.04, 0.0, 0.98);

    gl_FragColor = vec4(waterCol, alpha);
  }
`;

export function createWaterMesh(
  width = 1.0,
  height = 1.8,
  depth = 1.44
): THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial> {
  const safeW = Math.max(0.25, width);
  const safeH = Math.max(0.4, height);
  const safeD = Math.max(0.4, depth);

  const segX = Math.max(8, Math.min(28, Math.ceil(safeW * 12)));
  const segY = 5;
  const segZ = Math.max(6, Math.min(16, Math.ceil(safeD * 8)));

  const geometry = new THREE.BoxGeometry(safeW, safeH, safeD, segX, segY, segZ);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uWidth: { value: safeW },
      uHeight: { value: safeH },
      uDepth: { value: safeD },
      uShallowColor: { value: new THREE.Color('#16A8B8') },
      uDeepColor: { value: new THREE.Color('#063C52') },
      uFoamColor: { value: new THREE.Color('#F7FDFF') },
      uSkyColor: { value: new THREE.Color('#5EC2F8') },
      uSunDir: { value: new THREE.Vector3(-10, 12, 9).normalize() },
      uSunTint: { value: new THREE.Color('#FFF0C6') },
      uWonderMix: { value: 0.0 },
    },
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'DioramaWaterBlock';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 5;
  mesh.userData.isWaterMesh = true;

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

  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    float wx = vWorldPos.x;
    float wz = vWorldPos.z;
    float wonder = clamp(uWonderMix, 0.0, 1.0);

    // 1. Winding main alpine river snaking gracefully through the gorge (Z ~ -4.5 .. -8.8)
    float riverCenterZ = -6.0 + sin(wx * 0.21) * 1.95 + cos(wx * 0.11 + 1.1) * 1.05;
    float riverHalfW = 1.85 + 0.40 * sin(wx * 0.17 + 0.6);
    float distMainRiver = abs(wz - riverCenterZ) / riverHalfW;

    // 2. Feeder waterfall streams & animated foamy plunge pools + caustic rings connecting EVERY gap into the river
    float feederMask = 0.0;
    float plungePoolRing = 0.0;
    float plungeCausticMask = 0.0;
    for (int i = 0; i < 8; i++) {
      if (i >= uGapCount) break;
      float gx = uGapXs[i];
      float meander = sin((wz + 1.2) * 1.15 + float(i) * 1.7) * 0.22;
      float dx = abs(wx - (gx + meander));
      float inCorridor = smoothstep(0.0, -0.8, wz) * (1.0 - smoothstep(riverCenterZ - 0.5, riverCenterZ - 2.2, wz));
      float stream = (1.0 - smoothstep(0.32, 0.72, dx)) * inCorridor;
      feederMask = max(feederMask, stream);

      // Concentric expanding plunge-pool foam ripples & glowing caustic filaments where each waterfall lands
      float plungeDist = length(vec2(wx - gx, (wz + 1.35) * 0.85));
      float ringWave = sin(plungeDist * 14.0 - uTime * 5.2 + float(i) * 1.3);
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
    // Stony riverbed margin hugging the water edge
    float shoreDist = min(abs(distMainRiver - 1.0), 1.0 - feederMask);
    float shoreBand = 1.0 - smoothstep(0.0, 0.34, shoreDist);
    bankCol = mix(bankCol, uBankStone, shoreBand * (0.58 + 0.22 * fineNoise));
    // Gently deepen banks into moonlit twilight indigo-moss during Whimsy Mode
    bankCol = mix(bankCol, bankCol * vec3(0.68, 0.66, 0.96), wonder * 0.55);
    // Gentle valley depth shading
    bankCol *= mix(0.96, 0.78, smoothstep(-2.0, -18.0, wz));

    // 4. Shimmering turquoise river surface with flow ripples, caustics, Fresnel sparkles & Whimsy iridescence
    float flowX = wx * 1.65 - uTime * 1.45;
    float rip1 = sin(flowX * 2.2 + wz * 3.1 + sin(wz * 1.8 - uTime * 0.9));
    float rip2 = cos(flowX * 3.4 - wz * 2.6 + uTime * 1.65);
    float ripVal = clamp((rip1 * 0.55 + rip2 * 0.45) * 0.5 + 0.5, 0.0, 1.0);
    float deepFactor = clamp(1.0 - distMainRiver * 0.85, 0.0, 1.0);

    vec3 shallowCol = mix(uRiverShallow, vec3(0.12, 0.48, 0.76), wonder * 0.80);
    vec3 emeraldMid = mix(vec3(0.06, 0.56, 0.60), vec3(0.10, 0.24, 0.56), wonder * 0.84);
    vec3 deepCol = mix(uRiverDeep, vec3(0.08, 0.06, 0.32), wonder * 0.88);
    vec3 waterCol = mix(shallowCol, emeraldMid, smoothstep(0.08, 0.56, deepFactor));
    waterCol = mix(waterCol, deepCol, smoothstep(0.48, 0.96, deepFactor) * 0.68);
    float ripCube = ripVal * ripVal * ripVal;
    waterCol += mix(vec3(0.08, 0.36, 0.46), vec3(0.24, 0.72, 0.96), wonder * 0.75) * ripCube * 0.54;

    // Layered animated river caustics (surface shimmer + refracted secondary current lattice!)
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float cBandA = 1.0 - abs(sin(flowX * 2.8 + wz * 2.2 + sin(wz * 2.6 - uTime * 1.8) * 0.75));
    float cBandB = 1.0 - abs(sin(flowX * 1.9 - wz * 3.1 + cos(wx * 1.4 + uTime * 2.1) * 0.65));
    float riverCaustic = smoothstep(0.52, 0.92, cBandA * cBandB);
    float deepFlowX = (wx - viewDir.x * 0.22) * 1.35 - uTime * 1.05;
    float cDeepA = 1.0 - abs(sin(deepFlowX * 3.1 - wz * 2.5 + uTime * 1.4));
    float cDeepB = 1.0 - abs(cos(deepFlowX * 2.2 + wz * 3.4 - uTime * 1.7));
    float riverCausticDeep = smoothstep(0.58, 0.94, cDeepA * cDeepB) * smoothstep(0.15, 0.85, deepFactor);
    float causticBoost = 0.36 + 0.52 * plungeCausticMask;
    vec3 riverCausticCol = mix(vec3(0.18, 0.72, 0.86), vec3(0.46, 0.86, 1.0), wonder * 0.75);
    waterCol += riverCausticCol * (riverCaustic * causticBoost + riverCausticDeep * 0.28);

    // Grazing Fresnel sky sheen (fast multiply replaces pow!) & multi-band aurora reflection across canyon river bends
    float rf = 1.0 - clamp(viewDir.y, 0.0, 1.0);
    float riverFresnel = rf * rf;
    if (wonder > 0.002) {
      float rBandA = 0.5 + 0.5 * sin(wx * 0.68 - uTime * 1.15 + wz * 0.52 + ripVal * 1.6);
      float rBandB = 0.5 + 0.5 * cos(wx * 1.25 + uTime * 0.92 - wz * 0.85);
      vec3 rEmerCyan = mix(vec3(0.16, 0.98, 0.76), vec3(0.22, 0.88, 1.0), rBandB);
      vec3 riverIrid = mix(rEmerCyan, vec3(0.88, 0.38, 1.0), smoothstep(0.22, 0.78, rBandA));
      float rGoldFlecks = smoothstep(0.80, 0.96, ripVal) * (0.45 + 0.55 * rBandB);
      riverIrid = mix(riverIrid, vec3(1.0, 0.88, 0.48), rGoldFlecks * 0.55);
      waterCol += riverIrid * (0.26 + 0.42 * ripVal) * (0.48 + 0.52 * riverFresnel) * wonder;
    }

    // Smooth cel-ribbon sun glints, crisp mood-tinted specular sparkles & foamy rapids along banks & plunge pools
    float celRibbon = smoothstep(0.66, 0.87, ripVal);
    float sunSparkle = smoothstep(0.86, 0.97, ripVal) * (0.45 + 0.55 * riverFresnel);
    vec3 dayRiverSparkle = mix(vec3(0.86, 0.98, 1.0), uSunTint, 0.42);
    vec3 sparkleCol = mix(dayRiverSparkle, vec3(0.84, 0.94, 1.0), wonder);
    waterCol += sparkleCol * (celRibbon * 0.38 + sunSparkle * 0.54 + plungeCausticMask * 0.14 * (0.5 + 0.5 * ripVal));

    float foamEdgeWave = sin(wx * 4.6 - uTime * 3.6 + wz * 2.2) * 0.048
                       + cos(wx * 9.2 + uTime * 2.8 - wz * 4.1) * 0.022;
    float bankFoamLace = 0.64 + 0.36 * sin(wx * 11.5 - uTime * 4.2 + wz * 6.0);
    float foamEdge = (1.0 - smoothstep(0.0, 0.17 + foamEdgeWave, abs(distMainRiver - 0.94))) * (0.62 + 0.18 * ripVal) * bankFoamLace;
    // Crisp animated splash-apron foam rim where each waterfall feeder meets the main canyon river
    float feederShoreEdge = smoothstep(0.18, 0.44, feederMask) * (1.0 - smoothstep(0.55, 0.92, feederMask))
                          * (0.48 + 0.32 * sin(wz * 10.0 + uTime * 5.2 + wx * 3.5));
    float riverJunctionFoam = feederMask * (1.0 - smoothstep(0.65, 1.15, distMainRiver)) * (0.42 + 0.28 * ripVal);
    float plungeFoam = max(
      max(feederMask * smoothstep(-2.8, -0.8, wz) * (0.42 + 0.26 * ripVal), plungePoolRing),
      max(feederShoreEdge * 0.72, riverJunctionFoam)
    );
    vec3 foamCol = mix(uFoamColor, vec3(0.92, 0.94, 1.0), wonder * 0.45);
    waterCol = mix(waterCol, foamCol, clamp(max(foamEdge, plungeFoam), 0.0, 0.90));

    // Subtle sky reflection sheen
    waterCol = mix(waterCol, uSkyColor, 0.14 + 0.12 * riverFresnel);

    vec3 col = mix(bankCol, waterCol, waterMask);

    // 5. Smooth atmospheric canyon mist + soft alpha feather with depthWrite: true so the
    // visible river gorge (Z ~ -0.5..-12) writes true depth for DoF bokeh & valley aerial haze
    // while melting invisibly into the valley floor before the distant horizon!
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
      uHazeColor: { value: new THREE.Color('#9ED8FF') },
      uSkyColor: { value: new THREE.Color('#6AC4FA') },
      uSunTint: { value: new THREE.Color('#FFF0C6') },
      uWonderMix: { value: 0.0 },
      uGapCount: { value: gapCount },
      uGapXs: { value: gapXs },
    },
    vertexShader: VALLEY_RIVER_VERTEX_SHADER,
    fragmentShader: VALLEY_RIVER_FRAGMENT_SHADER,
  });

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
    if (mat && mat.uniforms && mat.uniforms.uTime) {
      if (Math.abs(mat.uniforms.uTime.value - time) > 1e-6) {
        mat.uniforms.uTime.value = time;
      }
    } else if (typeof item.traverse === 'function') {
      item.traverse((child: any) => {
        if (child.isMesh && child.material?.uniforms?.uTime) {
          if (Math.abs(child.material.uniforms.uTime.value - time) > 1e-6) {
            child.material.uniforms.uTime.value = time;
          }
        }
      });
    }
  }
}
