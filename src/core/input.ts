/**
 * Unified Keyboard (remappable + fixed arrows fallback) + Gamepad API
 * (remappable + configurable dead zone + dual-rumble haptics) + Per-Device
 * Release Latch + Touch input merger.
 */
import type { PlayerInput } from '../level/types';
import {
  type ControlBindings,
  DEFAULT_CONTROL_BINDINGS,
  FIXED_FALLBACK_KEYS,
  INPUT_ACTIONS,
  type InputAction,
  cloneControlBindings,
  normalizeControlBindings,
} from './inputBindings';

export interface InputControllerOptions {
  isPaused?: () => boolean;
  onStartButton?: () => void;
  onGameplayActivity?: () => void;
  onGamepadChange?: (name: string | null) => void;
  bindings?: Partial<ControlBindings> | null;
}

const BIT_LEFT = 1 << 0;
const BIT_RIGHT = 1 << 1;
const BIT_UP = 1 << 2;
const BIT_DOWN = 1 << 3;
const BIT_JUMP = 1 << 4;
const BIT_RUN = 1 << 5;

const PAD_SCAN_MAX = 18;

export class InputController {
  private _keys = new Set<string>();
  private _lastHorizKey: 'left' | 'right' | null = null;
  private _pendingTapDir: 'left' | 'right' | null = null;
  private _pendingJumpTap = false;
  private _pendingDownTap = false;
  private _pendingRunTap = false;
  private _gpStartPrev = false;
  private _connectedGamepads = 0;
  private _connectedGamepadName: string | null = null;
  private _cachedPad: Gamepad | null = null;
  private _gpFrameCached = false;
  private _initGetGamepads: (() => (Gamepad | null)[]) | undefined;
  private _disposed = false;
  private _kbdLatchMask = 0;
  private _gpLatchMask = 0;
  private _capturePadBaseline: boolean[] = [];

  private _bindings: ControlBindings = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
  private _actionKeyCodes: Record<InputAction, Set<string>> = {
    left: new Set(),
    right: new Set(),
    up: new Set(),
    down: new Set(),
    jump: new Set(),
    run: new Set(),
  };
  private _allGameCodes = new Set<string>();
  private _actionPadButtons: Record<InputAction, number[]> = {
    left: [],
    right: [],
    up: [],
    down: [],
    jump: [],
    run: [],
  };

  private _scratchGpInput: PlayerInput = {
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    run: false,
  };
  private _scratchReadInput: PlayerInput = {
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    run: false,
  };
  private _isPaused: () => boolean;
  private _onStartButton: (() => void) | null;
  private _onGameplayActivity: (() => void) | null;
  private _onGamepadChange: ((name: string | null) => void) | null;
  private _onKeyDown: (e: KeyboardEvent) => void;
  private _onKeyUp: (e: KeyboardEvent) => void;
  private _onBlur: () => void;
  private _onVisibilityChange: () => void;
  private _onGamepadConnected: () => void;
  private _onGamepadDisconnected: () => void;

