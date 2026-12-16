import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import { cloneWorld1Phase } from '../src/editor/catalog';
import { StudioChrome, type ShareLinksBundle, type StudioHostActions } from '../src/editor/chrome';
import { PropertyInspector } from '../src/editor/inspector';
import { EditorStore } from '../src/editor/state';
import {
  buildCreatorContinueUrl,
  buildPlayShareUrl,
  createBlankLevel,
  decodeLevelShareCode,
  encodeLevelShareCode,
  loadStageFromLibrary,
  saveStageToLibrary,
} from '../src/level/codec';
import {
  computeCreatorSeal,
  ensureLevelCreatorSeal,
  extractEditKeyFromUrl,
  getCreatorDisplayName,
  getCreatorKeyForSeal,
  isValidCreatorSeal,
  setCreatorDisplayName,
  stripEditKeyFromWindowUrl,
  verifyCreatorOwnership,
} from '../src/level/creatorAuth';

const ROOT = path.resolve(import.meta.dir, '..');

const ORIG_GLOBALS = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  HTMLElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement'),
  HTMLInputElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLInputElement'),
  HTMLTextAreaElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLTextAreaElement'),
  HTMLSelectElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLSelectElement'),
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

function parseSimpleHtmlTree(html: string, createEl: (tag: string) => MockDomElement): MockDomElement[] {
  const rootNodes: MockDomElement[] = [];
  const stack: MockDomElement[] = [];
  const tokenRe = /<\/?([a-zA-Z0-9_-]+)([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(html)) !== null) {
    if (m[3] !== undefined) {
      const txt = m[3].trim();
      if (txt && stack.length > 0) {
        const cur = stack[stack.length - 1];
        cur.textContent = cur.textContent ? `${cur.textContent} ${txt}` : txt;
      }
      continue;
    }
    const rawMatch = m[0];
    const tag = m[1].toLowerCase();
    const attrStr = m[2] || '';
    if (rawMatch.startsWith('</')) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tagName.toLowerCase() === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (tag === 'svg') {
      const el = createEl(tag);
      const endSvg = html.indexOf('</svg>', tokenRe.lastIndex);
      if (endSvg >= 0) {
        el.innerHTML = html.slice(tokenRe.lastIndex, endSvg);
        tokenRe.lastIndex = endSvg + 6;
      }
      if (stack.length > 0) stack[stack.length - 1].appendChild(el);
      else rootNodes.push(el);
      continue;
    }
    const el = createEl(tag);
    const attrRe = /([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      const k = am[1];
      const v = am[2] ?? '';
      if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'disabled') el.disabled = true;
      else if (k === 'readonly') el.readOnly = true;
      else el.setAttribute(k, v);
    }
    if (stack.length > 0) stack[stack.length - 1].appendChild(el);
    else rootNodes.push(el);

    const selfClosing = attrStr.trim().endsWith('/') || tag === 'input' || tag === 'img' || tag === 'br';
    if (!selfClosing) {
      stack.push(el);
    }
  }
  return rootNodes;
}

