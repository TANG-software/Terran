/*
 * Terran — terrain chunks (LOD quadtree-ish grid with skirts)
 */
import * as THREE from 'three';
import { heightAt, normalAt, CHUNK_SIZE, WORLD_SIZE, clamp, smoothstep } from './worldgen.js';

const LOD_DIVS = [64, 32, 20, 12];
const LOD_DIST = [1500, 3200, 6500, 13000];
const VIEW_DIST = 16000;

const PAL = {
  grassLow: new THREE.Color(0x466b34),
  grassHigh: new THREE.Color(0x6a8a44),
  grassDry: new THREE.Color(0x87804a),
  rock: new THREE.Color(0x5d544a),
  rockDark: new THREE.Color(0x40382f),
  cliff: new THREE.Color(0x7a5638),
  sand: new THREE.Color(0xb7a173),
  wetSand: new THREE.Color(0x6d5c42),
  snow: new THREE.Color(0xdfe9f2),
  grassDark: new THREE.Color(0x2f5526),
  grassYellow: new THREE.Color(0x8d8f4b),
  scree: new THREE.Color(0x746a5e),
};

const _c = new THREE.Color();
const _c2 = new THREE.Color();

function hash2(x, z) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function fieldAt(field, world, x, z) {
  const N = world.cells, cell = world.cell, half = world.size / 2;
  const fx = clamp((x + half) / cell - 0.5, 0, N - 1.001);
  const fz = clamp((z + half) / cell - 0.5, 0, N - 1.001);
  const x0 = fx | 0, z0 = fz | 0;
  const tx = fx - x0, tz = fz - z0;
  const i = z0 * N + x0;
  const a = field[i], b = field[i + 1], c = field[i + N], d = field[i + N + 1];
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
}

/** Cavity/AO factor per vertex; the surface colour itself is done per pixel. */
export function cavityAt(world, x, z, h) {
  const r = 70;
  const around = (heightAt(world, x + r, z) + heightAt(world, x - r, z) +
                  heightAt(world, x, z + r) + heightAt(world, x, z - r)) * 0.25;
  return clamp(1 + (h - around) * 0.018, 0.62, 1.12);
}

function makeTerrainMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;   // cavity / ambient occlusion
      attribute float aRiver;  // river bed mask
      varying vec3 vColor;
      varying float vRiver;
      varying vec3 vNormalW;
      varying vec3 vPosW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPosW = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vColor = aColor;
        vRiver = aRiver;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform vec3 uGroundColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      uniform vec3 uCGrassLow;
      uniform vec3 uCGrassHigh;
      uniform vec3 uCGrassDry;
      uniform vec3 uCGrassDark;
      uniform vec3 uCRock;
      uniform vec3 uCRockDark;
      uniform vec3 uCCliff;
      uniform vec3 uCSnow;
      uniform vec3 uCScree;
      uniform vec3 uCSand;
      uniform vec3 uCWet;

      varying vec3 vColor;
      varying float vRiver;
      varying vec3 vNormalW;
      varying vec3 vPosW;

      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec3 n = normalize(vNormalW);
        float h = vPosW.y;
        float slope = 1.0 - clamp(n.y, 0.0, 1.0);

        // per-pixel surface colour: stays sharp at every distance / LOD
        float pat = vnoise(vPosW.xz * 0.0011) * 0.65 + vnoise(vPosW.xz * 0.0042) * 0.35;
        float grain = vnoise(vPosW.xz * 0.055);
        // near-field detail so the ground is not a flat carpet at eye level
        float near1 = vnoise(vPosW.xz * 0.42);
        float near2 = vnoise(vPosW.xz * 1.7);

        vec3 col = mix(uCGrassLow, uCGrassHigh, smoothstep(60.0, 540.0, h));
        col = mix(col, uCGrassDry, smoothstep(380.0, 760.0, h) * 0.7);
        col = mix(col, uCGrassDark, smoothstep(0.35, 0.75, pat) * 0.55);
        col *= 0.84 + 0.32 * grain;
        col *= 0.93 + 0.11 * near1 + 0.05 * near2;

        // rock on steep ground, warm cliffs, scree fans under the peaks
        vec3 rock = mix(uCRock, uCRockDark, grain * 0.7);
        col = mix(col, rock, smoothstep(0.34, 0.72, slope));
        col = mix(col, uCCliff, smoothstep(0.52, 0.88, slope) * smoothstep(120.0, 340.0, h) * 0.55);
        col = mix(col, uCScree, smoothstep(0.45, 0.80, slope) * smoothstep(620.0, 980.0, h) * 0.5);

        // snow above a noisy snow line, but not on sheer faces
        float snowLine = 1120.0 + (pat - 0.5) * 200.0;
        float snow = smoothstep(snowLine, snowLine + 120.0, h) * (1.0 - smoothstep(0.68, 0.94, slope));
        col = mix(col, uCSnow, snow);

        // beaches and river beds
        col = mix(col, uCSand, smoothstep(46.0, 14.0, h) * 0.8);
        col = mix(col, uCWet, smoothstep(0.18, 0.62, vRiver) * 0.85);

        col *= vColor; // cavity / ambient occlusion

        float ndl = max(dot(n, uSunDir), 0.0);
        float band = floor(ndl * 5.0 + 0.5) / 5.0;
        float diff = mix(ndl, band, 0.5);

        vec3 amb = mix(uGroundColor, uSkyColor, n.y * 0.5 + 0.5);
        col *= uSunColor * (0.16 + 0.95 * diff) + amb * 0.42;

        vec3 viewDir = normalize(cameraPosition - vPosW);
        float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 3.0);
        col += uSkyColor * rim * 0.07;

        float dist = length(cameraPosition - vPosW);
        float fogAmt = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        vec3 fogCol = mix(uFogColor, uSkyColor, 0.30);
        col = mix(col, fogCol, clamp(fogAmt, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

function buildChunkGeometry(world, x0, z0, size, div) {
  const step = size / div;
  const gridN = div + 1;
  const nVerts = gridN * gridN;
  const skirtDepth = 18 + step * 0.6;

  const pos = new Float32Array((nVerts + 4 * gridN) * 3);
  const nor = new Float32Array((nVerts + 4 * gridN) * 3);
  const col = new Float32Array((nVerts + 4 * gridN) * 3);
  const riv = new Float32Array(nVerts + 4 * gridN);

  // main grid
  for (let j = 0; j < gridN; j++) {
    const wz = z0 + j * step;
    for (let i = 0; i < gridN; i++) {
      const wx = x0 + i * step;
      const idx = j * gridN + i;
      const h = heightAt(world, wx, wz);
      const nrm = normalAt(world, wx, wz, step * 0.55);
      pos[idx * 3] = wx; pos[idx * 3 + 1] = h; pos[idx * 3 + 2] = wz;
      nor[idx * 3] = nrm.x; nor[idx * 3 + 1] = nrm.y; nor[idx * 3 + 2] = nrm.z;
      const cav = cavityAt(world, wx, wz, h);
      col[idx * 3] = cav; col[idx * 3 + 1] = cav; col[idx * 3 + 2] = cav;
      riv[idx] = fieldAt(world.riverMask, world, wx, wz);
    }
  }

  // skirt strips: duplicate the border vertices, pushed down, to hide LOD cracks
  const edges = [
    (k) => k,                          // j = 0
    (k) => (gridN - 1) * gridN + k,    // j = max
    (k) => k * gridN,                  // i = 0
    (k) => k * gridN + gridN - 1,      // i = max
  ];
  let base = nVerts;
  for (const edge of edges) {
    for (let k = 0; k < gridN; k++) {
      const src = edge(k);
      const dst = base + k;
      pos[dst * 3] = pos[src * 3];
      pos[dst * 3 + 1] = pos[src * 3 + 1] - skirtDepth;
      pos[dst * 3 + 2] = pos[src * 3 + 2];
      nor[dst * 3] = nor[src * 3];
      nor[dst * 3 + 1] = nor[src * 3 + 1];
      nor[dst * 3 + 2] = nor[src * 3 + 2];
      col[dst * 3] = col[src * 3];
      col[dst * 3 + 1] = col[src * 3 + 1];
      col[dst * 3 + 2] = col[src * 3 + 2];
      riv[dst] = riv[src];
    }
    base += gridN;
  }

  const triCount = div * div * 2 + 4 * (gridN - 1) * 2;
  const index = new Uint32Array(triCount * 3);
  let p = 0;
  for (let j = 0; j < div; j++) {
    for (let i = 0; i < div; i++) {
      const a = j * gridN + i, b = a + 1, c = a + gridN, d = c + 1;
      index[p++] = a; index[p++] = c; index[p++] = b;
      index[p++] = b; index[p++] = c; index[p++] = d;
    }
  }
  base = nVerts;
  for (const edge of edges) {
    for (let k = 0; k < gridN - 1; k++) {
      const t0 = edge(k), t1 = edge(k + 1);
      const s0 = base + k, s1 = base + k + 1;
      index[p++] = t0; index[p++] = s0; index[p++] = t1;
      index[p++] = t1; index[p++] = s0; index[p++] = s1;
    }
    base += gridN;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aRiver', new THREE.BufferAttribute(riv, 1));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
}

export class Terrain {
  constructor(world, uniforms, opts = {}) {
    this.world = world;
    this.half = world.size / 2;
    this.chunkSize = CHUNK_SIZE;
    this.n = Math.round(world.size / CHUNK_SIZE);
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    this.material = makeTerrainMaterial(uniforms);
    this.mobile = !!opts.mobile;
    this.budget = this.mobile ? 3 : 6;
    this.entries = [];
    this.queue = [];
    this.ready = 0;

    for (let cz = 0; cz < this.n; cz++) {
      for (let cx = 0; cx < this.n; cx++) {
        const x0 = -this.half + cx * this.chunkSize;
        const z0 = -this.half + cz * this.chunkSize;
        this.entries.push({
          key: cz * this.n + cx,
          cx, cz, x0, z0,
          centerX: x0 + this.chunkSize / 2,
          centerZ: z0 + this.chunkSize / 2,
          mesh: null,
          lod: -1,
          dist: Infinity,
          wanted: -1,
        });
      }
    }
    this.total = this.entries.length;
  }

  update(camera, budgetOverride) {
    const cam = camera.position;
    const queue = this.queue;
    queue.length = 0;

    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      const dx = cam.x - e.centerX;
      const dz = cam.z - e.centerZ;
      const dist = Math.sqrt(dx * dx + dz * dz);
      e.dist = dist;
      if (dist > VIEW_DIST) {
        if (e.mesh) e.mesh.visible = false;
        e.wanted = -1;
        continue;
      }
      let lod = LOD_DIVS.length - 1;
      for (let k = 0; k < LOD_DIST.length; k++) {
        if (dist < LOD_DIST[k]) { lod = k; break; }
      }
      e.wanted = lod;
      if (e.lod !== lod) queue.push(e);
      else if (e.mesh) e.mesh.visible = true;
    }

    if (queue.length) {
      queue.sort((a, b) => a.dist - b.dist);
      const budget = budgetOverride ?? this.budget;
      const n = Math.min(budget, queue.length);
      for (let i = 0; i < n; i++) this.build(queue[i]);
    }
  }

  build(e) {
    const lod = e.wanted;
    if (lod < 0) return;
    const geo = buildChunkGeometry(this.world, e.x0, e.z0, this.chunkSize, LOD_DIVS[lod]);
    if (e.mesh) {
      e.mesh.geometry.dispose();
      e.mesh.geometry = geo;
    } else {
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      this.group.add(mesh);
      e.mesh = mesh;
      this.ready++;
    }
    e.mesh.visible = true;
    e.lod = lod;
  }

  /** Rebuild every chunk overlapping a world-space box (used by the brush). */
  invalidate(x0, x1, z0, z1) {
    const pad = 60;
    for (const e of this.entries) {
      const ex1 = e.x0 + this.chunkSize, ez1 = e.z0 + this.chunkSize;
      if (x1 + pad < e.x0 || x0 - pad > ex1 || z1 + pad < e.z0 || z0 - pad > ez1) continue;
      if (e.mesh) {
        e.mesh.geometry.dispose();
        this.group.remove(e.mesh);
        e.mesh = null;
        this.ready--;
      }
      e.lod = -1;
    }
  }

  /** Number of chunks that still need building within `radius` of a point. */
  pendingNear(x, z, radius) {
    let n = 0;
    for (const e of this.entries) {
      const d = Math.hypot(e.centerX - x, e.centerZ - z);
      if (d <= radius && e.mesh === null) n++;
    }
    return n;
  }
}

export { LOD_DIVS, VIEW_DIST };
