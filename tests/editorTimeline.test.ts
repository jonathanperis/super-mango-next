import { afterEach, describe, expect, test } from 'bun:test';

import {
  BlueprintCanvas,
  RULER_LEFT_W,
  RULER_TOP_H,
  classifyGhostSegmentStyle,
} from '../src/editor/canvas2d';
import { PHYSICS_PRESETS, cloneWorld1Phase } from '../src/editor/catalog';
import { PropertyInspector, computePhysicsJumpCurves } from '../src/editor/inspector';
import { EditorStore, listEntityRefs } from '../src/editor/state';
import { createBlankLevel } from '../src/level/codec';
import { FLOOR_Y } from '../src/level/coordinates';

// ---------------------------------------------------------------------------
// Minimal Mock DOM helpers for headless BlueprintCanvas & PropertyInspector
// ---------------------------------------------------------------------------

const ORIG_GLOBALS = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  HTMLElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement'),
  HTMLInputElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLInputElement'),
  HTMLTextAreaElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLTextAreaElement'),
  HTMLSelectElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLSelectElement'),
  ResizeObserver: Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver'),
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

function parseSimpleHtmlTree(html: string, createEl: (tag: string) => MockDomEl): MockDomEl[] {
  const rootNodes: MockDomEl[] = [];
  const stack: MockDomEl[] = [];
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
    if (!selfClosing) stack.push(el);
  }
  return rootNodes;
}

class MockDomEl {
  tagName: string;
  id = '';
  title = '';
  value = '';
  type = '';
  placeholder = '';
  disabled = false;
  readOnly = false;
  tabIndex = 0;
  clientWidth = 800;
  clientHeight = 520;
  scrollTop = 0;
  style: Record<string, string> & { setProperty: (k: string, v: string) => void };
  children: MockDomEl[] = [];
  parentElement: MockDomEl | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e: unknown) => void>>();
  classList = new MockClassList();
  private _text = '';
  private _innerHTML = '';
  private _ownerCreate: ((tag: string) => MockDomEl) | null = null;

  constructor(tagName: string, ownerCreate?: (tag: string) => MockDomEl) {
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
      const createFn = this._ownerCreate ?? ((t: string) => new MockDomEl(t));
      for (const n of parseSimpleHtmlTree(this._innerHTML, createFn)) {
        this.appendChild(n);
      }
    }
  }

  append(...nodes: MockDomEl[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  appendChild(node: MockDomEl): MockDomEl {
    node.parentElement = this;
    this.children.push(node);
    return node;
  }
  removeChild(node: MockDomEl): MockDomEl {
    const idx = this.children.indexOf(node);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      node.parentElement = null;
    }
    return node;
  }
  remove(): void {
    this.parentElement?.removeChild(this);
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
    const eventObj = { preventDefault: () => {}, stopPropagation: () => {}, ...evt };
    for (const cb of [...(this.listeners.get(type) ?? [])]) cb(eventObj);
    return true;
  }
  focus(): void {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
  getContext(): null {
    return null;
  }
  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }
  setPointerCapture(): void {}
  hasPointerCapture(): boolean {
    return false;
  }
  releasePointerCapture(): void {}
  findBy(pred: (el: MockDomEl) => boolean): MockDomEl | null {
    for (const c of this.children) {
      if (pred(c)) return c;
      const deep = c.findBy(pred);
      if (deep) return deep;
    }
    return null;
  }
  querySelector(selector: string): MockDomEl | null {
    const m = /^\[data-testid="([^"]+)"\]$/.exec(selector);
    if (m) return this.findBy((el) => el.getAttribute('data-testid') === m[1]);
    return null;
  }
  click(): void {
    this.dispatchEvent({ type: 'click', target: this });
  }
}

