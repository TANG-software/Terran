// 16 km x 16 km procedural terrain: mountains, terraced plateaus, plains and a
// hydrologically-carved river network with lakes.
//
// Everything is deterministic from one seed. The result is a Float32 heightfield
// (2048^2 = 8 m cells) plus coarse fields for water, drainage and baked light.

import { Noise, smoothstep, clamp } from '../core/Noise.js';
import { computeHydrology } from './Hydrology.js';

export const WORLD_SIZE = 16384; // meters
export const HF_RES = 2048;
export const HF_STEP = WORLD_SIZE / (HF_RES - 1);
export const HALF = WORLD_SIZE / 2;

const nextFrame = () =>
  new Promise((r) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => r()) : setTimeout(r, 0)));

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function terrace(h, step) {
  const f = h / step;
  const i = Math.floor(f);
  let fr = f - i;
  fr = smoothstep(0.32, 1.0, fr);
  fr = fr * fr * fr;
  return (i + fr) * step;
}

export class Heightfield {
  constructor(seed = 20251222) {
    this.seed = seed;
    this.noise = new Noise(seed);
    this.res = HF_RES;
    this.step = HF_STEP;
    this.size = WORLD_SIZE;
    this.half = HALF;
    this.data = new Float32Array(HF_RES * HF_RES);
    this.minH = 0;
    this.maxH = 1;
    this.hydro = null;
    this.bake = null;
    this.landmarks = {};
    this.sunElevation = 28;
    this.sunAzimuth = 128;
  }

  // ------------------------------------------------------------------ sampling
  heightAt(x, z) {
    const R = this.res;
    let fx = (x + this.half) / this.step;
    let fz = (z + this.half) / this.step;
    if (fx < 0) fx = 0;
    else if (fx > R - 1.001) fx = R - 1.001;
    if (fz < 0) fz = 0;
    else if (fz > R - 1.001) fz = R - 1.001;
    const i = fx | 0;
    const j = fz | 0;
    const tx = fx - i;
    const tz = fz - j;
    const d = this.data;
    const o = j * R + i;
    const h00 = d[o];
    const h10 = d[o + 1];
    const h01 = d[o + R];
    const h11 = d[o + R + 1];
    const a = h00 + (h10 - h00) * tx;
    const b = h01 + (h11 - h01) * tx;
    return a + (b - a) * tz;
  }

