/*
 * Terran — other players in the shared world
 */
import * as THREE from 'three';

function nameSprite(text, colorCss) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const dpr = 2;
  canvas.width = 256 * dpr;
  canvas.height = 64 * dpr;
  ctx.scale(dpr, dpr);
  ctx.fillStyle = 'rgba(8, 14, 22, 0.55)';
  ctx.beginPath();
  ctx.roundRect(4, 8, 248, 40, 10);
  ctx.fill();
  ctx.font = '600 22px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillStyle = colorCss;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.slice(0, 16), 128, 29);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(9, 2.25, 1);
  sprite.position.y = 3.4;
  return sprite;
}

export class RemotePlayers {
  constructor(scene) {
    this.scene = scene;
    this.players = new Map();
    this.bodyGeo = new THREE.CapsuleGeometry(0.55, 1.1, 4, 8);
    this.headGeo = new THREE.SphereGeometry(0.42, 10, 8);
  }

  add(id, data) {
    if (this.players.has(id)) return this.players.get(id);
    const color = new THREE.Color(data.color || '#ffb454');
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      this.bodyGeo,
      new THREE.MeshLambertMaterial({ color }),
    );
    body.position.y = 1.15;
    const head = new THREE.Mesh(
      this.headGeo,
      new THREE.MeshLambertMaterial({ color: 0xf0d9c0 }),
    );
    head.position.y = 2.25;
    group.add(body, head);
    group.add(nameSprite(data.name || 'explorer', data.color || '#ffb454'));

    const p = data.p || [0, 300, 0];
    group.position.set(p[0], p[1], p[2]);
    this.scene.add(group);

    const entry = {
      group,
      target: new THREE.Vector3(p[0], p[1], p[2]),
      yaw: data.yaw || 0,
      name: data.name,
    };
    this.players.set(id, entry);
    return entry;
  }

  remove(id) {
    const e = this.players.get(id);
    if (!e) return;
    this.scene.remove(e.group);
    e.group.traverse((o) => {
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
    this.players.delete(id);
  }

  update(players, dt) {
    const seen = new Set();
    for (const p of players) {
      seen.add(p.id);
      let e = this.players.get(p.id);
      if (!e) e = this.add(p.id, p);
      e.target.set(p.p[0], p.p[1], p.p[2]);
      e.yaw = p.yaw || 0;
      const k = 1 - Math.pow(0.0015, Math.max(dt, 0.001));
      e.group.position.lerp(e.target, k);
      let d = e.yaw - e.group.rotation.y;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      e.group.rotation.y += d * k;
    }
    for (const id of [...this.players.keys()]) {
      if (!seen.has(id)) this.remove(id);
    }
  }

  get count() { return this.players.size; }
}
