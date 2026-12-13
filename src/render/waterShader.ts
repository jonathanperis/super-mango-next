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

    // 1. Luminous Beer-Lambert optical absorption (bright shallow turquoise -> rich jewel sapphire)
    vec3 absorption = exp(-distTop * vec3(1.65, 0.46, 0.16));
    vec3 waterCol = mix(uDeepColor, uShallowColor, clamp(absorption.g * 0.78 + absorption.r * 0.38, 0.0, 1.0));

    // 2. Subtle underwater ripple refraction of wet terracotta cliff walls near gap sides
    float refractWobble = sin(vWorldPos.y * 12.0 - uTime * 3.8 + vWorldPos.x * 7.0) * 0.028;
    float wetWallDist = max(distEdgeX + refractWobble, 0.0);
    float submergedCliff = (1.0 - smoothstep(0.0, 0.18, wetWallDist)) * smoothstep(0.02, 0.25, distTop);
    vec3 wetClayRefract = vec3(0.11, 0.24, 0.30); // wet terracotta seen through deep turquoise
    waterCol = mix(waterCol, wetClayRefract, submergedCliff * 0.38 * isFrontFace);

    // 3. Super Mario Bros. Wonder glossy cel-ribbon waterfalls & dancing aqua caustics
    // (Zero high-frequency polka-dot speckles — continuous silky vertical ribbons!)
    float warpA = sin(vWorldPos.y * 4.6 + uTime * 3.2 + vWorldPos.x * 3.8) * 0.48;
    float rib1 = 1.0 - abs(sin(vWorldPos.x * 7.8 + warpA + uTime * 2.0 + vWorldPos.z * 3.6));
    float rib2 = 1.0 - abs(sin((vWorldPos.x * 5.6 + vWorldPos.y * 3.4) + uTime * 4.2 + vWorldPos.z * 4.4));
    float causticNet = smoothstep(0.56, 0.92, rib1 * rib2);
    float ribbonBand = smoothstep(0.62, 0.94, rib1) * (1.0 - smoothstep(0.05, 1.15, distTop));

    // Continuous multi-frequency scrolling vertical cel-ribbons on the waterfall front curtain
    float flowY = vWorldPos.y * 1.45 + uTime * 3.6;
    float swayA = sin(flowY * 1.35 + vWorldPos.x * 2.4) * 0.36;
    float swayB = cos(flowY * 0.95 - vWorldPos.x * 1.9) * 0.28;
    float ribbonWaveA = 0.5 + 0.5 * sin(vWorldPos.x * 10.5 + swayA);
    float ribbonWaveB = 0.5 + 0.5 * sin(vWorldPos.x * 17.5 + swayB + 1.4);
    float sheetSurge = 0.72 + 0.28 * sin(vWorldPos.y * 2.2 + uTime * 5.6 + vWorldPos.x * 1.6);

    // 2-step cel-shaded waterfall ribbon bands (luminous aqua inner band + crisp bright foam stripe)
    float celRibbonAqua = smoothstep(0.46, 0.60, ribbonWaveA * 0.65 + ribbonWaveB * 0.35);
    float celRibbonSpec = smoothstep(0.76, 0.87, ribbonWaveA * 0.55 + ribbonWaveB * 0.45) * sheetSurge;
    float cascadeDepthFade = smoothstep(0.0, 0.06, distTop) * (1.0 - smoothstep(0.95, 3.6, distTop) * 0.35);
    vec3 cascadeGlow = (vec3(0.32, 0.86, 0.98) * celRibbonAqua * 0.36
                      + vec3(0.86, 0.98, 1.00) * celRibbonSpec * 0.52) * cascadeDepthFade * isFrontFace;

    // Gentle misty aerated sheen toward waterfall plunge base
    float plungeMistBand = smoothstep(1.2, 3.2, distTop) * isFrontFace * (0.16 + 0.08 * sheetSurge);
    waterCol = mix(waterCol, vec3(0.70, 0.96, 1.0), plungeMistBand);

    vec3 causticGlow = vec3(0.10, 0.52, 0.64) * causticNet * (0.42 + 0.30 * isTopFace)
                     + vec3(0.16, 0.66, 0.78) * ribbonBand * (0.28 * isFrontFace + 0.26 * isTopFace);
    waterCol += causticGlow + cascadeGlow;
    waterCol = mix(waterCol, uDeepColor, 0.08 * isTopFace);

    // 4. Stylized wrap sunlight & grazing-angle Fresnel sky sheen
    float ndotl = clamp((dot(N, L) + 0.25) / 1.25, 0.0, 1.0);
    waterCol *= (0.86 + 0.24 * ndotl);

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
    waterCol = mix(waterCol, uSkyColor, clamp(fresnel * (0.14 + 0.22 * isTopFace), 0.0, 0.30));

    // 5. Crisp curling frothy white seafoam, undulating spillover crest & animated shoreline ripples
    float foamWave = sin(vWorldPos.z * 11.0 + uTime * 4.2 + vWorldPos.x * 4.5) * 0.016;
    float edgeBand = 1.0 - smoothstep(0.0, 0.068 + foamWave, distEdgeX);
    float sideSpray = edgeBand * isFrontFace * (1.0 - smoothstep(0.0, 0.72, distTop)) * (0.76 + 0.24 * sheetSurge);
    float wallFoam = max(edgeBand * isTopFace, sideSpray);
    float lipScallop = sin(vWorldPos.x * 15.0 + uTime * 4.2) * 0.026
                     + cos(vWorldPos.x * 9.0 - uTime * 3.1) * 0.018
                     + sin(vWorldPos.x * 23.0 + uTime * 5.6) * 0.009;
    float frontLine = isFrontFace * (1.0 - smoothstep(0.022, 0.115 + lipScallop, distTop));
    float frontCollar = isFrontFace * (1.0 - smoothstep(0.08, 0.22 + abs(lipScallop), distTop)) * 0.42;
    float topFrontRim = isTopFace * (1.0 - smoothstep(0.0, 0.105 + abs(lipScallop), distFrontZ)) * 0.98;
    float crestFoam = smoothstep(0.028, 0.044, vWaveHeight) * isTopFace * 0.68;

    // Animated shoreline ripple rings radiating smoothly off the left & right cliff edges
    float shoreRingWave = sin(distEdgeX * 34.0 - uTime * 4.8 + sin(vWorldPos.z * 5.0) * 0.8);
    float shoreRipples = smoothstep(0.76, 0.94, shoreRingWave) * (1.0 - smoothstep(0.06, 0.34, distEdgeX)) * isTopFace * 0.42;

    float foamMask = clamp(max(max(wallFoam, crestFoam), max(max(max(frontLine, frontCollar), topFrontRim), shoreRipples)), 0.0, 1.0);
    waterCol = mix(waterCol, uFoamColor, foamMask * 0.96);

    // 6. Glossy 2-step cel sun specular band + crisp star-diamond sun glints on TOP water pools ONLY!
    vec3 H = normalize(L + V);
    float ndoth = max(dot(N, H), 0.0);
    float celSpecSoft = smoothstep(0.84, 0.90, ndoth) * 0.24 * isTopFace;
    float celSpecCrisp = smoothstep(0.955, 0.980, ndoth) * 0.68 * (0.35 + 0.65 * isTopFace);
    float smoothGlint = pow(ndoth, 64.0) * 0.28 * isFrontFace;

    // Crisp 4-point diamond star sparkles dancing on calm top water pools (ZERO polka-dots on vertical waterfall!)
    vec2 spCell = vWorldPos.xz * 3.8 + vec2(uTime * 0.32, -uTime * 0.24);
    vec2 spId = floor(spCell);
    vec2 spGv = fract(spCell) - 0.5;
    float spPhase = sin(spId.x * 12.7 + spId.y * 23.1 + uTime * 4.6) * 0.5 + 0.5;
    float spDiamond = smoothstep(0.20, 0.0, abs(spGv.x) + abs(spGv.y));
    float topStarGlint = spDiamond * smoothstep(0.78, 0.98, spPhase) * smoothstep(0.65, 0.92, isTopFace) * 0.85;

    waterCol += vec3(1.0, 0.99, 0.95) * (celSpecSoft + celSpecCrisp + smoothGlint + topStarGlint);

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
      uShallowColor: { value: new THREE.Color('#24CDF6') },
      uDeepColor: { value: new THREE.Color('#0963A4') },
      uFoamColor: { value: new THREE.Color('#F7FDFF') },
      uSkyColor: { value: new THREE.Color('#5EC2F8') },
      uSunDir: { value: new THREE.Vector3(-10, 12, 9).normalize() },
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
  uniform int uGapCount;
  uniform float uGapXs[8];

  varying vec3 vWorldPos;
  varying vec2 vUv;

  void main() {
    float wx = vWorldPos.x;
    float wz = vWorldPos.z;

    // 1. Winding main alpine river snaking gracefully through the gorge (Z ~ -4.5 .. -8.8)
    float riverCenterZ = -6.0 + sin(wx * 0.21) * 1.95 + cos(wx * 0.11 + 1.1) * 1.05;
    float riverHalfW = 1.85 + 0.40 * sin(wx * 0.17 + 0.6);
    float distMainRiver = abs(wz - riverCenterZ) / riverHalfW;

    // 2. Feeder waterfall streams connecting EVERY foreground floor gap cleanly into the main river
    float feederMask = 0.0;
    for (int i = 0; i < 8; i++) {
      if (i >= uGapCount) break;
      float gx = uGapXs[i];
      float meander = sin((wz + 1.2) * 1.15 + float(i) * 1.7) * 0.22;
      float dx = abs(wx - (gx + meander));
      float inCorridor = smoothstep(0.0, -0.8, wz) * (1.0 - smoothstep(riverCenterZ - 0.5, riverCenterZ - 2.2, wz));
      float stream = (1.0 - smoothstep(0.32, 0.72, dx)) * inCorridor;
      feederMask = max(feederMask, stream);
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
    // Gentle valley depth shading
    bankCol *= mix(0.96, 0.78, smoothstep(-2.0, -18.0, wz));

    // 4. Shimmering turquoise river surface with flow ripples, caustics & edge foam
    float flowX = wx * 1.65 - uTime * 1.35;
    float rip1 = sin(flowX * 2.2 + wz * 3.1 + sin(wz * 1.8 - uTime * 0.9));
    float rip2 = cos(flowX * 3.4 - wz * 2.6 + uTime * 1.6);
    float ripVal = clamp((rip1 * 0.55 + rip2 * 0.45) * 0.5 + 0.5, 0.0, 1.0);
    float deepFactor = clamp(1.0 - distMainRiver * 0.85, 0.0, 1.0);
    vec3 waterCol = mix(uRiverShallow, uRiverDeep, deepFactor * 0.62);
    waterCol += vec3(0.08, 0.34, 0.44) * pow(ripVal, 3.0) * 0.55;

    // Smooth cel-ribbon sun glints & foamy rapids along banks and waterfall plunge pools
    float celRibbon = smoothstep(0.68, 0.88, ripVal);
    waterCol += vec3(0.75, 0.97, 1.0) * celRibbon * 0.36;
    float foamEdge = (1.0 - smoothstep(0.0, 0.16, abs(distMainRiver - 0.94))) * 0.60;
    float plungeFoam = feederMask * smoothstep(-2.8, -0.8, wz) * (0.38 + 0.25 * ripVal);
    waterCol = mix(waterCol, uFoamColor, clamp(max(foamEdge, plungeFoam), 0.0, 0.84));

    // Subtle sky sheen
    waterCol = mix(waterCol, uSkyColor, 0.14);

    vec3 col = mix(bankCol, waterCol, waterMask);

    // 5. Smooth atmospheric canyon mist blend + alpha feather so far edge melts invisibly into sky!
    float farHaze = smoothstep(-7.0, -18.5, wz);
    col = mix(col, uHazeColor, farHaze * 0.78);
    float farAlpha = smoothstep(-21.0, -11.5, wz);
    if (farAlpha < 0.005) discard;

    gl_FragColor = vec4(col, farAlpha);
  }
`;

/**
 * Continuous shimmering misty alpine river gorge floor (`Z = -0.6..-22.0`)
 * connecting every foreground floor-gap waterfall into a winding canyon river
 * between verdant terraced banks (1 draw call, ~672 tris, feathered horizon).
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
    depthWrite: false,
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

export function updateWaterTime(meshes: THREE.Object3D[] | null | undefined, t: number): void {
  if (!Array.isArray(meshes)) return;
  const time = Number.isFinite(t) ? t : 0;
  for (let i = 0; i < meshes.length; i++) {
    const item = meshes[i] as any;
    if (!item) continue;
    const mat = item.material;
    if (mat && mat.uniforms && mat.uniforms.uTime) {
      mat.uniforms.uTime.value = time;
    } else if (typeof item.traverse === 'function') {
      item.traverse((child: any) => {
        if (child.isMesh && child.material?.uniforms?.uTime) {
          child.material.uniforms.uTime.value = time;
        }
      });
    }
  }
}
