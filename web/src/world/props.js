/*
 * Terran — scattered vegetation and rocks (instanced, one draw call each)
 */
import * as THREE from 'three';
import { heightAt, normalAt, mulberry32, smoothstep, clamp } from './worldgen.js';

function mergeSimple(parts) {
  // parts: [{geo, color:[r,g,b], offset:[x,y,z], scale?:[x,y,z]}]
  const positions = [], normals = [], colors = [], indices = [];
  let vOffset = 0;
  for (const part of parts) {
    const g = part.geo.clone();
    g.translate(part.offset[0], part.offset[1], part.offset[2]);
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    const idx = g.index ? g.index.array : null;
    for (let i = 0; i < p.length; i += 3) {
      positions.push(p[i], p[i + 1], p[i + 2]);
      normals.push(n[i], n[i + 1], n[i + 2]);
      colors.push(part.color[0], part.color[1], part.color[2]);
    }
    if (idx) {
      for (let i = 0; i < idx.length; i++) indices.push(idx[i] + vOffset);
    } else {
      const count = p.length / 3;
      for (let i = 0; i < count; i++) indices.push(i + vOffset);
    }
    vOffset += p.length / 3;
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function treeGeometry() {
  const trunk = new THREE.CylinderGeometry(0.45, 0.62, 3.2, 5, 1);
  const canopyA = new THREE.ConeGeometry(2.5, 5.4, 6, 1);
  const canopyB = new THREE.ConeGeometry(1.8, 4.2, 6, 1);
  return mergeSimple([
    { geo: trunk, color: [0.20, 0.14, 0.10], offset: [0, 1.6, 0] },
    { geo: canopyA, color: [0.28, 0.50, 0.20], offset: [0, 4.6, 0] },
    { geo: canopyB, color: [0.34, 0.58, 0.24], offset: [0, 7.4, 0] },
  ]);
}

function rockGeometry() {
  const g = new THREE.IcosahedronGeometry(1.5, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(
      i,
      pos.getX(i) * (0.8 + ((i * 37) % 13) / 26),
      pos.getY(i) * (0.55 + ((i * 17) % 11) / 30),
      pos.getZ(i) * (0.8 + ((i * 53) % 17) / 34),
    );
  }
  g.computeVertexNormals();
  return mergeSimple([{ geo: g, color: [0.36, 0.34, 0.31], offset: [0, 0, 0] }]);
}

function fieldAt(field, world, x, z) {
  const N = world.cells, cell = world.cell, half = world.size / 2;
  const fx = clamp((x + half) / cell - 0.5, 0, N - 1.001);
  const fz = clamp((z + half) / cell - 0.5, 0, N - 1.001);
  const x0 = fx | 0, z0 = fz | 0;
  const tx = fx - x0, tz = fz - z0;
  const i = z0 * N + x0;
  return (field[i] * (1 - tx) + field[i + 1] * tx) * (1 - tz) +
         (field[i + N] * (1 - tx) + field[i + N + 1] * tx) * tz;
}

export class Props {
  constructor(world, { mobile = false } = {}) {
    this.world = world;
    this.group = new THREE.Group();
    this.group.name = 'props';
    const maxTrees = mobile ? 2600 : 9000;
    const maxRocks = mobile ? 350 : 1400;
    const rnd = mulberry32(world.seed ^ 0x5f3a);

    const treeGeo = treeGeometry();
    const rockGeo = rockGeometry();

    const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const rockMat = new THREE.MeshLambertMaterial({ vertexColors: true });

    const trees = new THREE.InstancedMesh(treeGeo, treeMat, maxTrees);
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, maxRocks);
    trees.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    rocks.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const col = new THREE.Color();

    let ti = 0, ri = 0;
    const half = world.size / 2;
    const step = mobile ? 105 : 58;

    // Pass 1: collect every plausible spot across the WHOLE map, then pick a
    // random subset. Iterating until the budget runs out would only forest
    // the first corner of the world.
    const spots = [];
    for (let z = -half + step * 0.5; z < half; z += step) {
      for (let x = -half + step * 0.5; x < half; x += step) {
        const jx = x + (rnd() - 0.5) * step * 1.4;
        const jz = z + (rnd() - 0.5) * step * 1.4;
        const h = heightAt(world, jx, jz);
        if (h < 22 || h > 660) continue;
        const n = normalAt(world, jx, jz, 10);
        if (1 - n.y > 0.32) continue;
        if (fieldAt(world.riverMask, world, jx, jz) > 0.12) continue;
        const density = 0.34 + 0.62 * smoothstep(0.28, 0.72,
          Math.sin(jx * 0.0009) * Math.cos(jz * 0.0011) * 0.5 + 0.5);
        if (rnd() > density) continue;
        spots.push(jx, jz, h);
      }
    }

    const totalSpots = spots.length / 3;
    const take = Math.min(maxTrees, totalSpots);
    const order = new Uint32Array(totalSpots);
    for (let i = 0; i < totalSpots; i++) order[i] = i;
    for (let i = 0; i < take; i++) {
      const j = i + ((rnd() * (totalSpots - i)) | 0);
      const t = order[i]; order[i] = order[j]; order[j] = t;
    }

    for (let k = 0; k < take; k++) {
      const idx = order[k] * 3;
      const jx = spots[idx], jz = spots[idx + 1], h = spots[idx + 2];
      const s = 1.35 + rnd() * 1.5;
      euler.set((rnd() - 0.5) * 0.10, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.10);
      q.setFromEuler(euler);
      pos.set(jx, h - 1.6, jz);
      scl.set(s, s * (0.85 + rnd() * 0.5), s);
      m.compose(pos, q, scl);
      trees.setMatrixAt(ti, m);
      const tint = 0.80 + rnd() * 0.45;
      col.setRGB(tint * (0.9 + rnd() * 0.2), tint, tint * (0.85 + rnd() * 0.2));
      trees.setColorAt(ti, col);
      ti++;
    }

    for (let k = 0; k < maxRocks * 12 && ri < maxRocks; k++) {
      const x = (rnd() - 0.5) * world.size;
      const z = (rnd() - 0.5) * world.size;
      const h = heightAt(world, x, z);
      const n = normalAt(world, x, z, 10);
      const slope = 1 - n.y;
      if (h < 60 && slope < 0.25) continue;
      if (slope < 0.16 && h < 400) continue;
      const s = 0.6 + rnd() * 2.6;
      euler.set(rnd() * 0.4, rnd() * Math.PI * 2, rnd() * 0.4);
      q.setFromEuler(euler);
      pos.set(x, h - s * 0.3, z);
      scl.set(s, s * (0.5 + rnd() * 0.4), s);
      m.compose(pos, q, scl);
      rocks.setMatrixAt(ri, m);
      const tint = 0.75 + rnd() * 0.5;
      col.setRGB(tint, tint * 0.98, tint * 0.94);
      rocks.setColorAt(ri, col);
      ri++;
    }

    trees.count = ti;
    rocks.count = ri;
    trees.instanceMatrix.needsUpdate = true;
    rocks.instanceMatrix.needsUpdate = true;
    if (trees.instanceColor) trees.instanceColor.needsUpdate = true;
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    trees.computeBoundingSphere();
    rocks.computeBoundingSphere();

    this.trees = trees;
    this.rocks = rocks;
    this.counts = { trees: ti, rocks: ri };
    this.group.add(trees, rocks);
  }
}
