"""
Shared coordinate, material, Vertex-AO, sculptural primitive, NLA animation,
Draco-compressed GLB export, and verification helpers for Super Mango Sandbox world models.

Coordinate convention:
    All geometry is designed in glTF / Three.js Y-up space (+X right, +Y up, +Z front toward camera)
    and mapped cleanly into Blender Z-up via g2b(gx, gy, gz) = (gx, -gz, gy) (det = +1).
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector


# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

WORLD_PKG_DIR = Path(__file__).resolve().parent
REPO_ROOT = WORLD_PKG_DIR.parent.parent.parent
OUT_DIR = REPO_ROOT / "public" / "models" / "world"


# ---------------------------------------------------------------------------
# Coordinate, Color & Math Helpers
# ---------------------------------------------------------------------------

def g2b(gx: float, gy: float, gz: float) -> Vector:
    """Convert glTF Y-up point (gx, gy, gz) to Blender Z-up (gx, -gz, gy)."""
    return Vector((gx, -gz, gy))


def b2g(v: Vector) -> Tuple[float, float, float]:
    """Convert Blender Z-up vector to glTF Y-up tuple."""
    return (v.x, v.z, -v.y)


def srgb_channel_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str: str, alpha: float = 1.0) -> Tuple[float, float, float, float]:
    s = hex_str.strip().lstrip("#")
    r = srgb_channel_to_linear(int(s[0:2], 16) / 255.0)
    g = srgb_channel_to_linear(int(s[2:4], 16) / 255.0)
    b = srgb_channel_to_linear(int(s[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def smoothstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / max(e1 - e0, 1e-8)))
    return t * t * (3.0 - 2.0 * t)


def lerp_rgb(
    c0: Tuple[float, float, float],
    c1: Tuple[float, float, float],
    t: float,
) -> Tuple[float, float, float, float]:
    u = max(0.0, min(1.0, t))
    return (lerp(c0[0], c1[0], u), lerp(c0[1], c1[1], u), lerp(c0[2], c1[2], u), 1.0)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30


# ---------------------------------------------------------------------------
# Materials, Mesh Linking, Vertex AO & NLA Helpers
# ---------------------------------------------------------------------------

def make_material(
    name: str,
    hex_color: str,
    roughness: float = 0.72,
    metallic: float = 0.0,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.14,
    emission_hex: Optional[str] = None,
    emission_strength: float = 0.0,
    double_sided: bool = False,
) -> bpy.types.Material:
    """
    Create a Blender 5.3 Principled BSDF material.
    Defaults to `use_backface_culling = True` (glTF `doubleSided: false`) for closed solid clay meshes.
    Only touches Coat Weight when coat_weight > 0 so matte clay/wood/rock meshes stay lightweight
    MeshStandardMaterial in Three.js without emitting unnecessary KHR_materials_clearcoat!
    """
    mat = bpy.data.materials.new(name=name)
    mat.use_backface_culling = not double_sided
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear(hex_color)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if coat_weight > 0.0:
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat_weight
        if "Coat Roughness" in bsdf.inputs:
            bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if emission_hex is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = hex_to_linear(emission_hex)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def _recalc_closed_component_normals(bm: bmesh.types.BMesh) -> None:
    """
    Run `bmesh.ops.recalc_face_normals` on every closed (zero-boundary) connected component
    so closed solids are guaranteed outward normals under hardware backface culling while
    intentionally open decorative fans (e.g. inset crystal gems/stars) keep authored winding.
    """
    visited = set()
    closed_faces: List[bmesh.types.BMFace] = []
    for f in bm.faces:
        if f in visited:
            continue
        stack = [f]
        comp: List[bmesh.types.BMFace] = []
        has_boundary = False
        while stack:
            cf = stack.pop()
            if cf in visited:
                continue
            visited.add(cf)
            comp.append(cf)
            for e in cf.edges:
                if e.is_boundary:
                    has_boundary = True
                for nf in e.link_faces:
                    if nf not in visited:
                        stack.append(nf)
        if not has_boundary:
            closed_faces.extend(comp)
    if closed_faces:
        bmesh.ops.recalc_face_normals(bm, faces=closed_faces)


def link_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    material: Optional[bpy.types.Material] = None,
    materials: Optional[Sequence[bpy.types.Material]] = None,
    smooth: bool = True,
    recalc_normals: bool = True,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    if recalc_normals:
        _recalc_closed_component_normals(bm)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if materials:
        for m in materials:
            obj.data.materials.append(m)
    elif material is not None:
        obj.data.materials.append(material)
    for poly in obj.data.polygons:
        poly.use_smooth = smooth
    return obj


def set_smooth(obj: bpy.types.Object, smooth: bool = True) -> None:
    for poly in obj.data.polygons:
        poly.use_smooth = smooth


def apply_modifiers(obj: bpy.types.Object) -> None:
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)


def bake_vertex_ao(
    obj: bpy.types.Object,
    color_fn: Callable[[float, float, float, float, float, float, int], Tuple[float, float, float, float]],
    attr_name: str = "Color",
) -> None:
    """
    Write linear multiplicative Vertex AO into the sole active FLOAT_COLOR CORNER attribute (`COLOR_0`).
    """
    mesh = obj.data
    for existing in list(mesh.color_attributes):
        mesh.color_attributes.remove(existing)
    ca = mesh.color_attributes.new(attr_name, "FLOAT_COLOR", "CORNER")
    mesh.color_attributes.active_color = ca
    if hasattr(mesh.color_attributes, "render_color_index"):
        mesh.color_attributes.render_color_index = 0

    verts = mesh.vertices
    for poly in mesh.polygons:
        midx = poly.material_index
        fn = poly.normal
        fgnx, fgny, fgnz = fn.x, fn.z, -fn.y
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            v = verts[vi]
            gx, gy, gz = b2g(v.co)
            vn = v.normal if poly.use_smooth else fn
            gnx, gny, gnz = (vn.x, vn.z, -vn.y) if poly.use_smooth else (fgnx, fgny, fgnz)
            ca.data[li].color = color_fn(gx, gy, gz, gnx, gny, gnz, midx)


def merge_materials_to_vertex_color(
    obj: bpy.types.Object,
    unified_mat: bpy.types.Material,
    attr_name: str = "Color",
    keep_mat_indices: Sequence[int] = (),
) -> None:
    """
    Collapse multi-material static meshes into a single draw-call primitive by baking each
    material's linear Principled BSDF Base Color into COLOR_0 (multiplying any existing AO).
    Optionally preserve specific material indices (e.g. `DaisyPetal` for runtime `petalOnly` tinting).
    """
    mesh = obj.data
    src_mats = list(mesh.materials)
    if not src_mats:
        return

    mat_rgb: List[Tuple[float, float, float]] = []
    for m in src_mats:
        rgb = (1.0, 1.0, 1.0)
        if m and m.use_nodes and m.node_tree:
            bsdf = m.node_tree.nodes.get("Principled BSDF")
            if bsdf is not None:
                bc = bsdf.inputs["Base Color"].default_value
                rgb = (float(bc[0]), float(bc[1]), float(bc[2]))
        mat_rgb.append(rgb)

    ca = mesh.color_attributes.get(attr_name)
    had_ca = ca is not None
    if ca is None:
        ca = mesh.color_attributes.new(attr_name, "FLOAT_COLOR", "CORNER")
        mesh.color_attributes.active_color = ca
        if hasattr(mesh.color_attributes, "render_color_index"):
            mesh.color_attributes.render_color_index = 0

    keep_set = set(keep_mat_indices)
    new_mats: List[bpy.types.Material] = [unified_mat]
    kept_remap: Dict[int, int] = {}
    for k in keep_mat_indices:
        if 0 <= k < len(src_mats):
            kept_remap[k] = len(new_mats)
            new_mats.append(src_mats[k])

    target_indices: List[int] = []
    for poly in mesh.polygons:
        midx = poly.material_index
        if midx in keep_set:
            target_indices.append(kept_remap[midx])
            if not had_ca:
                for li in poly.loop_indices:
                    ca.data[li].color = (1.0, 1.0, 1.0, 1.0)
            continue
        mr, mg, mb = mat_rgb[midx] if 0 <= midx < len(mat_rgb) else (1.0, 1.0, 1.0)
        for li in poly.loop_indices:
            if had_ca:
                c = ca.data[li].color
                ca.data[li].color = (c[0] * mr, c[1] * mg, c[2] * mb, c[3])
            else:
                ca.data[li].color = (mr, mg, mb, 1.0)
        target_indices.append(0)

    mesh.materials.clear()
    for m in new_mats:
        mesh.materials.append(m)
    # Assign material indices AFTER repopulating mesh.materials (clear() resets poly.material_index to 0!)
    for poly, tidx in zip(mesh.polygons, target_indices):
        poly.material_index = tidx


def ensure_uv_box(obj: bpy.types.Object, scale: float = 1.0) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    uv_layer = bm.loops.layers.uv.verify()
    bm.normal_update()
    for face in bm.faces:
        gnx, gny, gnz = face.normal.x, face.normal.z, -face.normal.y
        ax, ay, az = abs(gnx), abs(gny), abs(gnz)
        for loop in face.loops:
            gx, gy, gz = b2g(loop.vert.co)
            if ay >= ax and ay >= az:
                u = gx * scale + 0.5
                v_bl = 0.5 - gz * scale
            elif az >= ax:
                u = (gx if gnz >= 0 else -gx) * scale + 0.5
                v_bl = gy * scale + 0.5
            else:
                u = (-gz if gnx >= 0 else gz) * scale + 0.5
                v_bl = gy * scale + 0.5
            loop[uv_layer].uv = (u, v_bl)
    bm.to_mesh(obj.data)
    bm.free()


def triangulate_for_tangents(obj: bpy.types.Object) -> None:
    mod = obj.modifiers.new("Triangulate", "TRIANGULATE")
    mod.quad_method = "BEAUTY"
    mod.ngon_method = "BEAUTY"
    mod.keep_custom_normals = True
    apply_modifiers(obj)


def join_objects(objs: Sequence[bpy.types.Object], name: str) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = name
    res.data.name = name
    return res


def set_action_linear(act: bpy.types.Action) -> None:
    if hasattr(act, "layers"):
        for layer in act.layers:
            for strip in layer.strips:
                if hasattr(strip, "channelbags"):
                    for bag in strip.channelbags:
                        for fc in bag.fcurves:
                            for kp in fc.keyframe_points:
                                kp.interpolation = "LINEAR"
    elif hasattr(act, "fcurves"):
        for fc in act.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"


def push_object_nla_clip(
    obj: bpy.types.Object,
    clip_name: str,
    keyframes: Sequence[Tuple[int, Optional[Vector], Optional[Tuple[float, float, float]], Optional[Tuple[float, float, float]]]],
    interpolation: str = "BEZIER",
) -> None:
    if obj.animation_data is None:
        obj.animation_data_create()
    act = bpy.data.actions.new(name=clip_name)
    obj.animation_data.action = act

    for frame, loc, rot, scl in keyframes:
        if loc is not None:
            obj.location = loc
            obj.keyframe_insert(data_path="location", frame=frame)
        if rot is not None:
            obj.rotation_mode = "XYZ"
            obj.rotation_euler = rot
            obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        if scl is not None:
            obj.scale = scl
            obj.keyframe_insert(data_path="scale", frame=frame)

    if interpolation == "LINEAR":
        set_action_linear(act)

    track = obj.animation_data.nla_tracks.new()
    track.name = clip_name
    strip = track.strips.new(clip_name, keyframes[0][0], act)
    strip.name = clip_name
    obj.animation_data.action = None
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)


def measure_scene_bounds_gltf() -> Dict[str, object]:
    """Compute exact glTF Y-up world AABB, vertex count, and triangle count from active Blender scene."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    min_v = [1e9, 1e9, 1e9]
    max_v = [-1e9, -1e9, -1e9]
    total_verts = 0
    total_tris = 0
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        mesh.calc_loop_triangles()
        total_verts += len(mesh.vertices)
        total_tris += len(mesh.loop_triangles)
        mw = obj.matrix_world
        for v in mesh.vertices:
            gx, gy, gz = b2g(mw @ v.co)
            if gx < min_v[0]: min_v[0] = gx
            if gy < min_v[1]: min_v[1] = gy
            if gz < min_v[2]: min_v[2] = gz
            if gx > max_v[0]: max_v[0] = gx
            if gy > max_v[1]: max_v[1] = gy
            if gz > max_v[2]: max_v[2] = gz
        eval_obj.to_mesh_clear()
    return {
        "verts": total_verts,
        "tris": total_tris,
        "min": tuple(round(x, 3) for x in min_v),
        "max": tuple(round(x, 3) for x in max_v),
    }


