// HUD wiring: readouts, minimap, settings sliders and mode buttons.

export class UI {
  constructor(handlers = {}) {
    this.h = handlers;
    const $ = (id) => document.getElementById(id);
    this.$ = $;

    this.el = {
      mode: $('s-mode'),
      x: $('s-x'),
      z: $('s-z'),
      alt: $('s-alt'),
      spd: $('s-spd'),
      fps: $('s-fps'),
      chunks: $('s-chunks'),
      time: $('time'),
      timeVal: $('time-val'),
      fog: $('fog'),
      fogVal: $('fog-val'),
      clouds: $('clouds'),
      cloudsVal: $('clouds-val'),
      quality: $('quality'),
      qualityVal: $('quality-val'),
      seed: $('seed'),
      regen: $('regen'),
      minimap: $('minimap'),
      mmPeak: $('mm-peak'),
      hint: $('hint'),
      help: $('help'),
      loading: $('loading'),
      loadBar: $('load-bar'),
      loadLabel: $('load-label'),
      loadErr: $('load-err'),
      crosshair: $('crosshair'),
      modebar: document.querySelector('.modebar'),
      settings: $('settings'),
      minimapPanel: document.querySelector('.minimap'),
    };

    this.mapBase = document.createElement('canvas');
    this.mapBase.width = 256;
    this.mapBase.height = 256;
    this.mapCtx = this.mapBase.getContext('2d');
    this.mapCtx2 = this.el.minimap.getContext('2d');
    this.worldSize = 16384;
    this.mapReady = false;

    this.el.time.addEventListener('input', () => {
      const v = parseFloat(this.el.time.value);
      this.el.timeVal.textContent = this.fmtTime(v);
      this.h.onTime && this.h.onTime(v);
    });
    this.el.fog.addEventListener('input', () => {
      const v = parseInt(this.el.fog.value, 10);
      this.el.fogVal.textContent = String(v);
      this.h.onFog && this.h.onFog(v / 100);
    });
    this.el.clouds.addEventListener('input', () => {
      const v = parseInt(this.el.clouds.value, 10);
      this.el.cloudsVal.textContent = String(v);
      this.h.onClouds && this.h.onClouds(v / 100);
    });
    this.el.quality.addEventListener('change', () => {
      this.h.onQuality && this.h.onQuality(this.el.quality.value);
    });
    this.el.regen.addEventListener('click', () => this.h.onRegen && this.h.onRegen());

    this.el.modebar.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      this.h.onMode && this.h.onMode(btn.dataset.mode);
    });
  }

  fmtTime(h) {
    const hh = Math.floor(h) % 24;
    const mm = Math.floor((h % 1) * 60);
    return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
  }

  setProgress(v, label) {
    this.el.loadBar.style.width = Math.round(v * 100) + '%';
    if (label) this.el.loadLabel.textContent = label;
  }

  showError(msg) {
    this.el.loadErr.textContent = String(msg);
    this.el.loadLabel.textContent = 'Terrain generation failed';
  }

  hideLoading() {
    this.el.loading.classList.add('done');
    setTimeout(() => {
      this.el.loading.style.display = 'none';
    }, 800);
  }

  setSeed(seed) {
    this.el.seed.textContent = String(seed);
  }

  setMode(mode) {
    for (const b of this.el.modebar.querySelectorAll('button')) {
      b.classList.toggle('active', b.dataset.mode === mode);
    }
    this.el.mode.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
    this.el.crosshair.classList.toggle('hide', mode === 'orbit' || mode === 'tour');
  }

  setMinimap(data, size, worldSize) {
    this.worldSize = worldSize;
    this.mapBase.width = size;
    this.mapBase.height = size;
    const img = new ImageData(data, size, size);
    this.mapCtx.putImageData(img, 0, 0);
    this.mapReady = true;
  }

  setPeak(text) {
    this.el.mmPeak.textContent = text;
  }

  toggleHelp(force) {
    const hidden = this.el.help.classList.contains('hidden');
    const show = force === undefined ? hidden : force;
    this.el.help.classList.toggle('hidden', !show);
  }

  toggleMinimap() {
    const p = this.el.minimapPanel;
    p.style.display = p.style.display === 'none' ? '' : 'none';
  }

  update(info) {
    this.el.x.textContent = Math.round(info.x) + ' m';
    this.el.z.textContent = Math.round(info.z) + ' m';
    this.el.alt.textContent = Math.round(info.alt) + ' m';
    this.el.spd.textContent = Math.round(info.speed) + ' m/s';
    this.el.fps.textContent = String(info.fps);
    this.el.chunks.textContent = String(info.chunks);

    if (!this.mapReady) return;
    const c = this.mapCtx2;
    const W = this.el.minimap.width;
    c.drawImage(this.mapBase, 0, 0, W, W);

    const px = ((info.x + this.worldSize / 2) / this.worldSize) * W;
    const py = ((info.z + this.worldSize / 2) / this.worldSize) * W;

    c.save();
    c.translate(px, py);
    c.rotate(-info.yaw);
    c.beginPath();
    c.moveTo(0, -7);
    c.lineTo(5, 6);
    c.lineTo(0, 3);
    c.lineTo(-5, 6);
    c.closePath();
    c.fillStyle = '#ffd479';
    c.strokeStyle = 'rgba(0,0,0,0.75)';
    c.lineWidth = 1.5;
    c.fill();
    c.stroke();
    c.restore();

    c.strokeStyle = 'rgba(255,255,255,0.14)';
    c.lineWidth = 1;
    c.strokeRect(0.5, 0.5, W - 1, W - 1);
  }

  setTimeSlider(h) {
    this.el.time.value = String(h);
    this.el.timeVal.textContent = this.fmtTime(h);
  }

  setQualityLabel(text) {
    this.el.qualityVal.textContent = text;
  }
}
