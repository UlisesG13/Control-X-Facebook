'use strict';
// Rescata al ledger global (fb-coverage.json) y a fb-state.json lo que quedo
// registrado en el log en vivo (fb-live.jsonl) para las publicaciones de la cola
// activa. Se ejecuta DESPUES de detener puente/runner/watcher y ANTES de tocar
// la cola (agregar/quitar publicaciones) o borrar los logs de la pasada.
//
// Uso: node scripts\fb-salvage.js [--desde=2026-12-19T18:27:00.000Z]
// Sin --desde se procesa todo fb-live.jsonl (util si el log se limpio al iniciar la pasada).
const fs = require('fs');
const path = require('path');
const DIR = __dirname + path.sep;
const cov = require(path.join(__dirname, 'fb-coverage.js'));
const runner = require(path.join(__dirname, 'fb-runner.js'));
const QUEUE = DIR + 'fb-queue.json';
const LIVE = DIR + 'fb-live.jsonl';
const STATE = DIR + 'fb-state.json';

const argDesde = process.argv.slice(2).find(a => a.startsWith('--desde='));
const base = argDesde ? argDesde.split('=').slice(1).join('=') : '2000-01-01T00:00:00.000Z';

const q = JSON.parse(fs.readFileSync(QUEUE, 'utf8'));
const batch = q.map(p => ({ ...p }));
if (!batch.length) { console.log('Cola activa vacia: nada que rescatar.'); process.exit(0); }
const entries = fs.existsSync(LIVE)
  ? fs.readFileSync(LIVE, 'utf8').split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean)
  : [];

const c = cov.load(batch);
cov.applyEntries(c, entries, base, batch);
cov.save(c, batch);
const state = runner.loadState();
runner.collect(entries, base, batch, state);
fs.writeFileSync(STATE, JSON.stringify(state, null, 2) + '\n', 'utf8');

let apl = 0;
for (const e of entries) if (e.t > base && /Like aplicada|ya tenia|Like confirmado/i.test(e.msg || '')) apl++;
console.log('salvage ok | lote: ' + batch.length + ' | entradas: ' + entries.length + ' | registros like: ' + apl +
  ' | primera: ' + (entries.length ? entries[0].t : '-') + ' | ultima: ' + (entries.length ? entries[entries.length - 1].t : '-'));
for (const p of batch) {
  const s = cov.summaryFor(c, [p]);
  console.log('  ' + (state.confirmed[p.url] || []).length + ' confirmadas (estado) | cobertura: ' + s.confirmed + ' conf, ' + s.already + ' ya tenian, ' +
    s.pending + ' pend, ' + s.failed + ' fallos, ' + s.impossible + ' imposibles | ' + (p.author || '') + ' | ' + p.url);
}
console.log('cobertura del lote:', JSON.stringify(cov.summaryFor(c, batch)));
