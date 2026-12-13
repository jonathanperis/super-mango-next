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
  'KeyK',
  'ShiftLeft',
  'ShiftRight',
]);

export class InputController {
  private _keys = new Set<string>();
  private _gpStartPrev = false;
  private _isPaused: () => boolean;
  private _onStartButton: (() => void) | null;
  private _onGameplayActivity: (() => void) | null;
  private _onKeyDown: (e: KeyboardEvent) => void;
  private _onKeyUp: (e: KeyboardEvent) => void;
  private _onBlur: () => void;

  constructor(options: InputControllerOptions = {}) {
    this._isPaused = options.isPaused ?? (() => false);
    this._onStartButton = options.onStartButton ?? null;
    this._onGameplayActivity = options.onGameplayActivity ?? null;

    this._onKeyDown = (e: KeyboardEvent) => {
      if (this._isPaused()) return;
      if (GAME_KEYS.has(e.code)) {
        e.preventDefault();
        this._onGameplayActivity?.();
      }
      this._keys.add(e.code);
    };

    this._onKeyUp = (e: KeyboardEvent) => {
      this._keys.delete(e.code);
    };

    this._onBlur = () => {
      this._keys.clear();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', this._onBlur);
    }
  }

  hasKey(code: string): boolean {
    return this._keys.has(code);
  }

  clearKeys(): void {
    this._keys.clear();
  }

  triggerRumble(durationMs = 70, weak = 0.25, strong = 0.45): void {
    if (typeof navigator === 'undefined') return;
    try {
      const pads = navigator.getGamepads?.();
      if (!pads) return;
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i] as (Gamepad & { vibrationActuator?: any }) | null;
        if (!gp?.vibrationActuator) continue;
        gp.vibrationActuator
          .playEffect?.('dual-rumble', {
            duration: durationMs,
            weakMagnitude: weak,
            strongMagnitude: strong,
          })
          ?.catch?.(() => {});
      }
    } catch {
      // ignore unsupported browsers
    }
  }

  private _readGamepad(): PlayerInput {
    const out: PlayerInput = { left: false, right: false, up: false, down: false, jump: false, run: false };
    if (typeof navigator === 'undefined') return out;
    try {
      const pads = navigator.getGamepads?.();
      if (!pads) return out;
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (!gp) continue;
        const axX = gp.axes?.[0] || 0;
        const axY = gp.axes?.[1] || 0;
        const btn = (idx: number) => Boolean(gp.buttons?.[idx]?.pressed);
        if (axX < -0.24 || btn(14)) out.left = true;
        if (axX > 0.24 || btn(15)) out.right = true;
        if (axY < -0.35 || btn(12)) out.up = true;
        if (axY > 0.45 || btn(13)) out.down = true;
        if (btn(0) || btn(1)) out.jump = true;
        if (btn(2) || btn(5) || btn(7)) out.run = true;

        const startPressed = btn(9);
        if (startPressed && !this._gpStartPrev) {
          this._onStartButton?.();
        }
        this._gpStartPrev = startPressed;

        if (out.left || out.right || out.up || out.down || out.jump) {
          this._onGameplayActivity?.();
        }
        break;
      }
    } catch {
      // ignore
    }
    return out;
  }

  readInput(touchState?: Partial<PlayerInput> | null): PlayerInput {
    const gp = this._readGamepad();
    const touch = touchState ?? {};
    return {
      left: this._keys.has('ArrowLeft') || this._keys.has('KeyA') || gp.left || Boolean(touch.left),
      right: this._keys.has('ArrowRight') || this._keys.has('KeyD') || gp.right || Boolean(touch.right),
      up: this._keys.has('ArrowUp') || this._keys.has('KeyW') || gp.up || Boolean(touch.up),
      down: this._keys.has('ArrowDown') || this._keys.has('KeyS') || gp.down || Boolean(touch.down),
      jump:
        this._keys.has('Space') ||
        this._keys.has('KeyZ') ||
        this._keys.has('KeyK') ||
        gp.jump ||
        Boolean(touch.jump),
      run: this._keys.has('ShiftLeft') || this._keys.has('ShiftRight') || gp.run || Boolean(touch.run),
    };
  }

  dispose(): void {
    this._keys.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      window.removeEventListener('blur', this._onBlur);
    }
  }
}

export default InputController;
