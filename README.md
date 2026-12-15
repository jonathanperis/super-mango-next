# Super Mango Whimsy

[![Deploy to GitHub Pages](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml/badge.svg)](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml)

A playable Pixar/storybook-inspired **3D miniature clay diorama platformer** (**Sunpetal Meadow**), handcrafted with **Three.js WebGL2**, **Pure-TypeScript 2.5D Physics**, **Blender 5.3**, **Nano Banana 3 PBR**, **TypeScript**, **Gemini Lyria 3 & Gemini 3.8 Flash TTS**, and **Bun**.

**[▶ Play Live at jonathanperis.dev/super-mango-whimsy](https://jonathanperis.dev/super-mango-whimsy/)**

---

## Highlights

- **4-Act Kishōtenketsu Course ("Sunpetal Meadow"):** Five sunlit screens featuring stepped front-lane clay terraces, color-coded Pop-Up **Whimsy Buds**, 3 collectible **Big Whimsy Coins**, 2 discoverable **Ground-Pound Secret Coin Stashes**, split high/low rope-bridge & viaduct routes, a twilight **Whimsy Flower** radial 3D shockwave & stompable musical fish fountain wave surge culminating in the **Whimsy Seed**, and a crowned Goal Star finale.
- **Hand-Sculpted Miniature Clay Diorama:** Level-gated Draco-compressed Blender 5.3 GLBs (`52` active models, `292K` rendered tris / `97` draw calls) with Nano Banana 3 seamless `512×512` PBR maps (`grass_turf`, `terracotta_clay`, `carved_wood`, `mossy_stone`, `river_boulders`, `hero_props_atlas`), lean stylized clay terrain & Early-Z sky shaders, world-space grass UVs, wet waterfall splash-zone gloss, shadow-gated clay overhangs & micro-AO, mood-reactive backlit clouds & foliage SSS, zero-recompile analytic accent glows, light-space snapped shadows, fused FXAA 3.11, and velocity-reactive swaying foliage.
- **Expressive Skeletal Cast & Game Feel:** 60 Hz zero-dependency pure-TypeScript 2.5D swept AABB + ballistic debris physics with 120 Hz render-alpha interpolation, Mango's 13 baked NLA clips & 7 facial morph targets, stomp-bounce combo chains (`×1 → ×2 → ×4 → 1-UP`), **Wall-Slide & Wall-Jump**, **Mid-Air Spin-Twirl**, **Ledge Auto-Vault**, **Emergency Water-Skim Recovery**, **Crouch-Roll & Roll-Jump**, **Skid Side-Flip**, **Stationary Crouch**, **Crouch-Backflip**, **One-Way Drop-Through**, **Mid-Air Fast-Fall**, **Ground-Pound Shockwave AoE**, **Hold-Jump Spring Super-Boost**, **Vine/Rope Top Mantle**, reactive rope-suspension bridges, checkpoints, impact hitstop, and GPU-instanced VFX.
- **4 Curated Alpine Lighting Moods & Whimsy Bloom Mode:** Switch live between **Sunny Meadow**, **Golden Hour**, **Alpenglow Sunset**, and **Misty Dawn** — plus automatic 3D radial twilight aurora & twinkling stars during **Whimsy Bloom Mode** — with bilateral tilt-shift bokeh and lazy-initialized GTAO/UnrealBloom.
- **Replayability & Mastery:** `localStorage` Personal Bests with PB delta splits, **Stage Rank (`S / A / B / C`)**, **3-Star Mastery Medals** (*All Coins*, *No Damage*, *Under Par*), sleek mini course progress ribbon, persistent Checkpoint HUD badge, and optional speedrun timer (`T`).
- **Adaptive Studio Audio (Lyria 3 + Gemini TTS + Web Audio):** 38 ITU-R BS.1770-4 LUFS-mastered Opus `.ogg` (`645 KB` live wire) + `.mp3` cues (with Safari MP3 loop-seam compensation, iOS `interrupted` AudioContext recovery, and idle proximity-loop sleep), featuring 3 phase-locked adaptive BGM stems generated with **Lyria 3**, expressive Mango voice clips via **Gemini 3.8 Flash TTS**, strict pre-gesture gating (0 autoplay warnings), `visibilitychange` auto-suspend, and Master / Music / SFX / Ambience sliders.
- **Engineered for Locked 60 FPS & Mobile:** Parallel boot pipeline (`< 1s` local / `3.23 MB` cold wire / `0` physics WASM), build-stamped network-first offline PWA Service Worker (`192/512` PNG icons, `1200×630` Open Graph card, `VideoGame` JSON-LD), code-split `?shot=` QA harness, `97` draw calls / `292K` tris / `48` shader programs / `11` entity mixers, locked **60 FPS across 720p, 1080p & 4K Retina (`1080p@2x`)** on hardware WebGL2, WebGL context-loss recovery, `?renderer=webgpu` adapter probe, continuous **Virtual Thumb-Pad + Android haptics** (`Auto / Always / Off` touch setting), WCAG AA dialogs, Gamepad API with dual-rumble haptics, and zero-overflow portrait (`390×844`) & landscape (`844×390`) layouts.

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

## Live Verified Performance Scorecard

| Metric | Verified Live (`jonathanperis.dev`) |
| --- | --- |
| **Hardware GPU Frame Rate (`720p`, `1080p@1x`, `1080p@2x` Retina)** | **59.9–60.0 FPS** (`2.0–3.0 ms` CPU, hardware WebGL2 verified) |
| **Draw Calls / Frame** | **`97`** (`9` shadow, `60` instanced, `7` post) |
| **Rendered Triangles / Frame** | **`292K`** (`30.4K` shadow) |
| **Compiled Shader Programs / Active Mixers** | **`48` programs (`0` mid-run compiles) / `11` mixers** |
| **Total Live Network Payload / `dist/`** | **`3.23 MB` net / `5.63 MB` `dist/` (`0` physics WASM)** |
| **Automated Unit & Physics Suites** | **`68` native `bun:test` cases (0 failures)** |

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
  level/                       # types.ts, coordinates.ts, creatorsPlayground.ts
  render/                      # dioramaScene.ts, worldBuilder.ts, waterShader.ts, postProcess.ts
  gameplay/                    # player.ts, particles.ts, entities/{index,platforms,collectibles,enemies,hazards,wonder,staging}.ts
  audio/                       # audioManager.ts (3-stem adaptive BGM, pre-gesture gate, iOS recovery, idle loop sleep)
  ui/                          # hud.ts, style.css (Virtual Thumb-Pad + haptics, progress ribbon, WCAG AA glass HUD)
tests/
  sandbox.test.ts              # Level layout, packaging & core helper unit tests
  physics.test.ts              # Pure-TS 2.5D swept AABB 1:1 collision, zero-overlap, Whimsy fish & secret stash invariants
  gamefeel.test.ts             # Expressive movement, Wall-Jump/Twirl/Water-Skim & full-course playthrough tests
scripts/
  blender/                     # characters.py, world.py, world/{common,terrain,scenery,props,hazards}.py
  audio/generate.py            # Studio DSP + ITU-R BS.1770-4 LUFS mastering + Lyria 3 / Gemini TTS generator
  verify-e2e.mjs               # Chrome WebGL2 E2E, all-4-moods, context-loss recovery, mobile, live URL & perf verifier
```

---

## License

MIT — see [LICENSE](LICENSE).
