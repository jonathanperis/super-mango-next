#!/usr/bin/env python3
"""
Super Mango Whimsy — Real Nano Banana PBR & Alpha Sprite WebP Baker
===================================================================
Reproducible Pillow + NumPy pipeline baking the 5 verified Nano Banana source
plates into seamless 512x512 WebP PBR textures & chroma-keyed RGBA sprite atlas
under `public/textures/`, plus temporary heightmap PNGs in `/tmp/nb_heights/`
for Blender 5.3 heightmap-displaced 3D terrain GLBs.

Outputs (`public/textures/`):
  - terracotta_clay_{albedo,normal,rough}.webp
  - grass_turf_{albedo,normal,rough}.webp
  - river_boulders_{albedo,normal,rough}.webp
  - waterfall_cascade.webp
  - meadow_flora_atlas.webp  (RGBA, #FF00FF chroma-key + HSV magenta despill + edge bleed)

Temporary Blender heightmaps (NOT in public/):
  - /tmp/nb_heights/terracotta_clay_height.png
  - /tmp/nb_heights/grass_turf_height.png
  - /tmp/nb_heights/river_boulders_height.png
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Dict, Tuple

import numpy as np
from PIL import Image, ImageFilter

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
OUT_TEX_DIR = REPO_ROOT / "public" / "textures"
TMP_HEIGHT_DIR = Path("/tmp/nb_heights")

DEFAULT_SRC_DIR = Path(
    "/Users/jonathanperis/.t3/userdata/providers/antigravity/"
    "ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/"
    "antigravity-acp/brain/25abdeaa-f28e-49ed-be3f-d28d959101f0"
)

SOURCE_FILES: Dict[str, str] = {
    "river_boulders": "nb_river_boulders_1797254628435.jpg",
    "clay_bricks": "nb_clay_bricks_1797254683331.jpg",
    "velvet_turf": "nb_velvet_turf_stylized_1797254668381.jpg",
    "waterfall_cascade": "nb_waterfall_cascade_v3_1797254692659.jpg",
    "flora_foam_atlas": "nb_flora_foam_atlas_1797254714851.jpg",
}

TARGET_SIZE = 512


# ---------------------------------------------------------------------------
# Math & Image Signal Helpers (Pure NumPy + Pillow)
# ---------------------------------------------------------------------------

def smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(edge1 - edge0, 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def load_rgb_f32(path: Path, resize_to: int | None = TARGET_SIZE) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    if resize_to is not None and im.size != (resize_to, resize_to):
        im = im.resize((resize_to, resize_to), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255.0


def periodic_gaussian_blur(field: np.ndarray, sigma: float) -> np.ndarray:
    """Separable periodic (wrap-around) 2D Gaussian blur for 100% seamless height/normal derivation."""
    if sigma <= 0.05:
        return field.copy()
    radius = max(1, int(round(3.0 * sigma)))
    x = np.arange(-radius, radius + 1, dtype=np.float32)
    k = np.exp(-0.5 * (x / sigma) ** 2)
    k /= np.sum(k)

    # Horizontal pass (wrap along axis 1)
    tmp = np.zeros_like(field, dtype=np.float32)
    for idx, w in enumerate(k):
        shift = idx - radius
        tmp += w * np.roll(field, shift, axis=1)

    # Vertical pass (wrap along axis 0)
    out = np.zeros_like(field, dtype=np.float32)
    for idx, w in enumerate(k):
        shift = idx - radius
        out += w * np.roll(tmp, shift, axis=0)
    return out


def measure_seams(arr: np.ndarray) -> Tuple[float, float]:
    dx = float(np.mean(np.abs(arr[:, 0] - arr[:, -1])))
    dy = float(np.mean(np.abs(arr[0, :] - arr[-1, :])))
    return dx, dy


def enforce_seamless(
    arr: np.ndarray,
    band: int = 16,
    threshold: float = 0.02,
    axes: Tuple[str, ...] = ("x", "y"),
) -> Tuple[np.ndarray, Tuple[float, float], Tuple[float, float], str]:
    """
    Enforce mathematical edge-seamlessness with a 16px symmetric cosine cross-fade
    ONLY on axes whose mean edge delta exceeds `threshold` (0.02).
    Preserves interior structure with zero spatial shift and exact edge match (delta == 0).
    """
    out = arr.copy()
    before = measure_seams(out)
    applied = []

    i = np.arange(band, dtype=np.float32)
    # alpha goes smoothly from 0.5 at edge (i=0) to 0.0 at interior (i=band)
    alpha = 0.25 * (1.0 + np.cos(np.pi * (i / float(band))))

    if "x" in axes and before[0] > threshold:
        a = alpha[None, :, None] if out.ndim == 3 else alpha[None, :]
        left = out[:, :band].copy()
        right_rev = out[:, -band:][:, ::-1].copy()
        out[:, :band] = (1.0 - a) * left + a * right_rev
        out[:, -band:] = ((1.0 - a) * right_rev + a * left)[:, ::-1]
        applied.append("X")

    if "y" in axes and before[1] > threshold:
        a = alpha[:, None, None] if out.ndim == 3 else alpha[:, None]
        top = out[:band, :].copy()
        bot_rev = out[-band:, :][::-1, :].copy()
        out[:band, :] = (1.0 - a) * top + a * bot_rev
        out[-band:, :] = ((1.0 - a) * bot_rev + a * top)[::-1, :]
        applied.append("Y")

    after = measure_seams(out)
    tag = "+".join(applied) if applied else "none"
    return np.clip(out, 0.0, 1.0), before, after, tag


def scharr_gradients_periodic(h: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Periodic wrap-around 3x3 Scharr derivatives (dh/dx_img, dh/dy_img)."""
    # Row/col shifts using np.roll for exact periodic continuity at tile borders
    hm1_m1 = np.roll(np.roll(h, 1, axis=0), 1, axis=1)
    hm1_0 = np.roll(h, 1, axis=0)
    hm1_p1 = np.roll(np.roll(h, 1, axis=0), -1, axis=1)

    h0_m1 = np.roll(h, 1, axis=1)
    h0_p1 = np.roll(h, -1, axis=1)

    hp1_m1 = np.roll(np.roll(h, -1, axis=0), 1, axis=1)
    hp1_0 = np.roll(h, -1, axis=0)
    hp1_p1 = np.roll(np.roll(h, -1, axis=0), -1, axis=1)

    # Scharr kernel: [[-3, 0, +3], [-10, 0, +10], [-3, 0, +3]] / 32
    gx = (3.0 * (hm1_p1 - hm1_m1) + 10.0 * (h0_p1 - h0_m1) + 3.0 * (hp1_p1 - hp1_m1)) / 32.0
    gy = (3.0 * (hp1_m1 - hm1_m1) + 10.0 * (hp1_0 - hm1_0) + 3.0 * (hp1_p1 - hm1_p1)) / 32.0
    return gx, gy


