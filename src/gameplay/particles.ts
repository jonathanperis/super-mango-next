import * as THREE from 'three';

const DUST_POOL_SIZE = 72;
const SPARKLE_POOL_SIZE = 120;
const GLINT_POOL_SIZE = 64;
const SPLASH_POOL_SIZE = 48;
const RIPPLE_POOL_SIZE = 16;
const WOOD_POOL_SIZE = 56;
const SHOCKWAVE_POOL_SIZE = 10;
const RING_POOL_SIZE = RIPPLE_POOL_SIZE + SHOCKWAVE_POOL_SIZE;
const POPUP_POOL_SIZE = 12;
const POPUP_SLOT_W = 256;
const POPUP_SLOT_H = 96;
const POPUP_ATLAS_COLS = 2;
const POPUP_ATLAS_ROWS = 6;
export const AMBIENT_WRAP_HALF = 15.0;
export const AMBIENT_WRAP_SPAN = AMBIENT_WRAP_HALF * 2;
export const AMBIENT_BUTTERFLY_COUNT = 28;
const POLLEN_COUNT = 168;

/**
 * Computes world-anchored X position for ambient butterflies, petals, and motes
 * matching the vertex shader's Euclidean modulo wrap around `camFocusX`.
 */
export function computeAmbientMoteWrappedX(
  seedX: number,
  speedX: number,
  driftTime: number,
  camFocusX: number,
  wrapHalf = AMBIENT_WRAP_HALF
): { offsetX: number; worldX: number } {
  const wrapSpan = wrapHalf * 2;
  const worldDriftX = seedX + speedX * driftTime;
  const raw = worldDriftX - camFocusX + wrapHalf;
  const offsetX = raw - wrapSpan * Math.floor(raw / wrapSpan) - wrapHalf;
  return { offsetX, worldX: camFocusX + offsetX };
}

const _dummyPos = new THREE.Vector3();
const _dummyQuat = new THREE.Quaternion();
const _dummyEuler = new THREE.Euler();
const _dummyScale = new THREE.Vector3();
const _dummyMat = new THREE.Matrix4();
const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
const _tmpColor = new THREE.Color();
const _tmpColor2 = new THREE.Color();
const _whiteColor = new THREE.Color(0xffffff);

const PUFF_PALETTE = [0xfff7e6, 0xf7e6ca, 0xfff0d0];
const MEADOW_PUFF_PALETTE = [0xfff7e6, 0xf2ebd2, 0xe8f5d4, 0xf6e2c2];
const CLOVER_FLECK_PALETTE = [0x58c444, 0x7ce258, 0x46a235, 0x94ec68];
const SOIL_CRUMBLE_PALETTE = [0xc87f46, 0xb26834, 0xde9e5c, 0x93532a, 0x5bb842];
const WOOD_CHIP_PALETTE = [0xc27e46, 0xa86534, 0xd8995a];
const WHIMSY_PETAL_PALETTE = [0x5cf2ff, 0xff78d4, 0xffe458, 0xb886ff, 0x72f6a8, 0xffffff];
const CELEBRATION_PALETTE = [0xffe054, 0xffd23f, 0xff6b7a, 0x56df84, 0x55d4ff, 0xfff6d2];
const CHECKPOINT_PALETTE = [0x4de680, 0xffe45e, 0x7ceeff, 0xffffff];
const STOMP_PALETTE = [0xffe44d, 0xff6b8b, 0x56e8ff, 0x6ef08c];

/**
 * Generates a crisp-edged storybook puffy toon cloud texture
 * (warm sunlit cream highlight, soft cel-shaded lower crescent, crisp warm rim outline).
 */
function createSoftPuffTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const lobes = [
    { x: 64, y: 62, r: 36 },
    { x: 42, y: 68, r: 24 },
    { x: 86, y: 68, r: 24 },
    { x: 52, y: 46, r: 23 },
    { x: 76, y: 48, r: 22 },
  ];

  // 1. Crisp warm cel-shaded caramel outer silhouette rim
  ctx.fillStyle = 'rgba(184, 156, 120, 0.96)';
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(l.x, l.y, l.r + 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Soft cel-shaded warm-peach lower crescent body
  ctx.fillStyle = 'rgba(247, 232, 208, 0.98)';
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(l.x, l.y, l.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Sunlit bright ivory-cream upper puff crown (clean toon highlight!)
  ctx.fillStyle = 'rgba(255, 253, 246, 1.0)';
  for (const l of lobes) {
    ctx.beginPath();
    ctx.arc(l.x - l.r * 0.12, l.y - l.r * 0.16, l.r * 0.84, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Delicate feathered rim kiss so scaling stays smooth at every distance
  const rimGrad = ctx.createRadialGradient(60, 56, 26, 64, 62, 58);
  rimGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  rimGrad.addColorStop(0.84, 'rgba(255, 252, 242, 0.08)');
  rimGrad.addColorStop(1.0, 'rgba(255, 252, 242, 0.0)');
  ctx.fillStyle = rimGrad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let _sharedStarGlintTex: THREE.CanvasTexture | null = null;
let _sharedStarGlintRefs = 0;

/**
 * Generates (and ref-counted shares) a crisp 4-point radial diamond star-glint sprite texture
 * (tight luminous pinpoint core + razor-tapered cross rays, zero blocky corners!).
 * Shared between `ParticleSystem` and `SandboxEntities` to avoid duplicate GPU textures.
 */
export function createStarGlintTexture(): THREE.CanvasTexture {
  if (_sharedStarGlintTex) {
    _sharedStarGlintRefs++;
    return _sharedStarGlintTex;
  }

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.19);
  coreGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  coreGrad.addColorStop(0.32, 'rgba(255, 250, 214, 0.88)');
  coreGrad.addColorStop(0.68, 'rgba(255, 224, 110, 0.22)');
  coreGrad.addColorStop(1.0, 'rgba(255, 204, 64, 0.0)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.19, 0, Math.PI * 2);
  ctx.fill();

  const drawRay = (angle, length, halfWidth, alpha) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    const grad = ctx.createLinearGradient(0, 0, length, 0);
    grad.addColorStop(0.0, `rgba(255, 255, 255, ${alpha})`);
    grad.addColorStop(0.42, `rgba(255, 245, 186, ${alpha * 0.82})`);
    grad.addColorStop(0.80, `rgba(255, 220, 96, ${alpha * 0.24})`);
    grad.addColorStop(1.0, 'rgba(255, 200, 60, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -halfWidth);
    ctx.quadraticCurveTo(length * 0.24, -halfWidth * 0.22, length, 0);
    ctx.quadraticCurveTo(length * 0.24, halfWidth * 0.22, 0, halfWidth);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  for (let i = 0; i < 4; i++) {
    drawRay((i * Math.PI) / 2, size * 0.49, 5.6, 1.0);
  }
  for (let i = 0; i < 4; i++) {
    drawRay((i * Math.PI) / 2 + Math.PI / 4, size * 0.22, 2.5, 0.58);
  }

  // Crisp inner pinpoint diamond gleam for extra jewel-like collectible sparkle
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.10);
  ctx.lineTo(cx + size * 0.10, cy);
  ctx.lineTo(cx, cy + size * 0.10);
  ctx.lineTo(cx - size * 0.10, cy);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const rawDispose = tex.dispose.bind(tex);
  tex.dispose = () => {
    _sharedStarGlintRefs = Math.max(0, _sharedStarGlintRefs - 1);
    if (_sharedStarGlintRefs === 0) {
      if (_sharedStarGlintTex === tex) _sharedStarGlintTex = null;
      rawDispose();
    }
  };
  _sharedStarGlintTex = tex;
  _sharedStarGlintRefs = 1;
  return tex;
}

/**
 * Creates a camera-aligned instanced billboard ShaderMaterial supporting per-instance
 * position+scale (via aPosScale vec4), rotation (aRot), RGB color (aCol), and alpha (aAlpha).
 * Renders an entire pool (e.g. 64 dust puffs or 48 star glints) in ONE GPU draw call!
 */
function createInstancedBillboardMaterial(map, { additive = false } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aPosScale;
      attribute vec4 aColAlpha;
      attribute float aRot;
      varying vec2 vUv;
      varying vec4 vColAlpha;

      void main() {
        vUv = uv;
        vColAlpha = aColAlpha;
        float sc = aPosScale.w;
        if (sc <= 0.0001 || aColAlpha.a <= 0.001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 mvCenter = modelViewMatrix * vec4(aPosScale.xyz, 1.0);
        float c = cos(aRot);
        float s = sin(aRot);
        vec2 quad = vec2(
          position.x * c - position.y * s,
          position.x * s + position.y * c
        ) * sc;
        mvCenter.xy += quad;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec4 vColAlpha;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float alpha = tex.a * vColAlpha.a;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(tex.rgb * vColAlpha.rgb, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/**
 * Procedural instanced billboard shader for ambient floating golden sun-motes,
 * tumbling dandelion petals, and fluttering pastel meadow butterflies in daylight —
 * morphing smoothly into glowing starlight fireflies & drifting starlight wisps in
 * Whimsy Mode — 1 GPU draw call, zero textures, zero allocations!
 */
function createAmbientMoteMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0.0 },
      uCamFocusX: { value: 4.0 },
      uWonderMix: { value: 0.0 },
      uWonderPulse: { value: 0.0 },
      uDriftTime: { value: new THREE.Vector2(0.0, 0.0) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uCamFocusX;
      uniform float uWonderMix;
      uniform float uWonderPulse;
      uniform vec2 uDriftTime;

      attribute vec4 aSeedPos;      // (initOffsetX, baseY, baseZ, speedX)
      attribute vec4 aSeedAnim;     // (bobFreq, bobAmp, phase, spinOrFlapFreq)
      attribute vec4 aSeedStyle;    // (baseScale, dayOpacity, kind, 0.0)
      attribute vec3 aDayColor;
      attribute vec3 aFireflyColor;

      varying vec2 vUv;
      varying vec4 vColAlpha;
      varying float vKind;
      varying float vFlap;

      void main() {
        vUv = uv;
        float kind = aSeedStyle.z;
        vKind = kind;
        float isButterfly = step(1.5, kind);

        float wrapHalf = 15.0;
        float wrapSpan = 30.0;
        float driftT = mix(uDriftTime.x, uDriftTime.y, isButterfly);
        float worldDriftX = aSeedPos.x + aSeedPos.w * driftT;
        float offsetX = mod((worldDriftX - uCamFocusX) + wrapHalf, wrapSpan) - wrapHalf;

        float bobFreq = aSeedAnim.x;
        float bobAmp = aSeedAnim.y;
        float phase = aSeedAnim.z;

        float spiralB = sin(uTime * (bobFreq * 0.7) + phase) * 0.28;
        float spiralM = (uWonderMix + uWonderPulse * 0.85) * sin(uTime * (bobFreq * 1.45) + phase * 1.7) * 0.24;
        float x = uCamFocusX + offsetX + mix(spiralM, spiralB, isButterfly);

        float yWaveB = sin(uTime * bobFreq + phase) * bobAmp + cos(uTime * bobFreq * 0.45 + phase * 1.3) * 0.12;
        float yWaveM = sin(uTime * (bobFreq * (1.0 + 0.35 * uWonderMix)) + phase) * (bobAmp * (1.0 + 0.55 * uWonderMix));
        float y = aSeedPos.y + mix(yWaveM, yWaveB, isButterfly) + uWonderPulse * 0.18;
        float z = aSeedPos.z + cos(uTime * bobFreq * 0.72 + phase) * 0.16;

        float dayPulse = mix(0.78 + 0.28 * sin(uTime * 2.0 + phase), 1.0, isButterfly);
        float fireflyTwinkle = 0.58 + 0.68 * (0.5 + 0.5 * sin(uTime * (3.6 + bobFreq) + phase * 2.3));
        float pulse = mix(dayPulse, fireflyTwinkle, uWonderMix);
        float sc = aSeedStyle.x * (1.0 + mix(0.42, 0.22, isButterfly) * uWonderMix + uWonderPulse * 0.36) * pulse;

        float edgeFade = smoothstep(0.0, 2.2, wrapHalf - abs(offsetX));
        float baseAlpha = mix(aSeedStyle.y, 0.72 + 0.26 * fireflyTwinkle, uWonderMix) + uWonderPulse * 0.22;
        float alpha = clamp(baseAlpha * edgeFade, 0.0, 1.0);

        vec3 rgb = mix(aDayColor, aFireflyColor, uWonderMix);
        vColAlpha = vec4(rgb, alpha);

        float dirSign = aSeedPos.w >= 0.0 ? 1.0 : -1.0;
        float slopeTilt = cos(uTime * bobFreq + phase) * 0.24 * dirSign;
        float rotB = slopeTilt + (dirSign < 0.0 ? 3.14159265 * uWonderMix : 0.0);
        float rotM = uTime * aSeedAnim.w + phase;
        float rot = mix(rotM, rotB, isButterfly);
        vFlap = mix(1.0, 0.30 + 0.70 * abs(sin(uTime * aSeedAnim.w + phase)), isButterfly);

        if (sc <= 0.0001 || alpha <= 0.001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 mvCenter = modelViewMatrix * vec4(x, y, z, 1.0);
        float c = cos(rot);
        float s = sin(rot);
        vec2 quad = vec2(
          position.x * c - position.y * s,
          position.x * s + position.y * c
        ) * sc;
        mvCenter.xy += quad;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uWonderMix;
      varying vec2 vUv;
      varying vec4 vColAlpha;
      varying float vKind;
      varying float vFlap;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.05) discard;

        // 1. Daylight golden sun-mote soft glowing bokeh orb (vKind ~ 0)
        float moteOrb = smoothstep(1.0, 0.08, r);
        float moteCore = smoothstep(0.45, 0.0, r);
        float sunMoteAlpha = moteOrb * 0.65 + moteCore * 0.45;

        // 2. Daylight tumbling dandelion petal / meadow fluff wisp (vKind ~ 1)
        vec2 dp = vec2(p.x * 1.65, p.y * 0.92 + sin(p.x * 3.0) * 0.14);
        float petalDist = length(dp);
        float petalShape = smoothstep(0.76, 0.28, petalDist);
        float petalHighlight = smoothstep(0.42, 0.0, length(dp - vec2(-0.12, 0.16)));

        // 3. Daylight fluttering pastel meadow butterfly (vKind ~ 2)
        float flapW = max(0.28, vFlap);
        vec2 bp = vec2(abs(p.x) / flapW, p.y);
        float upperWing = smoothstep(0.44, 0.24, length((bp - vec2(0.44, 0.26)) * vec2(1.05, 1.18)));
        float lowerWing = smoothstep(0.35, 0.18, length((bp - vec2(0.32, -0.24)) * vec2(1.15, 1.12)));
        float wings = max(upperWing, lowerWing);
        float wingSpot = smoothstep(0.20, 0.04, length(bp - vec2(0.48, 0.29))) * wings;
        float body = smoothstep(0.11, 0.04, abs(p.x)) * smoothstep(0.42, 0.16, abs(p.y));
        float butterflyAlpha = clamp(max(wings, body), 0.0, 1.0);

        // 4. Whimsy Mode glowing starlight firefly & drifting starlight wisp
        float ffHalo = pow(max(0.0, 1.0 - r), 2.1);
        float ffCore = smoothstep(0.36, 0.0, r);
        float ffCross = smoothstep(0.82, 0.0, abs(p.x) * 1.15 + abs(p.y) * 3.4)
                      + smoothstep(0.82, 0.0, abs(p.y) * 1.15 + abs(p.x) * 3.4);
        float fireflyAlpha = clamp(ffHalo * 0.72 + ffCore * 0.95 + ffCross * 0.35, 0.0, 1.0);

        // Starlight wisp for transformed butterflies: luminous golden-aurora comet head + trailing curved starlight tail
        float wispHead = smoothstep(0.42, 0.0, length(p - vec2(0.24, 0.06)));
        float wispStar = smoothstep(0.72, 0.0, abs(p.x - 0.24) * 1.25 + abs(p.y - 0.06) * 3.6)
                       + smoothstep(0.72, 0.0, abs(p.y - 0.06) * 1.25 + abs(p.x - 0.24) * 3.6);
        float tailCurve = p.y - 0.06 - sin((p.x + 0.4) * 3.6) * 0.17;
        float wispTail = smoothstep(0.26, 0.0, abs(tailCurve))
                       * smoothstep(-0.96, 0.22, p.x) * (1.0 - smoothstep(0.18, 0.44, p.x));
        float wispAlpha = clamp(wispHead * 0.98 + wispStar * 0.62 + wispTail * 0.78, 0.0, 1.0);

        float isPetal = step(0.5, vKind) * (1.0 - step(1.5, vKind));
        float isButterfly = step(1.5, vKind);

        float dayAlpha = mix(sunMoteAlpha, petalShape, isPetal);
        dayAlpha = mix(dayAlpha, butterflyAlpha, isButterfly);
        float whimsyAlpha = mix(fireflyAlpha, wispAlpha, isButterfly);
        float shapeAlpha = mix(dayAlpha, whimsyAlpha, uWonderMix);
        float alpha = shapeAlpha * vColAlpha.a;
        if (alpha < 0.005) discard;

        vec3 dayCol = mix(vColAlpha.rgb, mix(vColAlpha.rgb, vec3(1.0, 0.99, 0.94), petalHighlight * 0.55), isPetal);
        vec3 bflyCol = mix(vColAlpha.rgb, vec3(1.0, 0.98, 0.92), wingSpot * 0.55);
        bflyCol = mix(bflyCol, vec3(0.32, 0.22, 0.18), body * 0.78);
        dayCol = mix(dayCol, bflyCol, isButterfly);

        vec3 whimsyCol = mix(vColAlpha.rgb, vec3(1.0, 1.0, 0.96), clamp(mix(ffCore, wispHead, isButterfly) * 0.85, 0.0, 1.0));
        vec3 hdrFirefly = whimsyCol * (1.38 + ffCore * 1.15 + wispHead * 1.10);
        vec3 finalCol = mix(dayCol, hdrFirefly, uWonderMix);
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
}

function drawPopupAtlasSlot(
  ctx: CanvasRenderingContext2D,
  slotIndex: number,
  text: string,
  fillHex: string,
  strokeHex = '#2a1a12'
) {
  const col = slotIndex % POPUP_ATLAS_COLS;
  const row = Math.floor(slotIndex / POPUP_ATLAS_COLS);
  const sx = col * POPUP_SLOT_W;
  const sy = row * POPUP_SLOT_H;

  ctx.clearRect(sx, sy, POPUP_SLOT_W, POPUP_SLOT_H);

  ctx.save();
  ctx.beginPath();
  ctx.rect(sx, sy, POPUP_SLOT_W, POPUP_SLOT_H);
  ctx.clip();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fontSize = text.length > 8 ? 34 : text.length > 5 ? 40 : 46;
  ctx.font = `900 ${fontSize}px "Fredoka", "Nunito", system-ui, -apple-system, sans-serif`;

  const cx = sx + POPUP_SLOT_W * 0.5;
  const cy = sy + POPUP_SLOT_H * 0.52;

  // Soft dark toy drop shadow
  ctx.shadowColor = 'rgba(18, 12, 8, 0.55)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;

  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = strokeHex;
  ctx.strokeText(text, cx, cy);

  ctx.shadowColor = 'transparent';
  const grad = ctx.createLinearGradient(0, sy + POPUP_SLOT_H * 0.2, 0, sy + POPUP_SLOT_H * 0.85);
  grad.addColorStop(0.0, '#ffffff');
  grad.addColorStop(0.32, fillHex);
  grad.addColorStop(1.0, fillHex);
  ctx.fillStyle = grad;
  ctx.fillText(text, cx, cy);
  ctx.restore();
}

/**
 * Single GPU-instanced ring ShaderMaterial supporting per-instance RGB + smooth alpha
 * (`aRingColorAlpha`) for both flat turquoise water ripples and 3D bouncepad/ground-pound shockwaves.
 */
function createInstancedRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec4 aRingColorAlpha;
      varying vec4 vColorAlpha;

      void main() {
        vColorAlpha = aRingColorAlpha;
        if (aRingColorAlpha.a <= 0.002) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec4 vColorAlpha;

      void main() {
        if (vColorAlpha.a <= 0.004) discard;
        gl_FragColor = vColorAlpha;
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
}

/**
 * Single GPU-instanced billboard ShaderMaterial sampling a shared 2x6 popup texture atlas
 * (replaces 12 individual CanvasTextures + 12 SpriteMaterials -> -11 GPU textures & 1 draw call!).
 */
function createInstancedPopupAtlasMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aPosScaleX;
      attribute vec3 aScaleYOpacitySlot;
      varying vec2 vUv;
      varying float vOpacity;

      void main() {
        vOpacity = aScaleYOpacitySlot.y;
        if (aPosScaleX.w <= 0.0001 || vOpacity <= 0.002) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float slot = aScaleYOpacitySlot.z;
        float col = mod(slot, 2.0);
        float row = floor(slot * 0.5 + 0.001);
        vUv = vec2((col + uv.x) * 0.5, (5.0 - row + uv.y) / 6.0);
        vec4 mvCenter = modelViewMatrix * vec4(aPosScaleX.xyz, 1.0);
        mvCenter.xy += vec2(position.x * aPosScaleX.w, position.y * aScaleYOpacitySlot.x);
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vOpacity;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float alpha = tex.a * vOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(tex.rgb, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  });
}

/**
 * Pooled, GPU-instanced 3D toy particle & world-space popup system with zero per-frame allocations.
 *
 * Batches ~350+ dynamic particles into minimal GPU draw calls (all idle pools hidden):
 * - Instanced billboard clay dust puffs (1 draw call for 72 puffs)
 * - Instanced additive 4-point diamond star-glints (1 draw call for 64 glints, shared texture)
 * - Instanced golden sparkles & festive confetti (1 draw call for 120 gems)
 * - Instanced glossy turquoise splash droplets & telegraph bubbles (1 draw call for 48)
 * - Instanced cedar wood chips (1 draw call for 32)
 * - Instanced sunlit floating pollen motes & butterflies (1 draw call for 64)
 * - Instanced unified ring pool for water ripples + shockwaves (1 draw call for 26 rings)
 * - Instanced shared 2x6 CanvasTexture atlas for floating world-space popups (1 texture, 1 draw call!)
 */
export class ParticleSystem {
  _scene: THREE.Scene;
  group: THREE.Group;
  _time: number;
  _rngState: number;
  _puffTex: THREE.CanvasTexture;
  _glintTex: THREE.CanvasTexture;
  _quadGeo: THREE.PlaneGeometry;
  _sparkleGeo: THREE.OctahedronGeometry;
  _splashGeo: THREE.SphereGeometry;
  _woodGeo: THREE.DodecahedronGeometry;
  _ringGeo: THREE.TorusGeometry;
  _ringColorAlpha: Float32Array;
  _ringColorAlphaAttr: THREE.InstancedBufferAttribute;
  _ringMat: THREE.ShaderMaterial;
  _ringMesh: THREE.InstancedMesh;
  _pollenGeo: any;
  _dustGeo: any;
  _dustMat: THREE.ShaderMaterial;
  _dustMesh: THREE.Mesh;
  _dustPool: any[];
  _glintGeo: any;
  _glintMat: THREE.ShaderMaterial;
  _glintMesh: THREE.Mesh;
  _glintPool: any[];
  _sparkleMat: THREE.MeshStandardMaterial;
  _sparkleMesh: THREE.InstancedMesh;
  _sparklePool: any[];
  _splashMat: THREE.MeshStandardMaterial;
  _splashMesh: THREE.InstancedMesh;
  _splashPool: any[];
  _woodMat: THREE.MeshStandardMaterial;
  _woodMesh: THREE.InstancedMesh;
  _woodPool: any[];
  _pollenMat: THREE.ShaderMaterial;
  _pollenMesh: THREE.Mesh;
  _pollen: any[];
  _popupAtlasCanvas: HTMLCanvasElement;
  _popupAtlasCtx: CanvasRenderingContext2D;
  _popupAtlasTex: THREE.CanvasTexture;
  _popupGeo: any;
  _popupMat: THREE.ShaderMaterial;
  _popupMesh: THREE.Mesh;
  _ripplePool: any[];
  _shockPool: any[];
  _popupPool: any[];
  _dustCursor: number;
  _sparkleCursor: number;
  _glintCursor: number;
  _splashCursor: number;
  _rippleCursor: number;
  _woodCursor: number;
  _shockCursor: number;
  _popupCursor: number;
  _dustHasActive: boolean;
  _glintHasActive: boolean;
  _sparkleHasActive: boolean;
  _splashHasActive: boolean;
  _woodHasActive: boolean;
  _ringHasActive: boolean;
  _popupHasActive: boolean;
  _lastPollenWonderMix: number;
  _pollenDriftTime: number;
  _butterflyDriftTime: number;

  constructor(scene: THREE.Scene) {
    this._scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'ParticlesGroup';
    this.group.userData.excludeFromAO = true;
    scene.add(this.group);

    this._time = 0;
    this._rngState = 1337421;

    this._puffTex = createSoftPuffTexture();
    this._glintTex = createStarGlintTexture();

    this._quadGeo = new THREE.PlaneGeometry(1, 1);
    this._sparkleGeo = new THREE.OctahedronGeometry(1, 0);
    this._splashGeo = new THREE.SphereGeometry(1, 8, 6);
    this._woodGeo = new THREE.DodecahedronGeometry(0.56, 0);
    this._ringGeo = new THREE.TorusGeometry(0.84, 0.14, 6, 24);
    this._ringGeo.rotateX(-Math.PI / 2);

    // 1. Instanced Billboard Clay Dust Pool (1 draw call, hidden when idle)
    this._dustGeo = this._makeInstancedBillboardGeo(DUST_POOL_SIZE);
    this._dustMat = createInstancedBillboardMaterial(this._puffTex, { additive: false });
    this._dustMesh = new THREE.Mesh(this._dustGeo.geo, this._dustMat);
    this._dustMesh.name = 'InstancedClayDust';
    this._dustMesh.visible = false;
    this._dustMesh.frustumCulled = false;
    this._dustMesh.renderOrder = 6;
    this._dustMesh.userData.excludeFromAO = true;
    this.group.add(this._dustMesh);
    this._dustPool = this._createDustPool();

    // 2. Instanced Additive 4-Point Star-Glint Pool (1 draw call, hidden when idle)
    this._glintGeo = this._makeInstancedBillboardGeo(GLINT_POOL_SIZE);
    this._glintMat = createInstancedBillboardMaterial(this._glintTex, { additive: true });
    this._glintMesh = new THREE.Mesh(this._glintGeo.geo, this._glintMat);
    this._glintMesh.name = 'InstancedStarGlints';
    this._glintMesh.visible = false;
    this._glintMesh.frustumCulled = false;
    this._glintMesh.renderOrder = 9;
    this._glintMesh.userData.excludeFromAO = true;
    this.group.add(this._glintMesh);
    this._glintPool = this._createGlintPool();

    // 3. Instanced Sparkle & Festive Confetti Pool (1 draw call, hidden when idle)
    this._sparkleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x5c4c24,
      emissiveIntensity: 0.72,
      roughness: 0.18,
      metalness: 0.28,
    });
    this._sparkleMesh = new THREE.InstancedMesh(this._sparkleGeo, this._sparkleMat, SPARKLE_POOL_SIZE);
    this._sparkleMesh.name = 'InstancedSparkles';
    this._sparkleMesh.visible = false;
    this._sparkleMesh.frustumCulled = false;
    this._sparkleMesh.castShadow = false;
    this._sparkleMesh.receiveShadow = false;
    this._sparkleMesh.userData.excludeFromAO = true;
    this.group.add(this._sparkleMesh);
    this._sparklePool = this._createSparklePool();

    // 4. Instanced Splash Droplet & Bubble Pool (1 draw call, hidden when idle)
    this._splashMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.14,
      metalness: 0.08,
      emissive: 0x169ee0,
      emissiveIntensity: 0.26,
    });
    this._splashMesh = new THREE.InstancedMesh(this._splashGeo, this._splashMat, SPLASH_POOL_SIZE);
    this._splashMesh.name = 'InstancedSplash';
    this._splashMesh.visible = false;
    this._splashMesh.frustumCulled = false;
    this._splashMesh.castShadow = false;
    this._splashMesh.receiveShadow = false;
    this._splashMesh.userData.excludeFromAO = true;
    this.group.add(this._splashMesh);
    this._splashPool = this._createSplashPool();

    // 5. Instanced Matte Clay-Ochre Earth Crumbles, Moss Clods & Cedar Wood-Chip Pool (1 draw call, hidden when idle)
    this._woodMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.0,
    });
    this._woodMesh = new THREE.InstancedMesh(this._woodGeo, this._woodMat, WOOD_POOL_SIZE);
    this._woodMesh.name = 'InstancedWoodChips';
    this._woodMesh.visible = false;
    this._woodMesh.frustumCulled = false;
    this._woodMesh.castShadow = false;
    this._woodMesh.receiveShadow = true;
    this._woodMesh.userData.excludeFromAO = true;
    this.group.add(this._woodMesh);
    this._woodPool = this._createWoodPool();

    // 6. Instanced Sunlit Golden Sun-Motes & Floating Dandelion Petals -> Starlight Fireflies in Whimsy Mode (1 draw call)
    this._pollenGeo = this._makeInstancedAmbientMoteGeo(POLLEN_COUNT);
    this._pollenMat = createAmbientMoteMaterial();
    this._pollenMesh = new THREE.Mesh(this._pollenGeo.geo, this._pollenMat);
    this._pollenMesh.name = 'InstancedAmbientMotes';
    this._pollenMesh.frustumCulled = false;
    this._pollenMesh.castShadow = false;
    this._pollenMesh.receiveShadow = false;
    this._pollenMesh.renderOrder = 8;
    this._pollenMesh.userData.excludeFromAO = true;
    this.group.add(this._pollenMesh);
    this._pollen = this._createPollenMotes();

    // 7. Unified Instanced Ring Pool (water ripples + bouncepad/ground-pound shockwaves, 1 draw call, hidden when idle)
    this._ringColorAlpha = new Float32Array(RING_POOL_SIZE * 4);
    this._ringColorAlphaAttr = new THREE.InstancedBufferAttribute(this._ringColorAlpha, 4);
    this._ringColorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this._ringGeo.setAttribute('aRingColorAlpha', this._ringColorAlphaAttr);
    this._ringMat = createInstancedRingMaterial();
    this._ringMesh = new THREE.InstancedMesh(this._ringGeo, this._ringMat, RING_POOL_SIZE);
    this._ringMesh.name = 'InstancedRings';
    this._ringMesh.visible = false;
    this._ringMesh.frustumCulled = false;
    this._ringMesh.castShadow = false;
    this._ringMesh.receiveShadow = false;
    this._ringMesh.renderOrder = 6;
    this._ringMesh.userData.excludeFromAO = true;
    this.group.add(this._ringMesh);
    this._ripplePool = this._createRipplePool();
    this._shockPool = this._createShockwavePool();

    // 8. Shared 2x6 CanvasTexture Atlas + Instanced Billboard World Popups (1 texture, 1 draw call, hidden when idle!)
    this._popupAtlasCanvas = document.createElement('canvas');
    this._popupAtlasCanvas.width = POPUP_SLOT_W * POPUP_ATLAS_COLS;
    this._popupAtlasCanvas.height = POPUP_SLOT_H * POPUP_ATLAS_ROWS;
    this._popupAtlasCtx = this._popupAtlasCanvas.getContext('2d');
    this._popupAtlasTex = new THREE.CanvasTexture(this._popupAtlasCanvas);
    this._popupAtlasTex.colorSpace = THREE.SRGBColorSpace;
    this._popupGeo = this._makeInstancedPopupGeo(POPUP_POOL_SIZE);
    this._popupMat = createInstancedPopupAtlasMaterial(this._popupAtlasTex);
    this._popupMesh = new THREE.Mesh(this._popupGeo.geo, this._popupMat);
    this._popupMesh.name = 'InstancedPopups';
    this._popupMesh.visible = false;
    this._popupMesh.frustumCulled = false;
    this._popupMesh.renderOrder = 14;
    this._popupMesh.userData.excludeFromAO = true;
    this.group.add(this._popupMesh);
    this._popupPool = this._createPopupPool();

    this._dustCursor = 0;
    this._sparkleCursor = 0;
    this._glintCursor = 0;
    this._splashCursor = 0;
    this._rippleCursor = 0;
    this._woodCursor = 0;
    this._shockCursor = 0;
    this._popupCursor = 0;
    this._dustHasActive = false;
    this._glintHasActive = false;
    this._sparkleHasActive = false;
    this._splashHasActive = false;
    this._woodHasActive = false;
    this._ringHasActive = false;
    this._popupHasActive = false;
    this._lastPollenWonderMix = -1;
    this._pollenDriftTime = 0;
    this._butterflyDriftTime = 0;

    this.clearDynamic();
  }

  _makeInstancedPopupGeo(count) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = this._quadGeo.index;
    geo.attributes.position = this._quadGeo.attributes.position;
    geo.attributes.uv = this._quadGeo.attributes.uv;
    geo.instanceCount = count;

    const posScaleX = new Float32Array(count * 4);
    const scaleYOpacitySlot = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      scaleYOpacitySlot[i * 3 + 2] = i;
    }

    const posScaleXAttr = new THREE.InstancedBufferAttribute(posScaleX, 4);
    const scaleYOpacitySlotAttr = new THREE.InstancedBufferAttribute(scaleYOpacitySlot, 3);
    posScaleXAttr.setUsage(THREE.DynamicDrawUsage);
    scaleYOpacitySlotAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('aPosScaleX', posScaleXAttr);
    geo.setAttribute('aScaleYOpacitySlot', scaleYOpacitySlotAttr);

    return { geo, posScaleX, scaleYOpacitySlot, posScaleXAttr, scaleYOpacitySlotAttr };
  }

  _makeInstancedBillboardGeo(count) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = this._quadGeo.index;
    geo.attributes.position = this._quadGeo.attributes.position;
    geo.attributes.uv = this._quadGeo.attributes.uv;
    geo.instanceCount = count;

    const posScale = new Float32Array(count * 4);
    const colAlpha = new Float32Array(count * 4);
    const rot = new Float32Array(count);

    const posScaleAttr = new THREE.InstancedBufferAttribute(posScale, 4);
    const colAlphaAttr = new THREE.InstancedBufferAttribute(colAlpha, 4);
    const rotAttr = new THREE.InstancedBufferAttribute(rot, 1);
    posScaleAttr.setUsage(THREE.DynamicDrawUsage);
    colAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    rotAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('aPosScale', posScaleAttr);
    geo.setAttribute('aColAlpha', colAlphaAttr);
    geo.setAttribute('aRot', rotAttr);

    return { geo, posScale, colAlpha, rot, posScaleAttr, colAlphaAttr, rotAttr };
  }

  _makeInstancedAmbientMoteGeo(count) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = this._quadGeo.index;
    geo.attributes.position = this._quadGeo.attributes.position;
    geo.attributes.uv = this._quadGeo.attributes.uv;
    geo.instanceCount = count;

    const seedPos = new Float32Array(count * 4);
    const seedAnim = new Float32Array(count * 4);
    const seedStyle = new Float32Array(count * 4);
    const dayCol = new Float32Array(count * 3);
    const fireflyCol = new Float32Array(count * 3);

    const seedPosAttr = new THREE.InstancedBufferAttribute(seedPos, 4);
    const seedAnimAttr = new THREE.InstancedBufferAttribute(seedAnim, 4);
    const seedStyleAttr = new THREE.InstancedBufferAttribute(seedStyle, 4);
    const dayColAttr = new THREE.InstancedBufferAttribute(dayCol, 3);
    const fireflyColAttr = new THREE.InstancedBufferAttribute(fireflyCol, 3);
    seedPosAttr.setUsage(THREE.StaticDrawUsage);
    seedAnimAttr.setUsage(THREE.StaticDrawUsage);
    seedStyleAttr.setUsage(THREE.StaticDrawUsage);
    dayColAttr.setUsage(THREE.StaticDrawUsage);
    fireflyColAttr.setUsage(THREE.StaticDrawUsage);

    geo.setAttribute('aSeedPos', seedPosAttr);
    geo.setAttribute('aSeedAnim', seedAnimAttr);
    geo.setAttribute('aSeedStyle', seedStyleAttr);
    geo.setAttribute('aDayColor', dayColAttr);
    geo.setAttribute('aFireflyColor', fireflyColAttr);

    return {
      geo,
      seedPos,
      seedAnim,
      seedStyle,
      dayCol,
      fireflyCol,
      seedPosAttr,
      seedAnimAttr,
      seedStyleAttr,
      dayColAttr,
      fireflyColAttr,
    };
  }

  _rand() {
    this._rngState = (this._rngState * 1664525 + 1013904223) >>> 0;
    return this._rngState / 4294967296;
  }

  _randRange(min, max) {
    return min + (max - min) * this._rand();
  }

  seed(value = 1337421) {
    this._rngState = value >>> 0;
  }

  _createDustPool() {
    const pool = new Array(DUST_POOL_SIZE);
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      pool[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rot: 0,
        spin: 0,
        age: 0,
        life: 0.45,
        size: 0.24,
        maxOpacity: 0.62,
        drag: 2.8,
        buoyancy: 0.25,
        r: 1,
        g: 0.96,
        b: 0.88,
        isMist: false,
      };
    }
    return pool;
  }

  _createGlintPool() {
    const pool = new Array(GLINT_POOL_SIZE);
    for (let i = 0; i < GLINT_POOL_SIZE; i++) {
      pool[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        ax: 0,
        ay: 0,
        rot: 0,
        spin: 0,
        drag: 1.6,
        age: 0,
        life: 0.42,
        size: 0.24,
        maxOpacity: 0.95,
        r: 1,
        g: 0.95,
        b: 0.65,
      };
    }
    return pool;
  }

  _createSparklePool() {
    const pool = new Array(SPARKLE_POOL_SIZE);
    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      this._sparkleMesh.setMatrixAt(i, _zeroMat);
      this._sparkleMesh.setColorAt(i, _tmpColor.setHex(0xffd645));
      pool[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: 0,
        rx: 0,
        ry: 0,
        age: 0,
        life: 0.48,
        size: 0.07,
        gravity: 1.7,
        drag: 0,
        curlFreq: 0,
        curlAmp: 0,
        phase: 0,
        isConfetti: false,
      };
    }
    this._sparkleMesh.instanceMatrix.needsUpdate = true;
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
    return pool;
  }

  _createSplashPool() {
    const pool = new Array(SPLASH_POOL_SIZE);
    for (let i = 0; i < SPLASH_POOL_SIZE; i++) {
      this._splashMesh.setMatrixAt(i, _zeroMat);
      this._splashMesh.setColorAt(i, _tmpColor.setHex(0x6be8ff));
      pool[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 0.42,
        size: 0.052,
        gravity: 4.8,
        isBubble: false,
      };
    }
    this._splashMesh.instanceMatrix.needsUpdate = true;
    if (this._splashMesh.instanceColor) this._splashMesh.instanceColor.needsUpdate = true;
    return pool;
  }

  _createWoodPool() {
    const pool = new Array(WOOD_POOL_SIZE);
    for (let i = 0; i < WOOD_POOL_SIZE; i++) {
      this._woodMesh.setMatrixAt(i, _zeroMat);
      this._woodMesh.setColorAt(i, _tmpColor.setHex(0xc27e46));
      pool[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        age: 0,
        life: 0.48,
        size: 0.045,
        gravity: 4.5,
        scaleX: 1.0,
        scaleY: 0.84,
        scaleZ: 0.92,
      };
    }
    this._woodMesh.instanceMatrix.needsUpdate = true;
    if (this._woodMesh.instanceColor) this._woodMesh.instanceColor.needsUpdate = true;
    return pool;
  }

  _createRipplePool() {
    const pool = new Array(RIPPLE_POOL_SIZE);
    for (let i = 0; i < RIPPLE_POOL_SIZE; i++) {
      this._ringMesh.setMatrixAt(i, _zeroMat);
      pool[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        r: 0.61,
        g: 0.96,
        b: 1.0,
        delay: 0,
        age: 0,
        life: 0.56,
        maxRadius: 0.62,
        baseOpacity: 0.78,
      };
    }
    this._ringMesh.instanceMatrix.needsUpdate = true;
    return pool;
  }

  _createShockwavePool() {
    const pool = new Array(SHOCKWAVE_POOL_SIZE);
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      this._ringMesh.setMatrixAt(RIPPLE_POOL_SIZE + i, _zeroMat);
      pool[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        r: 1.0,
        g: 0.94,
        b: 0.6,
        age: 0,
        life: 0.36,
        maxRadius: 0.72,
        riseSpeed: 0.35,
      };
    }
    this._ringMesh.instanceMatrix.needsUpdate = true;
    return pool;
  }

  _createPopupPool() {
    const pool = new Array(POPUP_POOL_SIZE);
    for (let i = 0; i < POPUP_POOL_SIZE; i++) {
      pool[i] = {
        slot: i,
        active: false,
        x: 0,
        y: 0,
        z: 0,
        age: 0,
        life: 0.82,
        baseScaleX: 1.05,
        baseScaleY: 0.39,
        vy: 1.1,
      };
    }
    return pool;
  }

  _createPollenMotes() {
    const motes = new Array(POLLEN_COUNT);
    const daySunPalette = [0xffe484, 0xffd268, 0xfff4bd];
    const dayPetalPalette = [0xfffbf0, 0xfff2c2, 0xffe4b8];
    const butterflyPalette = [0xffe46b, 0xffa4c8, 0x7ce6ff, 0xd4a8ff, 0xfff0be];
    const fireflyPalette = [0xffe878, 0x56ffd8, 0xffd268, 0xf28aff, 0x62f0ff];
    for (let i = 0; i < POLLEN_COUNT; i++) {
      // 28 living pastel meadow butterflies (indices 0..27), ~56 dandelion petals, ~84 golden sun-motes
      const isButterfly = i < AMBIENT_BUTTERFLY_COUNT;
      const isPetal = !isButterfly && (i % 5 === 0 || i % 5 === 3);
      const kind = isButterfly ? 2.0 : isPetal ? 1.0 : 0.0;
      const dayHex = isButterfly
        ? butterflyPalette[i % butterflyPalette.length]
        : isPetal
          ? dayPetalPalette[i % dayPetalPalette.length]
          : daySunPalette[i % daySunPalette.length];
      const ffHex = fireflyPalette[i % fireflyPalette.length];
      _tmpColor.setHex(dayHex);
      const dr = _tmpColor.r;
      const dg = _tmpColor.g;
      const db = _tmpColor.b;
      _tmpColor.setHex(ffHex);
      const fr = _tmpColor.r;
      const fg = _tmpColor.g;
      const fb = _tmpColor.b;

      const m = {
        offsetX: this._randRange(-AMBIENT_WRAP_HALF, AMBIENT_WRAP_HALF),
        baseY: isButterfly ? this._randRange(1.55, 3.85) : this._randRange(0.95, 4.15),
        baseZ: isButterfly ? this._randRange(-0.55, 1.05) : this._randRange(-0.9, 1.32),
        speedX: isButterfly
          ? (i % 2 === 0 ? 1 : -1) * this._randRange(0.28, 0.52)
          : isPetal
            ? this._randRange(0.14, 0.30)
            : this._randRange(0.06, 0.18),
        bobFreq: isButterfly ? this._randRange(1.6, 2.6) : this._randRange(0.75, 1.75),
        bobAmp: isButterfly
          ? this._randRange(0.18, 0.34)
          : isPetal
            ? this._randRange(0.10, 0.22)
            : this._randRange(0.06, 0.15),
        phase: this._randRange(0, Math.PI * 2),
        spinSpeed: isButterfly ? 0.0 : isPetal ? this._randRange(-1.8, 1.8) : this._randRange(-0.4, 0.4),
        flapFreq: isButterfly ? this._randRange(9.5, 13.5) : 0.0,
        baseScale: isButterfly
          ? this._randRange(0.22, 0.30)
          : isPetal
            ? this._randRange(0.075, 0.125)
            : this._randRange(0.065, 0.115),
        dayOpacity: isButterfly
          ? this._randRange(0.86, 0.96)
          : isPetal
            ? this._randRange(0.54, 0.76)
            : this._randRange(0.42, 0.66),
        kind,
        dr,
        dg,
        db,
        fr,
        fg,
        fb,
      };
      motes[i] = m;

      // Upload static per-instance seeds ONCE into GPU VBOs (0 CPU trig, 0 per-frame bufferSubData uploads!)
      const o4 = i * 4;
      const o3 = i * 3;
      this._pollenGeo.seedPos[o4] = m.offsetX;
      this._pollenGeo.seedPos[o4 + 1] = m.baseY;
      this._pollenGeo.seedPos[o4 + 2] = m.baseZ;
      this._pollenGeo.seedPos[o4 + 3] = m.speedX;
      this._pollenGeo.seedAnim[o4] = m.bobFreq;
      this._pollenGeo.seedAnim[o4 + 1] = m.bobAmp;
      this._pollenGeo.seedAnim[o4 + 2] = m.phase;
      this._pollenGeo.seedAnim[o4 + 3] = isButterfly ? m.flapFreq : m.spinSpeed;
      this._pollenGeo.seedStyle[o4] = m.baseScale;
      this._pollenGeo.seedStyle[o4 + 1] = m.dayOpacity;
      this._pollenGeo.seedStyle[o4 + 2] = m.kind;
      this._pollenGeo.seedStyle[o4 + 3] = 0;
      this._pollenGeo.dayCol[o3] = m.dr;
      this._pollenGeo.dayCol[o3 + 1] = m.dg;
      this._pollenGeo.dayCol[o3 + 2] = m.db;
      this._pollenGeo.fireflyCol[o3] = m.fr;
      this._pollenGeo.fireflyCol[o3 + 1] = m.fg;
      this._pollenGeo.fireflyCol[o3 + 2] = m.fb;
    }
    this._pollenGeo.seedPosAttr.needsUpdate = true;
    this._pollenGeo.seedAnimAttr.needsUpdate = true;
    this._pollenGeo.seedStyleAttr.needsUpdate = true;
    this._pollenGeo.dayColAttr.needsUpdate = true;
    this._pollenGeo.fireflyColAttr.needsUpdate = true;
    return motes;
  }

  _acquire(pool, cursorProp, size) {
    if (cursorProp === '_dustCursor') this._dustHasActive = true;
    else if (cursorProp === '_glintCursor') this._glintHasActive = true;
    else if (cursorProp === '_sparkleCursor') this._sparkleHasActive = true;
    else if (cursorProp === '_splashCursor') this._splashHasActive = true;
    else if (cursorProp === '_woodCursor') this._woodHasActive = true;
    else if (cursorProp === '_rippleCursor' || cursorProp === '_shockCursor') this._ringHasActive = true;
    else if (cursorProp === '_popupCursor') this._popupHasActive = true;

    const cur = this[cursorProp];
    for (let i = 0; i < size; i++) {
      const idx = (cur + i) % size;
      if (!pool[idx].active) {
        this[cursorProp] = (idx + 1) % size;
        return idx;
      }
    }
    this[cursorProp] = (cur + 1) % size;
    return cur;
  }

  /**
   * Emits mossy clover-green leaf flecks & warm clay-ochre soil crumble specks on turf,
   * or warm cedar splinters on wooden bridges.
   */
  _emitSurfaceFlecks(
    x3: number,
    y3: number,
    z3: number,
    cloverCount: number,
    crumbleCount: number,
    intensity = 1.0,
    dirBias = 0,
    surface = 'grass'
  ) {
    if (surface === 'wood') {
      if (crumbleCount > 0) this.emitWoodDust(x3, y3 + 0.03, z3, crumbleCount);
      return;
    }

    if (cloverCount > 0) {
      for (let i = 0; i < cloverCount; i++) {
        const sIdx = this._acquire(this._sparklePool, '_sparkleCursor', SPARKLE_POOL_SIZE);
        const sp = this._sparklePool[sIdx];
        sp.active = true;
        sp.age = 0;
        sp.life = this._randRange(0.28, 0.48);
        sp.size = this._randRange(0.026, 0.044) * Math.min(1.25, Math.max(0.7, intensity));
        sp.gravity = 4.9;
        sp.drag = 1.05;
        sp.rx = this._randRange(-11, 11);
        sp.ry = this._randRange(-11, 11);
        sp.rotX = this._randRange(0, 3);
        sp.rotY = this._randRange(0, 3);
        sp.curlFreq = this._randRange(4.0, 6.5);
        sp.curlAmp = this._randRange(0.14, 0.28);
        sp.phase = this._randRange(0, Math.PI * 2);
        sp.isConfetti = true;
        sp.x = x3 + this._randRange(-0.14, 0.14);
        sp.y = y3 + 0.04;
        sp.z = z3 + this._randRange(-0.08, 0.12);
        sp.vx = dirBias * this._randRange(0.7, 1.35) + this._randRange(-1.05, 1.05);
        sp.vy = this._randRange(0.82, 1.65) * intensity;
        sp.vz = this._randRange(-0.24, 0.34);
        this._sparkleMesh.setColorAt(sIdx, _tmpColor.setHex(CLOVER_FLECK_PALETTE[i % CLOVER_FLECK_PALETTE.length]));
      }
      if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
    }

    if (crumbleCount > 0) {
      for (let i = 0; i < crumbleCount; i++) {
        const wIdx = this._acquire(this._woodPool, '_woodCursor', WOOD_POOL_SIZE);
        const wp = this._woodPool[wIdx];
        wp.active = true;
        wp.age = 0;
        wp.life = this._randRange(0.28, 0.48);
        wp.size = this._randRange(0.024, 0.044) * Math.min(1.25, Math.max(0.7, intensity));
        wp.gravity = 5.6;
        wp.scaleX = this._randRange(0.85, 1.15);
        wp.scaleY = this._randRange(0.72, 0.96);
        wp.scaleZ = this._randRange(0.80, 1.05);
        wp.x = x3 + this._randRange(-0.15, 0.15);
        wp.y = y3 + 0.02;
        wp.z = z3 + this._randRange(-0.10, 0.12);
        wp.vx = dirBias * this._randRange(0.65, 1.30) + this._randRange(-0.92, 0.92);
        wp.vy = this._randRange(0.62, 1.42) * intensity;
        wp.vz = this._randRange(-0.26, 0.32);
        wp.rotX = this._randRange(0, 3);
        wp.rotY = this._randRange(0, 3);
        wp.rotZ = this._randRange(0, 3);
        wp.rx = this._randRange(-11, 11);
        wp.ry = this._randRange(-11, 11);
        wp.rz = this._randRange(-11, 11);
        this._woodMesh.setColorAt(wIdx, _tmpColor.setHex(SOIL_CRUMBLE_PALETTE[i % SOIL_CRUMBLE_PALETTE.length]));
      }
      if (this._woodMesh.instanceColor) this._woodMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Soft warm-cream translucent clay puff clouds & tactile landing dust ring popping out from Mango's feet.
   */
  emitDust(x3, y3, z3, count = 5, intensity = 1.0, surface = 'grass') {
    const n = Math.max(1, count | 0);
    const clamped = Math.min(1.35, Math.max(0.55, intensity));
    const isHeavy = clamped >= 1.05;
    const isWood = surface === 'wood';
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._dustPool, '_dustCursor', DUST_POOL_SIZE);
      const p = this._dustPool[idx];
      const angle = (i / n) * Math.PI * 2 + this._randRange(-0.22, 0.22);
      const ringBias = isHeavy && i % 2 === 0 ? 1.18 : 1.0;
      const speed = this._randRange(0.44, 0.96) * clamped * ringBias;
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.36, 0.58);
      p.size = this._randRange(0.20, 0.34) * clamped;
      p.maxOpacity = this._randRange(0.54, 0.74);
      p.rot = this._randRange(0, Math.PI * 2);
      p.spin = this._randRange(-2.8, 2.8);
      p.drag = 2.85;
      p.buoyancy = 0.26;
      p.x = x3 + Math.cos(angle) * (0.10 + 0.04 * clamped);
      p.y = y3 + 0.055;
      p.z = z3 + Math.sin(angle) * 0.048 + 0.02;
      p.vx = Math.cos(angle) * speed;
      p.vy = this._randRange(0.14, 0.44) * clamped;
      p.vz = Math.sin(angle) * speed * 0.26 - 0.02;
      _tmpColor.setHex(
        isWood && i % 2 === 1
          ? 0xedd3b0
          : !isWood
            ? MEADOW_PUFF_PALETTE[i % MEADOW_PUFF_PALETTE.length]
            : PUFF_PALETTE[i % PUFF_PALETTE.length]
      );
      p.r = _tmpColor.r;
      p.g = _tmpColor.g;
      p.b = _tmpColor.b;
      p.isMist = false;
    }
    // Surface-tinted landing/roll flecks (mossy clover & warm clay-ochre soil crumbles on turf, cedar splinters on wood bridges)
    if (isWood) {
      if (n >= 4) this._emitSurfaceFlecks(x3, y3, z3, 0, isHeavy ? 4 : 2, clamped, 0, 'wood');
    } else if (n >= 3) {
      this._emitSurfaceFlecks(x3, y3, z3, isHeavy ? 4 : 2, isHeavy ? 5 : 3, clamped, 0, surface);
    }
    // Tactile golden landing/roll/fast-fall radial sparkle flecks on energetic footfalls
    if (clamped >= 0.85 && n >= 5) {
      this.emitGlint(x3 - 0.16, y3 + 0.09, z3 + 0.06, 0xfff0b0, 0.17 * clamped);
      this.emitGlint(x3 + 0.16, y3 + 0.09, z3 + 0.06, 0xffe490, 0.16 * clamped);
      if (isHeavy) {
        this.emitGlint(x3, y3 + 0.14, z3 + 0.08, 0xffffff, 0.20 * clamped);
      }
    }
  }

  /**
   * Dreamy soft rising white-aqua toon mist clouds billowing gently off waterfall spillover lips
   * & plunge crests (reuses existing preallocated `InstancedClayDust` + `InstancedStarGlints` + `InstancedSplash` pools).
   */
  emitWaterfallMist(x3, y3, z3, width = 1.0, count = 2) {
    const n = Math.max(1, count | 0);
    const halfW = Math.max(0.14, width * 0.44);
    const wonderW = typeof this._scene?.userData?.getWonderMode === 'function'
      ? Number(this._scene.userData.getWonderMode()) || 0
      : 0;
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._dustPool, '_dustCursor', DUST_POOL_SIZE);
      const p = this._dustPool[idx];
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.95, 1.48);
      p.size = this._randRange(0.42, 0.70);
      p.maxOpacity = this._randRange(0.48, 0.68);
      p.rot = this._randRange(0, Math.PI * 2);
      p.spin = this._randRange(-0.75, 0.75);
      p.drag = 1.22;
      p.buoyancy = 0.30;
      p.x = x3 + this._randRange(-halfW, halfW);
      p.y = y3 + this._randRange(-0.08, 0.08);
      p.z = z3 + this._randRange(0.56, 0.86);
      p.vx = this._randRange(-0.24, 0.24);
      p.vy = this._randRange(0.18, 0.38);
      p.vz = this._randRange(0.08, 0.24);
      if (wonderW > 0.35) {
        _tmpColor.setHex(i % 2 === 0 ? 0xe0f8ff : 0xe4c8ff);
      } else {
        _tmpColor.setHex(i % 2 === 0 ? 0xf6feff : 0xd4f7ff);
      }
      p.r = _tmpColor.r;
      p.g = _tmpColor.g;
      p.b = _tmpColor.b;
      p.isMist = true;

      // Fine foam-aqua Splash spray droplets dancing above plunge crest
      const sIdx = this._acquire(this._splashPool, '_splashCursor', SPLASH_POOL_SIZE);
      const sp = this._splashPool[sIdx];
      sp.active = true;
      sp.age = 0;
      sp.life = this._randRange(0.28, 0.48);
      sp.size = this._randRange(0.026, 0.048);
      sp.gravity = 4.8;
      sp.isBubble = false;
      sp.x = x3 + this._randRange(-halfW * 0.85, halfW * 0.85);
      sp.y = y3 + this._randRange(0.02, 0.14);
      sp.z = z3 + this._randRange(0.58, 0.84);
      sp.vx = this._randRange(-0.55, 0.55);
      sp.vy = this._randRange(0.75, 1.55);
      sp.vz = this._randRange(0.05, 0.38);
      this._splashMesh.setColorAt(
        sIdx,
        _tmpColor.setHex(wonderW > 0.35 ? (i % 2 === 0 ? 0x9ef8ff : 0xf4b2ff) : i % 2 === 0 ? 0xf2feff : 0x76e8ff)
      );
    }
    if (this._splashMesh.instanceColor) this._splashMesh.instanceColor.needsUpdate = true;
    // Subtle sunlit (or Whimsy cyan-violet) spray sparkle + soft rising mist wisp
    if (this._rand() < 0.56) {
      const spCol = wonderW > 0.35 ? (this._rand() < 0.5 ? 0x7ef8ff : 0xf49eff) : 0xe8fdff;
      this.emitGlint(
        x3 + this._randRange(-halfW * 0.85, halfW * 0.85),
        y3 + this._randRange(0.02, 0.24),
        z3 + this._randRange(0.58, 0.84),
        spCol,
        this._randRange(0.16, 0.24)
      );
    }
  }

  /**
   * Prewarms rising plunge-pool mist and droplets across waterfall anchors during phase boot
   * so frame 0 launches with full billowing mist plumes ready.
   */
  prewarmWaterfallMist(anchors: Array<{ x: number; y: number; z: number; width?: number }>): void {
    if (!Array.isArray(anchors) || anchors.length === 0) return;
    const savedTime = this._time;
    const steps = 6;
    const stepDt = 0.18;
    const camX = anchors[0]?.x ?? 4.35;
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        this.emitWaterfallMist(a.x, a.y + 0.06, a.z + 0.34, a.width ?? 1.0, 2);
      }
      this.update(stepDt, camX);
    }
    this._time = savedTime;
  }

  /**
   * Single sprint-footstep translucent cream puff + tactile mossy clover & soil crumble fleck trailing behind Mango.
   */
  emitStepDust(x3, y3, z3, moveDir = 1, surface = 'grass') {
    const idx = this._acquire(this._dustPool, '_dustCursor', DUST_POOL_SIZE);
    const p = this._dustPool[idx];
    const back = moveDir >= 0 ? -1 : 1;
    p.active = true;
    p.age = 0;
    p.life = this._randRange(0.30, 0.46);
    p.size = this._randRange(0.16, 0.25);
    p.maxOpacity = 0.56;
    p.rot = this._randRange(0, Math.PI * 2);
    p.spin = this._randRange(-2.2, 2.2);
    p.drag = 3.1;
    p.buoyancy = 0.30;
    p.x = x3 + back * 0.14;
    p.y = y3 + 0.05;
    p.z = z3 + 0.02;
    p.vx = back * this._randRange(0.34, 0.62);
    p.vy = this._randRange(0.16, 0.32);
    p.vz = this._randRange(-0.10, 0.10);
    _tmpColor.setHex(surface === 'wood' ? 0xf6dfb8 : this._rand() < 0.42 ? 0xf4e3c4 : 0xf4fce4);
    p.r = _tmpColor.r;
    p.g = _tmpColor.g;
    p.b = _tmpColor.b;
    p.isMist = false;
    if (surface !== 'wood') {
      this._emitSurfaceFlecks(x3 + back * 0.11, y3 + 0.02, z3, this._rand() < 0.55 ? 1 : 0, 1, 0.72, back * 0.52, surface);
    }
  }

  /**
   * Turnaround brake-skid dust burst kicking forward mossy clover & warm clay-ochre soil flecks from Mango's sliding feet.
   */
  emitSkidDust(x3, y3, z3, slideDir = 1, surface = 'grass') {
    const sign = slideDir >= 0 ? 1 : -1;
    const isWood = surface === 'wood';
    for (let i = 0; i < 4; i++) {
      const idx = this._acquire(this._dustPool, '_dustCursor', DUST_POOL_SIZE);
      const p = this._dustPool[idx];
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.32, 0.50);
      p.size = this._randRange(0.19, 0.30);
      p.maxOpacity = 0.66;
      p.rot = this._randRange(0, Math.PI * 2);
      p.spin = sign * this._randRange(1.8, 3.6);
      p.drag = 3.1;
      p.buoyancy = 0.34;
      p.x = x3 + sign * (0.09 + i * 0.05);
      p.y = y3 + 0.055;
      p.z = z3 + 0.02;
      p.vx = sign * this._randRange(0.52, 1.02);
      p.vy = this._randRange(0.20, 0.46);
      p.vz = this._randRange(-0.12, 0.12);
      _tmpColor.setHex(
        isWood ? (i % 2 === 0 ? 0xffeccf : 0xe9cb9c) : i % 3 === 0 ? 0xf6fce8 : i % 3 === 1 ? 0xe6f2c8 : 0xf4dec0
      );
      p.r = _tmpColor.r;
      p.g = _tmpColor.g;
      p.b = _tmpColor.b;
      p.isMist = false;
    }
    this._emitSurfaceFlecks(x3 + sign * 0.09, y3 + 0.02, z3, isWood ? 0 : 3, isWood ? 3 : 4, 0.96, sign * 0.85, surface);
    this.emitGlint(x3 + sign * 0.16, y3 + 0.08, z3 + 0.06, 0xffe896, 0.17);
  }

  /**
   * Gleaming golden (or custom-colored) star/octahedron burst on pickups & bounces.
   */
  emitSparkle(x3, y3, z3, count = 10, color = 0xffd23f) {
    const n = Math.max(1, count | 0);
    _tmpColor.set(color);
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._sparklePool, '_sparkleCursor', SPARKLE_POOL_SIZE);
      const p = this._sparklePool[idx];
      const theta = (i / n) * Math.PI * 2 + this._randRange(-0.22, 0.22);
      const phi = this._randRange(-0.45, 0.8);
      const speed = this._randRange(0.95, 2.15);
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.36, 0.60);
      p.size = this._randRange(0.054, 0.094);
      p.gravity = 1.65;
      p.drag = 0.35;
      p.x = x3;
      p.y = y3;
      p.z = z3;
      p.vx = Math.cos(theta) * Math.cos(phi) * speed;
      p.vy = Math.sin(phi) * speed + 0.65;
      p.vz = Math.sin(theta) * 0.45;
      p.rotX = this._randRange(0, 3);
      p.rotY = this._randRange(0, 3);
      p.rx = this._randRange(4.0, 9.5);
      p.ry = this._randRange(5.0, 11.0);
      p.curlFreq = 0;
      p.curlAmp = 0;
      p.phase = 0;
      p.isConfetti = false;
      if (i % 4 === 0) {
        _tmpColor2.copy(_tmpColor).lerp(_whiteColor, 0.38);
        this._sparkleMesh.setColorAt(idx, _tmpColor2);
      } else {
        this._sparkleMesh.setColorAt(idx, _tmpColor);
      }
    }
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
    // Crisp 4-point coin/pickup sparkle glint accents on medium+ sparkle bursts
    if (n >= 6) {
      this.emitGlint(x3, y3 + 0.08, z3 + 0.08, color, 0.28);
      this.emitGlint(x3 + this._randRange(-0.18, 0.18), y3 + this._randRange(-0.06, 0.18), z3 + 0.08, 0xffffff, 0.21);
    }
  }

  /**
   * Alias for `emitSparkle` so callers using plural naming work seamlessly.
   */
  emitSparkles(x3, y3, z3, count = 10, color = 0xffd23f) {
    this.emitSparkle(x3, y3, z3, count, color);
  }

  /**
   * Alias for `emitStarBurstGlints` so callers using concise naming work seamlessly.
   */
  emitStarGlints(x3, y3, z3, count = 6, color = 0xfff0a0, speedScale = 1.0) {
    this.emitStarBurstGlints(x3, y3, z3, count, color, speedScale);
  }

  /**
   * Curved glittering pickup arc trail zipping upward/toward Mango on coin & star collection!
   * Reuses preallocated `InstancedStarGlints` + `InstancedSparkles` pools (0 extra draw calls).
   */
  emitPickupArc(x3, y3, z3, targetX = x3 + 0.65, targetY = y3 + 1.15, color = 0xffe45e) {
    const dx = targetX - x3;
    const dy = targetY - y3;
    const count = 6;
    for (let i = 0; i < count; i++) {
      const idx = this._acquire(this._glintPool, '_glintCursor', GLINT_POOL_SIZE);
      const p = this._glintPool[idx];
      const frac = i / (count - 1);
      const spread = (frac - 0.5) * 0.9;
      p.active = true;
      p.age = 0;
      p.life = 0.34 + frac * 0.22;
      p.size = 0.28 - frac * 0.08;
      p.maxOpacity = 0.98;
      p.drag = 0.7;
      p.rot = frac * 1.4;
      p.spin = (i % 2 === 0 ? 1 : -1) * 3.8;
      p.x = x3 + spread * 0.14;
      p.y = y3 + frac * 0.08;
      p.z = z3 + 0.14;
      // Launch sideways in a playful curve then bend smoothly toward targetX/targetY
      p.vx = dx * (1.2 + frac * 0.65) + spread * 1.15;
      p.vy = dy * (1.1 + frac * 0.55) + 0.75;
      p.vz = 0.15;
      p.ax = -spread * 2.8 + dx * 0.9;
      p.ay = 1.35;
      _tmpColor.set(i % 2 === 0 ? color : 0xffffff);
      p.r = _tmpColor.r;
      p.g = _tmpColor.g;
      p.b = _tmpColor.b;
    }
    this.emitGlint(x3, y3 + 0.04, z3 + 0.16, 0xffffff, 0.34);
    this.emitSparkle(x3, y3, z3, 6, color);
  }

  /**
   * Crisp 4-point additive diamond star-glint sprite popping off coins, Last Star & jumps.
   */
  emitGlint(x3, y3, z3, color = 0xfff5b0, size = null) {
    const idx = this._acquire(this._glintPool, '_glintCursor', GLINT_POOL_SIZE);
    const p = this._glintPool[idx];
    p.active = true;
    p.age = 0;
    p.life = this._randRange(0.32, 0.50);
    p.size = size != null ? size : this._randRange(0.18, 0.28);
    p.maxOpacity = 0.92;
    p.drag = 1.8;
    p.ax = 0;
    p.ay = 0;
    p.rot = this._randRange(-0.22, 0.22);
    p.spin = this._randRange(-1.4, 1.4);
    p.x = x3 + this._randRange(-0.14, 0.14);
    p.y = y3 + this._randRange(-0.12, 0.12);
    p.z = z3 + 0.08;
    p.vx = this._randRange(-0.18, 0.18);
    p.vy = this._randRange(0.14, 0.32);
    p.vz = this._randRange(0.02, 0.10);
    _tmpColor.set(color);
    p.r = _tmpColor.r;
    p.g = _tmpColor.g;
    p.b = _tmpColor.b;
  }

  /**
   * Radial burst of crisp 4-point star-glint sprites (used on coin pickup, stomp & Last Star win!).
   */
  emitStarBurstGlints(x3, y3, z3, count = 6, color = 0xfff0a0, speedScale = 1.0) {
    const n = Math.max(1, count | 0);
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._glintPool, '_glintCursor', GLINT_POOL_SIZE);
      const p = this._glintPool[idx];
      const ang = (i / n) * Math.PI * 2 + this._randRange(-0.18, 0.18);
      const speed = this._randRange(1.15, 2.35) * speedScale;
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.42, 0.68);
      p.size = this._randRange(0.24, 0.40) * (0.85 + 0.2 * speedScale);
      p.maxOpacity = 0.98;
      p.drag = 2.6;
      p.ax = 0;
      p.ay = 0;
      p.rot = this._randRange(0, Math.PI * 0.5);
      p.spin = this._randRange(-2.4, 2.4);
      p.x = x3 + Math.cos(ang) * 0.08;
      p.y = y3 + Math.sin(ang) * 0.08;
      p.z = z3 + 0.12;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed + 0.22;
      p.vz = this._randRange(-0.15, 0.25);
      _tmpColor.set(i % 2 === 0 ? color : 0xffffff);
      p.r = _tmpColor.r;
      p.g = _tmpColor.g;
      p.b = _tmpColor.b;
    }
  }

  /**
   * Iridescent Whimsy Flower / Pop-Up Bud / Whimsy Seed dual-tier confetti-petal & star-glint celebration arc!
   * Reuses existing preallocated `InstancedSparkles` + `InstancedStarGlints` pools (0 extra draw calls, 0 allocs).
   */
  emitWonderPetalBurst(x3, y3, z3, count = 18) {
    const n = Math.max(6, Math.min(34, count | 0));
    const glintCount = Math.max(6, Math.min(14, Math.round(n * 0.48)));
    this.emitStarBurstGlints(x3, y3 + 0.14, z3, glintCount, 0x86f6ff, 1.22);
    this.emitShockwave(x3, y3 - 0.05, z3, 0xff7ae0, 0.94, 0.28);
    // Soft luminous pastel bloom puffs at bud/flower pop origin (reuses dust pool -> 0 extra draw calls)
    for (let k = 0; k < 2; k++) {
      const dIdx = this._acquire(this._dustPool, '_dustCursor', DUST_POOL_SIZE);
      const dp = this._dustPool[dIdx];
      const sign = k === 0 ? -1 : 1;
      dp.active = true;
      dp.age = 0;
      dp.life = 0.44;
      dp.size = 0.28;
      dp.maxOpacity = 0.56;
      dp.rot = this._randRange(0, Math.PI * 2);
      dp.spin = sign * 2.2;
      dp.drag = 2.6;
      dp.buoyancy = 0.48;
      dp.x = x3 + sign * 0.12;
      dp.y = y3 + 0.04;
      dp.z = z3 + 0.06;
      dp.vx = sign * 0.52;
      dp.vy = 0.34;
      dp.vz = 0.05;
      _tmpColor.setHex(k === 0 ? 0xffe4f6 : 0xdcfaff);
      dp.r = _tmpColor.r;
      dp.g = _tmpColor.g;
      dp.b = _tmpColor.b;
      dp.isMist = false;
    }

    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._sparklePool, '_sparkleCursor', SPARKLE_POOL_SIZE);
      const p = this._sparklePool[idx];
      // Dual-tier celebration arc: half high-arching fountain petals, half radiant radial bloom!
      const isFountain = i % 2 === 0;
      const ang = isFountain
        ? (0.18 + (i / n) * 0.64) * Math.PI + this._randRange(-0.14, 0.14)
        : (i / n) * Math.PI * 2 + this._randRange(-0.15, 0.15);
      const speed = isFountain ? this._randRange(1.75, 3.25) : this._randRange(1.15, 2.45);
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.68, 1.16);
      p.size = this._randRange(0.056, 0.092);
      p.gravity = isFountain ? 1.85 : 1.35;
      p.drag = 1.55;
      p.x = x3 + Math.cos(ang) * 0.06;
      p.y = y3 + 0.08;
      p.z = z3 + 0.10;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed * (isFountain ? 0.92 : 0.68) + (isFountain ? 1.25 : 0.85);
      p.vz = this._randRange(-0.42, 0.58);
      p.rotX = this._randRange(0, 3);
      p.rotY = this._randRange(0, 3);
      p.rx = this._randRange(6.5, 13.5);
      p.ry = this._randRange(7.5, 14.5);
      p.curlFreq = this._randRange(5.8, 9.8);
      p.curlAmp = this._randRange(0.38, 0.76);
      p.phase = this._randRange(0, Math.PI * 2);
      p.isConfetti = true;
      this._sparkleMesh.setColorAt(idx, _tmpColor.setHex(WHIMSY_PETAL_PALETTE[i % WHIMSY_PETAL_PALETTE.length]));
    }
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Celebratory golden starburst, shockwave halo & festive storybook confetti arcs on Goal Star / Whimsy Seed clear!
   */
  emitCelebrationBurst(x3, y3, z3) {
    this.emitStarBurstGlints(x3, y3, z3, 12, 0xffe97d, 1.35);
    this.emitStarBurstGlints(x3, y3 + 0.18, z3 + 0.04, 6, 0xfff8e0, 0.92);
    this.emitShockwave(x3, y3 - 0.18, z3, 0xffe46b, 1.15, 0.22);

    const confettiCount = 28;
    for (let i = 0; i < confettiCount; i++) {
      const idx = this._acquire(this._sparklePool, '_sparkleCursor', SPARKLE_POOL_SIZE);
      const p = this._sparklePool[idx];
      const isArc = i % 2 === 0;
      const ang = isArc
        ? (0.14 + (i / confettiCount) * 0.72) * Math.PI + this._randRange(-0.12, 0.12)
        : (i / confettiCount) * Math.PI * 2 + this._randRange(-0.14, 0.14);
      const speed = isArc ? this._randRange(1.95, 3.55) : this._randRange(1.45, 2.85);
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.82, 1.28);
      p.size = this._randRange(0.058, 0.096);
      p.gravity = isArc ? 2.15 : 1.75;
      p.drag = 1.48;
      p.x = x3;
      p.y = y3;
      p.z = z3 + 0.08;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed + (isArc ? 1.15 : 0.85);
      p.vz = this._randRange(-0.48, 0.64);
      p.rotX = this._randRange(0, 3);
      p.rotY = this._randRange(0, 3);
      p.rx = this._randRange(6.5, 13.5);
      p.ry = this._randRange(7.5, 14.5);
      p.curlFreq = this._randRange(5.5, 9.5);
      p.curlAmp = this._randRange(0.36, 0.72);
      p.phase = this._randRange(0, Math.PI * 2);
      p.isConfetti = true;
      this._sparkleMesh.setColorAt(idx, _tmpColor.setHex(CELEBRATION_PALETTE[i % CELEBRATION_PALETTE.length]));
    }
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Festive mint/gold confetti & star burst when activating a checkpoint flagpole!
   */
  emitCheckpointBurst(x3, y3, z3) {
    this.emitStarBurstGlints(x3, y3 + 0.35, z3, 7, 0x8dffb0, 1.05);
    for (let i = 0; i < 14; i++) {
      const idx = this._acquire(this._sparklePool, '_sparkleCursor', SPARKLE_POOL_SIZE);
      const p = this._sparklePool[idx];
      const ang = (i / 14) * Math.PI * 2;
      const speed = this._randRange(1.2, 2.35);
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.58, 0.95);
      p.size = this._randRange(0.052, 0.082);
      p.gravity = 2.1;
      p.drag = 1.4;
      p.x = x3;
      p.y = y3 + 0.42;
      p.z = z3 + 0.08;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.abs(Math.sin(ang)) * speed + 0.85;
      p.vz = this._randRange(-0.35, 0.45);
      p.rotX = this._randRange(0, 3);
      p.rotY = this._randRange(0, 3);
      p.rx = this._randRange(6, 12);
      p.ry = this._randRange(7, 13);
      p.curlFreq = 6.5;
      p.curlAmp = 0.35;
      p.phase = i * 0.7;
      p.isConfetti = true;
      this._sparkleMesh.setColorAt(idx, _tmpColor.setHex(CHECKPOINT_PALETTE[i % CHECKPOINT_PALETTE.length]));
    }
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Crisp storybook comic multi-hue star-burst & toon puff ring on enemy stomp!
   */
  emitStompPop(x3, y3, z3, combo = 1) {
    const col = combo >= 3 ? 0xff7ae0 : combo === 2 ? 0x5beeff : 0xffe86b;
    this.emitDust(x3, y3, z3, 7, 1.02);
    this.emitStarBurstGlints(x3, y3 + 0.16, z3, 7 + Math.min(4, combo), col, 1.08 + combo * 0.08);
    this.emitShockwave(x3, y3 - 0.14, z3, col, 0.76);

    // Comic multi-hue sparkle pop gems (gold, coral-pink, aqua, mint)
    for (let i = 0; i < 8; i++) {
      const idx = this._acquire(this._sparklePool, '_sparkleCursor', SPARKLE_POOL_SIZE);
      const p = this._sparklePool[idx];
      const ang = (i / 8) * Math.PI * 2 + this._randRange(-0.16, 0.16);
      const speed = this._randRange(1.45, 2.45);
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.34, 0.52);
      p.size = this._randRange(0.056, 0.088);
      p.gravity = 2.4;
      p.drag = 1.2;
      p.x = x3;
      p.y = y3 + 0.12;
      p.z = z3 + 0.08;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed * 0.65 + 0.95;
      p.vz = this._randRange(-0.25, 0.35);
      p.rotX = this._randRange(0, 3);
      p.rotY = this._randRange(0, 3);
      p.rx = this._randRange(6, 12);
      p.ry = this._randRange(6, 12);
      p.curlFreq = 0;
      p.curlAmp = 0;
      p.phase = 0;
      p.isConfetti = false;
      this._sparkleMesh.setColorAt(idx, _tmpColor.setHex(STOMP_PALETTE[i % STOMP_PALETTE.length]));
    }
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Heavy shockwave ring + dust plume + mossy clover & clay-ochre soil crumbles + sparks on Ground Pound impact!
   */
  emitGroundPoundShock(x3, y3, z3) {
    this.emitDust(x3, y3, z3, 10, 1.28);
    this._emitSurfaceFlecks(x3, y3 + 0.02, z3, 4, 6, 1.32, 0, 'grass');
    this.emitShockwave(x3, y3 - 0.18, z3, 0xffd966, 1.18, 0.12);
    this.emitStarBurstGlints(x3, y3 + 0.1, z3, 8, 0xfff0a0, 1.15);
  }

  /**
   * Rising glowing electric-cyan (or ember-orange) spark curling off active flames.
   */
  emitFlameSpark(x3, y3, z3, isFire = false) {
    const idx = this._acquire(this._sparklePool, '_sparkleCursor', SPARKLE_POOL_SIZE);
    const p = this._sparklePool[idx];
    const col = isFire ? 0xffae34 : 0x5aefff;
    p.active = true;
    p.age = 0;
    p.life = this._randRange(0.32, 0.56);
    p.size = this._randRange(0.028, 0.048);
    p.gravity = -1.6;
    p.drag = 0.25;
    p.x = x3 + this._randRange(-0.14, 0.14);
    p.y = y3 + this._randRange(-0.10, 0.18);
    p.z = z3 + this._randRange(-0.08, 0.10);
    p.vx = this._randRange(-0.28, 0.28);
    p.vy = this._randRange(0.45, 0.95);
    p.vz = this._randRange(-0.16, 0.16);
    p.rotX = 0;
    p.rotY = this._randRange(0, 3);
    p.rx = this._randRange(3.0, 7.0);
    p.ry = this._randRange(4.0, 8.0);
    p.curlFreq = this._randRange(7.0, 12.0);
    p.curlAmp = this._randRange(0.45, 0.85);
    p.phase = this._randRange(0, Math.PI * 2);
    p.isConfetti = false;
    this._sparkleMesh.setColorAt(idx, _tmpColor.setHex(col));
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Pre-launch glowing vortex warning on water/lava gap surface 0.45s before a flame erupts!
   */
  emitFlameVortex(x3, y3, z3, isFire = false) {
    const col = isFire ? 0xff8b28 : 0x3ce8ff;
    this.emitWaterRipple(x3, y3, z3, 1, 0.54, col);
    this.emitGlint(x3 + this._randRange(-0.12, 0.12), y3 + 0.08, z3 + 0.04, col, 0.26);
    this.emitFlameSpark(x3, y3 + 0.05, z3, isFire);
  }

  /**
   * Rising turquoise/foam bubbles on water surface before a fish breaches (zero-alloc instanced pool).
   */
  emitWaterBubbles(x3, y3, z3, count = 5) {
    const n = Math.max(1, count | 0);
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._splashPool, '_splashCursor', SPLASH_POOL_SIZE);
      const p = this._splashPool[idx];
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.28, 0.48);
      p.size = this._randRange(0.036, 0.064);
      p.gravity = -1.45;
      p.isBubble = true;
      p.x = x3 + this._randRange(-0.24, 0.24);
      p.y = y3 + 0.02;
      p.z = z3 + this._randRange(-0.12, 0.12);
      p.vx = this._randRange(-0.22, 0.22);
      p.vy = this._randRange(0.42, 0.88);
      p.vz = this._randRange(-0.10, 0.10);
      this._splashMesh.setColorAt(idx, _tmpColor.setHex(i % 2 === 0 ? 0xebfeff : 0x8ef2ff));
    }
    if (this._splashMesh.instanceColor) this._splashMesh.instanceColor.needsUpdate = true;
    this.emitWaterRipple(x3, y3, z3, 2, 0.48);
  }

  /**
   * Tiny warm cedar wood-dust & splinter chips on bridge plank step/impact/crumble.
   */
  emitWoodDust(x3, y3, z3, count = 4) {
    const n = Math.max(1, count | 0);
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._woodPool, '_woodCursor', WOOD_POOL_SIZE);
      const p = this._woodPool[idx];
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.32, 0.55);
      p.size = this._randRange(0.032, 0.056);
      p.gravity = 4.6;
      p.scaleX = 1.35;
      p.scaleY = 0.62;
      p.scaleZ = 0.62;
      p.x = x3 + this._randRange(-0.12, 0.12);
      p.y = y3 - 0.04;
      p.z = z3 + this._randRange(-0.22, 0.22);
      p.vx = this._randRange(-0.62, 0.62);
      p.vy = this._randRange(0.18, 0.72);
      p.vz = this._randRange(-0.25, 0.32);
      p.rotX = this._randRange(0, 3);
      p.rotY = this._randRange(0, 3);
      p.rotZ = this._randRange(0, 3);
      p.rx = this._randRange(-9, 9);
      p.ry = this._randRange(-9, 9);
      p.rz = this._randRange(-9, 9);
      this._woodMesh.setColorAt(idx, _tmpColor.setHex(WOOD_CHIP_PALETTE[i % WOOD_CHIP_PALETTE.length]));
    }
    if (this._woodMesh.instanceColor) this._woodMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Crisp 4-point radial golden shimmer trail & delicate speed-wisp puff behind energetic jumps,
   * bouncepad launches, roll-jumps, and skid side-flips (reuses preallocated pools -> 0 extra draw calls).
   */
  emitJumpTrail(x3, y3, z3, color = 0xffe87a) {
    const idx = this._acquire(this._glintPool, '_glintCursor', GLINT_POOL_SIZE);
    const p = this._glintPool[idx];
    p.active = true;
    p.age = 0;
    p.life = this._randRange(0.28, 0.42);
    p.size = this._randRange(0.20, 0.30);
    p.maxOpacity = 0.90;
    p.drag = 2.1;
    p.ax = 0;
    p.ay = 0.12;
    p.rot = this._randRange(-0.35, 0.35);
    p.spin = this._randRange(-2.8, 2.8);
    p.x = x3 + this._randRange(-0.08, 0.08);
    p.y = y3 + this._randRange(-0.06, 0.08);
    p.z = z3 + 0.06;
    p.vx = this._randRange(-0.18, 0.18);
    p.vy = this._randRange(-0.08, 0.16);
    p.vz = this._randRange(-0.06, 0.08);
    _tmpColor.set(color);
    p.r = _tmpColor.r;
    p.g = _tmpColor.g;
    p.b = _tmpColor.b;

    // Companion crisp ivory-gold micro-shimmer speck for a richer storybook motion trail
    if (this._rand() < 0.55) {
      const idx2 = this._acquire(this._glintPool, '_glintCursor', GLINT_POOL_SIZE);
      const q = this._glintPool[idx2];
      q.active = true;
      q.age = 0;
      q.life = this._randRange(0.18, 0.28);
      q.size = this._randRange(0.11, 0.17);
      q.maxOpacity = 0.76;
      q.drag = 2.6;
      q.ax = 0;
      q.ay = 0.20;
      q.rot = this._randRange(0, Math.PI * 0.5);
      q.spin = this._randRange(-3.4, 3.4);
      q.x = x3 + this._randRange(-0.14, 0.14);
      q.y = y3 + this._randRange(-0.10, 0.10);
      q.z = z3 + 0.07;
      q.vx = this._randRange(-0.24, 0.24);
      q.vy = this._randRange(-0.06, 0.18);
      q.vz = 0.04;
      _tmpColor2.copy(_tmpColor).lerp(_whiteColor, 0.52);
      q.r = _tmpColor2.r;
      q.g = _tmpColor2.g;
      q.b = _tmpColor2.b;
    }
  }

  /**
   * Bouncy expanding spring-ring shockwave on bouncepad launch or ground-pound slam!
   */
  emitShockwave(x3, y3, z3, color = 0xfff099, maxRadius = 0.72, riseSpeed = 0.35) {
    const idx = this._shockCursor;
    this._shockCursor = (this._shockCursor + 1) % SHOCKWAVE_POOL_SIZE;
    this._ringHasActive = true;
    const p = this._shockPool[idx];
    p.active = true;
    p.age = 0;
    p.life = 0.38;
    p.maxRadius = maxRadius;
    p.riseSpeed = riseSpeed;
    p.x = x3;
    p.y = y3 + 0.26;
    p.z = z3;
    _tmpColor.set(color);
    p.r = _tmpColor.r;
    p.g = _tmpColor.g;
    p.b = _tmpColor.b;
    // Celebratory mini star-glint ring accent on bouncepad & heavy impact shockwaves
    if (maxRadius >= 0.65) {
      this.emitStarBurstGlints(x3, y3 + 0.28, z3, 4, color, 0.88);
    }
  }

  /**
   * Expanding concentric turquoise/seafoam water surface ripple rings on fish breach & entry!
   */
  emitWaterRipple(x3, y3, z3, count = 2, maxRadius = 0.68, tintHex = null) {
    const n = Math.max(1, Math.min(3, count | 0));
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._ripplePool, '_rippleCursor', RIPPLE_POOL_SIZE);
      const p = this._ripplePool[idx];
      p.active = true;
      p.delay = i * 0.085;
      p.age = 0;
      p.life = 0.54 + i * 0.11;
      p.maxRadius = maxRadius * (0.86 + i * 0.26);
      p.baseOpacity = i === 0 ? 0.90 : 0.68;
      p.x = x3;
      p.y = y3 + 0.028;
      p.z = z3;
      _tmpColor.setHex(tintHex != null ? tintHex : i === 0 ? 0xecfeff : 0x62edff);
      p.r = _tmpColor.r;
      p.g = _tmpColor.g;
      p.b = _tmpColor.b;
    }
  }

  /**
   * Glossy fan-arcing turquoise & seafoam water droplets erupting out of waterfalls.
   */
  emitSplash(x3, y3, z3, count = 10) {
    const n = Math.max(1, count | 0);
    for (let i = 0; i < n; i++) {
      const idx = this._acquire(this._splashPool, '_splashCursor', SPLASH_POOL_SIZE);
      const p = this._splashPool[idx];
      const fanFrac = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
      const isCrown = i % 3 === 0;
      p.active = true;
      p.age = 0;
      p.life = this._randRange(0.34, 0.56);
      p.size = isCrown ? this._randRange(0.048, 0.076) : this._randRange(0.032, 0.056);
      p.gravity = 5.4;
      p.isBubble = false;
      p.x = x3 + fanFrac * 0.14 + this._randRange(-0.06, 0.06);
      p.y = y3 + 0.02;
      p.z = z3 + this._randRange(-0.10, 0.12);
      p.vx = fanFrac * this._randRange(0.75, 1.25) + this._randRange(-0.22, 0.22);
      p.vy = isCrown ? this._randRange(1.75, 2.75) : this._randRange(1.20, 2.15);
      p.vz = this._randRange(-0.34, 0.42);
      const colHex = i % 3 === 0 ? 0xe8fdff : i % 3 === 1 ? 0x6cecff : 0x26c6f8;
      this._splashMesh.setColorAt(idx, _tmpColor.setHex(colHex));
    }
    if (this._splashMesh.instanceColor) this._splashMesh.instanceColor.needsUpdate = true;
    // Soft aqua spray puff at waterfall/fish splash impact (reuses dust pool -> 0 extra draw calls)
    if (n >= 6) {
      const idx = this._acquire(this._dustPool, '_dustCursor', DUST_POOL_SIZE);
      const p = this._dustPool[idx];
      p.active = true;
      p.age = 0;
      p.life = 0.52;
      p.size = 0.36;
      p.maxOpacity = 0.44;
      p.rot = this._randRange(0, Math.PI * 2);
      p.spin = this._randRange(-1.2, 1.2);
      p.drag = 2.0;
      p.buoyancy = 0.42;
      p.x = x3;
      p.y = y3 + 0.08;
      p.z = z3 + 0.06;
      p.vx = this._randRange(-0.14, 0.14);
      p.vy = 0.36;
      p.vz = 0.08;
      _tmpColor.setHex(0xe8fdff);
      p.r = _tmpColor.r;
      p.g = _tmpColor.g;
      p.b = _tmpColor.b;
      p.isMist = true;
    }
  }

  /**
   * Pooled floating world-space score/combo/status popup (+100, ×2!, HEAL!, 1-UP!, CHECKPOINT!).
   */
  emitPopup(x3, y3, z3, text, colorHex = '#ffe252', scale = 1.0) {
    const idx = this._acquire(this._popupPool, '_popupCursor', POPUP_POOL_SIZE);
    const p = this._popupPool[idx];
    drawPopupAtlasSlot(this._popupAtlasCtx, p.slot, String(text), colorHex);
    this._popupAtlasTex.needsUpdate = true;
    p.active = true;
    p.age = 0;
    p.life = 0.86;
    p.vy = 1.15;
    p.x = x3;
    p.y = y3 + 0.32;
    p.z = z3 + 0.25;
    p.baseScaleX = 1.08 * scale;
    p.baseScaleY = 0.40 * scale;
  }

  clearDynamic() {
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      this._dustPool[i].active = false;
      this._dustGeo.posScale[i * 4 + 3] = 0;
      this._dustGeo.colAlpha[i * 4 + 3] = 0;
    }
    this._dustGeo.posScaleAttr.needsUpdate = true;
    this._dustGeo.colAlphaAttr.needsUpdate = true;

    for (let i = 0; i < GLINT_POOL_SIZE; i++) {
      this._glintPool[i].active = false;
      this._glintGeo.posScale[i * 4 + 3] = 0;
      this._glintGeo.colAlpha[i * 4 + 3] = 0;
    }
    this._glintGeo.posScaleAttr.needsUpdate = true;
    this._glintGeo.colAlphaAttr.needsUpdate = true;

    for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
      this._sparklePool[i].active = false;
      this._sparkleMesh.setMatrixAt(i, _zeroMat);
    }
    this._sparkleMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < SPLASH_POOL_SIZE; i++) {
      this._splashPool[i].active = false;
      this._splashMesh.setMatrixAt(i, _zeroMat);
    }
    this._splashMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < WOOD_POOL_SIZE; i++) {
      this._woodPool[i].active = false;
      this._woodMesh.setMatrixAt(i, _zeroMat);
    }
    this._woodMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < RIPPLE_POOL_SIZE; i++) {
      this._ripplePool[i].active = false;
      this._ringMesh.setMatrixAt(i, _zeroMat);
      this._ringColorAlpha[i * 4 + 3] = 0;
    }
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      this._shockPool[i].active = false;
      const ri = RIPPLE_POOL_SIZE + i;
      this._ringMesh.setMatrixAt(ri, _zeroMat);
      this._ringColorAlpha[ri * 4 + 3] = 0;
    }
    this._ringMesh.instanceMatrix.needsUpdate = true;
    this._ringColorAlphaAttr.needsUpdate = true;

    for (let i = 0; i < POPUP_POOL_SIZE; i++) {
      this._popupPool[i].active = false;
      this._popupGeo.posScaleX[i * 4 + 3] = 0;
      this._popupGeo.scaleYOpacitySlot[i * 3 + 1] = 0;
    }
    this._popupGeo.posScaleXAttr.needsUpdate = true;
    this._popupGeo.scaleYOpacitySlotAttr.needsUpdate = true;

    this._dustHasActive = false;
    this._glintHasActive = false;
    this._sparkleHasActive = false;
    this._splashHasActive = false;
    this._woodHasActive = false;
    this._ringHasActive = false;
    this._popupHasActive = false;
    this._dustMesh.visible = false;
    this._glintMesh.visible = false;
    this._sparkleMesh.visible = false;
    this._splashMesh.visible = false;
    this._woodMesh.visible = false;
    this._ringMesh.visible = false;
    this._popupMesh.visible = false;
  }

  update(dt, camFocusX = 4.0) {
    this._time = (this._time + dt) % 3600;

    // 1. Instanced Clay Dust Puffs (strictly dirty-gated: 0 loops & 0 GPU uploads when idle!)
    if (this._dustHasActive) {
      let anyDust = false;
      let dustDirty = false;
      const dPos = this._dustGeo.posScale;
      const dCol = this._dustGeo.colAlpha;
      const dRot = this._dustGeo.rot;
      for (let i = 0; i < DUST_POOL_SIZE; i++) {
        const p = this._dustPool[i];
        const o = i * 4;
        if (!p.active) {
          if (dPos[o + 3] !== 0 || dCol[o + 3] !== 0) {
            dPos[o + 3] = 0;
            dCol[o + 3] = 0;
            dustDirty = true;
          }
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          dPos[o + 3] = 0;
          dCol[o + 3] = 0;
          dustDirty = true;
          continue;
        }
        anyDust = true;
        if (dt === 0 && dPos[o + 3] > 0) continue;
        dustDirty = true;
        const damp = Math.max(0, 1 - p.drag * dt);
        p.vx *= damp;
        p.vz *= damp;
        p.vy = p.vy * damp + p.buoyancy * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rot += p.spin * dt;

        const t = p.age / p.life;
        // Snappy storybook toon puff pop-in overshoot (0.44 -> 1.16) + breezy shrink-out;
        // gentle continuous billow for waterfall mist puffs!
        const expand = p.isMist
          ? 0.68 + 0.78 * Math.sqrt(t)
          : t < 0.16
            ? 0.44 + 0.72 * (t / 0.16)
            : 1.16 - 0.56 * ((t - 0.16) / 0.84);
        const fadeIn = p.isMist ? (t < 0.24 ? t / 0.24 : 1.0) : t < 0.08 ? t / 0.08 : 1.0;
        const fadeOut = p.isMist ? (1 - t) * (1 - t) : t > 0.58 ? 1 - (t - 0.58) / 0.42 : 1.0;
        dPos[o] = p.x;
        dPos[o + 1] = p.y;
        dPos[o + 2] = p.z;
        dPos[o + 3] = p.size * expand;
        dCol[o] = p.r;
        dCol[o + 1] = p.g;
        dCol[o + 2] = p.b;
        dCol[o + 3] = p.maxOpacity * fadeIn * Math.max(0, fadeOut);
        dRot[i] = p.rot;
      }
      if (dustDirty) {
        this._dustGeo.posScaleAttr.needsUpdate = true;
        this._dustGeo.colAlphaAttr.needsUpdate = true;
        this._dustGeo.rotAttr.needsUpdate = true;
      }
      this._dustHasActive = anyDust;
      this._dustMesh.visible = anyDust;
    } else if (this._dustMesh.visible) {
      this._dustMesh.visible = false;
    }

    // 2. Instanced 4-Point Additive Star-Glints (strictly dirty-gated: 0 uploads when idle!)
    if (this._glintHasActive) {
      let anyGlint = false;
      let glintDirty = false;
      const gPos = this._glintGeo.posScale;
      const gCol = this._glintGeo.colAlpha;
      const gRot = this._glintGeo.rot;
      for (let i = 0; i < GLINT_POOL_SIZE; i++) {
        const p = this._glintPool[i];
        const o = i * 4;
        if (!p.active) {
          if (gPos[o + 3] !== 0 || gCol[o + 3] !== 0) {
            gPos[o + 3] = 0;
            gCol[o + 3] = 0;
            glintDirty = true;
          }
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          gPos[o + 3] = 0;
          gCol[o + 3] = 0;
          glintDirty = true;
          continue;
        }
        anyGlint = true;
        if (dt === 0 && gPos[o + 3] > 0) continue;
        glintDirty = true;
        const damp = Math.max(0, 1 - p.drag * dt);
        p.vx = (p.vx + (p.ax || 0) * dt) * damp;
        p.vy = (p.vy + (p.ay || 0) * dt) * damp;
        p.vz *= damp;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rot += p.spin * dt;

        const t = p.age / p.life;
        const pop = t < 0.22 ? 0.45 + 0.75 * (t / 0.22) : 1.2 - 0.85 * ((t - 0.22) / 0.78);
        const twinkle = 0.86 + 0.24 * Math.sin(t * Math.PI * 4.0);
        const alpha = t < 0.16 ? t / 0.16 : (1 - t) * (1 - t);
        gPos[o] = p.x;
        gPos[o + 1] = p.y;
        gPos[o + 2] = p.z;
        gPos[o + 3] = Math.max(0.01, p.size * pop * twinkle);
        gCol[o] = p.r;
        gCol[o + 1] = p.g;
        gCol[o + 2] = p.b;
        gCol[o + 3] = p.maxOpacity * alpha;
        gRot[i] = p.rot;
      }
      if (glintDirty) {
        this._glintGeo.posScaleAttr.needsUpdate = true;
        this._glintGeo.colAlphaAttr.needsUpdate = true;
        this._glintGeo.rotAttr.needsUpdate = true;
      }
      this._glintHasActive = anyGlint;
      this._glintMesh.visible = anyGlint;
    } else if (this._glintMesh.visible) {
      this._glintMesh.visible = false;
    }

    // 3. Instanced Golden Sparkles & Festive Confetti
    if (this._sparkleHasActive) {
      let anySparkle = false;
      for (let i = 0; i < SPARKLE_POOL_SIZE; i++) {
        const p = this._sparklePool[i];
        if (!p.active) {
          this._sparkleMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          this._sparkleMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        anySparkle = true;
        if (p.drag > 0) {
          const damp = Math.max(0, 1 - p.drag * dt);
          p.vx *= damp;
          p.vz *= damp;
        }
        p.vy -= p.gravity * dt;
        const curlVx = p.curlAmp > 0 ? Math.sin(this._time * p.curlFreq + p.phase) * p.curlAmp : 0;
        p.x += (p.vx + curlVx) * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rotX += p.rx * dt;
        p.rotY += p.ry * dt;

        const t = p.age / p.life;
        const twinkle = 1 + 0.34 * Math.sin(t * Math.PI * 3.5);
        const s = Math.max(0.002, p.size * (1 - t * t) * twinkle);
        _dummyPos.set(p.x, p.y, p.z);
        _dummyEuler.set(p.rotX, p.rotY, 0);
        _dummyQuat.setFromEuler(_dummyEuler);
        if (p.isConfetti) {
          _dummyScale.set(s * 1.38, s * 0.44, s * 0.94);
        } else {
          _dummyScale.set(s * 0.82, s * 1.28, s * 0.82);
        }
        _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
        this._sparkleMesh.setMatrixAt(i, _dummyMat);
      }
      this._sparkleMesh.instanceMatrix.needsUpdate = true;
      this._sparkleHasActive = anySparkle;
      this._sparkleMesh.visible = anySparkle;
    } else if (this._sparkleMesh.visible) {
      this._sparkleMesh.visible = false;
    }

    // 4. Instanced Water Splash Droplets & Rising Telegraph Bubbles
    if (this._splashHasActive) {
      let anySplash = false;
      for (let i = 0; i < SPLASH_POOL_SIZE; i++) {
        const p = this._splashPool[i];
        if (!p.active) {
          this._splashMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          this._splashMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        anySplash = true;
        p.vy -= p.gravity * dt;
        if (p.isBubble) {
          // Gentle buoyant bubble wobble as fish telegraphs beneath the waterfall
          p.x += (p.vx + Math.sin(this._time * 14.0 + i * 2.1) * 0.18) * dt;
        } else {
          p.x += p.vx * dt;
        }
        p.y += p.vy * dt;
        p.z += p.vz * dt;

        const t = p.age / p.life;
        const bubblePop = t > 0.82 ? Math.max(0.05, (1 - t) / 0.18) : 0.72 + 0.48 * t;
        const s = Math.max(0.002, p.size * (p.isBubble ? bubblePop : 1 - t * 0.78));
        const stretch = p.isBubble ? 1.0 : 1 + Math.min(0.85, Math.abs(p.vy) * 0.28);
        _dummyPos.set(p.x, p.y, p.z);
        if (p.isBubble) {
          _dummyQuat.identity();
        } else {
          // Tilt glossy droplet cleanly along its ballistic splash arc (zero allocs)
          _dummyEuler.set(0, 0, Math.atan2(-p.vx, Math.max(0.25, Math.abs(p.vy))) * (p.vy >= 0 ? 1 : -1));
          _dummyQuat.setFromEuler(_dummyEuler);
        }
        _dummyScale.set(s * 0.82, s * stretch, s * 0.82);
        _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
        this._splashMesh.setMatrixAt(i, _dummyMat);
      }
      this._splashMesh.instanceMatrix.needsUpdate = true;
      this._splashHasActive = anySplash;
      this._splashMesh.visible = anySplash;
    } else if (this._splashMesh.visible) {
      this._splashMesh.visible = false;
    }

    // 5. Instanced Cedar Wood-Dust Chips
    if (this._woodHasActive) {
      let anyWood = false;
      for (let i = 0; i < WOOD_POOL_SIZE; i++) {
        const p = this._woodPool[i];
        if (!p.active) {
          this._woodMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          this._woodMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        anyWood = true;
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rotX += p.rx * dt;
        p.rotY += p.ry * dt;
        p.rotZ += p.rz * dt;
        const t = p.age / p.life;
        const s = Math.max(0.002, p.size * (1 - t * 0.85));
        _dummyPos.set(p.x, p.y, p.z);
        _dummyEuler.set(p.rotX, p.rotY, p.rotZ);
        _dummyQuat.setFromEuler(_dummyEuler);
        _dummyScale.set(s * (p.scaleX ?? 1.0), s * (p.scaleY ?? 0.84), s * (p.scaleZ ?? 0.92));
        _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
        this._woodMesh.setMatrixAt(i, _dummyMat);
      }
      this._woodMesh.instanceMatrix.needsUpdate = true;
      this._woodHasActive = anyWood;
      this._woodMesh.visible = anyWood;
    } else if (this._woodMesh.visible) {
      this._woodMesh.visible = false;
    }

    // 6 & 7. Unified Instanced Rings: Water Ripples + Bouncepad/Ground-Pound Shockwaves (1 draw call, hidden when idle!)
    if (this._ringHasActive) {
      let anyRing = false;
      const rCol = this._ringColorAlpha;
      _dummyQuat.identity();

      for (let i = 0; i < RIPPLE_POOL_SIZE; i++) {
        const p = this._ripplePool[i];
        const o = i * 4;
        if (!p.active) {
          rCol[o + 3] = 0;
          continue;
        }
        if (p.delay > 0) {
          p.delay -= dt;
          anyRing = true;
          rCol[o + 3] = 0;
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          rCol[o + 3] = 0;
          this._ringMesh.setMatrixAt(i, _zeroMat);
          continue;
        }
        anyRing = true;
        const t = p.age / p.life;
        const invT = 1 - t;
        const easeOut = 1 - invT * invT * invT;
        const r = 0.11 + p.maxRadius * easeOut;
        _dummyPos.set(p.x, p.y, p.z);
        _dummyScale.set(r, 0.08, r * 0.76);
        _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
        this._ringMesh.setMatrixAt(i, _dummyMat);
        rCol[o] = p.r;
        rCol[o + 1] = p.g;
        rCol[o + 2] = p.b;
        rCol[o + 3] = p.baseOpacity * invT * invT;
      }

      for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
        const p = this._shockPool[i];
        const ri = RIPPLE_POOL_SIZE + i;
        const o = ri * 4;
        if (!p.active) {
          rCol[o + 3] = 0;
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          rCol[o + 3] = 0;
          this._ringMesh.setMatrixAt(ri, _zeroMat);
          continue;
        }
        anyRing = true;
        const t = p.age / p.life;
        const invT = 1 - t;
        const easeOut = 1 - invT * invT;
        const r = 0.16 + p.maxRadius * easeOut;
        const thick = Math.max(0.05, 1 - t * 0.88);
        p.y += p.riseSpeed * dt;
        _dummyPos.set(p.x, p.y, p.z);
        _dummyScale.set(r, thick * 0.42, r);
        _dummyMat.compose(_dummyPos, _dummyQuat, _dummyScale);
        this._ringMesh.setMatrixAt(ri, _dummyMat);
        rCol[o] = p.r;
        rCol[o + 1] = p.g;
        rCol[o + 2] = p.b;
        rCol[o + 3] = 0.85 * invT * invT;
      }

      this._ringMesh.instanceMatrix.needsUpdate = true;
      this._ringColorAlphaAttr.needsUpdate = true;
      this._ringHasActive = anyRing;
      this._ringMesh.visible = anyRing;
    } else if (this._ringMesh.visible) {
      this._ringMesh.visible = false;
    }

    // 8. Instanced World-Space Floating Score / Combo Popups (1 shared atlas texture, 1 draw call, hidden when idle!)
    if (this._popupHasActive) {
      let anyPopup = false;
      const psx = this._popupGeo.posScaleX;
      const syos = this._popupGeo.scaleYOpacitySlot;
      for (let i = 0; i < POPUP_POOL_SIZE; i++) {
        const p = this._popupPool[i];
        const o4 = i * 4;
        const o3 = i * 3;
        if (!p.active) {
          psx[o4 + 3] = 0;
          syos[o3 + 1] = 0;
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          psx[o4 + 3] = 0;
          syos[o3 + 1] = 0;
          continue;
        }
        anyPopup = true;
        const t = p.age / p.life;
        p.vy *= Math.max(0, 1 - 2.6 * dt);
        p.y += p.vy * dt;
        const popScale =
          t < 0.16 ? 0.52 + 0.62 * (t / 0.16) : t < 0.30 ? 1.14 - 0.14 * ((t - 0.16) / 0.14) : 1.0;
        const opacity = t > 0.62 ? Math.max(0, 1 - (t - 0.62) / 0.38) : 1.0;
        psx[o4] = p.x;
        psx[o4 + 1] = p.y;
        psx[o4 + 2] = p.z;
        psx[o4 + 3] = p.baseScaleX * popScale;
        syos[o3] = p.baseScaleY * popScale;
        syos[o3 + 1] = opacity;
        syos[o3 + 2] = p.slot;
      }
      this._popupGeo.posScaleXAttr.needsUpdate = true;
      this._popupGeo.scaleYOpacitySlotAttr.needsUpdate = true;
      this._popupHasActive = anyPopup;
      this._popupMesh.visible = anyPopup;
    } else if (this._popupMesh.visible) {
      this._popupMesh.visible = false;
    }

    // 9. GPU-Driven Instanced Sunlit Golden Sun-Motes, Dandelion Petals & Fluttering Pastel Meadow Butterflies
    //    (0 CPU loop, 0 CPU trig, 0 per-frame gl.bufferSubData uploads — pure vertex-shader uniforms!)
    const wonderW = typeof this._scene?.userData?.getWonderMode === 'function'
      ? Math.max(0, Math.min(1, Number(this._scene.userData.getWonderMode()) || 0))
      : 0;
    const pulseW = typeof this._scene?.userData?.getWonderPulse === 'function'
      ? Math.max(0, Math.min(1, Number(this._scene.userData.getWonderPulse()) || 0))
      : 0;
    this._pollenDriftTime += dt * (1.0 - 0.35 * wonderW);
    this._butterflyDriftTime += dt * (1.0 - 0.15 * wonderW);
    const pu = this._pollenMat.uniforms;
    pu.uTime.value = this._time;
    pu.uCamFocusX.value = camFocusX;
    if (Math.abs(wonderW - this._lastPollenWonderMix) > 0.0004) {
      this._lastPollenWonderMix = wonderW;
      pu.uWonderMix.value = wonderW;
      this._pollenMat.blending = wonderW > 0.32 ? THREE.AdditiveBlending : THREE.NormalBlending;
    }
    pu.uWonderPulse.value = pulseW;
    pu.uDriftTime.value.set(this._pollenDriftTime, this._butterflyDriftTime);
  }

  /**
   * Re-uploads procedural canvas textures, instanced attributes, and materials
   * cleanly after a WebGL context loss/restoration event.
   */
  handleContextRestored(): void {
    this._puffTex.needsUpdate = true;
    this._glintTex.needsUpdate = true;
    this._popupAtlasTex.needsUpdate = true;

    this._dustGeo.posScaleAttr.needsUpdate = true;
    this._dustGeo.colAlphaAttr.needsUpdate = true;
    this._dustGeo.rotAttr.needsUpdate = true;
    this._glintGeo.posScaleAttr.needsUpdate = true;
    this._glintGeo.colAlphaAttr.needsUpdate = true;
    this._glintGeo.rotAttr.needsUpdate = true;
    this._pollenGeo.seedPosAttr.needsUpdate = true;
    this._pollenGeo.seedAnimAttr.needsUpdate = true;
    this._pollenGeo.seedStyleAttr.needsUpdate = true;
    this._pollenGeo.dayColAttr.needsUpdate = true;
    this._pollenGeo.fireflyColAttr.needsUpdate = true;
    this._popupGeo.posScaleXAttr.needsUpdate = true;
    this._popupGeo.scaleYOpacitySlotAttr.needsUpdate = true;

    this._sparkleMesh.instanceMatrix.needsUpdate = true;
    if (this._sparkleMesh.instanceColor) this._sparkleMesh.instanceColor.needsUpdate = true;
    this._splashMesh.instanceMatrix.needsUpdate = true;
    if (this._splashMesh.instanceColor) this._splashMesh.instanceColor.needsUpdate = true;
    this._woodMesh.instanceMatrix.needsUpdate = true;
    if (this._woodMesh.instanceColor) this._woodMesh.instanceColor.needsUpdate = true;
    this._ringMesh.instanceMatrix.needsUpdate = true;
    this._ringColorAlphaAttr.needsUpdate = true;

    this._dustMat.needsUpdate = true;
    this._glintMat.needsUpdate = true;
    this._pollenMat.needsUpdate = true;
    this._sparkleMat.needsUpdate = true;
    this._splashMat.needsUpdate = true;
    this._woodMat.needsUpdate = true;
    this._ringMat.needsUpdate = true;
    this._popupMat.needsUpdate = true;
  }

  dispose() {
    this._puffTex.dispose();
    this._glintTex.dispose();
    this._popupAtlasTex.dispose();
    this._quadGeo.dispose();
    this._dustGeo.geo.dispose();
    this._glintGeo.geo.dispose();
    this._pollenGeo.geo.dispose();
    this._popupGeo.geo.dispose();
    this._dustMat.dispose();
    this._glintMat.dispose();
    this._popupMat.dispose();
    this._sparkleGeo.dispose();
    this._splashGeo.dispose();
    this._woodGeo.dispose();
    this._ringGeo.dispose();
    this._sparkleMat.dispose();
    this._splashMat.dispose();
    this._woodMat.dispose();
    this._ringMat.dispose();
    this._pollenMat.dispose();
    this.group.parent?.remove(this.group);
  }
}
