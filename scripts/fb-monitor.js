'use strict';
// Monitor del contador publico real (reacciones visibles) de la cola activa.
// - Reels: HTTP og:title (rapido, mismo dato publico que muestra Facebook).
// - Posts/story/share: pantalla del equipo libre 192.168.1.100 (ADB, sin deslizar;
//   verifica que el texto de la publicacion este en pantalla antes de leer).
// Por defecto NO hay limite de Likes: solo mide y registra cada ronda en
// fb-registro-mediciones.jsonl y fb-public-counts.json. Termina cuando cambia la
// cola, cuando el runner escribe un evento nuevo (si se pasa --runner-out) o al
// agotarse --max-min. Si se define CX_FB_GOAL>0, registra META_150 al alcanzarla
// en fb-registro-eventos.jsonl + fb-registro-150.md y termina (modo opcional).
// Uso:
//   node scripts\fb-monitor.js --once
//   node scripts\fb-monitor.js [--sleep=100 --max-min=75 --runner-out=<.out del runner>]
// Variables opcionales:
//   CX_FB_MEASURE_DEVICE  equipo libre para pantalla (default 192.168.1.100:5555)
//   CX_ADB                ruta de adb.exe (default C:\Program Files (x86)\androids\tools\adb.exe)
//   CX_FB_GOAL            meta opcional de Likes reales (0 o vacio = sin limite)
const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const DIR = __dirname + path.sep;
const Q = DIR + 'fb-queue.json';
const PC = DIR + 'fb-public-counts.json';
const MED = DIR + 'fb-registro-mediciones.jsonl';
const EV = DIR + 'fb-registro-eventos.jsonl';
const MD = DIR + 'fb-registro-150.md';
const ADB = process.env.CX_ADB || 'C:\\Program Files (x86)\\androids\\tools\\adb.exe';
const DEV = process.env.CX_FB_MEASURE_DEVICE || '192.168.1.100:5555';
const GOAL = (() => { const n = Number(process.env.CX_FB_GOAL || 0); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; })();
const args = process.argv.slice(2);
const RUNNER_OUT = (args.find(a => a.startsWith('--runner-out=')) || '').split('=').slice(1).join('=') || process.env.CX_RUNNER_OUT || '';
const ONCE = args.includes('--once');
const MAXMIN = Number((args.find(a => a.startsWith('--max-min=')) || '--max-min=80').split('=')[1]) || 80;
const SLEEP_S = Number((args.find(a => a.startsWith('--sleep=')) || '--sleep=150').split('=')[1]) || 150;

