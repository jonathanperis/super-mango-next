# Super Mango Next — Session Handoff

**Date:** 2026-12-10
**Repo:** `/Users/jonathanperis/Projetos/jonathanperis/super-mango-next`
**Branch:** `main` (cloned from `super-mango-editor` with full commit history; `origin` remote removed)
**Goal:** Evolve Super Mango (both the **game** and the **standalone level editor**) into a **Chunky Stylized 3D Toy / Matte-Clay Diorama HD-2D** platformer in **C11 + raylib 6.2**, while preserving **100% compatibility** with existing `400×300` physics, TOML level files, campaigns, labs, tests, and editor workflows.

**Immediate Milestone Target:** Phase 1 — **Creator's Playground (`levels/00_sandbox_01.toml`)** fully rendered and playable in HD-2D in both `super-mango` and `super-mango-editor`.

---

## 1. Completed in This Session

### Repository & Build Toolchain
- Cloned `super-mango-editor` → `super-mango-next` on branch `main` with full git history and stripped `origin`.
- Re-enabled raylib 6.2 3D modules in `tools/build_raylib.py` by removing `-DSUPPORT_MODULE_RMODELS=0` and `-DSUPPORT_CAMERA_SYSTEM=0`.
- Verified clean builds of both `out/super-mango` and `out/super-mango-editor` with `rmodels.c` compiled into `out/raylib/build/raylib/libraylib.a`.
  - **macOS build note:** System `/usr/bin/python3` is 3.9.6 (lacks `tarfile.extractall(..., filter="data")`). Build with Homebrew's Python 3.15 and CMake on `PATH`:
    ```sh
    PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin make all editor
    ```

### Master Art & System Design Sheets (`assets/reference/` + `docs/SYSTEM_DESIGN_SHEET.md`)
All visual cohesion rules, HEX palette locks, depth-plane `Z` table, 2D→3D coordinate bridge, and complete 73-asset inventory are locked in **`docs/SYSTEM_DESIGN_SHEET.md`**, anchored to these reference sheets:
- `assets/reference/master_design_sheet.jpg` — Approved gameplay North Star (HD-2D Chunky 3D Toy/Diorama look)
- `assets/reference/master_asset_sheet.jpg` — Initial 4-asset vertical slice
- `assets/reference/system_sheet_cast_collectibles.jpg` — Hero Mango (3 poses), all 6 enemies, all 5 collectibles
- `assets/reference/system_sheet_biomes_terrain.jpg` — All 6 biome terrain cubes + volcanic obsidian/magma, pine tree, snowy mountain, puffy cloud, water & lava blocks
- `assets/reference/system_sheet_surfaces_hazards.jpg` — All surfaces (rope bridge, 3 bouncepads, float platform, ladder, vine, rope, rail) and all hazards (spike row, spike block, circular saw, axe trap, fire & blue flames)
- `assets/reference/qa_contact_sheet.png` — Visual QA sheet of all 29 extracted RGBA sprites composited on sky-blue checkerboard

### Production HD-2D Shaders & Assets Ready to Use
- **Diorama Lighting Shaders (`assets/shaders/`):**
  - `hd2d_lit_330.vs` / `hd2d_lit_330.fs` (Desktop OpenGL 3.3)
  - `hd2d_lit_100.vs` / `hd2d_lit_100.fs` (Emscripten WebGL)
  - Implements half-Lambert matte-clay wrap diffuse, warm top-left sun + cool sky / warm terracotta hemisphere ambient, satin specular + vinyl rim highlight, and gentle `-Z` depth fog so background scenery fades naturally while `Z = 0` gameplay stays crisp.
- **Seamless 512×512 3D Terrain Textures (`assets/hd2d/textures/terrain/`):**
  - `grass_top.png` — Orthographic sculpted leaf-green clay grass turf
  - `grass_dirt_front.png` — Scalloped grass lip + carved zig-zag terracotta clay
  - `dirt_deep_front.png` — Staggered rounded terracotta foundation blocks