def export_glb(
    filename: str,
    export_tangents: bool = False,
    has_animations: bool = False,
    has_vertex_color: bool = True,
    use_draco: bool = True,
) -> Dict[str, object]:
    """Export active scene as a Draco-compressed glTF 2.0 .glb and return verified metadata."""
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / filename

    # Guarantee strictly one exported vertex color attribute (COLOR_0) and ZERO COLOR_1!
    for o in bpy.data.objects:
        if o.type == "MESH" and len(o.data.color_attributes) > 0:
            cas = o.data.color_attributes
            if cas.active_color_index < 0:
                cas.active_color_index = 0
            cas.render_color_index = cas.active_color_index

    pre = measure_scene_bounds_gltf()

    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_apply=not has_animations,
        export_texcoords=True,
        export_normals=True,
        export_tangents=export_tangents,
        export_materials="EXPORT",
        export_vertex_color="ACTIVE" if has_vertex_color else "NONE",
        export_animations=has_animations,
        export_nla_strips=has_animations,
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_draco_mesh_compression_enable=use_draco,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_draco_color_quantization=10,
    )

    return inspect_glb(out_path, pre_bounds=pre)


def inspect_glb(path: Path, pre_bounds: Optional[Dict[str, object]] = None) -> Dict[str, object]:
    """Verify exported GLB JSON structure (Draco or uncompressed), materials, attributes, animations & bounds."""
    with open(path, "rb") as fp:
        magic, _ver, _length = struct.unpack("<4sII", fp.read(12))
        assert magic == b"glTF", f"Not valid GLB: {path}"
        clen, ctype = struct.unpack("<II", fp.read(8))
        assert ctype == 0x4E4F534A
        j = json.loads(fp.read(clen))

    nodes = j.get("nodes", [])
    meshes = j.get("meshes", [])
    accessors = j.get("accessors", [])
    anims = [a.get("name", "") for a in j.get("animations", [])]
    mats = [m.get("name", "") for m in j.get("materials", [])]
    exts = j.get("extensionsUsed", [])

    total_verts = 0
    total_tris = 0
    has_uv = has_tangents = has_vc = has_draco = False
    for m in meshes:
        for prim in m.get("primitives", []):
            attrs = prim["attributes"]
            has_uv = has_uv or ("TEXCOORD_0" in attrs)
            has_tangents = has_tangents or ("TANGENT" in attrs)
            has_vc = has_vc or ("COLOR_0" in attrs)
            assert "COLOR_1" not in attrs, f"{path.name}: unexpected COLOR_1!"
            if "KHR_draco_mesh_compression" in prim.get("extensions", {}):
                has_draco = True
            p_acc = accessors[attrs["POSITION"]]
            total_verts += p_acc["count"]
            total_tris += (accessors[prim["indices"]]["count"] if "indices" in prim else p_acc["count"]) // 3

    if pre_bounds is not None:
        min_b, max_b = pre_bounds["min"], pre_bounds["max"]
    else:
        min_b = (0.0, 0.0, 0.0)
        max_b = (0.0, 0.0, 0.0)

    return {
        "file": path.name,
        "path": path,
        "bytes": path.stat().st_size,
        "verts": total_verts,
        "tris": total_tris,
        "min": min_b,
        "max": max_b,
        "nodes": [n.get("name", "") for n in nodes],
        "materials": mats,
        "anims": anims,
        "exts": exts,
        "has_uv": has_uv,
        "has_tangents": has_tangents,
        "has_vc": has_vc,
        "has_draco": has_draco,
    }


