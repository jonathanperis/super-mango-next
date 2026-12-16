import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  ALL_ASSETS_PRELOAD_LEVEL,
  buildCreatorContinueUrl,
  buildEditorShareUrl,
  buildPlayShareUrl,
  createBlankLevel,
  decodeLevelShareCode,
  encodeLevelCompactPayload,
  encodeLevelShareCode,
  encodeLevelShareCodeSync,
  exportLevelAsJson,
  exportLevelAsTypeScript,
  importLevelFromJson,
  loadStageFromLibrary,
  normalizeLevelData,
  saveStageToLibrary,
} from '../src/level/codec';
import {
  CREATOR_VAULT_STORAGE_KEY,
  computeCreatorSeal,
  ensureLevelCreatorSeal,
  ensurePackCreatorSeal,
  extractEditKeyFromUrl,
  generateCreatorKey,
  getCreatorDisplayName,
  getCreatorKeyForSeal,
  isValidCreatorSeal,
  registerCreatorKey,
  setCreatorDisplayName,
  sha256Hex,
  stripEditKeyFromWindowUrl,
  verifyCreatorOwnership,
} from '../src/level/creatorAuth';
import {
  buildPackCreatorContinueUrl,
  buildPackEditorUrl,
  buildPackPlayUrl,
  decodePackShareCode,
  encodePackShareCode,
  encodePackShareCodeSync,
  loadPackFromLibrary,
  normalizeCoursePack,
  savePackToLibrary,
} from '../src/level/packCodec';
import { WORLD_1_PHASES } from '../src/level/world1';
import { HudUI } from '../src/ui/hud';

const ROOT = path.resolve(import.meta.dir, '..');

const ORIG_GLOBALS = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  HTMLElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement'),
  requestAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame'),
  cancelAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame'),
};

function restoreGlobals(): void {
  for (const [key, desc] of Object.entries(ORIG_GLOBALS)) {
    if (desc) {
      Object.defineProperty(globalThis, key, desc);
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
}

function createMemoryStorage(backing = new Map<string, string>()): Storage {
  return {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(k: string) {
      return backing.has(k) ? backing.get(k)! : null;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(k: string) {
      backing.delete(k);
    },
    setItem(k: string, v: string) {
      backing.set(k, String(v));
    },
  };
}

function installMockWindow(
  href = 'https://jonathanperis.dev/super-mango-whimsy/',
  backing = new Map<string, string>(),
): {
  backing: Map<string, string>;
  replaceCalls: string[];
  location: { pathname: string; search: string; hash: string; href: string };
} {
  const parsed = new URL(href);
  const location = {
    pathname: parsed.pathname,
    search: parsed.search,
    hash: parsed.hash,
    href: parsed.toString(),
    assign: () => {},
  };
  const replaceCalls: string[] = [];

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      location,
      history: {
        state: null,
        replaceState: (_state: unknown, _title: string, nextUrl: string) => {
          replaceCalls.push(nextUrl);
          const updated = new URL(nextUrl, location.href);
          location.pathname = updated.pathname;
          location.search = updated.search;
          location.hash = updated.hash;
          location.href = updated.toString();
        },
      },
      localStorage: createMemoryStorage(backing),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });

  return { backing, replaceCalls, location };
}

class MockClassList {
  private _set = new Set<string>();
  setFromString(val: string): void {
    this._set.clear();
    for (const part of String(val || '').split(/\s+/)) {
      if (part) this._set.add(part);
    }
  }
  toString(): string {
    return Array.from(this._set).join(' ');
  }
  add(...tokens: string[]): void {
    for (const t of tokens) if (t) this._set.add(t);
  }
  remove(...tokens: string[]): void {
    for (const t of tokens) this._set.delete(t);
  }
  contains(token: string): boolean {
    return this._set.has(token);
  }
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this._set.has(token)) {
        this._set.delete(token);
        return false;
      }
      this._set.add(token);
      return true;
    }
    if (force) {
      this._set.add(token);
      return true;
    }
    this._set.delete(token);
    return false;
  }
}

