'use strict';

// Vigila el lote de 5 publicaciones con meta 180.
// Termina cuando las 5 salieron de la cola (completas o en fb-stuck),
// o cuando las 5 tienen >=180 confirmados en fb-state.
// Al salir imprime un resumen para que la sesión de OpenCode lo retome.

const fs = require('fs');
const path = require('path');

const BASE = __dirname;
const QUEUE = path.join(BASE, 'fb-queue.json');
const STUCK = path.join(BASE, 'fb-stuck.json');
const STATE = path.join(BASE, 'fb-state.json');
const LOG = path.join(BASE, 'runner.log');

const URLS = [
  'https://www.facebook.com/reel/1156350003981592/',
  'https://www.facebook.com/share/p/1CuWPpQoi7/?mibextid=wwXIfr',
  'https://www.facebook.com/reel/1171847031893656/',
  'https://www.facebook.com/reel/1025558763930590/',
  'https://www.facebook.com/reel/3016851851999472/'
];

const started = Date.now();
const MAX_MS = 4 * 60 * 60 * 1000;

function read(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return fallback; }
}

function stateCounts() {
  const s = read(STATE, {}) || {};
  const c = s.confirmed || {};
  return URLS.map(u => ({ url: u, n: Array.isArray(c[u]) ? c[u].length : 0 }));
}

function stuckUrls() {
  const a = read(STUCK, []);
  return (Array.isArray(a) ? a : []).filter(x => x && URLS.includes(x.url)).map(x => x.url);
}

function logTail(n) {
  try {
    const lines = fs.readFileSync(LOG, 'utf8').split(/\r?\n/).filter(Boolean);
    return lines.slice(-n);
  } catch (e) { return []; }
}

async function apiStatus() {
  try {
    const r = await fetch('http://127.0.0.1:8788/api/status', { signal: AbortSignal.timeout(8000) });
    return await r.json();
  } catch (e) { return null; }
}

function summary(reason) {
  const q = read(QUEUE, []) || [];
  const qUrls = q.map(x => x.url);
  const counts = stateCounts();
  const stuck = stuckUrls();
  const remaining = URLS.filter(u => qUrls.includes(u));
  console.log('=== FIN VIGILANCIA: ' + reason + ' ===');
  console.log('duracion_min=' + Math.round((Date.now() - started) / 60000));
  console.log('cola_restante=' + remaining.length);
  for (const c of counts) console.log('confirmados=' + c.n + ' ' + c.url);
  console.log('stuck=' + JSON.stringify(stuck));
  console.log('--- runner.log (últimas 12) ---');
  for (const l of logTail(12)) console.log(l);
}

(async () => {
  let lastLine = '';
  for (;;) {
    const q = read(QUEUE, []) || [];
    const qUrls = q.map(x => x.url);
    const counts = stateCounts();
    const stuck = stuckUrls();
    const remaining = URLS.filter(u => qUrls.includes(u));
    const pendingUnlessStuck = remaining;
    const allCounted = counts.every(c => c.n >= 180);

    const line = 'restantes=' + pendingUnlessStuck.length + ' confirmados=' +
      counts.map(c => c.n).join('/') + ' stuck=' + stuck.length;
    if (line !== lastLine) {
      console.log(new Date().toISOString() + ' ' + line);
      lastLine = line;
    }

    if (pendingUnlessStuck.length === 0 || allCounted) {
      await new Promise(r => setTimeout(r, 12000));
      summary(allCounted ? 'las 5 con 180+ confirmados' : 'las 5 fuera de la cola');
      process.exit(0);
    }
    if (Date.now() - started > MAX_MS) {
      summary('tiempo máximo alcanzado');
      process.exit(0);
    }
    const st = await apiStatus();
    if (!st) {
      console.log(new Date().toISOString() + ' aviso: API 8788 no responde');
      await new Promise(r => setTimeout(r, 5000));
    }
    await new Promise(r => setTimeout(r, 30000));
  }
})().catch(e => {
  console.error('ERROR watcher: ' + e.message);
  summary('error del vigilante');
  process.exit(1);
});
