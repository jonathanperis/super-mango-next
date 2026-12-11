# Super Mango Next — Master System Design Sheet (HD-2D Art & Asset Bible)

> **North Star Visual Reference:** [`assets/reference/master_design_sheet.jpg`](../assets/reference/master_design_sheet.jpg)
> **Style Sheets:**
> - Cast & Collectibles: [`assets/reference/system_sheet_cast_collectibles.jpg`](../assets/reference/system_sheet_cast_collectibles.jpg)
> - Biomes & Terrain: [`assets/reference/system_sheet_biomes_terrain.jpg`](../assets/reference/system_sheet_biomes_terrain.jpg)
> - Surfaces & Hazards: [`assets/reference/system_sheet_surfaces_hazards.jpg`](../assets/reference/system_sheet_surfaces_hazards.jpg)

---

## 1. Visual Identity & Art Direction

**Core Aesthetic:** *Chunky Stylized 3D Miniature Toy / Matte-Clay Diorama* (inspired by *Link's Awakening* remake, *Kirby*, and *Captain Toad*, rooted in Super Mango's original silhouettes and high-contrast arcade palette).

### Global Rules (Never Break These Across Assets)
1. **Camera & Perspective:**
   - Side-scrolling **HD-2D** camera with a **~15° top-down tilt** and narrow telephoto FOV (**28°–32°**) so top grass surfaces and subtle block depth are clearly visible without distorting platforming jump distances.
   - All 2.5D billboard sprites (Hero, Enemies, Props) are rendered from this same slight top-down side profile so they sit naturally on top of 3D extruded blocks.
2. **Lighting Rig:**
   - **Key Light:** Warm sunlit directional light from upper-left-front, normalized direction `(-0.45, 0.85, 0.55)`, tint `#FFF7E6`.
   - **Hemisphere Ambient:** Cool sky fill from above (`#B8DCFF`) + warm terracotta ground bounce from below (`#D99B72`).
   - **Rim / Sheen:** Soft satin-vinyl rim highlight along upper-back silhouettes to give tactile toy/clay depth.
   - **Grounding:** Every airborne or grounded actor casts a **soft dark contact shadow disk** straight down onto the nearest platform/floor surface directly beneath it (`opacity` fades smoothly with height above ground).
3. **Materials & Forms:**
   - **Zero sharp razor edges** on terrain or characters — everything has generous **rounded clay/vinyl bevels**.
   - **Surface contrast rule:**
     - *Terrain & scenery* = **Matte clay / soft satin** (low specular, subtle sculptural relief) so backgrounds and blocks never visually compete with gameplay actors.
     - *Hero, Enemies, Collectibles & Hazard Cores* = **Satin-to-glossy vinyl / candy-gloss / brushed metal** so interactive things pop immediately at 60 FPS.
   - **No pixel-art outlines or mixed pixel grids.** Crisp, clean, high-resolution textures filtered with `TEXTURE_FILTER_BILINEAR` (and mipmaps on 3D terrain textures).

### Canonical Color Palette (HEX Locks)

| Role | Token | HEX | Usage |
| :--- | :--- | :--- | :--- |
| **Hero Mango Body** | `mango-red` | `#E83B45` | Mango main cherry-red body, high bouncepad cap, saw/axe danger hubs |
| **Hero Mango Belly** | `mango-coral` | `#FF8C82` | Mango belly highlight, goal star glow |
| **Hero Stem / Wood** | `timber-brown` | `#8C5332` | Mango stem, bridge planks, ladder rails |
| **Lush Turf Top** | `turf-green` | `#63C74D` | Grass platform caps, foliage tufts, small bouncepad, pine trees |
| **Turf Highlight** | `turf-lime` | `#9CE659` | Top grass sunlit rim, spider face tint |
| **Terracotta Earth** | `earth-clay` | `#C77B4A` | Zig-zag upper dirt stratum, lower modular clay blocks |
| **Earth Shadow** | `earth-deep` | `#8A4E2B` | Zig-zag carved recesses, block bevel AO |
| **Glacial Sky Top** | `sky-azure` | `#1E88F5` | Creator's Playground upper sky zenith |
| **Glacial Sky Horizon** | `sky-mist` | `#8CD6FF` | Horizon haze & atmospheric depth fog |
| **Mountain Slate** | `slate-peak` | `#6E879E` | Distant faceted mountains, stone/rock tilesets |
| **Collectible Gold** | `coin-gold` | `#FFD23F` | Coins, yellow health star, medium bouncepad |
| **Hazard Steel** | `steel-blade` | `#B8C7D6` | Spikes, circular saw teeth, axe blade |
| **Volcanic Ember** | `lava-glow` | `#FF6B1A` | Volcanic Depths lava, fire flames, jumping spider legs |
| **Arcane Flame** | `flame-cyan` | `#2EE6FF` | Blue flame hazards |

