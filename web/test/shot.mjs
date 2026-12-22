/*
 * Headless smoke test: boots the server, loads the world in Chromium,
 * captures a screenshot, HUD values and every console error.
 *   node test/shot.mjs [outfile] [width] [height]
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
const out = process.argv[2] || path.join(root, 'test/out/shot.png');
const W = Number(process.argv[3] || 1280);
const H = Number(process.argv[4] || 720);
const PORT = 8099;

const server = spawn(process.execPath, ['server/server.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => process.stdout.write(`[srv] ${d}`));
server.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(700);

const browser = await puppeteer.launch({
  executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/local/bin/chromium',
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    `--window-size=${W},${H}`,
  ],
});

const logs = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => logs.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));

  const t0 = Date.now();
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load', timeout: 90000 });
  await page
    .waitForFunction(
      () => {
        const l = document.getElementById('loading');
        return !l || l.classList.contains('gone');
      },
      { timeout: 180000, polling: 250 },
    )
    .catch(() => logs.push('TIMEOUT: loading overlay never cleared'));
  const bootMs = Date.now() - t0;

  await sleep(2500);
  await page.screenshot({ path: out });

  const hud = await page.evaluate(() => {
    const t = (id) => document.getElementById(id)?.textContent ?? null;
    return {
      fps: t('hud-fps'), alt: t('hud-alt'), pos: t('hud-pos'),
      mode: t('hud-mode'), players: t('hud-players'), net: t('hud-net'),
      stamp: t('stamp'), toast: t('toast'),
    };
  });

  const info = await page.evaluate(() => ({
    chunks: window.__terran?.chunks ?? null,
    canvas: [document.querySelector('canvas').width, document.querySelector('canvas').height],
  })).catch(() => ({}));

  console.log(JSON.stringify({ bootMs, hud, info, logs }, null, 1));
} finally {
  await browser.close();
  server.kill();
}
