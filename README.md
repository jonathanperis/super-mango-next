# Super Mango Whimsy

[![Deploy to GitHub Pages](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml/badge.svg)](https://github.com/jonathanperis/super-mango-whimsy/actions/workflows/deploy.yml)

A playable Pixar/storybook-inspired **3D miniature clay diorama platformer** (**Sunpetal Meadow**), handcrafted with **Three.js WebGL2**, **Rapier3D Physics**, **Blender 5.3**, **Nano Banana 3 PBR**, **TypeScript**, **Gemini Lyria 3 & Gemini 3.8 Flash TTS**, and **Bun**.

**[▶ Play Live at jonathanperis.dev/super-mango-whimsy](https://jonathanperis.dev/super-mango-whimsy/)**

---

## Highlights

- **4-Act Kishōtenketsu Course ("Sunpetal Meadow"):** Five sunlit screens featuring stepped front-lane clay terraces, Pop-Up **Whimsy Buds**, 3 collectible **Big Whimsy Coins**, split high/low rope-bridge & viaduct routes, a twilight **Whimsy Flower** aurora wave surge culminating in the **Whimsy Seed**, and a crowned Goal Star finale.
- **Hand-Sculpted Miniature Clay Diorama:** 64 Draco-compressed Blender 5.3 GLBs (`1.95 MB` total) with Nano Banana 3 seamless `512×512` PBR maps (`grass_turf`, `terracotta_clay`, `carved_wood`, `mossy_stone`), pillowy grass caps, sculpted rune-inlaid floating platforms, painterly curved alpine peaks, scalloped striped hills, cel-ribbon waterfalls, dappled meadow sunlight, and velocity-biased swaying foliage.
- **Expressive Skeletal Cast & Game Feel:** 60 Hz Rapier3D solid KCC physics with 120 Hz render-alpha interpolation, Mango's 13 baked NLA clips & 7 facial morph targets (sprout leaf + dewdrop, expressive brows), Mario-inspired stomp-bounce combo chains (`×1 → ×2 → ×4 → 1-UP`), mid-air ground pound, reactive rope-suspension bridges, checkpoints, impact hitstop, and toon cloud-puff VFX.
- **4 Curated Alpine Lighting Moods, Whimsy Bloom Mode & Free Photo Mode:** Switch live between **Sunny Meadow**, **Golden Hour**, **Alpenglow Sunset**, and **Misty Dawn** — plus automatic twilight aurora & twinkling stars during **Whimsy Bloom Mode** — with bilateral tilt-shift bokeh and interactive orbit/pan/zoom Photo Mode (`C`, hide HUD `H`, PNG snapshot `F2`).
- **Replayability & Mastery:** `localStorage` Personal Bests, **3-Star Mastery Medals** (*All Coins*, *No Damage*, *Under Par*), optional speedrun timer (`T`), and a translucent **Golden Ghost Mango** racing your PB.
- **Adaptive Studio Audio (Lyria 3 + Gemini TTS + Web Audio):** 38 compact Opus `.ogg` + `.mp3` cues (`1.01 MB` Opus total, `-91.3%` vs WAV), featuring 3 phase-locked adaptive BGM stems generated with **Lyria 3** (`lyria-3-clip-preview`), expressive Mango voice clips via **Gemini 3.8 Flash TTS**, strict pre-gesture `AudioContext` gating (zero autoplay warnings), `visibilitychange` auto-suspend, and independent Master / Music / SFX / Ambience sliders.
- **Engineered for Locked 60 FPS & Mobile:** Horizontally chunked `InstancedMesh` frustum culling, GPU-instanced particle pools, off-screen entity culling, zero-GC hot loops, shader pre-compilation splash (`compileAsync`), adaptive quality governor (`Ultra` / `High` / `Balanced`), dynamic mobile portrait FOV (`390×844`), Gamepad API with dual-rumble haptics, multi-touch D-pad/buttons, and offline PWA caching.

---

## Controls

| Action | Keyboard | Gamepad (w/ Rumble) | Mobile Touch |
| --- | --- | --- | --- |
| Move / Climb | `Arrows` / `WASD` | Left Stick / D-Pad | On-screen D-Pad (`◀ ▶ ▲ ▼`) |
| Jump / Stomp Boost | `Space` / `Z` / `K` | `A` / `B` | `JUMP` button |
| Sprint | `Shift` | `X` / `RB` / `RT` | `RUN` button |
| Ground Pound | `Down` (mid-air) | `Down` (mid-air) | `▼` (mid-air) |
| Pause / Settings | `Esc` / `P` | `Start` | Top-right menu button |
| Photo Mode | `C` (`H` HUD · `F2` PNG) | — | — |
| Speedrun Timer | `T` | — | Toggle in Settings |
| Mute / Restart | `M` / `R` | — | Toggle in Settings / Pause |

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **3D Engine & Physics** | Three.js `0.174` (WebGL2, `InstancedMesh`, custom GLSL water/foliage/aurora/bokeh/ACES grade) + Rapier3D WASM (`@dimforge/rapier3d-compat`) |
| **Language & Tooling** | TypeScript `5.9` (`tsc --noEmit`), Vite `6.4` (vendor chunk splitting), **Bun** runtime & native `bun:test` |
| **3D Sculpting & Rigging** | Blender `5.3` Python pipelines (`scripts/blender/`) exporting Draco-compressed GLBs + NLA skeletal animations + glTF morph targets |
| **Audio & Voice** | **Lyria 3** (`lyria-3-clip-preview`) 3-stem adaptive BGM, **Gemini 3.8 Flash TTS** character voices, NumPy physical-modeling foley, `ffmpeg` Opus/MP3, Web Audio API |
| **Textures & UI** | Nano Banana 3 seamless `512×512` PBR maps (`grass_turf`, `terracotta_clay`, `carved_wood`, `mossy_stone`) + glossy HUD icons compressed to WebP |
| **Deployment & QA** | GitHub Actions (`oven-sh/setup-bun@v2`) → GitHub Pages (`dist/`), automated Chrome Metal WebGL2 E2E & FPS verifier (`scripts/verify-e2e.mjs`) |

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
| `bun run build` | Production build into `dist/` (code-split `vendor-three` + game chunk) |
| `bun run preview` | Preview production `dist/` bundle on port `4173` |
| `bun run typecheck` | Run TypeScript static check (`tsc --noEmit`) |
| `bun test` | Run native Bun unit tests (`tests/sandbox.test.ts`) |
| `bun run test:e2e` | Run headless Chrome WebGL2 E2E, mobile layout & visual checks |
| `bun run test:perf` | Run Chrome WebGL2 FPS, draw-call, triangle & payload benchmark |
| `bun run audio` | Regenerate all 38 `.ogg`/`.mp3` audio cues (`--use-gemini` / `--use-elevenlabs` optional) |
| `bun run models:world` | Rebuild all 50 Draco-compressed world GLBs via Blender 5.3 (`--only <name>` supported) |
| `bun run models:chars` | Rebuild all 14 Draco-compressed rigged character & collectible GLBs via Blender 5.3 |

---

## Project Structure

```text
.github/workflows/deploy.yml   # Bun CI: typecheck -> bun test -> vite build -> GitHub Pages
index.html                     # Game entry, animated Mango splash, WebGL2 fallback, PWA hooks
package.json / bun.lock        # Pure Bun scripts & dependencies
tsconfig.json / vite.config.ts # TypeScript & Vite vendor-splitting configuration
public/
  audio/                       # 38 compact Opus .ogg + .mp3 cues (Lyria 3 + Gemini TTS + DSP)
  draco/                       # Offline Draco WASM/JS decoders
  models/{characters,world}/   # 64 Draco-compressed Blender 5.3 GLBs
  textures/ & ui/              # Seamless WebP clay/stone PBR maps & HUD icons
  manifest.webmanifest & sw.js # Installable offline PWA manifest & service worker
src/
  main.ts                      # 60 Hz fixed-step loop, camera, adaptive FPS governor, Photo Mode
  core/                        # assetLoader.ts, input.ts (KB/Gamepad/Touch), storage.ts
  level/                       # types.ts, coordinates.ts, creatorsPlayground.ts
  render/                      # dioramaScene.ts, worldBuilder.ts, waterShader.ts, postProcess.ts
  gameplay/                    # player.ts, particles.ts, entities/{index,platforms,collectibles,enemies,hazards,staging}.ts
  audio/                       # audioManager.ts (3-stem adaptive BGM, pre-gesture gate)
  ui/                          # hud.ts, style.css (responsive glass HUD, Settings drawer, touch)
tests/
  sandbox.test.ts & physics.test.ts # Native bun:test unit & Rapier3D physics suites
scripts/
  blender/                     # characters.py, world.py, world/{common,terrain,scenery,props,hazards}.py
  audio/generate.py            # Studio DSP + Lyria 3 / Gemini TTS / ElevenLabs audio generator
  verify-e2e.mjs               # Chrome WebGL2 E2E, mobile, live URL & performance verifier
```

---

## License

MIT — see [LICENSE](LICENSE).
