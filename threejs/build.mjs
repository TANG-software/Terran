// Bundles src/ into one standalone HTML file.
//   node build.mjs            -> dist/index.html + index.html
//   node build.mjs --watch    -> rebuild on change

import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const watch = process.argv.includes('--watch');

async function bundle() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/main.js')],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    legalComments: 'none',
    write: false,
    logLevel: 'warning',
  });

  let js = result.outputFiles[0].text;
  // keep the inline script tag from terminating early
  js = js.replace(/<\/script/gi, '<\\/script');

  const css = await fs.readFile(path.join(root, 'src/style.css'), 'utf8');
  let html = await fs.readFile(path.join(root, 'src/index.template.html'), 'utf8');
  html = html.replace('/*__CSS__*/', () => css);
  html = html.replace('/*__JS__*/', () => js);

  await fs.mkdir(path.join(root, 'dist'), { recursive: true });
  await fs.writeFile(path.join(root, 'dist/index.html'), html);
  await fs.writeFile(path.join(root, 'index.html'), html);

  const kb = (Buffer.byteLength(html) / 1024).toFixed(0);
  console.log(`built dist/index.html  (${kb} KB, single file, no external assets)`);
}

await bundle();

if (watch) {
  console.log('watching src/ …');
  let timer = null;
  const { watch: fsWatch } = await import('node:fs');
  fsWatch(path.join(root, 'src'), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => bundle().catch((e) => console.error(e.message)), 120);
  });
}