def height_to_multiscale_normal(
    h: np.ndarray,
    scales: Tuple[Tuple[float, float], ...],
    strength: float,
) -> np.ndarray:
    """
    Build an OpenGL tangent-space normal map (+X right, +Y up, +Z out) from multi-scale
    periodic Scharr gradients of `h` in [0, 1].
    Note: Three.js TextureLoader flips Y (row 0 = top = +V), so:
      nx = -strength * dh/dx_img
      ny = +strength * dh/dy_img
      nz = 1.0
    """
    gx_total = np.zeros_like(h, dtype=np.float32)
    gy_total = np.zeros_like(h, dtype=np.float32)
    for sigma, weight in scales:
        hs = periodic_gaussian_blur(h, sigma)
        gx, gy = scharr_gradients_periodic(hs)
        gx_total += weight * gx
        gy_total += weight * gy

    nx = -strength * gx_total
    ny = +strength * gy_total
    nz = np.ones_like(h, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-12)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len

    rgb = np.stack([0.5 * nx + 0.5, 0.5 * ny + 0.5, 0.5 * nz + 0.5], axis=-1)
    return np.clip(rgb, 0.0, 1.0)


def save_webp(arr: np.ndarray, out_path: Path, quality: int = 84, method: int = 6) -> int:
    u8 = np.clip(np.rint(arr * 255.0), 0, 255).astype(np.uint8)
    mode = "RGBA" if (u8.ndim == 3 and u8.shape[2] == 4) else ("RGB" if u8.ndim == 3 else "L")
    im = Image.fromarray(u8, mode=mode)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    im.save(out_path, format="WEBP", quality=quality, method=method, alpha_quality=92)
    return out_path.stat().st_size


