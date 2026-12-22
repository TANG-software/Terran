import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { Heightfield, WORLD_SIZE } from './terrain/Heightfield.js';
import { buildTerrainTextures } from './terrain/Textures.js';
import { createTerrainMaterial } from './terrain/TerrainMaterial.js';
import { TerrainLOD } from './terrain/TerrainLOD.js';
import { buildWaterGeometry, createWaterMaterial } from './water/Water.js';
import { SkySystem } from './sky/SkySystem.js';
import { Scatter } from './vegetation/Scatter.js';
import { CameraRig } from './controls/CameraRig.js';
import { HUD } from './ui/HUD.js';

const QUALITY = {
  low: {
    pixelRatio: 1, segments: 16, minChunk: 1024, viewDistance: 9000,
    shadowMap: 1024, shadowExtent: 1200, trees: 5000, rocks: 300,
    bloom: false, samples: 0, splitFactor: 2.2,
  },
  medium: {
    pixelRatio: 1.4, segments: 24, minChunk: 512, viewDistance: 15000,
    shadowMap: 2048, shadowExtent: 1700, trees: 12000, rocks: 550,
    bloom: true, samples: 2, splitFactor: 2.4,
  },
  high: {
    pixelRatio: 1.8, segments: 32, minChunk: 256, viewDistance: 23000,
    shadowMap: 2048, shadowExtent: 2300, trees: 19000, rocks: 900,
    bloom: true, samples: 4, splitFactor: 2.6,
  },
  ultra: {
    pixelRatio: 2, segments: 48, minChunk: 256, viewDistance: 30000,
    shadowMap: 4096, shadowExtent: 3000, trees: 32000, rocks: 1500,
    bloom: true, samples: 4, splitFactor: 3.0,
  },
};

class TerranApp {
  constructor() {
    this.canvas = document.getElementById('scene');
    this.quality = 'high';
    this.stats = { fps: 0, frames: 0, t0: 0 };
    this.bakeTimer = null;
    this.time = 0;
  }

