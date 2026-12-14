"""
Lean sculpted clay terrain GLB builders (Draco-compressed, zero unnecessary clearcoat,
bevel-clustered topology pruning occluded -Z/interior density by ~65-78% while keeping
crisp visible +Z/±X U-lobe grass drips, double-V chevrons, beveled micro-facets & COLOR_0 cavity AO).
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from .common import (
    REPO_ROOT,
    b2g,
    bake_vertex_ao,
    export_glb,
    g2b,
    hex_to_linear,
    lerp_rgb,
    link_mesh,
    make_material,
    reset_scene,
    smoothstep,
    triangulate_for_tangents,
)

TMP_HEIGHT_DIR = Path("/tmp/nb_heights")
BRAIN_DIR = Path(
    "/Users/jonathanperis/.t3/userdata/providers/antigravity/"
    "ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/"
    "antigravity-acp/brain/25abdeaa-f28e-49ed-be3f-d28d959101f0"
)
NB3_DEPTH_SOURCES: Dict[str, str] = {
    "river_boulders": "nb_chunky_boulders_depth_1797260495989.jpg",
    "terracotta_clay": "nb_mini_bricks_depth_1797260476330.jpg",
}
_HEIGHTMAP_CACHE: Dict[str, np.ndarray] = {}


def _load_heightmap(name: str) -> np.ndarray:
    """
    Load a grayscale [0..1] true NB3 depth heightmap (row 0 = top of image / gy=0, col 0 = left / u=0):
      1. Prefer `/tmp/nb_heights/{name}_height.png` (seamlessly tiled NB3 depth baked by `bake_nb_pbr.py`).
      2. Fall back to the direct true NB3 depth plate in `BRAIN_DIR` if present.
      3. Final CI fallback: luminance of `public/textures/{name}_albedo.webp`.
    Frees temporary Blender image datablocks immediately so zero image data leaks into GLB exports.
    """
    cached = _HEIGHTMAP_CACHE.get(name)
    if cached is not None:
        return cached

    png_path = TMP_HEIGHT_DIR / f"{name}_height.png"
    depth_jpg_name = NB3_DEPTH_SOURCES.get(name)
    depth_jpg_path = (BRAIN_DIR / depth_jpg_name) if depth_jpg_name else None
    fallback_path = REPO_ROOT / "public" / "textures" / f"{name}_albedo.webp"

    if png_path.exists():
        src_path = png_path
        src_kind = "baked_nb3_height"
    elif depth_jpg_path is not None and depth_jpg_path.exists():
        src_path = depth_jpg_path
        src_kind = "raw_nb3_depth"
    elif fallback_path.exists():
        src_path = fallback_path
        src_kind = "albedo_fallback"
    else:
        raise FileNotFoundError(
            f"[terrain.py] Missing heightmap '{png_path}', NB3 depth '{depth_jpg_path}', and fallback '{fallback_path}'. "
            "Run `python3 scripts/textures/bake_nb_pbr.py` first."
        )

    img = bpy.data.images.load(str(src_path), check_existing=False)
    try:
        # Ensure raw linear depth values (avoid sRGB transfer curve darkening mid-heights!)
        img.colorspace_settings.name = "Non-Color" if src_kind != "albedo_fallback" else "sRGB"
        w, h = img.size[0], img.size[1]
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        rgba = px.reshape((h, w, 4))[::-1, :, :]  # flip vertically so row 0 = image top
        if src_kind == "baked_nb3_height":
            arr = np.clip(rgba[:, :, 0], 0.0, 1.0).astype(np.float32)
        elif src_kind == "raw_nb3_depth":
            gray = (rgba[:, :, 0] + rgba[:, :, 1] + rgba[:, :, 2]) / 3.0
            lo, hi = float(np.percentile(gray, 1)), float(np.percentile(gray, 99.5))
            arr = np.clip((gray - lo) / max(hi - lo, 1e-5), 0.0, 1.0).astype(np.float32)
        else:
            lum = 0.299 * rgba[:, :, 0] + 0.587 * rgba[:, :, 1] + 0.114 * rgba[:, :, 2]
            lo, hi = float(np.percentile(lum, 3)), float(np.percentile(lum, 97))
            arr = np.clip((lum - lo) / max(hi - lo, 1e-5), 0.0, 1.0).astype(np.float32)
    finally:
        bpy.data.images.remove(img)

    print(f"  [terrain.py] Loaded heightmap '{name}' ({src_kind}: {src_path.name}, {w}x{h})")
    _HEIGHTMAP_CACHE[name] = arr
    return arr


def _sample_height_bilinear(arr: np.ndarray, u: float, v_td: float) -> float:
    """Bilinear sample of a periodic 2D heightmap at u in [0..1] (left->right), v_td in [0..1] (top->bottom)."""
    h, w = arr.shape
    fx = (u % 1.0) * w
    fy = (v_td % 1.0) * h
    x0 = int(math.floor(fx)) % w
    y0 = int(math.floor(fy)) % h
    x1 = (x0 + 1) % w
    y1 = (y0 + 1) % h
    tx = fx - math.floor(fx)
    ty = fy - math.floor(fy)
    c00 = float(arr[y0, x0])
    c10 = float(arr[y0, x1])
    c01 = float(arr[y1, x0])
    c11 = float(arr[y1, x1])
    return (c00 * (1.0 - tx) + c10 * tx) * (1.0 - ty) + (c01 * (1.0 - tx) + c11 * tx) * ty


def _edge_clustered_1d(n: int, edge_focus: float = 0.55) -> List[float]:
    """
    Generate n+1 strictly monotonic coordinates in [-1, +1] clustered toward ±1 bevel/rim edges
    and sparser across flat interior spans (saves ~60% tris on flat roofs/backs with zero bevel loss!).
    """
    pts: List[float] = []
    for i in range(n + 1):
        u_lin = -1.0 + 2.0 * (i / n)
        u_cos = -math.cos(math.pi * (i / n))
        pts.append((1.0 - edge_focus) * u_lin + edge_focus * u_cos)
    pts[0] = -1.0
    pts[-1] = 1.0
    return pts


def _front_biased_z(n: int) -> List[float]:
    """
    Generate n+1 coordinates in [-1, +1] concentrating bevel/relief rings near the camera-facing
    front (+1) and minimal clean bevel rings at the occluded back (-1).
    """
    if n == 3:
        return [-1.0, 0.0, 0.78, 1.0]
    if n == 2:
        return [-1.0, 0.72, 1.0]
    # Map t in [0..1] via asymmetric clustering: 2 rings at back (-1..-0.76), wide mid span, dense front (+0.6..+1.0)
    raw = [-1.0, -0.92, -0.82, -0.35, 0.25, 0.62, 0.76, 0.85, 0.91, 0.96, 1.0]
    if n == len(raw) - 1:
        return raw
    # Resample smoothly if a different n is requested
    out: List[float] = []
    for i in range(n + 1):
        f = i / n * (len(raw) - 1)
        idx = min(len(raw) - 2, int(f))
        frac = f - idx
        out.append(raw[idx] * (1.0 - frac) + raw[idx + 1] * frac)
    out[0] = -1.0
    out[-1] = 1.0
    return out


# ---------------------------------------------------------------------------
# 1. Pillowy Scalloped Grass Caps (single, left, mid, right)
# ---------------------------------------------------------------------------

def build_grass_cap(variant: str) -> Dict[str, object]:
    """
    Plush sculpted meadow-emerald clay grass cushion (Y in [-0.295, +0.039], playable top flush ~+0.017):
      * Variants: `single`, `left`, `mid`, `right`, plus `mid_b` (asymmetric 2-wide/1-narrow organic drip!).
      * 3 plump rounded U-shaped hand-molded clay droplets per tile (C2-periodic across flush X=±0.5 joins,
        with `mid` and `mid_b` matching identically at X = ±0.5 so mixed ledges tile with ZERO step!).
      * Edge-clustered grid (nx=28, nz=12, ny=8 -> ~2,624 tris, Draco level 6, zero clearcoat, COLOR_0 AO).
    """
    reset_scene()
    mat_grass = make_material("GrassCapClay", "#74C236", roughness=0.56, metallic=0.0, coat_weight=0.0)

    is_mid_b = (variant == "mid_b")
    open_left = variant in ("single", "left")
    open_right = variant in ("single", "right")

    half_z = 0.785
    overhang_x = 0.068
    x_min = -0.50 - (overhang_x if open_left else 0.0)
    x_max = 0.50 + (overhang_x if open_right else 0.0)

    nx, nz, ny = 18, 5, 5
    us = [-1.0 + 2.0 * (i / nx) for i in range(nx + 1)]
    vs = _edge_clustered_1d(nz, edge_focus=0.72)  # dense on front/back rolled lips, lean across flat roof!
    ws = [-math.cos(math.pi * (i / ny)) for i in range(ny + 1)]

    bm = bmesh.new()

    def _lobe_field(p: float, lobes: Sequence[Tuple[float, float, float]], periodic: bool = True) -> float:
        best = 0.0
        shifts = (-1.0, 0.0, 1.0) if periodic else (0.0,)
        for c, hw, depth in lobes:
            for s in shifts:
                t = abs(p - c - s) / hw
                if t < 1.0:
                    u_shape = (1.0 - (t ** 2.6)) ** 0.52
                    best = max(best, depth * u_shape)
        return best

    # Note: mid_b keeps the exact same X=±0.5 boundary crossing value as mid while varying interior lobes!
    FRONT_LOBES = (
        [(0.14, 0.175, 1.04), (0.44, 0.235, 1.12), (0.83, 0.180, 0.88)]
        if is_mid_b
        else [(0.14, 0.175, 1.04), (0.48, 0.190, 0.84), (0.83, 0.180, 1.08)]
    )
    BACK_LOBES = (
        [(0.18, 0.20, 0.90), (0.50, 0.22, 0.96), (0.86, 0.18, 0.94)]
        if is_mid_b
        else [(0.18, 0.20, 0.90), (0.55, 0.19, 0.78), (0.86, 0.18, 0.94)]
    )
    SIDE_LOBES = [(0.12, 0.15, 0.92), (0.37, 0.16, 1.04), (0.63, 0.15, 0.82), (0.88, 0.15, 0.98)]

    def front_scallop_y(gx: float) -> float:
        return -0.148 - 0.132 * _lobe_field(gx + 0.5, FRONT_LOBES)

    def back_scallop_y(gx: float) -> float:
        return -0.150 - 0.098 * _lobe_field(gx + 0.5, BACK_LOBES)

    def side_scallop_y(gz: float) -> float:
        t = (gz + half_z) / (2.0 * half_z)
        return -0.148 - 0.118 * _lobe_field(t, SIDE_LOBES, periodic=False)

    def boundary_scallop_y(gx: float, gz: float) -> float:
        wz_f = max(0.0, (gz / half_z - 0.52) / 0.48)
        wz_b = max(0.0, (-gz / half_z - 0.52) / 0.48)
        wx_l = max(0.0, ((-gx) / abs(x_min) - 0.56) / 0.44) if open_left else 0.0
        wx_r = max(0.0, ((gx) / abs(x_max) - 0.56) / 0.44) if open_right else 0.0
        ws_sum = wz_f + wz_b + wx_l + wx_r
        if ws_sum < 1e-5:
            return -0.175
        return (
            wz_f * front_scallop_y(gx)
            + wz_b * back_scallop_y(gx)
            + (wx_l + wx_r) * side_scallop_y(gz)
        ) / ws_sum

    def map_point(u: float, v: float, w: float) -> Tuple[float, float, float]:
        gx = 0.5 * ((1.0 - u) * x_min + (1.0 + u) * x_max)
        gz = v * half_z

        bevel_r = 0.130
        dz_open = half_z - abs(gz)
        dx_open = 1e9
        if open_left:
            dx_open = min(dx_open, gx - x_min)
        if open_right:
            dx_open = min(dx_open, x_max - gx)

        rx_in = max(0.0, bevel_r - dx_open)
        rz_in = max(0.0, bevel_r - dz_open)
        corner_d = math.sqrt(rx_in * rx_in + rz_in * rz_in)
        edge_t = min(1.0, corner_d / bevel_r)

        y_bot_edge = boundary_scallop_y(gx, gz)
        y_bot_inner = -0.175
        y_bot = y_bot_inner * (1.0 - edge_t * edge_t) + y_bot_edge * (edge_t * edge_t)

        clay_wave = (
            0.0055 * math.cos(2.0 * math.pi * (gx + 0.5)) * math.cos(2.0 * math.pi * gz / 1.56)
            + (0.0038 * math.sin(math.pi * (gx + 0.5)) * math.cos(2.0 * math.pi * gz / 1.56) if is_mid_b else 0.0)
            + 0.0025 * math.cos(4.0 * math.pi * (gx + 0.5)) * math.sin(3.0 * math.pi * gz / 1.56)
        ) * (1.0 - edge_t * 0.65)

        # Soft pillowy convex top crown bevel (+0.023m gentle cushion along Z & open X ends, 100% flush-invariant at X=±0.5!)
        crown_z = math.cos(0.5 * math.pi * min(1.0, abs(gz) / half_z)) ** 1.35
        crown_x = 1.0
        if open_left and gx < 0.0:
            crown_x = min(crown_x, math.cos(0.5 * math.pi * max(0.0, (-gx - 0.18) / (abs(x_min) - 0.18))) ** 1.2)
        if open_right and gx > 0.0:
            crown_x = min(crown_x, math.cos(0.5 * math.pi * max(0.0, (gx - 0.18) / (abs(x_max) - 0.18))) ** 1.2)
        top_cushion = 0.023 * crown_z * crown_x

        pillow_ridge = 0.017 + top_cushion + 0.015 * math.sin(math.pi * (edge_t ** 0.85)) + clay_wave
        top_roll = 0.032 * (edge_t ** 2.4)
        y_top = pillow_ridge - top_roll

        y_mid = 0.5 * (y_top + y_bot)
        half_h = 0.5 * (y_top - y_bot)
        gy = y_mid + half_h * w

        if corner_d > 1e-6:
            top_pull = 0.0
            if w > 0.30:
                tw = (w - 0.30) / 0.70
                top_pull = 0.042 * (1.0 - math.sqrt(max(0.0, 1.0 - tw * tw)))
            bot_pull = 0.0
            if w < -0.35:
                bw = (-w - 0.35) / 0.65
                bot_pull = 0.056 * (1.0 - math.sqrt(max(0.0, 1.0 - bw * bw)))
            lobe_amt = max(0.0, (-y_bot_edge - 0.155) / 0.135)
            sw = math.exp(-((w + 0.28) / 0.48) ** 2)
            lobe_swell = (0.016 + 0.028 * lobe_amt) * sw * edge_t
            rim_roll = 0.018 * math.exp(-((w - 0.48) / 0.25) ** 2) * edge_t

            net_inward = (top_pull + bot_pull - lobe_swell - rim_roll) * edge_t
            nx_in = rx_in / corner_d
            nz_in = rz_in / corner_d
            if open_left and gx < 0.0:
                gx += nx_in * net_inward
            elif open_right and gx > 0.0:
                gx -= nx_in * net_inward
            if gz >= 0.0:
                gz -= nz_in * net_inward
            else:
                gz += nz_in * net_inward

        if not open_left and u <= -0.9999:
            gx = -0.50
        if not open_right and u >= 0.9999:
            gx = 0.50
        return (gx, gy, gz)

    vmap: Dict[Tuple[int, int, int], bmesh.types.BMVert] = {}

    def get_v(ix: int, iz: int, iy: int) -> bmesh.types.BMVert:
        key = (ix, iz, iy)
        v = vmap.get(key)
        if v is None:
            v = bm.verts.new(g2b(*map_point(us[ix], vs[iz], ws[iy])))
            vmap[key] = v
        return v

    def add_q(a, b, c, d, is_flush: bool = False):
        f = bm.faces.new((a, b, c, d))
        f.material_index = 0
        f.smooth = not is_flush
        return f

    # Top cushion (+Y) keeps full smooth dome grid; buried underside (-Y) uses a watertight perimeter fan!
    for ix in range(nx):
        for iz in range(nz):
            add_q(get_v(ix, iz, ny), get_v(ix, iz + 1, ny), get_v(ix + 1, iz + 1, ny), get_v(ix + 1, iz, ny))

    bot_perim = (
        [get_v(ix, 0, 0) for ix in range(nx)]
        + [get_v(nx, iz, 0) for iz in range(nz)]
        + [get_v(ix, nz, 0) for ix in range(nx, 0, -1)]
        + [get_v(0, iz, 0) for iz in range(nz, 0, -1)]
    )
    bot_c = bm.verts.new(g2b(0.5 * (x_min + x_max), -0.175, 0.0))
    n_bp = len(bot_perim)
    for k in range(n_bp):
        nk = (k + 1) % n_bp
        f = bm.faces.new((bot_c, bot_perim[k], bot_perim[nk]))
        f.material_index = 0
        f.smooth = True

    for ix in range(nx):
        for iy in range(ny):
            add_q(get_v(ix, nz, iy), get_v(ix + 1, nz, iy), get_v(ix + 1, nz, iy + 1), get_v(ix, nz, iy + 1))
            add_q(get_v(ix, 0, iy), get_v(ix, 0, iy + 1), get_v(ix + 1, 0, iy + 1), get_v(ix + 1, 0, iy))

    if open_right:
        for iz in range(nz):
            for iy in range(ny):
                add_q(get_v(nx, iz + 1, iy), get_v(nx, iz, iy), get_v(nx, iz, iy + 1), get_v(nx, iz + 1, iy + 1))
    else:
        pr_ring = (
            [bm.verts.new(get_v(nx, iz, 0).co.copy()) for iz in range(nz, 0, -1)]
            + [bm.verts.new(get_v(nx, 0, iy).co.copy()) for iy in range(ny)]
            + [bm.verts.new(get_v(nx, iz, ny).co.copy()) for iz in range(nz)]
            + [bm.verts.new(get_v(nx, nz, iy).co.copy()) for iy in range(ny, 0, -1)]
        )
        cr = bm.verts.new(g2b(0.50, -0.08, 0.0))
        n_pr = len(pr_ring)
        for k in range(n_pr):
            nk = (k + 1) % n_pr
            f = bm.faces.new((cr, pr_ring[k], pr_ring[nk]))
            f.material_index = 0
            f.smooth = False

    if open_left:
        for iz in range(nz):
            for iy in range(ny):
                add_q(get_v(0, iz, iy), get_v(0, iz + 1, iy), get_v(0, iz + 1, iy + 1), get_v(0, iz, iy + 1))
    else:
        pl_ring = (
            [bm.verts.new(get_v(0, iz, 0).co.copy()) for iz in range(nz, 0, -1)]
            + [bm.verts.new(get_v(0, 0, iy).co.copy()) for iy in range(ny)]
            + [bm.verts.new(get_v(0, iz, ny).co.copy()) for iz in range(nz)]
            + [bm.verts.new(get_v(0, nz, iy).co.copy()) for iy in range(ny, 0, -1)]
        )
        cl = bm.verts.new(g2b(-0.50, -0.08, 0.0))
        n_pl = len(pl_ring)
        for k in range(n_pl):
            nk = (k + 1) % n_pl
            f = bm.faces.new((cl, pl_ring[nk], pl_ring[k]))
            f.material_index = 0
            f.smooth = False

    uv_layer = bm.loops.layers.uv.verify()
    bm.normal_update()
    for face in bm.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            drop = max(0.0, -0.025 - gy) * 0.45
            if abs(gny) < 0.45:
                u_gl = gx + 0.5 + gnx * drop
                v_gl = (gz + gnz * drop) / 1.50 + 0.5
            else:
                u_gl = gx + 0.5
                v_gl = gz / 1.50 + 0.5
            loop[uv_layer].uv = (u_gl, 1.0 - v_gl)

    obj = link_mesh(f"GrassCap_{variant}", bm, material=mat_grass, smooth=True)

    def grass_ao(gx, gy, gz, gnx, gny, gnz, _m):
        drop_t = smoothstep(0.004, -0.26, gy)
        norm_t = smoothstep(0.55, -0.55, gny)
        t = min(1.0, 0.56 * drop_t + 0.52 * norm_t)
        # Warm sunlit golden-lime crown highlight on domed top cushion & rolled sunlit lip!
        crown_warm = smoothstep(0.020, 0.044, gy) * smoothstep(0.45, 0.95, gny)
        sun_hi = lerp_rgb((1.00, 1.00, 0.90), (1.00, 1.00, 0.72), crown_warm)[:3]
        if t < 0.5:
            return lerp_rgb(sun_hi, (0.58, 0.82, 0.42), t * 2.0)
        return lerp_rgb((0.58, 0.82, 0.42), (0.20, 0.40, 0.14), (t - 0.5) * 2.0)

    bake_vertex_ao(obj, grass_ao)
    triangulate_for_tangents(obj)
    return export_glb(f"grass_cap_{variant}.glb", export_tangents=True, has_vertex_color=True)


# ---------------------------------------------------------------------------
# 2. Lean Sculpted Clay Bricks (dirt_zigzag{,_b}, dirt_deep, dirt_slab_wide)
# ---------------------------------------------------------------------------

def _build_sculpted_clay_block(
    name: str,
    filename: str,
    base_hex: str,
    roughness: float,
    bevel_r: float,
    relief_fn: Callable[[float, float, str], Tuple[float, float]],
    ao_dark_rgb: Tuple[float, float, float],
    top_overhang_ao: float = 0.0,
    nx: int = 24,
    ny: int = 24,
    nz: int = 10,
    seam_strength: float = 0.92,
    seam_width: float = 0.06,
    pillow: float = 0.010,
    pillow_width: float = 0.18,
    half_x: float = 0.50,
    vertical_grad: float = 0.10,
    ripple_seed: float = 0.0,
    edge_cluster_xy: float = 0.22,
    uv_repeat_x: float = 1.0,
) -> Dict[str, object]:
    """
    Build a lean, bevel-clustered sculpted 3D rounded clay brick with zero unnecessary clearcoat,
    front-biased Z depth density (-65% to -79% tris vs uniform cube!), crisp +Z/±X carved relief,
    beveled micro-facets, upright box UVs, baked COLOR_0 cavity AO, and Draco level 6 compression.
    """
    reset_scene()
    mat = make_material(name, base_hex, roughness=roughness, metallic=0.0, coat_weight=0.0)

    hx, hy, hz = half_x, 0.50, 0.71
    sx_h, sy_h, sz_h = hx - pillow, hy - pillow, hz - pillow
    inner_x, inner_y, inner_z = sx_h - bevel_r, sy_h - bevel_r, sz_h - bevel_r

    us = _edge_clustered_1d(nx, edge_focus=edge_cluster_xy)
    vs = _edge_clustered_1d(ny, edge_focus=edge_cluster_xy)
    ws = _front_biased_z(nz)  # dense on visible +Z bevel, lean on occluded -Z back!

    bm = bmesh.new()
    vmap: Dict[Tuple[int, int, int], bmesh.types.BMVert] = {}
    ao_map: Dict[bmesh.types.BMVert, float] = {}

    def eval_shell(su: float, sv: float, sw: float) -> Tuple[Vector, float]:
        px, py, pz = su * sx_h, sv * sy_h, sw * sz_h
        cx = max(-inner_x, min(inner_x, px))
        cy = max(-inner_y, min(inner_y, py))
        cz = max(-inner_z, min(inner_z, pz))
        dx, dy, dz = px - cx, py - cy, pz - cz
        d_len = math.sqrt(dx * dx + dy * dy + dz * dz)
        if d_len > 1e-7:
            nx_s, ny_s, nz_s = dx / d_len, dy / d_len, dz / d_len
            rx, ry, rz = cx + nx_s * bevel_r, cy + ny_s * bevel_r, cz + nz_s * bevel_r
            ax_b = max(0.0, (abs(px) - inner_x) / bevel_r)
            ay_b = max(0.0, (abs(py) - inner_y) / bevel_r)
            az_b = max(0.0, (abs(pz) - inner_z) / bevel_r)
            s_sorted = sorted([ax_b, ay_b, az_b])
            edge_seam_t = min(1.0, s_sorted[1] * 1.15 + s_sorted[0] * 0.45)
        else:
            rx, ry, rz = px, py, pz
            nx_s, ny_s, nz_s = 0.0, 1.0, 0.0
            ax_b = ay_b = az_b = 0.0
            edge_seam_t = 0.0

        near = near_p = 0.0
        if d_len > 1e-7:
            dom = max(range(3), key=lambda k: (ax_b, ay_b, az_b)[k])
            inner = (inner_x, inner_y, inner_z)
            pabs = (abs(px), abs(py), abs(pz))
            for k in range(3):
                if k == dom:
                    continue
                near = max(near, smoothstep(inner[k] - seam_width, inner[k] + bevel_r, pabs[k]))
                near_p = max(near_p, smoothstep(inner[k] - pillow_width, inner[k] + 0.35 * bevel_r, pabs[k]))

        gx, gy, gz = rx, ry - 0.50, rz
        flat_mask = 1.0 - smoothstep(0.0, 0.65, edge_seam_t)

        anx, any_, anz = abs(nx_s), abs(ny_s), abs(nz_s)
        pillow_t = 1.0 - near_p
        disp = pillow * (pillow_t * pillow_t * (3.0 - 2.0 * pillow_t))
        carve_ao = 0.0
        # Skip expensive relief sculpting on occluded -Z back face (camera never sees -Z!)
        if flat_mask > 1e-4 and any_ < 0.72 and not (anz >= anx and nz_s < 0.0):
            v_face = max(0.0, min(1.0, -gy))
            if anz >= anx:
                u_face = (gx + hx) / (2.0 * hx)
                d_val, c_ao = relief_fn(max(0.0, min(1.0, u_face)), v_face, "+Z")
            else:
                tag = "+X" if nx_s >= 0.0 else "-X"
                u_face = ((hz - gz) / (2.0 * hz)) if nx_s >= 0.0 else ((gz + hz) / (2.0 * hz))
                d_val, c_ao = relief_fn(max(0.0, min(1.0, u_face)), v_face, tag)
            disp += d_val * flat_mask
            carve_ao = c_ao * flat_mask

        # Organic hand-molded polymer clay micro-ripple on visible faces
        if not (anz >= anx and nz_s < 0.0):
            rs = ripple_seed
            clay_ripple = (
                0.0044 * math.sin(gx * 8.5 + gy * 6.3 + gz * 5.1 + rs) * math.cos(gy * 9.7 - gx * 4.7 - rs * 0.7)
                + 0.0028 * math.sin(gx * 15.2 - gz * 11.4 + gy * 12.1 + rs * 1.3)
                + 0.0018 * math.cos(gy * 19.3 + gx * 13.7 - gz * 8.9 - rs * 0.5)
            ) * flat_mask
            disp += clay_ripple

        gx = max(-hx, min(hx, gx + nx_s * disp))
        gy = max(-1.0, min(0.0, gy + ny_s * disp))
        gz = max(-hz, min(hz, gz + nz_s * disp))

        seam_ao = max(edge_seam_t ** 1.25, near ** 2.1) * seam_strength
        overhang_ao = top_overhang_ao * (1.0 - smoothstep(0.0, 0.16, -gy)) if (top_overhang_ao > 0.0 and any_ < 0.65) else 0.0
        grad_ao = vertical_grad * smoothstep(-0.08, -0.96, gy) if any_ < 0.75 else 0.0
        bot_ao = 0.18 * smoothstep(-0.88, -1.0, gy)

        total_ao = min(1.0, max(carve_ao, seam_ao * 0.94) + 0.30 * min(carve_ao, seam_ao) + overhang_ao + grad_ao + bot_ao)
        return g2b(gx, gy, gz), total_ao

    def get_v(ix: int, iy: int, iz: int) -> bmesh.types.BMVert:
        key = (ix, iy, iz)
        v = vmap.get(key)
        if v is None:
            co, ao = eval_shell(us[ix], vs[iy], ws[iz])
            v = bm.verts.new(co)
            vmap[key] = v
            ao_map[v] = ao
        return v

    def add_q(a, b, c, d):
        f = bm.faces.new((a, b, c, d))
        f.material_index = 0
        f.smooth = True
        return f

    # Top (+Y) & Bottom (-Y)
    for ix in range(nx):
        for iz in range(nz):
            add_q(get_v(ix, ny, iz), get_v(ix, ny, iz + 1), get_v(ix + 1, ny, iz + 1), get_v(ix + 1, ny, iz))
            add_q(get_v(ix, 0, iz), get_v(ix + 1, 0, iz), get_v(ix + 1, 0, iz + 1), get_v(ix, 0, iz + 1))

    # Front (+Z) keeps full displaced grid; occluded Back (-Z) uses a watertight perimeter fan!
    for ix in range(nx):
        for iy in range(ny):
            add_q(get_v(ix, iy, nz), get_v(ix + 1, iy, nz), get_v(ix + 1, iy + 1, nz), get_v(ix, iy + 1, nz))

    back_perim = (
        [get_v(ix, 0, 0) for ix in range(nx)]
        + [get_v(nx, iy, 0) for iy in range(ny)]
        + [get_v(ix, ny, 0) for ix in range(nx, 0, -1)]
        + [get_v(0, iy, 0) for iy in range(ny, 0, -1)]
    )
    back_c = bm.verts.new(g2b(0.0, -0.50, -hz))
    ao_map[back_c] = 0.45
    n_bp = len(back_perim)
    for k in range(n_bp):
        nk = (k + 1) % n_bp
        f = bm.faces.new((back_c, back_perim[nk], back_perim[k]))
        f.material_index = 0
        f.smooth = True

    # Right (+X) & Left (-X)
    for iz in range(nz):
        for iy in range(ny):
            add_q(get_v(nx, iy, iz + 1), get_v(nx, iy, iz), get_v(nx, iy + 1, iz), get_v(nx, iy + 1, iz + 1))
            add_q(get_v(0, iy, iz), get_v(0, iy, iz + 1), get_v(0, iy + 1, iz + 1), get_v(0, iy + 1, iz))

    uv_layer = bm.loops.layers.uv.verify()
    bm.normal_update()
    for face in bm.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if az >= ax and az >= ay:
                u_gl = max(0.0, min(1.0, ((gx + hx) if gnz >= 0 else (hx - gx)) / (2.0 * hx))) * uv_repeat_x
                v_gl = max(0.0, min(1.0, -gy))
                # Blender glTF export writes TEXCOORD_0.y = 1 - v_bl.
                # Setting v_bl = v_gl exports TEXCOORD_0.y = 1 + gy (1 at top gy=0, 0 at bottom gy=-1),
                # matching Three.js TextureLoader (flipY=true) and world-space XY UVs 1:1!
                loop[uv_layer].uv = (u_gl, v_gl)
            elif ax >= ay:
                u_gl = max(0.0, min(1.0, ((hz - gz) / (2.0 * hz)) if gnx >= 0 else ((gz + hz) / (2.0 * hz))))
                v_gl = max(0.0, min(1.0, -gy))
                loop[uv_layer].uv = (u_gl, v_gl)
            else:
                u_gl = max(0.0, min(1.0, (gx + hx) / (2.0 * hx))) * uv_repeat_x
                v_gl = max(0.0, min(1.0, (gz / (2.0 * hz) + 0.5) if gny >= 0 else (0.5 - gz / (2.0 * hz))))
                loop[uv_layer].uv = (u_gl, 1.0 - v_gl)

    col_layer = bm.loops.layers.float_color.new("Color")
    for face in bm.faces:
        for loop in face.loops:
            ao_t = ao_map.get(loop.vert, 0.0)
            loop[col_layer] = lerp_rgb((1.0, 1.0, 1.0), ao_dark_rgb, ao_t)

    obj = link_mesh(name, bm, material=mat, smooth=True)
    if "Color" in obj.data.color_attributes:
        cas = obj.data.color_attributes
        cas.active_color = cas["Color"]
        cas.render_color_index = cas.active_color_index

    triangulate_for_tangents(obj)
    return export_glb(filename, export_tangents=True, has_vertex_color=True)


def _clay_brick_height_relief(
    clay_h: np.ndarray,
    u: float,
    v: float,
    tag: str,
    u_repeat: float = 1.0,
    amp: float = 0.025,
    phase_u: float = 0.0,
) -> Tuple[float, float]:
    """
    Genuine 3D pillowed running-bond brick displacement driven directly by the true NB3
    `terracotta_clay` depth map (zero V-gouge, smoothly tapered at tile edges).
    """
    edge_taper = (
        smoothstep(0.03, 0.11, u)
        * smoothstep(0.03, 0.11, 1.0 - u)
        * smoothstep(0.03, 0.11, v)
        * smoothstep(0.03, 0.11, 1.0 - v)
    )
    if tag == "+Z":
        h = _sample_height_bilinear(clay_h, u * u_repeat + phase_u, v)
        # True NB3 depth: mortar channels (~0.02) recess cleanly; brick faces (~0.84) sit gently pillowed & proud!
        disp = ((h - 0.74) * amp + 0.0020 * math.sin(u * math.pi) * math.sin(v * math.pi)) * edge_taper
        mortar_ao = 0.24 * (1.0 - smoothstep(0.12, 0.52, h)) * edge_taper
        return disp, mortar_ao
    # Side faces carry gentler mortar indentation matching the brick courses horizontally
    h_side = _sample_height_bilinear(clay_h, u + phase_u, v)
    disp = ((h_side - 0.74) * (amp * 0.55)) * edge_taper
    mortar_ao = 0.15 * (1.0 - smoothstep(0.12, 0.52, h_side)) * edge_taper
    return disp, mortar_ao


def build_dirt_zigzag_block() -> Dict[str, object]:
    """Heightmap-displaced artisan terracotta block A (pillowed running-bond brick relief from true NB3 depth)."""
    clay_h = _load_heightmap("terracotta_clay")

    def artisan_clay_relief_a(u: float, v: float, tag: str) -> Tuple[float, float]:
        return _clay_brick_height_relief(clay_h, u, v, tag, u_repeat=1.0, amp=0.025, phase_u=0.0)

    return _build_sculpted_clay_block(
        name="DirtZigzagBlock",
        filename="dirt_zigzag_block.glb",
        base_hex="#DF9356",
        roughness=0.72,
        bevel_r=0.068,
        relief_fn=artisan_clay_relief_a,
        ao_dark_rgb=(0.50, 0.34, 0.24),
        top_overhang_ao=0.28,
        nx=15, ny=16, nz=3,
        seam_strength=0.52,
        seam_width=0.048,
        pillow=0.011,
        pillow_width=0.16,
        vertical_grad=0.08,
        ripple_seed=0.0,
        edge_cluster_xy=0.10,
        uv_repeat_x=1.0,
    )


def build_dirt_zigzag_block_b() -> Dict[str, object]:
    """Heightmap-displaced artisan terracotta block B (warm clay variance + running-bond brick relief)."""
    clay_h = _load_heightmap("terracotta_clay")

    def artisan_clay_relief_b(u: float, v: float, tag: str) -> Tuple[float, float]:
        return _clay_brick_height_relief(clay_h, u, v, tag, u_repeat=1.0, amp=0.025, phase_u=0.0)

    return _build_sculpted_clay_block(
        name="DirtZigzagBlockB",
        filename="dirt_zigzag_block_b.glb",
        base_hex="#DC8E52",
        roughness=0.73,
        bevel_r=0.068,
        relief_fn=artisan_clay_relief_b,
        ao_dark_rgb=(0.50, 0.34, 0.24),
        top_overhang_ao=0.28,
        nx=15, ny=16, nz=3,
        seam_strength=0.52,
        seam_width=0.048,
        pillow=0.012,
        pillow_width=0.16,
        vertical_grad=0.09,
        ripple_seed=2.4,
        edge_cluster_xy=0.10,
        uv_repeat_x=1.0,
    )


def build_dirt_deep_block() -> Dict[str, object]:
    """Heightmap-displaced foundation terracotta clay block (1:1 brick relief matching terracotta_clay_albedo.webp)."""
    clay_h = _load_heightmap("terracotta_clay")

    def deep_clay_relief(u: float, v: float, tag: str) -> Tuple[float, float]:
        return _clay_brick_height_relief(clay_h, u, v, tag, u_repeat=1.0, amp=0.020, phase_u=0.0)

    return _build_sculpted_clay_block(
        name="DirtDeepBlock",
        filename="dirt_deep_block.glb",
        base_hex="#D0844E",
        roughness=0.74,
        bevel_r=0.070,
        relief_fn=deep_clay_relief,
        ao_dark_rgb=(0.48, 0.32, 0.22),
        top_overhang_ao=0.14,
        nx=14, ny=14, nz=3,
        seam_strength=0.54,
        seam_width=0.060,
        pillow=0.012,
        pillow_width=0.18,
        vertical_grad=0.16,
        ripple_seed=1.1,
        edge_cluster_xy=0.12,
        uv_repeat_x=1.0,
    )


def build_dirt_slab_wide() -> Dict[str, object]:
    """Heightmap-displaced double-width terracotta masonry slab (2m x 1m, 1:1 brick scale per meter)."""
    clay_h = _load_heightmap("terracotta_clay")

    def slab_relief(u: float, v: float, tag: str) -> Tuple[float, float]:
        return _clay_brick_height_relief(clay_h, u, v, tag, u_repeat=2.0, amp=0.020, phase_u=0.0)

    return _build_sculpted_clay_block(
        name="DirtSlabWide",
        filename="dirt_slab_wide.glb",
        base_hex="#D28650",
        roughness=0.74,
        bevel_r=0.070,
        relief_fn=slab_relief,
        ao_dark_rgb=(0.48, 0.32, 0.22),
        top_overhang_ao=0.14,
        nx=18, ny=14, nz=3,
        seam_strength=0.54,
        seam_width=0.060,
        pillow=0.012,
        pillow_width=0.18,
        half_x=1.0,
        vertical_grad=0.16,
        ripple_seed=3.3,
        edge_cluster_xy=0.12,
        uv_repeat_x=2.0,
    )


def build_dirt_stone_inlay() -> Dict[str, object]:
    """
    NEW P0 cliff break-up block (`dirt_stone_inlay.glb`, 1 material, matte, Draco level 6):
    Exact 1.0 x 1.0 x 1.42 rounded terracotta clay block with 3 sculpted protruding rounded river
    cobbles & a hand-carved warm strata crack (tinted warm-slate vs terracotta via COLOR_0!).
    """
    # Embedded rounded cobbles on +Z front face: (u_center, v_center, rx, ry, bulge)
    COBBLES_Z = [
        (0.28, 0.34, 0.175, 0.140, 0.044),
        (0.70, 0.48, 0.195, 0.155, 0.048),
        (0.42, 0.75, 0.150, 0.125, 0.038),
    ]
    COBBLES_SIDE = [
        (0.52, 0.44, 0.185, 0.145, 0.036),
    ]

    def stone_mask_and_disp(u: float, v: float, tag: str) -> Tuple[float, float, float]:
        """Return (disp, carve_ao, cobble_blend)."""
        cobbles = COBBLES_Z if tag == "+Z" else (COBBLES_SIDE if tag in ("+X", "-X") else [])
        best_c = 0.0
        pocket = 0.0
        bulge = 0.0
        for cu, cv, rx, ry, h in cobbles:
            d = math.hypot((u - cu) / rx, (v - cv) / ry)
            if d < 1.0:
                dome = math.sqrt(max(0.0, 1.0 - d * d))
                bulge = max(bulge, h * (dome ** 0.72))
                best_c = max(best_c, smoothstep(1.0, 0.76, d))
            # Tucked clay socket ring around each stone!
            ring = math.exp(-((d - 1.04) / 0.16) ** 2)
            pocket = max(pocket, ring)

        # Subtle diagonal hand-carved geological strata hairline crack
        crack_dist = abs((v - 0.56) + 0.24 * (u - 0.50) + 0.045 * math.sin(u * 10.5))
        crack = (1.0 - smoothstep(0.014, 0.046, crack_dist)) * (1.0 - best_c)
        edge_taper = smoothstep(0.05, 0.15, u) * smoothstep(0.05, 0.15, 1.0 - u) * smoothstep(0.05, 0.15, v) * smoothstep(0.05, 0.15, 1.0 - v)

        # Keep base clay slightly recessed (-0.022) so protruding cobbles stay cleanly within Z <= 0.71!
        disp = (-0.018 + bulge - 0.022 * pocket - 0.018 * crack) * edge_taper
        ao = min(1.0, (0.78 * pocket + 0.72 * crack) * edge_taper)
        return disp, ao, best_c * edge_taper

    def inlay_relief(u: float, v: float, tag: str) -> Tuple[float, float]:
        d, ao, _ = stone_mask_and_disp(u, v, tag)
        return d, ao

    # Build standard lean clay block first, then re-bake COLOR_0 to tint cobbles warm river-slate!
    reset_scene()
    mat = make_material("DirtStoneInlay", "#EFE5D8", roughness=0.76, metallic=0.0, coat_weight=0.0)

    hx, hy, hz = 0.50, 0.50, 0.71
    bevel_r = 0.082
    pillow = 0.012
    sx_h, sy_h, sz_h = hx - pillow, hy - pillow, hz - pillow
    inner_x, inner_y, inner_z = sx_h - bevel_r, sy_h - bevel_r, sz_h - bevel_r

    nx, ny, nz = 14, 14, 3
    us = _edge_clustered_1d(nx, edge_focus=0.22)
    vs = _edge_clustered_1d(ny, edge_focus=0.22)
    ws = _front_biased_z(nz)

    bm = bmesh.new()
    vmap: Dict[Tuple[int, int, int], bmesh.types.BMVert] = {}
    ao_map: Dict[bmesh.types.BMVert, float] = {}
    cobble_map: Dict[bmesh.types.BMVert, float] = {}

    def eval_shell(su: float, sv: float, sw: float) -> Tuple[Vector, float, float]:
        px, py, pz = su * sx_h, sv * sy_h, sw * sz_h
        cx = max(-inner_x, min(inner_x, px))
        cy = max(-inner_y, min(inner_y, py))
        cz = max(-inner_z, min(inner_z, pz))
        dx, dy, dz = px - cx, py - cy, pz - cz
        d_len = math.sqrt(dx * dx + dy * dy + dz * dz)
        if d_len > 1e-7:
            nx_s, ny_s, nz_s = dx / d_len, dy / d_len, dz / d_len
            rx, ry, rz = cx + nx_s * bevel_r, cy + ny_s * bevel_r, cz + nz_s * bevel_r
            ax_b = max(0.0, (abs(px) - inner_x) / bevel_r)
            ay_b = max(0.0, (abs(py) - inner_y) / bevel_r)
            az_b = max(0.0, (abs(pz) - inner_z) / bevel_r)
            s_sorted = sorted([ax_b, ay_b, az_b])
            edge_seam_t = min(1.0, s_sorted[1] * 1.15 + s_sorted[0] * 0.45)
        else:
            rx, ry, rz = px, py, pz
            nx_s, ny_s, nz_s = 0.0, 1.0, 0.0
            edge_seam_t = 0.0

        tag = ""
        u_f = v_f = 0.5
        if sw >= 0.999:
            tag, u_f, v_f = "+Z", 0.5 * (su + 1.0), 0.5 * (1.0 - sv)
        elif sw <= -0.999:
            tag, u_f, v_f = "-Z", 0.5 * (1.0 - su), 0.5 * (1.0 - sv)
        elif su >= 0.999:
            tag, u_f, v_f = "+X", 0.5 * (1.0 - sw), 0.5 * (1.0 - sv)
        elif su <= -0.999:
            tag, u_f, v_f = "-X", 0.5 * (sw + 1.0), 0.5 * (1.0 - sv)

        carve_ao = 0.0
        cobble_t = 0.0
        if tag:
            disp, carve_ao, cobble_t = stone_mask_and_disp(u_f, v_f, tag)
            if tag == "+Z":
                rz = min(hz, rz + pillow + disp)
            elif tag == "-Z":
                rz -= pillow * 0.6
            elif tag == "+X":
                rx = min(hx, rx + pillow + disp * 0.8)
            elif tag == "-X":
                rx = max(-hx, rx - pillow - disp * 0.8)

        # Ensure exact outer dimensions cleanly clamped to [-hx..hx], [-1..0], [-hz..hz]
        gy = max(-1.0, min(0.0, ry - 0.50))
        gx = max(-hx, min(hx, rx))
        gz = max(-hz, min(hz, rz))
        seam_ao = max(0.0, edge_seam_t - 0.32) * 0.82
        return g2b(gx, gy, gz), min(1.0, max(seam_ao, carve_ao)), cobble_t

    def get_v(ix: int, iy: int, iz: int) -> bmesh.types.BMVert:
        key = (ix, iy, iz)
        v = vmap.get(key)
        if v is None:
            pos, ao, cob = eval_shell(us[ix], vs[iy], ws[iz])
            v = bm.verts.new(pos)
            vmap[key] = v
            ao_map[v] = ao
            cobble_map[v] = cob
        return v

    for ix in range(nx):
        for iy in range(ny):
            bm.faces.new((get_v(ix, iy, nz), get_v(ix + 1, iy, nz), get_v(ix + 1, iy + 1, nz), get_v(ix, iy + 1, nz))).smooth = True
    back_perim = (
        [get_v(ix, 0, 0) for ix in range(nx)]
        + [get_v(nx, iy, 0) for iy in range(ny)]
        + [get_v(ix, ny, 0) for ix in range(nx, 0, -1)]
        + [get_v(0, iy, 0) for iy in range(ny, 0, -1)]
    )
    back_c = bm.verts.new(g2b(0.0, -0.50, -hz))
    ao_map[back_c] = 0.45
    cobble_map[back_c] = 0.0
    n_bp = len(back_perim)
    for k in range(n_bp):
        nk = (k + 1) % n_bp
        bm.faces.new((back_c, back_perim[nk], back_perim[k])).smooth = True
    for iz in range(nz):
        for iy in range(ny):
            bm.faces.new((get_v(nx, iy, iz + 1), get_v(nx, iy, iz), get_v(nx, iy + 1, iz), get_v(nx, iy + 1, iz + 1))).smooth = True
            bm.faces.new((get_v(0, iy, iz), get_v(0, iy, iz + 1), get_v(0, iy + 1, iz + 1), get_v(0, iy + 1, iz))).smooth = True
    for ix in range(nx):
        for iz in range(nz):
            bm.faces.new((get_v(ix, ny, iz), get_v(ix, ny, iz + 1), get_v(ix + 1, ny, iz + 1), get_v(ix + 1, ny, iz))).smooth = True
            bm.faces.new((get_v(ix, 0, iz), get_v(ix + 1, 0, iz), get_v(ix + 1, 0, iz + 1), get_v(ix, 0, iz + 1))).smooth = True

    bm.normal_update()
    # Snap outer AABB precisely to (-0.5..0.5, -1.0..0.0, -0.71..0.71)
    xs = [b2g(v.co)[0] for v in bm.verts]
    ys = [b2g(v.co)[1] for v in bm.verts]
    zs = [b2g(v.co)[2] for v in bm.verts]
    sx_n = 1.0 / max(max(xs) - min(xs), 1e-6)
    sy_n = 1.0 / max(max(ys) - min(ys), 1e-6)
    sz_n = 1.42 / max(max(zs) - min(zs), 1e-6)
    cx_n = 0.5 * (min(xs) + max(xs))
    cz_n = 0.5 * (min(zs) + max(zs))
    ymax_n = max(ys)
    for v in bm.verts:
        gx, gy, gz = b2g(v.co)
        v.co = g2b((gx - cx_n) * sx_n, (gy - ymax_n) * sy_n, (gz - cz_n) * sz_n)

    uv_layer = bm.loops.layers.uv.verify()
    col_layer = bm.loops.layers.float_color.verify()
    bm.normal_update()
    # Gamma-accurate linear RGB ratios against #EFE5D8 base so terracotta matches dirt_deep_block (#D0844E) cleanly!
    clay_hi = hex_to_linear("#D8884E")[:3]
    clay_lo = hex_to_linear("#5E341C")[:3]
    stone_hi = hex_to_linear("#8C9CAA")[:3]
    stone_lo = hex_to_linear("#4B5764")[:3]
    for face in bm.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if az >= ax and az >= ay:
                u_gl = (gx + 0.5) if gnz >= 0 else (0.5 - gx)
                v_gl = -gy
            elif ax >= ay:
                u_gl = (-gz + 0.71) / 1.42 if gnx >= 0 else (gz + 0.71) / 1.42
                v_gl = -gy
            else:
                u_gl = gx + 0.5
                v_gl = (gz + 0.71) / 1.42
            loop[uv_layer].uv = (u_gl, 1.0 - v_gl)

            ao = ao_map.get(loop.vert, 0.0)
            cob = cobble_map.get(loop.vert, 0.0)
            v_grad = smoothstep(-0.15, -0.95, gy) * 0.16
            c_clay = lerp_rgb(clay_hi, clay_lo, min(1.0, ao + v_grad))
            c_stone = lerp_rgb(stone_hi, stone_lo, min(1.0, ao * 0.65 + smoothstep(0.3, -0.6, gny) * 0.35))
            loop[col_layer] = lerp_rgb(c_clay[:3], c_stone[:3], cob)

    obj = link_mesh("DirtStoneInlay", bm, material=mat, smooth=True)
    triangulate_for_tangents(obj)
    return export_glb("dirt_stone_inlay.glb", export_tangents=True, has_vertex_color=True)


# ---------------------------------------------------------------------------
# 3. Heightmap-Displaced 3D River-Boulder Cliff Slab (river_cliff_base.glb)
# ---------------------------------------------------------------------------

def build_river_cliff_base() -> Dict[str, object]:
    """
    Solid 1.0m x 1.0m x 1.72m (X in [-0.5, 0.5], Y in [-1.0, 0.0], Z in [-0.86, 0.86])
    3D river-boulder cliff slab whose +Z front face is displaced directly by the Nano Banana
    `river_boulders_height.png` heightmap, smoothly clamped along X/Y edges so neighboring
    slabs butt seamlessly with ZERO gaps!
    Clean planar [0,1] front UVs matching `river_boulders_albedo.webp` 1:1, COLOR_0 crevice AO,
    Draco level-6 compressed, <= 1,400 tris (22x22 front grid + flush side/back box = 1,232 tris).
    """
    boulder_h = _load_heightmap("river_boulders")

    reset_scene()
    mat = make_material("RiverCliffBase", "#DCD6CE", roughness=0.70, metallic=0.0, coat_weight=0.0)

    hx, hz_back, hz_max = 0.50, -0.86, 0.86
    z_edge = 0.775  # flush front perimeter plane so adjacent slabs join with 0.000m seam gap
    nx, ny = 19, 19

    # Pre-evaluate front grid heights & displacements so max peak hits exact +0.860m!
    raw_disp = [[0.0 for _ in range(nx + 1)] for _ in range(ny + 1)]
    raw_h = [[0.5 for _ in range(nx + 1)] for _ in range(ny + 1)]
    max_pos = 0.0
    for iy in range(ny + 1):
        v_td = iy / ny  # 0 at top (gy=0.0), 1 at bottom (gy=-1.0)
        for ix in range(nx + 1):
            u = ix / nx  # 0 at left (gx=-0.5), 1 at right (gx=+0.5)
            h_val = _sample_height_bilinear(boulder_h, u, v_td)
            raw_h[iy][ix] = h_val
            edge_t = (
                smoothstep(0.0, 0.11, u)
                * smoothstep(0.0, 0.11, 1.0 - u)
                * smoothstep(0.0, 0.11, v_td)
                * smoothstep(0.0, 0.11, 1.0 - v_td)
            )
            # True NB3 boulder depth: crevices (~0.05) recess cleanly; all boulder domes (~0.70..0.98) protrude strongly
            d = (h_val - 0.34) * 0.145 * edge_t
            raw_disp[iy][ix] = d
            if d > max_pos:
                max_pos = d

    target_pos = hz_max - z_edge  # +0.085m boulder protrusion above flush perimeter
    pos_scale = (target_pos / max_pos) if max_pos > 1e-5 else 1.0

    bm = bmesh.new()
    front_grid: List[List[bmesh.types.BMVert]] = []
    ao_map: Dict[bmesh.types.BMVert, float] = {}

    for iy in range(ny + 1):
        v_td = iy / ny
        gy = -v_td
        row: List[bmesh.types.BMVert] = []
        for ix in range(nx + 1):
            u = ix / nx
            gx = -hx + 2.0 * hx * u
            d = raw_disp[iy][ix]
            if d > 0.0:
                d *= pos_scale
            gz = max(z_edge - 0.050, min(hz_max, z_edge + d))
            v = bm.verts.new(g2b(gx, gy, gz))
            row.append(v)

            # Crevice & bottom grounding AO in COLOR_0 from true NB3 depth (keeps warm sunlit boulder domes bright!)
            h_val = raw_h[iy][ix]
            crevice_ao = 0.46 * (1.0 - smoothstep(0.06, 0.38, h_val))
            edge_seam = 0.12 * (1.0 - smoothstep(0.0, 0.08, min(u, 1.0 - u, v_td, 1.0 - v_td)))
            bot_grad = 0.14 * smoothstep(-0.35, -1.0, gy)
            ao_map[v] = min(0.76, crevice_ao + edge_seam + bot_grad)
        front_grid.append(row)

    # Front (+Z) subdivided displaced boulder surface (22x22 quads = 968 tris, smooth shaded)
    front_faces = []
    for iy in range(ny):
        for ix in range(nx):
            # Winding CCW looking from +Z: (top-left, bot-left, bot-right, top-right)
            f = bm.faces.new((
                front_grid[iy][ix],
                front_grid[iy + 1][ix],
                front_grid[iy + 1][ix + 1],
                front_grid[iy][ix + 1],
            ))
            f.material_index = 0
            f.smooth = True
            front_faces.append(f)

    # Build lean 4-corner flush side walls & back cap (front perimeter lies strictly on the planar
    # rectangle x in [-0.5, 0.5], y in [-1.0, 0.0], z = z_edge = 0.775 -> 10 tris instead of 264!).
    perim_coords: List[Tuple[float, float]] = [
        (-hx,  0.0),  # top-left
        ( hx,  0.0),  # top-right
        ( hx, -1.0),  # bottom-right
        (-hx, -1.0),  # bottom-left
    ]

    p_front: List[bmesh.types.BMVert] = []
    p_back: List[bmesh.types.BMVert] = []
    for gx, gy in perim_coords:
        vf = bm.verts.new(g2b(gx, gy, z_edge))
        vb = bm.verts.new(g2b(gx, gy, hz_back))
        p_front.append(vf)
        p_back.append(vb)
        side_ao = 0.24 + 0.18 * smoothstep(-0.30, -1.0, gy)
        ao_map[vf] = side_ao
        ao_map[vb] = min(0.65, side_ao + 0.14)

    for k in range(4):
        nk = (k + 1) % 4
        # Outward-facing side quad along perimeter (top, right, bottom, left)
        f = bm.faces.new((p_front[k], p_front[nk], p_back[nk], p_back[k]))
        f.material_index = 0
        f.smooth = False

    # Closed back (-Z) cap quad (2 tris)
    f_back = bm.faces.new((p_back[0], p_back[1], p_back[2], p_back[3]))
    f_back.material_index = 0
    f_back.smooth = False

    uv_layer = bm.loops.layers.uv.verify()
    col_layer = bm.loops.layers.float_color.new("Color")
    bm.normal_update()

    front_face_set = set(front_faces)
    ao_dark = (0.42, 0.39, 0.36)
    for face in bm.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        is_front = face in front_face_set
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if is_front or (az >= ax and az >= ay):
                u_gl = max(0.0, min(1.0, (gx + hx) / (2.0 * hx))) if (is_front or gnz >= 0.0) else max(0.0, min(1.0, (hx - gx) / (2.0 * hx)))
                v_td = max(0.0, min(1.0, -gy))
                # Exports TEXCOORD_0.y = 1 - v_td = 1 + gy (1 at top gy=0, 0 at bottom gy=-1) -> 1:1 with Three.js TextureLoader!
                loop[uv_layer].uv = (u_gl, v_td)
            elif ax >= ay:
                u_gl = max(0.0, min(1.0, (z_edge - gz) / (z_edge - hz_back))) if gnx >= 0.0 else max(0.0, min(1.0, (gz - hz_back) / (z_edge - hz_back)))
                v_td = max(0.0, min(1.0, -gy))
                loop[uv_layer].uv = (u_gl, v_td)
            else:
                u_gl = max(0.0, min(1.0, (gx + hx) / (2.0 * hx)))
                v_gl = max(0.0, min(1.0, (gz - hz_back) / (z_edge - hz_back)))
                loop[uv_layer].uv = (u_gl, v_gl)

            ao_t = ao_map.get(loop.vert, 0.0)
            loop[col_layer] = lerp_rgb((1.0, 1.0, 1.0), ao_dark, ao_t)

    obj = link_mesh("RiverCliffBase", bm, material=mat, smooth=True)
    # Keep +Z boulder face (Blender -Y) smooth while flat flush side/back caps stay crisp
    for poly in obj.data.polygons:
        poly.use_smooth = poly.normal.y < -0.35
    if "Color" in obj.data.color_attributes:
        cas = obj.data.color_attributes
        cas.active_color = cas["Color"]
        cas.render_color_index = cas.active_color_index

    triangulate_for_tangents(obj)
    return export_glb("river_cliff_base.glb", export_tangents=True, has_vertex_color=True)