def save_height_png(h: np.ndarray, out_path: Path) -> int:
    u8 = np.clip(np.rint(h * 255.0), 0, 255).astype(np.uint8)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(u8, mode="L").save(out_path, format="PNG")
    return out_path.stat().st_size


def rgb_to_hsv_np(rgb: np.ndarray) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized RGB [0..1] -> HSV (H in [0..360), S in [0..1], V in [0..1])."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    cmax = np.maximum(np.maximum(r, g), b)
    cmin = np.minimum(np.minimum(r, g), b)
    delta = cmax - cmin

    h = np.zeros_like(cmax)
    mask = delta > 1e-6
    rm = mask & (cmax == r)
    gm = mask & (cmax == g) & (~rm)
    bm = mask & (~rm) & (~gm)
    h[rm] = (60.0 * (((g[rm] - b[rm]) / delta[rm]) % 6.0))
    h[gm] = (60.0 * (((b[gm] - r[gm]) / delta[gm]) + 2.0))
    h[bm] = (60.0 * (((r[bm] - g[bm]) / delta[bm]) + 4.0))

    s = np.where(cmax > 1e-6, delta / np.maximum(cmax, 1e-6), 0.0)
    v = cmax
    return h, s, v


# ---------------------------------------------------------------------------
# 1. Terracotta Clay Bricks PBR
# ---------------------------------------------------------------------------

def bake_terracotta_clay(src_path: Path) -> Dict[str, int]:
    rgb = load_rgb_f32(src_path, TARGET_SIZE)
    rgb, before, after, tag = enforce_seamless(rgb, band=16, threshold=0.02)
    print(f"  [terracotta_clay] seamless({tag}): ({before[0]:.4f},{before[1]:.4f}) -> ({after[0]:.4f},{after[1]:.4f})")

    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    warmth = np.clip(r - b, 0.0, 1.0)

    # Combine luminance and terracotta warmth so dark cocoa mortar stays deeply recessed
    # while both honey-ochre and burnt-sienna brick faces sit uniformly proud & pillowed.
    brick_signal = 0.65 * smoothstep(0.24, 0.44, lum) + 0.35 * smoothstep(0.22, 0.48, warmth)
    brick_mask = smoothstep(0.22, 0.78, brick_signal)

    # Preserve subtle hand-molded polymer clay dimples on the brick faces
    lum_broad = periodic_gaussian_blur(lum, sigma=7.0)
    micro_clay = np.clip((lum - lum_broad) * 2.2, -0.14, 0.14)
    # Soft pillow bevel roll across bricks
    brick_pillow = periodic_gaussian_blur(brick_mask, sigma=3.2)

    height = np.clip(0.08 + 0.76 * (0.58 * brick_mask + 0.42 * brick_pillow) + 0.16 * micro_clay * brick_mask, 0.0, 1.0)
    # Clean heightmap for Blender displacement (mildly smoothed to avoid micro-jitter on mesh verts)
    height_disp = np.clip(periodic_gaussian_blur(height, sigma=1.6), 0.0, 1.0)
    save_height_png(height_disp, TMP_HEIGHT_DIR / "terracotta_clay_height.png")

    normal = height_to_multiscale_normal(
        height,
        scales=((0.7, 0.40), (2.2, 0.45), (5.0, 0.35)),
        strength=8.5,
    )

    # Satin clay brick faces (~0.48) vs deep matte cocoa mortar (~0.92)
    mortar_t = 1.0 - smoothstep(0.22, 0.68, brick_mask)
    rough = 0.48 + 0.44 * mortar_t - 0.10 * micro_clay * brick_mask
    rough = np.clip(rough, 0.42, 0.95)
    rough_rgb = np.stack([rough, rough, rough], axis=-1)

    return {
        "terracotta_clay_albedo.webp": save_webp(rgb, OUT_TEX_DIR / "terracotta_clay_albedo.webp", quality=82),
        "terracotta_clay_normal.webp": save_webp(normal, OUT_TEX_DIR / "terracotta_clay_normal.webp", quality=82),
        "terracotta_clay_rough.webp": save_webp(rough_rgb, OUT_TEX_DIR / "terracotta_clay_rough.webp", quality=76),
    }