class MockHudElement {
  tagName: string;
  id = '';
  title = '';
  href = '';
  type = '';
  value = '';
  disabled = false;
  isConnected = true;
  tabIndex = 0;
  dataset: Record<string, string> = {};
  children: MockHudElement[] = [];
  parentElement: MockHudElement | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e: unknown) => void>>();
  classList = new MockClassList();
  style: Record<string, string> & { setProperty: (k: string, v: string) => void };
  private _text = '';
  private _innerHTML = '';

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    const styleObj: Record<string, string> = {};
    this.style = Object.assign(styleObj, {
      setProperty: (k: string, v: string) => {
        styleObj[k] = v;
      },
    });
  }

  get className(): string {
    return this.classList.toString();
  }
  set className(val: string) {
    this.classList.setFromString(val);
  }

  get textContent(): string {
    if (this._text) return this._text;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(val: string) {
    this._text = String(val ?? '');
    if (this.children.length > 0 && val === '') {
      this.children = [];
    }
  }

  get innerHTML(): string {
    return this._innerHTML;
  }
  set innerHTML(val: string) {
    this._innerHTML = String(val ?? '');
    if (this._innerHTML === '') {
      this.children = [];
    }
  }

  append(...nodes: MockHudElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  appendChild(node: MockHudElement): MockHudElement {
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  remove(): void {
    if (this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
  }

  setAttribute(k: string, v: string): void {
    this.attributes.set(k, String(v));
    if (k === 'id') this.id = String(v);
  }

  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  addEventListener(type: string, cb: (e: unknown) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }

  removeEventListener(type: string, cb: (e: unknown) => void): void {
    const arr = this.listeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(cb);
    if (idx >= 0) arr.splice(idx, 1);
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }

  closest(selector: string): MockHudElement | null {
    if (selector.startsWith('.')) {
      const cls = selector.slice(1);
      let cur: MockHudElement | null = this;
      while (cur) {
        if (cur.classList.contains(cls)) return cur;
        cur = cur.parentElement;
      }
    }
    return null;
  }

  focus(): void {}

  findAll(pred: (el: MockHudElement) => boolean): MockHudElement[] {
    const out: MockHudElement[] = [];
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      out.push(...c.findAll(pred));
    }
    return out;
  }

  findById(id: string): MockHudElement | null {
    for (const c of this.children) {
      if (c.id === id) return c;
      const nested = c.findById(id);
      if (nested) return nested;
    }
    return null;
  }

  findByClass(cls: string): MockHudElement | null {
    for (const c of this.children) {
      if (c.classList.contains(cls)) return c;
      const nested = c.findByClass(cls);
      if (nested) return nested;
    }
    return null;
  }

  querySelectorAll(): MockHudElement[] {
    return [];
  }
}

function installMockHudDom(): { root: MockHudElement } {
  installMockWindow('https://jonathanperis.dev/super-mango-whimsy/');
  const body = new MockHudElement('body');
  const root = new MockHudElement('div');
  root.id = 'hud-root';
  body.appendChild(root);

  const doc = Object.assign(new MockHudElement('document'), {
    body,
    activeElement: null as MockHudElement | null,
    createElement: (tag: string) => new MockHudElement(tag),
    createElementNS: (_ns: string, tag: string) => new MockHudElement(tag),
  });

  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: doc });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, writable: true, value: MockHudElement });
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => 1,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => {},
  });
  return { root };
}

afterEach(() => {
  restoreGlobals();
});

