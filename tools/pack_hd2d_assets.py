#!/usr/bin/env python3
"""
pack_hd2d_assets.py — Deterministic HD-2D texture and sprite packer for Super Mango Next.

1. Converts generated flat seamless terrain textures into 512x512 RGBA PNGs
   under assets/hd2d/textures/terrain/.
2. Extracts isolated sprites from the approved System Design Sheets under
   assets/reference/ using exterior flood-fill + soft edge matting, then
   normalizes each sprite into a centered/foot-aligned 256x256 RGBA PNG
   under assets/hd2d/sprites/.
3. Generates a verification contact sheet on a sky-blue checkerboard so every
   cutout edge can be inspected visually.
"""

from collections import deque
from pathlib import Path
import sys
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
REF_DIR = ROOT / "assets" / "reference"
OUT_DIR = ROOT / "assets" / "hd2d"


def is_bg_pixel(r: int, g: int, b: int, bg_rgb: tuple[int, int, int], tol: float, shadow_luma: float) -> bool:
    """Return True if pixel belongs to the studio backdrop or soft floor shadow."""
    dr = r - bg_rgb[0]
    dg = g - bg_rgb[1]
    db = b - bg_rgb[2]
    dist2 = dr * dr + dg * dg + db * db
    if dist2 <= tol * tol:
        return True
    # Soft warm-gray studio floor shadow directly beneath figures:
    # neutral/warm low saturation and relatively bright luminance.
    mx = max(r, g, b)
    mn = min(r, g, b)
    sat = mx - mn
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    if luma >= shadow_luma and sat <= 34 and r >= b + 2 and g >= b:
        return True
    return False


def keep_largest_component(img: Image.Image) -> Image.Image:
    """Keep only the primary connected opaque region (drops stray neighbor slivers)."""
    w, h = img.size
    px = img.load()
    seen = bytearray(w * h)
    best_comp = []
    for y in range(h):
        for x in range(w):
            idx = y * w + x
            if seen[idx] or px[x, y][3] < 24:
                continue
            comp = []
            q = deque([(x, y)])
            seen[idx] = 1
            while q:
                cx, cy = q.popleft()
                comp.append((cx, cy))
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < w and 0 <= ny < h:
                        nidx = ny * w + nx
                        if not seen[nidx] and px[nx, ny][3] >= 24:
                            seen[nidx] = 1
                            q.append((nx, ny))
            if len(comp) > len(best_comp):
                best_comp = comp
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()
    for x, y in best_comp:
        opx[x, y] = px[x, y]
    return out


def remove_backdrop_flood(crop: Image.Image, tol: float = 28.0, shadow_luma: float = 192.0,
                          inner_holes: bool = False) -> Image.Image:
    """Exterior flood-fill backdrop removal with 1-px soft alpha de-fringing."""
    rgba = crop.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()

    # Sample corner average as exact studio backdrop color
    corners = [px[0, 0], px[w - 1, 0], px[0, h - 1], px[w - 1, h - 1]]
    bg_rgb = (
        sum(c[0] for c in corners) // 4,
        sum(c[1] for c in corners) // 4,
        sum(c[2] for c in corners) // 4,
    )

    visited = bytearray(w * h)
    q = deque()

    def try_push(x: int, y: int) -> None:
        idx = y * w + x
        if visited[idx]:
            return
        r, g, b, _ = px[x, y]
        if is_bg_pixel(r, g, b, bg_rgb, tol, shadow_luma):
            visited[idx] = 1
            q.append((x, y))

    for x in range(w):
        try_push(x, 0)
        try_push(x, h - 1)
    for y in range(h):
        try_push(0, y)
        try_push(w - 1, y)

    while q:
        cx, cy = q.popleft()
        if cx > 0:
            try_push(cx - 1, cy)
        if cx + 1 < w:
            try_push(cx + 1, cy)
        if cy > 0:
            try_push(cx, cy - 1)
        if cy + 1 < h:
            try_push(cx, cy + 1)

    # Optionally clear enclosed warm-cream gaps (never touches cool pure-white eyes)
    if inner_holes:
        for y in range(h):
            for x in range(w):
                idx = y * w + x
                if not visited[idx]:
                    r, g, b, _ = px[x, y]
                    if is_bg_pixel(r, g, b, bg_rgb, tol * 0.85, shadow_luma):
                        visited[idx] = 1

    # Clear background pixels
    for y in range(h):
        for x in range(w):
            if visited[y * w + x]:
                px[x, y] = (0, 0, 0, 0)

    # Soft anti-aliased de-fringe on immediate 1-px silhouette boundary
    edge_updates = []
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if visited[y * w + x]:
                continue
            # Check if adjacent to background
            adj_bg = (
                visited[y * w + (x - 1)]
                or visited[y * w + (x + 1)]
                or visited[(y - 1) * w + x]
                or visited[(y + 1) * w + x]
            )
            if not adj_bg:
                continue
            r, g, b, a = px[x, y]
            dr = r - bg_rgb[0]
            dg = g - bg_rgb[1]
            db = b - bg_rgb[2]
            dist = (dr * dr + dg * dg + db * db) ** 0.5
            if dist < 52.0:
                new_a = int(max(0, min(255, (dist - 12.0) / 40.0 * 255.0)))
                # Subtle color un-premultiply away from cream backdrop
                if new_a > 20:
                    f = new_a / 255.0
                    nr = int(max(0, min(255, (r - bg_rgb[0] * (1.0 - f)) / f)))
                    ng = int(max(0, min(255, (g - bg_rgb[1] * (1.0 - f)) / f)))
                    nb = int(max(0, min(255, (b - bg_rgb[2] * (1.0 - f)) / f)))
                    edge_updates.append((x, y, (nr, ng, nb, new_a)))
                else:
                    edge_updates.append((x, y, (0, 0, 0, 0)))

    for x, y, val in edge_updates:
        px[x, y] = val

    return rgba


