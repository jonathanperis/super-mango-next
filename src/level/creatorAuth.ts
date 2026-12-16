/**
 * Zero-backend Cryptographic Creator Seal & Local Creator Vault (`smw_creator_vault_v1`).
 *
 * Uses a pure synchronous FIPS 180-4 SHA-256 implementation so sealing and key verification
 * work identically across Bun/Node tests, localhost HTTP, and HTTPS browsers without requiring
 * `crypto.subtle` or a server.
 */
import { loadJsonStorage, saveJsonStorage } from '../core/storage';
import type { CoursePack } from './packCodec';
import type { LevelData } from './types';

export const CREATOR_VAULT_STORAGE_KEY = 'smw_creator_vault_v1';

export interface CreatorVault {
  version: 1;
  authorName?: string;
  keysBySeal: Record<string, string>;
}

export interface CreatorOwnershipResult {
  sealed: boolean;
  isCreator: boolean;
  unlockedVia?: 'key' | 'vault';
  editKey?: string;
}

const SEAL_RE = /^[0-9a-f]{32}$/i;
const CREATOR_SEAL_DOMAIN = 'smw-creator-v1:';
const textEncoder = new TextEncoder();

// FIPS 180-4 SHA-256 initial hash values (first 32 bits of fractional parts of square roots of primes 2..19)
const SHA256_H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

// FIPS 180-4 SHA-256 round constants (first 32 bits of fractional parts of cube roots of primes 2..311)
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * Pure synchronous FIPS 180-4 SHA-256 digest over UTF-8 encoded `input`, returning 64 lowercase hex chars.
 */
