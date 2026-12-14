#!/usr/bin/env python3
"""Headless Blender 5.3 procedural sculpting, smooth multi-joint rigging,
facial morph targets (glTF Shape Keys), NLA animation baking, Draco
compression, and GLB export script for Super Mango Sandbox (Three.js).

Usage:
    /opt/homebrew/bin/blender --background --python-exit-code 1 --python tools/blender/build_three_characters.py
    /opt/homebrew/bin/blender --background --python-exit-code 1 --python tools/blender/build_three_characters.py -- --qa-render /tmp/qa.png

Exports 10 Draco-compressed, right-sized glossy-vinyl 3D GLB models into
`public/models/characters/`:
  - mango.glb           (Skinned, 2-bone smooth StemBase->StemTip, 5 Shape Keys, 12 NLA clips)
  - spider.glb          (Skinned, smooth 2-segment knee legs, Head/Mandibles, COLOR_0 AO, 5 clips)
  - jumping_spider.glb  (Skinned, smooth 2-segment knee legs, Head/Mandibles, COLOR_0 AO, 5 clips)
  - bird.glb            (Skinned, curved 2-bone wings, BeakLower, fanning tail, 4 clips)
  - faster_bird.glb     (Skinned, curved 2-bone wings, BeakLower, fanning tail, 4 clips)
  - fish.glb            (Skinned, 2-bone S-curve tail, Fins, 3 clips)
  - faster_fish.glb     (Skinned, 2-bone S-curve tail, Fins, 3 clips)
  - coin.glb            (Non-skinned rigid TRS `Spin` clip, 24K gold)
  - star.glb            (Non-skinned rigid TRS `Float` clip, neutral glossy candy base)
  - last_star.glb       (Non-skinned rigid TRS `Float` clip, right-sized ~6.5k tris)

Coordinate & Bone-Axis Convention:
- Authored in Blender Z-up (`+X` right, `-Y` camera-front, `+Z` up)
- Exported via glTF (`export_yup=True`, `export_draco_mesh_compression_enable=True`)
- Every EditBone is authored vertical (`head = P`, `tail = P + (0, 0, L)`, `roll = 0.0`),
  whose Blender local axes map 1-to-1 to glTF / Three.js Y-up:
      bone_x = +X (Right)
      bone_y = +Z (Up -> glTF +Y)
      bone_z = -Y (Camera-Front -> glTF +Z)
"""

from __future__ import annotations

import json
import math
import struct
import sys
from pathlib import Path
from typing import Callable

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector


# ---------------------------------------------------------------------------
# Paths & Timing
# ---------------------------------------------------------------------------
SCRIPT_PATH = Path(__file__).resolve()
REPO_ROOT = SCRIPT_PATH.parent.parent.parent
OUT_DIR = REPO_ROOT / "public" / "models" / "characters"
FPS = 30


