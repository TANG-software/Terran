// Terrain generator. Runs off the main thread: shapes landforms, simulates
// hydraulic erosion, fills basins, routes rivers and builds river geometry.
//
// World: 16384 m x 16384 m, heightfield 1024 x 1024 (16 m per cell).

import { makeSimplex, fbm, ridged, mulberry32, clamp, smoothstep } from '../noise.js';

const SIZE = 16384;
const N = 1024;
const CELL = SIZE / N;
const HALF = SIZE / 2;
const RIVER_THRESHOLD = 380; // contributing cells before a channel is drawn

self.onmessage = (e) => {
  if (e.data && e.data.type === 'generate') {
    try {
      generate(e.data.seed >>> 0);
    } catch (err) {
      self.postMessage({ type: 'error', message: String((err && err.stack) || err) });
    }
  }
};

function progress(value, label) {
  self.postMessage({ type: 'progress', value, label });
}

function generate(seed) {
  const t0 = performance.now();

  progress(0.02, 'Uplifting mountain ranges');
  let h = buildLandform(seed);

  progress(0.22, 'Carving valleys with hydraulic erosion');
  erode(h, N, seed, (p) => progress(0.22 + p * 0.30, 'Carving valleys with hydraulic erosion'));

  progress(0.53, 'Relaxing over-steep slopes');
  thermalErosion(h, N, 4, 19, 0.5);

  progress(0.58, 'Settling sediment');
  h = smoothPass(h, N, 0.3);
  h = smoothPass(h, N, 0.3);
  for (let i = 0; i < h.length; i++) if (h[i] < 1.5) h[i] = 1.5;

  progress(0.62, 'Filling basins');
  const filled = priorityFlood(h, N);

  progress(0.72, 'Routing river network');
  const { dir, acc } = flowAccumulation(filled, N);

  progress(0.82, 'Incising river channels');
  const { waterLevel, riverWidth } = carveRivers(h, acc, dir, N);

  progress(0.90, 'Building water surfaces');
  const rivers = buildRiverGeometry(waterLevel, riverWidth, dir, acc, N, CELL);

  progress(0.96, 'Rendering map');
  const minimap = buildMinimap(h, riverWidth, N, 256);

  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < h.length; i++) {
    if (h[i] < minH) minH = h[i];
    if (h[i] > maxH) maxH = h[i];
  }

  const riverMask = new Float32Array(N * N);
  for (let i = 0; i < riverMask.length; i++) riverMask[i] = riverWidth[i] > 0 ? 1 : 0;

  progress(1, 'Ready');

  const payload = {
    type: 'done',
    seed,
    size: SIZE,
    grid: N,
    minH,
    maxH,
    ms: Math.round(performance.now() - t0),
    chains: rivers.chains,
    heights: h,
    riverWidth,
    riverMask,
    waterLevel,
    riverPositions: rivers.positions,
    riverUvs: rivers.uvs,
    riverWidths: rivers.widths,
    riverIndices: rivers.indices,
    minimap,
    minimapSize: 256,
  };

  self.postMessage(payload, [
    h.buffer,
    riverWidth.buffer,
    riverMask.buffer,
    waterLevel.buffer,
    rivers.positions.buffer,
    rivers.uvs.buffer,
    rivers.widths.buffer,
    rivers.indices.buffer,
    minimap.buffer,
  ]);
}

// ---------------------------------------------------------------- landforms

