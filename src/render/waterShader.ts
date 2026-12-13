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

    // 1. Beer-Lambert optical absorption (shallow bright turquoise -> deep sapphire)
    vec3 absorption = exp(-distTop * vec3(1.85, 0.52, 0.18));
    vec3 waterCol = mix(uDeepColor, uShallowColor, clamp(absorption.g * 0.75 + absorption.r * 0.35, 0.0, 1.0));

    // 2. Subtle underwater ripple refraction of wet terracotta cliff walls near gap sides
    float refractWobble = sin(vWorldPos.y * 12.0 - uTime * 3.4 + vWorldPos.x * 7.0) * 0.028;
    float wetWallDist = max(distEdgeX + refractWobble, 0.0);
    float submergedCliff = (1.0 - smoothstep(0.0, 0.18, wetWallDist)) * smoothstep(0.02, 0.25, distTop);
    vec3 wetClayRefract = vec3(0.12, 0.22, 0.26); // wet terracotta seen through deep turquoise
    waterCol = mix(waterCol, wetClayRefract, submergedCliff * 0.42 * isFrontFace);

    // 3. Dancing bright jewel-turquoise underwater caustic ribbons & lattice filaments
    float warpA = sin(vWorldPos.y * 5.8 - uTime * 2.2 + vWorldPos.x * 4.5) * 0.65;
    float rib1 = 1.0 - abs(sin(vWorldPos.x * 8.4 + warpA + uTime * 2.1 + vWorldPos.z * 4.2));
    float rib2 = 1.0 - abs(sin((vWorldPos.x * 6.2 - vWorldPos.y * 3.8) - uTime * 2.6 + vWorldPos.z * 5.6));
    float causticNet = pow(clamp(rib1 * rib2, 0.0, 1.0), 3.6);
    float ribbonBand = pow(clamp(rib1, 0.0, 1.0), 5.5) * (1.0 - smoothstep(0.05, 1.10, distTop));
    vec3 causticGlow = vec3(0.08, 0.48, 0.58) * causticNet * (0.50 + 0.26 * isTopFace)
                     + vec3(0.14, 0.60, 0.70) * ribbonBand * (0.38 * isFrontFace + 0.26 * isTopFace);
    waterCol += causticGlow;
    waterCol = mix(waterCol, uDeepColor, 0.14 * isTopFace);

    // 4. Diffuse sunlight & restrained grazing-angle Fresnel sky sheen
    float ndotl = max(dot(N, L), 0.0);
    waterCol *= (0.78 + 0.30 * ndotl);

    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
    waterCol = mix(waterCol, uSkyColor, clamp(fresnel * (0.10 + 0.16 * isTopFace), 0.0, 0.22));

    // 5. Crisp curling white seafoam strictly along cliff edges, front waterline & wave crests
    float foamWave = sin(vWorldPos.z * 11.0 + uTime * 3.8 + vWorldPos.x * 4.0) * 0.014;
    float edgeBand = 1.0 - smoothstep(0.0, 0.052 + foamWave, distEdgeX);
    float wallFoam = edgeBand * clamp(isTopFace + isFrontFace * (1.0 - smoothstep(0.0, 0.20, distTop)), 0.0, 1.0);
    float frontLine = isFrontFace * (1.0 - smoothstep(0.012, 0.045 + foamWave, distTop));
    float topFrontRim = isTopFace * (1.0 - smoothstep(0.0, 0.045, distFrontZ)) * 0.90;
    float crestFoam = smoothstep(0.036, 0.047, vWaveHeight) * isTopFace * 0.55;
    float rippleLine = smoothstep(0.95, 0.995, sin(vWorldPos.x * 13.0 - uTime * 4.0 + vWorldPos.z * 5.0)) *
      isTopFace * 0.12;

    float foamMask = clamp(max(max(wallFoam, crestFoam), max(max(frontLine, topFrontRim), rippleLine)), 0.0, 1.0);
    waterCol = mix(waterCol, uFoamColor, foamMask * 0.94);

    // 6. Glossy upper-left sun specular + dancing wave-crest sparkles
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 96.0) * (0.48 + 0.46 * isTopFace);
    float sparkleWave = sin(vWorldPos.x * 18.0 + uTime * 4.8 + vWorldPos.z * 12.0)
                      * cos(vWorldPos.x * 14.0 - uTime * 3.9 - vWorldPos.z * 16.0);
    float crestSparkle = pow(clamp(sparkleWave, 0.0, 1.0), 6.0) * isTopFace * smoothstep(0.010, 0.036, vWaveHeight);
    waterCol += vec3(1.0, 0.99, 0.95) * (spec + crestSparkle * 0.72);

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
      uShallowColor: { value: new THREE.Color('#18B6EA') },
      uDeepColor: { value: new THREE.Color('#07568E') },
      uFoamColor: { value: new THREE.Color('#F5FCFF') },
      uSkyColor: { value: new THREE.Color('#4DB4F0') },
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