# ---------------------------------------------------------------------------
# Color & Material Helpers (sRGB hex -> Linear PBR for glTF / Three.js)
# ---------------------------------------------------------------------------
def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_str: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    h = hex_str.lstrip("#")
    r = srgb_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_to_linear(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def make_material(
    name: str,
    hex_color: str,
    roughness: float = 0.26,
    metallic: float = 0.0,
    coat: float = 0.50,
    coat_roughness: float = 0.07,
    specular: float = 0.55,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    mat = bpy.data.materials.new(name=name)
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    rgba = hex_to_linear_rgba(hex_color)
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if emission_strength > 0.0 and "Emission Color" in bsdf.inputs and "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = rgba
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# ---------------------------------------------------------------------------
# Scene, Mesh, Rigging & Morph Utilities
# ---------------------------------------------------------------------------
def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = FPS
    scene.render.fps_base = 1.0


def smooth_mesh(mesh: bpy.types.Mesh) -> None:
    n = len(mesh.polygons)
    if n > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * n)
    mesh.update()


def create_mesh_object(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material | None = None) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    smooth_mesh(mesh)
    if mat is not None:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def apply_subsurf(obj: bpy.types.Object, levels: int = 1) -> bpy.types.Object:
    if levels <= 0:
        return obj
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    new_mesh = bpy.data.meshes.new_from_object(eval_obj)
    smooth_mesh(new_mesh)
    old_mesh = obj.data
    obj.modifiers.remove(mod)
    obj.data = new_mesh
    bpy.data.meshes.remove(old_mesh)
    return obj


def sanitize_single_color_attribute(mesh: bpy.types.Mesh, keep_color: bool) -> None:
    """Guarantee ZERO stray `COLOR_1` attributes: either 0 color attributes (when
    `keep_color=False`) or strictly 1 active color attribute (`COLOR_0`)."""
    attrs = mesh.color_attributes
    if not keep_color:
        while len(attrs) > 0:
            attrs.remove(attrs[0])
        return
    if len(attrs) == 0:
        return
    # Keep the named 'Color' attribute if present, otherwise first attribute
    target = attrs.get("Color") or attrs[0]
    to_remove = [a for a in list(attrs) if a != target]
    for a in to_remove:
        attrs.remove(a)
    attrs.active_color = target
    attrs.render_color_index = 0


def merge_parts_static(
    mesh_name: str,
    parts: list[bpy.types.Object],
    parent: bpy.types.Object | None = None,
    preserve_vertex_color: bool = False,
) -> bpy.types.Object:
    """Merge mesh objects into one clean non-skinned mesh (for coin/star/last_star)."""
    merged_bm = bmesh.new()
    color_layer = merged_bm.loops.layers.color.new("Color") if preserve_vertex_color else None
    materials: list[bpy.types.Material] = []
    mat_index_map: dict[str, int] = {}

    for part in parts:
        part_mesh = part.data
        local_slot_to_merged: dict[int, int] = {}
        for slot_idx, mat in enumerate(part_mesh.materials):
            if mat is None:
                local_slot_to_merged[slot_idx] = 0
                continue
            if mat.name not in mat_index_map:
                mat_index_map[mat.name] = len(materials)
                materials.append(mat)
            local_slot_to_merged[slot_idx] = mat_index_map[mat.name]

        temp_bm = bmesh.new()
        temp_bm.from_mesh(part_mesh)
        bmesh.ops.transform(temp_bm, matrix=part.matrix_world, verts=temp_bm.verts)
        src_col_layer = temp_bm.loops.layers.color.active if preserve_vertex_color else None

        vert_map = [merged_bm.verts.new(v.co) for v in temp_bm.verts]
        for f in temp_bm.faces:
            try:
                nf = merged_bm.faces.new([vert_map[v.index] for v in f.verts])
                nf.material_index = local_slot_to_merged.get(f.material_index, 0)
                nf.smooth = True
                if color_layer is not None:
                    if src_col_layer is not None:
                        for src_l, dst_l in zip(f.loops, nf.loops):
                            dst_l[color_layer] = src_l[src_col_layer]
                    else:
                        for dst_l in nf.loops:
                            dst_l[color_layer] = (1.0, 1.0, 1.0, 1.0)
            except ValueError:
                pass
        temp_bm.free()

        old_mesh = part.data
        bpy.data.objects.remove(part, do_unlink=True)
        if old_mesh.users == 0:
            bpy.data.meshes.remove(old_mesh)

    bmesh.ops.recalc_face_normals(merged_bm, faces=merged_bm.faces)
    out_mesh = bpy.data.meshes.new(mesh_name)
    merged_bm.to_mesh(out_mesh)
    merged_bm.free()
    smooth_mesh(out_mesh)
    for m in materials:
        out_mesh.materials.append(m)
    sanitize_single_color_attribute(out_mesh, preserve_vertex_color)

    obj = bpy.data.objects.new(mesh_name, out_mesh)
    obj.rotation_mode = "XYZ"
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def consolidate_materials_vc(
    obj: bpy.types.Object,
    unified_mat: bpy.types.Material,
    keep_names: tuple[str, ...] = (),
) -> None:
    """
    Collapse multi-material character/collectible meshes into lean vertex-colored primitives
    by baking each merged material's linear Principled BSDF Base Color into COLOR_0 (multiplying
    any existing vertex shading), while keeping named special materials (e.g. EyeCatch, WonderBudPetal,
    StarCandyBase) intact for emissive highlights or runtime tinting. Zero change to bones or morphs!
    """
    mesh = obj.data
    src_mats = list(mesh.materials)
    if not src_mats:
        return

    mat_rgb: list[tuple[float, float, float]] = []
    for m in src_mats:
        rgb = (1.0, 1.0, 1.0)
        if m and m.use_nodes and m.node_tree:
            bsdf = m.node_tree.nodes.get("Principled BSDF")
            if bsdf is not None:
                bc = bsdf.inputs["Base Color"].default_value
                rgb = (float(bc[0]), float(bc[1]), float(bc[2]))
        mat_rgb.append(rgb)

    ca = mesh.color_attributes.get("Color")
    had_ca = ca is not None
    if ca is None:
        ca = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        mesh.color_attributes.active_color = ca

    keep_set = set(keep_names)
    new_mats: list[bpy.types.Material] = [unified_mat]
    kept_remap: dict[int, int] = {}
    for idx, m in enumerate(src_mats):
        if m and m.name in keep_set:
            kept_remap[idx] = len(new_mats)
            new_mats.append(m)

    target_indices: list[int] = []
    for poly in mesh.polygons:
        midx = poly.material_index
        if midx in kept_remap:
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
    for poly, tidx in zip(mesh.polygons, target_indices):
        poly.material_index = tidx


def merge_and_rig_parts(
    mesh_name: str,
    arm_obj: bpy.types.Object,
    bone_parts: list[tuple[str | Callable[[Vector], list[tuple[str, float]]], list[bpy.types.Object]]],
    preserve_vertex_color: bool = False,
    tag_map_out: dict[str, list[int]] | None = None,
) -> bpy.types.Object:
    """Merge sculpted parts into one clean SkinnedMesh bound to `arm_obj`.
    Each entry's bone spec is either:
      - `str`: strict 1.0 rigid weight to that bone
      - `Callable[[Vector], list[tuple[str, float]]]`: smooth per-vertex weights!
    Optional `tag_map_out` records `{part.name: [vert_indices]}` for Shape Key authoring."""
    merged_bm = bmesh.new()
    color_layer = merged_bm.loops.layers.color.new("Color") if preserve_vertex_color else None

    materials: list[bpy.types.Material] = []
    mat_index_map: dict[str, int] = {}
    # bone_name -> list[(vert_idx, weight)]
    bone_weights: dict[str, list[tuple[int, float]]] = {}

    for bone_spec, parts in bone_parts:
        for part in parts:
            part_mesh = part.data
            part_name = part.name
            local_slot_to_merged: dict[int, int] = {}
            for slot_idx, mat in enumerate(part_mesh.materials):
                if mat is None:
                    local_slot_to_merged[slot_idx] = 0
                    continue
                if mat.name not in mat_index_map:
                    mat_index_map[mat.name] = len(materials)
                    materials.append(mat)
                local_slot_to_merged[slot_idx] = mat_index_map[mat.name]

            temp_bm = bmesh.new()
            temp_bm.from_mesh(part_mesh)
            bmesh.ops.transform(temp_bm, matrix=part.matrix_world, verts=temp_bm.verts)
            src_col_layer = temp_bm.loops.layers.color.active if preserve_vertex_color else None

            vert_map: list[bmesh.types.BMVert] = []
            start_v = len(merged_bm.verts)
            for idx_local, v in enumerate(temp_bm.verts):
                nv = merged_bm.verts.new(v.co)
                vert_map.append(nv)
                v_idx = start_v + idx_local
                if isinstance(bone_spec, str):
                    bone_weights.setdefault(bone_spec, []).append((v_idx, 1.0))
                else:
                    for bname, w in bone_spec(v.co):
                        if w > 1e-4:
                            bone_weights.setdefault(bname, []).append((v_idx, float(w)))

            if tag_map_out is not None:
                tag_map_out[part_name] = list(range(start_v, start_v + len(vert_map)))

            for f in temp_bm.faces:
                try:
                    nf = merged_bm.faces.new([vert_map[v.index] for v in f.verts])
                    nf.material_index = local_slot_to_merged.get(f.material_index, 0)
                    nf.smooth = True
                    if color_layer is not None:
                        if src_col_layer is not None:
                            for src_l, dst_l in zip(f.loops, nf.loops):
                                dst_l[color_layer] = src_l[src_col_layer]
                        else:
                            for dst_l in nf.loops:
                                dst_l[color_layer] = (1.0, 1.0, 1.0, 1.0)
                except ValueError:
                    pass
            temp_bm.free()

            old_mesh = part.data
            bpy.data.objects.remove(part, do_unlink=True)
            if old_mesh.users == 0:
                bpy.data.meshes.remove(old_mesh)

    bmesh.ops.recalc_face_normals(merged_bm, faces=merged_bm.faces)
    out_mesh = bpy.data.meshes.new(mesh_name)
    merged_bm.to_mesh(out_mesh)
    merged_bm.free()
    smooth_mesh(out_mesh)
    for m in materials:
        out_mesh.materials.append(m)
    sanitize_single_color_attribute(out_mesh, preserve_vertex_color)

    obj = bpy.data.objects.new(mesh_name, out_mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = arm_obj

    for bone_name, pairs in bone_weights.items():
        if not pairs:
            continue
        vg = obj.vertex_groups.new(name=bone_name)
        # Group uniform 1.0 weights for fast bulk add; add blended weights individually
        ones = [vi for vi, w in pairs if abs(w - 1.0) < 1e-4]
        if ones:
            vg.add(ones, 1.0, "REPLACE")
        for vi, w in pairs:
            if abs(w - 1.0) >= 1e-4:
                vg.add([vi], w, "REPLACE")

    arm_mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = arm_obj
    return obj


def build_armature(
    arm_name: str,
    bone_defs: list[tuple[str, str | None, tuple[float, float, float], float]],
) -> bpy.types.Object:
    """Create a Blender Armature where EVERY bone points strictly along +Z
    with roll = 0.0 so local pose axes match glTF/Three.js (X_right, Y_up, Z_front)."""
    arm_data = bpy.data.armatures.new(arm_name)
    arm_obj = bpy.data.objects.new(arm_name, arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    created: dict[str, bpy.types.EditBone] = {}
    for bname, parent_name, head_xyz, length in bone_defs:
        eb = arm_data.edit_bones.new(bname)
        h = Vector(head_xyz)
        eb.head = h
        eb.tail = h + Vector((0.0, 0.0, max(0.04, length)))
        eb.roll = 0.0
        eb.use_connect = False
        if parent_name is not None:
            eb.parent = created[parent_name]
        created[bname] = eb

    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
    return arm_obj


def aim_bone_euler(rest_dir_world: Vector, target_dir_world: Vector, twist_deg: float = 0.0) -> Euler:
    """Pose-space Euler (XYZ) that swings a limb from its rest direction to
    `target_dir_world` (both Blender world vectors), with optional twist."""
    def to_local(v: Vector) -> Vector:
        return Vector((v.x, v.z, -v.y))

    r = to_local(rest_dir_world).normalized()
    t = to_local(target_dir_world).normalized()
    q = r.rotation_difference(t)
    if abs(twist_deg) > 1e-6:
        q = q @ Quaternion(r, math.radians(twist_deg))
    return q.to_euler("XYZ")


def reset_pose(arm_obj: bpy.types.Object) -> None:
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.location = Vector((0.0, 0.0, 0.0))
        pb.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        pb.scale = Vector((1.0, 1.0, 1.0))


def reset_shape_keys(mesh_obj: bpy.types.Object | None) -> None:
    if mesh_obj is None or mesh_obj.data.shape_keys is None:
        return
    for kb in mesh_obj.data.shape_keys.key_blocks:
        if kb.name != "Basis":
            kb.value = 0.0


def bake_nla_clip(
    arm_obj: bpy.types.Object,
    clip_name: str,
    num_frames: int,
    eval_pose_fn: Callable[[bpy.types.Object, float, int], None],
    looping: bool = True,
    morph_obj: bpy.types.Object | None = None,
    eval_morph_fn: Callable[[dict[str, float], float, int], None] | None = None,
) -> None:
    """Sample `eval_pose_fn` across `1..num_frames` into an isolated NLA track
    named `clip_name`. If `morph_obj` + `eval_morph_fn` are provided, also bakes
    synchronized Shape Key weights into a matching NLA track named `clip_name`
    so glTF merges skeletal + morph channels cleanly into the same clip!"""
    if arm_obj.animation_data is None:
        arm_obj.animation_data_create()

    act = bpy.data.actions.new(name=clip_name)
    arm_obj.animation_data.action = act

    sk = morph_obj.data.shape_keys if (morph_obj is not None and morph_obj.data.shape_keys is not None) else None
    sk_act = None
    if sk is not None and eval_morph_fn is not None:
        if sk.animation_data is None:
            sk.animation_data_create()
        sk_act = bpy.data.actions.new(name=f"{clip_name}_Morph")
        sk.animation_data.action = sk_act

    for frame in range(1, num_frames + 1):
        phase = (frame - 1) / float(max(1, num_frames - 1))
        if looping and frame == num_frames:
            phase = 1.0
        reset_pose(arm_obj)
        eval_pose_fn(arm_obj, phase, frame)
        for pb in arm_obj.pose.bones:
            pb.keyframe_insert(data_path="location", frame=frame)
            pb.keyframe_insert(data_path="rotation_euler", frame=frame)
            pb.keyframe_insert(data_path="scale", frame=frame)

        if sk is not None and eval_morph_fn is not None:
            weights = {kb.name: 0.0 for kb in sk.key_blocks if kb.name != "Basis"}
            eval_morph_fn(weights, phase, frame)
            for kname, wval in weights.items():
                kb = sk.key_blocks.get(kname)
                if kb is not None:
                    kb.value = max(0.0, min(1.0, float(wval)))
                    kb.keyframe_insert(data_path="value", frame=frame)

    track = arm_obj.animation_data.nla_tracks.new()
    track.name = clip_name
    strip = track.strips.new(clip_name, 1, act)
    strip.action_frame_start = 1
    strip.action_frame_end = num_frames
    strip.frame_start = 1
    strip.frame_end = num_frames
    if hasattr(act, "slots") and len(act.slots) > 0:
        strip.action_slot = act.slots[0]
    arm_obj.animation_data.action = None
    reset_pose(arm_obj)

    if sk is not None and sk_act is not None:
        sk_track = sk.animation_data.nla_tracks.new()
        sk_track.name = clip_name
        sk_strip = sk_track.strips.new(clip_name, 1, sk_act)
        sk_strip.action_frame_start = 1
        sk_strip.action_frame_end = num_frames
        sk_strip.frame_start = 1
        sk_strip.frame_end = num_frames
        if hasattr(sk_act, "slots") and len(sk_act.slots) > 0:
            sk_strip.action_slot = sk_act.slots[0]
        sk.animation_data.action = None
        reset_shape_keys(morph_obj)


def bake_node_nla_clip(
    obj: bpy.types.Object,
    clip_name: str,
    num_frames: int,
    eval_obj_fn: Callable[[bpy.types.Object, float, int], None],
    looping: bool = True,
) -> None:
    """Bake pure non-skinned Object TRS animation into an NLA track (for coin/star/last_star)."""
    if obj.animation_data is None:
        obj.animation_data_create()
    obj.rotation_mode = "XYZ"
    act = bpy.data.actions.new(name=clip_name)
    obj.animation_data.action = act

    for frame in range(1, num_frames + 1):
        phase = (frame - 1) / float(max(1, num_frames - 1))
        if looping and frame == num_frames:
            phase = 1.0
        obj.location = Vector((0.0, 0.0, 0.0))
        obj.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
        obj.scale = Vector((1.0, 1.0, 1.0))
        eval_obj_fn(obj, phase, frame)
        obj.keyframe_insert(data_path="location", frame=frame)
        obj.keyframe_insert(data_path="rotation_euler", frame=frame)
        obj.keyframe_insert(data_path="scale", frame=frame)

    track = obj.animation_data.nla_tracks.new()
    track.name = clip_name
    strip = track.strips.new(clip_name, 1, act)
    strip.action_frame_start = 1
    strip.action_frame_end = num_frames
    strip.frame_start = 1
    strip.frame_end = num_frames
    if hasattr(act, "slots") and len(act.slots) > 0:
        strip.action_slot = act.slots[0]
    obj.animation_data.action = None
    obj.location = Vector((0.0, 0.0, 0.0))
    obj.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
    obj.scale = Vector((1.0, 1.0, 1.0))


def scale_mesh_and_armature(arm_obj: bpy.types.Object, mesh_obj: bpy.types.Object, s: float) -> None:
    if abs(s - 1.0) < 1e-6:
        return
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for eb in arm_obj.data.edit_bones:
        eb.head = eb.head * s
        eb.tail = eb.tail * s
        eb.roll = 0.0
    bpy.ops.object.mode_set(mode="OBJECT")
    for v in mesh_obj.data.vertices:
        v.co = v.co * s
    if mesh_obj.data.shape_keys is not None:
        for kb in mesh_obj.data.shape_keys.key_blocks:
            for d in kb.data:
                d.co = d.co * s
    mesh_obj.data.update()


def shift_mesh_and_armature_z(arm_obj: bpy.types.Object, mesh_obj: bpy.types.Object, dz: float) -> None:
    if abs(dz) < 1e-6:
        return
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for eb in arm_obj.data.edit_bones:
        if eb.name == "Root":
            continue
        eb.head.z += dz
        eb.tail.z += dz
    bpy.ops.object.mode_set(mode="OBJECT")
    for v in mesh_obj.data.vertices:
        v.co.z += dz
    if mesh_obj.data.shape_keys is not None:
        for kb in mesh_obj.data.shape_keys.key_blocks:
            for d in kb.data:
                d.co.z += dz
    mesh_obj.data.update()


# ---------------------------------------------------------------------------
# Procedural Sculpting Primitives
# ---------------------------------------------------------------------------
def make_uv_sphere(
    name: str,
    radius: float | tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    u_segs: int = 18,
    v_segs: int = 12,
    mat: bpy.types.Material | None = None,
    subsurf: int = 0,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=1.0)
    if isinstance(radius, (int, float)):
        sx = sy = sz = float(radius)
    else:
        sx, sy, sz = float(radius[0]), float(radius[1]), float(radius[2])
    scale_m = Matrix.Diagonal((sx, sy, sz, 1.0))
    rot_m = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    trans_m = Matrix.Translation(Vector(center))
    bmesh.ops.transform(bm, matrix=trans_m @ rot_m @ scale_m, verts=bm.verts)
    obj = create_mesh_object(name, bm, mat)
    return apply_subsurf(obj, subsurf)


def make_tube_capsule(
    name: str,
    points: list[tuple[float, float, float]],
    radii: list[float] | list[tuple[float, float]],
    rings: int = 14,
    cap_rings: int = 3,
    mat: bpy.types.Material | None = None,
    subsurf: int = 0,
    flat_end_bottom_z: float | None = None,
) -> bpy.types.Object:
    """Smooth parallel-transport (Bishop-frame) tube with rounded hemisphere caps."""
    pts = [Vector(p) for p in points]
    assert len(pts) >= 2 and len(pts) == len(radii)

    tangents: list[Vector] = []
    for i in range(len(pts)):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == len(pts) - 1:
            t = pts[-1] - pts[-2]
        else:
            t = (pts[i + 1] - pts[i]).normalized() + (pts[i] - pts[i - 1]).normalized()
        if t.length < 1e-6:
            t = Vector((0.0, 0.0, 1.0))
        tangents.append(t.normalized())

    t0 = tangents[0]
    ref = Vector((0.0, 0.0, 1.0)) if abs(t0.z) < 0.9 else Vector((1.0, 0.0, 0.0))
    n_vec = (ref - ref.dot(t0) * t0).normalized()
    b_vec = t0.cross(n_vec).normalized()

    frames: list[tuple[Vector, Vector, Vector]] = [(t0, n_vec, b_vec)]
    for i in range(1, len(pts)):
        ti = tangents[i]
        t_prev, n_prev, _ = frames[-1]
        rot_axis = t_prev.cross(ti)
        sin_a = rot_axis.length
        cos_a = max(-1.0, min(1.0, t_prev.dot(ti)))
        if sin_a > 1e-6:
            angle = math.atan2(sin_a, cos_a)
            rot_m = Matrix.Rotation(angle, 3, rot_axis.normalized())
            ni = (rot_m @ n_prev).normalized()
        else:
            ni = n_prev.copy()
        ni = (ni - ni.dot(ti) * ti).normalized()
        bi = ti.cross(ni).normalized()
        frames.append((ti, ni, bi))

    def unpack_r(entry: float | tuple[float, float]) -> tuple[float, float]:
        if isinstance(entry, (int, float)):
            return (float(entry), float(entry))
        return (float(entry[0]), float(entry[1]))

    bm = bmesh.new()
    ring_verts: list[list[bmesh.types.BMVert]] = []

    t0, n0, b0 = frames[0]
    ru0, rv0 = unpack_r(radii[0])
    r_avg0 = 0.5 * (ru0 + rv0)
    start_pole = bm.verts.new(pts[0] - t0 * r_avg0)
    for k in range(1, cap_rings):
        ang = (k / cap_rings) * (math.pi * 0.5)
        sr, cz = math.sin(ang), math.cos(ang)
        ring_verts.append([
            bm.verts.new(pts[0] - t0 * (r_avg0 * cz) + n0 * (ru0 * sr * math.cos(2.0 * math.pi * j / rings)) + b0 * (rv0 * sr * math.sin(2.0 * math.pi * j / rings)))
            for j in range(rings)
        ])

    for i, p in enumerate(pts):
        _, ni, bi = frames[i]
        rui, rvi = unpack_r(radii[i])
        ring_verts.append([
            bm.verts.new(p + ni * (rui * math.cos(2.0 * math.pi * j / rings)) + bi * (rvi * math.sin(2.0 * math.pi * j / rings)))
            for j in range(rings)
        ])

    te, ne, be = frames[-1]
    rue, rve = unpack_r(radii[-1])
    r_avge = 0.5 * (rue + rve)
    for k in range(1, cap_rings):
        ang = (k / cap_rings) * (math.pi * 0.5)
        sr, cz = math.cos(ang), math.sin(ang)
        ring_verts.append([
            bm.verts.new(pts[-1] + te * (r_avge * cz) + ne * (rue * sr * math.cos(2.0 * math.pi * j / rings)) + be * (rve * sr * math.sin(2.0 * math.pi * j / rings)))
            for j in range(rings)
        ])
    end_pole = bm.verts.new(pts[-1] + te * r_avge)

    first_ring = ring_verts[0]
    for j in range(rings):
        bm.faces.new((start_pole, first_ring[(j + 1) % rings], first_ring[j]))
    for r_idx in range(len(ring_verts) - 1):
        r0, r1 = ring_verts[r_idx], ring_verts[r_idx + 1]
        for j in range(rings):
            jn = (j + 1) % rings
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    last_ring = ring_verts[-1]
    for j in range(rings):
        bm.faces.new((last_ring[j], last_ring[(j + 1) % rings], end_pole))

    if flat_end_bottom_z is not None:
        for v in bm.verts:
            if v.co.z < flat_end_bottom_z:
                v.co.z = flat_end_bottom_z

    obj = create_mesh_object(name, bm, mat)
    return apply_subsurf(obj, subsurf)


def paint_mesh_color(
    obj: bpy.types.Object,
    color_fn: Callable[[Vector, Vector], tuple[float, float, float, float]],
) -> bpy.types.Object:
    """Bake a single `COLOR_0` (`Color`) vertex-color attribute onto `obj` in-place."""
    mesh = obj.data
    sanitize_single_color_attribute(mesh, False)
    col_attr = mesh.color_attributes.new(name="Color", type="BYTE_COLOR", domain="CORNER")
    verts = mesh.vertices
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = verts[mesh.loops[li].vertex_index]
            r, g, b, a = color_fn(v.co, v.normal)
            col_attr.data[li].color = (
                max(0.0, min(1.0, r)),
                max(0.0, min(1.0, g)),
                max(0.0, min(1.0, b)),
                max(0.0, min(1.0, a)),
            )
    sanitize_single_color_attribute(mesh, True)
    return obj


def make_eye_parts(
    prefix: str,
    center: Vector,
    forward: Vector,
    up_hint: Vector,
    width_r: float,
    height_r: float,
    depth_r: float,
    pupil_scale: float,
    pupil_shift_right: float,
    pupil_shift_up: float,
    catch_shift_right: float,
    catch_shift_up: float,
    mat_white: bpy.types.Material,
    mat_pupil: bpy.types.Material,
    mat_catch: bpy.types.Material,
    dual_catchlight: bool = True,
    mat_iris: bpy.types.Material | None = None,
    iris_scale: float = 0.80,
    sclera_segs: tuple[int, int] = (20, 12),
    pupil_segs: tuple[int, int] = (16, 10),
    catch_segs: tuple[int, int] = (8, 6),
) -> list[bpy.types.Object]:
    """Glossy 3D white sclera oval + optional iris halo + bold jet-black pupil + vivid dual specular catchlights."""
    fwd = forward.normalized()
    right = fwd.cross(up_hint).normalized()
    up = right.cross(fwd).normalized()

    rot_mat = Matrix((
        (fwd.x, right.x, up.x, 0.0),
        (fwd.y, right.y, up.y, 0.0),
        (fwd.z, right.z, up.z, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    ))

    def oriented_ellipsoid(name: str, local_offset: Vector, radii: tuple[float, float, float], mat: bpy.types.Material, segs=(18, 12)):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs[0], v_segments=segs[1], radius=1.0)
        scale_m = Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
        world_pos = center + fwd * local_offset.x + right * local_offset.y + up * local_offset.z
        xf = Matrix.Translation(world_pos) @ rot_mat @ scale_m
        bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
        return create_mesh_object(name, bm, mat)

    parts = [
        oriented_ellipsoid(f"{prefix}_Sclera", Vector((0.0, 0.0, 0.0)), (depth_r, width_r, height_r), mat_white, sclera_segs),
    ]
    if mat_iris is not None:
        i_w = width_r * iris_scale
        i_h = height_r * iris_scale
        i_d = depth_r * 0.56
        iris_offset = Vector((depth_r * 0.50, pupil_shift_right, pupil_shift_up))
        parts.append(oriented_ellipsoid(f"{prefix}_Iris", iris_offset, (i_d, i_w, i_h), mat_iris, pupil_segs))

    p_w = width_r * pupil_scale
    p_h = height_r * pupil_scale
    p_d = depth_r * 0.60
    pupil_offset = Vector((depth_r * 0.58, pupil_shift_right, pupil_shift_up))
    parts.append(oriented_ellipsoid(f"{prefix}_Pupil", pupil_offset, (p_d, p_w, p_h), mat_pupil, pupil_segs))

    c_r = min(width_r, height_r) * 0.30
    catch_offset = pupil_offset + Vector((p_d * 0.80, catch_shift_right, catch_shift_up))
    parts.append(oriented_ellipsoid(f"{prefix}_Catch1", catch_offset, (c_r * 0.82, c_r, c_r), mat_catch, catch_segs))
    if dual_catchlight:
        c2_r = c_r * 0.52
        catch2_offset = pupil_offset + Vector((p_d * 0.78, -catch_shift_right * 0.85, -catch_shift_up * 0.82))
        parts.append(oriented_ellipsoid(f"{prefix}_Catch2", catch2_offset, (c2_r * 0.82, c2_r, c2_r), mat_catch, catch_segs))
    return parts


def make_feather_lobe(
    name: str,
    origin: Vector,
    direction: Vector,
    up_hint: Vector,
    length: float,
    width: float,
    thickness: float,
    mat: bpy.types.Material,
    subsurf: int = 0,
    scoop: float = 0.05,
    segs: tuple[int, int] = (14, 10),
) -> bpy.types.Object:
    """Right-sized plump rounded vinyl teardrop feather/fin lobe (silky without subsurf bloat)."""
    fwd = direction.normalized()
    right = fwd.cross(up_hint).normalized()
    if right.length < 1e-5:
        right = fwd.cross(Vector((0.0, 1.0, 0.0))).normalized()
    up = right.cross(fwd).normalized()

    rot_mat = Matrix((
        (fwd.x, right.x, up.x, 0.0),
        (fwd.y, right.y, up.y, 0.0),
        (fwd.z, right.z, up.z, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    ))

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs[0], v_segments=segs[1], radius=1.0)
    for v in bm.verts:
        t = 0.5 * (v.co.x + 1.0)
        profile_w = math.sin(math.pi * (t ** 0.72))
        profile_h = math.sin(math.pi * (t ** 0.82))
        lx = t * length
        ly = v.co.y * (width * 0.5) * (0.42 + 0.58 * profile_w)
        lz = v.co.z * (thickness * 0.5) * (0.42 + 0.58 * profile_h)
        lz += scoop * length * (t * t)
        v.co = Vector((lx, ly, lz))

    xf = Matrix.Translation(origin) @ rot_mat
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    obj = create_mesh_object(name, bm, mat)
    return apply_subsurf(obj, subsurf)


# ---------------------------------------------------------------------------
# Draco GLB Export & Binary JSON Verification
# ---------------------------------------------------------------------------
def export_glb_draco(
    filepath: Path,
    include_vertex_color: bool = False,
    include_morph: bool = False,
) -> dict:
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_normals=True,
        export_texcoords=True,
        export_vertex_color="ACTIVE" if include_vertex_color else "NONE",
        export_all_vertex_colors=False,
        export_apply=False,
        export_animations=True,
        export_nla_strips=True,
        export_nla_strips_merged_animation_name="",
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_def_bones=False,
        export_morph=include_morph,
        export_morph_normal=False,
        export_morph_animation=include_morph,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_generic_quantization=12,
        export_cameras=False,
        export_lights=False,
    )
    return inspect_glb_file(filepath)


def inspect_glb_file(filepath: Path) -> dict:
    """Parse actual exported GLB binary JSON to confirm exact sizes, Draco
    compression, zero COLOR_1, exact clip names, skins, morph targetNames, and bounds."""
    with open(filepath, "rb") as f:
        magic, _ver, _total_len = struct.unpack("<4sII", f.read(12))
        assert magic == b"glTF", f"Invalid GLB magic in {filepath}"
        json_len, json_type = struct.unpack("<I4s", f.read(8))
        assert json_type == b"JSON"
        gltf = json.loads(f.read(json_len).decode("utf-8"))

    min_g = [1e9, 1e9, 1e9]
    max_g = [-1e9, -1e9, -1e9]
    total_verts = 0
    total_tris = 0
    attrs_all: set[str] = set()
    target_names: list[str] = []

    for mesh in gltf.get("meshes", []):
        tn = mesh.get("extras", {}).get("targetNames")
        if tn:
            target_names.extend(tn)
        for prim in mesh.get("primitives", []):
            attrs_all.update(prim.get("attributes", {}).keys())
            pos_acc = gltf["accessors"][prim["attributes"]["POSITION"]]
            total_verts += pos_acc["count"]
            if "min" in pos_acc and "max" in pos_acc:
                for i in range(3):
                    min_g[i] = min(min_g[i], pos_acc["min"][i])
                    max_g[i] = max(max_g[i], pos_acc["max"][i])
            if "indices" in prim:
                idx_acc = gltf["accessors"][prim["indices"]]
                total_tris += idx_acc["count"] // 3

    anims = []
    for anim in gltf.get("animations", []):
        dur = 0.0
        frames = 0
        for samp in anim.get("samplers", []):
            t_acc = gltf["accessors"][samp["input"]]
            frames = max(frames, t_acc["count"])
            if "max" in t_acc and len(t_acc["max"]) > 0:
                dur = max(dur, float(t_acc["max"][0]))
        anims.append((anim.get("name", "?"), frames, round(dur, 2)))

    return {
        "file": filepath.name,
        "bytes": filepath.stat().st_size,
        "verts": total_verts,
        "tris": total_tris,
        "skins": len(gltf.get("skins", [])),
        "joints": len(gltf["skins"][0]["joints"]) if gltf.get("skins") else 0,
        "draco": "KHR_draco_mesh_compression" in gltf.get("extensionsUsed", []),
        "attrs": sorted(attrs_all),
        "morphs": target_names,
        "min_gltf": tuple(round(v, 4) for v in min_g),
        "max_gltf": tuple(round(v, 4) for v in max_g),
        "size_gltf": tuple(round(max_g[i] - min_g[i], 4) for i in range(3)),
        "animations": anims,
    }


def compute_mesh_min_z(mesh_obj: bpy.types.Object) -> float:
    return min(v.co.z for v in mesh_obj.data.vertices)


# ---------------------------------------------------------------------------
# 1. HERO MANGO (`mango.glb`) — Smooth 2-Bone Stem, 5 Shape Keys, 12 Clips
# ---------------------------------------------------------------------------
def build_mango() -> dict:
    clear_scene()

    mat_red = make_material("MangoRed", "#EA3544", roughness=0.24, coat=0.65, coat_roughness=0.13)
    mat_shoe_gloss = make_material("MangoShoeGloss", "#F73D4C", roughness=0.11, coat=0.92, coat_roughness=0.03, specular=0.82)
    mat_belly = make_material("MangoBelly", "#FF917D", roughness=0.26, coat=0.52, coat_roughness=0.07)
    mat_blush = make_material("MangoBlush", "#FF9AA8", roughness=0.28, coat=0.46, coat_roughness=0.10)
    mat_mouth = make_material("MangoMouth", "#6E1322", roughness=0.35, coat=0.30, coat_roughness=0.12)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_iris = make_material("MangoIris", "#4A0B1E", roughness=0.08, coat=0.86, coat_roughness=0.03)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.06, coat=0.88, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.02, coat=0.98, coat_roughness=0.01, emission_strength=0.92)
    mat_stem = make_material("MangoStem", "#7C4328", roughness=0.38, coat=0.20, coat_roughness=0.18)
    mat_leaf = make_material("MangoLeaf", "#63D24A", roughness=0.24, coat=0.58, coat_roughness=0.06)
    mat_dew = make_material("MangoLeafDew", "#EAFFFF", roughness=0.03, coat=0.98, coat_roughness=0.01, specular=0.95, emission_strength=0.58)

    body_center = Vector((0.0, 0.0, 0.368))
    rx_b, ry_b, rz_b = 0.280, 0.298, 0.268

    def apple_surface_point(nx: float, ny: float, nz: float) -> Vector:
        r_xy = math.hypot(nx, ny)
        fullness = 1.0 + 0.068 * math.sin(math.pi * max(-1.0, min(1.0, nz + 0.16)))
        bottom_taper = 1.0 - 0.058 * (max(0.0, -nz) ** 1.8)
        xy_scale = fullness * bottom_taper
        x = nx * rx_b * xy_scale
        y = ny * ry_b * xy_scale
        z = nz * rz_b
        if nz > 0.0:
            crown_weight = nz ** 1.6
            dimple = -0.078 * math.exp(-((r_xy / 0.38) ** 2)) * crown_weight
            shoulder_lobe = 0.025 * math.exp(-(((r_xy - 0.56) / 0.28) ** 2)) * crown_weight
            z += dimple + shoulder_lobe
        if nz < -0.65:
            t = (-nz - 0.65) / 0.35
            z += 0.014 * (t * t)
        return body_center + Vector((x, y, z))

    # --- Body shell (right-sized 36x24 smooth mesh, no redundant subsurf bloat) ---
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=38, v_segments=26, radius=1.0)
    for v in bm.verts:
        n = v.co.normalized()
        v.co = apple_surface_point(n.x, n.y, n.z)
    body_shell = create_mesh_object("MangoShell", bm, mat_red)
    # Baked COLOR_0 plush berry-coral sunlit crown -> deep-crimson underbelly & stem-dimple crevice AO!
    def _mango_shell_color(co: Vector, n: Vector) -> tuple[float, float, float, float]:
        rel = co - body_center
        nz = max(-1.0, min(1.0, rel.z / rz_b))
        r_xy = math.hypot(rel.x / rx_b, rel.y / ry_b)
        # Soft sunlit coral crown boost & plush deep-crimson underbelly shade
        crown_t = smoothstep(-0.35, 0.75, nz)
        r = 0.78 + 0.22 * crown_t
        g = 0.70 + 0.30 * crown_t
        b = 0.76 + 0.22 * crown_t
        # Top stem pocket crevice AO
        if nz > 0.35:
            dimple_ao = 1.0 - 0.30 * math.exp(-((r_xy / 0.34) ** 2)) * smoothstep(0.35, 0.90, nz)
            r *= dimple_ao
            g *= dimple_ao * 0.96
            b *= dimple_ao
        # Subtle armpit / hip socket pocket warmth
        for hy in (-0.114, 0.114):
            d_hip = (co - Vector((0.0, hy, 0.148))).length
            if d_hip < 0.13:
                ao_h = 0.84 + 0.16 * (d_hip / 0.13)
                r *= ao_h
                g *= ao_h
                b *= ao_h
        return (r, g, b, 1.0)
    paint_mesh_color(body_shell, _mango_shell_color)

    # --- Big smooth flush peach-coral belly oval (#FF8C78) ---
    bm_belly = bmesh.new()
    n_ang, n_rad = 32, 7
    center_elev, half_elev, half_az = -0.53, 0.575, 0.85

    def belly_pt(u: float, phi: float) -> Vector:
        c_phi, s_phi = math.cos(phi), math.sin(phi)
        bottom_widen = 1.0 + 0.16 * max(0.0, -s_phi)
        az = u * half_az * c_phi * bottom_widen
        el = center_elev + u * half_elev * s_phi
        nx = math.cos(el) * math.cos(az)
        ny = math.cos(el) * math.sin(az)
        nz = math.sin(el)
        surf = apple_surface_point(nx, ny, nz)
        nrm = Vector((nx / rx_b, ny / ry_b, nz / rz_b)).normalized()
        if u < 0.86:
            offset = 0.0040 * (1.0 - 0.25 * (u / 0.86) ** 2)
        else:
            t = (u - 0.86) / 0.14
            offset = 0.0030 * (1.0 - t) - 0.0065 * (t * t)
        return surf + nrm * offset

    belly_center_v = bm_belly.verts.new(belly_pt(0.0, 0.0))
    b_rings = [[bm_belly.verts.new(belly_pt(ir / n_rad, 2.0 * math.pi * ia / n_ang)) for ia in range(n_ang)] for ir in range(1, n_rad + 1)]
    for ia in range(n_ang):
        bm_belly.faces.new((belly_center_v, b_rings[0][ia], b_rings[0][(ia + 1) % n_ang]))
    for ir in range(len(b_rings) - 1):
        r0, r1 = b_rings[ir], b_rings[ir + 1]
        for ia in range(n_ang):
            ian = (ia + 1) % n_ang
            bm_belly.faces.new((r0[ia], r1[ia], r1[ian], r0[ian]))
    belly_obj = create_mesh_object("MangoBellyPatch", bm_belly, mat_belly)
    paint_mesh_color(
        belly_obj,
        lambda co, _n: (
            0.90 + 0.10 * smoothstep(0.14, 0.38, co.z),
            0.86 + 0.14 * smoothstep(0.14, 0.38, co.z),
            0.88 + 0.10 * smoothstep(0.14, 0.38, co.z),
            1.0,
        ),
    )

    # --- Larger Warmer Peach-Rose Cheek Blush ovals under outer eyes (crisp at gameplay distance!) ---
    blush_parts: list[bpy.types.Object] = []
    for side_label, sign_y in (("L", 1.0), ("R", -1.0)):
        az = sign_y * math.radians(30.0)
        el = math.radians(1.5)
        nx = math.cos(el) * math.cos(az)
        ny = math.cos(el) * math.sin(az)
        nz = math.sin(el)
        b_pos = apple_surface_point(nx, ny, nz)
        fwd = Vector((math.cos(az * 0.90), math.sin(az * 0.90), 0.04)).normalized()
        right = fwd.cross(Vector((0.0, 0.0, 1.0))).normalized()
        up = right.cross(fwd).normalized()
        rot_m = Matrix((
            (fwd.x, right.x, up.x, 0.0),
            (fwd.y, right.y, up.y, 0.0),
            (fwd.z, right.z, up.z, 0.0),
            (0.0, 0.0, 0.0, 1.0),
        ))
        bm_bl = bmesh.new()
        bmesh.ops.create_uvsphere(bm_bl, u_segments=14, v_segments=8, radius=1.0)
        xf = Matrix.Translation(b_pos - fwd * 0.003) @ rot_m @ Matrix.Diagonal((0.011, 0.048, 0.028, 1.0))
        bmesh.ops.transform(bm_bl, matrix=xf, verts=bm_bl.verts)
        blush_parts.append(create_mesh_object(f"MangoBlush{side_label}", bm_bl, mat_blush))

    # --- Morphable Eyebrow Capsules (100% hidden deep inside forehead at Basis -> ZERO peek-through!) ---
    brow_parts: list[bpy.types.Object] = []
    brow_meta: dict[str, tuple[Vector, Vector, Vector, Vector, Vector]] = {}
    for side_label, sign_y in (("L", 1.0), ("R", -1.0)):
        az = sign_y * math.radians(16.5)
        el = math.radians(37.0)
        nx = math.cos(el) * math.cos(az)
        ny = math.cos(el) * math.sin(az)
        nz = math.sin(el)
        surf_p = apple_surface_point(nx, ny, nz)
        fwd = Vector((math.cos(az * 0.85), math.sin(az * 0.85), 0.36)).normalized()
        right = fwd.cross(Vector((0.0, 0.0, 1.0))).normalized()
        up = right.cross(fwd).normalized()
        basis_c = surf_p - fwd * 0.056
        brow_meta[f"MangoBrow{side_label}"] = (surf_p, basis_c, fwd, right, up)
        bm_br = bmesh.new()
        bmesh.ops.create_uvsphere(bm_br, u_segments=12, v_segments=8, radius=1.0)
        rot_m = Matrix((
            (fwd.x, right.x, up.x, 0.0),
            (fwd.y, right.y, up.y, 0.0),
            (fwd.z, right.z, up.z, 0.0),
            (0.0, 0.0, 0.0, 1.0),
        ))
        xf = Matrix.Translation(basis_c) @ rot_m @ Matrix.Diagonal((0.004, 0.018, 0.005, 1.0))
        bmesh.ops.transform(bm_br, matrix=xf, verts=bm_br.verts)
        brow_parts.append(create_mesh_object(f"MangoBrow{side_label}", bm_br, mat_mouth))

    # --- Morphable Mouth Patch (100% hidden deep inside body at Basis so Jump/Idle/Walk
    # keep pure concept face; emerges cleanly onto front surface for MouthSmile & MouthOoh!) ---
    mouth_base_pos = apple_surface_point(math.cos(math.radians(3.0)), 0.0, math.sin(math.radians(3.0)))
    bm_mouth = bmesh.new()
    bmesh.ops.create_uvsphere(bm_mouth, u_segments=18, v_segments=10, radius=1.0)
    # Tucked deep (-0.055 X) and tiny (0.4x) at Basis -> ZERO peek-through at any angle!
    m_basis_center = mouth_base_pos + Vector((-0.055, 0.0, 0.0))
    bmesh.ops.transform(
        bm_mouth,
        matrix=Matrix.Translation(m_basis_center) @ Matrix.Diagonal((0.005, 0.015, 0.008, 1.0)),
        verts=bm_mouth.verts,
    )
    mouth_obj = create_mesh_object("MangoMouth", bm_mouth, mat_mouth)

    body_parts = [body_shell, belly_obj, *blush_parts, *brow_parts, mouth_obj]

    # --- TWO expressive vertical-oval 3D eyes (`EyeL`, `EyeR`) + Deep-Garnet Iris Halo ---
    eye_pivots: dict[str, Vector] = {}
    eye_parts_map: dict[str, list[bpy.types.Object]] = {}
    for side_label, sign_y in (("L", 1.0), ("R", -1.0)):
        az = sign_y * math.radians(15.0)
        el = math.radians(19.0)
        nx = math.cos(el) * math.cos(az)
        ny = math.cos(el) * math.sin(az)
        nz = math.sin(el)
        eye_pos = apple_surface_point(nx, ny, nz)
        fwd = Vector((math.cos(az * 0.80), math.sin(az * 0.80), 0.14)).normalized()
        eye_pos = eye_pos - fwd * 0.004
        eye_name = f"Eye{side_label}"
        eye_pivots[eye_name] = eye_pos.copy()
        eye_parts_map[eye_name] = make_eye_parts(
            f"MangoEye{side_label}",
            center=eye_pos,
            forward=fwd,
            up_hint=Vector((0.0, 0.0, 1.0)),
            width_r=0.058,
            height_r=0.090,
            depth_r=0.022,
            pupil_scale=0.63,
            pupil_shift_right=-sign_y * 0.003,
            pupil_shift_up=-0.005,
            catch_shift_right=0.012,
            catch_shift_up=0.022,
            mat_white=mat_white,
            mat_pupil=mat_pupil,
            mat_catch=mat_catch,
            dual_catchlight=True,
            mat_iris=mat_iris,
            iris_scale=0.77,
        )

    # --- Smooth 2-Bone Flexible Woody Stem + Emerald-Chartreuse Sprout Leaf (`StemBase` -> `StemTip`) ---
    stem_base_pivot = Vector((0.0, 0.0, 0.558))
    stem_tip_pivot = Vector((-0.016, 0.0, 0.652))
    stem_twig = make_tube_capsule(
        "MangoTwig",
        points=[
            (0.000, 0.0, 0.552),
            (-0.003, 0.0, 0.588),
            (-0.009, 0.0, 0.624),
            (-0.019, 0.0, 0.662),
            (-0.034, 0.0, 0.702),
            (-0.054, 0.0, 0.742),
        ],
        radii=[0.026, 0.022, 0.020, 0.019, 0.021, 0.024],
        rings=14,
        cap_rings=3,
        mat=mat_stem,
        subsurf=0,
    )
    paint_mesh_color(
        stem_twig,
        lambda co, _n: (
            0.70 + 0.30 * smoothstep(0.55, 0.74, co.z),
            0.66 + 0.34 * smoothstep(0.55, 0.74, co.z),
            0.62 + 0.36 * smoothstep(0.55, 0.74, co.z),
            1.0,
        ),
    )

    # Fuller, perkier curved emerald-chartreuse sprout leaf (+18% scale!) + sparkling dewdrop bead on tip!
    leaf_origin = Vector((-0.022, 0.008, 0.678))
    leaf_dir = Vector((-0.48, 0.72, 0.50)).normalized()
    sprout_leaf = make_feather_lobe(
        "MangoSproutLeaf",
        origin=leaf_origin,
        direction=leaf_dir,
        up_hint=Vector((0.20, 0.10, 0.97)).normalized(),
        length=0.262,
        width=0.156,
        thickness=0.036,
        mat=mat_leaf,
        subsurf=0,
        scoop=-0.10,
        segs=(14, 10),
    )
    # Gentle central midrib crease + emerald-base to sunlit-chartreuse-tip COLOR_0 gradient!
    for v in sprout_leaf.data.vertices:
        d = v.co - leaf_origin
        along = max(0.0, d.dot(leaf_dir))
        lat = (d - leaf_dir * along).length
        v.co.z -= 0.016 * math.exp(-((lat / 0.025) ** 2)) * smoothstep(0.02, 0.20, along)
    sprout_leaf.data.update()
    paint_mesh_color(
        sprout_leaf,
        lambda co, _n: (
            0.70 + 0.30 * smoothstep(0.01, 0.22, (co - leaf_origin).dot(leaf_dir)),
            0.82 + 0.18 * smoothstep(0.01, 0.22, (co - leaf_origin).dot(leaf_dir)),
            0.56 + 0.26 * smoothstep(0.01, 0.22, (co - leaf_origin).dot(leaf_dir)),
            1.0,
        ),
    )
    # Tiny sparkling glossy dewdrop bead perched right near the curled leaf tip!
    dew_pos = leaf_origin + leaf_dir * 0.228 + Vector((0.0, 0.0, 0.012))
    leaf_dew = make_uv_sphere(
        "MangoLeafDew",
        radius=(0.022, 0.018, 0.021),
        center=tuple(dew_pos),
        u_segs=10,
        v_segs=8,
        mat=mat_dew,
    )

    def stem_weight_fn(co: Vector) -> list[tuple[str, float]]:
        w_tip = smoothstep(0.585, 0.705, co.z)
        return [("StemBase", 1.0 - w_tip), ("StemTip", w_tip)]

    # --- Chunky Seamless-Lacquer Arms + Thicker 4-Fingered Toy Hands ---
    arm_pivots: dict[str, Vector] = {}
    arm_rest_dirs: dict[str, Vector] = {}
    arm_parts_map: dict[str, list[bpy.types.Object]] = {}
    for arm_name, sign_y in (("ArmL", 1.0), ("ArmR", -1.0)):
        shoulder = Vector((0.006, sign_y * 0.254, 0.366))
        arm_pivots[arm_name] = shoulder
        hand_center = shoulder + Vector((0.018, sign_y * 0.104, -0.156))
        arm_rest_dirs[arm_name] = (hand_center - shoulder).normalized()
        parts: list[bpy.types.Object] = [
            make_tube_capsule(
                f"{arm_name}_Tube",
                points=[
                    tuple(shoulder + Vector((0.0, -sign_y * 0.012, 0.004))),
                    tuple(shoulder + Vector((0.005, sign_y * 0.056, -0.048))),
                    tuple(shoulder + Vector((0.012, sign_y * 0.088, -0.106))),
                    tuple(hand_center),
                ],
                radii=[0.056, 0.048, 0.047, 0.052],
                rings=16,
                cap_rings=3,
                mat=mat_red,
                subsurf=0,
            )
        ]
        finger_specs = [
            (Vector((0.006, -sign_y * 0.020, 0.006)), Vector((0.016, -sign_y * 0.064, -0.016)), 0.021),
            (Vector((0.008, -sign_y * 0.003, -0.018)), Vector((0.016, -sign_y * 0.020, -0.070)), 0.0195),
            (Vector((0.004, sign_y * 0.016, -0.020)), Vector((0.010, sign_y * 0.042, -0.072)), 0.0195),
            (Vector((-0.002, sign_y * 0.026, -0.010)), Vector((0.002, sign_y * 0.070, -0.044)), 0.0185),
        ]
        for idx, (f0, f1, fr) in enumerate(finger_specs):
            parts.append(
                make_tube_capsule(
                    f"{arm_name}_F{idx}",
                    points=[tuple(hand_center + f0), tuple(hand_center + f1)],
                    radii=[fr * 1.05, fr * 0.88],
                    rings=10,
                    cap_rings=2,
                    mat=mat_red,
                    subsurf=0,
                )
            )
        arm_parts_map[arm_name] = parts

    # --- Plump Glossy Jelly-Bean Legs/Shoes resting cleanly at Z=0 ---
    leg_pivots: dict[str, Vector] = {}
    leg_parts_map: dict[str, list[bpy.types.Object]] = {}
    for leg_name, sign_y in (("LegL", 1.0), ("LegR", -1.0)):
        hip = Vector((0.0, sign_y * 0.114, 0.148))
        leg_pivots[leg_name] = hip
        leg_col = make_tube_capsule(
            f"{leg_name}_Col",
            points=[
                tuple(hip + Vector((0.0, 0.0, 0.028))),
                tuple(hip + Vector((0.0, 0.0, -0.042))),
                tuple(hip + Vector((0.008, 0.0, -0.094))),
            ],
            radii=[0.068, 0.061, 0.056],
            rings=16,
            cap_rings=3,
            mat=mat_red,
            subsurf=0,
        )
        foot_z = 0.044
        pill_foot = make_tube_capsule(
            f"{leg_name}_Foot",
            points=[
                (-0.028, sign_y * 0.114, foot_z),
                (0.022, sign_y * 0.114, foot_z),
                (0.070, sign_y * 0.114, foot_z - 0.002),
            ],
            radii=[(0.046, 0.056), (0.048, 0.060), (0.044, 0.054)],
            rings=16,
            cap_rings=4,
            mat=mat_red,
            subsurf=0,
            flat_end_bottom_z=0.0,
        )
        paint_mesh_color(
            pill_foot,
            lambda co, _n: (
                0.78 + 0.22 * smoothstep(0.005, 0.085, co.z),
                0.72 + 0.28 * smoothstep(0.005, 0.085, co.z),
                0.76 + 0.24 * smoothstep(0.005, 0.085, co.z),
                1.0,
            ),
        )
        # Subtle candy-red glossy specular highlight dome flush on upper toe-cap!
        toe_gloss = make_uv_sphere(
            f"{leg_name}_ToeGloss",
            radius=(0.042, 0.040, 0.024),
            center=(0.066, sign_y * 0.114, foot_z + 0.020),
            rot_euler=(0.0, math.radians(18.0), 0.0),
            u_segs=12,
            v_segs=8,
            mat=mat_shoe_gloss,
        )
        leg_parts_map[leg_name] = [leg_col, pill_foot, toe_gloss]

    # --- Armature: Root, Body, StemBase -> StemTip, EyeL, EyeR, ArmL, ArmR, LegL, LegR ---
    arm_obj = build_armature(
        "MangoArmature",
        [
            ("Root", None, (0.0, 0.0, 0.0), 0.12),
            ("Body", "Root", tuple(body_center), 0.16),
            ("StemBase", "Body", tuple(stem_base_pivot), 0.09),
            ("StemTip", "StemBase", tuple(stem_tip_pivot), 0.09),
            ("EyeL", "Body", tuple(eye_pivots["EyeL"]), 0.06),
            ("EyeR", "Body", tuple(eye_pivots["EyeR"]), 0.06),
            ("ArmL", "Body", tuple(arm_pivots["ArmL"]), 0.12),
            ("ArmR", "Body", tuple(arm_pivots["ArmR"]), 0.12),
            ("LegL", "Body", tuple(leg_pivots["LegL"]), 0.10),
            ("LegR", "Body", tuple(leg_pivots["LegR"]), 0.10),
        ],
    )

    tag_map: dict[str, list[int]] = {}
    mesh_obj = merge_and_rig_parts(
        "MangoMesh",
        arm_obj,
        [
            ("Body", body_parts),
            (stem_weight_fn, [stem_twig, sprout_leaf, leaf_dew]),
            ("EyeL", eye_parts_map["EyeL"]),
            ("EyeR", eye_parts_map["EyeR"]),
            ("ArmL", arm_parts_map["ArmL"]),
            ("ArmR", arm_parts_map["ArmR"]),
            ("LegL", leg_parts_map["LegL"]),
            ("LegR", leg_parts_map["LegR"]),
        ],
        preserve_vertex_color=True,
        tag_map_out=tag_map,
    )

    # --- Author 7 Facial Morph Targets (glTF Shape Keys!) ---
    # Exact names: EyeHappyArc, EyeSurprised, MouthSmile, MouthOoh, BodyCheekSquash, BrowDetermined, BrowRaised
    mesh_obj.shape_key_add(name="Basis", from_mix=False)
    base_coords = [v.co.copy() for v in mesh_obj.data.vertices]

    eye_l_v = set()
    eye_r_v = set()
    for k, idxs in tag_map.items():
        if k.startswith("MangoEyeL"):
            eye_l_v.update(idxs)
        elif k.startswith("MangoEyeR"):
            eye_r_v.update(idxs)
    mouth_v = set(tag_map.get("MangoMouth", []))
    brow_l_v = set(tag_map.get("MangoBrowL", []))
    brow_r_v = set(tag_map.get("MangoBrowR", []))
    body_cheek_v = set(tag_map.get("MangoShell", [])) | set(tag_map.get("MangoBellyPatch", [])) | set(tag_map.get("MangoBlushL", [])) | set(tag_map.get("MangoBlushR", []))

    # 1. EyeHappyArc: joyful upward-curved `^ ^` smiling eyes!
    sk_happy = mesh_obj.shape_key_add(name="EyeHappyArc", from_mix=False)
    for eye_set, ec in ((eye_l_v, eye_pivots["EyeL"]), (eye_r_v, eye_pivots["EyeR"])):
        for vi in eye_set:
            p = base_coords[vi]
            dy = p.y - ec.y
            dz = p.z - ec.z
            # Compress vertical height into a curved crescent arch `^`!
            norm_y = max(-1.0, min(1.0, dy / 0.058))
            arch_lift = 0.032 * (1.0 - norm_y * norm_y)
            new_z = ec.z + dz * 0.42 + arch_lift
            new_y = ec.y + dy * 1.12
            sk_happy.data[vi].co = Vector((p.x + 0.003, new_y, new_z))

    # 2. EyeSurprised: wide startled popped eyes!
    sk_surp = mesh_obj.shape_key_add(name="EyeSurprised", from_mix=False)
    for eye_set, ec in ((eye_l_v, eye_pivots["EyeL"]), (eye_r_v, eye_pivots["EyeR"])):
        for vi in eye_set:
            p = base_coords[vi]
            d = p - ec
            sk_surp.data[vi].co = ec + Vector((d.x * 1.18 + 0.005, d.y * 1.16, d.z * 1.18))

    # 3. MouthSmile: pops tucked mouth cleanly onto front surface as a happy curved grin!
    sk_smile = mesh_obj.shape_key_add(name="MouthSmile", from_mix=False)
    for vi in mouth_v:
        p = base_coords[vi]
        d = p - m_basis_center
        ny = max(-1.0, min(1.0, d.y / 0.015))
        smile_curve = 0.022 * (ny * ny)  # corners curl UP joyfully!
        nx_p = mouth_base_pos.x + 0.004 - 0.010 * (ny * ny) + d.x * 1.4
        ny_p = d.y * 3.1
        nz_p = mouth_base_pos.z - 0.012 + d.z * 1.4 + smile_curve
        sk_smile.data[vi].co = Vector((nx_p, ny_p, nz_p))

    # 4. MouthOoh: pops tucked mouth cleanly onto front surface as a surprised round "O"!
    sk_ooh = mesh_obj.shape_key_add(name="MouthOoh", from_mix=False)
    for vi in mouth_v:
        p = base_coords[vi]
        d = p - m_basis_center
        nx_p = mouth_base_pos.x + 0.005 + d.x * 1.6
        ny_p = d.y * 1.75
        nz_p = mouth_base_pos.z - 0.008 + d.z * 3.0
        sk_ooh.data[vi].co = Vector((nx_p, ny_p, nz_p))

    # 5. BodyCheekSquash: plumps lower cheeks & rosy blush pads wider outward on bounce/land!
    sk_squash = mesh_obj.shape_key_add(name="BodyCheekSquash", from_mix=False)
    for vi in body_cheek_v:
        p = base_coords[vi]
        rel = p - body_center
        # Strongest cheek puff in lower-mid cheeks
        lower_w = smoothstep(0.18, -0.18, rel.z)
        sk_squash.data[vi].co = body_center + Vector((
            rel.x * (1.0 + 0.075 * lower_w),
            rel.y * (1.0 + 0.115 * lower_w),
            rel.z * (1.0 - 0.065 * lower_w),
        ))

    # 6. BrowDetermined: pops brows cleanly onto brow ridge angled inward (`V`) for Run/Skid/GroundPound!
    sk_brow_det = mesh_obj.shape_key_add(name="BrowDetermined", from_mix=False)
    for bname, bverts, sign_y in (("MangoBrowL", brow_l_v, 1.0), ("MangoBrowR", brow_r_v, -1.0)):
        surf_p, basis_c, fwd, right, up = brow_meta[bname]
        for vi in bverts:
            d = base_coords[vi] - basis_c
            lf = d.dot(fwd)
            lr = d.dot(right)
            lu = d.dot(up)
            # Inward-furrowed V tilt (right points toward Mango's right = -Y; inner corner dips down!)
            u_norm = max(-1.0, min(1.0, lr / 0.018))
            inner_dip = -0.014 * (sign_y * u_norm)  # inner side lower, outer side higher!
            curve_out = -0.005 * (u_norm * u_norm)
            sk_brow_det.data[vi].co = (
                surf_p
                + fwd * (0.008 + curve_out + lf * 2.2)
                + right * (lr * 2.35)
                + up * (-0.010 + inner_dip + lu * 2.1)
            )

    # 7. BrowRaised: pops brows high in expressive curved Wonder arches (`^ ^`) for Jump/Fall/Hurt/Victory!
    sk_brow_up = mesh_obj.shape_key_add(name="BrowRaised", from_mix=False)
    for bname, bverts, sign_y in (("MangoBrowL", brow_l_v, 1.0), ("MangoBrowR", brow_r_v, -1.0)):
        surf_p, basis_c, fwd, right, up = brow_meta[bname]
        for vi in bverts:
            d = base_coords[vi] - basis_c
            lf = d.dot(fwd)
            lr = d.dot(right)
            lu = d.dot(up)
            u_norm = max(-1.0, min(1.0, lr / 0.018))
            arch_up = 0.014 * (1.0 - u_norm * u_norm)
            sk_brow_up.data[vi].co = (
                surf_p
                + fwd * (0.006 - 0.006 * (u_norm * u_norm) + lf * 2.0)
                + right * (lr * 2.25)
                + up * (0.016 + arch_up + lu * 1.9)
            )

    # Shift rest pose + shape keys + bones so feet sit at exact glTF Y = 0.0
    min_z = compute_mesh_min_z(mesh_obj)
    shift_mesh_and_armature_z(arm_obj, mesh_obj, -min_z)

    # --- Bake ALL 12 NLA Animation Clips (Skeletal + Synchronized Morph Targets!) ---
    def set_eyes(pb, open_y: float, widen_xz: float = 1.0, tilt_deg: float = 0.0) -> None:
        pb["EyeL"].scale = Vector((widen_xz, open_y, widen_xz))
        pb["EyeR"].scale = Vector((widen_xz, open_y, widen_xz))
        if abs(tilt_deg) > 1e-4:
            pb["EyeL"].rotation_euler = Euler((math.radians(tilt_deg), 0.0, 0.0), "XYZ")
            pb["EyeR"].rotation_euler = Euler((math.radians(-tilt_deg), 0.0, 0.0), "XYZ")

    def set_stem(pb, base_x: float, base_z: float, tip_x: float, tip_z: float, sy: float = 1.0) -> None:
        pb["StemBase"].rotation_euler = Euler((math.radians(base_x), 0.0, math.radians(base_z)), "XYZ")
        pb["StemTip"].rotation_euler = Euler((math.radians(tip_x), 0.0, math.radians(tip_z)), "XYZ")
        if abs(sy - 1.0) > 1e-4:
            pb["StemBase"].scale = Vector((1.0, sy, 1.0))

    # 1. Idle (60f / 2.00s) — Plush breathing + cute Wonder double-blink + leaf twitch!
    def anim_idle(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s, c = math.sin(th), math.cos(th)
        pb = arm.pose.bones
        lift = 0.013 * (0.5 + 0.5 * s)
        pb["Body"].location = Vector((0.0, lift, 0.0))
        pb["Body"].scale = Vector((1.0 - 0.032 * s, 1.0 + 0.042 * s, 1.0 - 0.032 * s))
        pb["Body"].rotation_euler = Euler((math.radians(2.0 * s), math.radians(2.8 * c), math.radians(2.5 * c)), "XYZ")
        pb["LegL"].location = Vector((0.0, -lift, 0.0))
        pb["LegR"].location = Vector((0.0, -lift, 0.0))
        pb["ArmL"].rotation_euler = Euler((math.radians(10.0 + 7.5 * s), 0.0, math.radians(7.5 * c)), "XYZ")
        pb["ArmR"].rotation_euler = Euler((math.radians(-10.0 - 7.5 * s), 0.0, math.radians(-7.5 * c)), "XYZ")
        # Gentle rhythmic breathing sway + cute little leaf twitch at p ~ 0.35!
        twitch = math.sin(((p - 0.28) / 0.18) * 2.0 * math.pi) if 0.28 <= p <= 0.46 else 0.0
        set_stem(
            pb,
            -3.0 * math.sin(th - 0.5) + 8.0 * twitch,
            6.5 * math.sin(th - 0.5) + 6.0 * abs(twitch),
            -4.5 * math.sin(th - 1.1) + 14.0 * twitch,
            9.5 * math.sin(th - 1.1) + 10.0 * abs(twitch),
        )
        # Expressive double-blink!
        blink_open, widen = 1.0, 1.0
        for b0, b1 in ((0.64, 0.74), (0.77, 0.86)):
            if b0 <= p <= b1:
                bt = math.sin(((p - b0) / (b1 - b0)) * math.pi)
                blink_open = 1.0 - 0.90 * (bt ** 1.35)
                widen = 1.0 + 0.09 * bt
        set_eyes(pb, blink_open, widen)

    # 1b. Walk (24f / 0.80s — NEW!) Upright bouncy Wonder jaunt distinct from full sprint Run!
    def anim_walk(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s = math.sin(th)
        bounce = abs(s)
        sy = 0.96 + 0.095 * (bounce ** 0.85)
        sxz = 1.0 / math.sqrt(sy)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, 0.044 * bounce - 0.005 * (1.0 - bounce), 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(5.0 * s), math.radians(7.0 * s), math.radians(-6.5 - 2.5 * bounce)), "XYZ")
        pb["Body"].scale = Vector((sxz, sy, sxz))
        pb["ArmL"].rotation_euler = Euler((math.radians(18.0 + 9.0 * bounce), math.radians(-10.0 * s), math.radians(-48.0 * s)), "XYZ")
        pb["ArmR"].rotation_euler = Euler((math.radians(-18.0 - 9.0 * bounce), math.radians(-10.0 * s), math.radians(48.0 * s)), "XYZ")
        pb["LegL"].rotation_euler = Euler((math.radians(4.0 * bounce), 0.0, math.radians(48.0 * s)), "XYZ")
        pb["LegR"].rotation_euler = Euler((math.radians(-4.0 * bounce), 0.0, math.radians(-48.0 * s)), "XYZ")
        set_stem(pb, -4.5 * s, 6.0 + 8.0 * math.sin(2.0 * th - 0.6), -7.5 * math.sin(th - 0.55), 8.0 + 13.0 * math.sin(2.0 * th - 1.2))
        set_eyes(pb, 0.97 + 0.05 * bounce, 1.01)

    # 2. Run (20f / 0.67s) — Full energetic Wonder dash lean + trailing sprout leaf + BrowDetermined!
    def anim_run(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s = math.sin(th)
        bounce = abs(s)
        squash_y = 0.92 + 0.165 * (bounce ** 0.82)
        squash_xz = 1.0 / math.sqrt(squash_y)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, 0.066 * bounce - 0.010 * (1.0 - bounce), 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(6.5 * s), math.radians(9.5 * s), math.radians(-20.0 - 5.0 * bounce)), "XYZ")
        pb["Body"].scale = Vector((squash_xz, squash_y, squash_xz))
        pb["ArmL"].rotation_euler = Euler((math.radians(34.0 + 16.0 * bounce), math.radians(-18.0 * s), math.radians(-78.0 * s - 12.0)), "XYZ")
        pb["ArmR"].rotation_euler = Euler((math.radians(-34.0 - 16.0 * bounce), math.radians(-18.0 * s), math.radians(78.0 * s - 12.0)), "XYZ")
        pb["LegL"].rotation_euler = Euler((math.radians(7.0 * bounce), 0.0, math.radians(72.0 * s)), "XYZ")
        pb["LegR"].rotation_euler = Euler((math.radians(-7.0 * bounce), 0.0, math.radians(-72.0 * s)), "XYZ")
        # Energetic 2-bone trailing whip on stem + emerald sprout leaf!
        set_stem(pb, -5.0 * s, 18.0 + 10.0 * math.sin(2.0 * th - 0.65), -8.5 * math.sin(th - 0.6), 22.0 + 16.0 * math.sin(2.0 * th - 1.25))
        set_eyes(pb, 0.94 + 0.07 * bounce, 1.02)

    def morph_run(w: dict[str, float], _p: float, _f: int) -> None:
        w["BrowDetermined"] = 0.85

    # 3. Jump (24f / 0.80s) — Snappy Wonder launch stretch + iconic concept leap + joyful apex smile!
    def anim_jump(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s, c = math.sin(th), math.cos(th)
        pb = arm.pose.bones
        # Snappy early launch stretch (1.12 Y) easing into buoyant airy concept leap!
        launch = math.exp(-5.0 * p)
        sy = 1.06 + 0.055 * launch + 0.025 * max(0.0, c) + 0.020 * s
        sxz = 1.0 / math.sqrt(sy)
        pb["Body"].location = Vector((0.0, 0.038 + 0.020 * s, 0.0))
        pb["Body"].rotation_euler = Euler((0.0, 0.0, math.radians(-6.0 + 4.5 * s)), "XYZ")
        pb["Body"].scale = Vector((sxz, sy, sxz))
        wave = 0.075 * s
        pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((0.16, 0.70 - wave, 0.69 + wave)), twist_deg=-20.0)
        pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((-0.16, -0.70 + wave, 0.69 + wave)), twist_deg=20.0)
        pb["LegL"].rotation_euler = Euler((math.radians(24.0), math.radians(-10.0), math.radians(78.0 + 8.0 * s)), "XYZ")
        pb["LegR"].rotation_euler = Euler((math.radians(-26.0), math.radians(10.0), math.radians(-72.0 - 8.0 * s)), "XYZ")
        set_stem(pb, 0.0, 14.0 + 8.0 * math.sin(th - 0.5), 0.0, 18.0 + 12.0 * math.sin(th - 1.15), sy=1.05)
        set_eyes(pb, 1.12 + 0.03 * s, 1.05)

    def morph_jump(w: dict[str, float], p: float, _f: int) -> None:
        # Subtle joyful apex smile & raised brows at peak hang (0.0 at concept frame 8!)
        apex = math.sin(max(0.0, min(1.0, (p - 0.36) / 0.58)) * math.pi) if 0.36 <= p <= 0.94 else 0.0
        w["MouthSmile"] = 0.40 * apex
        w["BrowRaised"] = 0.50 * apex

    # 4. Fall (24f / 0.80s)
    def anim_fall(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s1, s2 = math.sin(th), math.sin(2.0 * th)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, 0.016 + 0.008 * s1, 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(3.5 * s1), 0.0, math.radians(7.0 + 4.0 * s1)), "XYZ")
        pb["Body"].scale = Vector((0.96, 1.05, 0.96))
        pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((0.12 + 0.08 * s1, 0.56 - 0.12 * s2, 0.82 + 0.08 * s2)), twist_deg=-18.0)
        pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((-0.12 - 0.08 * s1, -0.56 - 0.12 * s2, 0.82 - 0.08 * s2)), twist_deg=18.0)
        pb["LegL"].rotation_euler = Euler((math.radians(10.0), 0.0, math.radians(32.0 * s1 - 12.0)), "XYZ")
        pb["LegR"].rotation_euler = Euler((math.radians(-10.0), 0.0, math.radians(-32.0 * s1 - 12.0)), "XYZ")
        set_stem(pb, 6.0 * s1, -16.0 + 7.0 * s2, 10.0 * math.sin(th - 0.5), -22.0 + 12.0 * math.sin(2.0 * th - 0.6), sy=1.07)
        set_eyes(pb, 1.08, 1.04)

    def morph_fall(w: dict[str, float], _p: float, _f: int) -> None:
        w["EyeSurprised"] = 0.35
        w["BrowRaised"] = 0.55

    # 5. Climb (24f / 0.80s) — Lively Pixar hand-over-hand & foot-over-foot climb cycle!
    def anim_climb(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s, c = math.sin(th), math.cos(th)
        heave = math.sin(2.0 * th - 0.55)
        sy = 1.0 + 0.052 * math.sin(2.0 * th - 0.35)
        sxz = 1.0 / math.sqrt(sy)
        pb = arm.pose.bones

        # Energetic torso heave, weight shift, shoulder hike/twist & upward rung-gaze nod
        pb["Body"].location = Vector((
            0.014 * math.cos(2.0 * th),
            0.018 + 0.036 * heave,
            0.022 * math.sin(th - 0.25),
        ))
        pb["Body"].rotation_euler = Euler((
            math.radians(10.5 * math.sin(th - 0.12)),
            math.radians(-15.5 * math.sin(th - 0.08)),
            math.radians(9.5 + 5.5 * math.sin(2.0 * th - 0.50)),
        ), "XYZ")
        pb["Body"].scale = Vector((sxz, sy, sxz))

        # Alternating hand-over-hand reach high (+Z) -> power pull down past chest (-Z)
        for arm_name, sign_y, phase_off in (("ArmL", 1.0, 0.0), ("ArmR", -1.0, math.pi)):
            a = th + phase_off
            reach = math.sin(a)                # +1 = top rung grasp, -1 = bottom power pull
            swing_out = max(0.0, math.cos(a))  # arcs outward while swinging UP around rungs
            target_dir = Vector((
                0.56 + 0.16 * reach + 0.12 * swing_out,
                sign_y * (0.28 + 0.24 * swing_out - 0.06 * max(0.0, reach)),
                0.14 + 0.86 * reach,
            ))
            pb[arm_name].location = Vector((0.016 * reach, 0.022 * reach, 0.0))
            pb[arm_name].rotation_euler = aim_bone_euler(
                arm_rest_dirs[arm_name],
                target_dir,
                twist_deg=-sign_y * (22.0 + 14.0 * reach),
            )

        # Contralateral foot-over-foot knee lift (high plant on next rung) & firm push-off
        for leg_name, sign_y, phase_off in (("LegL", 1.0, math.pi), ("LegR", -1.0, 0.0)):
            la = th + phase_off
            lift = math.sin(la)                # +1 = high knee lift, -1 = downward rung push
            step_out = max(0.0, math.cos(la))
            up_lift = max(0.0, lift)
            down_push = max(0.0, -lift)
            pb[leg_name].location = Vector((
                0.020 * up_lift,
                0.044 * up_lift - 0.014 * down_push,
                0.0,
            ))
            pb[leg_name].rotation_euler = Euler((
                math.radians(sign_y * (14.0 * up_lift + 10.0 * step_out)),
                math.radians(-sign_y * 12.0 * up_lift),
                math.radians(18.0 + 50.0 * lift),
            ), "XYZ")

        # Lively lagged 2-bone stem follow-through + alert upward eyes
        set_stem(
            pb,
            9.0 * math.sin(th - 0.45),
            -8.0 + 7.0 * math.sin(2.0 * th - 0.65),
            14.0 * math.sin(th - 1.15),
            -10.0 + 11.0 * math.sin(2.0 * th - 1.35),
        )
        set_eyes(pb, 1.03 + 0.04 * abs(s), 1.02)

    # 6. Hurt (20f / 0.67s)
    def anim_hurt(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s, s2 = math.sin(th), math.sin(2.0 * th)
        pb = arm.pose.bones
        pb["Body"].location = Vector((-0.032 * (0.5 + 0.5 * s), 0.034, 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(11.0 * s2), 0.0, math.radians(28.0 + 9.0 * s)), "XYZ")
        pb["Body"].scale = Vector((1.08, 0.91, 1.08))
        pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((-0.38, 0.68, 0.56 + 0.12 * s2)), twist_deg=-20.0)
        pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((-0.38, -0.68, 0.56 - 0.12 * s2)), twist_deg=20.0)
        pb["LegL"].rotation_euler = Euler((math.radians(12.0), 0.0, math.radians(48.0 + 12.0 * s2)), "XYZ")
        pb["LegR"].rotation_euler = Euler((math.radians(-12.0), 0.0, math.radians(32.0 - 12.0 * s2)), "XYZ")
        set_stem(pb, 10.0 * s2, -18.0 * s2, 16.0 * math.sin(2.0 * th - 0.5), -24.0 * math.sin(2.0 * th - 0.5))
        set_eyes(pb, 0.28 + 0.10 * abs(s2), 1.12, tilt_deg=14.0)

    def morph_hurt(w: dict[str, float], _p: float, _f: int) -> None:
        w["MouthOoh"] = 0.90
        w["BrowRaised"] = 0.85

    # 7. Victory (48f / 1.60s) — Celebratory Wonder star-twirl + wide cheering bounce + sparkling grin!
    def anim_victory(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        if p < 0.45:
            t = p / 0.45
            # Snappy 2-frame anticipation crouch -> soaring 360° star-jump twirl!
            if t < 0.14:
                ant = math.sin((t / 0.14) * math.pi)
                pb["Body"].location = Vector((0.0, -0.036 * ant, 0.0))
                pb["Body"].scale = Vector((1.0 + 0.10 * ant, 1.0 - 0.16 * ant, 1.0 + 0.10 * ant))
                pb["ArmL"].rotation_euler = Euler((math.radians(34.0 * ant), 0.0, math.radians(-20.0 * ant)), "XYZ")
                pb["ArmR"].rotation_euler = Euler((math.radians(-34.0 * ant), 0.0, math.radians(-20.0 * ant)), "XYZ")
                set_stem(pb, 0.0, -14.0 * ant, 0.0, -18.0 * ant)
            else:
                u = (t - 0.14) / 0.86
                hop = math.sin(u * math.pi)
                spin = 2.0 * math.pi * smoothstep(0.0, 1.0, u)
                pb["Body"].location = Vector((0.0, 0.19 * hop, 0.0))
                pb["Body"].rotation_euler = Euler((0.0, spin, math.radians(-8.0 * hop)), "XYZ")
                sy = 0.94 + 0.19 * hop
                sxz = 1.0 / math.sqrt(sy)
                pb["Body"].scale = Vector((sxz, sy, sxz))
                # Iconic wide star-twirl arms!
                pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((0.12, 0.72, 0.68)), twist_deg=-22.0)
                pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((-0.12, -0.72, 0.68)), twist_deg=22.0)
                pb["LegL"].rotation_euler = Euler((math.radians(24.0 * hop), 0.0, math.radians(52.0 * hop)), "XYZ")
                pb["LegR"].rotation_euler = Euler((math.radians(-24.0 * hop), 0.0, math.radians(-46.0 * hop)), "XYZ")
                set_stem(pb, 10.0 * math.sin(2.0 * math.pi * u), 18.0 * hop, 16.0 * math.sin(2.0 * math.pi * u - 0.5), 26.0 * hop)
        else:
            t = (p - 0.45) / 0.55
            th = 4.0 * math.pi * t  # 2 ecstatic star-cheer bounces!
            b = abs(math.sin(th * 0.5))
            sw = math.sin(th)
            pb["Body"].location = Vector((0.0, 0.062 * b, 0.0))
            pb["Body"].rotation_euler = Euler((math.radians(9.0 * sw), math.radians(12.0 * sw), math.radians(-5.0)), "XYZ")
            sy = 0.93 + 0.14 * b
            sxz = 1.0 / math.sqrt(sy)
            pb["Body"].scale = Vector((sxz, sy, sxz))
            pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((0.20, 0.60, 0.78 + 0.16 * b)), twist_deg=-24.0)
            pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((-0.20, -0.60, 0.78 + 0.16 * b)), twist_deg=24.0)
            pb["LegL"].rotation_euler = Euler((0.0, 0.0, math.radians(28.0 * b)), "XYZ")
            pb["LegR"].rotation_euler = Euler((0.0, 0.0, math.radians(-28.0 * b)), "XYZ")
            set_stem(pb, -12.0 * sw, 10.0 * b, -20.0 * math.sin(th - 0.5), 16.0 * b)

    def morph_victory(w: dict[str, float], p: float, _f: int) -> None:
        w["EyeHappyArc"] = 1.0
        w["MouthSmile"] = 1.0
        w["BrowRaised"] = 0.78
        w["BodyCheekSquash"] = 0.48 + 0.28 * abs(math.sin(4.0 * math.pi * p))

    # 8. Land (12f / 0.40s) — Snappy 3-frame impact squash + elastic Wonder overshoot rebound!
    def anim_land(arm: bpy.types.Object, p: float, _f: int) -> None:
        if p < 0.48:
            sq = math.sin((p / 0.48) * math.pi)
        else:
            sq = -0.34 * math.sin(((p - 0.48) / 0.52) * math.pi)
        pb = arm.pose.bones
        sy = 1.0 - 0.25 * sq
        sxz = 1.0 / math.sqrt(max(0.65, sy))
        pb["Body"].location = Vector((0.0, -0.052 * sq, 0.0))
        pb["Body"].scale = Vector((sxz, sy, sxz))
        pb["Body"].rotation_euler = Euler((0.0, 0.0, math.radians(-8.5 * sq)), "XYZ")
        pb["LegL"].location = Vector((0.0, 0.048 * max(0.0, sq), 0.0))
        pb["LegR"].location = Vector((0.0, 0.048 * max(0.0, sq), 0.0))
        pb["ArmL"].rotation_euler = Euler((math.radians(54.0 * max(0.0, sq)), 0.0, math.radians(-20.0 * sq)), "XYZ")
        pb["ArmR"].rotation_euler = Euler((math.radians(-54.0 * max(0.0, sq)), 0.0, math.radians(-20.0 * sq)), "XYZ")
        # Stem & emerald sprout leaf nod dramatically forward on impact then snap back!
        set_stem(pb, 0.0, -26.0 * sq, 0.0, -34.0 * math.sin(min(1.0, p * 1.35) * math.pi))
        set_eyes(pb, 1.0 - 0.38 * max(0.0, sq), 1.0 + 0.10 * max(0.0, sq))

    def morph_land(w: dict[str, float], p: float, _f: int) -> None:
        w["BodyCheekSquash"] = math.sin(min(1.0, p / 0.62) * math.pi) if p < 0.62 else 0.0

    # 9. Skid (16f / 0.53s) — Fierce Wonder lean-back brake + BrowDetermined!
    def anim_skid(arm: bpy.types.Object, p: float, _f: int) -> None:
        s = math.sin(2.0 * math.pi * p)
        pb = arm.pose.bones
        pb["Body"].location = Vector((-0.015, -0.020 + 0.008 * s, 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(4.0 * s), 0.0, math.radians(22.0 + 3.0 * s)), "XYZ")
        pb["Body"].scale = Vector((1.05, 0.94, 1.05))
        # Arms thrown back for balance, front leg braced forward digging heels!
        pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((-0.62, 0.58, 0.36 + 0.08 * s)), twist_deg=-15.0)
        pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((-0.62, -0.58, 0.36 - 0.08 * s)), twist_deg=15.0)
        pb["LegL"].rotation_euler = Euler((math.radians(10.0), 0.0, math.radians(52.0)), "XYZ")
        pb["LegR"].rotation_euler = Euler((math.radians(-10.0), 0.0, math.radians(30.0)), "XYZ")
        # Momentum whips stem + sprout leaf sharply forward!
        set_stem(pb, 0.0, -25.0 + 5.0 * s, 0.0, -32.0 + 8.0 * s)

    def morph_skid(w: dict[str, float], _p: float, _f: int) -> None:
        w["EyeSurprised"] = 0.40
        w["MouthOoh"] = 0.45
        w["BrowDetermined"] = 0.92

    # 10. IdleFidget (60f / 2.00s — NEW!) Look left -> look right -> joyful little wave + grin!
    def anim_idle_fidget(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        if p < 0.30:
            t = math.sin((p / 0.30) * math.pi)
            pb["Body"].rotation_euler = Euler((0.0, math.radians(24.0 * t), math.radians(4.0 * t)), "XYZ")
            set_stem(pb, 6.0 * t, 0.0, 10.0 * t, 0.0)
        elif p < 0.58:
            t = math.sin(((p - 0.30) / 0.28) * math.pi)
            pb["Body"].rotation_euler = Euler((0.0, math.radians(-24.0 * t), math.radians(-4.0 * t)), "XYZ")
            set_stem(pb, -6.0 * t, 0.0, -10.0 * t, 0.0)
        else:
            t = (p - 0.58) / 0.42
            hop = math.sin(t * math.pi)
            wave = math.sin(t * 4.0 * math.pi)
            pb["Body"].location = Vector((0.0, 0.048 * hop, 0.0))
            pb["Body"].rotation_euler = Euler((0.0, math.radians(-10.0 * hop), math.radians(-5.0 * hop)), "XYZ")
            pb["Body"].scale = Vector((1.0 - 0.03 * hop, 1.0 + 0.05 * hop, 1.0 - 0.03 * hop))
            pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((0.20, -0.58 + 0.16 * wave, 0.78 + 0.08 * wave)), twist_deg=18.0)
            pb["ArmL"].rotation_euler = Euler((math.radians(22.0 * hop), 0.0, math.radians(-10.0 * hop)), "XYZ")
            set_stem(pb, 8.0 * wave * hop, 10.0 * hop, 12.0 * wave * hop, 14.0 * hop)

    def morph_idle_fidget(w: dict[str, float], p: float, _f: int) -> None:
        if p >= 0.58:
            t = math.sin(((p - 0.58) / 0.42) * math.pi)
            w["EyeHappyArc"] = 0.85 * t
            w["MouthSmile"] = 0.90 * t
            w["BodyCheekSquash"] = 0.35 * t

    # 11. GroundPound (24f / 0.80s — NEW!) Tuck-flip -> taut cannonball downward slam!
    def anim_ground_pound(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        if p < 0.45:
            t = p / 0.45
            flip = -2.0 * math.pi * smoothstep(0.0, 1.0, t)
            pb["Body"].location = Vector((0.0, 0.08 * math.sin(t * math.pi), 0.0))
            pb["Body"].rotation_euler = Euler((0.0, 0.0, flip), "XYZ")
            pb["Body"].scale = Vector((1.06, 0.94, 1.06))
            pb["ArmL"].rotation_euler = Euler((math.radians(24.0), 0.0, math.radians(55.0)), "XYZ")
            pb["ArmR"].rotation_euler = Euler((math.radians(-24.0), 0.0, math.radians(55.0)), "XYZ")
            pb["LegL"].rotation_euler = Euler((0.0, 0.0, math.radians(78.0)), "XYZ")
            pb["LegR"].rotation_euler = Euler((0.0, 0.0, math.radians(78.0)), "XYZ")
            set_stem(pb, 0.0, 26.0, 0.0, 32.0)
        else:
            t = (p - 0.45) / 0.55
            vib = math.sin(t * 4.0 * math.pi)
            pb["Body"].location = Vector((0.0, -0.02, 0.0))
            pb["Body"].scale = Vector((1.10, 0.88, 1.10))
            pb["Body"].rotation_euler = Euler((math.radians(4.0 * vib), 0.0, math.radians(10.0)), "XYZ")
            # Cannonball slam: arms raised braced, legs tucked flat underneath!
            pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((0.0, 0.65, 0.76)), twist_deg=-20.0)
            pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((0.0, -0.65, 0.76)), twist_deg=20.0)
            pb["LegL"].rotation_euler = Euler((math.radians(32.0), 0.0, math.radians(65.0)), "XYZ")
            pb["LegR"].rotation_euler = Euler((math.radians(-32.0), 0.0, math.radians(65.0)), "XYZ")
            set_stem(pb, 0.0, -24.0, 0.0, -30.0)

    def morph_ground_pound(w: dict[str, float], p: float, _f: int) -> None:
        w["BrowDetermined"] = 1.0
        w["MouthOoh"] = 0.50
        w["BodyCheekSquash"] = 0.85 if p >= 0.45 else 0.30

    # 12. Die (30f / 1.00s — NEW!) Shocked pop -> comic backward tumble spin!
    def anim_die(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        pop = math.sin(min(1.0, p / 0.35) * math.pi)
        tumble = 2.0 * math.pi * smoothstep(0.15, 1.0, p)
        s2 = math.sin(6.0 * math.pi * p)
        pb["Body"].location = Vector((-0.04 * p, 0.12 * pop - 0.06 * max(0.0, p - 0.35), 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(18.0 * s2), math.radians(22.0 * p), tumble), "XYZ")
        pb["Body"].scale = Vector((1.05, 0.94, 1.05))
        pb["ArmL"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmL"], Vector((-0.30, 0.78, 0.55 + 0.15 * s2)), twist_deg=-20.0)
        pb["ArmR"].rotation_euler = aim_bone_euler(arm_rest_dirs["ArmR"], Vector((-0.30, -0.78, 0.55 - 0.15 * s2)), twist_deg=20.0)
        pb["LegL"].rotation_euler = Euler((math.radians(28.0), 0.0, math.radians(52.0 * s2)), "XYZ")
        pb["LegR"].rotation_euler = Euler((math.radians(-28.0), 0.0, math.radians(-52.0 * s2)), "XYZ")
        set_stem(pb, 20.0 * s2, -22.0, 30.0 * s2, -28.0)

    def morph_die(w: dict[str, float], _p: float, _f: int) -> None:
        w["EyeSurprised"] = 1.0
        w["MouthOoh"] = 1.0
        w["BrowRaised"] = 1.0

    # Bake all 13 clips! (Idle/Walk/Climb keep pure Basis face; expressive clips drive morphs cleanly)
    bake_nla_clip(arm_obj, "Idle", 60, anim_idle)
    bake_nla_clip(arm_obj, "Walk", 24, anim_walk)
    bake_nla_clip(arm_obj, "Run", 20, anim_run, morph_obj=mesh_obj, eval_morph_fn=morph_run)
    bake_nla_clip(arm_obj, "Jump", 24, anim_jump, morph_obj=mesh_obj, eval_morph_fn=morph_jump)
    bake_nla_clip(arm_obj, "Fall", 24, anim_fall, morph_obj=mesh_obj, eval_morph_fn=morph_fall)
    bake_nla_clip(arm_obj, "Climb", 24, anim_climb)
    bake_nla_clip(arm_obj, "Hurt", 20, anim_hurt, morph_obj=mesh_obj, eval_morph_fn=morph_hurt)
    bake_nla_clip(arm_obj, "Victory", 48, anim_victory, morph_obj=mesh_obj, eval_morph_fn=morph_victory)
    bake_nla_clip(arm_obj, "Land", 12, anim_land, looping=False, morph_obj=mesh_obj, eval_morph_fn=morph_land)
    bake_nla_clip(arm_obj, "Skid", 16, anim_skid, morph_obj=mesh_obj, eval_morph_fn=morph_skid)
    bake_nla_clip(arm_obj, "IdleFidget", 60, anim_idle_fidget, morph_obj=mesh_obj, eval_morph_fn=morph_idle_fidget)
    bake_nla_clip(arm_obj, "GroundPound", 24, anim_ground_pound, looping=False, morph_obj=mesh_obj, eval_morph_fn=morph_ground_pound)
    bake_nla_clip(arm_obj, "Die", 30, anim_die, looping=False, morph_obj=mesh_obj, eval_morph_fn=morph_die)

    # Consolidate 12 -> 2 primitives (MangoVinylUnified + emissive EyeCatch) -> -20 draw/shadow calls/frame!
    mat_mango_unified = make_material("MangoVinylUnified", "#FFFFFF", roughness=0.22, coat=0.68, coat_roughness=0.05)
    consolidate_materials_vc(mesh_obj, mat_mango_unified, keep_names=("EyeCatch",))

    return export_glb_draco(OUT_DIR / "mango.glb", include_vertex_color=True, include_morph=True)


# ---------------------------------------------------------------------------
# 2. SPIDER & JUMPING SPIDER — Smooth 2-Segment Knees, COLOR_0 Only, 5 Clips
# ---------------------------------------------------------------------------
def build_spider(
    filename: str,
    prefix: str,
    shell_hex: str,
    face_hex: str,
    leg_hex: str,
    is_jumping: bool = False,
    brow_hex: str = "#1B6B2C",
) -> dict:
    clear_scene()

    mat_shell = make_material(f"{prefix}_Shell", shell_hex, roughness=0.24, coat=0.64, coat_roughness=0.06)
    mat_face = make_material(f"{prefix}_Face", face_hex, roughness=0.30, coat=0.34, coat_roughness=0.10)
    mat_brow = make_material(f"{prefix}_Brow", brow_hex, roughness=0.28, coat=0.42, coat_roughness=0.10)
    mat_leg = make_material(f"{prefix}_Leg", leg_hex, roughness=0.24, coat=0.48, coat_roughness=0.08)
    mat_paw = make_material(f"{prefix}_Paw", "#9E2E08" if is_jumping else "#7A121B", roughness=0.18, coat=0.74, coat_roughness=0.05)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.06, coat=0.88, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.03, coat=0.95, coat_roughness=0.02, emission_strength=0.65)

    body_pivot = Vector((0.0, 0.0, 0.180))
    body_parts: list[bpy.types.Object] = []

    # --- Taller Domed Segmented Beetle Shell + Baked Groove AO (strictly COLOR_0!) ---
    shell_center = Vector((0.058, 0.0, 0.184))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=44, v_segments=26, radius=1.0)
    col_layer = bm.loops.layers.color.new("Color")

    vert_groove_d: dict[int, float] = {}
    for v in bm.verts:
        n = v.co.normalized()
        az = math.atan2(n.y, n.x)
        el = math.asin(max(-1.0, min(1.0, n.z)))
        groove_d = 0.0
        d_rim = abs(el - 0.11)
        if d_rim < 0.150:
            groove_d = max(groove_d, math.cos((d_rim / 0.150) * (math.pi * 0.5)) ** 2)
        d_crown = abs(el - 0.84)
        if d_crown < 0.150:
            groove_d = max(groove_d, math.cos((d_crown / 0.150) * (math.pi * 0.5)) ** 2)
        if 0.08 < el < 0.87:
            sector = (az + math.pi + math.pi / 6.0) % (math.pi / 3.0) - (math.pi / 6.0)
            rib_w = 0.150 / max(0.36, math.cos(el))
            if abs(sector) < rib_w:
                fade_el = min(1.0, (el - 0.08) / 0.08, (0.87 - el) / 0.08)
                groove_d = max(groove_d, (math.cos((abs(sector) / rib_w) * (math.pi * 0.5)) ** 2) * fade_el)

        vert_groove_d[v.index] = groove_d
        # Crisp beveled shell-plate rim ridge right alongside each groove for Nintendo vinyl gleam!
        plate_rim_lip = 0.020 * math.sin(min(1.0, groove_d * 1.45) * math.pi) if groove_d > 0.02 else 0.0
        scale_r = 1.0 - 0.112 * groove_d + plate_rim_lip + 0.034 * (1.0 - groove_d) * max(0.0, n.z)
        rx, ry, rz = 0.212, 0.194, 0.204
        x, y, z = n.x * rx * scale_r, n.y * ry * scale_r, n.z * rz * scale_r
        if n.z < -0.22:
            z = -0.22 * rz + (n.z + 0.22) * rz * 0.44
        v.co = shell_center + Vector((x, y, z))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.material_index = 0
        f.smooth = True
        for loop in f.loops:
            gd = vert_groove_d[loop.vert.index]
            z_norm = smoothstep(shell_center.z - 0.10, shell_center.z + 0.19, loop.vert.co.z)
            crown_tint = 0.72 + 0.28 * z_norm
            rim_gleam = 0.11 * smoothstep(0.04, 0.26, gd) * (1.0 - smoothstep(0.32, 0.65, gd))
            ao = max(0.30, (1.0 - 0.70 * (gd ** 0.78) + rim_gleam) * crown_tint)
            loop[col_layer] = (
                min(1.0, ao * (1.0 + 0.05 * z_norm)),
                min(1.0, ao * (1.0 + 0.04 * z_norm)),
                min(1.0, ao * (1.0 - 0.02 * z_norm)),
                1.0,
            )

    shell_mesh = bpy.data.meshes.new(f"{prefix}_ShellMesh")
    bm.to_mesh(shell_mesh)
    bm.free()
    smooth_mesh(shell_mesh)
    shell_mesh.materials.append(mat_shell)
    sanitize_single_color_attribute(shell_mesh, True)
    shell_obj = bpy.data.objects.new(f"{prefix}_ShellObj", shell_mesh)
    bpy.context.collection.objects.link(shell_obj)
    body_parts.append(shell_obj)

    # --- Articulated Head (`Head` bone) + Sculpted Angled Brow Ridges + Big Dual-Catchlight Eyes ---
    head_pivot = Vector((-0.105, 0.0, 0.155))
    face_mask = make_uv_sphere(f"{prefix}_FaceMask", (0.118, 0.130, 0.104), (-0.132, 0.0, 0.152), u_segs=24, v_segs=16, mat=mat_face)
    paint_mesh_color(
        face_mask,
        lambda co, _n: (
            0.84 + 0.16 * smoothstep(0.06, 0.24, co.z),
            0.86 + 0.14 * smoothstep(0.06, 0.24, co.z),
            0.92 + 0.08 * smoothstep(0.06, 0.24, co.z),
            1.0,
        ),
    )
    head_parts: list[bpy.types.Object] = [face_mask]
    for side_label, sign_y in (("L", -1.0), ("R", 1.0)):
        eye_pos = Vector((-0.214, sign_y * 0.049, 0.184))
        fwd = Vector((-0.95, sign_y * 0.22, 0.12)).normalized()
        head_parts.extend(
            make_eye_parts(
                f"{prefix}_Eye{side_label}",
                eye_pos, fwd, Vector((0.0, 0.0, 1.0)),
                0.052, 0.054, 0.042, 0.62, sign_y * 0.002, -0.002, -0.010, 0.016,
                mat_white, mat_pupil, mat_catch, dual_catchlight=True,
            )
        )
        # Expressive Mario-Wonder angled brow ridge perched over each eye!
        brow_slope = 0.030 if is_jumping else 0.020
        brow_inner = Vector((-0.242, sign_y * 0.014, 0.218 - brow_slope * 0.45))
        brow_mid = Vector((-0.236, sign_y * 0.048, 0.232 + brow_slope * 0.15))
        brow_outer = Vector((-0.214, sign_y * 0.084, 0.236 + brow_slope * 0.55))
        brow_obj = make_tube_capsule(
            f"{prefix}_Brow{side_label}",
            [tuple(brow_inner), tuple(brow_mid), tuple(brow_outer)],
            [0.014, 0.018 if is_jumping else 0.016, 0.012],
            rings=10, cap_rings=2, mat=mat_brow,
        )
        paint_mesh_color(brow_obj, lambda co, _n: (0.85 + 0.15 * smoothstep(0.20, 0.26, co.z),) * 3 + (1.0,))
        head_parts.append(brow_obj)

    # --- Articulated Pincer Mandibles (`MandibleL`, `MandibleR`) ---
    mandible_pivots: dict[str, Vector] = {}
    mandible_parts_map: dict[str, list[bpy.types.Object]] = {}
    for m_name, sign_y in (("MandibleL", -1.0), ("MandibleR", 1.0)):
        mandible_pivots[m_name] = Vector((-0.208, sign_y * 0.040, 0.114))
        mandible_parts_map[m_name] = [
            make_tube_capsule(
                f"{prefix}_{m_name}",
                [(-0.210, sign_y * 0.040, 0.114), (-0.244, sign_y * 0.032, 0.095), (-0.252, sign_y * 0.018, 0.072)],
                [0.024, 0.020, 0.013],
                rings=10, cap_rings=2, mat=mat_leg,
            )
        ]

    # --- 6 Smooth 2-Segment Articulated Jointed Legs (`Leg*` femur -> `Leg*Shin` knee bend!) ---
    leg_pairs = [
        ("1", -0.058, -0.172, 0.140, 0.210),
        ("2", 0.050, -0.010, 0.162, 0.232),
        ("3", 0.156, 0.148, 0.146, 0.210),
    ]
    bone_defs: list[tuple[str, str | None, tuple[float, float, float], float]] = [
        ("Root", None, (0.0, 0.0, 0.0), 0.10),
        ("Body", "Root", tuple(body_pivot), 0.14),
        ("Head", "Body", tuple(head_pivot), 0.09),
        ("MandibleL", "Head", tuple(mandible_pivots["MandibleL"]), 0.05),
        ("MandibleR", "Head", tuple(mandible_pivots["MandibleR"]), 0.05),
    ]
    rig_entries: list[tuple[str | Callable[[Vector], list[tuple[str, float]]], list[bpy.types.Object]]] = [
        ("Body", body_parts),
        ("Head", head_parts),
        ("MandibleL", mandible_parts_map["MandibleL"]),
        ("MandibleR", mandible_parts_map["MandibleR"]),
    ]

    for side_prefix, sign_y in (("LegL", -1.0), ("LegR", 1.0)):
        for num, sx, dx, knee_out, foot_out in leg_pairs:
            leg_name = f"{side_prefix}{num}"
            shin_name = f"{leg_name}Shin"
            socket = Vector((sx, sign_y * 0.140, 0.136))
            knee = Vector((sx + dx * 0.56, sign_y * (0.140 + knee_out), 0.220))
            ankle = Vector((sx + dx * 0.88, sign_y * (0.140 + foot_out * 0.94), 0.108))
            tip = Vector((sx + dx * 1.00, sign_y * (0.140 + foot_out), 0.018))

            bone_defs.append((leg_name, "Body", tuple(socket), 0.09))
            bone_defs.append((shin_name, leg_name, tuple(knee), 0.09))

            leg_tube = make_tube_capsule(
                f"{leg_name}_Jointed",
                points=[
                    tuple(socket),
                    tuple(socket.lerp(knee, 0.52)),
                    tuple(socket.lerp(knee, 0.80)),
                    tuple(knee),
                    tuple(knee.lerp(ankle, 0.20)),
                    tuple(knee.lerp(ankle, 0.55)),
                    tuple(knee.lerp(ankle, 0.82)),
                    tuple(ankle),
                    tuple(ankle.lerp(tip, 0.22)),
                    tuple(tip),
                ],
                radii=[r * 1.18 for r in (0.030, 0.032, 0.028, 0.044, 0.028, 0.031, 0.026, 0.035, 0.025, 0.020)],
                rings=12,
                cap_rings=3,
                mat=mat_leg,
                subsurf=0,
                flat_end_bottom_z=0.0,
            )
            knee_bulb = make_uv_sphere(
                f"{leg_name}_KneeBulb",
                radius=0.044 * 1.18,
                center=tuple(knee + Vector((0.0, 0.0, -0.004))),
                u_segs=14,
                v_segs=10,
                mat=mat_leg,
                subsurf=0,
            )
            # Glossy knuckle-joint & darker claw-tip foot tint via COLOR_0!
            kn_ref, tp_ref = knee.copy(), tip.copy()
            def _leg_color(co: Vector, _n: Vector, kn=kn_ref, tp=tp_ref) -> tuple[float, float, float, float]:
                d_kn = (co - kn).length
                knuckle_tint = 1.0 - 0.18 * math.exp(-((d_kn / 0.055) ** 2))
                foot_tint = 0.66 + 0.34 * smoothstep(0.015, 0.095, co.z)
                t = knuckle_tint * foot_tint
                return (t, t * 0.96, t * 0.98, 1.0)
            paint_mesh_color(leg_tube, _leg_color)
            paint_mesh_color(knee_bulb, lambda co, _n: (0.82, 0.78, 0.82, 1.0))

            # Cute rounded dark-crimson paw-pad cushion grounded cleanly at leg tip (z >= 0.0)!
            paw_pad = make_uv_sphere(
                f"{leg_name}_PawPad",
                radius=(0.032, 0.034, 0.022),
                center=(tip.x, tip.y, 0.017),
                u_segs=10,
                v_segs=8,
                mat=mat_paw,
            )
            for pv in paw_pad.data.vertices:
                if pv.co.z < 0.0:
                    pv.co.z = 0.0
            paw_pad.data.update()

            # Smooth 2-segment weight blend across the knee joint!
            # Measure projection beyond knee along outward/downward shin direction
            def make_leg_weight(ln=leg_name, sn=shin_name, kn=knee.copy(), sk=socket.copy(), tp=tip.copy()):
                fem_dir = (kn - sk).normalized()
                shin_dir = (tp - kn).normalized()

                def _w(co: Vector) -> list[tuple[str, float]]:
                    d_kn = co - kn
                    # Positive along shin_dir -> lower leg; negative along fem_dir -> upper femur
                    s_proj = d_kn.dot(shin_dir)
                    f_proj = (-d_kn).dot(fem_dir)
                    # Smooth blend strictly across knee bulb (~+-0.045)
                    w_shin = smoothstep(-0.042, 0.042, s_proj - f_proj * 0.65)
                    return [(ln, 1.0 - w_shin), (sn, w_shin)]
                return _w

            rig_entries.append((make_leg_weight(), [leg_tube, knee_bulb, paw_pad]))

    arm_obj = build_armature(f"{prefix}Armature", bone_defs)
    mesh_obj = merge_and_rig_parts(f"{prefix}Mesh", arm_obj, rig_entries, preserve_vertex_color=True)

    S = 1.22
    scale_mesh_and_armature(arm_obj, mesh_obj, S)
    min_z = compute_mesh_min_z(mesh_obj)
    shift_mesh_and_armature_z(arm_obj, mesh_obj, -min_z)

    # --- Bake 5 Expressive Spider Clips (Idle, Walk, Jump, Telegraph, Defeat) ---
    def set_mandibles(pb, open_deg: float, pitch_deg: float = 0.0) -> None:
        pb["MandibleL"].rotation_euler = Euler((math.radians(-open_deg * 0.35), math.radians(-open_deg), math.radians(pitch_deg)), "XYZ")
        pb["MandibleR"].rotation_euler = Euler((math.radians(open_deg * 0.35), math.radians(open_deg), math.radians(pitch_deg)), "XYZ")

    # 1. Idle (48f / 1.60s) — Breathing + curious Wonder look-around glance + mandible clicks!
    def anim_idle(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s, c = math.sin(th), math.cos(th)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, S * 0.014 * (0.5 + 0.5 * s), 0.0))
        pb["Body"].scale = Vector((1.0 - 0.028 * s, 1.0 + 0.042 * s, 1.0 - 0.028 * s))
        pb["Body"].rotation_euler = Euler((math.radians(2.2 * c), 0.0, math.radians(1.8 * s)), "XYZ")
        # Curious head look-around (glances toward camera mid-cycle!)
        glance = math.sin(((p - 0.25) / 0.45) * math.pi) if 0.25 <= p <= 0.70 else 0.0
        pb["Head"].rotation_euler = Euler((
            math.radians(4.0 * c + 7.5 * glance),
            math.radians(16.0 * glance + 4.0 * math.sin(th - 0.4)),
            math.radians(4.5 * s - 6.0 * glance),
        ), "XYZ")
        twitch = 0.0
        if 0.28 <= p <= 0.48:
            twitch = math.sin(((p - 0.28) / 0.20) * 2.0 * math.pi)
        elif 0.68 <= p <= 0.86:
            twitch = math.sin(((p - 0.68) / 0.18) * 2.0 * math.pi)
        set_mandibles(pb, 16.0 * twitch, 7.0 * abs(twitch))
        flex = 6.0 * (0.5 + 0.5 * s)
        for n in ("1", "2", "3"):
            pb[f"LegL{n}"].rotation_euler = Euler((math.radians(flex), 0.0, 0.0), "XYZ")
            pb[f"LegL{n}Shin"].rotation_euler = Euler((math.radians(-flex * 0.85), 0.0, 0.0), "XYZ")
            pb[f"LegR{n}"].rotation_euler = Euler((math.radians(-flex), 0.0, 0.0), "XYZ")
            pb[f"LegR{n}Shin"].rotation_euler = Euler((math.radians(flex * 0.85), 0.0, 0.0), "XYZ")

    def anim_walk(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s, c, s2 = math.sin(th), math.cos(th), math.sin(2.0 * th)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, S * 0.026 * abs(s), 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(7.5 * s), math.radians(6.5 * c), math.radians(-4.5 * s2)), "XYZ")
        pb["Body"].scale = Vector((1.0 - 0.02 * abs(s), 1.0 + 0.03 * abs(s), 1.0 - 0.02 * abs(s)))
        pb["Head"].rotation_euler = Euler((math.radians(-4.5 * s), math.radians(-4.0 * c), math.radians(6.5 * math.sin(2.0 * th - 0.45))), "XYZ")
        set_mandibles(pb, 22.0 * s2, -8.0 * max(0.0, s2))

        tripod_phase = {"LegL1": 0.0, "LegR2": 0.0, "LegL3": 0.0, "LegR1": math.pi, "LegL2": math.pi, "LegR3": math.pi}
        for lname, ph0 in tripod_phase.items():
            a = th + ph0
            is_left = lname.startswith("LegL")
            sa = math.sin(a)
            swing = math.cos(a)
            if sa >= 0.0:
                vert_deg = 44.0 * (sa ** 0.70)
                # Real articulated knee tuck during swing lift!
                knee_bend = 28.0 * (sa ** 0.80)
            else:
                vert_deg = 7.0 * sa
                knee_bend = -6.0 * abs(sa)
            pb[lname].rotation_euler = Euler((math.radians(-vert_deg if is_left else vert_deg), math.radians((32.0 if is_left else -32.0) * swing), 0.0), "XYZ")
            pb[f"{lname}Shin"].rotation_euler = Euler((math.radians(knee_bend if is_left else -knee_bend), 0.0, 0.0), "XYZ")

    def anim_jump(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        if p < 0.28:
            t = math.sin((p / 0.28) * math.pi)
            pb["Body"].location = Vector((0.0, S * -0.055 * t, 0.0))
            pb["Body"].scale = Vector((1.0 + 0.10 * t, 1.0 - 0.18 * t, 1.0 + 0.10 * t))
            pb["Body"].rotation_euler = Euler((0.0, 0.0, math.radians(8.0 * t)), "XYZ")
            pb["Head"].rotation_euler = Euler((0.0, 0.0, math.radians(-12.0 * t)), "XYZ")
            set_mandibles(pb, 28.0 * t, -10.0 * t)
            for n in ("1", "2", "3"):
                pb[f"LegL{n}"].rotation_euler = Euler((math.radians(-24.0 * t), 0.0, 0.0), "XYZ")
                pb[f"LegL{n}Shin"].rotation_euler = Euler((math.radians(28.0 * t), 0.0, 0.0), "XYZ")
                pb[f"LegR{n}"].rotation_euler = Euler((math.radians(24.0 * t), 0.0, 0.0), "XYZ")
                pb[f"LegR{n}Shin"].rotation_euler = Euler((math.radians(-28.0 * t), 0.0, 0.0), "XYZ")
        else:
            t = math.sin(((p - 0.28) / 0.72) * math.pi)
            pb["Body"].location = Vector((0.0, S * 0.082 * t, 0.0))
            pb["Body"].rotation_euler = Euler((0.0, 0.0, math.radians(-18.0 * t)), "XYZ")
            pb["Body"].scale = Vector((1.0 - 0.06 * t, 1.0 + 0.10 * t, 1.0 - 0.06 * t))
            pb["Head"].rotation_euler = Euler((0.0, 0.0, math.radians(10.0 * t)), "XYZ")
            set_mandibles(pb, -18.0 * t, 8.0 * t)
            for n, yaw_bias in (("1", 28.0), ("2", 0.0), ("3", -28.0)):
                pb[f"LegL{n}"].rotation_euler = Euler((math.radians(-38.0 * t), math.radians(yaw_bias * t), 0.0), "XYZ")
                pb[f"LegL{n}Shin"].rotation_euler = Euler((math.radians(-18.0 * t), 0.0, 0.0), "XYZ")
                pb[f"LegR{n}"].rotation_euler = Euler((math.radians(38.0 * t), math.radians(-yaw_bias * t), 0.0), "XYZ")
                pb[f"LegR{n}Shin"].rotation_euler = Euler((math.radians(18.0 * t), 0.0, 0.0), "XYZ")

    # 4. Telegraph (20f / 0.67s) — Deep Wonder pounce coil + front legs rear high + frantic mandible snap!
    def anim_telegraph(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        rise = math.sin(min(1.0, p / 0.85) * math.pi)
        snap = math.sin(6.0 * math.pi * p)
        pb["Body"].location = Vector((S * 0.026 * rise, S * -0.036 * rise, 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(5.5 * snap * rise), 0.0, math.radians(-26.0 * rise)), "XYZ")
        pb["Body"].scale = Vector((1.0 + 0.10 * rise, 1.0 - 0.15 * rise, 1.0 + 0.10 * rise))
        pb["Head"].rotation_euler = Euler((0.0, 0.0, math.radians(-18.0 * rise)), "XYZ")
        set_mandibles(pb, 34.0 * snap, -14.0 * rise)
        # Front pair rears high into the air threateningly!
        pb["LegL1"].rotation_euler = Euler((math.radians(-64.0 * rise), math.radians(26.0 * rise), math.radians(-20.0 * rise)), "XYZ")
        pb["LegL1Shin"].rotation_euler = Euler((math.radians(28.0 * rise + 14.0 * snap), 0.0, 0.0), "XYZ")
        pb["LegR1"].rotation_euler = Euler((math.radians(64.0 * rise), math.radians(-26.0 * rise), math.radians(-20.0 * rise)), "XYZ")
        pb["LegR1Shin"].rotation_euler = Euler((math.radians(-28.0 * rise - 14.0 * snap), 0.0, 0.0), "XYZ")
        # Mid & rear legs coil low to ground
        for n in ("2", "3"):
            pb[f"LegL{n}"].rotation_euler = Euler((math.radians(-20.0 * rise), 0.0, 0.0), "XYZ")
            pb[f"LegL{n}Shin"].rotation_euler = Euler((math.radians(26.0 * rise), 0.0, 0.0), "XYZ")
            pb[f"LegR{n}"].rotation_euler = Euler((math.radians(20.0 * rise), 0.0, 0.0), "XYZ")
            pb[f"LegR{n}Shin"].rotation_euler = Euler((math.radians(-26.0 * rise), 0.0, 0.0), "XYZ")

    # 5. Defeat (24f / 0.80s) — Clean flat Mario-stomp pancake resting flush on y = 0.0!
    def anim_defeat(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        sq = smoothstep(0.0, 0.22, p)
        # Damped jelly settle bounce after stomp impact (clamped so mesh never inverts!)
        wob = math.sin(4.0 * math.pi * max(0.0, p - 0.16) / 0.84) * math.exp(-3.0 * max(0.0, p - 0.16)) if p > 0.16 else 0.0
        sy = max(0.24, 1.0 - 0.72 * sq + 0.055 * wob)
        sxz = 1.0 + 0.34 * sq - 0.028 * wob

        # Analytically keep the squashed body/face underside flush on y = 0.0 (no float, no sink!):
        # Rest Body pivot = 0.180 * S; face/shell underside rests at ~0.048 * S, leg tips at 0.0.
        rest_pivot_z = 0.180 * S
        rest_bottom_z = (0.048 * S) * sq
        body_drop_y = (0.004 * sq) - rest_pivot_z + sy * (rest_pivot_z - rest_bottom_z)

        pb["Body"].location = Vector((0.0, body_drop_y, 0.0))
        pb["Body"].scale = Vector((sxz, sy, sxz))
        # Subtle horizontal wiggle only (no X/Z tilt that would poke one side into the floor!)
        pb["Body"].rotation_euler = Euler((0.0, math.radians(5.0 * wob), 0.0), "XYZ")
        pb["Head"].rotation_euler = Euler((0.0, 0.0, math.radians(6.0 * sq)), "XYZ")
        set_mandibles(pb, 22.0 * sq, 6.0 * sq)
        # Splay legs flat outward on the ground without folding under or inverting!
        for n, yaw_splay in (("1", 12.0), ("2", 0.0), ("3", -12.0)):
            pb[f"LegL{n}"].rotation_euler = Euler((math.radians(-30.0 * sq), math.radians((yaw_splay + 6.0 * wob) * sq), 0.0), "XYZ")
            pb[f"LegL{n}Shin"].rotation_euler = Euler((math.radians(-18.0 * sq), 0.0, 0.0), "XYZ")
            pb[f"LegR{n}"].rotation_euler = Euler((math.radians(30.0 * sq), math.radians((-yaw_splay - 6.0 * wob) * sq), 0.0), "XYZ")
            pb[f"LegR{n}Shin"].rotation_euler = Euler((math.radians(18.0 * sq), 0.0, 0.0), "XYZ")

    bake_nla_clip(arm_obj, "Idle", 48, anim_idle)
    bake_nla_clip(arm_obj, "Walk", 20, anim_walk)
    bake_nla_clip(arm_obj, "Jump", 24, anim_jump)
    bake_nla_clip(arm_obj, "Telegraph", 20, anim_telegraph)
    bake_nla_clip(arm_obj, "Defeat", 24, anim_defeat, looping=False)

    mat_spider_unified = make_material(f"{prefix}_VinylUnified", "#FFFFFF", roughness=0.20, coat=0.72, coat_roughness=0.05)
    consolidate_materials_vc(mesh_obj, mat_spider_unified, keep_names=("EyeCatch",))

    return export_glb_draco(OUT_DIR / filename, include_vertex_color=True, include_morph=False)


# ---------------------------------------------------------------------------
# 3. BIRD & FASTER BIRD — Articulated BeakLower, Curved Wings, 4 Clips
# ---------------------------------------------------------------------------
def build_bird(
    filename: str,
    prefix: str,
    body_hex: str,
    belly_hex: str,
    wing_hex: str,
    is_faster: bool = False,
) -> dict:
    clear_scene()

    mat_body = make_material(f"{prefix}_Body", body_hex, roughness=0.25, coat=0.50, coat_roughness=0.07)
    mat_belly = make_material(f"{prefix}_Belly", belly_hex, roughness=0.26, coat=0.45, coat_roughness=0.08)
    mat_wing = make_material(f"{prefix}_Wing", wing_hex, roughness=0.24, coat=0.50, coat_roughness=0.07)
    mat_cheek = make_material(f"{prefix}_Cheek", "#FF66B2" if is_faster else "#FF7B7B", roughness=0.28, coat=0.44, coat_roughness=0.09)
    mat_brow = make_material(f"{prefix}_Brow", "#8B1B6E" if is_faster else "#C25614", roughness=0.28, coat=0.42, coat_roughness=0.09)
    mat_beak = make_material(f"{prefix}_Beak", "#FFD842", roughness=0.12, coat=0.80, coat_roughness=0.04, specular=0.68)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.06, coat=0.88, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.03, coat=0.95, coat_roughness=0.02, emission_strength=0.60)

    body_parts: list[bpy.types.Object] = []

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=20, radius=1.0)
    for v in bm.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        rear_taper = 1.0 - 0.16 * max(0.0, nx) ** 1.6
        head_lift = 0.032 * max(0.0, -nx) * max(0.0, nz + 0.4)
        v.co = Vector((nx * 0.196, ny * 0.168 * rear_taper, nz * 0.176 * (0.94 + 0.06 * rear_taper) + head_lift))
    torso_obj = create_mesh_object(f"{prefix}_Torso", bm, mat_body)
    paint_mesh_color(
        torso_obj,
        lambda co, _n: (
            0.82 + 0.18 * smoothstep(-0.14, 0.17, co.z),
            0.78 + 0.22 * smoothstep(-0.14, 0.17, co.z),
            0.84 + 0.14 * smoothstep(-0.14, 0.17, co.z),
            1.0,
        ),
    )
    body_parts.append(torso_obj)
    belly_obj = make_uv_sphere(f"{prefix}_BellyPatch", (0.142, 0.132, 0.116), (-0.034, 0.0, -0.064), (0.0, -0.25, 0.0), 18, 12, mat_belly)
    paint_mesh_color(
        belly_obj,
        lambda co, _n: (
            0.88 + 0.12 * smoothstep(-0.17, 0.02, co.z),
            0.86 + 0.14 * smoothstep(-0.17, 0.02, co.z),
            0.88 + 0.10 * smoothstep(-0.17, 0.02, co.z),
            1.0,
        ),
    )
    body_parts.append(belly_obj)

    # Articulated Head Tuft (`Tuft` bone!) — Twin swept crest feathers on faster_bird for instant silhouette!
    tuft_pivot = Vector((-0.022, 0.0, 0.164))
    tuft_parts: list[bpy.types.Object] = []
    if is_faster:
        tuft_specs = [
            (Vector((-0.042, -0.028, 0.166)), Vector((0.76, -0.22, 0.61)), 0.148, 0.052, 0.030, mat_wing),
            (Vector((-0.042, 0.028, 0.166)), Vector((0.76, 0.22, 0.61)), 0.148, 0.052, 0.030, mat_wing),
            (Vector((-0.014, 0.0, 0.162)), Vector((0.90, 0.0, 0.43)), 0.118, 0.048, 0.028, mat_body),
        ]
    else:
        tuft_specs = [
            (Vector((-0.028, 0.0, 0.164)), Vector((0.36, 0.0, 0.93)), 0.082, 0.052, 0.034, mat_body),
            (Vector((-0.008, 0.0, 0.158)), Vector((0.68, 0.0, 0.73)), 0.066, 0.044, 0.030, mat_wing),
        ]
    for idx, (org, d, l, w, th, m_t) in enumerate(tuft_specs):
        tf = make_feather_lobe(f"{prefix}_Tuft{idx}", org, d, Vector((0.0, 1.0, 0.0)), l, w, th, m_t, 0, 0.03, (12, 8))
        paint_mesh_color(tf, lambda co, _n, o=org: (0.86 + 0.14 * smoothstep(0.0, 0.12, (co - o).length),) * 3 + (1.0,))
        tuft_parts.append(tf)

    # Upper beak on Body; Lower beak rigged to `BeakLower` bone for `Chirp`!
    body_parts.append(
        make_tube_capsule(
            f"{prefix}_BeakU",
            [(-0.162, 0.0, 0.024), (-0.214, 0.0, 0.018), (-0.256, 0.0, 0.008)],
            [(0.034, 0.048), (0.024, 0.034), (0.010, 0.014)],
            rings=14, cap_rings=3, mat=mat_beak,
        )
    )
    beak_lower_pivot = Vector((-0.158, 0.0, 0.004))
    beak_lower_parts = [
        make_tube_capsule(
            f"{prefix}_BeakL",
            [(-0.162, 0.0, 0.003), (-0.206, 0.0, -0.004), (-0.236, 0.0, -0.004)],
            [(0.024, 0.036), (0.017, 0.026), (0.008, 0.012)],
            rings=12, cap_rings=3, mat=mat_beak,
        )
    ]

    for side_label, sign_y in (("L", -1.0), ("R", 1.0)):
        eye_pos = Vector((-0.125, sign_y * 0.092, 0.068))
        fwd = Vector((-0.78, sign_y * 0.60, 0.15)).normalized()
        body_parts.extend(
            make_eye_parts(
                f"{prefix}_Eye{side_label}",
                eye_pos, fwd, Vector((0.0, 0.0, 1.0)),
                0.052, 0.060, 0.029, 0.60, sign_y * 0.004, -0.002, -0.009, 0.015,
                mat_white, mat_pupil, mat_catch, dual_catchlight=True,
            )
        )
        # Feathered brow crest (cheery on bird, fierce swept crest on faster_bird!)
        if is_faster:
            b_pts = [
                (-0.166, sign_y * 0.062, 0.104),
                (-0.132, sign_y * 0.104, 0.124),
                (-0.072, sign_y * 0.118, 0.146),
            ]
            b_r = [0.013, 0.017, 0.010]
        else:
            b_pts = [
                (-0.156, sign_y * 0.068, 0.122),
                (-0.128, sign_y * 0.102, 0.132),
                (-0.094, sign_y * 0.112, 0.122),
            ]
            b_r = [0.011, 0.014, 0.010]
        body_parts.append(make_tube_capsule(f"{prefix}_Brow{side_label}", b_pts, b_r, rings=8, cap_rings=2, mat=mat_brow))

        # Cute rosy cheek oval tucked under each eye!
        ch_pos = Vector((-0.120, sign_y * 0.126, 0.010))
        ch_fwd = Vector((-0.65, sign_y * 0.76, -0.05)).normalized()
        ch_r = ch_fwd.cross(Vector((0.0, 0.0, 1.0))).normalized()
        ch_u = ch_r.cross(ch_fwd).normalized()
        ch_rot = Matrix(((ch_fwd.x, ch_r.x, ch_u.x, 0), (ch_fwd.y, ch_r.y, ch_u.y, 0), (ch_fwd.z, ch_r.z, ch_u.z, 0), (0, 0, 0, 1)))
        bm_ch = bmesh.new()
        bmesh.ops.create_uvsphere(bm_ch, u_segments=12, v_segments=8, radius=1.0)
        bmesh.ops.transform(bm_ch, matrix=Matrix.Translation(ch_pos) @ ch_rot @ Matrix.Diagonal((0.012, 0.032, 0.020, 1.0)), verts=bm_ch.verts)
        body_parts.append(create_mesh_object(f"{prefix}_Cheek{side_label}", bm_ch, mat_cheek))

    for f_idx, sign_y in enumerate((-1.0, 1.0)):
        ankle = Vector((0.005, sign_y * 0.052, -0.164))
        foot_base = ankle + Vector((0.0, 0.0, -0.024))
        body_parts.append(make_tube_capsule(f"{prefix}_Ank{f_idx}", [tuple(ankle + Vector((0, 0, 0.012))), tuple(foot_base)], [0.014, 0.012], 8, 2, mat_beak))
        for t_idx, dy_toe in enumerate((-0.016, 0.0, 0.016)):
            body_parts.append(make_tube_capsule(f"{prefix}_Toe{f_idx}_{t_idx}", [tuple(foot_base), tuple(foot_base + Vector((-0.028, dy_toe, -0.008)))], [0.011, 0.009], 8, 2, mat_beak))

    tail_pivot = Vector((0.152, 0.0, 0.004))
    tail_center_parts = [make_feather_lobe(f"{prefix}_TailF0", Vector((0.150, 0.0, 0.006)), Vector((0.96, 0.0, 0.28)), Vector((0.0, 0.0, 1.0)), 0.120, 0.072, 0.036, mat_body, 0, 0.04, (14, 8))]
    tail_l_parts = [make_feather_lobe(f"{prefix}_TailF1", Vector((0.150, -0.026, -0.004)), Vector((0.93, -0.32, 0.14)), Vector((0.0, 0.0, 1.0)), 0.106, 0.064, 0.032, mat_body, 0, 0.04, (12, 8))]
    tail_r_parts = [make_feather_lobe(f"{prefix}_TailF2", Vector((0.150, 0.026, -0.004)), Vector((0.93, 0.32, 0.14)), Vector((0.0, 0.0, 1.0)), 0.106, 0.064, 0.032, mat_body, 0, 0.04, (12, 8))]

    wing_pivots: dict[str, Vector] = {}
    wing_tip_pivots: dict[str, Vector] = {}
    wing_all_map: dict[str, list[bpy.types.Object]] = {}
    for wing_name, sign_y in (("WingL", -1.0), ("WingR", 1.0)):
        shoulder = Vector((0.010, sign_y * 0.148, 0.024))
        tip_piv = shoulder + Vector((0.016, sign_y * 0.066, 0.032))
        wing_pivots[wing_name] = shoulder
        wing_tip_pivots[f"{wing_name}Tip"] = tip_piv
        palm = make_feather_lobe(f"{wing_name}_Palm", shoulder + Vector((-0.014, -sign_y * 0.012, -0.006)), Vector((0.20, sign_y * 0.85, 0.48)), Vector((0.0, 0.0, 1.0)), 0.150, 0.128, 0.056, mat_wing, 0, 0.04, (14, 8))
        w_parts = [palm]
        for idx, (off, d, l, w, th) in enumerate([
            (Vector((-0.016, sign_y * 0.012, 0.010)), Vector((0.08, sign_y * 0.80, 0.60)), 0.176, 0.074, 0.040),
            (Vector((0.004, sign_y * 0.016, 0.004)), Vector((0.26, sign_y * 0.84, 0.48)), 0.170, 0.072, 0.038),
            (Vector((0.022, sign_y * 0.016, -0.006)), Vector((0.44, sign_y * 0.82, 0.36)), 0.154, 0.068, 0.035),
            (Vector((0.036, sign_y * 0.012, -0.016)), Vector((0.62, sign_y * 0.76, 0.20)), 0.130, 0.062, 0.032),
        ]):
            w_parts.append(make_feather_lobe(f"{wing_name}_P{idx}", shoulder + off, d, Vector((0.0, 0.0, 1.0)), l, w, th, mat_wing, 0, 0.05, (12, 8)))
        for wp in w_parts:
            paint_mesh_color(
                wp,
                lambda co, _n, sh=shoulder.copy(): (
                    0.88 + 0.12 * smoothstep(0.02, 0.19, (co - sh).length),
                    0.86 + 0.14 * smoothstep(0.02, 0.19, (co - sh).length),
                    0.84 + 0.14 * smoothstep(0.02, 0.19, (co - sh).length),
                    1.0,
                ),
            )
        wing_all_map[wing_name] = w_parts

    def make_wing_weight(wn: str, sh: Vector):
        tn = f"{wn}Tip"
        def _w(co: Vector) -> list[tuple[str, float]]:
            w_tip = smoothstep(0.045, 0.145, (co - sh).length)
            return [(wn, 1.0 - w_tip), (tn, w_tip)]
        return _w

    arm_obj = build_armature(
        f"{prefix}Armature",
        [
            ("Root", None, (0.0, 0.0, 0.0), 0.10),
            ("Body", "Root", (0.0, 0.0, 0.0), 0.14),
            ("Tuft", "Body", tuple(tuft_pivot), 0.06),
            ("BeakLower", "Body", tuple(beak_lower_pivot), 0.05),
            ("WingL", "Body", tuple(wing_pivots["WingL"]), 0.08),
            ("WingLTip", "WingL", tuple(wing_tip_pivots["WingLTip"]), 0.08),
            ("WingR", "Body", tuple(wing_pivots["WingR"]), 0.08),
            ("WingRTip", "WingR", tuple(wing_tip_pivots["WingRTip"]), 0.08),
            ("Tail", "Body", tuple(tail_pivot), 0.08),
            ("TailL", "Tail", (0.150, -0.026, -0.004), 0.06),
            ("TailR", "Tail", (0.150, 0.026, -0.004), 0.06),
        ],
    )
    mesh_obj = merge_and_rig_parts(
        f"{prefix}Mesh",
        arm_obj,
        [
            ("Body", body_parts),
            ("Tuft", tuft_parts),
            ("BeakLower", beak_lower_parts),
            (make_wing_weight("WingL", wing_pivots["WingL"]), wing_all_map["WingL"]),
            (make_wing_weight("WingR", wing_pivots["WingR"]), wing_all_map["WingR"]),
            ("Tail", tail_center_parts),
            ("TailL", tail_l_parts),
            ("TailR", tail_r_parts),
        ],
        preserve_vertex_color=True,
    )

    # 1. Fly (16f / 0.53s) — Wonder 35% snappy downstroke / 65% buoyant glide-recovery + bouncy Tuft!
    def anim_fly(arm: bpy.types.Object, p: float, _f: int) -> None:
        # Smooth asymmetric Wonder flap warp: 0..0.35 fast power downstroke, 0.35..1.0 buoyant recovery!
        p_mod = p % 1.0
        if p_mod < 0.35:
            u = 0.5 * (p_mod / 0.35)
        else:
            u = 0.5 + 0.5 * ((p_mod - 0.35) / 0.65)
        th = 2.0 * math.pi * u
        flap = math.cos(th)            # +1 top -> -1 snappy bottom at p=0.35 -> +1 smooth glide up!
        tip_lag = math.cos(th - 0.90)
        lift = -math.sin(th - 0.35)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, 0.064 * lift, 0.0))
        pb["Body"].rotation_euler = Euler((0.0, 0.0, math.radians(13.0 * math.sin(th - 0.45))), "XYZ")
        pb["Body"].scale = Vector((1.0 - 0.045 * lift, 1.0 + 0.055 * lift, 1.0 - 0.045 * lift))
        wing_deg = 58.0 * flap + 6.0
        tip_deg = 44.0 * tip_lag
        pb["WingL"].rotation_euler = Euler((math.radians(-wing_deg), math.radians(18.0 * math.sin(th)), math.radians(9.0 * flap)), "XYZ")
        pb["WingLTip"].rotation_euler = Euler((math.radians(-tip_deg), math.radians(12.0 * math.sin(th - 0.90)), 0.0), "XYZ")
        pb["WingR"].rotation_euler = Euler((math.radians(wing_deg), math.radians(-18.0 * math.sin(th)), math.radians(9.0 * flap)), "XYZ")
        pb["WingRTip"].rotation_euler = Euler((math.radians(tip_deg), math.radians(-12.0 * math.sin(th - 0.90)), 0.0), "XYZ")
        pb["Tuft"].rotation_euler = Euler((0.0, 0.0, math.radians(-18.0 * math.sin(th - 0.95))), "XYZ")
        pb["Tail"].rotation_euler = Euler((0.0, 0.0, math.radians(-26.0 * math.sin(th - 0.70))), "XYZ")
        fan = 20.0 * (0.5 + 0.5 * math.sin(th - 0.4))
        pb["TailL"].rotation_euler = Euler((0.0, math.radians(-fan), 0.0), "XYZ")
        pb["TailR"].rotation_euler = Euler((0.0, math.radians(fan), 0.0), "XYZ")

    # 2. Chirp (18f / 0.60s) — Melodic Wonder head-tilt + puffed chest + BeakLower chirps + Tuft bounce!
    def anim_chirp(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        chirp = max(0.0, math.sin(2.0 * th))
        tilt = math.sin(th)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, 0.036 * chirp, 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(11.0 * tilt), math.radians(14.0 * tilt), math.radians(-16.0 * chirp)), "XYZ")
        pb["Body"].scale = Vector((1.0 + 0.06 * chirp, 1.0 + 0.07 * chirp, 1.0 + 0.06 * chirp))
        pb["BeakLower"].rotation_euler = Euler((0.0, 0.0, math.radians(40.0 * chirp)), "XYZ")
        pb["Tuft"].rotation_euler = Euler((math.radians(10.0 * tilt), 0.0, math.radians(22.0 * chirp)), "XYZ")
        fl = 34.0 * math.sin(4.0 * th)
        pb["WingL"].rotation_euler = Euler((math.radians(-fl), 0.0, 0.0), "XYZ")
        pb["WingR"].rotation_euler = Euler((math.radians(fl), 0.0, 0.0), "XYZ")
        pb["Tail"].rotation_euler = Euler((0.0, 0.0, math.radians(18.0 * chirp)), "XYZ")

    # 3. Dive (20f / 0.67s) — Streamlined tucked-wing swoop dive + swept Tuft!
    def anim_dive(arm: bpy.types.Object, p: float, _f: int) -> None:
        s = math.sin(2.0 * math.pi * p)
        pb = arm.pose.bones
        pb["Body"].rotation_euler = Euler((math.radians(6.0 * s), 0.0, math.radians(32.0 + 4.0 * s)), "XYZ")
        pb["Body"].scale = Vector((1.08, 0.94, 0.94))
        pb["Tuft"].rotation_euler = Euler((0.0, 0.0, math.radians(-20.0 + 4.0 * s)), "XYZ")
        pb["WingL"].rotation_euler = Euler((math.radians(-22.0 + 6.0 * s), math.radians(48.0), 0.0), "XYZ")
        pb["WingLTip"].rotation_euler = Euler((math.radians(-16.0), math.radians(18.0), 0.0), "XYZ")
        pb["WingR"].rotation_euler = Euler((math.radians(22.0 - 6.0 * s), math.radians(-48.0), 0.0), "XYZ")
        pb["WingRTip"].rotation_euler = Euler((math.radians(16.0), math.radians(-18.0), 0.0), "XYZ")
        pb["Tail"].rotation_euler = Euler((0.0, 0.0, math.radians(-12.0 + 5.0 * s)), "XYZ")

    # 4. Defeat (24f / 0.80s) — Comic stomp-tumble spin + flailing wings + shocked beak!
    def anim_defeat(arm: bpy.types.Object, p: float, _f: int) -> None:
        pb = arm.pose.bones
        spin = 2.0 * math.pi * p
        fl = math.sin(6.0 * math.pi * p)
        pb["Body"].rotation_euler = Euler((math.radians(18.0 * fl), math.radians(24.0 * p), spin), "XYZ")
        pb["Body"].scale = Vector((1.12, 0.84, 1.12))
        pb["Tuft"].rotation_euler = Euler((math.radians(22.0 * fl), 0.0, math.radians(28.0)), "XYZ")
        pb["BeakLower"].rotation_euler = Euler((0.0, 0.0, math.radians(42.0)), "XYZ")
        pb["WingL"].rotation_euler = Euler((math.radians(-62.0 * fl), 0.0, 0.0), "XYZ")
        pb["WingR"].rotation_euler = Euler((math.radians(62.0 * fl), 0.0, 0.0), "XYZ")

    bake_nla_clip(arm_obj, "Fly", 16, anim_fly)
    bake_nla_clip(arm_obj, "Chirp", 18, anim_chirp)
    bake_nla_clip(arm_obj, "Dive", 20, anim_dive)
    bake_nla_clip(arm_obj, "Defeat", 24, anim_defeat, looping=False)

    mat_bird_unified = make_material(f"{prefix}_VinylUnified", "#FFFFFF", roughness=0.22, coat=0.65, coat_roughness=0.06)
    consolidate_materials_vc(mesh_obj, mat_bird_unified, keep_names=("EyeCatch",))

    return export_glb_draco(OUT_DIR / filename, include_vertex_color=True, include_morph=False)