# ---------------------------------------------------------------------------
# 2. Velvet Grass Turf PBR
# ---------------------------------------------------------------------------

def bake_grass_turf(src_path: Path) -> Dict[str, int]:
    rgb = load_rgb_f32(src_path, TARGET_SIZE)
    rgb, before, after, tag = enforce_seamless(rgb, band=16, threshold=0.02)
    print(f"  [grass_turf]      seamless({tag}): ({before[0]:.4f},{before[1]:.4f}) -> ({after[0]:.4f},{after[1]:.4f})")

    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    # Green-weighted luminance captures sunlit plush velvet blade tips cleanly
    blade_l = 0.22 * r + 0.68 * g + 0.10 * b
    lo, hi = float(np.percentile(blade_l, 2)), float(np.percentile(blade_l, 98))
    height = np.clip((blade_l - lo) / max(hi - lo, 1e-5), 0.0, 1.0)
    save_height_png(periodic_gaussian_blur(height, sigma=1.2), TMP_HEIGHT_DIR / "grass_turf_height.png")

    normal = height_to_multiscale_normal(
        height,
        scales=((0.6, 0.55), (1.6, 0.35), (3.5, 0.22)),
        strength=5.2,
    )

    # Soft tactile velvet roughness: sunlit blade crowns ~0.60, shaded tuft pockets ~0.88
    rough = 0.88 - 0.28 * smoothstep(0.18, 0.88, height)
    rough = np.clip(rough, 0.56, 0.92)
    rough_rgb = np.stack([rough, rough, rough], axis=-1)

    return {
        "grass_turf_albedo.webp": save_webp(rgb, OUT_TEX_DIR / "grass_turf_albedo.webp", quality=72),
        "grass_turf_normal.webp": save_webp(normal, OUT_TEX_DIR / "grass_turf_normal.webp", quality=66),
        "grass_turf_rough.webp": save_webp(rough_rgb, OUT_TEX_DIR / "grass_turf_rough.webp", quality=64),
    }


# ---------------------------------------------------------------------------
# 3. River Boulders PBR
# ---------------------------------------------------------------------------

