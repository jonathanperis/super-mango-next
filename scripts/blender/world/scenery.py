"""
Alpine diorama scenery & living setpiece GLB builders:
  - mountain_alpine.glb & mountain_alpine_b.glb (asymmetric craggy variant!)
  - pine_tree.glb (5 -> 2 materials via COLOR_0 tier tinting, -60% tris & draw calls!)
  - cloud_puff.glb (lean 9-lobe cumulus)
  - waterwheel.glb (NEW — rustic timber & iron wheel with baked `Spin` clip!)
  - butterfly.glb (NEW — rigged pastel toy butterfly with baked `Flutter` clip!)
  - lilypad.glb (NEW — floating clay lilypad with mini coral-pink lotus bud!)
"""

from __future__ import annotations

import math
from typing import Dict, List, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

from .common import (
    add_ellipsoid,
    add_lathe_profile,
    add_tube_along_points,
    apply_modifiers,
    b2g,
    bake_vertex_ao,
    ensure_uv_box,
    export_glb,
    g2b,
    hex_to_linear,
    join_objects,
    lerp,
    lerp_rgb,
    link_mesh,
    make_material,
    merge_materials_to_vertex_color,
    push_object_nla_clip,
    reset_scene,
    set_smooth,
    smoothstep,
)


def _clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def _apply_geodesic_dome_uv(obj: bpy.types.Object, scale: float = 1.2) -> None:
    """
    Smooth, continuous, 360-degree zero-seam geodesic-arc dome UV0 map from the summit (+Y).
    Eliminates both triplanar face cuts AND polar apex pinching so seamless periodic maps
    (`felt_wool_*`, `chiseled_mountain_normal.webp`) wrap cleanly across hills & alpine peaks!
    """
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.verify()
    bm.normal_update()

    ys = [b2g(v.co)[1] for v in bm.verts]
    y_max = max(ys)
    xs = [b2g(v.co)[0] for v in bm.verts]
    zs = [b2g(v.co)[2] for v in bm.verts]
    cx = 0.5 * (min(xs) + max(xs))
    cz = 0.5 * (min(zs) + max(zs))

    for face in bm.faces:
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            dx = gx - cx
            dz = gz - cz
            r_xz = math.hypot(dx, dz)
            h_drop = max(0.0, y_max - gy)
            # Geodesic slope arc-distance from summit: zero pinching at apex, zero stretch on steep slopes!
            s = math.hypot(r_xz, h_drop)
            if r_xz > 1e-6:
                u_three = 0.5 + (dx / r_xz) * s * scale
                v_three = 0.5 - (dz / r_xz) * s * scale
            else:
                u_three = 0.5
                v_three = 0.5
            loop[uv_layer].uv = (u_three, 1.0 - v_three)

    bm.to_mesh(obj.data)
    bm.free()


def _apply_smooth_dome_uv(
    obj: bpy.types.Object,
    scale: float = 1.25,
    only_mat_idx: int | None = None,
) -> None:
    """
    Smooth, continuous, distortion-free azimuthal-equidistant dome UV0 map centered toward the
    diorama camera (+Z), with mirrored back hemisphere for strictly back-facing faces so clouds
    and broadleaf canopies have ZERO triplanar seams and isotropic wool texel density!
    """
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.verify()
    bm.normal_update()

    target_verts = []
    for f in bm.faces:
        if only_mat_idx is None or f.material_index == only_mat_idx:
            for v in f.verts:
                target_verts.append(v)
    if not target_verts:
        bm.free()
        return

    xs = [b2g(v.co)[0] for v in target_verts]
    ys = [b2g(v.co)[1] for v in target_verts]
    zs = [b2g(v.co)[2] for v in target_verts]
    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    cz = 0.5 * (min(zs) + max(zs))
    rx = max(0.5 * (max(xs) - min(xs)), 1e-4)
    ry = max(0.5 * (max(ys) - min(ys)), 1e-4)
    rz = max(0.5 * (max(zs) - min(zs)), 1e-4)
    avg_r = (rx + ry + rz) / 3.0

    for face in bm.faces:
        if only_mat_idx is not None and face.material_index != only_mat_idx:
            continue
        f_gnz = -face.normal.y
        avg_gz = sum(b2g(lp.vert.co)[2] for lp in face.loops) / max(len(face.loops), 1)
        use_back = (f_gnz < -0.55) and (avg_gz < cz - 0.15 * rz)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            dx = (gx - cx) / rx
            dy = (gy - cy) / ry
            dz = ((cz - gz) if use_back else (gz - cz)) / rz
            mag = math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-8
            nx, ny, nz = dx / mag, dy / mag, dz / mag
            theta = math.acos(max(-1.0, min(1.0, nz)))
            sin_t = math.sqrt(max(0.0, 1.0 - nz * nz))
            k = (theta / sin_t) if sin_t > 1e-4 else 1.0
            u_three = 0.5 + (nx * k * (rx / avg_r)) * (scale / math.pi)
            v_three = 0.5 + (ny * k * (ry / avg_r)) * (scale / math.pi)
            loop[uv_layer].uv = (u_three, 1.0 - v_three)

    bm.to_mesh(obj.data)
    bm.free()


# ---------------------------------------------------------------------------
# 1. Painterly Storybook Sweeping Alpine Peaks (mountain_alpine & mountain_alpine_b)
# ---------------------------------------------------------------------------

def _build_mountain_peak_bm(
    bm: bmesh.types.BMesh,
    center_xz: Tuple[float, float],
    height: float,
    r_scale: float,
    n_ridges: int,
    ridge_r_var: Sequence[float],
    buttress_angles: Sequence[Tuple[float, float]],
    seed: float,
    has_snow: bool = True,
    summit_lean: Tuple[float, float] = (0.06, -0.03),
) -> None:
    """
    Wonder Art Pass 2 sweeping storybook alpine peak:
    Softly beveled curved ridges, gracefully domed/rounded summit crown (no sharp low-poly pyramid needle!),
    and an organically draped asymmetric snow-cap collar with soft rounded overhang roll!
    """
    cx, cz = center_xz
    n_cols = n_ridges * 3  # smoother sculptural silhouette with gentle soft ridge ribs!

    snow_t = []
    for i in range(n_cols):
        ang = 2.0 * math.pi * i / n_cols
        # Sweeping asymmetric storybook snow-collar tongues draping organically along major ridges!
        ridge_wave = 0.042 * math.cos(n_ridges * ang + seed * 0.4)
        macro_asym = 0.055 * math.sin(ang * 2.0 + seed) + 0.028 * math.cos(ang * 3.0 - seed * 0.7)
        snow_t.append(max(0.62, min(0.83, 0.745 + macro_asym - ridge_wave)))

    def col_ang(i: int, t: float) -> float:
        base_a = 2.0 * math.pi * i / n_cols
        # Gentle sweeping S-twist along mountain ridges for hand-painted storybook grace!
        twist = 0.16 * (t ** 1.15) * math.sin(base_a * 2.0 + seed)
        return base_a + twist

    def slope_radius(i: int, t: float) -> float:
        ang = col_ang(i, t)
        # Concave flaring alpine foot -> gracefully rounded convex storybook summit dome!
        if t < 0.86:
            u = t / 0.86
            r_core = 1.00 * r_scale * ((1.0 - 0.78 * u) ** 1.12)
        else:
            # Smooth quarter-ellipse rounded crown dome from t=0.86..1.00!
            u = (t - 0.86) / 0.14
            r_top_base = 1.00 * r_scale * ((1.0 - 0.78) ** 1.12)
            r_core = r_top_base * math.sqrt(max(0.0, 1.0 - u * u))

        # Soft rounded ridge ribs instead of sharp saw-teeth!
        rib = 1.0 + 0.085 * math.cos(n_ridges * ang + seed * 0.35) * (1.0 - 0.65 * (t ** 1.5))
        var_i = ridge_r_var[int((i / n_cols) * len(ridge_r_var)) % len(ridge_r_var)]
        r_var = lerp(1.0, var_i, 0.52 * (1.0 - 0.55 * (t ** 1.4)))

        butt = 0.0
        if t < 0.68:
            bt = (1.0 - t / 0.68) ** 1.45
            for ba, bamp in buttress_angles:
                da = math.atan2(math.sin(ang - ba), math.cos(ang - ba))
                butt += bamp * r_scale * math.exp(-((da / 0.62) ** 2)) * bt
        return max(0.004, r_core * rib * r_var + butt)

    def make_ring(t_list: Sequence[float], radial_boost: float = 0.0, y_boost: float = 0.0) -> List[bmesh.types.BMVert]:
        ring = []
        for i in range(n_cols):
            t = t_list[i]
            ang = col_ang(i, t)
            rr = max(0.008, slope_radius(i, t) + radial_boost)
            # Sweeping curved mountain spine lean!
            lean_curve = (t ** 1.25)
            ox = cx + summit_lean[0] * lean_curve
            oz = cz + summit_lean[1] * lean_curve
            ring.append(bm.verts.new(g2b(ox + rr * math.cos(ang), (t + y_boost) * height, oz + rr * math.sin(ang))))
        return ring

    if has_snow:
        rock_fracs = [0.0, 0.22, 0.46, 0.70, 0.90, 1.0]
        rock_rings = [make_ring([f * st for st in snow_t]) for f in rock_fracs]
    else:
        rock_rings = [make_ring([f] * n_cols) for f in (0.0, 0.24, 0.50, 0.74, 0.88, 0.96)]

    for j in range(len(rock_rings) - 1):
        r0, r1 = rock_rings[j], rock_rings[j + 1]
        for i in range(n_cols):
            ni = (i + 1) % n_cols
            f = bm.faces.new((r0[i], r1[i], r1[ni], r0[ni]))
            f.material_index = 0
            f.smooth = True

    bc = bm.verts.new(g2b(cx, 0.0, cz))
    for i in range(n_cols):
        ni = (i + 1) % n_cols
        f = bm.faces.new((bc, rock_rings[0][i], rock_rings[0][ni]))
        f.material_index = 0
        f.smooth = False

    if not has_snow:
        apex_v = bm.verts.new(g2b(cx + summit_lean[0], height, cz + summit_lean[1]))
        for i in range(n_cols):
            ni = (i + 1) % n_cols
            f = bm.faces.new((apex_v, rock_rings[-1][ni], rock_rings[-1][i]))
            f.material_index = 0
            f.smooth = True
        return

    # Softly beveled snow-collar roll draping smoothly over the curved summit!
    snow_lip_ring = make_ring(snow_t, radial_boost=0.018 * r_scale, y_boost=0.006)
    snow_r1 = make_ring([lerp(st, 1.0, 0.28) for st in snow_t], radial_boost=0.016 * r_scale, y_boost=0.005)
    snow_r2 = make_ring([lerp(st, 1.0, 0.58) for st in snow_t], radial_boost=0.012 * r_scale, y_boost=0.003)
    snow_r3 = make_ring([lerp(st, 1.0, 0.84) for st in snow_t], radial_boost=0.006 * r_scale, y_boost=0.001)
    snow_r4 = make_ring([lerp(st, 1.0, 0.95) for st in snow_t], radial_boost=0.002 * r_scale, y_boost=0.000)

    # Rounded under-bevel lip connecting rock seam to snow collar
    for i in range(n_cols):
        ni = (i + 1) % n_cols
        f = bm.faces.new((rock_rings[-1][i], snow_lip_ring[i], snow_lip_ring[ni], rock_rings[-1][ni]))
        f.material_index = 1
        f.smooth = True

    snow_rings = [snow_lip_ring, snow_r1, snow_r2, snow_r3, snow_r4]
    for j in range(len(snow_rings) - 1):
        r0, r1 = snow_rings[j], snow_rings[j + 1]
        for i in range(n_cols):
            ni = (i + 1) % n_cols
            f = bm.faces.new((r0[i], r1[i], r1[ni], r0[ni]))
            f.material_index = 1
            f.smooth = True

    apex_v = bm.verts.new(g2b(cx + summit_lean[0], height, cz + summit_lean[1]))
    for i in range(n_cols):
        ni = (i + 1) % n_cols
        f = bm.faces.new((apex_v, snow_r4[ni], snow_r4[i]))
        f.material_index = 1
        f.smooth = True