function installMockDom(width = 800, height = 520) {
  let createEl!: (tag: string) => MockDomEl;
  const MockInputElement = class extends MockDomEl {};
  const MockTextAreaElement = class extends MockDomEl {};
  const MockSelectElement = class extends MockDomEl {};

  createEl = (tag: string) => {
    const lower = tag.toLowerCase();
    if (lower === 'input') return new MockInputElement(tag, createEl);
    if (lower === 'textarea') return new MockTextAreaElement(tag, createEl);
    if (lower === 'select') return new MockSelectElement(tag, createEl);
    return new MockDomEl(tag, createEl);
  };

  const root = createEl('div');
  root.clientWidth = width;
  root.clientHeight = height;

  const win = Object.assign(createEl('window'), {
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: 1,
  });

  const doc = Object.assign(createEl('document'), {
    activeElement: null as MockDomEl | null,
    createElement: createEl,
  });

  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: doc });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, writable: true, value: MockDomEl });
  Object.defineProperty(globalThis, 'HTMLInputElement', { configurable: true, writable: true, value: MockInputElement });
  Object.defineProperty(globalThis, 'HTMLTextAreaElement', {
    configurable: true,
    writable: true,
    value: MockTextAreaElement,
  });
  Object.defineProperty(globalThis, 'HTMLSelectElement', { configurable: true, writable: true, value: MockSelectElement });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: undefined });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, writable: true, value: () => 1 });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, writable: true, value: () => {} });

  return { win, doc, root };
}

afterEach(() => {
  restoreGlobals();
});

// ---------------------------------------------------------------------------
// 1. Labeled History Timeline API
// ---------------------------------------------------------------------------

