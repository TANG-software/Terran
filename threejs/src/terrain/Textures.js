// Procedurally generated surface textures - no external assets, so the built
// page stays a single self-contained file.

import * as THREE from 'three';
import { Noise, clamp } from '../core/Noise.js';

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function pixels(size, fn) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      const rgb = fn(x, y);
      d[o] = clamp(rgb[0], 0, 255);
      d[o + 1] = clamp(rgb[1], 0, 255);
      d[o + 2] = clamp(rgb[2], 0, 255);
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function tex(cv, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Heightmap -> tangent space normal map. */
function normalFromHeight(size, heightFn, strength = 2.0) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = heightFn(x, y);
  return tex(
    pixels(size, (x, y) => {
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const d = h[((y - 1 + size) % size) * size + x];
      const u = h[((y + 1) % size) * size + x];
      const nx = (l - r) * strength;
      const ny = (d - u) * strength;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      return [(nx / len * 0.5 + 0.5) * 255, (ny / len * 0.5 + 0.5) * 255, (nz / len * 0.5 + 0.5) * 255];
    }),
    true,
    false
  );
}

export function buildTerrainTextures(anisotropy = 8) {
  const S = 512;
  const n = new Noise(9182);
  const m = new Noise(4471);

  // --- grass / meadow
  const grass = tex(
    pixels(S, (x, y) => {
      const a = n.fbm(x / 26, y / 26, 4);
      const b = n.fbm(x / 7, y / 7, 3);
      const c = m.fbm(x / 90, y / 90, 2);
      const v = 0.5 + a * 0.5;
      const dry = Math.max(0, c) * 0.55;
      const r = 74 + v * 52 + b * 16 + c * 26;
      const g = 104 + v * 66 + b * 14 + c * 12;
      const bl = 50 + v * 34 + b * 10 - dry * 8;
      return [r, g, bl];
    })
  );

  // --- rock with strata
  const rock = tex(
    pixels(S, (x, y) => {
      const strata = Math.sin((y / S) * Math.PI * 12 + n.fbm(x / 40, y / 40, 3) * 5) * 0.5 + 0.5;
      const f = n.fbm(x / 14, y / 14, 4);
      const g2 = m.fbm(x / 60, y / 60, 3);
      const v = 0.42 + f * 0.36 + g2 * 0.16 + strata * 0.12;
      return [v * 232, v * 221, v * 208];
    })
  );

  // --- snow
  const snow = tex(
    pixels(S, (x, y) => {
      const f = n.fbm(x / 18, y / 18, 4);
      const g2 = m.fbm(x / 80, y / 80, 3);
      const v = 0.86 + f * 0.1 + g2 * 0.06;
      return [v * 244, v * 250, 255 * (0.97 + f * 0.05)];
    })
  );

  // --- river sand / gravel
  const sand = tex(
    pixels(S, (x, y) => {
      const f = n.fbm(x / 9, y / 9, 4);
      const g2 = m.fbm(x / 45, y / 45, 3);
      const v = 0.5 + f * 0.35 + g2 * 0.2;
      return [v * 205, v * 188, v * 148];
    })
  );

  // --- dirt / scrub
  const dirt = tex(
    pixels(S, (x, y) => {
      const f = n.fbm(x / 16, y / 16, 4);
      const g2 = m.fbm(x / 70, y / 70, 3);
      const v = 0.42 + f * 0.32 + g2 * 0.2;
      return [v * 168, v * 138, v * 104];
    })
  );

  // --- detail normals
  const normalA = normalFromHeight(512, (x, y) => n.fbm(x / 22, y / 22, 4) * 1.0, 3.2);
  const normalB = normalFromHeight(512, (x, y) => m.fbm(x / 6, y / 6, 3) * 1.0, 2.0);

  // --- grey fbm used for large scale colour variation / masks
  const noiseTex = tex(
    pixels(256, (x, y) => {
      const v = 0.5 + n.fbm(x / 22, y / 22, 5) * 0.5;
      return [v * 255, v * 255, v * 255];
    }),
    true,
    false
  );

  for (const t of [grass, rock, snow, sand, dirt, normalA, normalB, noiseTex]) t.anisotropy = anisotropy;

  return { grass, rock, snow, sand, dirt, normalA, normalB, noiseTex };
}