- **29 Packed 256×256 Transparent RGBA Sprites (`assets/hd2d/sprites/`):**
  - `player/`: `mango_idle.png`, `mango_run.png`, `mango_jump.png`
  - `entities/`: `spider.png`, `jumping_spider.png`, `bird.png`, `faster_bird.png`, `fish.png`, `faster_fish.png`
  - `collectibles/`: `coin.png`, `star_yellow.png`, `star_green.png`, `star_red.png`, `last_star.png`
  - `surfaces/`: `bridge.png`, `bouncepad_small.png`, `bouncepad_medium.png`, `bouncepad_high.png`, `float_platform.png`, `ladder.png`, `vine_green.png`, `rope.png`, `rail.png`
  - `hazards/`: `spike.png`, `spike_block.png`, `circular_saw.png`, `axe_trap.png`, `fire_flame.png`, `blue_flame.png`
- **Deterministic Packer Tool (`tools/pack_hd2d_assets.py`):**
  - Re-runnable Pillow script that extracts & normalizes sprites and resizes terrain textures.
  - *Minor polish note for next session:* In `assets/reference/qa_contact_sheet.png`, the far-left white eyeball of `spider.png` and `jumping_spider.png` touches the outer backdrop and lost a small white crescent during flood-fill. Add a cool-white protection check in `is_bg_pixel()` (or generate dedicated animated spider walk frames) to make those two eyes 100% solid.

---

## 2. Architecture Decisions Already Locked

1. **Zero-Breakage Simulation Contract:**
   - Keep all physics, collision boxes, TOML levels (`levels/00_sandbox_01.toml`, `01_lugio_01.toml`, `02_lugio_02.toml`, `levels/labs/*`), debug hitboxes, and editor hit-testing in logical **`400 × 300`** coordinates (`TILE_SIZE = 48`, `FLOOR_Y = 252`, `FLOOR_GAP_W = 32`).
   - Map `1.0` 3D world unit = `TILE_SIZE` (`48.0f` logical px):
     - `X_3d = world_x / 48.0f`
     - `Y_3d = (GAME_H - world_y) / 48.0f`
     - `Z_3d = 0.0f` (gameplay plane)
2. **High-Resolution Layered Composition (Game):**
   - Render the 3D HD-2D scene into a **`1200 × 900`** (exact 3× of `400 × 300`) `RenderTexture2D` with depth buffer and `TEXTURE_FILTER_BILINEAR`.
   - Keep `gs->screen.frame_target` (`400 × 300`) cleared to transparent `BLANK` for HUD, debug collision boxes, overlays, and settings, then composite both cleanly in `display_present` (preserving `input_pointer_to_logical` and exact hitbox overlay alignment).
   - Provide a live render-mode toggle (e.g. `F2`) between **HD-2D (default)** and **Classic 2D** for instant A/B verification and test compatibility.
3. **Shared HD-2D Renderer for Game AND Editor:**
   - Place the shared 3D renderer in **`src/render/hd2d/`** so both `src/render/game_render.c` and `src/editor/canvas.c` draw the exact same HD-2D world.
   - In `super-mango-editor`, render HD-2D into a canvas-sized (`CANVAS_W × CANVAS_H`, `896×656`) target matched to `es->camera.x / y / zoom`, then draw all existing 2D editor overlays (selection boxes, resize handles, patrol paths, snap grid, placement ghost, validation banners) right on top, plus an **HD-2D / 2D Blueprint** toggle.

---

## 3. Next Steps to Continue (Start Here!)