---

## 2. World Coordinate & Depth-Plane Specification

**Zero-Breakage Principle:** All gameplay physics, collision boxes, TOML levels, labs, ghosts, and editor snapping stay in the original **`400 × 300`** logical coordinate space (`TILE_SIZE = 48`, `FLOOR_Y = 252`, `FLOOR_GAP_W = 32`).

### 2D Logical → 3D HD-2D Mapping
- **Scale:** `1.0` 3D world unit = `TILE_SIZE` (`48.0f` logical pixels).
- **Axes:**
  - `X_3d = world_x / 48.0f`
  - `Y_3d = (GAME_H - world_y) / 48.0f` (Y-up in 3D, so `FLOOR_Y = 252` maps to `Y_3d = 1.0f`)
  - `Z_3d` = Depth plane (camera looks toward `-Z` from `Z = +14.0f`).
- **Render Resolution:**
  - Gameplay HD-2D `RenderTexture2D` renders at **`1200 × 900`** (exact 3× of `400 × 300`, keeping 100% 4:3 alignment with existing HUD, menus, input pointer inversion, and editor coordinates) with depth buffer and bilinear filtering.

### Depth-Plane (`Z`) Table

| Plane | `Z` Range | What Lives Here |
| :--- | :--- | :--- |
| **Foreground Mist / Framing** | `+1.6` to `+2.8` | Subtle scrolling fog/smoke wisps (never obscuring hitboxes) |
| **Front Playable Rim** | `+0.65` | Front overhang lip of 3D platforms, water/lava front wave |
| **Gameplay Center (`Z = 0`)** | `-0.2` to `+0.3` | **Hero Mango**, **Enemies**, **Collectibles**, **Hazards**, **Bridges**, **Bouncepads**, **Climbables** |
| **Playable Terrain Body** | `-0.75` to `+0.65` | Extruded 3D **Floor** & **Platforms** (total depth `1.4` units) |
| **Back Playable Decor** | `-0.55` | Background rails, wall ladders, vines, subtle grass/flower tufts behind actors |
| **Near Diorama Background** | `-4.0` to `-9.0` | Floating miniature grass islands, sculpted clay pine trees, castle pillars |
| **Far Diorama Horizon** | `-14.0` to `-24.0` | Faceted snowy/volcanic mountain peaks, puffy matte-white clouds |
| **Sky Dome / Backdrop** | `-30.0` | Smooth vertical gradient sky quad (Glacial Azure / Volcanic Ember) |

---

## 3. Complete Asset Inventory & HD-2D Pipeline Mapping

Every single one of the **73 original sprites** in `assets/sprites/` maps cleanly to one of four HD-2D asset strategies:
- **`3D-TEX`** — Seamless flat texture wrapped onto procedural beveled 3D diorama block geometry.
- **`3D-MESH`** — Procedural lit 3D geometry built in C (`src/render/hd2d/`) with material/texture.
- **`2.5D-SPR`** — High-resolution transparent RGBA PNG (rendered as a grounded 2.5D billboard with contact shadow + procedural squash/stretch).
- **`PARALLAX`** — Layered 3D backdrop plane or low-poly diorama prop placed at `-Z`.

### A. Hero (`assets/hd2d/sprites/player/`)

| Original Asset | HD-2D Type | Target Spec & Notes |
| :--- | :--- | :--- |
| `player/player.png` (6 rows: idle, walk, jump, fall, climb, hurt) | `2.5D-SPR` | High-res `256×256` per frame RGBA PNGs (anchor: bottom-center feet at `y = 236`). Cherry-red Mango with tiny brown stem, coral belly, expressive eyes. Enhanced in engine with squash/stretch on jump & landing + projected ground shadow. |

