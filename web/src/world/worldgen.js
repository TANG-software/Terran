/*
 * Terran — procedural world generator
 * ---------------------------------------------------------------
 * Produces a deterministic 16 km x 16 km heightfield containing
 * mountain ranges, stepped plateaus, plains and a dendritic river
 * network (priority-flood hydrology + flow accumulation + carving).
 *
 * Everything here is pure JS with no dependencies so the same code
 * runs in the browser, in a worker and in Node (for tests).
 */

export const WORLD_SIZE = 16000; // metres, square: 16 km x 16 km
export const WORLD_CELLS = 1024; // heightfield resolution
export const CHUNK_SIZE = 1000;  // metres per terrain chunk (16 x 16 = 256)
export const SEED = 20261222;

/* ---------------------------------------------------------------- rng */

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/* -------------------------------------------------------------- noise */

export class Noise {
  constructor(seed) {
    const rnd = mulberry32(seed);
    const perm = new Uint8Array(256);
    for (let i = 0; i < 256; i++) perm[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = (rnd() * (i + 1)) | 0;
      const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
    }
    this.p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.p[i] = perm[i & 255];
    this.gx = new Float32Array(8);
    this.gy = new Float32Array(8);
    const g = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let i = 0; i < 8; i++) { this.gx[i] = g[i][0]; this.gy[i] = g[i][1]; }
  }

  // Perlin-style gradient noise, roughly -1..1
  n2(x, y) {
    const p = this.p, gx = this.gx, gy = this.gy;
    const fx = Math.floor(x), fy = Math.floor(y);
    const X = fx & 255, Y = fy & 255;
    const xf = x - fx, yf = y - fy;
    const u = fade(xf), v = fade(yf);
    const aa = p[p[X] + Y] & 7, ba = p[p[X + 1] + Y] & 7;
    const ab = p[p[X] + Y + 1] & 7, bb = p[p[X + 1] + Y + 1] & 7;
    const d1 = gx[aa] * xf + gy[aa] * yf;
    const d2 = gx[ba] * (xf - 1) + gy[ba] * yf;
    const d3 = gx[ab] * xf + gy[ab] * (yf - 1);
    const d4 = gx[bb] * (xf - 1) + gy[bb] * (yf - 1);
    return lerp(lerp(d1, d2, u), lerp(d3, d4, u), v) * 1.4;
  }

  fbm(x, y, oct = 4, lac = 2.0, gain = 0.5) {
    let a = 1, f = 1, s = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      s += a * this.n2(x * f, y * f);
      norm += a; a *= gain; f *= lac;
    }
    return s / norm;
  }

  ridged(x, y, oct = 5) {
    let a = 1, f = 1, s = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      let v = 1 - Math.abs(this.n2(x * f, y * f));
      v *= v;
      s += a * v; norm += a; a *= 0.5; f *= 2.07;
    }
    return s / norm;
  }
}

/* --------------------------------------------------- terrain elevation */

// Terrace a 0..1 value into flat shelves with soft risers.
function terrace(v, step) {
  const t = v / step;
  const f = t - Math.floor(t);
  return (Math.floor(t) + smoothstep(0.42, 0.72, f)) * step;
}