# ---------------------------------------------------------------------------
# 4. FISH & FASTER FISH — Right-Sized S-Curve Tail, 3 Clips (Swim/Breach/ApexFlip)
# ---------------------------------------------------------------------------
def build_fish(
    filename: str,
    prefix: str,
    body_hex: str,
    belly_hex: str,
    fin_hex: str = "#FF9E2C",
    is_faster: bool = False,
) -> dict:
    clear_scene()

    mat_body = make_material(f"{prefix}_Body", body_hex, roughness=0.22, coat=0.56, coat_roughness=0.06)
    mat_belly = make_material(f"{prefix}_Belly", belly_hex, roughness=0.24, coat=0.50, coat_roughness=0.07)
    mat_fin = make_material(f"{prefix}_Fin", fin_hex, roughness=0.22, coat=0.52, coat_roughness=0.06)
    mat_brow = make_material(f"{prefix}_Brow", "#123C8A" if is_faster else "#4C1D8C", roughness=0.26, coat=0.45, coat_roughness=0.08)
    mat_mouth = make_material(f"{prefix}_Mouth", "#241226", roughness=0.65, coat=0.05)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.06, coat=0.88, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.03, coat=0.95, coat_roughness=0.02, emission_strength=0.60)

    body_parts: list[bpy.types.Object] = []

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=30, v_segments=18, radius=1.0)
    for v in bm.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        t_rear = max(0.0, nx)
        pinch = 1.0 - 0.54 * (t_rear ** 1.85)
        front_round = 1.0 + 0.05 * max(0.0, -nx) * (1.0 - abs(nz))
        x = -0.054 + nx * 0.244
        y = ny * 0.156 * pinch * front_round
        z = nz * 0.182 * pinch * front_round
        if -0.06 < nx < 0.78 and abs(ny) > 0.30 and abs(nz) < 0.80:
            fade = (
                min(1.0, (nx + 0.06) / 0.14)
                * min(1.0, (0.78 - nx) / 0.18)
                * min(1.0, (abs(ny) - 0.30) / 0.22)
                * min(1.0, (0.80 - abs(nz)) / 0.18)
            )
            row = nz * 6.0
            col = nx * 7.0 + (0.5 if int(math.floor(row)) % 2 else 0.0)
            scallop = math.sin(math.pi * (col % 1.0)) * math.sin(math.pi * (row % 1.0))
            y += math.copysign(0.0085 * fade * (scallop ** 1.25), ny)
        v.co = Vector((x, y, z))
    torso_obj = create_mesh_object(f"{prefix}_Torso", bm, mat_body)
    # Iridescent dorsal-to-belly COLOR_0 shimmer!
    paint_mesh_color(
        torso_obj,
        lambda co, _n: (
            0.80 + 0.20 * smoothstep(-0.14, 0.16, co.z),
            0.82 + 0.18 * smoothstep(-0.14, 0.16, co.z),
            0.90 + 0.10 * smoothstep(-0.14, 0.16, co.z),
            1.0,
        ),
    )
    body_parts.append(torso_obj)
    belly_obj = make_uv_sphere(f"{prefix}_BellyPatch", (0.154, 0.116, 0.092), (-0.060, 0.0, -0.090), u_segs=18, v_segs=12, mat=mat_belly)
    paint_mesh_color(belly_obj, lambda co, _n: (0.88 + 0.12 * smoothstep(-0.17, 0.0, co.z), 0.90 + 0.10 * smoothstep(-0.17, 0.0, co.z), 0.96, 1.0))
    body_parts.append(belly_obj)

    bm_lip = bmesh.new()
    n_maj, n_min = 18, 10
    lip_c = Vector((-0.290, 0.0, -0.026))
    lip_rings = []
    for i in range(n_maj):
        a = 2.0 * math.pi * i / n_maj
        out = Vector((0.0, math.cos(a), math.sin(a))).normalized()
        fwd = Vector((-1.0, 0.0, 0.0))
        lip_rings.append([
            bm_lip.verts.new(lip_c + Vector((0.0, 0.052 * math.cos(a), 0.039 * math.sin(a))) + out * (0.027 * math.cos(2.0 * math.pi * j / n_min)) + fwd * (0.031 * math.sin(2.0 * math.pi * j / n_min)))
            for j in range(n_min)
        ])
    for i in range(n_maj):
        inext = (i + 1) % n_maj
        for j in range(n_min):
            jnext = (j + 1) % n_min
            bm_lip.faces.new((lip_rings[i][j], lip_rings[inext][j], lip_rings[inext][jnext], lip_rings[i][jnext]))
    lips_obj = create_mesh_object(f"{prefix}_Lips", bm_lip, mat_fin)
    paint_mesh_color(lips_obj, lambda co, _n: (1.0, 0.94 + 0.06 * smoothstep(-0.07, 0.03, co.z), 0.86, 1.0))
    body_parts.append(lips_obj)
    body_parts.append(make_uv_sphere(f"{prefix}_Mouth", (0.034, 0.046, 0.034), (-0.272, 0.0, -0.026), u_segs=12, v_segs=8, mat=mat_mouth))

    fish_eye_centers: dict[str, Vector] = {}
    for side_label, sign_y in (("L", -1.0), ("R", 1.0)):
        eye_pos = Vector((-0.160, sign_y * 0.114, 0.038))
        fish_eye_centers[side_label] = eye_pos.copy()
        fwd = Vector((-0.55, sign_y * 0.82, 0.14)).normalized()
        body_parts.extend(
            make_eye_parts(
                f"{prefix}_Eye{side_label}",
                eye_pos, fwd, Vector((0.0, 0.0, 1.0)),
                0.056, 0.058, 0.034, 0.60, sign_y * 0.004, -0.002, -0.010, 0.015,
                mat_white, mat_pupil, mat_catch, dual_catchlight=True,
            )
        )
        # Cheeky brow arc perched over each fish eye (sleeker fierce slant on faster_fish!)
        if is_faster:
            fb_pts = [
                (-0.205, sign_y * 0.098, 0.088),
                (-0.156, sign_y * 0.124, 0.104),
                (-0.104, sign_y * 0.130, 0.118),
            ]
        else:
            fb_pts = [
                (-0.198, sign_y * 0.100, 0.096),
                (-0.156, sign_y * 0.126, 0.108),
                (-0.114, sign_y * 0.132, 0.098),
            ]
        body_parts.append(make_tube_capsule(f"{prefix}_Brow{side_label}", fb_pts, [0.010, 0.013, 0.009], rings=8, cap_rings=2, mat=mat_brow))

    def _paint_fin_tip(fobj: bpy.types.Object, org: Vector, reach: float) -> bpy.types.Object:
        return paint_mesh_color(
            fobj,
            lambda co, _n, o=org.copy(), r=reach: (
                0.86 + 0.14 * smoothstep(0.01, r, (co - o).length),
                0.76 + 0.24 * smoothstep(0.01, r, (co - o).length),
                0.68 + 0.28 * smoothstep(0.01, r, (co - o).length),
                1.0,
            ),
        )

    dorsal_web = make_uv_sphere(f"{prefix}_DorsalWeb", (0.102, 0.024, 0.062 if is_faster else 0.056), (0.005, 0.0, 0.178), (0.0, 0.20, 0.0), 14, 10, mat_fin)
    _paint_fin_tip(dorsal_web, Vector((0.0, 0.0, 0.14)), 0.10)
    body_parts.append(dorsal_web)

    if is_faster:
        # Taller swept tri-spike dorsal fin for instant silhouette recognition!
        dorsal_specs = [
            (Vector((-0.072, 0.0, 0.152)), Vector((0.36, 0.0, 0.93)), 0.165, 0.064, 0.032),
            (Vector((-0.012, 0.0, 0.154)), Vector((0.52, 0.0, 0.85)), 0.172, 0.062, 0.030),
            (Vector((0.048, 0.0, 0.138)), Vector((0.68, 0.0, 0.73)), 0.142, 0.056, 0.028),
        ]
    else:
        dorsal_specs = [
            (Vector((-0.060, 0.0, 0.152)), Vector((0.28, 0.0, 0.96)), 0.100, 0.074, 0.038),
            (Vector((-0.018, 0.0, 0.154)), Vector((0.46, 0.0, 0.89)), 0.106, 0.074, 0.036),
            (Vector((0.022, 0.0, 0.144)), Vector((0.62, 0.0, 0.78)), 0.096, 0.068, 0.034),
            (Vector((0.060, 0.0, 0.126)), Vector((0.76, 0.0, 0.65)), 0.080, 0.060, 0.030),
        ]
    for idx, (org, d, l, w, th) in enumerate(dorsal_specs):
        body_parts.append(_paint_fin_tip(make_feather_lobe(f"{prefix}_Dorsal{idx}", org, d, Vector((0.0, 1.0, 0.0)), l, w, th, mat_fin, 0, 0.02, (10, 6)), org, l))

    for p_idx, sign_y in enumerate((-1.0, 1.0)):
        po = Vector((-0.030, sign_y * 0.044, -0.158))
        body_parts.append(_paint_fin_tip(make_feather_lobe(f"{prefix}_Pelvic{p_idx}", po, Vector((0.55, sign_y * 0.35, -0.75)), Vector((1.0, 0.0, 0.0)), 0.070, 0.050, 0.028, mat_fin, 0, 0.02, (10, 6)), po, 0.07))

    fin_pivots: dict[str, Vector] = {}
    fin_parts_map: dict[str, list[bpy.types.Object]] = {}
    for fin_name, sign_y in (("FinL", -1.0), ("FinR", 1.0)):
        pec_origin = Vector((-0.036, sign_y * 0.136, -0.045))
        fin_pivots[fin_name] = pec_origin
        fin_parts_map[fin_name] = [
            _paint_fin_tip(make_feather_lobe(f"{fin_name}_{idx}", pec_origin, d, Vector((0.0, 0.0, 1.0)), l, w, th, mat_fin, 0, 0.02, (10, 6)), pec_origin, l)
            for idx, (d, l, w, th) in enumerate([
                (Vector((0.76, sign_y * 0.56, 0.24)), 0.102, 0.060, 0.032),
                (Vector((0.82, sign_y * 0.52, -0.02)), 0.106, 0.062, 0.032),
                (Vector((0.78, sign_y * 0.48, -0.28)), 0.092, 0.056, 0.030),
            ])
        ]

    tail_pivot = Vector((0.172, 0.0, 0.0))
    tail_tip_pivot = Vector((0.232, 0.0, 0.0))
    tail_base_parts = [_paint_fin_tip(make_uv_sphere(f"{prefix}_TailWeb", (0.070, 0.025, 0.058), tuple(tail_pivot + Vector((0.044, 0.0, 0.0))), u_segs=14, v_segs=10, mat=mat_fin), tail_pivot, 0.11)]
    tail_tip_parts = [
        _paint_fin_tip(make_feather_lobe(f"{prefix}_TailRay{idx}", tail_pivot + off, d, Vector((0.0, 1.0, 0.0)), l, w, th, mat_fin, 0, 0.0, (10, 6)), tail_pivot, l)
        for idx, (off, d, l, w, th) in enumerate([
            (Vector((0.0, 0.0, 0.010)), Vector((0.76, 0.0, 0.65)), 0.188, 0.084, 0.038),
            (Vector((0.0, 0.0, 0.005)), Vector((0.88, 0.0, 0.44)), 0.174, 0.078, 0.036),
            (Vector((0.0, 0.0, 0.002)), Vector((0.97, 0.0, 0.22)), 0.134, 0.070, 0.034),
            (Vector((0.0, 0.0, -0.002)), Vector((0.97, 0.0, -0.22)), 0.134, 0.070, 0.034),
            (Vector((0.0, 0.0, -0.005)), Vector((0.88, 0.0, -0.44)), 0.174, 0.078, 0.036),
            (Vector((0.0, 0.0, -0.010)), Vector((0.76, 0.0, -0.65)), 0.188, 0.084, 0.038),
        ])
    ]

    arm_obj = build_armature(
        f"{prefix}Armature",
        [
            ("Root", None, (0.0, 0.0, 0.0), 0.10),
            ("Body", "Root", (0.0, 0.0, 0.0), 0.14),
            ("Tail", "Body", tuple(tail_pivot), 0.08),
            ("TailTip", "Tail", tuple(tail_tip_pivot), 0.08),
            ("FinL", "Body", tuple(fin_pivots["FinL"]), 0.08),
            ("FinR", "Body", tuple(fin_pivots["FinR"]), 0.08),
        ],
    )
    # Smooth organic S-curve weight blend from rear peduncle -> Tail -> TailTip!
    def body_tail_weight(co: Vector) -> list[tuple[str, float]]:
        w_tail = smoothstep(0.095, 0.205, co.x) * 0.62
        return [("Body", 1.0 - w_tail), ("Tail", w_tail)]

    def tail_ray_weight(co: Vector) -> list[tuple[str, float]]:
        w_tip = smoothstep(0.185, 0.305, co.x)
        return [("Tail", 1.0 - w_tip), ("TailTip", w_tip)]

    tag_map: dict[str, list[int]] = {}
    mesh_obj = merge_and_rig_parts(
        f"{prefix}Mesh",
        arm_obj,
        [
            (body_tail_weight, body_parts),
            ("Tail", tail_base_parts),
            (tail_ray_weight, tail_tip_parts),
            ("FinL", fin_parts_map["FinL"]),
            ("FinR", fin_parts_map["FinR"]),
        ],
        preserve_vertex_color=True,
        tag_map_out=tag_map,
    )

    # --- Author 2 Expressive Fish Morph Targets (`MouthGasp`, `EyeWide`) ---
    mesh_obj.shape_key_add(name="Basis", from_mix=False)
    base_coords = [v.co.copy() for v in mesh_obj.data.vertices]
    lip_v = set(tag_map.get(f"{prefix}_Lips", [])) | set(tag_map.get(f"{prefix}_Mouth", []))
    eye_l_v = {vi for k, idxs in tag_map.items() if k.startswith(f"{prefix}_EyeL") for vi in idxs}
    eye_r_v = {vi for k, idxs in tag_map.items() if k.startswith(f"{prefix}_EyeR") for vi in idxs}

    # 1. MouthGasp: wide startled "O" gasp puckered forward at Breach / ApexFlip!
    sk_gasp = mesh_obj.shape_key_add(name="MouthGasp", from_mix=False)
    for vi in lip_v:
        d = base_coords[vi] - lip_c
        sk_gasp.data[vi].co = lip_c + Vector((d.x * 1.18 - 0.018, d.y * 1.24, d.z * 1.56))

    # 2. EyeWide: startled popping Wonder eyes!
    sk_eyew = mesh_obj.shape_key_add(name="EyeWide", from_mix=False)
    for side_label, eset in (("L", eye_l_v), ("R", eye_r_v)):
        ec = fish_eye_centers[side_label]
        sign_y = -1.0 if side_label == "L" else 1.0
        for vi in eset:
            d = base_coords[vi] - ec
            sk_eyew.data[vi].co = ec + Vector((d.x * 1.20 - 0.004, d.y * 1.24 + sign_y * 0.008, d.z * 1.24))

    # 1. Swim (18f / 0.60s) — Clean neutral horizontal S-curve swim loop
    def anim_swim(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s, c = math.sin(th), math.cos(th)
        pb = arm.pose.bones
        pb["Body"].location = Vector((0.0, 0.018 * math.sin(2.0 * th), 0.0))
        pb["Body"].rotation_euler = Euler((math.radians(5.5 * s), math.radians(-10.5 * s), math.radians(3.5 * c)), "XYZ")
        pb["Tail"].rotation_euler = Euler((0.0, math.radians(34.0 * math.sin(th - 0.50)), 0.0), "XYZ")
        pb["TailTip"].rotation_euler = Euler((0.0, math.radians(38.0 * math.sin(th - 1.30)), 0.0), "XYZ")
        pb["FinL"].rotation_euler = Euler((math.radians(22.0 * math.cos(th - 0.3)), math.radians(24.0 * s), 0.0), "XYZ")
        pb["FinR"].rotation_euler = Euler((math.radians(-22.0 * math.cos(th - 0.3)), math.radians(24.0 * s), 0.0), "XYZ")

    # 2. Breach (20f / 0.67s) — Crisp bouncy breach burst, vigorous S-curve tail whip & flared fins!
    # Designed to complement ballistic node pitch in-game (modest dynamic body arch, never over-pitched!)
    def anim_breach(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 4.0 * math.pi * p  # vigorous double-beat S-curve thruster
        s = math.sin(th)
        arch = math.sin(p * math.pi)
        burst = math.exp(-2.8 * p)
        stretch = 1.0 + 0.11 * burst - 0.04 * math.sin(2.0 * math.pi * p)
        s_yz = 1.0 / math.sqrt(stretch)
        flare = smoothstep(0.08, 0.38, p) * (1.0 - 0.25 * smoothstep(0.75, 1.0, p))
        pb = arm.pose.bones

        pb["Body"].location = Vector((0.0, 0.026 * arch, 0.0))
        pb["Body"].rotation_euler = Euler((
            math.radians(10.0 * s + 8.0 * arch),
            math.radians(-14.0 * s),
            math.radians(-14.0 * arch + 5.0 * math.sin(2.0 * math.pi * p)),
        ), "XYZ")
        pb["Body"].scale = Vector((stretch, s_yz, s_yz))
        # Vigorous S-curve horizontal whip + joyful upward crescent tail arch!
        pb["Tail"].rotation_euler = Euler((
            0.0,
            math.radians(46.0 * math.sin(th - 0.42)),
            math.radians(18.0 * arch),
        ), "XYZ")
        pb["TailTip"].rotation_euler = Euler((
            0.0,
            math.radians(52.0 * math.sin(th - 1.15)),
            math.radians(20.0 * arch),
        ), "XYZ")
        # Pectoral fins flare wide & flutter proudly during breach!
        fin_flutter = 10.0 * math.sin(th - 0.25)
        pb["FinL"].rotation_euler = Euler((math.radians(36.0 * flare + fin_flutter), math.radians(-28.0 * flare), 0.0), "XYZ")
        pb["FinR"].rotation_euler = Euler((math.radians(-36.0 * flare - fin_flutter), math.radians(28.0 * flare), 0.0), "XYZ")

    # 3. ApexFlip (24f / 0.80s) — Joyful mid-air crescent arch, S-whip flourish & wide gliding fins!
    def anim_apex_flip(arm: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        arch = math.sin(p * math.pi)
        pitch_accent = -14.0 + 32.0 * smoothstep(0.0, 1.0, p)  # smooth -14 deg -> +18 deg nose-over accent
        sy = 1.0 + 0.065 * arch
        sxz = 1.0 / math.sqrt(sy)
        pb = arm.pose.bones

        pb["Body"].location = Vector((0.0, 0.044 * arch, 0.0))
        pb["Body"].rotation_euler = Euler((
            math.radians(22.0 * arch),
            math.radians(18.0 * math.sin(th)),
            math.radians(pitch_accent),
        ), "XYZ")
        pb["Body"].scale = Vector((sxz, sy, sxz))
        # Expressive banana-curve dorsal arch + snappy mid-air S-whip
        pb["Tail"].rotation_euler = Euler((
            0.0,
            math.radians(40.0 * math.sin(2.0 * th - 0.35)),
            math.radians(-26.0 * arch),
        ), "XYZ")
        pb["TailTip"].rotation_euler = Euler((
            0.0,
            math.radians(46.0 * math.sin(2.0 * th - 1.10)),
            math.radians(-28.0 * arch),
        ), "XYZ")
        pb["FinL"].rotation_euler = Euler((math.radians(42.0 * arch + 8.0 * math.cos(2.0 * th)), math.radians(-22.0 * arch), 0.0), "XYZ")
        pb["FinR"].rotation_euler = Euler((math.radians(-42.0 * arch - 8.0 * math.cos(2.0 * th)), math.radians(22.0 * arch), 0.0), "XYZ")

    def morph_fish_breach(w: dict[str, float], p: float, _f: int) -> None:
        gasp = math.sin(min(1.0, p / 0.85) * math.pi)
        w["MouthGasp"] = 0.90 * gasp
        w["EyeWide"] = 0.80 * gasp

    def morph_fish_apex(w: dict[str, float], p: float, _f: int) -> None:
        arch = math.sin(p * math.pi)
        w["MouthGasp"] = 1.0 * arch
        w["EyeWide"] = 0.95 * arch

    bake_nla_clip(arm_obj, "Swim", 18, anim_swim)
    bake_nla_clip(arm_obj, "Breach", 20, anim_breach, morph_obj=mesh_obj, eval_morph_fn=morph_fish_breach)
    bake_nla_clip(arm_obj, "ApexFlip", 24, anim_apex_flip, morph_obj=mesh_obj, eval_morph_fn=morph_fish_apex)

    mat_fish_unified = make_material(f"{prefix}_VinylUnified", "#FFFFFF", roughness=0.16, coat=0.80, coat_roughness=0.04)
    consolidate_materials_vc(mesh_obj, mat_fish_unified, keep_names=("EyeCatch",))

    return export_glb_draco(OUT_DIR / filename, include_vertex_color=True, include_morph=True)


# ---------------------------------------------------------------------------
# 5. COIN (`coin.glb`) — De-Skinned Rigid Node TRS `Spin`, 24K Studio Gold
# ---------------------------------------------------------------------------
def build_coin() -> dict:
    clear_scene()
    root = bpy.data.objects.new("CoinRoot", None)
    bpy.context.collection.objects.link(root)

    mat_gold = make_material("CoinGold", "#FFD136", roughness=0.14, metallic=0.92, coat=0.38, coat_roughness=0.06)

    n_seg = 24
    R_OUT = 0.230
    PW, PH = 0.038, 0.062

    def stadium_point(angle: float, half_w: float, half_straight_h: float) -> tuple[float, float]:
        c, s = math.cos(angle), math.sin(angle)
        if abs(c) > 1e-6:
            t_line = half_w / abs(c)
            z_hit = s * t_line
            if abs(z_hit) <= half_straight_h:
                return (c * t_line, z_hit)
        zc = half_straight_h if s >= 0.0 else -half_straight_h
        b = -2.0 * s * zc
        c_term = zc * zc - half_w * half_w
        t_arc = (-b + math.sqrt(max(0.0, b * b - 4.0 * c_term))) * 0.5
        return (c * t_arc, s * t_arc)

    face_profile = [
        (0.0, PW * 0.50, PH * 0.50, 0.025, True),
        (0.0, PW * 0.82, PH * 0.84, 0.026, True),
        (0.0, PW * 0.88, PH * 0.90, 0.038, True),
        (0.0, PW * 0.96, PH * 0.97, 0.054, False),
        (0.0, PW * 1.03, PH * 1.03, 0.058, False),  # crisp raised specular inner bevel lip!
        (0.0, PW * 1.16, PH * 1.08, 0.056, False),
        (0.0, PW * 1.24, PH * 1.12, 0.045, False),
        (0.0, PW * 1.34, PH * 1.17, 0.034, False),
        (0.55, 0.134, 0.0, 0.033, False),
        (1.0, 0.158, 0.0, 0.033, False),
        (1.0, 0.166, 0.0, 0.042, False),
        (1.0, 0.174, 0.0, 0.056, False),
        (1.0, 0.184, 0.0, 0.062, False),
        (1.0, 0.204, 0.0, 0.062, False),
        (1.0, 0.219, 0.0, 0.056, False),
        (1.0, 0.228, 0.0, 0.043, False),
        (1.0, R_OUT, 0.0, 0.018, False),
    ]

    def eval_ring_xz(entry, angle: float) -> tuple[float, float]:
        blend, p1, p2, _, _ = entry
        if blend <= 0.0:
            return stadium_point(angle, p1, p2)
        if blend >= 1.0:
            return (p1 * math.cos(angle), p1 * math.sin(angle))
        px, pz = stadium_point(angle, PW * 1.55, PH * 1.24)
        cx, cz = p1 * math.cos(angle), p1 * math.sin(angle)
        return (px * (1.0 - blend) + cx * blend, pz * (1.0 - blend) + cz * blend)

    bm = bmesh.new()
    rings: list[tuple[list[bmesh.types.BMVert], bool]] = []
    front_pole = bm.verts.new(Vector((0.0, -0.022, 0.0)))
    for entry in face_profile:
        y = -entry[3]
        rings.append(([bm.verts.new(Vector((eval_ring_xz(entry, 2.0 * math.pi * i / n_seg)[0], y, eval_ring_xz(entry, 2.0 * math.pi * i / n_seg)[1]))) for i in range(n_seg)], entry[4]))
    eq_ring = [bm.verts.new(Vector((R_OUT * math.cos(2.0 * math.pi * i / n_seg), 0.0, R_OUT * math.sin(2.0 * math.pi * i / n_seg)))) for i in range(n_seg)]
    rings.append((eq_ring, False))
    for entry in reversed(face_profile):
        y = entry[3]
        rings.append(([bm.verts.new(Vector((eval_ring_xz(entry, 2.0 * math.pi * i / n_seg)[0], y, eval_ring_xz(entry, 2.0 * math.pi * i / n_seg)[1]))) for i in range(n_seg)], entry[4]))
    back_pole = bm.verts.new(Vector((0.0, 0.022, 0.0)))

    r_first, first_rec = rings[0]
    for i in range(n_seg):
        f = bm.faces.new((front_pole, r_first[i], r_first[(i + 1) % n_seg]))
        f.material_index = 1 if first_rec else 0
        f.smooth = True
    for r_idx in range(len(rings) - 1):
        r0, rec0 = rings[r_idx]
        r1, rec1 = rings[r_idx + 1]
        is_rec = rec0 and rec1
        for i in range(n_seg):
            inext = (i + 1) % n_seg
            f = bm.faces.new((r0[i], r1[i], r1[inext], r0[inext]))
            f.material_index = 1 if is_rec else 0
            f.smooth = True
    r_last, last_rec = rings[-1]
    for i in range(n_seg):
        f = bm.faces.new((r_last[i], back_pole, r_last[(i + 1) % n_seg]))
        f.material_index = 1 if last_rec else 0
        f.smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    coin_mesh = bpy.data.meshes.new("CoinMesh")
    bm.to_mesh(coin_mesh)
    bm.free()
    smooth_mesh(coin_mesh)
    coin_mesh.materials.append(mat_gold)
    # Bake subtle recessed inner-slot amber shade into COLOR_0 so all 21 coins draw in 1 InstancedMesh call!
    ca = coin_mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
    coin_mesh.color_attributes.active_color = ca
    for poly in coin_mesh.polygons:
        is_rec = poly.material_index == 1
        poly.material_index = 0
        col = (0.94, 0.84, 0.68, 1.0) if is_rec else (1.0, 1.0, 1.0, 1.0)
        for li in poly.loop_indices:
            ca.data[li].color = col
    coin_obj = bpy.data.objects.new("Coin", coin_mesh)
    bpy.context.collection.objects.link(coin_obj)
    coin_obj.parent = root

    # Pure non-skinned Object TRS `Spin` clip with Mario-Wonder shimmer-tilt glint wobble!
    def anim_spin(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.028 * math.sin(th)))
        obj.rotation_euler = Euler((math.radians(7.5 * math.sin(2.0 * th)), math.radians(5.5 * math.cos(2.0 * th)), th), "XYZ")

    bake_node_nla_clip(coin_obj, "Spin", 48, anim_spin)
    return export_glb_draco(OUT_DIR / "coin.glb", include_vertex_color=True, include_morph=False)


# ---------------------------------------------------------------------------
# 6 & 7. STARS (`star.glb`, `last_star.glb`) — Right-Sized De-Skinned `Float`
# ---------------------------------------------------------------------------
def make_rounded_star_contour(target_width: float, inner_ratio: float = 0.54, points: int = 5, chaikin_iters: int = 2) -> list[tuple[float, float]]:
    verts: list[tuple[float, float]] = []
    for i in range(points * 2):
        ang = math.pi * 0.5 + i * (math.pi / points)
        r = 1.0 if (i % 2 == 0) else inner_ratio
        verts.append((r * math.cos(ang), r * math.sin(ang)))
    for _ in range(chaikin_iters):
        nxt = []
        n = len(verts)
        for i in range(n):
            p0, p1 = verts[i], verts[(i + 1) % n]
            nxt.append((0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]))
            nxt.append((0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]))
        verts = nxt
    min_x = min(x for x, _ in verts)
    max_x = max(x for x, _ in verts)
    s = target_width / max(1e-6, max_x - min_x)
    return [(x * s, z * s) for x, z in verts]