function buildLandform(seed) {
  const nA = makeSimplex(seed ^ 0x1a2b3c);
  const nB = makeSimplex(seed ^ 0x77e1f3);
  const nC = makeSimplex(seed ^ 0x5b9d21);
  const h = new Float32Array(N * N);

  for (let j = 0; j < N; j++) {
    const z = -HALF + (j + 0.5) * CELL;
    const v = (j + 0.5) / N;
    for (let i = 0; i < N; i++) {
      const x = -HALF + (i + 0.5) * CELL;
      const u = (i + 0.5) / N;

      // --- mountain belt: a broad curved range crossing the map ---
      const beltCenter = 0.66 - 0.30 * Math.sin(u * 3.1 + 0.6) - 0.09 * Math.sin(u * 7.7 + 1.3);
      const d = v - beltCenter;
      let belt = Math.exp(-(d * d) / (2 * 0.032 * 0.032));
      const beltNoise = 0.5 + 0.5 * fbm(nB, x / 5200, z / 5200, 3);
      belt = Math.min(1, belt * (0.55 + 0.95 * beltNoise));
      const rg = ridged(nA, x / 4600, z / 4600, 5, 2.15, 0.55);
      const rg2 = ridged(nB, x / 1750, z / 1750, 4, 2.1, 0.5);
      const mountains = (470 + 1420 * Math.pow(rg, 1.4) + 430 * Math.pow(rg2, 1.2)) * Math.pow(belt, 1.1);

      // --- plateau: high, flat-topped tableland with terraced edges ---
      const pu = u + 0.055 * fbm(nC, x / 7000, z / 7000, 3);
      const pv = v + 0.055 * fbm(nC, x / 7000 + 11.3, z / 7000 + 7.7, 3);
      let plateauMask = 1 - smoothstep(0.15, 0.30, Math.hypot((pu - 0.25) * 1.0, (pv - 0.29) * 1.12));
      plateauMask *= 1 - Math.min(1, belt * 1.7);
      const s = 0.5 + 0.5 * fbm(nA, x / 4200 + 31, z / 4200 + 17, 4);
      const steps = 4;
      const sf = s * steps;
      const frac = sf - Math.floor(sf);
      const terrace = (Math.floor(sf) + smoothstep(0.55, 0.95, frac)) / steps;
      const plateau = plateauMask * (480 + 880 * terrace);

      // --- plains: low, gently rolling, where rivers meander ---
      const openness = Math.max(0, 1 - belt * 1.5) * (1 - plateauMask * 0.85);
      const plainBase = 42 + 26 * fbm(nB, x / 2600, z / 2600, 4)
        + 62 * fbm(nC, x / 4200, z / 4200, 3) * openness
        + 30 * fbm(nB, x / 900 + 21, z / 900 + 13, 3) * openness;

      // mid scale relief, stronger inside the range
      const mid = 118 * fbm(nA, x / 1100 + 5, z / 1100 + 9, 5) * (0.28 + 0.72 * belt)
        + 62 * fbm(nC, x / 430 + 3, z / 430 + 7, 4) * (0.22 + 0.78 * belt)
        + 22 * fbm(nB, x / 165 + 11, z / 165 + 5, 3) * (0.3 + 0.7 * belt);

      // gentle regional tilt so drainage exits towards the south-east
      const tilt = 42 * (1 - (u * 0.6 + v * 0.4));

      const y = plainBase + plateau + mountains + mid + tilt;
      h[j * N + i] = Math.max(2, y);
    }
  }
  return h;
}

// ------------------------------------------------------------ erosion (CPU)

const BRUSH_R = 2;
const brush = (() => {
  const list = [];
  let sum = 0;
  for (let dy = -BRUSH_R; dy <= BRUSH_R; dy++) {
    for (let dx = -BRUSH_R; dx <= BRUSH_R; dx++) {
      const dist = Math.hypot(dx, dy);
      if (dist > BRUSH_R) continue;
      const w = 1 - dist / (BRUSH_R + 0.5);
      list.push([dx, dy, w]);
      sum += w;
    }
  }
  for (const b of list) b[2] /= sum;
  return list;
})();

function erode(h, n, seed, onProgress) {
  const rand = mulberry32((seed ^ 0x51ed) >>> 0);
  const droplets = 100000;
  const MAX_LIFE = 30;
  const INERTIA = 0.05;
  const CAPACITY = 4.0;
  const MIN_CAPACITY = 0.01;
  const ERODE = 0.32;
  const DEPOSIT = 0.3;
  const EVAPORATE = 0.02;

  for (let d = 0; d < droplets; d++) {
    if ((d & 4095) === 0) onProgress(d / droplets);

    let px = 1 + rand() * (n - 3);
    let py = 1 + rand() * (n - 3);
    let dx = 0;
    let dy = 0;
    let speed = 1;
    let water = 1;
    let sediment = 0;

    for (let life = 0; life < MAX_LIFE; life++) {
      const cx = px | 0;
      const cy = py | 0;
      if (cx < 1 || cy < 1 || cx >= n - 2 || cy >= n - 2) break;
      const fx = px - cx;
      const fy = py - cy;
      const i = cy * n + cx;

      const hNW = h[i];
      const hNE = h[i + 1];
      const hSW = h[i + n];
      const hSE = h[i + n + 1];

      const gradX = (hNE - hNW) * (1 - fy) + (hSE - hSW) * fy;
      const gradY = (hSW - hNW) * (1 - fx) + (hSE - hNE) * fx;
      const hCur = hNW * (1 - fx) * (1 - fy) + hNE * fx * (1 - fy) + hSW * (1 - fx) * fy + hSE * fx * fy;

      dx = dx * INERTIA - gradX * (1 - INERTIA);
      dy = dy * INERTIA - gradY * (1 - INERTIA);
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;

      px += dx;
      py += dy;
      if (px < 1 || py < 1 || px >= n - 2 || py >= n - 2) break;

      const nx = px | 0;
      const ny = py | 0;
      const hNew = h[ny * n + nx];
      const dh = hNew - hCur;
      const capacity = Math.min(Math.max(-dh, MIN_CAPACITY) * speed * water * CAPACITY, 8.0);

      if (sediment > capacity || dh > 0) {
        const amount = dh > 0 ? Math.min(dh, sediment) : (sediment - capacity) * DEPOSIT;
        sediment -= amount;
        for (let b = 0; b < brush.length; b++) {
          const bx = nx + brush[b][0];
          const by = ny + brush[b][1];
          if (bx < 1 || by < 1 || bx >= n - 2 || by >= n - 2) continue;
          h[by * n + bx] += amount * brush[b][2];
        }
      } else {
        const amount = Math.min((capacity - sediment) * ERODE, -dh, 3.0);
        for (let b = 0; b < brush.length; b++) {
          const bx = cx + brush[b][0];
          const by = cy + brush[b][1];
          if (bx < 1 || by < 1 || bx >= n - 2 || by >= n - 2) continue;
          h[by * n + bx] -= amount * brush[b][2];
        }
        sediment += amount;
      }

      speed = Math.min(Math.sqrt(Math.max(0.04, speed * speed + Math.max(0, -dh) * 0.45)), 9.0);
      water *= 1 - EVAPORATE;
      if (water < 0.01) break;
    }
  }
  onProgress(1);
}