describe('FIPS 180-4 SHA-256 & Creator Key Primitives', () => {
  test('sha256Hex matches NIST/RFC 180-4 test vectors and Node crypto across UTF-8 & multi-block inputs', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );

    const samples = [
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'a'.repeat(500),
      'smw-creator-v1:smwk_TestKey1234567890_abcdefg',
      'Mango 🥭 Sunpetal Meadow — Kishōtenketsu',
    ];
    for (const s of samples) {
      const expected = createHash('sha256').update(s, 'utf8').digest('hex');
      expect(sha256Hex(s)).toBe(expected);
    }
  });

  test('generateCreatorKey, computeCreatorSeal, and isValidCreatorSeal uphold exact format invariants', () => {
    const k1 = generateCreatorKey();
    const k2 = generateCreatorKey();
    expect(k1).not.toBe(k2);
    expect(k1).toMatch(/^smwk_[A-Za-z0-9_-]{27}$/);
    expect(k2).toMatch(/^smwk_[A-Za-z0-9_-]{27}$/);

    const seal1 = computeCreatorSeal(k1);
    expect(seal1).toBe(sha256Hex(`smw-creator-v1:${k1}`).slice(0, 32));
    expect(seal1).toMatch(/^[0-9a-f]{32}$/);
    expect(isValidCreatorSeal(seal1)).toBe(true);
    expect(isValidCreatorSeal(seal1.toUpperCase())).toBe(true);
    expect(isValidCreatorSeal('')).toBe(false);
    expect(isValidCreatorSeal(undefined)).toBe(false);
    expect(isValidCreatorSeal('not-a-seal')).toBe(false);
    expect(isValidCreatorSeal('0123456789abcdef0123456789abcde')).toBe(false); // 31 chars
    expect(isValidCreatorSeal('0123456789abcdef0123456789abcdef0')).toBe(false); // 33 chars
    expect(isValidCreatorSeal('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false);
  });
});

