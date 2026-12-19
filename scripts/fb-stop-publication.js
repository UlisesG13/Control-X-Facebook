'use strict';
// Detiene una publicacion que ya alcanzo los 150 Likes reales:
// la saca de la cola activa, la guarda en fb-queue-fase2.json (detenidas),
// actualiza fb-public-counts.json y registra el evento DETENIDA.
// Uso: node fb-stop-publication.js <url> <likes> [motivo]
const fs = require('fs');
const path = require('path');
const dir = __dirname + path.sep;
const Q = dir + 'fb-queue.json';
const B = dir + 'fb-batch-current.json';
const F2 = dir + 'fb-queue-fase2.json';
const PC = dir + 'fb-public-counts.json';
const EV = dir + 'fb-registro-eventos.jsonl';
const MD = dir + 'fb-registro-150.md';
const url = String(process.argv[2] || '').trim();
const likes = Number(process.argv[3]);
if (!url || !Number.isFinite(likes)) { console.error('uso: node fb-stop-publication.js <url> <likes> [motivo]'); process.exit(1); }
const reason = process.argv[4] || 'meta 150 superada en la publicacion';
const at = new Date().toISOString();
function readJson(f, fb) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return fb; } }
function writeJsonAtomic(f, d) { const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(d, null, 2) + '\n', 'utf8'); fs.renameSync(t, f); }

const queue = readJson(Q, []);
const batch = readJson(B, []);
const post = queue.find(p => p.url === url);
const f2 = readJson(F2, []);
const pc = readJson(PC, { updatedAt: at, goal: 150, counts: {} });
const known = post || batch.find(p => p.url === url) || f2.find(p => p.url === url);
if (!f2.some(p => p.url === url)) {
  const full = known || { url, author: '', text: '', fingerprint: '', reactions: { Like: 100 }, reactionMode: 'percent' };
  f2.push({ ...full, publicLikes: likes, stoppedAt: at, reason });
  writeJsonAtomic(F2, f2);
}
if (post) {
  const rest = queue.filter(p => p.url !== url);
  writeJsonAtomic(Q, rest);
  writeJsonAtomic(B, rest);
}
const counts = pc.counts || (pc.counts = {});
counts[url] = { likes, at };
pc.updatedAt = at; pc.goal = 150;
writeJsonAtomic(PC, pc);
fs.appendFileSync(EV, JSON.stringify({ t: at, tipo: 'DETENIDA', url, author: known ? known.author : '', likes, reason }) + '\n', 'utf8');
if (fs.existsSync(MD)) {
  const u = String(url).replace(/\|/g, '%7C');
  fs.appendFileSync(MD, `| ${at} | ${known ? known.author : ''} | **${likes}** | ${u} | DETENIDA (sacada de la cola activa) |\n`, 'utf8');
}
console.log('DETENIDA: ' + likes + ' | ' + (known ? known.author : '') + ' | ' + url);
console.log('activas restantes: ' + (queue.length - (post ? 1 : 0)) + ' | detenidas totales: ' + f2.length);
