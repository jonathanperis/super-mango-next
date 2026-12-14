# Super Mango Whimsy

[![Deploy to GitHub Pages](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml/badge.svg)](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml)

A playable Pixar/storybook-inspired **3D miniature clay diorama platformer** (**Sunpetal Meadow**), handcrafted with **Three.js WebGL2**, **Rapier3D Physics**, **Blender 5.3**, **Nano Banana 3 PBR**, **TypeScript**, **Gemini Lyria 3 & Gemini 3.8 Flash TTS**, and **Bun**.

**[▶ Play Live at jonathanperis.dev/super-mango-whimsy](https://jonathanperis.dev/super-mango-whimsy/)**

---

## Highlights

- **4-Act Kishōtenketsu Course ("Sunpetal Meadow"):** Five sunlit screens featuring stepped front-lane clay terraces, color-coded Pop-Up **Whimsy Buds**, 3 collectible **Big Whimsy Coins**, split high/low rope-bridge & viaduct routes, a twilight **Whimsy Flower** aurora wave surge culminating in the **Whimsy Seed**, and a crowned Goal Star finale.
- **Hand-Sculpted Miniature Clay Diorama:** Level-gated Draco-compressed Blender 5.3 GLBs with Nano Banana 3 seamless `512×512` PBR maps (`grass_turf`, `terracotta_clay`, `carved_wood`, `mossy_stone`, `float_stone_top`), pillowy grass caps, sculpted rune-inlaid floating platforms, painterly curved alpine peaks, scalloped striped hills, cel-ribbon waterfalls, light-space snapped shadows, fused FXAA 3.11 edge smoothing, and velocity-biased swaying foliage.
- **Expressive Skeletal Cast & Game Feel:** 60 Hz Rapier3D solid KCC physics with 120 Hz render-alpha interpolation, Mango's 13 baked NLA clips & 7 facial morph targets (sprout leaf + dewdrop, expressive brows), classic stomp-bounce combo chains (`×1 → ×2 → ×4 → 1-UP`), **Crouch-Roll**, **Roll-Jump**, **Skid Side-Flip**, **Stationary Crouch**, **Crouch-Backflip**, **One-Way Drop-Through**, **Mid-Air Fast-Fall**, **Ground-Pound AoE**, **Hold-Jump Spring Super-Boost**, **Vine/Rope Top Mantle**, reactive rope-suspension bridges, checkpoints, impact hitstop, and GPU-instanced cloud-puff VFX.
- **4 Curated Alpine Lighting Moods & Whimsy Bloom Mode:** Switch live between **Sunny Meadow**, **Golden Hour**, **Alpenglow Sunset**, and **Misty Dawn** — plus automatic twilight aurora & twinkling stars during **Whimsy Bloom Mode** — with bilateral tilt-shift bokeh and lazy-initialized GTAO/UnrealBloom.
- **Replayability & Mastery:** `localStorage` Personal Bests with PB delta splits, **Stage Rank (`S / A / B / C`)**, **3-Star Mastery Medals** (*All Coins*, *No Damage*, *Under Par*), persistent Checkpoint HUD indicator, and an optional speedrun timer (`T`).
- **Adaptive Studio Audio (Lyria 3 + Gemini TTS + Web Audio):** 38 EBU R128 LUFS-mastered Opus `.ogg` + `.mp3` cues (with Safari MP3 loop-seam compensation and iOS `interrupted` AudioContext recovery), featuring 3 phase-locked adaptive BGM stems generated with **Lyria 3** (`lyria-3-clip-preview`), expressive Mango voice clips via **Gemini 3.8 Flash TTS**, strict pre-gesture `AudioContext` gating (zero autoplay warnings), `visibilitychange` auto-suspend, and independent Master / Music / SFX / Ambience sliders.
- **Engineered for Locked 60 FPS & Mobile:** Parallel boot pipeline, build-stamped network-first offline PWA Service Worker, code-split `?shot=` QA harness, horizontally chunked `InstancedMesh` frustum culling, GPU-instanced particle pools, off-screen entity culling, single-pass `sceneRT` shader pre-compilation (`compileAsync`), adaptive quality governor (`Ultra` / `High` / `Balanced`), responsive portrait (`390×844`) & landscape (`844×390`) mobile layouts, WCAG AA accessible dialogs, Gamepad API with dual-rumble haptics, and multi-touch controls.

---

## Controls

| Action | Keyboard | Gamepad (w/ Rumble) | Mobile Touch |
| --- | --- | --- | --- |
| Move / Climb | `Arrows` / `WASD` | Left Stick / D-Pad | On-screen D-Pad (`◀ ▶ ▲ ▼`) |
| Jump / Stomp Boost / Spring Super-Boost | `Space` / `Z` / `K` (hold on springs) | `A` / `B` | `JUMP` button |
| Sprint | `Shift` / `X` / `J` | `X` / `RB` / `RT` | `RUN` button |
| Crouch / Drop-Through / Crouch-Backflip | `Down` (still) + `Jump` | `Down` + `A` / `B` | `▼` + `JUMP` |
| Crouch-Roll & Roll-Jump | `Down` + Move (+ `Jump`) | `Down` + Stick (+ `A`) | `▼` + `◀`/`▶` (+ `JUMP`) |
| Skid Side-Flip | Reverse while running + `Jump` | Reverse + `A` / `B` | Reverse + `JUMP` |
| Fast-Fall / Ground Pound AoE | `Down` / `Down + Run` (mid-air) | `Down` / `Down + X` (mid-air) | `▼` / `▼ + RUN` (mid-air) |
| Pause / Settings | `Esc` / `P` | `Start` | Top-right menu button |
| Speedrun Timer | `T` | — | Toggle in Settings |
| Mute / Restart | `M` / `R` | — | Toggle in Settings / Pause |

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **3D Engine & Physics** | Three.js `0.174` (WebGL2, `InstancedMesh`, custom GLSL water/foliage/aurora/bokeh/FXAA 3.11/ACES grade) + Rapier3D WASM (`@dimforge/rapier3d-compat`) |
| **Language & Tooling** | TypeScript `5.9` (`tsc --noEmit`), Vite `6.4` (vendor chunking + SW build stamping + lazy QA split), **Bun `1.4.4`** runtime & native `bun:test` |
| **3D Sculpting & Rigging** | Blender `5.3` Python pipelines (`scripts/blender/`) exporting Draco-compressed GLBs + NLA skeletal animations + glTF morph targets |
| **Audio & Voice** | **Lyria 3** (`lyria-3-clip-preview`) 3-stem adaptive BGM, **Gemini 3.8 Flash TTS** character voices, NumPy physical-modeling foley, ITU-R BS.1770 LUFS mastering, `ffmpeg` Opus/MP3, Web Audio API |
| **Textures & UI** | Nano Banana 3 seamless `512×512` PBR maps (`grass_turf`, `terracotta_clay`, `carved_wood`, `mossy_stone`, `float_stone_top`) + glossy HUD icons compressed to WebP |
| **Deployment & QA** | GitHub Actions (`oven-sh/setup-bun@v2` PR + Pages pipeline) → GitHub Pages (`dist/`), automated Chrome WebGL2 E2E, mobile portrait/landscape & FPS verifier (`scripts/verify-e2e.mjs`) |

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
| `bun run test:e2e` | Run headless Chrome WebGL2 E2E, all-4-moods & mobile portrait/landscape checks |
| `bun run test:perf` | Run Chrome WebGL2 720p/1080p/Retina FPS, draw-call, triangle & shader benchmark |
| `bun run audio` | Regenerate all 38 LUFS-mastered `.ogg`/`.mp3` audio cues (`--use-gemini` / `--use-elevenlabs` optional) |
| `bun run models:world` | Rebuild Draco-compressed world GLBs via Blender 5.3 (`--python-exit-code 1`, `--only <name>` supported) |
| `bun run models:chars` | Rebuild Draco-compressed rigged character & collectible GLBs via Blender 5.3 (`--python-exit-code 1`) |

---

## Project Structure

```text
.github/workflows/deploy.yml   # Bun 1.4.4 CI: PR gate + typecheck -> bun test -> vite build -> GitHub Pages
index.html                     # Game entry, SEO/OpenGraph metadata, animated Mango splash, WebGL2 fallback, PWA hooks
package.json / bun.lock        # Pure Bun scripts & dependencies
tsconfig.json / vite.config.ts # TypeScript & Vite vendor-splitting + SW version-stamping configuration
public/
  audio/                       # 38 LUFS-mastered Opus .ogg + .mp3 cues (Lyria 3 + Gemini TTS + DSP)
  draco/                       # Offline Draco WASM decoder (`draco_decoder.wasm` + `draco_wasm_wrapper.js`)
  models/{characters,world}/   # Draco-compressed Blender 5.3 GLBs
  textures/ & ui/              # Seamless WebP clay/stone PBR maps & HUD icons
  manifest.webmanifest & sw.js # Installable offline PWA manifest & build-stamped network-first service worker
src/
  main.ts                      # Parallel boot, 60 Hz fixed-step loop, WebGL context recovery, adaptive FPS governor
  core/                        # assetLoader.ts, cameraRig.ts, input.ts (KB/Gamepad/Touch), storage.ts
  qa/                          # shotRunner.ts (lazy code-split ?shot= deterministic visual QA runner)
  level/                       # types.ts, coordinates.ts, creatorsPlayground.ts
  render/                      # dioramaScene.ts, worldBuilder.ts, waterShader.ts, postProcess.ts
  gameplay/                    # player.ts, particles.ts, entities/{index,platforms,collectibles,enemies,hazards,wonder,staging}.ts
  audio/                       # audioManager.ts (3-stem adaptive BGM, pre-gesture gate, iOS recovery)
  ui/                          # hud.ts, style.css (responsive WCAG AA glass HUD, Settings drawer, touch)
tests/
  sandbox.test.ts              # Level layout, packaging & core helper unit tests
  physics.test.ts              # Rapier3D 1:1 collision, zero-overlap & pit-escape invariants
  gamefeel.test.ts             # Expressive movement, input latches, P0 regressions & full-course playthrough tests
scripts/
  blender/                     # characters.py, world.py, world/{common,terrain,scenery,props,hazards}.py
  audio/generate.py            # Studio DSP + ITU-R BS.1770 LUFS mastering + Lyria 3 / Gemini TTS generator
  verify-e2e.mjs               # Chrome WebGL2 E2E, all-4-moods, mobile portrait/landscape, live URL & perf verifier
```

---

## License

MIT — see [LICENSE](LICENSE).
