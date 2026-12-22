/*
 * Terran — main entry: scene, world build, loop, multiplayer glue
 */
import * as THREE from 'three';
import { generateWorld, heightAt, sculpt, WORLD_SIZE } from './world/worldgen.js';
import { Terrain } from './world/terrain.js';
import { Rivers } from './world/water.js';
import { Props } from './world/props.js';
import { createSky, sunDirection } from './world/sky.js';
import { Player } from './controls.js';
import { Net } from './net.js';
import { RemotePlayers } from './remote.js';
import { HUD } from './ui.js';

const VERSION = '1.0.0';
const BUILD = '2026-12-22 18:10 IST';

const params = new URLSearchParams(location.search);
const mobile = matchMedia('(pointer: coarse)').matches || innerWidth < 820;
const hud = new HUD();
hud.setStamp(`v${VERSION} · build ${BUILD}`);

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !mobile,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.98;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 1.2, 32000);

/* ---------------------------------------------------------- atmosphere */

const sunDir = sunDirection(33, 128);
const uniforms = {
  uTime: { value: 0 },
  uSunDir: { value: sunDir },
  uSunColor: { value: new THREE.Color(0xfff1d6).multiplyScalar(1.05) },
  uSkyColor: { value: new THREE.Color(0x8fb8e0) },
  uGroundColor: { value: new THREE.Color(0x2e2c25) },
  uFogColor: { value: new THREE.Color(0xaec7dd) },
  uFogDensity: { value: 0.00006 },
  uDeep: { value: new THREE.Color(0x0a2430) },
  uShallow: { value: new THREE.Color(0x245f6e) },
  uZenith: { value: new THREE.Color(0x2a68ab) },
  uHorizon: { value: new THREE.Color(0xb6cfe6) },
  uClouds: { value: 1.0 },
  // terrain palette (linear working space via THREE.Color)
  uCGrassLow: { value: new THREE.Color(0x4a6b3c) },
  uCGrassHigh: { value: new THREE.Color(0x6f8850) },
  uCGrassDry: { value: new THREE.Color(0x8f8747) },
  uCGrassDark: { value: new THREE.Color(0x2f5526) },
  uCRock: { value: new THREE.Color(0x5d544a) },
  uCRockDark: { value: new THREE.Color(0x3c352d) },
  uCCliff: { value: new THREE.Color(0x7a5638) },
  uCSnow: { value: new THREE.Color(0xd6e2ee) },
  uCScree: { value: new THREE.Color(0x746a5e) },
  uCSand: { value: new THREE.Color(0xb7a173) },
  uCWet: { value: new THREE.Color(0x6b5f4a) },
};

scene.fog = new THREE.FogExp2(0xaec7dd, uniforms.uFogDensity.value);

const hemi = new THREE.HemisphereLight(0xa9c8e8, 0x3f3a2c, 0.62);
const sun = new THREE.DirectionalLight(0xfff2dc, 1.15);
sun.position.copy(sunDir).multiplyScalar(1200);
scene.add(hemi, sun);

const sky = createSky(uniforms, { mobile });
scene.add(sky);

// A hazy backdrop far below the world edge, so the 16 km plate does not read
// as a floating island when you fly high.
const backdrop = new THREE.Mesh(
  new THREE.PlaneGeometry(70000, 70000),
  new THREE.MeshBasicMaterial({ color: 0x8ba4bb }),
);
backdrop.rotation.x = -Math.PI / 2;
backdrop.position.y = -60;
backdrop.renderOrder = -1;
scene.add(backdrop);

/* --------------------------------------------------------------- world */

let world = null;
let terrain = null;
let rivers = null;
let props = null;
let player = null;
let remotes = null;
let net = null;
let brushRing = null;
let brushOn = false;
let brushHeld = false;
let brushLower = false;
let brushRadius = 55;

const editQueue = [];

function applyEdit(x, z, r, s) {
  sculpt(world, x, z, r, s);
  terrain?.invalidate(x - r, x + r, z - r, z + r);
}

