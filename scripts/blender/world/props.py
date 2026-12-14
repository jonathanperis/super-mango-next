"""
Sculpted diorama micro-props, climbables, signpost & animated checkpoint flag GLB builders:
  - grass_tuft.glb, daisy.glb, mushroom_tan.glb, mushroom_red.glb, pebble.glb
  - vine_segment.glb (NEW — tileable Y in [0, 1] twisting clay vine + 4 curved leaves)
  - ladder_rung.glb (NEW — centered horizontal carved cedar rung + hemp lashings)
  - rope_segment.glb (NEW — tileable Y in [0, 1] 3-strand twisted braided hemp rope)
  - signpost.glb (NEW — grounded rustic cedar signpost with +X arrow board & hemp lashing)
  - checkpoint_flag.glb (NEW — rigged checkpoint flagpole with baked `IdleWave` & `Raise` clips!)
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
    reset_scene,
    set_smooth,
    smoothstep,
)


def _clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def _apply_smooth_dome_uv(obj: bpy.types.Object, scale: float = 1.15) -> None:
    """
    Smooth, continuous, distortion-free azimuthal-equidistant dome UV0 map centered toward the
    diorama camera (+Z), with mirrored back hemisphere for strictly back-facing faces so rounded
    foliage puffs have ZERO triplanar cuts and uniform texel density for `felt_wool` binding!
    """
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.verify()
    bm.normal_update()

    xs = [b2g(v.co)[0] for v in bm.verts]
    ys = [b2g(v.co)[1] for v in bm.verts]
    zs = [b2g(v.co)[2] for v in bm.verts]
    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    cz = 0.5 * (min(zs) + max(zs))
    rx = max(0.5 * (max(xs) - min(xs)), 1e-4)
    ry = max(0.5 * (max(ys) - min(ys)), 1e-4)
    rz = max(0.5 * (max(zs) - min(zs)), 1e-4)
    avg_r = (rx + ry + rz) / 3.0

    for face in bm.faces:
        f_gnz = -face.normal.y
        avg_gz = sum(b2g(loop.vert.co)[2] for loop in face.loops) / max(len(face.loops), 1)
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
            # Metric-preserving scale so ellipsoid proportions stay isotropic in wool fiber space
            u_three = 0.5 + (nx * k * (rx / avg_r)) * (scale / math.pi)
            v_three = 0.5 + (ny * k * (ry / avg_r)) * (scale / math.pi)
            loop[uv_layer].uv = (u_three, 1.0 - v_three)

    bm.to_mesh(obj.data)
    bm.free()


# ---------------------------------------------------------------------------
# 1. Grass-Top Micro-Props (grass_tuft, daisy, mushroom_tan, mushroom_red, pebble)
# ---------------------------------------------------------------------------

def build_grass_tuft() -> Dict[str, object]:
    """Chunky 5-blade sculpted clay grass tuft (base Y = 0, H ~0.26), blades fanning outward."""
    reset_scene()
    mat_dark = make_material("GrassBladeDark", "#5FC448", roughness=0.55)
    mat_bright = make_material("GrassBladeBright", "#8CE058", roughness=0.50)

    bm = bmesh.new()
    blades = [
        ( 1.45, 0.260, 0.050, 0.034, 1),
        (-0.35, 0.225, 0.098, 0.032, 0),
        ( 0.70, 0.215, 0.092, 0.031, 1),
        ( 2.45, 0.205, 0.100, 0.030, 0),
        ( 3.70, 0.180, 0.090, 0.029, 1),
    ]
    for az, bh, lean, r0, midx in blades:
        dx, dz = math.cos(az), math.sin(az)
        pts, rads = [], []
        for s in range(7):
            t = s / 6.0
            cur = lean * (t ** 1.7)
            gy = bh * (1.0 - (1.0 - t) ** 1.30)
            pts.append(Vector((dx * (0.014 + cur), gy, dz * (0.014 + cur))))
            rads.append(max(0.0065, r0 * (1.0 - 0.76 * (t ** 1.2))))
        add_tube_along_points(bm, pts, rads, ring_segs=7, cap_ends=True, mat_idx=midx, scale_x_z=(1.35, 0.70))

    obj = link_mesh("GrassTuft", bm, materials=[mat_dark, mat_bright], smooth=True)
    ensure_uv_box(obj, scale=2.0)
    bake_vertex_ao(obj, lambda gx, gy, gz, *_: lerp_rgb((0.64, 0.76, 0.58), (1.0, 1.0, 1.0), smoothstep(0.0, 0.11, gy)))
    mat_tuft_unified = make_material("GrassTuftClay", "#FFFFFF", roughness=0.52)
    merge_materials_to_vertex_color(obj, mat_tuft_unified)
    return export_glb("grass_tuft.glb", has_vertex_color=True)


def build_daisy() -> Dict[str, object]:
    """Cute glazed-center clay daisy (base Y = 0, H ~0.20), golden ceramic center + 6 plump white petals."""
    reset_scene()
    mat_stem = make_material("DaisyStem", "#4FB53E", roughness=0.58)
    mat_center = make_material("DaisyCenter", "#FFC826", roughness=0.26, coat_weight=0.45, coat_roughness=0.10)
    mat_petal = make_material("DaisyPetal", "#FFFFFF", roughness=0.42, coat_weight=0.20, coat_roughness=0.16)

    bm = bmesh.new()
    stem_pts = [Vector((0, 0, 0)), Vector((0.004, 0.048, 0.004)), Vector((0.006, 0.098, 0.012)), Vector((0.002, 0.145, 0.022))]
    add_tube_along_points(bm, stem_pts, [0.016, 0.014, 0.013, 0.012], ring_segs=7, mat_idx=0)
    add_ellipsoid(bm, (-0.038, 0.028, 0.012), (0.036, 0.014, 0.022), (0.0, 0.2, 0.45), 10, 6, 0)
    add_ellipsoid(bm, ( 0.040, 0.032, -0.008), (0.034, 0.014, 0.020), (0.0, -0.2, -0.45), 10, 6, 0)

    head_pos = Vector((0.002, 0.155, 0.025))
    tilt_x = math.radians(24.0)
    head_rot = Euler((tilt_x, 0.0, 0.0), "XYZ").to_matrix()
    add_ellipsoid(bm, (head_pos.x, head_pos.y + 0.008, head_pos.z + 0.004), (0.035, 0.025, 0.035), (tilt_x, 0.0, 0.0), 14, 8, 1)

    for k in range(6):
        ang = 2.0 * math.pi * k / 6.0 + 0.25
        p_world = head_pos + head_rot @ Vector((math.cos(ang) * 0.056, -0.002, math.sin(ang) * 0.056))
        petal_m = head_rot @ Euler((0.0, -ang, 0.0), "XYZ").to_matrix()
        u_segs, v_rings = 10, 6
        rx, ry, rz = 0.039, 0.015, 0.027
        top_v = bm.verts.new(g2b(*(p_world + petal_m @ Vector((0, ry, 0)))))
        bot_v = bm.verts.new(g2b(*(p_world + petal_m @ Vector((0, -ry, 0)))))
        grid = []
        for j in range(1, v_rings):
            phi = math.pi * j / v_rings
            sp, cp = math.sin(phi), math.cos(phi)
            ring = []
            for i in range(u_segs):
                th = 2.0 * math.pi * i / u_segs
                wp = p_world + petal_m @ Vector((sp * math.cos(th) * rx, cp * ry, sp * math.sin(th) * rz))
                ring.append(bm.verts.new(g2b(wp.x, wp.y, wp.z)))
            grid.append(ring)
        for i in range(u_segs):
            ni = (i + 1) % u_segs
            bm.faces.new((top_v, grid[0][ni], grid[0][i])).material_index = 2
            bm.faces.new((bot_v, grid[-1][i], grid[-1][ni])).material_index = 2
        for j in range(len(grid) - 1):
            for i in range(u_segs):
                ni = (i + 1) % u_segs
                bm.faces.new((grid[j][i], grid[j][ni], grid[j + 1][ni], grid[j + 1][i])).material_index = 2

    obj = link_mesh("Daisy", bm, materials=[mat_stem, mat_center, mat_petal], smooth=True)
    ensure_uv_box(obj, scale=2.0)
    bake_vertex_ao(obj, lambda gx, gy, gz, *_: lerp_rgb((0.76, 0.80, 0.74), (1.0, 1.0, 1.0), smoothstep(0.0, 0.07, gy)))
    # Merge DaisyStem + DaisyCenter -> 1 prim while preserving DaisyPetal for runtime petalOnly multi-color tinting!
    mat_stem_center = make_material("DaisyStemCenter", "#FFFFFF", roughness=0.44, coat_weight=0.22, coat_roughness=0.14)
    merge_materials_to_vertex_color(obj, mat_stem_center, keep_mat_indices=[2])
    return export_glb("daisy.glb", has_vertex_color=True)


def build_mushroom(variant: str) -> Dict[str, object]:
    """
    mushroom_tan.glb: Ceramic-glazed caramel-tan plump dome mushroom (#BD7E48, r=0.28, cc=0.45).
    mushroom_red.glb: Spotted crimson-red glazed mushroom (#DE483E, r=0.28, cc=0.45, raised cream polka dots).
    """
    reset_scene()
    is_red = (variant == "red")
    mat_stem = make_material("MushroomStem", "#F3E2C6", roughness=0.64)
    mat_cap = make_material(
        f"MushroomCap_{variant}",
        "#DE483E" if is_red else "#BD7E48",
        roughness=0.28,
        coat_weight=0.45,
        coat_roughness=0.12,
    )
    mat_spot = make_material("MushroomSpot", "#FFF8EC", roughness=0.40, coat_weight=0.25, coat_roughness=0.14)

    bm = bmesh.new()
    stem_prof = [(0.052, 0.000), (0.056, 0.018), (0.051, 0.052), (0.044, 0.098), (0.042, 0.135), (0.056, 0.148)]
    add_lathe_profile(bm, stem_prof, segs=16, mat_idx=0)

    cap_tilt = (0.04, 0.0, -0.06)
    cap_center = (0.003, 0.114, 0.002)
    cap_prof = [
        (0.046, 0.015),
        (0.102, 0.000),
        (0.125, 0.009),
        (0.128, 0.030),
        (0.116, 0.064),
        (0.090, 0.096),
        (0.054, 0.117),
        (0.018, 0.126),
    ]
    add_lathe_profile(bm, cap_prof, segs=22, center=cap_center, rot_euler_gltf=cap_tilt, mat_idx=1)

    if is_red:
        rot_m = Euler(cap_tilt, "XYZ").to_matrix()
        for az, el, sr in [(0.20, 0.55, 0.026), (1.35, 0.48, 0.024), (2.55, 0.62, 0.025), (3.75, 0.44, 0.023), (4.95, 0.58, 0.027), (0.85, 1.15, 0.024)]:
            rad_s = 0.125 * math.cos(el)
            y_s = 0.024 + 0.103 * math.sin(el)
            wp = Vector(cap_center) + rot_m @ Vector((rad_s * math.cos(az), y_s, rad_s * math.sin(az)))
            nw = (rot_m @ Vector((math.cos(el) * math.cos(az), math.sin(el), math.cos(el) * math.sin(az)))).normalized()
            sc = wp - nw * (sr * 0.12)
            eul = Vector((0.0, 1.0, 0.0)).rotation_difference(nw).to_euler("XYZ")
            add_ellipsoid(bm, (sc.x, sc.y, sc.z), (sr, sr * 0.42, sr), (eul.x, eul.y, eul.z), 10, 5, 2)

    mats = [mat_stem, mat_cap, mat_spot] if is_red else [mat_stem, mat_cap]
    obj = link_mesh(f"Mushroom_{variant}", bm, materials=mats, smooth=True)
    ensure_uv_box(obj, scale=2.0)

    def mush_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            t = smoothstep(0.07, 0.135, gy)
            return lerp_rgb((1.0, 1.0, 1.0), (0.58, 0.48, 0.38), t)
        if midx == 1:
            t = smoothstep(0.05, -0.60, gny) * 0.65
            return lerp_rgb((1.0, 1.0, 1.0), (0.58, 0.44, 0.35), t)
        return (1.0, 1.0, 1.0, 1.0)

    bake_vertex_ao(obj, mush_ao)
    mat_mush_unified = make_material(
        f"MushroomUnified_{variant}",
        "#FFFFFF",
        roughness=0.34 if is_red else 0.36,
        coat_weight=0.32 if is_red else 0.30,
        coat_roughness=0.12,
    )
    merge_materials_to_vertex_color(obj, mat_mush_unified)
    return export_glb(f"mushroom_{variant}.glb", has_vertex_color=True)


def build_pebble() -> Dict[str, object]:
    """Smooth matte-clay garden rock (base Y = 0, H ~0.16), zero clearcoat."""
    reset_scene()
    mat_rock = make_material("ClayPebble", "#9AA8B5", roughness=0.80)

    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.13)
    for v in bm.verts:
        gx, gy, gz = b2g(v.co)
        gx *= 1.08
        gy *= 0.66
        gz *= 0.90
        ang = math.atan2(gz, gx)
        lump = 1.0 + 0.09 * math.cos(2.0 * ang + 0.6) + 0.06 * math.sin(3.0 * ang - 0.4) + 0.05 * math.sin(gy * 18.0 + gx * 9.0)
        gx *= lump
        gz *= lump
        if gy < -0.05:
            gy = -0.05 + (gy + 0.05) * 0.35
        v.co = g2b(gx, gy, gz)

    ys = [b2g(v.co)[1] for v in bm.verts]
    y_min, y_max = min(ys), max(ys)
    sy = 0.16 / max(y_max - y_min, 1e-4)
    for v in bm.verts:
        gx, gy, gz = b2g(v.co)
        v.co = g2b(gx, (gy - y_min) * sy, gz)

    obj = link_mesh("Pebble", bm, material=mat_rock, smooth=True)
    ensure_uv_box(obj, scale=2.0)
    bake_vertex_ao(obj, lambda gx, gy, gz, *_: lerp_rgb((0.68, 0.72, 0.78), (1.0, 1.0, 1.0), smoothstep(0.0, 0.06, gy)))
    return export_glb("pebble.glb", has_vertex_color=True)


# ---------------------------------------------------------------------------
# 2. Climbables: vine_segment.glb, ladder_rung.glb, rope_segment.glb (NEW!)
# ---------------------------------------------------------------------------

def _add_sculpted_leaf(
    bm: bmesh.types.BMesh,
    attach_gltf: Vector,
    dir_angle_y: float,
    pitch_z: float,
    roll_x: float,
    length: float,
    width: float,
    mat_idx: int = 1,
) -> None:
    """Create a plump, softly curved teardrop clay leaf angled to show its broad face to the diorama camera."""
    rot = Euler((0.0, dir_angle_y, pitch_z), "XYZ").to_matrix() @ Euler((roll_x, 0.0, 0.0), "XYZ").to_matrix()
    # Profile along leaf length u in [0, 1]: (u, half_width, droop_y, half_thick)
    stations = [
        (0.00, 0.14,  0.000, 0.014),
        (0.22, 0.72,  0.015, 0.020),
        (0.50, 1.00,  0.010, 0.021),
        (0.78, 0.72, -0.012, 0.016),
        (0.95, 0.26, -0.032, 0.009),
    ]
    rings: List[List[bmesh.types.BMVert]] = []
    # Cross-section angles around the leaf blade (6 pts: top-mid, right, bot-mid, left, ...)
    xs_prof = [
        ( 0.00,  0.72),  # upper midrib dip (slightly concave!)
        ( 0.62,  0.92),  # upper right lobe
        ( 1.00,  0.00),  # right edge
        ( 0.55, -0.82),  # lower right
        ( 0.00, -1.00),  # lower keel
        (-0.55, -0.82),  # lower left
        (-1.00,  0.00),  # left edge
        (-0.62,  0.92),  # upper left lobe
    ]

    def place_local(lx: float, ly: float, lz: float) -> bmesh.types.BMVert:
        wp = attach_gltf + rot @ Vector((lx, ly, lz))
        return bm.verts.new(g2b(wp.x, wp.y, wp.z))

    for u, wf, droop, ht in stations:
        ring = []
        lx = u * length
        hw = wf * width * 0.5
        for sz, sy in xs_prof:
            ring.append(place_local(lx, droop + sy * ht, sz * hw))
        rings.append(ring)

    n_cs = len(xs_prof)
    for j in range(len(rings) - 1):
        r0, r1 = rings[j], rings[j + 1]
        for k in range(n_cs):
            nk = (k + 1) % n_cs
            f = bm.faces.new((r0[k], r0[nk], r1[nk], r1[k]))
            f.material_index = mat_idx
            f.smooth = True

    base_c = place_local(-0.008, 0.0, 0.0)
    tip_c = place_local(length * 1.02, -0.042, 0.0)
    for k in range(n_cs):
        nk = (k + 1) % n_cs
        f0 = bm.faces.new((base_c, rings[0][nk], rings[0][k]))
        f0.material_index = mat_idx
        f0.smooth = True
        f1 = bm.faces.new((tip_c, rings[-1][k], rings[-1][nk]))
        f1.material_index = mat_idx
        f1.smooth = True


def build_vine_segment() -> Dict[str, object]:
    """
    NEW: Tileable climbing vine segment (Y in [0.0, 1.0], centered at X=0, Z=0).
    Periodic twisting emerald clay stem + thin helical tendril + 4 chunky sculpted leaves!
    """
    reset_scene()
    mat_stem = make_material("VineStemClay", "#3EA844", roughness=0.64)
    mat_leaf = make_material("VineLeafClay", "#64CA4A", roughness=0.54)

    bm = bmesh.new()

    # 1. Main periodic sinusoidal clay vine (starts & ends cleanly at X=0, Z=0 for seamless stacking!)
    n_pts = 19
    stem_pts: List[Vector] = []
    stem_rads: List[float] = []
    for k in range(n_pts):
        t = k / (n_pts - 1)
        th = 2.0 * math.pi * t
        gx = 0.042 * math.sin(th)
        gz = 0.028 * (1.0 - math.cos(th))
        stem_pts.append(Vector((gx, t, gz)))
        stem_rads.append(0.042 * (1.0 + 0.08 * math.sin(th * 3.0)))
    add_tube_along_points(bm, stem_pts, stem_rads, ring_segs=9, cap_ends=True, mat_idx=0)

    # 2. Secondary thin periodic tendril coiling around the main stem (2 full turns per 1.0 unit)
    n_tend = 25
    tend_pts: List[Vector] = []
    tend_rads: List[float] = []
    for k in range(n_tend):
        t = k / (n_tend - 1)
        th = 2.0 * math.pi * t
        cx = 0.042 * math.sin(th)
        cz = 0.028 * (1.0 - math.cos(th))
        coil = 4.0 * math.pi * t + 0.6
        tend_pts.append(Vector((cx + 0.048 * math.cos(coil), t, cz + 0.048 * math.sin(coil))))
        tend_rads.append(0.015)
    add_tube_along_points(bm, tend_pts, tend_rads, ring_segs=6, cap_ends=True, mat_idx=0)

    # 2b. Coiled vine anchor wrap knot collar near top (Y ~ 0.94, stays cleanly within Y in [0, 1])
    knot_pts, knot_rads = [], []
    for k in range(18):
        th = 2.0 * math.pi * k / 18
        knot_pts.append(Vector((0.054 * math.cos(th), 0.945 + 0.012 * math.sin(th * 2.0), 0.054 * math.sin(th))))
        knot_rads.append(0.016)
    add_tube_along_points(bm, knot_pts, knot_rads, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=0)

    # 3. Four plump curved sculpted leaves sprouting at alternating heights, tilted toward +Z diorama camera!
    leaf_specs = [
        (0.16,  0.22,  0.20,  0.72, 0.23, 0.165),  # lower right-front (rolled to face camera!)
        (0.42,  2.88,  0.18, -0.72, 0.24, 0.170),  # mid-low left-front
        (0.68, -0.24,  0.22,  0.68, 0.22, 0.160),  # mid-high right-front
        (0.88,  3.36,  0.16, -0.68, 0.21, 0.152),  # upper left-front
    ]
    for ty, yaw, pitch, roll, length, width in leaf_specs:
        th = 2.0 * math.pi * ty
        sx = 0.042 * math.sin(th)
        sz = 0.028 * (1.0 - math.cos(th))
        attach = Vector((sx + 0.028 * math.cos(yaw), ty, sz - 0.028 * math.sin(yaw)))
        _add_sculpted_leaf(bm, attach, yaw, pitch, roll, length, width, mat_idx=1)

    obj = link_mesh("VineSegment", bm, materials=[mat_stem, mat_leaf], smooth=True)
    ensure_uv_box(obj, scale=1.8)

    def vine_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            back = smoothstep(0.2, -0.8, gnz) * 0.35
            return lerp_rgb((1.0, 1.0, 0.96), (0.42, 0.56, 0.34), back)
        r_out = math.hypot(gx, gz)
        stem_sh = (1.0 - smoothstep(0.02, 0.12, r_out)) * 0.42
        under = smoothstep(0.15, -0.75, gny) * 0.38
        tip_warm = smoothstep(0.14, 0.26, r_out) * 0.35
        hi = lerp_rgb((1.0, 1.0, 0.92), (1.0, 1.0, 0.70), tip_warm)[:3]
        return lerp_rgb(hi, (0.40, 0.62, 0.32), min(1.0, stem_sh + under))

    bake_vertex_ao(obj, vine_ao)
    mat_vine_unified = make_material("VineSegmentClay", "#FFFFFF", roughness=0.58)
    merge_materials_to_vertex_color(obj, mat_vine_unified)
    return export_glb("vine_segment.glb", has_vertex_color=True)


def build_ladder_rung() -> Dict[str, object]:
    """
    NEW: Centered horizontal carved cedar ladder rung (X in [-0.165, +0.165], radius ~0.034)
    with sculpted wood bevel character and 2 braided hemp edge lashings!
    Replaces CylinderGeometry(0.028, 0.028, 0.29) in worldBuilder.js.
    """
    reset_scene()
    mat_wood = make_material("LadderRungCedar", "#B66C3C", roughness=0.72)
    mat_rope = make_material("LadderRungHemp", "#DCC08A", roughness=0.84)

    bm = bmesh.new()

    # 1. Carved horizontal cedar dowel along X in [-0.165, +0.165]
    # Build lathe along Y then rotate -90 deg around Z so it lies along X!
    rung_prof = [
        (0.018, -0.165),
        (0.030, -0.156),
        (0.034, -0.132),
        (0.032, -0.070),
        (0.033,  0.000),
        (0.032,  0.070),
        (0.034,  0.132),
        (0.030,  0.156),
        (0.018,  0.165),
    ]
    verts_wood = add_lathe_profile(bm, rung_prof, segs=14, rot_euler_gltf=(0.0, 0.0, -math.pi * 0.5), mat_idx=0)
    # Slightly flatten Y/Z into tactile oval cross-section & add gentle organic hand-carved ripple
    for v in verts_wood:
        gx, gy, gz = b2g(v.co)
        gy *= 0.92
        gz *= 1.06
        grain = 0.0022 * math.sin(gx * 26.0 + math.atan2(gz, gy) * 3.0)
        gy += grain
        v.co = g2b(gx, gy, gz)

    # 2. Double hemp rope lashing rings near left/right ladder rail sockets (X = +/-0.126)
    for lx in (-0.126, 0.126):
        for dx in (-0.011, 0.011):
            pts, rads = [], []
            n_loop = 16
            for k in range(n_loop):
                th = 2.0 * math.pi * k / n_loop
                ry = 0.035 * math.sin(th)
                rz = 0.039 * math.cos(th)
                wob = 0.002 * math.sin(th * 4.0)
                pts.append(Vector((lx + dx + wob, ry, rz)))
                rads.append(0.009)
            add_tube_along_points(bm, pts, rads, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=1)

    obj = link_mesh("LadderRung", bm, materials=[mat_wood, mat_rope], smooth=True)
    ensure_uv_box(obj, scale=2.5)

    def rung_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            lash = max(math.exp(-((gx - 0.126) / 0.030) ** 2), math.exp(-((gx + 0.126) / 0.030) ** 2)) * 0.58
            under = smoothstep(0.1, -0.75, gny) * 0.46
            return lerp_rgb((1.0, 1.0, 0.96), (0.44, 0.29, 0.19), min(1.0, lash + under))
        return lerp_rgb((1.0, 1.0, 0.96), (0.60, 0.48, 0.34), smoothstep(0.2, -0.7, gny) * 0.52)

    bake_vertex_ao(obj, rung_ao)
    return export_glb("ladder_rung.glb", has_vertex_color=True)


def build_rope_segment() -> Dict[str, object]:
    """
    NEW: Tileable vertical 3-strand twisted braided hemp rope (Y in [0.0, 1.0], centered at X=0, Z=0).
    Exactly 3 full twists per 1.0 unit so stacked segments join seamlessly!
    """
    reset_scene()
    mat_rope = make_material("ClimbRopeHemp", "#DEC28C", roughness=0.84)

    bm = bmesh.new()
    n_pts = 31  # 10 segments per full turn (3 full turns)
    turns = 3.0
    r_helix = 0.026
    r_strand = 0.022

    for strand in range(3):
        phase = strand * (2.0 * math.pi / 3.0)
        pts: List[Vector] = []
        rads: List[float] = []
        for k in range(n_pts):
            t = k / (n_pts - 1)
            ang = 2.0 * math.pi * turns * t + phase
            pts.append(Vector((r_helix * math.cos(ang), t, r_helix * math.sin(ang))))
            rads.append(r_strand)
        add_tube_along_points(bm, pts, rads, ring_segs=6, cap_ends=True, mat_idx=0)

    # Coiled anchor knot wrap collar near top (Y ~ 0.945, stays within tileable Y in [0, 1]!)
    for ky in (0.932, 0.956):
        k_pts, k_rads = [], []
        for k in range(16):
            th = 2.0 * math.pi * k / 16
            k_pts.append(Vector((0.048 * math.cos(th), ky + 0.004 * math.sin(th * 3.0), 0.048 * math.sin(th))))
            k_rads.append(0.013)
        add_tube_along_points(bm, k_pts, k_rads, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=0)

    obj = link_mesh("RopeSegment", bm, material=mat_rope, smooth=True)
    # Map all faces cleanly into BL Braided Hemp Rope quadrant (u[0.03..0.47], v[0.04..0.46])
    # Note: BL rope strands run horizontally along u, so vertical hanging strands map gy -> u!
    bm_uv = bmesh.new()
    bm_uv.from_mesh(obj.data)
    uv_layer = bm_uv.loops.layers.uv.verify()
    bm_uv.normal_update()
    for face in bm_uv.faces:
        gnx, _gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        avg_gy = sum(b2g(lp.vert.co)[1] for lp in face.loops) / max(len(face.loops), 1)
        avg_r = sum(math.hypot(b2g(lp.vert.co)[0], b2g(lp.vert.co)[2]) for lp in face.loops) / max(len(face.loops), 1)
        is_collar = (avg_gy > 0.912) and (avg_r > 0.040)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if is_collar:
                lat = gx if abs(gnz) >= abs(gnx) else gz
                u_three = 0.03 + 0.44 * _clamp01(0.5 + lat / 0.128)
                v_three = 0.04 + 0.42 * _clamp01((gy - 0.915) / 0.058)
            else:
                lat = gx if abs(gnz) >= abs(gnx) else gz
                u_three = 0.03 + 0.44 * _clamp01(gy)
                v_three = 0.04 + 0.42 * _clamp01(0.5 + lat / 0.104)
            loop[uv_layer].uv = (u_three, 1.0 - v_three)
    bm_uv.to_mesh(obj.data)
    bm_uv.free()

    def rope_ao(gx, gy, gz, gnx, gny, gnz, _midx):
        r = math.hypot(gx, gz)
        # Deep warm braid groove shadow between the 3 twisted strands!
        crevice = (1.0 - smoothstep(0.012, 0.044, r)) * 0.68
        back = smoothstep(0.25, -0.8, gnz) * 0.25
        return lerp_rgb((1.0, 0.99, 0.94), (0.48, 0.36, 0.24), min(1.0, crevice + back))

    bake_vertex_ao(obj, rope_ao)
    return export_glb("rope_segment.glb", has_vertex_color=True)


# ---------------------------------------------------------------------------
# 3. Trail Signpost (signpost.glb — NEW!)
# ---------------------------------------------------------------------------

def build_signpost() -> Dict[str, object]:
    """
    Grounded rustic alpine trail signpost (base Y = 0, H ~0.78).
    Consolidated 5 -> 2 materials (`SignpostTimber` + `SignBaseStone`) via COLOR_0 tinting!
    """
    reset_scene()
    mat_timber = make_material("SignpostTimber", "#F2E2CC", roughness=0.74)
    mat_stone = make_material("SignBaseStone", "#8E9CA8", roughness=0.82)

    parts: List[bpy.types.Object] = []

    bm_post = bmesh.new()
    post_prof = [
        (0.068, 0.000),
        (0.070, 0.022),
        (0.064, 0.180),
        (0.058, 0.420),
        (0.060, 0.680),
        (0.058, 0.752),
        (0.044, 0.774),
        (0.018, 0.782),
    ]
    verts_p = add_lathe_profile(bm_post, post_prof, segs=14, mat_idx=0)
    for v in verts_p:
        gx, gy, gz = b2g(v.co)
        gx += 0.016 * math.sin(gy * 3.8)
        v.co = g2b(gx, gy, gz)

    for cx, cz, rx, ry, rz, yaw in [
        (-0.072,  0.048, 0.066, 0.046, 0.056,  0.4),
        ( 0.078,  0.036, 0.060, 0.042, 0.052, -0.5),
        (-0.012, -0.068, 0.068, 0.044, 0.054,  1.1),
    ]:
        add_ellipsoid(bm_post, (cx, ry * 0.62, cz), (rx, ry, rz), (0.0, yaw, 0.0), 10, 6, mat_idx=1, flatten_bottom_y=0.0)
    for v in bm_post.verts:
        gx, gy, gz = b2g(v.co)
        if gy < 0.0:
            v.co = g2b(gx, 0.0, gz)
    obj_post = link_mesh("SignPostBody", bm_post, materials=[mat_timber, mat_stone], smooth=True)
    # Wooden post & base mapped cleanly into BR Cedar quadrant (u[0.54..0.96], v[0.04..0.46])
    bm_p_uv = bmesh.new()
    bm_p_uv.from_mesh(obj_post.data)
    uv_p = bm_p_uv.loops.layers.uv.verify()
    bm_p_uv.normal_update()
    for face in bm_p_uv.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if ay >= ax and ay >= az:
                u_three = 0.54 + 0.42 * _clamp01((gx + 0.15) / 0.30)
                v_three = 0.04 + 0.42 * _clamp01((gz + 0.15) / 0.30)
            else:
                lat = gx if az >= ax else gz
                # Align horizontal BR cedar grain vertically along the wooden post height
                u_three = 0.54 + 0.42 * _clamp01(gy / 0.785)
                v_three = 0.04 + 0.42 * _clamp01((lat + 0.14) / 0.28)
            loop[uv_p].uv = (u_three, 1.0 - v_three)
    bm_p_uv.to_mesh(obj_post.data)
    bm_p_uv.free()
    parts.append(obj_post)

    bm_board = bmesh.new()
    poly_xy = [
        (-0.250, 0.440),
        ( 0.195, 0.432),
        ( 0.365, 0.540),
        ( 0.195, 0.648),
        (-0.250, 0.640),
    ]
    z_back, z_front = 0.022, 0.092
    vf = [bm_board.verts.new(g2b(x, y, z_front)) for x, y in poly_xy]
    vb = [bm_board.verts.new(g2b(x, y, z_back)) for x, y in poly_xy]
    bm_board.faces.new(tuple(vf)).material_index = 0
    bm_board.faces.new(tuple(reversed(vb))).material_index = 0
    n_p = len(poly_xy)
    for i in range(n_p):
        ni = (i + 1) % n_p
        bm_board.faces.new((vb[i], vb[ni], vf[ni], vf[i])).material_index = 0
    obj_board = link_mesh("SignBoard", bm_board, materials=[mat_timber, mat_stone], smooth=True)
    bev = obj_board.modifiers.new("BoardBevel", "BEVEL")
    bev.width = 0.018
    bev.segments = 2
    apply_modifiers(obj_board)
    set_smooth(obj_board, True)
    # Front-facing arrow board -> crisp planar TL Signpost Arrow quadrant (u[0.03..0.47], v[0.54..0.96])
    # Back & beveled side faces -> BR Cedar quadrant (u[0.54..0.96], v[0.04..0.46])
    bm_b_uv = bmesh.new()
    bm_b_uv.from_mesh(obj_board.data)
    uv_b = bm_b_uv.loops.layers.uv.verify()
    bm_b_uv.normal_update()
    for face in bm_b_uv.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        is_front_face = gnz > 0.45
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if is_front_face:
                tx = _clamp01((gx - (-0.250)) / (0.365 - (-0.250)))
                ty = _clamp01((gy - 0.432) / (0.648 - 0.432))
                u_three = 0.03 + 0.44 * tx
                v_three = 0.54 + 0.42 * ty
            elif az >= ax and az >= ay:
                tx = _clamp01((gx - (-0.250)) / (0.365 - (-0.250)))
                ty = _clamp01((gy - 0.432) / (0.648 - 0.432))
                u_three = 0.54 + 0.42 * tx
                v_three = 0.04 + 0.42 * ty
            elif ay >= ax:
                tx = _clamp01((gx - (-0.250)) / (0.365 - (-0.250)))
                tz = _clamp01((gz - z_back) / max(z_front - z_back, 1e-4))
                u_three = 0.54 + 0.42 * tx
                v_three = 0.04 + 0.42 * tz
            else:
                ty = _clamp01((gy - 0.432) / (0.648 - 0.432))
                tz = _clamp01((gz - z_back) / max(z_front - z_back, 1e-4))
                u_three = 0.54 + 0.42 * ty
                v_three = 0.04 + 0.42 * tz
            loop[uv_b].uv = (u_three, 1.0 - v_three)
    bm_b_uv.to_mesh(obj_board.data)
    bm_b_uv.free()
    parts.append(obj_board)

    # Braided hemp X-lashing binding the arrow plaque to the cedar post (cleanly unobstructed front arrow!)
    bm_dec = bmesh.new()
    for sign_d in (-1.0, 1.0):
        pts_l, rads_l = [], []
        n_l = 20
        for k in range(n_l):
            th = 2.0 * math.pi * k / n_l
            c, s = math.cos(th), math.sin(th)
            rx_l = 0.072 * c
            ry_l = 0.540 + sign_d * 0.088 * c + 0.036 * s
            rz_l = 0.022 + 0.084 * s
            pts_l.append(Vector((rx_l, ry_l, rz_l)))
            rads_l.append(0.012)
        add_tube_along_points(bm_dec, pts_l, rads_l, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=0)

    obj_dec = link_mesh("SignDetails", bm_dec, materials=[mat_timber, mat_stone], smooth=True)
    # Rope lashing mapped cleanly into BL Braided Hemp Rope quadrant (u[0.03..0.47], v[0.04..0.46])
    bm_d_uv = bmesh.new()
    bm_d_uv.from_mesh(obj_dec.data)
    uv_d = bm_d_uv.loops.layers.uv.verify()
    bm_d_uv.normal_update()
    for face in bm_d_uv.faces:
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            t_along = _clamp01((gy - 0.425) / 0.230)
            t_across = _clamp01((gx + 0.090) / 0.180)
            u_three = 0.03 + 0.44 * t_along
            v_three = 0.04 + 0.42 * t_across
            loop[uv_d].uv = (u_three, 1.0 - v_three)
    bm_d_uv.to_mesh(obj_dec.data)
    bm_d_uv.free()
    parts.append(obj_dec)

    obj = join_objects(parts, "Signpost")

    c_post_hi, c_post_lo = hex_to_linear("#9E5B34")[:3], hex_to_linear("#3E2110")[:3]
    c_brd_hi, c_brd_lo = hex_to_linear("#D88C4C")[:3], hex_to_linear("#683B1B")[:3]
    c_brd_bevel = hex_to_linear("#F0AF6C")[:3]
    c_rope_hi, c_rope_lo = hex_to_linear("#EED296")[:3], hex_to_linear("#7E5F36")[:3]
    c_carve = hex_to_linear("#44200C")

    def sign_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 1:
            return lerp_rgb((0.64, 0.68, 0.72), (1.0, 1.0, 0.96), smoothstep(0.0, 0.05, gy))
        if gz > 0.093 and abs(gy - 0.540) < 0.075 and -0.17 < gx < 0.185:
            if abs(gx) < 0.082 and gz > 0.100:
                twist = (0.5 - 0.5 * math.sin((gx + gy) * 65.0)) * 0.34
                return lerp_rgb(c_rope_hi, c_rope_lo, min(1.0, smoothstep(0.2, -0.7, gny) * 0.54 + twist))
            return c_carve
        if abs(gx) < 0.086 and 0.425 < gy < 0.655 and (gz > 0.094 or gz < -0.058):
            twist = (0.5 - 0.5 * math.sin((gx - gy) * 65.0)) * 0.34
            return lerp_rgb(c_rope_hi, c_rope_lo, min(1.0, smoothstep(0.2, -0.7, gny) * 0.54 + twist))
        if 0.428 < gy < 0.652 and gz > 0.020 and (abs(gx) > 0.064 or gz > 0.055):
            under = smoothstep(0.05, -0.7, gny) * 0.48
            rope_sh = math.exp(-(gx / 0.088) ** 2) * 0.38
            grain = (0.5 - 0.5 * math.sin(gy * 72.0 + math.sin(gx * 9.0) * 0.8)) * 0.18
            bevel_hi = smoothstep(0.618, 0.648, gy) * smoothstep(0.25, 0.80, gny)
            hi_brd = lerp_rgb(c_brd_hi, c_brd_bevel, bevel_hi * 0.85)[:3]
            return lerp_rgb(hi_brd, c_brd_lo, min(1.0, under + rope_sh + grain))
        base = (1.0 - smoothstep(0.0, 0.15, gy)) * 0.58
        board_sh = math.exp(-((gy - 0.54) / 0.12) ** 2) * smoothstep(-0.02, 0.05, gz) * 0.52
        post_grain = (0.5 - 0.5 * math.sin(math.atan2(gz, gx) * 7.0 + gy * 4.0)) * 0.20
        cap_hi = smoothstep(0.745, 0.782, gy) * smoothstep(0.30, 0.85, gny)
        hi_post = lerp_rgb(c_post_hi, c_brd_bevel, cap_hi * 0.55)[:3]
        return lerp_rgb(hi_post, c_post_lo, min(1.0, base + board_sh + post_grain))

    bake_vertex_ao(obj, sign_ao)
    mat_sign_unified = make_material("SignpostClay", "#FFFFFF", roughness=0.72)
    merge_materials_to_vertex_color(obj, mat_sign_unified)
    return export_glb("signpost.glb", has_vertex_color=True)


# ---------------------------------------------------------------------------
# 4. Animated Checkpoint Flag (checkpoint_flag.glb — Consolidated 5 -> 3 mats!)
# ---------------------------------------------------------------------------

def build_checkpoint_flag() -> Dict[str, object]:
    """
    Sculpted clay diorama checkpoint flag (base Y = 0, H = 1.28) with real Armature (`FlagRig`)
    and 2 baked NLA clips (`IdleWave`, `Raise`), consolidated 5 -> 3 materials:
      - FlagPoleAndBase (matte stone plinth + cedar pole tinted via COLOR_0)
      - FlagGoldMetal (finial orb + embossed star + antique brass grommets via COLOR_0)
      - FlagBannerCoral (wavy coral-red pennant)
    """
    reset_scene()
    mat_pole_base = make_material("FlagPoleAndBase", "#ECE4D8", roughness=0.74)
    mat_gold = make_material("FlagGoldMetal", "#FFD036", roughness=0.24, metallic=0.45, coat_weight=0.45, coat_roughness=0.10)
    mat_cloth = make_material("FlagBannerCoral", "#EB3F44", roughness=0.46, coat_weight=0.18, coat_roughness=0.18)

    # --- 1. Grounded stone & cedar pedestal + flagpole (`FlagPole`, Y in [0.0, 1.18]) ---
    bm_pole = bmesh.new()
    ped_prof = [
        (0.185, 0.000),
        (0.195, 0.025),
        (0.186, 0.068),
        (0.155, 0.095),
        (0.118, 0.110),
    ]
    add_lathe_profile(bm_pole, ped_prof, segs=12, mat_idx=0)
    collar_prof = [
        (0.108, 0.098),
        (0.114, 0.115),
        (0.102, 0.138),
        (0.062, 0.154),
    ]
    add_lathe_profile(bm_pole, collar_prof, segs=16, mat_idx=0)
    pole_prof = [
        (0.048, 0.130),
        (0.045, 0.550),
        (0.041, 0.960),
        (0.039, 1.145),
        (0.045, 1.162),
        (0.032, 1.178),
    ]
    add_lathe_profile(bm_pole, pole_prof, segs=16, mat_idx=0)
    obj_pole = link_mesh("FlagPole", bm_pole, material=mat_pole_base, smooth=True)
    ensure_uv_box(obj_pole, scale=1.5)

    def pole_base_ao(gx, gy, gz, gnx, gny, gnz, _midx):
        if gy < 0.104 and math.hypot(gx, gz) > 0.105 or gy < 0.096:
            return lerp_rgb((0.40, 0.45, 0.52), (0.60, 0.66, 0.74), smoothstep(0.0, 0.07, gy))
        return lerp_rgb((0.40, 0.25, 0.16), (0.68, 0.42, 0.24), smoothstep(0.11, 0.24, gy))

    bake_vertex_ao(obj_pole, pole_base_ao)

    # --- 2. Gleaming golden clay finial orb (`Finial`) ---
    bm_fin = bmesh.new()
    fin_prof = [
        (0.026, 0.000),
        (0.046, 0.012),
        (0.036, 0.022),
        (0.056, 0.042),
        (0.066, 0.068),
        (0.056, 0.094),
        (0.032, 0.110),
        (0.008, 0.116),
    ]
    add_lathe_profile(bm_fin, fin_prof, segs=18, mat_idx=0)
    obj_fin = link_mesh("Finial", bm_fin, material=mat_gold, smooth=True)
    obj_fin.location = g2b(0.0, 1.170, 0.0)
    ensure_uv_box(obj_fin, scale=2.0)
    bake_vertex_ao(obj_fin, lambda gx, gy, gz, *_: (1.0, 1.0, 1.0, 1.0))

    # --- 3. Sculpted wavy coral-red pennant banner + brass grommets + golden star (`FlagBanner`) ---
    bm_flag = bmesh.new()

    for gy_ring in (-0.125, 0.125):
        pts_r, rads_r = [], []
        n_r = 16
        for k in range(n_r):
            th = 2.0 * math.pi * k / n_r
            pts_r.append(Vector((0.051 * math.cos(th), gy_ring, 0.051 * math.sin(th))))
            rads_r.append(0.013)
        add_tube_along_points(bm_flag, pts_r, rads_r, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=1)

    nu, nv = 12, 6
    f_grid: List[List[bmesh.types.BMVert]] = []
    b_grid: List[List[bmesh.types.BMVert]] = []

    def pennant_pt(u: float, v: float) -> Tuple[float, float, float, float]:
        lx = 0.046 + 0.515 * u
        half_h = lerp(0.165, 0.024, u ** 1.08)
        ly = v * half_h + 0.024 * math.sin(u * math.pi * 1.45) * (u ** 0.7)
        lz_wave = 0.048 * math.sin(u * math.pi * 1.85) * (u ** 0.85)
        edge_v = math.sqrt(max(0.18, 1.0 - 0.78 * (v * v)))
        edge_u = math.sqrt(max(0.22, 1.0 - 0.72 * ((2.0 * u - 1.0) ** 4)))
        ht = 0.020 * edge_v * edge_u
        return lx, ly, lz_wave, ht

    for iu in range(nu + 1):
        u = iu / nu
        col_f, col_b = [], []
        for iv in range(nv + 1):
            v = -1.0 + 2.0 * (iv / nv)
            lx, ly, lzw, ht = pennant_pt(u, v)
            col_f.append(bm_flag.verts.new(g2b(lx, ly, lzw + ht)))
            col_b.append(bm_flag.verts.new(g2b(lx, ly, lzw - ht)))
        f_grid.append(col_f)
        b_grid.append(col_b)

    for iu in range(nu):
        for iv in range(nv):
            f1 = bm_flag.faces.new((f_grid[iu][iv], f_grid[iu + 1][iv], f_grid[iu + 1][iv + 1], f_grid[iu][iv + 1]))
            f1.material_index = 0
            f1.smooth = True
            f2 = bm_flag.faces.new((b_grid[iu][iv], b_grid[iu][iv + 1], b_grid[iu + 1][iv + 1], b_grid[iu + 1][iv]))
            f2.material_index = 0
            f2.smooth = True

    for iu in range(nu):
        f_bot = bm_flag.faces.new((b_grid[iu][0], b_grid[iu + 1][0], f_grid[iu + 1][0], f_grid[iu][0]))
        f_bot.material_index = 0
        f_bot.smooth = True
        f_top = bm_flag.faces.new((f_grid[iu][nv], f_grid[iu + 1][nv], b_grid[iu + 1][nv], b_grid[iu][nv]))
        f_top.material_index = 0
        f_top.smooth = True
    for iv in range(nv):
        f_l = bm_flag.faces.new((b_grid[0][iv], f_grid[0][iv], f_grid[0][iv + 1], b_grid[0][iv + 1]))
        f_l.material_index = 0
        f_l.smooth = True
        f_r = bm_flag.faces.new((f_grid[nu][iv], b_grid[nu][iv], b_grid[nu][iv + 1], f_grid[nu][iv + 1]))
        f_r.material_index = 0
        f_r.smooth = True

    u_star = 0.34
    sx, sy, sz_wave, sht = pennant_pt(u_star, 0.0)
    sx2, _, sz2, _ = pennant_pt(u_star + 0.05, 0.0)
    slope_yaw = -math.atan2(sz2 - sz_wave, sx2 - sx)
    star_rot = Euler((0.0, slope_yaw, 0.0), "XYZ").to_matrix()

    for side in (1.0, -1.0):
        r_out, r_in = 0.072, 0.032
        ring_v = []
        for k in range(10):
            ang = math.pi * 0.5 + 2.0 * math.pi * k / 10.0
            rr = r_out if (k % 2 == 0) else r_in
            lp = star_rot @ Vector((rr * math.cos(ang), rr * math.sin(ang), side * (sht - 0.002)))
            ring_v.append(bm_flag.verts.new(g2b(sx + lp.x, sy + lp.y, sz_wave + lp.z)))
        apex_p = star_rot @ Vector((0.0, 0.0, side * (sht + 0.022)))
        apex_v = bm_flag.verts.new(g2b(sx + apex_p.x, sy + apex_p.y, sz_wave + apex_p.z))
        for k in range(10):
            nk = (k + 1) % 10
            tri = (apex_v, ring_v[k], ring_v[nk]) if side > 0 else (apex_v, ring_v[nk], ring_v[k])
            f = bm_flag.faces.new(tri)
            f.material_index = 1
            f.smooth = False

    obj_flag = link_mesh("FlagBanner", bm_flag, materials=[mat_cloth, mat_gold], smooth=True)
    for p in obj_flag.data.polygons:
        # Keep grommets smooth, star faceted!
        if p.material_index == 1:
            avg_x = sum(obj_flag.data.vertices[vi].co.x for vi in p.vertices) / len(p.vertices)
            p.use_smooth = (avg_x < 0.08)
        else:
            p.use_smooth = True
    obj_flag.location = g2b(0.0, 0.96, 0.0)
    ensure_uv_box(obj_flag, scale=1.5)

    def flag_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            hoist = (1.0 - smoothstep(0.04, 0.14, gx)) * 0.34
            under = smoothstep(0.2, -0.7, gny) * 0.25
            return lerp_rgb((1.0, 1.0, 0.98), (0.62, 0.36, 0.34), min(1.0, hoist + under))
        # Slightly warmer antique brass tint on grommets (gx < 0.08), bright gold on star!
        if gx < 0.08:
            return (0.86, 0.80, 0.72, 1.0)
        return (1.0, 1.0, 1.0, 1.0)

    bake_vertex_ao(obj_flag, flag_ao)

    # --- 4. Real Armature (`FlagRig`) with `PoleBone`, `FinialBone`, `FlagCarriage` ---
    arm_data = bpy.data.armatures.new("FlagRig")
    arm_obj = bpy.data.objects.new("FlagRig", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    b_root = arm_data.edit_bones.new("Root")
    b_root.head = g2b(0.0, 0.0, 0.0)
    b_root.tail = g2b(0.0, 0.10, 0.0)

    b_pole = arm_data.edit_bones.new("PoleBone")
    b_pole.head = g2b(0.0, 0.0, 0.0)
    b_pole.tail = g2b(0.0, 1.17, 0.0)
    b_pole.parent = b_root

    b_fin = arm_data.edit_bones.new("FinialBone")
    b_fin.head = g2b(0.0, 1.17, 0.0)
    b_fin.tail = g2b(0.0, 1.28, 0.0)
    b_fin.parent = b_root

    b_flag = arm_data.edit_bones.new("FlagBone")
    b_flag.head = g2b(0.0, 0.96, 0.0)
    b_flag.tail = g2b(0.0, 1.12, 0.0)
    b_flag.parent = b_root

    bpy.ops.object.mode_set(mode="OBJECT")

    def bind_to_bone(child_obj: bpy.types.Object, bone_name: str, bone_len: float) -> None:
        child_obj.parent = arm_obj
        child_obj.parent_type = "BONE"
        child_obj.parent_bone = bone_name
        tail_mat = arm_obj.matrix_world @ arm_obj.pose.bones[bone_name].matrix @ Matrix.Translation((0.0, bone_len, 0.0))
        child_obj.matrix_parent_inverse = tail_mat.inverted()

    bind_to_bone(obj_pole, "PoleBone", 1.17)
    bind_to_bone(obj_fin, "FinialBone", 0.11)
    bind_to_bone(obj_flag, "FlagBone", 0.16)

    arm_obj.animation_data_create()
    pb_flag = arm_obj.pose.bones["FlagBone"]
    pb_fin = arm_obj.pose.bones["FinialBone"]
    pb_flag.rotation_mode = "XYZ"
    pb_fin.rotation_mode = "XYZ"

    # Helper to bake bone keyframes cleanly into NLA strips
    # Note: In Pose Bone local space (bone points +Y glTF up):
    #   local +Y = glTF +Y (up along flagpole!)
    #   local rot Y = yaw flutter around flagpole!
    #   local rot Z = pitch droop/lift!
    def bake_flag_clip(
        clip_name: str,
        frames_data: Sequence[Tuple[int, float, Tuple[float, float, float], Tuple[float, float, float], Tuple[float, float, float]]],
    ) -> None:
        """frames_data: (frame, flag_dy, flag_rot_xyz, flag_scale_xyz, finial_scale_xyz)"""
        act = bpy.data.actions.new(name=clip_name)
        arm_obj.animation_data.action = act
        for frame, f_dy, f_rot, f_scl, fin_scl in frames_data:
            pb_flag.location = (0.0, f_dy, 0.0)
            pb_flag.rotation_euler = f_rot
            pb_flag.scale = f_scl
            pb_flag.keyframe_insert("location", frame=frame)
            pb_flag.keyframe_insert("rotation_euler", frame=frame)
            pb_flag.keyframe_insert("scale", frame=frame)

            pb_fin.scale = fin_scl
            pb_fin.keyframe_insert("scale", frame=frame)

        track = arm_obj.animation_data.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(clip_name, frames_data[0][0], act)
        strip.name = clip_name
        arm_obj.animation_data.action = None
        # Reset rest pose
        pb_flag.location = (0.0, 0.0, 0.0)
        pb_flag.rotation_euler = (0.0, 0.0, 0.0)
        pb_flag.scale = (1.0, 1.0, 1.0)
        pb_fin.scale = (1.0, 1.0, 1.0)

    # Clip 1: IdleWave (40-frame looping cheerful alpine breeze wave at raised rest pose!)
    bake_flag_clip("IdleWave", [
        ( 1, 0.000, ( 0.00,  0.00,  0.00), (1.00, 1.00, 1.00), (1.00, 1.00, 1.00)),
        (11, 0.004, ( 0.03,  0.18,  0.05), (1.04, 0.99, 1.06), (1.00, 1.00, 1.00)),
        (21, 0.000, ( 0.00,  0.00, -0.02), (0.97, 1.01, 0.96), (1.00, 1.00, 1.00)),
        (31, 0.003, (-0.03, -0.17,  0.04), (1.03, 0.99, 1.05), (1.00, 1.00, 1.00)),
        (41, 0.000, ( 0.00,  0.00,  0.00), (1.00, 1.00, 1.00), (1.00, 1.00, 1.00)),
    ])

    # Clip 2: Raise (30-frame snappy checkpoint activation hoist + celebratory golden finial boing!)
    bake_flag_clip("Raise", [
        ( 1, -0.580, ( 0.00,  0.00, -0.18), (0.86, 0.92, 0.90), (1.00, 1.00, 1.00)),
        ( 5, -0.620, ( 0.02, -0.10, -0.22), (0.94, 0.84, 0.96), (0.96, 0.96, 0.96)),
        (13,  0.035, ( 0.04,  0.30,  0.14), (1.10, 1.08, 1.06), (1.28, 1.28, 1.28)),
        (19, -0.025, (-0.03, -0.22, -0.05), (0.95, 0.96, 0.98), (0.92, 0.92, 0.92)),
        (25,  0.008, ( 0.02,  0.10,  0.03), (1.02, 1.01, 1.02), (1.06, 1.06, 1.06)),
        (30,  0.000, ( 0.00,  0.00,  0.00), (1.00, 1.00, 1.00), (1.00, 1.00, 1.00)),
    ])

    return export_glb("checkpoint_flag.glb", has_animations=True, has_vertex_color=True)


# ---------------------------------------------------------------------------
# 5. Wonder P0/P1/P2 Lush Diorama Props & Architectural Details (9 NEW GLBs!)
# ---------------------------------------------------------------------------

def build_cliff_moss_drape() -> Dict[str, object]:
    """
    NEW P0 hanging cliff-lip moss & terracotta root drape (`cliff_moss_drape.glb`, 1 mat, matte, COLOR_0):
    Top pivot at Y = 0 hanging down to Y = -0.44, flat back near Z = 0 bulging toward +Z!
    """
    reset_scene()
    mat_moss = make_material("CliffMossDrape", "#E2F0DA", roughness=0.66)

    bm = bmesh.new()
    # 4 plump hanging emerald moss tongues cascading unevenly from Y = 0
    tongues = [
        (-0.24, -0.24, 0.048, 0.088, 0.060),
        (-0.07, -0.38, 0.056, 0.095, 0.068),
        ( 0.11, -0.30, 0.050, 0.086, 0.062),
        ( 0.26, -0.20, 0.044, 0.075, 0.055),
    ]
    for tx, y_end, z_bulge, rx_top, rz_b in tongues:
        pts, rads = [], []
        for s in range(6):
            t = s / 5.0
            gy = lerp(0.0, y_end, t)
            gz = z_bulge * math.sin(math.pi * (0.25 + 0.72 * t))
            pts.append(Vector((tx + 0.015 * math.sin(t * 4.0 + tx * 8.0), gy, gz)))
            rads.append(lerp(rx_top, rx_top * 0.45, t ** 1.25))
        add_tube_along_points(bm, pts, rads, ring_segs=8, cap_ends=True, mat_idx=0, scale_x_z=(1.05, 0.65))

    # 2 cute curled terracotta roots peeking out below the moss tongues
    for rx0, r_end, curl in [(-0.14, -0.43, 0.055), (0.17, -0.39, -0.050)]:
        r_pts, r_rads = [], []
        for s in range(7):
            t = s / 6.0
            r_pts.append(Vector((rx0 + curl * (t ** 1.8), lerp(-0.14, r_end, t), 0.025 + 0.032 * math.sin(t * math.pi))))
            r_rads.append(lerp(0.020, 0.007, t))
        add_tube_along_points(bm, r_pts, r_rads, ring_segs=6, cap_ends=True, mat_idx=0)

    obj = link_mesh("CliffMossDrape", bm, material=mat_moss, smooth=True)
    ensure_uv_box(obj, scale=2.0)

    c_moss_hi = hex_to_linear("#78CE3C")[:3]
    c_moss_lo = hex_to_linear("#357D2A")[:3]
    c_root = hex_to_linear("#8C5230")[:3]

    def moss_ao(gx, gy, gz, gnx, gny, gnz, _m):
        # Lush emerald-to-lime moss tongues on top (gy > -0.30), warm cedar roots at lower tips (gy < -0.32)!
        is_root = 1.0 - smoothstep(-0.38, -0.30, gy)
        sun_t = smoothstep(-0.30, 0.00, gy) * 0.55 + smoothstep(-0.2, 0.8, gny) * 0.45
        moss_c = lerp_rgb(c_moss_lo, c_moss_hi, min(1.0, sun_t))[:3]
        return lerp_rgb(moss_c, c_root, is_root)

    bake_vertex_ao(obj, moss_ao)
    return export_glb("cliff_moss_drape.glb", has_vertex_color=True)


def build_waterfall_rocks() -> Dict[str, object]:
    """
    NEW P0 mossy river boulder cluster framing waterfall lips & plunges (`waterfall_rocks.glb`):
    1 material, matte, COLOR_0 wet-slate base + sunlit pastel limestone + mossy green crowns, grounded Y = 0!
    """
    reset_scene()
    mat_rock = make_material("WaterfallMossRock", "#DCE4EA", roughness=0.72)

    bm = bmesh.new()
    # 5 chunky clustered smooth river boulders (flattened softly at Y = 0!)
    rocks = [
        (-0.22, 0.14,  0.04, 0.20, 0.18, 0.17, ( 0.08,  0.30, -0.10)),
        ( 0.04, 0.18, -0.04, 0.23, 0.22, 0.19, (-0.06, -0.45,  0.08)),
        ( 0.26, 0.12,  0.06, 0.17, 0.15, 0.15, ( 0.10,  0.85,  0.06)),
        (-0.08, 0.09,  0.16, 0.14, 0.11, 0.13, ( 0.05,  1.20, -0.05)),
        ( 0.16, 0.08, -0.14, 0.15, 0.11, 0.13, (-0.08, -1.10,  0.04)),
    ]
    for cx, cy, cz, rx, ry, rz, rot in rocks:
        vs = add_ellipsoid(bm, (cx, cy, cz), (rx, ry, rz), rot, u_segs=10, v_rings=6, mat_idx=0, flatten_bottom_y=0.0)
        for v in vs:
            gx, gy, gz = b2g(v.co)
            wob = 1.0 + 0.06 * math.sin(gx * 16.0 + gz * 12.0) * math.cos(gy * 14.0)
            v.co = g2b(gx * wob, max(0.0, gy), gz * wob)

    obj = link_mesh("WaterfallRocks", bm, material=mat_rock, smooth=True)
    ensure_uv_box(obj, scale=1.4)

    c_rock_hi = hex_to_linear("#96A6B4")[:3]
    c_rock_wet = hex_to_linear("#566678")[:3]
    c_rock_moss = hex_to_linear("#58B43E")[:3]

    def wrock_ao(gx, gy, gz, gnx, gny, gnz, _m):
        # Wet darker river-slate base -> sunlit warm river boulder -> lush green moss on upward crowns!
        wet = (1.0 - smoothstep(0.0, 0.12, gy)) * 0.65
        moss = smoothstep(0.52, 0.86, gny) * smoothstep(0.14, 0.28, gy) * 0.90
        stone = lerp_rgb(c_rock_hi, c_rock_wet, wet)[:3]
        return lerp_rgb(stone, c_rock_moss, moss)

    bake_vertex_ao(obj, wrock_ao)
    return export_glb("waterfall_rocks.glb", has_vertex_color=True)


def build_meadow_bush() -> Dict[str, object]:
    """
    NEW P0 Mario Wonder chunky 6-lobe pastel meadow hedge puff (`meadow_bush.glb`):
    1 material, matte, COLOR_0 sunlit lime-emerald tops, cool teal-emerald base shadows & tucked berry buds!
    Grounded Y = 0..0.52, width ~0.78.
    """
    reset_scene()
    mat_bush = make_material("WonderMeadowBush", "#F0F8E8", roughness=0.62)

    bm = bmesh.new()
    # 6 lush plump overlapping foliage puffs
    lobes = [
        ( 0.00, 0.25,  0.00, 0.27, 0.27, 0.25),  # grand center crown
        (-0.24, 0.19,  0.03, 0.21, 0.20, 0.20),  # left shoulder
        ( 0.24, 0.18,  0.02, 0.20, 0.19, 0.20),  # right shoulder
        (-0.11, 0.16,  0.16, 0.18, 0.17, 0.16),  # front-left cheek
        ( 0.12, 0.16,  0.15, 0.17, 0.16, 0.16),  # front-right cheek
        ( 0.00, 0.20, -0.15, 0.22, 0.20, 0.18),  # back body
    ]
    for cx, cy, cz, rx, ry, rz in lobes:
        add_ellipsoid(bm, (cx, cy, cz), (rx, ry, rz), u_segs=12, v_rings=7, mat_idx=0, flatten_bottom_y=0.0)

    # 5 tiny tucked coral-pink & butter-yellow blossom/berry buds on front face (tinted via COLOR_0!)
    buds = [
        (-0.15, 0.30, 0.21),
        ( 0.05, 0.36, 0.21),
        ( 0.21, 0.25, 0.18),
        (-0.26, 0.22, 0.17),
        ( 0.09, 0.20, 0.27),
    ]
    for bx, by, bz in buds:
        add_ellipsoid(bm, (bx, by, bz), (0.040, 0.038, 0.036), u_segs=8, v_rings=5, mat_idx=0)

    for v in bm.verts:
        gx, gy, gz = b2g(v.co)
        if gy < 0.0:
            v.co = g2b(gx, 0.0, gz)

    obj = link_mesh("MeadowBush", bm, material=mat_bush, smooth=True)
    _apply_smooth_dome_uv(obj, scale=1.15)

    c_bush_top = hex_to_linear("#78D844")[:3]
    c_bush_mid = hex_to_linear("#44AC3E")[:3]
    c_bush_bot = hex_to_linear("#22683C")[:3]
    c_berry_a = hex_to_linear("#FF5C74")
    c_berry_b = hex_to_linear("#FFD438")

    def bush_ao(gx, gy, gz, gnx, gny, gnz, _m):
        for idx, (bx, by, bz) in enumerate(buds):
            if math.sqrt((gx - bx) ** 2 + (gy - by) ** 2 + (gz - bz) ** 2) < 0.044:
                return c_berry_a if (idx % 2 == 0) else c_berry_b
        top_t = smoothstep(0.18, 0.50, gy) * 0.55 + smoothstep(0.10, 0.85, gny) * 0.45
        bot_t = (1.0 - smoothstep(0.00, 0.18, gy)) * 0.65 + smoothstep(0.05, -0.75, gny) * 0.50
        hi = lerp_rgb(c_bush_mid, c_bush_top, min(1.0, top_t))[:3]
        return lerp_rgb(hi, c_bush_bot, min(1.0, bot_t))

    bake_vertex_ao(obj, bush_ao)
    return export_glb("meadow_bush.glb", has_vertex_color=True)


def build_flower_cluster() -> Dict[str, object]:
    """
    NEW P0 lush multi-bloom wildflower & heart-clover cluster (`flower_cluster.glb`):
    2 materials (`FlowerClusterLeaf` matte + `FlowerClusterBloom` glazed multi-hue petals via COLOR_0!),
    grounded Y = 0..0.28!
    """
    reset_scene()
    mat_leaf = make_material("FlowerClusterLeaf", "#58C242", roughness=0.58)
    mat_bloom = make_material("FlowerClusterBloom", "#FFFFFF", roughness=0.28, coat_weight=0.45, coat_roughness=0.10)

    bm = bmesh.new()
    # 5 lush heart-clover base leaves hugging Y = 0.02..0.06
    for k in range(5):
        ang = 2.0 * math.pi * k / 5.0 + 0.3
        lx, lz = 0.11 * math.cos(ang), 0.11 * math.sin(ang)
        add_ellipsoid(bm, (lx, 0.036, lz), (0.068, 0.020, 0.052), (0.12, -ang, 0.22), 8, 5, mat_idx=0)

    # 3 cheerful varied-height blossoms (coral-pink, butter-yellow, pastel-sky via COLOR_0!)
    blossoms = [
        (-0.08, 0.21,  0.04,  0.18, -0.22, (1.00, 0.48, 0.64)),  # coral pink
        ( 0.09, 0.25, -0.02, -0.14,  0.20, (1.00, 0.86, 0.26)),  # sunlit butter
        ( 0.01, 0.16,  0.10,  0.26,  0.05, (0.64, 0.86, 1.00)),  # sky blossom
    ]
    for bx, bh, bz, rx, rz, _col in blossoms:
        pts = [Vector((bx * 0.4, 0.0, bz * 0.4)), Vector((bx * 0.8, bh * 0.52, bz * 0.8)), Vector((bx, bh, bz))]
        add_tube_along_points(bm, pts, [0.014, 0.012, 0.010], ring_segs=6, cap_ends=True, mat_idx=0)
        head_rot = Euler((rx, 0.0, rz), "XYZ").to_matrix()
        # Golden center button
        add_ellipsoid(bm, (bx, bh + 0.010, bz), (0.026, 0.020, 0.026), (rx, 0.0, rz), 10, 5, mat_idx=1)
        # 5 plump petals
        for p in range(5):
            pa = 2.0 * math.pi * p / 5.0
            off = head_rot @ Vector((0.044 * math.cos(pa), 0.0, 0.044 * math.sin(pa)))
            add_ellipsoid(bm, (bx + off.x, bh + off.y, bz + off.z), (0.028, 0.013, 0.024), (rx, -pa, rz), 8, 5, mat_idx=1)

    for v in bm.verts:
        gx, gy, gz = b2g(v.co)
        if gy < 0.0:
            v.co = g2b(gx, 0.0, gz)

    obj = link_mesh("FlowerCluster", bm, materials=[mat_leaf, mat_bloom], smooth=True)
    ensure_uv_box(obj, scale=2.0)

    def flw_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            return lerp_rgb((0.58, 0.72, 0.52), (1.0, 1.0, 0.94), smoothstep(0.0, 0.09, gy))
        # Match nearest blossom center: inner core = sunny gold, outer petals = per-flower pastel hue!
        best_d = 999.0
        best_c = (1.0, 1.0, 1.0)
        for bx, bh, bz, _, _, col in blossoms:
            d = math.sqrt((gx - bx) ** 2 + (gy - bh) ** 2 + (gz - bz) ** 2)
            if d < best_d:
                best_d = d
                best_c = col
        if best_d < 0.029:
            return (1.00, 0.84, 0.18, 1.0)
        return (best_c[0], best_c[1], best_c[2], 1.0)

    bake_vertex_ao(obj, flw_ao)
    mat_flw_unified = make_material("FlowerClusterClay", "#FFFFFF", roughness=0.40, coat_weight=0.24, coat_roughness=0.12)
    merge_materials_to_vertex_color(obj, mat_flw_unified)
    return export_glb("flower_cluster.glb", has_vertex_color=True)


def build_fg_fern_frond() -> Dict[str, object]:
    """
    NEW P1 foreground soft-focus diorama framing frond cluster (`fg_fern_frond.glb`):
    1 material, matte, COLOR_0 rich deep-emerald to sunlit lime tips, grounded Y = 0..0.84!
    """
    reset_scene()
    mat_fern = make_material("ForegroundFern", "#48AE44", roughness=0.64)

    bm = bmesh.new()
    # 3 graceful arching fern fronds fanning out for cinematic macro-lens foreground framing!
    fronds = [
        (-0.32, 0.84, 0.42, 0.24),
        ( 0.08, 0.72, 0.52, 0.22),
        ( 0.44, 0.58, 0.36, 0.20),
    ]
    for yaw, h_max, reach, leaf_w in fronds:
        rot_y = Euler((0.0, yaw, 0.0), "XYZ").to_matrix()
        spine_pts, spine_rads = [], []
        for s in range(5):
            t = s / 4.0
            lp = rot_y @ Vector((reach * (t ** 1.35), h_max * math.sin(t * math.pi * 0.62), 0.06 * math.sin(t * math.pi)))
            spine_pts.append(lp)
            spine_rads.append(lerp(0.024, 0.008, t))
        add_tube_along_points(bm, spine_pts, spine_rads, ring_segs=5, cap_ends=True, mat_idx=0)
        # Paired chunky clay fern leaflets along upper 70% of rachis
        for k in range(3):
            t = 0.28 + 0.25 * k
            base_p = rot_y @ Vector((reach * (t ** 1.35), h_max * math.sin(t * math.pi * 0.62), 0.06 * math.sin(t * math.pi)))
            l_len = leaf_w * (1.15 - 0.55 * t)
            for side in (-1.0, 1.0):
                _add_sculpted_leaf(bm, base_p, yaw + side * 0.95, 0.15 - 0.30 * t, side * 0.55, l_len, l_len * 0.58, mat_idx=0)

    for v in bm.verts:
        gx, gy, gz = b2g(v.co)
        if gy < 0.0:
            v.co = g2b(gx, 0.0, gz)

    obj = link_mesh("FgFernFrond", bm, material=mat_fern, smooth=True)
    ensure_uv_box(obj, scale=1.2)
    bake_vertex_ao(
        obj,
        lambda gx, gy, gz, gnx, gny, gnz, _m: lerp_rgb((0.26, 0.48, 0.32), (1.00, 1.00, 0.78), smoothstep(0.0, 0.75, gy)),
    )
    return export_glb("fg_fern_frond.glb", has_vertex_color=True)


def build_ladder_rail_post() -> Dict[str, object]:
    """
    NEW P1 sculpted beveled cedar ladder side-rail segment (`ladder_rail_post.glb`):
    Tileable Y in [0.0, 1.0], radius ~0.036, rounded finial cap + twin hemp lashing collars, 1 mat, matte!
    """
    reset_scene()
    mat_rail = make_material("LadderRailCedar", "#E6CCB0", roughness=0.74)

    bm = bmesh.new()
    prof = [
        (0.030, 0.000),
        (0.036, 0.020),
        (0.035, 0.250),
        (0.037, 0.500),
        (0.035, 0.750),
        (0.036, 0.935),
        (0.042, 0.960),  # rounded finial shoulder collar
        (0.038, 0.985),
        (0.020, 1.000),
    ]
    add_lathe_profile(bm, prof, segs=12, mat_idx=0)

    # Hemp lashing collar rings at Y = 0.22 and 0.72 matching ladder rung spacing!
    for ly in (0.22, 0.72):
        pts, rads = [], []
        for k in range(14):
            th = 2.0 * math.pi * k / 14
            pts.append(Vector((0.041 * math.cos(th), ly + 0.003 * math.sin(th * 3.0), 0.041 * math.sin(th))))
            rads.append(0.009)
        add_tube_along_points(bm, pts, rads, ring_segs=5, closed_loop=True, cap_ends=False, mat_idx=0)

    obj = link_mesh("LadderRailPost", bm, material=mat_rail, smooth=True)
    ensure_uv_box(obj, scale=2.0)

    c_lr_hi, c_lr_lo = hex_to_linear("#AA6336")[:3], hex_to_linear("#583018")[:3]
    c_lr_rp_hi, c_lr_rp_lo = hex_to_linear("#E4C892")[:3], hex_to_linear("#9C7E52")[:3]

    def lrail_ao(gx, gy, gz, gnx, gny, gnz, _m):
        r = math.hypot(gx, gz)
        is_rope = (r > 0.0375) and (abs(gy - 0.22) < 0.022 or abs(gy - 0.72) < 0.022)
        if is_rope:
            return lerp_rgb(c_lr_rp_hi, c_lr_rp_lo, smoothstep(0.2, -0.7, gny) * 0.52)
        lash = max(math.exp(-((gy - 0.22) / 0.03) ** 2), math.exp(-((gy - 0.72) / 0.03) ** 2)) * 0.44
        back = smoothstep(0.2, -0.8, gnz) * 0.30
        return lerp_rgb(c_lr_hi, c_lr_lo, min(1.0, lash + back))

    bake_vertex_ao(obj, lrail_ao)
    return export_glb("ladder_rail_post.glb", has_vertex_color=True)


def build_dewdrop_leaf() -> Dict[str, object]:
    """
    NEW P2 charming clover leaf cradling 2 gleaming glazed dewdrops (`dewdrop_leaf.glb`):
    2 mats (`DewCloverLeaf` matte + `DewdropBead` high-gloss ceramic water bead r=0.06, cc=0.90), grounded Y = 0!
    """
    reset_scene()
    mat_leaf = make_material("DewCloverLeaf", "#5EC846", roughness=0.54)
    mat_dew = make_material("DewdropBead", "#D8F6FF", roughness=0.06, metallic=0.05, coat_weight=0.90, coat_roughness=0.03)

    bm = bmesh.new()
    # 3 plump rounded clover leaflets fanning out from tiny stem
    add_tube_along_points(bm, [Vector((0, 0, 0)), Vector((0, 0.055, 0))], [0.014, 0.012], ring_segs=6, mat_idx=0)
    for k in range(3):
        ang = 2.0 * math.pi * k / 3.0 + 0.35
        cx, cz = 0.068 * math.cos(ang), 0.068 * math.sin(ang)
        add_ellipsoid(bm, (cx, 0.064, cz), (0.066, 0.018, 0.058), (0.10, -ang, 0.12), 10, 6, mat_idx=0)

    # 2 gleaming plump water dewdrops perched on the front leaflets!
    add_ellipsoid(bm, ( 0.062, 0.092,  0.036), (0.026, 0.022, 0.026), u_segs=12, v_rings=7, mat_idx=1)
    add_ellipsoid(bm, (-0.048, 0.086,  0.054), (0.017, 0.015, 0.017), u_segs=10, v_rings=6, mat_idx=1)

    obj = link_mesh("DewdropLeaf", bm, materials=[mat_leaf, mat_dew], smooth=True)
    ensure_uv_box(obj, scale=2.5)
    bake_vertex_ao(
        obj,
        lambda gx, gy, gz, gnx, gny, gnz, midx: (
            (1.0, 1.0, 1.0, 1.0)
            if midx == 1
            else lerp_rgb((0.55, 0.74, 0.44), (1.0, 1.0, 0.90), smoothstep(0.0, 0.075, gy))
        ),
    )
    return export_glb("dewdrop_leaf.glb", has_vertex_color=True)


def build_bridge_anchor_bracket() -> Dict[str, object]:
    """
    NEW P2 beveled cedar & gunmetal iron bridge-to-cliff anchor bracket (`bridge_anchor_bracket.glb`):
    2 materials (`AnchorTimber` matte + `AnchorIron` satin gunmetal), grounded Y = 0..0.28!
    """
    reset_scene()
    mat_wood = make_material("AnchorTimber", "#9C5B32", roughness=0.72)
    mat_iron = make_material("AnchorIron", "#445064", roughness=0.34, metallic=0.78)

    parts: List[bpy.types.Object] = []
    # 1. Chunky beveled cedar timber shoe block (Y in [0.0, 0.22])
    bm_w = bmesh.new()
    bmesh.ops.create_cube(bm_w, size=1.0, matrix=Matrix.Translation(g2b(0.0, 0.11, 0.0)) @ Matrix.Diagonal((0.30, 0.26, 0.22, 1.0)))
    o_w = link_mesh("AnchorBlock", bm_w, materials=[mat_wood, mat_iron], smooth=True)
    bev = o_w.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.022
    bev.segments = 2
    apply_modifiers(o_w)
    set_smooth(o_w, True)
    parts.append(o_w)

    # 2. Satin gunmetal U-strap collar + 2 top rivets + front cable anchor ring
    bm_i = bmesh.new()
    bmesh.ops.create_cube(bm_i, size=1.0, matrix=Matrix.Translation(g2b(0.0, 0.135, 0.0)) @ Matrix.Diagonal((0.33, 0.09, 0.20, 1.0)))
    for f in bm_i.faces:
        f.material_index = 1
    o_strap = link_mesh("AnchorStrap", bm_i, materials=[mat_wood, mat_iron], smooth=True)
    bev2 = o_strap.modifiers.new("Bevel", "BEVEL")
    bev2.width = 0.012
    bev2.segments = 2
    apply_modifiers(o_strap)
    set_smooth(o_strap, True)
    parts.append(o_strap)

    bm_r = bmesh.new()
    for rx in (-0.09, 0.09):
        add_ellipsoid(bm_r, (rx, 0.228, 0.0), (0.022, 0.014, 0.022), u_segs=8, v_rings=5, mat_idx=1)
    # Sturdy iron anchor eye-ring on top
    ring_pts, ring_rads = [], []
    for k in range(14):
        th = 2.0 * math.pi * k / 14
        ring_pts.append(Vector((0.055 * math.cos(th), 0.235 + 0.045 * math.sin(th), 0.0)))
        ring_rads.append(0.016)
    add_tube_along_points(bm_r, ring_pts, ring_rads, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=1)
    parts.append(link_mesh("AnchorRing", bm_r, materials=[mat_wood, mat_iron], smooth=True))

    obj = join_objects(parts, "BridgeAnchorBracket")
    ensure_uv_box(obj, scale=2.0)
    bake_vertex_ao(
        obj,
        lambda gx, gy, gz, gnx, gny, gnz, midx: (
            (1.0, 1.0, 1.0, 1.0)
            if midx == 1
            else lerp_rgb((0.52, 0.36, 0.24), (1.0, 0.98, 0.94), smoothstep(0.0, 0.14, gy))
        ),
    )
    return export_glb("bridge_anchor_bracket.glb", has_vertex_color=True)


def build_wooden_fence() -> Dict[str, object]:
    """
    NEW P2 tileable rustic alpine split-rail pasture fence (`wooden_fence.glb`):
    1 material (`PastureFenceWood`, matte, COLOR_0 tints cedar posts/rails + hemp ties!),
    grounded Y = 0..0.46, tileable width X in [-0.50, +0.50]!
    """
    reset_scene()
    mat_fence = make_material("PastureFenceWood", "#ECDAC4", roughness=0.76)

    parts: List[bpy.types.Object] = []
    # 1. Two chunky chamfered fence posts at X = -0.34 and +0.34 (Y in [0.0, 0.46])
    bm_p = bmesh.new()
    post_prof = [(0.048, 0.000), (0.050, 0.03), (0.046, 0.41), (0.040, 0.445), (0.020, 0.460)]
    for px, lean in [(-0.34, -0.04), (0.34, 0.03)]:
        add_lathe_profile(bm_p, post_prof, segs=10, center=(px, 0.0, 0.0), rot_euler_gltf=(0.0, 0.0, lean), mat_idx=0)
    for v in bm_p.verts:
        gx, gy, gz = b2g(v.co)
        if gy < 0.0:
            v.co = g2b(gx, 0.0, gz)
    parts.append(link_mesh("FencePosts", bm_p, material=mat_fence, smooth=True))

    # 2. Two rustic split-timber horizontal rails spanning X in [-0.50, +0.50] (seamless tiling!)
    for idx, ry in enumerate((0.17, 0.34)):
        bm_r = bmesh.new()
        bmesh.ops.create_cube(bm_r, size=1.0, matrix=Matrix.Translation(g2b(0.0, ry, 0.042)) @ Matrix.Diagonal((1.00, 0.042, 0.072, 1.0)))
        o_r = link_mesh(f"FenceRail_{idx}", bm_r, material=mat_fence, smooth=True)
        bev = o_r.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.012
        bev.segments = 2
        apply_modifiers(o_r)
        set_smooth(o_r, True)
        parts.append(o_r)

    # 3. Hemp lashing ties at the 4 post-rail joints
    bm_t = bmesh.new()
    for px in (-0.34, 0.34):
        for ry in (0.17, 0.34):
            t_pts, t_rads = [], []
            for k in range(12):
                th = 2.0 * math.pi * k / 12
                t_pts.append(Vector((px + 0.056 * math.cos(th), ry + 0.044 * math.sin(th), 0.015 + 0.060 * math.sin(th))))
                t_rads.append(0.010)
            add_tube_along_points(bm_t, t_pts, t_rads, ring_segs=5, closed_loop=True, cap_ends=False, mat_idx=0)
    parts.append(link_mesh("FenceTies", bm_t, material=mat_fence, smooth=True))

    obj = join_objects(parts, "WoodenFence")
    ensure_uv_box(obj, scale=1.5)

    c_fn_rail = hex_to_linear("#C27844")[:3]
    c_fn_post = hex_to_linear("#965630")[:3]
    c_fn_dark = hex_to_linear("#4E2B16")[:3]
    c_fn_rp_hi, c_fn_rp_lo = hex_to_linear("#E4C892")[:3], hex_to_linear("#9A7E50")[:3]

    def fence_ao(gx, gy, gz, gnx, gny, gnz, _m):
        if gz > 0.065 and (abs(gx + 0.34) < 0.075 or abs(gx - 0.34) < 0.075):
            return lerp_rgb(c_fn_rp_hi, c_fn_rp_lo, smoothstep(0.2, -0.7, gny) * 0.5)
        is_rail = gz > 0.020 and (abs(gy - 0.17) < 0.045 or abs(gy - 0.34) < 0.045)
        base_col = c_fn_rail if is_rail else c_fn_post
        g_sh = (1.0 - smoothstep(0.0, 0.10, gy)) * 0.48
        under = smoothstep(0.15, -0.75, gny) * 0.38
        return lerp_rgb(base_col, c_fn_dark, min(1.0, g_sh + under))

    bake_vertex_ao(obj, fence_ao)
    return export_glb("wooden_fence.glb", has_vertex_color=True)
