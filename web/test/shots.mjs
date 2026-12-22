/*
 * Multi-shot visual check: one browser, several camera positions.
 *   node test/shots.mjs name=query [name=query ...]
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire('/usr/lib/node_modules/');
const puppeteer = require('puppeteer-core');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
const root = path.resolve(__dirname, '..');
const PORT = 8098;
const W = 1280, H = 720;

const shots = process.argv.slice(2).map((a) => {
  const i = a.indexOf('=');
  return i < 0 ? { name: a, query: '' } : { name: a.slice(0, i), query: a.slice(i + 1) };
});
if (!shots.length) shots.push({ name: 'shot', query: '' });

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
         '--use-gl=angle', '--use-angle=swiftshader', `--window-size=${W},${H}`],
});

const logs = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error') logs.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));

  for (const s of shots) {
    const url = `http://localhost:${PORT}/${s.query ? '?' + s.query : ''}`;
    await page.goto(url, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction(() => {
      const l = document.getElementById('loading');
      return !l || l.classList.contains('gone');
    }, { timeout: 180000, polling: 250 }).catch(() => logs.push('TIMEOUT loading ' + s.name));
    await sleep(2200);
    const file = path.join(root, 'test/out', `${s.name}.png`);
    await page.screenshot({ path: file });
    const hud = await page.evaluate(() => ({
      fps: document.getElementById('hud-fps')?.textContent,
      alt: document.getElementById('hud-alt')?.textContent,
    }));
    console.log(`${s.name} -> ${file} fps=${hud.fps} alt=${hud.alt}`);
  }
} finally {
  console.log(JSON.stringify({ logs }));
  await browser.close();
  server.kill();
}
