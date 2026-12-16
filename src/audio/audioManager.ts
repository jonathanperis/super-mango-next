/**
 * Studio Web Audio Engine for Super Mango Whimsy — Sunpetal Meadow.
 *
 * - Auto-selects compact Opus `.ogg` (96k/64k, ~91% smaller than WAV) with
 *   universal `.mp3` fallback (`./audio/<stem>.{ogg,mp3}`).
 * - Strict pre-gesture AudioContext gating: NEVER instantiates or resumes
 *   AudioContext until a real user gesture occurs -> ZERO Chrome autoplay
 *   warnings on boot!
 * - Automatic `visibilitychange` suspend/resume so background tabs stay silent.
 * - Adaptive 3-stem phase-locked BGM (`bgm_rhythm_bass`, `bgm_melody_flute`,
 *   `bgm_sparkle_perc`) modulated smoothly via `setMusicIntensity(level01)`.
 * - Independent Master / Music / SFX / Ambience volume controls persisted to
 *   `localStorage` + instant Web Audio synth fallback while buffers decode.
 */
import { loadJsonStorage, saveJsonStorage } from '../core/storage';
import { assetUrl } from '../core/assetBase';

const STORAGE_KEY = 'super_mango_audio_v1';

export const SOUND_STEMS = [
  'bgm_rhythm_bass',
  'bgm_melody_flute',
  'bgm_sparkle_perc',
  'amb_meadow_breeze',
  'mango_step_grass',
  'mango_step_wood',
  'mango_jump',
  'mango_land_grass',
  'mango_land_wood',
  'mango_skid',
  'mango_climb',
  'mango_hurt',
  'mango_voice_hop',
  'mango_voice_yay',
  'mango_voice_ouch',
  'coin_pickup',
  'star_pickup',
  'last_star_win',
  'extra_life',
  'game_over',
  'bouncepad_small',
  'bouncepad_medium',
  'bouncepad_high',
  'bridge_creak',
  'bridge_crumble',
  'float_crumble',
  'water_splash',
  'fish_breach',
  'saw_whir',
  'axe_whoosh',
  'flame_erupt',
  'spider_hop',
  'bird_chirp',
  'stomp_bounce',
  'checkpoint_flag',
  'ground_pound',
  'ui_click',
  'pause_open',
] as const;

const BGM_STEMS = ['bgm_rhythm_bass', 'bgm_melody_flute', 'bgm_sparkle_perc'] as const;
const CRITICAL_SFX_STEMS = ['mango_jump', 'mango_step_grass', 'coin_pickup', 'mango_land_grass'] as const;
const STAGGERED_LOOP_STEMS = [...BGM_STEMS, 'amb_meadow_breeze'] as const;
const LOOP_KEYS = new Set<string>([...BGM_STEMS, 'amb_meadow_breeze', 'saw_whir']);
const NON_ACTIVATING_KEYS = new Set<string>([
  'Escape',
  'Tab',
  'Shift',
  'Control',
  'Alt',
  'AltGraph',
  'Meta',
  'CapsLock',
  'ContextMenu',
  'NumLock',
  'ScrollLock',
  'Pause',
  'PrintScreen',
  'Unidentified',
  'Dead',
]);
const NON_ACTIVATING_CODES = new Set<string>([
  'Escape',
  'Tab',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'ContextMenu',
  'NumLock',
  'ScrollLock',
  'Pause',
  'PrintScreen',
]);

/**
 * Returns true when a KeyboardEvent corresponds to a key (such as Escape, Tab,
 * modifiers, or F-keys) that does not grant W3C User Activation for AudioContext.
 */
export function isNonActivatingKeyEvent(
  ev: { key?: string; code?: string; isComposing?: boolean } | null | undefined,
): boolean {
  if (!ev) return true;
  if (ev.isComposing) return true;
  const key = typeof ev.key === 'string' ? ev.key : '';
  const code = typeof ev.code === 'string' ? ev.code : '';
  if (NON_ACTIVATING_KEYS.has(key) || NON_ACTIVATING_CODES.has(code)) return true;
  if (/^F\d+$/.test(key) || /^F\d+$/.test(code)) return true;
  return false;
}

function getUserActivation(): { isActive?: boolean; hasBeenActive?: boolean } | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (
    navigator as Navigator & {
      userActivation?: { isActive?: boolean; hasBeenActive?: boolean };
    }
  ).userActivation;
}
// Joyful rising major pentatonic scale (C-D-E-G-A-C'-D'-E'-G') for consecutive coin pickups
const COIN_COMBO_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19] as const;
const COIN_COMBO_RESET_MS = 1400;

export interface AudioManagerOptions {
  baseUrl?: string;
  muted?: boolean;
  volume?: number;
  musicVolume?: number;
  sfxVolume?: number;
  ambienceVolume?: number;
  onMuteChange?: (muted: boolean) => void;
  bindMuteKey?: boolean;
  autoMusic?: boolean;
  deferPreload?: boolean;
}

export interface AudioVolumes {
  master: number;
  music: number;
  sfx: number;
  ambience: number;
  muted: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function jitterRate(pct = 0.06): number {
  return 1.0 + (Math.random() * 2.0 - 1.0) * pct;
}

function detectPreferredExt(): 'ogg' | 'mp3' {
  if (typeof document === 'undefined') return 'ogg';
  try {
    const el = document.createElement('audio');
    if (el && typeof el.canPlayType === 'function') {
      const canOgg = el.canPlayType('audio/ogg; codecs=opus');
      if (canOgg === 'probably' || canOgg === 'maybe') return 'ogg';
    }
  } catch {}
  return 'mp3';
}

export class AudioManager {
  _ctx: AudioContext | null = null;
  private _master: GainNode | null = null;
  private _limiter: DynamicsCompressorNode | null = null;
  private _compressor: DynamicsCompressorNode | null = null;
  private _warmth: BiquadFilterNode | null = null;
  private _sfxBus: GainNode | null = null;
  private _musicBus: GainNode | null = null;
  private _musicFilter: BiquadFilterNode | null = null;
  private _musicShimmer: BiquadFilterNode | null = null;
  private _musicDuck: GainNode | null = null;
  private _ambienceBus: GainNode | null = null;
  private _stemGains = new Map<string, GainNode>();
  private _noiseBuffer: AudioBuffer | null = null;

  private _baseUrl: string;
  private _preferredExt: 'ogg' | 'mp3';
  private _fallbackExt: 'ogg' | 'mp3';
  private _explicitMuted: boolean;

  private _muted: boolean;
  private _masterVolume: number;
  private _musicVolume: number;
  private _sfxVolume: number;
  private _ambienceVolume: number;
  private _musicIntensity = 0.5;
  private _lastAppliedIntensity = -1;
  private _lastAppliedWonderTempo: boolean | null = null;

  private _onMuteChange: ((muted: boolean) => void) | null;
  private _bindMuteKeyFlag: boolean;
  private _autoMusic: boolean;
  private _deferPreload: boolean;

  private _gestureUnlocked = false;
  private _hiddenSuspended = false;

  private _rawCache = new Map<string, ArrayBuffer>();
  private _rawFormat = new Map<string, 'ogg' | 'mp3'>();
  private _fetchPromises = new Map<string, Promise<ArrayBuffer | null>>();
  private _buffers = new Map<string, AudioBuffer>();
  private _bufferFormat = new Map<string, 'ogg' | 'mp3'>();
  private _decodePromises = new Map<string, Promise<AudioBuffer | null>>();
  private _failedDecodeKeys = new Set<string>();
  private _decodeQueue: string[] = [];
  private _decodeTimer: ReturnType<typeof setTimeout> | null = null;
  private _stopMusicTimer: ReturnType<typeof setTimeout> | null = null;
  private _pendingStopNodes: AudioBufferSourceNode[] = [];
  private _decodeScheduled = false;
  private _preloadStarted = false;
  private _disposed = false;

  private _musicWanted = false;
  private _paused = false;
  private _wonderTempo = false;
  private _bgmSources = new Map<string, AudioBufferSourceNode>();
  private _ambSource: AudioBufferSourceNode | null = null;
  private _sawSource: AudioBufferSourceNode | null = null;
  private _sawGain: GainNode | null = null;
  private _sawPanner: StereoPannerNode | null = null;
  private _sawSleepTimer: ReturnType<typeof setTimeout> | null = null;
  private _sawTargetIntensity = 0;
  private _sawTargetPan = 0;
  private _waterfallSource: AudioBufferSourceNode | null = null;
  private _waterfallFilter: BiquadFilterNode | null = null;
  private _waterfallLowpass: BiquadFilterNode | null = null;
  private _waterfallGain: GainNode | null = null;
  private _waterfallPanner: StereoPannerNode | null = null;
  private _waterfallSleepTimer: ReturnType<typeof setTimeout> | null = null;
  private _waterfallTargetIntensity = 0;
  private _waterfallTargetPan = 0;
  private _lastWaterfallGain = -1;
  private _lastWaterfallPan = 99;

  private _lastPlayedMs = new Map<string, number>();
  private _hopVoiceCounter = 0;
  private _coinComboStep = 0;
  private _lastCoinPickupMs = -Infinity;

