'use strict';

// Vigila el lote actual (fb-batch-current.json). Por defecto sin meta de Likes:
// termina cuando las publicaciones salen de la cola. Con CX_WATCH_GOAL>0 avisa
// al alcanzar esa meta. Avisa por Telegram cuando una cuenta pide contraseña
// manual y al terminar.

const fs = require('fs');
const path = require('path');

const BASE = __dirname;
const QUEUE = path.join(BASE, 'fb-queue.json');
const STUCK = path.join(BASE, 'fb-stuck.json');
const STATE = path.join(BASE, 'fb-state.json');
const LIVE = path.join(BASE, 'fb-password-live.json');
const MAP = path.join(BASE, '..', 'devices-map.json');
const BATCH = path.join(BASE, 'fb-batch-current.json');
const LOG = path.join(BASE, 'runner.log');
const LEDGER = path.join(BASE, 'fb-ledger.json');

// 0 o vacio = sin meta de Likes (termina cuando las publicaciones salen de la cola).
const parseWatchGoal = (v) => {
  const s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
const GOAL = parseWatchGoal(process.env.CX_WATCH_GOAL);
const STALL_MS = Number(process.env.CX_WATCH_STALL_MIN || 10) * 60 * 1000;
const started = Date.now();
const startedIso = new Date(started).toISOString();
const MAX_MS = 6 * 60 * 60 * 1000;
const alerted = new Map();
let lastProgress = 0;
let lastActivity = started;
let lastStallAlert = 0;
const ledgerAccounts = new Map();

function read(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return fallback; }
}

const batch = read(BATCH, []) || [];
const URLS = batch.map(p => p.url).filter(Boolean);
if (!URLS.length) {
  console.error('ERROR: fb-batch-current.json no tiene publicaciones');
  process.exit(1);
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

function deviceMap() {
  const m = read(MAP, {}) || {};
  const out = {};
  for (const [ip, no] of Object.entries(m)) out[ip] = no;
  return out;
}

function readEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

const envFile = path.join(process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'), 'opencode-telegram-bot', '.env');
const env = readEnv(envFile);
const token = env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN;
const chatId = env.TELEGRAM_ALLOWED_USER_ID || process.env.TELEGRAM_ALLOWED_USER_ID;

async function sendTelegram(text) {
  if (!token || !chatId) throw new Error('faltan credenciales de Telegram');
  const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chatId), text: String(text).slice(0, 4096) }),
    signal: AbortSignal.timeout(20000)
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'sendMessage falló');
}

function logTail(n) {
  try {
    const lines = fs.readFileSync(LOG, 'utf8').split(/\r?\n/).filter(Boolean);
    return lines.slice(-n);
  } catch (e) { return []; }
}

// --- Ledger en vivo -------------------------------------------------------
// El puente escribe cada evento en fb-live.jsonl. El vigilante lo lee sin
// bloquear y mantiene un registro por cuenta y publicacion.

const LIVE_LOG = process.env.CX_LOG_FILE
  ? path.resolve(process.env.CX_LOG_FILE)
  : path.join(BASE, 'fb-live.jsonl');
let livePos = 0;
let liveCarry = '';
let ledgerDirty = false;
let liveError = '';

