// DOM overlay: loader, stats, control panel, minimap.

export class HUD {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.$ = (id) => document.getElementById(id);
    this.loader = this.$('loader');
    this.loaderBar = this.$('loader-bar');
    this.loaderLabel = this.$('loader-label');
    this.panel = this.$('panel');
    this.toastEl = this.$('toast');
    this.busyEl = this.$('busy');
    this.minimap = this.$('minimap');
    this.ctx = this.minimap ? this.minimap.getContext('2d') : null;
    this.mapImage = null;
    this.half = 8192;
    this.worldSize = 16384;
    this._bind();
  }

  nextFrame() {
    return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  }

  _bind() {
    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onMode?.(btn.dataset.mode));
    });
    document.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onView?.(btn.dataset.preset));
    });
    document.querySelectorAll('[data-tp]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onTeleport?.(btn.dataset.tp));
    });
    const quality = this.$('quality');
    quality?.addEventListener('change', () => this.cb.onQuality?.(quality.value));

    const elev = this.$('sun-elev');
    const az = this.$('sun-az');
    const apply = () => this.cb.onSun?.(parseFloat(elev.value), parseFloat(az.value));
    elev?.addEventListener('input', apply);
    az?.addEventListener('input', apply);
    this.$('sun-elev-val') && (this.$('sun-elev-val').textContent = elev.value + '°');

    document.querySelectorAll('[data-toggle]').forEach((el) => {
      el.addEventListener('change', () => this.cb.onToggle?.(el.dataset.toggle, el.checked));
    });

    this.$('collapse')?.addEventListener('click', () => this.panel.classList.toggle('collapsed'));

    window.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.code === 'KeyH') this.panel.classList.toggle('hidden');
      const modes = { Digit1: 'orbit', Digit2: 'fly', Digit3: 'walk', Digit4: 'tour' };
      if (modes[e.code]) this.cb.onMode?.(modes[e.code]);
    });
  }

  setProgress(p, label) {
    if (this.loaderBar) this.loaderBar.style.width = `${Math.round(p * 100)}%`;
    if (label && this.loaderLabel) this.loaderLabel.textContent = label;
  }

  ready() {
    if (!this.loader) return;
    this.loader.classList.add('done');
    setTimeout(() => {
      this.loader.style.display = 'none';
    }, 900);
    this.toast('World ready — drag to look around');
  }

  setBusy(v) {
    if (this.busyEl) this.busyEl.classList.toggle('show', !!v);
  }

  toast(msg) {
    if (!this.toastEl) return;
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 2200);
  }

  setMode(mode) {
    document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  }

  setMinimap(img) {
    this.mapImage = img;
  }

  bindLandmarks(landmarks) {
    this.landmarks = landmarks;
  }

  update(s) {
    const set = (id, v) => {
      const el = this.$(id);
      if (el) el.textContent = v;
    };
    set('fps', s.fps.toFixed(0));
    set('chunks', s.chunks);
    set('tris', (s.triangles / 1000).toFixed(0) + 'k');
    set('calls', s.calls);
    set('alt', Math.round(s.altitude));
    set('pos', `${Math.round(s.x)}, ${Math.round(s.z)}`);
    set('speed', s.speed);
    const m = this.$('mode-label');
    if (m) m.textContent = s.mode;
  }

  drawMinimap(camera, rig) {
    const ctx = this.ctx;
    if (!ctx) return;
    const S = this.minimap.width;
    if (this.mapImage) {
      ctx.drawImage(this.mapImage, 0, 0, S, S);
    } else {
      ctx.fillStyle = '#10161a';
      ctx.fillRect(0, 0, S, S);
    }

    const toMap = (x, z) => [((x + this.half) / this.worldSize) * S, ((z + this.half) / this.worldSize) * S];
    const [cx, cy] = toMap(camera.position.x, camera.position.z);

    const e = camera.matrixWorld.elements;
    const fx = -e[8];
    const fz = -e[10];
    const ang = Math.atan2(fz, fx);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const grad = ctx.createLinearGradient(0, 0, 34, 0);
    grad.addColorStop(0, 'rgba(120, 220, 255, 0.55)');
    grad.addColorStop(1, 'rgba(120, 220, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 34, -0.42, 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#eaf6ff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (this.landmarks) {
      for (const [key, lm] of Object.entries(this.landmarks)) {
        const [lx, ly] = toMap(lm.x, lm.z);
        ctx.beginPath();
        ctx.arc(lx, ly, 2, 0, Math.PI * 2);
        ctx.fillStyle = key === 'peak' ? '#ffd166' : key === 'lake' ? '#63c8ff' : '#9fe870';
        ctx.fill();
      }
    }

    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText('N', S - 14, 14);
  }
}