// ------------------------------------------------ thermal (talus) relaxation

// Material above the angle of repose slides downhill. This is what stops
// hydraulic erosion from leaving knife-edge spires, and builds scree slopes.
function thermalErosion(h, n, iterations, talus, rate) {
  for (let it = 0; it < iterations; it++) {
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const k = j * n + i;
        const hc = h[k];
        let maxDiff = 0;
        let bestK = -1;
        for (let d = 0; d < 8; d++) {
          const nk = (j + NB[d][1]) * n + (i + NB[d][0]);
          const diff = hc - h[nk];
          if (diff > maxDiff) {
            maxDiff = diff;
            bestK = nk;
          }
        }
        if (bestK < 0) continue;
        const excess = maxDiff - talus;
        if (excess <= 0) continue;
        const move = excess * rate * 0.5;
        h[k] -= move;
        h[bestK] += move;
      }
    }
  }
}

// ------------------------------------------------------------ light smoothing

function smoothPass(h, n, strength) {
  const out = Float32Array.from(h);
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      const avg = (h[k - 1] + h[k + 1] + h[k - n] + h[k + n]) * 0.25;
      out[k] = h[k] + (avg - h[k]) * strength;
    }
  }
  return out;
}

// --------------------------------------------------- depressions (priority flood)
function priorityFlood(h, n) {
  const total = n * n;
  const out = Float32Array.from(h);
  const closed = new Uint8Array(total);

  const cap = total + 8 * n + 16;
  const hk = new Float64Array(cap);
  const hv = new Int32Array(cap);
  let heapSize = 0;

  function push(k, v) {
    let i = heapSize++;
    hk[i] = k;
    hv[i] = v;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] <= hk[i]) break;
      const tk = hk[p]; hk[p] = hk[i]; hk[i] = tk;
      const tv = hv[p]; hv[p] = hv[i]; hv[i] = tv;
      i = p;
    }
  }

  function pop() {
    const topK = hk[0];
    const topV = hv[0];
    heapSize--;
    if (heapSize > 0) {
      hk[0] = hk[heapSize];
      hv[0] = hv[heapSize];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < heapSize && hk[l] < hk[m]) m = l;
        if (r < heapSize && hk[r] < hk[m]) m = r;
        if (m === i) break;
        const tk = hk[m]; hk[m] = hk[i]; hk[i] = tk;
        const tv = hv[m]; hv[m] = hv[i]; hv[i] = tv;
        i = m;
      }
    }
    return [topK, topV];
  }

  for (let i = 0; i < n; i++) {
    const edges = [i, (n - 1) * n + i, i * n, i * n + (n - 1)];
    for (const e of edges) {
      if (closed[e]) continue;
      closed[e] = 1;
      push(out[e], e);
    }
  }

  const EPS = 0.0015;
  while (heapSize > 0) {
    const [kh, kv] = pop();
    const i = kv % n;
    const j = (kv / n) | 0;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const nIdx = nj * n + ni;
        if (closed[nIdx]) continue;
        closed[nIdx] = 1;
        if (out[nIdx] <= kh) out[nIdx] = kh + EPS;
        push(out[nIdx], nIdx);
      }
    }
  }
  return out;
}