class MockDomElement {
  tagName: string;
  id = '';
  title = '';
  value = '';
  type = '';
  placeholder = '';
  href = '';
  disabled = false;
  readOnly = false;
  hidden = false;
  maxLength = 0;
  rows = 0;
  isConnected = true;
  tabIndex = 0;
  style: Record<string, string> & { setProperty: (k: string, v: string) => void };
  dataset: Record<string, string> = {};
  children: MockDomElement[] = [];
  parentElement: MockDomElement | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e: unknown) => void>>();
  classList = new MockClassList();
  clientWidth = 900;
  clientHeight = 600;
  scrollTop = 0;
  private _text = '';
  private _innerHTML = '';
  private _ownerCreate: ((tag: string) => MockDomElement) | null = null;

  constructor(tagName: string, ownerCreate?: (tag: string) => MockDomElement) {
    this.tagName = tagName.toUpperCase();
    this._ownerCreate = ownerCreate ?? null;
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
    return this.children.map((c) => c.textContent).join(' ');
  }
  set textContent(val: string) {
    this._text = String(val ?? '');
    if (val === '' && this.children.length > 0) {
      this.children = [];
    }
  }

  get innerHTML(): string {
    return this._innerHTML;
  }
  set innerHTML(val: string) {
    this._innerHTML = String(val ?? '');
    this.children = [];
    this._text = '';
    if (this._innerHTML && this.tagName !== 'SVG') {
      const createFn = this._ownerCreate ?? ((t: string) => new MockDomElement(t));
      for (const n of parseSimpleHtmlTree(this._innerHTML, createFn)) {
        this.appendChild(n);
      }
    }
  }

  append(...nodes: MockDomElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  appendChild(node: MockDomElement): MockDomElement {
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  removeChild(node: MockDomElement): MockDomElement {
    const idx = this.children.indexOf(node);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      node.parentElement = null;
    }
    return node;
  }

  remove(): void {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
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

  dispatchEvent(evt: Record<string, unknown>): boolean {
    const type = String(evt.type || '');
    const eventObj = {
      preventDefault: () => {},
      stopPropagation: () => {},
      ...evt,
    };
    for (const cb of [...(this.listeners.get(type) ?? [])]) {
      cb(eventObj);
    }
    return true;
  }

  focus(): void {}
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
  getContext(): null {
    return null;
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }

  querySelector(selector: string): MockDomElement | null {
    const testIdMatch = /^\[data-testid="([^"]+)"\]$/.exec(selector);
    if (testIdMatch) {
      return this.findBy((el) => el.getAttribute('data-testid') === testIdMatch[1]);
    }
    const clsMatch = /^\.([a-zA-Z0-9_-]+)$/.exec(selector);
    if (clsMatch) {
      return this.findBy((el) => el.classList.contains(clsMatch[1]));
    }
    const idMatch = /^#(.+)$/.exec(selector);
    if (idMatch) {
      return this.findBy((el) => el.id === idMatch[1]);
    }
    const attrMatch = /^\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/.exec(selector);
    if (attrMatch) {
      return this.findBy((el) => el.getAttribute(attrMatch[1]) === attrMatch[2]);
    }
    return null;
  }

  findAll(pred: (el: MockDomElement) => boolean): MockDomElement[] {
    const out: MockDomElement[] = [];
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      out.push(...c.findAll(pred));
    }
    return out;
  }

  findBy(pred: (el: MockDomElement) => boolean): MockDomElement | null {
    for (const c of this.children) {
      if (pred(c)) return c;
      const deep = c.findBy(pred);
      if (deep) return deep;
    }
    return null;
  }

  click(): void {
    this.dispatchEvent({ type: 'click', target: this });
  }
}

function installMockStudioEnv(
  href = 'https://jonathanperis.dev/super-mango-whimsy/editor/',
  backing = new Map<string, string>(),
) {
  const parsed = new URL(href);
  const location = {
    pathname: parsed.pathname,
    search: parsed.search,
    hash: parsed.hash,
    href: parsed.toString(),
  };

  let createEl!: (tag: string) => MockDomElement;
  const MockInputElement = class extends MockDomElement {};
  const MockTextAreaElement = class extends MockDomElement {};
  const MockSelectElement = class extends MockDomElement {};

  createEl = (tag: string) => {
    const lower = tag.toLowerCase();
    if (lower === 'input') return new MockInputElement(tag, createEl);
    if (lower === 'textarea') return new MockTextAreaElement(tag, createEl);
    if (lower === 'select') return new MockSelectElement(tag, createEl);
    return new MockDomElement(tag, createEl);
  };

  const head = createEl('head');
  const body = createEl('body');
  const root = createEl('div');
  root.id = 'editor-root';
  body.appendChild(root);

  const win = Object.assign(createEl('window'), {
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    location,
    history: {
      state: null,
      replaceState: (_s: unknown, _t: string, nextUrl: string) => {
        const u = new URL(nextUrl, location.href);
        location.pathname = u.pathname;
        location.search = u.search;
        location.hash = u.hash;
        location.href = u.toString();
      },
    },
    localStorage: createMemoryStorage(backing),
  });

  const doc = Object.assign(createEl('document'), {
    head,
    body,
    activeElement: null as MockDomElement | null,
    createElement: createEl,
    getElementById: (id: string) =>
      id === 'editor-root' ? root : head.findBy((e) => e.id === id) || body.findBy((e) => e.id === id),
  });

  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: doc });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, writable: true, value: MockDomElement });
  Object.defineProperty(globalThis, 'HTMLInputElement', { configurable: true, writable: true, value: MockInputElement });
  Object.defineProperty(globalThis, 'HTMLTextAreaElement', {
    configurable: true,
    writable: true,
    value: MockTextAreaElement,
  });
  Object.defineProperty(globalThis, 'HTMLSelectElement', { configurable: true, writable: true, value: MockSelectElement });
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

  return { win, doc, root, backing, location };
}

