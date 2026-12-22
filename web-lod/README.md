# Terran — web LOD build (three.js, no build step)

A 16 × 16 km procedural mountain world that runs in the browser at real-time frame
rates: alpine ranges, terraced plateaus, river-cut plains, snow lines, aerial
perspective, shadows and water — all generated from a single seed, no assets, no
build step, no bundler.

> This is a third, independent implementation in this repository. The root holds a
> Godot 4.8 build and `../threejs/` holds a bundled single-file web build. This one
> differs by being plain ES modules served as files (nothing to install or build),
> with quadtree LOD streaming and a full erosion pipeline documented below.

![Terran](docs/preview.png)

## What it is

| | |
|---|---|
| World size | 16,384 m × 16,384 m (268 km²) |
| Heightfield | 1024 × 1024 grid (16 m cells), Catmull-Rom sampled at render time |
| Landforms | ridged mountain belts, terraced plateaus, rolling plains, drainage network |
| Simulation | droplet hydraulic erosion → talus relaxation → basin filling → D8 flow routing → channel incision |
| Rendering | quadtree LOD streaming (9 levels, 64 m to 16 km chunks), triplanar PBR biome shader, shadow-mapped sun, shader sky, fresnel water, bloom |
| Camera | walk, fly, orbit and cinematic tour |
| Dependencies | three.js r160, vendored in `vendor/` — nothing to install |

## Run it

ES modules and module workers need an HTTP origin (opening `index.html` from disk
will not work):

```bash
cd web-lod
python3 -m http.server 8080
# then open http://localhost:8080
```

or `npx serve .`, or push to any static host (GitHub Pages, Netlify, Cloudflare
Pages). The first frame appears after the terrain thread finishes — about 3–8 s
depending on the machine. A new world can be generated at any time with **R**.

## Controls

| Input | Action |
|---|---|
| `1` `2` `3` `4` | Walk / Fly / Orbit / Tour |
| Click | Lock the mouse (walk and fly) |
| `W A S D` | Move |
| `Shift` | Sprint (walk) or ×4.5 speed (fly) |
| `Space` / `C` | Rise / descend (fly), jump (walk) |
| Mouse wheel | Fly speed or orbit distance |
| `T` / `N` | Advance time of day / day-night flip |
| `R` | New world (new seed) |
| `F` | Wireframe |
| `M` | Hide minimap |
| `G` | Teleport to the next landmark (summit, river, basin, plateau, centre) |
| `H` | Help |

On touch devices a joystick appears bottom-left; drag anywhere else to look.

## How it works

```
src/
  main.js                  bootstrap, frame loop, quality presets, input
  controls.js              walk / fly / orbit / tour camera rig
  ui.js                    HUD, minimap, settings
  noise.js                 seeded simplex, fBm, ridged fBm, tileable value noise
  terrain/
    worker.js              the whole world generator (runs off the main thread)
    field.js               bicubic heightfield sampler
    terrain.js             quadtree LOD, chunk meshing, skirts, memory cap
  render/
    textures.js            seamless procedural detail textures
    terrainMaterial.js     biome blend injected into MeshStandardMaterial
    sky.js                 sky dome, sun rig, time-of-day palette, fog
    water.js               river ribbons, fresnel water shader
vendor/                    three.js r160 + post-processing addons (vendored)
```

### Generation pipeline (`src/terrain/worker.js`)

1. **Landform composition** — a curved mountain belt (Gaussian band around a
   warped ridge line) multiplied by ridged multifractal noise, plus a terraced
   plateau field and a rolling plain base. Terraces come from quantising a smooth
   field with smoothstepped risers, which produces flat treads and steep scarps.
2. **Hydraulic erosion** — 100,000 droplets with inertia, sediment capacity and a
   5 × 5 deposition brush. Speed and capacity are clamped so a droplet cannot
   dig an unbounded pit (the classic runaway in this algorithm).
3. **Talus relaxation** — thermal erosion above a repose angle; this is what
   turns erosion spires into scree slopes and broad ridges.
4. **Basin filling** — priority flood with an epsilon slope so every cell drains.
5. **Flow routing** — D8 steepest descent, accumulation via a counting sort over
   height so 1M cells route in a few hundred milliseconds.
6. **Channel incision** — a channel width from contributing area
   (`w = 6 + 1.45·√area`, 8–260 m), a bed cut below the local surface, and a
   rising bank profile spread out to the channel edge.
7. **Water surfaces** — river cells are walked into disjoint downstream chains,
   smoothed, and extruded into ribbons with per-vertex width and level.

### Rendering notes

- **LOD**: split while the camera is closer than `2.1 × chunk size` to the chunk
  *box* (not its centre — using the centre leaves peaks stuck at coarse levels).
  Each chunk is a 32 × 32 quad grid plus a 22%-of-size skirt to hide LOD cracks.
  A coarse ancestor is never drawn under finer descendants; doing so z-fights and
  shows up as spikes on ridges.
- **Biome blend**: injected into `MeshStandardMaterial` via `onBeforeCompile`, so
  lighting, shadows and tone mapping stay physically based. Rock is triplanar,
  grass/dirt/snow blend a horizontal and a vertical projection, and both slope
  and altitude drive the rock and snow lines.
- **Sampling**: the heightfield is Catmull-Rom (C1). Bilinear sampling is C0, and
  its facets show up as hard stripes across every slope.

## Performance

Measured on a mid-range laptop GPU at 1080p: 60 fps at the *Medium* preset with
~300 resident chunks (~700k triangles), 8 ms/frame chunk build budget. Quality
presets scale pixel ratio, shadow map size and bloom. `MAX_CHUNKS` in
`src/terrain/terrain.js` caps resident geometry for low-memory devices.

The software renderer used in CI (SwiftShader, no GPU) runs at ~10 fps — that is
the test harness, not the app.

## Honest comparison with Unreal Engine 5

UE5 renders a terrain like this with Nanite, virtual shadow maps and Lumen, at a
much higher geometric budget, and it needs a packaged binary of several GB. This
project is a single-page web app with no assets: it competes on *landform
quality per byte*, not on absolute fidelity. What it does have that UE5's
default landscape does not: the whole world is a deterministic function of a
seed, generated in seconds in a background thread, streamed by LOD, and it opens
from a URL on a phone.

Known gaps against a UE5 landscape: no global illumination (only a directional
light + hemisphere fill), no vegetation or rock scatter, no tessellated detail
beyond the 16 m heightfield, rivers are ribbons rather than a full shallow-water
simulation, and there is no editor.

## Roadmap

- [ ] Instanced vegetation and boulder scatter per chunk
- [ ] Screen-space ambient occlusion and contact shadows
- [ ] Real shallow-water simulation for river depth and flow
- [ ] Weather: rain, fog banks, wind-driven cloud shadows
- [ ] Heightmap import/export (16-bit PNG / GeoTIFF) for real-world terrain

## Parallel workstreams

The code is split so several people (or agents) can work at once without
touching the same files:

| Workstream | Files | Contract |
|---|---|---|
| Generation | `src/terrain/worker.js` | must return the payload shape at the end of `generate()` |
| LOD & meshing | `src/terrain/terrain.js` | consumes a `HeightField` |
| Shading | `src/render/*` | consumes `buildTextures()` output |
| Camera & input | `src/controls.js` | needs `terrain.heightAt(x, z, amp)` |
| HUD | `src/ui.js`, `styles.css` | driven by `UI.update(info)` |

## Licence

MIT — see `LICENSE`.
