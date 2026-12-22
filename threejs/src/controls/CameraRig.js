// Multi-mode camera: orbit, fly, first-person walk, and a cinematic tour.
// Mouse, keyboard, touch and gamepad all drive the same rig.

import * as THREE from 'three';

const DEG = Math.PI / 180;

export class CameraRig {
  constructor(camera, dom, heightfield) {
    this.camera = camera;
    this.dom = dom;
    this.hf = heightfield;

    this.mode = 'orbit';
    this.yaw = -0.6;
    this.pitch = -0.32;
    this.position = new THREE.Vector3(0, 900, 2600);
    this.orbitTarget = new THREE.Vector3(0, 200, 0);
    this.orbitDistance = 3200;
    this.orbitYaw = 0.6;
    this.orbitPitch = 0.34;

    this.velocity = new THREE.Vector3();
    this.onGround = false;
    this.flySpeed = 90;
    this.walkSpeed = 6.2;
    this.sensitivity = 0.0022;
    this.keys = new Set();
    this.dragging = false;
    this.lookPointer = null;
    this.lastX = 0;
    this.lastY = 0;
    this.touchState = new Map();
    this.pinchStart = 0;
    this.gamepadIndex = null;
    this.tourTime = 0;
    this.tourCenter = new THREE.Vector3(0, 0, 0);
    this.tourRadius = 5200;
    this.tourHeight = 1600;
    this.enabled = true;
    this.bobPhase = 0;

    this._bind();
    this._applyImmediate();
  }

