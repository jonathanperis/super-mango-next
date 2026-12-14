"""
Super Mango Whimsy — Three.js Modular Diorama World GLB Builder CLI (Blender 5.3)
================================================================================
Exports all 51 Draco-compressed sculpted matte-clay, brushed-metal & animated
Super Mario Bros. Wonder diorama world GLBs into `public/models/world/`.

Modules (`scripts/blender/world/`):
  - common.py  : glTF Y-up coordinate math, lean materials, COLOR_0 Vertex AO, Draco export & verification
  - terrain.py : 5 pillowy grass caps (incl. mid_b) + 6 sculpted clay/boulder blocks (incl. dirt_stone_inlay & river_cliff_base)
  - scenery.py : mountain_alpine{_b}, pine_tree (2m), tree_round_canopy (2m), hill_mound_striped, stone_arch,
                 cloud_puff{,_wide,_tall}, waterwheel (2m, Spin), butterfly (Flutter), lilypad
  - props.py   : grass_tuft, daisy, mushroom_{tan,red}, pebble, cliff_moss_drape, waterfall_rocks, meadow_bush,
                 flower_cluster, fg_fern_frond, vine_segment, ladder_rung, ladder_rail_post, rope_segment,
                 signpost (2m), checkpoint_flag (3m, IdleWave/Raise), dewdrop_leaf, bridge_anchor_bracket, wooden_fence
  - hazards.py : bridge_{plank,post}, float_platform (2m), bouncepad (Idle/Bounce), spike, spike_block (Spin),
                 circular_saw (Spin), axe_trap, flame (Flicker)

Usage:
  Full build (all 50 GLBs):
    /opt/homebrew/bin/blender --background --python-exit-code 1 --python scripts/blender/world.py

  Selective rebuild:
    /opt/homebrew/bin/blender --background --python-exit-code 1 --python scripts/blender/world.py -- --only meadow_bush,stone_arch

  List available asset names:
    /opt/homebrew/bin/blender --background --python-exit-code 1 --python scripts/blender/world.py -- --list
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path
from typing import Callable, Dict, List, Tuple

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
    build_bridge_anchor_bracket,
    build_checkpoint_flag,
    build_cliff_moss_drape,
    build_daisy,
    build_dewdrop_leaf,
    build_fg_fern_frond,
    build_flower_cluster,
    build_grass_tuft,
    build_ladder_rail_post,
    build_ladder_rung,
    build_meadow_bush,
    build_mushroom,
    build_pebble,
    build_rope_segment,
    build_signpost,
    build_vine_segment,
    build_waterfall_rocks,
    build_wooden_fence,
)
from world.scenery import (
    build_butterfly,
    build_cloud_puff,
    build_cloud_puff_tall,
    build_cloud_puff_wide,
    build_hill_mound_striped,
    build_lilypad,
    build_mountain_alpine,
    build_mountain_alpine_b,
    build_pine_tree,
    build_stone_arch,
    build_tree_round_canopy,
    build_waterwheel,
)
from world.terrain import (
    build_dirt_deep_block,
    build_dirt_slab_wide,
    build_dirt_stone_inlay,
    build_dirt_zigzag_block,
    build_dirt_zigzag_block_b,
    build_grass_cap,
    build_river_cliff_base,
)


BuilderEntry = Tuple[str, Callable[[], Dict[str, object]]]

BUILDERS: List[BuilderEntry] = [
    # --- Modular Terrain (11) ---
    ("grass_cap_single.glb",      lambda: build_grass_cap("single")),
    ("grass_cap_left.glb",        lambda: build_grass_cap("left")),
    ("grass_cap_mid.glb",         lambda: build_grass_cap("mid")),
    ("grass_cap_mid_b.glb",       lambda: build_grass_cap("mid_b")),
    ("grass_cap_right.glb",       lambda: build_grass_cap("right")),
    ("dirt_zigzag_block.glb",     build_dirt_zigzag_block),
    ("dirt_zigzag_block_b.glb",   build_dirt_zigzag_block_b),
    ("dirt_deep_block.glb",       build_dirt_deep_block),
    ("dirt_slab_wide.glb",        build_dirt_slab_wide),
    ("dirt_stone_inlay.glb",      build_dirt_stone_inlay),
    ("river_cliff_base.glb",      build_river_cliff_base),
    # --- Alpine Scenery, Multi-Plane Parallax & Living Setpieces (12) ---
    ("mountain_alpine.glb",       build_mountain_alpine),
    ("mountain_alpine_b.glb",     build_mountain_alpine_b),
    ("pine_tree.glb",             build_pine_tree),
    ("tree_round_canopy.glb",     build_tree_round_canopy),
    ("hill_mound_striped.glb",    build_hill_mound_striped),
    ("stone_arch.glb",            build_stone_arch),
    ("cloud_puff.glb",            build_cloud_puff),
    ("cloud_puff_wide.glb",       build_cloud_puff_wide),
    ("cloud_puff_tall.glb",       build_cloud_puff_tall),
    ("waterwheel.glb",            build_waterwheel),
    ("butterfly.glb",             build_butterfly),
    ("lilypad.glb",               build_lilypad),
    # --- Lush Flora, Climbables, Architecture & Checkpoint Flag (19) ---
    ("grass_tuft.glb",            build_grass_tuft),
    ("daisy.glb",                 build_daisy),
    ("mushroom_tan.glb",          lambda: build_mushroom("tan")),
    ("mushroom_red.glb",          lambda: build_mushroom("red")),
    ("pebble.glb",                build_pebble),
    ("cliff_moss_drape.glb",      build_cliff_moss_drape),
    ("waterfall_rocks.glb",       build_waterfall_rocks),
    ("meadow_bush.glb",           build_meadow_bush),
    ("flower_cluster.glb",        build_flower_cluster),
    ("fg_fern_frond.glb",         build_fg_fern_frond),
    ("vine_segment.glb",          build_vine_segment),
    ("ladder_rung.glb",           build_ladder_rung),
    ("ladder_rail_post.glb",      build_ladder_rail_post),
    ("rope_segment.glb",          build_rope_segment),
    ("signpost.glb",              build_signpost),
    ("checkpoint_flag.glb",       build_checkpoint_flag),
    ("dewdrop_leaf.glb",          build_dewdrop_leaf),
    ("bridge_anchor_bracket.glb", build_bridge_anchor_bracket),
    ("wooden_fence.glb",          build_wooden_fence),
    # --- Surfaces, Bridges, Bouncepad & Hazards (9) ---
    ("bridge_plank.glb",          build_bridge_plank),
    ("bridge_post.glb",           build_bridge_post),
    ("float_platform.glb",        build_float_platform),
    ("bouncepad.glb",             build_bouncepad),
    ("spike.glb",                 build_spike),
    ("spike_block.glb",           build_spike_block),
    ("circular_saw.glb",          build_circular_saw),
    ("axe_trap.glb",              build_axe_trap),
    ("flame.glb",                 build_flame),
]

MATTE_NO_CLEARCOAT = {
    "grass_cap_single.glb",
    "grass_cap_left.glb",
    "grass_cap_mid.glb",
    "grass_cap_mid_b.glb",
    "grass_cap_right.glb",
    "dirt_zigzag_block.glb",
    "dirt_zigzag_block_b.glb",
    "dirt_deep_block.glb",
    "dirt_slab_wide.glb",
    "dirt_stone_inlay.glb",
    "river_cliff_base.glb",
    "mountain_alpine.glb",
    "mountain_alpine_b.glb",
    "pine_tree.glb",
    "tree_round_canopy.glb",
    "hill_mound_striped.glb",
    "stone_arch.glb",
    "cloud_puff.glb",
    "cloud_puff_wide.glb",
    "cloud_puff_tall.glb",
    "waterwheel.glb",
    "grass_tuft.glb",
    "pebble.glb",
    "cliff_moss_drape.glb",
    "waterfall_rocks.glb",
    "meadow_bush.glb",
    "fg_fern_frond.glb",
    "vine_segment.glb",
    "ladder_rung.glb",
    "ladder_rail_post.glb",
    "rope_segment.glb",
    "signpost.glb",
    "bridge_anchor_bracket.glb",
    "wooden_fence.glb",
    "bridge_plank.glb",
    "bridge_post.glb",
}


def parse_cli_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(
        prog="world.py",
        description="Build sculpted Draco-compressed Whimsy diorama world GLBs for Super Mango Whimsy.",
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
        if fname in ("grass_cap_mid.glb", "grass_cap_mid_b.glb"):
            assert abs(info["min"][0] + 0.5) < 0.002 and abs(info["max"][0] - 0.5) < 0.002, f"{fname} X seam mismatch: {info}"

    elif fname in ("dirt_zigzag_block.glb", "dirt_zigzag_block_b.glb", "dirt_deep_block.glb", "dirt_slab_wide.glb", "dirt_stone_inlay.glb"):
        half = 1.0 if fname == "dirt_slab_wide.glb" else 0.5
        assert info["has_vc"] and info["has_tangents"], f"Missing VC/TAN on {fname}"
        assert abs(info["min"][0] + half) < 0.005 and abs(info["max"][0] - half) < 0.005, f"{fname} X: {info}"
        assert abs(info["min"][1] + 1.0) < 0.005 and abs(info["max"][1] - 0.0) < 0.005, f"{fname} Y: {info}"
        assert abs(info["min"][2] + 0.71) < 0.005 and abs(info["max"][2] - 0.71) < 0.005, f"{fname} Z: {info}"
        if fname in ("dirt_zigzag_block.glb", "dirt_deep_block.glb", "dirt_slab_wide.glb"):
            assert int(info["tris"]) <= 2200, f"{fname} exceeded 2,200 tris cap: {info['tris']}"

    elif fname == "river_cliff_base.glb":
        assert info["has_vc"] and info["has_tangents"], f"Missing VC/TAN on {fname}"
        assert abs(info["min"][0] + 0.5) < 0.005 and abs(info["max"][0] - 0.5) < 0.005, f"{fname} X: {info}"
        assert abs(info["min"][1] + 1.0) < 0.005 and abs(info["max"][1] - 0.0) < 0.005, f"{fname} Y: {info}"
        assert abs(info["min"][2] + 0.86) < 0.005 and abs(info["max"][2] - 0.86) < 0.005, f"{fname} Z: {info}"
        assert int(info["tris"]) <= 1400, f"{fname} exceeded 1,400 tris cap: {info['tris']}"

    elif fname == "pine_tree.glb":
        assert len(info["materials"]) <= 2, f"pine_tree should use <=2 materials, got {info['materials']}"
        assert info["has_vc"], "pine_tree missing COLOR_0"

    elif fname == "tree_round_canopy.glb":
        assert len(info["materials"]) <= 2, f"tree_round_canopy should use <=2 materials, got {info['materials']}"

    elif fname == "signpost.glb":
        assert len(info["materials"]) <= 2, f"signpost should be consolidated to <=2 materials, got {info['materials']}"

    elif fname == "checkpoint_flag.glb":
        assert len(info["materials"]) == 3, f"checkpoint_flag should be consolidated to 3 materials, got {info['materials']}"
        assert {"IdleWave", "Raise"}.issubset(set(info["anims"])), f"checkpoint_flag anims: {info['anims']}"
        assert {"FlagPole", "Finial", "FlagBanner"}.issubset(set(info["nodes"])), f"checkpoint_flag nodes: {info['nodes']}"
        assert 1.15 <= info["max"][1] <= 1.38, f"checkpoint_flag height unexpected: {info}"

    elif fname == "waterwheel.glb":
        assert len(info["materials"]) == 2, f"waterwheel should be consolidated to 2 materials, got {info['materials']}"
        assert "Spin" in info["anims"], f"waterwheel missing Spin anim: {info['anims']}"

    elif fname == "float_platform.glb":
        assert len(info["materials"]) <= 3, f"float_platform should have <=3 materials, got {info['materials']}"
        assert "FloatCrystalRune" in info["materials"], f"float_platform missing FloatCrystalRune material: {info['materials']}"
        assert abs(info["max"][1]) < 0.005, f"float_platform top not flush at Y=0: {info}"

    elif fname == "bouncepad.glb":
        assert {"Idle", "Bounce"}.issubset(set(info["anims"])), f"bouncepad anims: {info['anims']}"
        assert {"Base", "Spring", "Cap"}.issubset(set(info["nodes"])), f"bouncepad nodes: {info['nodes']}"

    elif fname == "butterfly.glb":
        assert "Flutter" in info["anims"], f"butterfly missing Flutter anim: {info['anims']}"
        assert {"WingL", "WingR"}.issubset(set(info["nodes"])), f"butterfly nodes: {info['nodes']}"

    elif fname == "lilypad.glb":
        assert -0.05 <= info["min"][1] <= 0.01 and info["max"][1] <= 0.14, f"lilypad Y unexpected: {info}"

    elif fname in ("vine_segment.glb", "rope_segment.glb", "ladder_rail_post.glb"):
        assert abs(info["min"][1]) < 0.03 and abs(info["max"][1] - 1.0) < 0.03, f"{fname} not tileable Y in [0,1]: {info}"

    elif fname == "ladder_rung.glb":
        assert abs(info["min"][0] + 0.165) < 0.015 and abs(info["max"][0] - 0.165) < 0.015, f"ladder_rung X unexpected: {info}"

    elif fname == "wooden_fence.glb":
        assert abs(info["min"][0] + 0.50) < 0.015 and abs(info["max"][0] - 0.50) < 0.015, f"wooden_fence X unexpected: {info}"

    elif fname == "cliff_moss_drape.glb":
        assert info["max"][1] <= 0.04 and info["min"][1] >= -0.50, f"cliff_moss_drape hang unexpected: {info}"

    elif fname in ("spike_block.glb", "circular_saw.glb"):
        assert "Spin" in info["anims"], f"{fname} missing Spin anim: {info['anims']}"

    elif fname == "flame.glb":
        assert "Flicker" in info["anims"], f"flame missing Flicker anim: {info['anims']}"

    elif fname == "axe_trap.glb":
        assert abs(info["min"][1] + 1.25) < 0.02, f"axe_trap min Y unexpected: {info}"

    elif fname == "bridge_plank.glb":
        assert abs(info["max"][1]) < 0.005, f"bridge_plank top not flush at Y=0: {info}"

    if fname in (
        "mountain_alpine.glb", "mountain_alpine_b.glb", "pine_tree.glb", "tree_round_canopy.glb",
        "hill_mound_striped.glb", "stone_arch.glb", "grass_tuft.glb", "daisy.glb",
        "mushroom_tan.glb", "mushroom_red.glb", "pebble.glb", "waterfall_rocks.glb",
        "meadow_bush.glb", "flower_cluster.glb", "fg_fern_frond.glb", "signpost.glb",
        "checkpoint_flag.glb", "dewdrop_leaf.glb", "bridge_anchor_bracket.glb",
        "wooden_fence.glb", "bridge_post.glb", "bouncepad.glb", "spike.glb",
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
            raise SystemExit(f"[world.py] ERROR: Unknown --only target(s): {', '.join(unknown)}. Use --list.")
        selected = [(fname, fn) for fname, fn in BUILDERS if fname in wanted]

    t0 = time.perf_counter()
    print(f"[world.py] Exporting {len(selected)}/{len(BUILDERS)} Draco-compressed world GLBs into: {OUT_DIR}")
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
            f"  OK {info['file']:26s} | {info['bytes']:7d} B | "
            f"v={info['verts']:5d} t={info['tris']:5d} m={len(info['materials'])} | "
            f"{dr_tag} {vc_tag} {tan_tag} {cc_tag} | min={info['min']} max={info['max']}{anim_str}"
        )

    if not args.only:
        assert len(results) == 51, f"Expected 51 world GLBs, exported {len(results)}"

    total_bytes = sum(int(r["bytes"]) for r in results)
    total_verts = sum(int(r["verts"]) for r in results)
    total_tris = sum(int(r["tris"]) for r in results)
    elapsed = time.perf_counter() - t0
    print(
        f"[world.py] SUCCESS! {len(results)} GLBs exported & verified in {elapsed:.1f}s | "
        f"Total: {total_bytes / 1024.0:.1f} KB ({total_bytes / (1024.0 * 1024.0):.2f} MB), "
        f"{total_verts:,} verts, {total_tris:,} tris."
    )
    if not args.only:
        assert total_bytes < int(0.95 * 1024 * 1024), f"Total world GLB size {total_bytes/1048576:.2f} MB exceeded 0.95 MB cap!"


if __name__ == "__main__":
    main()