export function makeElevation(seed = SEED) {
  const nA = new Noise(seed);
  const nB = new Noise(seed * 3 + 17);
  const nC = new Noise(seed * 7 + 91);

  // The main range runs east-west along this spine, so the map always reads
  // as highland in the middle, with plains to the north and stepped plateaus
  // to the south.
  const spineZ = (x) => -1200 + 2300 * Math.sin(x * 0.00019) + 700 * Math.sin(x * 0.00062 + 1.7);

  // x, z in metres, origin at world centre.
  return function elevation(x, z) {
    const sz = spineZ(x);
    const d = z - sz;                 // > 0 south side, < 0 north side
    const ad = Math.abs(d);
    const W = 1750 + 550 * Math.sin(x * 0.00042 + 2.3);
    const t = ad / W;                 // 0 on the range axis

    // the range itself
    const inRange = 1 - smoothstep(0.6, 1.6, t);
    const ridge = nC.ridged(x * 0.00029, z * 0.00029, 6);
    const crags = nB.ridged(x * 0.0011, z * 0.0011, 4);
    const spurs = nA.ridged(x * 0.0028, z * 0.0028, 3);
    const jag = nB.fbm(x * 0.00045, z * 0.00045, 3) * 0.5 + 0.5;
    const mountains = inRange * (Math.pow(ridge, 1.35) * (860 + 560 * jag) +
      Math.pow(crags, 1.4) * 240 + spurs * 70);

    // foothill ring just outside the range
    const foot = smoothstep(0.55, 1.05, t) * (1 - smoothstep(1.05, 2.3, t));
    const foothills = foot * (0.35 + 0.65 * (nA.fbm(x * 0.0006, z * 0.0006, 4) * 0.5 + 0.5)) * 240;

    // stepped plateaus south of the range
    const south = smoothstep(-500, 500, d);
    const plateauZone = smoothstep(1.5, 2.6, t) * south;
    const shelfRaw = nB.fbm(x * 0.00035 + 7.7, z * 0.00035 - 9.3, 3) * 0.5 + 0.5;
    // partly terraced shelves: flat benches without endless dead-flat tops
    const shelf = terrace(shelfRaw, 0.07) * 0.55 + shelfRaw * 0.45;
    const benchRelief = nB.fbm(x * 0.0055, z * 0.0055, 3) * 6;
    const plateaus = plateauZone * (100 + shelf * 300 + benchRelief);

    // flat, gently rolling plains north of the range
    const base = 16 + (nC.fbm(x * 0.00022, z * 0.00022, 4) * 0.5 + 0.5) * 46
      + nC.fbm(x * 0.0009, z * 0.0009, 3) * 9;

    const detailAmp = 7 * (1 - plateauZone * 0.5) * (1 - inRange * 0.4);
    const detail = nB.fbm(x * 0.0031, z * 0.0031, 3) * detailAmp
      + nB.fbm(x * 0.0016, z * 0.0016, 2) * 5
      + nA.fbm(x * 0.0045, z * 0.0045, 3) * 9 * (1 - plateauZone * 0.6)
      + nA.fbm(x * 0.018, z * 0.018, 2) * 2.2;

    // regional tilt (south high, north low) so water always has somewhere to go
    const tilt = clamp(d, -9000, 9000) * 0.0018;

    // gentle rim so the world reads as a bowl
    const r = Math.sqrt(x * x + z * z) / 8000;
    const rim = smoothstep(0.82, 1.42, r) * 70;

    let h = base + mountains + foothills + plateaus + detail + tilt + rim;

    // the last 600 m of the map slides down into the haze so the 16 km plate
    // does not end in a cliff
    const edge = smoothstep(7400, 8000, Math.max(Math.abs(x), Math.abs(z)));
    return h * (1 - edge) - 45 * edge;
  };
}

/* ---------------------------------------------------------- min heap */

class MinHeap {
  constructor(capacity) {
    this.k = new Float64Array(capacity);
    this.v = new Int32Array(capacity);
    this.n = 0;
    this.lastKey = 0;
  }
  push(key, val) {
    let i = this.n++;
    const k = this.k, v = this.v;
    k[i] = key; v[i] = val;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      const tk = k[p], tv = v[p];
      k[p] = k[i]; v[p] = v[i]; k[i] = tk; v[i] = tv;
      i = p;
    }
  }
  pop() {
    const k = this.k, v = this.v;
    const out = v[0];
    this.lastKey = k[0];
    const n = --this.n;
    if (n > 0) {
      k[0] = k[n]; v[0] = v[n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < n && k[l] < k[m]) m = l;
        if (r < n && k[r] < k[m]) m = r;
        if (m === i) break;
        const tk = k[m], tv = v[m];
        k[m] = k[i]; v[m] = v[i]; k[i] = tk; v[i] = tv;
        i = m;
      }
    }
    return out;
  }
}

/* --------------------------------------------------------- hydrology */

const NEIGHBOURS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

// Priority-flood sink fill: guarantees every cell drains to the border.
export function fillSinks(h, N) {
  const filled = new Float32Array(h);
  const seen = new Uint8Array(N * N);
  const heap = new MinHeap(N * N + 8);
  const pushCell = (i) => { seen[i] = 1; heap.push(filled[i], i); };
  for (let i = 0; i < N; i++) {
    pushCell(i);
    pushCell((N - 1) * N + i);
    if (i > 0 && i < N - 1) { pushCell(i * N); pushCell(i * N + N - 1); }
  }
  const eps = 0.02;
  while (heap.n > 0) {
    const idx = heap.pop();
    const hh = heap.lastKey;
    const x = idx % N, z = (idx / N) | 0;
    for (let k = 0; k < 8; k++) {
      const nx = x + NEIGHBOURS[k][0], nz = z + NEIGHBOURS[k][1];
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const ni = nz * N + nx;
      if (seen[ni]) continue;
      seen[ni] = 1;
      if (filled[ni] < hh + eps) filled[ni] = hh + eps;
      heap.push(filled[ni], ni);
    }
  }
  return filled;
}

