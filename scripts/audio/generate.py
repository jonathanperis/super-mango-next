#!/usr/bin/env python3
"""
Gemini-designed studio DSP & physical-modeling audio pipeline for
Super Mango Whimsy — Sunpetal Meadow (`public/audio/*.{ogg,mp3}`).

Generates all 38 Pixar/Nintendo miniature-diorama audio assets deterministically:
  - 3 phase-locked adaptive BGM stems (`bgm_rhythm_bass`, `bgm_melody_flute`,
    `bgm_sparkle_perc`) @ exact 16.00s / 120 BPM with circular room reverb
  - Seamless meadow breeze ambience + brushed-steel saw whir loops
  - 33 crisp foley, Mango voice, collectible, stomp-combat, checkpoint,
    ground-pound, UI, enemy & hazard SFX
  - Transcoded via `ffmpeg` to compact Opus `.ogg` (96k/64k) + `.mp3` fallback
    (~91% smaller than raw WAV!), removing bulky `.wav` files by default.
  - Optional `--use-gemini` CLI flag: when `GEMINI_API_KEY` is set, calls the
    Gemini native Audio TTS API directly via stdlib REST (zero extra pip deps)
    for expressive Mango voice clips with graceful studio-DSP fallback.
  - Optional `--use-elevenlabs` CLI flag: when `ELEVENLABS_API_KEY` is set,
    calls ElevenLabs Sound Generation API with graceful studio-DSP fallback.

Usage:
    /opt/homebrew/bin/python3 scripts/audio/generate.py
    /opt/homebrew/bin/python3 scripts/audio/generate.py --use-gemini
    /opt/homebrew/bin/python3 scripts/audio/generate.py --use-elevenlabs
    /opt/homebrew/bin/python3 scripts/audio/generate.py --keep-wav
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import math
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import wave
from pathlib import Path
from typing import Callable

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = REPO_ROOT / "public" / "audio"

SR = 44100
TWO_PI = 2.0 * math.pi

# Studio EBU R128 mastering targets (strict -1.5 dBTP true-peak ceiling)
LUFS_TARGET_SFX = -14.0
LUFS_TARGET_BGM = -18.0
LUFS_TARGET_AMB = -24.0
TRUE_PEAK_CEILING_DB = -1.5


# ---------------------------------------------------------------------------
# Core DSP Primitives (Pure Vectorized NumPy)
# ---------------------------------------------------------------------------

def n_samples(sec: float) -> int:
    return max(1, int(round(sec * SR)))


def time_axis(n: int) -> np.ndarray:
    return np.arange(n, dtype=np.float64) / SR


def midi_to_hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def phase_integrate(freq_hz: np.ndarray) -> np.ndarray:
    """Continuous phase accumulator (radians) from instantaneous frequency array."""
    return np.cumsum(freq_hz, dtype=np.float64) * (TWO_PI / SR)


def exp_sweep(f0: float, f1: float, n: int) -> np.ndarray:
    u = np.linspace(0.0, 1.0, n, dtype=np.float64)
    return f0 * ((f1 / f0) ** u)


def adsr(n: int, attack: float, decay: float, sustain: float, release: float) -> np.ndarray:
    """Smooth musical ADSR envelope with exponential decay & release."""
    env = np.zeros(n, dtype=np.float64)
    a = min(n, max(1, n_samples(attack)))
    d = min(n - a, max(1, n_samples(decay)))
    r = min(n, max(1, n_samples(release)))
    s_end = max(a + d, n - r)

    # Raised-cosine attack (zero click)
    env[:a] = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, a)))
    # Smooth decay to sustain
    if d > 0:
        u = np.linspace(0.0, 1.0, d)
        env[a : a + d] = sustain + (1.0 - sustain) * np.exp(-4.5 * u)
    # Sustain plateau
    if s_end > a + d:
        env[a + d : s_end] = sustain
    # Smooth release
    if n > s_end:
        rem = n - s_end
        start_val = env[s_end - 1] if s_end > 0 else sustain
        u = np.linspace(0.0, 1.0, rem)
        env[s_end:] = start_val * (0.5 * (1.0 + np.cos(math.pi * u)))
    return env


def fade_edges(x: np.ndarray, fade_in_ms: float = 4.0, fade_out_ms: float = 12.0) -> np.ndarray:
    """Apply click-free raised-cosine fade-in and fade-out."""
    out = x.copy()
    n = out.shape[0]
    fi = min(n // 4, max(1, int(SR * fade_in_ms / 1000.0)))
    fo = min(n // 2, max(1, int(SR * fade_out_ms / 1000.0)))
    w_in = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, fi)))
    w_out = 0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, fo)))
    if out.ndim == 1:
        out[:fi] *= w_in
        out[-fo:] *= w_out
    else:
        out[:fi, :] *= w_in[:, None]
        out[-fo:, :] *= w_out[:, None]
    return out


def fft_filter(
    x: np.ndarray,
    mode: str,
    cutoff_hz: float,
    q: float = 0.707,
    order: int = 2,
    circular: bool = False,
) -> np.ndarray:
    """Fast, exact frequency-domain Butterworth/resonant filter (mono or stereo)."""
    if x.ndim == 2:
        return np.column_stack([
            fft_filter(x[:, ch], mode, cutoff_hz, q=q, order=order, circular=circular)
            for ch in range(x.shape[1])
        ])
    n = x.shape[0]
    pad = 0 if circular else min(n, 4096)
    n_fft = 1 << int(math.ceil(math.log2(max(8, n + pad))))
    if circular:
        n_fft = n
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / SR)
    fc = max(10.0, min(SR * 0.48, float(cutoff_hz)))
    f_safe = np.maximum(freqs, 1e-3)

    if mode == "lowpass":
        ratio = f_safe / fc
        mag = 1.0 / np.sqrt(1.0 + ratio ** (2 * order))
        if q > 0.75:
            bump = 1.0 + (q - 0.707) * np.exp(-((f_safe - fc) / (fc / max(q, 1.0))) ** 2)
            mag = mag * bump
    elif mode == "highpass":
        ratio = fc / f_safe
        mag = 1.0 / np.sqrt(1.0 + ratio ** (2 * order))
        mag[0] = 0.0
    elif mode == "bandpass":
        bw = fc / max(0.3, q)
        mag = 1.0 / np.sqrt(1.0 + ((f_safe - fc) / (0.5 * bw)) ** (2 * order))
        mag[0] = 0.0
    elif mode == "notch":
        bw = fc / max(0.5, q)
        mag = 1.0 - 0.85 * np.exp(-0.5 * ((f_safe - fc) / (0.5 * bw)) ** 2)
    else:
        raise ValueError(f"Unknown filter mode: {mode}")

    spec = np.fft.rfft(x, n=n_fft)
    y = np.fft.irfft(spec * mag, n=n_fft)
    return y[:n]


def pink_noise(n: int, rng: np.random.Generator, circular: bool = False) -> np.ndarray:
    """True 1/f pink noise via FFT spectral shaping (inherently periodic when circular=True)."""
    white = rng.standard_normal(n)
    spec = np.fft.rfft(white)
    freqs = np.fft.rfftfreq(n, d=1.0 / SR)
    scale = np.zeros_like(freqs)
    scale[1:] = 1.0 / np.sqrt(freqs[1:])
    if not circular:
        scale[0] = 0.0
    y = np.fft.irfft(spec * scale, n=n)
    peak = np.max(np.abs(y))
    return y / max(peak, 1e-9)


def soft_saturate(x: np.ndarray, drive: float = 1.15) -> np.ndarray:
    """Warm subtle analog tape saturation (preserves dynamic headroom, prevents brickwall clipping)."""
    peak = float(np.max(np.abs(x)))
    if peak > 1.0:
        x = x / peak
    return np.tanh(x * drive) / math.tanh(drive)


def remove_dc(x: np.ndarray) -> np.ndarray:
    if x.ndim == 1:
        return x - np.mean(x)
    return x - np.mean(x, axis=0, keepdims=True)


def estimate_true_peak(x: np.ndarray, oversample: int = 4) -> float:
    """4x FFT-oversampled inter-sample true peak (ITU-R BS.1770 approximation)."""
    sample_peak = float(np.max(np.abs(x)))
    if sample_peak < 1e-9 or oversample <= 1:
        return sample_peak
    if x.ndim == 2:
        return max(
            estimate_true_peak(x[:, ch], oversample=oversample)
            for ch in range(x.shape[1])
        )
    n = x.shape[0]
    if n < 8:
        return sample_peak
    # Pad modestly to keep FFT fast while catching inter-sample overshoots
    n_fft = 1 << int(math.ceil(math.log2(n)))
    spec = np.fft.rfft(x, n=n_fft)
    n_up = n_fft * oversample
    up = np.fft.irfft(spec, n=n_up) * oversample
    up_peak = float(np.max(np.abs(up[: n * oversample])))
    return max(sample_peak, up_peak)


def k_weight_signal(x: np.ndarray) -> np.ndarray:
    """Exact ITU-R BS.1770-4 K-weighting filter (bilinear-transformed biquads @ 44.1 kHz)."""
    if x.ndim == 2:
        return np.column_stack([k_weight_signal(x[:, ch]) for ch in range(x.shape[1])])
    n = x.shape[0]
    n_fft = 1 << int(math.ceil(math.log2(max(8, n))))
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / SR)
    w = TWO_PI * freqs / SR
    z1 = np.exp(-1j * w)
    z2 = z1 * z1

    # Stage 1: Acoustic head high-shelf (+4 dB @ 1681.97 Hz, bilinear coeffs for 44.1 kHz)
    b0_1, b1_1, b2_1 = 1.5308412300503478, -2.6509799951547297, 1.1690790799215869
    a1_1, a2_1 = -1.6636551132560204, 0.7125954280732254
    h1 = (b0_1 + b1_1 * z1 + b2_1 * z2) / (1.0 + a1_1 * z1 + a2_1 * z2)

    # Stage 2: RLB 2nd-order high-pass (38.14 Hz, bilinear coeffs for 44.1 kHz)
    b0_2, b1_2, b2_2 = 1.0, -2.0, 1.0
    a1_2, a2_2 = -1.9891696736297957, 0.9891990357870394
    h2 = (b0_2 + b1_2 * z1 + b2_2 * z2) / (1.0 + a1_2 * z1 + a2_2 * z2)

    spec = np.fft.rfft(x, n=n_fft)
    return np.fft.irfft(spec * (h1 * h2), n=n_fft)[:n]


def measure_integrated_lufs(x: np.ndarray) -> float:
    """Measure gated integrated loudness (LUFS, ITU-R BS.1770-4; active RMS fallback for <400ms SFX)."""
    kw = k_weight_signal(x)
    if kw.ndim == 1:
        sq = kw * kw
    else:
        sq = np.sum(kw * kw, axis=1)
    n = sq.shape[0]
    block = n_samples(0.40)
    hop = max(1, n_samples(0.10))
    if n < block:
        # Short one-shot SFX (<400ms): measure K-weighted loudness over active non-silent body
        peak_sq = float(np.max(sq)) if n > 0 else 0.0
        if peak_sq <= 1e-12:
            return -70.0
        active = sq[sq >= peak_sq * 0.01]
        mean_p = float(np.mean(active)) if active.size >= 32 else float(np.mean(sq))
        return -0.691 + 10.0 * math.log10(max(mean_p, 1e-12))

    powers = []
    for start in range(0, n - block + 1, hop):
        powers.append(float(np.mean(sq[start : start + block])))
    if not powers:
        return -70.0
    arr_p = np.array(powers, dtype=np.float64)
    lufs_blocks = -0.691 + 10.0 * np.log10(np.maximum(arr_p, 1e-12))
    # Absolute gate (-70 LUFS)
    abs_mask = lufs_blocks > -70.0
    if not np.any(abs_mask):
        return -70.0
    ungated_mean = float(np.mean(arr_p[abs_mask]))
    rel_thresh = -0.691 + 10.0 * math.log10(max(ungated_mean, 1e-12)) - 10.0
    rel_mask = abs_mask & (lufs_blocks > rel_thresh)
    gated_mean = float(np.mean(arr_p[rel_mask])) if np.any(rel_mask) else ungated_mean
    return -0.691 + 10.0 * math.log10(max(gated_mean, 1e-12))


def normalize_peak(x: np.ndarray, target_dbfs: float = TRUE_PEAK_CEILING_DB) -> np.ndarray:
    """True-peak normalize signal to `target_dbfs` dBTP (prevents inter-sample clipping)."""
    x = remove_dc(x)
    tp = estimate_true_peak(x)
    if tp < 1e-9:
        return x
    target = 10.0 ** (target_dbfs / 20.0)
    return x * (target / tp)


def normalize_loudness(
    x: np.ndarray,
    target_lufs: float = LUFS_TARGET_SFX,
    max_true_peak_db: float = TRUE_PEAK_CEILING_DB,
    max_rms_db: float | None = -13.5,
) -> np.ndarray:
    """
    Integrated EBU R128 LUFS / RMS loudness normalizer with strict `-1.5 dBTP` true-peak ceiling.
    Collapses SFX loudness spread into a tight studio mix while guaranteeing zero clipping.
    """
    x = remove_dc(x)
    tp = estimate_true_peak(x)
    if tp < 1e-9:
        return x

    cur_lufs = measure_integrated_lufs(x)
    gain_db = max(-24.0, min(18.0, target_lufs - cur_lufs))
    y = x * (10.0 ** (gain_db / 20.0))

    if max_rms_db is not None:
        rms = float(np.sqrt(np.mean(y * y)))
        rms_db = 20.0 * math.log10(max(rms, 1e-9))
        if rms_db > max_rms_db:
            y = y * (10.0 ** ((max_rms_db - rms_db) / 20.0))

    # Strict true-peak ceiling (-1.5 dBTP default) so Opus/MP3 transcoding never clips 0 dBFS
    tp_after = estimate_true_peak(y)
    tp_ceiling = 10.0 ** (max_true_peak_db / 20.0)
    if tp_after > tp_ceiling:
        y = y * (tp_ceiling / tp_after)
    return y


def mix_add(buf: np.ndarray, clip: np.ndarray, start_idx: int, gain: float = 1.0, pan: float = 0.0) -> None:
    """Add mono or stereo `clip` into mono or stereo `buf` at `start_idx`."""
    if start_idx >= buf.shape[0]:
        return
    src_start = 0
    dst_start = start_idx
    if dst_start < 0:
        src_start = -dst_start
        dst_start = 0
    length = min(clip.shape[0] - src_start, buf.shape[0] - dst_start)
    if length <= 0:
        return

    seg = clip[src_start : src_start + length]
    if buf.ndim == 1:
        if seg.ndim == 2:
            seg = 0.5 * (seg[:, 0] + seg[:, 1])
        buf[dst_start : dst_start + length] += seg * gain
    else:
        if seg.ndim == 1:
            p = max(-1.0, min(1.0, pan))
            angle = (p + 1.0) * (math.pi * 0.25)
            buf[dst_start : dst_start + length, 0] += seg * (gain * math.cos(angle))
            buf[dst_start : dst_start + length, 1] += seg * (gain * math.sin(angle))
        else:
            buf[dst_start : dst_start + length, :] += seg * gain


def mix_add_wrap(buf: np.ndarray, clip: np.ndarray, start_idx: int, gain: float = 1.0, pan: float = 0.0) -> None:
    """Circularly wrap-mix a clip into a seamless loop buffer so tails flow over the loop boundary."""
    n_buf = buf.shape[0]
    n_clip = clip.shape[0]
    s = start_idx % n_buf
    first = min(n_clip, n_buf - s)
    mix_add(buf, clip[:first], s, gain=gain, pan=pan)
    rem = n_clip - first
    if rem > 0:
        mix_add(buf, clip[first : first + min(rem, n_buf)], 0, gain=gain, pan=pan)


def make_room_ir(rt60: float = 0.42, stereo: bool = False, seed: int = 77) -> np.ndarray:
    """Warm miniature wooden clay-studio room impulse response."""
    rng = np.random.default_rng(seed)
    n = n_samples(rt60 * 1.15)
    t = time_axis(n)
    decay = np.exp(-6.908 * t / max(rt60, 0.05))
    channels = 2 if stereo else 1
    ir = np.zeros((n, channels), dtype=np.float64)

    # Crisp early reflections (wooden toy room ~5..28ms)
    early_ms = [6.2, 11.7, 17.4, 23.1, 29.8]
    early_amp = [0.42, 0.31, 0.24, 0.17, 0.12]
    for ch in range(channels):
        ir[0, ch] = 1.0
        for idx, (ms, amp) in enumerate(zip(early_ms, early_amp)):
            jitter = (0.7 if ch == 1 else -0.4) * (1 if idx % 2 == 0 else -1)
            pos = min(n - 1, max(1, int(SR * (ms + jitter) / 1000.0)))
            ir[pos, ch] += amp * (1.0 if (idx + ch) % 2 == 0 else -0.92)
        # Smooth diffuse late tail
        tail = rng.standard_normal(n) * decay * 0.22
        tail[: n_samples(0.015)] *= np.linspace(0.0, 1.0, n_samples(0.015))
        tail = fft_filter(tail, "lowpass", 4400.0, order=2)
        tail = fft_filter(tail, "highpass", 180.0, order=1)
        ir[:, ch] += tail

    return ir if stereo else ir[:, 0]


def apply_reverb(x: np.ndarray, wet: float = 0.18, rt60: float = 0.36, circular: bool = False) -> np.ndarray:
    """FFT convolution with warm wooden diorama room IR (supports circular tail wrapping)."""
    stereo = x.ndim == 2
    ir = make_room_ir(rt60=rt60, stereo=stereo, seed=91)
    n = x.shape[0]
    m = ir.shape[0]

    def _conv1d(sig: np.ndarray, imp: np.ndarray) -> np.ndarray:
        if circular:
            # Circularly fold the IR into buffer length and multiply in FFT domain
            ir_fold = np.zeros(n, dtype=np.float64)
            for off in range(0, m, n):
                chunk = imp[off : off + n]
                ir_fold[: chunk.shape[0]] += chunk
            y_wet = np.fft.irfft(np.fft.rfft(sig) * np.fft.rfft(ir_fold), n=n)
            return sig * (1.0 - wet) + y_wet * wet
        n_fft = 1 << int(math.ceil(math.log2(n + m)))
        y_full = np.fft.irfft(np.fft.rfft(sig, n=n_fft) * np.fft.rfft(imp, n=n_fft), n=n_fft)
        return sig * (1.0 - wet) + y_full[:n] * wet

    if stereo:
        return np.column_stack([
            _conv1d(x[:, 0], ir[:, 0]),
            _conv1d(x[:, 1], ir[:, 1]),
        ])
    return _conv1d(x, ir)


def loop_crossfade(x: np.ndarray, xfade_sec: float = 0.4) -> np.ndarray:
    """Convert an extended recording of length (L + xfade) into a seamless loop of length L."""
    xf = min(x.shape[0] // 3, n_samples(xfade_sec))
    out_len = x.shape[0] - xf
    out = x[:out_len].copy()
    w = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, xf)))  # 0 -> 1
    if out.ndim == 1:
        out[:xf] = out[:xf] * w + x[out_len:] * (1.0 - w)
    else:
        out[:xf, :] = out[:xf, :] * w[:, None] + x[out_len:, :] * (1.0 - w)[:, None]
    return out


# ---------------------------------------------------------------------------
# Physical-Modeling Instrument Voices
# ---------------------------------------------------------------------------

def synth_marimba_note(freq_hz: float, dur: float, velocity: float = 1.0, rng: np.random.Generator | None = None) -> np.ndarray:
    """Physically-modeled rosewood marimba bar: harmonic modes + felt mallet strike + resonator."""
    if rng is None:
        rng = np.random.default_rng(1)
    n = n_samples(dur)
    t = time_axis(n)
    # Rosewood marimba bar tuned overtone ratios (fundamental, 4th harmonic = 2 octaves, ~10th)
    modes = [
        (1.000, 1.00, 5.2),
        (3.985, 0.24, 16.0),
        (9.820, 0.06, 36.0),
        (2.000, 0.05, 11.0),  # faint resonator tube coupling
    ]
    y = np.zeros(n, dtype=np.float64)
    for ratio, amp, damp in modes:
        f = freq_hz * ratio
        if f >= SR * 0.45:
            continue
        env = np.exp(-damp * t) * (1.0 - np.exp(-t / 0.0022))
        y += amp * env * np.sin(TWO_PI * f * t)

    # Soft yarn/felt mallet impact transient (warm woody knock)
    m_len = min(n, n_samples(0.018))
    mallet = rng.standard_normal(m_len) * np.exp(-time_axis(m_len) / 0.0032)
    mallet = fft_filter(mallet, "bandpass", min(4200.0, freq_hz * 3.2), q=1.8)
    y[:m_len] += mallet * (0.34 * velocity)
    return fade_edges(y * velocity, 1.2, 18.0)


def synth_celesta_note(freq_hz: float, dur: float, velocity: float = 1.0) -> np.ndarray:
    """Sparkling Pixar-toy celesta / glockenspiel bell bar."""
    n = n_samples(dur)
    t = time_axis(n)
    modes = [
        (1.000, 1.00, 3.1),
        (2.756, 0.34, 8.8),
        (5.404, 0.14, 18.5),
        (8.933, 0.05, 32.0),
    ]
    y = np.zeros(n, dtype=np.float64)
    for ratio, amp, damp in modes:
        f = freq_hz * ratio
        if f >= SR * 0.47:
            continue
        env = np.exp(-damp * t) * (1.0 - np.exp(-t / 0.0012))
        y += amp * env * np.sin(TWO_PI * f * t)
    return fade_edges(y * velocity, 0.8, 22.0)


def synth_karplus_pluck(
    freq_hz: float,
    dur: float,
    brightness: float = 0.65,
    damping: float = 0.992,
    velocity: float = 1.0,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """Block-vectorized Karplus-Strong plucked string (pizzicato violin / harp / acoustic bass)."""
    if rng is None:
        rng = np.random.default_rng(7)
    n = n_samples(dur)
    period = max(4, int(round(SR / max(35.0, freq_hz))))

    # Pluck excitation shaped by brightness
    exc = rng.standard_normal(period)
    exc = fft_filter(exc, "lowpass", min(SR * 0.42, freq_hz * (3.0 + 9.0 * brightness)), order=1, circular=True)
    # Remove DC and add warm fundamental pluck shape
    exc -= np.mean(exc)
    exc /= max(np.max(np.abs(exc)), 1e-6)
    exc = 0.65 * exc + 0.35 * np.sin(np.linspace(0.0, TWO_PI, period, endpoint=False))

    out = np.zeros(n, dtype=np.float64)
    ring = exc.copy()
    pos = 0
    alpha = 0.50 * (0.45 + 0.55 * brightness)  # lowpass loop coefficient
    while pos < n:
        take = min(period, n - pos)
        out[pos : pos + take] = ring[:take]
        pos += take
        # Vectorized one-period Karplus-Strong lowpass reflection
        rolled = np.roll(ring, 1)
        ring = damping * (alpha * ring + (1.0 - alpha) * rolled)

    # Slight attack rounding + warm release
    att = min(n, n_samples(0.004))
    out[:att] *= np.linspace(0.0, 1.0, att)
    return fade_edges(out * velocity, 2.0, 28.0)


def synth_flute_note(freq_hz: float, dur: float, velocity: float = 1.0, rng: np.random.Generator | None = None) -> np.ndarray:
    """Warm alpine wooden ocarina / recorder with soft breath chiff and delayed vibrato."""
    if rng is None:
        rng = np.random.default_rng(13)
    n = n_samples(dur)
    t = time_axis(n)
    vib_depth = 0.011 * np.clip((t - 0.07) / 0.16, 0.0, 1.0)
    inst_f = freq_hz * (1.0 + vib_depth * np.sin(TWO_PI * 5.4 * t))
    ph = phase_integrate(inst_f)

    # Warm hollow wooden pipe spectrum
    body = 0.78 * np.sin(ph) + 0.16 * np.sin(2.0 * ph + 0.3) + 0.04 * np.sin(3.0 * ph)
    env = adsr(n, attack=0.042, decay=0.08, sustain=0.82, release=min(0.11, dur * 0.32))

    # Gentle breathy chiff on attack + subtle airy sustain
    air = rng.standard_normal(n)
    air = fft_filter(air, "bandpass", min(5200.0, freq_hz * 2.2), q=2.4)
    air_env = np.exp(-t / 0.045) * 0.16 + env * 0.035
    y = (body * env + air * air_env) * velocity
    return fade_edges(y, 4.0, 24.0)


def synth_woodblock(freq_hz: float, dur: float = 0.11, velocity: float = 1.0, rng: np.random.Generator | None = None) -> np.ndarray:
    """Crisp hollow wooden temple-block / toy woodblock percussion."""
    if rng is None:
        rng = np.random.default_rng(21)
    n = n_samples(dur)
    t = time_axis(n)
    y = (
        1.00 * np.exp(-34.0 * t) * np.sin(TWO_PI * freq_hz * t)
        + 0.42 * np.exp(-52.0 * t) * np.sin(TWO_PI * (freq_hz * 1.48) * t)
        + 0.18 * np.exp(-88.0 * t) * np.sin(TWO_PI * (freq_hz * 2.72) * t)
    )
    click_n = min(n, n_samples(0.008))
    click = fft_filter(rng.standard_normal(click_n), "bandpass", freq_hz * 2.1, q=2.0)
    y[:click_n] += click * np.exp(-time_axis(click_n) / 0.002) * 0.35
    return fade_edges(y * velocity, 0.5, 14.0)


def synth_vocal_formant(
    f0_curve: np.ndarray,
    amp_env: np.ndarray,
    formants: list[tuple[np.ndarray, float, float]],
    breath: float = 0.045,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """
    Playful expressive miniature-character voice synthesizer using a smooth
    Rosenberg-inspired harmonic glottal source shaped by time-varying parallel
    vocal-tract Lorentzian formant curves (zero aliasing, zero zipper noise).
    """
    if rng is None:
        rng = np.random.default_rng(33)
    n = f0_curve.shape[0]
    ph = phase_integrate(f0_curve)
    y = np.zeros(n, dtype=np.float64)

    # Sum glottal harmonics h = 1..18 with natural -12 dB/oct rolloff & formant shaping
    for h in range(1, 19):
        fh = f0_curve * h
        if np.min(fh) > SR * 0.44:
            break
        # Glottal spectral envelope (warm toy voice, smooth highs)
        glottal = 1.0 / (h ** 1.35)
        # Vocal tract resonant gain at harmonic frequency fh(t)
        vt_gain = np.zeros(n, dtype=np.float64)
        for f_center, bw, f_amp in formants:
            diff = (fh - f_center) / max(bw, 40.0)
            vt_gain += f_amp / (1.0 + diff * diff)
        anti_alias = np.clip((SR * 0.45 - fh) / 1500.0, 0.0, 1.0)
        y += glottal * vt_gain * anti_alias * np.sin(h * ph)

    # Soft breathy aspiration shaped around F2
    if breath > 0.0:
        f2_mean = float(np.mean(formants[1][0])) if len(formants) > 1 else 1800.0
        asp = fft_filter(rng.standard_normal(n), "bandpass", f2_mean, q=2.2)
        y += asp * breath

    y *= amp_env
    return fade_edges(y, 4.0, 18.0)


# ---------------------------------------------------------------------------
# 1. Music & Ambience Generators (3 Phase-Locked Adaptive Stems + Ambience)
# ---------------------------------------------------------------------------

_BGM_STEM_CACHE: dict[str, np.ndarray] | None = None


def _build_bgm_stems() -> dict[str, np.ndarray]:
    """Render 3 exact-length 16.00s (8 bars @ 120 BPM) phase-locked stereo BGM stems."""
    global _BGM_STEM_CACHE
    if _BGM_STEM_CACHE is not None:
        return _BGM_STEM_CACHE

    rng = np.random.default_rng(1001)
    bpm = 120.0
    beat = 60.0 / bpm  # 0.500s
    total_beats = 32  # 8 bars of 4/4 = exact 16.000s
    n_total = n_samples(total_beats * beat)

    stem_rhythm = np.zeros((n_total, 2), dtype=np.float64)
    stem_melody = np.zeros((n_total, 2), dtype=np.float64)
    stem_sparkle = np.zeros((n_total, 2), dtype=np.float64)

    def add_at_beat(target: np.ndarray, b_pos: float, clip: np.ndarray, gain: float, pan: float = 0.0) -> None:
        mix_add_wrap(target, clip, n_samples(b_pos * beat), gain=gain, pan=pan)

    # --- Stem 2: Lead Rosewood Marimba + Alpine Flute Counter-Melody ---
    marimba_notes = [
        # Bar 1 (G maj7)
        (0.0, 74, 0.45, 0.92), (0.5, 76, 0.45, 0.85), (1.0, 79, 0.70, 0.98),
        (2.0, 78, 0.45, 0.86), (2.5, 76, 0.45, 0.82), (3.0, 74, 0.75, 0.90),
        # Bar 2 (Em7)
        (4.0, 71, 0.45, 0.88), (4.5, 74, 0.45, 0.85), (5.0, 76, 0.75, 0.94),
        (6.0, 74, 0.45, 0.82), (6.5, 71, 0.45, 0.78), (7.0, 67, 0.75, 0.88),
        # Bar 3 (C maj7)
        (8.0, 72, 0.45, 0.90), (8.5, 74, 0.45, 0.86), (9.0, 76, 0.70, 0.96),
        (10.0, 79, 0.45, 0.94), (10.5, 76, 0.45, 0.84), (11.0, 74, 0.75, 0.88),
        # Bar 4 (D7 turnaround)
        (12.0, 74, 0.45, 0.88), (12.5, 76, 0.45, 0.86), (13.0, 78, 0.70, 0.95),
        (14.0, 76, 0.45, 0.86), (14.5, 74, 0.45, 0.84), (15.0, 72, 0.45, 0.80), (15.5, 71, 0.45, 0.82),
        # Bar 5 (G maj7 - soaring playful variation)
        (16.0, 79, 0.45, 0.96), (16.5, 78, 0.45, 0.86), (17.0, 79, 0.70, 0.98),
        (18.0, 83, 0.70, 1.00), (19.0, 81, 0.45, 0.88), (19.5, 79, 0.45, 0.86),
        # Bar 6 (Bm7 -> Em7)
        (20.0, 78, 0.45, 0.90), (20.5, 76, 0.45, 0.84), (21.0, 74, 0.70, 0.92),
        (22.0, 76, 0.45, 0.86), (22.5, 79, 0.45, 0.90), (23.0, 76, 0.75, 0.88),
        # Bar 7 (Am7 -> C/D)
        (24.0, 72, 0.45, 0.90), (24.5, 76, 0.45, 0.88), (25.0, 79, 0.70, 0.96),
        (26.0, 81, 0.45, 0.94), (26.5, 79, 0.45, 0.88), (27.0, 76, 0.75, 0.90),
        # Bar 8 (D7 -> lead back to Bar 1 G)
        (28.0, 74, 0.45, 0.90), (28.5, 78, 0.45, 0.92), (29.0, 81, 0.70, 0.98),
        (30.0, 79, 0.45, 0.90), (30.5, 78, 0.45, 0.86), (31.0, 74, 0.45, 0.84), (31.5, 71, 0.45, 0.82),
    ]
    for b_pos, midi, dur_b, vel in marimba_notes:
        note = synth_marimba_note(midi_to_hz(midi), dur_b * beat + 0.14, velocity=vel, rng=rng)
        add_at_beat(stem_melody, b_pos, note, gain=0.46, pan=0.14)

    flute_notes = [
        (5.0, 83, 1.4, 0.62), (6.5, 81, 0.9, 0.56), (7.5, 79, 0.5, 0.52),
        (13.0, 81, 1.3, 0.62), (14.5, 79, 0.9, 0.56), (15.5, 78, 0.5, 0.54),
        (16.0, 86, 1.5, 0.72), (17.5, 83, 0.5, 0.64), (18.0, 86, 1.2, 0.76), (19.5, 83, 0.5, 0.65),
        (20.0, 83, 1.3, 0.68), (21.5, 81, 0.5, 0.62), (22.0, 79, 1.5, 0.68),
        (24.0, 84, 1.3, 0.72), (25.5, 83, 0.5, 0.65), (26.0, 81, 1.5, 0.70),
        (28.0, 81, 1.0, 0.68), (29.0, 84, 1.0, 0.74), (30.0, 83, 0.9, 0.68), (31.0, 81, 0.9, 0.62),
    ]
    for b_pos, midi, dur_b, vel in flute_notes:
        note = synth_flute_note(midi_to_hz(midi), dur_b * beat, velocity=vel, rng=rng)
        add_at_beat(stem_melody, b_pos, note, gain=0.28, pan=-0.22)

    # --- Stem 1 (Rhythm/Bass) + Stem 3 (Sparkle Celesta Arpeggios & Lively Perc) ---
    chords = [
        (0, [55, 59, 62, 66], 43, 50),  # G maj7
        (1, [52, 55, 59, 62], 40, 47),  # Em7
        (2, [48, 52, 55, 59], 48, 43),  # C maj7
        (3, [50, 54, 57, 60], 50, 45),  # D7
        (4, [55, 59, 62, 66], 43, 50),  # G maj7
        (5, [52, 55, 59, 62], 47, 40),  # Bm7 -> Em7
        (6, [48, 52, 57, 60], 45, 48),  # Am7 -> C
        (7, [50, 54, 57, 60], 50, 45),  # D7
    ]
    for bar_idx, midis, b_root, b_fifth in chords:
        b0 = bar_idx * 4.0
        for sub in (0.5, 1.5, 2.5, 3.5):
            for idx_m, m in enumerate(midis):
                pizz = synth_karplus_pluck(
                    midi_to_hz(m + 12), 0.34, brightness=0.58, damping=0.988, velocity=0.72, rng=rng
                )
                pan = -0.38 if idx_m % 2 == 0 else 0.38
                add_at_beat(stem_rhythm, b0 + sub + idx_m * 0.012, pizz, gain=0.14, pan=pan)

        # Sparkling glockenspiel/celesta arpeggio lifts (Stem 3)
        for j, m in enumerate(midis):
            spark = synth_celesta_note(midi_to_hz(m + 24), 0.42, velocity=0.52 if bar_idx >= 4 else 0.36)
            add_at_beat(stem_sparkle, b0 + j * 0.125, spark, gain=0.18, pan=-0.3 + 0.2 * j)
            if bar_idx >= 4:
                spark2 = synth_celesta_note(midi_to_hz(m + 24), 0.34, velocity=0.44)
                add_at_beat(stem_sparkle, b0 + 2.0 + j * 0.125, spark2, gain=0.14, pan=0.3 - 0.2 * j)

        # Warm Plucked Upright Bass (Stem 1)
        bass_pat = [
            (0.0, b_root, 0.85, 0.95),
            (1.5, b_root + 12, 0.45, 0.68),
            (2.0, b_fifth, 0.85, 0.88),
            (3.0, b_fifth, 0.45, 0.72),
            (3.5, b_root + (2 if bar_idx % 2 == 0 else -2), 0.45, 0.70),
        ]
        for off, bm, dur_b, vel in bass_pat:
            hz = midi_to_hz(bm)
            ks = synth_karplus_pluck(hz, dur_b * beat + 0.12, brightness=0.28, damping=0.994, velocity=vel, rng=rng)
            t_b = time_axis(ks.shape[0])
            fund = np.sin(TWO_PI * hz * t_b) * np.exp(-3.6 * t_b) * (1.0 - np.exp(-t_b / 0.008)) * vel
            bass_clip = fade_edges(0.42 * ks + 0.58 * fund, 2.0, 22.0)
            add_at_beat(stem_rhythm, b0 + off, bass_clip, gain=0.40, pan=0.0)

    # --- Toy Percussion (Bongo pulse in Stem 1, lively woodblock + shaker in Stem 3) ---
    wb_hi = synth_woodblock(1120.0, 0.09, 0.9, rng=rng)
    wb_lo = synth_woodblock(790.0, 0.10, 0.85, rng=rng)
    shaker_n = n_samples(0.055)
    shaker_raw = fft_filter(rng.standard_normal(shaker_n), "bandpass", 6200.0, q=1.5)
    shaker = fade_edges(shaker_raw * np.exp(-time_axis(shaker_n) / 0.015), 2.0, 12.0)

    bongo_n = n_samples(0.14)
    tb = time_axis(bongo_n)
    bongo = np.sin(phase_integrate(exp_sweep(210.0, 128.0, bongo_n))) * np.exp(-22.0 * tb)
    bongo = fade_edges(bongo, 1.5, 16.0)

    for b_idx in range(total_beats):
        if b_idx % 2 == 0:
            add_at_beat(stem_rhythm, float(b_idx), bongo, gain=0.22, pan=-0.06)
        add_at_beat(stem_sparkle, b_idx + 0.5, wb_hi if b_idx % 2 == 0 else wb_lo, gain=0.24, pan=0.28)
        if b_idx % 4 == 3:
            add_at_beat(stem_sparkle, b_idx + 0.75, wb_hi, gain=0.18, pan=0.32)
        add_at_beat(stem_sparkle, float(b_idx), shaker, gain=0.15, pan=-0.30)
        add_at_beat(stem_sparkle, b_idx + 0.5, shaker, gain=0.11, pan=-0.26)
        if b_idx % 2 == 1:
            add_at_beat(stem_sparkle, b_idx + 0.75, shaker, gain=0.08, pan=-0.22)

    stems = {
        "bgm_rhythm_bass": normalize_peak(soft_saturate(apply_reverb(stem_rhythm, wet=0.18, rt60=0.45, circular=True), 1.06), target_dbfs=-3.0),
        "bgm_melody_flute": normalize_peak(soft_saturate(apply_reverb(stem_melody, wet=0.22, rt60=0.50, circular=True), 1.06), target_dbfs=-3.0),
        "bgm_sparkle_perc": normalize_peak(soft_saturate(apply_reverb(stem_sparkle, wet=0.20, rt60=0.46, circular=True), 1.06), target_dbfs=-3.5),
    }
    _BGM_STEM_CACHE = stems
    return stems


def gen_bgm_rhythm_bass() -> np.ndarray:
    return _build_bgm_stems()["bgm_rhythm_bass"]


def gen_bgm_melody_flute() -> np.ndarray:
    return _build_bgm_stems()["bgm_melody_flute"]


def gen_bgm_sparkle_perc() -> np.ndarray:
    return _build_bgm_stems()["bgm_sparkle_perc"]


def gen_amb_meadow_breeze() -> np.ndarray:
    """10.0s seamless stereo alpine meadow breeze + soft distant songbird chirps."""
    rng = np.random.default_rng(1002)
    dur = 10.0
    n = n_samples(dur)
    t = time_axis(n)

    # Two decorrelated circular 1/f pink noise beds for plush airy mountain wind
    pL = pink_noise(n, rng, circular=True)
    pR = pink_noise(n, rng, circular=True)

    # Split into warm low alpine valley air + silky mid-high leaf/grass whisper
    lowL = fft_filter(pL, "bandpass", 340.0, q=0.95, order=2, circular=True)
    lowR = fft_filter(pR, "bandpass", 370.0, q=0.95, order=2, circular=True)
    airL = fft_filter(pL, "bandpass", 1450.0, q=1.1, order=2, circular=True)
    airR = fft_filter(pR, "bandpass", 1580.0, q=1.1, order=2, circular=True)
    leafL = fft_filter(pL, "bandpass", 3600.0, q=1.4, order=2, circular=True)
    leafR = fft_filter(pR, "bandpass", 3900.0, q=1.4, order=2, circular=True)

    # Exact integer-cycle periodic gust LFOs (guarantees 100% seamless loop!)
    swell1 = 0.65 + 0.35 * np.sin(TWO_PI * (1.0 / dur) * t + 0.4)
    swell2 = 0.62 + 0.38 * np.sin(TWO_PI * (2.0 / dur) * t + 2.1)
    swellR = 0.65 + 0.35 * np.sin(TWO_PI * (1.0 / dur) * t + 1.1)

    L = lowL * 0.42 * swell1 + airL * 0.34 * swell2 + leafL * 0.14 * (swell1 * swell2)
    R = lowR * 0.42 * swellR + airR * 0.34 * swell2 + leafR * 0.14 * (swellR * swell2)
    buf = np.column_stack([L, R])

    # Sprinkle 3 gentle, distant alpine songbird chirps (soft, warm, panned across canyon)
    def distant_chirp(base_hz: float, dur_s: float) -> np.ndarray:
        cn = n_samples(dur_s)
        ct = time_axis(cn)
        u = ct / max(dur_s, 1e-4)
        freq = base_hz * (1.0 + 0.28 * np.sin(math.pi * u) + 0.05 * np.sin(TWO_PI * 22.0 * ct))
        sig = np.sin(phase_integrate(freq)) * np.sin(math.pi * u) ** 1.4
        return fade_edges(sig, 6.0, 18.0)

    chirp_events = [
        (1.6, 2650.0, 0.11, 0.055, -0.58),
        (1.78, 3050.0, 0.13, 0.048, -0.52),
        (5.4, 2420.0, 0.12, 0.050, 0.62),
        (5.59, 2880.0, 0.14, 0.045, 0.56),
        (8.3, 2760.0, 0.10, 0.042, -0.25),
    ]
    for at_s, f_hz, d_s, gain, pan in chirp_events:
        c = distant_chirp(f_hz, d_s)
        mix_add_wrap(buf, c, n_samples(at_s), gain=gain, pan=pan)

    buf = apply_reverb(buf, wet=0.26, rt60=0.65, circular=True)
    return normalize_peak(buf, target_dbfs=-6.5)


# ---------------------------------------------------------------------------
# 2. Mango Foley & Voice Generators (11 files)
# ---------------------------------------------------------------------------

def gen_mango_step_grass() -> np.ndarray:
    """Soft tactile pillowy clay-grass footstep pat."""
    rng = np.random.default_rng(2001)
    n = n_samples(0.11)
    t = time_axis(n)
    # Soft matte clay pad thump
    thump = np.sin(phase_integrate(exp_sweep(175.0, 72.0, n))) * np.exp(-36.0 * t)
    # Crisp light grass-blade brush
    brush = fft_filter(rng.standard_normal(n), "bandpass", 2400.0, q=1.1)
    brush *= np.exp(-42.0 * t) * (1.0 - np.exp(-t / 0.004))
    y = 0.72 * thump + 0.42 * brush
    return normalize_peak(fade_edges(y, 1.5, 16.0), target_dbfs=-4.0)


def gen_mango_step_wood() -> np.ndarray:
    """Hollow cedar bridge-plank footstep tap."""
    rng = np.random.default_rng(2002)
    n = n_samples(0.11)
    t = time_axis(n)
    # Cedar plank modal knock
    plank = (
        0.85 * np.sin(TWO_PI * 295.0 * t) * np.exp(-38.0 * t)
        + 0.48 * np.sin(TWO_PI * 690.0 * t) * np.exp(-56.0 * t)
        + 0.22 * np.sin(TWO_PI * 1420.0 * t) * np.exp(-95.0 * t)
    )
    tap = fft_filter(rng.standard_normal(n), "bandpass", 1800.0, q=1.8) * np.exp(-120.0 * t)
    y = plank + 0.35 * tap
    y = apply_reverb(y, wet=0.10, rt60=0.22)
    return normalize_peak(fade_edges(y, 0.8, 15.0), target_dbfs=-3.5)


def gen_mango_jump() -> np.ndarray:
    """Bouncy Pixar-toy takeoff pop + joyful rising spring swoosh."""
    rng = np.random.default_rng(2003)
    n = n_samples(0.22)
    t = time_axis(n)
    # Smooth rising toy rubber/marimba-pop curve
    u = t / 0.22
    f_main = 225.0 * ((660.0 / 225.0) ** (u ** 0.72))
    ph = phase_integrate(f_main)
    body = (0.82 * np.sin(ph) + 0.22 * np.sin(2.0 * ph + 0.4)) * np.exp(-8.5 * t) * (1.0 - np.exp(-t / 0.005))

    # Subtle upward air lift puff
    whoosh = fft_filter(rng.standard_normal(n), "bandpass", 1500.0, q=1.4)
    whoosh *= np.sin(math.pi * np.clip(u * 1.35, 0.0, 1.0)) ** 1.5 * 0.14

    # Tiny tactile ground push-off pop
    pop = np.sin(phase_integrate(exp_sweep(340.0, 140.0, n))) * np.exp(-68.0 * t) * 0.32
    y = body + whoosh + pop
    y = apply_reverb(y, wet=0.12, rt60=0.25)
    return normalize_peak(fade_edges(y, 1.5, 22.0), target_dbfs=-2.0)


def gen_mango_land_grass() -> np.ndarray:
    """Pillowy cushioned clay-grass landing thump + leafy rustle."""
    rng = np.random.default_rng(2004)
    n = n_samples(0.17)
    t = time_axis(n)
    thump = np.sin(phase_integrate(exp_sweep(165.0, 56.0, n))) * np.exp(-26.0 * t)
    sub = np.sin(TWO_PI * 78.0 * t) * np.exp(-32.0 * t) * 0.45
    rustle = fft_filter(rng.standard_normal(n), "bandpass", 1650.0, q=0.9) * np.exp(-28.0 * t) * 0.38
    y = 0.80 * thump + sub + rustle
    y = apply_reverb(y, wet=0.10, rt60=0.24)
    return normalize_peak(fade_edges(y, 1.5, 20.0), target_dbfs=-2.5)


def gen_mango_land_wood() -> np.ndarray:
    """Sturdy hollow cedar plank landing thud + subtle rope creak."""
    rng = np.random.default_rng(2005)
    n = n_samples(0.19)
    t = time_axis(n)
    thud = np.sin(phase_integrate(exp_sweep(195.0, 78.0, n))) * np.exp(-24.0 * t)
    modes = (
        0.65 * np.sin(TWO_PI * 265.0 * t) * np.exp(-26.0 * t)
        + 0.38 * np.sin(TWO_PI * 615.0 * t) * np.exp(-44.0 * t)
        + 0.16 * np.sin(TWO_PI * 1190.0 * t) * np.exp(-75.0 * t)
    )
    impact = fft_filter(rng.standard_normal(n), "bandpass", 1350.0, q=1.4) * np.exp(-72.0 * t) * 0.32
    y = 0.72 * thud + 0.60 * modes + impact
    y = apply_reverb(y, wet=0.14, rt60=0.28)
    return normalize_peak(fade_edges(y, 1.0, 20.0), target_dbfs=-2.0)


def gen_mango_skid() -> np.ndarray:
    """Playful turnaround grass-skid swoosh + tiny cute vinyl chirp."""
    rng = np.random.default_rng(2006)
    n = n_samples(0.19)
    t = time_axis(n)
    u = t / 0.19
    # Two-band crossfading filtered noise simulates downward grass slide
    hi_brush = fft_filter(rng.standard_normal(n), "bandpass", 3100.0, q=1.5)
    lo_brush = fft_filter(rng.standard_normal(n), "bandpass", 1250.0, q=1.2)
    env = np.sin(math.pi * u) ** 0.9
    slide = ((1.0 - u) * hi_brush + u * lo_brush) * env * 0.62
    # Tiny playful rubber sole chirp
    squeak = np.sin(phase_integrate(exp_sweep(980.0, 620.0, n))) * np.exp(-24.0 * t) * 0.22
    y = slide + squeak
    return normalize_peak(fade_edges(y, 4.0, 22.0), target_dbfs=-3.5)


def gen_mango_climb() -> np.ndarray:
    """Tactile leafy vine / hemp rope tug + wooden ladder grip."""
    rng = np.random.default_rng(2007)
    n = n_samples(0.14)
    t = time_axis(n)
    # Crisp woody-hemp grip click + leaf rustle
    knock = (
        0.72 * np.sin(TWO_PI * 420.0 * t) * np.exp(-44.0 * t)
        + 0.35 * np.sin(TWO_PI * 940.0 * t) * np.exp(-68.0 * t)
    )
    leaf = fft_filter(rng.standard_normal(n), "bandpass", 2850.0, q=1.3)
    leaf *= np.exp(-32.0 * np.abs(t - 0.032)) * 0.48
    y = knock + leaf
    return normalize_peak(fade_edges(y, 1.5, 18.0), target_dbfs=-3.5)


def gen_mango_hurt() -> np.ndarray:
    """Comic glossy toy-apple bonk + expressive descending spring wobble."""
    rng = np.random.default_rng(2008)
    n = n_samples(0.35)
    t = time_axis(n)
    # Hollow glossy vinyl bonk transient
    bonk = (
        np.sin(phase_integrate(exp_sweep(520.0, 195.0, n))) * np.exp(-26.0 * t) * 0.85
        + np.sin(TWO_PI * 860.0 * t) * np.exp(-52.0 * t) * 0.28
    )
    # Descending comic pitch-wobble
    f_wob = exp_sweep(380.0, 128.0, n) * (1.0 + 0.08 * np.sin(TWO_PI * 20.0 * t))
    ph = phase_integrate(f_wob)
    wobble = (0.72 * np.sin(ph) + 0.26 * np.sin(2.0 * ph) + 0.08 * np.sin(3.0 * ph))
    wobble *= adsr(n, 0.015, 0.10, 0.55, 0.14) * 0.65
    y = bonk + wobble
    y = apply_reverb(y, wet=0.14, rt60=0.28)
    return normalize_peak(fade_edges(soft_saturate(y, 1.15), 1.5, 25.0), target_dbfs=-1.5)


def gen_mango_voice_hop() -> np.ndarray:
    """Adorable crisp non-verbal Mango hop chirp ('Hu-ip!', 0.18s, zero spoken words)."""
    rng = np.random.default_rng(2009)
    dur = 0.18
    n = n_samples(dur)
    t = time_axis(n)
    u = t / dur
    # Snappy upward toy mascot chirp contour (E5 -> B5)
    f0 = 640.0 + 380.0 * (u ** 0.72) - 42.0 * (u ** 3.0)
    env = (1.0 - np.exp(-t / 0.008)) * np.sin(math.pi * np.clip(u, 0.0, 1.0)) ** 0.68 * np.exp(-3.1 * u)
    # Rounded /u/ -> bright playful /i/ vowel formant glide
    f1 = 440.0 + 160.0 * np.sin(math.pi * u)
    f2 = 1120.0 + 1380.0 * (u ** 0.82)
    f3 = np.full(n, 3150.0)
    y = synth_vocal_formant(f0, env, [(f1, 125.0, 1.0), (f2, 210.0, 0.85), (f3, 330.0, 0.32)], breath=0.03, rng=rng)
    # Subtle sparkling marimba-bubble harmonic kiss so it blends musically with jump SFX
    kiss = np.sin(phase_integrate(f0 * 2.0)) * env * np.exp(-9.0 * t) * 0.14
    y = apply_reverb(y + kiss, wet=0.12, rt60=0.22)
    return normalize_peak(fade_edges(y, 2.5, 22.0), target_dbfs=-3.0)


def gen_mango_voice_yay() -> np.ndarray:
    """Joyful two-note non-verbal celebratory Mango chirp ('Yoo-hee!', 0.42s)."""
    rng = np.random.default_rng(2010)
    dur = 0.42
    n = n_samples(dur)
    t = time_axis(n)
    u = t / dur
    # Two bright musical mascot syllables: 'Yoo-' (0..0.38) -> '-hee!' (0.38..1.0)
    syl1 = np.exp(-((u - 0.17) / 0.13) ** 2)
    syl2 = np.exp(-((u - 0.64) / 0.23) ** 2) * (1.0 - 0.35 * np.clip((u - 0.76) / 0.24, 0.0, 1.0))
    env = np.clip(0.80 * syl1 + 1.00 * syl2, 0.0, 1.0)

    # Joyful rising fifth pitch contour with delicate happy vibrato on peak
    glide = 0.5 * (1.0 + np.tanh((u - 0.36) * 14.0))
    f0 = (620.0 + 105.0 * np.sin(math.pi * np.clip(u / 0.36, 0.0, 1.0))) * (1.0 - glide) + (
        940.0 + 85.0 * np.sin(math.pi * np.clip((u - 0.36) / 0.64, 0.0, 1.0))
    ) * glide
    f0 *= 1.0 + 0.016 * glide * np.sin(TWO_PI * 7.4 * t)

    # /a/ -> /i/ formant sweep
    f1 = 740.0 * (1.0 - glide) + 420.0 * glide
    f2 = 1520.0 * (1.0 - glide) + 2580.0 * glide
    f3 = np.full(n, 3300.0)
    y = synth_vocal_formant(f0, env, [(f1, 135.0, 1.0), (f2, 220.0, 0.88), (f3, 350.0, 0.35)], breath=0.04, rng=rng)
    y = apply_reverb(y, wet=0.16, rt60=0.30)
    return normalize_peak(fade_edges(y, 2.5, 30.0), target_dbfs=-2.5)


def gen_mango_voice_ouch() -> np.ndarray:
    """Cute startled non-verbal comic Mango chirp ('Woop!', 0.28s)."""
    rng = np.random.default_rng(2011)
    dur = 0.28
    n = n_samples(dur)
    t = time_axis(n)
    u = t / dur
    # Startled arch up then comic dip down
    f0 = 660.0 + 175.0 * np.sin(math.pi * np.clip(u / 0.40, 0.0, 1.0)) - 315.0 * (u ** 1.35)
    f0 = np.maximum(330.0, f0)
    env = (1.0 - np.exp(-t / 0.012)) * np.exp(-4.4 * (u ** 1.3))
    # /a/ -> /o/ mouth rounding
    f1 = 720.0 - 270.0 * u
    f2 = 1500.0 - 610.0 * (u ** 0.9)
    f3 = np.full(n, 2900.0)
    y = synth_vocal_formant(f0, env, [(f1, 140.0, 1.0), (f2, 205.0, 0.80), (f3, 330.0, 0.30)], breath=0.04, rng=rng)
    y = apply_reverb(y, wet=0.14, rt60=0.26)
    return normalize_peak(fade_edges(y, 2.0, 26.0), target_dbfs=-2.5)


# ---------------------------------------------------------------------------
# 3. Collectibles & Progression Generators (5 files)
# ---------------------------------------------------------------------------

def gen_coin_pickup() -> np.ndarray:
    """Gleaming 24K studio-gold two-tone medallion chime (B5 -> E6) + metallic shimmer."""
    rng = np.random.default_rng(3001)
    n = n_samples(0.46)
    buf = np.zeros(n, dtype=np.float64)

    # First bright ping B5 (987.77 Hz) -> sparkling ring E6 (1318.51 Hz)
    n1 = synth_celesta_note(987.77, 0.16, velocity=0.90)
    m1 = synth_marimba_note(987.77, 0.12, velocity=0.55, rng=rng)
    n2 = synth_celesta_note(1318.51, 0.38, velocity=1.00)
    m2 = synth_marimba_note(1318.51, 0.22, velocity=0.48, rng=rng)

    mix_add(buf, n1, 0, gain=0.72)
    mix_add(buf, m1, 0, gain=0.34)
    t2 = n_samples(0.064)
    mix_add(buf, n2, t2, gain=0.86)
    mix_add(buf, m2, t2, gain=0.30)

    # Subtle golden coin metallic sparkle ping
    sp_n = n_samples(0.18)
    ts = time_axis(sp_n)
    sparkle = (
        np.sin(TWO_PI * 3951.0 * ts) * np.exp(-26.0 * ts) * 0.16
        + np.sin(TWO_PI * 5274.0 * ts) * np.exp(-34.0 * ts) * 0.10
    )
    mix_add(buf, sparkle, t2, gain=0.65)

    buf = apply_reverb(buf, wet=0.18, rt60=0.34)
    return normalize_peak(fade_edges(buf, 0.8, 28.0), target_dbfs=-1.5)


def gen_star_pickup() -> np.ndarray:
    """Radiant ascending celesta + marimba star arpeggio sparkle."""
    rng = np.random.default_rng(3002)
    n = n_samples(0.86)
    buf = np.zeros(n, dtype=np.float64)
    # G major 9 sparkle: G5, B5, D6, F#6, A6, D7
    notes = [79, 83, 86, 90, 93, 98]
    for i, midi in enumerate(notes):
        hz = midi_to_hz(midi)
        st = n_samples(i * 0.052)
        dur = 0.42 if i == len(notes) - 1 else 0.24
        bell = synth_celesta_note(hz, dur, velocity=0.85 + 0.03 * i)
        mar = synth_marimba_note(hz * 0.5, dur * 0.8, velocity=0.55, rng=rng)
        mix_add(buf, bell, st, gain=0.55)
        mix_add(buf, mar, st, gain=0.32)
    buf = apply_reverb(buf, wet=0.24, rt60=0.48)
    return normalize_peak(fade_edges(buf, 1.0, 35.0), target_dbfs=-1.5)


def gen_last_star_win() -> np.ndarray:
    """Triumphant Pixar/Nintendo Stage Clear alpine fanfare (2.45s)."""
    rng = np.random.default_rng(3003)
    n = n_samples(2.45)
    buf = np.zeros(n, dtype=np.float64)

    # Celebratory G-Major fanfare: D5 -> G5 -> B5 -> D6, quick B5-C6 -> radiant G6 chord!
    melody = [
        (0.00, 74, 0.16, 0.88),
        (0.13, 79, 0.16, 0.92),
        (0.26, 83, 0.16, 0.95),
        (0.40, 86, 0.34, 1.00),
        (0.74, 83, 0.14, 0.90),
        (0.88, 86, 0.14, 0.94),
        (1.04, 91, 1.20, 1.00),  # Soaring G6 finale!
    ]
    for at_s, midi, dur_s, vel in melody:
        hz = midi_to_hz(midi)
        st = n_samples(at_s)
        mix_add(buf, synth_marimba_note(hz, dur_s + 0.18, vel, rng=rng), st, gain=0.50)
        mix_add(buf, synth_celesta_note(hz, dur_s + 0.24, vel), st, gain=0.45)
        if dur_s >= 0.30:
            mix_add(buf, synth_flute_note(hz, dur_s, vel * 0.85, rng=rng), st, gain=0.28)

    # Lush radiant final G-major-9 shimmer chord at 1.04s
    chord_start = n_samples(1.04)
    for idx, cm in enumerate([67, 71, 74, 79, 83, 86, 91, 95]):
        hz = midi_to_hz(cm)
        mix_add(buf, synth_karplus_pluck(hz, 1.25, brightness=0.72, damping=0.995, velocity=0.68, rng=rng),
                chord_start + n_samples(idx * 0.018), gain=0.14)
        mix_add(buf, synth_celesta_note(hz * (1.0 if cm >= 79 else 2.0), 1.15, velocity=0.56),
                chord_start + n_samples(idx * 0.030), gain=0.14)

    # Warm bass anchor
    mix_add(buf, synth_karplus_pluck(midi_to_hz(43), 0.38, brightness=0.35, velocity=0.9, rng=rng), n_samples(0.40), gain=0.30)
    mix_add(buf, synth_karplus_pluck(midi_to_hz(50), 0.28, brightness=0.35, velocity=0.85, rng=rng), n_samples(0.88), gain=0.28)
    mix_add(buf, synth_karplus_pluck(midi_to_hz(43), 1.30, brightness=0.32, damping=0.996, velocity=0.92, rng=rng), chord_start, gain=0.34)

    buf = apply_reverb(buf, wet=0.26, rt60=0.62)
    return normalize_loudness(
        fade_edges(soft_saturate(buf, 1.04), 2.0, 65.0),
        target_lufs=LUFS_TARGET_SFX,
        max_true_peak_db=TRUE_PEAK_CEILING_DB,
        max_rms_db=-13.5,
    )


def gen_extra_life() -> np.ndarray:
    """Jubilant 6-note rising toy 1-UP chime (E5-G5-E6-C6-D6-G6)."""
    rng = np.random.default_rng(3004)
    n = n_samples(1.00)
    buf = np.zeros(n, dtype=np.float64)
    seq = [76, 79, 88, 84, 86, 91]
    for i, midi in enumerate(seq):
        hz = midi_to_hz(midi)
        st = n_samples(i * 0.105)
        dur = 0.42 if i == len(seq) - 1 else 0.18
        mix_add(buf, synth_celesta_note(hz, dur, velocity=0.92), st, gain=0.60)
        mix_add(buf, synth_marimba_note(hz, dur * 0.9, velocity=0.75, rng=rng), st, gain=0.44)
    buf = apply_reverb(buf, wet=0.22, rt60=0.42)
    return normalize_peak(fade_edges(buf, 1.0, 35.0), target_dbfs=-1.5)


def gen_game_over() -> np.ndarray:
    """Warm, charming sympathetic toy-box descending marimba + pizzicato cadence."""
    rng = np.random.default_rng(3005)
    n = n_samples(1.85)
    buf = np.zeros(n, dtype=np.float64)
    # Gentle descending G -> F# -> F -> E -> D -> C -> B -> G/Em sigh
    notes = [
        (0.00, 74, 0.28, 0.85),
        (0.24, 71, 0.28, 0.80),
        (0.48, 69, 0.28, 0.78),
        (0.72, 67, 0.34, 0.80),
        (1.06, 66, 0.28, 0.72),
        (1.32, 64, 0.50, 0.78),
    ]
    for at_s, midi, dur_s, vel in notes:
        hz = midi_to_hz(midi)
        st = n_samples(at_s)
        mix_add(buf, synth_marimba_note(hz, dur_s + 0.16, vel, rng=rng), st, gain=0.56)
        mix_add(buf, synth_flute_note(hz, dur_s, vel * 0.65, rng=rng), st, gain=0.24)
    # Soft pizzicato accompaniment chord at the end (Em9 warm settle)
    for j, cm in enumerate([52, 55, 59, 64]):
        mix_add(buf, synth_karplus_pluck(midi_to_hz(cm), 0.65, brightness=0.42, velocity=0.72, rng=rng),
                n_samples(1.32 + j * 0.025), gain=0.28)
    buf = apply_reverb(buf, wet=0.25, rt60=0.55)
    return normalize_peak(fade_edges(buf, 2.0, 60.0), target_dbfs=-2.0)


# ---------------------------------------------------------------------------
# 4. Surfaces, Enemies & Hazards Generators (13 files)
# ---------------------------------------------------------------------------

def _synth_bouncepad(tier: int, seed: int) -> np.ndarray:
    """Physical helical coil spring boing (0=small/green, 1=medium/wood, 2=high/red)."""
    rng = np.random.default_rng(seed)
    dur = [0.36, 0.46, 0.58][tier]
    n = n_samples(dur)
    t = time_axis(n)
    u = t / dur

    f0 = [185.0, 155.0, 132.0][tier]
    f_peak = [520.0, 660.0, 860.0][tier]
    wob_rate = [24.0, 21.0, 18.0][tier]
    wob_depth = [0.16, 0.20, 0.25][tier]

    # Elastic compression-to-soaring pitch curve with damped spring oscillation
    base_f = f0 + (f_peak - f0) * (1.0 - np.exp(-t / 0.065)) * np.exp(-0.55 * u)
    inst_f = base_f * (1.0 + wob_depth * np.exp(-4.2 * t) * np.sin(TWO_PI * wob_rate * t))
    ph = phase_integrate(inst_f)

    # Metallic helical spring overtones (inharmonic dispersive partials!)
    body = (
        0.82 * np.sin(ph) * np.exp(-4.8 * t)
        + 0.34 * np.sin(2.04 * ph) * np.exp(-6.5 * t)
        + 0.16 * np.sin(3.17 * ph) * np.exp(-9.5 * t)
        + 0.08 * np.sin(4.42 * ph) * np.exp(-14.0 * t)
    )
    # Initial rubber pad compression thump + bright launch sparkle on high tier
    thump = np.sin(phase_integrate(exp_sweep(260.0, 90.0, n))) * np.exp(-42.0 * t) * 0.45
    y = body + thump
    if tier == 2:
        spark = np.sin(phase_integrate(exp_sweep(900.0, 1950.0, n))) * np.exp(-8.5 * t) * 0.18
        whoosh = fft_filter(rng.standard_normal(n), "bandpass", 2100.0, q=1.5) * np.exp(-9.0 * t) * 0.16
        y += spark + whoosh

    y = apply_reverb(y, wet=0.15, rt60=0.30)
    return normalize_peak(fade_edges(soft_saturate(y, 1.12), 1.5, 28.0), target_dbfs=-1.5)


def gen_bouncepad_small() -> np.ndarray:
    return _synth_bouncepad(0, 4001)


def gen_bouncepad_medium() -> np.ndarray:
    return _synth_bouncepad(1, 4002)


def gen_bouncepad_high() -> np.ndarray:
    return _synth_bouncepad(2, 4003)


def gen_bridge_creak() -> np.ndarray:
    """Authentic wooden rope-bridge tension creak (stick-slip wood grain impulses)."""
    rng = np.random.default_rng(4004)
    dur = 0.38
    n = n_samples(dur)
    t = time_axis(n)

    # Stick-slip impulse rate slows down as plank settles under weight
    slip_rate = 54.0 * np.exp(-2.8 * t) + 14.0
    slip_ph = np.cumsum(slip_rate / SR)
    impulses = np.zeros(n, dtype=np.float64)
    crossings = np.where(np.floor(slip_ph[1:]) > np.floor(slip_ph[:-1]))[0]
    for idx in crossings:
        impulses[idx] = rng.uniform(0.55, 1.0) * (1.0 if rng.random() > 0.25 else -0.8)

    # Excite cedar timber body resonances via filtered impulse response
    m_len = n_samples(0.035)
    mt = time_axis(m_len)
    wood_ir = (
        0.90 * np.sin(TWO_PI * 310.0 * mt) * np.exp(-95.0 * mt)
        + 0.65 * np.sin(TWO_PI * 585.0 * mt) * np.exp(-130.0 * mt)
        + 0.38 * np.sin(TWO_PI * 1140.0 * mt) * np.exp(-180.0 * mt)
    )
    n_fft = 1 << int(math.ceil(math.log2(n + m_len)))
    creak = np.fft.irfft(np.fft.rfft(impulses, n=n_fft) * np.fft.rfft(wood_ir, n=n_fft), n=n_fft)[:n]

    # Hemp rope low groan
    groan = np.sin(phase_integrate(exp_sweep(215.0, 148.0, n))) * np.sin(math.pi * t / dur) * 0.22
    y = creak * np.sin(math.pi * t / dur) ** 0.7 + groan
    y = apply_reverb(y, wet=0.14, rt60=0.28)
    return normalize_peak(fade_edges(y, 4.0, 26.0), target_dbfs=-2.5)


def gen_bridge_crumble() -> np.ndarray:
    """Tumbling cedar planks + snapping hemp rope twang + cascading wooden knocks."""
    rng = np.random.default_rng(4005)
    dur = 0.64
    n = n_samples(dur)
    buf = np.zeros(n, dtype=np.float64)

    # Initial rope snap twang (Karplus-Strong descending pitch)
    snap = synth_karplus_pluck(165.0, 0.22, brightness=0.78, damping=0.975, velocity=0.9, rng=rng)
    mix_add(buf, snap, 0, gain=0.62)

    # Cascading tumbling cedar plank clatters
    clatters = [
        (0.015, 290.0, 0.95),
        (0.085, 360.0, 0.88),
        (0.165, 250.0, 0.78),
        (0.250, 410.0, 0.68),
        (0.345, 225.0, 0.56),
        (0.455, 330.0, 0.40),
    ]
    for at_s, f_hz, vel in clatters:
        wb = synth_woodblock(f_hz, 0.14, velocity=vel, rng=rng)
        mix_add(buf, wb, n_samples(at_s), gain=0.58)
        # Tiny splinter crackle
        sp_n = n_samples(0.04)
        splinter = fft_filter(rng.standard_normal(sp_n), "bandpass", f_hz * 3.8, q=1.8)
        splinter *= np.exp(-time_axis(sp_n) / 0.012) * vel * 0.25
        mix_add(buf, splinter, n_samples(at_s), gain=0.55)

    buf = apply_reverb(buf, wet=0.18, rt60=0.36)
    return normalize_peak(fade_edges(buf, 1.5, 35.0), target_dbfs=-1.8)


def gen_float_crumble() -> np.ndarray:
    """Terracotta clay-stone crack & tumbling pebble rattle cascade."""
    rng = np.random.default_rng(4006)
    dur = 0.65
    n = n_samples(dur)
    buf = np.zeros(n, dtype=np.float64)

    # Crisp terracotta fracture crack
    c_n = n_samples(0.14)
    tc = time_axis(c_n)
    crack = fft_filter(rng.standard_normal(c_n), "bandpass", 1550.0, q=1.1) * np.exp(-32.0 * tc)
    crack += np.sin(phase_integrate(exp_sweep(260.0, 82.0, c_n))) * np.exp(-26.0 * tc) * 0.72
    mix_add(buf, crack, 0, gain=0.88)

    # Tumbling ceramic/clay pebble cascade
    for i in range(11):
        at_s = 0.04 + i * 0.048 + rng.uniform(-0.012, 0.012)
        f_peb = rng.uniform(520.0, 1680.0)
        amp = (1.0 - i / 13.0) * rng.uniform(0.45, 0.85)
        pn = n_samples(0.065)
        tp = time_axis(pn)
        peb = (
            np.sin(TWO_PI * f_peb * tp) * np.exp(-58.0 * tp)
            + 0.45 * np.sin(TWO_PI * (f_peb * 1.62) * tp) * np.exp(-85.0 * tp)
        )
        grit = fft_filter(rng.standard_normal(pn), "bandpass", f_peb * 1.8, q=1.6) * np.exp(-62.0 * tp) * 0.35
        mix_add(buf, (peb + grit) * amp, n_samples(max(0.0, at_s)), gain=0.45)

    buf = apply_reverb(buf, wet=0.18, rt60=0.35)
    return normalize_peak(fade_edges(buf, 1.5, 35.0), target_dbfs=-1.8)


def _minnaert_bubble(f0: float, dur_s: float, amp: float) -> np.ndarray:
    """Physically modeled resonant water bubble chirp (upward pitch glide as bubble rises)."""
    n = n_samples(dur_s)
    t = time_axis(n)
    inst_f = f0 * (1.0 + 0.58 * (t / max(dur_s, 1e-4)) ** 1.15)
    env = (1.0 - np.exp(-t / 0.003)) * np.exp(-t / (dur_s * 0.36))
    return np.sin(phase_integrate(inst_f)) * env * amp


def gen_water_splash() -> np.ndarray:
    """Glossy alpine water plop + Minnaert bubble chorus + aqua spray shimmer."""
    rng = np.random.default_rng(4007)
    dur = 0.56
    n = n_samples(dur)
    t = time_axis(n)
    buf = np.zeros(n, dtype=np.float64)

    # Deep buoyant water cavity plop
    plop = _minnaert_bubble(240.0, 0.14, 0.85)
    mix_add(buf, plop, 0, gain=0.90)

    # Sparkling swarm of 14 Minnaert droplets & bubbles
    for i in range(14):
        at_s = rng.uniform(0.015, 0.34)
        f_bub = rng.uniform(420.0, 1950.0)
        d_bub = rng.uniform(0.045, 0.11)
        amp = rng.uniform(0.18, 0.45) * (1.0 - at_s * 1.6)
        mix_add(buf, _minnaert_bubble(f_bub, d_bub, max(0.08, amp)), n_samples(at_s), gain=0.60)

    # Shimmering translucent aqua spray hiss
    spray = fft_filter(rng.standard_normal(n), "bandpass", 2300.0, q=0.85)
    spray *= (1.0 - np.exp(-t / 0.016)) * np.exp(-6.2 * t)
    buf += spray * 0.46

    buf = apply_reverb(buf, wet=0.22, rt60=0.40)
    return normalize_peak(fade_edges(buf, 2.0, 35.0), target_dbfs=-2.0)


def gen_fish_breach() -> np.ndarray:
    """Snappy upward water breach swoosh + bubbly droplets + lively fin slap."""
    rng = np.random.default_rng(4008)
    dur = 0.46
    n = n_samples(dur)
    t = time_axis(n)
    u = t / dur
    buf = np.zeros(n, dtype=np.float64)

    # Rising buoyant water-break burst
    breach = fft_filter(rng.standard_normal(n), "bandpass", 1900.0, q=1.0)
    breach *= np.sin(math.pi * np.clip(u * 1.35, 0.0, 1.0)) ** 1.2 * np.exp(-4.5 * u)
    buf += breach * 0.48

    # Crisp aquatic bubble-pop trail
    for i, (at_s, fb) in enumerate([(0.01, 340.0), (0.045, 580.0), (0.08, 860.0), (0.12, 1280.0), (0.18, 1620.0), (0.24, 980.0)]):
        mix_add(buf, _minnaert_bubble(fb, 0.085, 0.52 - i * 0.05), n_samples(at_s), gain=0.72)

    # Playful tail slap pop
    slap = np.sin(phase_integrate(exp_sweep(420.0, 180.0, n_samples(0.06)))) * np.exp(-55.0 * time_axis(n_samples(0.06)))
    mix_add(buf, slap, n_samples(0.025), gain=0.48)

    buf = apply_reverb(buf, wet=0.20, rt60=0.35)
    return normalize_peak(fade_edges(buf, 2.0, 28.0), target_dbfs=-2.2)


def gen_saw_whir() -> np.ndarray:
    """1.60s mathematically seamless brushed-steel circular saw whir loop."""
    rng = np.random.default_rng(4009)
    dur = 1.60
    n = n_samples(dur)
    t = time_axis(n)

    # Exact integer cycles over dur = 1.60s so start & end phases match to 1e-12!
    # 8-tooth blade @ 11.25 rev/s -> tooth pass = 90.0 Hz (144 exact cycles in 1.6s!)
    f_spin = 11.25  # 18 exact revolutions in 1.6s
    f_tooth = 90.0  # 144 exact cycles in 1.6s
    wob = 0.08 * np.sin(TWO_PI * (2.0 / dur) * t) + 0.04 * np.sin(TWO_PI * f_spin * t)

    # Smooth brushed-steel metallic tooth-pass harmonics (warm, NOT harsh square!)
    buzz = np.zeros(n, dtype=np.float64)
    for h, amp in [(1, 0.55), (2, 0.42), (3, 0.30), (4, 0.20), (5, 0.14), (7, 0.09), (11, 0.06)]:
        buzz += amp * np.sin(TWO_PI * (f_tooth * h) * t + h * wob)

    # Shimmering circular steel disc ringing partials (exact integer cycle counts)
    ring = (
        0.16 * np.sin(TWO_PI * (round(1480.0 * dur) / dur) * t)
        + 0.10 * np.sin(TWO_PI * (round(2360.0 * dur) / dur) * t)
    ) * (0.78 + 0.22 * np.sin(TWO_PI * f_spin * t))

    # Periodic airy blade rush
    air = pink_noise(n, rng, circular=True)
    air = fft_filter(air, "bandpass", 2400.0, q=1.2, circular=True)
    air *= 0.78 + 0.22 * np.sin(TWO_PI * f_spin * t)

    y = 0.55 * buzz + 0.30 * ring + 0.42 * air
    y = fft_filter(y, "lowpass", 6200.0, order=2, circular=True)
    y = fft_filter(y, "highpass", 75.0, order=2, circular=True)
    return normalize_peak(soft_saturate(y, 1.15), target_dbfs=-3.5)


def gen_axe_whoosh() -> np.ndarray:
    """Heavy swinging crescent-blade Doppler air whoosh + cold steel shimmer."""
    rng = np.random.default_rng(4010)
    dur = 0.44
    n = n_samples(dur)
    t = time_axis(n)
    u = t / dur
    env = np.sin(math.pi * u) ** 1.35

    # Doppler low-to-high-to-low air swirl via 3 crossfaded noise bands
    n_lo = fft_filter(rng.standard_normal(n), "bandpass", 280.0, q=1.1)
    n_mid = fft_filter(rng.standard_normal(n), "bandpass", 760.0, q=1.3)
    n_hi = fft_filter(rng.standard_normal(n), "bandpass", 1850.0, q=1.6)

    peak_w = np.exp(-((u - 0.48) / 0.22) ** 2)
    whoosh = (0.55 * n_lo + 0.85 * n_mid * (0.4 + 0.6 * peak_w) + 0.55 * n_hi * peak_w) * env

    # Subtle glinting crescent steel edge whistle
    steel = np.sin(phase_integrate(exp_sweep(2100.0, 1420.0, n))) * peak_w * 0.11
    y = whoosh + steel
    y = apply_reverb(y, wet=0.16, rt60=0.30)
    return normalize_peak(fade_edges(y, 8.0, 32.0), target_dbfs=-2.5)


def gen_flame_erupt() -> np.ndarray:
    """Electric-cyan magical blue-flame eruption whoosh + crystalline crackle."""
    rng = np.random.default_rng(4011)
    dur = 0.58
    n = n_samples(dur)
    t = time_axis(n)
    u = t / dur

    # Warm magical ignition thump
    ign = np.sin(phase_integrate(exp_sweep(210.0, 62.0, n))) * np.exp(-18.0 * t) * 0.70

    # Sweeping roaring flame plume
    roar_lo = fft_filter(rng.standard_normal(n), "bandpass", 420.0, q=0.9)
    roar_hi = fft_filter(rng.standard_normal(n), "bandpass", 1950.0, q=1.1)
    env = (1.0 - np.exp(-t / 0.025)) * np.exp(-4.2 * (u ** 1.25))
    roar = (0.72 * roar_lo + 0.58 * roar_hi * (1.0 - 0.5 * u)) * env

    # Shimmering cyan plasma/crystal crackle pops
    crackle = np.zeros(n, dtype=np.float64)
    for _ in range(18):
        pos = int(rng.uniform(0.02, 0.42) * SR)
        f_cr = rng.uniform(2200.0, 5200.0)
        cn = n_samples(0.022)
        tc = time_axis(cn)
        pop = np.sin(TWO_PI * f_cr * tc) * np.exp(-160.0 * tc) * rng.uniform(0.18, 0.42)
        mix_add(crackle, pop, pos, gain=0.60)

    y = ign + roar + crackle
    y = apply_reverb(y, wet=0.20, rt60=0.38)
    return normalize_peak(fade_edges(soft_saturate(y, 1.15), 2.0, 38.0), target_dbfs=-2.0)


def gen_spider_hop() -> np.ndarray:
    """Cute skittering 6-leg tap-tap + springy little toy bug leap."""
    rng = np.random.default_rng(4012)
    dur = 0.25
    n = n_samples(dur)
    buf = np.zeros(n, dtype=np.float64)

    # 3 rapid tiny chitinous leg skitter taps before launch
    for idx, at_s in enumerate((0.0, 0.024, 0.048)):
        tap = synth_woodblock(1550.0 + idx * 240.0, 0.04, velocity=0.58, rng=rng)
        mix_add(buf, tap, n_samples(at_s), gain=0.55)

    # Cute snappy upward spring-hop pop
    hn = n_samples(0.17)
    th = time_axis(hn)
    hop = np.sin(phase_integrate(exp_sweep(310.0, 890.0, hn))) * np.exp(-16.0 * th) * (1.0 - np.exp(-th / 0.004))
    hop += 0.25 * np.sin(phase_integrate(exp_sweep(620.0, 1520.0, hn))) * np.exp(-24.0 * th)
    mix_add(buf, hop, n_samples(0.055), gain=0.82)

    buf = apply_reverb(buf, wet=0.12, rt60=0.22)
    return normalize_peak(fade_edges(buf, 1.0, 22.0), target_dbfs=-2.5)


def gen_bird_chirp() -> np.ndarray:
    """Cheerful sunny alpine songbird double-trill chirp."""
    rng = np.random.default_rng(4013)
    dur = 0.36
    n = n_samples(dur)
    buf = np.zeros(n, dtype=np.float64)

    def syllable(f_start: float, f_peak: float, f_end: float, d_s: float, trill_hz: float) -> np.ndarray:
        sn = n_samples(d_s)
        st = time_axis(sn)
        u = st / d_s
        arch = np.sin(math.pi * u)
        base = f_start + (f_peak - f_start) * arch + (f_end - f_start) * u * 0.45
        inst_f = base * (1.0 + 0.045 * np.sin(TWO_PI * trill_hz * st))
        ph = phase_integrate(inst_f)
        sig = (0.86 * np.sin(ph) + 0.14 * np.sin(2.0 * ph)) * (arch ** 0.85)
        return fade_edges(sig, 4.0, 14.0)

    s1 = syllable(2350.0, 3420.0, 2750.0, 0.115, 38.0)
    s2 = syllable(2620.0, 3920.0, 3180.0, 0.155, 44.0)
    mix_add(buf, s1, n_samples(0.01), gain=0.82)
    mix_add(buf, s2, n_samples(0.155), gain=0.95)

    buf = apply_reverb(buf, wet=0.22, rt60=0.40)
    return normalize_peak(fade_edges(buf, 2.0, 24.0), target_dbfs=-3.0)


# ---------------------------------------------------------------------------
# 5. Mega-Upgrade Combat, Checkpoint & Glass UI Generators (5 files)
# ---------------------------------------------------------------------------

def gen_stomp_bounce() -> np.ndarray:
    """Juicy Mario-style enemy stomp squash-pop + springy kick rebound."""
    rng = np.random.default_rng(5001)
    dur = 0.28
    n = n_samples(dur)
    t = time_axis(n)
    # Crisp rubbery squash impact + upward comic pop-bounce
    squash = np.sin(phase_integrate(exp_sweep(340.0, 95.0, n))) * np.exp(-34.0 * t) * 0.78
    pop = np.sin(phase_integrate(exp_sweep(260.0, 740.0, n))) * np.exp(-13.0 * t) * (1.0 - np.exp(-t / 0.006)) * 0.82
    chime = synth_celesta_note(987.77, 0.20, velocity=0.55)
    snap = fft_filter(rng.standard_normal(n), "bandpass", 1900.0, q=1.5) * np.exp(-65.0 * t) * 0.34
    y = squash + pop + snap
    mix_add(y, chime, n_samples(0.025), gain=0.40)
    y = apply_reverb(y, wet=0.14, rt60=0.25)
    return normalize_peak(fade_edges(soft_saturate(y, 1.12), 1.0, 22.0), target_dbfs=-1.5)


def gen_checkpoint_flag() -> np.ndarray:
    """Crisp flag-hoist rope zip + radiant 4-note celebratory checkpoint chime."""
    rng = np.random.default_rng(5002)
    dur = 0.78
    n = n_samples(dur)
    buf = np.zeros(n, dtype=np.float64)
    # Upward cloth/rope zip whoosh
    zn = n_samples(0.18)
    zt = time_axis(zn)
    zip_noise = fft_filter(rng.standard_normal(zn), "bandpass", 2200.0, q=1.6)
    zip_noise *= np.sin(math.pi * zt / 0.18) ** 1.1 * 0.32
    mix_add(buf, zip_noise, 0, gain=0.80)
    # Rising cheerful G-major checkpoint fanfare (G5 -> B5 -> D6 -> G6)
    for i, midi in enumerate([79, 83, 86, 91]):
        hz = midi_to_hz(midi)
        st = n_samples(0.05 + i * 0.072)
        d = 0.38 if i == 3 else 0.20
        mix_add(buf, synth_celesta_note(hz, d, velocity=0.92), st, gain=0.58)
        mix_add(buf, synth_marimba_note(hz * 0.5, d * 0.85, velocity=0.68, rng=rng), st, gain=0.38)
    buf = apply_reverb(buf, wet=0.22, rt60=0.44)
    return normalize_peak(fade_edges(buf, 1.5, 32.0), target_dbfs=-1.5)


def gen_ground_pound() -> np.ndarray:
    """Punchy clay-slam ground-pound thud + seismic low boom + stone scatter."""
    rng = np.random.default_rng(5003)
    dur = 0.44
    n = n_samples(dur)
    t = time_axis(n)
    # Heavy resonant low slam
    boom = np.sin(phase_integrate(exp_sweep(190.0, 44.0, n))) * np.exp(-12.5 * t) * 0.95
    punch = np.sin(phase_integrate(exp_sweep(420.0, 95.0, n))) * np.exp(-32.0 * t) * 0.65
    # Clay debris crunch & pebble scatter
    crunch = fft_filter(rng.standard_normal(n), "bandpass", 920.0, q=0.9) * np.exp(-20.0 * t) * 0.58
    y = boom + punch + crunch
    for idx in range(5):
        at = 0.035 + idx * 0.042
        mix_add(y, synth_woodblock(480.0 + idx * 140.0, 0.07, 0.55 - idx * 0.08, rng=rng), n_samples(at), gain=0.32)
    y = apply_reverb(y, wet=0.16, rt60=0.32)
    return normalize_peak(fade_edges(soft_saturate(y, 1.22), 1.0, 30.0), target_dbfs=-1.2)


def gen_ui_click() -> np.ndarray:
    """Tactile glossy wooden-bubble UI tap for glass drawer buttons & tabs."""
    rng = np.random.default_rng(5004)
    dur = 0.075
    n = n_samples(dur)
    t = time_axis(n)
    pop = np.sin(phase_integrate(exp_sweep(720.0, 1280.0, n))) * np.exp(-55.0 * t) * (1.0 - np.exp(-t / 0.002))
    wood = synth_woodblock(1360.0, 0.06, 0.52, rng=rng)
    y = pop * 0.78
    mix_add(y, wood, 0, gain=0.45)
    return normalize_peak(fade_edges(y, 0.8, 12.0), target_dbfs=-3.5)


def gen_pause_open() -> np.ndarray:
    """Warm playful two-tone wooden chime (D5 -> A5) for Pause / Settings drawer."""
    rng = np.random.default_rng(5005)
    dur = 0.28
    n = n_samples(dur)
    buf = np.zeros(n, dtype=np.float64)
    mix_add(buf, synth_marimba_note(midi_to_hz(74), 0.16, 0.88, rng=rng), 0, gain=0.68)
    mix_add(buf, synth_celesta_note(midi_to_hz(74), 0.14, 0.50), 0, gain=0.35)
    mix_add(buf, synth_marimba_note(midi_to_hz(81), 0.20, 0.92, rng=rng), n_samples(0.068), gain=0.72)
    mix_add(buf, synth_celesta_note(midi_to_hz(81), 0.20, 0.56), n_samples(0.068), gain=0.40)
    buf = apply_reverb(buf, wet=0.16, rt60=0.28)
    return normalize_peak(fade_edges(buf, 1.0, 22.0), target_dbfs=-2.5)


# ---------------------------------------------------------------------------
# Optional Live Gemini Audio & ElevenLabs Hooks (--use-gemini / --use-elevenlabs)
# ---------------------------------------------------------------------------

# Pure short utterances ONLY (never include stage-direction prose like "Say cheerfully...",
# which TTS engines can literally speak aloud into the clip!).
GEMINI_VOICE_PROMPTS: dict[str, str] = {
    "mango_voice_hop": "Hup!",
    "mango_voice_yay": "Ya-hee!",
    "mango_voice_ouch": "Woop!",
}

GEMINI_TTS_MODELS: tuple[str, ...] = (
    "gemini-3.8-flash-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-3.8-flash-lite-tts",
    "gemini-2.5-flash-preview-tts",
)

LYRIA_BGM_MODELS: tuple[str, ...] = (
    "lyria-3-clip-preview",
    "lyria-3.5",
    "lyria-3-pro-preview",
)

LYRIA_BGM_PROMPT = (
    "Upbeat sunny Nintendo alpine meadow platformer instrumental background music, "
    "cheerful rosewood marimba melody, bright playful pizzicato strings, sweet wooden "
    "flute counter-melody, warm bouncing upright acoustic bass, light wooden percussion, "
    "120 BPM, bright G major, whimsical Pixar miniature clay diorama atmosphere, "
    "purely instrumental with no vocals or lyrics, steady rhythmic groove throughout."
)

ELEVENLABS_SFX_PROMPTS: dict[str, tuple[str, float]] = {
    "water_splash": ("Crisp bright cartoon alpine brook water splash with bubbly droplets, clean studio foley", 0.7),
    "bridge_creak": ("Short rustic wooden rope suspension bridge plank creak, clean miniature foley", 0.6),
    "bird_chirp": ("Cheerful sunny alpine songbird double trill chirp, crystal clear nature foley", 0.6),
}


def _decode_pcm24_or_audio_bytes(raw_bytes: bytes, mime_type: str, ffmpeg_bin: str) -> np.ndarray | None:
    """Decode raw 24kHz L16 PCM or WAV/MP3 audio bytes into normalized 44.1kHz mono float64."""
    if not raw_bytes or len(raw_bytes) < 256:
        return None
    mt = (mime_type or "").lower()
    if "l16" in mt or "pcm" in mt:
        in_sr = 24000
        for tok in mt.split(";"):
            tok = tok.strip()
            if tok.startswith("rate="):
                try:
                    in_sr = int(tok.split("=", 1)[1])
                except ValueError:
                    pass
        pcm = np.frombuffer(raw_bytes[: len(raw_bytes) - (len(raw_bytes) % 2)], dtype="<i2").astype(np.float64) / 32768.0
    else:
        proc = subprocess.run(
            [ffmpeg_bin, "-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", str(SR), "-f", "s16le", "pipe:1"],
            input=raw_bytes,
            capture_output=True,
        )
        if proc.returncode != 0 or len(proc.stdout) < 256:
            return None
        pcm = np.frombuffer(proc.stdout, dtype="<i2").astype(np.float64) / 32768.0
        in_sr = SR

    # Trim leading/trailing silence cleanly
    nz = np.where(np.abs(pcm) > 0.018)[0]
    if nz.size > 128:
        pad_pre = int(in_sr * 0.012)
        pad_post = int(in_sr * 0.035)
        pcm = pcm[max(0, int(nz[0]) - pad_pre) : min(pcm.size, int(nz[-1]) + pad_post)]

    # Reject overlong TTS utterances (>0.65s after silence trim) so accidental spoken sentences
    # automatically fall back to crisp studio-DSP mascot chirps!
    if pcm.size > int(in_sr * 0.65):
        return None

    if in_sr != SR:
        out_n = max(1, int(round(pcm.size * (SR / float(in_sr)))))
        pcm = np.interp(np.linspace(0.0, 1.0, out_n), np.linspace(0.0, 1.0, pcm.size), pcm)

    # Subtle cute toy-character pitch lift (+14%) and miniature studio room warmth
    lifted_n = max(1, int(round(pcm.size / 1.14)))
    pcm = np.interp(np.linspace(0.0, 1.0, lifted_n), np.linspace(0.0, 1.0, pcm.size), pcm)
    pcm = apply_reverb(pcm, wet=0.14, rt60=0.25)
    return normalize_peak(fade_edges(pcm, 3.0, 26.0), target_dbfs=-2.0)


def try_gemini_voice_pcm(stem: str, ffmpeg_bin: str) -> tuple[np.ndarray, str] | None:
    """Synthesize a Mango voice clip via Gemini Audio TTS REST API (header auth only)."""
    api_key = (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
    if not api_key or stem not in GEMINI_VOICE_PROMPTS:
        return None

    payload = {
        "contents": [{"parts": [{"text": GEMINI_VOICE_PROMPTS[stem]}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {
                    "prebuiltVoiceConfig": {"voiceName": "Puck"}
                }
            },
        },
    }
    encoded = json.dumps(payload).encode("utf-8")

    for model in GEMINI_TTS_MODELS:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        req = urllib.request.Request(
            url,
            data=encoded,
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=22) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            for cand in body.get("candidates", []) or []:
                for part in (cand.get("content") or {}).get("parts", []) or []:
                    inline = part.get("inlineData") or part.get("inline_data")
                    if inline and inline.get("data"):
                        raw = base64.b64decode(inline["data"])
                        mime = inline.get("mimeType") or inline.get("mime_type") or "audio/wav"
                        out = _decode_pcm24_or_audio_bytes(raw, mime, ffmpeg_bin)
                        if out is not None:
                            return out, model
        except Exception as exc:
            print(f"  [gemini-tts-retry] {stem} via {model}: {type(exc).__name__}")
    return None


def try_lyria_bgm_stems(ffmpeg_bin: str) -> tuple[dict[str, np.ndarray], str] | None:
    """Generate a sunny Nintendo alpine meadow instrumental via Lyria 3 and split into 3 phase-locked 16.00s stems."""
    api_key = (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
    if not api_key:
        return None

    payload = {
        "contents": [{"parts": [{"text": LYRIA_BGM_PROMPT}]}],
        "generationConfig": {"responseModalities": ["AUDIO", "TEXT"]},
    }
    encoded = json.dumps(payload).encode("utf-8")

    for model in LYRIA_BGM_MODELS:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        req = urllib.request.Request(
            url,
            data=encoded,
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            raw_audio = None
            for cand in body.get("candidates", []) or []:
                for part in (cand.get("content") or {}).get("parts", []) or []:
                    inline = part.get("inlineData") or part.get("inline_data")
                    if inline and inline.get("data"):
                        raw_audio = base64.b64decode(inline["data"])
                        break
                if raw_audio:
                    break
            if not raw_audio or len(raw_audio) < 4096:
                continue

            # Decode Lyria stereo audio to 44.1 kHz float64 stereo
            proc = subprocess.run(
                [ffmpeg_bin, "-v", "error", "-i", "pipe:0", "-ac", "2", "-ar", str(SR), "-f", "s16le", "pipe:1"],
                input=raw_audio,
                capture_output=True,
            )
            if proc.returncode != 0 or len(proc.stdout) < SR * 4 * 8:
                continue
            stereo = np.frombuffer(proc.stdout, dtype="<i2").astype(np.float64).reshape(-1, 2) / 32768.0

            # Trim 2.0s intro if clip is long enough, then build mathematically seamless 16.00s loop
            target_len = n_samples(16.0)
            xfade_len = n_samples(1.6)
            needed = target_len + xfade_len
            start_off = n_samples(2.0) if stereo.shape[0] >= needed + n_samples(2.0) else 0
            if stereo.shape[0] < needed:
                # Pad by repeating cleanly if clip were shorter than 17.6s
                reps = int(math.ceil(needed / float(stereo.shape[0]))) + 1
                stereo = np.tile(stereo, (reps, 1))
            window = stereo[start_off : start_off + needed]
            seamless = loop_crossfade(window, xfade_sec=1.6)
            assert seamless.shape[0] == target_len

            # Complementary zero-phase FFT 3-band crossover split (M_low + M_mid + M_high == 1.0)
            # Keeps all 3 stems 100% phase-locked, tempo-locked, key-locked & click-free!
            freqs = np.fft.rfftfreq(target_len, d=1.0 / SR)
            c1, c2 = 340.0, 2600.0
            s1 = 0.5 * (1.0 + np.tanh((np.log2(np.maximum(freqs, 1.0) / c1)) * 3.0))
            s2 = 0.5 * (1.0 + np.tanh((np.log2(np.maximum(freqs, 1.0) / c2)) * 3.0))
            m_low = 1.0 - s1
            m_mid = s1 * (1.0 - s2)
            m_high = s2

            # Give rhythm_bass warm foundation + light presence, melody_flute rich core, sparkle_perc crisp highs
            def split_band(mask: np.ndarray) -> np.ndarray:
                L = np.fft.irfft(np.fft.rfft(seamless[:, 0]) * mask, n=target_len)
                R = np.fft.irfft(np.fft.rfft(seamless[:, 1]) * mask, n=target_len)
                return np.column_stack([L, R])

            stems = {
                "bgm_rhythm_bass": normalize_peak(split_band(m_low + 0.22 * m_mid), target_dbfs=-3.2),
                "bgm_melody_flute": normalize_peak(split_band(0.78 * m_mid + 0.18 * m_high), target_dbfs=-3.0),
                "bgm_sparkle_perc": normalize_peak(split_band(0.82 * m_high + 0.12 * m_mid), target_dbfs=-4.0),
            }
            return stems, model
        except Exception as exc:
            print(f"  [lyria-retry] {model}: {type(exc).__name__}")
    return None


def try_elevenlabs_sfx_pcm(stem: str, ffmpeg_bin: str) -> np.ndarray | None:
    """Optionally synthesize foley SFX via ElevenLabs Sound Generation API when ELEVENLABS_API_KEY is set."""
    api_key = os.environ.get("ELEVENLABS_API_KEY")
    if not api_key or stem not in ELEVENLABS_SFX_PROMPTS:
        return None
    prompt, dur_sec = ELEVENLABS_SFX_PROMPTS[stem]
    req = urllib.request.Request(
        "https://api.elevenlabs.io/v1/sound-generation",
        data=json.dumps({"text": prompt, "duration_seconds": dur_sec, "prompt_influence": 0.45}).encode("utf-8"),
        headers={"Content-Type": "application/json", "xi-api-key": api_key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = resp.read()
        proc = subprocess.run(
            [ffmpeg_bin, "-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", str(SR), "-f", "s16le", "pipe:1"],
            input=raw,
            capture_output=True,
        )
        if proc.returncode == 0 and len(proc.stdout) >= 256:
            pcm = np.frombuffer(proc.stdout, dtype="<i2").astype(np.float64) / 32768.0
            return normalize_peak(fade_edges(pcm, 3.0, 24.0), target_dbfs=-2.0)
    except Exception as exc:
        print(f"  [elevenlabs-fallback] {stem}: {type(exc).__name__}: {exc}")
    return None


# ---------------------------------------------------------------------------
# Manifest, Encoding (Opus .ogg + .mp3 fallback) & Verification
# ---------------------------------------------------------------------------

SOUND_MANIFEST: list[tuple[str, Callable[[], np.ndarray], bool]] = [
    # (stem, generator_fn, is_seamless_loop)
    ("bgm_rhythm_bass", gen_bgm_rhythm_bass, True),
    ("bgm_melody_flute", gen_bgm_melody_flute, True),
    ("bgm_sparkle_perc", gen_bgm_sparkle_perc, True),
    ("amb_meadow_breeze", gen_amb_meadow_breeze, True),
    ("mango_step_grass", gen_mango_step_grass, False),
    ("mango_step_wood", gen_mango_step_wood, False),
    ("mango_jump", gen_mango_jump, False),
    ("mango_land_grass", gen_mango_land_grass, False),
    ("mango_land_wood", gen_mango_land_wood, False),
    ("mango_skid", gen_mango_skid, False),
    ("mango_climb", gen_mango_climb, False),
    ("mango_hurt", gen_mango_hurt, False),
    ("mango_voice_hop", gen_mango_voice_hop, False),
    ("mango_voice_yay", gen_mango_voice_yay, False),
    ("mango_voice_ouch", gen_mango_voice_ouch, False),
    ("coin_pickup", gen_coin_pickup, False),
    ("star_pickup", gen_star_pickup, False),
    ("last_star_win", gen_last_star_win, False),
    ("extra_life", gen_extra_life, False),
    ("game_over", gen_game_over, False),
    ("bouncepad_small", gen_bouncepad_small, False),
    ("bouncepad_medium", gen_bouncepad_medium, False),
    ("bouncepad_high", gen_bouncepad_high, False),
    ("bridge_creak", gen_bridge_creak, False),
    ("bridge_crumble", gen_bridge_crumble, False),
    ("float_crumble", gen_float_crumble, False),
    ("water_splash", gen_water_splash, False),
    ("fish_breach", gen_fish_breach, False),
    ("saw_whir", gen_saw_whir, True),
    ("axe_whoosh", gen_axe_whoosh, False),
    ("flame_erupt", gen_flame_erupt, False),
    ("spider_hop", gen_spider_hop, False),
    ("bird_chirp", gen_bird_chirp, False),
    ("stomp_bounce", gen_stomp_bounce, False),
    ("checkpoint_flag", gen_checkpoint_flag, False),
    ("ground_pound", gen_ground_pound, False),
    ("ui_click", gen_ui_click, False),
    ("pause_open", gen_pause_open, False),
]


def wav_bytes_16bit(name: str, data: np.ndarray) -> bytes:
    if not np.all(np.isfinite(data)):
        raise ValueError(f"Non-finite samples detected in {name}")
    clipped = np.clip(data, -0.9999, 0.9999)
    pcm = np.round(clipped * 32767.0).astype("<i2")
    channels = 1 if data.ndim == 1 else data.shape[1]
    bio = io.BytesIO()
    with wave.open(bio, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())
    return bio.getvalue()


def verify_pcm(name: str, wav_bytes: bytes, is_loop: bool) -> dict[str, float | int | str]:
    with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
        ch = wf.getnchannels()
        sr = wf.getframerate()
        frames = wf.getnframes()
        raw = wf.readframes(frames)
    arr = np.frombuffer(raw, dtype="<i2").astype(np.float64) / 32768.0
    if ch > 1:
        arr = arr.reshape(-1, ch)
    peak = float(np.max(np.abs(arr)))
    true_peak = estimate_true_peak(arr)
    rms = float(np.sqrt(np.mean(arr * arr)))
    peak_db = 20.0 * math.log10(max(peak, 1e-9))
    true_peak_db = 20.0 * math.log10(max(true_peak, 1e-9))
    rms_db = 20.0 * math.log10(max(rms, 1e-9))
    lufs = measure_integrated_lufs(arr)
    dur = frames / float(sr)

    if peak >= 0.9995 or true_peak_db > -0.5:
        raise ValueError(f"{name}: clipping detected (peak={peak:.5f}, tp={true_peak_db:.2f} dBTP)")
    if rms < 0.005:
        raise ValueError(f"{name}: too quiet / silent (rms={rms:.5f})")

    boundary_step = arr[0] - arr[-1]
    local_slope = 0.5 * ((arr[1] - arr[0]) + (arr[-1] - arr[-2]))
    click_metric = float(np.max(np.abs(boundary_step - local_slope)))
    if is_loop and click_metric > 0.03:
        raise ValueError(f"{name}: loop seam click detected (click={click_metric:.4f})")
    if not is_loop and (float(np.max(np.abs(arr[0]))) > 0.01 or float(np.max(np.abs(arr[-1]))) > 0.01):
        raise ValueError(f"{name}: non-zero one-shot edge detected")

    return {
        "name": name,
        "ch": ch,
        "dur": dur,
        "rms_db": rms_db,
        "lufs": lufs,
        "peak_db": peak_db,
        "true_peak_db": true_peak_db,
        "seam": click_metric,
        "wav_bytes": len(wav_bytes),
    }


def load_existing_bgm_stem(ffmpeg_bin: str, stem_path: Path, target_sec: float = 16.0) -> np.ndarray | None:
    """Decode an existing Lyria 3 stereo BGM stem cleanly to exact 16.000s float64 stereo for LUFS remastering."""
    if not stem_path.exists():
        return None
    proc = subprocess.run(
        [ffmpeg_bin, "-v", "error", "-i", str(stem_path), "-ac", "2", "-ar", str(SR), "-f", "f32le", "pipe:1"],
        capture_output=True,
    )
    if proc.returncode != 0 or len(proc.stdout) < SR * 8:
        return None
    stereo = np.frombuffer(proc.stdout, dtype="<f4").astype(np.float64).reshape(-1, 2)
    n_target = n_samples(target_sec)
    if stereo.shape[0] > n_target:
        # Fold tiny trailing Opus padding back over the loop head so the seam stays click-free
        extra = min(stereo.shape[0] - n_target, n_samples(0.05))
        out = stereo[:n_target].copy()
        if extra > 4:
            w = 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, extra)))
            out[:extra, :] = out[:extra, :] * w[:, None] + stereo[n_target : n_target + extra, :] * (1.0 - w)[:, None]
        return out
    if stereo.shape[0] < n_target:
        pad = np.zeros((n_target - stereo.shape[0], 2), dtype=np.float64)
        return np.vstack([stereo, pad])
    return stereo


def master_cue(stem: str, samples: np.ndarray) -> np.ndarray:
    """Apply consistent EBU R128 LUFS + -1.5 dBTP mastering across BGM (-18), Ambience (-24), and SFX (-14)."""
    if stem.startswith("bgm_"):
        return normalize_loudness(samples, target_lufs=LUFS_TARGET_BGM, max_true_peak_db=TRUE_PEAK_CEILING_DB, max_rms_db=None)
    if stem.startswith("amb_"):
        return normalize_loudness(samples, target_lufs=LUFS_TARGET_AMB, max_true_peak_db=TRUE_PEAK_CEILING_DB, max_rms_db=None)
    return normalize_loudness(samples, target_lufs=LUFS_TARGET_SFX, max_true_peak_db=TRUE_PEAK_CEILING_DB, max_rms_db=-13.5)


def transcode_ffmpeg(ffmpeg_bin: str, wav_bytes: bytes, out_path: Path, codec_args: list[str]) -> int:
    cmd = [ffmpeg_bin, "-v", "error", "-y", "-f", "wav", "-i", "pipe:0", *codec_args, str(out_path)]
    proc = subprocess.run(cmd, input=wav_bytes, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed for {out_path.name}: {proc.stderr.decode('utf-8', 'ignore')}")
    return out_path.stat().st_size


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate compact storybook diorama audio assets.")
    parser.add_argument("--use-gemini", action="store_true", help="Use Lyria 3 BGM when GEMINI_API_KEY is set (studio DSP for mascot voice chirps).")
    parser.add_argument("--use-gemini-tts", action="store_true", help="Opt-in Gemini Audio TTS for Mango voices (strictly guarded <=0.65s, utterance-only prompts).")
    parser.add_argument("--use-elevenlabs", action="store_true", help="Use ElevenLabs Sound Generation API for select foley when ELEVENLABS_API_KEY is set.")
    parser.add_argument("--preserve-bgm", action="store_true", help="Preserve & LUFS-remaster existing stereo bgm_*.ogg stems (e.g. Lyria 3) instead of overwriting with DSP.")
    parser.add_argument("--only", type=str, default="", help="Comma-separated list of stem names to regenerate selectively.")
    parser.add_argument("--keep-wav", action="store_true", help="Also write uncompressed .wav files alongside .ogg/.mp3.")
    args = parser.parse_args(argv)

    only_stems = {s.strip() for s in args.only.split(",") if s.strip()}
    manifest = [entry for entry in SOUND_MANIFEST if not only_stems or entry[0] in only_stems]
    if not manifest:
        print(f"[audio] ERROR: --only matched 0 stems: {args.only}", file=sys.stderr)
        return 1

    ffmpeg_bin = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    if not Path(ffmpeg_bin).exists():
        print("[audio] ERROR: ffmpeg not found (install via `brew install ffmpeg`).", file=sys.stderr)
        return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Clean stale legacy .wav files (and old single-track bgm_alpine_meadow.*) unless --keep-wav or selective --only
    if not args.keep_wav and not only_stems:
        for stale in OUT_DIR.glob("*.wav"):
            stale.unlink()
    if not only_stems:
        for stale_bgm in OUT_DIR.glob("bgm_alpine_meadow.*"):
            stale_bgm.unlink()

    lyria_stems: dict[str, np.ndarray] | None = None
    lyria_model = ""
    if args.use_gemini and (not only_stems or any(s.startswith("bgm_") for s in only_stems)):
        has_key = bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"))
        print(f"[audio] --use-gemini enabled (API key present: {has_key}; falling back to studio DSP when unavailable)")
        if has_key:
            print("[audio] Calling Lyria 3 for lush sunny Alpine Meadow instrumental BGM stems...")
            lyria_res = try_lyria_bgm_stems(ffmpeg_bin)
            if lyria_res is not None:
                lyria_stems, lyria_model = lyria_res
                print(f"[audio] Lyria 3 BGM succeeded via model: {lyria_model}")
    if args.use_elevenlabs:
        has_el = bool(os.environ.get("ELEVENLABS_API_KEY"))
        print(f"[audio] --use-elevenlabs enabled (API key present: {has_el}; falling back to studio DSP when unavailable)")

    total_wav = 0
    total_ogg = 0
    total_mp3 = 0
    gemini_used: dict[str, str] = {}
    print(f"[audio] Generating {len(manifest)} studio diorama cues (.ogg Opus + .mp3 fallback) -> {OUT_DIR}")

    for stem, gen_fn, is_loop in manifest:
        source_tag = "DSP"
        samples = None
        if lyria_stems is not None and stem in lyria_stems:
            samples = lyria_stems[stem]
            source_tag = "LYR"
            gemini_used[stem] = lyria_model
        elif args.preserve_bgm and stem.startswith("bgm_"):
            preserved = load_existing_bgm_stem(ffmpeg_bin, OUT_DIR / f"{stem}.ogg", target_sec=16.0)
            if preserved is not None:
                samples = preserved
                source_tag = "LYR"
        elif args.use_gemini_tts and stem in GEMINI_VOICE_PROMPTS:
            res = try_gemini_voice_pcm(stem, ffmpeg_bin)
            if res is not None:
                samples, tts_model = res
                source_tag = "TTS"
                gemini_used[stem] = tts_model
        elif args.use_elevenlabs and stem in ELEVENLABS_SFX_PROMPTS:
            samples = try_elevenlabs_sfx_pcm(stem, ffmpeg_bin)
            if samples is not None:
                source_tag = "ELV"
        if samples is None:
            samples = gen_fn()

        samples = master_cue(stem, samples)
        wav_bytes = wav_bytes_16bit(stem, samples)
        stats = verify_pcm(stem, wav_bytes, is_loop=is_loop)
        total_wav += int(stats["wav_bytes"])

        is_bgm = stem.startswith("bgm_")
        is_amb = stem.startswith("amb_")
        opus_br = "64k" if is_bgm else ("48k" if is_amb else "40k")
        mp3_br = "112k" if is_bgm else ("96k" if is_amb else "80k")

        ogg_path = OUT_DIR / f"{stem}.ogg"
        mp3_path = OUT_DIR / f"{stem}.mp3"
        ogg_sz = transcode_ffmpeg(ffmpeg_bin, wav_bytes, ogg_path, ["-c:a", "libopus", "-b:a", opus_br, "-vbr", "on"])
        if ogg_sz <= 520:
            ogg_sz = transcode_ffmpeg(ffmpeg_bin, wav_bytes, ogg_path, ["-c:a", "libopus", "-b:a", "64k", "-vbr", "on"])
        mp3_sz = transcode_ffmpeg(ffmpeg_bin, wav_bytes, mp3_path, ["-c:a", "libmp3lame", "-b:a", mp3_br])
        if args.keep_wav:
            (OUT_DIR / f"{stem}.wav").write_bytes(wav_bytes)

        total_ogg += ogg_sz
        total_mp3 += mp3_sz
        tag = "LOOP" if is_loop else "SFX "
        ch_lbl = "ST" if stats["ch"] == 2 else "MO"
        print(
            f"  [ok] {tag} {ch_lbl} {source_tag} {stem:22s} "
            f"dur={stats['dur']:5.2f}s rms={stats['rms_db']:6.1f}dB lufs={stats['lufs']:6.1f} "
            f"tp={stats['true_peak_db']:5.1f}dBTP seam={stats['seam']:.4f} "
            f"ogg={ogg_sz/1024:5.1f}KB mp3={mp3_sz/1024:5.1f}KB"
        )

    print(
        f"[audio] All {len(SOUND_MANIFEST)} cues generated & verified! "
        f"Opus .ogg={total_ogg/1024:.1f} KB ({100*(1-total_ogg/total_wav):.1f}% vs {total_wav/1024:.0f} KB WAV), "
        f"MP3={total_mp3/1024:.1f} KB, combined={((total_ogg+total_mp3)/1024):.1f} KB"
    )
    if gemini_used:
        print("[audio] Live Gemini/Lyria generated cues:")
        for k, m in gemini_used.items():
            print(f"  - {k}: {m}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
