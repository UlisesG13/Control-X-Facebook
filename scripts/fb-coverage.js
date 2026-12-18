'use strict';

// Ledger de cobertura por lote: un registro por par (cuenta, publicación).
// Se guarda junto al runner para poder relanzar un lote y trabajar solo lo
// pendiente sin volver a dar reacciones ya confirmadas.
//
// Estados:
//   confirmed  -> la reacción se aplicó y hay evidencia en la UI
//   already    -> la cuenta ya tenía la reacción
//   pending    -> no se pudo confirmar; se reintenta
//   failed     -> falló técnicamente; se reintenta
//   impossible -> sesión/captcha/cuenta bloqueada; se reporta y no se insiste

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = __dirname;
const GLOBAL_FILE = path.join(DIR, 'fb-coverage.json');
const REPORT_FILE = path.join(DIR, 'fb-coverage-report.json');

function norm(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function batchHash(posts) {
  const raw = JSON.stringify((posts || []).map(p => ({
    u: String((p && p.url) || ''),
    r: (p && p.reactions) || null,
    m: (p && p.reactionMode) || ''
  })));
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 10);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function fileFor(posts) {
  return path.join(DIR, 'fb-coverage-' + batchHash(posts) + '.json');
}

// Migra los ledgers viejos (uno por lote) a un solo archivo global. Así,
// cambiar la cola (agregar o quitar publicaciones) no pierde lo ya cubierto.
function migrateLegacy() {
  const out = {
    schema: 2,
    batch: [],
    plans: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    pairs: {}
  };
  let files = [];
  try { files = fs.readdirSync(DIR); } catch (e) { files = []; }
  for (const f of files) {
    if (!/^fb-coverage-[0-9a-f]{10}\.json$/i.test(f)) continue;
    const d = readJson(path.join(DIR, f), null);
    if (!d || !d.pairs) continue;
    for (const [k, p] of Object.entries(d.pairs)) {
      const prev = out.pairs[k];
      if (!prev || String((p && p.updatedAt) || '') >= String((prev && prev.updatedAt) || '')) {
        out.pairs[k] = p;
      }
    }
  }
  writeJson(GLOBAL_FILE, out);
  return out;
}

function load(posts) {
  let data = readJson(GLOBAL_FILE, null);
  if (!data || data.schema !== 2 || !data.pairs) data = migrateLegacy();
  data.batch = (posts || []).map(p => String(p.url || ''));
  data.plans = Object.fromEntries((posts || []).map(p => [String(p.url || ''), (p && p.reactions) || null]));
  data.updatedAt = new Date().toISOString();
  writeJson(GLOBAL_FILE, data);
  return { data, file: GLOBAL_FILE, hash: batchHash(posts) };
}

function pairKey(account, url) {
  return norm(account) + '|' + String(url || '');
}

const RE_POST_LINE = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (.+)$/;
const RE_ACCOUNT_LINE = /Cuenta \d+\/\d+ (.+?): (.+)$/;
const RE_APPLIED = /^(Like|Love|Care|Haha|Wow|Sad|Angry) aplicad[ao]\b/i;
const RE_ALREADY = /^ya ten[ií]a\b/i;

function isUnverified(detail) {
  return /sin verificaci|no confirmada|sin confirmar|no verificado/i.test(String(detail || ''));
}

function isConfirmed(detail) {
  const d = String(detail || '');
  if (!d || isUnverified(d)) return false;
  return RE_APPLIED.test(d) || /confirmad[ao] al recargar|restaurad[ao]/i.test(d);
}

function isAlready(detail) {
  return RE_ALREADY.test(String(detail || ''));
}

function classify(detail) {
  const d = String(detail || '');
  if (/sin reaccion asignada|omitida por plan/i.test(d)) return 'skipped';
  if (isUnverified(d)) return 'pending';
  if (isConfirmed(d)) return 'confirmed';
  if (isAlready(d)) return 'already';
  if (/captcha|suspendida|deshabilitada|checkpoint|verifica tu identidad|confirm your identity/i.test(d)) return 'impossible';
  if (/sesi[oó]n caducada|logged out|inicia sesi[oó]n/i.test(d)) return 'failed';
  if (/No encontr|No se abri|No se pudo|no esta en el selector|sin reaccion|no se pudo verificar|no coincide|no disponible|no se pudo abrir|no se pudo recuperar|sin selector/i.test(d)) return 'failed';
  return 'pending';
}

function reactionFromDetail(detail, post) {
  const m = RE_APPLIED.exec(String(detail || ''));
  if (m) return m[1];
  const al = /^ya ten[ií]a\s+(Like|Love|Care|Haha|Wow|Sad|Angry)\b/i.exec(String(detail || ''));
  if (al) return al[1];
  const plan = post && post.reactions && typeof post.reactions === 'object' ? post.reactions : null;
  if (plan) {
    const keys = Object.keys(plan).filter(k => k !== 'mode' && k !== 'remainder');
    if (keys.length === 1) return keys[0];
  }
  return '';
}

function upsert(data, account, device, postUrl, postIndex, state, detail, post) {
  const acc = String(account || '').trim();
  if (!acc || !postUrl) return;
  const k = pairKey(acc, postUrl);
  const prev = data.pairs[k] || {
    account: acc,
    accountKey: norm(acc),
    device: String(device || ''),
    post: postIndex,
    postUrl: String(postUrl),
    reaction: '',
    attempts: 0
  };
  prev.account = acc;
  prev.accountKey = norm(acc);
  if (device != null && device !== '') prev.device = String(device);
  prev.post = postIndex;
  prev.postUrl = String(postUrl);
  prev.state = state;
  prev.evidence = String(detail || prev.evidence || '').slice(0, 300);
  prev.reaction = reactionFromDetail(detail, post) || prev.reaction || '';
  prev.attempts = (prev.attempts || 0) + 1;
  prev.lastError = (state === 'pending' || state === 'failed' || state === 'impossible')
    ? String(detail || '').slice(0, 300) : '';
  prev.updatedAt = new Date().toISOString();
  data.pairs[k] = prev;
}

// Censo: crea pares pendientes para todas las cuentas que el equipo reporta,
// aunque luego el tope o un error impidan intentarlas. No pisa estados ya
// confirmados.
function seed(data, account, device, posts) {
  const acc = String(account || '').trim();
  if (!acc) return;
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    if (!post || !post.url) continue;
    const k = pairKey(acc, post.url);
    if (data.pairs[k]) continue;
    data.pairs[k] = {
      account: acc,
      accountKey: norm(acc),
      device: String(device || ''),
      post: i + 1,
      postUrl: String(post.url),
      reaction: '',
      state: 'pending',
      evidence: '',
      attempts: 0,
      lastError: '',
      updatedAt: new Date().toISOString()
    };
  }
}