// ----------------------------------------------------------- flow routing

const NB = [
  [1, 0], [1, 1], [0, 1], [-1, 1],
  [-1, 0], [-1, -1], [0, -1], [1, -1],
];
const NBD = [1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2];

function flowAccumulation(h, n) {
  const total = n * n;
  const dir = new Int8Array(total).fill(-1);
  const acc = new Float32Array(total).fill(1);

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const idx = j * n + i;
      const hc = h[idx];
      let best = -1;
      let bestSlope = 0;
      for (let k = 0; k < 8; k++) {
        const ni = i + NB[k][0];
        const nj = j + NB[k][1];
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const slope = (hc - h[nj * n + ni]) / NBD[k];
        if (slope > bestSlope) {
          bestSlope = slope;
          best = k;
        }
      }
      dir[idx] = best;
    }
  }

  // counting sort by height so we can accumulate downhill-first
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < total; i++) {
    const v = h[i];
    if (v < minH) minH = v;
    if (v > maxH) maxH = v;
  }
  const BUCKETS = 65536;
  const counts = new Int32Array(BUCKETS + 1);
  const bucket = new Uint16Array(total);
  const scale = (BUCKETS - 1) / Math.max(1e-6, maxH - minH);
  for (let i = 0; i < total; i++) {
    const b = Math.min(BUCKETS - 1, Math.max(0, ((h[i] - minH) * scale) | 0));
    bucket[i] = b;
    counts[b + 1]++;
  }
  for (let b = 0; b < BUCKETS; b++) counts[b + 1] += counts[b];
  const order = new Int32Array(total);
  for (let i = 0; i < total; i++) order[counts[bucket[i]]++] = i;

  for (let o = total - 1; o >= 0; o--) {
    const idx = order[o];
    const d = dir[idx];
    if (d < 0) continue;
    const i = idx % n;
    const j = (idx / n) | 0;
    const ni = i + NB[d][0];
    const nj = j + NB[d][1];
    if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
    acc[nj * n + ni] += acc[idx];
  }

  return { dir, acc };
}

// -------------------------------------------------------- channel incision

function carveRivers(h, acc, dir, n) {
  const total = n * n;
  const waterLevel = new Float32Array(total);
  const riverWidth = new Float32Array(total);
  const bed = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const a = acc[i];
    if (a < RIVER_THRESHOLD) continue;
    const w = clamp(6 + 1.45 * Math.sqrt(a), 8, 260);
    riverWidth[i] = w;
    bed[i] = h[i] - (1.2 + 0.05 * w);
  }

  // widen the incision: the channel bed plus rising banks
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const idx = j * n + i;
      const w = riverWidth[idx];
      if (w <= 0) continue;
      const halfW = w * 0.5;
      const b = bed[idx];
      const reach = Math.ceil((halfW + 34) / CELL);
      for (let dj = -reach; dj <= reach; dj++) {
        const nj = j + dj;
        if (nj < 1 || nj >= n - 1) continue;
        for (let di = -reach; di <= reach; di++) {
          const ni = i + di;
          if (ni < 1 || ni >= n - 1) continue;
          const t = Math.hypot(di, dj) * CELL;
          let target;
          if (t <= halfW) target = b;
          else if (t <= halfW + 34) target = b + (t - halfW) * 1.35;
          else continue;
          const c = nj * n + ni;
          if (target < h[c]) h[c] = target;
        }
      }
      waterLevel[idx] = b + 0.7 + 0.008 * w;
    }
  }
  return { waterLevel, riverWidth };
}

// -------------------------------------------------------- water surfaces