def _finalize_mountain(bm: bmesh.types.BMesh, name: str, filename: str, target_r: float = 1.14) -> Dict[str, object]:
    mat_rock = make_material("AlpineSlateClay", "#6888AE", roughness=0.82, metallic=0.0)
    mat_snow = make_material("AlpineSnowCap", "#EEF4FC", roughness=0.68, metallic=0.0)

    bm.normal_update()
    ys = [b2g(v.co)[1] for v in bm.verts]
    y_min, y_max = min(ys), max(ys)
    max_r = max(math.hypot(b2g(v.co)[0], b2g(v.co)[2]) for v in bm.verts)
    sy = 1.0 / max(y_max - y_min, 1e-6)
    sr = target_r / max(max_r, 1e-6)
    for v in bm.verts:
        x, y, z = b2g(v.co)
        v.co = g2b(x * sr, (y - y_min) * sy, z * sr)

    obj = link_mesh(name, bm, materials=[mat_rock, mat_snow], smooth=True)
    set_smooth(obj, True)
    _apply_geodesic_dome_uv(obj, scale=1.15)

    def mtn_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 1:
            # Warm sunlit cream-snow crown fading to dreamy sky-lavender snow-collar shadow!
            lip_t = smoothstep(0.25, -0.30, gny) * 0.45
            cool_flank = smoothstep(-0.15, 0.75, gnx) * 0.28
            sun_warm = smoothstep(0.76, 1.00, gy) * smoothstep(0.2, -0.6, gnx) * 0.40
            base = lerp_rgb((0.97, 0.99, 1.00), (1.00, 0.97, 0.88), sun_warm)[:3]
            return lerp_rgb(base, (0.68, 0.76, 0.98), min(1.0, lip_t + cool_flank))
        # Sunlit alpine slate on left-sun flank -> dreamy pastel lavender-indigo shadow flank -> valley mist base!
        base_t = (1.0 - smoothstep(0.0, 0.42, gy)) * 0.44
        shadow_flank = smoothstep(-0.30, 0.65, gnx) * 0.42
        col = lerp_rgb((1.00, 0.99, 0.97), (0.66, 0.64, 0.94), min(1.0, shadow_flank))[:3]
        return lerp_rgb(col, (0.76, 0.82, 0.98), base_t)

    bake_vertex_ao(obj, mtn_ao)
    mat_unified = make_material("AlpineMountainClay", "#FFFFFF", roughness=0.76, metallic=0.0)
    merge_materials_to_vertex_color(obj, mat_unified)
    return export_glb(filename, has_vertex_color=True)


def build_mountain_alpine() -> Dict[str, object]:
    """Sweeping softly-beveled storybook alpine peak (base Y=0, apex Y=1.0, smooth snow-collar dome!)."""
    reset_scene()
    bm = bmesh.new()
    ridge_r_var = [1.12, 0.88, 1.06, 0.90, 1.15, 0.86, 1.08, 0.90, 1.10, 0.89]
    _build_mountain_peak_bm(
        bm, (0.0, 0.0), height=1.0, r_scale=1.0, n_ridges=7,
        ridge_r_var=ridge_r_var, buttress_angles=[(-0.50, 0.26), (1.75, 0.24), (3.80, 0.28)],
        seed=0.9, has_snow=True, summit_lean=(0.08, -0.03),
    )
    return _finalize_mountain(bm, "MountainAlpine", "mountain_alpine.glb", target_r=1.15)


def build_mountain_alpine_b() -> Dict[str, object]:
    """Sweeping asymmetric twin-shoulder storybook alpine peak (base Y=0, apex Y=1.0)."""
    reset_scene()
    bm = bmesh.new()
    ridge_main = [1.14, 0.86, 1.08, 0.90, 1.04, 0.88, 1.16, 0.86, 1.06, 0.90]
    _build_mountain_peak_bm(
        bm, (0.14, 0.02), height=1.0, r_scale=0.94, n_ridges=7,
        ridge_r_var=ridge_main, buttress_angles=[(0.30, 0.26), (2.35, 0.22), (4.55, 0.25)],
        seed=2.7, has_snow=True, summit_lean=(0.11, -0.04),
    )
    ridge_sub = [1.10, 0.88, 1.06, 0.90, 1.12, 0.86]
    _build_mountain_peak_bm(
        bm, (-0.48, 0.14), height=0.58, r_scale=0.56, n_ridges=5,
        ridge_r_var=ridge_sub, buttress_angles=[(-2.4, 0.16), (0.8, 0.14)],
        seed=4.1, has_snow=False, summit_lean=(-0.08, 0.03),
    )
    return _finalize_mountain(bm, "MountainAlpineB", "mountain_alpine_b.glb", target_r=1.18)


# ---------------------------------------------------------------------------
# 2. Lean 2-Material 4-Tier Pine Tree (5 -> 2 materials via COLOR_0 tier tint!)
# ---------------------------------------------------------------------------

