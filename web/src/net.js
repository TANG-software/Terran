/*
 * Terran — multiplayer client (WebSocket, same origin)
 * Shared world state + shared terrain sculpting.
 */

export class Net {
  constructor({ name, color, onWelcome, onSnapshot, onLeave, onEdit, onStatus }) {
    this.name = name;
    this.color = color;
    this.onWelcome = onWelcome;
    this.onSnapshot = onSnapshot;
    this.onLeave = onLeave;
    this.onEdit = onEdit;
    this.onStatus = onStatus;
    this.ws = null;
    this.id = null;
    this.connected = false;
    this.retry = 0;
    this.closed = false;
  }

  connect() {
    if (this.closed) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws`;
    this.onStatus?.('connecting');
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      this.onStatus?.('offline');
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.retry = 0;
      this.connected = true;
      this.send({ t: 'join', name: this.name, color: this.color });
      this.onStatus?.('online');
    };

    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      switch (msg.t) {
        case 'welcome':
          this.id = msg.id;
          this.onWelcome?.(msg);
          break;
        case 'snapshot':
          this.onSnapshot?.(msg.players || []);
          break;
        case 'leave':
          this.onLeave?.(msg.id);
          break;
        case 'edit':
          this.onEdit?.(msg);
          break;
        default:
          break;
      }
    };

    ws.onclose = () => {
      this.connected = false;
      this.onStatus?.('offline');
      if (this.closed) return;
      this.retry = Math.min(this.retry + 1, 6);
      setTimeout(() => this.connect(), 800 * this.retry);
    };

    ws.onerror = () => { /* onclose handles the retry */ };
  }

  send(obj) {
    if (!this.ws || this.ws.readyState !== 1) return;
    this.ws.send(JSON.stringify(obj));
  }

  sendState(state) {
    this.send({ t: 'state', p: state.p, yaw: state.yaw, pitch: state.pitch, mode: state.mode });
  }

  sendEdit(x, z, r, s) {
    this.send({ t: 'edit', x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, r, s: Math.round(s * 1000) / 1000 });
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}