def bake_river_boulders(src_path: Path) -> Dict[str, int]:
    rgb = load_rgb_f32(src_path, TARGET_SIZE)
    rgb, before, after, tag = enforce_seamless(rgb, band=16, threshold=0.02)
    print(f"  [river_boulders]  seamless({tag}): ({before[0]:.4f},{before[1]:.4f}) -> ({after[0]:.4f},{after[1]:.4f})")

    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    # Detect deep earthy crevices (dark) & soft moss pockets (greenish)
    lo, hi = float(np.percentile(lum, 3)), float(np.percentile(lum, 96))
    lum_n = np.clip((lum - lo) / max(hi - lo, 1e-5), 0.0, 1.0)

    # Build rounded 3D boulder dome height:
    # Deep crevices drop cleanly to 0, while boulder interiors form plump convex domes
    crevice_mask = smoothstep(0.06, 0.28, lum_n)
    dome_broad = periodic_gaussian_blur(crevice_mask, sigma=6.5)
    dome_med = periodic_gaussian_blur(lum_n, sigma=2.4)
    # Combine broad dome + medium rock facets + fine stone grain
    height = np.clip(
        0.52 * (crevice_mask * (0.45 + 0.55 * dome_broad))
        + 0.34 * dome_med
        + 0.14 * lum_n,
        0.0,
        1.0,
    )
    # Re-normalize height cleanly to [0, 1]
    h_lo, h_hi = float(np.percentile(height, 2)), float(np.percentile(height, 99))
    height = np.clip((height - h_lo) / max(h_hi - h_lo, 1e-5), 0.0, 1.0)

    # Smooth height PNG for Blender 3D boulder cliff displacement
    height_disp = np.clip(periodic_gaussian_blur(height, sigma=2.2), 0.0, 1.0)
    save_height_png(height_disp, TMP_HEIGHT_DIR / "river_boulders_height.png")

    normal = height_to_multiscale_normal(
        height,
        scales=((0.8, 0.42), (2.5, 0.50), (6.0, 0.45)),
        strength=11.0,
    )

    # Wet glistening boulder tops (~0.42) vs dark earthy crevices & mossy pockets (~0.92)
    moss_mask = smoothstep(0.015, 0.075, g - np.maximum(r * 0.96, b * 1.05))
    wet_top = smoothstep(0.32, 0.85, height) * (1.0 - 0.85 * moss_mask)
    rough = 0.92 - 0.50 * wet_top
    rough = np.clip(rough, 0.38, 0.95)
    rough_rgb = np.stack([rough, rough, rough], axis=-1)

    return {
        "river_boulders_albedo.webp": save_webp(rgb, OUT_TEX_DIR / "river_boulders_albedo.webp", quality=80),
        "river_boulders_normal.webp": save_webp(normal, OUT_TEX_DIR / "river_boulders_normal.webp", quality=78),
        "river_boulders_rough.webp": save_webp(rough_rgb, OUT_TEX_DIR / "river_boulders_rough.webp", quality=74),
    }


# ---------------------------------------------------------------------------
# 4. Waterfall Cascade (Vertically Seamless)
# ---------------------------------------------------------------------------

def bake_waterfall_cascade(src_path: Path) -> Dict[str, int]:
    rgb = load_rgb_f32(src_path, TARGET_SIZE)
    # Enforce seamless on Y (and X if > 0.02) so scrolling waterfall sheets have zero seam line
    rgb, before, after, tag = enforce_seamless(rgb, band=16, threshold=0.02, axes=("x", "y"))
    print(f"  [waterfall]       seamless({tag}): ({before[0]:.4f},{before[1]:.4f}) -> ({after[0]:.4f},{after[1]:.4f})")

    return {
        "waterfall_cascade.webp": save_webp(rgb, OUT_TEX_DIR / "waterfall_cascade.webp", quality=80),
    }


# ---------------------------------------------------------------------------
# 5. Meadow Flora & Foam Atlas (Aggressive #FF00FF Chroma-Key + HSV Despill + Edge Bleed)
# ---------------------------------------------------------------------------

def dilate_rgb_from_mask(rgb: np.ndarray, solid_mask: np.ndarray, iterations: int = 8) -> np.ndarray:
    """
    Propagate clean foreground RGB colors outward from `solid_mask` into semi-transparent
    fringe and transparent exterior pixels (8-connected neighborhood average).
    Guarantees zero magenta fringe on anti-aliased silhouettes and GPU mipmap/bilinear taps!
    """
    out = rgb.copy()
    valid = solid_mask.copy()
    shifts = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]
    weights = [1.0, 1.0, 1.0, 1.0, 0.707, 0.707, 0.707, 0.707]

    for _ in range(iterations):
        need = ~valid
        if not np.any(need):
            break
        acc_rgb = np.zeros_like(out)
        acc_w = np.zeros(valid.shape, dtype=np.float32)
        for (dy, dx), w in zip(shifts, weights):
            sv = np.roll(np.roll(valid, dy, axis=0), dx, axis=1)
            # Prevent wrap-around bleeding across opposite borders
            if dy == 1:
                sv[0, :] = False
            elif dy == -1:
                sv[-1, :] = False
            if dx == 1:
                sv[:, 0] = False
            elif dx == -1:
                sv[:, -1] = False
            sr = np.roll(np.roll(out, dy, axis=0), dx, axis=1)
            wf = sv.astype(np.float32) * w
            acc_rgb += sr * wf[..., None]
            acc_w += wf

        fill = need & (acc_w > 1e-5)
        if not np.any(fill):
            break
        out[fill] = acc_rgb[fill] / acc_w[fill, None]
        valid[fill] = True
    return out


