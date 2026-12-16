/**
 * Lossless Course Pack Serialization Codec, Share-Code Compressor (`smwp1.` / `smwp1z.`),
 * URL Builders (`?pack=` play & editor), JSON Export/Import, and Local Pack Library
 * (`smw_editor_packs_v1`) for Super Mango Whimsy.
 */
import { getAssetRoot } from '../core/assetBase';
import { loadJsonStorage, saveJsonStorage } from '../core/storage';
import {
  createBlankLevel,
  encodeLevelCompactPayload,
  normalizeLevelData,
} from './codec';
import {
  ensurePackCreatorSeal,
  getCreatorKeyForSeal,
  isValidCreatorSeal,
} from './creatorAuth';
import type { LevelData } from './types';

export const PACK_LIBRARY_STORAGE_KEY = 'smw_editor_packs_v1';

const PACK_PREFIX_RAW = 'smwp1.';
const PACK_PREFIX_Z = 'smwp1z.';
const PACK_TEXT_PREFIX_RE = /^smwp1:/i;

const MIN_PACK_STAGES = 1;
const MAX_PACK_STAGES = 5;

export interface CoursePack {
  id: string;
  name: string;
  description: string;
  author?: string;
  creatorSeal?: string;
  createdAt: number;
  updatedAt: number;
  stages: LevelData[];
}

