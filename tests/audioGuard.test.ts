import { afterEach, describe, expect, test } from 'bun:test';

import { AudioManager, isNonActivatingKeyEvent } from '../src/audio/audioManager';

const ORIG_WINDOW_DESC = Object.getOwnPropertyDescriptor(globalThis, 'window');
const ORIG_NAVIGATOR_DESC = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

interface MockAudioEnv {
  constructCount: number;
  resumeCount: number;
  dispatch: (type: string, event?: Record<string, unknown>) => void;
  setUserActivation: (state: { isActive: boolean; hasBeenActive: boolean } | undefined) => void;
}

function createAudioParamStub(initial = 1) {
  return {
    value: initial,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
    setTargetAtTime: () => {},
    cancelScheduledValues: () => {},
  };
}

function createNodeStub() {
  return {
    connect: () => {},
    disconnect: () => {},
    gain: createAudioParamStub(1),
    frequency: createAudioParamStub(1000),
    Q: createAudioParamStub(0.7),
    threshold: createAudioParamStub(-14),
    knee: createAudioParamStub(18),
    ratio: createAudioParamStub(3.5),
    attack: createAudioParamStub(0.005),
    release: createAudioParamStub(0.18),
    pan: createAudioParamStub(0),
    type: 'lowpass',
    buffer: null as unknown,
    loop: false,
    loopStart: 0,
    loopEnd: 0,
    playbackRate: createAudioParamStub(1),
    start: () => {},
    stop: () => {},
  };
}

function installMockAudioEnv(
  initialUserActivation?: { isActive: boolean; hasBeenActive: boolean },
): MockAudioEnv {
  const listeners = new Map<string, Set<(ev: unknown) => void>>();
  let userActivation = initialUserActivation;

  const env: MockAudioEnv = {
    constructCount: 0,
    resumeCount: 0,
    dispatch(type: string, event: Record<string, unknown> = {}) {
      const set = listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        fn({ type, ...event });
      }
    },
    setUserActivation(state) {
      userActivation = state;
    },
  };

  class MockAudioContext {
    state = 'suspended';
    currentTime = 0;
    sampleRate = 44100;
    destination = createNodeStub();

    constructor() {
      env.constructCount += 1;
    }

    addEventListener() {}
    removeEventListener() {}
    createGain() {
      return createNodeStub();
    }
    createDynamicsCompressor() {
      return createNodeStub();
    }
    createBiquadFilter() {
      return createNodeStub();
    }
    createStereoPanner() {
      return createNodeStub();
    }
    createOscillator() {
      return createNodeStub();
    }
    createBufferSource() {
      return createNodeStub();
    }
    createBuffer(_channels: number, length: number) {
      const channel = new Float32Array(length);
      return {
        duration: length / this.sampleRate,
        getChannelData: () => channel,
      };
    }
    resume() {
      env.resumeCount += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      this.state = 'suspended';
      return Promise.resolve();
    }
    close() {
      this.state = 'closed';
      return Promise.resolve();
    }
  }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      location: { pathname: '/' },
      AudioContext: MockAudioContext,
      addEventListener(type: string, fn: (ev: unknown) => void) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener(type: string, fn: (ev: unknown) => void) {
        listeners.get(type)?.delete(fn);
      },
    },
  });

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      get userActivation() {
        return userActivation;
      },
    },
  });

  return env;
}

afterEach(() => {
  if (ORIG_WINDOW_DESC) {
    Object.defineProperty(globalThis, 'window', ORIG_WINDOW_DESC);
  } else {
    delete (globalThis as Record<string, unknown>).window;
  }
  if (ORIG_NAVIGATOR_DESC) {
    Object.defineProperty(globalThis, 'navigator', ORIG_NAVIGATOR_DESC);
  } else {
    delete (globalThis as Record<string, unknown>).navigator;
  }
});

