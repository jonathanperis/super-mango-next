import { afterEach, describe, expect, test } from 'bun:test';

import {
  CONTROLS_STORAGE_KEY,
  type ControlBindings,
  DEFAULT_CONTROL_BINDINGS,
  DEFAULT_DEAD_ZONE,
  INPUT_ACTIONS,
  cloneControlBindings,
  formatKeyCodeLabel,
  formatPadButtonLabel,
  isKeyBindingAllowed,
  isPadButtonAllowed,
  loadControlBindings,
  normalizeControlBindings,
  saveControlBindings,
  validateControlBindings,
} from '../src/core/inputBindings';
import { InputController } from '../src/core/input';
import { HudUI } from '../src/ui/hud';

const ORIG_GLOBALS = {
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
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

afterEach(() => {
  restoreGlobals();
});

class MockEl {
  tagName: string;
  id = '';
  href = '';
  type = '';
  value = '';
  min = '';
  max = '';
  step = '';
  checked = false;
  disabled = false;
  tabIndex = 0;
  draggable = false;
  title = '';
  alt = '';
  src = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(ev?: any) => void>>();
  children: MockEl[] = [];
  parentNode: MockEl | null = null;
  private _text = '';
  private _className = '';

  constructor(tagName: string) {
    this.tagName = tagName.toLowerCase();
  }

  get className(): string {
    return this._className;
  }

  set className(val: string) {
    this._className = val;
  }

  set innerHTML(_v: string) {
    this.children = [];
    this._text = '';
  }

  get innerHTML(): string {
    return this.children.map((c) => c.textContent).join('');
  }

  get textContent(): string {
    return this._text + this.children.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this.children = [];
    this._text = String(val ?? '');
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get isConnected(): boolean {
    return true;
  }

  classList = {
    contains: (cls: string) => this._className.split(/\s+/).filter(Boolean).includes(cls),
    add: (...classes: string[]) => {
      const set = new Set(this._className.split(/\s+/).filter(Boolean));
      for (const c of classes) if (c) set.add(c);
      this._className = Array.from(set).join(' ');
    },
    remove: (...classes: string[]) => {
      const rm = new Set(classes);
      this._className = this._className
        .split(/\s+/)
        .filter((c) => c && !rm.has(c))
        .join(' ');
    },
    toggle: (cls: string, force?: boolean) => {
      const has = this.classList.contains(cls);
      const want = typeof force === 'boolean' ? force : !has;
      if (want) this.classList.add(cls);
      else this.classList.remove(cls);
      return want;
    },
  };

  setAttribute(k: string, v: string): void {
    this.attributes.set(k, String(v));
  }

  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  appendChild(child: MockEl): MockEl {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: MockEl, ref: MockEl | null): MockEl {
    child.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }

  addEventListener(type: string, fn: (ev?: any) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(fn);
  }

  removeEventListener(type: string, fn: (ev?: any) => void): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  dispatch(type: string, ev: Record<string, any> = {}): void {
    const list = [...(this.listeners.get(type) ?? [])];
    for (const fn of list) {
      fn({ target: this, preventDefault() {}, stopPropagation() {}, ...ev });
    }
  }

  click(): void {
    this.dispatch('click');
  }

  focus(): void {}

  contains(el: MockEl | null): boolean {
    if (!el) return false;
    if (el === this) return true;
    return this.children.some((c) => c.contains(el));
  }

  closest(sel: string): MockEl | null {
    let cur: MockEl | null = this;
    const cls = sel.startsWith('.') ? sel.slice(1) : '';
    while (cur) {
      if (cls && cur.classList.contains(cls)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  find(pred: (el: MockEl) => boolean): MockEl | null {
    if (pred(this)) return this;
    for (const c of this.children) {
      const hit = c.find(pred);
      if (hit) return hit;
    }
    return null;
  }

  findByTestId(id: string): MockEl | null {
    return this.find((el) => el.getAttribute('data-testid') === id);
  }

  findByClass(cls: string): MockEl | null {
    return this.find((el) => el.classList.contains(cls));
  }

  querySelectorAll<T = MockEl>(_sel: string): T[] {
    return [];
  }
}

function installMockEnv() {
  const winListeners = new Map<string, Array<{ fn: (ev?: any) => void; capture: boolean }>>();
  const docListeners = new Map<string, Array<(ev?: any) => void>>();
  const storageMap = new Map<string, string>();
  const body = new MockEl('body');
  const root = new MockEl('div');
  body.appendChild(root);

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      location: { href: 'https://jonathanperis.dev/super-mango-whimsy/', pathname: '/super-mango-whimsy/' },
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
      },
      matchMedia: () => ({ matches: false }),
      addEventListener: (type: string, fn: (ev?: any) => void, capture = false) => {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type)!.push({ fn, capture: Boolean(capture) });
      },
      removeEventListener: (type: string, fn: (ev?: any) => void, capture = false) => {
        const arr = winListeners.get(type);
        if (!arr) return;
        const idx = arr.findIndex((item) => item.fn === fn && item.capture === Boolean(capture));
        if (idx >= 0) arr.splice(idx, 1);
      },
      dispatchWindow(type: string, ev: Record<string, any> = {}) {
        const arr = [...(winListeners.get(type) ?? [])];
        for (const item of arr) {
          item.fn({ preventDefault() {}, stopPropagation() {}, ...ev });
        }
      },
    },
  });

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: Object.assign(new MockEl('document'), {
      body,
      hidden: false,
      activeElement: null,
      createElement: (tag: string) => new MockEl(tag),
      createElementNS: (_ns: string, tag: string) => new MockEl(tag),
      addEventListener: (type: string, fn: (ev?: any) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type)!.push(fn);
      },
      removeEventListener: (type: string, fn: (ev?: any) => void) => {
        const arr = docListeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
    }),
  });

  Object.defineProperty(globalThis, 'HTMLElement', {
    configurable: true,
    writable: true,
    value: MockEl,
  });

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

  return { root, winListeners, storageMap };
}