afterEach(() => {
  restoreGlobals();
});

describe('EditorStore Creator-Only Lock & History Preservation', () => {
  test('blocks ALL data, selection, physics, course, and history mutation methods while isCreatorLocked === true', () => {
    const store = new EditorStore(cloneWorld1Phase('1-1'));
    store.setSnapToGrid(false);

    // Create 1 undo step and 1 redo step BEFORE locking so we can verify history stays intact
    const initialCoinCount = store.level.coins.length;
    const coinRef = store.addEntity('coin', 320, 160, undefined, { snapOverride: false })!;
    expect(coinRef).not.toBeNull();
    expect(store.undoStack.length).toBe(1);

    const coin2Ref = store.addEntity('coin', 360, 160, undefined, { snapOverride: false })!;
    expect(coin2Ref).not.toBeNull();
    expect(store.undoStack.length).toBe(2);
    expect(store.undo()).toBe(true);
    expect(store.undoStack.length).toBe(1);
    expect(store.redoStack.length).toBe(1);

    // Add a bridge, unused rail, and undo one step so both undoStack and redoStack are non-empty before locking
    store.addEntity('bridge', 500, 172, { brick_count: 5 }, { snapOverride: false });
    store.addEntity('rail', 700, 140, { layout: 'HORIZ', w: 4, h: 1 }, { snapOverride: false });
    expect(store.undo()).toBe(true);
    expect(store.undoStack.length).toBeGreaterThanOrEqual(1);
    expect(store.redoStack.length).toBe(1);
    store.setSelection([{ kind: 'coin', index: 0 }]);

    const lockedSnapshot = JSON.stringify(store.level);
    const undoBeforeLock = store.undoStack.length;
    const redoBeforeLock = store.redoStack.length;

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications++;
    });

    // Lock Studio
    store.setCreatorLocked(true);
    expect(store.isCreatorLocked).toBe(true);
    expect(store.isEditingBlocked()).toBe(true);
    expect(store.selection).toEqual([]);
    expect(store.canUndo).toBe(false);
    expect(store.canRedo).toBe(false);
    expect(notifications).toBe(1);

    // Re-setting same lock value is a clean no-op without redundant notify
    store.setCreatorLocked(true);
    expect(notifications).toBe(1);

    // 1. Entity & geometry mutations
    expect(store.addEntity('coin', 180, 180)).toBeNull();
    expect(store.addEntitiesBatch([{ kind: 'coin', data: { x: 200, y: 180 } }])).toEqual([]);
    expect(store.updateEntity({ kind: 'coin', index: 0 }, { x: 999, y: 99 })).toBeNull();
    expect(store.resizeEntity({ kind: 'bridge', index: 0 }, { brick_count: 10 })).toBeNull();
    store.moveSelection(50, -20, false);
    store.nudgeSelection(16, 0);
    expect(store.deleteSelection()).toBe(0);
    expect(store.duplicateSelection(24)).toEqual([]);
    expect(store.copySelection()).toBe(0);
    expect(store.pasteAt(400, 160)).toEqual([]);
    store.alignSelection('top');
    store.distributeSelectionHoriz();
    store.mirrorSelectionHoriz();

    // 2. Stamps, Composer & Recipes
    expect(store.stampCoinArc(300, 200, 500, 200, 5, 48)).toEqual([]);
    expect(store.stampPrefab('twin_pier_bridge', 900)).toEqual([]);
    const segRes = store.appendComposerSegment('timber_saw_mill');
    expect(segRes.addedCount).toBe(0);
    const recRes = store.generateCourseFromRecipe('classic_6');
    expect(recRes.id).toBe(store.level.id);

    // 3. Course metadata, lighting, physics & layer locks
    store.updateLevelMeta({
      name: 'Hacked Title',
      creatorName: 'Impostor',
      screen_count: 12,
      player_start_x: 500,
      player_start_y: 100,
      par_time: 999,
    });
    store.setLightingPreset('twilight_dusk');
    store.setPhysicsOverride('walk_max_speed', 420);
    expect(store.applyPhysicsPreset('Tight Kaizo')).toBe(false);
    store.resetAllPhysics();
    store.applyEstimatedParTime();
    store.setLayerLocked('terrain', true);
    expect(store.layerLocked.terrain).toBe(false);

    // 4. Selection & transaction / history methods
    expect(store.selectAllInLayer('collectibles')).toEqual([]);
    store.setSelection([{ kind: 'coin', index: 0 }]);
    store.toggleSelection({ kind: 'coin', index: 0 });
    store.clearSelection();
    expect(store.selection).toEqual([]);

    store.beginTransaction();
    expect(store.inTransaction).toBe(false);
    store.commitTransaction('blocked');
    store.cancelTransaction();
    expect(store.undo()).toBe(false);
    expect(store.redo()).toBe(false);

    // 5. Smart assists & auto-resolve
    expect(store.applyAutoResolve()).toBe(0);
    expect(store.generateCoinArcForSelection()).toBe(0);
    expect(store.pruneUnusedRails()).toBe(0);
    expect(store.snapFishAndFlamesToGaps()).toBe(0);
    expect(store.autoBraceBridgesWithPiers()).toBe(0);
    expect(store.snapEntityToGround({ kind: 'coin', index: 0 })).toBe(false);
    expect(store.snapEntityToNearestGap({ kind: 'fish', index: 0 })).toBe(false);
    expect(store.addTwinPiersForBridge({ kind: 'bridge', index: 0 })).toBe(0);
    expect(store.centerPatrolRange({ kind: 'spider', index: 0 })).toBe(false);

    // Assert zero mutations occurred anywhere
    expect(JSON.stringify(store.level)).toBe(lockedSnapshot);
    expect(store.undoStack.length).toBe(undoBeforeLock);
    expect(store.redoStack.length).toBe(redoBeforeLock);
    expect(store.level.coins.length).toBe(initialCoinCount + 1);

    // 6. Unlocking restores editing and preserves prior undo/redo history cleanly
    store.setCreatorLocked(false);
    expect(store.isCreatorLocked).toBe(false);
    expect(store.isEditingBlocked()).toBe(false);
    expect(store.canUndo).toBe(true);
    expect(store.canRedo).toBe(true);
    expect(notifications).toBe(2);

    const newCoin = store.addEntity('coin', 480, 150, undefined, { snapOverride: false });
    expect(newCoin).not.toBeNull();
    expect(store.level.coins.length).toBe(initialCoinCount + 2);
    expect(store.undo()).toBe(true);
    expect(store.level.coins.length).toBe(initialCoinCount + 1);

    // 7. setLevel() works regardless of lock state and only setCreatorLocked() alters lock flag
    store.setCreatorLocked(true);
    const freshBlank = createBlankLevel({ id: 'fresh_blank', name: 'Fresh Blank' });
    store.setLevel(freshBlank, { resetHistory: true, markDirty: false });
    expect(store.level.id).toBe('fresh_blank');
    expect(store.isCreatorLocked).toBe(true);
    store.setCreatorLocked(false);
    expect(store.isCreatorLocked).toBe(false);

    unsub();
  });
});