describe('EditorStore Labeled History Timeline & jumpToHistory', () => {
  test('tracks descriptive labels across 6 edits and jumps forward/backward cleanly with single notify', () => {
    const store = new EditorStore(createBlankLevel({ id: 'timeline_test', name: 'Timeline Stage' }));
    store.setSnapToGrid(false);

    const initTimeline = store.getHistoryTimeline();
    expect(initTimeline.length).toBe(1);
    expect(initTimeline[0]).toMatchObject({
      index: 0,
      label: 'Initial Load',
      isCurrent: true,
      entityCount: listEntityRefs(store.level).length,
    });
    expect(initTimeline[0].timestampMs).toBeGreaterThan(0);

    const snapshots: string[] = [JSON.stringify(store.level)];

    // Edit 1: Add Bridge
    const bridgeRef = store.addEntity('bridge', 320, 180, { brick_count: 5 }, { snapOverride: false })!;
    expect(bridgeRef).not.toBeNull();
    snapshots.push(JSON.stringify(store.level));

    // Edit 2: Resize Bridge
    store.resizeEntity(bridgeRef, { brick_count: 8 });
    snapshots.push(JSON.stringify(store.level));

    // Edit 3: Move Selection
    store.setSelection([bridgeRef]);
    store.moveSelection(48, 0, false);
    snapshots.push(JSON.stringify(store.level));

    // Edit 4: Coin Arc
    store.generateCoinArcForSelection(5, 48);
    snapshots.push(JSON.stringify(store.level));

    // Edit 5: Stamp Prefab
    store.stampPrefab('twin_pier_bridge', 900);
    snapshots.push(JSON.stringify(store.level));

    // Edit 6: Physics Preset
    store.applyPhysicsPreset('Tight Kaizo');
    snapshots.push(JSON.stringify(store.level));

    // Edit 7: Delete
    store.setSelection([{ kind: 'coin', index: 0 }]);
    expect(store.deleteSelection()).toBe(1);
    snapshots.push(JSON.stringify(store.level));

    const timeline = store.getHistoryTimeline();
    expect(timeline.length).toBe(8);
    expect(timeline.map((e) => e.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(timeline.filter((e) => e.isCurrent).length).toBe(1);
    expect(timeline[7].isCurrent).toBe(true);
    expect(timeline[0].label).toBe('Initial Load');
    expect(timeline[1].label).toContain('Add');
    expect(timeline[2].label).toContain('Resize');
    expect(timeline[3].label).toBe('Move Selection');
    expect(timeline[4].label).toBe('Coin Arc');
    expect(timeline[5].label).toContain('Stamp Prefab');
    expect(timeline[6].label).toContain('Physics Preset');
    expect(timeline[7].label).toBe('Delete');

    // Verify single notification per jumpToHistory call + exact JSON states
    let notifyCount = 0;
    const unsub = store.subscribe(() => {
      notifyCount++;
    });

    // Jump backward from 7 -> 2 (Resize Bridge)
    expect(store.jumpToHistory(2)).toBe(true);
    expect(notifyCount).toBe(1);
    expect(JSON.stringify(store.level)).toBe(snapshots[2]);
    expect(store.undoStack.length).toBe(2);
    expect(store.redoStack.length).toBe(5);
    const tlAt2 = store.getHistoryTimeline();
    expect(tlAt2.length).toBe(8);
    expect(tlAt2[2].isCurrent).toBe(true);
    expect(tlAt2.filter((e) => e.isCurrent).length).toBe(1);

    // Jump forward from 2 -> 6 (Physics Preset)
    expect(store.jumpToHistory(6)).toBe(true);
    expect(notifyCount).toBe(2);
    expect(JSON.stringify(store.level)).toBe(snapshots[6]);
    expect(store.undoStack.length).toBe(6);
    expect(store.redoStack.length).toBe(1);
    expect(store.getHistoryTimeline()[6].isCurrent).toBe(true);

    // Jump back to 0 (Initial Load) then forward to 7 (head)
    expect(store.jumpToHistory(0)).toBe(true);
    expect(notifyCount).toBe(3);
    expect(JSON.stringify(store.level)).toBe(snapshots[0]);
    expect(store.undoStack.length).toBe(0);
    expect(store.redoStack.length).toBe(7);

    expect(store.jumpToHistory(7)).toBe(true);
    expect(notifyCount).toBe(4);
    expect(JSON.stringify(store.level)).toBe(snapshots[7]);
    expect(store.redoStack.length).toBe(0);

    // Invalid / boundary / same-index jumps return false with zero notifications
    expect(store.jumpToHistory(7)).toBe(false);
    expect(store.jumpToHistory(-1)).toBe(false);
    expect(store.jumpToHistory(8)).toBe(false);
    expect(store.jumpToHistory(999)).toBe(false);
    expect(store.jumpToHistory(1.5)).toBe(false);
    expect(store.jumpToHistory(Number.NaN)).toBe(false);
    expect(notifyCount).toBe(4);

    // Creator-locked blocks jumpToHistory cleanly
    store.setCreatorLocked(true);
    expect(notifyCount).toBe(5);
    expect(store.jumpToHistory(0)).toBe(false);
    expect(store.jumpToHistory(3)).toBe(false);
    expect(JSON.stringify(store.level)).toBe(snapshots[7]);
    expect(store.undoStack.length).toBe(7);
    expect(notifyCount).toBe(5);

    // Unlock restores jumpToHistory & making a new edit at index 3 trims future redo entries
    store.setCreatorLocked(false);
    expect(store.jumpToHistory(3)).toBe(true);
    expect(JSON.stringify(store.level)).toBe(snapshots[3]);
    store.appendComposerSegment('timber_saw_mill');
    const afterBranch = store.getHistoryTimeline();
    expect(afterBranch.length).toBe(5);
    expect(afterBranch[4].isCurrent).toBe(true);
    expect(afterBranch[4].label).toContain('Composer Segment');
    expect(store.redoStack.length).toBe(0);

    unsub();
  });

  test('remains resilient if undoStack is externally truncated', () => {
    const store = new EditorStore(cloneWorld1Phase('1-1'));
    store.addEntity('coin', 200, 140, undefined, { snapOverride: false });
    store.addEntity('coin', 240, 140, undefined, { snapOverride: false });
    expect(store.getHistoryTimeline().length).toBe(3);

    store.undoStack = [];
    const tl = store.getHistoryTimeline();
    expect(tl.length).toBe(1);
    expect(tl[0].index).toBe(0);
    expect(tl[0].isCurrent).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Camera Bookmarks (1..5), Rulers & Speed Ghost Trail
// ---------------------------------------------------------------------------

describe('EditorStore CameraBookmarks (1..5) & BlueprintCanvas Rulers/Ghost Trail', () => {
  test('CRUD operations on EditorStore CameraBookmarks slots 1..5', () => {
    const store = new EditorStore(cloneWorld1Phase('1-1'));
    expect(store.listCameraBookmarks()).toEqual([]);
    expect(store.getCameraBookmark(1)).toBeNull();

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications++;
    });

    const bm3 = store.setCameraBookmark(3, { xPx: 1200, yPx: 140, zoom: 1.5, label: 'Mid Bridge' });
    const bm1 = store.setCameraBookmark(1, { xPx: 180, yPx: 150, zoom: 1.1, label: 'Spawn View' });
    const bm5 = store.setCameraBookmark(5, { xPx: 2200, yPx: 120, zoom: 0.9, label: 'Goal Spire' });
    expect(bm3?.slot).toBe(3);
    expect(bm1?.label).toBe('Spawn View');
    expect(bm5?.zoom).toBe(0.9);
    expect(notifications).toBe(3);

    // listCameraBookmarks is sorted chronologically by slot 1..5
    expect(store.listCameraBookmarks().map((b) => b.slot)).toEqual([1, 3, 5]);
    expect(store.getCameraBookmark(3)).toEqual({
      slot: 3,
      xPx: 1200,
      yPx: 140,
      zoom: 1.5,
      label: 'Mid Bridge',
    });

    // Overwrite slot 3
    store.setCameraBookmark(3, { xPx: 1350, yPx: 160, zoom: 1.75, label: 'Saw Pit' });
    expect(store.getCameraBookmark(3)?.xPx).toBe(1350);
    expect(store.listCameraBookmarks().length).toBe(3);

    // Clear slot 3 and missing slot 2
    expect(store.clearCameraBookmark(2)).toBe(false);
    expect(store.clearCameraBookmark(3)).toBe(true);
    expect(store.getCameraBookmark(3)).toBeNull();
    expect(store.listCameraBookmarks().map((b) => b.slot)).toEqual([1, 5]);

    unsub();
  });

  test('BlueprintCanvas rulers default visible, toggleable, protect ruler clicks, and sync Camera Bookmarks', () => {
    const env = installMockDom(800, 520);
    const container = env.root;
    const store = new EditorStore(cloneWorld1Phase('1-1'));
    const canvas = new BlueprintCanvas(container as unknown as HTMLElement, store);

    expect(canvas.isRulersVisible()).toBe(true);
    expect(canvas.getRulerMargins()).toEqual({ left: RULER_LEFT_W, top: RULER_TOP_H });
    expect(RULER_TOP_H).toBe(20);
    expect(RULER_LEFT_W).toBe(26);

    // Save bookmark from current camera, pan/zoom away, then jump back cleanly
    canvas.setZoom(1.6);
    canvas.panToX(640);
    const saved = canvas.setCameraBookmarkFromCurrent(2, 'Terrace Overview');
    expect(saved).not.toBeNull();
    expect(store.getCameraBookmark(2)?.xPx).toBe(640);
    expect(store.getCameraBookmark(2)?.zoom).toBe(1.6);

    canvas.fitCourse();
    expect(canvas.getZoom()).not.toBe(1.6);
    expect(canvas.jumpToCameraBookmark(2)).toBe(true);
    expect(canvas.getZoom()).toBe(1.6);
    expect(canvas.getViewportRange().centerX).toBe(640);
    expect(canvas.jumpToCameraBookmark(4)).toBe(false);

    // Pointer inside ruler strip does NOT place an entity under the ruler
    store.setTool('place');
    store.setActiveBrushKind('coin');
    const coinsBefore = store.level.coins.length;
    canvas.canvas.dispatchEvent({
      type: 'pointerdown',
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: 12,
      clientY: 10,
    });
    env.win.dispatchEvent({
      type: 'pointerup',
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: 12,
      clientY: 10,
    });
    expect(store.level.coins.length).toBe(coinsBefore);

    // Pointer inside main canvas area places cleanly using exact screenToWorld
    const expectedWorld = canvas.screenToWorld(300, 220);
    expect(Number.isFinite(expectedWorld.x)).toBe(true);
    expect(Number.isFinite(expectedWorld.y)).toBe(true);
    canvas.canvas.dispatchEvent({
      type: 'pointerdown',
      pointerId: 2,
      pointerType: 'mouse',
      button: 0,
      clientX: 300,
      clientY: 220,
    });
    env.win.dispatchEvent({
      type: 'pointerup',
      pointerId: 2,
      pointerType: 'mouse',
      button: 0,
      clientX: 300,
      clientY: 220,
    });
    expect(store.level.coins.length).toBe(coinsBefore + 1);

    // Toggle rulers off -> margins drop to 0
    canvas.setRulersVisible(false);
    expect(canvas.isRulersVisible()).toBe(false);
    expect(canvas.getRulerMargins()).toEqual({ left: 0, top: 0 });

    canvas.dispose();
  });

  test('classifyGhostSegmentStyle maps slow, brisk, sprint/roll, and wonder speeds cleanly', () => {
    expect(classifyGhostSegmentStyle({ vx: 90, vy: 0, wonder: false }).tier).toBe('slow');
    expect(classifyGhostSegmentStyle({ vx: 180, vy: 0, wonder: false }).tier).toBe('brisk');
    expect(classifyGhostSegmentStyle({ vx: 210, vy: -140, wonder: false }).tier).toBe('sprint');
    expect(classifyGhostSegmentStyle({ vx: 260, vy: 0, wonder: false }).tier).toBe('sprint');
    expect(classifyGhostSegmentStyle({ vx: 260, vy: 0, wonder: true }).tier).toBe('wonder');
    expect(classifyGhostSegmentStyle({ vx: 40, vy: 0, wonder: true }).tier).toBe('wonder');
  });

  test('renders rulers (S1..Sn, FL, 300, bookmark pips), speed-coded ghost trail, and pip click jumps camera', () => {
    const env = installMockDom(800, 520);
    const rafQueue: Array<(ts: number) => void> = [];
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      writable: true,
      value: (cb: (ts: number) => void) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
    });
    const flushFrames = () => {
      let guard = 0;
      while (rafQueue.length > 0 && guard < 10) {
        guard++;
        const cb = rafQueue.shift()!;
        cb(16 * guard);
      }
    };

    const drawnTexts: string[] = [];
    const strokeColors: string[] = [];

    const makeMockGrad = () => ({ addColorStop: () => {} });
    let curStroke = '';
    const mockCtx = {
      fillStyle: '',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      get strokeStyle() {
        return curStroke;
      },
      set strokeStyle(v: string) {
        curStroke = String(v);
        strokeColors.push(curStroke);
      },
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      translate: () => {},
      scale: () => {},
      rotate: () => {},
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      quadraticCurveTo: () => {},
      arc: () => {},
      ellipse: () => {},
      rect: () => {},
      clip: () => {},
      fill: () => {},
      stroke: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      setLineDash: () => {},
      measureText: (txt: string) => ({ width: String(txt).length * 6 }),
      fillText: (txt: string) => {
        drawnTexts.push(String(txt));
      },
      createLinearGradient: makeMockGrad,
      createRadialGradient: makeMockGrad,
    };

    // Patch createElement so canvas returns mockCtx
    const origCreate = env.doc.createElement;
    env.doc.createElement = ((tag: string) => {
      const el = origCreate(tag);
      if (tag.toLowerCase() === 'canvas') {
        (el as unknown as { getContext: () => unknown }).getContext = () => mockCtx;
      }
      return el;
    }) as typeof env.doc.createElement;

    const store = new EditorStore(cloneWorld1Phase('1-1'));
    store.setGhostTrail([
      { x: 100, y: 252, vx: 80, vy: 0, onGround: true, wonder: false, t: 0 },
      { x: 140, y: 240, vx: 180, vy: -120, onGround: false, wonder: false, t: 0.2 },
      { x: 190, y: 210, vx: 265, vy: 20, onGround: false, wonder: false, t: 0.4 },
      { x: 240, y: 230, vx: 240, vy: 0, onGround: false, wonder: true, t: 0.6 },
    ]);

    const canvas = new BlueprintCanvas(env.root as unknown as HTMLElement, store);
    canvas.setZoom(1.0);
    canvas.panToX(320);
    canvas.setCameraBookmarkFromCurrent(1, 'Start Ridge');
    // Pan right while bookmark 1 at x=320 remains visible inside top ruler
    canvas.panToX(440);
    // Hover on canvas so golden X/Y ruler ticks render
    canvas.canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 350,
      clientY: 220,
    });
    flushFrames();

    expect(drawnTexts).toContain('px');
    expect(drawnTexts).toContain('FL');
    expect(drawnTexts).toContain('300');
    expect(drawnTexts.some((t) => t.startsWith('S1'))).toBe(true);
    expect(drawnTexts).toContain('1'); // bookmark pip slot 1
    expect(drawnTexts.some((t) => t.startsWith('Peak '))).toBe(true);

    // Speed-coded ghost trail colors all appear in strokeColors
    expect(strokeColors).toContain('#34D399'); // brisk
    expect(strokeColors).toContain('#FB923C'); // sprint
    expect(strokeColors).toContain('#E879F9'); // wonder

    // Clicking bookmark pip 1 at screenX = 400 + (320 - 440)*1 = 280, y = 8 jumps camera back to x=320!
    canvas.canvas.dispatchEvent({
      type: 'pointerdown',
      pointerId: 2,
      pointerType: 'mouse',
      button: 0,
      clientX: 280,
      clientY: 8,
    });
    expect(canvas.getViewportRange().centerX).toBe(320);

    canvas.dispose();
  });
});

