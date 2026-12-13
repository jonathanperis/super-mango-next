# Super Mango Next

Playable Pixar/Nintendo-inspired **3D clay miniature diorama** platformer (**Creator's Playground**), built with **Three.js WebGL2**, **Blender 5.3**, **TypeScript**, and **Bun**.

**Play live:** https://jonathanperis.dev/super-mango-next/

## Quick Start (Bun)

```bash
bun install
bun run dev        # Local dev server (http://localhost:5173)
bun run typecheck  # TypeScript check (tsc --noEmit)
bun test           # Native Bun unit tests
bun run build      # Production build -> dist/
bun run preview    # Preview production bundle (http://localhost:4173)
bun run test:e2e   # Live Chrome Metal WebGL2 E2E + performance verification
```

## Asset Regeneration

```bash
# Audio (38 studio cues -> compact Opus .ogg + .mp3; optional --use-gemini / --use-elevenlabs)
bun run audio

# Sculpted & Draco-compressed 3D GLBs (requires Blender 5.3+)
bun run models:world
bun run models:chars
```

## Controls

| Action | Keyboard | Gamepad / Touch |
| --- | --- | --- |
| Move / Climb | `Arrows` / `WASD` | Left Stick / D-Pad / On-screen D-Pad |
| Jump / Stomp Boost | `Space` / `Z` / `K` | `A` / Jump button |
| Sprint | `Shift` | `X` / `RB` / Run button |
| Ground Pound | `Down` (in air) | Down (in air) |
| Pause & Settings | `Esc` / `P` | `Start` / Menu button |
| Free Photo Mode (`H` HUD, `F2` snap) | `C` | — |
| Speedrun Timer / Mute / Restart | `T` / `M` / `R` | — |

## Architecture

- `src/level/` — Typed stage schema (`types.ts`), 48px-to-3D coordinates (`coordinates.ts`), and `CREATORS_PLAYGROUND` (`creatorsPlayground.ts`)
- `src/core/` — Offline Draco GLTF pool (`assetLoader.ts`), merged keyboard/gamepad/touch input (`input.ts`), and safe storage (`storage.ts`)
- `src/render/` — Sunny clay-studio PMREM lighting (`dioramaScene.ts`), instanced terrain & foliage (`worldBuilder.ts`), optical alpine water (`waterShader.ts`), and GTAO + Vogel bokeh + fused ACES/grade pipeline (`postProcess.ts`)
- `src/gameplay/` — 60 Hz Mango platformer physics & 12-clip skeletal/morph animation (`player.ts`), instanced VFX (`particles.ts`), and modular entities (`entities/`)
- `src/audio/` — Pre-gesture-gated Web Audio engine with adaptive 3-stem BGM (`audioManager.ts`)
- `src/ui/` — Glossy glass HUD, Pause/Settings drawer, mobile touch controls (`hud.ts`, `style.css`)