### Step 1 — Build Core `src/render/hd2d/` Module
Create these C11 files (and add them to both `GAME_SRCS` and `EDITOR_SRCS` in `Makefile`):
- `src/render/hd2d/hd2d.h` — Public types (`Hd2dRenderer`, `Hd2dView`, `Hd2dBlockStyle`) and init/cleanup/draw API.
- `src/render/hd2d/hd2d_assets.c` — Loads `assets/shaders/hd2d_lit_{330,100}.{vs,fs}`, terrain textures (`assets/hd2d/textures/terrain/*.png`), and all 29 sprites (`assets/hd2d/sprites/...`), builds procedural 3D meshes (`GenMeshCube` / custom multi-face grass-capped diorama block mesh, 3D bridge plank mesh, 3D coin cylinder mesh, faceted snowy mountain cone mesh, puffy cloud cluster, pine tree cone stack, contact shadow disk). Gracefully falls back when running under `MANGO_RAYLIB_MEMORY`.
- `src/render/hd2d/hd2d_scene.c` — Implements:
  - `hd2d_begin_scene` / `hd2d_end_scene` (sets up `Camera3D`, sky gradient backdrop, shader uniforms: `viewPos`, `sunDir`, `sunColor`, `skyColor`, `groundColor`, `fogColor`).
  - `hd2d_draw_backdrop` — Layered 3D diorama horizon (`Z = -6` to `-22`): snowy faceted mountains, floating miniature grass islands with pine trees, drifting puffy clouds (respects `reduced_motion`).
  - `hd2d_draw_terrain_block` — Extruded 3D diorama blocks for `floor` (with `floor_gaps`) and `platforms` (`grass_top` on top cap with subtle lip overhang, `grass_dirt_front` on top row, `dirt_deep_front` on lower rows, plus deterministic tiny grass tufts / flowers / mushrooms seeded by tile `x, y`).
  - `hd2d_draw_bridge`, `hd2d_draw_float_platform`, `hd2d_draw_rail`, `hd2d_draw_water`, `hd2d_draw_fog`.
  - `hd2d_draw_billboard_sprite` + `hd2d_draw_contact_shadow` — Draws Mango (with procedural squash/stretch & facing flip), all 6 enemies, bouncepads (with spring compression), climbables (vines/ladders/ropes), collectibles (spinning 3D coins + glowing bobbing stars), and hazards (spinning saw, swinging axe, rail-riding spike blocks, erupting blue flames).

### Step 2 — Wire HD-2D Into `super-mango` (`levels/00_sandbox_01.toml`)
- Add `Hd2dRenderer` lifecycle to `AppSession` or `GameState` (`src/core/game_window.c` / `src/core/game_resources.c`).
- Add `src/render/hd2d/hd2d_game.c` that walks `GameState` (using `s_view` interpolation from `game_timing_render_view`) to render all Creator's Playground layers in HD-2D.
- Hook into `src/render/game_render.c` and `src/shared/graphics.c` (`display_present_hd2d`) with a runtime HD-2D / Classic 2D toggle.
- Playtest `levels/00_sandbox_01.toml` end-to-end and verify `make test` stays green.

### Step 3 — Wire HD-2D Into `super-mango-editor`
- Add `src/render/hd2d/hd2d_editor.c` that renders `es->level` (the `LevelDef` placements directly) through the exact same `hd2d_scene` primitives.
- Hook into `src/editor/canvas.c` so the editor displays a live WYSIWYG HD-2D diorama viewport beneath all existing handles/selection/grid overlays, with a toolbar toggle for Classic 2D Blueprint mode.
- Verify saving/loading `levels/00_sandbox_01.toml` in `super-mango-editor` and playtesting produces identical results.

### Step 4 — Polish & Remaining Biomes (After Sandbox Milestone)
- Fix the minor spider left-eye cutout in `tools/pack_hd2d_assets.py` + generate extra animation frames (Mango climb/hurt, spider walk cycle, bird wing flap).
- Generate seamless 3D textures for the remaining 5 terrain materials (`grass_rock`, `stone`, `brick`, `cloud`, `leaf`) + Volcanic Depths (`01_lugio_01.toml`, `02_lugio_02.toml`).
- Refresh title logo (`SUPER MANGO NEXT`), glossy HUD icons, and verify Emscripten WebAssembly build.