def make_puffy_star_mesh(
    name: str,
    target_width: float,
    inner_ratio: float,
    half_thick: float,
    mat: bpy.types.Material,
    chaikin_iters: int = 2,
    ridge_strength: float = 0.0,
    subsurf: int = 0,
    t_steps: list[float] | None = None,
) -> bpy.types.Object:
    contour = make_rounded_star_contour(target_width, inner_ratio, 5, chaikin_iters)
    n_c = len(contour)
    ang_crest = [0.5 * (1.0 + math.cos(5.0 * (math.atan2(z, x) - math.pi * 0.5))) for x, z in contour]
    if t_steps is None:
        t_steps = [0.10, 0.28, 0.50, 0.72, 0.88, 0.96, 1.0]

    def y_profile(t: float, crest: float) -> float:
        if t >= 1.0:
            return 0.0
        base = (1.0 - (t ** 2.45)) ** 0.55
        ridge = ridge_strength * crest * (t * t) * math.sin(math.pi * t) * 2.2
        return half_thick * (base + ridge)

    bm = bmesh.new()
    rings = []
    front_pole = bm.verts.new(Vector((0.0, -half_thick, 0.0)))
    for t in t_steps[:-1]:
        rings.append([bm.verts.new(Vector((cx * t, -y_profile(t, ang_crest[i]), cz * t))) for i, (cx, cz) in enumerate(contour)])
    rings.append([bm.verts.new(Vector((cx, 0.0, cz))) for cx, cz in contour])
    for t in reversed(t_steps[:-1]):
        rings.append([bm.verts.new(Vector((cx * t, y_profile(t, ang_crest[i]), cz * t))) for i, (cx, cz) in enumerate(contour)])
    back_pole = bm.verts.new(Vector((0.0, half_thick, 0.0)))

    r0 = rings[0]
    for i in range(n_c):
        bm.faces.new((front_pole, r0[i], r0[(i + 1) % n_c]))
    for r_idx in range(len(rings) - 1):
        ra, rb = rings[r_idx], rings[r_idx + 1]
        for i in range(n_c):
            inext = (i + 1) % n_c
            bm.faces.new((ra[i], rb[i], rb[inext], ra[inext]))
    rl = rings[-1]
    for i in range(n_c):
        bm.faces.new((rl[i], back_pole, rl[(i + 1) % n_c]))

    return apply_subsurf(create_mesh_object(name, bm, mat), subsurf)


