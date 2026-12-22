// Procedural, seamless detail textures (no image files needed).

import * as THREE from 'three';
import { makeLattice, tileableFbm, clamp } from '../noise.js';

function dataTexture(size, fill, { srgb = true } = {}) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const c = fill(x / size, y / size);
      data[i] = clamp(c[0], 0, 255);
      data[i + 1] = clamp(c[1], 0, 255);
      data[i + 2] = clamp(c[2], 0, 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function buildTextures() {
  const S = 256;
  const lA = makeLattice(11, 256);
  const lB = makeLattice(29, 256);
  const lC = makeLattice(47, 256);

  const grass = dataTexture(S, (u, v) => {
    const n = tileableFbm(lA, u, v, 4, 5);
    const n2 = tileableFbm(lB, u, v, 16, 3);
    const blade = tileableFbm(lC, u * 3, v * 9, 32, 2);
    const t = n * 0.7 + n2 * 0.2 + blade * 0.1;
    const dry = clamp((n2 - 0.55) * 3, 0, 1);
    return [
      62 + 70 * t + 34 * dry,
      84 + 74 * t - 10 * dry,
      38 + 46 * t - 8 * dry,
    ];
  });

  const rock = dataTexture(S, (u, v) => {
    const n = tileableFbm(lB, u, v, 5, 6);
    const cracks = 1 - Math.abs(tileableFbm(lC, u, v, 8, 4) * 2 - 1);
    const grain = tileableFbm(lA, u * 2, v * 2, 32, 2);
    const t = n * 0.6 + Math.pow(cracks, 6) * 0.25 + grain * 0.15;
    return [
      92 + 96 * t,
      88 + 92 * t,
      82 + 88 * t,
    ];
  });

  const snow = dataTexture(S, (u, v) => {
    const n = tileableFbm(lA, u, v, 6, 4);
    const sparkle = tileableFbm(lC, u, v, 64, 2);
    const t = n * 0.75 + sparkle * 0.25;
    return [206 + 46 * t, 214 + 40 * t, 228 + 26 * t];
  });

  const dirt = dataTexture(S, (u, v) => {
    const n = tileableFbm(lB, u, v, 5, 5);
    const pebble = tileableFbm(lC, u, v, 24, 2);
    const t = n * 0.7 + pebble * 0.3;
    return [104 + 66 * t, 88 + 54 * t, 62 + 40 * t];
  });

  const macro = dataTexture(128, (u, v) => {
    const n = tileableFbm(lC, u, v, 3, 4);
    const m = tileableFbm(lA, u, v, 7, 3);
    return [140 + 110 * n, 140 + 110 * m, 140 + 110 * (n * 0.5 + m * 0.5)];
  }, { srgb: false });

  // normal map for water ripples
  const waterNormal = dataTexture(256, (u, v) => {
    const e = 1 / 256;
    const height = (a, b) => tileableFbm(lA, a, b, 8, 4) * 0.7 + tileableFbm(lB, a, b, 20, 3) * 0.3;
    const dx = (height(u + e, v) - height(u - e, v)) * 8;
    const dy = (height(u, v + e) - height(u, v - e)) * 8;
    const nx = -dx;
    const ny = -dy;
    const nz = 1;
    const len = Math.hypot(nx, ny, nz);
    return [
      (nx / len * 0.5 + 0.5) * 255,
      (ny / len * 0.5 + 0.5) * 255,
      (nz / len * 0.5 + 0.5) * 255,
    ];
  }, { srgb: false });

  return { grass, rock, snow, dirt, macro, waterNormal };
}