  async boot() {
    const hud = new HUD({
      onMode: (m) => this.setMode(m),
      onQuality: (q) => this.setQuality(q),
      onSun: (elev, az) => this.setSun(elev, az),
      onTeleport: (key) => this.teleport(key),
      onToggle: (key, value) => this.toggle(key, value),
      onView: (preset) => this.viewPreset(preset),
    });
    this.hud = hud;
    hud.setProgress(0.02, 'Starting renderer');

    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      logarithmicDepthBuffer: false,
    });
    const q = QUALITY[this.quality];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.info.autoReset = false;
    this.renderer = renderer;

    const scene = new THREE.Scene();
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 1.0, 120000);
    camera.position.set(0, 2200, 4200);
    this.camera = camera;

    this.sky = new SkySystem(renderer, scene);
    this.sky.setShadowQuality(q.shadowMap);
    this.sky.setShadowExtent(q.shadowExtent);

    await hud.nextFrame();
    hud.setProgress(0.06, 'Generating surface textures');
    const textures = buildTerrainTextures();
    await hud.nextFrame();

    hud.setProgress(0.1, 'Sculpting 16 km of terrain');
    const hf = new Heightfield(20251222);
    await hf.generate((p) => hud.setProgress(0.1 + p * 0.72, this.phaseLabel(p)));
    this.hf = hf;

    hud.setProgress(0.84, 'Packing light and water data');
    const bakeTex = new THREE.DataTexture(hf.bake.data, hf.bake.size, hf.bake.size, THREE.RGBAFormat);
    bakeTex.minFilter = THREE.LinearFilter;
    bakeTex.magFilter = THREE.LinearFilter;
    bakeTex.wrapS = bakeTex.wrapT = THREE.ClampToEdgeWrapping;
    bakeTex.needsUpdate = true;
    this.bakeTex = bakeTex;

    const material = createTerrainMaterial(textures, bakeTex, {
      snowLine: Math.max(900, hf.maxH * 0.70),
      aoStrength: 1.0,
      sunMaskStrength: 0.62,
      treeLine: 1180,
      worldSize: WORLD_SIZE,
      minH: hf.minH,
      maxH: hf.maxH,
    });
    this.terrainMaterial = material;

    const terrain = new TerrainLOD(hf, material, {
      segments: q.segments,
      minChunk: q.minChunk,
      viewDistance: q.viewDistance,
      splitFactor: q.splitFactor,
    });
    scene.add(terrain.group);
    this.terrain = terrain;

    hud.setProgress(0.88, 'Filling rivers and lakes');
    const waterGeo = buildWaterGeometry(hf);
    const waterMat = createWaterMaterial({ fogDensity: 0.00003 });
    this.waterMat = waterMat;
    if (waterGeo) {
      this.water = new THREE.Mesh(waterGeo, waterMat);
      this.water.frustumCulled = false;
      this.water.renderOrder = 2;
      scene.add(this.water);
    }

    // ocean beyond the map edge, so the world reads as a coastline not a slab
    const oceanGeo = new THREE.PlaneGeometry(90000, 90000, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);
    oceanGeo.setAttribute('aFlow', new THREE.Float32BufferAttribute(new Float32Array([0, 1, 0, 1, 0, 1, 0, 1]), 2));
    const oceanMat = waterMat.clone();
    oceanMat.uniforms.uFresnelMax.value = 0.55;
    oceanMat.uniforms.uDeepColor.value = new THREE.Color(0.012, 0.05, 0.075);
    oceanMat.uniforms.uShallowColor.value = new THREE.Color(0.03, 0.13, 0.16);
    this.oceanMat = oceanMat;
    this.ocean = new THREE.Mesh(oceanGeo, oceanMat);
    this.ocean.position.y = -46;
    this.ocean.frustumCulled = false;
    this.ocean.renderOrder = 1;
    scene.add(this.ocean);
    await hud.nextFrame();

    hud.setProgress(0.92, 'Planting forests');
    const scatter = new Scatter(hf, scene);
    scatter.build({ treeCount: q.trees, rockCount: q.rocks, shadows: this.quality !== 'low' });
    this.scatter = scatter;

    hud.setProgress(0.96, 'Baking sky lighting');
    this.sky.updateEnvironment();
    await hud.nextFrame();

    // ---- post processing
    const rt = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
      type: THREE.HalfFloatType,
      samples: q.samples,
    });
    const composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.18, 0.6, 1.35);
    bloom.enabled = q.bloom;
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.bloom = bloom;

    this.rig = new CameraRig(camera, this.canvas, hf);
    const peak = hf.landmarks.peak || { x: 0, z: 0, y: 800 };
    this.rig.orbitTarget.set(peak.x * 0.35, peak.y * 0.42, peak.z * 0.35);
    this.rig.orbitDistance = 8200;
    this.rig.orbitPitch = 0.26;
    this.rig.orbitYaw = 2.35;
    this.rig.yaw = -2.35;
    this.rig.pitch = -0.26;

    hud.setMinimap(hf.minimapImage(320));
    hud.bindLandmarks(hf.landmarks);
    hud.setProgress(1, 'Ready');

    window.addEventListener('resize', () => this.resize());
    this.resize();

    hud.ready();
    this.last = performance.now();
    this.stats.t0 = this.last;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  phaseLabel(p) {
    if (p < 0.2) return 'Laying out continents';
    if (p < 0.45) return 'Raising mountain ranges';
    if (p < 0.6) return 'Terracing plateaus';
    if (p < 0.72) return 'Routing rivers';
    if (p < 0.9) return 'Carving valleys';
    return 'Baking ambient occlusion';
  }

  setMode(mode) {
    this.rig.setMode(mode);
    this.hud.setMode(mode);
  }

  setQuality(name) {
    const q = QUALITY[name];
    if (!q) return;
    this.quality = name;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.terrain.setQuality({
      segments: q.segments,
      minChunk: q.minChunk,
      viewDistance: q.viewDistance,
      splitFactor: q.splitFactor,
    });
    this.sky.setShadowQuality(q.shadowMap);
    this.sky.setShadowExtent(q.shadowExtent);
    this.scatter.build({ treeCount: q.trees, rockCount: q.rocks, shadows: name !== 'low' });
    this.bloom.enabled = q.bloom;
    this.composer.setPixelRatio?.(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.resize();
    this.hud.toast(`Quality: ${name}`);
  }

  setSun(elev, az) {
    this.sky.setSun(elev, az);
    clearTimeout(this.bakeTimer);
    this.bakeTimer = setTimeout(async () => {
      this.hud.setBusy(true);
      await this.hf.bakeSun(elev, az);
      this.bakeTex.needsUpdate = true;
      this.hud.setBusy(false);
    }, 320);
  }

  teleport(key) {
    const lm = this.hf.landmarks[key];
    if (!lm) return;
    this.rig.teleport(lm.x, lm.z, key === 'peak' ? 60 : 8);
    if (this.rig.mode === 'orbit') {
      this.rig.orbitTarget.set(lm.x, lm.y, lm.z);
      this.rig.orbitDistance = key === 'peak' ? 2600 : 1800;
    }
    this.hud.toast(`Jumped to ${lm.label}`);
  }

  viewPreset(preset) {
    const hf = this.hf;
    if (preset === 'aerial') {
      this.rig.setMode('orbit');
      this.hud.setMode('orbit');
      this.rig.orbitTarget.set(0, hf.heightAt(0, 0), 0);
      this.rig.orbitDistance = 12000;
      this.rig.orbitPitch = 0.55;
    } else if (preset === 'valley') {
      const l = hf.landmarks.plain;
      this.teleport('plain');
      this.rig.setMode('fly');
      this.hud.setMode('fly');
      this.rig.flySpeed = 60;
      this.rig.pitch = -0.05;
    } else if (preset === 'peak') {
      this.teleport('peak');
      this.rig.setMode('orbit');
      this.hud.setMode('orbit');
      this.rig.orbitDistance = 1400;
      this.rig.orbitPitch = 0.12;
    } else if (preset === 'walk') {
      this.teleport('plateau');
      this.rig.setMode('walk');
      this.hud.setMode('walk');
    }
  }

  toggle(key, value) {
    if (key === 'trees') this.scatter.setVisible(value);
    if (key === 'water' && this.water) { this.water.visible = value; if (this.ocean) this.ocean.visible = value; }
    if (key === 'fog') {
      this.scene.fog.density = value ? 0.00003 : 0.0000001;
      this.waterMat.uniforms.uFogDensity.value = value ? 0.00003 : 0.0000001;
    }
    if (key === 'clouds') this.sky.clouds.visible = value;
    if (key === 'wire') this.terrainMaterial.wireframe = value;
    if (key === 'shadows') {
      this.renderer.shadowMap.enabled = value;
      this.sky.sunLight.castShadow = value;
      this.scene.traverse((o) => {
        if (o.material) o.material.needsUpdate = true;
      });
    }
    if (key === 'bloom') this.bloom.enabled = value;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.setSize(w, h);
  }

  updateSunShadow() {
    const cam = this.camera.position;
    const sun = this.sky.sunDir;
    const dist = 5200;
    this.sky.sunLight.position.set(cam.x + sun.x * dist, cam.y + sun.y * dist, cam.z + sun.z * dist);
    this.sky.sunLight.target.position.set(cam.x, cam.y - 200, cam.z);
    this.sky.sunLight.target.updateMatrixWorld();
  }

  loop(now) {
    requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;

    this.rig.update(dt);
    this.terrain.update(this.camera);
    this.sky.update(dt, this.camera);
    this.updateSunShadow();

    const wu = this.waterMat.uniforms;
    wu.uTime.value = this.time;
    wu.uSunDir.value.copy(this.sky.sunDir);
    wu.uSunColor.value.copy(this.sky.sunColor);
    wu.uSkyColor.value.copy(this.sky.zenithColor);
    wu.uHorizonColor.value.copy(this.sky.horizonColor);
    wu.uFogColor.value.copy(this.sky.fogColor);
    wu.uFogDensity.value = this.scene.fog.density;
    const ou = this.oceanMat.uniforms;
    ou.uTime.value = this.time;
    ou.uSunDir.value.copy(this.sky.sunDir);
    ou.uSunColor.value.copy(this.sky.sunColor);
    ou.uSkyColor.value.copy(this.sky.zenithColor);
    ou.uHorizonColor.value.copy(this.sky.horizonColor);
    ou.uFogColor.value.copy(this.sky.fogColor);
    ou.uFogDensity.value = this.scene.fog.density;

    this.renderer.info.reset();
    this.composer.render();

    this.stats.frames++;
    if (!this.stats.t0) this.stats.t0 = now;
    const elapsed = (now - this.stats.t0) / 1000;
    if (elapsed > 0.4) {
      this.stats.fps = this.stats.frames / elapsed;
      this.stats.frames = 0;
      this.stats.t0 = now;
      this.hud.update({
        fps: this.stats.fps,
        chunks: this.terrain.stats.chunks,
        triangles: this.terrain.stats.triangles,
        calls: this.renderer.info.render.calls,
        altitude: this.camera.position.y,
        x: this.camera.position.x,
        z: this.camera.position.z,
        speed: this.rig.speedLabel,
        mode: this.rig.mode,
      });
    }
    this.hud.drawMinimap(this.camera, this.rig);
  }
}

const app = new TerranApp();
window.terran = app;
app.boot().catch((err) => {
  console.error(err);
  const el = document.getElementById('loader-label');
  if (el) el.textContent = 'Failed to start: ' + err.message;
});
