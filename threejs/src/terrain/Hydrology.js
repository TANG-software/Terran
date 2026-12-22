// Drainage network extraction.
// Priority-flood depression filling -> D8 flow accumulation -> channel carving.
// Works on a coarse DEM (default 1024^2 over the 16 km world = 16 m cells).

class MinHeap {
  constructor(capacity, keys) {
    this.keys = keys;
    this.idx = new Int32Array(capacity);
    this.n = 0;
  }

  push(v) {
    const a = this.idx;
    const k = this.keys;
    let i = this.n++;
    a[i] = v;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[a[p]] <= k[a[i]]) break;
      const t = a[p];
      a[p] = a[i];
      a[i] = t;
      i = p;
    }
  }

  pop() {
    const a = this.idx;
    const k = this.keys;
    const top = a[0];
    const last = a[--this.n];
    if (this.n > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < this.n && k[a[l]] < k[a[m]]) m = l;
        if (r < this.n && k[a[r]] < k[a[m]]) m = r;
        if (m === i) break;
        const t = a[m];
        a[m] = a[i];
        a[i] = t;
        i = m;
      }
    }
    return top;
  }
}

/**
 * @param {Float32Array} dem  coarse heights, NC*NC, row-major (z-major)
 * @param {number} NC
 * @param {number} cellSize meters per cell
 */
export function computeHydrology(dem, NC, cellSize, opts = {}) {
  const minChannelArea = opts.minChannelArea ?? 45; // cells
  const N = NC * NC;

  // ---- 1. priority flood (fill closed depressions so every cell drains) ----
  const filled = Float32Array.from(dem);
  const closed = new Uint8Array(N);
  const heap = new MinHeap(N, filled);

  for (let j = 0; j < NC; j++) {
    for (let i = 0; i < NC; i++) {
      if (i === 0 || j === 0 || i === NC - 1 || j === NC - 1) {
        const c = j * NC + i;
        closed[c] = 1;
        heap.push(c);
      }
    }
  }

  const nb = [-1, 1, -NC, NC, -NC - 1, -NC + 1, NC - 1, NC + 1];
  while (heap.n > 0) {
    const c = heap.pop();
    const ci = c % NC;
    const cj = (c - ci) / NC;
    const hc = filled[c];
    for (let d = 0; d < 8; d++) {
      const di = ci + [0, 0, -1, 1, -1, 1, -1, 1][d];
      const dj = cj + [-1, 1, 0, 0, -1, -1, 1, 1][d];
      if (di < 0 || dj < 0 || di >= NC || dj >= NC) continue;
      const n2 = dj * NC + di;
      if (closed[n2]) continue;
      closed[n2] = 1;
      if (filled[n2] < hc) filled[n2] = hc;
      heap.push(n2);
    }
  }

  // ---- 2. process cells high -> low, route water downhill ----
  let lo = Infinity;
  let hi = -Infinity;
  for (let c = 0; c < N; c++) {
    const h = filled[c];
    if (h < lo) lo = h;
    if (h > hi) hi = h;
  }
  const B = 1 << 13;
  const counts = new Int32Array(B + 1);
  const span = Math.max(1e-3, hi - lo);
  const order = new Int32Array(N);
  for (let c = 0; c < N; c++) counts[((filled[c] - lo) / span * (B - 1)) | 0]++;
  for (let b = 1; b < B; b++) counts[b] += counts[b - 1];
  for (let c = N - 1; c >= 0; c--) {
    const b = ((filled[c] - lo) / span * (B - 1)) | 0;
    order[--counts[b]] = c;
  }

  const accum = new Float32Array(N).fill(1);
  const flowX = new Float32Array(N);
  const flowZ = new Float32Array(N);
  const dist = [1, 1, 1, 1, 1.41421, 1.41421, 1.41421, 1.41421];

  for (let k = N - 1; k >= 0; k--) {
    const c = order[k];
    const ci = c % NC;
    const cj = (c - ci) / NC;
    let best = -1;
    let bestSlope = 0;
    let bestD = 0;
    for (let d = 0; d < 8; d++) {
      const di = ci + [0, 0, -1, 1, -1, 1, -1, 1][d];
      const dj = cj + [-1, 1, 0, 0, -1, -1, 1, 1][d];
      if (di < 0 || dj < 0 || di >= NC || dj >= NC) continue;
      const n2 = dj * NC + di;
      const drop = filled[c] - filled[n2];
      if (drop <= 0) continue;
      const slope = drop / dist[d];
      if (slope > bestSlope) {
        bestSlope = slope;
        best = n2;
        bestD = d;
      }
    }
    if (best >= 0) {
      accum[best] += accum[c];
      flowX[c] = [0, 0, -1, 1, -0.7071, 0.7071, -0.7071, 0.7071][bestD];
      flowZ[c] = [-1, 1, 0, 0, -0.7071, -0.7071, 0.7071, 0.7071][bestD];
    } else {
      flowX[c] = 0;
      flowZ[c] = 0;
    }
  }

  // ---- 3. carve channels ----
  const carve = new Float32Array(N);
  const water = new Float32Array(N).fill(-1e9);
  const lake = new Uint8Array(N);
  const widthM = new Float32Array(N);

  for (let k = N - 1; k >= 0; k--) {
    const c = order[k];
    const a = accum[c];
    if (a < minChannelArea) continue;
    const ci = c % NC;
    const cj = (c - ci) / NC;
    const wm = 4 + 0.9 * Math.pow(a, 0.42);
    const depth = Math.min(48, 0.8 * Math.pow(a, 0.30));
    widthM[c] = wm;
    const wc = (wm * 2.2) / cellSize;
    const r = Math.ceil(wc);
    for (let dj = -r; dj <= r; dj++) {
      const j = cj + dj;
      if (j < 0 || j >= NC) continue;
      for (let di = -r; di <= r; di++) {
        const i = ci + di;
        if (i < 0 || i >= NC) continue;
        const d = Math.sqrt(di * di + dj * dj) / wc;
        if (d >= 1) continue;
        const prof = (1 - d) * (1 - d);
        const v = depth * prof;
        const idx = j * NC + i;
        if (v > carve[idx]) carve[idx] = v;
      }
    }
  }

  // ---- 4. water surface: lakes where the flood fill raised the ground ----
  let lakeCount = 0;
  for (let c = 0; c < N; c++) {
    const fillDepth = filled[c] - dem[c];
    if (fillDepth > 6.0) {
      lake[c] = 1;
      water[c] = filled[c];
      lakeCount++;
    } else if (accum[c] >= minChannelArea) {
      const bed = dem[c] - carve[c];
      const depth = Math.max(0.8, carve[c] * 0.55);
      water[c] = Math.min(bed + depth, dem[c] - 0.7);
    }
  }

  // sentinel field so bilinear sampling never mixes "no water" into real water
  const wet = new Float32Array(N);
  for (let c = 0; c < N; c++) wet[c] = water[c] > -1e8 ? water[c] : 1e9;

  return { NC, cellSize, dem, filled, accum, carve, water, wet, lake, flowX, flowZ, widthM, lakeCount };
}