function buildRiverGeometry(waterLevel, riverWidth, dir, acc, n, cell) {
  const total = n * n;
  const isRiver = new Uint8Array(total);
  const cells = [];
  for (let i = 0; i < total; i++) {
    if (riverWidth[i] > 0) {
      isRiver[i] = 1;
      cells.push(i);
    }
  }
  cells.sort((a, b) => acc[b] - acc[a]);

  const covered = new Uint8Array(total);
  const chains = [];
  for (const start of cells) {
    if (covered[start]) continue;
    const path = [start];
    covered[start] = 1;
    let cur = start;
    for (let guard = 0; guard < 200000; guard++) {
      const d = dir[cur];
      if (d < 0) break;
      const i = cur % n;
      const j = (cur / n) | 0;
      const ni = i + NB[d][0];
      const nj = j + NB[d][1];
      if (ni < 0 || nj < 0 || ni >= n || nj >= n) break;
      const nb = nj * n + ni;
      if (!isRiver[nb] || covered[nb]) break;
      path.push(nb);
      covered[nb] = 1;
      cur = nb;
    }
    if (path.length >= 3) chains.push(path);
  }

  const positions = [];
  const uvs = [];
  const widths = [];
  const indices = [];
  let vertexCount = 0;

  for (const path of chains) {
    const pts = [];
    for (const idx of path) {
      const i = idx % n;
      const j = (idx / n) | 0;
      pts.push({
        x: (i + 0.5) * cell - SIZE * 0.5,
        z: (j + 0.5) * cell - SIZE * 0.5,
        y: waterLevel[idx],
        w: riverWidth[idx],
      });
    }

    // smooth the centreline and its surface so water does not stair-step
    for (let pass = 0; pass < 2; pass++) {
      const copy = pts.map((p) => ({ ...p }));
      for (let k = 1; k < pts.length - 1; k++) {
        pts[k].x = copy[k - 1].x * 0.25 + copy[k].x * 0.5 + copy[k + 1].x * 0.25;
        pts[k].z = copy[k - 1].z * 0.25 + copy[k].z * 0.5 + copy[k + 1].z * 0.25;
        pts[k].y = copy[k - 1].y * 0.25 + copy[k].y * 0.5 + copy[k + 1].y * 0.25;
        pts[k].w = copy[k - 1].w * 0.25 + copy[k].w * 0.5 + copy[k + 1].w * 0.25;
      }
    }

    const m = pts.length;
    for (let k = 0; k < m; k++) {
      const taper = Math.min(1, Math.min(k + 1, m - k) / 2.5) * 0.85 + 0.15;
      pts[k].w *= taper;
    }

    const base = vertexCount;
    let dist = 0;
    for (let k = 0; k < m; k++) {
      const prev = pts[Math.max(0, k - 1)];
      const next = pts[Math.min(m - 1, k + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      const nx = -tz;
      const nz = tx;
      const halfW = pts[k].w * 0.5;
      if (k > 0) dist += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);

      const y = pts[k].y;
      positions.push(pts[k].x + nx * halfW, y, pts[k].z + nz * halfW);
      positions.push(pts[k].x - nx * halfW, y, pts[k].z - nz * halfW);
      uvs.push(0, dist * 0.02);
      uvs.push(1, dist * 0.02);
      widths.push(halfW, halfW);
      vertexCount += 2;

      if (k < m - 1) {
        const a = base + k * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  return {
    chains: chains.length,
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    widths: new Float32Array(widths),
    indices: new Uint32Array(indices),
  };
}

// ------------------------------------------------------------------ minimap

function buildMinimap(h, riverWidth, n, size) {
  const data = new Uint8ClampedArray(size * size * 4);
  const step = n / size;

  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < h.length; i++) {
    if (h[i] < minH) minH = h[i];
    if (h[i] > maxH) maxH = h[i];
  }
  const span = Math.max(1, maxH - minH);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = Math.min(n - 1, (x * step) | 0);
      const sy = Math.min(n - 1, (y * step) | 0);
      const idx = sy * n + sx;
      const hh = h[idx];

      // slope shading from the north-west
      const hx = h[sy * n + Math.min(n - 1, sx + 1)] - hh;
      const hy = h[Math.min(n - 1, sy + 1) * n + sx] - hh;
      const shade = clamp(0.75 - (hx + hy) * 0.012, 0.35, 1.35);

      const t = (hh - minH) / span;
      let r;
      let g;
      let b;
      if (t < 0.35) {
        r = 62 + 40 * t;
        g = 96 + 60 * t;
        b = 52 + 24 * t;
      } else if (t < 0.62) {
        r = 118 + 70 * (t - 0.35);
        g = 128 + 30 * (t - 0.35);
        b = 74 + 26 * (t - 0.35);
      } else if (t < 0.85) {
        r = 150 + 40 * (t - 0.62);
        g = 132 + 26 * (t - 0.62);
        b = 110 + 20 * (t - 0.62);
      } else {
        r = 214 + 30 * (t - 0.85);
        g = 218 + 28 * (t - 0.85);
        b = 228 + 22 * (t - 0.85);
      }

      r *= shade;
      g *= shade;
      b *= shade;

      if (riverWidth[idx] > 0) {
        r = 40;
        g = 96;
        b = 148;
      }

      const o = (y * size + x) * 4;
      data[o] = clamp(r, 0, 255);
      data[o + 1] = clamp(g, 0, 255);
      data[o + 2] = clamp(b, 0, 255);
      data[o + 3] = 255;
    }
  }
  return data;
}