def fit_sprite(img: Image.Image, size: int = 256, pad: int = 16, align_bottom: bool = False) -> Image.Image:
    """Tight-crop alpha bbox and fit into a uniform square RGBA PNG."""
    bbox = img.getbbox()
    if not bbox:
        return Image.new("RGBA", (size, size), (0, 0, 0, 0))
    tight = img.crop(bbox)
    tw, th = tight.size
    avail = size - 2 * pad
    scale = min(avail / max(1, tw), avail / max(1, th))
    nw = max(1, int(round(tw * scale)))
    nh = max(1, int(round(th * scale)))
    resized = tight.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ox = (size - nw) // 2
    oy = (size - pad - nh) if align_bottom else (size - nh) // 2
    canvas.paste(resized, (ox, oy), resized)
    return canvas


def pack_cast_sheet() -> list[tuple[str, Path]]:
    """Extract Hero, 6 Enemies, and 5 Collectibles from system_sheet_cast_collectibles.jpg."""
    sheet = Image.open(REF_DIR / "system_sheet_cast_collectibles.jpg")
    w, h = sheet.size  # 1344 x 756

    # Exact fractional regions (x0, y0, x1, y1, rel_out_path, align_bottom, tol, shadow_luma, inner_holes)
    items = [
        # Row 1: Mango Hero (3 poses)
        (0.17, 0.04, 0.37, 0.42, "sprites/player/mango_idle.png", True, 30, 168, False),
        (0.39, 0.04, 0.61, 0.42, "sprites/player/mango_run.png",  True, 30, 168, False),
        (0.61, 0.03, 0.84, 0.42, "sprites/player/mango_jump.png", False, 30, 168, False),
        # Row 2: 6 Enemies
        (0.02, 0.44, 0.20, 0.70, "sprites/entities/spider.png",         True, 30, 160, False),
        (0.19, 0.44, 0.365, 0.70, "sprites/entities/jumping_spider.png", True, 30, 160, False),
        (0.36, 0.42, 0.51, 0.70, "sprites/entities/bird.png",           False, 30, 168, False),
        (0.505, 0.42, 0.66, 0.70, "sprites/entities/faster_bird.png",   False, 30, 168, False),
        (0.655, 0.42, 0.815, 0.70, "sprites/entities/fish.png",         False, 30, 168, False),
        (0.815, 0.42, 0.985, 0.70, "sprites/entities/faster_fish.png",  False, 30, 168, False),
        # Row 3: 5 Collectibles
        (0.12, 0.70, 0.27, 0.95, "sprites/collectibles/coin.png",        False, 30, 168, False),
        (0.28, 0.70, 0.42, 0.95, "sprites/collectibles/star_yellow.png", False, 30, 168, False),
        (0.43, 0.70, 0.57, 0.95, "sprites/collectibles/star_green.png",  False, 30, 168, False),
        (0.58, 0.70, 0.72, 0.95, "sprites/collectibles/star_red.png",    False, 30, 168, False),
        (0.72, 0.69, 0.88, 0.96, "sprites/collectibles/last_star.png",   False, 30, 168, False),
    ]

    packed = []
    for x0, y0, x1, y1, rel, bottom, tol, sluma, holes in items:
        crop = sheet.crop((int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)))
        cut = remove_backdrop_flood(crop, tol=tol, shadow_luma=sluma, inner_holes=holes)
        cut = keep_largest_component(cut)
        final = fit_sprite(cut, size=256, pad=16, align_bottom=bottom)
        out_path = OUT_DIR / rel
        out_path.parent.mkdir(parents=True, exist_ok=True)
        final.save(out_path, optimize=True)
        packed.append((rel, out_path))
    return packed