export function sha256Hex(input: string): string {
  const msg = textEncoder.encode(typeof input === 'string' ? input : String(input ?? ''));
  const msgLen = msg.length;
  const bitLen = msgLen * 8;
  const totalLen = Math.ceil((msgLen + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(msg);
  padded[msgLen] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLenHi = Math.floor(bitLen / 0x100000000);
  const bitLenLo = bitLen >>> 0;
  view.setUint32(totalLen - 8, bitLenHi, false);
  view.setUint32(totalLen - 4, bitLenLo, false);

  let h0 = SHA256_H0[0];
  let h1 = SHA256_H0[1];
  let h2 = SHA256_H0[2];
  let h3 = SHA256_H0[3];
  let h4 = SHA256_H0[4];
  let h5 = SHA256_H0[5];
  let h6 = SHA256_H0[6];
  let h7 = SHA256_H0[7];

  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(offset + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const w15 = w[t - 15];
      const w2 = w[t - 2];
      const s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let t = 0; t < 64; t++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function sanitizeAuthorName(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name.trim().slice(0, 80);
}

function readVault(): CreatorVault {
  const raw = loadJsonStorage<unknown>(CREATOR_VAULT_STORAGE_KEY, null);
  const vault: CreatorVault = {
    version: 1,
    keysBySeal: {},
  };
  if (!isPlainObject(raw)) {
    return vault;
  }
  const authorName = sanitizeAuthorName(raw.authorName);
  if (authorName) {
    vault.authorName = authorName;
  }
  if (isPlainObject(raw.keysBySeal)) {
    for (const [rawSeal, rawKey] of Object.entries(raw.keysBySeal)) {
      const seal = rawSeal.trim().toLowerCase();
      const editKey = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (SEAL_RE.test(seal) && editKey && computeCreatorSeal(editKey) === seal) {
        vault.keysBySeal[seal] = editKey;
      }
    }
  }
  return vault;
}

function writeVault(vault: CreatorVault): void {
  const payload: CreatorVault = {
    version: 1,
    ...(vault.authorName ? { authorName: vault.authorName } : {}),
    keysBySeal: vault.keysBySeal,
  };
  saveJsonStorage(CREATOR_VAULT_STORAGE_KEY, payload);
}

/**
 * Generate a fresh 160-bit creator edit key (`smwk_` + 27-char base64url).
 */
export function generateCreatorKey(): string {
  const bytes = new Uint8Array(20);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return `smwk_${bytesToBase64Url(bytes)}`;
}

/**
 * Compute the 32-char lowercase hex creator seal for a given editKey.
 */
export function computeCreatorSeal(editKey: string): string {
  const key = typeof editKey === 'string' ? editKey : String(editKey ?? '');
  return sha256Hex(`${CREATOR_SEAL_DOMAIN}${key}`).slice(0, 32);
}

/**
 * Check whether a string is a valid 32-character hexadecimal creator seal.
 */
export function isValidCreatorSeal(seal?: string): boolean {
  return typeof seal === 'string' && SEAL_RE.test(seal);
}

/**
 * Register a creator editKey in the local vault and return its 32-char lowercase hex seal.
 */
export function registerCreatorKey(editKey: string): string {
  const cleanKey = typeof editKey === 'string' ? editKey.trim() : '';
  if (!cleanKey) {
    throw new Error('Creator editKey must be a non-empty string.');
  }
  const seal = computeCreatorSeal(cleanKey);
  const vault = readVault();
  vault.keysBySeal[seal] = cleanKey;
  writeVault(vault);
  return seal;
}

/**
 * Look up the matching creator editKey in the local vault for a given seal, or `null`.
 */
export function getCreatorKeyForSeal(seal?: string): string | null {
  if (!isValidCreatorSeal(seal)) return null;
  const normSeal = seal!.toLowerCase();
  const vault = readVault();
  const storedKey = vault.keysBySeal[normSeal];
  if (typeof storedKey === 'string' && storedKey && computeCreatorSeal(storedKey) === normSeal) {
    return storedKey;
  }
  return null;
}

/**
 * Return the locally saved creator display name (or empty string if unset).
 */
export function getCreatorDisplayName(): string {
  return readVault().authorName ?? '';
}

/**
 * Persist or clear the locally saved creator display name in `smw_creator_vault_v1`.
 */
export function setCreatorDisplayName(name: string): void {
  const cleaned = sanitizeAuthorName(name);
  const vault = readVault();
  if (cleaned) {
    vault.authorName = cleaned;
  } else {
    delete vault.authorName;
  }
  writeVault(vault);
}

/**
 * Ensure a `LevelData` carries a valid creator seal owned by the local vault.
 * Throws if `level.creatorSeal` belongs to another creator (missing from local vault) unless `opts.regenerate` is set.
 */
export function ensureLevelCreatorSeal(
  level: LevelData,
  opts?: { regenerate?: boolean },
): { level: LevelData; seal: string; editKey: string } {
  const vaultName = getCreatorDisplayName();
  const existingName = sanitizeAuthorName(level.creatorName);

  if (isValidCreatorSeal(level.creatorSeal) && !opts?.regenerate) {
    const seal = level.creatorSeal!.toLowerCase();
    const editKey = getCreatorKeyForSeal(seal);
    if (!editKey) {
      throw new Error('Cannot re-seal a stage owned by another creator.');
    }
    const resolvedName = existingName || vaultName;
    const nextLevel: LevelData = { ...level, creatorSeal: seal };
    if (resolvedName) {
      nextLevel.creatorName = resolvedName;
    } else {
      delete nextLevel.creatorName;
    }
    return { level: nextLevel, seal, editKey };
  }

  const editKey = generateCreatorKey();
  const seal = registerCreatorKey(editKey);
  const resolvedName = vaultName || existingName;
  const nextLevel: LevelData = { ...level, creatorSeal: seal };
  if (resolvedName) {
    nextLevel.creatorName = resolvedName;
  } else {
    delete nextLevel.creatorName;
  }
  return { level: nextLevel, seal, editKey };
}

/**
 * Ensure a `CoursePack` carries a valid creator seal owned by the local vault.
 * Throws if `pack.creatorSeal` belongs to another creator (missing from local vault) unless `opts.regenerate` is set.
 */
export function ensurePackCreatorSeal(
  pack: CoursePack,
  opts?: { regenerate?: boolean },
): { pack: CoursePack; seal: string; editKey: string } {
  const vaultName = getCreatorDisplayName();
  const existingAuthor = sanitizeAuthorName(pack.author);

  if (isValidCreatorSeal(pack.creatorSeal) && !opts?.regenerate) {
    const seal = pack.creatorSeal!.toLowerCase();
    const editKey = getCreatorKeyForSeal(seal);
    if (!editKey) {
      throw new Error('Cannot re-seal a course pack owned by another creator.');
    }
    const resolvedAuthor = existingAuthor || vaultName;
    const nextPack: CoursePack = { ...pack, creatorSeal: seal };
    if (resolvedAuthor) {
      nextPack.author = resolvedAuthor;
    } else {
      delete nextPack.author;
    }
    return { pack: nextPack, seal, editKey };
  }

  const editKey = generateCreatorKey();
  const seal = registerCreatorKey(editKey);
  const resolvedAuthor = vaultName || existingAuthor;
  const nextPack: CoursePack = { ...pack, creatorSeal: seal };
  if (resolvedAuthor) {
    nextPack.author = resolvedAuthor;
  } else {
    delete nextPack.author;
  }
  return { pack: nextPack, seal, editKey };
}

function getParamIgnoreCase(params: URLSearchParams, targetKey: string): string | null {
  if (params.has(targetKey)) {
    return params.get(targetKey);
  }
  const lower = targetKey.toLowerCase();
  for (const [k, v] of params.entries()) {
    if (k.toLowerCase() === lower) {
      return v;
    }
  }
  return null;
}

/**
 * Extract `editKey` from a full URL, relative URL, query string, or hash fragment
 * (`#editKey=...`, `#?...&editKey=...`, `#level=...&editKey=...`, `?editKey=...`).
 */
export function extractEditKeyFromUrl(urlOrHash: string): string | null {
  if (typeof urlOrHash !== 'string') return null;
  const trimmed = urlOrHash.trim();
  if (!trimmed) return null;

  if (
    /^(?:https?:\/\/|\/|\.\.?\/|\?|#)/i.test(trimmed) ||
    /[?&#]editKey=/i.test(trimmed)
  ) {
    try {
      const parsed = new URL(trimmed, 'https://super-mango.local/');
      const hashRaw = parsed.hash.replace(/^#\??/, '').trim();
      if (hashRaw) {
        const hashParams = new URLSearchParams(hashRaw);
        const fromHash = getParamIgnoreCase(hashParams, 'editKey');
        if (fromHash && fromHash.trim()) {
          return fromHash.trim();
        }
      }
      const fromQuery = getParamIgnoreCase(parsed.searchParams, 'editKey');
      if (fromQuery && fromQuery.trim()) {
        return fromQuery.trim();
      }
    } catch {
      // fall through to bare param parsing
    }
  }

  if (/(?:^|&)editKey=/i.test(trimmed)) {
    const bare = trimmed.replace(/^[#?]+/, '');
    const params = new URLSearchParams(bare);
    const val = getParamIgnoreCase(params, 'editKey');
    if (val && val.trim()) {
      return val.trim();
    }
  }

  return null;
}

function filterOutParamSegment(rawParams: string, keyName: string): { changed: boolean; value: string } {
  if (!rawParams) return { changed: false, value: '' };
  const targetLower = keyName.toLowerCase();
  const parts = rawParams.split('&');
  const kept: string[] = [];
  let changed = false;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx >= 0 ? part.slice(0, eqIdx) : part;
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      // keep rawKey if malformed escape
    }
    if (decodedKey.toLowerCase() === targetLower) {
      changed = true;
      continue;
    }
    kept.push(part);
  }

  return { changed, value: kept.join('&') };
}

/**
 * Remove ONLY `editKey` from `window.location.hash` / `window.location.search` via `history.replaceState`
 * without reloading or stripping `?level=` / `?pack=`.
 */
export function stripEditKeyFromWindowUrl(): void {
  if (typeof window === 'undefined' || !window.location) return;
  if (typeof window.history?.replaceState !== 'function') return;

  try {
    const loc = window.location;
    const baseHref =
      typeof loc.href === 'string' && loc.href.trim()
        ? loc.href
        : `https://super-mango.local${loc.pathname || '/'}${loc.search || ''}${loc.hash || ''}`;
    const parsed = new URL(baseHref, 'https://super-mango.local/');

    let changed = false;
    let nextSearch = parsed.search;
    if (parsed.search) {
      const searchRes = filterOutParamSegment(parsed.search.slice(1), 'editKey');
      if (searchRes.changed) {
        changed = true;
        nextSearch = searchRes.value ? `?${searchRes.value}` : '';
      }
    }

    let nextHash = parsed.hash;
    if (parsed.hash) {
      const hadHashQueryPrefix = parsed.hash.startsWith('#?');
      const rawHash = parsed.hash.replace(/^#\??/, '');
      const hashRes = filterOutParamSegment(rawHash, 'editKey');
      if (hashRes.changed) {
        changed = true;
        nextHash = hashRes.value ? `${hadHashQueryPrefix ? '#?' : '#'}${hashRes.value}` : '';
      }
    }

    if (!changed) return;
    const nextUrl = `${parsed.pathname}${nextSearch}${nextHash}`;
    window.history.replaceState(window.history.state ?? null, '', nextUrl);
  } catch {
    // ignore URL manipulation errors in restricted environments
  }
}

/**
 * Verify creator ownership for an optional `seal` using either an explicit `candidateEditKey`
 * (which is registered into the local vault upon matching) or the local vault itself.
 */
export function verifyCreatorOwnership(
  seal?: string,
  candidateEditKey?: string | null,
): CreatorOwnershipResult {
  if (!isValidCreatorSeal(seal)) {
    return { sealed: false, isCreator: true };
  }
  const normSeal = seal!.toLowerCase();

  const candidate = typeof candidateEditKey === 'string' ? candidateEditKey.trim() : '';
  if (candidate && computeCreatorSeal(candidate) === normSeal) {
    registerCreatorKey(candidate);
    return {
      sealed: true,
      isCreator: true,
      unlockedVia: 'key',
      editKey: candidate,
    };
  }

  const vaultKey = getCreatorKeyForSeal(normSeal);
  if (vaultKey) {
    return {
      sealed: true,
      isCreator: true,
      unlockedVia: 'vault',
      editKey: vaultKey,
    };
  }

  return {
    sealed: true,
    isCreator: false,
  };
}