async function boot() {
  hud.progress(0.02, 'warming up');
  await new Promise((r) => setTimeout(r, 40));

  world = generateWorld({
    seed: 20261222,
    onProgress: (f, label) => hud.progress(0.02 + f * 0.55, label),
  });

  hud.progress(0.6, 'raising terrain');
  await new Promise((r) => setTimeout(r, 20));

  terrain = new Terrain(world, uniforms, { mobile });
  scene.add(terrain.group);

  rivers = new Rivers(world, uniforms);
  if (!params.has('norivers')) scene.add(rivers.group);

  hud.progress(0.66, 'planting forests');
  await new Promise((r) => setTimeout(r, 20));
  props = new Props(world, { mobile });
  if (!params.has('noprops')) scene.add(props.group);

  player = new Player({ camera, world, dom: canvas, mobile });
  const camParam = params.get('cam');
  if (camParam) {
    const [cx, cy, cz, cyaw, cpitch] = camParam.split(',').map(Number);
    if ([cx, cy, cz].every((v) => Number.isFinite(v))) player.teleport(cx, cy, cz);
    if (Number.isFinite(cyaw)) player.yaw = cyaw;
    if (Number.isFinite(cpitch)) player.pitch = cpitch;
    player.syncCamera();
  }
  remotes = new RemotePlayers(scene);

  // brush ring
  const ringGeo = new THREE.RingGeometry(0.92, 1, 48);
  ringGeo.rotateX(-Math.PI / 2);
  brushRing = new THREE.Mesh(
    ringGeo,
    new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthTest: false }),
  );
  brushRing.visible = false;
  brushRing.renderOrder = 5;
  scene.add(brushRing);

  hud.progress(0.72, 'building chunks');
  await new Promise((r) => setTimeout(r, 20));
  // build everything close to the spawn before we reveal the world
  for (let i = 0; i < 400; i++) {
    terrain.update(camera, 12);
    if (terrain.pendingNear(player.pos.x, player.pos.z, 3200) === 0) break;
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }

  hud.progress(0.95, 'connecting');
  startNet();
  await new Promise((r) => setTimeout(r, 60));

  window.__terran = {
    scene, camera, renderer, world, terrain, rivers, props, player, remotes,
    netStats,
    heightSum: () => {
      let s = 0;
      for (let i = 0; i < world.heights.length; i += 97) s += world.heights[i];
      return s;
    },
    heightAt: (x, z) => heightAt(world, x, z),
  };
  hud.progress(1, 'ready');
  hud.ready();
  hud.toast(mobile ? 'Drag right side to look · left stick to move' : 'Click to look · WASD to fly · F to walk · B to sculpt', 5200);

  last = performance.now();
  requestAnimationFrame(loop);
}

/* ---------------------------------------------------------- multiplayer */

function startNet() {
  net = new Net({
    name: `explorer-${Math.floor(Math.random() * 900 + 100)}`,
    color: ['#ffb454', '#7fd6ff', '#b6f27a', '#ff8fa3', '#d8a5ff'][Math.floor(Math.random() * 5)],
    onStatus: (s) => { netStatus = s; },
    onWelcome: (msg) => {
      for (const e of msg.edits || []) {
        // [x, z, r, s]
        applyEdit(e[0], e[1], e[2], e[3]);
      }
      for (const p of msg.players || []) {
        if (p.id !== msg.id) remotes.add(p.id, p);
      }
      if (msg.edits?.length) hud.toast(`${msg.edits.length} shared terrain edits loaded`);
    },
    onSnapshot: (players) => {
      remoteSnapshot = players.filter((p) => p.id !== net.id);
      remoteDt = 0;
    },
    onLeave: (id) => remotes.remove(id),
    onEdit: (msg) => { netStats.editsReceived++; applyEdit(msg.x, msg.z, msg.r, msg.s); },
  });
  net.connect();
}

const netStats = { editsSent: 0, editsReceived: 0 };
let netStatus = 'connecting';
let remoteSnapshot = [];
let remoteDt = 0;

/* --------------------------------------------------------------- brush */

const raycaster = new THREE.Raycaster();
const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();

function pickTerrain(maxDist = 5000) {
  _origin.copy(camera.position);
  _dir.set(0, 0, -1).applyQuaternion(camera.quaternion);
  let t = 2;
  for (let i = 0; i < 700; i++) {
    t += 3 + t * 0.02;
    if (t > maxDist) break;
    const px = _origin.x + _dir.x * t;
    const pz = _origin.z + _dir.z * t;
    const py = _origin.y + _dir.y * t;
    if (px < -8000 || px > 8000 || pz < -8000 || pz > 8000) break;
    const h = heightAt(world, px, pz);
    if (py <= h) return { x: px, z: pz, y: h };
  }
  return null;
}

let sculptAccum = 0;