### B. Enemies (`assets/hd2d/sprites/entities/`)

| Original Asset | HD-2D Type | Target Spec & Notes |
| :--- | :--- | :--- |
| `entities/spider.png` | `2.5D-SPR` | `256×192` × 3 walk frames. Emerald-green domed shell, lime face, bright-red legs. |
| `entities/jumping_spider.png` | `2.5D-SPR` | `256×192` × 3 frames + procedural crouch/stretch. Slate-navy shell, icy blue face, vivid orange legs. |
| `entities/bird.png` | `2.5D-SPR` | `256×192` × 3 wing-flap frames. Plump warm tangerine-orange bird, yellow beak, gold wings. |
| `entities/faster_bird.png` | `2.5D-SPR` | `256×192` × 3 wing-flap frames. Vivid magenta-violet bird, yellow beak, pink wings. |
| `entities/fish.png` | `2.5D-SPR` | `256×256` × 2 swim/leap frames. Plump royal-purple fish, golden-orange fins/lips. |
| `entities/faster_fish.png` | `2.5D-SPR` | `256×256` × 2 swim/leap frames. Cobalt-blue fish, amber-orange fins/lips. |

### C. Collectibles (`assets/hd2d/sprites/collectibles/` & `3D-MESH`)

| Original Asset | HD-2D Type | Target Spec & Notes |
| :--- | :--- | :--- |
| `collectibles/coin.png` | `3D-MESH` + `3D-TEX` | Spinning beveled 3D golden cylinder with embossed slot texture (`256×256`) + specular sheen (2.5D sprite icon fallback for HUD/editor palette). |
| `collectibles/star_yellow.png` | `2.5D-SPR` / `3D-MESH` | Plump candy-gloss yellow 5-point star with bob & gentle spin (`256×256`). |
| `collectibles/star_green.png` | `2.5D-SPR` / `3D-MESH` | Plump candy-gloss emerald-green 5-point star (`256×256`). |
| `collectibles/star_red.png` | `2.5D-SPR` / `3D-MESH` | Plump candy-gloss ruby-red 5-point star (`256×256`). |
| `collectibles/last_star.png` | `2.5D-SPR` / `3D-MESH` | Larger radiant coral-pink/gold goal star with gentle sparkle ring (`256×256`). |

### D. Terrain & Biome Tilesets (`assets/hd2d/textures/terrain/`)

Each biome uses a **3-texture modular 3D block set** (`512×512` seamless PNGs) wrapped onto beveled 3D extruded blocks, so **any TOML rectangle `(x, y, w, h)`** automatically renders as a lush 3D diorama structure:
- `*_top.png` — Seamless orthographic top-down surface (grass pillow, snow, stone, cloud, leaf)
- `*_front_top.png` — Top-row front/side face (e.g., scalloped grass overhang + zig-zag carved dirt)
- `*_front_deep.png` — Lower-row stacked foundation blocks for tall pillars & floor bedrock

| Original Tileset / Platform | HD-2D Type | Material Look |
| :--- | :--- | :--- |
| `levels/grass_tileset.png`, `grass_platform.png` | `3D-TEX` + `3D-MESH` | Leaf-green scalloped turf cap + carved zig-zag terracotta clay + stacked clay foundation + seeded mini tufts/flowers/mushrooms on top! |
| `levels/grass_rock_tileset.png`, `grass_rock_platform.png` | `3D-TEX` + `3D-MESH` | Leaf-green turf cap over cool slate-blue carved stone blocks. |
| `levels/stone_tileset.png`, `stone_platform.png` | `3D-TEX` + `3D-MESH` | Weathered slate-blue chiseled stone with beveled border trim. |
| `levels/brick_tileset.png`, `brick_platform.png` | `3D-TEX` + `3D-MESH` | Dark indigo-slate masonry bricks with light-slate beveled coping. |
| `levels/cloud_tileset.png` | `3D-TEX` + `3D-MESH` | Plump matte-white sculpted cloud cushion blocks with sky-blue underside shading. |
| `levels/leaf_tileset.png`, `leaf_platform.png` | `3D-TEX` + `3D-MESH` | Layered rounded emerald clay foliage blocks. |
| *(Volcanic Biome Override)* | `3D-TEX` + `3D-MESH` | Charcoal-obsidian zig-zag rock with glowing molten ember crevices. |

