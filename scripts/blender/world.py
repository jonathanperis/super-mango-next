"""
Super Mango Next — Three.js Modular Diorama World GLB Builder CLI (Blender 5.3)
================================================================================
Exports all 34 Draco-compressed sculpted matte-clay, brushed-metal & animated
world GLBs into `public/models/world/`.

Modules (`tools/blender/world/`):
  - common.py  : glTF Y-up coordinate math, lean materials, COLOR_0 Vertex AO, Draco export & verification
  - terrain.py : 4 pillowy grass caps + 4 sculpted terracotta/deep clay blocks (front-biased lean topology)
  - scenery.py : mountain_alpine, mountain_alpine_b, pine_tree (2 mats), cloud_puff, waterwheel, butterfly, lilypad
  - props.py   : grass_tuft, daisy, mushroom_{tan,red}, pebble, vine_segment, ladder_rung, rope_segment, signpost, checkpoint_flag
  - hazards.py : bridge_{plank,post}, float_platform, bouncepad, spike, spike_block, circular_saw, axe_trap, flame

Usage:
  Full build (all 34 GLBs):
    /opt/homebrew/bin/blender --background --python-exit-code 1 --python tools/blender/build_three_world.py

  Selective rebuild (fast iteration on specific assets):
    /opt/homebrew/bin/blender --background --python-exit-code 1 --python tools/blender/build_three_world.py -- --only checkpoint_flag,waterwheel,lilypad

  List available asset names:
    /opt/homebrew/bin/blender --background --python tools/blender/build_three_world.py -- --list
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path
from typing import Callable, Dict, List, Sequence, Tuple

# Ensure `tools/blender` is importable regardless of Blender's launch working directory
THIS_DIR = Path(__file__).resolve().parent
if str(THIS_DIR) not in sys.path:
    sys.path.insert(0, str(THIS_DIR))

from world.common import OUT_DIR
from world.hazards import (
    build_axe_trap,
    build_bouncepad,
    build_bridge_plank,
    build_bridge_post,
    build_circular_saw,
    build_flame,
    build_float_platform,
    build_spike,
    build_spike_block,
)
from world.props import (
    build_checkpoint_flag,
    build_daisy,
    build_grass_tuft,
    build_ladder_rung,
    build_mushroom,
    build_pebble,
    build_rope_segment,
    build_signpost,
    build_vine_segment,
)
from world.scenery import (
    build_butterfly,
    build_cloud_puff,
    build_lilypad,
    build_mountain_alpine,
    build_mountain_alpine_b,
    build_pine_tree,
    build_waterwheel,
)
from world.terrain import (
    build_dirt_deep_block,
    build_dirt_slab_wide,
    build_dirt_zigzag_block,
    build_dirt_zigzag_block_b,
    build_grass_cap,
)


BuilderEntry = Tuple[str, Callable[[], Dict[str, object]]]

BUILDERS: List[BuilderEntry] = [
    # --- Modular Terrain (8) ---
    ("grass_cap_single.glb",    lambda: build_grass_cap("single")),
    ("grass_cap_left.glb",      lambda: build_grass_cap("left")),
    ("grass_cap_mid.glb",       lambda: build_grass_cap("mid")),
    ("grass_cap_right.glb",     lambda: build_grass_cap("right")),
    ("dirt_zigzag_block.glb",   build_dirt_zigzag_block),
    ("dirt_zigzag_block_b.glb", build_dirt_zigzag_block_b),
    ("dirt_deep_block.glb",     build_dirt_deep_block),
    ("dirt_slab_wide.glb",      build_dirt_slab_wide),
    # --- Alpine Scenery & Living Setpieces (7) ---
    ("mountain_alpine.glb",     build_mountain_alpine),
    ("mountain_alpine_b.glb",   build_mountain_alpine_b),
    ("pine_tree.glb",           build_pine_tree),
    ("cloud_puff.glb",          build_cloud_puff),
    ("waterwheel.glb",          build_waterwheel),
    ("butterfly.glb",           build_butterfly),
    ("lilypad.glb",             build_lilypad),
    # --- Flora, Climbables, Signpost & Checkpoint Flag (10) ---
    ("grass_tuft.glb",          build_grass_tuft),
    ("daisy.glb",               build_daisy),
    ("mushroom_tan.glb",        lambda: build_mushroom("tan")),
    ("mushroom_red.glb",        lambda: build_mushroom("red")),
    ("pebble.glb",              build_pebble),
    ("vine_segment.glb",        build_vine_segment),
    ("ladder_rung.glb",         build_ladder_rung),
    ("rope_segment.glb",        build_rope_segment),
    ("signpost.glb",            build_signpost),
    ("checkpoint_flag.glb",     build_checkpoint_flag),
    # --- Surfaces, Bridges, Bouncepad & Hazards (9) ---
    ("bridge_plank.glb",        build_bridge_plank),
    ("bridge_post.glb",         build_bridge_post),
    ("float_platform.glb",      build_float_platform),
    ("bouncepad.glb",           build_bouncepad),
    ("spike.glb",               build_spike),
    ("spike_block.glb",         build_spike_block),
    ("circular_saw.glb",        build_circular_saw),
    ("axe_trap.glb",            build_axe_trap),
    ("flame.glb",               build_flame),
]

MATTE_NO_CLEARCOAT = {
    "grass_cap_single.glb",
    "grass_cap_left.glb",
    "grass_cap_mid.glb",
    "grass_cap_right.glb",
    "dirt_zigzag_block.glb",
    "dirt_zigzag_block_b.glb",
    "dirt_deep_block.glb",
    "dirt_slab_wide.glb",
    "mountain_alpine.glb",
    "mountain_alpine_b.glb",
    "pine_tree.glb",
    "cloud_puff.glb",
    "waterwheel.glb",
    "grass_tuft.glb",
    "pebble.glb",
    "vine_segment.glb",
    "ladder_rung.glb",
    "rope_segment.glb",
    "signpost.glb",
    "bridge_plank.glb",
    "bridge_post.glb",
    "float_platform.glb",
}


def parse_cli_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(
        prog="build_three_world.py",
        description="Build sculpted Draco-compressed world GLBs for Super Mango Sandbox (Three.js).",
    )
    parser.add_argument(
        "--only",
        action="append",
        default=[],
        help="Comma-separated asset name(s) to build (with or without .glb). Repeatable.",
    )
    parser.add_argument(
        "--list",
        action="store_true",
        help="List all registered world GLB targets and exit.",
    )
    return parser.parse_args(argv)


def verify_asset(info: Dict[str, object]) -> None:
    fname = str(info["file"])
    assert info["has_draco"], f"{fname}: missing KHR_draco_mesh_compression!"
    assert info["has_uv"], f"{fname}: missing TEXCOORD_0!"
    if fname in MATTE_NO_CLEARCOAT:
        assert "KHR_materials_clearcoat" not in info["exts"], f"{fname}: unexpected KHR_materials_clearcoat on matte asset!"

    if fname.startswith("grass_cap_"):
        assert info["has_vc"] and info["has_tangents"], f"Missing VC/TAN on {fname}"
        assert info["min"][1] >= -0.32 and info["max"][1] <= 0.05, f"Grass cap Y mismatch: {info}"
        if fname == "grass_cap_mid.glb":
            assert abs(info["min"][0] + 0.5) < 0.002 and abs(info["max"][0] - 0.5) < 0.002, f"mid X seam mismatch: {info}"

    elif fname in ("dirt_zigzag_block.glb", "dirt_zigzag_block_b.glb", "dirt_deep_block.glb", "dirt_slab_wide.glb"):
        half = 1.0 if fname == "dirt_slab_wide.glb" else 0.5
        assert info["has_vc"] and info["has_tangents"], f"Missing VC/TAN on {fname}"
        assert abs(info["min"][0] + half) < 0.005 and abs(info["max"][0] - half) < 0.005, f"{fname} X: {info}"
        assert abs(info["min"][1] + 1.0) < 0.005 and abs(info["max"][1] - 0.0) < 0.005, f"{fname} Y: {info}"
        assert abs(info["min"][2] + 0.71) < 0.005 and abs(info["max"][2] - 0.71) < 0.005, f"{fname} Z: {info}"

    elif fname == "pine_tree.glb":
        assert len(info["materials"]) == 2, f"pine_tree should use 2 materials, got {info['materials']}"
        assert info["has_vc"], "pine_tree missing COLOR_0 tier tinting"
        assert abs(info["min"][1]) < 0.01, f"pine_tree not grounded: {info}"

    elif fname == "bouncepad.glb":
        assert {"Idle", "Bounce"}.issubset(set(info["anims"])), f"bouncepad anims: {info['anims']}"
        assert {"Base", "Spring", "Cap"}.issubset(set(info["nodes"])), f"bouncepad nodes: {info['nodes']}"
        assert abs(info["min"][1]) < 0.01, f"bouncepad not grounded: {info}"

    elif fname == "checkpoint_flag.glb":
        assert {"IdleWave", "Raise"}.issubset(set(info["anims"])), f"checkpoint_flag anims: {info['anims']}"
        assert {"FlagPole", "Finial", "FlagBanner"}.issubset(set(info["nodes"])), f"checkpoint_flag nodes: {info['nodes']}"
        assert abs(info["min"][1]) < 0.01, f"checkpoint_flag not grounded: {info}"
        assert 1.15 <= info["max"][1] <= 1.38, f"checkpoint_flag height unexpected: {info}"

    elif fname == "waterwheel.glb":
        assert "Spin" in info["anims"], f"waterwheel missing Spin anim: {info['anims']}"

    elif fname == "butterfly.glb":
        assert "Flutter" in info["anims"], f"butterfly missing Flutter anim: {info['anims']}"
        assert {"WingL", "WingR"}.issubset(set(info["nodes"])), f"butterfly nodes: {info['nodes']}"

    elif fname == "lilypad.glb":
        assert -0.05 <= info["min"][1] <= 0.01 and info["max"][1] <= 0.14, f"lilypad Y unexpected: {info}"

    elif fname in ("vine_segment.glb", "rope_segment.glb"):
        assert abs(info["min"][1]) < 0.03 and abs(info["max"][1] - 1.0) < 0.03, f"{fname} not tileable Y in [0,1]: {info}"

    elif fname == "ladder_rung.glb":
        assert abs(info["min"][0] + 0.165) < 0.015 and abs(info["max"][0] - 0.165) < 0.015, f"ladder_rung X unexpected: {info}"

    elif fname in ("spike_block.glb", "circular_saw.glb"):
        assert "Spin" in info["anims"], f"{fname} missing Spin anim: {info['anims']}"

    elif fname == "flame.glb":
        assert "Flicker" in info["anims"], f"flame missing Flicker anim: {info['anims']}"

    elif fname == "axe_trap.glb":
        assert abs(info["min"][1] + 1.25) < 0.02, f"axe_trap min Y unexpected: {info}"

    elif fname in ("bridge_plank.glb", "float_platform.glb"):
        assert abs(info["max"][1]) < 0.005, f"{fname} top not flush at Y=0: {info}"

    if fname in (
        "mountain_alpine.glb", "mountain_alpine_b.glb", "grass_tuft.glb", "daisy.glb",
        "mushroom_tan.glb", "mushroom_red.glb", "pebble.glb", "signpost.glb",
        "bridge_post.glb", "spike.glb",
    ):
        assert abs(info["min"][1]) < 0.015, f"{fname} not grounded at Y=0: {info}"


def main() -> None:
    args = parse_cli_args()
    if args.list:
        print(f"Registered world GLB targets ({len(BUILDERS)}):")
        for fname, _ in BUILDERS:
            print(f"  - {fname[:-4]} ({fname})")
        return

    selected: List[BuilderEntry] = BUILDERS
    if args.only:
        wanted = set()
        for raw in args.only:
            for tok in raw.split(","):
                name = tok.strip()
                if not name:
                    continue
                wanted.add(name if name.endswith(".glb") else f"{name}.glb")
        known = {fname for fname, _ in BUILDERS}
        unknown = sorted(wanted - known)
        if unknown:
            raise SystemExit(f"[build_three_world] ERROR: Unknown --only target(s): {', '.join(unknown)}. Use --list.")
        selected = [(fname, fn) for fname, fn in BUILDERS if fname in wanted]

    t0 = time.perf_counter()
    print(f"[build_three_world] Exporting {len(selected)}/{len(BUILDERS)} Draco-compressed world GLBs into: {OUT_DIR}")
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    results: List[Dict[str, object]] = []
    for _fname, fn in selected:
        info = fn()
        verify_asset(info)
        results.append(info)
        vc_tag = "VC" if info["has_vc"] else "--"
        tan_tag = "TAN" if info["has_tangents"] else "---"
        dr_tag = "DRC" if info["has_draco"] else "---"
        cc_tag = "CC" if "KHR_materials_clearcoat" in info["exts"] else "--"
        anim_str = f" anims={info['anims']}" if info["anims"] else ""
        print(
            f"  OK {info['file']:24s} | {info['bytes']:7d} B | "
            f"v={info['verts']:5d} t={info['tris']:5d} m={len(info['materials'])} | "
            f"{dr_tag} {vc_tag} {tan_tag} {cc_tag} | min={info['min']} max={info['max']}{anim_str}"
        )

    if not args.only:
        assert len(results) == 34, f"Expected 34 world GLBs, exported {len(results)}"

    total_bytes = sum(int(r["bytes"]) for r in results)
    total_verts = sum(int(r["verts"]) for r in results)
    total_tris = sum(int(r["tris"]) for r in results)
    elapsed = time.perf_counter() - t0
    print(
        f"[build_three_world] SUCCESS! {len(results)} GLBs exported & verified in {elapsed:.1f}s | "
        f"Total: {total_bytes / 1024.0:.1f} KB ({total_bytes / (1024.0 * 1024.0):.2f} MB), "
        f"{total_verts:,} verts, {total_tris:,} tris."
    )


if __name__ == "__main__":
    main()