function updateBrush(dt) {
  if (!brushOn) { brushRing.visible = false; return; }
  const hit = pickTerrain();
  if (!hit) { brushRing.visible = false; return; }
  brushRing.visible = true;
  brushRing.position.set(hit.x, hit.y + 1.5, hit.z);
  brushRing.scale.setScalar(brushRadius);

  if (!brushHeld) return;
  sculptAccum += dt;
  if (sculptAccum < 0.07) return;
  sculptAccum = 0;
  const strength = (brushLower ? -1 : 1) * 3.2;
  applyEdit(hit.x, hit.z, brushRadius, strength);
  net?.sendEdit(hit.x, hit.z, brushRadius, strength);
  netStats.editsSent++;
}

/* ---------------------------------------------------------------- loop */

let last = performance.now();
let fps = 60;
let hudTimer = 0;
let netTimer = 0;

function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const t = now / 1000;

  player.update(dt);
  sky.position.copy(camera.position);
  terrain.update(camera);
  rivers.update(t);
  uniforms.uTime.value = t;

  updateBrush(dt);

  if (remoteDt >= 0 && remoteSnapshot.length >= 0) {
    remoteDt += dt;
    remotes.update(remoteSnapshot, dt);
  }

  netTimer += dt;
  if (net && net.connected && netTimer > 0.1) {
    netTimer = 0;
    net.sendState(player.getState());
  }

  renderer.render(scene, camera);

  fps += (1 / Math.max(dt, 0.0001) - fps) * 0.08;
  hudTimer += dt;
  if (hudTimer > 0.2) {
    hudTimer = 0;
    hud.update({
      fps,
      alt: player.pos.y,
      x: player.pos.x,
      z: player.pos.z,
      mode: player.mode,
      brush: brushOn,
      players: remotes.count + 1,
      net: netStatus,
    });
  }

  requestAnimationFrame(loop);
}

/* --------------------------------------------------------------- input */

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2));
});

canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 2) return;
  if (brushOn) { brushHeld = true; brushLower = e.shiftKey; }
});
addEventListener('pointerup', () => { brushHeld = false; });
addEventListener('pointercancel', () => { brushHeld = false; });
canvas.addEventListener('contextmenu', (e) => {
  if (brushOn) { e.preventDefault(); brushHeld = true; brushLower = true; }
});

addEventListener('keydown', (e) => {
  if (e.code === 'KeyB') {
    brushOn = !brushOn;
    brushHeld = false;
    player.brushMode = brushOn;
    if (brushOn) document.exitPointerLock?.();
    hud.toast(brushOn ? 'Sculpt brush on — hold to raise, hold Shift to lower' : 'Sculpt brush off');
  }
  if (e.code === 'KeyR') { player.teleport(0, heightAt(world, 0, 3200) + 260, 3200); }
  if (e.code === 'BracketLeft') brushRadius = Math.max(15, brushRadius - 10);
  if (e.code === 'BracketRight') brushRadius = Math.min(220, brushRadius + 10);
  if (e.code === 'Space' && brushOn) { brushHeld = true; e.preventDefault(); }
});

addEventListener('keyup', (e) => {
  if (e.code === 'Space') brushHeld = false;
});

/* ------------------------------------------------------------ ui wiring */

document.getElementById('btn-mode')?.addEventListener('click', () => {
  const m = player.toggleMode();
  hud.toast(m === 'walk' ? 'On foot — Space to jump' : 'Free flight — Space up, C down, Shift boost');
});

document.getElementById('btn-brush')?.addEventListener('click', () => {
  brushOn = !brushOn;
  player.brushMode = brushOn;
  if (brushOn) document.exitPointerLock?.();
  hud.toast(brushOn ? 'Sculpt brush on — hold to raise terrain' : 'Sculpt brush off');
});

const holdBtn = (id, on, off) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); on(); });
  el.addEventListener('pointerup', () => off?.());
  el.addEventListener('pointerleave', () => off?.());
  el.addEventListener('pointercancel', () => off?.());
};
holdBtn('btn-up', () => { player.touchVert = 1; }, () => { player.touchVert = 0; });
holdBtn('btn-down', () => { player.touchVert = -1; }, () => { player.touchVert = 0; });
holdBtn('btn-sculpt', () => { brushHeld = true; }, () => { brushHeld = false; });

/* ------------------------------------------------------------- go */

boot().catch((err) => {
  console.error(err);
  const phase = document.getElementById('load-phase');
  if (phase) phase.textContent = `failed: ${err.message}`;
});
