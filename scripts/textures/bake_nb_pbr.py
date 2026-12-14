#!/usr/bin/env python3
"""
Super Mango Whimsy — Real Nano Banana 3 PBR & Alpha Sprite WebP Baker
=====================================================================
Reproducible Pillow + NumPy pipeline baking verified Nano Banana 3 source plates
(including TRUE pixel-aligned NB3 Depth & OpenGL Normal passes!) into seamless
512x512 WebP PBR textures & chroma-keyed RGBA sprite atlas under `public/textures/`,
plus temporary heightmap PNGs in `/tmp/nb_heights/` for Blender 5.3 heightmap-
displaced 3D terrain GLBs.

Outputs (`public/textures/`):
  - terracotta_clay_{albedo,normal,rough}.webp   (Stage 4 5x6 mini bricks: true NB3 depth + OpenGL normal)
  - river_boulders_{albedo,normal,rough}.webp    (Stage 4 4x4 chunky warm boulders: true NB3 depth + OpenGL normal)
  - felt_wool_{albedo,normal}.webp               (Stage 4 NEW 256x256 hand-felted wool micro-surface)
  - chiseled_mountain_normal.webp                (Stage 4 NEW 256x256 seamless chiseled clay rock facets)
  - hero_props_atlas{,_normal}.webp              (Stage 4 NEW 512x512 2x2 shared hero props atlas + per-quadrant normal)
  - mossy_stone_{albedo,normal,rough}.webp       (preserved Stage 3 quality)
  - carved_wood_{albedo,normal,rough}.webp       (preserved Stage 3 quality)
  - grass_turf_{albedo,normal,rough}.webp        (preserved Stage 2 quality)
  - waterfall_cascade.webp                       (preserved Stage 2 quality)
  - meadow_flora_atlas.webp                      (preserved Stage 2 quality)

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
    # Stage 4 North-Star NB3 plates (bricks, chunky warm boulders, felt wool, chiseled mountain, hero props atlas)
    "clay_bricks": "nb_mini_bricks_albedo_1797260427378.jpg",
    "clay_bricks_depth": "nb_mini_bricks_depth_1797260476330.jpg",
    "clay_bricks_normal": "nb_mini_bricks_normal_1797260510936.jpg",
    "river_boulders": "nb_chunky_boulders_albedo_1797260426520.jpg",
    "river_boulders_depth": "nb_chunky_boulders_depth_1797260495989.jpg",
    "river_boulders_normal": "nb_chunky_boulders_normal_1797260542560.jpg",
    "felt_wool_albedo": "nb_felt_wool_albedo_1797260387814.jpg",
    "felt_wool_depth": "nb_felt_wool_depth_1797260418183.jpg",
    "chiseled_mountain_depth": "nb_chiseled_mountain_depth_1797260674468.jpg",
    "hero_props_atlas": "nb_hero_props_atlas_1797260413229.jpg",
    # Preserved Stage 2/3 NB3 plates
    "mossy_stone": "nb_mossy_stone_albedo_1797257715783.jpg",
    "mossy_stone_depth": "nb_mossy_stone_depth_v2_1797257804171.jpg",
    "carved_wood": "nb_carved_wood_albedo_1797257715772.jpg",
    "carved_wood_depth": "nb_carved_wood_depth_1797257778554.jpg",
    "velvet_turf": "nb_velvet_turf_stylized_1797254668381.jpg",
    "waterfall_cascade": "nb_waterfall_cascade_v3_1797254692659.jpg",
    "flora_foam_atlas": "nb_flora_foam_atlas_1797254714851.jpg",
}

TARGET_SIZE = 512
MICRO_SIZE = 256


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


def load_gray_f32(path: Path, resize_to: int | None = TARGET_SIZE) -> np.ndarray:
    im = Image.open(path).convert("L")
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


def enforce_seamless_normal(
    nrm_rgb: np.ndarray,
    band: int = 16,
    threshold: float = 0.015,
    depth_for_dc: np.ndarray | None = None,
) -> Tuple[np.ndarray, Tuple[float, float], Tuple[float, float], str]:
    """
    Clean a true NB3 OpenGL tangent-space normal map (+X right, +Y up, +Z out):
      1. Unpack [0,1] -> [-1,+1], optionally recenter mild DC bias on flat regions (> 0.04).
      2. Clamp nz >= 0.14 and normalize every vector to unit length.
      3. Apply gentle symmetric toroidal edge blending across any seam > threshold.
      4. Re-normalize EVERY pixel to exact unit length (|(nx,ny,nz)| == 1.0, nz > 0).
    """
    vec = nrm_rgb.astype(np.float32) * 2.0 - 1.0

    # Remove mild generation DC tint if flat-top median drifts > 0.04 from (0, 0, +1)
    if depth_for_dc is not None:
        flat_mask = depth_for_dc > float(np.percentile(depth_for_dc, 65))
        if np.any(flat_mask):
            med_x = float(np.median(vec[..., 0][flat_mask]))
            med_y = float(np.median(vec[..., 1][flat_mask]))
            if abs(med_x) > 0.04:
                vec[..., 0] -= med_x
            if abs(med_y) > 0.04:
                vec[..., 1] -= med_y

    vec[..., 2] = np.maximum(vec[..., 2], 0.30)
    inv_len = 1.0 / np.sqrt(np.sum(vec * vec, axis=-1, keepdims=True) + 1e-12)
    vec = vec * inv_len

    packed = np.clip(0.5 * vec + 0.5, 0.0, 1.0)
    before = measure_seams(packed)
    applied = []

    i = np.arange(band, dtype=np.float32)
    alpha = 0.25 * (1.0 + np.cos(np.pi * (i / float(band))))

    if before[0] > threshold:
        a = alpha[None, :, None]
        left = vec[:, :band].copy()
        right_rev = vec[:, -band:][:, ::-1].copy()
        vec[:, :band] = (1.0 - a) * left + a * right_rev
        vec[:, -band:] = ((1.0 - a) * right_rev + a * left)[:, ::-1]
        applied.append("X")

    if before[1] > threshold:
        a = alpha[:, None, None]
        top = vec[:band, :].copy()
        bot_rev = vec[-band:, :][::-1, :].copy()
        vec[:band, :] = (1.0 - a) * top + a * bot_rev
        vec[-band:, :] = ((1.0 - a) * bot_rev + a * top)[::-1, :]
        applied.append("Y")

    # Strict post-blend unit-vector re-normalization (|(nx,ny,nz)| == 1.0, nz > 0 even post-WebP)
    vec[..., 2] = np.maximum(vec[..., 2], 0.30)
    inv_len = 1.0 / np.sqrt(np.sum(vec * vec, axis=-1, keepdims=True) + 1e-12)
    vec = vec * inv_len

    out_rgb = np.clip(0.5 * vec + 0.5, 0.0, 1.0)
    after = measure_seams(out_rgb)
    tag = "+".join(applied) if applied else "none"
    return out_rgb, before, after, tag


def apply_subtle_crevice_ao(
    rgb: np.ndarray,
    depth: np.ndarray,
    lo: float,
    hi: float,
    max_ao: float = 0.10,
) -> np.ndarray:
    """
    Bake subtle crevice AO (strictly <= 12%) from a true NB3 depth map into albedo
    while protecting already-dark crevices from crushing to black.
    """
    clamped_ao = min(max_ao, 0.12)
    crevice = 1.0 - smoothstep(lo, hi, depth)
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    dark_guard = smoothstep(0.05, 0.22, lum)
    ao_factor = 1.0 - clamped_ao * crevice * dark_guard
    return np.clip(rgb * ao_factor[..., None], 0.0, 1.0)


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


def clamped_gaussian_blur(field: np.ndarray, sigma: float) -> np.ndarray:
    """Separable edge-clamped 2D Gaussian blur (zero wrap-around bleed across quadrant borders)."""
    if sigma <= 0.05:
        return field.copy()
    radius = max(1, int(round(3.0 * sigma)))
    x = np.arange(-radius, radius + 1, dtype=np.float32)
    k = np.exp(-0.5 * (x / sigma) ** 2)
    k /= np.sum(k)

    # Horizontal pass with edge replication
    padded = np.pad(field, ((0, 0), (radius, radius)), mode="edge")
    tmp = np.zeros_like(field, dtype=np.float32)
    w_len = field.shape[1]
    for idx, w in enumerate(k):
        tmp += w * padded[:, idx : idx + w_len]

    # Vertical pass with edge replication
    padded_v = np.pad(tmp, ((radius, radius), (0, 0)), mode="edge")
    out = np.zeros_like(field, dtype=np.float32)
    h_len = field.shape[0]
    for idx, w in enumerate(k):
        out += w * padded_v[idx : idx + h_len, :]
    return out


def scharr_gradients_clamped(h: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Non-periodic edge-clamped 3x3 Scharr derivatives (zero bleed across atlas quadrant borders)."""
    p = np.pad(h, ((1, 1), (1, 1)), mode="edge")
    hm1_m1 = p[:-2, :-2]
    hm1_0 = p[:-2, 1:-1]
    hm1_p1 = p[:-2, 2:]

    h0_m1 = p[1:-1, :-2]
    h0_p1 = p[1:-1, 2:]

    hp1_m1 = p[2:, :-2]
    hp1_0 = p[2:, 1:-1]
    hp1_p1 = p[2:, 2:]

    gx = (3.0 * (hm1_p1 - hm1_m1) + 10.0 * (h0_p1 - h0_m1) + 3.0 * (hp1_p1 - hp1_m1)) / 32.0
    gy = (3.0 * (hp1_m1 - hm1_m1) + 10.0 * (hp1_0 - hm1_0) + 3.0 * (hp1_p1 - hm1_p1)) / 32.0
    return gx, gy


