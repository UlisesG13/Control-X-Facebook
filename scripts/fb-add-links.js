'use strict';

// Agrega links a la cola de Facebook sin borrar el progreso existente.
// Uso:
//   node scripts/fb-add-links.js "https://..." "https://..."
//   node scripts/fb-add-links.js --file links.txt
//   node scripts/fb-add-links.js --replace "https://..."   (reemplaza la cola)
//   node scripts/fb-add-links.js --dry-run "https://..."   (solo resuelve)

const fs = require('fs');
const path = require('path');
const { resolveFacebookUrl } = require('../src/facebook/url');

const BASE = __dirname;
const QUEUE = path.join(BASE, 'fb-queue.json');
const BATCH = path.join(BASE, 'fb-batch-current.json');
const STATE = path.join(BASE, 'fb-state.json');

function usage() {
  console.log('Uso: node scripts/fb-add-links.js [--replace] [--dry-run] [--file links.txt] URL...');
  console.log('Agrega los links a fb-queue.json sin borrar los Likes ya confirmados.');
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= list.length) return;
      out[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

(async () => {
  const argv = process.argv.slice(2);
  const replace = argv.includes('--replace');
  const dry = argv.includes('--dry-run');
  const fileArg = argv.indexOf('--file');
  let links = argv.filter(a => !a.startsWith('--'));
  if (fileArg >= 0) {
    const file = argv[fileArg + 1];
    if (file) {
      links = links.filter(a => a !== file);
      links.push(...fs.readFileSync(file, 'utf8').split(/\r?\n/).map(x => x.trim()).filter(Boolean));
    }
  }
  links = [...new Set(links.filter(Boolean))];
  if (!links.length) {
    usage();
    process.exit(1);
  }

  console.log('Resolviendo ' + links.length + ' link(s) en paralelo...');
  const resolved = await mapLimit(links, 4, async (link) => {
    try {
      const r = await resolveFacebookUrl(link);
      return { original: link, ...r };
    } catch (e) {
      return { original: link, error: e.message };
    }
  });

  const queue = replace ? [] : readJson(QUEUE, []);
  const existing = new Set((Array.isArray(queue) ? queue : []).map(p => String(p && p.url || '')));
  const added = [];
  const skipped = [];
  const failed = [];

  for (const r of resolved) {
    if (r.error) { failed.push({ link: r.original, error: r.error }); continue; }
    const url = String(r.url || r.original || '').trim();
    if (!url) { failed.push({ link: r.original, error: 'sin URL resuelta' }); continue; }
    if (existing.has(url)) { skipped.push({ link: r.original, url, reason: 'ya estaba en la cola' }); continue; }
    const post = {
      url,
      author: String(r.author || '').split(/\r?\n/)[0].trim().slice(0, 120),
      text: String(r.text || '').trim(),
      fingerprint: ''
    };
    queue.push(post);
    existing.add(url);
    added.push({ link: r.original, url, author: post.author });
  }

  if (!dry) {
    const state = readJson(STATE, { confirmed: {}, stuck: {} });
    if (!state.confirmed || typeof state.confirmed !== 'object') state.confirmed = {};
    for (const p of queue) if (!Array.isArray(state.confirmed[p.url])) state.confirmed[p.url] = [];
    writeJson(QUEUE, queue);
    writeJson(BATCH, queue);
    writeJson(STATE, state);
  }

  console.log('');
  console.log('Agregadas: ' + added.length + ' · ya estaban: ' + skipped.length + ' · fallidas: ' + failed.length);
  for (const a of added) console.log('  + ' + a.url + ' | ' + a.author);
  for (const s of skipped) console.log('  = ' + s.url + ' (' + s.reason + ')');
  for (const f of failed) console.log('  ! ' + f.link + ' (' + f.error + ')');
  console.log('');
  console.log('Cola actual: ' + queue.length + ' publicacion(es).');
  if (dry) console.log('Modo --dry-run: no se guardo nada.');
  else console.log('Si el lote no esta corriendo, usa INICIAR-LOTE.bat. Si ya corre, tomara la cola en el siguiente ciclo.');
})().catch(e => {
  console.error('ERROR fb-add-links: ' + e.message);
  process.exit(1);
});