function makeFakeGamepad(opts: {
  id?: string;
  connected?: boolean;
  axes?: number[];
  pressed?: number[];
}) {
  const buttons = Array.from({ length: 18 }, (_, i) => ({
    pressed: Boolean(opts.pressed?.includes(i)),
    touched: Boolean(opts.pressed?.includes(i)),
    value: opts.pressed?.includes(i) ? 1 : 0,
  }));
  return {
    id: opts.id ?? 'Xbox Wireless Controller',
    index: 0,
    connected: opts.connected ?? true,
    mapping: 'standard',
    axes: opts.axes ?? [0, 0, 0, 0],
    buttons,
    timestamp: 0,
  } as unknown as Gamepad;
}

describe('Input Bindings Schema, Validation & Persistence', () => {
  test('DEFAULT_CONTROL_BINDINGS matches C11 defaults and validation rejects reserved/duplicate bindings', () => {
    expect(DEFAULT_CONTROL_BINDINGS.keys).toEqual({
      left: 'KeyA',
      right: 'KeyD',
      up: 'KeyW',
      down: 'KeyS',
      jump: 'Space',
      run: 'ShiftLeft',
    });
    expect(DEFAULT_CONTROL_BINDINGS.buttons).toEqual({
      left: 14,
      right: 15,
      up: 12,
      down: 13,
      jump: 0,
      run: 5,
    });
    expect(DEFAULT_DEAD_ZONE).toBe(0.24);
    expect(validateControlBindings(cloneControlBindings(DEFAULT_CONTROL_BINDINGS))).toEqual({ ok: true });

    // Reserved keys rejected
    for (const k of [
      'Escape',
      'Tab',
      'Enter',
      'NumpadEnter',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'ShiftRight',
      'F1',
      'F12',
      'MetaLeft',
    ]) {
      expect(isKeyBindingAllowed(k)).toBe(false);
    }
    expect(isKeyBindingAllowed('KeyZ')).toBe(true);

    // Reserved gamepad buttons (Select=8, Start=9, Home=16) rejected
    expect(isPadButtonAllowed(8)).toBe(false);
    expect(isPadButtonAllowed(9)).toBe(false);
    expect(isPadButtonAllowed(16)).toBe(false);
    expect(isPadButtonAllowed(-1)).toBe(false);
    expect(isPadButtonAllowed(18)).toBe(false);
    for (const b of [0, 1, 2, 3, 4, 5, 6, 7, 10, 15, 17]) {
      expect(isPadButtonAllowed(b)).toBe(true);
    }

    // Duplicate key check reports conflict
    const dupKey = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
    dupKey.keys.jump = 'KeyA';
    const dupKeyRes = validateControlBindings(dupKey);
    expect(dupKeyRes.ok).toBe(false);
    if (!dupKeyRes.ok) {
      expect(dupKeyRes.reason).toBe('duplicate_key');
      expect(dupKeyRes.conflictAction).toBe('left');
    }

    // Duplicate gamepad button check
    const dupBtn = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
    dupBtn.buttons.run = 0;
    const dupBtnRes = validateControlBindings(dupBtn);
    expect(dupBtnRes.ok).toBe(false);
    if (!dupBtnRes.ok) {
      expect(dupBtnRes.reason).toBe('duplicate_button');
      expect(dupBtnRes.conflictAction).toBe('jump');
    }

    // Out-of-range deadZone rejected
    const badDz = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
    badDz.deadZone = 0.99;
    expect(validateControlBindings(badDz).ok).toBe(false);
  });

  test('normalizeControlBindings recovers from corrupt/duplicate inputs & storage round-trips cleanly', () => {
    const recovered = normalizeControlBindings({
      keys: {
        left: 'Escape',
        right: 'KeyL',
        up: 'KeyL',
        down: 'ArrowDown',
        jump: 'KeyZ',
        run: 'ShiftRight',
      },
      buttons: {
        left: 9,
        right: 3,
        up: 3,
        down: 13,
        jump: 8,
        run: 16,
      },
      deadZone: 5.0,
    });
    expect(validateControlBindings(recovered)).toEqual({ ok: true });
    expect(recovered.deadZone).toBe(0.85);

    const { storageMap } = installMockEnv();
    const custom: ControlBindings = {
      keys: { left: 'KeyJ', right: 'KeyL', up: 'KeyI', down: 'KeyK', jump: 'KeyZ', run: 'KeyX' },
      buttons: { left: 14, right: 15, up: 12, down: 13, jump: 1, run: 3 },
      deadZone: 0.4,
    };
    saveControlBindings(custom);
    expect(storageMap.has(CONTROLS_STORAGE_KEY)).toBe(true);
    expect(loadControlBindings()).toEqual(custom);
  });

  test('label formatters emit readable ASCII-only names with zero tofu/emoji codepoints', () => {
    const emojiRe = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u2190-\u21FF\u2600-\u27BF]/u;
    for (const k of ['KeyA', 'Space', 'ShiftLeft', 'Digit1', 'Numpad0', 'Semicolon']) {
      const lbl = formatKeyCodeLabel(k);
      expect(lbl.length).toBeGreaterThan(0);
      expect(emojiRe.test(lbl)).toBe(false);
    }
    expect(formatKeyCodeLabel('Space')).toBe('Space');
    expect(formatKeyCodeLabel('ShiftLeft')).toBe('L-Shift');
    expect(formatKeyCodeLabel('KeyZ')).toBe('Z');
    for (let b = 0; b <= 17; b++) {
      const lbl = formatPadButtonLabel(b);
      expect(lbl.length).toBeGreaterThan(0);
      expect(emojiRe.test(lbl)).toBe(false);
    }
    expect(formatPadButtonLabel(0)).toBe('A / Cross');
    expect(formatPadButtonLabel(5)).toBe('RB / R1');
  });
});