describe('PropertyInspector Creator Name & Read-Only Lock State', () => {
  test('Creator Name input syncs level.creatorName and smw_creator_vault_v1, and locked state disables all controls', () => {
    const env = installMockStudioEnv();
    const container = env.doc.createElement('div');
    env.root.appendChild(container);

    const store = new EditorStore(createBlankLevel({ id: 'insp_stage', name: 'Inspector Stage' }));
    const inspector = new PropertyInspector(container as unknown as HTMLElement, store);

    const creatorInput = container.querySelector('[data-testid="meta-creatorName"]')!;
    expect(creatorInput).toBeTruthy();
    expect(creatorInput.disabled).toBe(false);

    creatorInput.value = '  Sunpetal Chef  ';
    creatorInput.dispatchEvent({ type: 'input', target: creatorInput });
    creatorInput.dispatchEvent({ type: 'change', target: creatorInput });
    expect(store.level.creatorName).toBe('Sunpetal Chef');
    expect(getCreatorDisplayName()).toBe('Sunpetal Chef');

    // Lock store -> inspector switches to .smw-inspector-locked, renders lock banner & disables editing controls
    store.setCreatorLocked(true);
    const scrollEl = container.querySelector('[data-testid="inspector-scroll"]')!;
    expect(scrollEl.classList.contains('smw-inspector-locked')).toBe(true);
    const lockBanner = container.querySelector('[data-testid="inspector-lock-banner"]');
    expect(lockBanner).toBeTruthy();
    expect(lockBanner!.textContent).toContain('Read-Only');

    const lockedCreatorInput = container.querySelector('[data-testid="meta-creatorName"]')!;
    const lockedNameInput = container.querySelector('[data-testid="meta-name"]')!;
    const lockedAutoParBtn = container.querySelector('[data-testid="btn-auto-par-time"]')!;
    const tabPhysicsBtn = container.querySelector('[data-testid="insp-tab-physics"]')!;

    expect(lockedCreatorInput.disabled).toBe(true);
    expect(lockedCreatorInput.readOnly).toBe(true);
    expect(lockedNameInput.disabled).toBe(true);
    expect(lockedAutoParBtn.disabled).toBe(true);
    // Navigation tabs remain clickable for read-only inspection
    expect(tabPhysicsBtn.disabled).toBe(false);

    // Even if an event is manually fired while locked, creatorName & vault are untouched
    lockedCreatorInput.value = 'Evil Hacker';
    lockedCreatorInput.dispatchEvent({ type: 'input', target: lockedCreatorInput });
    expect(store.level.creatorName).toBe('Sunpetal Chef');
    expect(getCreatorDisplayName()).toBe('Sunpetal Chef');

    // Switching to Physics & Camera tab while locked keeps physics sliders & preset buttons disabled
    tabPhysicsBtn.click();
    const resetBtn = container.querySelector('[data-testid="btn-reset-physics"]')!;
    const presetBtn = container.querySelector('[data-testid="physics-preset-tight_kaizo"]')!;
    const slider = container.querySelector('[data-testid="physics-slider-walk_max_speed"]')!;
    expect(resetBtn.disabled).toBe(true);
    expect(presetBtn.disabled).toBe(true);
    expect(slider.disabled).toBe(true);

    // Unlock restores interactive controls cleanly
    store.setCreatorLocked(false);
    expect(scrollEl.classList.contains('smw-inspector-locked')).toBe(false);
    expect(container.querySelector('[data-testid="inspector-lock-banner"]')).toBeNull();
    expect(container.querySelector('[data-testid="btn-reset-physics"]')!.disabled).toBe(false);
    expect(container.querySelector('[data-testid="physics-slider-walk_max_speed"]')!.disabled).toBe(false);

    inspector.dispose();
  });
});

