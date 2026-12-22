// Deterministic noise primitives used by the terrain generator.
// Everything here is seed-driven so a given seed always rebuilds the same world.

export function mulberry32(a) {
  let s = a >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

// 2D simplex noise, returns roughly -1..1
export function makeSimplex(seed) {
  const rand = mulberry32(seed);
  const perm = new Uint8Array(256);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = (rand() * (i + 1)) | 0;
    const t = perm[i];
    perm[i] = perm[j];
    perm[j] = t;
  }
  const p = new Uint8Array(512);
  for (let i = 0; i < 512; i++) p[i] = perm[i & 255];

  const gx = [1, -1, 1, -1, 1, -1, 0, 0];
  const gy = [1, 1, -1, -1, 0, 0, 1, -1];

  return function noise(xin, yin) {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;

    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      const gi = p[ii + p[jj]] & 7;
      t0 *= t0;
      n += t0 * t0 * (gx[gi] * x0 + gy[gi] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      const gi = p[ii + i1 + p[jj + j1]] & 7;
      t1 *= t1;
      n += t1 * t1 * (gx[gi] * x1 + gy[gi] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      const gi = p[ii + 1 + p[jj + 1]] & 7;
      t2 *= t2;
      n += t2 * t2 * (gx[gi] * x2 + gy[gi] * y2);
    }
    return 70 * n;
  };
}

export function fbm(noise, x, y, octaves = 5, lacunarity = 2.0, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

// Ridged multifractal: sharp crests, good for mountain ranges. 0..1
export function ridged(noise, x, y, octaves = 5, lacunarity = 2.05, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(noise(x * freq, y * freq));
    sum += amp * n * n;
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

// ---- tileable value noise, used for seamless detail textures ----
export function makeLattice(seed, size) {
  const rand = mulberry32(seed);
  const lat = new Float32Array(size * size);
  for (let i = 0; i < lat.length; i++) lat[i] = rand();
  return { lat, size };
}

function latticeAt(L, x, y, period) {
  const xi = ((x % period) + period) % period;
  const yi = ((y % period) + period) % period;
  const x0 = Math.floor(xi);
  const y0 = Math.floor(yi);
  const fx = xi - x0;
  const fy = yi - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const s = L.size;
  const i0 = x0 % period;
  const i1 = (x0 + 1) % period;
  const j0 = y0 % period;
  const j1 = (y0 + 1) % period;
  const a = L.lat[(j0 % s) * s + (i0 % s)];
  const b = L.lat[(j0 % s) * s + (i1 % s)];
  const c = L.lat[(j1 % s) * s + (i0 % s)];
  const d = L.lat[(j1 % s) * s + (i1 % s)];
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

// u,v in 0..1, seamless across the tile edge. Returns 0..1
export function tileableFbm(L, u, v, baseFreq = 4, octaves = 5) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * latticeAt(L, u * freq, v * freq, freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}