describe('Creator Vault Persistence & Ownership Verification', () => {
  test('works safely headless without window/localStorage', () => {
    restoreGlobals();
    delete (globalThis as Record<string, unknown>).window;

    const key = generateCreatorKey();
    const seal = registerCreatorKey(key);
    expect(isValidCreatorSeal(seal)).toBe(true);
    expect(getCreatorKeyForSeal(seal)).toBeNull();
    expect(getCreatorDisplayName()).toBe('');
    setCreatorDisplayName('Headless Mango');
    expect(getCreatorDisplayName()).toBe('');

    expect(verifyCreatorOwnership(undefined)).toEqual({ sealed: false, isCreator: true });
    expect(verifyCreatorOwnership(seal)).toEqual({ sealed: true, isCreator: false });
    expect(verifyCreatorOwnership(seal, key)).toEqual({
      sealed: true,
      isCreator: true,
      unlockedVia: 'key',
      editKey: key,
    });
    expect(() => stripEditKeyFromWindowUrl()).not.toThrow();
  });

  test('persists keys & authorName in smw_creator_vault_v1 and rejects tampered vault entries', () => {
    const { backing } = installMockWindow();

    expect(() => registerCreatorKey('')).toThrow();
    expect(() => registerCreatorKey('   ')).toThrow();

    const key = generateCreatorKey();
    const seal = registerCreatorKey(key);
    expect(backing.has(CREATOR_VAULT_STORAGE_KEY)).toBe(true);
    expect(getCreatorKeyForSeal(seal)).toBe(key);

    const parsedVault = JSON.parse(backing.get(CREATOR_VAULT_STORAGE_KEY)!) as {
      version: number;
      authorName?: string;
      keysBySeal: Record<string, string>;
    };
    expect(parsedVault.version).toBe(1);
    expect(parsedVault.keysBySeal[seal]).toBe(key);

    setCreatorDisplayName('  Chef Mango  ');
    expect(getCreatorDisplayName()).toBe('Chef Mango');
    expect(getCreatorKeyForSeal(seal.toUpperCase())).toBe(key);

    setCreatorDisplayName('   ');
    expect(getCreatorDisplayName()).toBe('');

    // Corrupt/tampered entry with mismatched key-to-seal must be ignored cleanly
    const fakeSeal = 'deadbeef'.repeat(4);
    backing.set(
      CREATOR_VAULT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        keysBySeal: {
          [seal]: key,
          [fakeSeal]: 'smwk_tampered_key_value_000000',
        },
      }),
    );
    expect(getCreatorKeyForSeal(seal)).toBe(key);
    expect(getCreatorKeyForSeal(fakeSeal)).toBeNull();
  });

  test('verifyCreatorOwnership handles unsealed, key-unlock, vault-unlock, and unauthorized states', () => {
    installMockWindow();

    expect(verifyCreatorOwnership(undefined)).toEqual({ sealed: false, isCreator: true });
    expect(verifyCreatorOwnership('invalid')).toEqual({ sealed: false, isCreator: true });

    const creatorKey = generateCreatorKey();
    const seal = computeCreatorSeal(creatorKey);

    // Non-creator device: no vault key, no candidate key
    expect(verifyCreatorOwnership(seal)).toEqual({ sealed: true, isCreator: false });
    expect(verifyCreatorOwnership(seal, 'smwk_wrong_key')).toEqual({
      sealed: true,
      isCreator: false,
    });

    // Creator Continue Link unlock with candidate key registers into vault
    const unlocked = verifyCreatorOwnership(seal.toUpperCase(), creatorKey);
    expect(unlocked).toEqual({
      sealed: true,
      isCreator: true,
      unlockedVia: 'key',
      editKey: creatorKey,
    });

    // Subsequent loads unlock automatically from local vault
    const fromVault = verifyCreatorOwnership(seal);
    expect(fromVault).toEqual({
      sealed: true,
      isCreator: true,
      unlockedVia: 'vault',
      editKey: creatorKey,
    });
  });

  test('ensureLevelCreatorSeal & ensurePackCreatorSeal prevent re-sealing stages/packs owned by another creator', () => {
    // Creator A seals stage and pack
    installMockWindow('https://jonathanperis.dev/super-mango-whimsy/', new Map());
    setCreatorDisplayName('Creator Alpha');
    const stageA = createBlankLevel({ id: 'alpha_stage', name: 'Alpha Stage' });
    const sealedStage = ensureLevelCreatorSeal(stageA);
    expect(isValidCreatorSeal(sealedStage.seal)).toBe(true);
    expect(sealedStage.level.creatorSeal).toBe(sealedStage.seal);
    expect(sealedStage.level.creatorName).toBe('Creator Alpha');

    // Re-calling on Creator A's device keeps exact same seal and editKey
    const again = ensureLevelCreatorSeal({ ...sealedStage.level, creatorName: undefined });
    expect(again.seal).toBe(sealedStage.seal);
    expect(again.editKey).toBe(sealedStage.editKey);
    expect(again.level.creatorName).toBe('Creator Alpha');

    const packA = normalizeCoursePack({
      id: 'alpha_pack',
      name: 'Alpha Pack',
      stages: [sealedStage.level],
    });
    const sealedPack = ensurePackCreatorSeal(packA);
    expect(isValidCreatorSeal(sealedPack.seal)).toBe(true);
    expect(sealedPack.pack.creatorSeal).toBe(sealedPack.seal);
    expect(sealedPack.pack.author).toBe('Creator Alpha');

    // Creator B (fresh browser storage) CANNOT re-seal Creator A's stage or pack without regenerate
    installMockWindow('https://jonathanperis.dev/super-mango-whimsy/', new Map());
    expect(() => ensureLevelCreatorSeal(sealedStage.level)).toThrow(
      'Cannot re-seal a stage owned by another creator.',
    );
    expect(() => ensurePackCreatorSeal(sealedPack.pack)).toThrow(
      /Cannot re-seal a course pack owned by another creator/i,
    );

    // Explicit regenerate mints a brand new key + seal (remixing/rotating)
    const regenerated = ensureLevelCreatorSeal(sealedStage.level, { regenerate: true });
    expect(regenerated.seal).not.toBe(sealedStage.seal);
    expect(regenerated.editKey).not.toBe(sealedStage.editKey);
    expect(getCreatorKeyForSeal(regenerated.seal)).toBe(regenerated.editKey);
  });
});