def hsv_magenta_despill(rgb: np.ndarray) -> np.ndarray:
    """
    Neutralize any remaining magenta/pink chroma spill in HSV + RGB space.
    Safe for clovers (green), daisies (white/yellow), buttercups (yellow/green), and foam (white/cyan).
    """
    out = rgb.copy()
    r, g, b = out[..., 0], out[..., 1], out[..., 2]
    h, s, _v = rgb_to_hsv_np(out)

    # Magenta/purple/pink hue band: 260°..345° (wraps nowhere inside this range)
    in_mag_hue = (h >= 260.0) & (h <= 345.0) & (s > 0.04)
    # Compute magenta excess = min(R, B) - G
    mag_ex = np.maximum(0.0, np.minimum(r, b) - g)

    # Pull R and B down toward G wherever magenta excess > 0
    kill_mask = (mag_ex > 0.002) | in_mag_hue
    if np.any(kill_mask):
        # For pure white/cyan sprites (like daisies & foam) that got slight pink tint,
        # pushing R and B toward max(G, neutral) removes pink without darkening white petals!
        target_g = np.where(in_mag_hue, np.maximum(g, 0.5 * (g + np.minimum(r, b)) * 0.85), g)
        # Stronger suppression: clamp min(R, B) <= G strictly!
        r_new = np.where(r > g, np.where(b > g, np.minimum(r, target_g), r), r)
        b_new = np.where(b > g, np.where(r > g, np.minimum(b, target_g), b), b)
        # Apply specifically on magenta-excess pixels
        blend = smoothstep(0.0, 0.03, mag_ex)
        blend = np.where(in_mag_hue, np.maximum(blend, smoothstep(0.04, 0.16, s)), blend)
        out[..., 0] = r * (1.0 - blend) + r_new * blend
        out[..., 2] = b * (1.0 - blend) + b_new * blend
        # Strict final guarantee: if both R > G and B > G in magenta hue, cap the lower of (R,B) to G
        both_hi = (out[..., 0] > out[..., 1]) & (out[..., 2] > out[..., 1])
        if np.any(both_hi):
            g_ref = out[..., 1]
            # Clamp whichever brings it out of magenta sector
            out[..., 0] = np.where(both_hi, np.minimum(out[..., 0], g_ref), out[..., 0])
            out[..., 2] = np.where(both_hi, np.minimum(out[..., 2], g_ref), out[..., 2])
    return np.clip(out, 0.0, 1.0)


