// Fast deterministic 2D value-gradient noise + fractal helpers.
// No dependencies. Everything is seeded so the same world is generated every time.

const ROT_C = Math.cos(0.7548776662466927);
const ROT_S = Math.sin(0.7548776662466927);

export class Noise {
  constructor(seed = 1337) {
    this.seed = seed | 0;
  }

  /** White noise in 0..1 for integer lattice coords. */
  hash2(i, j) {
    let n = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(this.seed, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n ^= n >>> 16;
    return (n >>> 0) * 2.3283064365386963e-10;
  }

  /** Quintic value noise, output 0..1 */
  value(x, y) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const h00 = this.hash2(xi, yi);
    const h10 = this.hash2(xi + 1, yi);
    const h01 = this.hash2(xi, yi + 1);
    const h11 = this.hash2(xi + 1, yi + 1);
    const a = h00 + (h10 - h00) * u;
    const b = h01 + (h11 - h01) * u;
    return a + (b - a) * v;
  }

  /** Signed noise -1..1 */
  signed(x, y) {
    return this.value(x, y) * 2 - 1;
  }

  /** Fractal brownian motion, output roughly -1..1 */
  fbm(x, y, octaves = 4, gain = 0.5) {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let px = x;
    let py = y;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.signed(px, py);
      norm += amp;
      amp *= gain;
      const nx = (px * ROT_C - py * ROT_S) * 2.0 + 71.3;
      const ny = (px * ROT_S + py * ROT_C) * 2.0 - 19.7;
      px = nx;
      py = ny;
    }
    return sum / norm;
  }

  /** Ridged multifractal, output 0..1 (sharp crests) */
  ridged(x, y, octaves = 6, gain = 0.5) {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let px = x;
    let py = y;
    for (let o = 0; o < octaves; o++) {
      let n = 1 - Math.abs(this.signed(px, py));
      n *= n;
      sum += amp * n;
      norm += amp;
      amp *= gain;
      const nx = (px * ROT_C - py * ROT_S) * 2.0 + 37.1;
      const ny = (px * ROT_S + py * ROT_C) * 2.0 + 11.9;
      px = nx;
      py = ny;
    }
    return sum / norm;
  }

  /** Billowy noise, output 0..1 (rounded hills / clouds) */
  billow(x, y, octaves = 4, gain = 0.5) {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let px = x;
    let py = y;
    for (let o = 0; o < octaves; o++) {
      sum += amp * Math.abs(this.signed(px, py));
      norm += amp;
      amp *= gain;
      const nx = (px * ROT_C - py * ROT_S) * 2.0 - 53.7;
      const ny = (px * ROT_S + py * ROT_C) * 2.0 + 91.3;
      px = nx;
      py = ny;
    }
    return sum / norm;
  }
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const smoothstep = (a, b, x) => {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
};

export const lerp = (a, b, t) => a + (b - a) * t;