def build_star() -> dict:
    """Right-sized non-skinned (`skins=0`) Wonder glossy candy star w/ front & back eyes, COLOR_0 glow & heartbeat `Float`."""
    clear_scene()
    root = bpy.data.objects.new("StarRoot", None)
    bpy.context.collection.objects.link(root)

    mat_star = make_material("StarCandyBase", "#FFF8E4", roughness=0.18, metallic=0.0, coat=0.62, coat_roughness=0.05)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.05, coat=0.90, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.03, coat=0.95, coat_roughness=0.02, emission_strength=0.72)

    star_part = make_puffy_star_mesh(
        "StarPart", 0.480, 0.54, 0.086, mat_star,
        chaikin_iters=2, ridge_strength=0.09, subsurf=0,
        t_steps=[0.12, 0.36, 0.64, 0.88, 1.0],
    )
    # Warm golden-amber radial depth via COLOR_0 (tint-safe for yellow/green/red health stars!)
    paint_mesh_color(
        star_part,
        lambda co, _n: (
            1.0,
            0.90 + 0.10 * (1.0 - smoothstep(0.05, 0.24, math.hypot(co.x, co.z))),
            0.74 + 0.26 * (1.0 - smoothstep(0.05, 0.24, math.hypot(co.x, co.z))),
            1.0,
        ),
    )

    parts: list[bpy.types.Object] = [star_part]
    # Glossy Wonder vertical-oval cartoon eyes + dual catchlights on BOTH front (-Y) & back (+Y) faces!
    for face_name, sign_y in (("Front", -1.0), ("Back", 1.0)):
        fwd = Vector((0.0, sign_y, 0.0))
        for side_lbl, sx in (("L", -0.054), ("R", 0.054)):
            eye_c = Vector((sx, sign_y * 0.072, 0.016))
            parts.extend(
                make_eye_parts(
                    f"StarEye_{face_name}_{side_lbl}",
                    center=eye_c,
                    forward=fwd,
                    up_hint=Vector((0.0, 0.0, 1.0)),
                    width_r=0.025,
                    height_r=0.054,
                    depth_r=0.018,
                    pupil_scale=0.76,
                    pupil_shift_right=0.0,
                    pupil_shift_up=0.0,
                    catch_shift_right=0.005 * (-sign_y),
                    catch_shift_up=0.014,
                    mat_white=mat_white,
                    mat_pupil=mat_pupil,
                    mat_catch=mat_catch,
                    dual_catchlight=True,
                    sclera_segs=(10, 7),
                    pupil_segs=(8, 6),
                    catch_segs=(6, 4),
                )
            )

    star_obj = merge_parts_static("Star", parts, parent=root, preserve_vertex_color=True)

    def anim_float(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.038 * math.sin(th)))
        obj.rotation_euler = Euler((math.radians(4.5 * math.cos(th)), math.radians(-6.5 * math.sin(th)), math.radians(18.0 * math.sin(th))), "XYZ")
        # Bouncy Mario-Wonder squash-and-stretch heartbeat!
        sz = 1.0 + 0.055 * math.sin(2.0 * th)
        sxy = 1.0 / math.sqrt(sz)
        obj.scale = Vector((sxy, sxy, sz))

    mat_star_eyes = make_material("EyeGlossy", "#FFFFFF", roughness=0.08, coat=0.82, coat_roughness=0.03)
    consolidate_materials_vc(star_obj, mat_star_eyes, keep_names=("StarCandyBase", "EyeCatch"))
    bake_node_nla_clip(star_obj, "Float", 48, anim_float)
    return export_glb_draco(OUT_DIR / "star.glb", include_vertex_color=True, include_morph=False)