describe('StudioChrome Creator-Locked Overlay, Unlock Key Flow, Library Badges & Public/Private Share Modal', () => {
  function buildCreatorShareTestHarness(
    levelInput = createBlankLevel({ id: 'sealed_stage', name: 'Sealed Garden', creatorName: 'Chef Mango' }),
    envHref = 'https://jonathanperis.dev/super-mango-whimsy/editor/',
  ) {
    const creatorEnv = installMockStudioEnv(envHref, new Map());
    const sealed = ensureLevelCreatorSeal(levelInput);
    const creatorKey = sealed.editKey;
    const creatorSeal = sealed.seal;
    saveStageToLibrary(sealed.level, { id: 'owned_entry', sealCreator: true });
    restoreGlobals();

    // Fresh visitor vault (does NOT possess creatorKey)
    const visitorEnv = installMockStudioEnv(envHref, new Map());
    const store = new EditorStore(sealed.level);
    store.setCreatorLocked(true);

    let playCalled = 0;
    let buildOwnCalled = 0;
    const shareCalls: string[] = [];

    const actions: StudioHostActions = {
      onViewModeChange: () => {},
      onStartPlaytest: () => {
        playCalled++;
      },
      onStopPlaytest: () => {},
      onToggleMotionSim: () => {},
      onPanToX: () => {},
      onFitCourse: () => {},
      onZoomDelta: () => {},
      onFocusEntity: () => {},
      onSaveToLibrary: () => {},
      onLoadFromLibrary: () => {},
      onImportCodeOrUrl: async () => {},
      onImportJsonFile: async () => {},
      onDownloadJson: () => {},
      onCopyTypeScript: async () => {},
      onCopyPlayLink: async () => await buildPlayShareUrl(store.level),
      onCopyEditorLink: async () => {
        const key = getCreatorKeyForSeal(store.level.creatorSeal);
        return key ? await buildCreatorContinueUrl(store.level, key) : '';
      },
      onCopyShareCode: async () => await encodeLevelShareCode(store.level),
      onBuildShareLinks: async (): Promise<ShareLinksBundle> => {
        shareCalls.push(store.isCreatorLocked ? 'locked' : 'unlocked');
        const playUrl = await buildPlayShareUrl(store.level);
        if (store.isCreatorLocked) {
          return {
            playUrl,
            editorUrl: '',
            code: '',
            creatorKey: '',
            creatorSeal: store.level.creatorSeal ?? '',
            creatorName: store.level.creatorName ?? '',
            isCreatorOwned: false,
          };
        }
        const owned = ensureLevelCreatorSeal(store.level);
        const [editorUrl, code] = await Promise.all([
          buildCreatorContinueUrl(owned.level, owned.editKey),
          encodeLevelShareCode(owned.level),
        ]);
        return {
          playUrl,
          editorUrl,
          code,
          creatorKey: owned.editKey,
          creatorSeal: owned.seal,
          creatorName: owned.level.creatorName ?? '',
          isCreatorOwned: true,
        };
      },
      onCaptureThumbnail: () => undefined,
      onUnlockWithCreatorKey: (rawKey: string) => {
        const trimmed = rawKey.trim();
        if (!trimmed || !store.level.creatorSeal) return false;
        if (computeCreatorSeal(trimmed) !== store.level.creatorSeal.toLowerCase()) return false;
        const auth = verifyCreatorOwnership(store.level.creatorSeal, trimmed);
        if (!auth.isCreator) return false;
        store.setCreatorLocked(false);
        return true;
      },
      onPlayLockedPhase: async () => {
        playCalled++;
      },
      onBuildOwnPhase: () => {
        buildOwnCalled++;
        store.setCreatorLocked(false);
        store.loadTemplate('blank_meadow');
      },
    };

    const chrome = new StudioChrome(visitorEnv.root as unknown as HTMLElement, store, actions);
    return {
      visitorEnv,
      store,
      chrome,
      creatorKey,
      creatorSeal,
      getCounts: () => ({ playCalled, buildOwnCalled, shareCalls }),
    };
  }

  test('renders locked overlay + slim banner, hides overlay during playtest, validates unlock key & switches share modal from public-only to public+private', async () => {
    const { visitorEnv, store, chrome, creatorKey, getCounts } = buildCreatorShareTestHarness();
    const root = visitorEnv.root;

    // 1. Lock overlay + banner visible while locked
    const overlay = root.querySelector('[data-testid="creator-lock-overlay"]')!;
    const banner = root.querySelector('[data-testid="creator-lock-banner"]')!;
    const attr = root.querySelector('[data-testid="creator-lock-attribution"]')!;
    expect(overlay.classList.contains('hidden')).toBe(false);
    expect(banner.classList.contains('hidden')).toBe(false);
    expect(overlay.textContent).toContain('Creator-Protected Phase (Play Only)');
    expect(attr.classList.contains('hidden')).toBe(false);
    expect(attr.textContent).toBe('Created by Chef Mango');

    // Topbar & Left Rail edit tools are disabled
    expect(root.querySelector('[data-testid="btn-save-stage"]')!.disabled).toBe(true);
    expect(root.querySelector('[data-testid="btn-templates"]')!.disabled).toBe(true);
    expect(root.querySelector('[data-testid="btn-undo"]')!.disabled).toBe(true);
    expect(root.querySelector('[data-testid="btn-redo"]')!.disabled).toBe(true);
    expect(root.querySelector('[data-testid="input-level-name"]')!.disabled).toBe(true);
    expect(root.querySelector('[data-testid="tool-place"]')!.disabled).toBe(true);
    expect(root.querySelector('[data-testid="tool-pan"]')!.disabled).toBe(false);
    expect(root.querySelector('[data-testid="asset-coin"]')!.disabled).toBe(true);

    // 2. Clicking Play This Phase triggers playtest callback; active playtest hides overlay while keeping banner
    root.querySelector('[data-testid="btn-locked-play"]')!.click();
    expect(getCounts().playCalled).toBe(1);
    chrome.setPlaytestState(true, { hearts: 3, coins: 0, timeSec: 0, xPx: 64, yPx: 252, wonder: false });
    expect(overlay.classList.contains('hidden')).toBe(true);
    expect(banner.classList.contains('hidden')).toBe(false);
    chrome.setPlaytestState(false);
    expect(overlay.classList.contains('hidden')).toBe(false);

    // 3. Share Modal while locked shows ONLY Public Play Link + QR and hides Private Creator Access & source exports
    chrome.openModal('share');
    await new Promise((r) => setTimeout(r, 30));
    const lockedSharePlayUrl = root.querySelector('[data-testid="share-play-url"]')!.value;
    expect(lockedSharePlayUrl).toContain('?level=');
    expect(lockedSharePlayUrl).not.toContain('editKey');
    expect(lockedSharePlayUrl).not.toContain('smwk_');
    expect(root.querySelector('[data-testid="qr-box"]')!.innerHTML).toContain('<svg');
    expect(root.querySelector('[data-testid="private-creator-access"]')).toBeNull();
    expect(root.querySelector('[data-testid="share-editor-url"]')).toBeNull();
    expect(root.querySelector('[data-testid="share-creator-key"]')).toBeNull();
    expect(root.querySelector('[data-testid="btn-download-json"]')).toBeNull();
    expect(root.querySelector('[data-testid="share-locked-notice"]')).toBeTruthy();
    chrome.openModal(null);

    // 4. Wrong Creator Key shows inline error and keeps Studio locked
    const keyInput = root.querySelector('[data-testid="input-creator-unlock-key"]')!;
    const unlockBtn = root.querySelector('[data-testid="btn-creator-unlock"]')!;
    const errEl = root.querySelector('[data-testid="creator-unlock-error"]')!;
    keyInput.value = 'smwk_wrong_key_12345';
    unlockBtn.click();
    expect(store.isCreatorLocked).toBe(true);
    expect(errEl.classList.contains('hidden')).toBe(false);
    expect(errEl.textContent).toContain('Invalid Creator Key');

    // 5. Valid Creator Key unlocks Studio, hides overlay/banner, re-enables editing & reveals Private Share section
    keyInput.value = creatorKey;
    unlockBtn.click();
    expect(store.isCreatorLocked).toBe(false);
    expect(overlay.classList.contains('hidden')).toBe(true);
    expect(banner.classList.contains('hidden')).toBe(true);
    expect(root.querySelector('[data-testid="btn-save-stage"]')!.disabled).toBe(false);
    expect(root.querySelector('[data-testid="tool-place"]')!.disabled).toBe(false);
    expect(root.querySelector('[data-testid="asset-coin"]')!.disabled).toBe(false);

    chrome.openModal('share');
    await new Promise((r) => setTimeout(r, 30));
    const privCard = root.querySelector('[data-testid="private-creator-access"]')!;
    const unlockedPlayUrl = root.querySelector('[data-testid="share-play-url"]')!.value;
    const unlockedEditorUrl = root.querySelector('[data-testid="share-editor-url"]')!.value;
    const unlockedKeyVal = root.querySelector('[data-testid="share-creator-key"]')!.value;
    expect(privCard).toBeTruthy();
    expect(unlockedPlayUrl).toContain('?level=');
    expect(unlockedPlayUrl).not.toContain('editKey');
    expect(unlockedPlayUrl).not.toContain('smwk_');
    expect(unlockedEditorUrl).toContain(`/editor/?level=`);
    expect(unlockedEditorUrl).toContain(`#editKey=${encodeURIComponent(creatorKey)}`);
    expect(unlockedKeyVal).toBe(creatorKey);
    expect(root.querySelector('[data-testid="btn-download-json"]')).toBeTruthy();

    // 6. Library Modal displays crisp Creator ownership badge for stages whose key is in vault
    saveStageToLibrary(store.level, { id: 'lib_creator_owned', sealCreator: true });
    chrome.openModal('library');
    const creatorBadge = root.querySelector('[data-testid="badge-creator-lib_creator_owned"]');
    expect(creatorBadge).toBeTruthy();
    expect(creatorBadge!.textContent).toContain('Creator');

    chrome.dispose();
  });

  test('Build Your Own unlocks cleanly and resets to editable starter stage', () => {
    const { visitorEnv, store, chrome, getCounts } = buildCreatorShareTestHarness();
    const buildBtn = visitorEnv.root.querySelector('[data-testid="btn-locked-new"]')!;
    buildBtn.click();
    expect(getCounts().buildOwnCalled).toBe(1);
    expect(store.isCreatorLocked).toBe(false);
    expect(store.level.id).toBe('custom_blank_meadow');
    expect(visitorEnv.root.querySelector('[data-testid="creator-lock-overlay"]')!.classList.contains('hidden')).toBe(true);
    chrome.dispose();
  });
});