describe('AudioManager autoplay & non-activating key guard', () => {
  test('isNonActivatingKeyEvent identifies Escape, Tab, modifiers, and function keys', () => {
    const blocked: Array<{ key?: string; code?: string; isComposing?: boolean }> = [
      { key: 'Escape', code: 'Escape' },
      { code: 'Escape' },
      { key: 'Escape' },
      { key: 'Tab', code: 'Tab' },
      { key: 'Shift', code: 'ShiftLeft' },
      { code: 'ShiftLeft' },
      { key: 'Control', code: 'ControlLeft' },
      { key: 'Alt', code: 'AltLeft' },
      { key: 'Meta', code: 'MetaLeft' },
      { key: 'CapsLock', code: 'CapsLock' },
      { key: 'ContextMenu', code: 'ContextMenu' },
      { key: 'NumLock', code: 'NumLock' },
      { key: 'ScrollLock', code: 'ScrollLock' },
      { key: 'Pause', code: 'Pause' },
      { key: 'F1', code: 'F1' },
      { key: 'F5', code: 'F5' },
      { key: 'F12', code: 'F12' },
      { key: ' ', code: 'Space', isComposing: true },
    ];
    for (const ev of blocked) {
      expect(isNonActivatingKeyEvent(ev)).toBe(true);
    }

    const allowed: Array<{ key?: string; code?: string }> = [
      { key: ' ', code: 'Space' },
      { key: 'ArrowRight', code: 'ArrowRight' },
      { key: 'Enter', code: 'Enter' },
      { key: 'p', code: 'KeyP' },
      { key: 'm', code: 'KeyM' },
    ];
    for (const ev of allowed) {
      expect(isNonActivatingKeyEvent(ev)).toBe(false);
    }
  });

  test('does NOT construct AudioContext or unlock on Escape, Tab, Shift, modifiers, or F-keys', () => {
    const env = installMockAudioEnv(undefined);
    const am = new AudioManager({ muted: false, deferPreload: true });

    const nonActivatingEvents = [
      { key: 'Escape', code: 'Escape' },
      { code: 'Escape' },
      { key: 'Tab', code: 'Tab' },
      { key: 'Shift', code: 'ShiftLeft' },
      { code: 'ShiftLeft' },
      { key: 'Control', code: 'ControlLeft' },
      { key: 'Alt', code: 'AltLeft' },
      { key: 'Meta', code: 'MetaLeft' },
      { key: 'CapsLock', code: 'CapsLock' },
      { key: 'ContextMenu', code: 'ContextMenu' },
      { key: 'NumLock', code: 'NumLock' },
      { key: 'ScrollLock', code: 'ScrollLock' },
      { key: 'Pause', code: 'Pause' },
      { key: 'F5', code: 'F5' },
      { key: 'F12', code: 'F12' },
    ];

    for (const ev of nonActivatingEvents) {
      env.dispatch('keydown', ev);
      expect(env.constructCount).toBe(0);
      expect(am.isUnlocked).toBe(false);
      expect(am._ctx).toBeNull();
    }

    // Opening/closing pause menu pre-gesture must also never create AudioContext
    am.setPaused(true);
    am.playPauseOpen();
    am.playUiClick();
    am.setPaused(false);
    expect(env.constructCount).toBe(0);
    expect(am.isUnlocked).toBe(false);
    expect(am._ctx).toBeNull();

    am.dispose();
  });

  test('blocks unlock and keydown when navigator.userActivation is inactive, and unlocks once active', () => {
    const env = installMockAudioEnv({ isActive: false, hasBeenActive: false });
    const am = new AudioManager({ muted: false, deferPreload: true });

    env.dispatch('keydown', { key: 'Escape', code: 'Escape' });
    env.dispatch('keydown', { key: ' ', code: 'Space' });
    expect(am.unlock()).toBeNull();
    expect(env.constructCount).toBe(0);
    expect(am.isUnlocked).toBe(false);
    expect(am._ctx).toBeNull();

    env.setUserActivation({ isActive: true, hasBeenActive: true });
    env.dispatch('keydown', { key: ' ', code: 'Space' });
    expect(env.constructCount).toBe(1);
    expect(env.resumeCount).toBe(1);
    expect(am.isUnlocked).toBe(true);
    expect(am._ctx).not.toBeNull();

    am.dispose();
  });

  test('unlocks cleanly on Space, ArrowRight, and pointerdown', () => {
    for (const trigger of [
      () => ({ type: 'keydown', ev: { key: ' ', code: 'Space' } }),
      () => ({ type: 'keydown', ev: { key: 'ArrowRight', code: 'ArrowRight' } }),
      () => ({ type: 'pointerdown', ev: {} }),
    ]) {
      const env = installMockAudioEnv(undefined);
      const am = new AudioManager({ muted: false, deferPreload: true });
      expect(env.constructCount).toBe(0);
      expect(am.isUnlocked).toBe(false);

      const { type, ev } = trigger();
      env.dispatch(type, ev);

      expect(env.constructCount).toBe(1);
      expect(env.resumeCount).toBe(1);
      expect(am.isUnlocked).toBe(true);
      expect(am._ctx).not.toBeNull();
      am.dispose();
    }
  });
});