function normName(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

const RANK = { unknown: 0, pending: 1, unconfirmed: 2, already: 3, liked: 3 };

function setLedger(url, name, info) {
  const key = normName(name) + '|' + url;
  const prev = ledgerAccounts.get(key);
  const status = info.status || 'unknown';
  if (prev && (RANK[prev.status] || 0) > (RANK[status] || 0)) return;
  ledgerAccounts.set(key, {
    account: name,
    url,
    status,
    detail: info.detail || '',
    deviceId: info.deviceId || (prev && prev.deviceId) || '',
    no: info.no || (prev && prev.no) || '',
    at: info.t || new Date().toISOString()
  });
  ledgerDirty = true;
}

function readNewLive() {
  if (!fs.existsSync(LIVE_LOG)) return [];
  let size = 0;
  try { size = fs.statSync(LIVE_LOG).size; } catch (e) { return []; }
  if (size < livePos) { livePos = 0; liveCarry = ''; }
  if (size === livePos) return [];
  let text = '';
  try {
    const fd = fs.openSync(LIVE_LOG, 'r');
    const buf = Buffer.alloc(size - livePos);
    fs.readSync(fd, buf, 0, buf.length, livePos);
    fs.closeSync(fd);
    livePos = size;
    text = liveCarry + buf.toString('utf8');
  } catch (e) {
    liveError = e.message;
    return [];
  }
  const parts = text.split(/\r?\n/);
  liveCarry = parts.pop() || '';
  const out = [];
  for (const line of parts) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e && e.t && e.t >= startedIso && e.msg) out.push(e);
    } catch (err) { /* linea incompleta o ajena */ }
  }
  return out;
}

function applyLive() {
  const entries = readNewLive();
  for (const e of entries) {
    let m = /^Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (.+)$/.exec(e.msg);
    if (m) {
      const idx = Number(m[2]) - 1;
      const url = (batch[idx] && batch[idx].url) || URLS[0];
      const detail = m[4];
      let status = 'unknown';
      if (/^Like aplicada/i.test(detail)) status = 'liked';
      else if (/^ya tenia/i.test(detail)) status = 'already';
      else if (/no confirmada|no se pudo aplicar|sin confirmar/i.test(detail)) status = 'unconfirmed';
      else if (/No encontr|se omite|omitida|no se pudo verificar/i.test(detail)) status = 'pending';
      setLedger(url, m[1].trim(), { status, detail, deviceId: e.deviceId, no: e.no, t: e.t });
      continue;
    }
    m = /^Cuenta \d+\/\d+ (.+?): (.+)$/.exec(e.msg);
    if (m) {
      const detail = m[2];
      if (/sesión caducada|sesion caducada|No encontré el menú|no se pudo verificar el cambio/i.test(detail)) {
        setLedger(URLS[0], m[1].trim(), {
          status: 'pending', detail, deviceId: e.deviceId, no: e.no, t: e.t
        });
      }
      continue;
    }
    if (/RELOGIN|PASSWORD .*rechazada|Like aplicada|Like no confirmada/i.test(e.msg)) {
      lastActivity = Math.max(lastActivity, Date.parse(e.t) || 0);
    }
  }
  if (entries.length) {
    const newest = entries.reduce((acc, e) => Math.max(acc, Date.parse(e.t) || 0), 0);
    if (newest > lastActivity) lastActivity = newest;
  }
}

function ledgerSummary() {
  const counts = {};
  for (const url of URLS) {
    counts[url] = { liked: 0, already: 0, unconfirmed: 0, pending: 0, unknown: 0, total: 0 };
  }
  for (const a of ledgerAccounts.values()) {
    if (!counts[a.url]) {
      counts[a.url] = { liked: 0, already: 0, unconfirmed: 0, pending: 0, unknown: 0, total: 0 };
    }
    counts[a.url][a.status] = (counts[a.url][a.status] || 0) + 1;
    counts[a.url].total++;
  }
  for (const c of Object.values(counts)) c.withLike = c.liked + c.already;
  return counts;
}