describe('Creator Sealing, Library Round-Trip, URL Stripping & Tofu/Emoji Hygiene', () => {
  test('saveStageToLibrary + ensureLevelCreatorSeal + URL editKey extraction/stripping round-trip cleanly', async () => {
    const env = installMockStudioEnv(
      'https://jonathanperis.dev/super-mango-whimsy/editor/?level=smw1.PLACEHOLDER#editKey=smwk_InitialKey123',
      new Map(),
    );
    setCreatorDisplayName('Studio Author');

    const extracted = extractEditKeyFromUrl(env.location.href);
    expect(extracted).toBe('smwk_InitialKey123');
    stripEditKeyFromWindowUrl();
    expect(env.location.href).not.toContain('editKey');
    expect(env.location.href).not.toContain('smwk_');
    expect(env.location.search).toBe('?level=smw1.PLACEHOLDER');

    const raw = createBlankLevel({ id: 'roundtrip_stage', name: 'Roundtrip Stage' });
    const sealed = ensureLevelCreatorSeal(raw);
    expect(isValidCreatorSeal(sealed.seal)).toBe(true);
    expect(sealed.level.creatorName).toBe('Studio Author');

    const entry = saveStageToLibrary(sealed.level, { id: 'rt_entry', sealCreator: true });
    expect(entry.level.creatorSeal).toBe(sealed.seal);
    expect(loadStageFromLibrary('rt_entry')?.level.creatorSeal).toBe(sealed.seal);

    const playUrl = await buildPlayShareUrl(entry.level);
    const continueUrl = await buildCreatorContinueUrl(entry.level, sealed.editKey);
    expect(playUrl).not.toContain('editKey');
    expect(playUrl).not.toContain('smwk_');
    expect(continueUrl).toContain(`#editKey=${encodeURIComponent(sealed.editKey)}`);

    const decodedFromPlay = await decodeLevelShareCode(playUrl);
    expect(decodedFromPlay.creatorSeal).toBe(sealed.seal);
    expect(decodedFromPlay.creatorName).toBe('Studio Author');

    // Second browser without vault cannot edit decoded stage unless supplied the editKey
    restoreGlobals();
    installMockStudioEnv('https://jonathanperis.dev/super-mango-whimsy/editor/', new Map());
    expect(verifyCreatorOwnership(decodedFromPlay.creatorSeal, null)).toEqual({
      sealed: true,
      isCreator: false,
    });
    expect(verifyCreatorOwnership(decodedFromPlay.creatorSeal, extractEditKeyFromUrl(continueUrl))).toEqual({
      sealed: true,
      isCreator: true,
      unlockedVia: 'key',
      editKey: sealed.editKey,
    });
  });

  test('Studio UI files contain zero emoji/tofu pictograph codepoints and use inline <svg> icons', () => {
    const emojiOrTofuRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const rel of ['src/editor/state.ts', 'src/editor/inspector.ts', 'src/editor/chrome.ts', 'src/editor/main.ts']) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(emojiOrTofuRe.test(content)).toBe(false);
    }
    const chromeSrc = fs.readFileSync(path.join(ROOT, 'src/editor/chrome.ts'), 'utf8');
    expect(chromeSrc).toContain('<svg viewBox="0 0 24 24"');
  });
});
