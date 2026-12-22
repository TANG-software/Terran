// Bilinear / bicubic sampler over the generated heightfield.
//
// Rendering uses bicubic (Catmull-Rom) sampling: a bilinear field is only C0,
// so vertex normals come out faceted at the 16 m grid and show up as hard
// stripes across slopes. Catmull-Rom is C1 and removes them.

function catmull(p0, p1, p2, p3, t) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}

export class HeightField {
  constructor({ heights, riverMask, grid, size }) {
    this.h = heights;
    this.river = riverMask;
    this.n = grid;
    this.size = size;
    this.cell = size / grid;
    this.half = size / 2;
  }

  _clampIdx(v) {
    const n = this.n;
    return v < 0 ? 0 : v > n - 1 ? n - 1 : v;
  }

  _bilinear(arr, x, z) {
    const n = this.n;
    let fx = (x + this.half) / this.cell - 0.5;
    let fz = (z + this.half) / this.cell - 0.5;
    if (fx < 0) fx = 0;
    if (fz < 0) fz = 0;
    if (fx > n - 1) fx = n - 1;
    if (fz > n - 1) fz = n - 1;
    const i0 = Math.floor(fx);
    const j0 = Math.floor(fz);
    const i1 = i0 < n - 1 ? i0 + 1 : i0;
    const j1 = j0 < n - 1 ? j0 + 1 : j0;
    const tx = fx - i0;
    const tz = fz - j0;
    const a = arr[j0 * n + i0];
    const b = arr[j0 * n + i1];
    const c = arr[j1 * n + i0];
    const d = arr[j1 * n + i1];
    const top = a + (b - a) * tx;
    const bot = c + (d - c) * tx;
    return top + (bot - top) * tz;
  }

  sample(x, z) {
    const n = this.n;
    let fx = (x + this.half) / this.cell - 0.5;
    let fz = (z + this.half) / this.cell - 0.5;
    if (fx < 0) fx = 0;
    if (fz < 0) fz = 0;
    if (fx > n - 1) fx = n - 1;
    if (fz > n - 1) fz = n - 1;

    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const h = this.h;

    const i0 = this._clampIdx(i - 1);
    const i1 = this._clampIdx(i);
    const i2 = this._clampIdx(i + 1);
    const i3 = this._clampIdx(i + 2);
    const j0 = this._clampIdx(j - 1);
    const j1 = this._clampIdx(j);
    const j2 = this._clampIdx(j + 1);
    const j3 = this._clampIdx(j + 2);

    const r0 = j0 * n;
    const r1 = j1 * n;
    const r2 = j2 * n;
    const r3 = j3 * n;

    const a = catmull(h[r0 + i0], h[r0 + i1], h[r0 + i2], h[r0 + i3], tx);
    const b = catmull(h[r1 + i0], h[r1 + i1], h[r1 + i2], h[r1 + i3], tx);
    const c = catmull(h[r2 + i0], h[r2 + i1], h[r2 + i2], h[r2 + i3], tx);
    const d = catmull(h[r3 + i0], h[r3 + i1], h[r3 + i2], h[r3 + i3], tx);
    return catmull(a, b, c, d, tz);
  }

  riverAt(x, z) {
    return this._bilinear(this.river, x, z);
  }
}