# ---------------------------------------------------------------------------
# Sculptural Primitive Helpers (glTF Y-up coordinates)
# ---------------------------------------------------------------------------

def add_ellipsoid(
    bm: bmesh.types.BMesh,
    center: Tuple[float, float, float],
    radii: Tuple[float, float, float],
    rot_euler_gltf: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    u_segs: int = 16,
    v_rings: int = 10,
    mat_idx: int = 0,
    flatten_bottom_y: Optional[float] = None,
) -> List[bmesh.types.BMVert]:
    cx, cy, cz = center
    rx, ry, rz = radii
    rot = Euler(rot_euler_gltf, "XYZ").to_matrix()
    verts_grid: List[List[bmesh.types.BMVert]] = []

    def xform(lx: float, ly: float, lz: float) -> Vector:
        p = rot @ Vector((lx * rx, ly * ry, lz * rz))
        gx, gy, gz = cx + p.x, cy + p.y, cz + p.z
        if flatten_bottom_y is not None and gy < flatten_bottom_y + 0.14:
            d = gy - flatten_bottom_y
            gy = flatten_bottom_y + 0.14 * math.tanh(max(d, -0.05) / 0.14)
        return g2b(gx, gy, gz)

    top_v = bm.verts.new(xform(0.0, 1.0, 0.0))
    bot_v = bm.verts.new(xform(0.0, -1.0, 0.0))
    all_v = [top_v, bot_v]

    for j in range(1, v_rings):
        phi = math.pi * j / v_rings
        sp, cp = math.sin(phi), math.cos(phi)
        ring: List[bmesh.types.BMVert] = []
        for i in range(u_segs):
            th = 2.0 * math.pi * i / u_segs
            v = bm.verts.new(xform(sp * math.cos(th), cp, sp * math.sin(th)))
            ring.append(v)
            all_v.append(v)
        verts_grid.append(ring)

    first_ring = verts_grid[0]
    for i in range(u_segs):
        ni = (i + 1) % u_segs
        f = bm.faces.new((top_v, first_ring[ni], first_ring[i]))
        f.material_index = mat_idx
        f.smooth = True

    for j in range(len(verts_grid) - 1):
        r0, r1 = verts_grid[j], verts_grid[j + 1]
        for i in range(u_segs):
            ni = (i + 1) % u_segs
            f = bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
            f.material_index = mat_idx
            f.smooth = True

    last_ring = verts_grid[-1]
    for i in range(u_segs):
        ni = (i + 1) % u_segs
        f = bm.faces.new((bot_v, last_ring[i], last_ring[ni]))
        f.material_index = mat_idx
        f.smooth = True

    return all_v


