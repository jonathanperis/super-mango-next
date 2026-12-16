/**
 * Zero-dependency ISO/IEC 18004 QR Code Generator (SVG output) for Super Mango Whimsy Studio.
 *
 * Supports UTF-8 Byte mode across Versions 1..40 at Error Correction Level L (~2,953 bytes max)
 * and gracefully renders a clean fallback SVG badge if input is empty or exceeds QR capacity.
 */

export interface QrRenderOptions {
  size?: number;
  darkColor?: string;
  lightColor?: string;
}

export interface QrMatrixResult {
  version: number;
  size: number;
  mask: number;
  byteLength: number;
  modules: boolean[][];
}

// Level L Reed-Solomon block definitions for Versions 1..40:
// [ecCodewordsPerBlock, group1Blocks, group1DataCodewords, group2Blocks, group2DataCodewords]
const LEVEL_L_BLOCKS: readonly (readonly [number, number, number, number, number])[] = [
  [0, 0, 0, 0, 0], // placeholder 0
  [7, 1, 19, 0, 0], // 1
  [10, 1, 34, 0, 0], // 2
  [15, 1, 55, 0, 0], // 3
  [20, 1, 80, 0, 0], // 4
  [26, 1, 108, 0, 0], // 5
  [18, 2, 68, 0, 0], // 6
  [20, 2, 78, 0, 0], // 7
  [24, 2, 97, 0, 0], // 8
  [30, 2, 116, 0, 0], // 9
  [18, 2, 68, 2, 69], // 10
  [20, 4, 81, 0, 0], // 11
  [24, 2, 92, 2, 93], // 12
  [26, 4, 107, 0, 0], // 13
  [30, 3, 115, 1, 116], // 14
  [22, 5, 87, 1, 88], // 15
  [24, 5, 98, 1, 99], // 16
  [28, 1, 107, 5, 108], // 17
  [30, 5, 120, 1, 121], // 18
  [28, 3, 113, 4, 114], // 19
  [28, 3, 107, 5, 108], // 20
  [28, 4, 116, 4, 117], // 21
  [28, 2, 111, 7, 112], // 22
  [30, 4, 121, 5, 122], // 23
  [30, 6, 117, 4, 118], // 24
  [26, 8, 106, 4, 107], // 25
  [28, 10, 114, 2, 115], // 26
  [30, 8, 122, 4, 123], // 27
  [30, 3, 117, 10, 118], // 28
  [30, 7, 116, 7, 117], // 29
  [30, 5, 115, 10, 116], // 30
  [30, 13, 115, 3, 116], // 31
  [30, 17, 115, 0, 0], // 32
  [30, 17, 115, 1, 116], // 33
  [30, 13, 115, 6, 116], // 34
  [30, 12, 121, 7, 122], // 35
  [30, 6, 121, 14, 122], // 36
  [30, 17, 122, 4, 123], // 37
  [30, 4, 122, 18, 123], // 38
  [30, 20, 117, 4, 118], // 39
  [30, 19, 118, 6, 119], // 40
];

const ALIGNMENT_CENTERS: readonly (readonly number[])[] = [
  [], // 0
  [], // 1
  [6, 18], // 2
  [6, 22], // 3
  [6, 26], // 4
  [6, 30], // 5
  [6, 34], // 6
  [6, 22, 38], // 7
  [6, 24, 42], // 8
  [6, 26, 46], // 9
  [6, 28, 50], // 10
  [6, 30, 54], // 11
  [6, 32, 58], // 12
  [6, 34, 62], // 13
  [6, 26, 46, 66], // 14
  [6, 26, 48, 70], // 15
  [6, 26, 50, 74], // 16
  [6, 30, 54, 78], // 17
  [6, 30, 56, 82], // 18
  [6, 30, 58, 86], // 19
  [6, 34, 62, 90], // 20
  [6, 28, 50, 72, 94], // 21
  [6, 26, 50, 74, 98], // 22
  [6, 30, 54, 78, 102], // 23
  [6, 28, 54, 80, 106], // 24
  [6, 32, 58, 84, 110], // 25
  [6, 30, 58, 86, 114], // 26
  [6, 34, 62, 90, 118], // 27
  [6, 26, 50, 74, 98, 122], // 28
  [6, 30, 54, 78, 102, 126], // 29
  [6, 26, 52, 78, 104, 130], // 30
  [6, 30, 56, 82, 108, 134], // 31
  [6, 34, 60, 86, 112, 138], // 32
  [6, 30, 58, 86, 114, 142], // 33
  [6, 34, 62, 90, 118, 146], // 34
  [6, 30, 54, 78, 102, 126, 150], // 35
  [6, 24, 50, 76, 102, 128, 154], // 36
  [6, 28, 54, 80, 106, 132, 158], // 37
  [6, 32, 58, 84, 110, 136, 162], // 38
  [6, 26, 54, 82, 110, 138, 166], // 39
  [6, 30, 58, 86, 114, 142, 170], // 40
];