### E. Interactive Surfaces & Climbables (`assets/hd2d/textures/surfaces/` & `sprites/surfaces/`)

| Original Asset | HD-2D Type | Target Spec & Notes |
| :--- | :--- | :--- |
| `surfaces/bridge.png` | `3D-MESH` + `3D-TEX` | Individual 3D wooden planks with slight catenary curve, corner timber posts, and braided rope rails (crumble animation tilts & drops planks in 3D!). |
| `surfaces/float_platform.png` | `3D-MESH` + `3D-TEX` | Chunky beveled hovering wood/stone slab with soft underside shadow. |
| `surfaces/bouncepad_small/medium/high.png` | `3D-MESH` / `2.5D-SPR` | Coiled white metallic spring + glossy vinyl pad (green / gold / cherry-red) with live spring squash/rebound animation! |
| `surfaces/ladder.png` | `3D-MESH` / `2.5D-SPR` | Chunky warm-wood rails & rounded rungs mounted just behind `Z = 0`. |
| `surfaces/rope.png` | `3D-MESH` / `2.5D-SPR` | Twisted braided hemp cylinder hanging vertically. |
| `surfaces/vine_green.png`, `vine_brown.png` | `2.5D-SPR` | Sculpted clay vines with cute rounded leaves (lush green / dry autumn brown). |
| `surfaces/rail.png` | `3D-MESH` | Dark-steel mechanical track rail with rivets at `Z = -0.35`. |

### F. Hazards (`assets/hd2d/sprites/hazards/` & `3D-MESH`)

| Original Asset | HD-2D Type | Target Spec & Notes |
| :--- | :--- | :--- |
| `hazards/spike.png`, `spike_platform.png` | `3D-MESH` | Brushed metallic silver cones mounted on chunky beveled steel base strip. |
| `hazards/spike_block.png` | `3D-MESH` | Chunky iron cube with 4-way metallic spikes and glossy red danger core. |
| `hazards/circular_saw.png` | `2.5D-SPR` / `3D-MESH` | Rotating 8-tooth brushed steel blade with crimson center hub (`256×256`). |
| `hazards/axe_trap.png` | `3D-MESH` / `2.5D-SPR` | Swinging dark-steel pendulum arm, red pivot pin, gleaming curved axe blade. |
| `hazards/fire_flame.png`, `blue_flame.png` | `2.5D-SPR` | Glossy emissive sculpted flame plumes (orange-gold / arcane cyan) with flicker scale animation. |

### G. Backgrounds, Foregrounds & Liquids (`assets/hd2d/scenery/`)

| Original Assets | HD-2D Type | Target Spec & Notes |
| :--- | :--- | :--- |
| `backgrounds/sky_blue*`, `sky_fire*` | `PARALLAX` | Smooth shader/gradient sky dome (Glacial Azure / Volcanic Ember). |
| `backgrounds/glacial_mountains*`, `volcanic_mountains*` | `3D-MESH` / `PARALLAX` | Faceted 3D low-poly snow-capped / obsidian-lava peaks at `Z = -16` to `-22` + distant floating miniature grass islands with clay pine trees (`Z = -6` to `-10`). |
| `backgrounds/clouds_*`, `smoke_*` | `PARALLAX` | Sculpted puffy matte-white clouds (or glowing ember smoke puffs) drifting in 3D space. |
| `backgrounds/castle_pillars.png`, `forest_leafs.png` | `PARALLAX` | Midground architectural columns / lush leafy canopy planes at `Z = -5`. |
| `foregrounds/water.png`, `lava.png` | `3D-MESH` + `3D-TEX` | Translucent turquoise water / glowing molten lava strip in floor gaps with animated wave crest. |
| `foregrounds/fog_*`, `clouds.png`, `smoke.png` | `PARALLAX` | Soft translucent foreground mist bands at `Z = +1.8` (respects `reduced_motion` & editor Fog toggle). |