  constructor(options: InputControllerOptions = {}) {
    this._isPaused = options.isPaused ?? (() => false);
    this._onStartButton = options.onStartButton ?? null;
    this._onGameplayActivity = options.onGameplayActivity ?? null;
    this._onGamepadChange = options.onGamepadChange ?? null;
    this._applyNormalizedBindings(normalizeControlBindings(options.bindings));

    this._onKeyDown = (e: KeyboardEvent) => {
      // Never hijack or stick browser shortcuts (Cmd/Ctrl/Alt + key)
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (this._isPaused()) return;
      if (this._allGameCodes.has(e.code)) {
        e.preventDefault();
        this._onGameplayActivity?.();
      }
      if (!this._keys.has(e.code)) {
        if (this._actionKeyCodes.left.has(e.code)) {
          this._lastHorizKey = 'left';
          this._pendingTapDir = 'left';
        } else if (this._actionKeyCodes.right.has(e.code)) {
          this._lastHorizKey = 'right';
          this._pendingTapDir = 'right';
        }
        if (this._actionKeyCodes.jump.has(e.code)) {
          this._pendingJumpTap = true;
        }
        if (this._actionKeyCodes.down.has(e.code)) {
          this._pendingDownTap = true;
        }
        if (this._actionKeyCodes.run.has(e.code)) {
          this._pendingRunTap = true;
        }
      }
      this._keys.add(e.code);
    };

    this._onKeyUp = (e: KeyboardEvent) => {
      this._keys.delete(e.code);
      const leftHeld = this._isActionKeyHeld('left');
      const rightHeld = this._isActionKeyHeld('right');
      if (leftHeld && !rightHeld) this._lastHorizKey = 'left';
      else if (rightHeld && !leftHeld) this._lastHorizKey = 'right';
      else if (!leftHeld && !rightHeld) this._lastHorizKey = null;
    };

    this._onBlur = () => {
      this.clearKeys();
    };

    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.clearKeys();
      }
    };

    this._initGetGamepads = typeof navigator !== 'undefined' ? navigator.getGamepads : undefined;
    this._onGamepadConnected = () => {
      this._syncConnectedGamepads(true);
    };
    this._onGamepadDisconnected = () => {
      this._syncConnectedGamepads(false);
    };

    this._syncConnectedGamepads(false);

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', this._onBlur);
      window.addEventListener('contextmenu', this._onBlur);
      window.addEventListener('pagehide', this._onBlur);
      window.addEventListener('gamepadconnected', this._onGamepadConnected);
      window.addEventListener('gamepaddisconnected', this._onGamepadDisconnected);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  private _applyNormalizedBindings(bindings: ControlBindings): void {
    this._bindings = bindings;
    this._allGameCodes.clear();
    const boundKeySet = new Set(Object.values(bindings.keys));
    const boundPadSet = new Set(Object.values(bindings.buttons));

    for (const action of INPUT_ACTIONS) {
      const codeSet = this._actionKeyCodes[action];
      codeSet.clear();
      codeSet.add(bindings.keys[action]);
      for (const fallback of FIXED_FALLBACK_KEYS[action]) {
        codeSet.add(fallback);
      }
      if (action === 'jump' && bindings.keys.jump === DEFAULT_CONTROL_BINDINGS.keys.jump) {
        if (!boundKeySet.has('KeyZ')) codeSet.add('KeyZ');
        if (!boundKeySet.has('KeyK')) codeSet.add('KeyK');
      }
      if (action === 'run' && bindings.keys.run === DEFAULT_CONTROL_BINDINGS.keys.run) {
        if (!boundKeySet.has('KeyX')) codeSet.add('KeyX');
        if (!boundKeySet.has('KeyJ')) codeSet.add('KeyJ');
      }
      for (const c of codeSet) {
        this._allGameCodes.add(c);
      }

      const padBtns: number[] = [bindings.buttons[action]];
      if (
        action === 'jump' &&
        bindings.buttons.jump === DEFAULT_CONTROL_BINDINGS.buttons.jump &&
        !boundPadSet.has(1)
      ) {
        padBtns.push(1);
      }
      if (action === 'run' && bindings.buttons.run === DEFAULT_CONTROL_BINDINGS.buttons.run) {
        for (const extra of [2, 3, 7]) {
          if (!boundPadSet.has(extra)) padBtns.push(extra);
        }
      }
      this._actionPadButtons[action] = padBtns;
    }
  }

  setBindings(next: Partial<ControlBindings>): void {
    this._applyNormalizedBindings(normalizeControlBindings(next));
    this.clearKeys();
  }

  getBindings(): ControlBindings {
    return cloneControlBindings(this._bindings);
  }

  isCodeBoundToGameplay(code: string): boolean {
    return this._allGameCodes.has(code);
  }

  getConnectedGamepadName(): string | null {
    if (this._shouldPollGamepads()) {
      const gp = this._findFirstConnectedGamepad();
      const name = gp ? gp.id?.trim() || 'Controller' : null;
      this._setConnectedGamepadName(name);
    }
    return this._connectedGamepadName;
  }

  private _isActionKeyHeld(action: InputAction): boolean {
    const codes = this._actionKeyCodes[action];
    for (const c of codes) {
      if (this._keys.has(c)) return true;
    }
    return false;
  }

  private _setConnectedGamepadName(name: string | null): void {
    if (this._connectedGamepadName === name) return;
    this._connectedGamepadName = name;
    this._onGamepadChange?.(name);
  }

  private _findFirstConnectedGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined') return null;
    try {
      const pads = navigator.getGamepads?.();
      if (!pads) return null;
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (gp && gp.connected) return gp;
      }
    } catch {
      // ignore
    }
    return null;
  }

  private _syncConnectedGamepads(fromConnectEvent: boolean): void {
    let count = 0;
    let firstName: string | null = null;
    if (typeof navigator !== 'undefined') {
      try {
        const pads = navigator.getGamepads?.();
        if (pads) {
          for (let i = 0; i < pads.length; i++) {
            const p = pads[i];
            if (p?.connected) {
              if (count === 0) {
                firstName = p.id?.trim() || 'Controller';
              }
              count++;
            }
          }
        }
      } catch {
        // ignore
      }
    }
    this._connectedGamepads = fromConnectEvent ? Math.max(1, count) : count;
    if (this._connectedGamepads === 0) {
      this._gpStartPrev = false;
      this._cachedPad = null;
      this._gpFrameCached = false;
      this.clearControllerLatch();
      this._setConnectedGamepadName(null);
    } else {
      this._setConnectedGamepadName(firstName ?? 'Controller');
    }
  }

  private _shouldPollGamepads(): boolean {
    if (typeof navigator === 'undefined') return false;
    if (this._connectedGamepads > 0) return true;
    // Allow polling in headless test environments (no window gamepad events) or when navigator.getGamepads is mocked.
    if (typeof window === 'undefined' || navigator.getGamepads !== this._initGetGamepads) {
      return typeof navigator.getGamepads === 'function';
    }
    return false;
  }

  hasKey(code: string): boolean {
    return this._keys.has(code);
  }

  clearKeys(): void {
    this._keys.clear();
    this._lastHorizKey = null;
    this._pendingTapDir = null;
    this._pendingJumpTap = false;
    this._pendingDownTap = false;
    this._pendingRunTap = false;
  }

  /**
   * Per-device route/pause release latch (mirrors C11 game_input.c):
   * captures currently held keyboard & controller inputs independently so an
   * input held across a pause/reset/phase swap cannot fire on frame 1, while
   * a drifting gamepad stick never locks out keyboard controls.
   */
  armReleaseLatch(): void {
    this._pendingTapDir = null;
    this._pendingJumpTap = false;
    this._pendingDownTap = false;
    this._pendingRunTap = false;

    this._kbdLatchMask =
      (this._isActionKeyHeld('left') ? BIT_LEFT : 0) |
      (this._isActionKeyHeld('right') ? BIT_RIGHT : 0) |
      (this._isActionKeyHeld('up') ? BIT_UP : 0) |
      (this._isActionKeyHeld('down') ? BIT_DOWN : 0) |
      (this._isActionKeyHeld('jump') ? BIT_JUMP : 0) |
      (this._isActionKeyHeld('run') ? BIT_RUN : 0);

    let gpMask = 0;
    if (this._shouldPollGamepads()) {
      const gp = this._findFirstConnectedGamepad();
      if (gp) {
        const evalOut = this._scratchGpInput;
        this._evalGamepadState(gp, evalOut);
        gpMask =
          (evalOut.left ? BIT_LEFT : 0) |
          (evalOut.right ? BIT_RIGHT : 0) |
          (evalOut.up ? BIT_UP : 0) |
          (evalOut.down ? BIT_DOWN : 0) |
          (evalOut.jump ? BIT_JUMP : 0) |
          (evalOut.run ? BIT_RUN : 0);
      }
    }
    this._gpLatchMask = gpMask;
  }

  clearControllerLatch(): void {
    this._gpLatchMask = 0;
  }

  beginPadButtonCapture(): void {
    this._capturePadBaseline.length = 0;
    const gp = this._findFirstConnectedGamepad();
    if (!gp?.buttons) return;
    const count = Math.min(PAD_SCAN_MAX, gp.buttons.length);
    for (let b = 0; b < count; b++) {
      this._capturePadBaseline[b] = Boolean(gp.buttons[b]?.pressed);
    }
  }

  pollCapturedPadButton(): number | null {
    const gp = this._findFirstConnectedGamepad();
    if (!gp?.buttons) return null;
    const count = Math.min(PAD_SCAN_MAX, gp.buttons.length);
    for (let b = 0; b < count; b++) {
      const pressed = Boolean(gp.buttons[b]?.pressed);
      const wasPressed = Boolean(this._capturePadBaseline[b]);
      this._capturePadBaseline[b] = pressed;
      if (pressed && !wasPressed) {
        return b;
      }
    }
    return null;
  }

  /**
   * Poll connected gamepads for Start (`btn(9)`) rising edge unconditionally
   * (called even while paused so gamepad Start cleanly pauses AND unpauses!).
   * Invokes `onStartButton` internally on rising edge and returns `true`.
   */
  pollPauseButton(): boolean {
    if (this._disposed || !this._shouldPollGamepads()) {
      this._gpStartPrev = false;
      this._cachedPad = null;
      this._gpFrameCached = true;
      return false;
    }
    try {
      const pads = navigator.getGamepads?.();
      if (!pads) {
        this._gpStartPrev = false;
        this._cachedPad = null;
        this._gpFrameCached = true;
        this._setConnectedGamepadName(null);
        return false;
      }
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp || !gp.connected) continue;
        this._cachedPad = gp;
        this._gpFrameCached = true;
        this._setConnectedGamepadName(gp.id?.trim() || 'Controller');
        const startPressed = Boolean(gp.buttons?.[9]?.pressed);
        const justPressed = startPressed && !this._gpStartPrev;
        this._gpStartPrev = startPressed;
        if (justPressed) {
          this._onStartButton?.();
          return true;
        }
        return false;
      }
      this._gpStartPrev = false;
      this._cachedPad = null;
      this._gpFrameCached = true;
      this._setConnectedGamepadName(null);
    } catch {
      this._cachedPad = null;
      this._gpFrameCached = false;
    }
    return false;
  }

  triggerRumble(durationMs = 70, weak = 0.25, strong = 0.45): void {
    if (this._disposed || !this._shouldPollGamepads()) return;
    const safeDur = Math.max(0, Math.min(2000, Number.isFinite(durationMs) ? durationMs : 0));
    const safeWeak = Math.max(0, Math.min(1, Number.isFinite(weak) ? weak : 0));
    const safeStrong = Math.max(0, Math.min(1, Number.isFinite(strong) ? strong : 0));
    if (safeDur <= 0) return;
    try {
      const pads = navigator.getGamepads?.();
      if (!pads) return;
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i] as (Gamepad & {
          vibrationActuator?: {
            playEffect?: (
              type: string,
              params: { duration: number; weakMagnitude: number; strongMagnitude: number },
            ) => Promise<unknown> | undefined;
          };
        }) | null;
        if (!gp || !gp.connected || !gp.vibrationActuator) continue;
        gp.vibrationActuator
          .playEffect?.('dual-rumble', {
            duration: safeDur,
            weakMagnitude: safeWeak,
            strongMagnitude: safeStrong,
          })
          ?.catch?.(() => {});
      }
    } catch {
      // ignore unsupported browsers
    }
  }

  private _isPadActionPressed(gp: Gamepad, action: InputAction): boolean {
    const btns = this._actionPadButtons[action];
    const padButtons = gp.buttons;
    if (!padButtons) return false;
    for (let i = 0; i < btns.length; i++) {
      if (padButtons[btns[i]]?.pressed) return true;
    }
    return false;
  }

  private _evalGamepadState(gp: Gamepad, out: PlayerInput): void {
    const axX = gp.axes?.[0] || 0;
    const axY = gp.axes?.[1] || 0;
    const dz = this._bindings.deadZone;
    out.left = axX < -dz || this._isPadActionPressed(gp, 'left');
    out.right = axX > dz || this._isPadActionPressed(gp, 'right');
    out.up = axY < -dz || this._isPadActionPressed(gp, 'up');
    out.down = axY > dz || this._isPadActionPressed(gp, 'down');
    out.jump = this._isPadActionPressed(gp, 'jump');
    out.run = this._isPadActionPressed(gp, 'run');
  }

  private _readGamepad(): PlayerInput {
    const out = this._scratchGpInput;
    out.left = false;
    out.right = false;
    out.up = false;
    out.down = false;
    out.jump = false;
    out.run = false;
    if (!this._shouldPollGamepads()) {
      this._gpFrameCached = false;
      return out;
    }
    try {
      let gp: Gamepad | null = null;
      if (this._gpFrameCached) {
        gp = this._cachedPad;
        this._gpFrameCached = false;
      } else {
        gp = this._findFirstConnectedGamepad();
      }
      if (!gp || !gp.connected) {
        this._setConnectedGamepadName(null);
        return out;
      }
      this._setConnectedGamepadName(gp.id?.trim() || 'Controller');
      this._evalGamepadState(gp, out);

      if (out.left || out.right || out.up || out.down || out.jump || out.run) {
        this._onGameplayActivity?.();
      }
    } catch {
      // ignore
    }
    return out;
  }

  readInput(touchState?: Partial<PlayerInput> | null): PlayerInput {
    const gp = this._readGamepad();
    const hasTouch = touchState != null;
    const keyLeftRaw = this._isActionKeyHeld('left');
    const keyRightRaw = this._isActionKeyHeld('right');
    const pendingTap = this._pendingTapDir;
    const pendingJump = this._pendingJumpTap;
    const pendingDown = this._pendingDownTap;
    const pendingRun = this._pendingRunTap;
    this._pendingTapDir = null;
    this._pendingJumpTap = false;
    this._pendingDownTap = false;
    this._pendingRunTap = false;

    // Last-pressed horizontal priority + 1-tick micro-tap latch so rapid left-right taps never drop a turn!
    let kbdLeft = keyLeftRaw && !(keyRightRaw && this._lastHorizKey === 'right');
    let kbdRight = keyRightRaw && !(keyLeftRaw && this._lastHorizKey === 'left');
    if (pendingTap === 'left' && !kbdLeft) {
      kbdLeft = true;
      kbdRight = false;
    } else if (pendingTap === 'right' && !kbdRight) {
      kbdRight = true;
      kbdLeft = false;
    }
    const kbdUp = this._isActionKeyHeld('up');
    const kbdDown = this._isActionKeyHeld('down') || pendingDown;
    const kbdJump = this._isActionKeyHeld('jump') || pendingJump;
    const kbdRun = this._isActionKeyHeld('run') || pendingRun;

    let kbdSuppressed = false;
    if (this._kbdLatchMask !== 0) {
      const kbdMask =
        (kbdLeft ? BIT_LEFT : 0) |
        (kbdRight ? BIT_RIGHT : 0) |
        (kbdUp ? BIT_UP : 0) |
        (kbdDown ? BIT_DOWN : 0) |
        (kbdJump ? BIT_JUMP : 0) |
        (kbdRun ? BIT_RUN : 0);
      if ((kbdMask & this._kbdLatchMask) !== 0) {
        kbdSuppressed = true;
      } else {
        this._kbdLatchMask = 0;
      }
    }

    let gpSuppressed = false;
    if (this._gpLatchMask !== 0) {
      const gpMask =
        (gp.left ? BIT_LEFT : 0) |
        (gp.right ? BIT_RIGHT : 0) |
        (gp.up ? BIT_UP : 0) |
        (gp.down ? BIT_DOWN : 0) |
        (gp.jump ? BIT_JUMP : 0) |
        (gp.run ? BIT_RUN : 0);
      if ((gpMask & this._gpLatchMask) !== 0) {
        gpSuppressed = true;
      } else {
        this._gpLatchMask = 0;
      }
    }

    const out = this._scratchReadInput;
    out.left = (!kbdSuppressed && kbdLeft) || (!gpSuppressed && gp.left) || (hasTouch && Boolean(touchState.left));
    out.right = (!kbdSuppressed && kbdRight) || (!gpSuppressed && gp.right) || (hasTouch && Boolean(touchState.right));
    out.up = (!kbdSuppressed && kbdUp) || (!gpSuppressed && gp.up) || (hasTouch && Boolean(touchState.up));
    out.down = (!kbdSuppressed && kbdDown) || (!gpSuppressed && gp.down) || (hasTouch && Boolean(touchState.down));
    out.jump = (!kbdSuppressed && kbdJump) || (!gpSuppressed && gp.jump) || (hasTouch && Boolean(touchState.jump));
    out.run = (!kbdSuppressed && kbdRun) || (!gpSuppressed && gp.run) || (hasTouch && Boolean(touchState.run));
    return out;
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this.clearKeys();
    this._kbdLatchMask = 0;
    this._gpLatchMask = 0;
    this._capturePadBaseline.length = 0;
    this._onStartButton = null;
    this._onGameplayActivity = null;
    this._onGamepadChange = null;
    this._cachedPad = null;
    this._gpFrameCached = false;
    this._connectedGamepads = 0;
    this._connectedGamepadName = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      window.removeEventListener('blur', this._onBlur);
      window.removeEventListener('contextmenu', this._onBlur);
      window.removeEventListener('pagehide', this._onBlur);
      window.removeEventListener('gamepadconnected', this._onGamepadConnected);
      window.removeEventListener('gamepaddisconnected', this._onGamepadDisconnected);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
  }
}

export default InputController;
