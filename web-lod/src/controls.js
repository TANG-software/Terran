// Camera rig with four control schemes: walk, fly, orbit and cinematic tour.

import * as THREE from 'three';
import { clamp } from './noise.js';

const EYE = 1.75;
const WORLD_LIMIT = 8100;

export class Controls {
  constructor(camera, dom, terrain, opts = {}) {
    this.camera = camera;
    this.dom = dom;
    this.terrain = terrain;
    this.mode = 'fly';

    this.yaw = 0;
    this.pitch = -0.08;
    this.keys = new Set();
    this.vel = new THREE.Vector3();
    this.vy = 0;
    this.onGround = false;
    this.walkSpeed = 6.5;
    this.flySpeed = 90;
    this.sensitivity = 0.0022;

    this.locked = false;
    this.dragging = false;
    this.lastPointer = { x: 0, y: 0 };

    this.orbitTarget = new THREE.Vector3(0, 0, 0);
    this.orbitDist = 1500;
    this.orbitYaw = 0.7;
    this.orbitPitch = 0.5;
    this.orbitAuto = true;

    this.tourT = 0;
    this.tourCurve = null;
    this.tourLook = new THREE.Vector3();

    this.touchMove = { x: 0, y: 0 };
    this.joyEl = opts.joystick || null;

    this.camera.rotation.order = 'YXZ';
    this._bind();
    this.buildTour();
  }

