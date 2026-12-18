# Super Mango Whimsy

[![Deploy to GitHub Pages](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml/badge.svg)](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml)

A playable Pixar/storybook-inspired **3D miniature clay diorama platformer** (**World 1: Sunpetal Meadow — Phases `1-1` → `1-5`**), handcrafted with **Three.js WebGL2**, **Pure-TypeScript 2.5D Physics**, **Blender 5.3**, **Nano Banana 3 PBR**, **TypeScript**, **Gemini Lyria 3 & Gemini 3.8 Flash TTS**, and **Bun**.

**[▶ Play Live at jonathanperis.dev/super-mango-whimsy](https://jonathanperis.dev/super-mango-whimsy/)**

---

## World 1: Sunpetal Meadow (`1-1` → `1-5`)

Five progressively escalating phases built from a shared **Sunpetal Meadow** clay diorama kit, escalating both internally (Kishōtenketsu pacing) and from phase to phase (`?stage=1-1` through `?stage=1-5` or live via the HUD **World 1** drawer tab):

| Phase | Title | Length | Par | Default Mood | Escalation Focus |
| --- | --- | --- | --- | --- | --- |
| **`1-1`** | **Sunpetal Outskirts** | 6 screens (`2400px`) | `46s` | Sunny Meadow | Stepped clay ledges, Pop-Up Whimsy Buds, gentle bridges & river crossing |
| **`1-2`** | **Timber Mill Gorge** | 7 screens (`2800px`) | `56s` | Misty Dawn | Canyon catwalks, waterwheel vistas, moving floats & early pendulum gaps |
| **`1-3`** | **Pendulum Spire Highlands** | 8 screens (`3200px`) | `66s` | Sunny Meadow | Elevated spires, rope climbs, chained spring launches & mid-air fish fountain |
| **`1-4`** | **Twilight Whimsy Canyon** | 9 screens (`3600px`) | `76s` | Golden Hour | Canyon spike gauntlets, rolling patrol clusters, split high/low suspension bridges |
| **`1-5`** | **Sunpetal Grand Gauntlet** | 10 screens (`4000px`) | `85s` | Alpenglow Sunset | 5-Act Grand Gauntlet: canyon ascent, timber catwalks, Whimsy Flower aurora surge, viaduct run & crowned Goal Star finale |

## Highlights

- **5-Phase Progressive Campaign & 5-Act Finale ("Sunpetal Meadow"):** Reuses the sculpted Sunpetal Meadow diorama kit across `1-1`–`1-5`, culminating in **Phase `1-5` (*Sunpetal Grand Gauntlet*)** — 10 screens (`4000px`) featuring color-coded Pop-Up **Whimsy Buds** (temporary `coins`/`sparkle` bloom-pop & persistent Act 2 `'bounce'` Bud), 3 collectible **Big Whimsy Coins** per phase, twin-pier suspension bridges, ladders & rope climbs, a radial **Whimsy Flower** 3D shockwave & stompable musical fish fountain surge culminating in the **Whimsy Seed**, and a crowned Goal Star finale.
- **Hand-Sculpted Miniature Clay Diorama:** Cached Draco-compressed Blender 5.3 GLBs (`57` packaged GLBs / `48` loaded on `1-1` boot, `295K` rendered tris / `97` draw calls) with Nano Banana 3 seamless PBR maps (`grass_turf`, `terracotta_clay`, `carved_wood`, `mossy_stone`, `river_boulders`, `hero_props_atlas`, `25` WebPs), lean stylized clay terrain & Early-Z sky shaders, world-space grass UVs, wet waterfall splash-zone gloss, shadow-gated clay overhangs & micro-AO, mood-reactive backlit clouds & foliage SSS, zero-recompile analytic accent glows, light-space snapped shadows, fused FXAA 3.11, and velocity-reactive swaying foliage.
- **Expressive Skeletal Cast & Game Feel:** 60 Hz zero-dependency pure-TypeScript 2.5D swept AABB + ballistic debris physics with 120 Hz render-alpha interpolation, Mango's 13 baked NLA clips & 7 facial morph targets, stomp-bounce combo chains (`×1 → ×2 → ×4 → 1-UP`), **Wall-Slide & Wall-Jump**, **Mid-Air Spin-Twirl**, **Ledge Auto-Vault**, **Emergency Water-Skim Recovery**, **Crouch-Roll & Roll-Jump**, **Skid Side-Flip**, **Stationary Crouch**, **Crouch-Backflip**, **One-Way Drop-Through**, **Mid-Air Fast-Fall**, **Ground-Pound Shockwave AoE**, **Hold-Jump Spring Super-Boost**, **Vine/Rope Top Mantle**, reactive rope-suspension bridges, checkpoints, impact hitstop, and GPU-instanced VFX.
- **4 Curated Alpine Lighting Moods & Whimsy Bloom Mode:** Switch live between **Sunny Meadow**, **Golden Hour**, **Alpenglow Sunset**, and **Misty Dawn** — plus automatic per-phase mood defaults (`defaultLighting`) and radial twilight aurora & twinkling stars during **Whimsy Bloom Mode** — with bilateral tilt-shift bokeh and lazy-initialized GTAO/UnrealBloom.
- **Replayability & Campaign Mastery:** Per-phase `localStorage` Personal Bests (`smw_world1_records_v1`), **Stage Rank (`S / A / B / C`)**, **3-Star Mastery Medals**, mini course progress ribbon, persistent Checkpoint HUD badge, live **World 1** phase selector drawer (`1-1` → `1-5`), `Next Phase →` clear flow, and optional speedrun timer (`T`).
- **Adaptive Studio Audio (Lyria 3 + Gemini TTS + Web Audio):** 38 ITU-R BS.1770-4 LUFS-mastered Opus `.ogg` + `.mp3` cues (with Safari MP3 loop-seam compensation, iOS `interrupted` AudioContext recovery, and idle proximity-loop sleep), featuring 3 phase-locked adaptive BGM stems generated with **Lyria 3**, expressive Mango voice clips via **Gemini 3.8 Flash TTS**, strict pre-gesture gating (0 autoplay warnings), `visibilitychange` auto-suspend, and Master / Music / SFX / Ambience sliders.
- **Zero-WASM Boot, Asset Caching & Responsive Controls:** Parallel boot pipeline (`3.07 MB` cold wire on Phase `1-1` / `5.66 MB` `dist/` / `0` physics WASM), in-memory GLB cache preserved across live phase switches (`47`–`48` shader programs, `0` mid-run compiles across a 12-waypoint 5-Act traversal), build-stamped offline PWA Service Worker (`192/512` PNG icons, `1200×630` Open Graph card, `VideoGame` JSON-LD), code-split `?shot=` QA harness, WebGL context-loss recovery, `?renderer=webgpu` adapter probe, continuous **Virtual Thumb-Pad + Android haptics** (`Auto / Always / Off` touch setting), WCAG AA dialogs, Gamepad API with dual-rumble haptics, and zero-overflow portrait (`390×844`) & landscape (`844×390`) layouts.

---

## Controls

| Action | Keyboard | Gamepad (w/ Rumble) | Mobile Touch |
| --- | --- | --- | --- |
| Move / Climb | `Arrows` / `WASD` | Left Stick / D-Pad | Continuous Virtual Thumb-Pad |
| Jump / Stomp Boost / Spring Super-Boost | `Space` / `Z` / `K` (hold on springs) | `A` / `B` | `JUMP` button |
| Sprint / Mid-Air Twirl | `Shift` / `X` / `J` (tap in mid-air to Twirl) | `X` / `RB` / `RT` | Outer Thumb-Pad auto-run / `RUN` |
| Wall-Slide & Wall-Jump | Hold toward wall + `Jump` | Stick toward wall + `A` / `B` | Slide toward wall + `JUMP` |
| Water-Skim Recovery | `Jump` within `180ms` of splash | `A` / `B` on splash | `JUMP` on splash |
| Crouch / Drop-Through / Crouch-Backflip | `Down` (still) + `Jump` | `Down` + `A` / `B` | `▼` + `JUMP` |
| Crouch-Roll & Roll-Jump | `Down` + Move (+ `Jump`) | `Down` + Stick (+ `A`) | Diagonal `▼` + `◀`/`▶` (+ `JUMP`) |
| Skid Side-Flip | Reverse while running + `Jump` | Reverse + `A` / `B` | Reverse + `JUMP` |
| Fast-Fall / Ground Pound AoE & Secrets | `Down` / `Down + Run` (mid-air) | `Down` / `Down + X` (mid-air) | `▼` / `▼ + RUN` (mid-air) |
| Pause / Settings | `Esc` / `P` | `Start` | Top-right menu button |
| Speedrun Timer | `T` | — | Toggle in Settings |
| Mute / Restart | `M` / `R` | — | Toggle in Settings / Pause |

---

## Verified Build & E2E Scorecard

| Metric | Verified Local Result |
| --- | --- |
| **Phase `1-1` Draw Calls / Triangles (`preview`)** | **`97` draw calls / `294,953` tris** |
| **Compiled Shader Programs (`1-1` → `1-5`)** | **`47`–`48` programs (`0` mid-run compiles across `4000px` 5-Act traversal)** |
| **Phase `1-1` Cold Network / Production `dist/`** | **`3.07 MB` net (`119` requests) / `5.66 MB` `dist/` (`176` files, `0` WASM)** |
| **Live Phase Switching & WebGL Recovery** | **`1-1 → 1-2 → 1-3 → 1-4 → 1-5` + `WEBGL_lose_context` restore (`0` errors)** |
| **Automated Unit & Physics Suites** | **`70` native `bun:test` cases (`0` failures, `41,227` assertions)** |
| **Mobile Responsive Viewports** | **Portrait (`390×844`) & Landscape (`844×390`) zero-overflow verified** |

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **3D Engine & Physics** | Three.js `0.174` (WebGL2, `InstancedMesh`, custom GLSL clay/water/foliage/aurora/bokeh/FXAA 3.11/ACES grade, `?renderer=webgpu` adapter probe) + zero-dependency pure-TypeScript 2.5D swept AABB + ballistic debris physics |
| **Language & Tooling** | TypeScript `5.9` (`tsc --noEmit`), Vite `6.4` (vendor chunking + SW build stamping + lazy QA split), **Bun `1.4.4`** runtime & native `bun:test` |
| **3D Sculpting & Rigging** | Blender `5.3` Python pipelines (`scripts/blender/`) exporting Draco-compressed GLBs + `COLOR_0` vertex colors + NLA skeletal animations + glTF morph targets |
| **Audio & Voice** | **Lyria 3** (`lyria-3-clip-preview`) 3-stem adaptive BGM, **Gemini 3.8 Flash TTS** character voices, NumPy physical-modeling foley, ITU-R BS.1770-4 LUFS mastering, `ffmpeg` Opus/MP3, Web Audio API |
| **Textures & UI** | Nano Banana 3 seamless `512×512` PBR maps (`grass_turf`, `terracotta_clay`, `carved_wood`, `mossy_stone`, `river_boulders`, `hero_props_atlas`) + SVG/PNG HUD & PWA icons |
| **Deployment & QA** | GitHub Actions (`oven-sh/setup-bun@v2` PR + Pages pipeline) → GitHub Pages (`dist/`), automated Chrome WebGL2 E2E, context-loss recovery, mobile portrait/landscape & FPS verifier (`scripts/verify-e2e.mjs`) |

---

## Quickstart (Pure Bun)

```bash
bun install
bun run dev
```

Open `http://localhost:5173` to play locally.

### Scripts

| Command | Description |
| --- | --- |
| `bun run dev` | Start Vite dev server on port `5173` |
| `bun run build` | Production build into `dist/` (vendor chunking, lazy QA split, stamped `sw.js`) |
| `bun run preview` | Preview production `dist/` bundle on port `4173` |
| `bun run typecheck` | Run TypeScript static check (`tsc --noEmit`) |
| `bun test` | Run native Bun unit, physics & game-feel suites (`tests/{sandbox,physics,gamefeel}.test.ts`) |
| `bun run test:e2e` | Run headless Chrome WebGL2 E2E, all-4-moods, context-loss recovery & mobile portrait/landscape checks |
| `bun run test:perf` | Run Chrome WebGL2 720p/1080p/Retina FPS, draw-call, triangle & shader benchmark |
| `bun run audio` | Regenerate all 38 LUFS-mastered `.ogg`/`.mp3` audio cues (`--use-gemini` / `--use-elevenlabs` optional) |
| `bun run models:world` | Rebuild Draco-compressed world GLBs via Blender 5.3 (`--python-exit-code 1`, `--only <name>` supported) |
| `bun run models:chars` | Rebuild Draco-compressed rigged character & collectible GLBs via Blender 5.3 (`--python-exit-code 1`) |

---

## Project Structure

```text
.github/workflows/deploy.yml   # Bun 1.4.4 CI: PR gate + typecheck -> bun test -> vite build -> GitHub Pages
index.html                     # Game entry, SEO/OpenGraph/Twitter metadata, VideoGame JSON-LD, animated Mango splash, WebGL2 fallback, PWA hooks
package.json / bun.lock        # Pure Bun scripts & dependencies
tsconfig.json / vite.config.ts # TypeScript & Vite vendor-splitting + SW version-stamping configuration
public/
  audio/                       # 38 LUFS-mastered Opus .ogg + .mp3 cues (Lyria 3 + Gemini TTS + DSP)
  draco/                       # Offline Draco WASM decoder (`draco_decoder.wasm` + `draco_wasm_wrapper.js`)
  models/{characters,world}/   # Right-sized Draco-compressed Blender 5.3 GLBs
  textures/ & ui/              # Seamless WebP clay/stone PBR maps, `og_card.jpg`, `icon_{192,512}.png` & HUD icons
  manifest.webmanifest & sw.js # Installable offline PWA manifest & build-stamped network-first service worker
  robots.txt                   # Search crawler policy (`Allow: /`)
src/
  main.ts                      # Parallel boot, 60 Hz fixed-step loop, WebGL context recovery, WebGPU probe, FPS governor
  core/                        # assetLoader.ts, cameraRig.ts, input.ts (KB/Gamepad/Touch), storage.ts
  qa/                          # shotRunner.ts (lazy code-split ?shot= deterministic visual QA runner)
  level/                       # types.ts, coordinates.ts, world1.ts (Phases 1-1..1-4), creatorsPlayground.ts (Phase 1-5)
  render/                      # dioramaScene.ts, worldBuilder.ts, waterShader.ts, postProcess.ts
  gameplay/                    # player.ts, particles.ts, entities/{index,platforms,collectibles,enemies,hazards,wonder,staging}.ts
  audio/                       # audioManager.ts (3-stem adaptive BGM, pre-gesture gate, iOS recovery, idle loop sleep)
  ui/                          # hud.ts, style.css (World 1 phase drawer, Virtual Thumb-Pad + haptics, progress ribbon, glass HUD)
scripts/
  verify-e2e.mjs               # Typecheck, unit tests, production build & headless Chromium multi-phase E2E QA
tests/
  sandbox.test.ts              # World 1 campaign, level layout, packaging & core helper unit tests
  physics.test.ts              # Pure-TS 2.5D swept AABB 1:1 collision, zero-overlap, Whimsy fish & secret stash invariants
  gamefeel.test.ts             # Expressive movement, Wall-Jump/Twirl/Water-Skim & 4000px Phase 1-5 playthrough tests
scripts/
  blender/                     # characters.py, world.py, world/{common,terrain,scenery,props,hazards}.py
  audio/generate.py            # Studio DSP + ITU-R BS.1770-4 LUFS mastering + Lyria 3 / Gemini TTS generator
  verify-e2e.mjs               # Chrome WebGL2 E2E, all-4-moods, context-loss recovery, mobile, live URL & perf verifier
```

---

## License

Project source code (`src/`, `scripts/`, `tests/`): MIT — see [LICENSE](LICENSE). Creative assets (CC BY 4.0, with AI-generation provenance) and third-party components (`three`, Fredoka under SIL OFL 1.1): see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
