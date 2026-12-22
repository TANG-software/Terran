# Architecture

Terran is one generated world, split into five layers. Each layer only talks to the one
below it through the contracts written here, so the layers can be worked on independently.

```
main.gd            assembly + input          (scene tree, environment, sun, ocean, HUD wiring)
  hud.gd           presentation              (readout, minimap, settings, loading screen)
  player.gd        controls                  (walk / fly / orbit, reads the field for ground)
  world.gd         geometry                  (chunked LOD terrain + water meshes)
    field.gd       data                      (heights, hydrology, rivers, lakes, queries)
      shaders/*.gdshader                     (terrain and water materials)
```

## field.gd — the single source of truth

`TerranField` is pure data and maths: no nodes, no rendering, deterministic from a seed.

- Grid: 513 x 513 samples over 16 000 m (31.25 m spacing), row-major, `index = z * 513 + x`.
- Arrays (all length `NODE_COUNT`):

| array | meaning |
| --- | --- |
| `heights` | macro terrain before river carving |
| `filled` | depression-filled surface = water level wherever water exists |
| `bed` | carved terrain — the ground you stand on |
| `strength` | river strength 0..1 from flow accumulation |
| `wet` | 1.0 where a water surface exists |
| `flow` | downstream direction (Vector2, xz) |

- Queries used by everything else:
  - `surface_height(x, z)` — geometry height (carved terrain + fine detail). Use for meshes and for standing on the ground.
  - `terrain_at(x, z)` — macro height without the detail octave. Use for analysis (slope, plateaus).
  - `water_height(x, z)` — water surface height.
  - `wetness(x, z)` — 0..1 water mask (bilinear).
  - `river_strength(x, z)` — 0..1 discharge.
- Generation: macro relief (warped fBm + ridged mountains + terraced plateau provinces +
  coast falloff) → priority-flood depression fill with a small epsilon so flow always routes
  downhill → D8 flow directions → bucket-sorted flow accumulation → channel carving with
  shoulder widening.
- Results are cached in `user://worldcache/w<seed>_g512_v<version>.bin`; a cached load is
  ~30 ms against ~1.6 s to regenerate. Bump `CACHE_VERSION` when the generation changes.

## world.gd — geometry

- 32 x 32 chunks of 500 m. `SUBDIV = [100, 50, 25, 12, 6]` gives 5 m to 83 m vertex spacing.
- LOD by camera distance (`LOD_DIST`), with hysteresis so a chunk does not flip back and forth.
- A dirty queue is sorted nearest-first and drained at `build_budget` chunks per frame
  (the settings panel sets it: 2 / 4 / 8 / 16).
- Per chunk: one terrain `MeshInstance3D` (ArrayMesh, `ARRAY_VERTEX/NORMAL/COLOR/TEX_UV/INDEX`)
  and one water `MeshInstance3D` built from the wet cells of the same grid.
- Vertex `COLOR` is the interface to the shader: `r` = wetness, `g` = river strength.
- Chunk 0,0 is at (-8000, -8000); chunk 16,16 covers the middle of the map.

## player.gd — controls

One `Node3D` rig owning a `Camera3D`. Modes: `WALK` (ground follow + jump + swim + slope-aware
speed), `FLY` (free flight), `ORBIT` (drag to orbit a focus point). It never uses physics
bodies: the ground comes from `field.surface_height`, so it is exact at every LOD.

## hud.gd — presentation

Everything is built in code (no `.tscn` UI to merge). Absolute layout recomputed on resize.
Signals out: `regenerate_requested(seed)`, `time_changed(hour)`, `quality_changed(level)`.

## Working on this repo in parallel

Several agents share this repository. To keep merges boring:

- Own whole files. Do not reformat files you are not changing.
- If you need a new subsystem, add new files under `scripts/<area>/` and one line in
  `main.gd` `_ready()` to attach it. Do not restructure existing files.
- `class_name`s are global: prefix new ones with `Terran` (e.g. `TerranWeather`).
- Run the checks before pushing:
  ```
  godot --headless --path . --import
  godot --headless --path . --script res://tools/selftest.gd
  godot --headless --path . --script res://tools/scenecheck.gd
  ```
- Push to a branch and open a PR rather than force-pushing `main`.

## Known limits

- The water surface for a lake is the fill level, so a lake can sit in a basin whose rim is
  higher; that is invisible from the shore but wrong if you fly into the basin.
- Rivers are ~1-3 grid cells wide (31-90 m). At LOD 3-4 (41-83 m spacing) distant rivers alias.
- No physics collision: the ground query is analytic, so props and vehicles would need real
  collision shapes added per chunk.
- Shaders are written for Forward+ (Vulkan). `gl_compatibility` will lose the depth-based
  water shading.
