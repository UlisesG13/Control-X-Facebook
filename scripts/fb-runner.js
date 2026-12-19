'use strict';

// La instancia de Facebook escucha solo en 8788.
process.env.CX_BASE = process.env.CX_BASE || 'http://127.0.0.1:8788';

// Runner de Facebook.
//
// - Lee scripts/fb-queue.json: [{ url, author, text }, ...]
// - Procesa TODAS las publicaciones en un solo lote: cada perfil da Like a
//   todas seguidas (menos cambios de cuenta y menos bloqueos).
// - Conteo por URL y por CUENTA (no por equipo): si la misma cuenta está en
//   dos teléfonos, el Like cuenta una vez. Así el número no se infla.
// - El conteo se toma por marca de tiempo, no por número de línea: si el
//   puente se reinicia a mitad del lote, no se pierde ni se duplica nada.
// - Cada pasada (principal, reintento, sin tope) se cuenta con SU propia
//   lista de publicaciones: el índice [k/M] del log siempre se traduce bien.
// - Tope adaptativo de cuentas por equipo cuando hay una meta de Likes; si no
//   hay meta (GOAL=0, por defecto), trabaja con TODAS las cuentas de cada
//   equipo hasta agotarlas y entonces la publicacion sale de la cola.
// - Publicaciones sin cuentas nuevas pasan a scripts/fb-stuck.json.

const path = require('path');
const {
  sleep, log, waitIdle, submit, devicesPlatform, readJson, writeJsonAtomic, apiGet
} = require('./lib');
const coverage = require('./fb-coverage');