describe('InputController Remapping, Dead Zone, Pad Capture & Per-Device Release Latch', () => {
  test('custom keyboard bindings activate remapped keys, stop old bindings, and keep arrow/R-Shift safety fallbacks', () => {
    const ic = new InputController({
      bindings: {
        keys: {
          left: 'KeyJ',
          right: 'KeyL',
          up: 'KeyI',
          down: 'KeyK',
          jump: 'KeyZ',
          run: 'KeyX',
        },
        buttons: DEFAULT_CONTROL_BINDINGS.buttons,
        deadZone: 0.24,
      },
    });
    try {
      const onKeyDown = (ic as any)._onKeyDown as (e: any) => void;
      const onKeyUp = (ic as any)._onKeyUp as (e: any) => void;
      const mk = (code: string) => ({ code, preventDefault() {} });

      // Old WASD/Space/L-Shift should no longer fire
      for (const oldCode of ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'Space', 'ShiftLeft']) {
        onKeyDown(mk(oldCode));
        expect(ic.readInput()).toEqual({ left: false, right: false, up: false, down: false, jump: false, run: false });
        onKeyUp(mk(oldCode));
        expect(ic.isCodeBoundToGameplay(oldCode)).toBe(false);
      }

      // Custom IJKL + Z + X map accurately with zero KeyJ/KeyK legacy conflicts
      onKeyDown(mk('KeyJ'));
      expect(ic.readInput().left).toBe(true);
      onKeyUp(mk('KeyJ'));
      onKeyDown(mk('KeyK'));
      const kState = ic.readInput();
      expect(kState.down).toBe(true);
      expect(kState.jump).toBe(false);
      onKeyUp(mk('KeyK'));

      onKeyDown(mk('KeyZ'));
      expect(ic.readInput().jump).toBe(true);
      onKeyUp(mk('KeyZ'));
      onKeyDown(mk('KeyX'));
      expect(ic.readInput().run).toBe(true);
      onKeyUp(mk('KeyX'));

      expect(ic.isCodeBoundToGameplay('KeyJ')).toBe(true);
      expect(ic.isCodeBoundToGameplay('KeyR')).toBe(false);

      // Fixed safety fallbacks always remain active
      for (const [code, field] of [
        ['ArrowLeft', 'left'],
        ['ArrowRight', 'right'],
        ['ArrowUp', 'up'],
        ['ArrowDown', 'down'],
        ['ShiftRight', 'run'],
      ] as const) {
        onKeyDown(mk(code));
        expect(ic.readInput()[field]).toBe(true);
        onKeyUp(mk(code));
      }
    } finally {
      ic.dispose();
    }
  });

  test('gamepad remapping, configurable stick dead zone, controller name, and button capture work cleanly', () => {
    let activePad: Gamepad | null = makeFakeGamepad({
      id: 'DualSense Wireless Controller',
      axes: [0.35, 0],
      pressed: [1, 3], // B & Y
    });
    const prevNav = (globalThis as any).navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        getGamepads: () => (activePad ? [activePad] : []),
      },
    });

    const changedNames: Array<string | null> = [];
    const ic = new InputController({
      bindings: {
        keys: DEFAULT_CONTROL_BINDINGS.keys,
        buttons: { left: 14, right: 15, up: 12, down: 13, jump: 1, run: 3 },
        deadZone: 0.5,
      },
      onGamepadChange: (name) => changedNames.push(name),
    });
    try {
      expect(ic.getConnectedGamepadName()).toBe('DualSense Wireless Controller');

      // deadZone = 0.50 ignores 0.35 stick tilt while honoring remapped Jump=1(B), Run=3(Y)
      let st = ic.readInput();
      expect(st.right).toBe(false);
      expect(st.jump).toBe(true);
      expect(st.run).toBe(true);

      // Exceeding 0.50 deadZone steers right cleanly
      activePad = makeFakeGamepad({ axes: [0.6, 0], pressed: [0] }); // btn 0 (old A) is NOT bound to jump now!
      st = ic.readInput();
      expect(st.right).toBe(true);
      expect(st.jump).toBe(false);

      // Lower deadZone to 0.15 -> 0.20 tilt steers
      ic.setBindings({
        keys: DEFAULT_CONTROL_BINDINGS.keys,
        buttons: DEFAULT_CONTROL_BINDINGS.buttons,
        deadZone: 0.15,
      });
      activePad = makeFakeGamepad({ axes: [0.2, 0] });
      expect(ic.readInput().right).toBe(true);

      // Gamepad button capture ignores already-held button 0 and catches newly pressed button 4
      activePad = makeFakeGamepad({ pressed: [0] });
      ic.beginPadButtonCapture();
      expect(ic.pollCapturedPadButton()).toBeNull();
      activePad = makeFakeGamepad({ pressed: [0, 4] });
      expect(ic.pollCapturedPadButton()).toBe(4);

      // Disconnect notifies change -> null
      activePad = null;
      expect(ic.getConnectedGamepadName()).toBeNull();
      expect(changedNames).toContain('DualSense Wireless Controller');
      expect(changedNames[changedNames.length - 1]).toBeNull();
    } finally {
      ic.dispose();
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        writable: true,
        value: prevNav ?? {},
      });
    }
  });

  test('armReleaseLatch suppresses held inputs per device so drifting gamepad stick never locks keyboard', () => {
    let activePad: Gamepad | null = makeFakeGamepad({ axes: [0.6, 0], pressed: [0] });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        getGamepads: () => (activePad ? [activePad] : []),
      },
    });

    const ic = new InputController();
    try {
      const onKeyDown = (ic as any)._onKeyDown as (e: any) => void;
      const onKeyUp = (ic as any)._onKeyUp as (e: any) => void;
      onKeyDown({ code: 'Space', preventDefault() {} });

      // Both Space (kbd) and stick+A (pad) held at transition -> latched
      ic.armReleaseLatch();
      let st = ic.readInput();
      expect(st.jump).toBe(false);
      expect(st.right).toBe(false);

      // Release Space while stick stays drifting right above dead zone!
      onKeyUp({ code: 'Space' });
      expect(ic.readInput().jump).toBe(false);

      // Pressing Space again works IMMEDIATELY even while the drifting gamepad remains latched!
      onKeyDown({ code: 'Space', preventDefault() {} });
      st = ic.readInput();
      expect(st.jump).toBe(true);
      expect(st.right).toBe(false);

      // Once controller returns to neutral, controller opens too
      activePad = makeFakeGamepad({ axes: [0, 0], pressed: [] });
      expect(ic.readInput().right).toBe(false);
      activePad = makeFakeGamepad({ axes: [0.6, 0], pressed: [] });
      expect(ic.readInput().right).toBe(true);
    } finally {
      ic.dispose();
    }
  });
});