def bake_flora_foam_atlas(src_path: Path) -> Dict[str, int]:
    # Step 1: Work at full 1024x1024 resolution BEFORE downsampling so LANCZOS never rings #FF00FF!
    rgb_hi = load_rgb_f32(src_path, resize_to=None)
    r, g, b = rgb_hi[..., 0], rgb_hi[..., 1], rgb_hi[..., 2]
    h, s, _v = rgb_to_hsv_np(rgb_hi)

    # Distance to magenta key + magenta excess
    mag_ex = np.minimum(r, b) - g
    in_mag = (h >= 270.0) & (h <= 340.0) & (s > 0.18)

    # Aggressive chroma-key matte: pure foreground has mag_ex <= 0.01 everywhere
    alpha_hi = 1.0 - smoothstep(0.04, 0.28, mag_ex)
    # Also suppress any residual magenta-hue JPEG DCT halo pixels
    alpha_hi = np.where(in_mag & (mag_ex > 0.02), np.minimum(alpha_hi, 1.0 - smoothstep(0.02, 0.16, mag_ex)), alpha_hi)

    # Slightly erode the outer 1px of alpha at 1024x1024 to strip JPEG 8x8 block ringing cleanly
    alpha_u8 = np.clip(np.rint(alpha_hi * 255.0), 0, 255).astype(np.uint8)
    alpha_eroded = np.asarray(Image.fromarray(alpha_u8, mode="L").filter(ImageFilter.MinFilter(3)), dtype=np.float32) / 255.0
    # Blend slightly eroded matte with original so edges stay silky smooth while fringe is gone
    alpha_hi = np.minimum(alpha_hi, 0.72 * alpha_eroded + 0.28 * alpha_hi)
    alpha_hi = np.where(alpha_hi < 0.04, 0.0, alpha_hi)

    # Step 2: Core clean foreground pixels (zero magenta contamination!)
    core_mask = (alpha_hi >= 0.96) & (mag_ex < 0.015) & (~in_mag)
    # First despill full image, then replace all fringe & background pixels via inward RGB edge bleed
    # dilated outward from the 100% pure core pixels!
    rgb_clean_hi = hsv_magenta_despill(rgb_hi)
    rgb_bled_hi = dilate_rgb_from_mask(rgb_clean_hi, core_mask, iterations=12)

    # Step 3: Clean LANCZOS downsample to 512x512 on the decontaminated RGB and Alpha separately
    rgb_512 = np.asarray(
        Image.fromarray(np.clip(np.rint(rgb_bled_hi * 255.0), 0, 255).astype(np.uint8), mode="RGB").resize(
            (TARGET_SIZE, TARGET_SIZE), Image.Resampling.LANCZOS
        ),
        dtype=np.float32,
    ) / 255.0

    alpha_512 = np.asarray(
        Image.fromarray(np.clip(np.rint(alpha_hi * 255.0), 0, 255).astype(np.uint8), mode="L").resize(
            (TARGET_SIZE, TARGET_SIZE), Image.Resampling.LANCZOS
        ),
        dtype=np.float32,
    ) / 255.0
    alpha_512 = np.where(alpha_512 < 0.03, 0.0, alpha_512)

    # Step 4: Final 512x512 HSV magenta despill + 2px RGB edge bleed for razor-clean GPU sampling
    rgb_512 = hsv_magenta_despill(rgb_512)
    core_512 = alpha_512 >= 0.92
    rgb_512 = dilate_rgb_from_mask(rgb_512, core_512, iterations=4)
    # Keep far-exterior alpha=0 RGB clean (zeroed beyond 3px bleed for lean WebP compression!)
    near_edge = alpha_512 > 0.0
    for _ in range(3):
        near_edge = (
            near_edge
            | np.roll(near_edge, 1, axis=0)
            | np.roll(near_edge, -1, axis=0)
            | np.roll(near_edge, 1, axis=1)
            | np.roll(near_edge, -1, axis=1)
        )
    rgb_512 = np.where(near_edge[..., None], rgb_512, 0.0)

    # Audit: count any visible pixel (alpha > 0.05) with magenta excess > 0.03
    vis = alpha_512 > 0.05
    vis_mag_ex = np.minimum(rgb_512[..., 0], rgb_512[..., 2]) - rgb_512[..., 1]
    fringe_px = int(np.sum(vis & (vis_mag_ex > 0.03)))
    max_mag = float(np.max(vis_mag_ex[vis])) if np.any(vis) else 0.0
    print(f"  [flora_atlas]     visible_px={int(np.sum(vis))}, magenta_fringe_px(>0.03)={fringe_px}, max_mag_ex={max_mag:.4f}")

    rgba = np.concatenate([rgb_512, alpha_512[..., None]], axis=-1)
    return {
        "meadow_flora_atlas.webp": save_webp(rgba, OUT_TEX_DIR / "meadow_flora_atlas.webp", quality=84),
    }


