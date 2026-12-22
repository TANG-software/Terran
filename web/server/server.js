/*
 * Terran — world server
 * Serves the client and runs the shared-world WebSocket:
 *   - presence: everyone sees everyone
 *   - shared terrain sculpting, persisted to server/data/edits.jsonl
 *
 *   node server/server.js            -> http://localhost:8080
 *   PORT=3000 node server/server.js
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(__dirname, 'data');
const EDIT_FILE = path.join(DATA_DIR, 'edits.jsonl');
const PORT = Number(process.env.PORT || 8080);
const MAX_EDITS = 6000;
const TICK_MS = 66; // ~15 snapshots per second

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
};

/* ---------------------------------------------------------- static files */

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  let rel = url === '/' ? '/index.html' : url;
  const file = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'content-length': st.size,
    });
    fs.createReadStream(file).pipe(res);
  });
});

/* ------------------------------------------------------------- edit log */

fs.mkdirSync(DATA_DIR, { recursive: true });
let edits = [];
if (fs.existsSync(EDIT_FILE)) {
  const lines = fs.readFileSync(EDIT_FILE, 'utf8').split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (Array.isArray(e) && e.length === 4) edits.push(e);
    } catch { /* skip a damaged line */ }
  }
  if (edits.length > MAX_EDITS) edits = edits.slice(-MAX_EDITS);
}
console.log(`[terran] ${edits.length} persisted terrain edits`);

function persistEdit(e) {
  fs.appendFile(EDIT_FILE, JSON.stringify(e) + '\n', (err) => {
    if (err) console.error('[terran] could not append edit:', err.message);
  });
}

/* -------------------------------------------------------------- websocket */

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const players = new Map();
let nextId = 1;

const num = (v) => typeof v === 'number' && Number.isFinite(v);

function broadcast(msg, exceptId) {
  const data = JSON.stringify(msg);
  for (const [id, p] of players) {
    if (id === exceptId) continue;
    if (p.ws.readyState === 1) p.ws.send(data);
  }
}

function publicPlayer(p) {
  return { id: p.id, name: p.name, color: p.color, p: p.p, yaw: p.yaw, pitch: p.pitch, mode: p.mode };
}

wss.on('connection', (ws, req) => {
  const id = `p${nextId++}`;
  const player = {
    id,
    ws,
    name: `explorer-${id}`,
    color: '#ffb454',
    p: [0, 320, 900],
    yaw: 0,
    pitch: 0,
    mode: 'fly',
    alive: true,
  };
  players.set(id, player);

  ws.send(JSON.stringify({
    t: 'welcome',
    id,
    seed: 20261222,
    edits,
    players: [...players.values()].map(publicPlayer),
  }));

  broadcast({ t: 'snapshot', players: [...players.values()].map(publicPlayer) });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    if (msg.t === 'join') {
      if (typeof msg.name === 'string') player.name = msg.name.slice(0, 16).replace(/[^\w \-]/g, '');
      if (typeof msg.color === 'string' && /^#[0-9a-f]{6}$/i.test(msg.color)) player.color = msg.color;
      broadcast({ t: 'snapshot', players: [...players.values()].map(publicPlayer) });
      console.log(`[terran] ${player.name} (${id}) joined — ${players.size} online`);
      return;
    }

    if (msg.t === 'state') {
      if (!Array.isArray(msg.p) || msg.p.length !== 3 || !msg.p.every(num)) return;
      player.p = msg.p.map((v) => Math.round(v * 10) / 10);
      player.yaw = num(msg.yaw) ? msg.yaw : player.yaw;
      player.pitch = num(msg.pitch) ? msg.pitch : player.pitch;
      player.mode = msg.mode === 'walk' ? 'walk' : 'fly';
      return;
    }

    if (msg.t === 'edit') {
      const { x, z, r, s } = msg;
      if (!num(x) || !num(z) || !num(r) || !num(s)) return;
      if (Math.abs(x) > 8000 || Math.abs(z) > 8000) return;
      const edit = [
        Math.round(x * 10) / 10,
        Math.round(z * 10) / 10,
        Math.max(5, Math.min(220, Math.round(r))),
        Math.max(-12, Math.min(12, s)),
      ];
      edits.push(edit);
      if (edits.length > MAX_EDITS) edits = edits.slice(-MAX_EDITS);
      persistEdit(edit);
      broadcast({ t: 'edit', x: edit[0], z: edit[1], r: edit[2], s: edit[3], by: id }, id);
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ t: 'leave', id });
    console.log(`[terran] ${player.name} (${id}) left — ${players.size} online`);
  });

  ws.on('error', () => { /* close handler cleans up */ });
});

setInterval(() => {
  if (players.size === 0) return;
  broadcast({ t: 'snapshot', players: [...players.values()].map(publicPlayer) });
}, TICK_MS);

server.listen(PORT, () => {
  console.log(`[terran] world server on http://localhost:${PORT}`);
  console.log('[terran] open the same URL on your phone (same Wi-Fi) to walk the same world');
});
