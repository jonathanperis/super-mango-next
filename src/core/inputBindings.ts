/**
 * Remappable keyboard & gamepad bindings, validation, formatting, and storage
 * for Super Mango Whimsy (modeled on C11 game_bindings.c / game_profile.h).
 */
import { loadJsonStorage, saveJsonStorage } from './storage';

export type InputAction = 'left' | 'right' | 'up' | 'down' | 'jump' | 'run';

export const INPUT_ACTIONS: readonly InputAction[] = [
  'left',
  'right',
  'up',
  'down',
  'jump',
  'run',
];

export const INPUT_ACTION_LABELS: Record<InputAction, string> = {
  left: 'Left',
  right: 'Right',
  up: 'Up',
  down: 'Down',
  jump: 'Jump',
  run: 'Run',
};

export interface ControlBindings {
  keys: Record<InputAction, string>;
  buttons: Record<InputAction, number>;
  deadZone: number;
}

export type BindingValidationResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'reserved_key'
        | 'duplicate_key'
        | 'reserved_button'
        | 'duplicate_button'
        | 'invalid_deadzone';
      message: string;
      conflictAction?: InputAction;
    };

export const CONTROLS_STORAGE_KEY = 'smw_controls_v1';
export const MIN_DEAD_ZONE = 0.05;
export const MAX_DEAD_ZONE = 0.85;
export const DEFAULT_DEAD_ZONE = 0.24;

export const DEFAULT_CONTROL_BINDINGS: Readonly<ControlBindings> = {
  keys: {
    left: 'KeyA',
    right: 'KeyD',
    up: 'KeyW',
    down: 'KeyS',
    jump: 'Space',
    run: 'ShiftLeft',
  },
  buttons: {
    left: 14,
    right: 15,
    up: 12,
    down: 13,
    jump: 0,
    run: 5,
  },
  deadZone: DEFAULT_DEAD_ZONE,
};

/**
 * Un-breakable navigation/movement fallbacks so remapping can never strand
 * directional controls or sprint/menu safety.
 */
export const FIXED_FALLBACK_KEYS: Readonly<Record<InputAction, readonly string[]>> = {
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  jump: [],
  run: ['ShiftRight'],
};

const RESERVED_KEY_CODES: ReadonlySet<string> = new Set([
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
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
  'CapsLock',
  'PrintScreen',
  'ScrollLock',
  'Pause',
]);

const RESERVED_PAD_BUTTONS: ReadonlySet<number> = new Set([8, 9, 16]);

const KEY_CODE_LABELS: Readonly<Record<string, string>> = {
  Space: 'Space',
  ShiftLeft: 'L-Shift',
  ShiftRight: 'R-Shift',
  ControlLeft: 'L-Ctrl',
  ControlRight: 'R-Ctrl',
  AltLeft: 'L-Alt',
  AltRight: 'R-Alt',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Backspace: 'Bksp',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
};

const PAD_BUTTON_LABELS: Readonly<Record<number, string>> = {
  0: 'A / Cross',
  1: 'B / Circle',
  2: 'X / Square',
  3: 'Y / Triangle',
  4: 'LB / L1',
  5: 'RB / R1',
  6: 'LT / L2',
  7: 'RT / R2',
  8: 'Select',
  9: 'Start',
  10: 'L3',
  11: 'R3',
  12: 'D-Pad Up',
  13: 'D-Pad Down',
  14: 'D-Pad Left',
  15: 'D-Pad Right',
  16: 'Home',
  17: 'Touchpad',
};

export function isKeyBindingAllowed(code: string): boolean {
  return typeof code === 'string' && code.length > 0 && !RESERVED_KEY_CODES.has(code);
}

export function isPadButtonAllowed(button: number): boolean {
  return (
    typeof button === 'number' &&
    Number.isInteger(button) &&
    button >= 0 &&
    button <= 17 &&
    !RESERVED_PAD_BUTTONS.has(button)
  );
}

export function cloneControlBindings(b?: ControlBindings): ControlBindings {
  const src = b ?? DEFAULT_CONTROL_BINDINGS;
  return {
    keys: {
      left: src.keys.left,
      right: src.keys.right,
      up: src.keys.up,
      down: src.keys.down,
      jump: src.keys.jump,
      run: src.keys.run,
    },
    buttons: {
      left: src.buttons.left,
      right: src.buttons.right,
      up: src.buttons.up,
      down: src.buttons.down,
      jump: src.buttons.jump,
      run: src.buttons.run,
    },
    deadZone: src.deadZone,
  };
}