def pack_surfaces_hazards_sheet() -> list[tuple[str, Path]]:
    """Extract Surfaces & Hazards from system_sheet_surfaces_hazards.jpg."""
    sheet = Image.open(REF_DIR / "system_sheet_surfaces_hazards.jpg")
    w, h = sheet.size  # 1344 x 756

    items = [
        # Row 1: Surfaces
        (0.02, 0.14, 0.22, 0.49, "sprites/surfaces/bridge.png",          False, 26, 185, True),
        (0.215, 0.28, 0.278, 0.47, "sprites/surfaces/bouncepad_small.png", True, 24, 200, True),
        (0.274, 0.24, 0.326, 0.47, "sprites/surfaces/bouncepad_medium.png", True, 24, 200, True),
        (0.322, 0.17, 0.382, 0.47, "sprites/surfaces/bouncepad_high.png",  True, 20, 218, True),
        (0.385, 0.20, 0.55, 0.49, "sprites/surfaces/float_platform.png", False, 26, 185, False),
        (0.55, 0.14, 0.66, 0.51, "sprites/surfaces/ladder.png",          False, 26, 185, True),
        (0.67, 0.14, 0.742, 0.51, "sprites/surfaces/vine_green.png",     False, 26, 185, True),
        (0.740, 0.14, 0.795, 0.51, "sprites/surfaces/rope.png",          False, 26, 185, False),
        (0.795, 0.22, 0.98, 0.48, "sprites/surfaces/rail.png",           False, 24, 200, True),
        # Row 2: Hazards
        (0.02, 0.54, 0.21, 0.88, "sprites/hazards/spike.png",            True, 22, 208, False),
        (0.21, 0.54, 0.37, 0.89, "sprites/hazards/spike_block.png",      False, 22, 208, False),
        (0.37, 0.54, 0.525, 0.89, "sprites/hazards/circular_saw.png",    False, 22, 208, False),
        (0.525, 0.50, 0.675, 0.90, "sprites/hazards/axe_trap.png",       False, 22, 208, False),
        (0.68, 0.54, 0.815, 0.89, "sprites/hazards/fire_flame.png",      True, 26, 185, False),
        (0.815, 0.54, 0.96, 0.89, "sprites/hazards/blue_flame.png",      True, 26, 185, False),
    ]

    packed = []
    for x0, y0, x1, y1, rel, bottom, tol, sluma, holes in items:
        crop = sheet.crop((int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)))
        cut = remove_backdrop_flood(crop, tol=tol, shadow_luma=sluma, inner_holes=holes)
        cut = keep_largest_component(cut)
        final = fit_sprite(cut, size=256, pad=14, align_bottom=bottom)
        out_path = OUT_DIR / rel
        out_path.parent.mkdir(parents=True, exist_ok=True)
        final.save(out_path, optimize=True)
        packed.append((rel, out_path))
    return packed


def pack_terrain_textures(src_map: dict[str, Path]) -> list[tuple[str, Path]]:
    """Resize flat seamless terrain textures to 512x512 PNGs."""
    packed = []
    out_dir = OUT_DIR / "textures" / "terrain"
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, src in src_map.items():
        if not src.exists():
            print(f"Skipping missing terrain texture: {src}", file=sys.stderr)
            continue
        img = Image.open(src).convert("RGBA")
        # Center-crop to 1:1 if needed
        w, h = img.size
        s = min(w, h)
        if w != h:
            img = img.crop(((w - s) // 2, (h - s) // 2, (w + s) // 2, (h + s) // 2))
        img = img.resize((512, 512), Image.Resampling.LANCZOS)
        dst = out_dir / f"{name}.png"
        img.save(dst, optimize=True)
        packed.append((f"textures/terrain/{name}.png", dst))
    return packed


def write_contact_sheet(packed: list[tuple[str, Path]], dst: Path) -> None:
    """Composite all packed sprites onto a sky-blue checkerboard for visual QA."""
    cell = 144
    cols = 6
    rows = (len(packed) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * cell, rows * cell), (35, 115, 200, 255))
    draw = ImageDraw.Draw(sheet)
    for y in range(0, rows * cell, 16):
        for x in range(0, cols * cell, 16):
            c = (44, 130, 215, 255) if ((x // 16 + y // 16) % 2 == 0) else (34, 108, 190, 255)
            draw.rectangle((x, y, x + 15, y + 15), fill=c)

    for i, (label, path) in enumerate(packed):
        r, c = divmod(i, cols)
        spr = Image.open(path).convert("RGBA").resize((cell - 16, cell - 16), Image.Resampling.LANCZOS)
        sheet.paste(spr, (c * cell + 8, r * cell + 8), spr)
        short = Path(label).stem
        draw.text((c * cell + 6, r * cell + cell - 14), short, fill=(255, 255, 255, 255))

    dst.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(dst)


def main() -> None:
    packed_sprites = []
    packed_sprites += pack_cast_sheet()
    packed_sprites += pack_surfaces_hazards_sheet()

    # Optional terrain texture arguments: name=path
    terrain_map = {}
    for arg in sys.argv[1:]:
        if "=" in arg:
            k, v = arg.split("=", 1)
            terrain_map[k] = Path(v)
    if terrain_map:
        pack_terrain_textures(terrain_map)

    qa_path = OUT_DIR / "_qa_contact_sheet.png"
    write_contact_sheet(packed_sprites, qa_path)
    print(f"Packed {len(packed_sprites)} sprites and {len(terrain_map)} terrain textures.")
    print(f"QA sheet: {qa_path}")


if __name__ == "__main__":
    main()