  buildTour() {
    const f = this.terrain.field;
    const R = f.half * 0.7;
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const x = Math.cos(a) * R * (0.55 + 0.4 * Math.sin(a * 2.1));
      const z = Math.sin(a) * R * (0.55 + 0.4 * Math.cos(a * 2.7));
      const y = Math.max(f.sample(x, z), 40) + 260 + 160 * Math.sin(a * 2.3);
      pts.push(new THREE.Vector3(x, y, z));
    }
    this.tourCurve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
  }

  _bind() {
    const dom = this.dom;

    this._onKeyDown = (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    this._onMouseMove = (e) => {
      if (this.locked) {
        this.yaw -= e.movementX * this.sensitivity;
        this.pitch -= e.movementY * this.sensitivity;
        this.pitch = clamp(this.pitch, -1.52, 1.52);
      } else if (this.dragging) {
        const dx = e.clientX - this.lastPointer.x;
        const dy = e.clientY - this.lastPointer.y;
        this.lastPointer.x = e.clientX;
        this.lastPointer.y = e.clientY;
        if (this.mode === 'orbit') {
          this.orbitYaw -= dx * 0.005;
          this.orbitPitch = clamp(this.orbitPitch + dy * 0.004, 0.02, 1.45);
        } else {
          this.yaw -= dx * this.sensitivity;
          this.pitch = clamp(this.pitch - dy * this.sensitivity, -1.52, 1.52);
        }
      }
    };
    window.addEventListener('mousemove', this._onMouseMove);

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      if ((this.mode === 'walk' || this.mode === 'fly') && !this.locked) {
        if (dom.requestPointerLock) dom.requestPointerLock();
        return;
      }
      this.dragging = true;
      this.lastPointer.x = e.clientX;
      this.lastPointer.y = e.clientY;
    };
    dom.addEventListener('pointerdown', this._onPointerDown);

    this._onPointerUp = () => {
      this.dragging = false;
    };
    window.addEventListener('pointerup', this._onPointerUp);

    this._onLockChange = () => {
      this.locked = document.pointerLockElement === dom;
    };
    document.addEventListener('pointerlockchange', this._onLockChange);

    this._onWheel = (e) => {
      e.preventDefault();
      if (this.mode === 'orbit') {
        this.orbitDist = clamp(this.orbitDist * Math.exp(e.deltaY * 0.0012), 60, 9000);
      } else if (this.mode === 'fly') {
        this.flySpeed = clamp(this.flySpeed * Math.exp(-e.deltaY * 0.0012), 4, 1500);
      }
    };
    dom.addEventListener('wheel', this._onWheel, { passive: false });

    // --- touch: drag on the canvas looks around, joystick element moves ---
    let lookId = null;
    let lookX = 0;
    let lookY = 0;
    dom.addEventListener(
      'touchstart',
      (e) => {
        const t = e.changedTouches[0];
        if (lookId === null) {
          lookId = t.identifier;
          lookX = t.clientX;
          lookY = t.clientY;
        }
      },
      { passive: true }
    );
    dom.addEventListener(
      'touchmove',
      (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === lookId) {
            const dx = t.clientX - lookX;
            const dy = t.clientY - lookY;
            lookX = t.clientX;
            lookY = t.clientY;
            if (this.mode === 'orbit') {
              this.orbitYaw -= dx * 0.006;
              this.orbitPitch = clamp(this.orbitPitch + dy * 0.005, 0.02, 1.45);
            } else {
              this.yaw -= dx * 0.005;
              this.pitch = clamp(this.pitch - dy * 0.005, -1.52, 1.52);
            }
          }
        }
      },
      { passive: true }
    );
    dom.addEventListener(
      'touchend',
      (e) => {
        for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null;
      },
      { passive: true }
    );

    if (this.joyEl) this._bindJoystick(this.joyEl);
  }

  _bindJoystick(el) {
    const knob = el.querySelector('.joy-knob');
    let id = null;
    const radius = 52;

    const move = (t) => {
      const r = el.getBoundingClientRect();
      let dx = t.clientX - (r.left + r.width / 2);
      let dy = t.clientY - (r.top + r.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > radius) {
        dx = (dx / len) * radius;
        dy = (dy / len) * radius;
      }
      this.touchMove.x = dx / radius;
      this.touchMove.y = dy / radius;
      if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };

    el.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      id = t.identifier;
      move(t);
      e.preventDefault();
    }, { passive: false });

    el.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) if (t.identifier === id) move(t);
      e.preventDefault();
    }, { passive: false });

    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === id) {
          id = null;
          this.touchMove.x = 0;
          this.touchMove.y = 0;
          if (knob) knob.style.transform = 'translate(0px, 0px)';
        }
      }
    };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
  }

  setMode(mode) {
    this.mode = mode;
    const p = this.camera.position;
    if (mode === 'walk') {
      p.y = this.terrain.heightAt(p.x, p.z, 0.95) + EYE;
      this.vy = 0;
      this.onGround = true;
      this.vel.set(0, 0, 0);
      if (!this.locked && this.dom.requestPointerLock) this.dom.requestPointerLock();
    } else if (mode === 'orbit') {
      this.orbitTarget.set(p.x, this.terrain.heightAt(p.x, p.z, 0.9), p.z);
      this.orbitDist = 1500;
      this.orbitYaw = this.yaw + Math.PI;
      this.orbitPitch = 0.5;
      if (this.locked && document.exitPointerLock) document.exitPointerLock();
    } else if (mode === 'tour') {
      this.tourT = 0;
      if (this.locked && document.exitPointerLock) document.exitPointerLock();
    } else {
      if (this.locked && document.exitPointerLock) document.exitPointerLock();
    }
  }

  teleport(x, z, height = 60) {
    const y = this.terrain.heightAt(x, z, 0.95) + height;
    this.camera.position.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.vy = 0;
  }

  update(dt) {
    dt = Math.min(dt, 0.05);
    if (this.mode === 'walk') this._walk(dt);
    else if (this.mode === 'fly') this._fly(dt);
    else if (this.mode === 'orbit') this._orbit(dt);
    else this._tour(dt);
  }

  _forwardFlat() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  _rightFlat() {
    return new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  _walk(dt) {
    const fwd = this._forwardFlat();
    const right = this._rightFlat();
    let ix = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0) + this.touchMove.x;
    let iz = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0) - this.touchMove.y;
    const len = Math.hypot(ix, iz);
    if (len > 1) {
      ix /= len;
      iz /= len;
    }
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const target = this.walkSpeed * (sprint ? 3.1 : 1);
    const wish = new THREE.Vector3().addScaledVector(fwd, iz).addScaledVector(right, ix).multiplyScalar(target);
    const k = 1 - Math.exp(-dt * 12);
    this.vel.x += (wish.x - this.vel.x) * k;
    this.vel.z += (wish.z - this.vel.z) * k;

    const p = this.camera.position;
    p.x = clamp(p.x + this.vel.x * dt, -WORLD_LIMIT, WORLD_LIMIT);
    p.z = clamp(p.z + this.vel.z * dt, -WORLD_LIMIT, WORLD_LIMIT);

    const ground = this.terrain.heightAt(p.x, p.z, 0.95) + EYE;
    if (this.keys.has('Space') && this.onGround) {
      this.vy = 9.5;
      this.onGround = false;
    }
    this.vy -= 24 * dt;
    p.y += this.vy * dt;
    if (p.y <= ground) {
      p.y = ground;
      this.vy = 0;
      this.onGround = true;
    }
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  _fly(dt) {
    const cp = Math.cos(this.pitch);
    const dir = new THREE.Vector3(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    const right = this._rightFlat();

    const wish = new THREE.Vector3();
    if (this.keys.has('KeyW')) wish.add(dir);
    if (this.keys.has('KeyS')) wish.sub(dir);
    if (this.keys.has('KeyD')) wish.add(right);
    if (this.keys.has('KeyA')) wish.sub(right);
    if (this.keys.has('Space') || this.keys.has('KeyE')) wish.y += 1;
    if (this.keys.has('KeyC') || this.keys.has('KeyQ')) wish.y -= 1;
    if (this.touchMove.x || this.touchMove.y) {
      wish.addScaledVector(dir, -this.touchMove.y).addScaledVector(right, this.touchMove.x);
    }

    let mult = 1;
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) mult = 4.5;
    if (this.keys.has('ControlLeft') || this.keys.has('ControlRight')) mult = 0.22;

    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(this.flySpeed * mult);

    const k = 1 - Math.exp(-dt * 5);
    this.vel.lerp(wish, k);

    const p = this.camera.position;
    p.addScaledVector(this.vel, dt);
    p.x = clamp(p.x, -WORLD_LIMIT, WORLD_LIMIT);
    p.z = clamp(p.z, -WORLD_LIMIT, WORLD_LIMIT);
    const ground = this.terrain.heightAt(p.x, p.z, 0.9) + 2.5;
    if (p.y < ground) p.y = ground;
    p.y = Math.min(p.y, 8000);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  _orbit(dt) {
    if (this.orbitAuto) this.orbitYaw += dt * 0.07;
    const t = this.orbitTarget;
    const d = this.orbitDist;
    const cp = Math.cos(this.orbitPitch);
    this.camera.position.set(
      t.x + Math.sin(this.orbitYaw) * cp * d,
      t.y + Math.sin(this.orbitPitch) * d,
      t.z + Math.cos(this.orbitYaw) * cp * d
    );
    this.camera.lookAt(t);
  }

  _tour(dt) {
    this.tourT = (this.tourT + dt * 0.0075) % 1;
    const p = this.tourCurve.getPointAt(this.tourT);
    const ahead = this.tourCurve.getPointAt((this.tourT + 0.015) % 1);
    const ground = this.terrain.heightAt(p.x, p.z, 0.9);
    p.y = Math.max(p.y, ground + 140);
    this.camera.position.copy(p);
    this.tourLook.lerp(ahead, 1 - Math.exp(-dt * 2.2));
    this.camera.lookAt(this.tourLook);
  }
}