// Steepest-descent receiver + flow accumulation (rainfall = 1 per cell).
export function flowGraph(filled, N, cell) {
  const total = N * N;
  const down = new Int32Array(total).fill(-1);
  const acc = new Float32Array(total).fill(1);
  const slope = new Float32Array(total);

  for (let z = 1; z < N - 1; z++) {
    for (let x = 1; x < N - 1; x++) {
      const i = z * N + x;
      const h = filled[i];
      let best = -1, bestSlope = 0;
      for (let k = 0; k < 8; k++) {
        const dx = NEIGHBOURS[k][0], dz = NEIGHBOURS[k][1];
        const ni = (z + dz) * N + (x + dx);
        const dist = (dx && dz) ? cell * 1.4142 : cell;
        const s = (h - filled[ni]) / dist;
        if (s > bestSlope) { bestSlope = s; best = ni; }
      }
      down[i] = best;
      slope[i] = bestSlope;
    }
  }

  // counting sort, highest first, then push water downhill
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < total; i++) { const v = filled[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const BINS = 8192;
  const counts = new Uint32Array(BINS + 1);
  const span = Math.max(hi - lo, 1e-6);
  for (let i = 0; i < total; i++) counts[((filled[i] - lo) / span * (BINS - 1)) | 0]++;
  let sum = 0;
  for (let b = 0; b < BINS; b++) { const c = counts[b]; counts[b] = sum; sum += c; }
  const order = new Uint32Array(total);
  for (let i = 0; i < total; i++) order[counts[((filled[i] - lo) / span * (BINS - 1)) | 0]++] = i;

  for (let o = total - 1; o >= 0; o--) {
    const i = order[o];
    const d = down[i];
    if (d >= 0) acc[d] += acc[i];
  }
  return { down, acc, slope, order };
}

/* ---------------------------------------------------------- worldgen */

/**
 * Build the world. Returns heights (metres), a river mask and river
 * polylines ready for ribbon geometry.
 * onProgress(fraction, label) is called between phases.
 */
export function generateWorld(opts = {}) {
  const seed = opts.seed ?? SEED;
  const size = opts.size ?? WORLD_SIZE;
  const N = opts.cells ?? WORLD_CELLS;
  const cell = size / N;
  const onProgress = opts.onProgress || (() => {});

  const elevation = makeElevation(seed);
  const heights = new Float32Array(N * N);
  const half = size / 2;

  for (let z = 0; z < N; z++) {
    const wz = (z + 0.5) * cell - half;
    for (let x = 0; x < N; x++) {
      const wx = (x + 0.5) * cell - half;
      heights[z * N + x] = elevation(wx, wz);
    }
    if ((z & 127) === 0) onProgress(0.55 * (z / N), 'sculpting terrain');
  }
  onProgress(0.55, 'filling basins');

  const filled = fillSinks(heights, N);
  onProgress(0.70, 'routing rivers');

  const { down, acc, slope, order } = flowGraph(filled, N, cell);
  onProgress(0.82, 'carving rivers');

  // --- carve channels -------------------------------------------------
  const riverThr = opts.riverThr ?? 1600; // upstream cells before a channel appears
  const fillTol = opts.fillTol ?? 12;
  const carve = new Float32Array(N * N);
  const R = 5; // splat radius in cells
  const kernel = [];
  for (let dz = -R; dz <= R; dz++) {
    for (let dx = -R; dx <= R; dx++) {
      const d = Math.hypot(dx, dz);
      if (d > R) continue;
      kernel.push([dx, dz, 1 - d / (R + 0.6)]);
    }
  }

  const riverCells = [];
  for (let i = 0; i < N * N; i++) {
    const x0 = i % N, z0 = (i / N) | 0;
    const a = acc[i];
    if (a < riverThr) continue;
    // skip cells the sink-fill had to raise: carving there would cut a
    // perfectly straight trench across a flat basin
    if (filled[i] - heights[i] > fillTol) continue;
    if (x0 < 2 || z0 < 2 || x0 > N - 3 || z0 > N - 3) continue;
    // on a filled flat the descent is only the fill epsilon, and carving
    // there would cut a dead-straight trench: skip those cells
    if (slope[i] < 0.007) continue;
    const depth = clamp(1.0 + 3.0 * Math.log2(a / riverThr), 0, 12);
    riverCells.push(i);
    const x = i % N, z = (i / N) | 0;
    for (const [dx, dz, f] of kernel) {
      const nx = x + dx, nz = z + dz;
      if (nx < 1 || nz < 1 || nx >= N - 1 || nz >= N - 1) continue;
      const ni = nz * N + nx;
      const v = depth * f * f;
      if (v > carve[ni]) carve[ni] = v;
    }
  }

  // smooth the carve mask once so banks are not razor sharp
  const carveS = new Float32Array(carve);
  for (let z = 1; z < N - 1; z++) {
    for (let x = 1; x < N - 1; x++) {
      const i = z * N + x;
      if (carve[i] === 0) continue;
      let s = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) s += carve[i + dz * N + dx];
      carveS[i] = s / 9;
    }
  }

  const riverMask = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const c = carveS[i];
    if (c > 0) {
      heights[i] -= c;
      riverMask[i] = clamp(c / 8, 0, 1);
    }
  }
  onProgress(0.88, 'drawing river courses');

  // --- extract polylines ---------------------------------------------
  const isRiver = new Uint8Array(N * N);
  for (const i of riverCells) isRiver[i] = 1;

  const visited = new Uint8Array(N * N);
  const rivers = [];
  // upstream test: a cell starts a river when no neighbour flows into it
  const hasUpstream = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    if (!isRiver[i]) continue;
    const d = down[i];
    if (d >= 0 && isRiver[d]) hasUpstream[d] = 1;
  }

  for (const start of riverCells) {
    if (hasUpstream[start] || visited[start]) continue;
    const pts = [];
    let i = start;
    let guard = 0;
    while (i >= 0 && isRiver[i] && !visited[i] && guard++ < 20000) {
      visited[i] = 1;
      const x = i % N, z = (i / N) | 0;
      const wx = (x + 0.5) * cell - half;
      const wz = (z + 0.5) * cell - half;
      const depth = carveS[i];
      pts.push({
        x: wx, z: wz,
        y: heights[i] + Math.min(1.6, 0.35 + depth * 0.14),
        w: clamp(1.5 + depth * 0.95, 3, 24),
      });
      i = down[i];
    }
    if (pts.length > 3) rivers.push(pts);
  }

  // thin out the polylines: drop points that are very close together
  for (const pts of rivers) {
    let lastX = 1e9, lastZ = 1e9;
    for (let k = pts.length - 1; k >= 0; k--) {
      const d = Math.hypot(pts[k].x - lastX, pts[k].z - lastZ);
      if (d < 28 && k !== 0 && k !== pts.length - 1) { pts.splice(k, 1); }
      else { lastX = pts[k].x; lastZ = pts[k].z; }
    }
  }

  onProgress(1, 'ready');

  let minH = Infinity, maxH = -Infinity;
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] < minH) minH = heights[i];
    if (heights[i] > maxH) maxH = heights[i];
  }

  return {
    seed, size, cells: N, cell, heights, riverMask, rivers,
    minH, maxH,
    stats: { rivers: rivers.length, riverCells: riverCells.length, riverPoints: rivers.reduce((a, r) => a + r.length, 0) },
  };
}