def _add_fluted_pine_tier(
    bm: bmesh.types.BMesh,
    y_bot: float,
    y_top: float,
    r_bot: float,
    r_top: float,
    n_lobes: int,
    phase: float,
    mat_idx: int,
    rounded_tip: bool = False,
) -> None:
    segs = n_lobes * 4  # lean pre-subsurf ring (Subsurf 1 smooths into silky flutes at -60% tris!)
    if rounded_tip:
        prof = [
            (0.06, 0.36, 0.05, 0.00),
            (0.01, 0.84, 0.14, 0.06),
            (0.06, 1.00, 0.18, 0.07),
            (0.24, 0.82, 0.14, 0.01),
            (0.54, 0.50, 0.09, 0.00),
            (0.82, 0.22, 0.03, 0.00),
            (0.95, 0.09, 0.01, 0.00),
        ]
    else:
        prof = [
            (0.08, 0.34, 0.04, 0.00),
            (0.01, 0.84, 0.15, 0.065),
            (0.07, 1.00, 0.19, 0.075),
            (0.26, 0.86, 0.15, 0.02),
            (0.60, 0.58, 0.10, 0.00),
            (1.00, r_top / max(r_bot, 1e-4), 0.02, 0.00),
        ]
    h = y_top - y_bot
    rings: List[List[bmesh.types.BMVert]] = []
    for u, r_frac, amp_frac, droop in prof:
        ring: List[bmesh.types.BMVert] = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            c = math.cos(n_lobes * (ang + phase) * 0.5)
            lobe = (abs(c) ** 0.70) * 2.0 - 1.0
            rr = r_bot * (r_frac + amp_frac * lobe)
            yy = y_bot + h * u - droop * h * max(0.0, lobe)
            ring.append(bm.verts.new(g2b(rr * math.cos(ang), yy, rr * math.sin(ang))))
        rings.append(ring)

    for j in range(len(rings) - 1):
        r0, r1 = rings[j], rings[j + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((r0[i], r1[i], r1[ni], r0[ni]))
            f.material_index = mat_idx
            f.smooth = True

    bc = bm.verts.new(g2b(0.0, y_bot + 0.08 * h, 0.0))
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new((bc, rings[0][i], rings[0][ni]))
        f.material_index = mat_idx
        f.smooth = True

    tc = bm.verts.new(g2b(0.0, y_top, 0.0))
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new((tc, rings[-1][ni], rings[-1][i]))
        f.material_index = mat_idx
        f.smooth = True


def build_pine_tree() -> Dict[str, object]:
    """
    Base Y = 0, height 1.40: ONLY 2 materials (`PineTrunk` + merged `PineFoliage`, down from 5!)
    with 4-tier emerald gradient (#338C40 -> #54BD5C) AND deep forest under-bough AO baked into COLOR_0!
    """
    reset_scene()
    mat_trunk = make_material("PineTrunk", "#7E492A", roughness=0.80)
    # Single foliage material at top-tier bright pine green (#54BD5C); lower tiers & shadows shaded via COLOR_0!
    mat_foliage = make_material("PineFoliage", "#54BD5C", roughness=0.68)

    bm = bmesh.new()
    trunk_prof = [(0.128, 0.00), (0.132, 0.025), (0.110, 0.10), (0.088, 0.22), (0.075, 0.37)]
    add_lathe_profile(bm, trunk_prof, segs=12, mat_idx=0)
    _add_fluted_pine_tier(bm, 0.23, 0.62, 0.48, 0.17, 9, 0.00, 1)
    _add_fluted_pine_tier(bm, 0.47, 0.86, 0.41, 0.15, 8, 0.34, 1)
    _add_fluted_pine_tier(bm, 0.71, 1.10, 0.33, 0.12, 7, 0.14, 1)
    _add_fluted_pine_tier(bm, 0.94, 1.40, 0.24, 0.01, 6, 0.48, 1, rounded_tip=True)

    obj = link_mesh("PineTree", bm, materials=[mat_trunk, mat_foliage], smooth=True)
    set_smooth(obj, True)
    ensure_uv_box(obj, scale=0.8)

    # Encode BOTH vertical tier emerald gradient AND under-bough crevice AO into COLOR_0!
    def pine_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            t = smoothstep(0.08, 0.30, gy)
            return lerp_rgb((1.0, 1.0, 1.0), (0.40, 0.30, 0.24), t)
        # Height-based tier tint (darker forest green at lower tiers, brighter sunlit crown at top!)
        h_t = smoothstep(0.24, 1.25, gy)
        tier_col = (lerp(0.62, 1.00, h_t), lerp(0.76, 1.00, h_t), lerp(0.68, 0.96, h_t))
        # Under-bough occlusion + tucked neck shadows under overlapping tier skirts
        under = smoothstep(0.18, -0.55, gny) * 0.78
        neck = 0.0
        for skirt_y in (0.50, 0.74, 0.96):
            neck = max(neck, math.exp(-((gy - skirt_y) / 0.075) ** 2) * smoothstep(0.32, 0.12, math.hypot(gx, gz)) * 0.82)
        ao_t = min(1.0, max(under, neck))
        return lerp_rgb(tier_col, (0.24, 0.44, 0.28), ao_t)

    bake_vertex_ao(obj, pine_ao)
    mat_pine_unified = make_material("PineTreeClay", "#FFFFFF", roughness=0.72)
    merge_materials_to_vertex_color(obj, mat_pine_unified)
    return export_glb("pine_tree.glb", has_vertex_color=True)


# ---------------------------------------------------------------------------
# 3. Painterly Cumulus Cloud Variants (cloud_puff, cloud_puff_wide, cloud_puff_tall)
# ---------------------------------------------------------------------------

def _build_cloud_variant(
    name: str,
    filename: str,
    puffs: Sequence[Tuple[float, float, float, float, float, float]],
    dims: Tuple[float, float, float],
    flatten_y: float = -0.36,
    decimate_ratio: float = 0.20,
) -> Dict[str, object]:
    """Centered plush cumulus clay cloud with warm cream-lit top & pastel periwinkle-lavender underside COLOR_0!"""
    reset_scene()
    mat_cloud = make_material("ClayCloud", "#FFFFFF", roughness=0.90, metallic=0.0)

    bm = bmesh.new()
    for cx, cy, cz, rx, ry, rz in puffs:
        add_ellipsoid(bm, (cx, cy, cz), (rx, ry, rz), u_segs=14, v_rings=9, flatten_bottom_y=flatten_y)

    obj = link_mesh(name, bm, material=mat_cloud, smooth=True)
    rem = obj.modifiers.new("VoxelRemesh", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 0.044
    rem.use_smooth_shade = True
    sm = obj.modifiers.new("ClaySmooth", "SMOOTH")
    sm.factor = 0.5
    sm.iterations = 5
    dec = obj.modifiers.new("Decimate", "DECIMATE")
    dec.ratio = decimate_ratio
    apply_modifiers(obj)

    bm2 = bmesh.new()
    bm2.from_mesh(obj.data)
    xs = [b2g(v.co)[0] for v in bm2.verts]
    ys = [b2g(v.co)[1] for v in bm2.verts]
    zs = [b2g(v.co)[2] for v in bm2.verts]
    cx0, cy0, cz0 = 0.5 * (min(xs) + max(xs)), 0.5 * (min(ys) + max(ys)), 0.5 * (min(zs) + max(zs))
    sx, sy, sz = dims[0] / (max(xs) - min(xs)), dims[1] / (max(ys) - min(ys)), dims[2] / (max(zs) - min(zs))
    for v in bm2.verts:
        gx, gy, gz = b2g(v.co)
        v.co = g2b((gx - cx0) * sx, (gy - cy0) * sy, (gz - cz0) * sz)
    bm2.normal_update()
    bm2.to_mesh(obj.data)
    bm2.free()
    set_smooth(obj, True)
    _apply_smooth_dome_uv(obj, scale=1.25)

    hy = dims[1] * 0.5
    def cloud_ao(gx, gy, gz, gnx, gny, gnz, _m):
        # Warm cream-sunlit crown fading to dreamy Wonder periwinkle-lavender underside!
        top_t = smoothstep(0.15, 0.85, gny) * 0.45
        bot_t = smoothstep(0.12, -0.78, gny) * 0.72 + (1.0 - smoothstep(-hy, -hy * 0.35, gy)) * 0.22
        crown = lerp_rgb((1.0, 1.0, 1.0), (1.0, 0.985, 0.93), top_t)[:3]
        return lerp_rgb(crown, (0.76, 0.82, 1.00), min(1.0, bot_t))

    bake_vertex_ao(obj, cloud_ao)
    return export_glb(filename, has_vertex_color=True)


def build_cloud_puff() -> Dict[str, object]:
    """Centered 2.35 x 1.00 x 0.96 plush 9-lobe cumulus clay cloud."""
    return _build_cloud_variant(
        "CloudPuff",
        "cloud_puff.glb",
        [
            ( 0.00,  0.22,  0.00, 0.50, 0.50, 0.44),
            ( 0.32,  0.28, -0.12, 0.32, 0.32, 0.32),
            (-0.46,  0.06,  0.04, 0.40, 0.38, 0.38),
            ( 0.48,  0.07, -0.02, 0.40, 0.38, 0.38),
            (-0.88, -0.11,  0.02, 0.32, 0.26, 0.30),
            ( 0.89, -0.10,  0.02, 0.32, 0.27, 0.30),
            ( 0.20, -0.11,  0.26, 0.37, 0.27, 0.30),
            (-0.30, -0.10,  0.24, 0.35, 0.26, 0.29),
            (-0.12, -0.05, -0.25, 0.38, 0.30, 0.30),
        ],
        dims=(2.35, 1.00, 0.96),
        decimate_ratio=0.20,
    )


def build_cloud_puff_wide() -> Dict[str, object]:
    """NEW P1 asymmetric sweeping wide horizon cumulus bank (3.10 x 0.88 x 0.92)."""
    return _build_cloud_variant(
        "CloudPuffWide",
        "cloud_puff_wide.glb",
        [
            (-0.35,  0.18,  0.00, 0.48, 0.42, 0.42),
            ( 0.22,  0.10,  0.05, 0.44, 0.35, 0.38),
            (-0.92,  0.00, -0.03, 0.42, 0.32, 0.36),
            ( 0.78, -0.04,  0.02, 0.40, 0.29, 0.35),
            (-1.38, -0.12,  0.00, 0.30, 0.22, 0.28),
            ( 1.24, -0.13, -0.02, 0.28, 0.21, 0.27),
            (-0.10, -0.08,  0.22, 0.42, 0.26, 0.28),
            (-0.62, -0.08, -0.20, 0.40, 0.26, 0.28),
        ],
        dims=(3.10, 0.88, 0.92),
        flatten_y=-0.32,
        decimate_ratio=0.17,
    )


def build_cloud_puff_tall() -> Dict[str, object]:
    """NEW P1 storybook towering puffy cumulus crown (1.88 x 1.28 x 0.98)."""
    return _build_cloud_variant(
        "CloudPuffTall",
        "cloud_puff_tall.glb",
        [
            ( 0.08,  0.42,  0.00, 0.46, 0.48, 0.42),
            (-0.34,  0.18,  0.06, 0.42, 0.40, 0.38),
            ( 0.44,  0.08, -0.04, 0.40, 0.36, 0.36),
            (-0.68, -0.14,  0.02, 0.34, 0.28, 0.32),
            ( 0.70, -0.16,  0.02, 0.32, 0.26, 0.30),
            ( 0.02, -0.14,  0.24, 0.40, 0.30, 0.30),
            (-0.08, -0.06, -0.24, 0.42, 0.34, 0.32),
        ],
        dims=(1.88, 1.28, 0.98),
        flatten_y=-0.38,
        decimate_ratio=0.18,
    )


# ---------------------------------------------------------------------------
# 4. Wonder Broadleaf Tree, Striped Hill Mound & Mossy Stone Arch (NEW P0/P1!)
# ---------------------------------------------------------------------------

def build_tree_round_canopy() -> Dict[str, object]:
    """
    NEW P0 Mario Wonder broadleaf storybook tree (base Y = 0, H = 1.44, 2 mats, matte, COLOR_0):
    Curved warm-bark cedar trunk with side bough stub + lush 7-lobe swirling sunlit-lime-to-emerald canopy!
    """
    reset_scene()
    mat_trunk = make_material("RoundTreeTrunk", "#8B5230", roughness=0.78)
    mat_canopy = make_material("RoundTreeCanopy", "#64CA48", roughness=0.64)

    bm = bmesh.new()
    # 1. Organic curved tapered trunk + cute side stub bough
    trunk_pts = [
        Vector((0.00, 0.00, 0.00)),
        Vector((0.01, 0.16, 0.00)),
        Vector((-0.02, 0.36, 0.01)),
        Vector((0.01, 0.58, 0.00)),
        Vector((0.02, 0.74, 0.00)),
    ]
    add_tube_along_points(bm, trunk_pts, [0.135, 0.105, 0.088, 0.076, 0.064], ring_segs=10, cap_ends=True, mat_idx=0)
    # Cute forked side stub at Y ~ 0.42
    stub_pts = [Vector((-0.01, 0.40, 0.00)), Vector((-0.11, 0.48, 0.03)), Vector((-0.17, 0.55, 0.04))]
    add_tube_along_points(bm, stub_pts, [0.056, 0.044, 0.034], ring_segs=8, cap_ends=True, mat_idx=0)

    # 2. Lush 7-lobe swirling pillowy broadleaf canopy (lean ellipsoid cluster, ~1.5K tris!)
    canopy_lobes = [
        ( 0.02, 1.06,  0.00, 0.38, 0.36, 0.35),  # grand sunlit crown center
        (-0.28, 0.90,  0.10, 0.31, 0.27, 0.28),  # front-left cheek puff
        ( 0.30, 0.92,  0.08, 0.30, 0.27, 0.28),  # front-right cheek puff
        ( 0.00, 0.84,  0.26, 0.29, 0.24, 0.24),  # cozy front belly puff
        (-0.22, 0.94, -0.18, 0.28, 0.26, 0.26),  # rear-left shoulder
        ( 0.24, 0.96, -0.16, 0.28, 0.26, 0.26),  # rear-right shoulder
        (-0.08, 1.24,  0.04, 0.24, 0.20, 0.22),  # playful top sprout puff!
    ]
    for cx, cy, cz, rx, ry, rz in canopy_lobes:
        add_ellipsoid(bm, (cx, cy, cz), (rx, ry, rz), u_segs=10, v_rings=7, mat_idx=1)

    obj = link_mesh("TreeRoundCanopy", bm, materials=[mat_trunk, mat_canopy], smooth=True)
    ensure_uv_box(obj, scale=1.1)
    # Smooth continuous distortion-free UV0 across all canopy lobes for felt_wool binding!
    _apply_smooth_dome_uv(obj, scale=1.35, only_mat_idx=1)

    def tree_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            # Ground anchor + under-canopy trunk shade
            g_sh = (1.0 - smoothstep(0.0, 0.14, gy)) * 0.42
            top_sh = smoothstep(0.46, 0.72, gy) * 0.65
            return lerp_rgb((1.0, 0.98, 0.94), (0.38, 0.24, 0.16), min(1.0, g_sh + top_sh))
        # Sunlit warm yellow-lime crown -> rich Wonder teal-emerald under-shadow!
        crown_t = smoothstep(0.92, 1.38, gy) * 0.55 + smoothstep(0.20, 0.90, gny) * 0.45
        under_t = smoothstep(0.22, -0.68, gny) * 0.78 + (1.0 - smoothstep(0.62, 0.96, gy)) * 0.35
        hi = lerp_rgb((0.92, 1.00, 0.86), (1.00, 1.00, 0.72), min(1.0, crown_t))[:3]
        return lerp_rgb(hi, (0.24, 0.56, 0.36), min(1.0, under_t))

    bake_vertex_ao(obj, tree_ao)
    mat_tree_unified = make_material("RoundTreeClay", "#FFFFFF", roughness=0.68)
    merge_materials_to_vertex_color(obj, mat_tree_unified)
    return export_glb("tree_round_canopy.glb", has_vertex_color=True)


def build_hill_mound_striped() -> Dict[str, object]:
    """
    Wonder Art Pass 2 iconic high-res smooth striped hillside mound (`hill_mound_striped.glb`):
    Base Y = 0, H = 1.25, W = 1.78, 1 mat, matte — crisp alternating warm-mint / lush-sage vertical
    scalloped stripes, soft sunlit crown lift, and cool-teal valley-mist base fade in COLOR_0!
    """
    reset_scene()
    mat_hill = make_material("WonderHillMound", "#E6F8E2", roughness=0.68)

    bm = bmesh.new()
    n_stripes = 12
    segs = n_stripes * 4  # 48 cols -> ultra-silky scalloped Wonder dome!
    rings_t = [0.00, 0.08, 0.18, 0.30, 0.42, 0.54, 0.65, 0.75, 0.84, 0.91, 0.96, 0.99]
    rings: List[List[bmesh.types.BMVert]] = []

    for t in rings_t:
        # Plump rounded Mario Wonder smooth parabola-dome silhouette
        r_base = math.sqrt(max(0.0, 1.0 - (t ** 2.25)))
        gy = 1.25 * (t ** 0.94)
        flute_env = math.sin(math.pi * t) * (1.0 - 0.30 * t)
        ring: List[bmesh.types.BMVert] = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            # Crisp rounded vertical pillow-flute scallops
            flute = 0.028 * math.cos(n_stripes * ang) * flute_env
            rx = (0.89 + flute) * r_base
            rz = (0.64 + flute * 0.8) * r_base
            ring.append(bm.verts.new(g2b(rx * math.cos(ang), gy, rz * math.sin(ang))))
        rings.append(ring)

    for j in range(len(rings) - 1):
        r0, r1 = rings[j], rings[j + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((r0[i], r1[i], r1[ni], r0[ni]))
            f.material_index = 0
            f.smooth = True

    apex = bm.verts.new(g2b(0.0, 1.25, 0.0))
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new((apex, rings[-1][ni], rings[-1][i]))
        f.material_index = 0
        f.smooth = True

    bot_c = bm.verts.new(g2b(0.0, 0.0, 0.0))
    for i in range(segs):
        ni = (i + 1) % segs
        f = bm.faces.new((bot_c, rings[0][i], rings[0][ni]))
        f.material_index = 0
        f.smooth = False

    obj = link_mesh("HillMoundStriped", bm, material=mat_hill, smooth=True)
    _apply_geodesic_dome_uv(obj, scale=1.35)

    c_mint = hex_to_linear("#96EE72")[:3]
    c_sage = hex_to_linear("#4BB458")[:3]
    c_crown = hex_to_linear("#C4FA8A")[:3]
    c_teal_base = hex_to_linear("#449C90")[:3]

    def hill_ao(gx, gy, gz, gnx, gny, gnz, _m):
        ang = math.atan2(gz, gx)
        # Crisp alternating warm-mint / lush-sage vertical stripes softening cleanly at crown!
        stripe_env = smoothstep(1.23, 0.90, gy)
        wave = 0.5 + 0.5 * math.cos(n_stripes * ang)
        # Sharpen slightly into clean painterly Wonder stripes without hard aliasing
        stripe = smoothstep(0.28, 0.72, wave) * stripe_env + 0.5 * (1.0 - stripe_env)
        col = lerp_rgb(c_sage, c_mint, stripe)[:3]
        # Warm sunlit crown lift
        crown_t = smoothstep(0.82, 1.24, gy) * 0.55
        col = lerp_rgb(col, c_crown, crown_t)[:3]
        # Dreamy cool-teal valley-mist fade toward base
        base_f = (1.0 - smoothstep(0.0, 0.44, gy)) * 0.45
        return lerp_rgb(col, c_teal_base, base_f)

    bake_vertex_ao(obj, hill_ao)
    return export_glb("hill_mound_striped.glb", has_vertex_color=True)


def build_stone_arch() -> Dict[str, object]:
    """
    Art Pass 5 mossy carved limestone storybook viaduct arch (base Y = 0, H = 1.48, span X in [-0.88, +0.88]):
    1 consolidated material (`MossyArchStone`), matte, beveled voussoirs + proud keystone + sculpted moss pillows
    + graceful trailing sculpted ivy vines & sunlit miniature leaf clusters baked cleanly in COLOR_0 (< 2,400 tris)!
    """
    reset_scene()
    mat_stone = make_material("MossyArchStone", "#EFE8D6", roughness=0.80)
    # Temporary semantic tag materials for crisp zero-bleed COLOR_0 baking, collapsed back to 1 material before export!
    mat_moss = make_material("_ArchMossTag", "#68B844", roughness=0.80)
    mat_vine = make_material("_ArchVineTag", "#467A2C", roughness=0.80)
    mat_leaf = make_material("_ArchLeafTag", "#78CC46", roughness=0.80)
    all_mats = [mat_stone, mat_moss, mat_vine, mat_leaf]
    parts: List[bpy.types.Object] = []

    def add_bevel_box(name: str, center_g: Tuple[float, float, float], size_g: Tuple[float, float, float], rot_z_g: float = 0.0, bw: float = 0.024) -> None:
        bm_b = bmesh.new()
        sx, sy, sz = size_g
        bmesh.ops.create_cube(bm_b, size=1.0, matrix=Matrix.Diagonal((sx, sz, sy, 1.0)))
        o = link_mesh(name, bm_b, materials=all_mats, smooth=True)
        bev = o.modifiers.new("Bevel", "BEVEL")
        bev.width = bw
        bev.segments = 2
        apply_modifiers(o)
        o.location = g2b(*center_g)
        # glTF Z rotation == Blender -Y rotation
        o.rotation_euler = (0.0, -rot_z_g, 0.0)
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        o.select_set(False)
        set_smooth(o, True)
        parts.append(o)

    # 1. Left & right stepped limestone piers (Y in [0.0, 0.78])
    for side in (-1.0, 1.0):
        px = side * 0.68
        add_bevel_box(f"Plinth_{side}", (px, 0.09, 0.0), (0.40, 0.18, 0.56), bw=0.026)
        add_bevel_box(f"Pier_{side}",   (px, 0.46, 0.0), (0.31, 0.60, 0.46), bw=0.024)
        add_bevel_box(f"Cap_{side}",    (px, 0.79, 0.0), (0.38, 0.11, 0.54), bw=0.022)

    # 2. 9 sculpted beveled stone voussoirs forming a classic rounded arch (center Y = 0.78, R = 0.68)
    n_v = 9
    for i in range(n_v):
        u = i / (n_v - 1)
        ang = lerp(math.radians(168.0), math.radians(12.0), u)  # left to right across top!
        is_key = (i == n_v // 2)
        r_mid = 0.69 if not is_key else 0.72
        vx = r_mid * math.cos(ang)
        vy = 0.74 + r_mid * math.sin(ang)
        w_blk = 0.23 if is_key else 0.21
        h_blk = 0.30 if is_key else 0.24
        d_blk = 0.50 if is_key else 0.44
        add_bevel_box(f"Voussoir_{i}", (vx, vy, 0.0), (w_blk, h_blk, d_blk), rot_z_g=(ang - math.pi * 0.5), bw=0.024)

    # 3. Three chunky mossy cushion puffs perched on arch shoulders & crown (lean 8x5 topology)
    bm_m = bmesh.new()
    for mx, my, mz, rx, ry, rz in [
        (-0.56, 1.18,  0.04, 0.18, 0.11, 0.22),
        (-0.36, 1.32, -0.02, 0.15, 0.09, 0.19),
        ( 0.48, 1.24,  0.05, 0.16, 0.10, 0.21),
    ]:
        add_ellipsoid(bm_m, (mx, my, mz), (rx, ry, rz), u_segs=8, v_rings=5, mat_idx=1)

    # 4. Art Pass 5: Delicate sculpted trailing ivy vines & miniature sunlit leaf clusters draping the voussoirs!
    def add_sculpted_ivy_leaf(
        bm: bmesh.types.BMesh,
        origin_g: Tuple[float, float, float],
        dir_g: Tuple[float, float, float],
        length: float,
        width: float,
        thick: float = 0.011,
        roll: float = 0.0,
    ) -> None:
        """Crisp 6-vert, 8-tri sculpted 3D double-sided teardrop ivy leaf (zero back-face holes!)."""
        o = Vector(origin_g)
        fwd = Vector(dir_g)
        fwd = fwd.normalized() if fwd.length > 1e-6 else Vector((0.0, -1.0, 0.2)).normalized()
        out_ref = Vector((0.0, 0.0, 1.0))
        if abs(fwd.dot(out_ref)) > 0.92:
            out_ref = Vector((0.0, 1.0, 0.0))
        side = fwd.cross(out_ref).normalized()
        up = side.cross(fwd).normalized()
        if abs(roll) > 1e-4:
            rot_r = Matrix.Rotation(roll, 3, fwd)
            side = (rot_r @ side).normalized()
            up = (rot_r @ up).normalized()

        # Slightly cupped Pixar-style miniature ivy leaf silhouette
        p_base = o
        p_tip = o + fwd * length - up * (length * 0.10)
        p_left = o + fwd * (length * 0.40) - side * (width * 0.52) + up * (thick * 0.25)
        p_right = o + fwd * (length * 0.40) + side * (width * 0.52) + up * (thick * 0.25)
        p_top = o + fwd * (length * 0.44) + up * thick
        p_bot = o + fwd * (length * 0.44) - up * (thick * 0.72)

        v_base = bm.verts.new(g2b(*p_base))
        v_tip = bm.verts.new(g2b(*p_tip))
        v_left = bm.verts.new(g2b(*p_left))
        v_right = bm.verts.new(g2b(*p_right))
        v_top = bm.verts.new(g2b(*p_top))
        v_bot = bm.verts.new(g2b(*p_bot))

        for tri in (
            (v_base, v_right, v_top),
            (v_top, v_right, v_tip),
            (v_base, v_top, v_left),
            (v_left, v_top, v_tip),
            (v_base, v_bot, v_right),
            (v_right, v_bot, v_tip),
            (v_base, v_left, v_bot),
            (v_bot, v_left, v_tip),
        ):
            f = bm.faces.new(tri)
            f.material_index = 3
            f.smooth = True

    # Three graceful trailing ivy runners hugging the front (+Z) & upper shoulders of the arch
    ivy_runners = [
        # (points_gltf, radii)
        (
            [
                Vector((-0.26, 1.41, 0.22)),
                Vector((-0.44, 1.32, 0.25)),
                Vector((-0.58, 1.16, 0.25)),
                Vector((-0.66, 0.96, 0.25)),
                Vector((-0.68, 0.78, 0.27)),
                Vector((-0.62, 0.62, 0.26)),
            ],
            [0.015, 0.014, 0.013, 0.011, 0.010, 0.006],
        ),
        # Delicate inner-left trailing tendril hanging gracefully off the carved voussoir intrados
        (
            [
                Vector((-0.48, 1.20, 0.24)),
                Vector((-0.43, 1.04, 0.24)),
                Vector((-0.38, 0.89, 0.23)),
                Vector((-0.41, 0.75, 0.22)),
            ],
            [0.012, 0.010, 0.008, 0.005],
        ),
        # Right-crown sweeping garland draping over keystone shoulder & right voussoirs
        (
            [
                Vector(( 0.10, 1.45, 0.24)),
                Vector(( 0.30, 1.38, 0.25)),
                Vector(( 0.49, 1.24, 0.25)),
                Vector(( 0.63, 1.05, 0.25)),
                Vector(( 0.67, 0.84, 0.26)),
            ],
            [0.014, 0.013, 0.012, 0.010, 0.006],
        ),
    ]
    for pts, rads in ivy_runners:
        add_tube_along_points(bm_m, pts, rads, ring_segs=4, closed_loop=False, cap_ends=True, mat_idx=2)

    # Clustered miniature ivy leaves perched along the runners & moss crowns (26 leaves = 208 tris)
    ivy_leaves = [
        # Left cascading runner clusters
        ((-0.32, 1.38, 0.24), (-0.7,  0.5, 0.4), 0.115, 0.088,  0.25),
        ((-0.39, 1.34, 0.25), ( 0.3, -0.8, 0.5), 0.105, 0.082, -0.30),
        ((-0.49, 1.26, 0.26), (-0.8, -0.4, 0.4), 0.120, 0.092,  0.20),
        ((-0.54, 1.20, 0.26), ( 0.4, -0.7, 0.5), 0.100, 0.078, -0.35),
        ((-0.61, 1.09, 0.26), (-0.6, -0.6, 0.5), 0.115, 0.086,  0.30),
        ((-0.65, 1.01, 0.26), ( 0.5, -0.7, 0.5), 0.105, 0.082, -0.25),
        ((-0.68, 0.90, 0.26), (-0.7, -0.5, 0.4), 0.110, 0.084,  0.18),
        ((-0.67, 0.80, 0.28), ( 0.4, -0.8, 0.5), 0.102, 0.080, -0.28),
        ((-0.65, 0.70, 0.27), (-0.5, -0.8, 0.4), 0.095, 0.074,  0.22),
        ((-0.61, 0.62, 0.26), ( 0.2, -0.9, 0.4), 0.088, 0.068, -0.15),
        # Inner-left draping tendril leaves (super readable against sky in the arch opening!)
        ((-0.46, 1.13, 0.25), ( 0.7, -0.5, 0.4), 0.105, 0.082, -0.20),
        ((-0.42, 1.02, 0.25), (-0.5, -0.7, 0.5), 0.098, 0.076,  0.30),
        ((-0.39, 0.92, 0.24), ( 0.6, -0.6, 0.4), 0.095, 0.074, -0.25),
        ((-0.40, 0.82, 0.23), (-0.4, -0.8, 0.4), 0.090, 0.070,  0.20),
        ((-0.41, 0.74, 0.22), ( 0.1, -0.9, 0.3), 0.082, 0.064, -0.10),
        # Keystone & right-crown sweeping garland clusters
        (( 0.08, 1.46, 0.25), (-0.4,  0.6, 0.5), 0.108, 0.084,  0.25),
        (( 0.18, 1.43, 0.26), ( 0.5,  0.5, 0.5), 0.112, 0.086, -0.20),
        (( 0.26, 1.39, 0.26), (-0.3, -0.8, 0.5), 0.105, 0.082,  0.30),
        (( 0.38, 1.33, 0.26), ( 0.7,  0.3, 0.5), 0.118, 0.090, -0.28),
        (( 0.46, 1.26, 0.26), (-0.4, -0.7, 0.5), 0.108, 0.084,  0.22),
        (( 0.54, 1.18, 0.26), ( 0.7, -0.4, 0.5), 0.114, 0.088, -0.25),
        (( 0.60, 1.09, 0.26), (-0.5, -0.7, 0.4), 0.102, 0.080,  0.28),
        (( 0.65, 0.99, 0.26), ( 0.6, -0.6, 0.4), 0.104, 0.080, -0.22),
        (( 0.67, 0.90, 0.27), (-0.4, -0.8, 0.4), 0.094, 0.074,  0.20),
        (( 0.66, 0.82, 0.26), ( 0.3, -0.9, 0.4), 0.086, 0.066, -0.18),
        # Crown moss accent leaf peeking over left shoulder
        ((-0.20, 1.42, 0.23), ( 0.3,  0.7, 0.5), 0.102, 0.080, -0.20),
    ]
    for origin_g, dir_g, l_len, l_w, l_roll in ivy_leaves:
        add_sculpted_ivy_leaf(bm_m, origin_g, dir_g, l_len, l_w, thick=0.012, roll=l_roll)

    parts.append(link_mesh("ArchMossAndIvy", bm_m, materials=all_mats, smooth=True))

    obj = join_objects(parts, "StoneArch")
    # Clamp strictly grounded at Y = 0
    bm_fix = bmesh.new()
    bm_fix.from_mesh(obj.data)
    min_y = min(b2g(v.co)[1] for v in bm_fix.verts)
    if abs(min_y) > 1e-4:
        for v in bm_fix.verts:
            gx, gy, gz = b2g(v.co)
            v.co = g2b(gx, gy - min_y, gz)
        bm_fix.to_mesh(obj.data)
    bm_fix.free()
    ensure_uv_box(obj, scale=0.8)

    def arch_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 3:
            # Sunlit miniature ivy leaves: bright golden-chartreuse upper tips -> rich emerald leaf shade!
            sun_t = smoothstep(-0.35, 0.65, gny * 0.72 + gnz * 0.38)
            var_t = 0.5 + 0.5 * math.sin(gx * 17.0 + gy * 13.0)
            hi_leaf = lerp_rgb((0.46, 0.90, 0.24), (0.64, 0.96, 0.28), var_t)[:3]
            lo_leaf = (0.18, 0.50, 0.15)
            return lerp_rgb(lo_leaf, hi_leaf, sun_t)
        if midx == 2:
            # Woody olive-emerald trailing ivy stems
            sun_t = smoothstep(-0.4, 0.6, gny * 0.6 + gnz * 0.4)
            return lerp_rgb((0.16, 0.36, 0.12), (0.34, 0.64, 0.20), sun_t)
        if midx == 1:
            # Plush mossy shoulder cushions
            sun_t = smoothstep(-0.4, 0.7, gny)
            return lerp_rgb((0.24, 0.52, 0.20), (0.48, 0.84, 0.32), sun_t)

        # Carved limestone voussoirs & stepped piers: warm sunlit ivory -> cool vault shadow + moss-kissed crown!
        moss_blobs = max(
            1.0 - smoothstep(0.10, 0.23, math.hypot(gx + 0.56, gy - 1.18)),
            1.0 - smoothstep(0.08, 0.19, math.hypot(gx + 0.36, gy - 1.32)),
            1.0 - smoothstep(0.08, 0.21, math.hypot(gx - 0.48, gy - 1.24)),
        )
        moss_t = min(0.85, max(moss_blobs * 0.75, smoothstep(1.24, 1.44, gy) * smoothstep(0.40, 0.88, gny) * 0.58))
        under_arch = smoothstep(0.15, -0.75, gny) * 0.54
        base_sh = (1.0 - smoothstep(0.0, 0.22, gy)) * 0.40
        # Subtle warm/cool block-to-block limestone carving variation
        blk_var = 0.045 * math.sin(gx * 7.5 + gy * 5.2)
        hi_stone = (min(1.0, 0.99 + blk_var), min(1.0, 0.96 + blk_var * 0.7), min(1.0, 0.89 - blk_var * 0.5))
        stone_col = lerp_rgb(hi_stone, (0.54, 0.52, 0.48), min(1.0, under_arch + base_sh))[:3]
        moss_col = lerp_rgb((0.46, 0.78, 0.32), (0.24, 0.52, 0.20), smoothstep(0.4, -0.4, gny))[:3]
        return lerp_rgb(stone_col, moss_col, moss_t)

    bake_vertex_ao(obj, arch_ao)
    # Collapse cleanly to the sole canonical material `MossyArchStone` (+0 draw calls!)
    mesh = obj.data
    for poly in mesh.polygons:
        poly.material_index = 0
    mesh.materials.clear()
    mesh.materials.append(mat_stone)
    return export_glb("stone_arch.glb", has_vertex_color=True)


# ---------------------------------------------------------------------------
# 5. Living Setpieces: waterwheel.glb (3->2 mats, `Spin`), butterfly.glb, lilypad.glb
# ---------------------------------------------------------------------------

def build_waterwheel() -> Dict[str, object]:
    """
    Rustic timber & iron waterwheel (centered at axle (0,0,0), diameter 1.69, depth 0.72, XY plane)
    with baked `Spin` NLA clip! Consolidated 3 -> 2 materials (`WaterwheelWood` + `WaterwheelIron`)
    via COLOR_0 tinting darker chestnut spokes/rim vs golden-honey cedar paddles!
    """
    reset_scene()
    mat_wood = make_material("WaterwheelWood", "#DFBA92", roughness=0.66)
    mat_iron = make_material("WaterwheelIron", "#4A5668", roughness=0.36, metallic=0.78)

    parts: List[bpy.types.Object] = []
    bm = bmesh.new()

    hub_prof = [(0.18, -0.30), (0.21, -0.27), (0.21, 0.27), (0.18, 0.30)]
    add_lathe_profile(bm, hub_prof, segs=18, rot_euler_gltf=(math.pi * 0.5, 0.0, 0.0), mat_idx=0)
    for rz in (-0.23, 0.23):
        ring_p = [(0.218, rz - 0.025), (0.228, rz - 0.02), (0.228, rz + 0.02), (0.218, rz + 0.025)]
        add_lathe_profile(bm, ring_p, segs=18, rot_euler_gltf=(math.pi * 0.5, 0.0, 0.0), mat_idx=1)
    axle_p = [(0.08, -0.36), (0.095, -0.34), (0.095, 0.34), (0.08, 0.36)]
    add_lathe_profile(bm, axle_p, segs=14, rot_euler_gltf=(math.pi * 0.5, 0.0, 0.0), mat_idx=1)

    for rim_z in (-0.20, 0.20):
        pts, rads = [], []
        for k in range(32):
            th = 2.0 * math.pi * k / 32
            pts.append(Vector((0.72 * math.cos(th), 0.72 * math.sin(th), rim_z)))
            rads.append(0.056)
        add_tube_along_points(bm, pts, rads, ring_segs=8, closed_loop=True, cap_ends=False, mat_idx=0, scale_x_z=(1.15, 0.75))

    for k in range(8):
        th = 2.0 * math.pi * k / 8
        c, s = math.cos(th), math.sin(th)
        for sz in (-0.18, 0.18):
            pts = [Vector((0.18 * c, 0.18 * s, sz)), Vector((0.72 * c, 0.72 * s, sz))]
            add_tube_along_points(bm, pts, [0.040, 0.036], ring_segs=6, mat_idx=0)

    obj_frame = link_mesh("WheelFrame", bm, materials=[mat_wood, mat_iron], smooth=True)
    # Map timber hub, rims & spokes (mat 0) cleanly into BR Cedar quadrant (u[0.53..0.97], v[0.03..0.47])
    bm_f_uv = bmesh.new()
    bm_f_uv.from_mesh(obj_frame.data)
    uv_f = bm_f_uv.loops.layers.uv.verify()
    bm_f_uv.normal_update()
    for face in bm_f_uv.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if face.material_index == 0:
                if az >= ax and az >= ay:
                    u_three = 0.53 + 0.44 * _clamp01((gx + 0.80) / 1.60)
                    v_three = 0.03 + 0.44 * _clamp01((gy + 0.80) / 1.60)
                elif ax >= ay:
                    u_three = 0.53 + 0.44 * _clamp01((gy + 0.80) / 1.60)
                    v_three = 0.03 + 0.44 * _clamp01((gz + 0.36) / 0.72)
                else:
                    u_three = 0.53 + 0.44 * _clamp01((gx + 0.80) / 1.60)
                    v_three = 0.03 + 0.44 * _clamp01((gz + 0.36) / 0.72)
                loop[uv_f].uv = (u_three, 1.0 - v_three)
            else:
                u_three = _clamp01((gx + 0.40) / 0.80)
                v_three = _clamp01((gz + 0.40) / 0.80)
                loop[uv_f].uv = (u_three, 1.0 - v_three)
    bm_f_uv.to_mesh(obj_frame.data)
    bm_f_uv.free()
    parts.append(obj_frame)

    for k in range(8):
        th = 2.0 * math.pi * k / 8 + math.pi / 8
        bm_p = bmesh.new()
        bmesh.ops.create_cube(bm_p, size=1.0, matrix=Matrix.Diagonal((0.32, 0.50, 0.065, 1.0)))
        o_p = link_mesh(f"Paddle_{k}", bm_p, materials=[mat_wood, mat_iron], smooth=True)
        bev = o_p.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.014
        bev.segments = 2
        apply_modifiers(o_p)
        set_smooth(o_p, True)
        # Assign local paddle-aligned BR Cedar quadrant UVs (u[0.53..0.97], v[0.03..0.47]) BEFORE rotating!
        bm_p_uv = bmesh.new()
        bm_p_uv.from_mesh(o_p.data)
        uv_p = bm_p_uv.loops.layers.uv.verify()
        bm_p_uv.normal_update()
        for face in bm_p_uv.faces:
            gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
            ax, ay, az = abs(gnx), abs(gny), abs(gnz)
            for loop in face.loops:
                lx, ly, lz = b2g(loop.vert.co)
                if ay >= ax and ay >= az:
                    # Broad paddle face: align cedar planks along paddle span (Z in [-0.25..0.25])
                    u_three = 0.53 + 0.44 * _clamp01((lz + 0.25) / 0.50)
                    v_three = 0.03 + 0.44 * _clamp01((lx + 0.16) / 0.32)
                elif ax >= az:
                    u_three = 0.53 + 0.44 * _clamp01((lz + 0.25) / 0.50)
                    v_three = 0.03 + 0.44 * _clamp01((ly + 0.04) / 0.08)
                else:
                    u_three = 0.53 + 0.44 * _clamp01((lx + 0.16) / 0.32)
                    v_three = 0.03 + 0.44 * _clamp01((ly + 0.04) / 0.08)
                loop[uv_p].uv = (u_three, 1.0 - v_three)
        bm_p_uv.to_mesh(o_p.data)
        bm_p_uv.free()

        c, s = math.cos(th), math.sin(th)
        o_p.location = g2b(0.74 * c, 0.74 * s, 0.0)
        o_p.rotation_euler = (0.0, -(th + 0.18), 0.0)
        bpy.context.view_layer.objects.active = o_p
        o_p.select_set(True)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        o_p.select_set(False)
        parts.append(o_p)

    obj = join_objects(parts, "Waterwheel")

    def wheel_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 1:
            return (1.0, 1.0, 1.0, 1.0)
        r = math.hypot(gx, gy)
        # Paddles span mid-Z (|gz| < 0.16) and outer rim (r > 0.76); frame sits near |gz| ~ 0.20 & inner hub
        is_paddle = smoothstep(0.60, 0.77, r) * (1.0 - smoothstep(0.14, 0.26, abs(gz)) * smoothstep(0.76, 0.68, r))
        base_col = lerp_rgb((0.64, 0.44, 0.30), (0.86, 0.60, 0.38), is_paddle)[:3]
        hub_sh = (1.0 - smoothstep(0.18, 0.38, r)) * 0.42
        rim_sh = math.exp(-((r - 0.72) / 0.10) ** 2) * 0.22
        return lerp_rgb(base_col, (0.30, 0.20, 0.13), min(1.0, hub_sh + rim_sh))

    bake_vertex_ao(obj, wheel_ao)

    push_object_nla_clip(
        obj,
        "Spin",
        [
            (1,  None, (0.0, 0.0, 0.0), None),
            (24, None, (0.0, math.pi * 0.5, 0.0), None),
            (46, None, (0.0, math.pi, 0.0), None),
            (69, None, (0.0, math.pi * 1.5, 0.0), None),
            (91, None, (0.0, math.pi * 2.0, 0.0), None),
        ],
        interpolation="LINEAR",
    )
    return export_glb("waterwheel.glb", has_animations=True, has_vertex_color=True)


def build_butterfly() -> Dict[str, object]:
    """
    NEW adorable miniature toy butterfly (centered at (0,0,0), wingspan 0.28, faces +X)
    with rigged WingL / WingR bones and looping 12-frame `Flutter` NLA clip!
    """
    reset_scene()
    mat_body = make_material("ButterflyBody", "#5A3E2B", roughness=0.58)
    mat_wing = make_material("ButterflyWing", "#FFE066", roughness=0.34, coat_weight=0.25)
    mat_tip = make_material("ButterflyTip", "#FF8466", roughness=0.32, coat_weight=0.25)

    # Body + antennae
    bm_b = bmesh.new()
    add_ellipsoid(bm_b, (0.00, 0.00, 0.0), (0.068, 0.020, 0.020), u_segs=12, v_rings=8, mat_idx=0)
    add_ellipsoid(bm_b, (0.062, 0.008, 0.0), (0.022, 0.020, 0.020), u_segs=10, v_rings=6, mat_idx=0)
    for sz in (-1.0, 1.0):
        pts = [Vector((0.072, 0.016, sz * 0.008)), Vector((0.095, 0.036, sz * 0.024)), Vector((0.106, 0.042, sz * 0.032))]
        add_tube_along_points(bm_b, pts, [0.004, 0.003, 0.0055], ring_segs=6, mat_idx=0)
    obj_body = link_mesh("Body", bm_b, material=mat_body, smooth=True)
    ensure_uv_box(obj_body, scale=4.0)

    def make_wing(side_z: float, name: str) -> bpy.types.Object:
        bm_w = bmesh.new()
        # Forewing (plump sculpted rounded teardrop extending along side_z)
        add_ellipsoid(bm_w, (0.022, 0.005, side_z * 0.075), (0.056, 0.007, 0.072), (0.0, -side_z * 0.22, 0.0), 14, 6, 0)
        # Cute coral accent spot near forewing tip
        add_ellipsoid(bm_w, (0.038, 0.007, side_z * 0.108), (0.026, 0.008, 0.026), (0.0, 0.0, 0.0), 10, 6, 1)
        # Hindwing (rounder smaller lobe behind)
        add_ellipsoid(bm_w, (-0.042, -0.002, side_z * 0.052), (0.042, 0.006, 0.048), (0.0, side_z * 0.20, 0.0), 12, 6, 0)
        o = link_mesh(name, bm_w, materials=[mat_wing, mat_tip], smooth=True)
        ensure_uv_box(o, scale=4.0)
        mat_wing_unified = make_material(f"ButterflyWingUnified_{name}", "#FFFFFF", roughness=0.33, coat_weight=0.25)
        merge_materials_to_vertex_color(o, mat_wing_unified)
        return o

    obj_wl = make_wing(-1.0, "WingL")
    obj_wr = make_wing(1.0, "WingR")

    # Armature with Root, WingL, WingR bones (bone-parented regular meshes -> works with .clone() & SkeletonUtils.clone()!)
    arm_data = bpy.data.armatures.new("ButterflyRig")
    arm_obj = bpy.data.objects.new("ButterflyRig", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    b_root = arm_data.edit_bones.new("Root")
    b_root.head = g2b(0.0, 0.0, 0.0)
    b_root.tail = g2b(0.05, 0.0, 0.0)

    b_wl = arm_data.edit_bones.new("WingLBone")
    b_wl.head = g2b(0.0, 0.0, -0.012)
    b_wl.tail = g2b(0.0, 0.0, -0.10)
    b_wl.parent = b_root

    b_wr = arm_data.edit_bones.new("WingRBone")
    b_wr.head = g2b(0.0, 0.0, 0.012)
    b_wr.tail = g2b(0.0, 0.0, 0.10)
    b_wr.parent = b_root

    bpy.ops.object.mode_set(mode="OBJECT")

    def bind(child: bpy.types.Object, bname: str, blen: float) -> None:
        child.parent = arm_obj
        child.parent_type = "BONE"
        child.parent_bone = bname
        tail_mat = arm_obj.matrix_world @ arm_obj.pose.bones[bname].matrix @ Matrix.Translation((0.0, blen, 0.0))
        child.matrix_parent_inverse = tail_mat.inverted()

    bind(obj_body, "Root", 0.05)
    bind(obj_wl, "WingLBone", 0.088)
    bind(obj_wr, "WingRBone", 0.088)

    # Bake lively 12-frame looping `Flutter` clip (brisk wing flaps + tiny buoyant body bob!)
    arm_obj.animation_data_create()
    act = bpy.data.actions.new(name="Flutter")
    arm_obj.animation_data.action = act
    pb_r = arm_obj.pose.bones["Root"]
    pb_l = arm_obj.pose.bones["WingLBone"]
    pb_w = arm_obj.pose.bones["WingRBone"]
    for b in (pb_r, pb_l, pb_w):
        b.rotation_mode = "XYZ"

    # WingLBone points along -Z (local +Y = -Z, local +X = +X -> rot_x flaps up/down!)
    for frame, flap_rad, bob_y in [(1, 0.85, -0.012), (4, -0.58, 0.014), (7, 0.85, -0.012), (10, -0.58, 0.014), (13, 0.85, -0.012)]:
        pb_r.location = (0.0, 0.0, bob_y)
        pb_r.keyframe_insert("location", frame=frame)
        pb_l.rotation_euler = (-flap_rad, 0.0, 0.0)
        pb_l.keyframe_insert("rotation_euler", frame=frame)
        pb_w.rotation_euler = (flap_rad, 0.0, 0.0)
        pb_w.keyframe_insert("rotation_euler", frame=frame)

    track = arm_obj.animation_data.nla_tracks.new()
    track.name = "Flutter"
    strip = track.strips.new("Flutter", 1, act)
    strip.name = "Flutter"
    arm_obj.animation_data.action = None
    pb_r.location = (0.0, 0.0, 0.0)
    pb_l.rotation_euler = (0.0, 0.0, 0.0)
    pb_w.rotation_euler = (0.0, 0.0, 0.0)

    return export_glb("butterfly.glb", has_animations=True, has_vertex_color=True)


def build_lilypad() -> Dict[str, object]:
    """
    NEW sculpted floating clay lilypad (waterline Y = 0, diameter 0.54, thickness 0.055):
    Plump emerald disc with classic V-cutout notch, upturned rounded rim, radial vein AO,
    and an adorable off-center sculpted coral-pink & gold mini lotus bud!
    """
    reset_scene()
    mat_pad = make_material("LilypadClay", "#4CB242", roughness=0.52)
    mat_petal = make_material("LotusPetal", "#FF7B94", roughness=0.30, coat_weight=0.40)
    mat_gold = make_material("LotusCenter", "#FFD23F", roughness=0.28, coat_weight=0.40)

    bm = bmesh.new()
    # V-notched lilypad disc spanning angles from +0.26 rad to 2*pi - 0.26 rad!
    n_arc = 28
    a0, a1 = 0.26, 2.0 * math.pi - 0.26
    r_outer = 0.27
    # Build 3 rings (center-notch, mid, rounded upturned outer rim) on top & bottom
    c_top = bm.verts.new(g2b(0.0, 0.022, 0.0))
    c_bot = bm.verts.new(g2b(0.0, -0.014, 0.0))
    r_mid_t, r_mid_b = [], []
    r_rim_t, r_rim_b = [], []
    for i in range(n_arc + 1):
        u = i / n_arc
        ang = lerp(a0, a1, u)
        # Subtle organic lobe wave around perimeter
        rad = r_outer * (1.0 + 0.035 * math.sin(ang * 5.0 + 0.4))
        c, s = math.cos(ang), math.sin(ang)
        r_mid_t.append(bm.verts.new(g2b(0.55 * rad * c, 0.018, 0.55 * rad * s)))
        r_mid_b.append(bm.verts.new(g2b(0.55 * rad * c, -0.016, 0.55 * rad * s)))
        r_rim_t.append(bm.verts.new(g2b(rad * c, 0.036, rad * s)))  # softly upturned lip!
        r_rim_b.append(bm.verts.new(g2b(0.96 * rad * c, 0.002, 0.96 * rad * s)))

    for i in range(n_arc):
        bm.faces.new((c_top, r_mid_t[i + 1], r_mid_t[i])).material_index = 0
        bm.faces.new((r_mid_t[i], r_mid_t[i + 1], r_rim_t[i + 1], r_rim_t[i])).material_index = 0
        bm.faces.new((c_bot, r_mid_b[i], r_mid_b[i + 1])).material_index = 0
        bm.faces.new((r_mid_b[i], r_rim_b[i], r_rim_b[i + 1], r_mid_b[i + 1])).material_index = 0
        bm.faces.new((r_rim_t[i], r_rim_t[i + 1], r_rim_b[i + 1], r_rim_b[i])).material_index = 0

    # Cap the 2 V-cutout notch walls cleanly
    bm.faces.new((c_top, r_mid_t[0], r_mid_b[0], c_bot)).material_index = 0
    bm.faces.new((r_mid_t[0], r_rim_t[0], r_rim_b[0], r_mid_b[0])).material_index = 0
    bm.faces.new((c_top, c_bot, r_mid_b[-1], r_mid_t[-1])).material_index = 0
    bm.faces.new((r_mid_t[-1], r_mid_b[-1], r_rim_b[-1], r_rim_t[-1])).material_index = 0
    for f in bm.faces:
        f.smooth = True

    # Cute off-center mini coral-pink & gold lotus flower bud!
    lc = Vector((-0.075, 0.036, -0.045))
    add_ellipsoid(bm, (lc.x, lc.y + 0.014, lc.z), (0.026, 0.022, 0.026), u_segs=10, v_rings=6, mat_idx=2)
    for k in range(6):
        ang = 2.0 * math.pi * k / 6.0
        px = lc.x + 0.036 * math.cos(ang)
        pz = lc.z + 0.036 * math.sin(ang)
        add_ellipsoid(bm, (px, lc.y + 0.018, pz), (0.028, 0.022, 0.018), (0.0, -ang, 0.48), 10, 6, 1)

    obj = link_mesh("Lilypad", bm, materials=[mat_pad, mat_petal, mat_gold], smooth=True)
    ensure_uv_box(obj, scale=2.0)

    def pad_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx != 0:
            return (1.0, 1.0, 1.0, 1.0)
        r = math.hypot(gx, gz)
        ang = math.atan2(gz, gx)
        vein = (0.5 - 0.5 * math.cos(ang * 7.0)) * smoothstep(0.02, 0.22, r) * 0.22
        center_sh = (1.0 - smoothstep(0.0, 0.10, r)) * 0.35
        under = smoothstep(0.01, -0.015, gy) * 0.40
        return lerp_rgb((1.0, 1.0, 0.94), (0.36, 0.58, 0.30), min(1.0, vein + center_sh + under))

    bake_vertex_ao(obj, pad_ao)
    mat_pad_unified = make_material("LilypadUnified", "#FFFFFF", roughness=0.44, coat_weight=0.18)
    merge_materials_to_vertex_color(obj, mat_pad_unified)
    return export_glb("lilypad.glb", has_vertex_color=True)
