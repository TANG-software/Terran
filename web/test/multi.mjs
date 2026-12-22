/*
 * Two-client check: presence, shared terrain sculpting, server persistence.
 *   node test/multi.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire('/usr/lib/node_modules/');
const puppeteer = require('puppeteer-core');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const PORT = 8096;
const EDIT_FILE = path.join(root, 'server/data/edits.jsonl');

try { fs.unlinkSync(EDIT_FILE); } catch { /* fresh run */ }

const server = spawn(process.execPath, ['server/server.js'], {
  cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => process.stdout.write(`[srv] ${d}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(700);

const browser = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/local/bin/chromium',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader',
         '--use-gl=angle', '--use-angle=swiftshader', '--window-size=1000,640'],
});

const results = {};
try {
  const open = async (name) => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1000, height: 640 });
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(`http://localhost:${PORT}/?cam=0,520,3200,0,-0.05`, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction(() => {
      const l = document.getElementById('loading');
      return !l || l.classList.contains('gone');
    }, { timeout: 180000, polling: 250 });
    await sleep(1500);
    return { page, errs, name };
  };

  const A = await open('A');
  const B = await open('B');
  await sleep(1200);

  const hudA = await A.page.evaluate(() => document.getElementById('hud-players').textContent);
  const hudB = await B.page.evaluate(() => document.getElementById('hud-players').textContent);
  const beforeB = await B.page.evaluate(() => window.__terran.heightSum());

  // A sculpts with the real brush path (B key + pointer down at the crosshair)
  await A.page.bringToFront();
  await A.page.keyboard.down('b');
  await A.page.keyboard.up('b');
  await A.page.mouse.move(500, 320);
  await A.page.mouse.down();
  await sleep(900);
  await A.page.mouse.up();
  await sleep(1200);

  const aStats = await A.page.evaluate(() => window.__terran.netStats);
  const bStats = await B.page.evaluate(() => window.__terran.netStats);
  const afterB = await B.page.evaluate(() => window.__terran.heightSum());
  const persisted = fs.existsSync(EDIT_FILE) ? fs.readFileSync(EDIT_FILE, 'utf8').trim().split('\n').length : 0;

  results.presence = { A: hudA, B: hudB };
  results.sculpt = { sentByA: aStats.editsSent, receivedByB: bStats.editsReceived };
  results.terrainChangedOnB = Math.abs(afterB - beforeB) > 1e-3;
  results.persistedEdits = persisted;
  results.pageErrors = [...A.errs, ...B.errs];

  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
  await A.page.screenshot({ path: path.join(__dirname, 'out/multi_a.png') });
  await B.page.screenshot({ path: path.join(__dirname, 'out/multi_b.png') });
} finally {
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.kill();
}
