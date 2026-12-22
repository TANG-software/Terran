/*
 * Terran — HUD / overlay
 */

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.loading = $('loading');
    this.bar = $('load-bar');
    this.phase = $('load-phase');
    this.root = $('hud');
    this.fps = $('hud-fps');
    this.alt = $('hud-alt');
    this.pos = $('hud-pos');
    this.mode = $('hud-mode');
    this.players = $('hud-players');
    this.net = $('hud-net');
    this.toastEl = $('toast');
    this.stamp = $('stamp');
    this.crosshair = $('crosshair');
    this._toastTimer = 0;
  }

  progress(f, label) {
    if (this.bar) this.bar.style.width = `${Math.round(f * 100)}%`;
    if (label && this.phase) this.phase.textContent = label;
  }

  ready() {
    if (this.loading) {
      this.loading.classList.add('gone');
      setTimeout(() => this.loading?.remove(), 700);
    }
    if (this.root) this.root.hidden = false;
  }

  update(d) {
    if (this.fps) this.fps.textContent = d.fps.toFixed(0);
    if (this.alt) this.alt.textContent = `${d.alt.toFixed(0)} m`;
    if (this.pos) this.pos.textContent = `${d.x.toFixed(0)}, ${d.z.toFixed(0)}`;
    if (this.mode) this.mode.textContent = d.mode + (d.brush ? ' · brush' : '');
    if (this.players) this.players.textContent = String(d.players);
    if (this.net) {
      this.net.textContent = d.net;
      this.net.className = d.net === 'online' ? 'ok' : d.net === 'offline' ? 'bad' : 'warn';
    }
    if (this.crosshair) this.crosshair.hidden = !d.brush;
  }

  toast(msg, ms = 2200) {
    if (!this.toastEl) return;
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  setStamp(text) {
    if (this.stamp) this.stamp.textContent = text;
  }
}