// Vuelca en el ledger las líneas de log de una pasada.
function applyEntries(cov, entries, baseT, posts) {
  const data = cov.data;
  for (const e of entries || []) {
    if (!e || !e.t || e.t <= baseT) continue;
    const msg = String(e.msg || '');
    const mCensus = /Cuentas en Facebook:\s*(.+)$/.exec(msg);
    if (mCensus) {
      for (const name of mCensus[1].split(',').map(s => s.trim()).filter(Boolean)) {
        seed(data, name, e.no, posts);
      }
      continue;
    }
    const m = RE_POST_LINE.exec(msg);
    if (m) {
      const account = m[1].trim();
      const pi = Number(m[2]) - 1;
      const post = posts[pi];
      if (!post) continue;
      const detail = m[4].trim();
      const state = classify(detail);
      upsert(data, account, e.no, post.url, pi + 1, state, detail, post);
      continue;
    }
    // Errores al cambiar de cuenta: afectan a todos los posts del lote.
    const s = RE_ACCOUNT_LINE.exec(msg);
    if (!s) continue;
    const account = s[1].trim();
    const detail = s[2].trim();
    if (!/sesi[oó]n caducada|sesion caducada|No encontr[eé] el men[uú]|no se pudo verificar el cambio|cuenta no encontrada|sin selector|se omite|no se pudo recuperar|logged out|inicia sesi[oó]n/i.test(detail)) continue;
    const state = /captcha|suspendida|deshabilitada|checkpoint/i.test(detail) ? 'impossible'
      : (/sesi[oó]n caducada|sesion caducada|logged out|inicia sesi[oó]n/i.test(detail) ? 'failed' : 'pending');
    for (let pi = 0; pi < posts.length; pi++) {
      const post = posts[pi];
      const k = pairKey(account, post.url);
      const prev = data.pairs[k];
      if (prev && (prev.state === 'confirmed' || prev.state === 'already')) continue;
      upsert(data, account, e.no, post.url, pi + 1, state, detail, post);
    }
  }
  data.updatedAt = new Date().toISOString();
}