function writeLedger() {
  if (!ledgerDirty) return;
  ledgerDirty = false;
  const accounts = [...ledgerAccounts.values()].sort((a, b) =>
    String(a.url).localeCompare(String(b.url)) || normName(a.account).localeCompare(normName(b.account)));
  const out = {
    generatedAt: new Date().toISOString(),
    startedAt: startedIso,
    goal: GOAL,
    urls: URLS,
    counts: ledgerSummary(),
    accounts
  };
  try {
    const tmp = LEDGER + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n');
    fs.renameSync(tmp, LEDGER);
    const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const csv = ['publicacion,cuenta,equipo,estado,detalle,actualizado'];
    for (const a of accounts) {
      csv.push([a.url, a.account, a.no || '', a.status, a.detail, a.at].map(esc).join(','));
    }
    const csvTmp = path.join(BASE, 'fb-ledger.csv.tmp');
    fs.writeFileSync(csvTmp, csv.join('\n') + '\n');
    fs.renameSync(csvTmp, path.join(BASE, 'fb-ledger.csv'));
  } catch (e) { liveError = e.message; }
}

async function summary(reason) {
  applyLive();
  writeLedger();
  const q = read(QUEUE, []) || [];
  const counts = stateCounts();
  const ledger = ledgerSummary();
  const stuck = stuckUrls();
  const remaining = URLS.filter(u => q.some(x => x.url === u));
  console.log('=== FIN VIGILANCIA: ' + reason + ' ===');
  console.log('duracion_min=' + Math.round((Date.now() - started) / 60000));
  console.log('cola_restante=' + remaining.length);
  for (const c of counts) console.log('confirmados=' + c.n + ' ' + c.url);
  for (const [url, c] of Object.entries(ledger)) {
    console.log('ledger=' + c.withLike + '/' + c.total +
      ' (nuevos=' + c.liked + ' ya=' + c.already +
      ' sin_confirmar=' + c.unconfirmed + ' pendientes=' + c.pending + ') ' + url);
  }
  console.log('stuck=' + JSON.stringify(stuck));
  console.log('--- runner.log (últimas 15) ---');
  for (const l of logTail(15)) console.log(l);

  const resumen = 'Lote terminado (' + reason + ').\n' +
    counts.map((c, i) => 'Publicación ' + (i + 1) + ': ' + c.n + (GOAL > 0 ? '/' + GOAL : ' confirmados')).join('\n') + '\n' +
    Object.entries(ledger).map(([url, c], i) =>
      'Ledger ' + (i + 1) + ': ' + c.withLike + ' con Like (' +
      c.liked + ' nuevos, ' + c.already + ' ya tenían), ' +
      c.unconfirmed + ' sin confirmar, ' + c.pending + ' pendientes').join('\n') + '\n' +
    (remaining.length ? 'Aún en cola: ' + remaining.length + '\n' : '') +
    (stuck.length ? 'En stuck: ' + stuck.length + '\n' : '') +
    'Revisa la sesión de OpenCode para el informe completo.';
  try { await sendTelegram(resumen); } catch (e) { console.log('Telegram fin: ' + e.message); }
}