describe('HudUI Controls Tab & Live Capture Flow', () => {
  test('renders 12 bind buttons, captures key remaps with validation, updates hint pill, updates dead zone & restores defaults cleanly', () => {
    const { root, winListeners } = installMockEnv();
    const emitted: ControlBindings[] = [];
    let resetCount = 0;

    const hud = new HudUI(root as unknown as HTMLElement, {
      suppressWelcome: true,
      initialBindings: cloneControlBindings(DEFAULT_CONTROL_BINDINGS),
      onBindingsChange: (b) => emitted.push(b),
      onResetBindings: () => {
        resetCount++;
        hud.syncControlsUi(DEFAULT_CONTROL_BINDINGS);
      },
    });

    try {
      hud.openDrawer('controls');
      for (const action of INPUT_ACTIONS) {
        expect(root.findByTestId(`bind-key-${action}`)).toBeTruthy();
        expect(root.findByTestId(`bind-pad-${action}`)).toBeTruthy();
      }
      const statusEl = root.findByTestId('controls-status-msg')!;
      const padBanner = root.findByTestId('controls-pad-status')!;
      expect(padBanner.textContent).toContain('No controller connected');
      hud.setConnectedControllerName('DualSense Edge');
      expect(padBanner.textContent).toContain('DualSense Edge');
      expect(padBanner.classList.contains('connected')).toBe(true);

      // Click Jump bind button -> enter capture mode
      const jumpBtn = root.findByTestId('bind-key-jump')!;
      jumpBtn.click();
      expect(hud.isCapturingBinding()).toBe(true);
      expect(jumpBtn.classList.contains('capturing')).toBe(true);

      // Pressing reserved ArrowUp keeps capture active and shows error
      (window as any).dispatchWindow('keydown', { code: 'ArrowUp', key: 'ArrowUp', repeat: false });
      expect(hud.isCapturingBinding()).toBe(true);
      expect(statusEl.classList.contains('is-error')).toBe(true);

      // Pressing duplicate KeyA keeps capture active and shows error
      (window as any).dispatchWindow('keydown', { code: 'KeyA', key: 'a', repeat: false });
      expect(hud.isCapturingBinding()).toBe(true);
      expect(statusEl.textContent).toContain('Left');

      // Pressing valid KeyZ commits remap, exits capture, updates button + bottom hint pill!
      (window as any).dispatchWindow('keydown', { code: 'KeyZ', key: 'z', repeat: false });
      expect(hud.isCapturingBinding()).toBe(false);
      expect(jumpBtn.classList.contains('capturing')).toBe(false);
      expect(jumpBtn.textContent).toBe('Z');
      expect(emitted[emitted.length - 1].keys.jump).toBe('KeyZ');
      const hintEl = root.findByClass('controls-hint')!;
      expect(hintEl.textContent).toContain('Z Jump');

      // Escape cancels capture cleanly
      const runBtn = root.findByTestId('bind-key-run')!;
      runBtn.click();
      expect(hud.isCapturingBinding()).toBe(true);
      (window as any).dispatchWindow('keydown', { code: 'Escape', key: 'Escape', repeat: false });
      expect(hud.isCapturingBinding()).toBe(false);
      expect(runBtn.textContent).toBe('L-Shift');

      // Dead zone slider updates binding cleanly
      const dzSlider = root.findByTestId('controls-deadzone-slider')!;
      dzSlider.value = '42';
      dzSlider.dispatch('input');
      expect(emitted[emitted.length - 1].deadZone).toBe(0.42);

      // Restore defaults resets UI + callbacks
      const resetBtn = root.findByTestId('controls-reset-btn')!;
      resetBtn.click();
      expect(resetCount).toBe(1);
      expect(jumpBtn.textContent).toBe('Space');
      expect(dzSlider.value).toBe('24');
      expect(hintEl.textContent).toContain('Space Jump');
    } finally {
      hud.dispose();
      // Capture key listener must not remain leaked after dispose
      expect(winListeners.get('keydown')?.length ?? 0).toBe(0);
    }
  });
});