// Precompute GF(256) exp/log tables using primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

const _rsGenCache = new Map<number, Uint8Array>();

function rsGeneratorPoly(degree: number): Uint8Array {
  const cached = _rsGenCache.get(degree);
  if (cached) return cached;
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  _rsGenCache.set(degree, poly);
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

function totalDataCodewords(version: number): number {
  const [, g1c, g1d, g2c, g2d] = LEVEL_L_BLOCKS[version];
  return g1c * g1d + g2c * g2d;
}

function selectVersionForByteCount(byteLength: number): number {
  for (let v = 1; v <= 40; v++) {
    const dataCw = totalDataCodewords(v);
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    const capBytes = Math.floor((dataCw * 8 - headerBits) / 8);
    if (byteLength <= capBytes) {
      return v;
    }
  }
  return -1;
}

function buildEncodedCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const [ecPerBlock, g1Count, g1Data, g2Count, g2Data] = LEVEL_L_BLOCKS[version];
  const dataCw = g1Count * g1Data + g2Count * g2Data;
  const maxBits = dataCw * 8;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode (0100) + char count indicator
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  // Up to 4 terminator zero bits
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(dataCw);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataBytes[byteIdx++] = b;
  }

  let padToggle = 0;
  while (byteIdx < dataCw) {
    dataBytes[byteIdx++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }

  // Split into RS blocks & compute EC blocks
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i++) {
    const block = dataBytes.subarray(offset, offset + g1Data);
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, ecPerBlock));
    offset += g1Data;
  }
  for (let i = 0; i < g2Count; i++) {
    const block = dataBytes.subarray(offset, offset + g2Data);
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, ecPerBlock));
    offset += g2Data;
  }

  // Interleave data then EC codewords
  const totalCw = dataCw + (g1Count + g2Count) * ecPerBlock;
  const out = new Uint8Array(totalCw);
  let outIdx = 0;
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let col = 0; col < maxDataLen; col++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (col < dataBlocks[b].length) {
        out[outIdx++] = dataBlocks[b][col];
      }
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      out[outIdx++] = ecBlocks[b][col];
    }
  }
  return out;
}

function makeBoolGrid(size: number, fill = false): boolean[][] {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(fill));
}

function setFunctionModule(
  modules: boolean[][],
  isFunction: boolean[][],
  r: number,
  c: number,
  dark: boolean,
): void {
  modules[r][c] = dark;
  isFunction[r][c] = true;
}

function placeFinderAndSeparator(
  modules: boolean[][],
  isFunction: boolean[][],
  topR: number,
  leftC: number,
): void {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = topR + dr;
      const c = leftC + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dark =
        inBox &&
        (dr === 0 ||
          dr === 6 ||
          dc === 0 ||
          dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      setFunctionModule(modules, isFunction, r, c, dark);
    }
  }
}

function placeAlignmentPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  centerR: number,
  centerC: number,
): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark =
        dr === -2 || dr === 2 || dc === -2 || dc === 2 || (dr === 0 && dc === 0);
      setFunctionModule(modules, isFunction, centerR + dr, centerC + dc, dark);
    }
  }
}