if (require.main === module) {
  (async () => {
  const dmap = deviceMap();
  console.log('Vigilancia iniciada. Publicaciones=' + URLS.length + (GOAL > 0 ? ' Meta=' + GOAL : ' Sin limite (todas las cuentas)') + '.');

  try {
    await sendTelegram('Lote iniciado: ' + URLS.length + ' publicación(es), ' +
      (GOAL > 0 ? 'meta ' + GOAL + ' Likes cada una' : 'sin límite de Likes (todas las cuentas)') + '.\n' +
      'Cada cuenta da Like y luego cambia de perfil. Si una cuenta ya tiene Like, se omite.\n' +
      'Si una cuenta pide contraseña, te avisaré aquí con el número de equipo y la cuenta. ' +
      'Ingresa la contraseña en ese teléfono; el sistema espera hasta 15 minutos.\n' +
      'No es necesario responder a este mensaje.');
  } catch (e) {
    console.log('Telegram inicio: ' + e.message);
  }

  for (;;) {
    applyLive();
    writeLedger();
    const q = read(QUEUE, []) || [];
    const qUrls = q.map(x => x.url);
    const counts = stateCounts();
    const ledger = ledgerSummary();
    const stuck = stuckUrls();
    const remaining = URLS.filter(u => qUrls.includes(u));
    const allCounted = GOAL > 0 && counts.every(c => c.n >= GOAL);
    let hasWaiting = false;

    const live = read(LIVE, {}) || {};
    for (const entry of Object.values(live)) {
      if (!entry || !entry.deviceId) continue;
      const key = entry.deviceId + '|' + entry.account + '|' + (entry.since || entry.updatedAt || '');
      const no = dmap[entry.deviceId] || '?';

      if (entry.status === 'waiting') {
        hasWaiting = true;
        if (alerted.has(key)) continue;
        const msg = '🔐 CONTRASEÑA REQUERIDA\n' +
          'Equipo #' + no + ' (' + entry.deviceId + ')\n' +
          'Cuenta: ' + entry.account + '\n' +
          'Ingresa la contraseña en ese teléfono, o guárdala una vez en la PC con PONER-CONTRASENA.bat para que el sistema la escriba sola. Espera hasta 15 minutos y luego omite la cuenta.';
        try {
          await sendTelegram(msg);
          alerted.set(key, { deviceId: entry.deviceId, account: entry.account, no, since: entry.since || entry.updatedAt });
          console.log(new Date().toISOString() + ' ALERTA contraseña #' + no + ' ' + entry.account);
        } catch (e) {
          console.log(new Date().toISOString() + ' fallo alerta Telegram: ' + e.message);
        }
      } else if (alerted.has(key)) {
        const a = alerted.get(key);
        if (entry.status === 'timeout') {
          try { await sendTelegram('⚠️ Tiempo agotado en el equipo #' + a.no + ' (' + a.account + '). Se omite por ahora.'); } catch (e) {}
        }
        alerted.delete(key);
      }
    }

    if (Date.now() - lastProgress > 120000) {
      lastProgress = Date.now();
      const lsum = Object.values(ledger).map(c => c.withLike + '/' + c.total).join('/');
      console.log(new Date().toISOString() + ' restantes=' + remaining.length +
        ' confirmados=' + counts.map(c => c.n).join('/') +
        ' ledger=' + lsum + ' stuck=' + stuck.length);
    }

    // Alerta de estancamiento: ni un solo evento nuevo en 10 minutos y
    // ninguna cuenta esperando contrasena (eso explicaria la pausa).
    if (!hasWaiting && Date.now() - lastActivity > STALL_MS &&
        Date.now() - lastStallAlert > STALL_MS) {
      lastStallAlert = Date.now();
      const mins = Math.round((Date.now() - lastActivity) / 60000);
      const lsum = Object.values(ledger).map(c => c.withLike + '/' + c.total).join('/');
      const msg = '⚠️ SIN AVANCE en Facebook\n' +
        'No hay eventos nuevos desde hace ' + mins + ' min.\n' +
        'Ledger: ' + lsum + '\n' +
        'Restantes en cola: ' + remaining.length + '\n' +
        'Últimas líneas:\n' + logTail(3).join('\n');
      try {
        await sendTelegram(msg);
        console.log(new Date().toISOString() + ' ALERTA estancamiento ' + mins + ' min');
      } catch (e) {
        console.log(new Date().toISOString() + ' fallo alerta estancamiento: ' + e.message);
      }
    }

    if (remaining.length === 0 || allCounted) {
      await new Promise(r => setTimeout(r, 15000));
      await summary(allCounted ? 'meta alcanzada' : 'fuera de la cola');
      process.exit(0);
    }
    if (Date.now() - started > MAX_MS) {
      await summary('tiempo máximo alcanzado');
      process.exit(0);
    }
    await new Promise(r => setTimeout(r, 8000));
  }
  })().catch(async e => {
    console.error('ERROR watcher: ' + e.message);
    await summary('error del vigilante');
    process.exit(1);
  });
}

module.exports = { applyLive, ledgerSummary, writeLedger, readNewLive, normName };
