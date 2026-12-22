/*
 * Terran — player: free-fly and on-foot modes, keyboard + touch
 */
import * as THREE from 'three';
import { heightAt } from './world/worldgen.js';

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _move = new THREE.Vector3();

export class Player {
  constructor({ camera, world, dom, mobile = false }) {
    this.camera = camera;
    this.world = world;
    this.dom = dom;
    this.mobile = mobile;

    const startX = (Math.random() - 0.5) * 120, startZ = 3200 + (Math.random() - 0.5) * 120;
    this.pos = new THREE.Vector3(startX, heightAt(world, startX, startZ) + 330, startZ);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = -0.02;
    this.mode = 'fly';
    this.brushMode = false;
    this.vy = 0;
    this.grounded = false;

    this.keys = new Set();
    this.stick = { x: 0, y: 0 };
    this.touchVert = 0;
    this.lookTouchId = null;
    this.lookPrev = { x: 0, y: 0 };
    this.stickTouchId = null;
    this.stickCenter = { x: 0, y: 0 };

    this._bindKeyboard();
    this._bindMouse();
    if (mobile) this._bindTouch();
    this.syncCamera();
  }

  /* ------------------------------------------------------------ input */

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      this.keys.add(e.code);
      if (['Space', 'ShiftLeft', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
      if (e.code === 'KeyF') this.toggleMode();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  _bindMouse() {
    const dom = this.dom;
    dom.addEventListener('click', () => {
      if (this.brushMode) return; // sculpting uses the mouse, not the camera
      if (!this.mobile && document.pointerLockElement !== dom) dom.requestPointerLock?.();
    });
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== dom) return;
      this.look(e.movementX, e.movementY);
    });
  }

  _bindTouch() {
    const dom = this.dom;
    const stickEl = document.getElementById('stick');
    const knob = document.getElementById('stick-knob');

    dom.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) {
        if (this.lookTouchId === null && t.clientX > window.innerWidth * 0.45) {
          this.lookTouchId = t.identifier;
          this.lookPrev.x = t.clientX;
          this.lookPrev.y = t.clientY;
        }
      }
    }, { passive: true });

    dom.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== this.lookTouchId) continue;
        this.look((t.clientX - this.lookPrev.x) * 1.6, (t.clientY - this.lookPrev.y) * 1.6);
        this.lookPrev.x = t.clientX;
        this.lookPrev.y = t.clientY;
      }
    }, { passive: true });

    const endLook = (e) => {
      for (const t of e.changedTouches) if (t.identifier === this.lookTouchId) this.lookTouchId = null;
    };
    dom.addEventListener('touchend', endLook, { passive: true });
    dom.addEventListener('touchcancel', endLook, { passive: true });

    if (!stickEl) return;
    const radius = 52;
    const moveStick = (t) => {
      let dx = t.clientX - this.stickCenter.x;
      let dy = t.clientY - this.stickCenter.y;
      const len = Math.hypot(dx, dy);
      if (len > radius) { dx = (dx / len) * radius; dy = (dy / len) * radius; }
      this.stick.x = dx / radius;
      this.stick.y = dy / radius;
      if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };

    stickEl.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      const r = stickEl.getBoundingClientRect();
      this.stickCenter.x = r.left + r.width / 2;
      this.stickCenter.y = r.top + r.height / 2;
      this.stickTouchId = t.identifier;
      moveStick(t);
      e.preventDefault();
    }, { passive: false });

    stickEl.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) if (t.identifier === this.stickTouchId) moveStick(t);
      e.preventDefault();
    }, { passive: false });

    const endStick = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== this.stickTouchId) continue;
        this.stickTouchId = null;
        this.stick.x = 0; this.stick.y = 0;
        if (knob) knob.style.transform = 'translate(0px, 0px)';
      }
    };
    stickEl.addEventListener('touchend', endStick, { passive: true });
    stickEl.addEventListener('touchcancel', endStick, { passive: true });
  }

  look(dx, dy) {
    const sens = 0.0024;
    this.yaw -= dx * sens;
    this.pitch -= dy * sens;
    this.pitch = Math.max(-1.52, Math.min(1.52, this.pitch));
  }

  toggleMode() {
    this.mode = this.mode === 'fly' ? 'walk' : 'fly';
    if (this.mode === 'walk') {
      this.pos.y = heightAt(this.world, this.pos.x, this.pos.z) + 1.75;
      this.vy = 0;
    }
    return this.mode;
  }

  /* ----------------------------------------------------------- update */

  update(dt) {
    const k = this.keys;
    let mx = this.stick.x;
    let my = this.stick.y;
    if (k.has('KeyW') || k.has('ArrowUp')) my -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) my += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) mx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) mx += 1;

    const boost = k.has('ShiftLeft') || k.has('ShiftRight') ? 3.6 : 1;

    _fwd.set(0, 0, -1).applyAxisAngle(_up, this.yaw);
    _right.set(1, 0, 0).applyAxisAngle(_up, this.yaw);

    if (this.mode === 'fly') {
      const speed = 70 * boost;
      _move.set(0, 0, 0);
      _move.addScaledVector(_fwd, -my);
      _move.addScaledVector(_right, mx);
      if (this.mobile) _move.y += this.touchVert * -1;
      if (k.has('Space')) _move.y += 1;
      if (k.has('KeyC') || k.has('ControlLeft')) _move.y -= 1;
      if (_move.lengthSq() > 0) _move.normalize();

      const pitchLift = Math.sin(this.pitch) * -my;
      _move.y += pitchLift * 1.0;

      this.vel.lerp(_move.multiplyScalar(speed), 1 - Math.pow(0.0016, dt));
      this.pos.addScaledVector(this.vel, dt);
    } else {
      const speed = 11 * boost;
      _move.set(0, 0, 0);
      _move.addScaledVector(_fwd, -my);
      _move.addScaledVector(_right, mx);
      _move.y = 0;
      if (_move.lengthSq() > 0) _move.normalize();
      this.vel.lerp(_move.multiplyScalar(speed), 1 - Math.pow(0.0009, dt));
      this.pos.addScaledVector(this.vel, dt);

      const ground = heightAt(this.world, this.pos.x, this.pos.z) + 1.75;
      const jump = k.has('Space') || (this.mobile && this.touchVert < -0.4);
      if (this.pos.y <= ground + 0.05) {
        this.grounded = true;
        this.vy = jump ? 9.5 : 0;
        this.pos.y = ground;
      } else {
        this.grounded = false;
        this.vy -= 26 * dt;
      }
      this.pos.y += this.vy * dt;
      if (this.pos.y < ground) { this.pos.y = ground; this.vy = 0; this.grounded = true; }
    }

    // keep the player inside the world box
    const lim = this.world.size / 2 - 40;
    this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
    this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
    this.pos.y = Math.max(this.pos.y, heightAt(this.world, this.pos.x, this.pos.z) + 1.2);
    this.pos.y = Math.min(this.pos.y, 3200);

    this.syncCamera();
  }

  syncCamera() {
    this.camera.position.copy(this.pos);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  getState() {
    return {
      p: [Math.round(this.pos.x * 10) / 10, Math.round(this.pos.y * 10) / 10, Math.round(this.pos.z * 10) / 10],
      yaw: Math.round(this.yaw * 100) / 100,
      pitch: Math.round(this.pitch * 100) / 100,
      mode: this.mode,
    };
  }

  teleport(x, y, z) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.syncCamera();
  }
}
