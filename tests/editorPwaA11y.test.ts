import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import { StudioChrome, type StudioHostActions } from '../src/editor/chrome';
import { EditorStore } from '../src/editor/state';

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

const PENDING_RAF_TIMERS = new Set<ReturnType<typeof setTimeout>>();

function clearPendingMockRafTimers(): void {
  for (const timer of PENDING_RAF_TIMERS) {
    clearTimeout(timer);
  }
  PENDING_RAF_TIMERS.clear();
}

function restoreGlobals(): void {
  clearPendingMockRafTimers();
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

class MockFocusElement {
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
  children: MockFocusElement[] = [];
  parentElement: MockFocusElement | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(e: unknown) => void>>();
  classList = new MockClassList();
  clientWidth = 1280;
  clientHeight = 720;
  scrollTop = 0;
  private _text = '';
  private _innerHTML = '';
  private _ownerDoc: { activeElement: MockFocusElement | null };

  constructor(tagName: string, ownerDoc: { activeElement: MockFocusElement | null }) {
    this.tagName = tagName.toUpperCase();
    this._ownerDoc = ownerDoc;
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

  append(...nodes: MockFocusElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  appendChild(node: MockFocusElement): MockFocusElement {
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  removeChild(node: MockFocusElement): MockFocusElement {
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
    if (k === 'disabled') this.disabled = true;
    if (k === 'type') this.type = String(v);
    if (k === 'href') this.href = String(v);
  }

  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  hasAttribute(k: string): boolean {
    return this.attributes.has(k);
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

  focus(): void {
    this._ownerDoc.activeElement = this;
  }

  blur(): void {
    if (this._ownerDoc.activeElement === this) {
      this._ownerDoc.activeElement = null;
    }
  }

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

  querySelector(selector: string): MockFocusElement | null {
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
    return null;
  }

  querySelectorAll(selector: string): MockFocusElement[] {
    const out: MockFocusElement[] = [];
    const match = (el: MockFocusElement): boolean => {
      const clsMatch = /^\.([a-zA-Z0-9_-]+)$/.exec(selector);
      if (clsMatch) return el.classList.contains(clsMatch[1]);
      const testIdMatch = /^\[data-testid="([^"]+)"\]$/.exec(selector);
      if (testIdMatch) return el.getAttribute('data-testid') === testIdMatch[1];
      const tagMatch = /^([a-zA-Z0-9]+)$/.exec(selector);
      if (tagMatch) return el.tagName === tagMatch[1].toUpperCase();
      return false;
    };
    const walk = (node: MockFocusElement) => {
      for (const c of node.children) {
        if (match(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  findBy(pred: (el: MockFocusElement) => boolean): MockFocusElement | null {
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

function installFocusMockDom(viewportWidth = 1440, viewportHeight = 900) {
  clearPendingMockRafTimers();
  const docState: { activeElement: MockFocusElement | null } = { activeElement: null };
  const head = new MockFocusElement('head', docState);
  const body = new MockFocusElement('body', docState);
  const documentElement = new MockFocusElement('html', docState);
  const root = new MockFocusElement('div', docState);
  root.id = 'editor-root';
  body.appendChild(root);

  const win = Object.assign(new MockFocusElement('window', docState), {
    innerWidth: viewportWidth,
    innerHeight: viewportHeight,
    devicePixelRatio: 1,
  });

  const doc = Object.assign(new MockFocusElement('document', docState), {
    head,
    body,
    documentElement,
    visibilityState: 'visible',
    createElement: (tag: string) => new MockFocusElement(tag, docState),
    getElementById: (id: string) => body.findBy((el) => el.id === id) ?? head.findBy((el) => el.id === id),
  }) as MockFocusElement & {
    head: MockFocusElement;
    body: MockFocusElement;
    documentElement: MockFocusElement;
    visibilityState: string;
    createElement: (tag: string) => MockFocusElement;
    getElementById: (id: string) => MockFocusElement | null;
    activeElement: MockFocusElement | null;
  };
  Object.defineProperty(doc, 'activeElement', {
    get: () => docState.activeElement,
    set: (v: MockFocusElement | null) => {
      docState.activeElement = v;
    },
    configurable: true,
  });

  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: MockFocusElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLInputElement', { value: MockFocusElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLTextAreaElement', {
    value: MockFocusElement,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'HTMLSelectElement', { value: MockFocusElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    value: (cb: FrameRequestCallback) => {
      const timer = setTimeout(() => {
        PENDING_RAF_TIMERS.delete(timer);
        cb(Date.now());
      }, 0);
      PENDING_RAF_TIMERS.add(timer);
      return timer as unknown as number;
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    value: (id: number) => {
      const timer = id as unknown as ReturnType<typeof setTimeout>;
      PENDING_RAF_TIMERS.delete(timer);
      clearTimeout(timer);
    },
    configurable: true,
    writable: true,
  });

  return { win, doc, root };
}

function createStubActions(): StudioHostActions {
  return {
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
    onBuildShareLinks: async () => ({ playUrl: 'https://example.test/?level=smw1.demo', editorUrl: '', code: '' }),
    onCaptureThumbnail: () => undefined,
  };
}

afterEach(() => {
  restoreGlobals();
});

describe('Wave 8: Offline Installable Studio PWA Integrity', () => {
  test('editor/index.html includes manifest link and mobile/Apple PWA meta tags while preserving required markers', () => {
    const html = fs.readFileSync(path.join(ROOT, 'editor/index.html'), 'utf8');
    expect(html).toContain('<link rel="manifest" href="../manifest.webmanifest" />');
    expect(html).toContain('<meta name="mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />');
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Mango Studio" />');

    // Existing assertions preserved
    expect(html).toContain('Super Mango Whimsy Studio — 3D Diorama Level Editor');
    expect(html).toContain('../fonts/fredoka-latin.woff2');
    expect(html).toContain('../ui/icon_192.png');
    expect(html).toContain('../ui/icon_512.png');
    expect(html).toContain('id="editor-root"');
    expect(html).toContain('/src/editor/main.ts');
  });

  test('public/manifest.webmanifest is valid JSON with Open Level Studio & Play World 1 shortcuts', () => {
    const raw = fs.readFileSync(path.join(ROOT, 'public/manifest.webmanifest'), 'utf8');
    const manifest = JSON.parse(raw) as {
      name: string;
      start_url: string;
      scope: string;
      icons: Array<{ src: string }>;
      screenshots: Array<{ src: string }>;
      shortcuts: Array<{ name: string; url: string; icons: Array<{ src: string; sizes?: string }> }>;
    };

    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(4);
    expect(manifest.screenshots.length).toBeGreaterThanOrEqual(1);

    expect(Array.isArray(manifest.shortcuts)).toBe(true);
    expect(manifest.shortcuts.length).toBe(2);

    const studioShortcut = manifest.shortcuts.find((s) => s.url === './editor/');
    const gameShortcut = manifest.shortcuts.find((s) => s.url === './');
    expect(studioShortcut).toBeDefined();
    expect(studioShortcut?.name).toBe('Open Level Studio');
    expect(studioShortcut?.icons?.[0]?.src).toBe('./ui/icon_192.png');

    expect(gameShortcut).toBeDefined();
    expect(gameShortcut?.name).toBe('Play World 1');
    expect(gameShortcut?.icons?.[0]?.src).toBe('./ui/icon_192.png');
  });

  test('public/sw.js warms core assets, supports CACHE_URLS warming, caches .webmanifest, and isolates /editor/ offline navigation', async () => {
    const swSrc = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
    expect(swSrc).toContain("const CACHE_NAME = 'super-mango-whimsy-__BUILD_HASH__';");
    expect(swSrc).toContain("'./editor/'");
    expect(swSrc).toContain("'./editor/index.html'");
    expect(swSrc).toContain("isEditorNav ? './editor/index.html' : './index.html'");
    expect(swSrc).toContain("'./ui/super_mango_whimsy_logo.webp'");
    expect(swSrc).toContain("'./ui/icon_192.png'");
    expect(swSrc).toMatch(/webmanifest\)\$\/i/);
    expect(swSrc).toContain("type !== 'CACHE_URLS'");

    // Execute sw.js against an in-memory CacheStorage + ServiceWorkerGlobalScope mock
    const listeners = new Map<string, Array<(evt: unknown) => void>>();
    const cacheStores = new Map<string, Map<string, Response>>();
    const addedUrls: string[] = [];
    const scopeUrl = 'https://jonathanperis.dev/super-mango-whimsy/';

    const makeCache = (name: string) => {
      if (!cacheStores.has(name)) cacheStores.set(name, new Map());
      const store = cacheStores.get(name)!;
      const toKey = (reqOrUrl: string | Request) =>
        new URL(typeof reqOrUrl === 'string' ? reqOrUrl : reqOrUrl.url, scopeUrl).href;
      return {
        async add(url: string) {
          return this.addAll([url]);
        },
        async addAll(urls: string[]) {
          for (const raw of urls) {
            const href = toKey(raw);
            if (href.includes('broken.js')) {
              throw new Error('404 simulated failure');
            }
            addedUrls.push(href);
            store.set(href, new Response(`cached:${href}`, { status: 200 }));
          }
        },
        async put(reqOrUrl: string | Request, res: Response) {
          store.set(toKey(reqOrUrl), res);
        },
        async match(reqOrUrl: string | Request, opts?: { ignoreSearch?: boolean }) {
          const u = new URL(toKey(reqOrUrl));
          if (opts?.ignoreSearch) {
            u.search = '';
            for (const [k, v] of store.entries()) {
              const ku = new URL(k);
              ku.search = '';
              if (ku.href === u.href) return v;
            }
          }
          return store.get(u.href);
        },
      };
    };

    const mockCaches = {
      open: async (name: string) => makeCache(name),
      keys: async () => Array.from(cacheStores.keys()),
      delete: async (name: string) => cacheStores.delete(name),
    };

    const mockSelf = {
      location: new URL('https://jonathanperis.dev/super-mango-whimsy/sw.js'),
      registration: { scope: scopeUrl },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
      addEventListener: (type: string, fn: (evt: unknown) => void) => {
        const arr = listeners.get(type) ?? [];
        arr.push(fn);
        listeners.set(type, arr);
      },
    };

    const runSw = new Function('self', 'caches', 'fetch', 'Request', swSrc);
    runSw(
      mockSelf,
      mockCaches,
      async () => {
        throw new Error('offline');
      },
      class MockRequest {
        url: string;
        constructor(url: string) {
          this.url = url;
        }
      },
    );

    // 1. Install warms CORE_ASSETS including logo & icon_192 + both ./index.html and ./editor/index.html
    const installWait: Promise<unknown>[] = [];
    for (const fn of listeners.get('install') ?? []) {
      fn({ waitUntil: (p: Promise<unknown>) => installWait.push(p) });
    }
    await Promise.all(installWait);

    const cacheMap = cacheStores.get('super-mango-whimsy-__BUILD_HASH__')!;
    expect(cacheMap.has(`${scopeUrl}ui/super_mango_whimsy_logo.webp`)).toBe(true);
    expect(cacheMap.has(`${scopeUrl}ui/icon_192.png`)).toBe(true);
    expect(cacheMap.has(`${scopeUrl}editor/index.html`)).toBe(true);
    expect(cacheMap.has(`${scopeUrl}index.html`)).toBe(true);

    // 2. CACHE_URLS message caches same-origin GET URLs safely and skips foreign / shot= / failing URLs
    const msgWait: Promise<unknown>[] = [];
    for (const fn of listeners.get('message') ?? []) {
      fn({
        data: {
          type: 'CACHE_URLS',
          urls: [
            '/super-mango-whimsy/assets/editor-abc.js',
            'https://evil.example/payload.js',
            '/super-mango-whimsy/editor/?shot=1',
            '/super-mango-whimsy/assets/broken.js',
            '../manifest.webmanifest',
          ],
        },
        waitUntil: (p: Promise<unknown>) => msgWait.push(p),
      });
    }
    await Promise.all(msgWait);
    expect(cacheMap.has('https://jonathanperis.dev/super-mango-whimsy/assets/editor-abc.js')).toBe(true);
    expect(cacheMap.has('https://evil.example/payload.js')).toBe(false);
    expect(addedUrls.some((u) => u.includes('shot=1'))).toBe(false);

    // 3. Offline navigation to /super-mango-whimsy/editor/?level=smw1.xyz returns isolated ./editor/index.html
    await cacheMap.set(`${scopeUrl}editor/index.html`, new Response('STUDIO_SHELL_HTML', { status: 200 }));
    await cacheMap.set(`${scopeUrl}index.html`, new Response('GAME_SHELL_HTML', { status: 200 }));

    let editorRespPromise: Promise<Response> | null = null;
    for (const fn of listeners.get('fetch') ?? []) {
      fn({
        request: {
          method: 'GET',
          mode: 'navigate',
          url: 'https://jonathanperis.dev/super-mango-whimsy/editor/?level=smw1.demo',
        },
        respondWith: (p: Promise<Response>) => {
          editorRespPromise = p;
        },
      });
    }
    const editorRes = await editorRespPromise!;
    expect(await editorRes.text()).toBe('STUDIO_SHELL_HTML');

    // Offline navigation to /super-mango-whimsy/?level=smw1.xyz returns isolated ./index.html
    let gameRespPromise: Promise<Response> | null = null;
    for (const fn of listeners.get('fetch') ?? []) {
      fn({
        request: {
          method: 'GET',
          mode: 'navigate',
          url: 'https://jonathanperis.dev/super-mango-whimsy/?level=smw1.demo',
        },
        respondWith: (p: Promise<Response>) => {
          gameRespPromise = p;
        },
      });
    }
    const gameRes = await gameRespPromise!;
    expect(await gameRes.text()).toBe('GAME_SHELL_HTML');
  });

  test('src/editor/main.ts registers ../sw.js cleanly, warms loaded Studio URLs, and exposes getPwaStatus()', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'src/editor/main.ts'), 'utf8');
    expect(mainSrc).toContain("navigator.serviceWorker\n      .register('../sw.js', { scope: '../' })");
    expect(mainSrc).toContain("postMessage({ type: 'CACHE_URLS', urls })");
    expect(mainSrc).toContain('getPwaStatus: () => getPwaStatus()');
    expect(mainSrc).toContain('hasManifestLink');
    expect(mainSrc).toContain('manifestHref');
    expect(mainSrc).toContain('swSupported');
    expect(mainSrc).toContain('swControlled');
    expect(mainSrc).toContain('swScope');
  });
});

describe('Wave 8: Visual HUD Polish & ARIA Focus-Trap Accessibility', () => {
  test('StudioChrome toggles .has-rulers, separates .smw-3d-preset-dock, hides 3D HUD during playtest, and manages modal ARIA + focus trap', () => {
    const { win, doc, root } = installFocusMockDom(1440, 900);
    const store = new EditorStore();
    const chrome = new StudioChrome(root as unknown as HTMLElement, store, createStubActions());
    try {
      // 1. Fix 1: .has-rulers on 2D pane starts true and toggles cleanly
      const pane2d = root.querySelector('.smw-2d-pane')!;
      const rulersBtn = root.querySelector('[data-testid="btn-toggle-rulers"]')!;
      expect(pane2d).toBeTruthy();
      expect(pane2d.classList.contains('smw-pane-2d')).toBe(true);
      expect(pane2d.classList.contains('has-rulers')).toBe(true);
      expect(rulersBtn.getAttribute('aria-pressed')).toBe('true');

      rulersBtn.click();
      expect(pane2d.classList.contains('has-rulers')).toBe(false);
      expect(rulersBtn.getAttribute('aria-pressed')).toBe('false');

      chrome.setRulersVisible(true);
      expect(pane2d.classList.contains('has-rulers')).toBe(true);
      expect(rulersBtn.getAttribute('aria-pressed')).toBe('true');

      // 2. Fix 2: Camera preset group lives inside .smw-3d-preset-dock, separate from .smw-3d-overlay
      const pane3d = root.querySelector('.smw-3d-pane')!;
      const overlay3d = pane3d.querySelector('.smw-3d-overlay')!;
      const dock3d = pane3d.querySelector('.smw-3d-preset-dock')!;
      const camGroup = dock3d.querySelector('[data-testid="cam-preset-group"]')!;
      expect(overlay3d).toBeTruthy();
      expect(dock3d).toBeTruthy();
      expect(camGroup).toBeTruthy();
      expect(overlay3d.querySelector('[data-testid="cam-preset-group"]')).toBeNull();
      expect(overlay3d.querySelector('[data-testid="status-3d-pill"]')).toBeTruthy();
      expect(overlay3d.querySelector('[data-testid="select-3d-mood"]')).toBeTruthy();
      expect(overlay3d.querySelector('[data-testid="btn-3d-wonder-preview"]')).toBeTruthy();

      // 3. Fix 3: setPlaytestState toggles .is-playing on stage & 3D pane
      const splitStage = root.querySelector('[data-testid="split-stage"]')!;
      chrome.setPlaytestState(true, { hearts: 3, coins: 0, timeSec: 0, xPx: 64, yPx: 252, wonder: false });
      expect(splitStage.classList.contains('is-playing')).toBe(true);
      expect(pane3d.classList.contains('is-playing')).toBe(true);
      chrome.setPlaytestState(false);
      expect(splitStage.classList.contains('is-playing')).toBe(false);
      expect(pane3d.classList.contains('is-playing')).toBe(false);

      // 4. ARIA attributes on view mode, tools, guides, history timeline, creator lock overlay
      expect(root.querySelector('[data-testid="view-mode-split"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(root.querySelector('[data-testid="view-mode-2d"]')?.getAttribute('aria-pressed')).toBe('false');
      chrome.setViewMode('3d');
      expect(root.querySelector('[data-testid="view-mode-3d"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(root.querySelector('[data-testid="view-mode-split"]')?.getAttribute('aria-pressed')).toBe('false');

      expect(root.querySelector('[data-testid="tool-select"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(root.querySelector('[data-testid="btn-smart-guides"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(root.querySelector('[data-testid="history-timeline-popover"]')?.getAttribute('role')).toBe('dialog');
      const lockOverlay = root.querySelector('[data-testid="creator-lock-overlay"]')!;
      expect(lockOverlay.getAttribute('role')).toBe('dialog');
      expect(lockOverlay.getAttribute('aria-modal')).toBe('true');
      expect(lockOverlay.getAttribute('aria-labelledby')).toBe('smw-creator-lock-title');

      const historyBtn = root.querySelector('[data-testid="btn-history-timeline"]')!;
      expect(historyBtn.getAttribute('aria-expanded')).toBe('false');
      historyBtn.click();
      expect(historyBtn.getAttribute('aria-expanded')).toBe('true');
      win.dispatchEvent({ type: 'keydown', key: 'Escape' });
      expect(historyBtn.getAttribute('aria-expanded')).toBe('false');

      // 5. Modal ARIA + focus capture + Tab/Shift+Tab trap + Escape/Close focus restoration
      const shortcutsTrigger = root.querySelector('[data-testid="btn-shortcuts"]')!;
      shortcutsTrigger.focus();
      expect(doc.activeElement).toBe(shortcutsTrigger);

      chrome.openModal('shortcuts');
      const modal = root.querySelector('[data-testid="modal-shortcuts"]')!;
      const closeBtn = modal.querySelector('[data-testid="modal-close"]')!;
      const titleId = modal.getAttribute('aria-labelledby')!;
      expect(modal.getAttribute('role')).toBe('dialog');
      expect(modal.getAttribute('aria-modal')).toBe('true');
      expect(titleId).toMatch(/^smw-modal-title-\d+$/);
      expect(modal.querySelector(`#${titleId}`)?.textContent).toContain('Shortcuts');
      expect(closeBtn.getAttribute('aria-label')).toBe('Close dialog');

      // Focus entered modal (close button)
      expect(doc.activeElement).toBe(closeBtn);

      // Shift+Tab from first focusable wraps to last focusable inside modal
      const modalButtons = modal.querySelectorAll('button');
      expect(modalButtons.length).toBeGreaterThan(1);
      const lastModalBtn = modalButtons[modalButtons.length - 1];
      win.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true });
      expect(doc.activeElement).toBe(lastModalBtn);

      // Tab from last focusable wraps back to first focusable (close button)
      win.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false });
      expect(doc.activeElement).toBe(closeBtn);

      // Escape closes modal and restores focus to trigger button
      win.dispatchEvent({ type: 'keydown', key: 'Escape' });
      expect(doc.activeElement).toBe(shortcutsTrigger);

      // Command palette focuses search input immediately and restores focus on close button click
      const paletteTrigger = root.querySelector('[data-testid="btn-open-palette"]')!;
      paletteTrigger.focus();
      chrome.openModal('palette');
      const paletteModal = root.querySelector('[data-testid="modal-palette"]')!;
      const paletteInput = paletteModal.querySelector('[data-testid="palette-search-input"]')!;
      expect(paletteModal.getAttribute('role')).toBe('dialog');
      expect(paletteModal.getAttribute('aria-modal')).toBe('true');
      expect(paletteModal.getAttribute('aria-labelledby')).toMatch(/^smw-modal-title-\d+$/);
      expect(doc.activeElement).toBe(paletteInput);

      paletteModal.querySelector('[data-testid="modal-close"]')!.click();
      expect(doc.activeElement).toBe(paletteTrigger);
      expect(PENDING_RAF_TIMERS.size).toBeGreaterThan(0);
    } finally {
      chrome.dispose();
    }
    expect(PENDING_RAF_TIMERS.size).toBe(0);
  });

  test('StudioChrome.dispose() cancels pending RAF resize/focus callbacks and guards against post-teardown ticks', async () => {
    const { win, root } = installFocusMockDom(1440, 900);
    let resizeCalls = 0;
    win.addEventListener('resize', () => {
      resizeCalls += 1;
    });

    const store = new EditorStore();
    const chrome = new StudioChrome(root as unknown as HTMLElement, store, createStubActions());
    try {
      chrome.setViewMode('2d');
      chrome.openModal('palette');
      expect(PENDING_RAF_TIMERS.size).toBeGreaterThan(0);
    } finally {
      chrome.dispose();
    }

    expect(PENDING_RAF_TIMERS.size).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(resizeCalls).toBe(0);

    // Even if an external harness omits cancelAnimationFrame and teardown deletes window,
    // any late-firing callback remains a safe no-op.
    const capturedCallbacks: FrameRequestCallback[] = [];
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      value: (cb: FrameRequestCallback) => {
        capturedCallbacks.push(cb);
        return capturedCallbacks.length;
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'cancelAnimationFrame', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const chrome2 = new StudioChrome(root as unknown as HTMLElement, store, createStubActions());
    try {
      chrome2.setViewMode('3d');
      chrome2.openModal('palette');
      expect(capturedCallbacks.length).toBeGreaterThan(0);
    } finally {
      chrome2.dispose();
    }

    restoreGlobals();
    expect(() => {
      for (const cb of capturedCallbacks) cb(Date.now());
    }).not.toThrow();
    expect(resizeCalls).toBe(0);
  });

  test('editor.css enforces focus-visible, .has-rulers offset, .smw-3d-preset-dock, and playtest HUD clearance', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/editor/editor.css'), 'utf8');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('outline: 2px solid var(--smw-cyan)');
    expect(css).toContain('outline-offset: 2px');
    expect(css).toContain('.smw-2d-pane.has-rulers .smw-2d-overlay');
    expect(css).toContain('top: 28px');
    expect(css).toContain('left: 34px');
    expect(css).toContain('.smw-2d-overlay');
    expect(css).toContain('top: 10px');
    expect(css).toContain('left: 10px');
    expect(css).toContain('.smw-3d-preset-dock');
    expect(css).toContain('bottom: 10px');
    expect(css).toContain('right: 10px');
    expect(css).toContain('z-index: 6');
    expect(css).toContain('.smw-3d-pane.is-playing .smw-3d-overlay');
    expect(css).toContain('.smw-3d-pane.is-playing .smw-3d-preset-dock');
    expect(css).toContain('pointer-events: none');
  });
});
