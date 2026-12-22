// Quadtree LOD over the 16 km heightfield.
// Chunks are only built when they are actually selected, then cached, so
// panning around the world stays smooth.

import * as THREE from 'three';
import { WORLD_SIZE, HALF } from './Heightfield.js';

export class TerrainLOD {
  constructor(heightfield, material, opts = {}) {
    this.hf = heightfield;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    this.segments = opts.segments ?? 32;
    this.minSize = opts.minChunk ?? 256;
    this.maxDist = opts.viewDistance ?? 24000;
    this.splitFactor = opts.splitFactor ?? 2.6;
    this.cache = new Map();
    this.active = new Map();
    this.frame = 0;
    this.stats = { chunks: 0, triangles: 0 };
    this.material = material;
    this._leaves = [];
  }

  setQuality({ segments, minChunk, viewDistance, splitFactor }) {
    let changed = false;
    if (segments !== undefined && segments !== this.segments) { this.segments = segments; changed = true; }
    if (minChunk !== undefined && minChunk !== this.minSize) { this.minSize = minChunk; changed = true; }
    if (viewDistance !== undefined) this.maxDist = viewDistance;
    if (splitFactor !== undefined) this.splitFactor = splitFactor;
    if (changed) this.clear();
  }

  clear() {
    for (const [, chunk] of this.cache) {
      chunk.mesh.geometry.dispose();
    }
    for (const [, chunk] of this.active) {
      this.group.remove(chunk.mesh);
    }
    this.cache.clear();
    this.active.clear();
  }

  update(camera) {
    this.frame++;
    const leaves = this._leaves;
    leaves.length = 0;
    this._select(camera.position, leaves);

    const seen = this._seen || (this._seen = new Set());
    seen.clear();

    let tris = 0;
    for (let k = 0; k < leaves.length; k++) {
      const n = leaves[k];
      const key = `${n.x}|${n.z}|${n.size}`;
      seen.add(key);
      let chunk = this.active.get(key);
      if (!chunk) {
        chunk = this.cache.get(key);
        if (!chunk) {
          chunk = this._build(n);
          this.cache.set(key, chunk);
        }
        chunk.mesh.visible = true;
        this.group.add(chunk.mesh);
        this.active.set(key, chunk);
      }
      chunk.used = this.frame;
      tris += chunk.tris;
    }

    for (const [key, chunk] of this.active) {
      if (!seen.has(key)) {
        this.group.remove(chunk.mesh);
        this.active.delete(key);
      }
    }

    if (this.cache.size > 1400) {
      const entries = [...this.cache.entries()].sort((a, b) => a[1].used - b[1].used);
      const drop = entries.slice(0, entries.length - 1100);
      for (const [key, chunk] of drop) {
        if (this.active.has(key)) continue;
        chunk.mesh.geometry.dispose();
        this.cache.delete(key);
      }
    }

    this.stats.chunks = leaves.length;
    this.stats.triangles = tris;
  }

  _select(camPos, out) {
    const stack = [{ x: -HALF, z: -HALF, size: WORLD_SIZE }];
    const maxD = this.maxDist;
    const sf = this.splitFactor;
    const minS = this.minSize;
    while (stack.length) {
      const n = stack.pop();
      const dx = Math.max(n.x - camPos.x, 0, camPos.x - (n.x + n.size));
      const dz = Math.max(n.z - camPos.z, 0, camPos.z - (n.z + n.size));
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > maxD) continue;
      if (n.size > minS && d < n.size * sf) {
        const h = n.size / 2;
        stack.push({ x: n.x, z: n.z, size: h });
        stack.push({ x: n.x + h, z: n.z, size: h });
        stack.push({ x: n.x, z: n.z + h, size: h });
        stack.push({ x: n.x + h, z: n.z + h, size: h });
      } else {
        out.push(n);
      }
    }
  }

  _build(node) {
    const { x, z, size } = node;
    const seg = this.segments;
    const G = seg + 3; // one skirt ring on each side
    const verts = G * G;
    const pos = new Float32Array(verts * 3);
    const nrm = new Float32Array(verts * 3);
    const cx = x + size / 2;
    const cz = z + size / 2;
    const inv = size / seg;
    const hf = this.hf;
    const skirt = size * 0.06 + 8;

    let minY = Infinity;
    let maxY = -Infinity;

    for (let j = 0; j < G; j++) {
      const fj = Math.min(seg, Math.max(0, j - 1));
      const wz = z + fj * inv;
      for (let i = 0; i < G; i++) {
        const fi = Math.min(seg, Math.max(0, i - 1));
        const wx = x + fi * inv;
        const nn = hf.normalAt(wx, wz, Math.max(2, inv * 0.5));
        let y = hf.heightAt(wx, wz);
        const skirted = i === 0 || j === 0 || i === G - 1 || j === G - 1;
        if (skirted) y -= skirt;
        const o = (j * G + i) * 3;
        pos[o] = wx - cx;
        pos[o + 1] = y;
        pos[o + 2] = wz - cz;
        nrm[o] = nn[0];
        nrm[o + 1] = nn[1];
        nrm[o + 2] = nn[2];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    const quads = (G - 1) * (G - 1);
    const index = verts > 65535 ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6);
    let p = 0;
    for (let j = 0; j < G - 1; j++) {
      for (let i = 0; i < G - 1; i++) {
        const a = j * G + i;
        const b = a + 1;
        const c = a + G;
        const d = c + 1;
        index[p++] = a; index[p++] = c; index[p++] = b;
        index[p++] = b; index[p++] = c; index[p++] = d;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, (minY + maxY) / 2, 0),
      Math.hypot(size * 0.72, (maxY - minY) / 2) + skirt
    );
    geo.computeBoundingBox();

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.position.set(cx, 0, cz);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.frustumCulled = true;

    return { mesh, tris: quads * 2, used: this.frame };
  }
}