/* -------------------------------------------------------- sampling */

export function heightAt(world, x, z) {
  const { cells: N, cell, size, heights } = world;
  const half = size / 2;
  const fx = clamp((x + half) / cell - 0.5, 0, N - 1.001);
  const fz = clamp((z + half) / cell - 0.5, 0, N - 1.001);
  const x0 = fx | 0, z0 = fz | 0;
  const tx = fx - x0, tz = fz - z0;
  const i = z0 * N + x0;
  const h00 = heights[i], h10 = heights[i + 1];
  const h01 = heights[i + N], h11 = heights[i + N + 1];
  return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
}

export function normalAt(world, x, z, eps = 8) {
  const hL = heightAt(world, x - eps, z), hR = heightAt(world, x + eps, z);
  const hD = heightAt(world, x, z - eps), hU = heightAt(world, x, z + eps);
  const nx = hL - hR, ny = 2 * eps, nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

/** Raise/lower the terrain in a disc. Used by the sculpt brush. */
export function sculpt(world, x, z, radius, strength) {
  const { cells: N, cell, size, heights } = world;
  const half = size / 2;
  const cx = (x + half) / cell - 0.5;
  const cz = (z + half) / cell - 0.5;
  const r = radius / cell;
  const x0 = Math.max(1, Math.floor(cx - r)), x1 = Math.min(N - 2, Math.ceil(cx + r));
  const z0 = Math.max(1, Math.floor(cz - r)), z1 = Math.min(N - 2, Math.ceil(cz + r));
  for (let zi = z0; zi <= z1; zi++) {
    for (let xi = x0; xi <= x1; xi++) {
      const d = Math.hypot(xi - cx, zi - cz) / r;
      if (d >= 1) continue;
      const falloff = (1 - d * d) * (1 - d * d);
      heights[zi * N + xi] += strength * falloff;
    }
  }
  return { x0, x1, z0, z1 };
}
