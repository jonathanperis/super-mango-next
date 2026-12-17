/**
 * Unified Keyboard + Gamepad API (with dual-rumble haptics) + Touch input merger.
 */
import type { PlayerInput } from '../level/types';

export interface InputControllerOptions {
  isPaused?: () => boolean;
  onStartButton?: () => void;
  onGameplayActivity?: () => void;
}

const GAME_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Space',
  'KeyA',
  'KeyD',
  'KeyW',
  'KeyS',
  'KeyZ',
  'KeyX',
  'KeyJ',
  'KeyK',
  'ShiftLeft',
  'ShiftRight',
]);

const LEFT_KEYS = new Set(['ArrowLeft', 'KeyA']);
const RIGHT_KEYS = new Set(['ArrowRight', 'KeyD']);
const DOWN_KEYS = new Set(['ArrowDown', 'KeyS']);
const JUMP_KEYS = new Set(['Space', 'KeyZ', 'KeyK']);
const RUN_KEYS = new Set(['ShiftLeft', 'ShiftRight', 'KeyX', 'KeyJ']);

export class InputController {
  private _keys = new Set<string>();
  private _lastHorizKey: 'left' | 'right' | null = null;
  private _pendingTapDir: 'left' | 'right' | null = null;
  private _pendingJumpTap = false;
  private _pendingDownTap = false;
  private _pendingRunTap = false;
  private _gpStartPrev = false;
  private _connectedGamepads = 0;
  private _cachedPad: Gamepad | null = null;
  private _gpFrameCached = false;
  private _initGetGamepads: (() => (Gamepad | null)[]) | undefined;
  private _disposed = false;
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

    this._onKeyDown = (e: KeyboardEvent) => {
      // Never hijack or stick browser shortcuts (Cmd/Ctrl/Alt + key)
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (this._isPaused()) return;
      if (GAME_KEYS.has(e.code)) {
        e.preventDefault();
        this._onGameplayActivity?.();
      }
      if (!this._keys.has(e.code)) {
        if (LEFT_KEYS.has(e.code)) {
          this._lastHorizKey = 'left';
          this._pendingTapDir = 'left';
        } else if (RIGHT_KEYS.has(e.code)) {
          this._lastHorizKey = 'right';
          this._pendingTapDir = 'right';
        } else if (JUMP_KEYS.has(e.code)) {
          this._pendingJumpTap = true;
        } else if (DOWN_KEYS.has(e.code)) {
          this._pendingDownTap = true;
        } else if (RUN_KEYS.has(e.code)) {
          this._pendingRunTap = true;
        }
      }
      this._keys.add(e.code);
    };

    this._onKeyUp = (e: KeyboardEvent) => {
      this._keys.delete(e.code);
      const leftHeld = this._keys.has('ArrowLeft') || this._keys.has('KeyA');
      const rightHeld = this._keys.has('ArrowRight') || this._keys.has('KeyD');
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

  private _syncConnectedGamepads(fromConnectEvent: boolean): void {
    let count = 0;
    if (typeof navigator !== 'undefined') {
      try {
        const pads = navigator.getGamepads?.();
        if (pads) {
          for (let i = 0; i < pads.length; i++) {
            if (pads[i]?.connected) count++;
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
        return false;
      }
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp || !gp.connected) continue;
        this._cachedPad = gp;
        this._gpFrameCached = true;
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
        const pads = navigator.getGamepads?.();
        if (pads) {
          for (let i = 0; i < pads.length; i++) {
            const p = pads[i];
            if (p && p.connected) {
              gp = p;
              break;
            }
          }
        }
      }
      if (!gp || !gp.connected) return out;
      const axX = gp.axes?.[0] || 0;
      const axY = gp.axes?.[1] || 0;
      const btn = (idx: number) => Boolean(gp.buttons?.[idx]?.pressed);
      if (axX < -0.24 || btn(14)) out.left = true;
      if (axX > 0.24 || btn(15)) out.right = true;
      if (axY < -0.35 || btn(12)) out.up = true;
      if (axY > 0.45 || btn(13)) out.down = true;
      if (btn(0) || btn(1)) out.jump = true;
      if (btn(2) || btn(3) || btn(5) || btn(7)) out.run = true;

      if (out.left || out.right || out.up || out.down || out.jump) {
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
    const keyLeftRaw = this._keys.has('ArrowLeft') || this._keys.has('KeyA');
    const keyRightRaw = this._keys.has('ArrowRight') || this._keys.has('KeyD');
    const pendingTap = this._pendingTapDir;
    const pendingJump = this._pendingJumpTap;
    const pendingDown = this._pendingDownTap;
    const pendingRun = this._pendingRunTap;
    this._pendingTapDir = null;
    this._pendingJumpTap = false;
    this._pendingDownTap = false;
    this._pendingRunTap = false;

    // Last-pressed horizontal priority + 1-tick micro-tap latch so rapid left-right taps never drop a turn!
    let keyLeft = keyLeftRaw && !(keyRightRaw && this._lastHorizKey === 'right');
    let keyRight = keyRightRaw && !(keyLeftRaw && this._lastHorizKey === 'left');
    if (pendingTap === 'left' && !keyLeft) {
      keyLeft = true;
      keyRight = false;
    } else if (pendingTap === 'right' && !keyRight) {
      keyRight = true;
      keyLeft = false;
    }

    const out = this._scratchReadInput;
    out.left = keyLeft || gp.left || (hasTouch && Boolean(touchState.left));
    out.right = keyRight || gp.right || (hasTouch && Boolean(touchState.right));
    out.up = this._keys.has('ArrowUp') || this._keys.has('KeyW') || gp.up || (hasTouch && Boolean(touchState.up));
    out.down =
      this._keys.has('ArrowDown') ||
      this._keys.has('KeyS') ||
      pendingDown ||
      gp.down ||
      (hasTouch && Boolean(touchState.down));
    out.jump =
      this._keys.has('Space') ||
      this._keys.has('KeyZ') ||
      this._keys.has('KeyK') ||
      pendingJump ||
      gp.jump ||
      (hasTouch && Boolean(touchState.jump));
    out.run =
      this._keys.has('ShiftLeft') ||
      this._keys.has('ShiftRight') ||
      this._keys.has('KeyX') ||
      this._keys.has('KeyJ') ||
      pendingRun ||
      gp.run ||
      (hasTouch && Boolean(touchState.run));
    return out;
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this.clearKeys();
    this._onStartButton = null;
    this._onGameplayActivity = null;
    this._cachedPad = null;
    this._gpFrameCached = false;
    this._connectedGamepads = 0;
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