def height_to_multiscale_normal_clamped(
    h: np.ndarray,
    scales: Tuple[Tuple[float, float], ...],
    strength: float,
) -> np.ndarray:
    """Build an OpenGL tangent-space normal map (+X right, +Y up, +Z out) strictly inside a non-tiling quadrant."""
    gx_total = np.zeros_like(h, dtype=np.float32)
    gy_total = np.zeros_like(h, dtype=np.float32)
    for sigma, weight in scales:
        hs = clamped_gaussian_blur(h, sigma)
        gx, gy = scharr_gradients_clamped(hs)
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
# 1. Terracotta Clay Bricks PBR (True NB3 Depth + True NB3 OpenGL Normal)
# ---------------------------------------------------------------------------

def bake_terracotta_clay(
    albedo_path: Path,
    depth_path: Path,
    normal_path: Path,
) -> Dict[str, int]:
    rgb = load_rgb_f32(albedo_path, TARGET_SIZE)
    depth = load_gray_f32(depth_path, TARGET_SIZE)
    nrm_raw = load_rgb_f32(normal_path, TARGET_SIZE)

    rgb, a_bef, a_aft, a_tag = enforce_seamless(rgb, band=12, threshold=0.005)
    depth, d_bef, d_aft, d_tag = enforce_seamless(depth, band=12, threshold=0.005)
    normal, n_bef, n_aft, n_tag = enforce_seamless_normal(
        nrm_raw, band=12, threshold=0.005, depth_for_dc=depth
    )
    print(f"  [terracotta_clay] albedo seamless({a_tag}): ({a_bef[0]:.4f},{a_bef[1]:.4f}) -> ({a_aft[0]:.4f},{a_aft[1]:.4f})")
    print(f"  [terracotta_clay] depth  seamless({d_tag}): ({d_bef[0]:.4f},{d_bef[1]:.4f}) -> ({d_aft[0]:.4f},{d_aft[1]:.4f})")
    print(f"  [terracotta_clay] normal seamless({n_tag}): ({n_bef[0]:.4f},{n_bef[1]:.4f}) -> ({n_aft[0]:.4f},{n_aft[1]:.4f})")

    # Export clean seamlessly-tiled true NB3 depth heightmap for Blender 3D brick displacement
    # Mild blur (sigma=1.0) keeps 5x6 miniature mortar channels crisp while preventing vertex micro-jitter
    height_disp = np.clip(periodic_gaussian_blur(depth, sigma=1.0), 0.0, 1.0)
    save_height_png(height_disp, TMP_HEIGHT_DIR / "terracotta_clay_height.png")

    # Subtle crevice AO (<= 8%) from true NB3 depth without crushing mortar or tiny moss specks
    rgb_out = apply_subtle_crevice_ao(rgb, depth, lo=0.06, hi=0.48, max_ao=0.08)

    # Physically grounded roughness from true NB3 depth + moss specks:
    # Raised smooth hand-molded clay brick domes (~0.48..0.54) vs deep cocoa mortar & moss (~0.90..0.94)
    depth_broad = periodic_gaussian_blur(depth, sigma=5.0)
    micro_clay = np.clip((depth - depth_broad) * 1.8, -0.06, 0.06)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    moss_mask = smoothstep(0.02, 0.08, g - np.maximum(r * 0.90, b * 1.05))
    brick_face = smoothstep(0.14, 0.72, depth) * (1.0 - 0.85 * moss_mask)
    rough = 0.92 - 0.42 * brick_face - 0.50 * micro_clay * brick_face
    rough = np.clip(rough, 0.44, 0.95)
    rough_rgb = np.stack([rough, rough, rough], axis=-1)

    return {
        "terracotta_clay_albedo.webp": save_webp(rgb_out, OUT_TEX_DIR / "terracotta_clay_albedo.webp", quality=80),
        "terracotta_clay_normal.webp": save_webp(normal, OUT_TEX_DIR / "terracotta_clay_normal.webp", quality=78),
        "terracotta_clay_rough.webp": save_webp(rough_rgb, OUT_TEX_DIR / "terracotta_clay_rough.webp", quality=74),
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
# 3. River Boulders PBR (True NB3 Depth + True NB3 OpenGL Normal)
# ---------------------------------------------------------------------------

def bake_river_boulders(
    albedo_path: Path,
    depth_path: Path,
    normal_path: Path,
) -> Dict[str, int]:
    rgb = load_rgb_f32(albedo_path, TARGET_SIZE)
    depth = load_gray_f32(depth_path, TARGET_SIZE)
    nrm_raw = load_rgb_f32(normal_path, TARGET_SIZE)

    rgb, a_bef, a_aft, a_tag = enforce_seamless(rgb, band=14, threshold=0.005)
    depth, d_bef, d_aft, d_tag = enforce_seamless(depth, band=14, threshold=0.005)
    normal, n_bef, n_aft, n_tag = enforce_seamless_normal(
        nrm_raw, band=14, threshold=0.005, depth_for_dc=depth
    )
    print(f"  [river_boulders]  albedo seamless({a_tag}): ({a_bef[0]:.4f},{a_bef[1]:.4f}) -> ({a_aft[0]:.4f},{a_aft[1]:.4f})")
    print(f"  [river_boulders]  depth  seamless({d_tag}): ({d_bef[0]:.4f},{d_bef[1]:.4f}) -> ({d_aft[0]:.4f},{d_aft[1]:.4f})")
    print(f"  [river_boulders]  normal seamless({n_tag}): ({n_bef[0]:.4f},{n_bef[1]:.4f}) -> ({n_aft[0]:.4f},{n_aft[1]:.4f})")

    # Smooth seamlessly-tiled true NB3 depth heightmap for Blender 3D boulder cliff displacement
    h_lo, h_hi = float(np.percentile(depth, 1)), float(np.percentile(depth, 99.5))
    depth_norm = np.clip((depth - h_lo) / max(h_hi - h_lo, 1e-5), 0.0, 1.0)
    height_disp = np.clip(periodic_gaussian_blur(depth_norm, sigma=1.4), 0.0, 1.0)
    save_height_png(height_disp, TMP_HEIGHT_DIR / "river_boulders_height.png")

    # Keep warm bright taupe-grey sunlit stone tones — ultra-light crevice AO (<= 5%) only in deep gaps!
    rgb_out = apply_subtle_crevice_ao(rgb, depth_norm, lo=0.03, hi=0.28, max_ao=0.05)

    # Physically grounded roughness from true NB3 depth + moss mask:
    # Raised smooth river-worn boulder domes (~0.44..0.54) vs deep mortar/moss crevices (~0.88..0.94)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    moss_mask = smoothstep(0.015, 0.075, g - np.maximum(r * 0.96, b * 1.05))
    dome_satin = smoothstep(0.24, 0.80, depth_norm) * (1.0 - 0.88 * moss_mask)
    rough = 0.92 - 0.46 * dome_satin
    rough = np.clip(rough, 0.42, 0.95)
    rough_rgb = np.stack([rough, rough, rough], axis=-1)

    return {
        "river_boulders_albedo.webp": save_webp(rgb_out, OUT_TEX_DIR / "river_boulders_albedo.webp", quality=74),
        "river_boulders_normal.webp": save_webp(normal, OUT_TEX_DIR / "river_boulders_normal.webp", quality=70),
        "river_boulders_rough.webp": save_webp(rough_rgb, OUT_TEX_DIR / "river_boulders_rough.webp", quality=70),
    }


# ---------------------------------------------------------------------------
# 3b. Mossy Stone Ashlar PBR (True NB3 Albedo + True NB3 Depth -> OpenGL Normal)
# ---------------------------------------------------------------------------

def bake_mossy_stone(albedo_path: Path, depth_path: Path) -> Dict[str, int]:
    rgb = load_rgb_f32(albedo_path, TARGET_SIZE)
    depth = load_gray_f32(depth_path, TARGET_SIZE)

    rgb, a_bef, a_aft, a_tag = enforce_seamless(rgb, band=12, threshold=0.005)
    depth, d_bef, d_aft, d_tag = enforce_seamless(depth, band=12, threshold=0.005)
    print(f"  [mossy_stone]     albedo seamless({a_tag}): ({a_bef[0]:.4f},{a_bef[1]:.4f}) -> ({a_aft[0]:.4f},{a_aft[1]:.4f})")
    print(f"  [mossy_stone]     depth  seamless({d_tag}): ({d_bef[0]:.4f},{d_bef[1]:.4f}) -> ({d_aft[0]:.4f},{d_aft[1]:.4f})")

    d_lo, d_hi = float(np.percentile(depth, 1)), float(np.percentile(depth, 99))
    depth_norm = np.clip((depth - d_lo) / max(d_hi - d_lo, 1e-5), 0.0, 1.0)

    # Subtle crevice AO (<= 8%) along mortar seams & hairline cracks
    rgb_out = apply_subtle_crevice_ao(rgb, depth_norm, lo=0.10, hi=0.62, max_ao=0.08)

    # True NB3 Depth -> OpenGL tangent-space normal (zero dark-patch normal inversion!)
    normal = height_to_multiscale_normal(
        depth_norm,
        scales=((0.6, 0.45), (1.8, 0.42), (4.2, 0.28)),
        strength=7.8,
    )

    # Physically grounded roughness: weathered limestone faces (~0.58..0.68), mortar & lush moss (~0.88..0.94)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    moss_mask = smoothstep(0.02, 0.10, g - np.maximum(r * 0.92, b * 1.08))
    stone_face = smoothstep(0.32, 0.84, depth_norm) * (1.0 - 0.90 * moss_mask)
    rough = 0.92 - 0.32 * stone_face
    rough = np.clip(rough, 0.56, 0.95)
    rough_rgb = np.stack([rough, rough, rough], axis=-1)

    return {
        "mossy_stone_albedo.webp": save_webp(rgb_out, OUT_TEX_DIR / "mossy_stone_albedo.webp", quality=74),
        "mossy_stone_normal.webp": save_webp(normal, OUT_TEX_DIR / "mossy_stone_normal.webp", quality=74),
        "mossy_stone_rough.webp": save_webp(rough_rgb, OUT_TEX_DIR / "mossy_stone_rough.webp", quality=72),
    }


# ---------------------------------------------------------------------------
# 3c. Carved Wood Planks PBR (True NB3 Albedo + True NB3 Depth -> OpenGL Normal)
# ---------------------------------------------------------------------------

def bake_carved_wood(albedo_path: Path, depth_path: Path) -> Dict[str, int]:
    # Roll vertically by +8px so the naturally periodic top/bottom plank groove sits intact inside
    # the tile while y=0/y=511 meet on flat plank wood (zero slope cusp in derived normals!).
    rgb = np.roll(load_rgb_f32(albedo_path, TARGET_SIZE), 8, axis=0)
    depth = np.roll(load_gray_f32(depth_path, TARGET_SIZE), 8, axis=0)

    rgb, a_bef, a_aft, a_tag = enforce_seamless(rgb, band=8, threshold=0.005)
    depth, d_bef, d_aft, d_tag = enforce_seamless(depth, band=8, threshold=0.005)
    print(f"  [carved_wood]     albedo seamless({a_tag}): ({a_bef[0]:.4f},{a_bef[1]:.4f}) -> ({a_aft[0]:.4f},{a_aft[1]:.4f})")
    print(f"  [carved_wood]     depth  seamless({d_tag}): ({d_bef[0]:.4f},{d_bef[1]:.4f}) -> ({d_aft[0]:.4f},{d_aft[1]:.4f})")

    d_lo, d_hi = float(np.percentile(depth, 1)), float(np.percentile(depth, 99))
    depth_norm = np.clip((depth - d_lo) / max(d_hi - d_lo, 1e-5), 0.0, 1.0)

    # Subtle crevice AO (<= 8%) in plank seams & carved grain grooves
    rgb_out = apply_subtle_crevice_ao(rgb, depth_norm, lo=0.12, hi=0.68, max_ao=0.08)

    # True NB3 Depth -> OpenGL tangent-space normal (crisp bevels + hand-carved flutes & knots!)
    normal = height_to_multiscale_normal(
        depth_norm,
        scales=((0.6, 0.48), (1.8, 0.40), (4.0, 0.25)),
        strength=7.2,
    )

    # Physically grounded roughness: smooth honey-cedar plank crowns (~0.48..0.56), carved flutes & seams (~0.84..0.92)
    plank_crown = smoothstep(0.35, 0.88, depth_norm)
    rough = 0.90 - 0.40 * plank_crown
    rough = np.clip(rough, 0.46, 0.94)
    rough_rgb = np.stack([rough, rough, rough], axis=-1)

    return {
        "carved_wood_albedo.webp": save_webp(rgb_out, OUT_TEX_DIR / "carved_wood_albedo.webp", quality=80),
        "carved_wood_normal.webp": save_webp(normal, OUT_TEX_DIR / "carved_wood_normal.webp", quality=76),
        "carved_wood_rough.webp": save_webp(rough_rgb, OUT_TEX_DIR / "carved_wood_rough.webp", quality=74),
    }


# ---------------------------------------------------------------------------
# 3d. Stage 4 NEW: Hand-Felted Wool Micro-Surface (256x256 Albedo + Normal)
# ---------------------------------------------------------------------------

def bake_felt_wool(albedo_path: Path, depth_path: Path) -> Dict[str, int]:
    """
    Bake 256x256 seamless hand-felted wool micro-surface for hills, clouds & foliage:
      - `felt_wool_albedo.webp`: Bright neutral ~0.95 mean brightness so multiplying onto
        colored diorama meshes adds cozy wool fiber variation WITHOUT darkening them.
      - `felt_wool_normal.webp`: Seamless periodic Scharr OpenGL normal from NB3 felt depth.
    """
    rgb = load_rgb_f32(albedo_path, MICRO_SIZE)
    depth = load_gray_f32(depth_path, MICRO_SIZE)

    rgb, a_bef, a_aft, a_tag = enforce_seamless(rgb, band=12, threshold=0.005)
    depth, d_bef, d_aft, d_tag = enforce_seamless(depth, band=12, threshold=0.005)
    print(f"  [felt_wool]       albedo seamless({a_tag}): ({a_bef[0]:.4f},{a_bef[1]:.4f}) -> ({a_aft[0]:.4f},{a_aft[1]:.4f})")
    print(f"  [felt_wool]       depth  seamless({d_tag}): ({d_bef[0]:.4f},{d_bef[1]:.4f}) -> ({d_aft[0]:.4f},{d_aft[1]:.4f})")

    # Normalize brightness cleanly around neutral ~0.95 (gentle fiber contrast, zero darkening!)
    lum = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    # Keep tiny cozy warmth while pulling channels toward neutral bright ~0.95 mean
    ch_mean = np.mean(rgb, axis=(0, 1), keepdims=True)
    lum_mean = float(np.mean(lum))
    rgb_neutral = rgb * (0.35 + 0.65 * (lum_mean / np.maximum(ch_mean, 1e-5)))
    rgb_out = np.clip(rgb_neutral * (0.95 / max(float(np.mean(rgb_neutral)), 1e-5)), 0.84, 1.0)
    rgb_out = np.clip(rgb_out + (0.95 - float(np.mean(rgb_out))), 0.84, 1.0)
    print(
        f"  [felt_wool]       albedo mean={float(np.mean(rgb_out)):.4f} "
        f"p05={float(np.percentile(rgb_out, 5)):.3f} p95={float(np.percentile(rgb_out, 95)):.3f}"
    )

    d_lo, d_hi = float(np.percentile(depth, 1)), float(np.percentile(depth, 99))
    depth_norm = np.clip((depth - d_lo) / max(d_hi - d_lo, 1e-5), 0.0, 1.0)
    normal = height_to_multiscale_normal(
        depth_norm,
        scales=((0.5, 0.55), (1.3, 0.35), (2.6, 0.18)),
        strength=3.6,
    )

    return {
        "felt_wool_albedo.webp": save_webp(rgb_out, OUT_TEX_DIR / "felt_wool_albedo.webp", quality=82),
        "felt_wool_normal.webp": save_webp(normal, OUT_TEX_DIR / "felt_wool_normal.webp", quality=66),
    }


# ---------------------------------------------------------------------------
# 3e. Stage 4 NEW: Chiseled Clay Mountain Rock Facets (256x256 Normal)
# ---------------------------------------------------------------------------

def bake_chiseled_mountain(depth_path: Path) -> Dict[str, int]:
    """
    Bake 256x256 seamless periodic Scharr OpenGL normal map from NB3 chiseled clay mountain depth
    with toroidal edge blend so mountain domes wrap cleanly with zero seam!
    """
    depth = load_gray_f32(depth_path, MICRO_SIZE)
    depth, d_bef, d_aft, d_tag = enforce_seamless(depth, band=16, threshold=0.005)
    print(f"  [chiseled_mtn]    depth  seamless({d_tag}): ({d_bef[0]:.4f},{d_bef[1]:.4f}) -> ({d_aft[0]:.4f},{d_aft[1]:.4f})")

    d_lo, d_hi = float(np.percentile(depth, 1)), float(np.percentile(depth, 99))
    depth_norm = np.clip((depth - d_lo) / max(d_hi - d_lo, 1e-5), 0.0, 1.0)
    normal = height_to_multiscale_normal(
        depth_norm,
        scales=((0.5, 0.44), (1.4, 0.38), (3.2, 0.24)),
        strength=6.6,
    )

    return {
        "chiseled_mountain_normal.webp": save_webp(normal, OUT_TEX_DIR / "chiseled_mountain_normal.webp", quality=76),
    }


# ---------------------------------------------------------------------------
# 3f. Stage 4 NEW: 2x2 Shared Hero Props Atlas (512x512 sRGB + Per-Quadrant Normal)
# ---------------------------------------------------------------------------

def bake_hero_props_atlas(atlas_path: Path) -> Dict[str, int]:
    """
    Bake 512x512 shared 2x2 hero props atlas (`hero_props_atlas.webp`) and per-quadrant
    OpenGL normal map (`hero_props_atlas_normal.webp`):
      - TL (y[0:256],   x[0:256])  : Signpost honey-brown plank + crisp cream-white arrow (->)
      - TR (y[0:256],   x[256:512]): Beveled honey-oak float platform deck + gold corner brackets & cyan compass star
      - BL (y[256:512], x[0:256])  : Seamless horizontal braided hemp rope strands
      - BR (y[256:512], x[256:512]): Weathered honey-cedar timber planks with damp moss accents
    Normals are computed strictly PER QUADRANT using edge-clamped gradients so ZERO Sobel/Scharr
    bleed crosses the x=256 or y=256 quadrant borders!
    """
    rgb = load_rgb_f32(atlas_path, TARGET_SIZE)
    half = TARGET_SIZE // 2  # 256

    def _lum(patch: np.ndarray) -> np.ndarray:
        return 0.299 * patch[..., 0] + 0.587 * patch[..., 1] + 0.114 * patch[..., 2]

    def _norm_p(h: np.ndarray, p_lo: float = 2.0, p_hi: float = 98.0) -> np.ndarray:
        lo, hi = float(np.percentile(h, p_lo)), float(np.percentile(h, p_hi))
        return np.clip((h - lo) / max(hi - lo, 1e-5), 0.0, 1.0)

    # TL: Signpost Arrow — preserve strong wood plank seams & grain while keeping cream paint a subtle raised coat
    tl = rgb[:half, :half]
    tl_lum = _lum(tl)
    wood_med = float(np.median(tl_lum[tl_lum < 0.70]))
    arrow_mask = smoothstep(0.68, 0.80, tl_lum) * smoothstep(0.55, 0.72, tl[..., 2])
    # Replace giant luminance jump on white paint with gentle +0.10 painted relief above wood surface
    tl_h_raw = tl_lum * (1.0 - arrow_mask) + (wood_med + 0.10 + 0.15 * (tl_lum - 0.82)) * arrow_mask
    tl_h = _norm_p(tl_h_raw, 1.5, 98.5)
    n_tl = height_to_multiscale_normal_clamped(
        tl_h, scales=((0.5, 0.50), (1.4, 0.36), (3.0, 0.22)), strength=5.8
    )

    # TR: Floating Platform Compass Deck — wood seams, raised brass corner brackets/rivets & faceted cyan compass star
    tr = rgb[:half, half:]
    tr_lum = _lum(tr)
    # Boost cyan star facets & warm gold brass slightly so bevels catch light cleanly
    cyan_boost = smoothstep(0.06, 0.22, tr[..., 2] - tr[..., 0]) * 0.12
    gold_boost = smoothstep(0.16, 0.36, tr[..., 0] - tr[..., 2]) * smoothstep(0.45, 0.72, tr[..., 1]) * 0.10
    tr_h = _norm_p(tr_lum + cyan_boost + gold_boost, 1.5, 98.5)
    n_tr = height_to_multiscale_normal_clamped(
        tr_h, scales=((0.5, 0.52), (1.4, 0.36), (3.0, 0.20)), strength=6.4
    )

    # BL: Braided Hemp Rope — deep twist valleys vs bright golden-tan braided strand crowns
    bl = rgb[half:, :half]
    bl_h = _norm_p(_lum(bl), 2.0, 98.0)
    n_bl = height_to_multiscale_normal_clamped(
        bl_h, scales=((0.5, 0.52), (1.3, 0.36), (2.6, 0.20)), strength=6.8
    )

    # BR: Weathered Honey-Cedar Planks with subtle moss — lift moss slightly so it sits softly on plank seams
    br = rgb[half:, half:]
    br_lum = _lum(br)
    br_moss = smoothstep(0.02, 0.09, br[..., 1] - np.maximum(br[..., 0] * 0.92, br[..., 2] * 1.10))
    br_h = _norm_p(br_lum + 0.08 * br_moss, 1.5, 98.5)
    n_br = height_to_multiscale_normal_clamped(
        br_h, scales=((0.5, 0.50), (1.4, 0.36), (3.0, 0.22)), strength=6.2
    )

    # Stitch all 4 independent quadrants into a single 512x512 OpenGL normal atlas
    normal_atlas = np.zeros((TARGET_SIZE, TARGET_SIZE, 3), dtype=np.float32)
    normal_atlas[:half, :half] = n_tl
    normal_atlas[:half, half:] = n_tr
    normal_atlas[half:, :half] = n_bl
    normal_atlas[half:, half:] = n_br
    print("  [hero_props_atlas] baked 512x512 sRGB + 4 independent 256x256 edge-clamped OpenGL normal quadrants")

    return {
        "hero_props_atlas.webp": save_webp(rgb, OUT_TEX_DIR / "hero_props_atlas.webp", quality=76),
        "hero_props_atlas_normal.webp": save_webp(normal_atlas, OUT_TEX_DIR / "hero_props_atlas_normal.webp", quality=66),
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
    parser = argparse.ArgumentParser(description="Bake real Nano Banana 3 PBR & alpha sprite WebPs.")
    parser.add_argument("--src-dir", type=Path, default=DEFAULT_SRC_DIR, help="Directory holding the Nano Banana 3 source JPGs.")
    parser.add_argument("--proof", type=Path, default=Path("/tmp/nb_heights/meadow_flora_atlas_matte_proof.png"), help="Output PNG path for alpha matte proof.")
    parser.add_argument(
        "--stage4-only",
        action="store_true",
        help="Re-bake only Stage 4 assets (terracotta_clay, river_boulders, felt_wool, chiseled_mountain, hero_props_atlas), preserving existing Stage 2/3 WebPs untouched.",
    )
    args = parser.parse_args()

    OUT_TEX_DIR.mkdir(parents=True, exist_ok=True)
    TMP_HEIGHT_DIR.mkdir(parents=True, exist_ok=True)

    print(f"[bake_nb_pbr] Source dir : {args.src_dir}")
    print(f"[bake_nb_pbr] Output dir : {OUT_TEX_DIR}")
    print(f"[bake_nb_pbr] Heights dir: {TMP_HEIGHT_DIR}")

    sizes: Dict[str, int] = {}
    sizes.update(
        bake_terracotta_clay(
            args.src_dir / SOURCE_FILES["clay_bricks"],
            args.src_dir / SOURCE_FILES["clay_bricks_depth"],
            args.src_dir / SOURCE_FILES["clay_bricks_normal"],
        )
    )
    sizes.update(
        bake_river_boulders(
            args.src_dir / SOURCE_FILES["river_boulders"],
            args.src_dir / SOURCE_FILES["river_boulders_depth"],
            args.src_dir / SOURCE_FILES["river_boulders_normal"],
        )
    )
    sizes.update(
        bake_felt_wool(
            args.src_dir / SOURCE_FILES["felt_wool_albedo"],
            args.src_dir / SOURCE_FILES["felt_wool_depth"],
        )
    )
    sizes.update(
        bake_chiseled_mountain(
            args.src_dir / SOURCE_FILES["chiseled_mountain_depth"],
        )
    )
    sizes.update(
        bake_hero_props_atlas(
            args.src_dir / SOURCE_FILES["hero_props_atlas"],
        )
    )

    if not args.stage4_only:
        sizes.update(bake_grass_turf(args.src_dir / SOURCE_FILES["velvet_turf"]))
        sizes.update(
            bake_mossy_stone(
                args.src_dir / SOURCE_FILES["mossy_stone"],
                args.src_dir / SOURCE_FILES["mossy_stone_depth"],
            )
        )
        sizes.update(
            bake_carved_wood(
                args.src_dir / SOURCE_FILES["carved_wood"],
                args.src_dir / SOURCE_FILES["carved_wood_depth"],
            )
        )
        sizes.update(bake_waterfall_cascade(args.src_dir / SOURCE_FILES["waterfall_cascade"]))
        sizes.update(bake_flora_foam_atlas(args.src_dir / SOURCE_FILES["flora_foam_atlas"]))
        make_matte_proof_image(OUT_TEX_DIR / "meadow_flora_atlas.webp", args.proof)

    baked_total = sum(sizes.values())
    all_total = sum(f.stat().st_size for f in OUT_TEX_DIR.glob("*.webp"))

    print(f"\n[bake_nb_pbr] Baked {len(sizes)} Nano Banana 3 WebP assets:")
    for fname, nbytes in sizes.items():
        print(f"  - {fname:32s}: {nbytes / 1024.0:6.1f} KB ({nbytes:,} B)")
    print(f"[bake_nb_pbr] Baked {len(sizes)} WebPs total : {baked_total / 1024.0:.1f} KB")
    print(f"[bake_nb_pbr] ALL public/textures/*: {all_total / 1024.0:.1f} KB (budget <= 800.0 KB)")
    if not args.stage4_only:
        print(f"[bake_nb_pbr] Matte proof saved    : {args.proof}")
    assert all_total <= 800 * 1024, f"public/textures/* exceeded 800 KB budget ({all_total/1024:.1f} KB)!"


if __name__ == "__main__":
    main()