def add_lathe_profile(
    bm: bmesh.types.BMesh,
    profile_rz_y: Sequence[Tuple[float, float]],
    segs: int = 20,
    center: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot_euler_gltf: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    mat_idx: int = 0,
    cap_bottom: bool = True,
    cap_top: bool = True,
    smooth: bool = True,
) -> List[bmesh.types.BMVert]:
    cx, cy, cz = center
    rot = Euler(rot_euler_gltf, "XYZ").to_matrix()
    rings: List[List[bmesh.types.BMVert]] = []
    all_v: List[bmesh.types.BMVert] = []

    def place(gx: float, gy: float, gz: float) -> bmesh.types.BMVert:
        p = rot @ Vector((gx, gy, gz))
        v = bm.verts.new(g2b(cx + p.x, cy + p.y, cz + p.z))
        all_v.append(v)
        return v

    for r, y in profile_rz_y:
        ring: List[bmesh.types.BMVert] = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            ring.append(place(r * math.cos(ang), y, r * math.sin(ang)))
        rings.append(ring)

    for j in range(len(rings) - 1):
        r0, r1 = rings[j], rings[j + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((r0[i], r1[i], r1[ni], r0[ni]))
            f.material_index = mat_idx
            f.smooth = smooth

    if cap_bottom and rings:
        bc = place(0.0, profile_rz_y[0][1], 0.0)
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((bc, rings[0][i], rings[0][ni]))
            f.material_index = mat_idx
            f.smooth = smooth

    if cap_top and rings:
        tc = place(0.0, profile_rz_y[-1][1], 0.0)
        rt = rings[-1]
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((tc, rt[ni], rt[i]))
            f.material_index = mat_idx
            f.smooth = smooth

    return all_v


def add_tube_along_points(
    bm: bmesh.types.BMesh,
    points_gltf: Sequence[Vector],
    radii: Sequence[float],
    ring_segs: int = 10,
    closed_loop: bool = False,
    cap_ends: bool = True,
    mat_idx: int = 0,
    scale_x_z: Tuple[float, float] = (1.0, 1.0),
) -> List[bmesh.types.BMVert]:
    n = len(points_gltf)
    assert n >= 2
    tangents: List[Vector] = []
    for i in range(n):
        if closed_loop:
            t = points_gltf[(i + 1) % n] - points_gltf[(i - 1) % n]
        elif i == 0:
            t = points_gltf[1] - points_gltf[0]
        elif i == n - 1:
            t = points_gltf[-1] - points_gltf[-2]
        else:
            t = points_gltf[i + 1] - points_gltf[i - 1]
        t = t.normalized() if t.length > 1e-8 else Vector((0.0, 1.0, 0.0))
        tangents.append(t)

    up_ref = Vector((0.0, 1.0, 0.0))
    if abs(tangents[0].dot(up_ref)) > 0.92:
        up_ref = Vector((1.0, 0.0, 0.0))
    normal = tangents[0].cross(up_ref).normalized()
    binormal = tangents[0].cross(normal).normalized()

    frames: List[Tuple[Vector, Vector]] = [(normal, binormal)]
    for i in range(1, n):
        t_prev, t_curr = tangents[i - 1], tangents[i]
        axis = t_prev.cross(t_curr)
        if axis.length > 1e-6:
            axis.normalize()
            angle = math.acos(max(-1.0, min(1.0, t_prev.dot(t_curr))))
            normal = (Matrix.Rotation(angle, 3, axis) @ normal).normalized()
        normal = (normal - t_curr * normal.dot(t_curr)).normalized()
        binormal = t_curr.cross(normal).normalized()
        frames.append((normal, binormal))

    rings: List[List[bmesh.types.BMVert]] = []
    all_v: List[bmesh.types.BMVert] = []
    sx, sz = scale_x_z
    for i in range(n):
        p, r = points_gltf[i], radii[i]
        n_vec, b_vec = frames[i]
        ring: List[bmesh.types.BMVert] = []
        for k in range(ring_segs):
            ang = 2.0 * math.pi * k / ring_segs
            gp = p + n_vec * (math.cos(ang) * r * sx) + b_vec * (math.sin(ang) * r * sz)
            v = bm.verts.new(g2b(gp.x, gp.y, gp.z))
            ring.append(v)
            all_v.append(v)
        rings.append(ring)

    seg_count = n if closed_loop else n - 1
    for i in range(seg_count):
        r0, r1 = rings[i], rings[(i + 1) % n]
        for k in range(ring_segs):
            nk = (k + 1) % ring_segs
            f = bm.faces.new((r0[k], r0[nk], r1[nk], r1[k]))
            f.material_index = mat_idx
            f.smooth = True

    if not closed_loop and cap_ends:
        c0 = bm.verts.new(g2b(*points_gltf[0]))
        all_v.append(c0)
        for k in range(ring_segs):
            nk = (k + 1) % ring_segs
            f = bm.faces.new((c0, rings[0][nk], rings[0][k]))
            f.material_index = mat_idx
            f.smooth = True

        c1 = bm.verts.new(g2b(*points_gltf[-1]))
        all_v.append(c1)
        for k in range(ring_segs):
            nk = (k + 1) % ring_segs
            f = bm.faces.new((c1, rings[-1][k], rings[-1][nk]))
            f.material_index = mat_idx
            f.smooth = True

    return all_v
