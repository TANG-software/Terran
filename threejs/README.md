# Terran — web build (three.js)

> This is the browser implementation. The repository root holds a separate Godot 4.8
> implementation of the same 16 × 16 km world; the two share the design goals, not the code.

A **16 × 16 km real-time terrain** — mountain ranges, flat-topped plateaus, plains, a
hydrologically-carved river network with lakes, and a coastline — running in the browser
on three.js with PBR shading, cascaded-style sun shadows, atmospheric sky, image based
lighting and post processing.

Everything is generated from one seed at load time. There are no external assets: the
built page is a **single self-contained HTML file**.

![16 km of terrain](https://img.shields.io/badge/world-16%20km%20%C3%97%2016%20km-6fd3ff)

---

## Run it

```bash
cd threejs
npm install
npm run build      # -> dist/index.html and ./index.html (single file, ~570 KB)
```

Then open `index.html` in any modern browser (it also works straight off `file://`).

For development:

```bash
npm run dev        # rebuilds dist/index.html whenever src/ changes
```

Deploying: `dist/index.html` is the whole app. Drop it on GitHub Pages, Netlify, S3 or a
USB stick.

---

## Controls

| Mode | Input |
| --- | --- |
| **Orbit** | drag to rotate, wheel to zoom, `W/A/S/D` + `Q/E` to swing around the focus point |
| **Fly** | drag (or click for pointer lock) to look, `W/A/S/D` to move, `E`/`Space` up, `Q`/`Ctrl` down, `Shift` boost, wheel changes speed |
| **Walk** | first person with gravity, ground collision, `Shift` sprint, `Space` jump |
| **Tour** | automatic cinematic orbit of the whole map |

Touch works everywhere (one finger looks, two fingers pinch to zoom / change speed), and
gamepads are polled every frame (left stick moves, right stick looks, `A`/`B` up/down,
triggers boost).

Keyboard: `1`–`4` switch modes, `H` hides the panel.

The panel also has: quality preset (Low → Ultra), sun height and sun angle sliders (which
re-bake the terrain's large-scale shadows), toggles for forest, water, clouds, haze,
shadows, bloom and wireframe, jump-to buttons for the peak / plateau / plains / lake, and a
live 16 km minimap.

---

## What is actually generated

**Heightfield** — 2048 × 2048 samples (8 m per cell) over 16384 m:

1. Coarse fields at 256² (continent shape, mountain mask, plateau mask, basin mask, mesa
   sites) sampled bilinearly, so only the expensive detail noise runs per cell.
2. Ridged multifractal ranges on top of a broad uplift (peaks ≈ 2.4–2.9 km), a crag layer
   for broken slopes, and stepped terraces on the plateau mask.
3. Flat-topped **mesas**: 22 seeded sites with ragged outlines and benched (terraced)
   flanks — the eroded-layer look that reads as "plateau" from a distance.
4. A coastline falloff that sinks the map border below sea level, so the world meets the
   ocean instead of ending in a cliff.

**Hydrology** — 1024² grid (16 m per cell):

1. Priority-flood depression filling (Barnes et al.) so every cell drains.
2. D8 flow accumulation, ordered high → low with a counting sort.
3. Channel carving: width and depth scale with drainage area, splatted with a smooth
   profile — this is what produces valleys, not just painted-on water.
4. Lakes where the flood fill had to raise the ground; river and lake surfaces are packed
   into the terrain's light texture and the ground is clamped below them, so water never
   z-fights or pokes through.

**Baked light** — 512² RGBA texture:

- **R** sun shadow mask, ray-marched against the heightfield from the current sun angle
  (re-baked, debounced, whenever you move the sun slider).
- **G** horizon-based ambient occlusion in 8 directions.
- **A** packed water surface height, so the surface shader knows how close the ground is to
  water for wetness and river-bank sand.

---

## Rendering

- **Quadtree LOD** — chunks from 16 km down to 256 m, split by distance, built lazily,
  cached and disposed. Skirt geometry hides cracks between levels. ~300 chunks,
  ~700 k triangles at High.
- **Terrain material** — `MeshStandardMaterial` with injected shader chunks: height + slope
  + noise driven blending of grass / dirt / rock / sand / snow, two scale detail normals
  (distance faded to stop sparkle), roughness variation, wet river banks, and the baked
  AO + sun mask.
- **Sky** — three's atmospheric scattering shader, a procedural cloud dome, sun disk, and
  IBL baked from the sky itself with `PMREMGenerator` (re-baked when the sun moves).
- **Water** — custom shader: fresnel, sky reflection, sun specular, flow-aligned ripples,
  distance-faded detail, exponential fog; a separate darker material for the ocean.
- **Vegetation** — instanced conifers (up to 32 k) and boulders placed by altitude, slope
  and water rules, with clumped forest density.
- **Post** — multisampled HDR render target → bloom → ACES tone mapping / sRGB output.

---

## Layout

```
src/
  main.js                  app wiring, quality presets, frame loop
  core/Noise.js            value noise, fBm, ridged, billow
  terrain/
    Heightfield.js         generation pipeline + sampling API
    Hydrology.js           depression fill, flow accumulation, carving
    Textures.js            procedural albedo + normal maps
    TerrainMaterial.js     shader injection into MeshStandardMaterial
    TerrainLOD.js          quadtree chunking, skirts, cache
  water/Water.js           river / lake / ocean geometry + shader
  sky/SkySystem.js         atmosphere, clouds, sun, IBL
  vegetation/Scatter.js    instanced trees and rocks
  controls/CameraRig.js    orbit / fly / walk / tour, mouse, touch, gamepad
  ui/HUD.js                loader, stats, panel, minimap
  style.css                overlay styling
  index.template.html      page shell (CSS and JS get inlined here)
build.mjs                  esbuild bundle -> single dist/index.html
```

## Performance

Quality presets scale pixel ratio, chunk size, view distance, shadow map, tree count and
post effects. On a mid-range discrete GPU, High runs at 60 fps at 1080p. On integrated
graphics use Medium or Low; on phones Low is the safe choice.

Generation takes a few seconds and shows a progress bar — roughly 120 M noise evaluations,
a 1 M cell flood fill and ~19 M shadow ray steps.

## License

MIT for this code. Built with [three.js](https://threejs.org/) (MIT).