def build_last_star() -> dict:
    """Right-sized non-skinned (`skins=0`) radiant Wonder Goal Star w/ coral heart eyes, champagne-gold bezel & heartbeat `Float`."""
    clear_scene()
    root = bpy.data.objects.new("LastStarRoot", None)
    bpy.context.collection.objects.link(root)

    mat_gold_frame = make_material("LastStarGoldBorder", "#FFD84A", roughness=0.14, metallic=0.84, coat=0.55, coat_roughness=0.05)
    mat_coral = make_material("LastStarCoralInner", "#FF6E82", roughness=0.22, metallic=0.0, coat=0.58, coat_roughness=0.05)
    mat_gold_crest = make_material("LastStarGoldCrest", "#FFE158", roughness=0.14, metallic=0.86, coat=0.55, coat_roughness=0.05)
    mat_starlet = make_material("LastStarStarlet", "#FFE468", roughness=0.12, metallic=0.72, coat=0.70, coat_roughness=0.04, emission_strength=0.45)
    mat_ruby = make_material("LastStarRuby", "#FF2458", roughness=0.06, metallic=0.12, coat=0.92, coat_roughness=0.02, emission_strength=0.48)
    mat_turq = make_material("LastStarTurquoise", "#1CE8DC", roughness=0.06, metallic=0.12, coat=0.92, coat_roughness=0.02, emission_strength=0.48)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.05, coat=0.90, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.02, coat=0.98, coat_roughness=0.01, emission_strength=0.85)

    parts: list[bpy.types.Object] = []

    # 1. Thick beveled champagne-gold outer border (40 x 10 = 800 tris, crisp silhouette!)
    frame_contour = make_rounded_star_contour(0.660, 0.55, 5, chaikin_iters=2)
    n_c, n_tube = len(frame_contour), 10
    tube_r_xy, tube_r_y = 0.030, 0.072
    bm_frame = bmesh.new()
    frame_rings = []
    for i in range(n_c):
        p_prev = Vector((frame_contour[(i - 1) % n_c][0], 0.0, frame_contour[(i - 1) % n_c][1]))
        p_cur = Vector((frame_contour[i][0], 0.0, frame_contour[i][1]))
        p_next = Vector((frame_contour[(i + 1) % n_c][0], 0.0, frame_contour[(i + 1) % n_c][1]))
        tang = (p_next - p_prev).normalized()
        y_axis = Vector((0.0, 1.0, 0.0))
        out = tang.cross(y_axis).normalized()
        if out.dot(p_cur) < 0.0:
            out = -out
        ring = []
        for j in range(n_tube):
            phi = 2.0 * math.pi * j / n_tube
            cp, sp = math.cos(phi), math.sin(phi)
            c_bev = math.copysign(abs(cp) ** 0.80, cp)
            s_bev = math.copysign(abs(sp) ** 0.80, sp)
            ring.append(bm_frame.verts.new(p_cur + out * (tube_r_xy * c_bev) + y_axis * (tube_r_y * s_bev)))
        frame_rings.append(ring)
    for i in range(n_c):
        inext = (i + 1) % n_c
        for j in range(n_tube):
            jnext = (j + 1) % n_tube
            bm_frame.faces.new((frame_rings[i][j], frame_rings[inext][j], frame_rings[inext][jnext], frame_rings[i][jnext]))
    frame_obj = create_mesh_object("LastStarFrame", bm_frame, mat_gold_frame)
    paint_mesh_color(frame_obj, lambda co, _n: (1.0, 0.94 + 0.06 * smoothstep(-0.30, 0.30, co.z), 0.86 + 0.14 * smoothstep(-0.30, 0.30, co.z), 1.0))
    parts.append(frame_obj)

    # 2. Coral-pink inner star with warm radial COLOR_0 depth (~800 tris)
    coral_obj = make_puffy_star_mesh(
        "LastStarCoral", 0.648, 0.54, 0.080, mat_coral,
        chaikin_iters=2, ridge_strength=0.14, subsurf=0,
        t_steps=[0.12, 0.36, 0.64, 0.88, 1.0],
    )
    paint_mesh_color(
        coral_obj,
        lambda co, _n: (
            1.0,
            0.84 + 0.16 * (1.0 - smoothstep(0.06, 0.32, math.hypot(co.x, co.z))),
            0.86 + 0.14 * (1.0 - smoothstep(0.06, 0.32, math.hypot(co.x, co.z))),
            1.0,
        ),
    )
    parts.append(coral_obj)

    # 3. Embossed gold center crests + radiant glossy Wonder cartoon eyes on BOTH front & back!
    for side_name, sign_y, y_off in (("Front", -1.0, -0.068), ("Back", 1.0, 0.068)):
        crest = make_puffy_star_mesh(
            f"LastStarCrest{side_name}", 0.276, 0.49, 0.038, mat_gold_crest,
            chaikin_iters=1, ridge_strength=0.18, subsurf=0,
            t_steps=[0.18, 0.54, 0.86, 1.0],
        )
        crest.location.y = y_off
        parts.append(crest)
        fwd = Vector((0.0, sign_y, 0.0))
        for side_lbl, sx in (("L", -0.062), ("R", 0.062)):
            eye_c = Vector((sx, sign_y * 0.094, 0.018))
            parts.extend(
                make_eye_parts(
                    f"LastStarEye_{side_name}_{side_lbl}",
                    center=eye_c,
                    forward=fwd,
                    up_hint=Vector((0.0, 0.0, 1.0)),
                    width_r=0.028,
                    height_r=0.060,
                    depth_r=0.020,
                    pupil_scale=0.76,
                    pupil_shift_right=0.0,
                    pupil_shift_up=0.0,
                    catch_shift_right=0.006 * (-sign_y),
                    catch_shift_up=0.016,
                    mat_white=mat_white,
                    mat_pupil=mat_pupil,
                    mat_catch=mat_catch,
                    dual_catchlight=True,
                    sclera_segs=(10, 7),
                    pupil_segs=(8, 6),
                    catch_segs=(6, 4),
                )
            )
    # 4. Miniature 24K Gold Wonder Crown (5 rounded points + ruby/turquoise micro-gem studs!) perched atop the top star point!
    crown_base = Vector((0.022, 0.0, 0.348))
    crown_tilt = Euler((0.0, math.radians(-10.0), 0.0), "XYZ").to_matrix().to_4x4()
    crown_xf = Matrix.Translation(crown_base) @ crown_tilt

    # Gleaming crown band ring (16-seg beveled torus band)
    bm_cb = bmesh.new()
    n_cb, n_ct = 16, 7
    cb_r = 0.088
    cb_rings = []
    for i in range(n_cb):
        a = 2.0 * math.pi * i / n_cb
        ca, sa = math.cos(a), math.sin(a)
        rad_dir = Vector((ca, sa, 0.0))
        ring = []
        for j in range(n_ct):
            phi = 2.0 * math.pi * j / n_ct
            pt = Vector((ca * cb_r, sa * cb_r, 0.024)) + rad_dir * (0.017 * math.cos(phi)) + Vector((0.0, 0.0, 0.026 * math.sin(phi)))
            ring.append(bm_cb.verts.new(pt))
        cb_rings.append(ring)
    for i in range(n_cb):
        inext = (i + 1) % n_cb
        for j in range(n_ct):
            jnext = (j + 1) % n_ct
            bm_cb.faces.new((cb_rings[i][j], cb_rings[inext][j], cb_rings[inext][jnext], cb_rings[i][jnext]))
    bmesh.ops.transform(bm_cb, matrix=crown_xf, verts=bm_cb.verts)
    parts.append(create_mesh_object("LastStarCrownBand", bm_cb, mat_gold_frame))

    # 5 rounded royal crown points + gleaming top pearls + alternating ruby & turquoise micro-gems!
    for k in range(5):
        a = -math.pi * 0.5 + k * (2.0 * math.pi / 5.0)
        ca, sa = math.cos(a), math.sin(a)
        p0 = crown_xf @ Vector((ca * 0.084, sa * 0.084, 0.036))
        p1 = crown_xf @ Vector((ca * 0.106, sa * 0.106, 0.102))
        parts.append(make_tube_capsule(f"CrownPt{k}", [tuple(p0), tuple(p1)], [0.022, 0.012], rings=6, cap_rings=2, mat=mat_gold_frame))
        pearl_c = crown_xf @ Vector((ca * 0.110, sa * 0.110, 0.114))
        parts.append(make_uv_sphere(f"CrownPearl{k}", 0.017, tuple(pearl_c), u_segs=6, v_segs=4, mat=mat_gold_crest))
        # Micro-gem stud on crown band beneath each point (alternating ruby & turquoise!)
        gem_c = crown_xf @ Vector((ca * 0.101, sa * 0.101, 0.024))
        parts.append(make_uv_sphere(f"CrownGem{k}", 0.015, tuple(gem_c), u_segs=6, v_segs=4, mat=mat_ruby if (k % 2 == 0) else mat_turq))

    bpy.context.view_layer.update()

    star_obj = merge_parts_static("LastStar", parts, parent=root, preserve_vertex_color=True)

    # 5. Four delicate floating golden micro-starlets orbiting gently in the merged `Float` clip (`skins=0`!)
    orbit_parts: list[bpy.types.Object] = []
    orbit_specs = [
        (0.0,   0.435,  0.140, 0.112),
        (90.0,  0.425, -0.130, 0.098),
        (180.0, 0.435,  0.115, 0.108),
        (270.0, 0.425, -0.145, 0.096),
    ]
    for s_idx, (deg, rad, oz, sw) in enumerate(orbit_specs):
        a = math.radians(deg)
        st_m = make_puffy_star_mesh(
            f"OrbitStarlet{s_idx}", sw, 0.46, sw * 0.24, mat_starlet,
            chaikin_iters=1, ridge_strength=0.16, subsurf=0,
            t_steps=[0.25, 0.72, 1.0],
        )
        st_m.location = Vector((rad * math.cos(a), rad * math.sin(a), oz))
        st_m.rotation_euler = Euler((math.radians(12.0), math.radians(-10.0), a + math.pi * 0.5), "XYZ")
        orbit_parts.append(st_m)
    bpy.context.view_layer.update()
    orbit_obj = merge_parts_static("LastStarOrbitals", orbit_parts, parent=root, preserve_vertex_color=True)

    def anim_float(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.044 * math.sin(th)))
        obj.rotation_euler = Euler((math.radians(4.5 * math.cos(th)), math.radians(-5.5 * math.sin(th)), math.radians(18.0 * math.sin(th))), "XYZ")
        # Celebratory Wonder heartbeat squash-and-stretch!
        sz = 1.0 + 0.055 * math.sin(2.0 * th)
        sxy = 1.0 / math.sqrt(sz)
        obj.scale = Vector((sxy, sxy, sz))

    def anim_orbit(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.030 * math.sin(th + 0.6)))
        obj.rotation_euler = Euler((math.radians(10.0 * math.sin(th)), math.radians(10.0 * math.cos(th)), th), "XYZ")
        sc = 1.0 + 0.06 * math.sin(2.0 * th)
        obj.scale = Vector((sc, sc, sc))

    bake_node_nla_clip(star_obj, "Float", 48, anim_float)
    bake_node_nla_clip(orbit_obj, "Float", 48, anim_orbit)
    return export_glb_draco(OUT_DIR / "last_star.glb", include_vertex_color=True, include_morph=False)