describe('URL Extraction, Stripping, Play-Only Links & Creator Continue URLs', () => {
  test('extractEditKeyFromUrl and stripEditKeyFromWindowUrl handle all URL/hash/query shapes without stripping ?level= or ?pack=', () => {
    const sampleKey = 'smwk_AaBbCcDdEeFfGgHhIiJjKkLl012';

    expect(
      extractEditKeyFromUrl(
        `https://jonathanperis.dev/super-mango-whimsy/editor/?level=smw1z.abc#editKey=${encodeURIComponent(sampleKey)}`,
      ),
    ).toBe(sampleKey);
    expect(
      extractEditKeyFromUrl(
        `https://jonathanperis.dev/editor/#?level=smw1.abc&editKey=${sampleKey}`,
      ),
    ).toBe(sampleKey);
    expect(
      extractEditKeyFromUrl(`#level=smw1.abc&editKey=${sampleKey}`),
    ).toBe(sampleKey);
    expect(
      extractEditKeyFromUrl(`#editKey=${sampleKey}`),
    ).toBe(sampleKey);
    expect(
      extractEditKeyFromUrl(`?pack=smwp1.abc&editKey=${sampleKey}`),
    ).toBe(sampleKey);
    expect(extractEditKeyFromUrl('https://jonathanperis.dev/?level=smw1.abc')).toBeNull();
    expect(extractEditKeyFromUrl('#editKey=')).toBeNull();
    expect(extractEditKeyFromUrl('')).toBeNull();

    // stripEditKeyFromWindowUrl strips ONLY editKey from hash, keeping ?level=
    const winLevel = installMockWindow(
      `https://jonathanperis.dev/super-mango-whimsy/editor/?level=smw1z.PAYLOAD_123#editKey=${sampleKey}`,
    );
    stripEditKeyFromWindowUrl();
    expect(winLevel.replaceCalls.length).toBe(1);
    expect(winLevel.location.search).toBe('?level=smw1z.PAYLOAD_123');
    expect(winLevel.location.hash).toBe('');
    expect(winLevel.location.href).not.toContain('editKey');
    expect(winLevel.location.href).not.toContain('smwk_');

    // stripEditKeyFromWindowUrl strips ONLY editKey from ?pack=...&editKey=...&#...&editKey=...
    const winPack = installMockWindow(
      `https://jonathanperis.dev/super-mango-whimsy/editor/?pack=smwp1z.PACK_XYZ&editKey=${sampleKey}#stage=2&editKey=${sampleKey}`,
    );
    stripEditKeyFromWindowUrl();
    expect(winPack.location.search).toBe('?pack=smwp1z.PACK_XYZ');
    expect(winPack.location.hash).toBe('#stage=2');
  });

  test('Play URL NEVER contains smwk_ or editKey; Creator Continue URL round-trips + unlocks; Editor URL leaks zero secret on non-creator device', async () => {
    const creatorVault = new Map<string, string>();
    installMockWindow('https://jonathanperis.dev/super-mango-whimsy/editor/', creatorVault);
    setCreatorDisplayName('Sunpetal Architect');

    const baseLevel = createBlankLevel({
      id: 'sky_castle',
      name: 'Sky Castle',
      coins: [{ x: 180, y: 180 }],
    });
    const { level: sealedLevel, seal, editKey } = ensureLevelCreatorSeal(baseLevel);

    // 1. Public Play URL NEVER embeds editKey or smwk_
    const playUrl = await buildPlayShareUrl(sealedLevel);
    expect(playUrl).toContain('?level=');
    expect(playUrl).not.toContain('editKey');
    expect(playUrl).not.toContain('smwk_');
    expect(playUrl).not.toContain(editKey);

    const decodedPlay = await decodeLevelShareCode(playUrl);
    expect(decodedPlay).toEqual(sealedLevel);
    expect(decodedPlay.creatorSeal).toBe(seal);
    expect(decodedPlay.creatorName).toBe('Sunpetal Architect');

    // 2. Creator Continue URL embeds #editKey=... and decodes losslessly
    const continueUrl = await buildCreatorContinueUrl(sealedLevel, editKey);
    expect(continueUrl).toContain('/editor/?level=');
    expect(continueUrl).toContain(`#editKey=${encodeURIComponent(editKey)}`);
    expect(await decodeLevelShareCode(continueUrl)).toEqual(sealedLevel);
    expect(extractEditKeyFromUrl(continueUrl)).toBe(editKey);

    // 3. Creator device buildEditorShareUrl includes #editKey=... automatically
    const creatorEditorUrl = await buildEditorShareUrl(sealedLevel);
    expect(creatorEditorUrl).toContain(`#editKey=${encodeURIComponent(editKey)}`);

    // 4. Non-creator device (fresh vault): Play URL & Editor URL contain ZERO secrets, Continue URL unlocks!
    const playerVault = new Map<string, string>();
    installMockWindow('https://jonathanperis.dev/super-mango-whimsy/', playerVault);
    expect(verifyCreatorOwnership(decodedPlay.creatorSeal)).toEqual({
      sealed: true,
      isCreator: false,
    });
    const nonCreatorEditorUrl = await buildEditorShareUrl(decodedPlay);
    expect(nonCreatorEditorUrl).toContain('/editor/?level=');
    expect(nonCreatorEditorUrl).not.toContain('editKey');
    expect(nonCreatorEditorUrl).not.toContain('smwk_');

    // Opening Creator Continue URL on the second device unlocks ownership via key
    const extracted = extractEditKeyFromUrl(continueUrl);
    const unlockedOnSecondDevice = verifyCreatorOwnership(decodedPlay.creatorSeal, extracted);
    expect(unlockedOnSecondDevice).toEqual({
      sealed: true,
      isCreator: true,
      unlockedVia: 'key',
      editKey,
    });
    expect(getCreatorKeyForSeal(seal)).toBe(editKey);
  });

  test('CoursePack creatorSeal round-trips losslessly across smwp1., smwp1z., JSON, Play URL, and Continue URL', async () => {
    const creatorVault = new Map<string, string>();
    installMockWindow('https://jonathanperis.dev/super-mango-whimsy/editor/', creatorVault);
    setCreatorDisplayName('Pack Weaver');

    const rawPack = normalizeCoursePack({
      id: 'sealed_pack_1',
      name: 'Sealed Trial Pack',
      description: 'Two sealed stages.',
      stages: [
        createBlankLevel({ id: 'p_stage_1', name: 'One', phaseCode: 'P-1' }),
        createBlankLevel({ id: 'p_stage_2', name: 'Two', phaseCode: 'P-2' }),
      ],
    });
    const { pack: sealedPack, seal, editKey } = ensurePackCreatorSeal(rawPack);
    expect(sealedPack.creatorSeal).toBe(seal);
    expect(sealedPack.author).toBe('Pack Weaver');

    const syncCode = encodePackShareCodeSync(sealedPack);
    expect(syncCode.startsWith('smwp1.')).toBe(true);
    const zCode = await encodePackShareCode(sealedPack);
    expect(zCode.startsWith('smwp1z.')).toBe(true);
    expect(await decodePackShareCode(zCode)).toEqual(sealedPack);

    const packPlayUrl = await buildPackPlayUrl(sealedPack);
    expect(packPlayUrl).toContain('?pack=');
    expect(packPlayUrl).not.toContain('editKey');
    expect(packPlayUrl).not.toContain('smwk_');
    expect(await decodePackShareCode(packPlayUrl)).toEqual(sealedPack);

    const packContinueUrl = await buildPackCreatorContinueUrl(sealedPack, editKey);
    expect(packContinueUrl).toContain('/editor/?pack=');
    expect(packContinueUrl).toContain(`#editKey=${encodeURIComponent(editKey)}`);
    expect(await decodePackShareCode(packContinueUrl)).toEqual(sealedPack);
    expect(extractEditKeyFromUrl(packContinueUrl)).toBe(editKey);

    const creatorPackEditorUrl = await buildPackEditorUrl(sealedPack);
    expect(creatorPackEditorUrl).toContain(`#editKey=${encodeURIComponent(editKey)}`);

    // Switch to another user's vault: buildPackEditorUrl MUST NOT leak editKey
    installMockWindow('https://jonathanperis.dev/super-mango-whimsy/', new Map());
    const otherEditorUrl = await buildPackEditorUrl(sealedPack);
    expect(otherEditorUrl).toContain('/editor/?pack=');
    expect(otherEditorUrl).not.toContain('editKey');
    expect(otherEditorUrl).not.toContain('smwk_');

    // Verify zero src/editor imports in creatorAuth.ts as well
    const authSrc = fs.readFileSync(path.join(ROOT, 'src', 'level', 'creatorAuth.ts'), 'utf8');
    expect(authSrc).not.toMatch(/from\s+['"][^'"]*editor/i);
  });
});

describe('Backwards Compatibility, Library Sealing & TypeScript Export', () => {
  test('WORLD_1_PHASES and ALL_ASSETS_PRELOAD_LEVEL remain unsealed with zero undefined seal keys', async () => {
    expect('creatorSeal' in ALL_ASSETS_PRELOAD_LEVEL).toBe(false);
    expect('creatorName' in ALL_ASSETS_PRELOAD_LEVEL).toBe(false);
    const normalizedPreload = normalizeLevelData(ALL_ASSETS_PRELOAD_LEVEL);
    expect('creatorSeal' in normalizedPreload).toBe(false);
    expect('creatorName' in normalizedPreload).toBe(false);
    expect(normalizedPreload).toEqual(ALL_ASSETS_PRELOAD_LEVEL);

    for (const phase of WORLD_1_PHASES) {
      expect(phase.creatorSeal).toBeUndefined();
      expect('creatorSeal' in phase).toBe(false);
      expect('creatorName' in phase).toBe(false);

      const compactObj = JSON.parse(encodeLevelCompactPayload(phase)) as Record<string, unknown>;
      expect('creatorSeal' in compactObj).toBe(false);
      expect('creatorName' in compactObj).toBe(false);

      const roundTripped = await decodeLevelShareCode(await encodeLevelShareCode(phase));
      expect('creatorSeal' in roundTripped).toBe(false);
      expect('creatorName' in roundTripped).toBe(false);
      expect(roundTripped).toEqual(phase);
    }
  });

  test('saveStageToLibrary & savePackToLibrary preserve unsealed defaults and support { sealCreator: true }', () => {
    installMockWindow('https://jonathanperis.dev/super-mango-whimsy/editor/', new Map());
    setCreatorDisplayName('Studio Builder');

    const raw = createBlankLevel({ id: 'lib_stage', name: 'Library Stage' });
    const unsealedEntry = saveStageToLibrary(raw);
    expect(unsealedEntry.level).toEqual(raw);
    expect('creatorSeal' in unsealedEntry.level).toBe(false);

    const sealedEntry = saveStageToLibrary(raw, { sealCreator: true });
    expect(isValidCreatorSeal(sealedEntry.level.creatorSeal)).toBe(true);
    expect(sealedEntry.level.creatorName).toBe('Studio Builder');
    expect(getCreatorKeyForSeal(sealedEntry.level.creatorSeal)).toBeTruthy();
    expect(loadStageFromLibrary(sealedEntry.id)?.level.creatorSeal).toBe(
      sealedEntry.level.creatorSeal,
    );

    // Updating the same sealed stage slot preserves its creatorSeal
    const updated = saveStageToLibrary(
      { ...raw, name: 'Library Stage v2' },
      { id: sealedEntry.id, sealCreator: true },
    );
    expect(updated.level.creatorSeal).toBe(sealedEntry.level.creatorSeal);

    // TypeScript & JSON exports preserve creatorSeal + creatorName losslessly
    const tsSource = exportLevelAsTypeScript(updated.level);
    expect(tsSource).toContain(`creatorSeal: '${updated.level.creatorSeal}'`);
    expect(tsSource).toContain("creatorName: 'Studio Builder'");
    const transpiler = new Bun.Transpiler({ loader: 'ts' });
    const jsCode = transpiler.transformSync(tsSource);
    const runnable = jsCode
      .replace(/export\s+const\s+/g, 'const ')
      .replace(/export\s+default\s+([A-Za-z0-9_$]+);?/g, 'return $1;');
    const evaluated = new Function(runnable)() as unknown;
    expect(evaluated).toEqual(updated.level);
    expect(importLevelFromJson(exportLevelAsJson(updated.level))).toEqual(updated.level);

    // Pack library sealing
    const unsealedPack = savePackToLibrary({
      id: 'lib_pack_plain',
      name: 'Plain Pack',
      stages: [raw],
    });
    expect('creatorSeal' in unsealedPack).toBe(false);

    const sealedPack = savePackToLibrary(
      {
        id: 'lib_pack_sealed',
        name: 'Sealed Pack',
        stages: [raw],
      },
      { sealCreator: true },
    );
    expect(isValidCreatorSeal(sealedPack.creatorSeal)).toBe(true);
    expect(loadPackFromLibrary('lib_pack_sealed')?.creatorSeal).toBe(sealedPack.creatorSeal);
    expect(getCreatorKeyForSeal(sealedPack.creatorSeal)).toBeTruthy();
  });
});

describe('HUD Play-Only Attribution & Studio Access Gating', () => {
  test('non-creator custom stage hides Edit in Studio on Victory modal and switches Pause button to Create Your Own -> ./editor/', () => {
    const { root } = installMockHudDom();
    const hud = new HudUI(root, { suppressWelcome: true });

    hud.setCustomStageMode(true, './editor/?level=smw1.SHOULD_BE_IGNORED', {
      canEditInStudio: false,
      isSealed: true,
      creatorName: 'Mango Maker',
    });

    const pauseStudioLink = root.findById('btn-open-studio');
    const phasesStudioLink = root.findById('btn-open-studio-phases');
    const pauseCaption = root.findByClass('drawer-studio-caption');
    const studioBadge = root.findByClass('drawer-studio-badge');

    expect(pauseStudioLink).toBeTruthy();
    expect(pauseStudioLink?.href).toBe('./editor/');
    expect(pauseStudioLink?.textContent).toBe('Create Your Own');
    expect(phasesStudioLink?.href).toBe('./editor/');
    expect(phasesStudioLink?.textContent).toBe('Create Your Own');
    expect(pauseCaption?.textContent).toBe('Shared by Mango Maker · Play Only');
    expect(studioBadge?.textContent).toBe('PLAY ONLY');
    expect(studioBadge?.classList.contains('hidden')).toBe(false);

    // Victory modal MUST NOT show "Edit in Studio"
    hud.showStageClear({
      score: 1200,
      coinsCollected: 10,
      totalCoins: 10,
      timeSec: 18.4,
      isCustomStage: true,
      canEditInStudio: false,
    });
    const modalActions = root.findByClass('win-modal-actions');
    const modalLinks = modalActions?.findAll((el) => el.tagName === 'A') ?? [];
    expect(modalLinks.length).toBe(0);
    expect(modalActions?.textContent).not.toContain('Edit in Studio');

    // Empty creatorName falls back cleanly to Creator-Protected · Play Only
    hud.setCustomStageMode(true, './editor/?level=smw1.TEST', {
      canEditInStudio: false,
      isSealed: true,
    });
    expect(pauseCaption?.textContent).toBe('Creator-Protected · Play Only');

    // Custom Pack Play-Only mode
    hud.setCustomPackMode({
      name: 'Cloud Tour',
      author: 'Pack Creator',
      stageCount: 3,
      stageIndex: 1,
      canEditInStudio: false,
      isSealed: true,
      creatorName: 'Pack Creator',
    });
    expect(pauseStudioLink?.href).toBe('./editor/');
    expect(pauseStudioLink?.textContent).toBe('Create Your Own');
    expect(pauseCaption?.textContent).toBe('Shared by Pack Creator · Play Only');
    expect(studioBadge?.textContent).toBe('PACK · PLAY ONLY');

    hud.showStageClear({
      score: 2500,
      coinsCollected: 15,
      totalCoins: 15,
      timeSec: 25.0,
      isCustomStage: true,
      isCustomPack: true,
      isWorldComplete: true,
      canEditInStudio: false,
    });
    const packModalLinks = modalActions?.findAll((el) => el.tagName === 'A') ?? [];
    expect(packModalLinks.length).toBe(0);

    // Creator mode restores "Open Level Studio", ?level= href, and "Edit in Studio"
    hud.setCustomPackMode(null);
    hud.setCustomStageMode(true, './editor/?level=smw1.CREATOR_CODE#editKey=smwk_key', {
      canEditInStudio: true,
      isSealed: true,
      creatorName: 'Mango Maker',
    });
    expect(pauseStudioLink?.href).toBe('./editor/?level=smw1.CREATOR_CODE#editKey=smwk_key');
    expect(pauseStudioLink?.textContent).toBe('Open Level Studio');
    expect(studioBadge?.textContent).toBe('CUSTOM');

    hud.showStageClear({
      score: 1200,
      coinsCollected: 10,
      totalCoins: 10,
      timeSec: 18.4,
      isCustomStage: true,
      canEditInStudio: true,
    });
    const creatorModalLinks = modalActions?.findAll((el) => el.tagName === 'A') ?? [];
    expect(creatorModalLinks.length).toBe(1);
    expect(creatorModalLinks[0].textContent).toBe('Edit in Studio');
    expect(creatorModalLinks[0].href).toBe('./editor/?level=smw1.CREATOR_CODE#editKey=smwk_key');

    hud.dispose();
  });
});