// ---------------------------------------------------------------------------
// 3. Physics Comparison Mini-Graph & PropertyInspector Integration
// ---------------------------------------------------------------------------

describe('computePhysicsJumpCurves & PropertyInspector Jump Envelope SVG', () => {
  test('computes exact jump arcs for Classic Mango, Floaty Moon, Tight Kaizo, and Turbo Speedrun', () => {
    const classic = PHYSICS_PRESETS.find((p) => p.id === 'classic_mango')!;
    const floaty = PHYSICS_PRESETS.find((p) => p.id === 'floaty_moon')!;
    const kaizo = PHYSICS_PRESETS.find((p) => p.id === 'tight_kaizo')!;
    const turbo = PHYSICS_PRESETS.find((p) => p.id === 'turbo_speedrun')!;

    // 1. Classic Mango matches default engine values identically
    const classicCurves = computePhysicsJumpCurves(classic.values);
    const autoCurves = computePhysicsJumpCurves({ walk_max_speed: -1, run_max_speed: -1, air_friction: -1 });
    expect(classicCurves.customMaxHeightPx).toBe(classicCurves.defaultMaxHeightPx);
    expect(classicCurves.customReachPx).toBe(classicCurves.defaultReachPx);
    expect(classicCurves.customWalkReachPx).toBe(classicCurves.defaultWalkReachPx);
    expect(classicCurves.customGlideReachPx).toBe(classicCurves.defaultGlideReachPx);
    expect(classicCurves.customSprintPath).toBe(classicCurves.defaultSprintPath);
    expect(autoCurves.customSprintPath).toBe(autoCurves.defaultSprintPath);

    // 2. Floaty Moon has low air_friction -> longer coast/glide reach & finite positive paths
    const floatyCurves = computePhysicsJumpCurves(floaty.values);
    expect(floatyCurves.customMaxHeightPx).toBeGreaterThan(0);
    expect(floatyCurves.customReachPx).toBeGreaterThan(0);
    expect(floatyCurves.customGlideReachPx).toBeGreaterThan(floatyCurves.defaultGlideReachPx);
    expect(floatyCurves.customSprintPath.startsWith('M')).toBe(true);
    expect(floatyCurves.customSprintPath).not.toContain('NaN');
    expect(floatyCurves.customGlidePath.startsWith('M')).toBe(true);

    // 3. Tight Kaizo has higher sprint speed -> longer held sprint reach, tighter air friction -> shorter glide
    const kaizoCurves = computePhysicsJumpCurves(kaizo.values);
    expect(kaizoCurves.customReachPx).toBeGreaterThan(kaizoCurves.defaultReachPx);
    expect(kaizoCurves.customGlideReachPx).toBeLessThan(kaizoCurves.defaultGlideReachPx);
    expect(kaizoCurves.customWalkReachPx).toBeGreaterThan(kaizoCurves.defaultWalkReachPx);
    expect(kaizoCurves.customSprintPath).not.toContain('NaN');

    // 4. Turbo Speedrun scales SVG viewBox cleanly for wide reaches without NaN/clipping
    const turboCurves = computePhysicsJumpCurves(turbo.values);
    expect(turboCurves.customReachPx).toBeGreaterThan(kaizoCurves.customReachPx);
    expect(turboCurves.maxTilesX).toBeGreaterThanOrEqual(6);
    for (const pt of turboCurves.customSprintPoints) {
      expect(Number.isFinite(pt.xPx)).toBe(true);
      expect(Number.isFinite(pt.yPx)).toBe(true);
      expect(pt.yPx).toBeGreaterThanOrEqual(0);
      expect(pt.svgX).toBeGreaterThanOrEqual(0);
      expect(pt.svgX).toBeLessThanOrEqual(turboCurves.viewBoxW);
      expect(pt.svgY).toBeGreaterThanOrEqual(0);
      expect(pt.svgY).toBeLessThanOrEqual(turboCurves.viewBoxH);
    }
  });

  test('PropertyInspector renders live Physics Jump Comparison SVG and respects creator lock', () => {
    const env = installMockDom(400, 700);
    const store = new EditorStore(createBlankLevel({ id: 'phys_graph', name: 'Physics Graph Stage' }));
    const inspector = new PropertyInspector(env.root as unknown as HTMLElement, store);

    env.root.querySelector('[data-testid="insp-tab-physics"]')!.click();
    const graphSvg = env.root.querySelector('[data-testid="physics-comparison-graph"]');
    const metricsEl = env.root.querySelector('[data-testid="physics-graph-metrics"]');
    expect(graphSvg).toBeTruthy();
    expect(metricsEl).toBeTruthy();
    const initialSvgMarkup = graphSvg!.innerHTML;
    expect(initialSvgMarkup).toContain('<path');

    // Applying Turbo Speedrun updates comparison SVG & metrics live
    env.root.querySelector('[data-testid="physics-preset-turbo_speedrun"]')!.click();
    const updatedSvgMarkup = env.root.querySelector('[data-testid="physics-comparison-graph"]')!.innerHTML;
    expect(updatedSvgMarkup).not.toBe(initialSvgMarkup);
    expect(env.root.querySelector('[data-testid="physics-graph-metrics"]')!.innerHTML).toContain('5.6t');

    // Changing run_max_speed slider updates graph live as well
    const runSlider = env.root.querySelector('[data-testid="physics-slider-run_max_speed"]')!;
    runSlider.value = '420';
    runSlider.dispatchEvent({ type: 'input', target: runSlider });
    runSlider.dispatchEvent({ type: 'change', target: runSlider });
    const sliderSvgMarkup = env.root.querySelector('[data-testid="physics-comparison-graph"]')!.innerHTML;
    expect(sliderSvgMarkup).not.toBe(updatedSvgMarkup);
    expect(env.root.querySelector('[data-testid="physics-graph-metrics"]')!.innerHTML).toContain('7.');

    // Locking keeps graph readable and prevents mutations
    const lockedPhysicsSnapshot = JSON.stringify(store.level.physics);
    store.setCreatorLocked(true);
    env.root.querySelector('[data-testid="insp-tab-physics"]')!.click();
    expect(env.root.querySelector('[data-testid="physics-comparison-graph"]')).toBeTruthy();
    expect(JSON.stringify(store.level.physics)).toBe(lockedPhysicsSnapshot);

    // Ensure FLOOR_Y import sanity
    expect(FLOOR_Y).toBe(252);

    inspector.dispose();
  });
});