function setupFunctionPatterns(version: number): {
  modules: boolean[][];
  isFunction: boolean[][];
} {
  const size = version * 4 + 17;
  const modules = makeBoolGrid(size, false);
  const isFunction = makeBoolGrid(size, false);

  // 3 Finder patterns + separators
  placeFinderAndSeparator(modules, isFunction, 0, 0);
  placeFinderAndSeparator(modules, isFunction, 0, size - 7);
  placeFinderAndSeparator(modules, isFunction, size - 7, 0);

  // Alignment patterns
  const centers = ALIGNMENT_CENTERS[version];
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const cr = centers[i];
      const cc = centers[j];
      const overlapsFinder =
        (cr <= 8 && cc <= 8) ||
        (cr <= 8 && cc >= size - 9) ||
        (cr >= size - 9 && cc <= 8);
      if (overlapsFinder) continue;
      placeAlignmentPattern(modules, isFunction, cr, cc);
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!isFunction[6][i]) setFunctionModule(modules, isFunction, 6, i, dark);
    if (!isFunction[i][6]) setFunctionModule(modules, isFunction, i, 6, dark);
  }

  // Reserve Format Information strips & fixed Dark Module
  for (let i = 0; i <= 8; i++) {
    if (!isFunction[8][i]) setFunctionModule(modules, isFunction, 8, i, false);
    if (!isFunction[i][8]) setFunctionModule(modules, isFunction, i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    if (!isFunction[8][i]) setFunctionModule(modules, isFunction, 8, i, false);
    if (i >= size - 7 && !isFunction[i][8]) {
      setFunctionModule(modules, isFunction, i, 8, false);
    }
  }
  setFunctionModule(modules, isFunction, version * 4 + 9, 8, true);

  // Reserve & write Version Info (v >= 7)
  if (version >= 7) {
    let vBits = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((vBits >>> i) & 1) vBits ^= 0x1f25 << (i - 12);
    }
    const verInfo = (version << 12) | vBits;
    for (let i = 0; i < 18; i++) {
      const dark = ((verInfo >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunctionModule(modules, isFunction, a, b, dark);
      setFunctionModule(modules, isFunction, b, a, dark);
    }
  }

  return { modules, isFunction };
}

function placeCodewords(
  modules: boolean[][],
  isFunction: boolean[][],
  codewords: Uint8Array,
): void {
  const size = modules.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (isFunction[r][c]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          const byteVal = codewords[bitIndex >>> 3];
          dark = ((byteVal >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex++;
        }
        modules[r][c] = dark;
      }
    }
    upward = !upward;
  }
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function writeFormatInfo(modules: boolean[][], mask: number): void {
  const size = modules.length;
  // EC Level L = 0b01
  const data = (0b01 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  const bitAt = (idx: number) => ((bits >>> idx) & 1) === 1;

  // Top-left copy (MSB bit 14 at (8,0) -> LSB bit 0 at (0,8))
  const tlCoords: readonly [number, number][] = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = tlCoords[i];
    modules[r][c] = bitAt(i);
  }

  // Top-right (bits 0..7) & Bottom-left (bits 8..14)
  for (let i = 0; i <= 7; i++) {
    modules[8][size - 1 - i] = bitAt(i);
  }
  for (let i = 8; i <= 14; i++) {
    modules[size - 15 + i][8] = bitAt(i);
  }
}

function evaluatePenalty(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule N1 + N3 on rows and columns
  const evalLine = (getCell: (i: number) => boolean) => {
    let runColor = getCell(0);
    let runLen = 1;
    for (let i = 1; i < size; i++) {
      const cur = getCell(i);
      if (cur === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = cur;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);

    for (let i = 0; i <= size - 11; i++) {
      // 1:1:3:1:1 preceded or followed by 4 light modules
      const p1 =
        getCell(i) &&
        !getCell(i + 1) &&
        getCell(i + 2) &&
        getCell(i + 3) &&
        getCell(i + 4) &&
        !getCell(i + 5) &&
        getCell(i + 6) &&
        !getCell(i + 7) &&
        !getCell(i + 8) &&
        !getCell(i + 9) &&
        !getCell(i + 10);
      const p2 =
        !getCell(i) &&
        !getCell(i + 1) &&
        !getCell(i + 2) &&
        !getCell(i + 3) &&
        getCell(i + 4) &&
        !getCell(i + 5) &&
        getCell(i + 6) &&
        getCell(i + 7) &&
        getCell(i + 8) &&
        !getCell(i + 9) &&
        getCell(i + 10);
      if (p1 || p2) penalty += 40;
    }
  };

  for (let r = 0; r < size; r++) {
    evalLine((c) => modules[r][c]);
  }
  for (let c = 0; c < size; c++) {
    evalLine((r) => modules[r][c]);
  }

  // Rule N2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const b = modules[r][c];
      if (
        modules[r][c + 1] === b &&
        modules[r + 1][c] === b &&
        modules[r + 1][c + 1] === b
      ) {
        penalty += 3;
      }
    }
  }

  // Rule N4: Dark module proportion
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

/**
 * Encode arbitrary UTF-8 text into a scannable QR module matrix (Byte mode, Level L),
 * or return `null` when empty or exceeding Version 40-L capacity (2,953 bytes).
 */
export function encodeQrMatrix(text: string): QrMatrixResult | null {
  const safeText = typeof text === 'string' ? text : String(text ?? '');
  if (safeText.length === 0) return null;

  const bytes = new TextEncoder().encode(safeText);
  const version = selectVersionForByteCount(bytes.length);
  if (version < 1) return null;

  const codewords = buildEncodedCodewords(bytes, version);
  const { modules: baseModules, isFunction } = setupFunctionPatterns(version);
  placeCodewords(baseModules, isFunction, codewords);

  const size = baseModules.length;
  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestGrid = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) => (!isFunction[r][c] && maskBit(mask, r, c) ? !val : val)),
    );
    writeFormatInfo(candidate, mask);
    const pen = evaluatePenalty(candidate);
    if (pen < bestPenalty) {
      bestPenalty = pen;
      bestMask = mask;
      bestGrid = candidate;
    }
  }

  return {
    version,
    size,
    mask: bestMask,
    byteLength: bytes.length,
    modules: bestGrid,
  };
}