### H. UI, Menus & Editor (`assets/hd2d/ui/`)

| Original Asset | HD-2D Type | Target Spec & Notes |
| :--- | :--- | :--- |
| `screens/start_menu_logo.png` | `2.5D-SPR` | Sculpted chunky 3D-extruded **`SUPER MANGO NEXT`** toy logo (bright green `SUPER`, cherry-red `MANGO`, gold `NEXT` badge). |
| `screens/hud_coins.png` + hearts/stars | `2.5D-SPR` | Tactile glossy coin & heart icons matching the diorama finish. |
| Editor Canvas (`src/editor/canvas.c`) | **Shared `hd2d` Renderer** | Live WYSIWYG HD-2D diorama viewport with crisp 2D overlays (selection boxes, resize handles, patrol paths, snap grid, validation banners) + instant **HD-2D / 2D Blueprint** toggle! |

---

## 4. Production Asset Standards & Tooling Contract

1. **Directory Layout:** Keep legacy `assets/sprites/` intact (so classic fallback & existing unit tests never break) and store all new HD-2D art under `assets/hd2d/`:
   - `assets/hd2d/textures/terrain/` (`512×512` seamless RGBA PNGs)
   - `assets/hd2d/sprites/player/`, `entities/`, `collectibles/`, `hazards/`, `surfaces/`, `ui/` (`256×256` or `256×192` transparent RGBA PNGs)
   - `assets/hd2d/scenery/` (parallax clouds, mountains, foliage props)
   - `assets/shaders/` (`hd2d_lit.vs`, `hd2d_lit.fs` — GLSL 330 desktop + GLSL 100 WebGL)
2. **Deterministic Packing (`tools/pack_hd2d_assets.py`):**
   - Every Nano Banana 3 batch generation runs through a deterministic Pillow script that:
     - Verifies clean alpha cutouts / chroma cleanup (no fringe halos)
     - Centers sprites to exact canonical footline/centroid anchors
     - Downscales cleanly with Lanczos to target power-of-two / uniform cell dimensions
     - Validates seamless edges on terrain textures
3. **Engine Architecture (`src/render/hd2d/`):**
   - `hd2d_scene.h/.c` — Shared 3D camera, lighting shader, beveled block builder, contact shadow projector, and diorama backdrop renderer
   - `hd2d_assets.h/.c` — Loads/caches HD-2D textures & procedural meshes (with automatic graceful fallback to procedurally shaded clay colors if a texture isn't generated yet!)
   - `hd2d_game.c` — Hooks cleanly into `src/render/game_render.c` (with live `F2` HD-2D / Classic 2D toggle)
   - `hd2d_editor.c` — Hooks cleanly into `src/editor/canvas.c` so the standalone level editor renders the exact same HD-2D world in real time while preserving 100% of existing editing tools!

---

## 5. Phased Implementation Roadmap

1. **Phase 1 — Foundation & System Design Sheet** *(In Progress)*
   - Clone `super-mango-next` with full history, enable raylib 6.2 3D (`RMODELS` + `CAMERA_SYSTEM`), lock Master Design Sheet & System Design Sheets.
2. **Phase 2 — Core HD-2D Engine & Creator's Playground Vertical Slice**
   - Build `src/render/hd2d/` (3D diorama camera, custom lighting shader, beveled 3D blocks, 3D bridges, spinning 3D coins, contact shadows, 3D mountains/clouds/islands).
   - Generate & pack Phase 2 production textures/sprites (Grass/Earth blocks, Mango, Spider, Coin, Bridge).
   - Wire into `game_render.c` (play Creator's Playground in real HD-2D!) + wire live HD-2D preview into `super-mango-editor`.
3. **Phase 3 — Full Cast, Hazards, Surfaces & Volcanic Depths Biome**
   - Generate & pack all remaining 5 enemies, 7 hazards, 10 surfaces, 5 terrain biomes, Volcanic Depths sky/lava/obsidian kit.
4. **Phase 4 — Polish, Branding, Editor UX & WebAssembly Build**
   - `SUPER MANGO NEXT` title screen & HUD refresh, editor HD-2D polish, WebGL2 / Emscripten shader verification, full test + ASan/UBSan pass.