export function validateControlBindings(candidate: ControlBindings): BindingValidationResult {
  if (
    !candidate ||
    typeof candidate.deadZone !== 'number' ||
    !Number.isFinite(candidate.deadZone) ||
    candidate.deadZone < MIN_DEAD_ZONE ||
    candidate.deadZone > MAX_DEAD_ZONE
  ) {
    return {
      ok: false,
      reason: 'invalid_deadzone',
      message: `Dead zone must be between ${Math.round(MIN_DEAD_ZONE * 100)}% and ${Math.round(MAX_DEAD_ZONE * 100)}%.`,
    };
  }

  const seenKeys = new Map<string, InputAction>();
  for (const action of INPUT_ACTIONS) {
    const keyCode = candidate.keys?.[action];
    if (!isKeyBindingAllowed(keyCode)) {
      return {
        ok: false,
        reason: 'reserved_key',
        message: 'Reserved key. Arrow keys, Esc, Enter, Tab, F1-F12 & Right Shift stay fixed.',
        conflictAction: action,
      };
    }
    const existing = seenKeys.get(keyCode);
    if (existing !== undefined) {
      return {
        ok: false,
        reason: 'duplicate_key',
        message: `Already bound to ${INPUT_ACTION_LABELS[existing]}. Choose another; Esc cancels.`,
        conflictAction: existing,
      };
    }
    seenKeys.set(keyCode, action);
  }

  const seenButtons = new Map<number, InputAction>();
  for (const action of INPUT_ACTIONS) {
    const btn = candidate.buttons?.[action];
    if (!isPadButtonAllowed(btn)) {
      return {
        ok: false,
        reason: 'reserved_button',
        message: 'Start, Select & Home stay reserved. Choose another; Esc cancels.',
        conflictAction: action,
      };
    }
    const existing = seenButtons.get(btn);
    if (existing !== undefined) {
      return {
        ok: false,
        reason: 'duplicate_button',
        message: `Button already bound to ${INPUT_ACTION_LABELS[existing]}. Choose another; Esc cancels.`,
        conflictAction: existing,
      };
    }
    seenButtons.set(btn, action);
  }

  return { ok: true };
}

export function normalizeControlBindings(raw?: Partial<ControlBindings> | null): ControlBindings {
  const out = cloneControlBindings(DEFAULT_CONTROL_BINDINGS);
  if (!raw || typeof raw !== 'object') {
    return out;
  }

  if (typeof raw.deadZone === 'number' && Number.isFinite(raw.deadZone)) {
    const clamped = Math.max(MIN_DEAD_ZONE, Math.min(MAX_DEAD_ZONE, raw.deadZone));
    out.deadZone = Math.round(clamped * 100) / 100;
  }

  const rawKeys = raw.keys && typeof raw.keys === 'object' ? raw.keys : null;
  if (rawKeys) {
    const usedKeys = new Set<string>();
    for (const action of INPUT_ACTIONS) {
      const candidate = rawKeys[action];
      if (isKeyBindingAllowed(candidate) && !usedKeys.has(candidate)) {
        out.keys[action] = candidate;
        usedKeys.add(candidate);
      } else {
        out.keys[action] = '';
      }
    }
    // Fill any invalid or duplicate slots with non-colliding defaults (or safe fallback if default was moved)
    for (const action of INPUT_ACTIONS) {
      if (out.keys[action]) continue;
      const defKey = DEFAULT_CONTROL_BINDINGS.keys[action];
      if (!usedKeys.has(defKey)) {
        out.keys[action] = defKey;
        usedKeys.add(defKey);
      } else {
        const freeDefault = INPUT_ACTIONS.map((a) => DEFAULT_CONTROL_BINDINGS.keys[a]).find(
          (k) => !usedKeys.has(k),
        );
        const chosen = freeDefault ?? `Key${action[0].toUpperCase()}`;
        out.keys[action] = chosen;
        usedKeys.add(chosen);
      }
    }
  }

  const rawButtons = raw.buttons && typeof raw.buttons === 'object' ? raw.buttons : null;
  if (rawButtons) {
    const usedButtons = new Set<number>();
    for (const action of INPUT_ACTIONS) {
      const candidate = rawButtons[action];
      if (isPadButtonAllowed(candidate) && !usedButtons.has(candidate)) {
        out.buttons[action] = candidate;
        usedButtons.add(candidate);
      } else {
        out.buttons[action] = -1;
      }
    }
    for (const action of INPUT_ACTIONS) {
      if (out.buttons[action] >= 0) continue;
      const defBtn = DEFAULT_CONTROL_BINDINGS.buttons[action];
      if (!usedButtons.has(defBtn)) {
        out.buttons[action] = defBtn;
        usedButtons.add(defBtn);
      } else {
        const freeBtn =
          INPUT_ACTIONS.map((a) => DEFAULT_CONTROL_BINDINGS.buttons[a]).find(
            (b) => !usedButtons.has(b),
          ) ?? [0, 1, 2, 3, 4, 5, 6, 7, 12, 13, 14, 15].find((b) => !usedButtons.has(b)) ?? 0;
        out.buttons[action] = freeBtn;
        usedButtons.add(freeBtn);
      }
    }
  }

  return out;
}

export function loadControlBindings(): ControlBindings {
  const saved = loadJsonStorage<Partial<ControlBindings> | null>(CONTROLS_STORAGE_KEY, null);
  return normalizeControlBindings(saved);
}

export function saveControlBindings(bindings: ControlBindings): void {
  saveJsonStorage(CONTROLS_STORAGE_KEY, normalizeControlBindings(bindings));
}

export function formatKeyCodeLabel(code: string): string {
  if (!code) return '?';
  const mapped = KEY_CODE_LABELS[code];
  if (mapped) return mapped;
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3);
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad') && code.length === 7 && /\d/.test(code[6])) {
    return `Num ${code[6]}`;
  }
  return code;
}

export function formatPadButtonLabel(button: number): string {
  return PAD_BUTTON_LABELS[button] ?? `Btn ${button}`;
}