/**
 * Basic structural verification for a generated QR matrix (finder squares,
 * timing strips, and mandatory dark module).
 */
export function verifyQrMatrixStructure(result: QrMatrixResult): boolean {
  const { version, size, modules } = result;
  if (!Array.isArray(modules) || modules.length !== size) return false;
  if (size !== version * 4 + 17) return false;

  const checkFinder = (r0: number, c0: number): boolean => {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const expected =
          r === 0 ||
          r === 6 ||
          c === 0 ||
          c === 6 ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        if (modules[r0 + r]?.[c0 + c] !== expected) return false;
      }
    }
    return true;
  };

  if (!checkFinder(0, 0) || !checkFinder(0, size - 7) || !checkFinder(size - 7, 0)) {
    return false;
  }
  if (modules[version * 4 + 9]?.[8] !== true) return false;

  for (let i = 8; i < size - 8; i++) {
    const expected = i % 2 === 0;
    if (modules[6][i] !== expected || modules[i][6] !== expected) return false;
  }

  return true;
}

function sanitizeCssColor(raw: string | undefined, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) return trimmed;
  if (/^(?:rgb|hsl)a?\([0-9.,%\s]+\)$/i.test(trimmed)) return trimmed;
  return fallback;
}

function renderFallbackBadgeSvg(
  size: number,
  charLength: number,
  byteLength: number,
  darkColor: string,
  lightColor: string,
): string {
  const headline = charLength === 0 ? 'Empty Share URL' : 'Share URL Too Long for QR';
  const detail =
    charLength === 0
      ? 'Generate link to preview QR'
      : `${charLength} chars (${byteLength} bytes)`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${headline}: ${detail}">`,
    `<rect width="${size}" height="${size}" rx="14" fill="${lightColor}"/>`,
    `<rect x="6" y="6" width="${size - 12}" height="${size - 12}" rx="10" fill="none" stroke="${darkColor}" stroke-width="2" stroke-dasharray="6 4" opacity="0.45"/>`,
    `<text x="${size / 2}" y="${size * 0.42}" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="13" font-weight="700" fill="${darkColor}">${headline}</text>`,
    `<text x="${size / 2}" y="${size * 0.54}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="11" font-weight="600" fill="${darkColor}" opacity="0.82">${detail}</text>`,
    `<text x="${size / 2}" y="${size * 0.68}" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" fill="${darkColor}" opacity="0.68">Use Copy Link or Share Code</text>`,
    `</svg>`,
  ].join('');
}

/**
 * Render a crisp, scannable `<svg>` QR code for a share URL or code.
 * Never throws; returns a clean fallback badge SVG stating character length
 * when the text is empty or exceeds QR Version 40 Byte capacity.
 */
export function renderQrSvg(text: string, opts?: QrRenderOptions): string {
  const rawSize = Number(opts?.size ?? 220);
  const pxSize = Number.isFinite(rawSize) ? Math.max(64, Math.min(2048, Math.round(rawSize))) : 220;
  const darkColor = sanitizeCssColor(opts?.darkColor, '#0d131f');
  const lightColor = sanitizeCssColor(opts?.lightColor, '#fffdf4');

  const safeText = typeof text === 'string' ? text : String(text ?? '');
  try {
    const qr = encodeQrMatrix(safeText);
    if (!qr || !verifyQrMatrixStructure(qr)) {
      const byteLen = new TextEncoder().encode(safeText).length;
      return renderFallbackBadgeSvg(pxSize, safeText.length, byteLen, darkColor, lightColor);
    }

    const quiet = 4;
    const totalModules = qr.size + quiet * 2;
    const parts: string[] = [];

    // Combine contiguous horizontal dark runs per row for minimal SVG DOM size & crisp edges
    for (let r = 0; r < qr.size; r++) {
      const row = qr.modules[r];
      let c = 0;
      while (c < qr.size) {
        if (!row[c]) {
          c++;
          continue;
        }
        const startC = c;
        while (c < qr.size && row[c]) c++;
        const runW = c - startC;
        parts.push(`M${startC + quiet},${r + quiet}h${runW}v1h-${runW}z`);
      }
    }

    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${totalModules}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges" role="img" aria-label="QR code v${qr.version} (${qr.byteLength} bytes)" data-qr-version="${qr.version}" data-qr-size="${qr.size}">`,
      `<rect width="${totalModules}" height="${totalModules}" fill="${lightColor}"/>`,
      `<path d="${parts.join('')}" fill="${darkColor}"/>`,
      `</svg>`,
    ].join('');
  } catch {
    const byteLen = safeText.length;
    return renderFallbackBadgeSvg(pxSize, safeText.length, byteLen, darkColor, lightColor);
  }
}

export default renderQrSvg;