// Pares pendientes por publicación y por equipo: { url: { "1": ["Cuenta"] } }
function pendingByPost(cov, posts) {
  const out = {};
  for (const p of Object.values(cov.data.pairs || {})) {
    if (p.state !== 'pending' && p.state !== 'failed') continue;
    if (posts && posts.length && !posts.some(x => x.url === p.postUrl)) continue;
    if (!out[p.postUrl]) out[p.postUrl] = {};
    const dev = String(p.device || '');
    if (!out[p.postUrl][dev]) out[p.postUrl][dev] = [];
    if (!out[p.postUrl][dev].some(x => norm(x) === p.accountKey)) out[p.postUrl][dev].push(p.account);
  }
  return out;
}

// Pares ya cubiertos para pedirle al flujo que no los vuelva a tocar.
// { "cuenta normalizada": ["url1", "url2"] }
function skipPairs(cov) {
  const out = {};
  for (const p of Object.values(cov.data.pairs || {})) {
    if (p.state !== 'confirmed' && p.state !== 'already') continue;
    if (!out[p.accountKey]) out[p.accountKey] = [];
    if (!out[p.accountKey].includes(p.postUrl)) out[p.accountKey].push(p.postUrl);
  }
  return out;
}

function summary(cov) {
  const out = { total: 0, confirmed: 0, already: 0, skipped: 0, pending: 0, failed: 0, impossible: 0 };
  for (const p of Object.values(cov.data.pairs || {})) {
    out.total++;
    if (out[p.state] == null) out[p.state] = 0;
    out[p.state]++;
  }
  return out;
}

// Resumen limitado a las publicaciones del lote actual (el ledger global
// conserva también las viejas).
function summaryFor(cov, posts) {
  const urls = new Set((posts || []).map(p => String(p.url || '')));
  const out = { total: 0, confirmed: 0, already: 0, skipped: 0, pending: 0, failed: 0, impossible: 0 };
  for (const p of Object.values(cov.data.pairs || {})) {
    if (urls.size && !urls.has(String(p.postUrl || ''))) continue;
    out.total++;
    if (out[p.state] == null) out[p.state] = 0;
    out[p.state]++;
  }
  return out;
}

function report(cov, posts) {
  const data = cov.data;
  const perPost = {};
  const blank = () => ({ confirmed: 0, already: 0, skipped: 0, pending: 0, failed: 0, impossible: 0, total: 0 });
  for (const post of posts || []) {
    perPost[post.url] = blank();
  }
  const pending = [];
  for (const p of Object.values(data.pairs || {})) {
    if (posts && posts.length && !posts.some(x => x.url === p.postUrl)) continue;
    const row = perPost[p.postUrl] || (perPost[p.postUrl] = blank());
    row.total++;
    row[p.state] = (row[p.state] || 0) + 1;
    if ((p.state === 'pending' || p.state === 'failed') && pending.length < 3000) {
      pending.push({ account: p.account, device: p.device, post: p.post, url: p.postUrl, state: p.state, lastError: p.lastError, attempts: p.attempts });
    }
  }
  return {
    hash: batchHash(posts),
    batch: data.batch,
    summary: summaryFor(cov, posts),
    perPost,
    pending,
    updatedAt: new Date().toISOString()
  };
}

function save(cov, posts) {
  writeJson(cov.file, cov.data);
  const rep = report(cov, posts);
  writeJson(REPORT_FILE, rep);
  return rep;
}

module.exports = {
  norm,
  batchHash,
  load,
  save,
  applyEntries,
  pendingByPost,
  skipPairs,
  summary,
  summaryFor,
  report,
  isConfirmed,
  isAlready,
  isUnverified,
  classify
};
