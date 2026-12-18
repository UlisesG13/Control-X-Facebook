'use strict';

// Vigila el lote de 2 publicaciones con meta 190 y avisa por Telegram
// cada vez que una cuenta pide contraseña manual. Termina cuando ambas
// publicaciones salen de la cola (cumplidas o en fb-stuck).

const fs = require('fs');
const path = require('path');

const BASE = __dirname;
const QUEUE = path.join(BASE, 'fb-queue.json');
const STUCK = path.join(BASE, 'fb-stuck.json');
const STATE = path.join(BASE, 'fb-state.json');
const LIVE = path.join(BASE, 'fb-password-live.json');
const MAP = path.join(BASE, '..', 'devices-map.json');
const LOG = path.join(BASE, 'runner.log');

const URLS = [
  'https://www.facebook.com/share/14rad8GB1gi/',
  'https://www.facebook.com/share/r/1FoHmVLnMJ/'
];

const GOAL = 190;
const started = Date.now();
const MAX_MS = 6 * 60 * 60 * 1000;
const alerted = new Map();
let lastProgress = 0;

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

async function summary(reason) {
  const q = read(QUEUE, []) || [];
  const counts = stateCounts();
  const stuck = stuckUrls();
  const remaining = URLS.filter(u => q.some(x => x.url === u));
  console.log('=== FIN VIGILANCIA: ' + reason + ' ===');
  console.log('duracion_min=' + Math.round((Date.now() - started) / 60000));
  console.log('cola_restante=' + remaining.length);
  for (const c of counts) console.log('confirmados=' + c.n + ' ' + c.url);
  console.log('stuck=' + JSON.stringify(stuck));
  console.log('--- runner.log (últimas 15) ---');
  for (const l of logTail(15)) console.log(l);

  const resumen = 'Lote 2x190 terminado (' + reason + ').\n' +
    'Post 1: ' + counts[0].n + '/190\n' +
    'Post 2: ' + counts[1].n + '/190\n' +
    (remaining.length ? 'Aún en cola: ' + remaining.length + '\n' : '') +
    (stuck.length ? 'En stuck: ' + stuck.length + '\n' : '') +
    'Revisa la sesión de OpenCode para el informe completo.';
  try { await sendTelegram(resumen); } catch (e) { console.log('Telegram fin: ' + e.message); }
}

(async () => {
  const dmap = deviceMap();
  console.log('Vigilancia 2x190 iniciada. Meta=' + GOAL + ' por publicación.');

  try {
    await sendTelegram('Lote 2x190 iniciado: 2 publicaciones, meta 190 likes cada una.\n' +
      'Patrón: cada cuenta da Like a las 2 publicaciones y luego cambia de cuenta.\n' +
      'Si una cuenta pide contraseña, te avisaré aquí con el número de equipo y la cuenta. ' +
      'Ingresa la contraseña en ese teléfono; el sistema espera hasta 15 minutos.\n' +
      'No es necesario responder a este mensaje.');
  } catch (e) {
    console.log('Telegram inicio: ' + e.message);
  }

  for (;;) {
    const q = read(QUEUE, []) || [];
    const qUrls = q.map(x => x.url);
    const counts = stateCounts();
    const stuck = stuckUrls();
    const remaining = URLS.filter(u => qUrls.includes(u));
    const allCounted = counts.every(c => c.n >= GOAL);

    // Avisos de contraseña
    const live = read(LIVE, {}) || {};
    for (const entry of Object.values(live)) {
      if (!entry || !entry.deviceId) continue;
      const key = entry.deviceId + '|' + entry.account + '|' + (entry.since || entry.updatedAt || '');
      const no = dmap[entry.deviceId] || '?';

      if (entry.status === 'waiting') {
        if (alerted.has(key)) continue;
        const msg = '🔐 CONTRASEÑA REQUERIDA\n' +
          'Equipo #' + no + ' (' + entry.deviceId + ')\n' +
          'Cuenta: ' + entry.account + '\n' +
          'Ingresa la contraseña en ese teléfono. El sistema espera hasta 15 minutos y luego omite la cuenta.';
        try {
          await sendTelegram(msg);
          alerted.set(key, { deviceId: entry.deviceId, account: entry.account, no, since: entry.since || entry.updatedAt });
          console.log(new Date().toISOString() + ' ALERTA contraseña #' + no + ' ' + entry.account);
        } catch (e) {
          console.log(new Date().toISOString() + ' fallo alerta Telegram: ' + e.message);
        }
      } else if (alerted.has(key)) {
        const a = alerted.get(key);
        let msg = null;
        if (entry.status === 'done') msg = '✅ Contraseña ingresada en el equipo #' + a.no + ' (' + a.account + '). Continuando.';
        else if (entry.status === 'timeout') msg = '⚠️ Tiempo agotado en el equipo #' + a.no + ' (' + a.account + '). Se omite por ahora.';
        else if (entry.status === 'stopped') msg = '⏹️ Equipo #' + a.no + ' (' + a.account + ') detenido.';
        if (msg) {
          try { await sendTelegram(msg); } catch (e) { console.log('Telegram estado: ' + e.message); }
        }
        alerted.delete(key);
      }
    }

    if (Date.now() - lastProgress > 120000) {
      lastProgress = Date.now();
      console.log(new Date().toISOString() + ' restantes=' + remaining.length +
        ' confirmados=' + counts.map(c => c.n).join('/') + ' stuck=' + stuck.length);
    }

    if (remaining.length === 0 || allCounted) {
      await new Promise(r => setTimeout(r, 15000));
      await summary(allCounted ? 'ambas con 190+ confirmados' : 'ambas fuera de la cola');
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
