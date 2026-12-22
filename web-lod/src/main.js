// Terran — bootstrap, world streaming loop and input wiring.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { HeightField } from './terrain/field.js';
import { Terrain } from './terrain/terrain.js';
import { buildTextures } from './render/textures.js';
import { createTerrainMaterial } from './render/terrainMaterial.js';
import { Sky } from './render/sky.js';
import { Rivers } from './render/water.js';
import { Controls } from './controls.js';
import { UI } from './ui.js';

const QUALITY = {
  low: { pr: 1, shadow: 1024, bloom: false, label: '1.0×' },
  medium: { pr: 1.25, shadow: 2048, bloom: true, label: '1.25×' },
  high: { pr: Math.min(window.devicePixelRatio || 1, 2), shadow: 4096, bloom: true, label: '2.0×' },
};

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.setPixelRatio(QUALITY.medium.pr);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.8, 30000);
camera.position.set(0, 900, -2400);

const sky = new Sky(scene, { hour: 9.5 });
const textures = buildTextures();
const material = createTerrainMaterial(textures, { snowLine: 1520 });

let field = null;
let terrain = null;
let rivers = null;
let controls = null;
let worker = null;
let landmarks = [];
let landmarkIndex = 0;
let loading = true;
let wireframe = false;

// ---------------------------------------------------------------- composer

let composer = null;
let bloomPass = null;

function setupComposer() {
  composer = new EffectComposer(renderer);
  composer.setPixelRatio(QUALITY.medium.pr);
  composer.setSize(window.innerWidth, window.innerHeight);
  composer.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.32,
    0.7,
    0.95
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
}

