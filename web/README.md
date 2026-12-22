# Terran

A 16 km × 16 km procedural mountain world that runs in the browser on three.js —
desktop and phone — with a shared world server so several people can fly, walk
and **sculpt the same terrain at the same time**.

> This is the **web (three.js)** build of Terran and it lives in `web/`.
> The **Godot** build of the same world sits in the repository root.

No build step, no bundler: plain ES modules, a vendored three.js, and one small
Node server.

```
16 000 m  ×  16 000 m      world size
1 024 × 1 024              heightfield resolution (15.6 m per cell)
≈ 1 300 m                  highest peak
≈ 1 100                    river segments carved by real flow routing
64 / 32 / 20 / 12          vertices per chunk edge (LOD 0–3, 256 chunks)
```

---

## Quick start

Requires Node 18 or newer.

```bash
npm install        # three (dev, for vendoring) + ws
npm start          # http://localhost:8080
```

Open <http://localhost:8080>. To walk the same world from your phone, put the
phone on the same Wi-Fi and open `http://<your-computer-ip>:8080`.

Other machines on the network can join the same world at the same URL — the
server hands out player ids and relays everyone's position and terrain edits.

```bash
PORT=3000 npm start     # different port
```

## Controls

| Action | Desktop | Phone |
| --- | --- | --- |
| Move | `W A S D` | left stick |
| Look | mouse (click to capture) | drag the right half |
| Up / down (flying) | `Space` / `C` | ▲ / ▼ buttons |
| Boost | `Shift` | — |
| Fly ↔ walk | `F` or the **walk** button | **walk** button |
| Sculpt brush | `B`, then hold left mouse to raise, hold `Shift` to lower | ✱ button, hold |
| Brush size | `[` `]` | — |
| Respawn | `R` | — |

Sculpting is shared: whatever you raise or lower is applied on every client and
appended to `server/data/edits.jsonl`, so the world keeps your changes after a
restart.

## URL parameters

| Parameter | Meaning |
| --- | --- |
| `?cam=x,y,z,yaw,pitch` | start at a fixed camera, e.g. `?cam=0,2400,6800,0,-0.3` |
| `?norivers=1` | hide the river meshes (debug) |
| `?noprops=1` | hide trees and rocks (debug) |

## How the world is made

`src/world/worldgen.js` — pure JS, no dependencies, deterministic for a seed:

1. **Elevation.** A spine curve across the map carries the main range
   (ridged multifractal noise, peaks around 1 300 m). North of the spine the
   land falls away into plains; south of it, partly terraced **plateaus** sit on
   benches. A small regional tilt guarantees water always has somewhere to go,
   and the outer 600 m of the map slides down into haze so the 16 km plate does
   not end in a cliff.
2. **Hydrology.** Priority-flood sink filling, then D8 steepest-descent routing
   and flow accumulation. Channels are carved where accumulation passes a
   threshold, with the depth growing logarithmically downstream — but only
   where the ground genuinely descends, so no dead-straight trenches get cut
   across flat basins.
3. **Rivers.** Flow paths are traced into polylines, thinned, and turned into a
   single merged ribbon mesh with an animated water shader (flow, fresnel, sun
   glitter, fog).

Rendering: 256 chunks of 1 km with four LOD levels and skirt geometry, a
fragment-shader surface colour model (grass / rock / cliff / scree / snow /
river bed, with cavity shading and noise), a gradient sky with sun and cloud
deck, instanced trees and rocks, and exponential-squared fog shared by every
material.

## Multiplayer

`server/server.js` serves the static client and runs a WebSocket endpoint at
`/ws` on the same port:

```
client → server   join  {name,color}
                  state {p:[x,y,z], yaw, pitch, mode}      ~10 Hz
                  edit  {x, z, r, s}                       brush stroke
server → client   welcome {id, seed, players, edits}       world + edit log
                  snapshot {players[]}                     ~15 Hz
                  edit {x, z, r, s}                        relayed to others
                  leave {id}
```

Player state is relayed (no server-side physics), and the edit log is replayed
to every new client, which is what makes the world persist. There is no
authentication or anti-cheat — treat it as a friendly shared sandbox, not a
competitive one.

## Project layout

```
index.html              shell + HUD markup, import map for three
css/style.css           HUD, loading screen, touch controls
src/main.js             boot, scene, render loop, brush, networking glue
src/controls.js         fly / walk player, keyboard + touch
src/net.js              WebSocket client
src/remote.js           other players (capsules + name tags, interpolated)
src/ui.js               HUD updates
src/world/worldgen.js   elevation, hydrology, rivers, height sampling, sculpting
src/world/terrain.js    chunked LOD terrain + surface shader
src/world/water.js      river ribbon mesh + water shader
src/world/props.js      instanced trees and rocks
src/world/sky.js        sky dome and sun direction
server/server.js        static file server + shared-world WebSocket
vendor/three.module.js  three.js r169, vendored so no CDN is needed
scripts/vendor.mjs      re-copies three.js from node_modules
test/                   headless Chromium checks (see below)
```

## Tests

Each one boots the real server and drives it with headless Chromium:

```bash
node test/shot.mjs out.png 1280 720    # single screenshot + HUD + console errors
node test/shots.mjs "a=cam=0,2400,6800,0,-0.3" "b="   # several camera positions
node test/multi.mjs                    # two clients: presence + sculpt sync + persistence
```

Screenshots land in `test/out/`.

## Performance

Target is a mid-range phone at 30 fps and a laptop at 60 fps:

- chunk LOD by distance, skirts instead of stitching
- instancing for all vegetation, one draw call for the whole river network
- capped pixel ratio (1.5 on touch devices), no shadow maps, no post-processing
- fragment-side colouring so distance detail costs nothing extra

If a device struggles, lower `maxTrees` in `src/world/props.js` and the LOD
distances in `src/world/terrain.js` first.

## Limits / next ideas

- Player state is client-authoritative — fine for exploring together, not for
  anything competitive.
- Rivers are ribbons, not a real water simulation: no lakes, no waterfalls, no
  flow-measured erosion.
- Sculpting edits the heightfield but does not re-run hydrology, so carved
  rivers do not re-route around your new mountain.
- Natural next steps: a texture-splatting pass, grass/rock detail near the
  camera, day-night cycle, and a wasm worker for world generation.