export interface SavePackOptions {
  sealCreator?: boolean;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function finiteNumber(val: unknown, fallback: number): number {
  if (typeof val === 'boolean' || val === null || val === undefined || val === '') {
    return fallback;
  }
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeString(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

/**
 * Normalize an arbitrary raw input into a valid `CoursePack` with 1..5 normalized stages,
 * auto-filled `P-1`..`P-5` phaseCodes when missing/empty, and sanitized metadata/timestamps.
 */
export function normalizeCoursePack(raw: unknown): CoursePack {
  const src = isPlainObject(raw) ? raw : {};
  const now = Date.now();
  const createdAt = Math.max(0, Math.round(finiteNumber(src.createdAt, now)));
  const updatedAt = Math.max(createdAt, Math.round(finiteNumber(src.updatedAt, createdAt)));

  const rawStages = Array.isArray(src.stages) ? src.stages : [];
  const validRawStages: Record<string, unknown>[] = [];
  for (let i = 0; i < rawStages.length && validRawStages.length < MAX_PACK_STAGES; i++) {
    const item = rawStages[i];
    if (isPlainObject(item)) {
      validRawStages.push(item);
    }
  }

  const stages: LevelData[] = [];
  for (let i = 0; i < validRawStages.length; i++) {
    const normStage = normalizeLevelData(validRawStages[i]);
    if (!normStage.phaseCode || !normStage.phaseCode.trim()) {
      normStage.phaseCode = `P-${i + 1}`;
    }
    stages.push(normStage);
  }

  while (stages.length < MIN_PACK_STAGES) {
    stages.push(
      createBlankLevel({
        id: `pack_stage_${stages.length + 1}`,
        phaseCode: `P-${stages.length + 1}`,
        name: `Stage ${stages.length + 1}`,
      }),
    );
  }

  const author = sanitizeString(src.author, '', 80);
  const rawCreatorSeal = typeof src.creatorSeal === 'string' ? src.creatorSeal.trim().toLowerCase() : '';
  const creatorSeal = isValidCreatorSeal(rawCreatorSeal) ? rawCreatorSeal : '';
  const description = typeof src.description === 'string' ? src.description.trim().slice(0, 2000) : '';

  return {
    id: sanitizeString(src.id, 'custom_pack', 80),
    name: sanitizeString(src.name, 'Untitled Course Pack', 120),
    description,
    ...(author ? { author } : {}),
    ...(creatorSeal ? { creatorSeal } : {}),
    createdAt,
    updatedAt,
    stages,
  };
}

/**
 * Encode a `CoursePack` into a compact JSON payload reusing `encodeLevelCompactPayload()` per stage.
 */
export function encodePackCompactPayload(pack: CoursePack): string {
  const norm = normalizeCoursePack(pack);
  const stagePayloads = norm.stages.map((stage) => encodeLevelCompactPayload(stage)).join(',');
  const header: Record<string, unknown> = {
    id: norm.id,
    name: norm.name,
    description: norm.description,
    ...(norm.author ? { author: norm.author } : {}),
    ...(norm.creatorSeal ? { creatorSeal: norm.creatorSeal } : {}),
    createdAt: norm.createdAt,
    updatedAt: norm.updatedAt,
  };
  const headerJson = JSON.stringify(header);
  return `${headerJson.slice(0, -1)},"stages":[${stagePayloads}]}`;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function bytesToBase64Url(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(raw: string): Uint8Array {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Course pack share code payload is empty.');
  }
  if (!/^[A-Za-z0-9\-_+/=]+$/.test(cleaned)) {
    throw new Error('Course pack share code contains invalid base64url characters.');
  }
  let b64 = cleaned.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/g, '');
  if (b64.length % 4 === 1) {
    throw new Error('Course pack share code base64url payload has invalid length.');
  }
  while (b64.length % 4 !== 0) {
    b64 += '=';
  }
  let binary: string;
  try {
    binary = atob(b64);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'decode failed';
    throw new Error(`Invalid base64url course pack share code: ${msg}`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const writeAndClose = writer.write(input as unknown as BufferSource).then(() => writer.close());
    const [buf] = await Promise.all([new Response(cs.readable).arrayBuffer(), writeAndClose]);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function inflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Compressed smwp1z course pack codes require DecompressionStream support in this environment.');
  }
  try {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const writeAndClose = writer.write(input as unknown as BufferSource).then(() => writer.close());
    const [buf] = await Promise.all([new Response(ds.readable).arrayBuffer(), writeAndClose]);
    return new Uint8Array(buf);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'decompression failed';
    throw new Error(`Corrupt compressed course pack code (smwp1z): ${msg}`);
  }
}

function unwrapPackTextPrefix(raw: string): string {
  if (PACK_TEXT_PREFIX_RE.test(raw)) {
    const body = raw.slice(6).trim();
    if (!body) {
      throw new Error('SMWP1 course pack share code is empty.');
    }
    if (body.startsWith(PACK_PREFIX_Z) || body.startsWith(PACK_PREFIX_RAW) || body.startsWith('{')) {
      return body;
    }
    return `${PACK_PREFIX_RAW}${body}`;
  }
  return raw;
}

function extractPackTokenFromInput(codeOrUrl: string): string {
  const trimmed = String(codeOrUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('Course pack share code or URL is empty.');
  }

  if (/^(?:https?:\/\/|\/|\.\.?\/|\?|#)/i.test(trimmed) || /[?&#]pack=/i.test(trimmed)) {
    try {
      const parsedUrl = new URL(trimmed, 'https://super-mango.local/');
      const queryPack = parsedUrl.searchParams.get('pack');
      if (queryPack !== null) {
        if (!queryPack.trim()) {
          throw new Error('Share URL has an empty ?pack= parameter.');
        }
        return unwrapPackTextPrefix(queryPack.trim());
      }
      const hashRaw = parsedUrl.hash.replace(/^#\??/, '');
      if (hashRaw && (/^pack=/i.test(hashRaw) || /&pack=/i.test(hashRaw))) {
        const hashParams = new URLSearchParams(hashRaw);
        const hashPack = hashParams.get('pack');
        if (hashPack !== null) {
          if (!hashPack.trim()) {
            throw new Error('Share URL has an empty #pack= parameter.');
          }
          return unwrapPackTextPrefix(hashPack.trim());
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.message.startsWith('Share URL')) {
        throw err;
      }
    }
    if (/^https?:\/\//i.test(trimmed)) {
      throw new Error('Share URL does not contain a ?pack= or #pack= parameter.');
    }
  }

  return unwrapPackTextPrefix(trimmed);
}

/**
 * Synchronously encode a `CoursePack` into an uncompressed `smwp1.<base64url>` share code.
 */
export function encodePackShareCodeSync(pack: CoursePack): string {
  const payload = encodePackCompactPayload(pack);
  const bytes = textEncoder.encode(payload);
  return `${PACK_PREFIX_RAW}${bytesToBase64Url(bytes)}`;
}

/**
 * Encode a `CoursePack` using `CompressionStream('deflate-raw')` (`smwp1z.<base64url>`)
 * when available and strictly smaller, falling back to `smwp1.<base64url>`.
 */
export async function encodePackShareCode(pack: CoursePack): Promise<string> {
  const payload = encodePackCompactPayload(pack);
  const bytes = textEncoder.encode(payload);
  const syncCode = `${PACK_PREFIX_RAW}${bytesToBase64Url(bytes)}`;
  const compressed = await deflateRaw(bytes);
  if (compressed && compressed.length > 0) {
    const zCode = `${PACK_PREFIX_Z}${bytesToBase64Url(compressed)}`;
    if (zCode.length < syncCode.length) {
      return zCode;
    }
  }
  return syncCode;
}

/**
 * Synchronously decode `smwp1.`, `SMWP1:`, `?pack=` / `#pack=` URLs, or raw JSON into `CoursePack`.
 * Throws a descriptive Error for compressed `smwp1z.` codes or malformed inputs.
 */
export function decodePackShareCodeSync(codeOrUrl: string): CoursePack {
  const token = extractPackTokenFromInput(codeOrUrl);
  if (token.startsWith(PACK_PREFIX_Z)) {
    throw new Error(
      'Compressed course pack code (smwp1z.) cannot be decoded synchronously; use decodePackShareCode().',
    );
  }
  if (token.startsWith(PACK_PREFIX_RAW)) {
    const b64 = token.slice(PACK_PREFIX_RAW.length);
    const bytes = base64UrlToBytes(b64);
    let jsonStr: string;
    try {
      jsonStr = textDecoder.decode(bytes);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'invalid bytes';
      throw new Error(`Corrupt UTF-8 in smwp1 course pack code: ${msg}`);
    }
    return importPackFromJson(jsonStr);
  }
  if (token.startsWith('{')) {
    return importPackFromJson(token);
  }
  throw new Error(
    'Unrecognized course pack share code format (expected smwp1., smwp1z., SMWP1:, ?pack= URL, or JSON).',
  );
}

/**
 * Decode any course pack share code or URL (`smwp1z.`, `smwp1.`, `SMWP1:`, `?pack=` / `#pack=`, or JSON)
 * into a normalized `CoursePack`. Throws descriptive Errors on invalid or corrupt inputs.
 */
export async function decodePackShareCode(codeOrUrl: string): Promise<CoursePack> {
  const token = extractPackTokenFromInput(codeOrUrl);
  if (token.startsWith(PACK_PREFIX_Z)) {
    const b64 = token.slice(PACK_PREFIX_Z.length);
    const compressed = base64UrlToBytes(b64);
    const bytes = await inflateRaw(compressed);
    let jsonStr: string;
    try {
      jsonStr = textDecoder.decode(bytes);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'invalid bytes';
      throw new Error(`Corrupt UTF-8 in smwp1z course pack code: ${msg}`);
    }
    return importPackFromJson(jsonStr);
  }
  return decodePackShareCodeSync(token);
}

function resolveAppRootUrl(originBaseUrl?: string): string | null {
  if (typeof originBaseUrl === 'string' && originBaseUrl.trim()) {
    const raw = originBaseUrl.trim();
    const u = new URL(raw, 'https://super-mango.local/');
    u.search = '';
    u.hash = '';
    if (/\/editor(?:\/(?:index\.html)?)?$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/editor(?:\/(?:index\.html)?)?$/i, '/');
    } else if (/\/index\.html$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/index\.html$/i, '/');
    } else if (!u.pathname.endsWith('/')) {
      const lastSeg = u.pathname.split('/').pop() ?? '';
      if (!lastSeg.includes('.')) {
        u.pathname += '/';
      }
    }
    return u.toString();
  }
  if (typeof window !== 'undefined' && window.location?.href && /^https?:/i.test(window.location.href)) {
    const rootUrl = new URL(getAssetRoot(), window.location.href);
    rootUrl.search = '';
    rootUrl.hash = '';
    return rootUrl.toString();
  }
  return null;
}

function formatPackShareUrl(
  target: 'play' | 'editor',
  code: string,
  originBaseUrl?: string,
  editKey?: string,
): string {
  const hash = editKey ? `#editKey=${encodeURIComponent(editKey)}` : '';
  const appRoot = resolveAppRootUrl(originBaseUrl);
  if (appRoot) {
    const url = target === 'editor' ? new URL('editor/', appRoot) : new URL(appRoot);
    url.searchParams.set('pack', code);
    return `${url.toString()}${hash}`;
  }
  const prefix = target === 'editor' ? './editor/' : './';
  return `${prefix}?pack=${encodeURIComponent(code)}${hash}`;
}

/**
 * Build a shareable Play URL (`?pack=<code...>`) pointing at the main game root.
 * Always produces a public Play-Only link (never embeds `editKey` or `smwk_`).
 */
export async function buildPackPlayUrl(pack: CoursePack, originBaseUrl?: string): Promise<string> {
  const code = await encodePackShareCode(pack);
  return formatPackShareUrl('play', code, originBaseUrl);
}

/**
 * Build a private Creator Continue URL (`/editor/?pack=<code...>#editKey=<editKey>`)
 * so the pack creator can resume editing in Studio on another device without exposing `editKey` in query params.
 */
export async function buildPackCreatorContinueUrl(
  pack: CoursePack,
  editKey: string,
  originBaseUrl?: string,
): Promise<string> {
  const cleanKey = typeof editKey === 'string' ? editKey.trim() : '';
  if (!cleanKey) {
    throw new Error('Creator editKey is required to build a pack creator continue URL.');
  }
  const code = await encodePackShareCode(pack);
  return formatPackShareUrl('editor', code, originBaseUrl, cleanKey);
}

/**
 * Build a Studio Editor URL (`/editor/?pack=<code...>`).
 * Includes `#editKey=...` only when `pack.creatorSeal` matches a key stored in the local creator vault.
 */
export async function buildPackEditorUrl(pack: CoursePack, originBaseUrl?: string): Promise<string> {
  const vaultKey = pack.creatorSeal ? getCreatorKeyForSeal(pack.creatorSeal) : null;
  const code = await encodePackShareCode(pack);
  return formatPackShareUrl('editor', code, originBaseUrl, vaultKey ?? undefined);
}

/**
 * Export a normalized `CoursePack` as pretty-printed JSON.
 */
export function exportPackAsJson(pack: CoursePack): string {
  return `${JSON.stringify(normalizeCoursePack(pack), null, 2)}\n`;
}

/**
 * Parse and strictly validate a JSON string into a normalized `CoursePack`.
 * Throws a descriptive Error on invalid syntax or missing/empty `stages`.
 */
export function importPackFromJson(raw: string): CoursePack {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Course pack JSON input is empty.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'parse error';
    throw new Error(`Invalid course pack JSON syntax: ${msg}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error('Invalid course pack JSON: expected a JSON object.');
  }
  if (!Array.isArray(parsed.stages) || parsed.stages.length === 0) {
    throw new Error('Invalid course pack JSON: expected a non-empty stages array.');
  }
  const hasValidStage = parsed.stages.some(isPlainObject);
  if (!hasValidStage) {
    throw new Error('Invalid course pack JSON: stages array contains no valid stage objects.');
  }
  return normalizeCoursePack(parsed);
}

// ---------------------------------------------------------------------------
// Local Course Pack Library (`smw_editor_packs_v1`)
// ---------------------------------------------------------------------------

let _packIdCounter = 0;

function generatePackId(): string {
  _packIdCounter = (_packIdCounter + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 6);
  return `pack_${Date.now().toString(36)}_${_packIdCounter.toString(36)}_${rand}`;
}

function readPackLibraryRaw(): CoursePack[] {
  const rawList = loadJsonStorage<unknown>(PACK_LIBRARY_STORAGE_KEY, []);
  if (!Array.isArray(rawList)) return [];
  const entries: CoursePack[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!isPlainObject(item) || !Array.isArray(item.stages)) continue;
    const id = sanitizeString(item.id, '', 80);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    entries.push(normalizeCoursePack(item));
  }
  return entries;
}

function writePackLibrary(entries: CoursePack[]): void {
  saveJsonStorage(PACK_LIBRARY_STORAGE_KEY, entries);
}

/**
 * List all locally saved Course Packs ordered by most recently updated first.
 */
export function listSavedPacks(): CoursePack[] {
  const entries = readPackLibraryRaw();
  entries.sort((a, b) => b.updatedAt - a.updatedAt);
  return entries;
}

/**
 * Save a new Course Pack or update an existing pack (when `pack.id` matches) in `smw_editor_packs_v1`.
 */
export function savePackToLibrary(
  pack: Partial<CoursePack> & { stages: LevelData[] },
  opts: SavePackOptions = {},
): CoursePack {
  const entries = readPackLibraryRaw();
  const now = Date.now();
  const requestedId = typeof pack.id === 'string' ? pack.id.trim().slice(0, 80) : '';
  const targetId = requestedId || generatePackId();
  const existingIdx = entries.findIndex((p) => p.id === targetId);
  const existing = existingIdx >= 0 ? entries[existingIdx] : null;

  const createdAt = existing
    ? existing.createdAt
    : Math.max(0, Math.round(finiteNumber(pack.createdAt, now)));
  const updatedAt = Math.max(createdAt, now);

  let normalized = normalizeCoursePack({
    ...pack,
    id: targetId,
    createdAt,
    updatedAt,
  });

  if (opts.sealCreator === true) {
    if (
      !normalized.creatorSeal &&
      existing?.creatorSeal &&
      getCreatorKeyForSeal(existing.creatorSeal)
    ) {
      normalized = normalizeCoursePack({
        ...normalized,
        creatorSeal: existing.creatorSeal,
        ...(normalized.author ? {} : existing.author ? { author: existing.author } : {}),
      });
    }
    normalized = normalizeCoursePack(ensurePackCreatorSeal(normalized).pack);
  }

  if (existingIdx >= 0) {
    entries.splice(existingIdx, 1);
  }
  entries.unshift(normalized);
  writePackLibrary(entries);
  return normalized;
}

/**
 * Load a saved Course Pack by id, or `null` if missing.
 */
export function loadPackFromLibrary(id: string): CoursePack | null {
  if (typeof id !== 'string' || !id.trim()) return null;
  const cleanId = id.trim();
  const entries = readPackLibraryRaw();
  return entries.find((p) => p.id === cleanId) ?? null;
}

/**
 * Delete a saved Course Pack by id. Returns `true` if a pack was removed.
 */
export function deletePackFromLibrary(id: string): boolean {
  if (typeof id !== 'string' || !id.trim()) return false;
  const cleanId = id.trim();
  const entries = readPackLibraryRaw();
  const next = entries.filter((p) => p.id !== cleanId);
  if (next.length === entries.length) return false;
  writePackLibrary(next);
  return true;
}