  constructor(options: AudioManagerOptions = {}) {
    this._baseUrl = String(options.baseUrl ?? assetUrl('audio/')).replace(/\/?$/, '/');
    this._preferredExt = detectPreferredExt();
    this._fallbackExt = this._preferredExt === 'ogg' ? 'mp3' : 'ogg';
    this._explicitMuted = typeof options.muted === 'boolean';

    const saved =
      this._explicitMuted && options.muted ? null : loadJsonStorage<Partial<AudioVolumes> | null>(STORAGE_KEY, null);

    this._muted = this._explicitMuted ? Boolean(options.muted) : Boolean(saved?.muted ?? false);
    this._masterVolume = clamp(Number(options.volume ?? saved?.master ?? 0.78), 0, 1);
    this._musicVolume = clamp(Number(options.musicVolume ?? saved?.music ?? 0.36), 0, 1);
    this._sfxVolume = clamp(Number(options.sfxVolume ?? saved?.sfx ?? 0.9), 0, 1);
    this._ambienceVolume = clamp(Number(options.ambienceVolume ?? saved?.ambience ?? 0.24), 0, 1);

    this._onMuteChange = typeof options.onMuteChange === 'function' ? options.onMuteChange : null;
    this._bindMuteKeyFlag = Boolean(options.bindMuteKey ?? false);
    this._autoMusic = options.autoMusic !== false;
    this._deferPreload = Boolean(options.deferPreload ?? false);

    this._handleGesture = this._handleGesture.bind(this);
    this._handleKeyDown = this._handleKeyDown.bind(this);
    this._handleVisibility = this._handleVisibility.bind(this);
    this._handleStateChange = this._handleStateChange.bind(this);

    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this._handleGesture, { passive: true });
      window.addEventListener('touchstart', this._handleGesture, { passive: true });
      window.addEventListener('touchend', this._handleGesture, { passive: true });
      window.addEventListener('click', this._handleGesture, { passive: true });
      window.addEventListener('keydown', this._handleKeyDown, { passive: true });
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this._handleVisibility);
      }
      if (!this._muted && !this._deferPreload) {
        this.preload();
      }
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  set muted(val: boolean) {
    this.setMuted(val);
  }

  isMuted(): boolean {
    return this._muted;
  }

  get isUnlocked(): boolean {
    return this._gestureUnlocked;
  }

  getVolumes(): AudioVolumes {
    return {
      master: this._masterVolume,
      music: this._musicVolume,
      sfx: this._sfxVolume,
      ambience: this._ambienceVolume,
      muted: this._muted,
    };
  }

  private _persist(): void {
    if (this._explicitMuted && this._muted && !this._gestureUnlocked) return;
    saveJsonStorage(STORAGE_KEY, this.getVolumes());
  }

  setMasterVolume(v: number): number {
    this._masterVolume = clamp(Number(v) || 0, 0, 1);
    if (this._master && this._ctx && !this._muted) {
      this._master.gain.setTargetAtTime(this._masterVolume, this._ctx.currentTime, 0.02);
    }
    this._persist();
    return this._masterVolume;
  }

  setMusicVolume(v: number): number {
    this._musicVolume = clamp(Number(v) || 0, 0, 1);
    if (this._musicBus && this._ctx) {
      this._musicBus.gain.setTargetAtTime(this._musicVolume, this._ctx.currentTime, 0.03);
    }
    this._persist();
    return this._musicVolume;
  }

  setSfxVolume(v: number): number {
    this._sfxVolume = clamp(Number(v) || 0, 0, 1);
    if (this._sfxBus && this._ctx) {
      this._sfxBus.gain.setTargetAtTime(this._sfxVolume, this._ctx.currentTime, 0.02);
    }
    this._persist();
    return this._sfxVolume;
  }

  setAmbienceVolume(v: number): number {
    this._ambienceVolume = clamp(Number(v) || 0, 0, 1);
    if (this._ambienceBus && this._ctx) {
      this._ambienceBus.gain.setTargetAtTime(this._ambienceVolume, this._ctx.currentTime, 0.03);
    }
    this._persist();
    return this._ambienceVolume;
  }

  setMusicIntensity(level01: number): void {
    const next = clamp(Number(level01) || 0, 0, 1);
    this._musicIntensity = next;
    if (
      this._lastAppliedIntensity >= 0 &&
      Math.abs(next - this._lastAppliedIntensity) < 0.005 &&
      this._lastAppliedWonderTempo === this._wonderTempo
    ) {
      return;
    }
    this._applyStemMix(0.28);
  }

  /**
   * Whimsy Mode pitch & filter bloom transition: smoothly lifts BGM playbackRate to 1.12x
   * with a velvety lowpass bloom + sparkle high-shelf lift, and glides warmly back to 1.0x
   * when Whimsy Mode ends (zero AudioContext construction pre-gesture, zero audio pops).
   */
  setWonderTempo(active: boolean): void {
    const next = Boolean(active);
    const changed = this._wonderTempo !== next;
    this._wonderTempo = next;
    const rate = next ? 1.12 : 1.0;
    const ctx = this._ctx;
    if (ctx && ctx.state !== 'closed') {
      const now = ctx.currentTime;
      if (this._bgmSources.size > 0) {
        for (const src of this._bgmSources.values()) {
          try {
            src.playbackRate.cancelScheduledValues(now);
            src.playbackRate.setValueAtTime(src.playbackRate.value, now);
            src.playbackRate.setTargetAtTime(rate, now, next ? 0.28 : 0.34);
          } catch {}
        }
      }
      if (this._musicFilter && !this._paused) {
        try {
          const f = this._musicFilter.frequency;
          const q = this._musicFilter.Q;
          f.cancelScheduledValues(now);
          q.cancelScheduledValues(now);
          const curF = clamp(f.value || 18000, 800, 20000);
          f.setValueAtTime(curF, now);
          q.setValueAtTime(clamp(q.value || 0.7, 0.5, 4.0), now);
          if (changed && next) {
            // Soft velvet dip then wide radiant bloom open
            f.exponentialRampToValueAtTime(2600, now + 0.08);
            f.exponentialRampToValueAtTime(18500, now + 0.62);
            q.linearRampToValueAtTime(1.85, now + 0.14);
            q.setTargetAtTime(0.85, now + 0.24, 0.24);
          } else if (changed && !next) {
            // Warm gentle exhale back to sunlit clarity
            f.exponentialRampToValueAtTime(4200, now + 0.09);
            f.exponentialRampToValueAtTime(18000, now + 0.56);
            q.setTargetAtTime(0.7, now + 0.1, 0.22);
          } else {
            f.setTargetAtTime(next ? 18500 : 18000, now, 0.18);
            q.setTargetAtTime(next ? 0.85 : 0.7, now, 0.18);
          }
        } catch {}
      }
      if (this._musicShimmer) {
        try {
          const sg = this._musicShimmer.gain;
          sg.cancelScheduledValues(now);
          sg.setValueAtTime(sg.value, now);
          sg.setTargetAtTime(next ? 3.2 : 0.0, now, next ? 0.28 : 0.32);
        } catch {}
      }
      this._applyStemMix(0.32);
    }
    if (changed && this._gestureUnlocked && !this._muted) {
      if (next) {
        if (!this._playBuffer('star_pickup', { gain: 0.68, rate: 1.15 })) {
          this._synthStar();
        }
        this._synthWhimsyBloom(true);
      } else {
        if (!this._playBuffer('checkpoint_flag', { gain: 0.64, rate: 1.08 })) {
          this._synthStar();
        }
        this._synthWhimsyBloom(false);
      }
    }
  }

  resetCoinCombo(): void {
    this._coinComboStep = 0;
    this._lastCoinPickupMs = -Infinity;
  }

  /**
   * Hardened full playback-state reset for rapid Restart (R) / Respawn flows:
   * cancels any stale duck/filter/Whimsy sweeps, silences proximity loops, and
   * restores clean sunlit BGM clarity with zero audio pops or pre-gesture leaks.
   */
  resetPlaybackState(): void {
    this._coinComboStep = 0;
    this._lastCoinPickupMs = -Infinity;
    this._paused = false;
    this._wonderTempo = false;
    this._lastAppliedIntensity = -1;
    this._lastAppliedWonderTempo = null;
    this._sawTargetIntensity = 0;
    this._sawTargetPan = 0;
    this._waterfallTargetIntensity = 0;
    this._waterfallTargetPan = 0;
    this._lastWaterfallGain = 0;
    this._silenceSaw(0.03);
    this._silenceWaterfall(0.04);

    const ctx = this._ctx;
    if (!ctx || ctx.state === 'closed') return;
    const now = ctx.currentTime;
    for (const src of this._bgmSources.values()) {
      try {
        src.playbackRate.cancelScheduledValues(now);
        src.playbackRate.setValueAtTime(src.playbackRate.value, now);
        src.playbackRate.setTargetAtTime(1.0, now, 0.06);
      } catch {}
    }
    if (this._musicDuck) {
      try {
        const g = this._musicDuck.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(clamp(g.value, 0.0001, 1.5), now);
        g.setTargetAtTime(1.0, now, 0.06);
      } catch {}
    }
    if (this._musicFilter) {
      try {
        const f = this._musicFilter.frequency;
        const q = this._musicFilter.Q;
        f.cancelScheduledValues(now);
        q.cancelScheduledValues(now);
        f.setValueAtTime(clamp(f.value || 18000, 400, 20000), now);
        q.setValueAtTime(clamp(q.value || 0.7, 0.5, 4.0), now);
        f.setTargetAtTime(18000, now, 0.06);
        q.setTargetAtTime(0.7, now, 0.06);
      } catch {}
    }
    if (this._musicShimmer) {
      try {
        const sg = this._musicShimmer.gain;
        sg.cancelScheduledValues(now);
        sg.setValueAtTime(sg.value, now);
        sg.setTargetAtTime(0.0, now, 0.06);
      } catch {}
    }
    if (this._ambienceBus) {
      try {
        const ag = this._ambienceBus.gain;
        ag.cancelScheduledValues(now);
        ag.setValueAtTime(clamp(ag.value, 0.0001, 1.5), now);
        ag.setTargetAtTime(this._ambienceVolume, now, 0.06);
      } catch {}
    }
    this._applyStemMix(0.08);
  }

  /**
   * Gentle Pause drawer low-pass + gain ducking (restores smoothly on Resume;
   * NEVER constructs or resumes AudioContext pre-gesture).
   */
  setPaused(paused: boolean): void {
    const next = Boolean(paused);
    if (this._paused === next) return;
    this._paused = next;
    const ctx = this._ctx;
    if (!ctx || ctx.state === 'closed') return;
    const now = ctx.currentTime;
    if (this._musicDuck) {
      try {
        const g = this._musicDuck.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(clamp(g.value, 0.0001, 1.5), now);
        g.setTargetAtTime(next ? 0.34 : 1.0, now, next ? 0.08 : 0.14);
      } catch {}
    }
    if (this._musicFilter) {
      try {
        const f = this._musicFilter.frequency;
        const q = this._musicFilter.Q;
        f.cancelScheduledValues(now);
        q.cancelScheduledValues(now);
        f.setValueAtTime(clamp(f.value || 18000, 400, 20000), now);
        q.setValueAtTime(clamp(q.value || 0.7, 0.5, 4.0), now);
        f.setTargetAtTime(next ? 950 : this._wonderTempo ? 18500 : 18000, now, next ? 0.09 : 0.15);
        q.setTargetAtTime(next ? 0.65 : this._wonderTempo ? 0.85 : 0.7, now, 0.12);
      } catch {}
    }
    if (this._ambienceBus) {
      try {
        const ag = this._ambienceBus.gain;
        ag.cancelScheduledValues(now);
        ag.setValueAtTime(clamp(ag.value, 0.0001, 1.5), now);
        ag.setTargetAtTime(next ? this._ambienceVolume * 0.35 : this._ambienceVolume, now, 0.1);
      } catch {}
    }
  }

  private _applyStemMix(tau = 0.25): void {
    if (!this._ctx || this._stemGains.size === 0) return;
    const now = this._ctx.currentTime;
    const x = this._musicIntensity;
    const whimsyBoost = this._wonderTempo ? 0.18 : 0;
    const bass = this._stemGains.get('bgm_rhythm_bass');
    if (bass) bass.gain.setTargetAtTime(0.78 + 0.16 * x, now, tau);
    const flute = this._stemGains.get('bgm_melody_flute');
    if (flute) flute.gain.setTargetAtTime(0.45 + 0.55 * Math.min(1, x * 1.45), now, tau);
    const sparkle = this._stemGains.get('bgm_sparkle_perc');
    if (sparkle) sparkle.gain.setTargetAtTime(clamp(0.06 + 0.90 * Math.pow(x, 1.25) + whimsyBoost, 0.06, 1.02), now, tau);
    this._lastAppliedIntensity = x;
    this._lastAppliedWonderTempo = this._wonderTempo;
  }

  bindMuteKey(onToggle?: (muted: boolean) => void): void {
    this._bindMuteKeyFlag = true;
    if (typeof onToggle === 'function') {
      this._onMuteChange = onToggle;
    }
  }

  setMuted(val: boolean): boolean {
    const next = Boolean(val);
    if (this._muted === next) return this._muted;
    this._muted = next;
    if (this._master && this._ctx) {
      const now = this._ctx.currentTime;
      this._master.gain.cancelScheduledValues(now);
      this._master.gain.setTargetAtTime(this._muted ? 0.0 : this._masterVolume, now, 0.02);
    }
    if (this._muted) {
      this._silenceSaw(0.03);
      this._silenceWaterfall(0.03);
    } else {
      this.preload();
      if (this._gestureUnlocked) {
        this.unlock();
        if (this._musicWanted || this._autoMusic) {
          this.startMusic();
        }
        if (this._sawTargetIntensity > 0.005) {
          this.setSawProximity(this._sawTargetIntensity, this._sawTargetPan);
        }
        if (this._waterfallTargetIntensity > 0.005) {
          this.setWaterfallProximity(this._waterfallTargetIntensity, this._waterfallTargetPan);
        }
      }
    }
    this._persist();
    if (this._onMuteChange) {
      this._onMuteChange(this._muted);
    }
    return this._muted;
  }

  toggleMute(): boolean {
    return this.setMuted(!this._muted);
  }

  unlock(): AudioContext | null {
    if (this._disposed || typeof window === 'undefined') return null;
    const userAct = getUserActivation();
    if (!this._gestureUnlocked && userAct && !userAct.isActive && !userAct.hasBeenActive) {
      return null;
    }
    this._gestureUnlocked = true;

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this._ctx) {
      try {
        const ctx: AudioContext = new AudioCtx();
        this._ctx = ctx;
        if (typeof ctx.addEventListener === 'function') {
          ctx.addEventListener('statechange', this._handleStateChange);
        }

        // Transparent master-bus safety limiter right before destination so overlapping
        // SFX + BGM + Goal Star fanfare can NEVER digitally clip or soundbreak.
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -4;
        limiter.knee.value = 8;
        limiter.ratio.value = 10;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.12;
        limiter.connect(ctx.destination);

        const master = ctx.createGain();
        master.gain.value = this._muted ? 0.0 : this._masterVolume;
        master.connect(limiter);

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 3.5;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.18;
        compressor.connect(master);

        const warmth = ctx.createBiquadFilter();
        warmth.type = 'lowshelf';
        warmth.frequency.value = 175;
        warmth.gain.value = 1.8;
        warmth.connect(compressor);

        const sfxBus = ctx.createGain();
        sfxBus.gain.value = this._sfxVolume;
        sfxBus.connect(warmth);

        const musicDuck = ctx.createGain();
        musicDuck.gain.value = this._paused ? 0.34 : 1.0;
        musicDuck.connect(warmth);

        const musicShimmer = ctx.createBiquadFilter();
        musicShimmer.type = 'highshelf';
        musicShimmer.frequency.value = 2600;
        musicShimmer.gain.value = this._wonderTempo ? 3.2 : 0.0;
        musicShimmer.connect(musicDuck);

        const musicFilter = ctx.createBiquadFilter();
        musicFilter.type = 'lowpass';
        musicFilter.frequency.value = this._paused ? 950 : this._wonderTempo ? 18500 : 18000;
        musicFilter.Q.value = this._paused ? 0.65 : this._wonderTempo ? 0.85 : 0.7;
        musicFilter.connect(musicShimmer);

        const musicBus = ctx.createGain();
        musicBus.gain.value = this._musicVolume;
        musicBus.connect(musicFilter);

        for (const stem of BGM_STEMS) {
          const g = ctx.createGain();
          g.gain.value = stem === 'bgm_sparkle_perc' ? 0.42 : 0.85;
          g.connect(musicBus);
          this._stemGains.set(stem, g);
        }

        const ambienceBus = ctx.createGain();
        ambienceBus.gain.value = this._ambienceVolume;
        ambienceBus.connect(warmth);

        this._limiter = limiter;
        this._master = master;
        this._compressor = compressor;
        this._warmth = warmth;
        this._sfxBus = sfxBus;
        this._musicDuck = musicDuck;
        this._musicShimmer = musicShimmer;
        this._musicFilter = musicFilter;
        this._musicBus = musicBus;
        this._ambienceBus = ambienceBus;
        this._noiseBuffer = this._createNoiseBuffer(ctx);
        this._applyStemMix(0.02);
      } catch {
        return null;
      }
    }

    if (this._isResumableState(this._ctx) && !this._hiddenSuspended) {
      this._ctx.resume().catch(() => {});
    }

    if (!this._muted) {
      this.preload();
      this._decodeAllAvailable();
    }
    return this._ctx;
  }

  /**
   * Non-blocking raw `.ogg`/`.mp3` ArrayBuffer prefetch during loading splash.
   * NEVER creates or resumes AudioContext (0 autoplay warnings!).
   */
  preloadRaw(): Promise<void> {
    if (this._disposed || typeof fetch !== 'function') return Promise.resolve();
    this._preloadStarted = true;
    const priorityOrder: string[] = [
      ...CRITICAL_SFX_STEMS,
      ...STAGGERED_LOOP_STEMS,
      ...SOUND_STEMS.filter(
        (s) =>
          !(CRITICAL_SFX_STEMS as readonly string[]).includes(s) &&
          !(STAGGERED_LOOP_STEMS as readonly string[]).includes(s),
      ),
    ];
    const fetches = priorityOrder.map((stem) => this._fetchKey(stem));
    return Promise.all(fetches).then(() => undefined);
  }

  preload(): void {
    if (this._disposed || this._preloadStarted) return;
    void this.preloadRaw();
  }

  private _fetchKey(key: string): Promise<ArrayBuffer | null> {
    if (this._rawCache.has(key) || this._fetchPromises.has(key)) {
      return this._fetchPromises.get(key) ?? Promise.resolve(this._rawCache.get(key) ?? null);
    }
    if (typeof fetch !== 'function') return Promise.resolve(null);
    if (!(SOUND_STEMS as readonly string[]).includes(key)) return Promise.resolve(null);

    const primaryExt = this._preferredExt;
    const fallbackExt = this._fallbackExt;
    const primaryUrl = `${this._baseUrl}${key}.${primaryExt}`;
    const fallbackUrl = `${this._baseUrl}${key}.${fallbackExt}`;

    const p = fetch(primaryUrl)
      .then((res) => {
        if (res.ok) {
          return res.arrayBuffer().then((ab) => ({ ab, ext: primaryExt }));
        }
        return fetch(fallbackUrl).then((r2) =>
          r2.ok ? r2.arrayBuffer().then((ab) => ({ ab, ext: fallbackExt })) : null,
        );
      })
      .then((result) => {
        const ab = result?.ab ?? null;
        if (ab && result && !this._disposed) {
          this._rawCache.set(key, ab);
          this._rawFormat.set(key, result.ext);
          if (this._gestureUnlocked && this._ctx && this._ctx.state !== 'closed') {
            this._enqueueDecode(key);
          }
        }
        return ab;
      })
      .catch(() => null);

    this._fetchPromises.set(key, p);
    return p;
  }

  /**
   * Staggered priority decode queue (eliminates first-keypress decode spike!):
   *   1. Critical gameplay SFX decoded immediately
   *   2. 1 Lyria BGM/ambience stem per 40ms tick
   *   3. Remaining SFX 2 per idle frame
   */
  private _decodeAllAvailable(): void {
    if (!this._gestureUnlocked || !this._ctx || this._ctx.state === 'closed') return;
    const ordered: string[] = [
      ...CRITICAL_SFX_STEMS,
      ...STAGGERED_LOOP_STEMS,
      ...SOUND_STEMS.filter(
        (s) =>
          !(CRITICAL_SFX_STEMS as readonly string[]).includes(s) &&
          !(STAGGERED_LOOP_STEMS as readonly string[]).includes(s),
      ),
    ];
    for (const key of ordered) {
      if (this._rawCache.has(key)) {
        this._enqueueDecode(key);
      }
    }
  }

  private _enqueueDecode(key: string, highPriority = false): void {
    if (
      this._disposed ||
      this._buffers.has(key) ||
      this._decodePromises.has(key) ||
      this._failedDecodeKeys.has(key)
    ) {
      return;
    }
    const idx = this._decodeQueue.indexOf(key);
    if (idx !== -1) {
      if (highPriority && idx > 0) {
        this._decodeQueue.splice(idx, 1);
        this._decodeQueue.unshift(key);
      }
    } else if (highPriority) {
      this._decodeQueue.unshift(key);
    } else {
      this._decodeQueue.push(key);
    }
    this._scheduleDecodePump();
  }

  private _scheduleDecodePump(delayMs = 0): void {
    if (this._disposed || this._decodeScheduled || this._decodeQueue.length === 0) return;
    if (!this._gestureUnlocked || !this._ctx || this._ctx.state === 'closed') return;
    this._decodeScheduled = true;

    const run = () => {
      this._decodeScheduled = false;
      this._decodeTimer = null;
      this._pumpDecodeQueue();
    };

    if (delayMs > 0) {
      this._decodeTimer = setTimeout(run, delayMs);
    } else if (typeof window !== 'undefined' && typeof (window as any).requestIdleCallback === 'function') {
      (window as any).requestIdleCallback(run, { timeout: 36 });
    } else {
      this._decodeTimer = setTimeout(run, 16);
    }
  }

  private _pumpDecodeQueue(): void {
    if (this._disposed || !this._gestureUnlocked || !this._ctx || this._ctx.state === 'closed') return;
    if (this._decodeQueue.length === 0) return;

    const next = this._decodeQueue[0];
    // Tier 1: Critical tiny gameplay SFX — decode immediately
    if ((CRITICAL_SFX_STEMS as readonly string[]).includes(next)) {
      while (
        this._decodeQueue.length > 0 &&
        (CRITICAL_SFX_STEMS as readonly string[]).includes(this._decodeQueue[0])
      ) {
        const k = this._decodeQueue.shift()!;
        this._decodeKey(k);
      }
      if (this._decodeQueue.length > 0) {
        this._scheduleDecodePump(16);
      }
      return;
    }

    // Tier 2: Large 16s Lyria BGM & ambience loops — strictly 1 stem per 40ms tick
    if ((STAGGERED_LOOP_STEMS as readonly string[]).includes(next)) {
      const k = this._decodeQueue.shift()!;
      this._decodeKey(k);
      if (this._decodeQueue.length > 0) {
        this._scheduleDecodePump(40);
      }
      return;
    }

    // Tier 3: Remaining SFX — 2 per idle frame
    for (let i = 0; i < 2 && this._decodeQueue.length > 0; i++) {
      const k = this._decodeQueue.shift()!;
      this._decodeKey(k);
    }
    if (this._decodeQueue.length > 0) {
      this._scheduleDecodePump(24);
    }
  }

  private _decodeKey(key: string): void {
    if (this._buffers.has(key) || this._decodePromises.has(key) || this._failedDecodeKeys.has(key)) return;
    if (!this._gestureUnlocked || !this._ctx || this._ctx.state === 'closed') return;
    const raw = this._rawCache.get(key);
    if (!raw || raw.byteLength === 0) return;

    const rawFmt = this._rawFormat.get(key) ?? this._preferredExt;
    const fetchAndDecodeExt = (ext: 'ogg' | 'mp3'): Promise<AudioBuffer | null> => {
      if (typeof fetch !== 'function' || this._disposed) return Promise.resolve(null);
      const altUrl = `${this._baseUrl}${key}.${ext}`;
      return fetch(altUrl)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((ab) => {
          if (!ab || !this._ctx || this._ctx.state === 'closed') return null;
          this._rawCache.set(key, ab);
          this._rawFormat.set(key, ext);
          return this._ctx.decodeAudioData(ab.slice(0));
        })
        .then((audioBuf) => {
          if (audioBuf && !this._disposed) {
            this._buffers.set(key, audioBuf);
            this._bufferFormat.set(key, ext);
            if (LOOP_KEYS.has(key)) this._onLoopBufferReady(key);
          } else if (!this._disposed) {
            this._failedDecodeKeys.add(key);
          }
          return audioBuf;
        })
        .catch(() => {
          if (!this._disposed) this._failedDecodeKeys.add(key);
          return null;
        });
    };

    // If an earlier stem already proved the initial primary format undecodable and flipped
    // `_preferredExt`, skip doomed decode attempts on stale prefetched bytes and fetch preferred directly.
    if (rawFmt !== this._preferredExt) {
      this._decodePromises.set(key, fetchAndDecodeExt(this._preferredExt));
      return;
    }

    let p: Promise<AudioBuffer | null>;
    try {
      const copy = raw.slice(0);
      p = this._ctx
        .decodeAudioData(copy)
        .then((audioBuf) => {
          if (this._disposed) return null;
          this._buffers.set(key, audioBuf);
          this._bufferFormat.set(key, rawFmt);
          if (LOOP_KEYS.has(key)) {
            this._onLoopBufferReady(key);
          }
          return audioBuf;
        })
        .catch(() => {
          const altExt: 'ogg' | 'mp3' = rawFmt === 'ogg' ? 'mp3' : 'ogg';
          // Flip preferred format immediately after first primary decode failure so remaining stems
          // never double-fetch or attempt doomed decodes on the unsupported format.
          if (this._preferredExt === rawFmt) {
            this._preferredExt = altExt;
            this._fallbackExt = rawFmt;
          }
          return fetchAndDecodeExt(altExt);
        });
    } catch {
      this._failedDecodeKeys.add(key);
      return;
    }
    this._decodePromises.set(key, p);
  }

  private _onLoopBufferReady(key: string): void {
    if (!this._gestureUnlocked || this._muted || this._disposed || !this._ctx) return;
    if (((BGM_STEMS as readonly string[]).includes(key) || key === 'amb_meadow_breeze') && this._musicWanted) {
      this._ensureMusicLoopsPlaying();
    } else if (key === 'saw_whir' && this._sawTargetIntensity > 0.005) {
      this.setSawProximity(this._sawTargetIntensity, this._sawTargetPan);
    }
  }

  private _handleGesture(): void {
    if (this._disposed) return;
    const ctx = this.unlock();
    if (ctx && !this._muted && this._autoMusic && !this._musicWanted) {
      this.startMusic();
    }
  }

  private _handleKeyDown(ev: KeyboardEvent): void {
    if (this._disposed || isNonActivatingKeyEvent(ev)) return;
    const userAct = getUserActivation();
    if (userAct && !userAct.isActive) return;
    if (this._bindMuteKeyFlag && !ev.repeat && (ev.key === 'm' || ev.key === 'M')) {
      this._gestureUnlocked = true;
      this.toggleMute();
      return;
    }
    const ctx = this.unlock();
    if (ctx && !this._muted && this._autoMusic && !this._musicWanted) {
      this.startMusic();
    }
  }

  private _isResumableState(ctx: AudioContext): boolean {
    const state = ctx.state as string;
    return state === 'suspended' || state === 'interrupted';
  }

  private _handleStateChange(): void {
    if (this._disposed || !this._ctx || this._ctx.state === 'closed') return;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (this._isResumableState(this._ctx)) {
      if (this._gestureUnlocked && !this._muted && !this._hiddenSuspended && !isHidden) {
        this._ctx.resume().catch(() => {});
      }
    } else if (this._ctx.state === 'running') {
      if (this._gestureUnlocked && !this._muted && !this._hiddenSuspended && !isHidden) {
        if (this._musicWanted && (this._bgmSources.size === 0 || !this._ambSource)) {
          this._ensureMusicLoopsPlaying();
        }
        if (this._sawTargetIntensity > 0.005) {
          this.setSawProximity(this._sawTargetIntensity, this._sawTargetPan);
        }
        if (this._waterfallTargetIntensity > 0.005) {
          this.setWaterfallProximity(this._waterfallTargetIntensity, this._waterfallTargetPan);
        }
      }
    }
  }

  private _handleVisibility(): void {
    if (this._disposed || !this._ctx || this._ctx.state === 'closed') return;
    if (typeof document !== 'undefined' && document.hidden) {
      this._hiddenSuspended = true;
      this._ctx.suspend().catch(() => {});
    } else {
      this._hiddenSuspended = false;
      if (this._gestureUnlocked && !this._muted && this._isResumableState(this._ctx)) {
        this._ctx.resume().catch(() => {});
      }
    }
  }

  private _ready(): AudioContext | null {
    if (!this._gestureUnlocked || this._muted || this._disposed || this._hiddenSuspended) return null;
    if (!this._ctx || !this._sfxBus || this._ctx.state === 'closed') return null;
    if (this._isResumableState(this._ctx)) {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  private _allowTrigger(cueKey: string, minIntervalMs: number): boolean {
    if (minIntervalMs <= 0) return true;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = this._lastPlayedMs.get(cueKey) ?? -Infinity;
    if (now - prev < minIntervalMs) return false;
    this._lastPlayedMs.set(cueKey, now);
    return true;
  }

  private _createPanner(ctx: AudioContext, pan: number): StereoPannerNode | null {
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(Number(pan) || 0, -1, 1);
      return p;
    }
    return null;
  }

  private _playBuffer(
    key: string,
    {
      gain = 1.0,
      rate = 1.0,
      pan = 0.0,
      delay = 0.0,
      bus = null,
    }: { gain?: number; rate?: number; pan?: number; delay?: number; bus?: AudioNode | null } = {},
  ): boolean {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return false;
    const buf = this._buffers.get(key);
    if (!buf) {
      if (!this._failedDecodeKeys.has(key)) {
        if (this._rawCache.has(key)) {
          this._enqueueDecode(key, true);
        } else {
          this._fetchKey(key);
        }
      }
      return false;
    }

    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = clamp(rate, 0.4, 2.5);

      const g = ctx.createGain();
      g.gain.value = clamp(gain, 0.0, 2.0);

      const targetBus = bus || this._sfxBus;
      const panner = Math.abs(pan) > 0.005 ? this._createPanner(ctx, pan) : null;

      src.connect(g);
      if (panner) {
        g.connect(panner);
        panner.connect(targetBus);
      } else {
        g.connect(targetBus);
      }

      const when = ctx.currentTime + Math.max(0, delay);
      src.start(when);
      return true;
    } catch {
      return false;
    }
  }

  private _duckMusic(duckLevel = 0.22, holdSec = 1.4, recoverSec = 0.7, attackTau = 0.06): void {
    if (!this._ctx || !this._musicDuck) return;
    const now = this._ctx.currentTime;
    const g = this._musicDuck.gain;
    const targetRecover = this._paused ? 0.34 : 1.0;
    g.cancelScheduledValues(now);
    g.setValueAtTime(clamp(g.value, 0.0001, 1.5), now);
    g.setTargetAtTime(duckLevel, now, attackTau);
    g.setTargetAtTime(targetRecover, now + holdSec, recoverSec * 0.4);
  }

  private _flushPendingStopNodes(): void {
    if (this._stopMusicTimer !== null) {
      clearTimeout(this._stopMusicTimer);
      this._stopMusicTimer = null;
    }
    if (this._pendingStopNodes.length === 0) return;
    const nodes = this._pendingStopNodes.splice(0, this._pendingStopNodes.length);
    for (const node of nodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {}
    }
  }

  private _configureLoopSource(src: AudioBufferSourceNode, buf: AudioBuffer, key: string): void {
    src.buffer = buf;
    src.loop = true;
    const fmt = this._bufferFormat.get(key) ?? this._preferredExt;
    if (fmt === 'mp3' && Number.isFinite(buf.duration) && buf.duration > 0.06) {
      // Eliminate Safari LAME MP3 encoder delay (~25.06ms) & end-padding seam click on loops
      src.loopStart = 0.026;
      src.loopEnd = Math.max(0.05, buf.duration - 0.026);
    }
  }

  startMusic(): void {
    if (this._disposed) return;
    this._musicWanted = true;
    // Immediately stop & disconnect any fading-out BGM/ambience sources before starting new ones
    // so rapid stopMusic() -> startMusic() within 260ms never leaks a concurrent double-BGM set.
    this._flushPendingStopNodes();
    if (this._muted || !this._gestureUnlocked) return;
    const ctx = this.unlock();
    if (!ctx) return;

    if (this._musicDuck) {
      const now = ctx.currentTime;
      this._musicDuck.gain.cancelScheduledValues(now);
      this._musicDuck.gain.setTargetAtTime(this._paused ? 0.34 : 1.0, now, 0.18);
    }
    this._ensureMusicLoopsPlaying();
  }

  stopMusic(): void {
    this._musicWanted = false;
    this._flushPendingStopNodes();
    const ctx = this._ctx;
    if (ctx && this._musicBus && this._ambienceBus) {
      const now = ctx.currentTime;
      this._musicBus.gain.cancelScheduledValues(now);
      this._musicBus.gain.setTargetAtTime(0.0, now, 0.08);
      this._ambienceBus.gain.cancelScheduledValues(now);
      this._ambienceBus.gain.setTargetAtTime(0.0, now, 0.08);
    }
    const bgms = [...this._bgmSources.values()];
    const amb = this._ambSource;
    this._bgmSources.clear();
    this._ambSource = null;
    for (const s of bgms) this._pendingStopNodes.push(s);
    if (amb) this._pendingStopNodes.push(amb);
    if (this._pendingStopNodes.length > 0) {
      if (this._disposed) {
        this._flushPendingStopNodes();
      } else {
        this._stopMusicTimer = setTimeout(() => {
          this._flushPendingStopNodes();
        }, 260);
      }
    }
  }

  private _ensureMusicLoopsPlaying(): void {
    if (
      !this._gestureUnlocked ||
      this._muted ||
      this._disposed ||
      !this._ctx ||
      !this._musicBus ||
      !this._ambienceBus ||
      this._ctx.state === 'closed'
    ) {
      return;
    }
    const ctx = this._ctx;
    const now = ctx.currentTime;

    if (this._bgmSources.size === 0) {
      const allReady = BGM_STEMS.every((k) => this._buffers.has(k));
      if (allReady) {
        const startAt = now + 0.02;
        this._musicBus.gain.cancelScheduledValues(now);
        this._musicBus.gain.setValueAtTime(0.0001, now);
        this._musicBus.gain.linearRampToValueAtTime(this._musicVolume, startAt + 0.65);

        for (const stem of BGM_STEMS) {
          const src = ctx.createBufferSource();
          this._configureLoopSource(src, this._buffers.get(stem)!, stem);
          src.playbackRate.value = this._wonderTempo ? 1.12 : 1.0;
          const gainNode = this._stemGains.get(stem);
          if (gainNode) src.connect(gainNode);
          src.start(startAt);
          this._bgmSources.set(stem, src);
        }
        this._applyStemMix(0.05);
      } else {
        for (const stem of BGM_STEMS) this._fetchKey(stem);
      }
    }

    if (!this._ambSource) {
      const ambBuf = this._buffers.get('amb_meadow_breeze');
      if (ambBuf) {
        const src = ctx.createBufferSource();
        this._configureLoopSource(src, ambBuf, 'amb_meadow_breeze');
        src.connect(this._ambienceBus);
        this._ambienceBus.gain.cancelScheduledValues(now);
        this._ambienceBus.gain.setValueAtTime(0.0001, now);
        this._ambienceBus.gain.linearRampToValueAtTime(this._ambienceVolume, now + 0.85);
        src.start(now);
        this._ambSource = src;
      } else {
        this._fetchKey('amb_meadow_breeze');
      }
    }
  }

  setSawProximity(intensity = 0, pan = 0): void {
    const level = clamp(Number(intensity) || 0, 0, 1);
    const p = clamp(Number(pan) || 0, -1, 1);
    this._sawTargetIntensity = level;
    this._sawTargetPan = p;

    if (!this._gestureUnlocked || this._muted || this._disposed || this._hiddenSuspended) {
      this._silenceSaw(0.04);
      return;
    }

    if (level <= 0.005) {
      this._silenceSaw(0.06);
      return;
    }

    if (!this._ctx || !this._sfxBus || this._ctx.state !== 'running') return;
    if (this._sawSleepTimer !== null) {
      clearTimeout(this._sawSleepTimer);
      this._sawSleepTimer = null;
    }
    const ctx = this._ctx;
    const now = ctx.currentTime;

    if (!this._sawSource) {
      const buf = this._buffers.get('saw_whir');
      if (!buf) {
        this._fetchKey('saw_whir');
        return;
      }
      const src = ctx.createBufferSource();
      this._configureLoopSource(src, buf, 'saw_whir');

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);

      const panner = this._createPanner(ctx, p);
      src.connect(gain);
      if (panner) {
        gain.connect(panner);
        panner.connect(this._sfxBus);
      } else {
        gain.connect(this._sfxBus);
      }
      src.start(now);
      this._sawSource = src;
      this._sawGain = gain;
      this._sawPanner = panner;
    }

    if (this._sawGain) {
      this._sawGain.gain.setTargetAtTime(level * level * 0.34, now, 0.05);
    }
    if (this._sawPanner) {
      this._sawPanner.pan.setTargetAtTime(p, now, 0.05);
    }
  }

  private _releaseSawNodes(): void {
    if (this._sawSleepTimer !== null) {
      clearTimeout(this._sawSleepTimer);
      this._sawSleepTimer = null;
    }
    if (this._sawSource) {
      try {
        this._sawSource.stop();
        this._sawSource.disconnect();
      } catch {}
      this._sawSource = null;
    }
    for (const node of [this._sawGain, this._sawPanner]) {
      try {
        node?.disconnect();
      } catch {}
    }
    this._sawGain = null;
    this._sawPanner = null;
  }

  private _silenceSaw(tau = 0.05): void {
    if (this._sawGain && this._ctx && this._ctx.state !== 'closed') {
      try {
        this._sawGain.gain.setTargetAtTime(0.0, this._ctx.currentTime, tau);
      } catch {}
    }
    if (this._sawSource && this._sawSleepTimer === null && !this._disposed) {
      this._sawSleepTimer = setTimeout(() => {
        this._sawSleepTimer = null;
        if (this._disposed || this._muted || this._hiddenSuspended || this._sawTargetIntensity <= 0.005) {
          this._releaseSawNodes();
        }
      }, 2200);
    }
  }

  /**
   * Proximity waterfall rush soundscape: smoothly modulates warm alpine water spray
   * through `_ambienceBus` -> master safety limiter as Mango approaches Waterfall Gaps.
   * Zero per-frame allocations & strict pre-gesture gating (`0` autoplay warnings).
   */
  setWaterfallProximity(intensity = 0, pan = 0): void {
    const level = clamp(Number(intensity) || 0, 0, 1);
    const p = clamp(Number(pan) || 0, -1, 1);
    this._waterfallTargetIntensity = level;
    this._waterfallTargetPan = p;

    if (!this._gestureUnlocked || this._muted || this._disposed || this._hiddenSuspended || this._paused) {
      this._silenceWaterfall(0.05);
      return;
    }

    if (level <= 0.008) {
      this._silenceWaterfall(0.08);
      return;
    }

    const ctx = this._ctx;
    if (!ctx || !this._ambienceBus || !this._noiseBuffer || ctx.state !== 'running') return;
    if (this._waterfallSleepTimer !== null) {
      clearTimeout(this._waterfallSleepTimer);
      this._waterfallSleepTimer = null;
    }
    const now = ctx.currentTime;

    if (!this._waterfallSource) {
      try {
        const src = ctx.createBufferSource();
        src.buffer = this._noiseBuffer;
        src.loop = true;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 720;
        bp.Q.value = 0.65;

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2400;
        lp.Q.value = 0.7;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);

        const panner = this._createPanner(ctx, p);
        src.connect(bp);
        bp.connect(lp);
        lp.connect(gain);
        if (panner) {
          gain.connect(panner);
          panner.connect(this._ambienceBus);
        } else {
          gain.connect(this._ambienceBus);
        }
        src.start(now);

        this._waterfallSource = src;
        this._waterfallFilter = bp;
        this._waterfallLowpass = lp;
        this._waterfallGain = gain;
        this._waterfallPanner = panner;
      } catch {
        return;
      }
    }

    const targetGain = level * level * 0.22;
    if (Math.abs(targetGain - this._lastWaterfallGain) > 0.003) {
      this._lastWaterfallGain = targetGain;
      try {
        this._waterfallGain?.gain.setTargetAtTime(targetGain, now, 0.09);
        this._waterfallFilter?.frequency.setTargetAtTime(560 + level * 460, now, 0.11);
        this._waterfallLowpass?.frequency.setTargetAtTime(1600 + level * 1500, now, 0.11);
      } catch {}
    }
    if (this._waterfallPanner && Math.abs(p - this._lastWaterfallPan) > 0.02) {
      this._lastWaterfallPan = p;
      try {
        this._waterfallPanner.pan.setTargetAtTime(p, now, 0.08);
      } catch {}
    }
  }

  private _releaseWaterfallNodes(): void {
    if (this._waterfallSleepTimer !== null) {
      clearTimeout(this._waterfallSleepTimer);
      this._waterfallSleepTimer = null;
    }
    if (this._waterfallSource) {
      try {
        this._waterfallSource.stop();
        this._waterfallSource.disconnect();
      } catch {}
      this._waterfallSource = null;
    }
    for (const node of [this._waterfallFilter, this._waterfallLowpass, this._waterfallGain, this._waterfallPanner]) {
      try {
        node?.disconnect();
      } catch {}
    }
    this._waterfallFilter = null;
    this._waterfallLowpass = null;
    this._waterfallGain = null;
    this._waterfallPanner = null;
    this._lastWaterfallGain = -1;
    this._lastWaterfallPan = 99;
  }

  private _silenceWaterfall(tau = 0.06): void {
    if (this._lastWaterfallGain === 0 && !this._waterfallGain && !this._waterfallSource) return;
    this._lastWaterfallGain = 0;
    if (this._waterfallGain && this._ctx && this._ctx.state !== 'closed') {
      try {
        this._waterfallGain.gain.setTargetAtTime(0.0, this._ctx.currentTime, tau);
      } catch {}
    }
    if (this._waterfallSource && this._waterfallSleepTimer === null && !this._disposed) {
      this._waterfallSleepTimer = setTimeout(() => {
        this._waterfallSleepTimer = null;
        if (
          this._disposed ||
          this._muted ||
          this._hiddenSuspended ||
          this._paused ||
          this._waterfallTargetIntensity <= 0.008
        ) {
          this._releaseWaterfallNodes();
        }
      }, 2200);
    }
  }

  /**
   * Subtle celebratory & tactile foley cues for Mango's expressive platforming moves
   * (Hold-Jump Spring Super-Boost, Roll-Jump, Vine/Rope Mantle, Skid Side-Flip,
   * Crouch-Backflip, Fast-Fall dive, Crumble warning shake, Wall-Jump, Mid-Air Twirl,
   * Water-Skim splash-hop, and Secret Stash eruption). All stereo-panned by world X
   * and routed through `_sfxBus` -> master safety limiter.
   */
  playMoveFlourish(
    kind:
      | 'super_boost'
      | 'roll_jump'
      | 'vine_mantle'
      | 'side_flip'
      | 'backflip'
      | 'fast_fall'
      | 'crumble_shake'
      | 'wall_jump'
      | 'twirl'
      | 'water_skim'
      | 'secret_stash',
    pan = 0,
  ): void {
    if (!this._gestureUnlocked || !this._allowTrigger(`flourish_${kind}`, 90)) return;
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const panner = Math.abs(pan) > 0.005 ? this._createPanner(ctx, pan) : null;
    if (panner) panner.connect(this._sfxBus);
    const dest: AudioNode = panner || this._sfxBus;

    try {
      if (kind === 'super_boost') {
        const freqs = [659.25, 987.77, 1318.51];
        for (let i = 0; i < freqs.length; i++) {
          const t = now + i * 0.032;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freqs[i], t);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(0.068, t + 0.009);
          gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.16);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t);
          osc.stop(t + 0.18);
        }
      } else if (kind === 'roll_jump') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(420, now);
        osc.frequency.exponentialRampToValueAtTime(810, now + 0.11);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.072, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.13);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(now);
        osc.stop(now + 0.15);
      } else if (kind === 'vine_mantle') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(790, now + 0.09);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.064, now + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.115);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(now);
        osc.stop(now + 0.13);
        // Subtle crisp vine-leaf brush rustle
        if (this._noiseBuffer) {
          const nSrc = ctx.createBufferSource();
          nSrc.buffer = this._noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2400, now);
          bp.Q.value = 1.8;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, now);
          ng.gain.linearRampToValueAtTime(0.055, now + 0.012);
          ng.gain.exponentialRampToValueAtTime(0.0006, now + 0.085);
          nSrc.connect(bp);
          bp.connect(ng);
          ng.connect(dest);
          nSrc.start(now, Math.random() * 0.4, 0.1);
        }
      } else if (kind === 'side_flip') {
        const freqs = [587.33, 880.0, 1174.66];
        for (let i = 0; i < freqs.length; i++) {
          const t = now + i * 0.028;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freqs[i], t);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(0.065, t + 0.008);
          gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.14);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t);
          osc.stop(t + 0.16);
        }
      } else if (kind === 'backflip') {
        // Joyful buoyant ascending major-6th tuck flourish + airy reverse spin swoosh
        const freqs = [523.25, 659.25, 880.0, 1046.5];
        for (let i = 0; i < freqs.length; i++) {
          const t = now + i * 0.026;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = i === freqs.length - 1 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(freqs[i], t);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(i === freqs.length - 1 ? 0.072 : 0.056, t + 0.008);
          gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.15);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t);
          osc.stop(t + 0.17);
        }
      } else if (kind === 'fast_fall') {
        // Snappy descending air-dive slip + soft filtered breeze drop
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(640, now);
        osc.frequency.exponentialRampToValueAtTime(215, now + 0.12);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.068, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.14);
        osc.connect(gain);
        gain.connect(dest);
        osc.start(now);
        osc.stop(now + 0.16);
        if (this._noiseBuffer) {
          const nSrc = ctx.createBufferSource();
          nSrc.buffer = this._noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2100, now);
          bp.frequency.exponentialRampToValueAtTime(740, now + 0.12);
          bp.Q.value = 1.4;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, now);
          ng.gain.linearRampToValueAtTime(0.065, now + 0.014);
          ng.gain.exponentialRampToValueAtTime(0.0006, now + 0.13);
          nSrc.connect(bp);
          bp.connect(ng);
          ng.connect(dest);
          nSrc.start(now, Math.random() * 0.4, 0.15);
        }
      } else if (kind === 'crumble_shake') {
        // Subtle terracotta clay pebble rattle clicks warning of imminent collapse
        const taps = [620, 790, 540];
        for (let i = 0; i < taps.length; i++) {
          const t = now + i * 0.032;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(taps[i], t);
          osc.frequency.exponentialRampToValueAtTime(taps[i] * 0.62, t + 0.026);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(0.052 - i * 0.006, t + 0.003);
          gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.032);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t);
          osc.stop(t + 0.04);
        }
      } else if (kind === 'wall_jump') {
        // Crisp clay wall kick-off tap + buoyant 2-note spring launch pop
        const kick = ctx.createOscillator();
        const kGain = ctx.createGain();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(245, now);
        kick.frequency.exponentialRampToValueAtTime(112, now + 0.045);
        kGain.gain.setValueAtTime(0.0001, now);
        kGain.gain.linearRampToValueAtTime(0.09, now + 0.005);
        kGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.055);
        kick.connect(kGain);
        kGain.connect(dest);
        kick.start(now);
        kick.stop(now + 0.065);

        const freqs = [493.88, 739.99];
        for (let i = 0; i < freqs.length; i++) {
          const t = now + 0.014 + i * 0.028;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freqs[i], t);
          osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.12, t + 0.09);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(0.068, t + 0.008);
          gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.12);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t);
          osc.stop(t + 0.14);
        }
      } else if (kind === 'twirl') {
        // Playful breezy 360-deg mid-air flutter sparkle + silky air swirl
        const freqs = [659.25, 880.0, 1318.51];
        for (let i = 0; i < freqs.length; i++) {
          const t = now + i * 0.024;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freqs[i], t);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(0.056, t + 0.007);
          gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.11);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t);
          osc.stop(t + 0.13);
        }
        if (this._noiseBuffer) {
          const nSrc = ctx.createBufferSource();
          nSrc.buffer = this._noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(1550, now);
          bp.frequency.exponentialRampToValueAtTime(2900, now + 0.11);
          bp.Q.value = 1.6;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, now);
          ng.gain.linearRampToValueAtTime(0.058, now + 0.014);
          ng.gain.exponentialRampToValueAtTime(0.0006, now + 0.13);
          nSrc.connect(bp);
          bp.connect(ng);
          ng.connect(dest);
          nSrc.start(now, Math.random() * 0.4, 0.15);
        }
      } else if (kind === 'water_skim') {
        // Buoyant alpine water-skip Minnaert bubble chirp + crisp aqua spray shimmer
        const bub = ctx.createOscillator();
        const bGain = ctx.createGain();
        bub.type = 'sine';
        bub.frequency.setValueAtTime(320, now);
        bub.frequency.exponentialRampToValueAtTime(820, now + 0.11);
        bGain.gain.setValueAtTime(0.0001, now);
        bGain.gain.linearRampToValueAtTime(0.095, now + 0.008);
        bGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.14);
        bub.connect(bGain);
        bGain.connect(dest);
        bub.start(now);
        bub.stop(now + 0.16);
        if (this._noiseBuffer) {
          const nSrc = ctx.createBufferSource();
          nSrc.buffer = this._noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2350, now);
          bp.Q.value = 1.1;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, now);
          ng.gain.linearRampToValueAtTime(0.09, now + 0.012);
          ng.gain.exponentialRampToValueAtTime(0.0006, now + 0.16);
          nSrc.connect(bp);
          bp.connect(ng);
          ng.connect(dest);
          nSrc.start(now, Math.random() * 0.4, 0.18);
        }
      } else if (kind === 'secret_stash') {
        // Radiant golden discovery 5-note major-9th treasure chime
        const freqs = [587.33, 739.99, 880.0, 1174.66, 1479.98];
        for (let i = 0; i < freqs.length; i++) {
          const t = now + i * 0.036;
          const isLast = i === freqs.length - 1;
          const dur = isLast ? 0.34 : 0.16;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = isLast ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(freqs[i], t);
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.linearRampToValueAtTime(isLast ? 0.095 : 0.072, t + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0006, t + dur);
          osc.connect(gain);
          gain.connect(dest);
          osc.start(t);
          osc.stop(t + dur + 0.025);
        }
      }
    } catch {}
  }

  playFastFall(pan = 0): void {
    this.playMoveFlourish('fast_fall', pan);
  }

  playCrumbleShake(pan = 0): void {
    this.playMoveFlourish('crumble_shake', pan);
  }

  playBackflip(pan = 0): void {
    this.playMoveFlourish('backflip', pan);
  }

  playWallJump(pan = 0): void {
    this.playMoveFlourish('wall_jump', pan);
  }

  playTwirl(pan = 0): void {
    this.playMoveFlourish('twirl', pan);
  }

  playWaterSkim(pan = 0): void {
    this.playMoveFlourish('water_skim', pan);
  }

  playSecretStash(pan = 0): void {
    this.playMoveFlourish('secret_stash', pan);
  }

  playStep(surface = 'grass', pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('step', 55)) return;
    const isWood = surface === 'wood' || surface === 'bridge';
    const key = isWood ? 'mango_step_wood' : 'mango_step_grass';
    if (!this._playBuffer(key, { gain: isWood ? 0.42 : 0.36, rate: jitterRate(0.07), pan })) {
      this._synthStep(isWood);
    }
  }

  playJump(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('jump', 45)) return;
    if (!this._playBuffer('mango_jump', { gain: 0.68, rate: jitterRate(0.05), pan })) {
      this._synthJump();
    }
    this._hopVoiceCounter++;
    // Subtle, non-repetitive mascot hop chirp every 3rd jump (min 420ms spacing)
    if (this._hopVoiceCounter % 3 === 1 && this._allowTrigger('hop_voice', 420)) {
      this._playBuffer('mango_voice_hop', { gain: 0.3, rate: jitterRate(0.05), pan, delay: 0.014 });
    }
  }

  playLand(surface = 'grass', pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('land', 55)) return;
    const isWood = surface === 'wood' || surface === 'bridge';
    const key = isWood ? 'mango_land_wood' : 'mango_land_grass';
    if (!this._playBuffer(key, { gain: isWood ? 0.62 : 0.56, rate: jitterRate(0.06), pan })) {
      this._synthLand();
    }
  }

  playSkid(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('skid', 110)) return;
    if (!this._playBuffer('mango_skid', { gain: 0.52, rate: jitterRate(0.06), pan })) {
      this._synthSkid(pan);
    }
  }

  playClimb(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('climb', 95)) return;
    if (!this._playBuffer('mango_climb', { gain: 0.46, rate: jitterRate(0.06), pan })) {
      this._synthStep(true);
    }
  }

  playHurt(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('hurt', 120)) return;
    if (!this._playBuffer('mango_hurt', { gain: 0.78, rate: jitterRate(0.04), pan })) {
      this._synthHurt();
    }
    this._playBuffer('mango_voice_ouch', { gain: 0.58, rate: jitterRate(0.05), pan, delay: 0.025 });
  }

  playStomp(combo = 1, pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('stomp', 45)) return;
    const step = clamp((Number(combo) || 1) - 1, 0, 7);
    const rate = Math.pow(2, step / 12) * jitterRate(0.02);
    if (!this._playBuffer('stomp_bounce', { gain: 0.76, rate, pan })) {
      this._synthBounce(Math.min(2, step));
    }
    if (step >= 1) {
      this._playBuffer('mango_voice_hop', { gain: 0.46, rate: 1.02 + step * 0.05, pan, delay: 0.02 });
    }
  }

  playCheckpoint(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('checkpoint', 250)) return;
    if (!this._playBuffer('checkpoint_flag', { gain: 0.78, rate: 1.0, pan })) {
      this._synthStar();
    }
    this._playBuffer('mango_voice_yay', { gain: 0.48, rate: 1.03, pan, delay: 0.08 });
  }

  playGroundPound(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('ground_pound', 90)) return;
    if (!this._playBuffer('ground_pound', { gain: 0.82, rate: jitterRate(0.04), pan })) {
      this._synthLand();
    }
    this._synthGroundPoundSub(pan);
  }

  playUiClick(): void {
    if (!this._gestureUnlocked || !this._allowTrigger('ui_click', 35)) return;
    if (!this._playBuffer('ui_click', { gain: 0.5, rate: jitterRate(0.03) })) {
      this._synthStep(true);
    }
  }

  playPauseOpen(): void {
    if (!this._gestureUnlocked || !this._allowTrigger('pause_open', 100)) return;
    if (!this._playBuffer('pause_open', { gain: 0.56, rate: 1.0 })) {
      this._synthCoin(0);
    }
  }

  playVoiceHop(pan = 0): void {
    if (!this._gestureUnlocked) return;
    this._playBuffer('mango_voice_hop', { gain: 0.52, rate: jitterRate(0.06), pan });
  }

  playVoiceYay(pan = 0): void {
    if (!this._gestureUnlocked) return;
    this._playBuffer('mango_voice_yay', { gain: 0.58, rate: jitterRate(0.04), pan });
  }

  playVoiceOuch(pan = 0): void {
    if (!this._gestureUnlocked) return;
    this._playBuffer('mango_voice_ouch', { gain: 0.58, rate: jitterRate(0.05), pan });
  }

  playCoin(streak?: number, pan = 0): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this._lastCoinPickupMs > COIN_COMBO_RESET_MS) {
      this._coinComboStep = 0;
    }
    const maxStep = COIN_COMBO_SEMITONES.length - 1;
    const explicitStep =
      typeof streak === 'number' && Number.isFinite(streak) ? clamp(Math.round(streak), 0, maxStep) : 0;
    const step = clamp(Math.max(this._coinComboStep, explicitStep), 0, maxStep);
    this._coinComboStep = Math.min(maxStep, step + 1);
    this._lastCoinPickupMs = nowMs;

    if (!this._gestureUnlocked) return;
    const semis = COIN_COMBO_SEMITONES[step];
    const scaleFactor = Math.pow(2, semis / 12);
    const rate = scaleFactor * jitterRate(0.01);
    const gain = clamp(0.62 + step * 0.012, 0.62, 0.72);
    if (!this._playBuffer('coin_pickup', { gain, rate, pan })) {
      this._synthCoin(step);
    }
    // High-streak joyful harmonic bell shimmer (octave sparkle, soft attack = zero pops)
    if (step >= 5) {
      this._synthCoinShimmer(semis, pan);
    }
  }

  playStar(pan = 0): void {
    if (!this._gestureUnlocked) return;
    if (!this._playBuffer('star_pickup', { gain: 0.76, rate: jitterRate(0.02), pan })) {
      this._synthStar();
    }
    this._playBuffer('mango_voice_yay', { gain: 0.44, rate: jitterRate(0.04), pan, delay: 0.06 });
  }

  /**
   * Escalating celebratory harmonic shimmer on Big Whimsy Coins (1/3 -> 2/3 -> 3/3).
   * Strict pre-gesture gating & soft-envelope synths (zero audio clicks/pops).
   */
  playWhimsyCoin(collected = 1, total = 3, pan = 0): void {
    if (!this._gestureUnlocked) return;
    const maxTier = Math.max(1, Math.min(3, Math.round(total || 3)));
    const tier = clamp(Math.round(collected || 1), 1, maxTier);
    const rates = [1.04, 1.12, 1.22];
    const rate = rates[tier - 1] ?? 1.04;
    if (tier >= maxTier) {
      this._duckMusic(0.58, 0.58, 0.45);
    }
    if (!this._playBuffer('star_pickup', { gain: 0.42, rate, pan, delay: 0.04 })) {
      this._synthStar();
    }
    this._synthWhimsyCoinShimmer(tier, pan);
  }

  playWin(): void {
    if (!this._gestureUnlocked || !this._allowTrigger('win', 400)) return;
    // Duck BGM cleanly before peak transient so Goal Star fanfare sits radiantly in the mix
    this._duckMusic(0.06, 2.7, 1.1, 0.025);
    // last_star_win.{ogg,mp3} is LUFS-balanced (-14.5 dB RMS, -1.5 dBTP true peak) to match SFX
    if (!this._playBuffer('last_star_win', { gain: 0.78, rate: 1.0 })) {
      this._synthWin();
    }
    this._synthWinFanfareShimmer();
    this._playBuffer('mango_voice_yay', { gain: 0.4, rate: 1.04, delay: 0.44 });
  }

  playExtraLife(): void {
    if (!this._gestureUnlocked) return;
    this._duckMusic(0.32, 1.05, 0.5);
    if (!this._playBuffer('extra_life', { gain: 0.64, rate: 1.0 })) {
      this._synthStar();
    }
    this._playBuffer('mango_voice_yay', { gain: 0.42, rate: 1.06, delay: 0.16 });
  }

  playGameOver(): void {
    if (!this._gestureUnlocked) return;
    this._duckMusic(0.08, 2.2, 0.9);
    if (!this._playBuffer('game_over', { gain: 0.78, rate: 1.0 })) {
      this._synthHurt();
    }
  }

  playBounce(tier: number | string = 1, pan = 0): void {
    if (!this._gestureUnlocked) return;
    let level = 1;
    if (typeof tier === 'string') {
      const upper = tier.toUpperCase();
      if (upper === 'SMALL' || upper === 'GREEN') level = 0;
      else if (upper === 'HIGH' || upper === 'RED') level = 2;
      else level = 1;
    } else if (typeof tier === 'number') {
      level = clamp(Math.round(tier), 0, 2);
    }

    const keys = ['bouncepad_small', 'bouncepad_medium', 'bouncepad_high'];
    const gains = [0.64, 0.68, 0.68];
    if (!this._playBuffer(keys[level], { gain: gains[level], rate: jitterRate(0.04), pan })) {
      this._synthBounce(level);
    }
    if (level >= 1) {
      this._playBuffer('mango_voice_hop', { gain: 0.44, rate: 1.04 + level * 0.06, pan, delay: 0.04 });
    }
  }

  playBridgeCreak(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('bridge_creak', 75)) return;
    if (!this._playBuffer('bridge_creak', { gain: 0.58, rate: jitterRate(0.06), pan })) {
      this._synthBridgeCreak();
    }
  }

  playBridgeCrumble(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('bridge_crumble', 80)) return;
    if (!this._playBuffer('bridge_crumble', { gain: 0.66, rate: jitterRate(0.06), pan })) {
      this._synthBridgeCreak();
    }
  }

  playFloatCrumble(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('float_crumble', 90)) return;
    if (!this._playBuffer('float_crumble', { gain: 0.66, rate: jitterRate(0.06), pan })) {
      this._synthBridgeCreak();
    }
  }

  playSplash(intensity = 1, pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('splash', 90)) return;
    const scale = clamp(Number(intensity) || 1, 0.25, 1.4);
    const gain = clamp(0.62 * scale, 0.18, 0.92);
    const rate = clamp(1.12 - 0.14 * scale, 0.82, 1.2) * jitterRate(0.05);
    this._playBuffer('water_splash', { gain, rate, pan });
  }

  playFishBreach(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('fish_breach', 150)) return;
    this._playBuffer('fish_breach', { gain: 0.54, rate: jitterRate(0.06), pan });
  }

  playFlameErupt(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('flame_erupt', 180)) return;
    this._playBuffer('flame_erupt', { gain: 0.58, rate: jitterRate(0.06), pan });
  }

  playAxeWhoosh(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('axe_whoosh', 190)) return;
    this._playBuffer('axe_whoosh', { gain: 0.5, rate: jitterRate(0.06), pan });
  }

  playSpiderHop(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('spider_hop', 120)) return;
    this._playBuffer('spider_hop', { gain: 0.5, rate: jitterRate(0.07), pan });
  }

  playBirdChirp(pan = 0): void {
    if (!this._gestureUnlocked || !this._allowTrigger('bird_chirp', 220)) return;
    this._playBuffer('bird_chirp', { gain: 0.44, rate: jitterRate(0.08), pan });
  }

  private _createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    // 1.2s pink-tinted noise loop for smooth, non-periodic alpine waterfall rush & foley
    const length = Math.floor(ctx.sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = clamp((b0 + b1 + b2 + white * 0.1848) * 0.18, -0.95, 0.95);
    }
    // Crossfade last 256 samples into first 256 for click-free seamless looping
    const fade = Math.min(256, Math.floor(length / 8));
    for (let i = 0; i < fade; i++) {
      const w = i / fade;
      data[i] = data[i] * w + data[length - fade + i] * (1 - w);
    }
    return buffer;
  }

  private _synthSkid(pan = 0): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus || !this._noiseBuffer) return;
    const now = ctx.currentTime;
    try {
      const src = ctx.createBufferSource();
      src.buffer = this._noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2600, now);
      bp.frequency.exponentialRampToValueAtTime(1100, now + 0.13);
      bp.Q.value = 1.5;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
      const panner = Math.abs(pan) > 0.005 ? this._createPanner(ctx, pan) : null;
      src.connect(bp);
      bp.connect(gain);
      if (panner) {
        gain.connect(panner);
        panner.connect(this._sfxBus);
      } else {
        gain.connect(this._sfxBus);
      }
      src.start(now, Math.random() * 0.4, 0.16);
    } catch {}
  }

  private _synthGroundPoundSub(pan = 0): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.16);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);
      const panner = Math.abs(pan) > 0.005 ? this._createPanner(ctx, pan) : null;
      osc.connect(gain);
      if (panner) {
        gain.connect(panner);
        panner.connect(this._sfxBus);
      } else {
        gain.connect(this._sfxBus);
      }
      osc.start(now);
      osc.stop(now + 0.21);
    } catch {}
  }

  private _synthStep(isWood: boolean): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isWood ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isWood ? 310 : 155, now);
    osc.frequency.exponentialRampToValueAtTime(isWood ? 160 : 68, now + 0.055);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
    osc.connect(gain);
    gain.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  private _synthJump(): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const gain = ctx.createGain();
    const harmGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(250, now);
    osc.frequency.exponentialRampToValueAtTime(590, now + 0.13);
    harm.type = 'triangle';
    harm.frequency.setValueAtTime(500, now);
    harm.frequency.exponentialRampToValueAtTime(1040, now + 0.11);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.155);
    harmGain.gain.setValueAtTime(0.0001, now);
    harmGain.gain.linearRampToValueAtTime(0.11, now + 0.01);
    harmGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
    osc.connect(gain);
    harm.connect(harmGain);
    gain.connect(this._sfxBus);
    harmGain.connect(this._sfxBus);
    osc.start(now);
    harm.start(now);
    osc.stop(now + 0.17);
    harm.stop(now + 0.14);
  }

  private _synthLand(): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(54, now + 0.075);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);
    osc.connect(gain);
    gain.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  private _synthCoin(stepIndex: number): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const idx = clamp(Math.round(stepIndex) || 0, 0, COIN_COMBO_SEMITONES.length - 1);
    const semiScale = Math.pow(2, COIN_COMBO_SEMITONES[idx] / 12);
    for (const n of [
      { freq: 987.77 * semiScale, start: 0.0, dur: 0.09, peak: 0.24 },
      { freq: 1318.51 * semiScale, start: 0.062, dur: 0.24, peak: 0.26 },
    ]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.linearRampToValueAtTime(n.peak, now + n.start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + n.start + n.dur);
      osc.connect(gain);
      gain.connect(this._sfxBus);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  }

  private _synthCoinShimmer(semitones: number, pan = 0): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime + 0.028;
    const freq = Math.min(3520, 1046.5 * Math.pow(2, semitones / 12));
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.008, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.19);
    osc.connect(gain);
    const panner = Math.abs(pan) > 0.005 ? this._createPanner(ctx, pan) : null;
    if (panner) {
      gain.connect(panner);
      panner.connect(this._sfxBus);
    } else {
      gain.connect(this._sfxBus);
    }
    osc.start(now);
    osc.stop(now + 0.21);
  }

  private _synthWhimsyBloom(entering: boolean): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    // Ascending radiant major-9th arpeggio entering Whimsy; warm settling triad leaving Whimsy
    const notes = entering
      ? [523.25, 659.25, 783.99, 987.77, 1174.66]
      : [1046.5, 783.99, 659.25, 523.25];
    notes.forEach((freq, idx) => {
      const t = now + idx * (entering ? 0.045 : 0.052);
      const dur = idx === notes.length - 1 ? 0.36 : 0.18;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = entering ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(entering ? 0.10 : 0.085, t + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0006, t + dur);
      osc.connect(gain);
      gain.connect(this._sfxBus!);
      osc.start(t);
      osc.stop(t + dur + 0.025);
    });
  }

  private _synthStar(): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const freqs = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98];
    freqs.forEach((freq, idx) => {
      const t = now + idx * 0.048;
      const dur = idx === freqs.length - 1 ? 0.34 : 0.16;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.22, t + 0.009);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      osc.connect(gain);
      gain.connect(this._sfxBus!);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }

  private _synthBounce(level: number): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const baseStart = 175 + level * 42;
    const peakFreq = 520 + level * 155;
    const dur = 0.28 + level * 0.04;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseStart, now);
    osc.frequency.exponentialRampToValueAtTime(peakFreq, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(peakFreq * 0.72, now + dur);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.34, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(gain);
    gain.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private _synthHurt(): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(98, now + 0.25);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.27);
    osc.connect(gain);
    gain.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  private _synthBridgeCreak(): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(125, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.2, now + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);
    osc.connect(gain);
    gain.connect(this._sfxBus);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  private _synthWhimsyCoinShimmer(tier: number, pan = 0): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime + 0.02;
    const chords: readonly (readonly number[])[] = [
      [523.25, 659.25, 783.99, 1046.5],
      [587.33, 739.99, 880.0, 1174.66, 1318.51],
      [659.25, 830.61, 987.77, 1318.51, 1479.98, 1661.22],
    ];
    const notes = chords[clamp(tier - 1, 0, chords.length - 1)];
    const panner = Math.abs(pan) > 0.005 ? this._createPanner(ctx, pan) : null;
    if (panner) panner.connect(this._sfxBus);
    const dest: AudioNode = panner || this._sfxBus;

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.042;
      const isLast = idx === notes.length - 1;
      const dur = isLast ? 0.38 : 0.17;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isLast ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(isLast ? 0.12 : 0.09, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0006, t + dur);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(t);
      osc.stop(t + dur + 0.025);
    });
  }

  private _synthWinFanfareShimmer(): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime + 0.14;
    // Delicate storybook upper bell sparkle (low peak gain so it never stacks into clipping)
    const notes = [
      { f: 523.25, t: 0.0, d: 0.16, peak: 0.032 },
      { f: 659.25, t: 0.08, d: 0.16, peak: 0.036 },
      { f: 783.99, t: 0.16, d: 0.18, peak: 0.038 },
      { f: 987.77, t: 0.24, d: 0.22, peak: 0.042 },
      { f: 1046.5, t: 0.32, d: 0.48, peak: 0.048 },
      { f: 1318.51, t: 0.38, d: 0.52, peak: 0.04 },
    ];
    for (const n of notes) {
      const t = now + n.t;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(n.peak, t + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.0006, t + n.d);
      osc.connect(gain);
      gain.connect(this._sfxBus);
      osc.start(t);
      osc.stop(t + n.d + 0.025);
    }
  }

  private _synthWin(): void {
    const ctx = this._ready();
    if (!ctx || !this._sfxBus) return;
    const now = ctx.currentTime;
    for (const note of [
      { f: 523.25, t: 0.0, d: 0.12 },
      { f: 659.25, t: 0.11, d: 0.12 },
      { f: 783.99, t: 0.22, d: 0.12 },
      { f: 1046.5, t: 0.34, d: 0.42 },
    ]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.f, now + note.t);
      gain.gain.setValueAtTime(0.0001, now + note.t);
      gain.gain.linearRampToValueAtTime(0.22, now + note.t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + note.t + note.d);
      osc.connect(gain);
      gain.connect(this._sfxBus);
      osc.start(now + note.t);
      osc.stop(now + note.t + note.d + 0.03);
    }
  }

  dispose(): void {
    this._disposed = true;
    if (this._decodeTimer !== null) {
      clearTimeout(this._decodeTimer);
      this._decodeTimer = null;
    }
    if (this._stopMusicTimer !== null) {
      clearTimeout(this._stopMusicTimer);
      this._stopMusicTimer = null;
    }
    this._decodeScheduled = false;
    this._decodeQueue.length = 0;
    this.stopMusic();
    this._flushPendingStopNodes();
    this._releaseSawNodes();
    this._releaseWaterfallNodes();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this._handleGesture);
      window.removeEventListener('touchstart', this._handleGesture);
      window.removeEventListener('touchend', this._handleGesture);
      window.removeEventListener('click', this._handleGesture);
      window.removeEventListener('keydown', this._handleKeyDown);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this._handleVisibility);
      }
    }
    if (this._ctx) {
      if (typeof this._ctx.removeEventListener === 'function') {
        this._ctx.removeEventListener('statechange', this._handleStateChange);
      }
      for (const node of [
        this._limiter,
        this._master,
        this._compressor,
        this._warmth,
        this._sfxBus,
        this._musicBus,
        this._musicFilter,
        this._musicShimmer,
        this._musicDuck,
        this._ambienceBus,
      ]) {
        try {
          node?.disconnect();
        } catch {}
      }
      this._ctx.close().catch(() => {});
      this._ctx = null;
      this._limiter = null;
      this._master = null;
      this._compressor = null;
      this._warmth = null;
      this._sfxBus = null;
      this._musicBus = null;
      this._musicFilter = null;
      this._musicShimmer = null;
      this._musicDuck = null;
      this._ambienceBus = null;
      this._stemGains.clear();
    }
    this._lastAppliedIntensity = -1;
    this._lastAppliedWonderTempo = null;
    this._rawCache.clear();
    this._rawFormat.clear();
    this._buffers.clear();
    this._bufferFormat.clear();
    this._fetchPromises.clear();
    this._decodePromises.clear();
    this._failedDecodeKeys.clear();
  }
}

export default AudioManager;
