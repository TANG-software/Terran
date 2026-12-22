# Terran

A **16 x 16 km (256 km²) procedural mountain world** in **Godot 4.8** — mountain ranges, stepped
plateaus, river plains and a coastline, generated from a seed at runtime and explored in first
person, from the air, or in an orbit fly-by.

> **Web build:** [`threejs/`](threejs/README.md) holds a second, independent implementation of
> this world in three.js / WebGL — real-time in the browser, no engine install. Open
> [`threejs/index.html`](threejs/index.html) or run `cd threejs && npm install && npm run build`.

Everything is code and shaders: no baked heightmaps, no imported meshes, no texture files.

```
World     16000 m x 16000 m, centred on the origin, Y up, 1 unit = 1 metre
Relief    -180 m sea floor to ~1840 m summits
Water     ocean at y = 0, plus simulated rivers and lakes above sea level
Mesh      32 x 32 chunks of 512 m, 5 LOD levels (4 m to 64 m vertex spacing)
Rendering Forward+ (Vulkan), PBR terrain shader, SSAO/SSIL, volumetric fog, soft shadows
```

Measured on seed 20261222: 20% sea, 38% lowland plains, 31% upland and plateau, 10% ground
above 700 m, 12% fresh water (rivers + lakes), 1.4 km² of river channels.

## Run it

1. Install **Godot 4.8** (standard build, not .NET).
2. Open `project.godot` in the editor, press **F5**. The first launch simulates the world's
   hydrology (a few seconds, cached afterwards in `user://`).

Command line: `godot --path . ` or `godot --path . -- --seed 12345` to start from another seed.

## Controls

| Mode | Keys |
| --- | --- |
| Switch mode | `1` walk, `2` fly, `3` orbit |
| Move | `W A S D` / arrow keys |
| Look | mouse (click the window to capture, `Esc` to release) |
| Run / boost | `Shift` |
| Up / down (fly) | `Space` / `Ctrl` (or `Q` / `E`) |
| Jump (walk) | `Space` |
| Orbit drag / zoom | left mouse drag, wheel |
| Settings panel | `Tab` |
| Help | `F1` |
| New world | `G` (or the seed field in Settings) |
| Time of day | `[` and `]` |
| Toggle minimap | `M` |
| Hide all UI | `F2` |
| Quit | `Esc` twice or `F10` |

## How the world is made

1. **Macro relief** (`scripts/terran/field.gd`) — domain-warped fBm builds a continent with
   plains (60 m ± 80 m), mountain belts (up to ~1750 m of ridged noise) and plateau provinces.
   Plateaus are quantised onto ~95 m terraces so they read as stepped tablelands, not hills.
   A radial falloff drops the map edge under the sea so every river has somewhere to go.
2. **Hydrology** — a priority-flood depression fill gives the water surface, D8 flow directions
   and flow accumulation give the river network, and the discharge carves the channels. Lakes
   are exactly the filled depressions. The same fields feed the mesh, the water mesh, the
   shader wetness and the minimap, so all four agree.
3. **Meshing** (`scripts/terran/world.gd`) — 1024 chunks, each rebuilt at one of five LOD
   levels chosen by camera distance, a few per frame from a nearest-first queue.
4. **Shading** (`shaders/terrain.gdshader`) — slope/altitude blending of sand, grass, rock,
   scree and snow, with strata bands on cliffs, procedural bump, wet banks near water and
   per-vertex river data passed in through `COLOR`.

## Layout

```
project.godot            engine settings (Forward+)
scenes/main.tscn         single root node; the tree is built in code
scripts/main.gd          assembly: environment, sun, world, player, HUD
scripts/terran/field.gd  height field + hydrology (pure data, no nodes)
scripts/terran/world.gd  chunked LOD terrain + water meshes
scripts/terran/player.gd walk / fly / orbit camera rig
scripts/terran/hud.gd    HUD, minimap, settings, loading screen
shaders/terrain.gdshader terrain material
shaders/water.gdshader   river, lake and ocean material
tools/selftest.gd        headless test: generation, terrain composition, mesh, cache
tools/scenecheck.gd      boots the real scene headless and reports what got built
tools/preview.gd         writes a top-down PNG of the world (minimap renderer)
docs/ARCHITECTURE.md     module boundaries and data contracts
```

## Headless self-test

```
godot --headless --path . --script res://tools/selftest.gd
```

Prints generation timing, height range, river/lake coverage, a chunk mesh count and a cache
round-trip check.

## Scope, honestly

This is a real-time procedurally generated world with physically based shading, aerial
perspective and hydrology-driven rivers. It is **not** an Unreal Engine 5 scene: there is no
Nanite virtualised geometry, no Lumen GI, no quixel-grade scan assets, and no authored art.
What it does match is the thing that matters for a terrain of this size — a continuous,
seamless 256 km² world that streams, shades and runs on ordinary hardware.