function applyQuality(name) {
  const q = QUALITY[name] || QUALITY.medium;
  renderer.setPixelRatio(q.pr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  if (composer) {
    composer.setPixelRatio(q.pr);
    composer.setSize(window.innerWidth, window.innerHeight);
  }
  if (bloomPass) bloomPass.enabled = q.bloom;

  if (sky.sun.shadow.map) {
    sky.sun.shadow.map.dispose();
    sky.sun.shadow.map = null;
  }
  sky.sun.shadow.mapSize.set(q.shadow, q.shadow);
  ui.setQualityLabel(q.label);
}

// --------------------------------------------------------------------- ui

const ui = new UI({
  onMode: (mode) => {
    if (!controls) return;
    controls.setMode(mode);
    ui.setMode(mode);
    ui.toggleHelp(false);
  },
  onTime: (h) => sky.setHour(h),
  onFog: (v) => sky.setFog(v * 0.00034),
  onClouds: (v) => sky.setClouds(v),
  onQuality: (q) => applyQuality(q),
  onRegen: () => startWorld((Math.random() * 1e9) | 0),
});

// ------------------------------------------------------------ world build

function startWorld(seed) {
  if (worker) worker.terminate();
  ui.setProgress(0.01, 'Starting terrain thread…');
  worker = new Worker(new URL('./terrain/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const d = e.data;
    if (d.type === 'progress') {
      ui.setProgress(d.value, d.label);
    } else if (d.type === 'done') {
      applyWorld(d);
    } else if (d.type === 'error') {
      ui.showError(d.message);
      console.error('Terrain worker error:', d.message);
    }
  };
  worker.onerror = (e) => {
    ui.showError((e && e.message) || 'Worker failed to start');
  };
  worker.postMessage({ type: 'generate', seed });
}

function applyWorld(d) {
  if (terrain) {
    scene.remove(terrain.group);
    terrain.dispose();
  }

  field = new HeightField({
    heights: d.heights,
    riverMask: d.riverMask,
    grid: d.grid,
    size: d.size,
  });

  terrain = new Terrain(scene, field, material);
  rivers = rivers || new Rivers(scene, null, textures);
  rivers.setData({
    positions: d.riverPositions,
    uvs: d.riverUvs,
    indices: d.riverIndices,
  });
  rivers.attach(scene);

  ui.setMinimap(d.minimap, d.minimapSize, d.size);
  ui.setSeed(d.seed);
  ui.setPeak('peak ' + Math.round(d.maxH) + ' m');

  landmarks = findLandmarks(field);
  landmarkIndex = 0;

  if (!controls) {
    controls = new Controls(camera, canvas, terrain, {
      joystick: document.getElementById('joystick'),
    });
    controls.setMode('fly');
    controls.yaw = Math.PI;
    controls.pitch = -0.14;
  } else {
    controls.terrain = terrain;
    controls.buildTour();
  }

  // spawn above the northern plain, looking into the range
  const sx = 0;
  const sz = -2400;
  camera.position.set(sx, field.sample(sx, sz) + 700, sz);
  controls.vel.set(0, 0, 0);
  controls.vy = 0;

  if (!composer) setupComposer();

  terrain.update(camera, 120);
  ui.setProgress(1, 'Ready');
  ui.hideLoading();
  loading = false;
  window.__terranReady = true;
}

function findLandmarks(f) {
  const n = f.n;
  const h = f.h;
  let hi = -Infinity;
  let hiIdx = 0;
  let lo = Infinity;
  let loIdx = 0;
  for (let i = 0; i < h.length; i++) {
    if (h[i] > hi) {
      hi = h[i];
      hiIdx = i;
    }
    if (h[i] < lo) {
      lo = h[i];
      loIdx = i;
    }
  }
  const toWorld = (idx) => ({
    x: ((idx % n) + 0.5) * f.cell - f.half,
    z: (((idx / n) | 0) + 0.5) * f.cell - f.half,
  });
  const peak = toWorld(hiIdx);
  const basin = toWorld(loIdx);

  // a river mid-channel point
  let river = { x: 0, z: 0 };
  const rm = f.river;
  for (let k = 0; k < 400000; k++) {
    const idx = (k * 7919) % rm.length;
    if (rm[idx] > 0) {
      river = toWorld(idx);
      break;
    }
  }

  return [
    { name: 'Summit', ...peak, h: 420 },
    { name: 'River', ...river, h: 90 },
    { name: 'Basin', ...basin, h: 260 },
    { name: 'Plateau', x: -4200, z: -3600, h: 420 },
    { name: 'Centre', x: 0, z: 0, h: 900 },
  ];
}

// ------------------------------------------------------------------ loop

let last = performance.now();
let fpsAcc = 0;
let fpsFrames = 0;
let fps = 60;
let hudTimer = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;

  if (controls) controls.update(dt);
  sky.update(dt, camera);
  if (terrain) terrain.update(camera, loading ? 60 : 8);
  if (rivers) rivers.update(dt, sky);

  if (composer) composer.render();
  else renderer.render(scene, camera);

  fpsAcc += dt;
  fpsFrames++;
  if (fpsAcc > 0.5) {
    fps = Math.round(fpsFrames / fpsAcc);
    fpsAcc = 0;
    fpsFrames = 0;
  }

  hudTimer += dt;
  if (hudTimer > 0.12 && controls) {
    hudTimer = 0;
    ui.update({
      x: camera.position.x,
      z: camera.position.z,
      alt: camera.position.y,
      speed: controls.vel.length(),
      fps,
      chunks: terrain ? terrain.stats.visible : 0,
      yaw: controls.mode === 'orbit' || controls.mode === 'tour' ? 0 : controls.yaw,
    });
  }
}

// --------------------------------------------------------------- controls

window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  switch (e.code) {
    case 'Digit1':
      if (controls) {
        controls.setMode('walk');
        ui.setMode('walk');
      }
      break;
    case 'Digit2':
      if (controls) {
        controls.setMode('fly');
        ui.setMode('fly');
      }
      break;
    case 'Digit3':
      if (controls) {
        controls.setMode('orbit');
        ui.setMode('orbit');
      }
      break;
    case 'Digit4':
      if (controls) {
        controls.setMode('tour');
        ui.setMode('tour');
      }
      break;
    case 'KeyH':
      ui.toggleHelp();
      break;
    case 'KeyR':
      startWorld((Math.random() * 1e9) | 0);
      break;
    case 'KeyT':
      sky.setHour(sky.hour + 2);
      ui.setTimeSlider(sky.hour);
      break;
    case 'KeyN':
      sky.setHour(sky.hour > 12 ? 21.5 : 11);
      ui.setTimeSlider(sky.hour);
      break;
    case 'KeyF':
      wireframe = !wireframe;
      material.wireframe = wireframe;
      break;
    case 'KeyM':
      ui.toggleMinimap();
      break;
    case 'KeyG':
      if (controls && landmarks.length) {
        const lm = landmarks[landmarkIndex % landmarks.length];
        landmarkIndex++;
        controls.teleport(lm.x, lm.z, lm.h);
        controls.setMode('fly');
        ui.setMode('fly');
      }
      break;
    default:
      break;
  }
});

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  if (composer) composer.setSize(w, h);
});

if (window.matchMedia('(pointer: coarse)').matches) {
  document.body.classList.add('touch');
  const settings = document.getElementById('settings');
  if (settings) settings.style.display = 'none';
}

// kick off
startWorld(20261222);
applyQuality('medium');
requestAnimationFrame(animate);

window.__terran = {
  scene,
  sky,
  get rivers() {
    return rivers;
  },
  get camera() {
    return camera;
  },
  get terrain() {
    return terrain;
  },
  get controls() {
    return controls;
  },
  get fps() {
    return fps;
  },
  regenerate: (seed) => startWorld(seed),
};
