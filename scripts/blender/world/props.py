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
    join_objects,
    lerp,
    lerp_rgb,
    link_mesh,
    make_material,
    reset_scene,
    set_smooth,
    smoothstep,
)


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
            # Subtle warm shade on underside/back of vine twist
            back = smoothstep(0.2, -0.8, gnz) * 0.35
            return lerp_rgb((1.0, 1.0, 0.96), (0.42, 0.56, 0.34), back)
        # Leaf base-to-tip fresh gradient + shaded underside
        r_out = math.hypot(gx, gz)
        stem_sh = (1.0 - smoothstep(0.02, 0.12, r_out)) * 0.42
        under = smoothstep(0.15, -0.75, gny) * 0.40
        return lerp_rgb((1.0, 1.0, 0.92), (0.40, 0.62, 0.32), min(1.0, stem_sh + under))

    bake_vertex_ao(obj, vine_ao)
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

    obj = link_mesh("RopeSegment", bm, material=mat_rope, smooth=True)
    ensure_uv_box(obj, scale=2.0)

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
    NEW: Grounded rustic alpine trail signpost (base Y = 0, H ~0.78).
    Mossy cobble stones at base + tapered cedar post + beveled arrow board pointing +X + hemp lashings!
    """
    reset_scene()
    mat_post = make_material("SignPostCedar", "#8E5330", roughness=0.76)
    mat_board = make_material("SignBoardHoney", "#C88048", roughness=0.68)
    mat_rope = make_material("SignHempRope", "#DCC08A", roughness=0.84)
    mat_stone = make_material("SignBaseStone", "#8E9CA8", roughness=0.82)
    mat_mark = make_material("SignArrowCarve", "#6E3E22", roughness=0.78)

    parts: List[bpy.types.Object] = []

    # 1. Tapered cedar timber post (Y in [0.0, 0.78]) + cozy base pebbles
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
        # Subtle charming storybook tilt along X
        gx += 0.016 * math.sin(gy * 3.8)
        v.co = g2b(gx, gy, gz)

    # 3 grounded cobble stones tucked neatly around base (clamped so min.y == 0.0!)
    for cx, cz, rx, ry, rz, yaw in [
        (-0.072,  0.048, 0.066, 0.046, 0.056,  0.4),
        ( 0.078,  0.036, 0.060, 0.042, 0.052, -0.5),
        (-0.012, -0.068, 0.068, 0.044, 0.054,  1.1),
    ]:
        add_ellipsoid(bm_post, (cx, ry * 0.62, cz), (rx, ry, rz), (0.0, yaw, 0.0), 10, 6, mat_idx=3, flatten_bottom_y=0.0)
    for v in bm_post.verts:
        gx, gy, gz = b2g(v.co)
        if gy < 0.0:
            v.co = g2b(gx, 0.0, gz)
    obj_post = link_mesh("SignPostBody", bm_post, materials=[mat_post, mat_board, mat_rope, mat_stone, mat_mark], smooth=True)
    parts.append(obj_post)

    # 2. Chunky sculpted arrow plank pointing boldly toward +X (Y in [0.43, 0.65], Z in [0.025, 0.095])
    bm_board = bmesh.new()
    # 5-point pentagon arrow silhouette in XY plane (X in [-0.25, +0.36], Y in [0.435, 0.645])
    poly_xy = [
        (-0.250, 0.440),
        ( 0.195, 0.432),
        ( 0.365, 0.540),  # crisp arrowhead tip pointing +X!
        ( 0.195, 0.648),
        (-0.250, 0.640),
    ]
    z_back, z_front = 0.022, 0.092
    vf = [bm_board.verts.new(g2b(x, y, z_front)) for x, y in poly_xy]
    vb = [bm_board.verts.new(g2b(x, y, z_back)) for x, y in poly_xy]
    bm_board.faces.new(tuple(vf)).material_index = 1
    bm_board.faces.new(tuple(reversed(vb))).material_index = 1
    n_p = len(poly_xy)
    for i in range(n_p):
        ni = (i + 1) % n_p
        bm_board.faces.new((vb[i], vb[ni], vf[ni], vf[i])).material_index = 1
    obj_board = link_mesh("SignBoard", bm_board, materials=[mat_post, mat_board, mat_rope, mat_stone, mat_mark], smooth=True)
    bev = obj_board.modifiers.new("BoardBevel", "BEVEL")
    bev.width = 0.018
    bev.segments = 2
    apply_modifiers(obj_board)
    set_smooth(obj_board, True)
    parts.append(obj_board)

    # 3. Raised carved dark-wood chevron arrow motif on front (+Z) face + criss-cross hemp lashings
    bm_dec = bmesh.new()
    # Directional chevron bars on front of arrow board
    chev_pts = [
        Vector((-0.145, 0.540, 0.096)),
        Vector(( 0.145, 0.540, 0.096)),
    ]
    add_tube_along_points(bm_dec, chev_pts, [0.014, 0.014], ring_segs=6, cap_ends=True, mat_idx=4, scale_x_z=(1.0, 0.55))
    for sy in (-1.0, 1.0):
        add_tube_along_points(
            bm_dec,
            [Vector((0.065, 0.540 + sy * 0.056, 0.096)), Vector((0.168, 0.540, 0.096))],
            [0.013, 0.013],
            ring_segs=6,
            cap_ends=True,
            mat_idx=4,
            scale_x_z=(1.0, 0.55),
        )

    # 2 criss-cross hemp lashings cinching the signboard to the post
    for sign_d in (-1.0, 1.0):
        pts_l, rads_l = [], []
        n_l = 20
        for k in range(n_l):
            th = 2.0 * math.pi * k / n_l
            c, s = math.cos(th), math.sin(th)
            # Elliptical wrap around post & plank intersection
            rx_l = 0.072 * c
            ry_l = 0.540 + sign_d * 0.088 * c + 0.036 * s
            rz_l = 0.022 + 0.084 * s
            pts_l.append(Vector((rx_l, ry_l, rz_l)))
            rads_l.append(0.012)
        add_tube_along_points(bm_dec, pts_l, rads_l, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=2)

    obj_dec = link_mesh("SignDetails", bm_dec, materials=[mat_post, mat_board, mat_rope, mat_stone, mat_mark], smooth=True)
    parts.append(obj_dec)

    obj = join_objects(parts, "Signpost")
    ensure_uv_box(obj, scale=1.5)

    def sign_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            base = (1.0 - smoothstep(0.0, 0.14, gy)) * 0.50
            board_sh = math.exp(-((gy - 0.54) / 0.12) ** 2) * smoothstep(-0.02, 0.05, gz) * 0.45
            return lerp_rgb((1.0, 1.0, 0.96), (0.44, 0.30, 0.20), min(1.0, base + board_sh))
        if midx == 1:
            under = smoothstep(0.05, -0.7, gny) * 0.38
            rope_sh = math.exp(-(gx / 0.09) ** 2) * 0.28
            return lerp_rgb((1.0, 1.0, 0.96), (0.56, 0.38, 0.24), min(1.0, under + rope_sh))
        if midx == 3:
            return lerp_rgb((0.68, 0.72, 0.76), (1.0, 1.0, 1.0), smoothstep(0.0, 0.05, gy))
        return lerp_rgb((1.0, 1.0, 0.96), (0.64, 0.52, 0.38), smoothstep(0.2, -0.7, gny) * 0.48)

    bake_vertex_ao(obj, sign_ao)
    return export_glb("signpost.glb", has_vertex_color=True)


# ---------------------------------------------------------------------------
# 4. Animated Checkpoint Flag (checkpoint_flag.glb — NEW!)
# ---------------------------------------------------------------------------

def build_checkpoint_flag() -> Dict[str, object]:
    """
    NEW: Sculpted clay diorama checkpoint flag (base Y = 0, H = 1.28) with real Armature (`FlagRig`)
    and 2 baked NLA clips:
      - `IdleWave` (looping 40f breeze wave at raised rest pose)
      - `Raise` (30f energetic slide-up from dormant bottom position to raised pose + finial pop!)
    Bone-parented rigid parts (zero SkinnedMesh) so both `.clone()` and `SkeletonUtils.clone()` work cleanly!
    """
    reset_scene()
    mat_stone = make_material("FlagBaseStone", "#8B99A8", roughness=0.80)
    mat_pole = make_material("FlagPoleCedar", "#9D5E34", roughness=0.70)
    mat_gold = make_material("FlagGoldFinial", "#FFD036", roughness=0.24, metallic=0.35, coat_weight=0.48, coat_roughness=0.10)
    mat_cloth = make_material("FlagBannerCoral", "#EB3F44", roughness=0.46, coat_weight=0.18, coat_roughness=0.18)
    mat_brass = make_material("FlagGrommetBrass", "#E2B14A", roughness=0.30, metallic=0.72)

    # --- 1. Grounded stone & cedar pedestal + flagpole (`PoleBase`, Y in [0.0, 1.18]) ---
    bm_pole = bmesh.new()
    # Octagonal beveled stone plinth + warm timber collar + tapered cedar pole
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
    add_lathe_profile(bm_pole, collar_prof, segs=16, mat_idx=1)
    pole_prof = [
        (0.048, 0.130),
        (0.045, 0.550),
        (0.041, 0.960),
        (0.039, 1.145),
        (0.045, 1.162),
        (0.032, 1.178),
    ]
    add_lathe_profile(bm_pole, pole_prof, segs=16, mat_idx=1)
    obj_pole = link_mesh("FlagPole", bm_pole, materials=[mat_stone, mat_pole], smooth=True)
    ensure_uv_box(obj_pole, scale=1.5)
    bake_vertex_ao(
        obj_pole,
        lambda gx, gy, gz, gnx, gny, gnz, midx: (
            lerp_rgb((0.68, 0.72, 0.78), (1.0, 1.0, 1.0), smoothstep(0.0, 0.07, gy))
            if midx == 0
            else lerp_rgb((0.60, 0.44, 0.30), (1.0, 0.99, 0.95), smoothstep(0.11, 0.24, gy))
        ),
    )

    # --- 2. Gleaming golden clay finial orb (`Finial`, local origin at world Y = 1.18) ---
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
    # Local origin sits on the pole at world (0.0, 0.96, 0.0)! Pennant spans local X in [0.042, 0.56], Y in [-0.17, +0.17].
    bm_flag = bmesh.new()

    # Two brass grommet collars sliding neatly around the flagpole at local Y = -0.125 and +0.125
    for gy_ring in (-0.125, 0.125):
        pts_r, rads_r = [], []
        n_r = 16
        for k in range(n_r):
            th = 2.0 * math.pi * k / n_r
            pts_r.append(Vector((0.051 * math.cos(th), gy_ring, 0.051 * math.sin(th))))
            rads_r.append(0.013)
        add_tube_along_points(bm_flag, pts_r, rads_r, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=2)

    # Thick sculpted pillowy wavy triangular-swallowtail pennant (subdivided front/back cloth grid!)
    nu, nv = 12, 6
    f_grid: List[List[bmesh.types.BMVert]] = []
    b_grid: List[List[bmesh.types.BMVert]] = []

    def pennant_pt(u: float, v: float) -> Tuple[float, float, float, float]:
        """Return (x, y, z_wave, half_thick) in FlagBanner local glTF coords."""
        # u in [0, 1] from pole to tip, v in [-1, 1] bottom to top
        lx = 0.046 + 0.515 * u
        # Taper softly from 0.165 half-height at pole to a chunky rounded pennant tip (0.022) at u=1
        half_h = lerp(0.165, 0.024, u ** 1.08)
        # Gentle cheerful upward flutter swoop + S-wave ripple in Z!
        ly = v * half_h + 0.024 * math.sin(u * math.pi * 1.45) * (u ** 0.7)
        lz_wave = 0.048 * math.sin(u * math.pi * 1.85) * (u ** 0.85)
        # Soft pillowy thickness fading gently at edges so edges look cleanly beveled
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
            # Front (+Z) face
            f1 = bm_flag.faces.new((f_grid[iu][iv], f_grid[iu + 1][iv], f_grid[iu + 1][iv + 1], f_grid[iu][iv + 1]))
            f1.material_index = 0
            f1.smooth = True
            # Back (-Z) face
            f2 = bm_flag.faces.new((b_grid[iu][iv], b_grid[iu][iv + 1], b_grid[iu + 1][iv + 1], b_grid[iu + 1][iv]))
            f2.material_index = 0
            f2.smooth = True

    # Stitch all 4 perimeter edges smoothly!
    for iu in range(nu):
        # Bottom edge (iv = 0)
        f_bot = bm_flag.faces.new((b_grid[iu][0], b_grid[iu + 1][0], f_grid[iu + 1][0], f_grid[iu][0]))
        f_bot.material_index = 0
        f_bot.smooth = True
        # Top edge (iv = nv)
        f_top = bm_flag.faces.new((f_grid[iu][nv], f_grid[iu + 1][nv], b_grid[iu + 1][nv], b_grid[iu][nv]))
        f_top.material_index = 0
        f_top.smooth = True
    for iv in range(nv):
        # Left hoist edge (iu = 0)
        f_l = bm_flag.faces.new((b_grid[0][iv], f_grid[0][iv], f_grid[0][iv + 1], b_grid[0][iv + 1]))
        f_l.material_index = 0
        f_l.smooth = True
        # Right fly tip edge (iu = nu)
        f_r = bm_flag.faces.new((f_grid[nu][iv], b_grid[nu][iv], b_grid[nu][iv + 1], f_grid[nu][iv + 1]))
        f_r.material_index = 0
        f_r.smooth = True

    # Cute raised golden 5-pointed star emblem embossed cleanly onto BOTH faces of the pennant!
    u_star = 0.34
    sx, sy, sz_wave, sht = pennant_pt(u_star, 0.0)
    # Approximate local cloth tangent slope in Z vs X so star hugs the wave cleanly
    sx2, _, sz2, _ = pennant_pt(u_star + 0.05, 0.0)
    slope_yaw = -math.atan2(sz2 - sz_wave, sx2 - sx)
    star_rot = Euler((0.0, slope_yaw, 0.0), "XYZ").to_matrix()

    for side in (1.0, -1.0):
        # Build plump 5-point star pyramid-dome on each face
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
            f.smooth = False  # crisp faceted gold star catchlight!

    obj_flag = link_mesh("FlagBanner", bm_flag, materials=[mat_cloth, mat_gold, mat_brass], smooth=True)
    for p in obj_flag.data.polygons:
        p.use_smooth = (p.material_index != 1)
    obj_flag.location = g2b(0.0, 0.96, 0.0)
    ensure_uv_box(obj_flag, scale=1.5)

    def flag_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            # Subtle warm shade near pole hoist & gentle cloth wave shading
            hoist = (1.0 - smoothstep(0.04, 0.14, gx)) * 0.34
            under = smoothstep(0.2, -0.7, gny) * 0.25
            return lerp_rgb((1.0, 1.0, 0.98), (0.62, 0.36, 0.34), min(1.0, hoist + under))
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