# ---------------------------------------------------------------------------
# 8-11. WONDER COURSE COLLECTIBLES (`wonder_flower`, `wonder_seed`, `wonder_coin`, `wonder_bud`)
# All non-skinned (`skins=0`), Draco level 6, single COLOR_0, zero COLOR_1!
# ---------------------------------------------------------------------------
def build_wonder_flower() -> dict:
    """Iconic luminous Super Mario Wonder Flower (`skins=0`): 5 glowing cyan-azure-violet petals,
    sunny-gold smiling eyed center disc (front & back), cute stem/leaf base, pulsing `Float` clip."""
    clear_scene()
    root = bpy.data.objects.new("WonderFlowerRoot", None)
    bpy.context.collection.objects.link(root)

    mat_petal = make_material("WonderFlowerPetal", "#6CE0FF", roughness=0.14, coat=0.78, coat_roughness=0.04, emission_strength=0.42)
    mat_halo = make_material("WonderFlowerHalo", "#F078FF", roughness=0.10, coat=0.90, coat_roughness=0.02, emission_strength=0.78)
    mat_center = make_material("WonderFlowerCenter", "#FFE24A", roughness=0.16, coat=0.68, coat_roughness=0.05, emission_strength=0.18)
    mat_stem = make_material("WonderFlowerStem", "#58C84A", roughness=0.28, coat=0.45, coat_roughness=0.08)
    mat_smile = make_material("WonderFlowerSmile", "#4A1C14", roughness=0.28, coat=0.40, coat_roughness=0.10)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.05, coat=0.90, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.02, coat=0.98, coat_roughness=0.01, emission_strength=0.88)

    parts: list[bpy.types.Object] = []
    center_z = 0.045

    # 1. Five plump rounded iridescent cyan -> azure -> luminous magenta-rim glowing petals in XZ plane
    for k in range(5):
        ang = math.pi * 0.5 + k * (2.0 * math.pi / 5.0)
        d = Vector((math.cos(ang), 0.0, math.sin(ang)))
        origin = Vector((d.x * 0.082, 0.0, center_z + d.z * 0.082))
        petal = make_feather_lobe(
            f"WFPetal{k}",
            origin=origin,
            direction=d,
            up_hint=Vector((0.0, 1.0, 0.0)),
            length=0.238,
            width=0.174,
            thickness=0.072,
            mat=mat_petal,
            subsurf=0,
            scoop=0.0,
            segs=(12, 8),
        )
        # Luminous electric-cyan core -> azure mid -> vibrant iridescent magenta-violet rim halo!
        def _petal_col(co: Vector, _n: Vector, o=origin.copy(), dr=d.copy()) -> tuple[float, float, float, float]:
            along = (co - o).dot(dr)
            t = smoothstep(0.0, 0.22, along)
            lat = ((co - o) - dr * along).length
            rim = smoothstep(0.042, 0.085, lat) * 0.55 + (t ** 1.45) * 0.75
            rim = min(1.0, rim)
            r = 0.42 + 0.58 * rim
            g = 1.00 - 0.56 * rim
            b = 1.00
            return (r, g, b, 1.0)
        paint_mesh_color(petal, _petal_col)
        parts.append(petal)

        # Delicate glowing magenta-cyan rim halo crescent hugging each petal tip!
        perp = Vector((-d.z, 0.0, d.x))
        rim_pts = [
            tuple(origin + d * 0.145 - perp * 0.070),
            tuple(origin + d * 0.205 - perp * 0.045),
            tuple(origin + d * 0.242),
            tuple(origin + d * 0.205 + perp * 0.045),
            tuple(origin + d * 0.145 + perp * 0.070),
        ]
        halo_arc = make_tube_capsule(f"WFHaloArc{k}", rim_pts, [0.008, 0.011, 0.013, 0.011, 0.008], rings=6, cap_rings=2, mat=mat_halo)
        paint_mesh_color(halo_arc, lambda co, _n, o=origin.copy(), dr=d.copy(): (0.78 + 0.22 * smoothstep(0.14, 0.24, (co - o).dot(dr)), 0.52 + 0.36 * (1.0 - smoothstep(0.14, 0.24, (co - o).dot(dr))), 1.0, 1.0))
        parts.append(halo_arc)

    # 2. Plump warm sunny-gold center disc
    disc = make_uv_sphere(
        "WFCenterDisc",
        radius=(0.146, 0.062, 0.146),
        center=(0.0, 0.0, center_z),
        u_segs=22,
        v_segs=14,
        mat=mat_center,
    )
    paint_mesh_color(
        disc,
        lambda co, _n: (
            1.0,
            0.90 + 0.10 * (1.0 - smoothstep(0.03, 0.14, math.hypot(co.x, co.z - center_z))),
            0.66 + 0.34 * (1.0 - smoothstep(0.03, 0.14, math.hypot(co.x, co.z - center_z))),
            1.0,
        ),
    )
    parts.append(disc)

    # 3. Glossy vertical-oval cartoon eyes + dual catchlights + happy little smile on BOTH front & back!
    for face_name, sign_y in (("Front", -1.0), ("Back", 1.0)):
        fwd = Vector((0.0, sign_y, 0.0))
        for side_lbl, sx in (("L", -0.044), ("R", 0.044)):
            eye_c = Vector((sx, sign_y * 0.056, center_z + 0.024))
            parts.extend(
                make_eye_parts(
                    f"WFEye_{face_name}_{side_lbl}",
                    center=eye_c,
                    forward=fwd,
                    up_hint=Vector((0.0, 0.0, 1.0)),
                    width_r=0.023,
                    height_r=0.048,
                    depth_r=0.016,
                    pupil_scale=0.76,
                    pupil_shift_right=0.0,
                    pupil_shift_up=0.0,
                    catch_shift_right=0.005 * (-sign_y),
                    catch_shift_up=0.012,
                    mat_white=mat_white,
                    mat_pupil=mat_pupil,
                    mat_catch=mat_catch,
                    dual_catchlight=True,
                )
            )
        # Cute curved happy little smile!
        s_pts = [
            (-0.042, sign_y * 0.061, center_z - 0.034),
            (-0.020, sign_y * 0.064, center_z - 0.052),
            (0.000, sign_y * 0.065, center_z - 0.058),
            (0.020, sign_y * 0.064, center_z - 0.052),
            (0.042, sign_y * 0.061, center_z - 0.034),
        ]
        parts.append(make_tube_capsule(f"WFSmile_{face_name}", s_pts, [0.007, 0.009, 0.010, 0.009, 0.007], rings=8, cap_rings=2, mat=mat_smile))

    # 4. Cute tiny stem & twin sprout leaves tucked at base
    stem = make_tube_capsule(
        "WFStem",
        [(0.0, 0.0, center_z - 0.140), (-0.006, 0.0, center_z - 0.215), (0.008, 0.0, center_z - 0.285)],
        [0.022, 0.017, 0.013],
        rings=10, cap_rings=2, mat=mat_stem,
    )
    paint_mesh_color(stem, lambda co, _n: (0.76 + 0.24 * smoothstep(-0.26, -0.08, co.z), 0.88 + 0.12 * smoothstep(-0.26, -0.08, co.z), 0.72, 1.0))
    parts.append(stem)
    for l_idx, sx in enumerate((-1.0, 1.0)):
        lo = Vector((0.0, 0.0, center_z - 0.235))
        ld = Vector((sx * 0.85, 0.0, 0.52)).normalized()
        lf = make_feather_lobe(f"WFLeaf{l_idx}", lo, ld, Vector((0.0, 1.0, 0.0)), 0.115, 0.062, 0.022, mat_stem, 0, 0.04, (10, 6))
        paint_mesh_color(lf, lambda co, _n, o=lo: (0.76 + 0.24 * smoothstep(0.0, 0.11, (co - o).length), 0.88 + 0.12 * smoothstep(0.0, 0.11, (co - o).length), 0.66, 1.0))
        parts.append(lf)

    flower_obj = merge_parts_static("WonderFlower", parts, parent=root, preserve_vertex_color=True)

    # 5. Subtle floating sparkle-dot aura orbiting gently in the merged `Float` clip (`skins=0`!)
    aura_parts: list[bpy.types.Object] = []
    aura_colors = [
        (0.45, 1.00, 1.00, 1.0),  # cyan
        (1.00, 0.52, 0.96, 1.0),  # magenta
        (1.00, 0.94, 0.52, 1.0),  # gold
    ]
    for s_i in range(6):
        ang = s_i * (2.0 * math.pi / 6.0) + 0.25
        rad = 0.365 if (s_i % 2 == 0) else 0.335
        sy_off = 0.068 * math.sin(s_i * 2.1)
        dot = make_uv_sphere(
            f"WFAuraDot{s_i}",
            radius=(0.020, 0.020, 0.028) if (s_i % 2 == 0) else (0.015, 0.015, 0.020),
            center=(rad * math.cos(ang), sy_off, center_z + rad * math.sin(ang)),
            u_segs=6,
            v_segs=4,
            mat=mat_halo,
        )
        col = aura_colors[s_i % len(aura_colors)]
        paint_mesh_color(dot, lambda _co, _n, c=col: c)
        aura_parts.append(dot)
    aura_obj = merge_parts_static("WonderFlowerAura", aura_parts, parent=root, preserve_vertex_color=True)

    def anim_float(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.044 * math.sin(th)))
        obj.rotation_euler = Euler((math.radians(5.5 * math.cos(th)), math.radians(10.0 * math.sin(th)), math.radians(16.0 * math.sin(th))), "XYZ")
        sz = 1.0 + 0.072 * math.sin(2.0 * th)
        sxy = 1.0 / math.sqrt(sz)
        obj.scale = Vector((sxy, sxy, sz))

    def anim_aura(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.032 * math.sin(th + 1.0)))
        obj.rotation_euler = Euler((0.0, th, math.radians(14.0 * math.sin(th))), "XYZ")
        sc = 1.0 + 0.09 * math.sin(2.0 * th)
        obj.scale = Vector((sc, sc, sc))

    bake_node_nla_clip(flower_obj, "Float", 48, anim_float)
    bake_node_nla_clip(aura_obj, "Float", 48, anim_aura)
    return export_glb_draco(OUT_DIR / "wonder_flower.glb", include_vertex_color=True, include_morph=False)


