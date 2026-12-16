import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import { BlueprintCanvas, MAX_ZOOM, MIN_ZOOM } from '../src/editor/canvas2d';
import { STARTER_TEMPLATES } from '../src/editor/catalog';
import {
  COMPACT_DRAWER_BREAKPOINT_PX,
  DRAWER_BREAKPOINT_PX,
  STACKED_SPLIT_BREAKPOINT_PX,
  StudioChrome,
  computeInitialDrawerState,
  resolveNextDrawerState,
} from '../src/editor/chrome';
import { EditorStore } from '../src/editor/state';
import {
  decodeLevelShareCode,
  decodeLevelShareCodeSync,
  encodeLevelShareCode,
  encodeLevelShareCodeSync,
} from '../src/level/codec';
import { FLOOR_GAP_W, FLOOR_Y, GAME_W } from '../src/level/coordinates';
import { PhysicsWorld } from '../src/physics/physicsWorld';
import { validateAndResolveWorldVolumes } from '../src/physics/validator';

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

class MockClassList {
  private _set = new Set<string>();
  constructor(initial = '') {
    this.setFromString(initial);
  }
  setFromString(val: string): void {
    this._set.clear();
    for (const part of val.split(/\s+/)) {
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

class MockElement {
  tagName: string;
  id = '';
  title = '';
  value = '';
  type = '';
  placeholder = '';
  href = '';
  disabled = false;
  hidden = false;
  tabIndex = 0;
  style: Record<string, string> & { setProperty: (k: string, v: string) => void };
  dataset: Record<string, string> = {};
  children: MockElement[] = [];
  parentElement: MockElement | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e: unknown) => void>>();
  classList = new MockClassList();
  clientWidth = 800;
  clientHeight = 500;
  scrollTop = 0;
  width = 800;
  height = 500;
  private _text = '';
  private _innerHTML = '';
  private _capturedPointers = new Set<number>();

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
    return this._text;
  }
  set textContent(val: string) {
    this._text = String(val ?? '');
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

  append(...nodes: MockElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  appendChild(node: MockElement): MockElement {
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  removeChild(node: MockElement): MockElement {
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

  setPointerCapture(id: number): void {
    this._capturedPointers.add(id);
  }

  hasPointerCapture(id: number): boolean {
    return this._capturedPointers.has(id);
  }

  releasePointerCapture(id: number): void {
    this._capturedPointers.delete(id);
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  getContext(type: string): Record<string, unknown> | null {
    if (type !== '2d') return null;
    const noop = () => {};
    return {
      save: noop,
      restore: noop,
      setTransform: noop,
      scale: noop,
      translate: noop,
      clearRect: noop,
      fillRect: noop,
      strokeRect: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      arc: noop,
      ellipse: noop,
      quadraticCurveTo: noop,
      bezierCurveTo: noop,
      fill: noop,
      stroke: noop,
      fillText: noop,
      strokeText: noop,
      setLineDash: noop,
      roundRect: noop,
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      measureText: (s: string) => ({ width: s.length * 6 }),
    };
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }

  querySelector(selector: string): MockElement | null {
    const testIdMatch = /^\[data-testid="([^"]+)"\]$/.exec(selector);
    if (testIdMatch) {
      return this.findBy((el) => el.getAttribute('data-testid') === testIdMatch[1]);
    }
    const idMatch = /^#(.+)$/.exec(selector);
    if (idMatch) {
      return this.findBy((el) => el.id === idMatch[1]);
    }
    const clsMatch = /^\.([a-zA-Z0-9_-]+)$/.exec(selector);
    if (clsMatch) {
      return this.findBy((el) => el.classList.contains(clsMatch[1]));
    }
    const dataAttrMatch = /^\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/.exec(selector);
    if (dataAttrMatch) {
      return this.findBy((el) => el.getAttribute(dataAttrMatch[1]) === dataAttrMatch[2]);
    }
    return null;
  }

  findBy(pred: (el: MockElement) => boolean): MockElement | null {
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

function installMockDom(viewportWidth: number, viewportHeight = 844): {
  win: MockElement & { innerWidth: number; innerHeight: number; devicePixelRatio: number };
  doc: MockElement & {
    head: MockElement;
    body: MockElement;
    activeElement: MockElement | null;
    visibilityState: string;
    createElement: (tag: string) => MockElement;
    getElementById: (id: string) => MockElement | null;
  };
  root: MockElement;
} {
  const head = new MockElement('head');
  const body = new MockElement('body');
  const root = new MockElement('div');
  root.id = 'editor-root';
  body.appendChild(root);

  const win = Object.assign(new MockElement('window'), {
    innerWidth: viewportWidth,
    innerHeight: viewportHeight,
    devicePixelRatio: 1,
  });

  const MockInputElement = class extends MockElement {};
  const MockTextAreaElement = class extends MockElement {};
  const MockSelectElement = class extends MockElement {};

  const doc = Object.assign(new MockElement('document'), {
    head,
    body,
    activeElement: null as MockElement | null,
    visibilityState: 'visible',
    createElement: (tag: string) => {
      const lower = tag.toLowerCase();
      if (lower === 'input') return new MockInputElement(tag);
      if (lower === 'textarea') return new MockTextAreaElement(tag);
      if (lower === 'select') return new MockSelectElement(tag);
      return new MockElement(tag);
    },
    getElementById: (id: string) => (id === 'editor-root' ? root : head.findBy((e) => e.id === id) || body.findBy((e) => e.id === id)),
  });

  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: doc });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, writable: true, value: MockElement });
  Object.defineProperty(globalThis, 'HTMLInputElement', { configurable: true, writable: true, value: MockInputElement });
  Object.defineProperty(globalThis, 'HTMLTextAreaElement', { configurable: true, writable: true, value: MockTextAreaElement });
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

  return { win, doc, root };
}

afterEach(() => {
  restoreGlobals();
});

describe('Showcase Course: Sunpetal Skyway (S-1)', () => {
  test('exists in STARTER_TEMPLATES with golden_hour lighting, 6 screens, and balanced Kishotenketsu pacing', () => {
    const tpl = STARTER_TEMPLATES.find((t) => t.id === 'sunpetal_skyway');
    expect(tpl).toBeDefined();
    expect(tpl!.name).toBe('Sunpetal Skyway');
    expect(tpl!.lighting).toBe('golden_hour');

    const lvl = tpl!.level;
    expect(lvl.id).toBe('custom_sunpetal_skyway');
    expect(lvl.name).toBe('Sunpetal Skyway');
    expect(lvl.phaseCode).toBe('S-1');
    expect(lvl.defaultLighting).toBe('golden_hour');
    expect(lvl.screen_count).toBe(6);

    // 4-Act Kishotenketsu entity variety
    expect(lvl.floor_gaps.length).toBeLessThanOrEqual(8);
    expect(lvl.floor_gaps.length).toBeGreaterThanOrEqual(3);
    expect(lvl.rails.length).toBeGreaterThanOrEqual(2);
    expect(lvl.bridges.length).toBeGreaterThanOrEqual(1);
    expect(lvl.float_platforms.some((f) => f.mode === 'RAIL')).toBe(true);
    expect(lvl.float_platforms.some((f) => f.mode === 'CRUMBLE')).toBe(true);
    expect(lvl.float_platforms.some((f) => f.mode === 'WONDER_WAVE')).toBe(true);
    expect(lvl.spiders.length).toBeGreaterThanOrEqual(1);
    expect(lvl.fish.length + lvl.faster_fish.length).toBeGreaterThanOrEqual(2);
    expect(lvl.wonder_flower).toBeTruthy();
    expect(lvl.wonder_seed).toBeTruthy();
    expect(lvl.wonder_coins?.length).toBe(3);
    expect(lvl.wonder_buds?.length).toBeGreaterThanOrEqual(3);
    expect(lvl.checkpoints.length).toBeGreaterThanOrEqual(2);
    expect(lvl.star_yellows.length).toBeGreaterThanOrEqual(1);
    expect(lvl.last_star).toBeTruthy();
    expect(lvl.last_star!.x).toBeGreaterThanOrEqual(5 * GAME_W);

    // Distinct valid rail_index references
    const usedRails = new Set<number>();
    for (const fp of lvl.float_platforms) {
      if (fp.mode === 'RAIL') {
        expect(fp.rail_index).toBeGreaterThanOrEqual(0);
        expect(fp.rail_index).toBeLessThan(lvl.rails.length);
        usedRails.add(fp.rail_index);
      }
    }
    for (const sb of lvl.spike_blocks) {
      expect(sb.rail_index).toBeGreaterThanOrEqual(0);
      expect(sb.rail_index).toBeLessThan(lvl.rails.length);
      usedRails.add(sb.rail_index);
    }
    expect(usedRails.size).toBe(lvl.rails.length);

    // Fish strictly inside floor_gaps
    for (const fish of [...lvl.fish, ...lvl.faster_fish]) {
      const inGap = lvl.floor_gaps.some((gx) => fish.x >= gx && fish.x <= gx + FLOOR_GAP_W);
      expect(inGap).toBe(true);
    }
  });

  test('validates with 0 errors, 0 overlaps, 0 reachability issues, and all-OK balance report', () => {
    const tpl = STARTER_TEMPLATES.find((t) => t.id === 'sunpetal_skyway')!;
    const phys = PhysicsWorld.createSync(tpl.level);
    try {
      const volRes = validateAndResolveWorldVolumes(tpl.level, phys);
      expect(volRes.overlaps).toEqual([]);
      expect(volRes.reachabilityIssues).toEqual([]);
      expect(volRes.adjustments).toEqual([]);
    } finally {
      phys.dispose();
    }

    const store = new EditorStore();
    expect(store.loadTemplate('sunpetal_skyway')).toBe(true);
    const val = store.runValidationNow();
    expect(val.issues).toEqual([]);
    expect(val.scoreLabel).toBe('Play-Ready (0 issues)');

    // Check screen pacing across all 6 screens (0..2400px)
    expect(store.analytics.screenIntensity.length).toBe(6);
    for (const intensity of store.analytics.screenIntensity) {
      expect(intensity).toBeGreaterThan(0);
    }

    // Check full Course Balance Report passes cleanly
    const balance = store.computeBalanceReport();
    expect(balance.length).toBeGreaterThanOrEqual(5);
    expect(balance.every((item) => item.status === 'ok')).toBe(true);
  });

  test('survives lossless encodeLevelShareCodeSync / decodeLevelShareCodeSync & async share round-trips', async () => {
    const tpl = STARTER_TEMPLATES.find((t) => t.id === 'sunpetal_skyway')!;
    const syncCode = encodeLevelShareCodeSync(tpl.level);
    expect(syncCode.startsWith('smw1.')).toBe(true);
    const decodedSync = decodeLevelShareCodeSync(syncCode);
    expect(decodedSync).toEqual(tpl.level);

    const asyncCode = await encodeLevelShareCode(tpl.level);
    expect(asyncCode.startsWith('smw1z.')).toBe(true);
    const decodedAsync = await decodeLevelShareCode(asyncCode);
    expect(decodedAsync).toEqual(tpl.level);
  });
});

describe('Responsive Mobile (390x844) & Tablet (768x1024) Drawers + Layout', () => {
  test('drawer helper auto-collapses < 1024px, keeps desktop >= 1024px open, and enforces scrim + mutual exclusion', () => {
    expect(DRAWER_BREAKPOINT_PX).toBe(1120);
    expect(COMPACT_DRAWER_BREAKPOINT_PX).toBe(1024);
    expect(STACKED_SPLIT_BREAKPOINT_PX).toBe(768);

    // Auto-collapse below 1024px (mobile 390 & tablet portrait 768)
    expect(computeInitialDrawerState(390)).toEqual({ leftCollapsed: true, rightCollapsed: true });
    expect(computeInitialDrawerState(768)).toEqual({ leftCollapsed: true, rightCollapsed: true });
    expect(computeInitialDrawerState(1023)).toEqual({ leftCollapsed: true, rightCollapsed: true });

    // Preserve desktop split defaults >= 1024px
    expect(computeInitialDrawerState(1024)).toEqual({ leftCollapsed: false, rightCollapsed: false });
    expect(computeInitialDrawerState(1440)).toEqual({ leftCollapsed: false, rightCollapsed: false });

    // Mutual exclusion & scrim on 390px mobile
    let state = computeInitialDrawerState(390);
    let next = resolveNextDrawerState(state, 'left', 390);
    expect(next).toEqual({ leftCollapsed: false, rightCollapsed: true, showScrim: true });

    // Opening right automatically closes left on < 1024px
    next = resolveNextDrawerState(next, 'right', 390);
    expect(next).toEqual({ leftCollapsed: true, rightCollapsed: false, showScrim: true });

    // Clicking scrim closes all open drawers
    next = resolveNextDrawerState(next, 'close', 390);
    expect(next).toEqual({ leftCollapsed: true, rightCollapsed: true, showScrim: false });

    // Same mutual exclusion on 768px tablet portrait
    const tabletLeft = resolveNextDrawerState(computeInitialDrawerState(768), 'left', 768);
    expect(tabletLeft).toEqual({ leftCollapsed: false, rightCollapsed: true, showScrim: true });
    const tabletRight = resolveNextDrawerState(tabletLeft, 'right', 768);
    expect(tabletRight).toEqual({ leftCollapsed: true, rightCollapsed: false, showScrim: true });

    // Desktop >= 1120px never shows backdrop scrim
    const desktopNext = resolveNextDrawerState(computeInitialDrawerState(1440), 'left', 1440);
    expect(desktopNext).toEqual({ leftCollapsed: true, rightCollapsed: false, showScrim: false });
  });

  test('StudioChrome mounts collapsed drawers, scrim dismissal, and aria-expanded on 390px mobile & 768px tablet', () => {
    const createStubActions = () => ({
      onViewModeChange: () => {},
      onStartPlaytest: () => {},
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
      onCopyPlayLink: async () => '',
      onCopyEditorLink: async () => '',
      onCopyShareCode: async () => '',
      onBuildShareLinks: async () => ({ playUrl: '', editorUrl: '', code: '' }),
      onCaptureThumbnail: () => undefined,
    });

    // 1. Mobile 390x844
    const mobileEnv = installMockDom(390, 844);
    const mobileStore = new EditorStore();
    const mobileChrome = new StudioChrome(
      mobileEnv.root as unknown as HTMLElement,
      mobileStore,
      createStubActions(),
    );

    const leftRail = mobileEnv.root.querySelector('[data-testid="left-rail"]')!;
    const rightRail = mobileEnv.root.querySelector('[data-testid="right-rail"]')!;
    const scrim = mobileEnv.root.querySelector('[data-testid="drawer-scrim"]')!;
    const leftBtn = mobileEnv.root.querySelector('[data-testid="btn-toggle-left-rail"]')!;
    const rightBtn = mobileEnv.root.querySelector('[data-testid="btn-toggle-right-rail"]')!;

    expect(leftRail.classList.contains('collapsed')).toBe(true);
    expect(rightRail.classList.contains('collapsed')).toBe(true);
    expect(scrim.classList.contains('hidden')).toBe(true);
    expect(leftBtn.getAttribute('aria-expanded')).toBe('false');
    expect(rightBtn.getAttribute('aria-expanded')).toBe('false');

    // Open left drawer -> scrim appears, aria-expanded="true"
    leftBtn.click();
    expect(leftRail.classList.contains('collapsed')).toBe(false);
    expect(rightRail.classList.contains('collapsed')).toBe(true);
    expect(scrim.classList.contains('hidden')).toBe(false);
    expect(leftBtn.getAttribute('aria-expanded')).toBe('true');

    // Open right drawer -> left closes automatically, right opens, scrim remains visible
    rightBtn.click();
    expect(leftRail.classList.contains('collapsed')).toBe(true);
    expect(rightRail.classList.contains('collapsed')).toBe(false);
    expect(scrim.classList.contains('hidden')).toBe(false);
    expect(leftBtn.getAttribute('aria-expanded')).toBe('false');
    expect(rightBtn.getAttribute('aria-expanded')).toBe('true');

    // Click scrim -> closes right drawer and hides scrim
    scrim.click();
    expect(leftRail.classList.contains('collapsed')).toBe(true);
    expect(rightRail.classList.contains('collapsed')).toBe(true);
    expect(scrim.classList.contains('hidden')).toBe(true);
    expect(rightBtn.getAttribute('aria-expanded')).toBe('false');

    mobileChrome.dispose();
    restoreGlobals();

    // 2. Desktop 1440x900 preserves open split defaults
    const desktopEnv = installMockDom(1440, 900);
    const desktopStore = new EditorStore();
    const desktopChrome = new StudioChrome(
      desktopEnv.root as unknown as HTMLElement,
      desktopStore,
      createStubActions(),
    );
    expect(desktopEnv.root.querySelector('[data-testid="left-rail"]')!.classList.contains('collapsed')).toBe(false);
    expect(desktopEnv.root.querySelector('[data-testid="right-rail"]')!.classList.contains('collapsed')).toBe(false);
    expect(desktopEnv.root.querySelector('[data-testid="drawer-scrim"]')!.classList.contains('hidden')).toBe(true);
    expect(desktopEnv.root.querySelector('[data-testid="btn-toggle-left-rail"]')!.getAttribute('aria-expanded')).toBe('true');
    expect(desktopEnv.root.querySelector('[data-testid="btn-toggle-right-rail"]')!.getAttribute('aria-expanded')).toBe('true');
    desktopChrome.dispose();
  });

  test('editor.css enforces drawer scrim, vertical split stacking < 768px, >= 36px drawer taps, and 390px modal bounds', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/editor/editor.css'), 'utf8');
    expect(css).toContain('.smw-drawer-scrim');
    expect(css).toContain('@media (max-width: 767px)');
    expect(css).toContain('flex-direction: column');
    expect(css).toContain('max-width: calc(100vw - 16px)');
    expect(css).toContain('overscroll-behavior: none');
    expect(css).toContain('width: 38px');
    expect(css).toContain('width: 40px');
  });
});

describe('BlueprintCanvas Touch Pinch-Zoom & Pan Hardening', () => {
  test('supports 2-finger pinch-zoom + pan within [MIN_ZOOM, MAX_ZOOM] and cleans up pointercancel/lostpointercapture', () => {
    const env = installMockDom(390, 844);
    const container = new MockElement('div');
    container.clientWidth = 390;
    container.clientHeight = 520;
    env.root.appendChild(container);

    const store = new EditorStore();
    store.loadTemplate('sunpetal_skyway');
    const blueprint = new BlueprintCanvas(container as unknown as HTMLElement, store);

    expect(blueprint.canvas.style.touchAction).toBe('none');
    expect(blueprint.canvas.style.overscrollBehavior).toBe('none');

    // 1. Two-finger pinch spread zooms in smoothly
    blueprint.setZoom(1.0);
    const startZoom = blueprint.getZoom();
    blueprint.canvas.dispatchEvent({
      type: 'pointerdown',
      pointerId: 11,
      pointerType: 'touch',
      button: 0,
      clientX: 150,
      clientY: 250,
    });
    blueprint.canvas.dispatchEvent({
      type: 'pointerdown',
      pointerId: 12,
      pointerType: 'touch',
      button: 0,
      clientX: 250,
      clientY: 250,
    });
    expect(blueprint.getTouchGestureState().activeTouchCount).toBe(2);
    expect(blueprint.getTouchGestureState().isPinching).toBe(true);

    // Spread fingers from 100px -> 160px and pan midpoint right by 20px
    blueprint.canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 11,
      pointerType: 'touch',
      clientX: 140,
      clientY: 250,
    });
    blueprint.canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 12,
      pointerType: 'touch',
      clientX: 300,
      clientY: 250,
    });
    expect(blueprint.getZoom()).toBeGreaterThan(startZoom);
    expect(blueprint.getZoom()).toBeLessThanOrEqual(MAX_ZOOM);

    // Extreme spread clamps cleanly at MAX_ZOOM while pan still updates camera
    for (let i = 0; i < 6; i++) {
      blueprint.canvas.dispatchEvent({
        type: 'pointermove',
        pointerId: 11,
        pointerType: 'touch',
        clientX: 100 - i * 10,
        clientY: 250,
      });
      blueprint.canvas.dispatchEvent({
        type: 'pointermove',
        pointerId: 12,
        pointerType: 'touch',
        clientX: 300 + i * 25,
        clientY: 250,
      });
    }
    expect(blueprint.getZoom()).toBe(MAX_ZOOM);

    const camBeforeClampedPan = blueprint.getTouchGestureState().camX;
    // Pan both fingers right by +60px while zoom stays clamped at MAX_ZOOM
    blueprint.canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 11,
      pointerType: 'touch',
      clientX: 110,
      clientY: 250,
    });
    blueprint.canvas.dispatchEvent({
      type: 'pointermove',
      pointerId: 12,
      pointerType: 'touch',
      clientX: 485,
      clientY: 250,
    });
    expect(blueprint.getZoom()).toBe(MAX_ZOOM);
    expect(blueprint.getTouchGestureState().camX).toBeLessThan(camBeforeClampedPan);

    // Extreme pinch-in clamps cleanly at MIN_ZOOM
    for (let i = 0; i < 10; i++) {
      blueprint.canvas.dispatchEvent({
        type: 'pointermove',
        pointerId: 11,
        pointerType: 'touch',
        clientX: 180 + i * 1,
        clientY: 250,
      });
      blueprint.canvas.dispatchEvent({
        type: 'pointermove',
        pointerId: 12,
        pointerType: 'touch',
        clientX: 320 - i * 12,
        clientY: 250,
      });
    }
    expect(blueprint.getZoom()).toBeGreaterThanOrEqual(MIN_ZOOM);

    // 2. pointercancel + lostpointercapture release ALL stuck touch pointers cleanly
    env.win.dispatchEvent({
      type: 'pointercancel',
      pointerId: 11,
      pointerType: 'touch',
    });
    blueprint.canvas.dispatchEvent({
      type: 'lostpointercapture',
      pointerId: 12,
      pointerType: 'touch',
    });
    expect(blueprint.getTouchGestureState().activeTouchCount).toBe(0);
    expect(blueprint.getTouchGestureState().isPinching).toBe(false);

    // 3. Single-finger tap placement works immediately after pointercancel/lostpointercapture
    store.setTool('place');
    store.setActiveBrushKind('coin');
    const coinsBefore = store.level.coins.length;
    blueprint.canvas.dispatchEvent({
      type: 'pointerdown',
      pointerId: 21,
      pointerType: 'touch',
      button: 0,
      clientX: 200,
      clientY: 160,
    });
    env.win.dispatchEvent({
      type: 'pointerup',
      pointerId: 21,
      pointerType: 'touch',
      button: 0,
      clientX: 200,
      clientY: 160,
    });
    expect(store.level.coins.length).toBe(coinsBefore + 1);
    expect(blueprint.getTouchGestureState().activeTouchCount).toBe(0);

    // 4. Aborted single-finger placement cancelled by pointercancel leaves coin count unchanged
    blueprint.canvas.dispatchEvent({
      type: 'pointerdown',
      pointerId: 22,
      pointerType: 'touch',
      button: 0,
      clientX: 240,
      clientY: 160,
    });
    expect(store.level.coins.length).toBe(coinsBefore + 2);
    env.win.dispatchEvent({
      type: 'pointercancel',
      pointerId: 22,
      pointerType: 'touch',
    });
    expect(store.level.coins.length).toBe(coinsBefore + 1);
    expect(blueprint.getTouchGestureState().activeTouchCount).toBe(0);

    blueprint.dispose();
  });
});