  // --------------------------------------------------------------- listeners
  _bind() {
    const dom = this.dom;
    this._onKeyDown = (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      this.keys.add(e.code);
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'KeyQ', 'KeyE'].includes(e.code)) e.preventDefault();
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onBlur = () => this.keys.clear();
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);

    this._onPointerDown = (e) => {
      if (e.pointerType === 'touch') {
        this.touchState.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.touchState.size === 2) {
          const [a, b] = [...this.touchState.values()];
          this.pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
        }
        return;
      }
      this.dragging = true;
      this.lookPointer = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      if ((this.mode === 'fly' || this.mode === 'walk') && dom.requestPointerLock) {
        try {
          dom.requestPointerLock();
        } catch (err) {
          /* ignore */
        }
      }
      dom.setPointerCapture?.(e.pointerId);
    };

    this._onPointerUp = (e) => {
      if (e.pointerType === 'touch') {
        this.touchState.delete(e.pointerId);
        this.pinchStart = 0;
        return;
      }
      this.dragging = false;
      this.lookPointer = null;
    };

    this._onPointerMove = (e) => {
      if (e.pointerType === 'touch') {
        const t = this.touchState.get(e.pointerId);
        if (!t) return;
        const dx = e.clientX - t.x;
        const dy = e.clientY - t.y;
        t.x = e.clientX;
        t.y = e.clientY;
        if (this.touchState.size === 2) {
          const [a, b] = [...this.touchState.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (this.pinchStart > 0) {
            const k = d / this.pinchStart;
            if (this.mode === 'orbit') this.orbitDistance = THREE.MathUtils.clamp(this.orbitDistance / k, 120, 14000);
            else this.flySpeed = THREE.MathUtils.clamp(this.flySpeed * k, 8, 900);
          }
          this.pinchStart = d;
        } else {
          this._look(dx * 1.35, dy * 1.35);
        }
        return;
      }
      if (document.pointerLockElement === this.dom) {
        this._look(e.movementX || 0, e.movementY || 0);
        return;
      }
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this._look(dx, dy);
    };

    this._onWheel = (e) => {
      e.preventDefault();
      const k = Math.exp(e.deltaY * 0.0012);
      if (this.mode === 'orbit') this.orbitDistance = THREE.MathUtils.clamp(this.orbitDistance * k, 60, 16000);
      else this.flySpeed = THREE.MathUtils.clamp(this.flySpeed / k, 8, 900);
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    window.addEventListener('pointermove', this._onPointerMove);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadIndex = e.gamepad.index;
    });
  }

  _look(dx, dy) {
    const s = this.sensitivity;
    if (this.mode === 'orbit') {
      this.orbitYaw -= dx * s;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * s, -0.15, 1.45);
    } else {
      this.yaw -= dx * s;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * s, -1.5, 1.5);
    }
  }

  // ------------------------------------------------------------------ modes
  setMode(mode) {
    if (mode === this.mode) return;
    const prev = this.mode;
    this.mode = mode;
    if (document.pointerLockElement === this.dom) document.exitPointerLock?.();

    if (mode === 'orbit') {
      this.orbitTarget.copy(this.position).addScaledVector(this._forward(), 900);
      this.orbitDistance = 2400;
      this.orbitPitch = 0.42;
    } else if (prev === 'orbit') {
      this.position.copy(this.camera.position);
      const dir = this.camera.getWorldDirection(new THREE.Vector3());
      this.yaw = Math.atan2(-dir.x, -dir.z);
      this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    }
    if (mode === 'walk') {
      const g = this.hf.heightAt(this.position.x, this.position.z);
      this.position.y = Math.max(g, this.hf.waterAt(this.position.x, this.position.z)) + 1.75;
      this.velocity.set(0, 0, 0);
      this.pitch = THREE.MathUtils.clamp(this.pitch, -0.9, 0.6);
    }
    if (mode === 'tour') {
      this.tourTime = 0;
    }
  }

  teleport(x, z, heightOffset = 0) {
    const g = this.hf.heightAt(x, z);
    this.position.set(x, g + heightOffset + 2, z);
    if (this.mode === 'orbit') {
      this.orbitTarget.set(x, g, z);
      this.orbitDistance = 1500;
    }
    this._applyImmediate();
  }

  _forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  _applyImmediate() {
    if (this.mode === 'orbit') {
      const cp = Math.cos(this.orbitPitch);
      this.camera.position.set(
        this.orbitTarget.x + Math.sin(this.orbitYaw) * this.orbitDistance * cp,
        this.orbitTarget.y + Math.sin(this.orbitPitch) * this.orbitDistance,
        this.orbitTarget.z + Math.cos(this.orbitYaw) * this.orbitDistance * cp
      );
      this.camera.lookAt(this.orbitTarget);
    } else {
      this.camera.position.copy(this.position);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    }
  }

  // ----------------------------------------------------------------- update
  update(dt) {
    if (!this.enabled) return;
    const keys = this.keys;
    let mx = 0;
    let mz = 0;
    let up = 0;
    let sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');

    if (keys.has('KeyW') || keys.has('ArrowUp')) mz += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) mz -= 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;

    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let gpad = null;
    for (const p of pads) if (p && p.connected) { gpad = p; break; }
    if (gpad) {
      const dz = Math.abs(gpad.axes[1] || 0) > 0.14 ? -(gpad.axes[1] || 0) : 0;
      const dxa = Math.abs(gpad.axes[0] || 0) > 0.14 ? gpad.axes[0] || 0 : 0;
      mz += dz;
      mx += dxa;
      const rx = Math.abs(gpad.axes[2] || 0) > 0.16 ? gpad.axes[2] : 0;
      const ry = Math.abs(gpad.axes[3] || 0) > 0.16 ? gpad.axes[3] : 0;
      if (rx || ry) this._look(rx * dt * 260, ry * dt * 260);
      if (gpad.buttons[0]?.pressed) up += 1;
      if (gpad.buttons[1]?.pressed) up -= 1;
      if (gpad.buttons[7]?.pressed || gpad.buttons[5]?.pressed) sprint = true;
    }

    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }

    if (this.mode === 'orbit') {
      this.orbitYaw += mx * dt * 0.55;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch - mz * dt * 0.5, -0.15, 1.45);
      if (keys.has('KeyQ')) this.orbitDistance = Math.max(60, this.orbitDistance * (1 - dt * 0.8));
      if (keys.has('KeyE')) this.orbitDistance = Math.min(16000, this.orbitDistance * (1 + dt * 0.8));
      const cp = Math.cos(this.orbitPitch);
      const cam = this.camera.position;
      cam.set(
        this.orbitTarget.x + Math.sin(this.orbitYaw) * this.orbitDistance * cp,
        this.orbitTarget.y + Math.sin(this.orbitPitch) * this.orbitDistance,
        this.orbitTarget.z + Math.cos(this.orbitYaw) * this.orbitDistance * cp
      );
      const ground = this.hf.heightAt(cam.x, cam.z) + 12;
      if (cam.y < ground) cam.y = ground;
      this.camera.lookAt(this.orbitTarget);
    } else if (this.mode === 'fly') {
      const speed = this.flySpeed * (sprint ? 4 : 1);
      const fwd = this._forward(new THREE.Vector3());
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.position.addScaledVector(fwd, mz * speed * dt);
      this.position.addScaledVector(right, mx * speed * dt);
      if (keys.has('KeyE') || keys.has('Space')) up += 1;
      if (keys.has('KeyQ') || keys.has('ControlLeft')) up -= 1;
      this.position.y += up * speed * dt;
      const ground = Math.max(this.hf.heightAt(this.position.x, this.position.z), this.hf.waterAt(this.position.x, this.position.z)) + 2.5;
      if (this.position.y < ground) this.position.y = ground;
      this.position.x = THREE.MathUtils.clamp(this.position.x, -this.hf.half + 40, this.hf.half - 40);
      this.position.z = THREE.MathUtils.clamp(this.position.z, -this.hf.half + 40, this.hf.half - 40);
      this.camera.position.copy(this.position);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    } else if (this.mode === 'walk') {
      const speed = this.walkSpeed * (sprint ? 2.6 : 1);
      const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const accel = new THREE.Vector3().addScaledVector(fwd, mz * speed).addScaledVector(right, mx * speed);
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, accel.x, Math.min(1, dt * 12));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, accel.z, Math.min(1, dt * 12));
      this.velocity.y -= 26 * dt;

      this.position.x += this.velocity.x * dt;
      this.position.z += this.velocity.z * dt;
      this.position.y += this.velocity.y * dt;

      const ground = Math.max(
        this.hf.heightAt(this.position.x, this.position.z),
        this.hf.waterAt(this.position.x, this.position.z)
      ) + 1.75;
      if (this.position.y <= ground) {
        this.position.y = ground;
        this.velocity.y = 0;
        this.onGround = true;
        if (keys.has('Space')) {
          this.velocity.y = 8.5;
          this.onGround = false;
        }
      } else {
        this.onGround = false;
      }

      const moving = Math.hypot(this.velocity.x, this.velocity.z);
      this.bobPhase += dt * moving * 1.5;
      const bob = this.onGround ? Math.sin(this.bobPhase) * Math.min(moving * 0.012, 0.09) : 0;
      this.camera.position.set(this.position.x, this.position.y + bob, this.position.z);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    } else if (this.mode === 'tour') {
      this.tourTime += dt;
      const t = this.tourTime * 0.035;
      const r = this.tourRadius * (0.85 + 0.15 * Math.sin(t * 0.7));
      const x = Math.cos(t) * r;
      const z = Math.sin(t) * r;
      const ground = this.hf.heightAt(x, z);
      const y = Math.max(ground + 420, this.tourHeight + Math.sin(t * 1.7) * 260);
      this.camera.position.set(x, y, z);
      this.camera.lookAt(0, this.hf.heightAt(0, 0) + 120, 0);
      this.position.copy(this.camera.position);
      const dir = this.camera.getWorldDirection(new THREE.Vector3());
      this.yaw = Math.atan2(-dir.x, -dir.z);
      this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    }
  }

  get speedLabel() {
    if (this.mode === 'walk') return `${(this.keys.has('ShiftLeft') ? this.walkSpeed * 2.6 : this.walkSpeed).toFixed(1)} m/s`;
    if (this.mode === 'fly') return `${this.flySpeed.toFixed(0)} m/s`;
    if (this.mode === 'orbit') return `${this.orbitDistance.toFixed(0)} m`;
    return 'cinematic';
  }
}
