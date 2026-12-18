'use strict';
const fs = require('fs');

const base = 'C:/AI Engine/control-x/scripts/';
const bridge = 'C:/Users/PC/.local/share/opencode/shell/7391bded956bf7e47666d819cf293a0724b2bb59/sh_24d559a1e001D2yUzAEANZwAOk.out';

const urls = [
  'https://www.facebook.com/share/14rad8GB1gi/',
  'https://www.facebook.com/share/r/1FoHmVLnMJ/',
  'https://www.facebook.com/share/r/1MWEhrxv9W/',
  'https://www.facebook.com/share/r/1JTyPpzMaJ/',
  'https://www.facebook.com/share/r/1CZi4YC2mm/'
];

const state = JSON.parse(fs.readFileSync(base + 'fb-state.json', 'utf8'));
const queue = JSON.parse(fs.readFileSync(base + 'fb-queue.json', 'utf8'));
let stuck = [];
try { stuck = JSON.parse(fs.readFileSync(base + 'fb-stuck.json', 'utf8')); } catch (e) {}

const text = fs.readFileSync(bridge, 'utf8');
const lastReactions = {};
for (const u of urls) {
  let idx = -1;
  let pos = 0;
  while ((pos = text.indexOf(u, pos)) !== -1) {
    idx = pos;
    pos += u.length;
  }
  if (idx < 0) continue;
  const after = text.slice(idx, idx + 1200);
  const m = /Autor:\s*([\d.,]+)\s*reacciones/i.exec(after);
  if (m) lastReactions[u] = m[1];
}

console.log('=== CONFIRMADOS (state) ===');
for (const u of urls) {
  const arr = state.confirmed[u];
  console.log((Array.isArray(arr) ? arr.length : 0) + '\t' + u);
}
console.log('=== REACCIONES VISIBLES (última lectura del log) ===');
for (const u of urls) {
  console.log((lastReactions[u] || '?') + '\t' + u);
}
console.log('=== COLA ===');
console.log(queue.map(x => x.url).join('\n') || '(vacía)');
console.log('=== STUCK ===');
console.log(stuck.map(x => x.url + ' | ' + x.reason).join('\n') || '(ninguna)');
