// Instanced conifers, shrubs and boulders, placed by height / slope / water
// rules so forests sit on the right parts of the map.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Noise } from '../core/Noise.js';

function paint(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (!geo.attributes.uv) {
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  }
  return geo;
}

function makeConifer() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.22, 0.42, 3.0, 6, 1);
  trunk.translate(0, 1.5, 0);
  parts.push(paint(trunk, 0x5b4632));
  const tiers = [
    [2.30, 4.2, 2.1, 0x3d5c33],
    [1.70, 3.6, 4.3, 0x466a39],
    [1.05, 3.0, 6.4, 0x517843],
  ];
  for (const [r, h, y, col] of tiers) {
    const cone = new THREE.ConeGeometry(r, h, 7, 1);
    cone.translate(0, y, 0);
    parts.push(paint(cone, col));
  }
  const g = mergeGeometries(parts, false);
  g.computeVertexNormals();
  return g;
}

function makeBoulder() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const n = new Noise(77);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const s = 1 + n.fbm(x * 1.6 + 5, z * 1.6 - 3, 3) * 0.35 + n.fbm(y * 2.2, x * 2.2, 2) * 0.18;
    p.setXYZ(i, x * s, y * s * 0.72, z * s);
  }
  g.computeVertexNormals();
  paint(g, 0x6d6a63);
  return g;
}

export class Scatter {
  constructor(heightfield, scene) {
    this.hf = heightfield;
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'vegetation';
    scene.add(this.group);
    this.trees = null;
    this.rocks = null;
    this.built = false;
    this.noise = new Noise(5150);
  }

  build({ treeCount = 6000, rockCount = 700, shadows = true } = {}) {
    this.dispose();
    const hf = this.hf;
    const half = hf.half;
    const waterLevel = 0;
    const treeline = 1300;

    const treeGeo = makeConifer();
    const treeMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
    trees.castShadow = shadows;
    trees.receiveShadow = false;
    trees.instanceMatrix.setUsage(THREE.StaticDrawUsage);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);

    let placed = 0;
    let guard = 0;
    const maxTries = treeCount * 30;
    while (placed < treeCount && guard < maxTries) {
      guard++;
      const x = (Math.random() * 2 - 1) * (half - 200);
      const z = (Math.random() * 2 - 1) * (half - 200);
      const y = hf.heightAt(x, z);
      if (y < waterLevel + 3 || y > treeline) continue;
      const w = hf.waterAt(x, z);
      if (w > -1e8 && y < w + 2) continue;
      const slope = hf.slopeAt(x, z, 12);
      if (slope > 0.52) continue;

      // forest density: thicker in valleys, thin near the treeline
      const alt = 1 - THREE.MathUtils.clamp((y - 250) / (treeline - 250), 0, 1);
      const clump = this.noise.fbm(x / 900, z / 900, 3) * 0.5 + 0.5;
      const density = (0.32 + 0.68 * alt) * (0.30 + 0.70 * clump);
      if (Math.random() > density) continue;

      const s = 0.8 + Math.random() * 1.25 * (0.7 + alt * 0.5);
      pos.set(x, y - 0.4, z);
      q.setFromAxisAngle(up, Math.random() * Math.PI * 2);
      const tilt = new THREE.Quaternion().setFromEuler(
        new THREE.Euler((Math.random() - 0.5) * 0.08, 0, (Math.random() - 0.5) * 0.08)
      );
      q.multiply(tilt);
      scl.set(s * (0.85 + Math.random() * 0.3), s, s * (0.85 + Math.random() * 0.3));
      m.compose(pos, q, scl);
      trees.setMatrixAt(placed, m);
      placed++;
    }
    trees.count = placed;
    trees.instanceMatrix.needsUpdate = true;
    trees.computeBoundingSphere();
    this.group.add(trees);
    this.trees = trees;

    // ---- boulders
    const rockGeo = makeBoulder();
    const rockMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
      flatShading: true,
    });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    rocks.castShadow = shadows;
    rocks.receiveShadow = true;
    let rplaced = 0;
    let rguard = 0;
    while (rplaced < rockCount && rguard < rockCount * 40) {
      rguard++;
      const x = (Math.random() * 2 - 1) * (half - 200);
      const z = (Math.random() * 2 - 1) * (half - 200);
      const y = hf.heightAt(x, z);
      if (y < 4) continue;
      const slope = hf.slopeAt(x, z, 10);
      if (slope < 0.18 && Math.random() > 0.25) continue;
      const s = 1.2 + Math.random() * 5.5;
      pos.set(x, y - s * 0.25, z);
      q.setFromEuler(new THREE.Euler(Math.random() * 0.5, Math.random() * Math.PI * 2, Math.random() * 0.5));
      scl.set(s * (0.7 + Math.random() * 0.7), s * (0.6 + Math.random() * 0.5), s * (0.7 + Math.random() * 0.7));
      m.compose(pos, q, scl);
      rocks.setMatrixAt(rplaced, m);
      rplaced++;
    }
    rocks.count = rplaced;
    rocks.instanceMatrix.needsUpdate = true;
    rocks.computeBoundingSphere();
    this.group.add(rocks);
    this.rocks = rocks;

    this.built = true;
    return { trees: placed, rocks: rplaced };
  }

  setVisible(v) {
    this.group.visible = v;
  }

  setShadows(v) {
    if (this.trees) this.trees.castShadow = v;
    if (this.rocks) this.rocks.castShadow = v;
  }

  dispose() {
    for (const mesh of [this.trees, this.rocks]) {
      if (!mesh) continue;
      this.group.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
    this.trees = null;
    this.rocks = null;
    this.built = false;
  }
}
