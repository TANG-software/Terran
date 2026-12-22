// Quadtree LOD terrain: builds chunk meshes on demand and swaps detail by distance.

import * as THREE from 'three';
import { makeSimplex, clamp } from '../noise.js';

const SEG = 32; // quads per chunk edge
const G = SEG + 3; // padded sample grid (1 cell border on each side)
const MAX_DEPTH = 8; // smallest chunk = 16384 / 2^8 = 64 m
const SPLIT = 2.1; // split while the camera is closer than size * SPLIT to the node box
const STALE_MS = 5000;
const MAX_CHUNKS = 420; // hard cap on resident chunk meshes

export class Terrain {
  constructor(scene, field, material) {
    this.scene = scene;
    this.field = field;
    this.material = material;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);

    this.root = {
      x0: -field.half,
      z0: -field.half,
      size: field.size,
      depth: 0,
      cx: 0,
      cz: 0,
      children: null,
      mesh: null,
      built: false,
      lastSeen: 0,
    };

    this.chunks = new Map();
    this.detailNoise = makeSimplex(0x51ce);
    this.stats = { visible: 0, triangles: 0, built: 0 };
    this._renderNodes = [];
    this._missing = [];
    this._now = 0;
    this._firstBuild = true;
  }

  _key(node) {
    return node.depth + ':' + Math.round((node.x0 + this.field.half) / node.size) + ':' + Math.round((node.z0 + this.field.half) / node.size);
  }

  _detail(x, z, amp) {
    const n = this.detailNoise;
    return amp * (1.7 * n(x * 0.035, z * 0.035) + 0.7 * n(x * 0.12, z * 0.12) + 0.3 * n(x * 0.42, z * 0.42));
  }

  heightAt(x, z, amp) {
    const base = this.field.sample(x, z);
    if (amp <= 0.001) return base;
    const river = this.field.riverAt(x, z);
    return base + this._detail(x, z, amp) * (1 - Math.min(1, river * 1.2));
  }

  // Distance to the nearest point of the node's footprint, not to its centre:
  // a corner of a big node can be right under the camera while its centre is
  // kilometres away, which used to leave peaks stuck at a coarse LOD.
  _shouldSplit(node, cam) {
    const dx = Math.max(node.x0 - cam.x, 0, cam.x - (node.x0 + node.size));
    const dz = Math.max(node.z0 - cam.z, 0, cam.z - (node.z0 + node.size));
    return Math.hypot(dx, dz) < node.size * SPLIT;
  }

  _makeChildren(node) {
    const half = node.size * 0.5;
    node.children = [];
    for (let k = 0; k < 4; k++) {
      const ox = k % 2 === 0 ? 0 : half;
      const oz = k < 2 ? 0 : half;
      node.children.push({
        x0: node.x0 + ox,
        z0: node.z0 + oz,
        size: half,
        depth: node.depth + 1,
        cx: node.x0 + ox + half * 0.5,
        cz: node.z0 + oz + half * 0.5,
        children: null,
        mesh: null,
        built: false,
        lastSeen: 0,
      });
    }
  }

  _visit(node, cam, fallback) {
    node.lastSeen = this._now;
    const built = node.built;
    const fb = built ? node : fallback;

    if (node.depth >= MAX_DEPTH || !this._shouldSplit(node, cam)) {
      const chosen = fb || node;
      if (chosen.built) this._renderNodes.push(chosen);
      if (!node.built) {
        this._missing.push({ node, d: Math.hypot(cam.x - node.cx, cam.z - node.cz) });
      }
      return;
    }
    if (!node.children) this._makeChildren(node);
    for (let i = 0; i < 4; i++) this._visit(node.children[i], cam, fb);
  }

  update(camera, budgetMs = 7) {
    this._now = performance.now();
    const cam = camera.position;
    this._renderNodes.length = 0;
    this._missing.length = 0;
    this._visit(this.root, cam, null);

    // nearest missing chunks first, within a per-frame time budget
    if (this._missing.length) {
      this._missing.sort((a, b) => a.d - b.d);
      const t0 = performance.now();
      let built = 0;
      for (let i = 0; i < this._missing.length; i++) {
        if (performance.now() - t0 > budgetMs) break;
        if (this._firstBuild && built > 8) break;
        this._build(this._missing[i].node);
        built++;
        if (performance.now() - t0 > budgetMs) break;
      }
      if (this._firstBuild && built > 8) this._firstBuild = false;
    } else {
      this._firstBuild = false;
    }

    const shown = new Set();
    let tris = 0;
    const list = this._renderNodes;

    // A coarse ancestor must never be drawn under finer descendants: the two
    // meshes would overlap and z-fight into spikes. Drop any node that has a
    // descendant in the render list.
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (!n.mesh) continue;
      let covered = false;
      for (let j = 0; j < list.length; j++) {
        const m = list[j];
        if (m === n || m.depth <= n.depth) continue;
        if (m.x0 >= n.x0 && m.x0 < n.x0 + n.size && m.z0 >= n.z0 && m.z0 < n.z0 + n.size) {
          covered = true;
          break;
        }
      }
      if (covered) continue;
      shown.add(n);
      n.mesh.visible = true;
      tris += SEG * SEG * 2 + SEG * 8;
    }

    for (const [key, rec] of this.chunks) {
      if (!shown.has(rec.node)) rec.node.mesh.visible = false;
      if (this._now - rec.node.lastSeen > STALE_MS) {
        this.group.remove(rec.node.mesh);
        rec.node.mesh.geometry.dispose();
        rec.node.mesh = null;
        rec.node.built = false;
        this.chunks.delete(key);
      }
    }
    // hard memory cap: drop the farthest chunks that are not on screen
    if (this.chunks.size > MAX_CHUNKS) {
      const stale = [];
      for (const [key, rec] of this.chunks) {
        if (shown.has(rec.node)) continue;
        const dx = cam.x - rec.node.cx;
        const dz = cam.z - rec.node.cz;
        stale.push({ key, rec, d: dx * dx + dz * dz });
      }
      stale.sort((a, b) => b.d - a.d);
      const drop = this.chunks.size - MAX_CHUNKS;
      for (let i = 0; i < drop && i < stale.length; i++) {
        const { key, rec } = stale[i];
        this.group.remove(rec.node.mesh);
        rec.node.mesh.geometry.dispose();
        rec.node.mesh = null;
        rec.node.built = false;
        this.chunks.delete(key);
      }
    }

    this.stats.visible = shown.size;
    this.stats.triangles = tris;
    this.stats.built = this.chunks.size;
  }

  _build(node) {
    if (node.built) return;
    const spacing = node.size / SEG;
    const amp = clamp(1 - spacing / 12, 0, 1);
    const x0 = node.x0;
    const z0 = node.z0;

    // padded height samples
    const hh = new Float32Array(G * G);
    for (let gy = 0; gy < G; gy++) {
      const z = z0 + (gy - 1) * spacing;
      for (let gx = 0; gx < G; gx++) {
        const x = x0 + (gx - 1) * spacing;
        hh[gy * G + gx] = this.heightAt(x, z, amp);
      }
    }

    const surfVerts = (SEG + 1) * (SEG + 1);
    const skirtVerts = 4 * (SEG + 1);
    const total = surfVerts + skirtVerts;
    const pos = new Float32Array(total * 3);
    const nrm = new Float32Array(total * 3);

    for (let gy = 0; gy <= SEG; gy++) {
      for (let gx = 0; gx <= SEG; gx++) {
        const v = gy * (SEG + 1) + gx;
        const x = x0 + gx * spacing;
        const z = z0 + gy * spacing;
        const y = hh[(gy + 1) * G + (gx + 1)];
        pos[v * 3] = x;
        pos[v * 3 + 1] = y;
        pos[v * 3 + 2] = z;

        const hl = hh[(gy + 1) * G + gx];
        const hr = hh[(gy + 1) * G + gx + 2];
        const hd = hh[gy * G + gx + 1];
        const hu = hh[(gy + 2) * G + gx + 1];
        let nx = hl - hr;
        let ny = 2 * spacing;
        let nz = hd - hu;
        const len = Math.hypot(nx, ny, nz) || 1;
        nrm[v * 3] = nx / len;
        nrm[v * 3 + 1] = ny / len;
        nrm[v * 3 + 2] = nz / len;
      }
    }

    // skirts hide cracks between neighbouring LOD levels
    const drop = Math.max(14, node.size * 0.22);
    let sv = surfVerts;
    const sides = [];
    for (let s = 0; s < 4; s++) sides.push([]);
    for (let k = 0; k <= SEG; k++) {
      sides[0].push(k); // south  (gy = 0)
      sides[1].push(SEG * (SEG + 1) + k); // north (gy = SEG)
      sides[2].push(k * (SEG + 1)); // west (gx = 0)
      sides[3].push(k * (SEG + 1) + SEG); // east (gx = SEG)
    }
    const skirtIndex = [];
    for (let s = 0; s < 4; s++) {
      const idxList = [];
      for (let k = 0; k <= SEG; k++) {
        const top = sides[s][k];
        pos[sv * 3] = pos[top * 3];
        pos[sv * 3 + 1] = pos[top * 3 + 1] - drop;
        pos[sv * 3 + 2] = pos[top * 3 + 2];
        nrm[sv * 3] = nrm[top * 3];
        nrm[sv * 3 + 1] = nrm[top * 3 + 1];
        nrm[sv * 3 + 2] = nrm[top * 3 + 2];
        idxList.push(sv);
        sv++;
      }
      skirtIndex.push({ top: sides[s], bot: idxList });
    }

    const indices = new Uint32Array(SEG * SEG * 6 + 4 * SEG * 6);
    let ii = 0;
    for (let gy = 0; gy < SEG; gy++) {
      for (let gx = 0; gx < SEG; gx++) {
        const a = gy * (SEG + 1) + gx;
        const b = a + 1;
        const c = a + (SEG + 1);
        const d = c + 1;
        indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
        indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
      }
    }
    for (const s of skirtIndex) {
      for (let k = 0; k < SEG; k++) {
        const a = s.top[k];
        const b = s.top[k + 1];
        const c = s.bot[k];
        const d = s.bot[k + 1];
        indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
        indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeBoundingSphere();
    geo.boundingSphere.radius += drop;

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();

    this.group.add(mesh);
    node.mesh = mesh;
    node.built = true;
    this.chunks.set(this._key(node), { node });
  }

  dispose() {
    for (const [, rec] of this.chunks) {
      if (rec.node.mesh) {
        this.group.remove(rec.node.mesh);
        rec.node.mesh.geometry.dispose();
      }
    }
    this.chunks.clear();
    this.root = {
      x0: -this.field.half,
      z0: -this.field.half,
      size: this.field.size,
      depth: 0,
      cx: 0,
      cz: 0,
      children: null,
      mesh: null,
      built: false,
      lastSeen: 0,
    };
  }
}
