"""
Sculpted diorama surfaces, bridges, bouncepads & metallic hazards GLB builders:
  - bridge_plank.glb, bridge_post.glb, float_platform.glb (zero unnecessary clearcoat, lean topology)
  - bouncepad.glb (Armature `BounceRig`, `Base`/`Spring`/`Cap`, baked `Idle` & `Bounce` clips!)
  - spike.glb, spike_block.glb (baked `Spin`), circular_saw.glb (baked `Spin`), axe_trap.glb
  - flame.glb (dual-shell translucent/core plume, baked `Flicker` clip!)

All hazards preserve Iteration 3 lookdev:
  - Gleaming brushed silver: #DCE6F2 (metallic 0.90, roughness 0.22)
  - Dark gunmetal iron: #445064 (metallic 0.76-0.78, roughness 0.34)
  - Glossy crimson enamel: #E83640 (roughness 0.16, coat_weight 0.70, coat_roughness 0.08)
"""

from __future__ import annotations

import math
from typing import Dict, List, Sequence, Tuple

import bmesh
import bpy
from mathutils import Matrix, Vector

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


# ---------------------------------------------------------------------------
# 1. Suspension Bridge & Floating Platform (bridge_plank, bridge_post, float_platform)
# ---------------------------------------------------------------------------

def build_bridge_plank() -> Dict[str, object]:
    """
    Art Pass 5 chunky rustic cedar bridge slat (0.315 x 0.115 x 0.98, top flush at Y = 0),
    rich warm weathered cedar (#C0723E, zero clearcoat) with crisper sculpted wood-grain flutes,
    weathered bevel edge highlights, braided hemp edge lashings with twist contrast,
    and deep warm-espresso rope-crease & underside COLOR_0 AO!
    """
    reset_scene()
    mat_wood = make_material("BridgeWood", "#C0723E", roughness=0.72)
    mat_rope = make_material("BridgeLashing", "#E6CA90", roughness=0.84)

    bm = bmesh.new()
    m = Matrix.Translation((0.0, 0.0, -0.0575)) @ Matrix.Diagonal((0.315, 0.98, 0.115, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    obj = link_mesh("BridgePlank", bm, materials=[mat_wood, mat_rope], smooth=True)

    bm2 = bmesh.new()
    bm2.from_mesh(obj.data)
    bmesh.ops.subdivide_edges(bm2, edges=list(bm2.edges), cuts=4, use_grid_fill=True)
    for v in bm2.verts:
        gx, gy, gz = b2g(v.co)
        if abs(gy) < 0.002 or abs(gy + 0.115) < 0.002:
            grain = (
                0.0064 * math.sin(gx * 40.0 + 0.85 * math.sin(gz * 4.8))
                + 0.0028 * math.cos(gx * 78.0 - gz * 2.8)
            )
            if gy > -0.02:
                gy = min(0.0, gy - abs(grain))
            else:
                gy += grain * 0.65
        gx *= 1.0 + 0.030 * math.sin(gz * 4.4 + 0.4)
        v.co = g2b(gx, gy, gz)
    bm2.to_mesh(obj.data)
    bm2.free()

    bev = obj.modifiers.new("PlankBevel", "BEVEL")
    bev.width = 0.022
    bev.segments = 2
    bev.limit_method = "ANGLE"
    bev.angle_limit = math.radians(35.0)
    apply_modifiers(obj)

    bm3 = bmesh.new()
    bm3.from_mesh(obj.data)
    max_y = max(b2g(v.co)[1] for v in bm3.verts)
    for v in bm3.verts:
        gx, gy, gz = b2g(v.co)
        v.co = g2b(gx, gy - max_y, gz)

    for lz in (-0.37, 0.37):
        for off_z in (-0.019, 0.019):
            pts, rads = [], []
            n_loop = 18
            for k in range(n_loop):
                th = 2.0 * math.pi * k / n_loop
                cx_u, cy_u = math.cos(th), math.sin(th)
                sx = math.copysign(abs(cx_u) ** 0.55, cx_u) * 0.164
                sy = -0.058 + math.copysign(abs(cy_u) ** 0.55, cy_u) * 0.052
                pts.append(Vector((sx, min(-0.009, sy), lz + off_z + 0.0030 * math.sin(th * 6.0))))
                rads.append(0.0105)
            add_tube_along_points(bm3, pts, rads, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=1)

    bm3.to_mesh(obj.data)
    bm3.free()
    set_smooth(obj, True)
    # Assign shared hero_props_atlas UVs BEFORE merging materials:
    #   mat 0 (wood plank) -> BR Cedar quadrant (u[0.52..0.98], v[0.02..0.48])
    #   mat 1 (rope lash)  -> BL Braided Hemp Rope quadrant (u[0.03..0.47], v[0.04..0.46])
    bm_uv = bmesh.new()
    bm_uv.from_mesh(obj.data)
    uv_layer = bm_uv.loops.layers.uv.verify()
    bm_uv.normal_update()
    for face in bm_uv.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        is_rope = (face.material_index == 1)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if is_rope:
                t_along = _clamp01((gx + 0.175) / 0.350)
                t_across = _clamp01((gy + 0.120) / 0.120)
                u_three = 0.03 + 0.44 * t_along
                v_three = 0.04 + 0.42 * t_across
            elif ay >= ax and ay >= az:
                # Top/bottom slat faces: align horizontal cedar grain lengthwise along Z
                u_three = 0.52 + 0.46 * _clamp01((gz + 0.495) / 0.990)
                v_three = 0.02 + 0.46 * _clamp01((gx + 0.165) / 0.330)
            elif ax >= az:
                # Long sides (+/-X): lengthwise along Z, thickness along Y
                u_three = 0.52 + 0.46 * _clamp01((gz + 0.495) / 0.990)
                v_three = 0.02 + 0.46 * _clamp01((gy + 0.118) / 0.118)
            else:
                # End grain (+/-Z): width along X, thickness along Y
                u_three = 0.52 + 0.46 * _clamp01((gx + 0.165) / 0.330)
                v_three = 0.02 + 0.46 * _clamp01((gy + 0.118) / 0.118)
            loop[uv_layer].uv = (u_three, 1.0 - v_three)
    bm_uv.to_mesh(obj.data)
    bm_uv.free()

    def plank_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx == 0:
            lash = max(math.exp(-((gz - 0.37) / 0.058) ** 2), math.exp(-((gz + 0.37) / 0.058) ** 2)) * 0.64
            under = smoothstep(-0.012, -0.115, gy) * 0.64
            grain_wave = 0.5 - 0.5 * math.sin(gx * 40.0 + 0.85 * math.sin(gz * 4.8))
            grain_fine = 0.5 - 0.5 * math.cos(gx * 78.0 - gz * 2.8)
            grain_ao = (0.70 * grain_wave + 0.30 * grain_fine) * 0.30
            # Crisp sunlit honey-cedar weathered bevel edge catchlight along upper plank lips!
            bevel_hi = smoothstep(0.112, 0.156, abs(gx)) * smoothstep(0.20, 0.78, gny) * (1.0 - lash)
            end_wear = smoothstep(0.42, 0.49, abs(gz)) * smoothstep(-0.02, 0.65, gny)
            hi_col = lerp_rgb((1.00, 0.99, 0.94), (1.00, 1.00, 0.84), min(1.0, bevel_hi * 0.85 + end_wear * 0.45))[:3]
            return lerp_rgb(hi_col, (0.34, 0.20, 0.12), min(1.0, lash + under + grain_ao))
        # Braided hemp lashing: bright golden straw ridges vs deep warm-umber twist valleys
        ang_l = math.atan2(gy + 0.058, gx)
        twist_groove = (0.5 - 0.5 * math.sin(ang_l * 7.0 + gz * 65.0)) * 0.36
        under_r = smoothstep(0.15, -0.75, gny) * 0.58
        return lerp_rgb((1.00, 0.99, 0.92), (0.48, 0.35, 0.22), min(1.0, under_r + twist_groove))

    bake_vertex_ao(obj, plank_ao)
    mat_plank_unified = make_material("BridgePlankClay", "#FFFFFF", roughness=0.73)
    merge_materials_to_vertex_color(obj, mat_plank_unified)
    return export_glb("bridge_plank.glb", has_vertex_color=True)


def build_bridge_post() -> Dict[str, object]:
    """Art Pass 5 chunky weathered cedar post (Y in [0, 0.58]) + 3 twisted 2-strand braided hemp rope rings."""
    reset_scene()
    mat_post = make_material("BridgePostWood", "#985832", roughness=0.75)
    mat_rope = make_material("HempRope", "#E8CC92", roughness=0.84)

    bm = bmesh.new()
    post_prof = [(0.082, 0.000), (0.086, 0.018), (0.083, 0.14), (0.079, 0.34), (0.083, 0.49), (0.084, 0.554), (0.074, 0.573), (0.048, 0.580)]
    verts_p = add_lathe_profile(bm, post_prof, segs=16, mat_idx=0)
    # Subtle sculpted weathered cedar flutes around the vertical shaft (preserves exact Y in [0, 0.58]!)
    for v in verts_p:
        gx, gy, gz = b2g(v.co)
        if 0.025 < gy < 0.555:
            ang = math.atan2(gz, gx)
            flute = 1.0 + 0.028 * math.sin(ang * 7.0 + gy * 3.5) + 0.014 * math.cos(ang * 13.0 - gy * 2.0)
            v.co = g2b(gx * flute, gy, gz * flute)

    for r_idx, ry in enumerate([0.392, 0.439, 0.486]):
        ring_rad, strand_r, n_pts = 0.095, 0.020, 20
        for strand in (0, 1):
            pts, rads = [], []
            phase_s = strand * math.pi + r_idx * 0.7
            for k in range(n_pts):
                th = 2.0 * math.pi * k / n_pts
                twist = th * 7.0 + phase_s
                rr = ring_rad + 0.010 * math.cos(twist)
                yy = ry + 0.010 * math.sin(twist) + 0.005 * math.sin(th + r_idx)
                pts.append(Vector((rr * math.cos(th), yy, rr * math.sin(th))))
                rads.append(strand_r)
            add_tube_along_points(bm, pts, rads, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=1)

    obj = link_mesh("BridgePost", bm, materials=[mat_post, mat_rope], smooth=True)
    # Assign shared hero_props_atlas UVs BEFORE merging materials:
    #   mat 0 (wood post)    -> BR Cedar quadrant (u[0.53..0.97], v[0.03..0.47])
    #   mat 1 (rope collars) -> BL Braided Hemp Rope quadrant (u[0.03..0.47], v[0.04..0.46])
    bm_uv = bmesh.new()
    bm_uv.from_mesh(obj.data)
    uv_layer = bm_uv.loops.layers.uv.verify()
    bm_uv.normal_update()
    for face in bm_uv.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        is_rope = (face.material_index == 1)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if is_rope:
                lat = gx if az >= ax else gz
                u_three = 0.03 + 0.44 * _clamp01((lat + 0.125) / 0.250)
                v_three = 0.04 + 0.42 * _clamp01((gy - 0.360) / 0.160)
            elif ay >= ax and ay >= az:
                u_three = 0.53 + 0.44 * _clamp01((gx + 0.095) / 0.190)
                v_three = 0.03 + 0.44 * _clamp01((gz + 0.095) / 0.190)
            else:
                lat = gx if az >= ax else gz
                # Align cedar grain vertically along post height
                u_three = 0.53 + 0.44 * _clamp01(gy / 0.580)
                v_three = 0.03 + 0.44 * _clamp01((lat + 0.095) / 0.190)
            loop[uv_layer].uv = (u_three, 1.0 - v_three)
    bm_uv.to_mesh(obj.data)
    bm_uv.free()

    def post_ao(gx, gy, gz, gnx, gny, gnz, midx):
        ang = math.atan2(gz, gx)
        if midx == 0:
            g_t = (1.0 - smoothstep(0.0, 0.10, gy)) * 0.56
            r_t = math.exp(-((gy - 0.44) / 0.082) ** 2) * 0.68
            grain_t = (0.5 - 0.5 * math.sin(ang * 7.0 + gy * 3.5)) * 0.24
            # Sun-kissed weathered golden-cedar top bevel cap
            cap_hi = smoothstep(0.540, 0.578, gy) * smoothstep(0.25, 0.85, gny)
            hi_col = lerp_rgb((1.00, 0.99, 0.94), (1.00, 1.00, 0.84), cap_hi * 0.85)[:3]
            return lerp_rgb(hi_col, (0.34, 0.20, 0.12), min(1.0, g_t + r_t + grain_t))
        # Braided 2-strand hemp rope: crisp sunlit straw ridge vs deep warm-brown strand valley & inner post crease
        rad_xz = math.hypot(gx, gz)
        inner_crease = (1.0 - smoothstep(0.082, 0.106, rad_xz)) * 0.44
        twist_groove = (0.5 - 0.5 * math.sin(ang * 7.0 + gy * 28.0)) * 0.28
        under_r = smoothstep(0.25, -0.75, gny) * 0.54
        return lerp_rgb((1.00, 0.99, 0.90), (0.48, 0.35, 0.22), min(1.0, inner_crease + twist_groove + under_r))

    bake_vertex_ao(obj, post_ao)
    mat_post_unified = make_material("BridgePostClay", "#FFFFFF", roughness=0.76)
    merge_materials_to_vertex_color(obj, mat_post_unified)
    return export_glb("bridge_post.glb", has_vertex_color=True)


def build_float_platform() -> Dict[str, object]:
    """
    Wonder Art Pass 2 sculpted floating platform (`float_platform.glb`, 1.0 x 0.36 x 1.08, top flush Y = 0):
      - Mat 0 (`FloatWonderStone`, matte): Sunlit cream-limestone beveled deck + recessed stone border
        + beveled warm cedar & mossy-trim underside bowl tinted via COLOR_0!
      - Mat 1 (`FloatGoldTrim`, honey-gold metallic): 4 corner-bolted gold brackets, domed corner rivets,
        and central octagonal gold bezel frame!
      - Mat 2 (`FloatCrystalRune`, glowing turquoise crystal emissive): Recessed top crystal star-rune
        inlay + front/back carved frieze crystal gems (pulses cyan->magenta->gold in Wonder Mode!).
    """
    reset_scene()
    mat_stone = make_material("FloatWonderStone", "#F4ECE0", roughness=0.72)
    mat_gold = make_material("FloatGoldTrim", "#F4B83E", roughness=0.24, metallic=0.74)
    mat_rune = make_material(
        "FloatCrystalRune",
        "#32F0E8",
        roughness=0.14,
        metallic=0.10,
        coat_weight=0.78,
        coat_roughness=0.06,
        emission_hex="#20ECFA",
        emission_strength=1.35,
    )
    mats = [mat_stone, mat_gold, mat_rune]
    parts: List[bpy.types.Object] = []

    # 1. Sculpted beveled cream-limestone upper deck (X in [-0.495, 0.495], Y in [-0.155, 0.0], Z in [-0.535, 0.535])
    # Built as 4 perimeter limestone curb beams + slightly recessed inner stone hearth so rune inlay sits crisp & flush!
    for idx, (cx, gy_c, cz, sx, sy, sz) in enumerate([
        ( 0.00, -0.078,  0.465, 0.99, 0.155, 0.14),
        ( 0.00, -0.078, -0.465, 0.99, 0.155, 0.14),
        (-0.425, -0.078, 0.000, 0.14, 0.155, 0.80),
        ( 0.425, -0.078, 0.000, 0.14, 0.155, 0.80),
    ]):
        bm_b = bmesh.new()
        bmesh.ops.create_cube(bm_b, size=1.0, matrix=Matrix.Translation(g2b(cx, gy_c, cz)) @ Matrix.Diagonal((sx, sz, sy, 1.0)))
        o_b = link_mesh(f"FloatCurb_{idx}", bm_b, materials=mats, smooth=True)
        bev = o_b.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.026
        bev.segments = 2
        apply_modifiers(o_b)
        set_smooth(o_b, True)
        parts.append(o_b)

    # Recessed inner cream-limestone hearth slab (top at Y = -0.010, well below Y = 0 outer curbs!)
    bm_h = bmesh.new()
    bmesh.ops.create_cube(bm_h, size=1.0, matrix=Matrix.Translation(g2b(0.0, -0.082, 0.0)) @ Matrix.Diagonal((0.76, 0.84, 0.144, 1.0)))
    o_h = link_mesh("FloatHearth", bm_h, materials=mats, smooth=True)
    bev_h = o_h.modifiers.new("Bevel", "BEVEL")
    bev_h.width = 0.018
    bev_h.segments = 2
    apply_modifiers(o_h)
    set_smooth(o_h, True)
    parts.append(o_h)

    # 2. Beveled mossy-wood tapered underside bowl (Y in [-0.36, -0.135])
    bm_u = bmesh.new()
    vt = [bm_u.verts.new(g2b(x, -0.135, z)) for x, z in [(-0.44, -0.48), (0.44, -0.48), (0.44, 0.48), (-0.44, 0.48)]]
    vb = [bm_u.verts.new(g2b(x, -0.360, z)) for x, z in [(-0.26, -0.30), (0.26, -0.30), (0.26, 0.30), (-0.26, 0.30)]]
    bm_u.faces.new((vt[0], vt[3], vt[2], vt[1]))
    bm_u.faces.new((vb[0], vb[1], vb[2], vb[3]))
    for i in range(4):
        ni = (i + 1) % 4
        bm_u.faces.new((vb[i], vt[i], vt[ni], vb[ni]))
    o_u = link_mesh("FloatUnder", bm_u, materials=mats, smooth=True)
    bev_u = o_u.modifiers.new("Bevel", "BEVEL")
    bev_u.width = 0.044
    bev_u.segments = 2
    apply_modifiers(o_u)
    set_smooth(o_u, True)
    parts.append(o_u)

    # 3. Honey-gold corner bolt brackets (4 corners) + domed gold corner rivets + center gold rune bezel (mat 1)
    bm_g = bmesh.new()
    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            # Corner L-cap clamp hugging outer bevel cleanly (clamped strictly <= Y=0 and inside ±0.50, ±0.54!)
            m_c = Matrix.Translation(g2b(sx * 0.425, -0.076, sz * 0.465)) @ Matrix.Diagonal((0.146, 0.146, 0.146, 1.0))
            res_c = bmesh.ops.create_cube(bm_g, size=1.0, matrix=m_c)
            # Domed gold rivet sitting cleanly at Y = -0.002 on top corner
            add_ellipsoid(bm_g, (sx * 0.425, -0.010, sz * 0.465), (0.036, 0.010, 0.036), u_segs=10, v_rings=5, mat_idx=1)
            # Front/back side bolt head
            add_ellipsoid(bm_g, (sx * 0.425, -0.080, sz * 0.526), (0.024, 0.024, 0.013), u_segs=8, v_rings=4, mat_idx=1)
    for f in bm_g.faces:
        f.material_index = 1
    o_g = link_mesh("FloatGoldCorners", bm_g, materials=mats, smooth=True)
    bev_g = o_g.modifiers.new("Bevel", "BEVEL")
    bev_g.width = 0.016
    bev_g.segments = 2
    bev_g.limit_method = "ANGLE"
    bev_g.angle_limit = math.radians(40.0)
    apply_modifiers(o_g)
    set_smooth(o_g, True)
    parts.append(o_g)

    # Central gold bezel ring + glowing turquoise crystal rune star-diamond (top) + front/back glowing frieze crystals!
    bm_r = bmesh.new()
    # Octagonal gold bezel ring around the top center rune (Y = -0.010..0.000)
    bz_pts, bz_rads = [], []
    for k in range(16):
        th = 2.0 * math.pi * k / 16
        # Slightly squared-diamond cushion loop
        c, s = math.cos(th), math.sin(th)
        rx_b = math.copysign(abs(c) ** 0.82, c) * 0.245
        rz_b = math.copysign(abs(s) ** 0.82, s) * 0.265
        bz_pts.append(Vector((rx_b, -0.010, rz_b)))
        bz_rads.append(0.018)
    add_tube_along_points(bm_r, bz_pts, bz_rads, ring_segs=6, closed_loop=True, cap_ends=False, mat_idx=1, scale_x_z=(1.0, 0.52))

    # Top glowing turquoise crystal star-rune inlay (faceted 4-point star gem flush at Y = -0.002!)
    r_out_x, r_out_z = 0.215, 0.232
    r_in_x, r_in_z = 0.095, 0.104
    ring_top = []
    for k in range(8):
        ang = k * (math.pi * 0.25)
        is_tip = (k % 2 == 0)
        rx_k = r_out_x if is_tip else r_in_x
        rz_k = r_out_z if is_tip else r_in_z
        ring_top.append(bm_r.verts.new(g2b(rx_k * math.cos(ang), -0.014, rz_k * math.sin(ang))))
    apex_top = bm_r.verts.new(g2b(0.0, -0.001, 0.0))
    for k in range(8):
        nk = (k + 1) % 8
        f = bm_r.faces.new((apex_top, ring_top[nk], ring_top[k]))
        f.material_index = 2
        f.smooth = False  # crisp crystal light-catch facets!

    # Front (+Z) & Back (-Z) glowing turquoise crystal frieze inlay + gold rim so it shines from side-scroller angle!
    for sz in (-1.0, 1.0):
        # Gold frieze trim bar
        bmesh.ops.create_cube(
            bm_r,
            size=1.0,
            matrix=Matrix.Translation(g2b(0.0, -0.082, sz * 0.524)) @ Matrix.Diagonal((0.46, 0.022, 0.072, 1.0)),
        )
        # 3 glowing faceted crystal diamond gems along front/back frieze
        for gx_gem, rw, rh in [(-0.155, 0.048, 0.026), (0.0, 0.072, 0.036), (0.155, 0.048, 0.026)]:
            pts_d = [
                bm_r.verts.new(g2b(gx_gem + rw, -0.082, sz * 0.528)),
                bm_r.verts.new(g2b(gx_gem,      -0.082 + rh, sz * 0.528)),
                bm_r.verts.new(g2b(gx_gem - rw, -0.082, sz * 0.528)),
                bm_r.verts.new(g2b(gx_gem,      -0.082 - rh, sz * 0.528)),
            ]
            tip_d = bm_r.verts.new(g2b(gx_gem, -0.082, sz * 0.540))
            for k in range(4):
                nk = (k + 1) % 4
                tri = (tip_d, pts_d[k], pts_d[nk]) if sz > 0 else (tip_d, pts_d[nk], pts_d[k])
                fg = bm_r.faces.new(tri)
                fg.material_index = 2
                fg.smooth = False

    # Assign mat_idx = 1 to any default-0 cube faces created for the frieze bar
    for f in bm_r.faces:
        if f.material_index == 0:
            f.material_index = 1

    o_r = link_mesh("FloatRuneInlay", bm_r, materials=mats, smooth=True)
    for p in o_r.data.polygons:
        p.use_smooth = (p.material_index != 2)
    parts.append(o_r)

    obj = join_objects(parts, "FloatPlatform")
    # Clamp strictly to exact 1.0 x 0.36 x 1.08 with top flush Y = 0.0
    bm_fix = bmesh.new()
    bm_fix.from_mesh(obj.data)
    max_y = max(b2g(v.co)[1] for v in bm_fix.verts)
    for v in bm_fix.verts:
        gx, gy, gz = b2g(v.co)
        v.co = g2b(max(-0.5, min(0.5, gx)), max(-0.36, min(0.0, gy - max_y)), max(-0.54, min(0.54, gz)))
    bm_fix.to_mesh(obj.data)
    bm_fix.free()
    # Assign shared hero_props_atlas UVs:
    #   Top deck faces -> clean planar top-down TR Compass Deck quadrant (u[0.51..0.99], v[0.51..0.99])
    #   Side/trim/underside plank faces -> BR Cedar quadrant (u[0.53..0.97], v[0.03..0.47])
    bm_uv = bmesh.new()
    bm_uv.from_mesh(obj.data)
    uv_layer = bm_uv.loops.layers.uv.verify()
    bm_uv.normal_update()
    for face in bm_uv.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        avg_gy = sum(b2g(lp.vert.co)[1] for lp in face.loops) / max(len(face.loops), 1)
        is_top_deck = (gny > 0.45) and (avg_gy > -0.10)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if is_top_deck:
                tx = _clamp01((gx + 0.50) / 1.00)
                tz = _clamp01((0.54 - gz) / 1.08)
                u_three = 0.51 + 0.48 * tx
                v_three = 0.51 + 0.48 * tz
            elif az >= ax and az >= ay:
                u_three = 0.53 + 0.44 * _clamp01((gx + 0.50) / 1.00)
                v_three = 0.03 + 0.44 * _clamp01((gy + 0.36) / 0.36)
            elif ax >= ay:
                u_three = 0.53 + 0.44 * _clamp01((gz + 0.54) / 1.08)
                v_three = 0.03 + 0.44 * _clamp01((gy + 0.36) / 0.36)
            else:
                u_three = 0.53 + 0.44 * _clamp01((gx + 0.50) / 1.00)
                v_three = 0.03 + 0.44 * _clamp01((gz + 0.54) / 1.08)
            loop[uv_layer].uv = (u_three, 1.0 - v_three)
    bm_uv.to_mesh(obj.data)
    bm_uv.free()

    c_stone_hi = hex_to_linear("#F6F0E2")[:3]
    c_stone_lo = hex_to_linear("#B8A890")[:3]
    c_wood_hi = hex_to_linear("#9E643B")[:3]
    c_wood_lo = hex_to_linear("#563620")[:3]
    c_moss_trim = hex_to_linear("#64B844")[:3]

    def float_ao(gx, gy, gz, gnx, gny, gnz, midx):
        if midx != 0:
            return (1.0, 1.0, 1.0, 1.0)
        # Upper cream-limestone deck (gy > -0.152) vs tapered mossy-wood underside bowl (gy <= -0.152)
        if gy > -0.150:
            # Subtle warm limestone inner recess shadow around gold bezel & outer rim crease
            r_center = math.hypot(gx, gz)
            bezel_sh = math.exp(-((r_center - 0.26) / 0.055) ** 2) * 0.45
            curb_sh = max(
                math.exp(-((abs(gx) - 0.36) / 0.045) ** 2),
                math.exp(-((abs(gz) - 0.40) / 0.045) ** 2),
            ) * 0.42
            side_sh = smoothstep(-0.02, -0.15, gy) * 0.35
            return lerp_rgb(c_stone_hi, c_stone_lo, min(1.0, bezel_sh + curb_sh + side_sh))
        # Underside beveled warm cedar wood with mossy-green trim tucked right beneath the limestone lip!
        moss_band = (1.0 - smoothstep(-0.150, -0.205, gy)) * 0.58 * (0.65 + 0.35 * math.sin(gx * 12.0 + gz * 10.0))
        top_sh = (1.0 - smoothstep(-0.150, -0.245, gy)) * 0.42
        bot_sh = smoothstep(-0.28, -0.36, gy) * 0.48
        wood_c = lerp_rgb(c_wood_hi, c_wood_lo, min(1.0, top_sh + bot_sh))[:3]
        return lerp_rgb(wood_c, c_moss_trim, max(0.0, min(1.0, moss_band)))

    bake_vertex_ao(obj, float_ao)
    return export_glb("float_platform.glb", has_vertex_color=True)


# ---------------------------------------------------------------------------
# 2. Rigged Bouncepad (bouncepad.glb — Wonder Candy-Enamel Bevel Polish!)
# ---------------------------------------------------------------------------

def build_bouncepad() -> Dict[str, object]:
    """
    Base at Y = 0, height 0.50:
    Metallic beveled `Base` with spring collar flange, real 3D helical chrome `Spring`,
    plump double-beveled candy-enamel neutral-white `Cap` (r=0.14, cc=0.82 so Three.js tints pop like Wonder!)
    + real Blender Armature (`BounceRig`) with baked `Idle` and snappy Wonder overshoot `Bounce` clips!
    """
    reset_scene()
    mat_base = make_material("BounceBaseSteel", "#566478", roughness=0.32, metallic=0.74)
    mat_spring = make_material("BounceSpringCoil", "#E4EDF8", roughness=0.18, metallic=0.88)
    mat_cap = make_material("BounceCapVinyl", "#FFFFFF", roughness=0.14, metallic=0.0, coat_weight=0.82, coat_roughness=0.05)

    bm_base = bmesh.new()
    base_prof = [
        (0.245, 0.000), (0.272, 0.012), (0.276, 0.032), (0.260, 0.052),
        (0.218, 0.058), (0.208, 0.072), (0.186, 0.076), (0.155, 0.070), (0.145, 0.052),
    ]
    add_lathe_profile(bm_base, base_prof, segs=24, mat_idx=0)
    obj_base = link_mesh("Base", bm_base, material=mat_base, smooth=True)
    ensure_uv_box(obj_base, scale=1.5)

    bm_spring = bmesh.new()
    spring_y0, spring_h = 0.05, 0.31
    coil_r, wire_r, turns, n_pts = 0.172, 0.025, 4.25, 96
    pts, rads = [], []
    for k in range(n_pts):
        t = k / (n_pts - 1)
        ang = 2.0 * math.pi * turns * t
        if t < 0.08:
            y_frac = 0.035 * ((t / 0.08) ** 2)
        elif t > 0.92:
            y_frac = 1.0 - 0.035 * (((1.0 - t) / 0.08) ** 2)
        else:
            y_frac = 0.035 + 0.93 * ((t - 0.08) / 0.84)
        ly = wire_r + (spring_h - 2.0 * wire_r) * y_frac
        pts.append(Vector((coil_r * math.cos(ang), ly, coil_r * math.sin(ang))))
        rads.append(wire_r)
    add_tube_along_points(bm_spring, pts, rads, ring_segs=9, closed_loop=False, cap_ends=True, mat_idx=0)
    obj_spring = link_mesh("Spring", bm_spring, material=mat_spring, smooth=True)
    obj_spring.location = g2b(0.0, spring_y0, 0.0)
    ensure_uv_box(obj_spring, scale=1.5)

    # Plump candy-enamel cushion cap with crisp lower bumper skirt & glossy top dome bevel!
    bm_cap = bmesh.new()
    cap_prof = [
        (0.185, 0.000), (0.246, 0.006), (0.298, 0.022), (0.312, 0.048),
        (0.310, 0.076), (0.296, 0.104), (0.264, 0.126), (0.208, 0.136), (0.105, 0.140),
    ]
    add_lathe_profile(bm_cap, cap_prof, segs=28, mat_idx=0)
    obj_cap = link_mesh("Cap", bm_cap, material=mat_cap, smooth=True)
    obj_cap.location = g2b(0.0, 0.36, 0.0)
    ensure_uv_box(obj_cap, scale=1.5)

    arm_data = bpy.data.armatures.new("BounceRig")
    arm_obj = bpy.data.objects.new("BounceRig", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    b_root = arm_data.edit_bones.new("Root")
    b_root.head = g2b(0.0, 0.0, 0.0)
    b_root.tail = g2b(0.0, 0.05, 0.0)

    b_base = arm_data.edit_bones.new("BaseBone")
    b_base.head = g2b(0.0, 0.0, 0.0)
    b_base.tail = g2b(0.0, 0.068, 0.0)
    b_base.parent = b_root

    b_spring = arm_data.edit_bones.new("SpringBone")
    b_spring.head = g2b(0.0, 0.05, 0.0)
    b_spring.tail = g2b(0.0, 0.36, 0.0)
    b_spring.parent = b_root

    b_cap = arm_data.edit_bones.new("CapBone")
    b_cap.head = g2b(0.0, 0.36, 0.0)
    b_cap.tail = g2b(0.0, 0.50, 0.0)
    b_cap.parent = b_root

    bpy.ops.object.mode_set(mode="OBJECT")

    def bind_to_bone(child_obj: bpy.types.Object, bone_name: str, bone_len: float) -> None:
        child_obj.parent = arm_obj
        child_obj.parent_type = "BONE"
        child_obj.parent_bone = bone_name
        tail_mat = arm_obj.matrix_world @ arm_obj.pose.bones[bone_name].matrix @ Matrix.Translation((0.0, bone_len, 0.0))
        child_obj.matrix_parent_inverse = tail_mat.inverted()

    bind_to_bone(obj_base, "BaseBone", 0.068)
    bind_to_bone(obj_spring, "SpringBone", 0.31)
    bind_to_bone(obj_cap, "CapBone", 0.14)

    arm_obj.animation_data_create()
    pb_spring = arm_obj.pose.bones["SpringBone"]
    pb_cap = arm_obj.pose.bones["CapBone"]

    def bake_rig_clip(clip_name: str, frames_data: Sequence[Tuple[int, float, Tuple[float, float, float]]]) -> None:
        act = bpy.data.actions.new(name=clip_name)
        arm_obj.animation_data.action = act
        for frame, s_sy, (csx, csy, csz) in frames_data:
            pb_spring.scale = (1.0 + (1.0 - s_sy) * 0.12, s_sy, 1.0 + (1.0 - s_sy) * 0.12)
            pb_spring.keyframe_insert("scale", frame=frame)
            dy = (s_sy - 1.0) * spring_h
            pb_cap.location = (0.0, dy, 0.0)
            pb_cap.scale = (csx, csy, csz)
            pb_cap.keyframe_insert("location", frame=frame)
            pb_cap.keyframe_insert("scale", frame=frame)

        track = arm_obj.animation_data.nla_tracks.new()
        track.name = clip_name
        strip = track.strips.new(clip_name, frames_data[0][0], act)
        strip.name = clip_name
        arm_obj.animation_data.action = None
        pb_spring.scale = (1.0, 1.0, 1.0)
        pb_cap.location = (0.0, 0.0, 0.0)
        pb_cap.scale = (1.0, 1.0, 1.0)

    bake_rig_clip("Idle", [
        ( 1, 1.00, (1.00, 1.00, 1.00)),
        (24, 0.96, (1.02, 0.97, 1.02)),
        (48, 1.00, (1.00, 1.00, 1.00)),
    ])
    bake_rig_clip("Bounce", [
        ( 1, 1.00, (1.00, 1.00, 1.00)),
        ( 4, 0.36, (1.22, 0.72, 1.22)),  # deep Wonder spring squash!
        ( 9, 1.38, (0.86, 1.20, 0.86)),  # joyful high-energy overshoot!
        (14, 0.78, (1.10, 0.88, 1.10)),
        (19, 1.12, (0.95, 1.08, 0.95)),
        (24, 0.95, (1.03, 0.97, 1.03)),
        (28, 1.00, (1.00, 1.00, 1.00)),
    ])

    return export_glb("bouncepad.glb", has_animations=True, has_vertex_color=False)


# ---------------------------------------------------------------------------
# 3. Gleaming Metallic Hazards & Dynamic Flame (spike, spike_block, circular_saw, axe_trap, flame)
# ---------------------------------------------------------------------------

def build_spike() -> Dict[str, object]:
    reset_scene()
    mat_base = make_material("SpikeBaseSteel", "#445064", roughness=0.34, metallic=0.76)
    mat_cone = make_material("SpikeConeSilver", "#DCE6F2", roughness=0.22, metallic=0.90)

    bm_b = bmesh.new()
    m = Matrix.Translation((0.0, 0.0, 0.031)) @ Matrix.Diagonal((0.333, 0.24, 0.062, 1.0))
    bmesh.ops.create_cube(bm_b, size=1.0, matrix=m)
    obj_b = link_mesh("SpikeBase", bm_b, material=mat_base, smooth=True)
    bev = obj_b.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.014
    bev.segments = 2
    apply_modifiers(obj_b)
    set_smooth(obj_b, True)

    bm_c = bmesh.new()
    cone_prof = [(0.080, 0.050), (0.082, 0.068), (0.074, 0.080), (0.054, 0.158), (0.030, 0.248), (0.012, 0.322), (0.005, 0.336), (0.0005, 0.340)]
    for sx in (-0.081, 0.081):
        add_lathe_profile(bm_c, cone_prof, segs=20, center=(sx, 0.0, 0.0), mat_idx=0)
    for rx in (-0.132, 0.132):
        for rz in (-0.085, 0.085):
            add_ellipsoid(bm_c, (rx, 0.060, rz), (0.011, 0.008, 0.011), u_segs=8, v_rings=5, mat_idx=0)

    obj_c = link_mesh("SpikeCones", bm_c, material=mat_cone, smooth=True)
    obj = join_objects([obj_b, obj_c], "Spike")
    ensure_uv_box(obj, scale=2.0)
    return export_glb("spike.glb", has_vertex_color=False)


def build_spike_block() -> Dict[str, object]:
    """Centered 0.54 beveled gunmetal cube + 6 gleaming brushed-silver spikes + glossy crimson enamel core + baked `Spin` clip!"""
    reset_scene()
    mat_iron = make_material("SpikeBlockIron", "#445064", roughness=0.34, metallic=0.76)
    mat_spike = make_material("SpikeBlockSteel", "#DCE6F2", roughness=0.22, metallic=0.90)
    mat_core = make_material("SpikeBlockRedCore", "#E83640", roughness=0.16, coat_weight=0.70, coat_roughness=0.08, emission_hex="#E83640", emission_strength=0.42)

    bm_cube = bmesh.new()
    bmesh.ops.create_cube(bm_cube, size=0.54)
    obj_cube = link_mesh("IronCube", bm_cube, material=mat_iron, smooth=True)
    bev = obj_cube.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.052
    bev.segments = 3
    apply_modifiers(obj_cube)
    set_smooth(obj_cube, True)
    wn = obj_cube.modifiers.new("WN", "WEIGHTED_NORMAL")
    wn.weight = 60
    apply_modifiers(obj_cube)

    bm_parts = bmesh.new()
    spike_prof = [(0.088, 0.0), (0.090, 0.016), (0.078, 0.028), (0.054, 0.095), (0.026, 0.165), (0.007, 0.206), (0.001, 0.214)]
    for pos, rot in [
        ((0, 0.26, 0), (0, 0, 0)),
        ((0, -0.26, 0), (math.pi, 0, 0)),
        ((0.26, 0, 0), (0, 0, -math.pi * 0.5)),
        ((-0.26, 0, 0), (0, 0, math.pi * 0.5)),
        ((0, 0, 0.26), (math.pi * 0.5, 0, 0)),
        ((0, 0, -0.26), (-math.pi * 0.5, 0, 0)),
    ]:
        add_lathe_profile(bm_parts, spike_prof, segs=18, center=pos, rot_euler_gltf=rot, mat_idx=0)

    for sz in (1.0, -1.0):
        add_ellipsoid(bm_parts, (0.0, 0.0, sz * 0.265), (0.125, 0.125, 0.048), u_segs=20, v_rings=10, mat_idx=1)
        for rx in (-0.165, 0.165):
            for ry in (-0.165, 0.165):
                add_ellipsoid(bm_parts, (rx, ry, sz * 0.270), (0.022, 0.022, 0.012), u_segs=8, v_rings=5, mat_idx=0)

    obj_parts = link_mesh("SpikeParts", bm_parts, materials=[mat_spike, mat_core], smooth=True)
    obj = join_objects([obj_cube, obj_parts], "SpikeBlock")
    ensure_uv_box(obj, scale=1.5)

    push_object_nla_clip(
        obj,
        "Spin",
        [
            ( 1, None, (0.0, 0.0, 0.0), None),
            (16, None, (0.0, math.pi * 0.5, 0.0), None),
            (31, None, (0.0, math.pi, 0.0), None),
            (46, None, (0.0, math.pi * 1.5, 0.0), None),
            (61, None, (0.0, math.pi * 2.0, 0.0), None),
        ],
        interpolation="LINEAR",
    )
    return export_glb("spike_block.glb", has_animations=True, has_vertex_color=False)


def build_circular_saw() -> Dict[str, object]:
    """Centered XY D=0.72 razor-clean 8-tooth hooked brushed-silver saw + glossy crimson enamel hub + gunmetal axle + baked `Spin` clip!"""
    reset_scene()
    mat_steel = make_material("SawBladeSteel", "#DCE6F2", roughness=0.22, metallic=0.90)
    mat_hub = make_material("SawRedHub", "#E83640", roughness=0.16, coat_weight=0.70, coat_roughness=0.08)
    mat_axle = make_material("SawAxleDark", "#445064", roughness=0.34, metallic=0.78)

    bm = bmesh.new()
    n_teeth = 8
    r_inner_ring = 0.236
    tooth_shape = [
        (0.00, 0.242),
        (0.02, 0.292),
        (0.05, 0.360),
        (0.24, 0.336),
        (0.50, 0.298),
        (0.76, 0.268),
    ]
    outer_pts_xy, inner_angs = [], []
    step_ang = 2.0 * math.pi / n_teeth
    for k in range(n_teeth):
        base_a = k * step_ang
        for af, rr in tooth_shape:
            ang = base_a + af * step_ang
            outer_pts_xy.append((rr * math.cos(ang), rr * math.sin(ang)))
            inner_angs.append(ang)

    m = len(outer_pts_xy)
    r0_f, r0_b, r1_f, r1_b, r2_f, r2_b = [], [], [], [], [], []
    for (ox, oy), ang in zip(outer_pts_xy, inner_angs):
        c, s = math.cos(ang), math.sin(ang)
        r0_f.append(bm.verts.new(g2b(0.085 * c, 0.085 * s,  0.024)))
        r0_b.append(bm.verts.new(g2b(0.085 * c, 0.085 * s, -0.024)))
        r1_f.append(bm.verts.new(g2b(r_inner_ring * c, r_inner_ring * s,  0.024)))
        r1_b.append(bm.verts.new(g2b(r_inner_ring * c, r_inner_ring * s, -0.024)))
        r2_f.append(bm.verts.new(g2b(ox, oy,  0.006)))
        r2_b.append(bm.verts.new(g2b(ox, oy, -0.006)))

    for i in range(m):
        ni = (i + 1) % m
        for quad in [
            (r0_f[i], r1_f[i], r1_f[ni], r0_f[ni]),
            (r1_f[i], r2_f[i], r2_f[ni], r1_f[ni]),
            (r0_b[i], r0_b[ni], r1_b[ni], r1_b[i]),
            (r1_b[i], r1_b[ni], r2_b[ni], r2_b[i]),
            (r2_f[i], r2_b[i], r2_b[ni], r2_f[ni]),
        ]:
            f = bm.faces.new(quad)
            f.material_index = 0
            f.smooth = False

    red_prof = [(0.060, -0.056), (0.098, -0.054), (0.116, -0.040), (0.118, 0.0), (0.116, 0.040), (0.098, 0.054), (0.060, 0.056)]
    add_lathe_profile(bm, red_prof, segs=24, rot_euler_gltf=(math.pi * 0.5, 0.0, 0.0), mat_idx=1)

    axle_prof = [(0.040, -0.074), (0.056, -0.066), (0.060, -0.052), (0.060, 0.052), (0.056, 0.066), (0.040, 0.074)]
    add_lathe_profile(bm, axle_prof, segs=20, rot_euler_gltf=(math.pi * 0.5, 0.0, 0.0), mat_idx=2)

    obj = link_mesh("CircularSaw", bm, materials=[mat_steel, mat_hub, mat_axle], smooth=True)
    for p in obj.data.polygons:
        p.use_smooth = (p.material_index != 0)
    ensure_uv_box(obj, scale=1.5)

    push_object_nla_clip(
        obj,
        "Spin",
        [
            ( 1, None, (0.0, 0.0, 0.0), None),
            ( 7, None, (0.0, math.pi * 0.5, 0.0), None),
            (13, None, (0.0, math.pi, 0.0), None),
            (19, None, (0.0, math.pi * 1.5, 0.0), None),
            (25, None, (0.0, math.pi * 2.0, 0.0), None),
        ],
        interpolation="LINEAR",
    )
    return export_glb("circular_saw.glb", has_animations=True, has_vertex_color=False)


def build_axe_trap() -> Dict[str, object]:
    """Pivot at (0,0,0) glossy crimson enamel rivet, dark gunmetal shaft & gleaming brushed-silver crescent blade down to Y = -1.25!"""
    reset_scene()
    mat_iron = make_material("AxeShaftIron", "#445064", roughness=0.34, metallic=0.76)
    mat_rivet = make_material("AxePivotRivet", "#E83640", roughness=0.16, coat_weight=0.70, coat_roughness=0.08)
    mat_blade = make_material("AxeBladeSteel", "#DCE6F2", roughness=0.22, metallic=0.90)

    bm = bmesh.new()
    ring_prof = [(0.088, -0.056), (0.112, -0.044), (0.118, 0.0), (0.112, 0.044), (0.088, 0.056)]
    add_lathe_profile(bm, ring_prof, segs=24, rot_euler_gltf=(math.pi * 0.5, 0.0, 0.0), mat_idx=0)
    add_ellipsoid(bm, (0.0, 0.0,  0.052), (0.062, 0.062, 0.026), u_segs=16, v_rings=8, mat_idx=1)
    add_ellipsoid(bm, (0.0, 0.0, -0.052), (0.062, 0.062, 0.026), u_segs=16, v_rings=8, mat_idx=1)

    shaft_pts = [Vector((0, -0.07, 0)), Vector((0, -0.14, 0)), Vector((0, -0.52, 0)), Vector((0, -0.84, 0)), Vector((0, -0.93, 0))]
    add_tube_along_points(bm, shaft_pts, [0.066, 0.058, 0.054, 0.064, 0.082], ring_segs=8, cap_ends=True, mat_idx=0, scale_x_z=(1.08, 0.80))
    add_lathe_profile(bm, [(0.086, -0.86), (0.100, -0.84), (0.100, -0.78), (0.086, -0.76)], segs=16, mat_idx=0)

    n_arc, arc_cy, max_ang = 24, -0.57, math.radians(66.0)
    sp_f, sp_b, rg_f, rg_b, ed_f, ed_b = [], [], [], [], [], []
    for i in range(n_arc + 1):
        u = i / n_arc
        th = -max_ang + 2.0 * max_ang * u
        edge_taper = math.cos(th / max_ang * (math.pi * 0.45))
        sx, sy = math.sin(th), -math.cos(th)
        r_outer = 0.680 - 0.048 * ((abs(th) / max_ang) ** 1.8)
        r_ridge = r_outer - (0.115 * (0.42 + 0.58 * edge_taper))
        r_spine = 0.305 + 0.285 * ((abs(th) / max_ang) ** 1.38)
        z_spine = 0.042 * (0.28 + 0.72 * edge_taper)
        z_ridge = 0.032 * (0.25 + 0.75 * edge_taper)
        z_edge = 0.005
        sp_f.append(bm.verts.new(g2b(r_spine * sx, arc_cy + r_spine * sy,  z_spine)))
        sp_b.append(bm.verts.new(g2b(r_spine * sx, arc_cy + r_spine * sy, -z_spine)))
        rg_f.append(bm.verts.new(g2b(r_ridge * sx, arc_cy + r_ridge * sy,  z_ridge)))
        rg_b.append(bm.verts.new(g2b(r_ridge * sx, arc_cy + r_ridge * sy, -z_ridge)))
        ed_f.append(bm.verts.new(g2b(r_outer * sx, arc_cy + r_outer * sy,  z_edge)))
        ed_b.append(bm.verts.new(g2b(r_outer * sx, arc_cy + r_outer * sy, -z_edge)))

    for i in range(n_arc):
        for quad, midx in [
            ((sp_f[i], rg_f[i], rg_f[i + 1], sp_f[i + 1]), 0),
            ((sp_b[i], sp_b[i + 1], rg_b[i + 1], rg_b[i]), 0),
            ((sp_f[i], sp_f[i + 1], sp_b[i + 1], sp_b[i]), 0),
            ((rg_f[i], ed_f[i], ed_f[i + 1], rg_f[i + 1]), 2),
            ((rg_b[i], rg_b[i + 1], ed_b[i + 1], ed_b[i]), 2),
            ((ed_f[i], ed_b[i], ed_b[i + 1], ed_f[i + 1]), 2),
        ]:
            f = bm.faces.new(quad)
            f.material_index = midx
            f.smooth = True

    bm.faces.new((sp_f[0], sp_b[0], rg_b[0], rg_f[0])).material_index = 0
    bm.faces.new((rg_f[0], rg_b[0], ed_b[0], ed_f[0])).material_index = 2
    bm.faces.new((sp_f[-1], rg_f[-1], rg_b[-1], sp_b[-1])).material_index = 0
    bm.faces.new((rg_f[-1], ed_f[-1], ed_b[-1], rg_b[-1])).material_index = 2

    obj = link_mesh("AxeTrap", bm, materials=[mat_iron, mat_rivet, mat_blade], smooth=True)
    ensure_uv_box(obj, scale=1.2)
    return export_glb("axe_trap.glb", has_vertex_color=False)


def build_flame() -> Dict[str, object]:
    """
    Dynamic wispy dual-shell 3D teardrop flame cluster (H = 0.74, centered),
    sweeping spiralling outer licks + 2 hovering spark droplets + radiant inner core tongue +
    lively multi-axis baked `Flicker` NLA clip!
    """
    reset_scene()
    mat_outer = make_material("FlameOuter", "#E6F8FF", roughness=0.14, coat_weight=0.70, emission_hex="#8CE8FF", emission_strength=0.95)
    mat_inner = make_material("FlameInnerCore", "#FFFFFF", roughness=0.08, coat_weight=0.55, emission_hex="#FFFFFF", emission_strength=1.95)

    bm = bmesh.new()

    def add_tongue(pts, rads, midx, sxz=(1.0, 0.85), segs=12):
        add_tube_along_points(bm, pts, rads, ring_segs=segs, cap_ends=True, mat_idx=midx, scale_x_z=sxz)

    main_pts, main_rads = [], []
    for k in range(15):
        t = k / 14.0
        gy = -0.355 + 0.725 * t
        gx = 0.062 * math.sin(t * math.pi * 1.65 - 0.45) * (t ** 0.75)
        gz = 0.028 * math.sin(t * math.pi * 1.35 + 0.3) * t
        main_pts.append(Vector((gx, gy, gz)))
        r = 0.198 * math.sin(max(0.08, t / 0.24) * math.pi * 0.5) if t < 0.24 else 0.198 * ((1.0 - (t - 0.24) / 0.76) ** 1.48)
        main_rads.append(max(0.006, r))
    add_tongue(main_pts, main_rads, 0, (1.06, 0.86), segs=14)

    add_tongue([
        Vector((-0.09, -0.25,  0.02)), Vector((-0.18, -0.12,  0.04)), Vector((-0.22,  0.03,  0.02)),
        Vector((-0.17,  0.17, -0.01)), Vector((-0.21,  0.29, -0.02)),
    ], [0.088, 0.082, 0.056, 0.028, 0.006], 0, segs=10)

    add_tongue([
        Vector((0.09, -0.24, -0.02)), Vector((0.19, -0.10,  0.02)), Vector((0.23,  0.05,  0.03)),
        Vector((0.18,  0.17,  0.00)), Vector((0.22,  0.25, -0.02)),
    ], [0.084, 0.078, 0.052, 0.026, 0.006], 0, segs=10)

    add_tongue([
        Vector((0.02, -0.22, -0.07)), Vector((-0.04, -0.05, -0.12)), Vector((0.03,  0.12, -0.10)),
        Vector((0.01,  0.24, -0.07)),
    ], [0.078, 0.068, 0.038, 0.007], 0, segs=10)

    add_tongue([Vector((-0.15, 0.24, 0.04)), Vector((-0.13, 0.29, 0.04)), Vector((-0.10, 0.34, 0.03))], [0.022, 0.018, 0.005], 0, (1.0, 0.9), segs=8)
    add_tongue([Vector(( 0.16, 0.22, 0.02)), Vector(( 0.18, 0.26, 0.02)), Vector(( 0.17, 0.30, 0.01))], [0.018, 0.014, 0.005], 0, (1.0, 0.9), segs=8)

    core_pts, core_rads = [], []
    for k in range(12):
        t = k / 11.0
        core_pts.append(Vector((-0.026 * math.sin(t * math.pi * 1.4), -0.305 + 0.47 * t, 0.092 * (1.0 - 0.52 * t))))
        r = 0.118 * math.sin(max(0.1, t / 0.26) * math.pi * 0.5) if t < 0.26 else 0.118 * ((1.0 - (t - 0.26) / 0.74) ** 1.42)
        core_rads.append(max(0.005, r))
    add_tongue(core_pts, core_rads, 1, (1.05, 0.72), segs=10)
    add_tongue([Vector((p.x, p.y, -p.z)) for p in core_pts], core_rads, 1, (1.05, 0.72), segs=10)

    obj = link_mesh("Flame", bm, materials=[mat_outer, mat_inner], smooth=True)
    ensure_uv_box(obj, scale=1.5)

    push_object_nla_clip(
        obj,
        "Flicker",
        [
            ( 1, Vector((0.0, 0.0,  0.000)), ( 0.00,  0.00,  0.00), (1.00, 1.00, 1.00)),
            ( 8, Vector((0.0, 0.0,  0.020)), ( 0.03,  0.11,  0.14), (0.92, 0.95, 1.13)),
            (15, Vector((0.0, 0.0, -0.012)), (-0.02, -0.09, -0.10), (1.08, 1.05, 0.91)),
            (23, Vector((0.0, 0.0,  0.016)), ( 0.02,  0.08,  0.12), (0.94, 0.96, 1.10)),
            (31, Vector((0.0, 0.0,  0.000)), ( 0.00,  0.00,  0.00), (1.00, 1.00, 1.00)),
        ],
    )
    return export_glb("flame.glb", has_animations=True, has_vertex_color=False)