def make_matte_proof_image(atlas_path: Path, proof_path: Path) -> None:
    """Render side-by-side green & blue checkerboard matte proof + 2x zoomed sprite crops."""
    rgba = np.asarray(Image.open(atlas_path).convert("RGBA"), dtype=np.float32) / 255.0
    h, w, _ = rgba.shape
    a = rgba[..., 3:4]
    rgb = rgba[..., :3]

    yy, xx = np.mgrid[0:h, 0:w]
    chk = ((xx // 16) + (yy // 16)) % 2

    # Green checkerboard (left) & Blue checkerboard (right)
    bg_green = np.where(chk[..., None] == 0, np.array([0.18, 0.56, 0.22]), np.array([0.32, 0.72, 0.34]))
    bg_blue = np.where(chk[..., None] == 0, np.array([0.12, 0.34, 0.68]), np.array([0.24, 0.52, 0.86]))

    comp_g = rgb * a + bg_green * (1.0 - a)
    comp_b = rgb * a + bg_blue * (1.0 - a)

    # Also build a bottom row with tight edge-zoom crops (clovers + daisies on blue, buttercups + foam on green)
    # Each quadrant is 256x256 -> crop central 192x192 of each and scale up to 256x256
    quads = [
        (comp_b[24:232, 24:232],),    # clovers on blue
        (comp_g[24:232, 272:480],),   # daisies on green
        (comp_b[280:488, 24:232],),   # buttercups on blue
        (comp_g[280:488, 272:480],),  # foam on green
    ]
    zoom_tiles = []
    for (q,) in quads:
        qi = Image.fromarray(np.clip(np.rint(q * 255.0), 0, 255).astype(np.uint8), mode="RGB")
        zoom_tiles.append(np.asarray(qi.resize((256, 256), Image.Resampling.NEAREST), dtype=np.uint8))

    top_row = np.concatenate([
        np.clip(np.rint(comp_g * 255.0), 0, 255).astype(np.uint8),
        np.clip(np.rint(comp_b * 255.0), 0, 255).astype(np.uint8),
    ], axis=1)
    bot_row = np.concatenate(zoom_tiles, axis=1)
    canvas = np.concatenate([top_row, bot_row], axis=0)
    proof_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(canvas, mode="RGB").save(proof_path, format="PNG")


def main() -> None:
    parser = argparse.ArgumentParser(description="Bake real Nano Banana PBR & alpha sprite WebPs.")
    parser.add_argument("--src-dir", type=Path, default=DEFAULT_SRC_DIR, help="Directory holding the 5 Nano Banana source JPGs.")
    parser.add_argument("--proof", type=Path, default=Path("/tmp/nb_heights/meadow_flora_atlas_matte_proof.png"), help="Output PNG path for alpha matte proof.")
    args = parser.parse_args()

    OUT_TEX_DIR.mkdir(parents=True, exist_ok=True)
    TMP_HEIGHT_DIR.mkdir(parents=True, exist_ok=True)

    print(f"[bake_nb_pbr] Source dir : {args.src_dir}")
    print(f"[bake_nb_pbr] Output dir : {OUT_TEX_DIR}")
    print(f"[bake_nb_pbr] Heights dir: {TMP_HEIGHT_DIR}")

    sizes: Dict[str, int] = {}
    sizes.update(bake_terracotta_clay(args.src_dir / SOURCE_FILES["clay_bricks"]))
    sizes.update(bake_grass_turf(args.src_dir / SOURCE_FILES["velvet_turf"]))
    sizes.update(bake_river_boulders(args.src_dir / SOURCE_FILES["river_boulders"]))
    sizes.update(bake_waterfall_cascade(args.src_dir / SOURCE_FILES["waterfall_cascade"]))
    sizes.update(bake_flora_foam_atlas(args.src_dir / SOURCE_FILES["flora_foam_atlas"]))

    make_matte_proof_image(OUT_TEX_DIR / "meadow_flora_atlas.webp", args.proof)

    baked_total = sum(sizes.values())
    all_total = sum(f.stat().st_size for f in OUT_TEX_DIR.glob("*.webp"))

    print("\n[bake_nb_pbr] Baked 11 Nano Banana WebP assets:")
    for fname, nbytes in sizes.items():
        print(f"  - {fname:32s}: {nbytes / 1024.0:6.1f} KB ({nbytes:,} B)")
    print(f"[bake_nb_pbr] Baked 11 WebPs total : {baked_total / 1024.0:.1f} KB")
    print(f"[bake_nb_pbr] ALL public/textures/*: {all_total / 1024.0:.1f} KB (budget <= 750.0 KB)")
    print(f"[bake_nb_pbr] Matte proof saved    : {args.proof}")
    assert all_total <= 750 * 1024, f"public/textures/* exceeded 750 KB budget ({all_total/1024:.1f} KB)!"


if __name__ == "__main__":
    main()
