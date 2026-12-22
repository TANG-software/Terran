import fs from 'node:fs';
import { generateWorld } from '../src/world/worldgen.js';
const w = generateWorld({});
fs.writeFileSync('/scratch/work/hm.f32', Buffer.from(w.heights.buffer));
fs.writeFileSync('/scratch/work/rm.f32', Buffer.from(w.riverMask.buffer));
fs.writeFileSync('/scratch/work/hm.json', JSON.stringify({ cells: w.cells, min: w.minH, max: w.maxH, rivers: w.stats }));
console.log('dumped', w.cells, w.minH.toFixed(0), w.maxH.toFixed(0), w.stats);
