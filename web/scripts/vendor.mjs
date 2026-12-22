// Copies three.js out of node_modules into vendor/ so the client needs no bundler.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'node_modules/three/build/three.module.min.js');
const dst = path.join(root, 'vendor/three.module.js');
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.copyFileSync(src, dst);
console.log('vendored three ->', path.relative(root, dst), fs.statSync(dst).size, 'bytes');