function readJson(file, fb) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fb; } }
function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}
function appendLine(file, obj) { fs.appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8'); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function dec(v) {
  return String(v || '').replace(/&#10;|&#xA;/gi, '\n')
    .replace(/&#x([0-9a-f]+);/gi, (x, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (x, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").trim();
}
function norm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function parseNum(raw, suf) {
  let n;
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) n = Number(raw.replace(/[.,]/g, ''));
  else n = Number(raw.replace(',', '.'));
  const s = String(suf || '').toLowerCase();
  if (s === 'mil' || s === 'k') n *= 1000;
  if (s === 'm') n *= 1000000;
  return Math.round(n);
}
// Devuelve {likes} o {likes:0, nota:'sin contador'} o null si no se pudo medir.
function parseReelTitle(title) {
  const s = String(title || '');
  if (!s) return null;
  const m = /([\d][\d.,]*)\s*(mil|k|M)?\s*reacciones?\b/i.exec(s);
  if (m) return { likes: parseNum(m[1], m[2]), txt: m[0] };
  if (/reacciones?\b/i.test(s)) return null;
  return { likes: 0, nota: 'sin contador en og:title' };
}
function meta(html, prop) {
  const re = new RegExp('<meta[^>]+property=["\']' + prop + '["\'][^>]+content=["\']([^"\']*)["\']', 'i');
  const m = re.exec(html || '');
  return m ? dec(m[1]) : '';
}
function curlOnce(url, ua) {
  return new Promise((resolve) => {
    execFile('curl.exe', ['-sL', '--max-time', '20', '--compressed',
      '-H', 'accept-language: es-MX,es;q=0.9',
      '-H', 'user-agent: ' + ua,
      '-w', '\n===HTTP===%{http_code}', url],
      { maxBuffer: 24 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        const raw = String(stdout || '');
        const i = raw.lastIndexOf('===HTTP===');
        const html = i >= 0 ? raw.slice(0, i) : raw;
        const code = i >= 0 ? Number(raw.slice(i + 10).trim()) : 0;
        if (err && !html) return resolve({ likes: null, err: 'curl ' + err.message });
        if (code && code !== 200) return resolve({ likes: null, err: 'HTTP ' + code });
        const title = meta(html, 'og:title');
        const desc = meta(html, 'og:description');
        const r = parseReelTitle(title) || parseReelTitle(desc);
        if (!r) return resolve({ likes: null, err: 'sin og:title util' });
        resolve({ likes: r.likes, fuente: 'og:title', txt: r.txt || r.nota || '', title: title.slice(0, 120) });
      });
  });
}
async function curlReel(url) {
  const uas = [
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
  ];
  let last = { likes: null, err: 'sin intentos' };
  for (let a = 0; a < uas.length; a++) {
    const r = await curlOnce(url, uas[a]);
    if (r.likes != null) return r;
    last = r;
    await sleep(1200);
  }
  return last;
}
function adb(args2, timeout) {
  try {
    return execFileSync(ADB, ['-s', DEV].concat(args2), { timeout: timeout || 25000, maxBuffer: 24 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
  } catch (e) { return (e.stdout ? e.stdout.toString('utf8') : ''); }
}
function parseXmlNodes(xml) {
  const nodes = [];
  const re = /<node[^>]+>/g;
  let m;
  while ((m = re.exec(xml))) {
    const s = m[0];
    const text = dec((/text="([^"]*)"/.exec(s) || [])[1] || '');
    const desc = dec((/content-desc="([^"]*)"/.exec(s) || [])[1] || '');
    nodes.push({ text, desc });
  }
  return nodes;
}
function reactionCandidates(strings) {
  const out = [];
  for (const raw of strings) {
    const s = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!s) continue;
    if (/comentario de|en el comentario|bot[oó]n me gusta|responder el comentario|reaccionaste:/i.test(s)) continue;
    let m = /(?:^|[^\d])(\d[\d.,]*)\s*(mil|k|M)?\s*reacciones?\b/i.exec(s);
    if (m) { out.push(parseNum(m[1], m[2])); continue; }
    m = /(?:^|[\s,])y\s+(\d[\d.,]*)\s*(mil|k|M)?\s+personas?\s+m[aá]s\s+reaccionaron/i.exec(s);
    if (m) { out.push(parseNum(m[1], m[2]) + 1); continue; }
  }
  return out;
}
function dumpUi() {
  for (let i = 0; i < 4; i++) {
    adb(['shell', 'rm', '-f', '/sdcard/window_dump.xml']);
    const o = adb(['shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml'], 30000);
    if (/dumped to/i.test(o) || !/ERROR/i.test(o)) {
      const xml = adb(['exec-out', 'cat', '/sdcard/window_dump.xml']);
      if (xml && xml.includes('<node')) return xml;
    }
    adb(['shell', 'sleep', '1']);
  }
  return '';
}
async function measureDevice(post) {
  const c = norm(post.text || '').slice(0, 22).trim();
  for (let attempt = 1; attempt <= 2; attempt++) {
    adb(['shell', 'am', 'force-stop', 'com.facebook.katana']);
    await sleep(1000);
    const safe = String(post.url).replace(/'/g, '%27');
    adb(['shell', `am start -a android.intent.action.VIEW -d '${safe}' com.facebook.katana`]);
    await sleep(15000);
    const xml = dumpUi();
    if (!xml) continue;
    const nodes = parseXmlNodes(xml);
    const allTexts = [];
    for (const n of nodes) { if (n.text) allTexts.push(n.text); if (n.desc) allTexts.push(n.desc); }
    const joined = ' ' + norm(allTexts.join(' ')) + ' ';
    const verified = c.length >= 10 && joined.includes(' ' + c.split(' ').slice(0, 3).join(' ') + ' ');
    const cands = reactionCandidates(allTexts);
    if (verified) {
      if (cands.length) return { likes: Math.max(...cands), fuente: 'pantalla', txt: 'reacciones visibles', verified: true };
      const hasBar = allTexts.some(t => /^Me gusta$/i.test(t.trim())) && allTexts.some(t => /^Comentar$/i.test(t.trim()));
      if (hasBar) return { likes: 0, fuente: 'pantalla', txt: 'sin resumen de reacciones', verified: true };
    }
    if (attempt < 2) await sleep(1500);
  }
  return { likes: null, err: 'no se pudo verificar en pantalla' };
}
function queueKey(q) { return (q || []).map(p => p.url).join('|'); }
function recordRound(queue, results, at) {
  const pc = readJson(PC, { updatedAt: at, goal: GOAL, counts: {} });
  const counts = pc.counts || (pc.counts = {});
  // eventos previos
  let evPrev = '';
  try { evPrev = fs.readFileSync(EV, 'utf8'); } catch (e) { evPrev = ''; }
  if (!fs.existsSync(MD)) {
    fs.writeFileSync(MD, '# Registro de publicaciones que alcanzan la meta de Likes reales\n\n' +
      'Contador publico visible de Facebook (medido por HTTP og:title en Reels y en pantalla del equipo 100 para posts/story). Solo se usa si CX_FB_GOAL>0.\n\n' +
      '| Fecha UTC | Pagina | Likes reales | Publicacion | Evento |\n|---|---|---:|---|---|\n', 'utf8');
  }
  const hits = [];
  for (const r of results) {
    if (r.likes == null) continue;
    appendLine(MED, { t: at, url: r.url, author: r.author, likes: r.likes, fuente: r.fuente, txt: r.txt || '' });
    counts[r.url] = { likes: r.likes, at };
    if (GOAL > 0 && r.likes >= GOAL) {
      const tipo = 'META_' + GOAL;
      const already = evPrev.includes('"tipo":' + JSON.stringify(tipo) + ',"url":' + JSON.stringify(r.url));
      if (!already) {
        appendLine(EV, { t: at, tipo, url: r.url, author: r.author, likes: r.likes, fuente: r.fuente });
        const urlOk = String(r.url).replace(/\|/g, '%7C');
        fs.appendFileSync(MD, `| ${at} | ${r.author || ''} | **${r.likes}** | ${urlOk} | META ${GOAL} ALCANZADA |\n`, 'utf8');
        hits.push(r);
      }
    }
  }
  pc.updatedAt = at;
  pc.goal = GOAL;
  writeJsonAtomic(PC, pc);
  return hits;
}
async function round() {
  const queue = readJson(Q, []) || [];
  const at = new Date().toISOString();
  const results = [];
  // Reels por HTTP (concurrencia 3)
  const reels = queue.filter(p => /\/reel\//i.test(String(p.url)));
  const others = queue.filter(p => !/\/reel\//i.test(String(p.url)));
  let idx = 0;
  const workers = Array.from({ length: 3 }, async () => {
    for (;;) {
      const i = idx++;
      if (i >= reels.length) return;
      const p = reels[i];
      const r = await curlReel(p.url);
      results.push({ ...p, ...r });
    }
  });
  await Promise.all(workers);
  // Reels cuyo HTTP fallo (p.ej. HTTP 400): medir en pantalla como respaldo
  const failedReels = results.filter(r => r.likes == null);
  for (const p of failedReels) {
    const r = await measureDevice(p);
    results.push({ ...p, ...r });
  }
  // No-reels por pantalla (secuencial, un solo equipo)
  for (const p of others) {
    const r = await measureDevice(p);
    results.push({ ...p, ...r });
  }
  const hits = recordRound(queue, results, at);
  const tstr = at.slice(11, 19);
  console.log('[' + tstr + ' UTC] ronda de medicion (' + queue.length + ' activas)');
  for (const p of queue) {
    const r = results.find(x => x.url === p.url && x.likes != null) || results.find(x => x.url === p.url);
    if (!r) continue;
    console.log('  ' + String(r.likes == null ? '?' : r.likes).padStart(4) + ' | ' + (p.author || '').slice(0, 22).padEnd(22) + ' | ' + (r.likes == null ? r.err : (r.fuente + ' ' + (r.txt || ''))).slice(0, 70));
  }
  return { results, hits };
}
function runnerEventsSeen(initCount) {
  if (!RUNNER_OUT) return '';
  try {
    const lines = fs.readFileSync(RUNNER_OUT, 'utf8').split(/\r?\n/);
    if (lines.length <= initCount) return '';
    const nuevo = lines.slice(initCount).join('\n');
    const m = nuevo.match(/fb: lote de [^\n]*|fb: lote sin limite[^\n]*|fb: reintento [^\n]*|fb: salieron [^\n]*|a fb-stuck\.json[^\n]*|fb: COBERTURA [^\n]*|fb: sin avance[^\n]*/);
    return m ? m[0].trim() : '';
  } catch (e) { return ''; }
}
function runnerAlive() {
  try {
    const o = execFileSync('powershell.exe', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'fb-runner' } | Measure-Object).Count"], { timeout: 15000 }).toString('utf8');
    return Number(String(o).trim()) > 0;
  } catch (e) { return true; }
}
(async () => {
  if (ONCE) { const { hits } = await round(); console.log(hits.length ? 'META ' + GOAL + ' NUEVA: ' + hits.map(h => h.author + ' ' + h.likes + ' ' + h.url).join(' | ') : (GOAL > 0 ? 'sin nuevas metas ' + GOAL : 'medicion registrada (sin limite de Likes)')); return; }
  const initQ = queueKey(readJson(Q, []));
  let initLines = 0;
  try { initLines = RUNNER_OUT ? fs.readFileSync(RUNNER_OUT, 'utf8').split(/\r?\n/).length : 0; } catch (e) { initLines = 0; }
  const end = Date.now() + MAXMIN * 60 * 1000;
  for (;;) {
    let out;
    try { out = await round(); } catch (e) { console.log('error en ronda: ' + e.message); await sleep(20000); continue; }
    if (out.hits.length) {
      console.log('EVENTO META ' + GOAL + ' ALCANZADA: ' + out.hits.map(h => h.author + '=' + h.likes + ' ' + h.url).join(' | '));
      return;
    }
    const q = readJson(Q, []) || [];
    if (queueKey(q) !== initQ) { console.log('EVENTO cola cambio (' + q.length + ' activas) ' + new Date().toISOString().slice(11, 19)); return; }
    const ev = runnerEventsSeen(initLines);
    if (ev) { console.log('EVENTO runner: ' + ev + ' | ' + new Date().toISOString().slice(11, 19)); return; }
    if (!runnerAlive()) { console.log('EVENTO runner terminado'); return; }
    if (Date.now() > end) { console.log('monitor fin por tiempo ' + new Date().toISOString().slice(11, 19)); return; }
    await sleep(SLEEP_S * 1000);
  }
})().catch(e => { console.error('ERROR monitor: ' + (e.stack || e.message)); process.exit(1); });