const QUEUE = path.join(__dirname, 'fb-queue.json');
const STATE = path.join(__dirname, 'fb-state.json');
const STUCK = path.join(__dirname, 'fb-stuck.json');
// Conteo publico de reacciones por publicacion (se actualiza al revisar la UI
// de la publicacion). Si existe, se usa para priorizar cuando hay meta.
const PUBLIC_COUNTS = path.join(__dirname, 'fb-public-counts.json');
// Meta de Likes por publicacion. 0 o vacio = SIN LIMITE: todas las cuentas.
const parseGoal = (v) => {
  const s = String(v == null ? '' : v).trim();
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
let GOAL = parseGoal(process.env.CX_FB_GOAL);
const FINAL_RAW = parseGoal(process.env.CX_FB_FINAL_GOAL);
// Si solo se define la meta final, se usa como meta unica.
if (GOAL <= 0 && FINAL_RAW > 0) GOAL = FINAL_RAW;
const FINAL_GOAL = Math.max(GOAL, FINAL_RAW);
const UNLIMITED = GOAL <= 0; // sin meta de conteo: todas las cuentas
// Dos fases opcionales (ej. 150 -> 200). Si FINAL_GOAL == GOAL es una fase.
const TWO_PHASE = !UNLIMITED && FINAL_GOAL > GOAL;
const CONC = Number(process.env.CX_FB_CONC || 0);
const MAX_ROUNDS = Number(process.env.CX_FB_ROUNDS || 4);
// 0 = tope automatico (meta/equipos + margen), >0 = fijo, -1 = todas.
const PER_DEVICE = process.env.CX_FB_PER_DEVICE != null ? Number(process.env.CX_FB_PER_DEVICE) : 0;
const BUFFER = Number(process.env.CX_FB_BUFFER || 3);
// Mapa opcional { "1": ["Cuenta A"], ... } para procesar solo cuentas
// pendientes sin recorrer otra vez las que ya dieron Like.
const ONLY_FILE = String(process.env.CX_FB_ONLY_FILE || '').trim();
// Canario: procesa solo N cuentas por equipo y termina. Sirve para confirmar
// que el Like y la publicacion son correctos antes del lote completo.
const CANARY = process.env.CX_FB_CANARY != null ? Math.max(1, Number(process.env.CX_FB_CANARY) || 1) : 0;
// Tamaño máximo de lote por pasada. El puente acepta hasta 60 publicaciones
// en un mismo fbloop; para olas masivas se sube con CX_FB_MAX_BATCH (ej. 50).
const MAX_BATCH = Math.max(1, Math.min(60, Number(process.env.CX_FB_MAX_BATCH || 20) || 20));
// Espera máxima por pasada (horas). Una ola de 40-45 publicaciones puede tardar
// varias horas; con 4 h se cortaría la espera antes de que termine la pasada.
const WAIT_HOURS = Math.max(1, Number(process.env.CX_FB_WAIT_HOURS || 12) || 12);

// Ritmo entre cuentas (opcional): CX_FB_PACE="3000-8000".
const PACE = (() => {
  const raw = String(process.env.CX_FB_PACE || '').trim();
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(raw);
  if (!m) return null;
  const a = Number(m[1]), b = Math.max(a, Number(m[2]));
  return { accountMin: a, accountMax: b, browserMin: 0, browserMax: 0 };
})();

function readPosts() {
  const a = readJson(QUEUE, []);
  if (!Array.isArray(a)) return [];
  return a
    .map(p => {
      if (typeof p === 'string') return { url: p.trim(), author: '', text: '' };
      const out = {
        url: String((p && p.url) || '').trim(),
        author: String((p && p.author) || '').trim(),
        text: String((p && p.text) || '').trim(),
        fingerprint: String((p && p.fingerprint) || '').trim()
      };
      // Plan de reacciones por publicacion (pesos o cantidades).
      if (p && p.reactions) {
        out.reactions = (typeof p.reactions === 'object' && !Array.isArray(p.reactions))
          ? Object.assign({}, p.reactions)
          : p.reactions;
        if (out.reactions && typeof out.reactions === 'object' && !Array.isArray(out.reactions)) {
          if (p.reactionMode) out.reactions.mode = p.reactionMode;
          if (p.reactionRemainder) out.reactions.remainder = p.reactionRemainder;
        }
      }
      return out;
    })
    .filter(p => /^https?:\/\//i.test(p.url));
}

// Nombre comparable: sin acentos, minúsculas, espacios simples.
function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

// El formato viejo guardaba "22|Nombre" por equipo. Ahora se guarda solo el
// nombre normalizado, para que la misma cuenta en dos telefonos cuente una vez.
function migrateConfirmed(confirmed) {
  for (const url of Object.keys(confirmed)) {
    const arr = confirmed[url];
    if (!Array.isArray(arr)) { confirmed[url] = []; continue; }
    const seen = new Set();
    const out = [];
    for (const v of arr) {
      const h = normName(String(v).replace(/^\d+\|/, ''));
      if (h && !seen.has(h)) { seen.add(h); out.push(h); }
    }
    confirmed[url] = out;
  }
  return confirmed;
}

function loadState() {
  const s = readJson(STATE, {}) || {};
  if (!s.confirmed || typeof s.confirmed !== 'object') s.confirmed = {};
  if (!s.stuck || typeof s.stuck !== 'object') s.stuck = {};
  migrateConfirmed(s.confirmed);
  return s;
}

// Likes confirmados desde `baseT` (ISO). El índice [k/M] se traduce a la URL
// usando la lista de publicaciones de ESA pasada.
const RE_POST_LINE = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (.+)$/;
const RE_ACCOUNT_LINE = /Cuenta \d+\/\d+ (.+?): (.+)$/;
const RE_APPLIED = /^(Like|Love|Care|Haha|Wow|Sad|Angry) aplicad[ao]\b/i;
const RE_ALREADY = /^ya ten[ií]a\b/i;

function isUnverifiedDetail(detail) {
  return /sin verificaci|no confirmada|sin confirmar|no verificado/i.test(String(detail || ''));
}

function isConfirmedDetail(detail) {
  const d = String(detail || '');
  if (!d || isUnverifiedDetail(d)) return false;
  return RE_APPLIED.test(d) || /confirmad[ao] al recargar|restaurad[ao]/i.test(d);
}

function isAlreadyDetail(detail) {
  return RE_ALREADY.test(String(detail || ''));
}

function collect(entries, baseT, posts, state) {
  for (const e of entries) {
    if (!e.t || e.t <= baseT) continue;
    const m = RE_POST_LINE.exec(e.msg || '');
    if (!m) continue;
    const post = posts[Number(m[2]) - 1];
    if (!post) continue;
    const detail = m[4].trim();
    if (!isConfirmedDetail(detail) && !isAlreadyDetail(detail)) continue;
    const key = normName(m[1]);
    if (!key) continue;
    const arr = state.confirmed[post.url] || (state.confirmed[post.url] = []);
    if (!arr.includes(key)) arr.push(key);
  }
}

function count(state, url) {
  return (state.confirmed[url] || []).length;
}

// Cuentas que fallaron (cualquier detalle que no sea éxito) en la pasada
// indicada. Antes solo se reintentaban algunos textos ("Like no confirmada");
// ahora también entran los fallos del selector de reacciones (Love), los
// estados sin verificar y los errores de cambio de cuenta.
function pendingFor(entries, baseT, k) {
  const out = {};
  const push = (dev, name) => {
    if (!dev || !name) return;
    if (!out[dev]) out[dev] = [];
    if (!out[dev].some(x => normName(x) === normName(name))) out[dev].push(name);
  };
  for (const e of entries) {
    if (!e.t || e.t <= baseT) continue;
    const msg = e.msg || '';
    const m = RE_POST_LINE.exec(msg);
    if (m) {
      if (Number(m[2]) - 1 !== k) continue;
      const detail = m[4].trim();
      if (isConfirmedDetail(detail) || isAlreadyDetail(detail)) continue;
      // Omitidas a propósito por el plan (resto omitido) o bloqueos en los
      // que no se debe insistir.
      if (/sin reaccion asignada|omitida por plan/i.test(detail)) continue;
      if (/captcha|suspendida|deshabilitada|checkpoint|verifica tu identidad|confirm your identity/i.test(detail)) continue;
      push(String(e.no || ''), m[1].trim());
      continue;
    }
    // Los errores al cambiar de cuenta (sesion caducada, menu no encontrado,
    // etc.) tambien son cuentas pendientes: se reintentan en la siguiente
    // ronda, sea el lote de una o varias publicaciones.
    {
      const s = RE_ACCOUNT_LINE.exec(msg);
      if (s && /sesi[oó]n caducada|sesion caducada|No encontr[eé] el men[uú] de Facebook|no se pudo verificar el cambio|cuenta no encontrada|sin selector de cuentas|se omite|no se pudo recuperar|logged out|inicia sesi[oó]n/i.test(s[2])) {
        push(String(e.no || ''), s[1].trim());
      }
    }
  }
  return out;
}

function perDeviceCap(devCount) {
  if (PER_DEVICE < 0) return 0;
  if (PER_DEVICE > 0) return PER_DEVICE;
  // Sin meta (todas las cuentas): sin tope por equipo.
  if (UNLIMITED) return 0;
  return Math.max(2, Math.ceil(GOAL / Math.max(1, devCount)) + BUFFER);
}

async function pass(posts, onlyByDevice, capOverride, skipPairs) {
  const devs = await devicesPlatform('facebook');
  if (!devs.length) { log('fb: sin dispositivos; reintento'); return false; }
  const ids = onlyByDevice
    ? devs.filter(d => Object.keys(onlyByDevice).includes(String(d.no))).map(d => d.deviceId)
    : devs.map(d => d.deviceId);
  if (!ids.length) return false;
  const cap = capOverride != null ? capOverride : perDeviceCap(ids.length);
  const cfg = {};
  for (const d of devs) {
    cfg[String(d.no)] = { platform: 'facebook', maxAccounts: cap };
  }
  const body = {
    action: 'fbloop',
    platform: 'facebook',
    deviceIds: ids,
    concurrency: CONC > 0 ? Math.min(CONC, ids.length) : ids.length,
    deviceConfigs: cfg,
    postUrl: posts[0].url,
    posts,
    reaction: 'like',
    reactions: process.env.CX_FB_REACTIONS ? String(process.env.CX_FB_REACTIONS) : ['like'],
    returnToStart: false
  };
  if (PACE) body.pace = PACE;
  if (CANARY > 0) body.forceMaxAccounts = CANARY;
  let onlyMap = onlyByDevice;
  if (!onlyMap && ONLY_FILE) {
    try { onlyMap = readJson(ONLY_FILE, null); } catch (e) { onlyMap = null; }
    if (onlyMap && typeof onlyMap !== 'object') onlyMap = null;
  }
  if (onlyMap) body.onlyAccountsByDevice = onlyMap;
  // Pares ya cubiertos según el ledger: el flujo los salta sin abrir el post.
  if (skipPairs && typeof skipPairs === 'object' && Object.keys(skipPairs).length) {
    body.skipPairs = skipPairs;
  }
  log('fb: lote de ' + posts.length + ' publicacion(es) en ' + ids.length +
    ' equipos, hasta ' + (cap || 'todas') + ' cuentas por equipo');
  return submit(body);
}

async function logEntries() {
  try {
    const j = await apiGet('/api/log?since=0');
    return j.entries || [];
  } catch (e) { return []; }
}

function moveToStuck(posts, state, reason) {
  const stuck = readJson(STUCK, []);
  const list = Array.isArray(stuck) ? stuck : [];
  for (const p of posts) {
    const item = { url: p.url, likes: count(state, p.url), reason, at: new Date().toISOString() };
    const i = list.findIndex(x => x && x.url === p.url);
    if (i >= 0) list[i] = item; else list.push(item);
    state.stuck[p.url] = item;
  }
  writeJsonAtomic(STUCK, list);
  writeJsonAtomic(STATE, state);
  const urls = posts.map(p => p.url);
  writeJsonAtomic(QUEUE, readPosts().filter(p => !urls.includes(p.url)));
  log('fb: ' + posts.length + ' publicacion(es) a fb-stuck.json (' + reason + ')');
}

function readPublicLikes() {
  try {
    const j = readJson(PUBLIC_COUNTS, {});
    const src = (j && typeof j === 'object' && j.counts && typeof j.counts === 'object') ? j.counts : (j || {});
    const out = {};
    for (const [url, v] of Object.entries(src)) {
      const n = Number(v && typeof v === 'object' ? v.likes : v);
      if (Number.isFinite(n)) out[url] = n;
    }
    return out;
  } catch (e) { return {}; }
}

async function main() {
  log('--- FB runner listo (' +
    (UNLIMITED ? 'sin limite: todas las cuentas' : 'meta ' + GOAL + (FINAL_GOAL > GOAL ? ', final ' + FINAL_GOAL : '')) +
    ', equipos ' + (process.env.CX_FB_DEVICES || '1-20') + ', tope ' +
    ((UNLIMITED && PER_DEVICE <= 0) || PER_DEVICE < 0 ? 'sin tope' : (PER_DEVICE || 'auto')) +
    ', lote max ' + MAX_BATCH + ', cola: ' + QUEUE + ')');
  for (;;) {
    try {
      const posts = readPosts();
      const state = loadState();
      const cov = coverage.load(posts);
      const publicLikes = readPublicLikes();
      const likesOf = (p) => Number.isFinite(publicLikes[p.url]) ? publicLikes[p.url] : count(state, p.url);
      const belowGoal = (p) => {
        const v = publicLikes[p.url];
        return Number.isFinite(v) ? v < GOAL : count(state, p.url) < GOAL;
      };
      // El canario corre aunque la publicacion ya haya llegado a la meta:
      // sirve para revisar el Like en un equipo antes del lote completo.
      let pending;
      let phase = 1;
      if (CANARY > 0) {
        pending = posts.slice(0, 20);
      } else if (TWO_PHASE) {
        // Fase 1: prioridad a las publicaciones con menos Likes reales (<GOAL),
        // de menor a mayor. Las que ya llegaron a GOAL esperan a la fase final.
        const below = posts
          .filter(p => belowGoal(p))
          .sort((a, b) => likesOf(a) - likesOf(b) || count(state, a.url) - count(state, b.url));
        if (below.length) {
          pending = below;
          phase = 1;
        } else {
          phase = 2;
          pending = posts
            .filter(p => count(state, p.url) < FINAL_GOAL)
            .sort((a, b) => likesOf(a) - likesOf(b) || count(state, a.url) - count(state, b.url));
        }
      } else if (UNLIMITED) {
        // Sin limite de Likes (por defecto): todo lo que este en la cola se
        // trabaja con todas las cuentas de cada equipo.
        pending = posts.slice();
      } else {
        pending = posts.filter(p => count(state, p.url) < FINAL_GOAL);
      }
      if (!pending.length) { await sleep(30000); continue; }

      if (!(await waitIdle(WAIT_HOURS * 3600 * 1000, 'fb'))) continue;

      const targetGoal = (TWO_PHASE && phase === 1) ? GOAL : FINAL_GOAL;
      const removeDone = UNLIMITED || targetGoal >= FINAL_GOAL;
      const goalReached = (p) => {
        // Sin limite: nunca se corta a mitad; al final salen de la cola como
        // completadas despues de intentar todas las cuentas.
        if (UNLIMITED) return false;
        if (TWO_PHASE && phase === 1) {
          const v = publicLikes[p.url];
          if (Number.isFinite(v)) return v >= GOAL;
        }
        return count(state, p.url) >= targetGoal;
      };
      const batch = pending.slice(0, MAX_BATCH);
      if (TWO_PHASE) {
        log('fb: fase ' + phase + ' meta ' + targetGoal + ' - ' + batch.length +
          ' publicacion(es), de menor a mayor: ' +
          batch.map(p => (Number.isFinite(publicLikes[p.url]) ? 'pub ' + publicLikes[p.url] : 'int ' + count(state, p.url)) + ' ' + (p.author || p.url)).join(' | '));
      } else if (UNLIMITED) {
        log('fb: lote sin limite - ' + batch.length +
          ' publicacion(es), todas las cuentas: ' +
          batch.map(p => 'int ' + count(state, p.url) + ' ' + (p.author || p.url)).join(' | '));
      }
      const startCount = {};
      for (const p of batch) startCount[p.url] = count(state, p.url);

      // Contexto por publicacion: en que pasada se proceso por ultima vez y
      // con que indice, para leer bien el log de esa pasada.
      const ctx = new Map();
      const remember = (list, t0) => {
        for (let i = 0; i < list.length; i++) ctx.set(list[i].url, { baseT: t0, k: i });
      };

      const runPass = async (list, only, cap, label) => {
        const t0 = new Date().toISOString();
        if (!(await pass(list, only, cap, coverage.skipPairs(cov)))) return false;
        if (!(await waitIdle(WAIT_HOURS * 3600 * 1000, label))) return false;
        const entries = await logEntries();
        collect(entries, t0, list, state);
        coverage.applyEntries(cov, entries, t0, list);
        coverage.save(cov, posts);
        writeJsonAtomic(STATE, state);
        remember(list, t0);
        const s = coverage.summaryFor(cov, posts);
        log('fb: cobertura ' + s.confirmed + '/' + s.total + ' confirmados, ' +
          s.already + ' ya tenian, ' + s.skipped + ' omitidas por plan, ' +
          s.pending + ' pendientes, ' + s.failed + ' fallos, ' + s.impossible + ' imposibles');
        return true;
      };

      if (!(await runPass(batch, null, undefined, 'fb principal'))) continue;
      for (let k = 0; k < batch.length; k++) {
        log('fb: post ' + (k + 1) + ' confirmados=' + count(state, batch[k].url) +
          ' ' + batch[k].url);
      }

      // Canario: no seguir con reintentos ni lote completo. El objetivo es
      // revisar que la publicacion y el Like sean los correctos.
      if (CANARY > 0) {
        log('fb: canario terminado (' + CANARY + ' cuenta(s) por equipo). ' +
          'Revisa que el Like sea el correcto antes del lote completo.');
        return;
      }

      // Reintentos: solo cuentas que fallaron en ese post.
      for (let round = 1; round <= MAX_ROUNDS; round++) {
        const need = batch.filter(p => !goalReached(p));
        if (!need.length) break;
        let entries = await logEntries();
        let tried = 0;
        for (const p of need) {
          const c = ctx.get(p.url);
          if (!c) continue;
          const pend = pendingFor(entries, c.baseT, c.k);
          // Sumar lo pendiente que quedó guardado en el ledger (sobrevive
          // reinicios y pasadas anteriores).
          const led = coverage.pendingByPost(cov, [p])[p.url] || {};
          for (const [dev, names] of Object.entries(led)) {
            if (!pend[dev]) pend[dev] = [];
            for (const n of names) {
              if (!pend[dev].some(x => normName(x) === normName(n))) pend[dev].push(n);
            }
          }
          if (!Object.keys(pend).length) continue;
          tried++;
          log('fb: reintento post ' + (c.k + 1) + ' en ' + Object.keys(pend).length + ' equipo(s)');
          if (!(await runPass([p], pend, 0, 'fb retry'))) continue;
          entries = await logEntries();
        }
        if (!tried) break;
      }

      // Si falta y ya no hay cuentas pendientes, una pasada SIN tope antes de
      // darla por agotada: el tope pudo dejar cuentas sin usar. Sin meta
      // (UNLIMITED) ya se trabajo sin tope desde el inicio.
      let entries = await logEntries();
      const short = batch.filter(p => !goalReached(p));
      if (short.length && !UNLIMITED) {
        const noPending = short.filter(p => {
          const c = ctx.get(p.url);
          const logPending = c ? Object.keys(pendingFor(entries, c.baseT, c.k)).length : 0;
          return logPending === 0;
        });
        if (noPending.length) {
          log('fb: pasada sin tope para ' + noPending.length + ' publicacion(es)');
          if (await runPass(noPending, null, 0, 'fb sin tope')) entries = await logEntries();
        }
      }

      // Clasificacion final.
      entries = await logEntries();
      const doneUrls = [];
      const exhausted = [];
      for (const p of batch) {
        const n = count(state, p.url);
        log('fb: FINAL post=' + n + ' ' + p.url);
        // Sin limite: ya se intentaron todas las cuentas (pasada + reintentos);
        // la publicacion sale de la cola como completada.
        if (UNLIMITED) { doneUrls.push(p.url); continue; }
        if (goalReached(p)) { doneUrls.push(p.url); continue; }
        const c = ctx.get(p.url);
        const logPending = c ? Object.keys(pendingFor(entries, c.baseT, c.k)).length : 0;
        const ledPending = Object.keys(coverage.pendingByPost(cov, [p])[p.url] || {}).length;
        const noPending = logPending === 0 && ledPending === 0;
        const grew = n > (startCount[p.url] || 0);
        if (noPending || !grew) exhausted.push(p);
      }
      {
        const s = coverage.summaryFor(cov, posts);
        log('fb: COBERTURA total=' + s.total + ' confirmados=' + s.confirmed +
          ' ya_tenian=' + s.already + ' omitidas_plan=' + s.skipped +
          ' pendientes=' + s.pending + ' fallos=' + s.failed + ' imposibles=' + s.impossible);
        coverage.save(cov, posts);
      }

      if (doneUrls.length && removeDone) {
        writeJsonAtomic(QUEUE, readPosts().filter(p => !doneUrls.includes(p.url)));
        log('fb: salieron ' + doneUrls.length + ' de la cola (' +
          (UNLIMITED ? 'todas las cuentas' : 'meta ' + targetGoal) + ')');
      } else if (doneUrls.length && !removeDone) {
        log('fb: ' + doneUrls.length + ' publicacion(es) llegaron a meta ' + targetGoal +
          ' (siguen en cola para la fase final ' + FINAL_GOAL + ')');
      }
      if (exhausted.length) moveToStuck(exhausted, state, 'sin avance o sin cuentas nuevas');
      if (!doneUrls.length && !exhausted.length) {
        log('fb: sin avance; esperando 5 min antes de reintentar');
        await sleep(5 * 60 * 1000);
      }
    } catch (e) {
      log('fb: error de ciclo: ' + e.message);
      await sleep(15000);
    }
  }
}

if (require.main === module) {
  main().catch(e => { log('fb: ERROR FATAL ' + e.message); process.exit(1); });
}

module.exports = { collect, pendingFor, loadState, migrateConfirmed, normName, count, perDeviceCap, readPosts, isConfirmedDetail, isAlreadyDetail };