  /** Approximate surface normal (not normalised flag -> unit vector). */
  normalAt(x, z, e = 8) {
    const hl = this.heightAt(x - e, z);
    const hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e);
    const hu = this.heightAt(x, z + e);
    const nx = (hl - hr) / (2 * e);
    const nz = (hd - hu) / (2 * e);
    const len = Math.hypot(nx, 1, nz);
    return [nx / len, 1 / len, nz / len];
  }

  slopeAt(x, z, e = 8) {
    const n = this.normalAt(x, z, e);
    return 1 - n[1];
  }

  /** Coarse field lookup (bilinear) for hydro fields. */
  _coarse(field, x, z) {
    const h = this.hydro;
    const NC = h.NC;
    const st = h.cellSize;
    let fx = (x + this.half) / st;
    let fz = (z + this.half) / st;
    if (fx < 0) fx = 0;
    else if (fx > NC - 1.001) fx = NC - 1.001;
    if (fz < 0) fz = 0;
    else if (fz > NC - 1.001) fz = NC - 1.001;
    const i = fx | 0;
    const j = fz | 0;
    const tx = fx - i;
    const tz = fz - j;
    const o = j * NC + i;
    const a = field[o] + (field[o + 1] - field[o]) * tx;
    const b = field[o + NC] + (field[o + NC + 1] - field[o + NC]) * tx;
    return a + (b - a) * tz;
  }

  waterAt(x, z) {
    if (!this.hydro) return -1e9;
    const w = this._coarse(this.hydro.water, x, z);
    return w;
  }

  isWater(x, z, margin = 0.5) {
    const w = this.waterAt(x, z);
    return w > -1e8 && this.heightAt(x, z) < w + margin;
  }

  flowAt(x, z) {
    if (!this.hydro) return [0, 0];
    return [this._coarse(this.hydro.flowX, x, z), this._coarse(this.hydro.flowZ, x, z)];
  }

  // --------------------------------------------------------------- generation
  async generate(onProgress = () => {}) {
    await this._coarseFields((p) => onProgress(0.02 + p * 0.16));
    await this._elevation((p) => onProgress(0.18 + p * 0.42));
    await this._hydrology((p) => onProgress(0.6 + p * 0.22));
    await this._applyCarve((p) => onProgress(0.82 + p * 0.06));
    this._stats();
    await this._bakeAO((p) => onProgress(0.88 + p * 0.06));
    await this.bakeSun(this.sunElevation, this.sunAzimuth, (p) => onProgress(0.94 + p * 0.05));
    this._landmarks();
    onProgress(1);
  }

  async _coarseFields(progress) {
    const C = 256;
    const n = this.noise;
    const st = WORLD_SIZE / (C - 1);
    const base = new Float32Array(C * C);
    const mtn = new Float32Array(C * C);
    const plat = new Float32Array(C * C);
    const platB = new Float32Array(C * C);
    const basin = new Float32Array(C * C);

    for (let j = 0; j < C; j++) {
      const z = -this.half + j * st;
      for (let i = 0; i < C; i++) {
        const x = -this.half + i * st;
        const k = j * C + i;
        base[k] = n.fbm(x / 11000 + 3.1, z / 11000 - 8.4, 4);
        mtn[k] = smoothstep(-0.08, 0.30, n.fbm(x / 7200 + 13.7, z / 7200 - 4.2, 3));
        plat[k] = smoothstep(0.10, 0.46, n.fbm(x / 5400 - 91.3, z / 5400 + 37.1, 3));
        platB[k] = n.fbm(x / 4200 + 7.7, z / 4200 + 2.3, 3);
        basin[k] = smoothstep(0.28, 0.60, n.fbm(x / 8200 + 51.5, z / 8200 - 23.9, 2));
      }
      if ((j & 15) === 0) {
        progress(j / C);
        await nextFrame();
      }
    }
    // ---- flat-topped mesas: the visible "plateau" signature
    const mesa = new Float32Array(C * C);
    const rng = mulberry32(this.seed ^ 0x9e3779b9);
    const sites = [];
    for (let sIdx = 0; sIdx < 22; sIdx++) {
      const big = rng();
      sites.push({
        x: (rng() * 2 - 1) * (this.half - 1600),
        z: (rng() * 2 - 1) * (this.half - 1600),
        r: big > 0.72 ? 900 + rng() * 900 : 240 + rng() * 700,
        top: 260 + rng() * 560,
        seed: rng() * 100,
      });
    }
    for (let j = 0; j < C; j++) {
      const z = -this.half + j * st;
      for (let i = 0; i < C; i++) {
        const x = -this.half + i * st;
        let best = 0;
        for (let sIdx = 0; sIdx < sites.length; sIdx++) {
          const site = sites[sIdx];
          let d = Math.hypot(x - site.x, z - site.z);
          if (d > site.r * 1.35) continue;
          // ragged outline instead of a perfect circle
          d *= 1 + 0.26 * n.fbm((x - site.x) / 240 + site.seed, (z - site.z) / 240 - site.seed, 2);
          if (d > site.r) continue;
          // benched flanks: erosion-resistant layers
          const prof = site.top * smoothstep(site.r, site.r * 0.70, d);
          const t = prof > 40 ? terrace(prof, 52) : prof;
          if (t > best) best = t;
        }
        mesa[j * C + i] = best;
      }
    }

    this.coarse = { C, st, base, mtn, plat, platB, basin, mesa };
  }

  _coarseAt(field, x, z) {
    const { C, st } = this.coarse;
    let fx = (x + this.half) / st;
    let fz = (z + this.half) / st;
    if (fx < 0) fx = 0;
    else if (fx > C - 1.001) fx = C - 1.001;
    if (fz < 0) fz = 0;
    else if (fz > C - 1.001) fz = C - 1.001;
    const i = fx | 0;
    const j = fz | 0;
    const tx = fx - i;
    const tz = fz - j;
    const o = j * C + i;
    const a = field[o] + (field[o + 1] - field[o]) * tx;
    const b = field[o + C] + (field[o + C + 1] - field[o + C]) * tx;
    return a + (b - a) * tz;
  }

  async _elevation(progress) {
    const R = this.res;
    const n = this.noise;
    const step = this.step;
    const { base, mtn, plat, platB, basin, mesa } = this.coarse;
    const data = this.data;

    for (let j = 0; j < R; j++) {
      const z = -this.half + j * step;
      for (let i = 0; i < R; i++) {
        const x = -this.half + i * step;

        const b = this._coarseAt(base, x, z);
        const m = this._coarseAt(mtn, x, z);
        const p = this._coarseAt(plat, x, z) * (1 - 0.85 * m);
        const pb = this._coarseAt(platB, x, z);
        const bs = this._coarseAt(basin, x, z);

        // rolling plains
        let h = 72 + b * 78;
        h -= bs * bs * 190;

        // stepped plateau base
        if (p > 0.02) {
          const target = 250 + 330 * (pb * 0.5 + 0.5) + 60 * n.fbm(x / 5200 + 11, z / 5200 - 7, 2);
          const terr = terrace(target, 78);
          h = h * (1 - p) + (terr + 12 * n.fbm(x / 900, z / 900, 2)) * p;
        }

        // flat-topped mesas standing over the plateau / plains
        const mesaV = this._coarseAt(mesa, x, z);
        if (mesaV > 2) {
          const top = mesaV + 7 * n.fbm(x / 620 + 3.3, z / 620 - 8.8, 2) + 3 * n.fbm(x / 130, z / 130, 2);
          if (top > h) h = top;
        }

        // ridged mountain ranges: broad uplift + crests on top
        if (m > 0.02) {
          const r = n.ridged(x / 4600 + 5.5, z / 4600 - 3.3, 5);
          const r2 = n.ridged(x / 1500 + 1.7, z / 1500 + 9.1, 3);
          const crag = (n.ridged(x / 1150 + 8.3, z / 1150 - 6.1, 2) - 0.34) * 230;
          h += m * (860 + Math.pow(r, 1.05) * 1420 + r2 * 260 * r + crag);
        }

        // surface roughness (kept subtle on plains so they stay walkable)
        h += 9 * n.fbm(x / 210 - 4.4, z / 210 + 6.6, 3) * (0.3 + 0.7 * Math.min(1, m * 3 + p * 2));

        // sink the map edges below sea level so the world reads as a coastline
        const edge = Math.min(
          smoothstep(0, 1100, this.half - Math.abs(x)),
          smoothstep(0, 1100, this.half - Math.abs(z))
        );
        if (edge < 1) h = -70 + (h + 70) * edge;

        data[j * R + i] = h;
      }
      if ((j & 31) === 0) {
        progress(j / R);
        await nextFrame();
      }
    }
  }

  async _hydrology(progress) {
    const NC = 1024;
    const factor = (this.res - 1) / (NC - 1);
    const dem = new Float32Array(NC * NC);
    const R = this.res;
    const d = this.data;
    for (let j = 0; j < NC; j++) {
      const sj = Math.min(R - 1, Math.round(j * factor));
      for (let i = 0; i < NC; i++) {
        const si = Math.min(R - 1, Math.round(i * factor));
        dem[j * NC + i] = d[sj * R + si];
      }
      if ((j & 127) === 0) {
        progress(j / NC * 0.4);
        await nextFrame();
      }
    }
    const cellSize = WORLD_SIZE / (NC - 1);
    progress(0.45);
    await nextFrame();
    this.hydro = computeHydrology(dem, NC, cellSize, { minChannelArea: 40 });
    progress(1);
    await nextFrame();
  }

  async _applyCarve(progress) {
    const R = this.res;
    const h = this.hydro;
    const NC = h.NC;
    const st = h.cellSize;
    const carve = h.carve;
    const wet = h.wet;
    const data = this.data;

    for (let j = 0; j < R; j++) {
      const z = -this.half + j * this.step;
      let fz = (z + this.half) / st;
      if (fz < 0) fz = 0;
      else if (fz > NC - 1.001) fz = NC - 1.001;
      const j0 = fz | 0;
      const tz = fz - j0;
      for (let i = 0; i < R; i++) {
        const x = -this.half + i * this.step;
        let fx = (x + this.half) / st;
        if (fx < 0) fx = 0;
        else if (fx > NC - 1.001) fx = NC - 1.001;
        const i0 = fx | 0;
        const tx = fx - i0;
        const o = j0 * NC + i0;
        const a = carve[o] + (carve[o + 1] - carve[o]) * tx;
        const b = carve[o + NC] + (carve[o + NC + 1] - carve[o + NC]) * tx;
        const c = a + (b - a) * tz;
        const o2 = j0 * NC + i0;
        const wa = wet[o2] + (wet[o2 + 1] - wet[o2]) * tx;
        const wb = wet[o2 + NC] + (wet[o2 + NC + 1] - wet[o2 + NC]) * tx;
        const wv = wa + (wb - wa) * tz;
        const k = j * R + i;
        if (c > 0.01) data[k] -= c;
        // guarantee the water surface always sits above the ground
        if (wv < 1e8) data[k] = Math.min(data[k], wv - 0.45);
      }
      if ((j & 63) === 0) {
        progress(j / R);
        await nextFrame();
      }
    }
  }

  _stats() {
    let lo = Infinity;
    let hi = -Infinity;
    const d = this.data;
    for (let i = 0; i < d.length; i += 7) {
      if (d[i] < lo) lo = d[i];
      if (d[i] > hi) hi = d[i];
    }
    this.minH = lo;
    this.maxH = hi;
  }

  // ------------------------------------------------------------- baked light
  /** Ambient occlusion from horizon angles, 512^2. Direction independent. */
  async _bakeAO(progress) {
    const B = 512;
    const ao = new Float32Array(B * B);
    const st = WORLD_SIZE / (B - 1);
    const dirs = 8;
    const radii = [24, 70, 190, 480, 1100, 2400];
    for (let j = 0; j < B; j++) {
      const z = -this.half + j * st;
      for (let i = 0; i < B; i++) {
        const x = -this.half + i * st;
        const h0 = this.heightAt(x, z);
        let occl = 0;
        for (let d = 0; d < dirs; d++) {
          const a = (d / dirs) * Math.PI * 2;
          const dx = Math.cos(a);
          const dz = Math.sin(a);
          let horizon = 0;
          for (let r = 0; r < radii.length; r++) {
            const dist = radii[r];
            const hh = this.heightAt(x + dx * dist, z + dz * dist);
            const ang = (hh - h0) / dist;
            if (ang > horizon) horizon = ang;
          }
          occl += Math.max(0, Math.min(1.4, horizon * 1.35));
        }
        occl /= dirs;
        ao[j * B + i] = Math.max(0.18, 1 - occl);
      }
      if ((j & 31) === 0) {
        progress(j / B);
        await nextFrame();
      }
    }
    if (!this.bake) this.bake = { size: B, data: new Uint8Array(B * B * 4) };
    const data = this.bake.data;
    const span = Math.max(1, this.maxH - this.minH);
    for (let j = 0; j < B; j++) {
      const z = -this.half + j * st;
      for (let i = 0; i < B; i++) {
        const x = -this.half + i * st;
        const k = j * B + i;
        data[k * 4 + 1] = Math.round(clamp(ao[k], 0, 1) * 255);
        // alpha channel: packed water surface height (0 = dry)
        const w = this.waterAt(x, z);
        data[k * 4 + 3] = w < -1e8 ? 0 : 1 + Math.round(clamp((w - this.minH) / span, 0, 1) * 254);
      }
    }
    this.bake.size = B;
  }

  /** Sun shadow mask (soft) + AO packed in one RGBA texture. */
  async bakeSun(elevationDeg = 28, azimuthDeg = 128, onProgress = () => {}) {
    this.sunElevation = elevationDeg;
    this.sunAzimuth = azimuthDeg;
    if (!this.bake) return;
    const B = this.bake.size;
    const st = WORLD_SIZE / (B - 1);
    const elev = Math.max(3, elevationDeg) * (Math.PI / 180);
    const az = azimuthDeg * (Math.PI / 180);
    const tanE = Math.tan(elev);
    const dx = Math.cos(az);
    const dz = Math.sin(az);
    const shadow = new Float32Array(B * B);

    // march in geometrically growing steps so near shadows stay crisp
    const steps = [];
    let dist = 12;
    for (let s = 0; s < 30; s++) {
      steps.push(dist);
      dist *= 1.24;
    }

    for (let j = 0; j < B; j++) {
      const z = -this.half + j * st;
      for (let i = 0; i < B; i++) {
        const x = -this.half + i * st;
        const h0 = this.heightAt(x, z) + 2;
        let lit = 1;
        for (let s = 0; s < steps.length; s++) {
          const t = steps[s];
          const hh = this.heightAt(x + dx * t, z + dz * t);
          const ray = h0 + t * tanE;
          const pen = (hh - ray) / Math.max(6, t * 0.055);
          if (pen > 0) {
            lit = Math.min(lit, Math.max(0, 1 - pen * 0.55));
            if (lit < 0.08) {
              lit = 0.08;
              break;
            }
          }
        }
        shadow[j * B + i] = lit;
      }
      if ((j & 31) === 0) {
        onProgress(j / B);
        await nextFrame();
      }
    }

    // separable blur -> soft penumbra
    const tmp = new Float32Array(B * B);
    const blur = (src, dst, radius) => {
      for (let j = 0; j < B; j++) {
        for (let i = 0; i < B; i++) {
          let sum = 0;
          let cnt = 0;
          for (let k = -radius; k <= radius; k++) {
            const ii = i + k;
            if (ii < 0 || ii >= B) continue;
            sum += src[j * B + ii];
            cnt++;
          }
          dst[j * B + i] = sum / cnt;
        }
      }
      for (let i = 0; i < B; i++) {
        for (let j = 0; j < B; j++) {
          let sum = 0;
          let cnt = 0;
          for (let k = -radius; k <= radius; k++) {
            const jj = j + k;
            if (jj < 0 || jj >= B) continue;
            sum += dst[jj * B + i];
            cnt++;
          }
          tmp[j * B + i] = sum / cnt;
        }
      }
      for (let k = 0; k < B * B; k++) dst[k] = tmp[k];
    };
    blur(shadow, shadow, 1);

    const data = this.bake.data;
    for (let k = 0; k < B * B; k++) {
      data[k * 4] = Math.round(clamp(shadow[k], 0, 1) * 255);
    }
    this.bake.dirty = true;
    onProgress(1);
  }

  // -------------------------------------------------------------- landmarks
  _landmarks() {
    const R = this.res;
    const st = this.step;
    let peak = { h: -1e9, x: 0, z: 0 };
    let plateau = { s: 1e9, x: 0, z: 0, h: 0 };
    let plain = { s: 1e9, x: 0, z: 0, h: 0 };
    let lake = { d: -1, x: 0, z: 0, h: 0 };
    const h = this.hydro;

    for (let j = 8; j < R - 8; j += 6) {
      const z = -this.half + j * st;
      for (let i = 8; i < R - 8; i += 6) {
        const x = -this.half + i * st;
        const hh = this.data[j * R + i];
        if (hh > peak.h) peak = { h: hh, x, z };
      }
    }
    for (let j = 0; j < h.NC; j += 3) {
      const z = -this.half + j * h.cellSize;
      for (let i = 0; i < h.NC; i += 3) {
        const x = -this.half + i * h.cellSize;
        const c = j * h.NC + i;
        if (h.lake[c] && h.filled[c] - h.dem[c] > lake.d) lake = { d: h.filled[c] - h.dem[c], x, z, h: h.filled[c] };
      }
    }
    for (let j = 40; j < R - 40; j += 10) {
      const z = -this.half + j * st;
      for (let i = 40; i < R - 40; i += 10) {
        const x = -this.half + i * st;
        const hh = this.data[j * R + i];
        const s = this.slopeAt(x, z, 24);
        if (hh > 320 && hh < 720 && s < plateau.s) plateau = { s, x, z, h: hh };
        if (hh < 90 && hh > 10 && s < plain.s && !this.isWater(x, z)) plain = { s, x, z, h: hh };
      }
    }
    this.landmarks = {
      peak: { x: peak.x, z: peak.z, y: peak.h, label: 'Highest peak' },
      plateau: { x: plateau.x, z: plateau.z, y: plateau.h, label: 'Plateau' },
      plain: { x: plain.x, z: plain.z, y: plain.h, label: 'Plains' },
      lake: { x: lake.x, z: lake.z, y: lake.h, label: 'Lake' },
    };
  }

  /** Coarse downsampled image of the map for the minimap. */
  minimapImage(size = 256) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const h = this.hydro;
    const span = Math.max(1, this.maxH - this.minH);
    for (let j = 0; j < size; j++) {
      const z = -this.half + (j / (size - 1)) * WORLD_SIZE;
      for (let i = 0; i < size; i++) {
        const x = -this.half + (i / (size - 1)) * WORLD_SIZE;
        const hh = this.heightAt(x, z);
        const t = clamp((hh - this.minH) / span, 0, 1);
        const shade = 0.25 + t * 0.75;
        let r = 60 + t * 170;
        let g = 90 + t * 140;
        let b = 50 + t * 190;
        if (t < 0.18) {
          r = 45 + t * 200;
          g = 80 + t * 300;
          b = 45 + t * 100;
        }
        if (t > 0.72) {
          r = 200 + t * 55;
          g = 210 + t * 45;
          b = 225 + t * 30;
        }
        const w = this.waterAt(x, z);
        if (w > -1e8 && hh < w) {
          const depth = clamp((w - hh) / 60, 0, 1);
          r = 30 + (1 - depth) * 40;
          g = 90 + (1 - depth) * 60;
          b = 140 + (1 - depth) * 70;
        } else {
          r *= shade;
          g *= shade;
          b *= shade;
        }
        const o = (j * size + i) * 4;
        img.data[o] = clamp(r, 0, 255);
        img.data[o + 1] = clamp(g, 0, 255);
        img.data[o + 2] = clamp(b, 0, 255);
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }
}