def build_wonder_seed() -> dict:
    """Radiant teardrop/diamond Wonder Seed jewel (`skins=0`): crisp beveled diamond light-catch facets,
    swirling golden filigree collar, warm golden inner star shimmer + orbiting micro-glints, `Float` clip."""
    clear_scene()
    root = bpy.data.objects.new("WonderSeedRoot", None)
    bpy.context.collection.objects.link(root)

    mat_crystal = make_material("WonderSeedCrystal", "#28EED2", roughness=0.07, metallic=0.14, coat=0.96, coat_roughness=0.02, specular=0.88, emission_strength=0.34)
    mat_gold = make_material("WonderSeedGold", "#FFDC4A", roughness=0.12, metallic=0.90, coat=0.58, coat_roughness=0.04)
    mat_heart = make_material("WonderSeedHeart", "#FFE666", roughness=0.06, metallic=0.18, coat=0.94, coat_roughness=0.02, emission_strength=0.84)

    parts: list[bpy.types.Object] = []

    # 1. Crisp multi-beveled 10-sided diamond-cut teardrop crystal shell (extra girdle & crown table bevels!)
    n_sides = 10
    profile = [
        (-0.248, 0.000),
        (-0.218, 0.076),
        (-0.142, 0.154),
        (-0.048, 0.180),  # sharp diamond girdle lower bevel
        (-0.008, 0.182),  # sharp diamond girdle upper bevel (crisp specular catch!)
        (0.088, 0.148),
        (0.182, 0.090),
        (0.244, 0.036),   # crisp crown light-catch bevel
        (0.274, 0.000),
    ]
    bm = bmesh.new()
    bot_v = bm.verts.new(Vector((0.0, 0.0, profile[0][0])))
    rings = []
    for r_i, (z_val, rad) in enumerate(profile[1:-1]):
        twist = (math.pi / n_sides) if (r_i % 2 == 1) else 0.0
        rings.append([
            bm.verts.new(Vector((rad * math.cos(2.0 * math.pi * i / n_sides + twist), rad * 0.84 * math.sin(2.0 * math.pi * i / n_sides + twist), z_val)))
            for i in range(n_sides)
        ])
    top_v = bm.verts.new(Vector((0.0, 0.0, profile[-1][0])))

    for i in range(n_sides):
        bm.faces.new((bot_v, rings[0][(i + 1) % n_sides], rings[0][i]))
    for r_idx in range(len(rings) - 1):
        ra, rb = rings[r_idx], rings[r_idx + 1]
        for i in range(n_sides):
            inext = (i + 1) % n_sides
            bm.faces.new((ra[i], ra[inext], rb[inext], rb[i]))
    for i in range(n_sides):
        bm.faces.new((rings[-1][i], rings[-1][(i + 1) % n_sides], top_v))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    crystal_mesh = bpy.data.meshes.new("WonderSeedCrystalMesh")
    bm.to_mesh(crystal_mesh)
    bm.free()
    # Crisp flat-shaded diamond facets for dazzling Wonder crystal light gleams!
    for poly in crystal_mesh.polygons:
        poly.use_smooth = False
    crystal_mesh.materials.append(mat_crystal)
    crystal_obj = bpy.data.objects.new("WonderSeedCrystal", crystal_mesh)
    bpy.context.collection.objects.link(crystal_obj)
    # Turquoise-emerald-gold jewel gradient w/ bright girdle highlight band via COLOR_0!
    def _seed_col(co: Vector, _n: Vector) -> tuple[float, float, float, float]:
        girdle_glint = 0.14 * math.exp(-(((co.z + 0.025) / 0.045) ** 2))
        r = min(1.0, 0.34 + 0.66 * smoothstep(-0.08, 0.25, co.z) + girdle_glint)
        g = min(1.0, 0.86 + 0.14 * smoothstep(-0.22, 0.18, co.z) + girdle_glint)
        b = min(1.0, 1.00 - 0.30 * smoothstep(0.06, 0.26, co.z) + girdle_glint * 0.5)
        return (r, g, b, 1.0)
    paint_mesh_color(crystal_obj, _seed_col)
    parts.append(crystal_obj)

    # 2. Swirling golden filigree collar ring + 5 golden crown prongs + top jewel finial
    collar_pts = []
    n_col = 32
    for i in range(n_col + 1):
        a = 2.0 * math.pi * i / n_col
        wave_z = -0.028 + 0.028 * math.sin(5.0 * a)
        r_x = 0.192 + 0.008 * math.cos(5.0 * a)
        r_y = r_x * 0.85
        collar_pts.append((r_x * math.cos(a), r_y * math.sin(a), wave_z))
    parts.append(make_tube_capsule("WSCollar", collar_pts, [0.017] * len(collar_pts), rings=8, cap_rings=2, mat=mat_gold))

    for k in range(5):
        a = 2.0 * math.pi * k / 5.0 + 0.3
        ca, sa = math.cos(a), math.sin(a)
        prong = make_tube_capsule(
            f"WSProng{k}",
            [(0.178 * ca, 0.148 * sa, -0.025), (0.148 * ca, 0.124 * sa, 0.075), (0.098 * ca, 0.082 * sa, 0.162)],
            [0.016, 0.013, 0.008],
            rings=8, cap_rings=2, mat=mat_gold,
        )
        parts.append(prong)
    parts.append(make_uv_sphere("WSFinial", (0.032, 0.032, 0.038), (0.0, 0.0, 0.284), u_segs=12, v_segs=8, mat=mat_gold))

    # 3. Warm radiant golden inner star shimmer emblem on front & back
    for side_name, y_off in (("Front", -0.145), ("Back", 0.145)):
        heart = make_puffy_star_mesh(
            f"WSHeart{side_name}", 0.162, 0.45, 0.028, mat_heart,
            chaikin_iters=1, ridge_strength=0.22, subsurf=0,
            t_steps=[0.20, 0.65, 1.0],
        )
        heart.location = Vector((0.0, y_off, 0.008))
        parts.append(heart)
    bpy.context.view_layer.update()

    seed_obj = merge_parts_static("WonderSeed", parts, parent=root, preserve_vertex_color=True)

    # 4. Twin delicate golden sparkle motes orbiting gently in the merged `Float` clip (`skins=0`!)
    seed_aura_parts: list[bpy.types.Object] = []
    for s_i, (ang_deg, oz) in enumerate(((45.0, 0.11), (225.0, -0.09))):
        a = math.radians(ang_deg)
        mote = make_uv_sphere(f"WSGlint{s_i}", (0.018, 0.018, 0.026), (0.265 * math.cos(a), 0.265 * math.sin(a), oz), u_segs=6, v_segs=4, mat=mat_heart)
        seed_aura_parts.append(mote)
    seed_aura_obj = merge_parts_static("WonderSeedGlints", seed_aura_parts, parent=root, preserve_vertex_color=True)

    def anim_float(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.042 * math.sin(th)))
        obj.rotation_euler = Euler((math.radians(6.0 * math.sin(th)), math.radians(5.0 * math.cos(th)), th), "XYZ")
        sc = 1.0 + 0.055 * math.sin(2.0 * th)
        obj.scale = Vector((sc, sc, sc))

    def anim_seed_aura(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.036 * math.sin(th + 0.8)))
        obj.rotation_euler = Euler((math.radians(14.0 * math.cos(th)), 0.0, -th), "XYZ")
        sc = 1.0 + 0.10 * math.sin(2.0 * th)
        obj.scale = Vector((sc, sc, sc))

    bake_node_nla_clip(seed_obj, "Float", 48, anim_float)
    bake_node_nla_clip(seed_aura_obj, "Float", 48, anim_seed_aura)
    return export_glb_draco(OUT_DIR / "wonder_seed.glb", include_vertex_color=True, include_morph=False)


def build_wonder_coin() -> dict:
    """Chunky oversized Big Wonder Coin / 10-Coin Medallion (`skins=0`, ~1.52x coin diameter):
    scalloped gold outer bezel, royal-violet enamel core, embossed 5-point gold star relief, `Spin` clip."""
    clear_scene()
    root = bpy.data.objects.new("WonderCoinRoot", None)
    bpy.context.collection.objects.link(root)

    mat_gold = make_material("WonderCoinGold", "#FFD63A", roughness=0.14, metallic=0.90, coat=0.46, coat_roughness=0.05)
    mat_violet = make_material("WonderCoinViolet", "#7C3AED", roughness=0.18, metallic=0.14, coat=0.72, coat_roughness=0.05, emission_strength=0.16)

    parts: list[bpy.types.Object] = []

    # 1. Scalloped royal-violet & gleaming gold beveled medallion body (60-seg x 10 scallops)
    n_seg = 60
    R_OUT = 0.352
    bm = bmesh.new()
    # Profile: (r_frac, y_depth, is_violet)
    prof = [
        (0.28, 0.044, True),
        (0.58, 0.045, True),
        (0.74, 0.046, True),
        (0.78, 0.068, False),
        (0.84, 0.082, False),
        (0.93, 0.082, False),
        (0.98, 0.066, False),
        (1.00, 0.032, False),
    ]

    def sc_r(frac: float, a: float) -> float:
        scallop = 0.016 * math.cos(10.0 * a) * smoothstep(0.68, 1.0, frac)
        return R_OUT * frac + scallop

    rings: list[tuple[list[bmesh.types.BMVert], bool]] = []
    front_pole = bm.verts.new(Vector((0.0, -0.044, 0.0)))
    for frac, yd, is_v in prof:
        rings.append(([bm.verts.new(Vector((sc_r(frac, 2.0 * math.pi * i / n_seg) * math.cos(2.0 * math.pi * i / n_seg), -yd, sc_r(frac, 2.0 * math.pi * i / n_seg) * math.sin(2.0 * math.pi * i / n_seg)))) for i in range(n_seg)], is_v))
    eq = [bm.verts.new(Vector((sc_r(1.0, 2.0 * math.pi * i / n_seg) * math.cos(2.0 * math.pi * i / n_seg), 0.0, sc_r(1.0, 2.0 * math.pi * i / n_seg) * math.sin(2.0 * math.pi * i / n_seg)))) for i in range(n_seg)]
    rings.append((eq, False))
    for frac, yd, is_v in reversed(prof):
        rings.append(([bm.verts.new(Vector((sc_r(frac, 2.0 * math.pi * i / n_seg) * math.cos(2.0 * math.pi * i / n_seg), yd, sc_r(frac, 2.0 * math.pi * i / n_seg) * math.sin(2.0 * math.pi * i / n_seg)))) for i in range(n_seg)], is_v))
    back_pole = bm.verts.new(Vector((0.0, 0.044, 0.0)))

    r0, v0 = rings[0]
    for i in range(n_seg):
        f = bm.faces.new((front_pole, r0[i], r0[(i + 1) % n_seg]))
        f.material_index = 1 if v0 else 0
        f.smooth = True
    for r_i in range(len(rings) - 1):
        ra, va = rings[r_i]
        rb, vb = rings[r_i + 1]
        is_v = va and vb
        for i in range(n_seg):
            inext = (i + 1) % n_seg
            f = bm.faces.new((ra[i], rb[i], rb[inext], ra[inext]))
            f.material_index = 1 if is_v else 0
            f.smooth = True
    rl, vl = rings[-1]
    for i in range(n_seg):
        f = bm.faces.new((rl[i], back_pole, rl[(i + 1) % n_seg]))
        f.material_index = 1 if vl else 0
        f.smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    med_mesh = bpy.data.meshes.new("WonderCoinBodyMesh")
    bm.to_mesh(med_mesh)
    bm.free()
    smooth_mesh(med_mesh)
    med_mesh.materials.append(mat_gold)
    med_mesh.materials.append(mat_violet)
    med_obj = bpy.data.objects.new("WonderCoinBody", med_mesh)
    bpy.context.collection.objects.link(med_obj)
    paint_mesh_color(
        med_obj,
        lambda co, _n: (
            0.90 + 0.10 * (1.0 - smoothstep(0.05, 0.34, math.hypot(co.x, co.z))),
            0.84 + 0.16 * (1.0 - smoothstep(0.05, 0.34, math.hypot(co.x, co.z))),
            0.96 + 0.04 * (1.0 - smoothstep(0.05, 0.34, math.hypot(co.x, co.z))),
            1.0,
        ),
    )
    parts.append(med_obj)

    # 2. Embossed gleaming gold 5-point Wonder star crest on BOTH front & back faces!
    for side_name, y_off in (("Front", -0.044), ("Back", 0.044)):
        crest = make_puffy_star_mesh(
            f"WCCrest{side_name}", 0.380, 0.48, 0.040, mat_gold,
            chaikin_iters=2, ridge_strength=0.22, subsurf=0,
            t_steps=[0.16, 0.48, 0.80, 1.0],
        )
        crest.location.y = y_off
        parts.append(crest)
    bpy.context.view_layer.update()

    coin_obj = merge_parts_static("WonderCoin", parts, parent=root, preserve_vertex_color=True)

    def anim_spin(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        obj.location = Vector((0.0, 0.0, 0.036 * math.sin(th)))
        obj.rotation_euler = Euler((math.radians(7.0 * math.sin(2.0 * th)), math.radians(5.0 * math.cos(2.0 * th)), th), "XYZ")

    bake_node_nla_clip(coin_obj, "Spin", 48, anim_spin)
    return export_glb_draco(OUT_DIR / "wonder_coin.glb", include_vertex_color=True, include_morph=False)


def build_wonder_bud() -> dict:
    """Cute interactive Pop-Up Wonder Bud (`skins=0`, grounded cleanly at `minY = 0.0`):
    springy chartreuse-emerald stem & leaves, plump curled magenta-coral tulip bud with peeking eyes, `Idle` clip."""
    clear_scene()
    root = bpy.data.objects.new("WonderBudRoot", None)
    bpy.context.collection.objects.link(root)

    mat_bud = make_material("WonderBudPetal", "#F24486", roughness=0.22, coat=0.58, coat_roughness=0.06, emission_strength=0.10)
    mat_stem = make_material("WonderBudStem", "#6AD44A", roughness=0.26, coat=0.45, coat_roughness=0.08)
    mat_blush = make_material("WonderBudBlush", "#FF9BB8", roughness=0.28, coat=0.42, coat_roughness=0.09)
    mat_white = make_material("EyeWhite", "#FFFFFF", roughness=0.10, coat=0.75, coat_roughness=0.04)
    mat_pupil = make_material("EyePupil", "#0B0B11", roughness=0.05, coat=0.90, coat_roughness=0.02)
    mat_catch = make_material("EyeCatch", "#FFFFFF", roughness=0.03, coat=0.95, coat_roughness=0.02, emission_strength=0.72)

    parts: list[bpy.types.Object] = []

    # 1. Springy curved stem grounded cleanly at Z = 0.0 + twin perky meadow leaves
    stem = make_tube_capsule(
        "WBStem",
        [(0.0, 0.0, 0.018), (0.012, 0.0, 0.095), (-0.008, 0.0, 0.170), (0.0, 0.0, 0.230)],
        [0.042, 0.028, 0.026, 0.036],
        rings=12, cap_rings=3, mat=mat_stem, flat_end_bottom_z=0.0,
    )
    paint_mesh_color(stem, lambda co, _n: (0.72 + 0.28 * smoothstep(0.0, 0.22, co.z), 0.84 + 0.16 * smoothstep(0.0, 0.22, co.z), 0.62, 1.0))
    parts.append(stem)

    for l_idx, (sx, sy) in enumerate(((-1.0, -0.25), (1.0, 0.20))):
        lo = Vector((0.0, 0.0, 0.055))
        ld = Vector((sx * 0.84, sy, 0.48)).normalized()
        lf = make_feather_lobe(f"WBLeaf{l_idx}", lo, ld, Vector((0.0, 0.0, 1.0)), 0.185, 0.105, 0.028, mat_stem, 0, -0.06, (10, 6))
        paint_mesh_color(lf, lambda co, _n, o=lo: (0.74 + 0.26 * smoothstep(0.0, 0.17, (co - o).length), 0.86 + 0.14 * smoothstep(0.0, 0.17, (co - o).length), 0.56, 1.0))
        parts.append(lf)

    # Scalloped chartreuse calyx cup cradling the tulip bud
    calyx = make_uv_sphere("WBCalyx", (0.125, 0.125, 0.068), (0.0, 0.0, 0.232), u_segs=16, v_segs=10, mat=mat_stem)
    paint_mesh_color(calyx, lambda co, _n: (0.78 + 0.22 * smoothstep(0.18, 0.28, co.z), 0.90 + 0.10 * smoothstep(0.18, 0.28, co.z), 0.58, 1.0))
    parts.append(calyx)

    # 2. Plump tulip bud core + 5 overlapping curled magenta-coral -> sunlit-chartreuse petals!
    bud_core = make_uv_sphere("WBBudCore", (0.132, 0.132, 0.158), (0.0, 0.0, 0.362), u_segs=20, v_segs=14, mat=mat_bud)
    for v in bud_core.data.vertices:
        t_top = smoothstep(0.36, 0.52, v.co.z)
        v.co.x *= 1.0 - 0.32 * t_top
        v.co.y *= 1.0 - 0.32 * t_top
    bud_core.data.update()
    paint_mesh_color(
        bud_core,
        lambda co, _n: (
            0.92 + 0.08 * smoothstep(0.24, 0.50, co.z),
            0.64 + 0.36 * smoothstep(0.26, 0.52, co.z),
            0.78 + 0.12 * smoothstep(0.26, 0.52, co.z),
            1.0,
        ),
    )
    parts.append(bud_core)

    # 5 overlapping cupped tulip petals curling up around the crown
    for k in range(5):
        ang = -math.pi * 0.5 + k * (2.0 * math.pi / 5.0) + 0.32
        ca, sa = math.cos(ang), math.sin(ang)
        p_org = Vector((ca * 0.072, sa * 0.072, 0.235))
        p_dir = Vector((ca * 0.28, sa * 0.28, 0.92)).normalized()
        pet = make_feather_lobe(
            f"WBPetal{k}",
            origin=p_org,
            direction=p_dir,
            up_hint=Vector((-ca, -sa, 0.0)),
            length=0.295,
            width=0.145,
            thickness=0.044,
            mat=mat_bud,
            subsurf=0,
            scoop=0.14,  # curls snugly inward toward the crown!
            segs=(10, 6),
        )
        # Magenta-coral base -> warm sunlit coral-gold tips!
        paint_mesh_color(
            pet,
            lambda co, _n: (
                0.90 + 0.10 * smoothstep(0.24, 0.52, co.z),
                0.56 + 0.44 * smoothstep(0.28, 0.52, co.z),
                0.76 - 0.14 * smoothstep(0.36, 0.52, co.z),
                1.0,
            ),
        )
        parts.append(pet)

    # 3. Adorable glossy eyes + rosy cheeks peeking out on front (-Y) face!
    fwd_front = Vector((0.0, -1.0, 0.06)).normalized()
    for side_lbl, sx in (("L", -0.048), ("R", 0.048)):
        eye_c = Vector((sx, -0.132, 0.360))
        parts.extend(
            make_eye_parts(
                f"WBEye{side_lbl}",
                center=eye_c,
                forward=fwd_front,
                up_hint=Vector((0.0, 0.0, 1.0)),
                width_r=0.024,
                height_r=0.044,
                depth_r=0.018,
                pupil_scale=0.72,
                pupil_shift_right=0.0,
                pupil_shift_up=0.0,
                catch_shift_right=0.005,
                catch_shift_up=0.011,
                mat_white=mat_white,
                mat_pupil=mat_pupil,
                mat_catch=mat_catch,
                dual_catchlight=True,
            )
        )
        blush = make_uv_sphere(f"WBBlush{side_lbl}", (0.024, 0.010, 0.015), (sx * 1.65, -0.132, 0.318), u_segs=10, v_segs=6, mat=mat_blush)
        parts.append(blush)

    bud_obj = merge_parts_static("WonderBud", parts, parent=root, preserve_vertex_color=True)
    # Guarantee exact minY = 0.0000 grounding!
    min_z = compute_mesh_min_z(bud_obj)
    if abs(min_z) > 1e-6:
        for v in bud_obj.data.vertices:
            v.co.z -= min_z
        bud_obj.data.update()

    # Gentle springy breathing Idle clip pivoting cleanly at grounded origin (0,0,0)!
    def anim_idle(obj: bpy.types.Object, p: float, _f: int) -> None:
        th = 2.0 * math.pi * p
        s = math.sin(th)
        sz = 1.0 + 0.065 * s
        sxy = 1.0 / math.sqrt(sz)
        obj.scale = Vector((sxy, sxy, sz))
        obj.rotation_euler = Euler((math.radians(3.5 * math.cos(th)), math.radians(6.5 * math.sin(th)), 0.0), "XYZ")

    mat_bud_body = make_material("WonderBudBody", "#FFFFFF", roughness=0.22, coat=0.58, coat_roughness=0.06)
    consolidate_materials_vc(bud_obj, mat_bud_body, keep_names=("WonderBudPetal", "EyeCatch"))
    bake_node_nla_clip(bud_obj, "Idle", 48, anim_idle)
    return export_glb_draco(OUT_DIR / "wonder_bud.glb", include_vertex_color=True, include_morph=False)


# ---------------------------------------------------------------------------
# Studio QA Render of Re-Imported Draco Animated GLBs + Facial Morphs!
# ---------------------------------------------------------------------------
def render_qa_showcase(output_png: Path) -> None:
    """Re-import exported Draco GLBs and render a studio QA showcase featuring
    Mango's new `Victory` (EyeHappyArc + MouthSmile!), `Skid`, `Jump`, Spider's
    `Telegraph` & `Defeat` (stomp squash!), Bird `Chirp` (BeakLower open!),
    Fish `Breach`, and de-skinned Coin/Stars!"""
    clear_scene()
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(output_png)

    world = bpy.data.worlds.new("QAWorld")
    scene.world = world
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = hex_to_linear_rgba("#D8F0FF")
        bg.inputs["Strength"].default_value = 0.85

    mat_floor = make_material("StudioFloor", "#FAF3E4", roughness=0.72, coat=0.0, specular=0.25)
    bm_fl = bmesh.new()
    bmesh.ops.create_grid(bm_fl, x_segments=2, y_segments=2, size=14.0)
    floor = create_mesh_object("StudioFloor", bm_fl, mat_floor)
    floor.location = Vector((0.0, 0.0, -0.002))

    def add_light(name: str, ltype: str, energy: float, color_hex: str, loc, rot_deg, size=2.5):
        ldata = bpy.data.lights.new(name=name, type=ltype)
        ldata.energy = energy
        rgba = hex_to_linear_rgba(color_hex)
        ldata.color = (rgba[0], rgba[1], rgba[2])
        if ltype == "AREA":
            ldata.size = size
        elif ltype == "SUN":
            ldata.angle = math.radians(6.0)
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = Vector(loc)
        lobj.rotation_euler = Euler([math.radians(a) for a in rot_deg], "XYZ")
        bpy.context.collection.objects.link(lobj)

    add_light("SunKey", "SUN", 3.3, "#FFF8E8", (4.5, -5.0, 6.5), (42.0, 14.0, 34.0))
    add_light("SkyFill", "AREA", 55.0, "#CCE6FF", (-5.0, -4.5, 4.2), (60.0, 0.0, -42.0), size=4.0)
    add_light("WarmRim", "AREA", 80.0, "#FFE4A8", (1.5, 5.0, 3.8), (-125.0, 0.0, 10.0), size=5.0)

    def place_glb(filename: str, loc: tuple[float, float, float], rot_z_deg: float, clip_name: str, morph_overrides: dict[str, float] | None = None) -> None:
        before_objs = set(bpy.data.objects)
        before_acts = set(bpy.data.actions)
        bpy.ops.import_scene.gltf(filepath=str(OUT_DIR / filename))
        added_objs = [o for o in bpy.data.objects if o not in before_objs]
        added_acts = [a for a in bpy.data.actions if a not in before_acts]

        # Activate requested clip on armature or animated mesh + shape keys
        for o in added_objs:
            if o.animation_data:
                while len(o.animation_data.nla_tracks) > 0:
                    o.animation_data.nla_tracks.remove(o.animation_data.nla_tracks[0])
                chosen = next((a for a in added_acts if a.name == clip_name or a.name.startswith(clip_name + ".")), None)
                if chosen is not None:
                    o.animation_data.action = chosen
                    if hasattr(chosen, "slots") and len(chosen.slots) > 0:
                        o.animation_data.action_slot = chosen.slots[0]
            if o.type == "MESH" and o.data.shape_keys is not None:
                sk = o.data.shape_keys
                if sk.animation_data:
                    while len(sk.animation_data.nla_tracks) > 0:
                        sk.animation_data.nla_tracks.remove(sk.animation_data.nla_tracks[0])
                    sk.animation_data.action = None
                if morph_overrides:
                    for kn, kv in morph_overrides.items():
                        kb = sk.key_blocks.get(kn)
                        if kb is not None:
                            kb.value = kv

        top = [o for o in added_objs if o.parent is None]
        holder = bpy.data.objects.new(f"Slot_{filename}_{clip_name}", None)
        bpy.context.collection.objects.link(holder)
        for o in top:
            o.parent = holder
        holder.location = Vector(loc)
        holder.rotation_euler = Euler((0.0, 0.0, math.radians(rot_z_deg)), "XYZ")

    scene.frame_set(8)

    # Row 1: Mango Jump (pure concept Basis!), Mango Happy (EyeHappyArc + MouthSmile + BrowRaised!), Mango Skid (BrowDetermined + MouthOoh!)
    place_glb("mango.glb", (-1.35, 1.15, 0.16), -52.0, "Jump")
    place_glb("mango.glb", (0.00, 1.15, 0.0), -58.0, "Idle", {"EyeHappyArc": 1.0, "MouthSmile": 1.0, "BrowRaised": 0.85, "BodyCheekSquash": 0.5})
    place_glb("mango.glb", (1.35, 1.15, 0.0), -54.0, "Skid", {"BrowDetermined": 1.0, "MouthOoh": 0.50})

    # Row 2: Spider Walk, Spider Telegraph, JumpingSpider Defeat, Bird Chirp, FasterBird Fly (twin crest!), FasterFish Breach (tri-spike + MouthGasp + EyeWide!)
    place_glb("spider.glb", (-2.30, 0.12, 0.0), 30.0, "Walk")
    place_glb("spider.glb", (-1.40, 0.12, 0.0), 30.0, "Telegraph")
    place_glb("jumping_spider.glb", (-0.45, 0.12, 0.0), 30.0, "Defeat")
    place_glb("bird.glb", (0.45, 0.12, 0.34), 30.0, "Chirp")
    place_glb("faster_bird.glb", (1.32, 0.12, 0.34), 30.0, "Fly")
    place_glb("faster_fish.glb", (2.22, 0.12, 0.34), 30.0, "Breach", {"MouthGasp": 1.0, "EyeWide": 1.0})

    # Row 3: De-skinned Jewel Coin, Eyed Star, Eyed Last Star!
    place_glb("coin.glb", (-1.10, -1.15, 0.25), -24.0, "Spin")
    place_glb("star.glb", (0.00, -1.15, 0.26), 0.0, "Float")
    place_glb("last_star.glb", (1.15, -1.15, 0.36), 0.0, "Float")

    scene.frame_set(8)
    bpy.context.view_layer.update()

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 50.0
    cam_obj = bpy.data.objects.new("QACam", cam_data)
    cam_obj.location = Vector((0.0, -7.2, 2.75))
    cam_obj.rotation_euler = (Vector((0.0, 0.05, 0.34)) - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    output_png.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.render.render(write_still=True)
    print(f"[QA] Rendered mega-upgrade showcase -> {output_png}")


# ---------------------------------------------------------------------------
# Main Entrypoint
# ---------------------------------------------------------------------------
def main() -> None:
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []
    qa_render_path: Path | None = None
    if "--qa-render" in extra:
        idx = extra.index("--qa-render")
        if idx + 1 < len(extra):
            qa_render_path = Path(extra[idx + 1]).resolve()

    only_targets: set[str] | None = None
    if "--only" in extra:
        idx = extra.index("--only")
        if idx + 1 < len(extra):
            only_targets = {
                tok.strip().removesuffix(".glb")
                for tok in extra[idx + 1].split(",")
                if tok.strip()
            }

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    all_builders = [
        ("mango.glb", lambda: build_mango()),
        ("spider.glb", lambda: build_spider("spider.glb", "Spider", "#26993D", "#92E352", "#DE2B26", is_jumping=False, brow_hex="#186628")),
        ("jumping_spider.glb", lambda: build_spider("jumping_spider.glb", "JumpingSpider", "#2F4568", "#7EC8FF", "#FF7A1A", is_jumping=True, brow_hex="#1B2A46")),
        ("bird.glb", lambda: build_bird("bird.glb", "Bird", "#F28C28", "#FFB35C", "#FFB833", is_faster=False)),
        ("faster_bird.glb", lambda: build_bird("faster_bird.glb", "FasterBird", "#D438A8", "#F272CB", "#FF77C8", is_faster=True)),
        ("fish.glb", lambda: build_fish("fish.glb", "Fish", "#7A3CC9", "#9C65E6", "#FF9E2C", is_faster=False)),
        ("faster_fish.glb", lambda: build_fish("faster_fish.glb", "FasterFish", "#2672E0", "#559CF5", "#FF9E2C", is_faster=True)),
        ("coin.glb", lambda: build_coin()),
        ("star.glb", lambda: build_star()),
        ("last_star.glb", lambda: build_last_star()),
        ("wonder_flower.glb", lambda: build_wonder_flower()),
        ("wonder_seed.glb", lambda: build_wonder_seed()),
        ("wonder_coin.glb", lambda: build_wonder_coin()),
        ("wonder_bud.glb", lambda: build_wonder_bud()),
    ]
    builders = [
        (fname, fn)
        for fname, fn in all_builders
        if only_targets is None or fname.removesuffix(".glb") in only_targets
    ]
    assert builders, f"No matching character targets for --only {only_targets}"

    print("=" * 116)
    print(f"Building {len(builders)} Draco-compressed character & collectible GLBs -> {OUT_DIR}")
    print("=" * 116)

    total_bytes = 0
    total_verts = 0
    total_tris = 0
    for fname, fn in builders:
        st = fn()
        total_bytes += st["bytes"]
        total_verts += st["verts"]
        total_tris += st["tris"]
        assert st["draco"], f"Draco missing in {fname}!"
        assert "COLOR_1" not in st["attrs"], f"Stray COLOR_1 in {fname}!"
        clip_names = [c[0] for c in st["animations"]]
        morph_str = f" morphs={st['morphs']}" if st["morphs"] else ""
        mn, mx, sz = st["min_gltf"], st["max_gltf"], st["size_gltf"]
        print(
            f"  {fname:<20} | {st['bytes']/1024:6.1f} KB | "
            f"v={st['verts']:5d} t={st['tris']:5d} | skins={st['skins']} j={st['joints']:2d} | "
            f"clips({len(clip_names)})={clip_names}{morph_str}"
        )
        print(
            f"    bounds(glTF m = 48px tiles): "
            f"X=[{mn[0]:+.4f}..{mx[0]:+.4f}] (W={sz[0]:.4f}m / {sz[0]*48:.1f}px) | "
            f"Y=[{mn[1]:+.4f}..{mx[1]:+.4f}] (H={sz[1]:.4f}m / {sz[1]*48:.1f}px) | "
            f"Z=[{mn[2]:+.4f}..{mx[2]:+.4f}] (D={sz[2]:.4f}m / {sz[2]*48:.1f}px)"
        )

    print("=" * 116)
    print(f"TOTAL: {total_bytes/1024:.1f} KB ({total_bytes/1048576:.2f} MB) | verts={total_verts:,} | tris={total_tris:,}")
    print("=" * 116)

    if qa_render_path is not None:
        render_qa_showcase(qa_render_path)


if __name__ == "__main__":
    main()
