'use strict';

// Facebook: recorrido de cuentas con una sola reacción por corrida.

const fs = require('fs');
const path = require('path');
const ui = require('./ui');
const accounts = require('./accounts');
const passwords = require('./passwords');
const post = require('./post');
const { resolveFacebookUrl } = require('./url');
const { adbText } = require('../core/adb');
const { sleep } = require('../core/util');
const { state } = require('../core/state');
const { sleepStop, throwIfStopped } = require('../core/errors');
const { normalizeMaxAccounts, normalizePace, paceDelay } = require('../core/config');

async function batteryLevel(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'battery']);
    const m = /level:\s*(\d+)/.exec(out);
    return m ? Number(m[1]) : null;
  } catch (e) { return null; }
}

function hardBlock(kind) {
  return ['checkpoint', 'suspended', 'blocked', 'session'].includes(kind);
}

// --- Plan de reacciones por publicacion -----------------------------------
// Acepta:
//   ["like","love"]                         (rotacion simple, compatibilidad)
//   "like:70,love:20,care:10"               (porcentajes)
//   { like: 120, love: 40, mode: "count" }  (cantidades)
//   { like: 70, love: 20, remainder: "omit" }
function hashStr(s) {
  let h = 2166136261 >>> 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function reactionWeightSum(weights) {
  return Object.values(weights || {}).reduce((a, b) => a + (Number(b) || 0), 0);
}

function planFromWeights(weights, mode, remainder) {
  const sum = reactionWeightSum(weights);
  if (!sum) return null;
  const m = String(mode || '').toLowerCase();
  const isCount = m ? m === 'count' : sum > 100.5;
  return {
    mode: isCount ? 'count' : 'percent',
    weights,
    remainder: String(remainder || 'omit').toLowerCase() === 'like' ? 'like' : 'omit'
  };
}

function parseReactionPlan(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const list = raw.map(r => post.normalizeReaction(r)).filter(Boolean);
    return list.length ? { mode: 'cycle', list } : null;
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    if (!/[:=]/.test(text)) {
      const list = text.split(/[,\s]+/).filter(Boolean).map(r => post.normalizeReaction(r));
      return list.length ? { mode: 'cycle', list } : null;
    }
    const weights = {};
    for (const part of text.split(/[,\s]+/).filter(Boolean)) {
      const m = /^([a-z]+)\s*[:=]\s*(\d+(?:\.\d+)?)$/i.exec(part);
      if (!m) continue;
      weights[post.normalizeReaction(m[1])] = Number(m[2]);
    }
    return Object.keys(weights).length ? planFromWeights(weights) : null;
  }
  if (typeof raw === 'object') {
    const weights = {};
    for (const [k, v] of Object.entries(raw)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0) continue;
      weights[post.normalizeReaction(k)] = n;
    }
    if (!Object.keys(weights).length) return null;
    return planFromWeights(weights, raw.mode, raw.remainder);
  }
  return null;
}

function allocateCounts(weights, count) {
  const total = reactionWeightSum(weights);
  const out = {};
  if (!total || count <= 0) return out;
  const frac = {};
  let used = 0;
  for (const [r, w] of Object.entries(weights)) {
    const v = (w / total) * count;
    const base = Math.floor(v);
    out[r] = base;
    frac[r] = v - base;
    used += base;
  }
  let left = Math.max(0, count - used);
  const order = Object.keys(weights).sort((a, b) => (frac[b] - frac[a]) || a.localeCompare(b));
  let i = 0;
  while (left > 0 && order.length) {
    out[order[i % order.length]]++;
    left--;
    i++;
  }
  return out;
}

function expandCounts(counts) {
  const out = [];
  for (const [r, n] of Object.entries(counts)) {
    for (let i = 0; i < n; i++) out.push(r);
  }
  return out;
}

function buildReactionDeck(plan, count, opts, deviceId) {
  if (!plan || count <= 0) return [];
  if (plan.mode === 'cycle') {
    const out = [];
    for (let i = 0; i < count; i++) out.push(plan.list[i % plan.list.length]);
    return out;
  }
  if (plan.mode === 'count') {
    // Reparte las cantidades entre los equipos del lote. El numero de equipo
    // se toma del cuerpo del lote (deviceIds) para que los reintentos tambien
    // repartan bien.
    const ids = Array.isArray(opts.deviceIds) ? opts.deviceIds : [];
    const n = ids.length;
    const idx = Math.max(0, ids.indexOf(deviceId));
    const quotas = {};
    for (const [r, c] of Object.entries(plan.weights)) {
      const base = n > 0 ? Math.floor(c / n) : c;
      const extra = n > 0 ? (c % n) : 0;
      quotas[r] = base + (idx < extra ? 1 : 0);
    }
    const qsum = reactionWeightSum(quotas);
    if (qsum <= 0) return [];
    if (qsum >= count) return expandCounts(allocateCounts(quotas, count));
    const list = expandCounts(allocateCounts(quotas, qsum));
    if (plan.remainder === 'like') {
      while (list.length < count) list.push('Like');
    }
    return list;
  }
  // Porcentajes: si suman menos de 100, el resto se omite o se rellena con Like.
  const sum = reactionWeightSum(plan.weights);
  const specified = Math.min(100, sum);
  if (specified <= 0) return [];
  const target = Math.round((count * specified) / 100);
  const list = expandCounts(allocateCounts(plan.weights, target));
  if (plan.remainder === 'like') {
    while (list.length < count) list.push('Like');
  }
  return list.slice(0, count);
}

function assignReactions(plan, order, item, opts, deviceId) {
  const map = new Map();
  if (!plan) return map;
  if (plan.mode === 'cycle') {
    for (const name of order) {
      const idx = hashStr('cycle|' + String(item.url || '') + '|' + name) % plan.list.length;
      map.set(name, plan.list[idx]);
    }
    return map;
  }
  const deck = buildReactionDeck(plan, order.length, opts, deviceId);
  const sorted = [...order].sort((a, b) => {
    const ha = hashStr('deck|' + String(item.url || '') + '|' + deviceId + '|' + a);
    const hb = hashStr('deck|' + String(item.url || '') + '|' + deviceId + '|' + b);
    return (ha - hb) || a.localeCompare(b);
  });
  for (let i = 0; i < sorted.length && i < deck.length; i++) {
    map.set(sorted[i], deck[i]);
  }
  return map;
}

function planSummary(plan) {
  if (!plan) return 'Like';
  if (plan.mode === 'cycle') return plan.list.join(', ');
  const parts = Object.entries(plan.weights)
    .map(([r, n]) => r + ':' + n + (plan.mode === 'percent' ? '%' : ''));
  return parts.join(', ') + (plan.remainder === 'omit' ? ' (resto omitido)' : '');
}

function passwordLivePath() {
  return path.join(__dirname, '..', '..', 'scripts', 'fb-password-live.json');
}

function updatePasswordLive(deviceId, name, status, extra) {
  const file = passwordLivePath();
  let data = {};
  try {
    const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (cur && typeof cur === 'object' && !Array.isArray(cur)) data = cur;
  } catch (e) { /* archivo nuevo */ }
  data[String(deviceId)] = Object.assign({
    deviceId: String(deviceId),
    account: name,
    status,
    updatedAt: new Date().toISOString()
  }, extra || {});
  try {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch (e) { /* no bloquear el lote */ }
}

// ---------------------------------------------------------------- login auto
// La contrasena escrita a mano en el telefono NO se puede leer (Android la
// oculta). En su lugar se guarda una vez en el baul local y aqui se escribe
// automaticamente cuando Facebook la pide.

function findPasswordField(xml) {
  const list = ui.nodes(xml).filter(n => !!ui.bounds(n));
  // 1) Cualquier nodo marcado como campo de contraseña, sin importar la clase.
  const flagged = list.find(n => ui.attr(n, 'password') === 'true');
  if (flagged) return flagged;

  // 2) Cualquier EditText (o clase que lo contenga), priorizando el que
  // tenga etiqueta de contraseña.
  const edits = list.filter(n => /EditText/i.test(ui.attr(n, 'class')));
  const labeled = edits.find(n => {
    const lab = accounts.plain(ui.label(n) + ' ' + ui.attr(n, 'hint'));
    return /contrasena|password/.test(lab);
  });
  if (labeled) return labeled;

  // 3) Campo personalizado que solo expone "Contraseña" como etiqueta.
  const custom = list.find(n => {
    if (!ui.clickable(n)) return false;
    const lab = accounts.plain(ui.label(n));
    return /^(contrasena|password|contrasena actual|current password)$/.test(lab);
  });
  if (custom) return custom;

  // 4) Ultimo EditText de la pantalla.
  return edits.length ? edits[edits.length - 1] : null;
}

function findLoginButton(xml) {
  const exact = /^(iniciar sesion|log in|entrar|continuar|continue|sign in|siguiente|next)$/;
  let fallback = null;
  for (const n of ui.nodes(xml)) {
    const lab = accounts.plain(ui.label(n));
    if (!exact.test(lab)) continue;
    if (ui.clickable(n)) return n;
    if (!fallback) fallback = n;
  }
  return fallback;
}

async function dismissSessionGate(deviceId, xml) {
  const all = accounts.plain(ui.texts(xml).join(' '));
  if (!/sesion caducada|session expired|vuelve a iniciar sesion|log in to continue/.test(all)) return false;
  const ok = ui.find(xml, n => {
    if (!ui.clickable(n)) return false;
    return /^(aceptar|ok|entendido|continuar|continue)$/.test(accounts.plain(ui.label(n)));
  });
  if (!ok) return false;
  try { await ui.tapNode(deviceId, ok); } catch (e) { return false; }
  await sleep(2500);
  return true;
}

// Contraseñas a probar para una cuenta: primero la guardada en el baúl y
// después las alternativas conocidas (el usuario maneja varias contraseñas).
// Nunca se escriben en los logs.
function passwordCandidatesFor(name) {
  const out = [];
  const add = (p) => {
    const s = String(p == null ? '' : p);
    if (s && !out.includes(s)) out.push(s);
  };
  let stored = '';
  try { stored = passwords.getPassword(name); } catch (e) { /* sin baul */ }
  add(stored);
  try {
    const extra = typeof passwords.getCandidates === 'function' ? passwords.getCandidates() : [];
    for (const p of extra) add(p);
  } catch (e) { /* sin candidatas */ }
  return { stored, list: out };
}

function looksLikeWrongPassword(xml) {
  const t = accounts.plain(ui.texts(xml).join(' '));
  return /incorrecta|incorrect|wrong password|password (you entered )?is|contrasena.*(no es|no coincide)|vuelve a intentarlo|intentalo de nuevo|intentalo otra vez/.test(t);
}

// Tras una contraseña incorrecta Facebook muestra un cuadro de alerta
// ("Contraseña incorrecta" con botones "Obtener código" y "Aceptar"). Hay que
// cerrarlo con "Aceptar" para que vuelva a aparecer el campo de contraseña y
// poder probar la siguiente candidata.
async function dismissWrongPasswordDialog(deviceId, xml) {
  if (!xml) return false;
  const t = accounts.plain(ui.texts(xml).join(' '));
  if (!/contrasena incorrecta|password incorrect|incorrect password|wrong password|la contrasena que ingresaste es incorrecta/i.test(t)) return false;
  const ok = ui.find(xml, n => {
    if (!ui.clickable(n)) return false;
    return /^(aceptar|ok|entendido)$/.test(accounts.plain(ui.label(n)));
  });
  if (!ok) return false;
  try { await ui.tapNode(deviceId, ok); } catch (e) { return false; }
  await sleep(1200);
  return true;
}

// Detecta el nombre de la cuenta que aparece en la pantalla de inicio de
// sesión de Meta ("Inicia sesión para usar tus perfiles, incluido X.").
function loginAccountOnScreen(xml) {
  if (!xml) return '';
  const texts = ui.texts(xml).map(s => String(s || '').trim()).filter(Boolean);
  for (const tx of texts) {
    let m = /(?:incluido|including)\s+(.+?)\.\s*$/i.exec(tx);
    if (m && m[1] && m[1].trim().length >= 2 && m[1].trim().length < 60) return m[1].trim();
    m = /\(([^()]{2,60})\),?\s*(?:Facebook|Meta)?\s*$/i.exec(tx);
    if (m && /cuenta de meta|meta account|ver detalles de la cuenta/i.test(tx)) return m[1].trim();
  }
  const all = accounts.plain(texts.join(' '));
  let best = '';
  try {
    for (const e of passwords.listEntries()) {
      const key = passwords.normName(e.name);
      if (key && key.length > best.length && all.includes(key)) best = e.name;
    }
  } catch (e) { /* sin baul */ }
  return best;
}

async function fillAndSubmitPassword(deviceId, field, pw) {
  const b = field ? ui.bounds(field) : null;
  if (!b) return false;
  const cx = Math.round((b.x1 + b.x2) / 2);
  const cy = Math.round((b.y1 + b.y2) / 2);
  await ui.tap(deviceId, cx, cy);
  await sleep(600);

  // Vaciar el campo (select all + delete). Si el telefono no soporta
  // keycombination, se borra con retrocesos.
  let cleared = false;
  try {
    await adbText(['-s', deviceId, 'shell', 'input', 'keycombination', '113', '29']);
    await sleep(250);
    await ui.keyevent(deviceId, 67);
    cleared = true;
  } catch (e) { cleared = false; }
  if (!cleared) {
    for (let i = 0; i < 60; i++) await ui.keyevent(deviceId, 67);
  }
  await sleep(300);
  try { await ui.typeText(deviceId, pw); } catch (e) { return false; }
  await sleep(800);

  let filled = null;
  try { filled = await ui.dump(deviceId, 'login-auto-filled'); } catch (e) {}
  const btn = filled ? findLoginButton(filled) : null;
  if (btn) {
    try { await ui.tapNode(deviceId, btn); } catch (e) { /* se intenta Enter */ }
  } else {
    try { await ui.keyevent(deviceId, 66); } catch (e) {}
  }
  return true;
}

async function tryStoredLogin(deviceId, name, log) {
  let cand = { stored: '', list: [] };
  try { cand = passwordCandidatesFor(name); } catch (e) {
    return { tried: true, ok: false, reason: 'no se pudo abrir el baul de contraseñas' };
  }
  if (!cand.list.length) return { tried: false, ok: false };

  let xml = null;
  let field = null;
  for (let i = 0; i < 6 && !field; i++) {
    await sleep(i === 0 ? 400 : 1500);
    try { xml = await ui.dump(deviceId, 'login-auto-' + i); } catch (e) { continue; }
    const screenText = accounts.plain(ui.texts(xml).join(' '));
    if (/elige un perfil|usar otro perfil|otras cuentas|crear cuenta nueva/.test(screenText)) {
      return { tried: true, ok: false, reason: 'selector de perfiles; no se toca' };
    }
    if (await dismissWrongPasswordDialog(deviceId, xml)) {
      await sleep(1200);
      try { xml = await ui.dump(deviceId, 'login-auto-dialog-' + i); } catch (e) {}
    }
    if (await dismissSessionGate(deviceId, xml)) {
      await sleep(1500);
      try { xml = await ui.dump(deviceId, 'login-auto2-' + i); } catch (e) {}
    }
    field = xml ? findPasswordField(xml) : null;
  }
  if (!field) return { tried: true, ok: false, reason: 'no se encontró el campo de contraseña' };

  for (let ci = 0; ci < cand.list.length; ci++) {
    const pw = cand.list[ci];
    if (ci === 0) {
      log('info', `PASSWORD equipo ${deviceId} cuenta ${name}: contraseña guardada; llenando automáticamente`);
    } else {
      log('info', `PASSWORD equipo ${deviceId} cuenta ${name}: probando contraseña alternativa (${ci + 1}/${cand.list.length})`);
    }
    const filled = await fillAndSubmitPassword(deviceId, field, pw);
    if (!filled) return { tried: true, ok: false, reason: 'no se pudo escribir la contraseña' };

    let loggedIn = false;
    let gateReason = '';
    for (let i = 0; i < 20; i++) {
      await sleep(1500);
      try {
        const fg = await ui.foreground(deviceId);
        if (/FbMainTabActivity|ImmersiveActivity/i.test(fg.activity || '')) {
          try { await ui.dismissSystemDialog(deviceId); } catch (e) {}
          loggedIn = true;
          break;
        }
      } catch (e) { /* seguir esperando */ }

      // Si Facebook ya marcó la contraseña como incorrecta, pasar a la
      // siguiente candidata sin esperar el tiempo completo.
      if (i >= 2) {
        let check = null;
        try { check = await ui.dump(deviceId, 'login-auto-check-' + ci); } catch (e) {}
        if (check) {
          const t = accounts.plain(ui.texts(check).join(' '));
          if (/elige un perfil|usar otro perfil|crear cuenta nueva/.test(t)) {
            return { tried: true, ok: false, reason: 'selector de perfiles; no se toca' };
          }
          if (/checkpoint|confirma tu identidad|verifica tu identidad|cuenta suspendida|bloqueado temporalmente|intenta mas tarde|try again later/.test(t)) {
            return { tried: true, ok: false, reason: 'Facebook pide verificación; no se toca' };
          }
          if (looksLikeWrongPassword(check)) {
            await dismissWrongPasswordDialog(deviceId, check);
            break;
          }
        }
      }
    }

    if (loggedIn) {
      if (pw !== cand.stored) {
        try { passwords.setPassword(name, pw); } catch (e) { /* no bloquear el login */ }
        log('info', `PASSWORD equipo ${deviceId} cuenta ${name}: contraseña correcta encontrada; guardada en el baúl`);
      }
      return { tried: true, ok: true, usedAlternative: pw !== cand.stored };
    }

    // Preparar el campo (con bounds frescos) para la siguiente candidata.
    let nextXml = null;
    try { nextXml = await ui.dump(deviceId, 'login-auto-next-' + ci); } catch (e) {}
    if (nextXml) {
      if (looksLikeWrongPassword(nextXml)) {
        await dismissWrongPasswordDialog(deviceId, nextXml);
        await sleep(1000);
        try { nextXml = await ui.dump(deviceId, 'login-auto-next2-' + ci); } catch (e) {}
      }
      if (nextXml) {
        const t = accounts.plain(ui.texts(nextXml).join(' '));
        if (/elige un perfil|usar otro perfil|crear cuenta nueva/.test(t)) {
          return { tried: true, ok: false, reason: 'selector de perfiles; no se toca' };
        }
        if (/checkpoint|confirma tu identidad|verifica tu identidad|cuenta suspendida|bloqueado temporalmente|intenta mas tarde|try again later/.test(t)) {
          return { tried: true, ok: false, reason: 'Facebook pide verificación; no se toca' };
        }
        const f2 = findPasswordField(nextXml);
        if (f2) field = f2; else break;
      } else {
        break;
      }
    } else {
      break;
    }
  }
  return { tried: true, ok: false, reason: 'la contraseña guardada no fue aceptada' };
}

// La sesion caduco: cerrar Facebook, volver a abrirlo y entrar con el MISMO
// perfil. Si aparece la pantalla de contrasena, se usa la del baul.
async function reloginSameProfile(deviceId, name, ctx) {
  const { log, state, stopped } = ctx;
  if (state.stop || (stopped && stopped())) return false;
  log('warn', `RELOGIN equipo ${deviceId} cuenta ${name}: reiniciando Facebook y reingresando al mismo perfil`);
  try { await ui.resetToFeed(deviceId); } catch (e) { /* seguir */ }
  await sleep(1500);

  let xml = null;
  try { xml = await ui.dump(deviceId, 'relogin-start'); } catch (e) { /* seguir */ }
  const screen = xml ? accounts.plain(ui.texts(xml).join(' ')) : '';
  if (/elige un perfil|otras cuentas|usar otro perfil|crear cuenta nueva/i.test(screen)) {
    try { await accounts.pickFromChooser(deviceId, name); } catch (e) { /* seguir */ }
    await sleep(2500);
    try { xml = await ui.dump(deviceId, 'relogin-after-pick'); } catch (e) { /* seguir */ }
  }

  // Si ya abrio el feed, comprobar que sea el mismo perfil.
  for (let i = 0; i < 3; i++) {
    try {
      const fg = await ui.foreground(deviceId);
      if (/FbMainTabActivity|ImmersiveActivity/i.test(fg.activity || '')) {
        const cur = await accounts.currentAccount(deviceId, true).catch(() => '');
        if (cur && accounts.plain(cur) === accounts.plain(name)) return true;
        if (cur) break;
      }
    } catch (e) { /* seguir */ }
    await sleep(1500);
  }

  // Si quedo en otro perfil, cambiar al mismo.
  try {
    const cur = await accounts.currentAccount(deviceId, false).catch(() => '');
    if (cur && accounts.plain(cur) !== accounts.plain(name)) {
      const sw = await accounts.switchTo(deviceId, name);
      if (sw && sw.ok) return true;
      try { xml = await ui.dump(deviceId, 'relogin-after-switch'); } catch (e) { /* seguir */ }
    }
  } catch (e) { /* seguir */ }

  // Si hay pantalla de contrasena, usar la del baul.
  try {
    const fg = await ui.foreground(deviceId).catch(() => ({ activity: '' }));
    const text = xml ? accounts.plain(ui.texts(xml).join(' ')) : '';
    if (/login|loggedout|logout/i.test(fg.activity || '') ||
        /contrasena|password|iniciar sesion|ingresa tu/.test(text)) {
      const r = await tryStoredLogin(deviceId, name, log);
      if (r.ok) return true;
    }
  } catch (e) { /* seguir */ }

  // Esperar a que vuelva el feed con el mismo perfil.
  for (let i = 0; i < 8; i++) {
    await sleep(2000);
    if (state.stop || (stopped && stopped())) return false;
    try {
      const fg = await ui.foreground(deviceId);
      if (/FbMainTabActivity|ImmersiveActivity/i.test(fg.activity || '')) {
        const cur = await accounts.currentAccount(deviceId, true).catch(() => '');
        if (cur && accounts.plain(cur) === accounts.plain(name)) return true;
      }
    } catch (e) { /* seguir */ }
  }
  return false;
}

// La cuenta pide contrasena: si hay una guardada se llena sola; si no, el
// equipo espera a que el usuario la ingrese en el telefono. Luego sigue.
async function waitForManualLogin(deviceId, name, ctx) {
  const { log, setState, state, stopped } = ctx;
  const t0 = Date.now();
  const timeout = Math.max(60000, Number(process.env.CX_FB_PASSWORD_WAIT_MS || 15 * 60 * 1000) || 15 * 60 * 1000);

  let autoTried = false;
  try {
    const auto = await tryStoredLogin(deviceId, name, log);
    autoTried = !!auto.tried;
    if (auto.ok) {
      updatePasswordLive(deviceId, name, 'done', { current: name, since: new Date(t0).toISOString(), auto: true });
      log('info', `PASSWORD equipo ${deviceId} cuenta ${name}: contraseña guardada aplicada; continuando`);
      return true;
    }
    if (auto.tried && !auto.ok) {
      if (/no fue aceptada/i.test(auto.reason || '')) {
        updatePasswordLive(deviceId, name, 'rejected', { reason: auto.reason });
        try {
          const file = path.join(__dirname, '..', '..', 'scripts', 'fb-password-rejected.json');
          let list = [];
          try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* archivo nuevo */ }
          if (!Array.isArray(list)) list = [];
          if (!list.some(x => x && x.account === name && x.deviceId === deviceId)) {
            list.push({ account: name, deviceId, reason: auto.reason, at: new Date().toISOString() });
            fs.writeFileSync(file, JSON.stringify(list, null, 2) + '\n');
          }
        } catch (e) { /* no bloquear el lote */ }
        log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: contraseña guardada rechazada; se omite para corregirla`);
        return false;
      }
      log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: ${auto.reason}; se espera contraseña manual`);
    }
  } catch (e) {
    autoTried = true;
    log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: fallo el auto-llenado (${e.message}); se espera manual`);
  }

  updatePasswordLive(deviceId, name, 'waiting', { since: new Date(t0).toISOString() });
  log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: esperando contraseña manual (no se toca la pantalla)`);
  setState('wait', `PASSWORD ${name}: esperando contraseña manual en ${deviceId}`);

  let lastLog = Date.now();
  let lastVaultCheck = Date.now();
  let feedSeen = 0;
  while (Date.now() - t0 < timeout) {
    if (state.stop || stopped()) {
      updatePasswordLive(deviceId, name, 'stopped');
      return false;
    }
    if (state.paused) {
      await sleep(1000);
      continue;
    }
    await sleep(4000);
    try {
      const fg = await ui.foreground(deviceId);
      if (/FbMainTabActivity|ImmersiveActivity/i.test(fg.activity || '')) {
        feedSeen++;
        if (feedSeen < 2) continue;
        try { await ui.dismissSystemDialog(deviceId); } catch (e) {}
        let cur = '';
        try { cur = await accounts.currentAccount(deviceId, true); } catch (e) {}
        if (!cur) {
          try { cur = await accounts.currentAccount(deviceId, false); } catch (e) {}
        }
        if (!cur) { feedSeen = 0; continue; }
        if (accounts.plain(cur) !== accounts.plain(name)) {
          updatePasswordLive(deviceId, name, 'mismatch', { current: cur, since: new Date(t0).toISOString() });
          log('warn', `PASSWORD equipo ${deviceId}: la sesión abrió ${cur}, no ${name}; no se continúa con otra cuenta`);
          return false;
        }
        updatePasswordLive(deviceId, name, 'done', { current: cur, since: new Date(t0).toISOString() });
        log('info', `PASSWORD equipo ${deviceId} cuenta ${name}: contraseña ingresada; continuando`);
        log('info', `PASSWORD equipo ${deviceId} cuenta ${name}: para guardarla y automatizarla, usa PONER-CONTRASENA.bat`);
        return true;
      }
      feedSeen = 0;
    } catch (e) { /* seguir esperando */ }

    // Si el usuario agrega la contraseña al baul mientras esperamos, se
    // intenta el auto-llenado sin reiniciar el lote.
    if (!autoTried && Date.now() - lastVaultCheck > 8000) {
      lastVaultCheck = Date.now();
      let pw = '';
      try { pw = passwords.getPassword(name); } catch (e) {}
      if (pw) {
        autoTried = true;
        const r = await tryStoredLogin(deviceId, name, log);
        if (r.ok) {
          updatePasswordLive(deviceId, name, 'done', { current: name, since: new Date(t0).toISOString(), auto: true });
          log('info', `PASSWORD equipo ${deviceId} cuenta ${name}: contraseña guardada aplicada; continuando`);
          return true;
        }
        log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: ${r.reason || 'la contraseña guardada no funcionó'}; se espera manual`);
      }
    }

    if (Date.now() - lastLog > 60000) {
      lastLog = Date.now();
      const min = Math.round((Date.now() - t0) / 60000);
      log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: sigue esperando contraseña (${min} min)`);
      updatePasswordLive(deviceId, name, 'waiting', {
        since: new Date(t0).toISOString(),
        waitedMin: min
      });
      setState('wait', `PASSWORD ${name}: esperando contraseña (${min} min)`);
    }
  }
  updatePasswordLive(deviceId, name, 'timeout', { since: new Date(t0).toISOString() });
  log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: tiempo de espera agotado; se omite por ahora`);
  return false;
}

async function runFacebookLoop(deviceId, opts, ctx) {
  const o = opts || {};
  const postUrl = String(o.postUrl || '').trim();
  const defaultPlan = parseReactionPlan(o.reactions) ||
    parseReactionPlan(o.reaction) ||
    { mode: 'cycle', list: ['Like'] };
  const fallbackReaction = defaultPlan.mode === 'cycle'
    ? defaultPlan.list[0]
    : 'Like';
  const maxAccounts = normalizeMaxAccounts(o.maxAccounts);
  const only = (Array.isArray(o.onlyAccounts) ? o.onlyAccounts : [])
    .map(x => String(x || '').trim()).filter(Boolean);
  // Pares ya cubiertos según el ledger del runner: cuenta normalizada -> urls.
  const skipPairs = {};
  if (o.skipPairs && typeof o.skipPairs === 'object' && !Array.isArray(o.skipPairs)) {
    for (const [k, v] of Object.entries(o.skipPairs)) {
      if (!Array.isArray(v) || !v.length) continue;
      const key = accounts.plain(k);
      if (key) skipPairs[key] = new Set(v.map(u => String(u || '').trim()).filter(Boolean));
    }
  }
  const returnToStart = o.returnToStart !== false;
  const pace = normalizePace(o.pace);

  const setState = (st, msg) => { try { ctx.setState(st, msg); } catch (e) {} };
  const log = (level, msg) => { try { ctx.log(level, msg); } catch (e) {} };
  const stopped = () => { try { return !!ctx.stopped(); } catch (e) { return false; } };

  if (!postUrl) throw new Error('Falta la URL de Facebook');

  setState('run', 'Comprobando dispositivo.');
  const st = await adbText(['-s', deviceId, 'get-state']);
  if (!/device/.test(st)) throw new Error('Dispositivo no disponible (' + st + ')');

  if (!(await ui.isInstalled(deviceId))) throw new Error('Facebook no está instalado');
  const version = await ui.appVersion(deviceId);

  const resolved = await resolveFacebookUrl(postUrl);
  // La app de Facebook ignora story.php y cae al feed; el enlace share si
  // abre la publicacion. Se abre con el original y se ancla con autor/texto.
  // La app respeta mejor el enlace original (m.facebook, fb.watch, share).
  // story.php y la URL canonica a veces caen al feed; el resolver se usa
  // solo para autor/texto.
  const openUrl = postUrl || resolved.url;
  const expectedAuthor = String(o.author || resolved.author || '').trim();
  const expectedText = String(o.text || resolved.text || '').trim();
  const expectedFingerprint = String(o.fingerprint || resolved.fingerprint || '').trim();

  const battery = await batteryLevel(deviceId);
  if (battery != null && battery <= 20) {
    log('warn', `#${ctx.no || ''} Batería al ${battery}%: conecta el móvil antes de un lote largo`.trim());
  }

  await ui.wake(deviceId);
  const rot = await ui.lockPortrait(deviceId);
  if (rot % 2 === 1) log('warn', 'La app sigue en horizontal; se intentará igual');

  // Evitar que el autocompletado de Android tape el formulario de login.
  try {
    await adbText(['-s', deviceId, 'shell', 'settings', 'put', 'secure', 'autofill_service', 'null']);
  } catch (e) { /* seguir */ }

  // Guardián: la app puede reactivar la auto-rotación; se refuerza vertical.
  // Cada 10 s para no competir con los volcados de UI de 20 equipos.
  const portraitGuard = setInterval(() => { ui.forcePortrait(deviceId).catch(() => {}); }, 10000);
  try {
  setState('run', 'Leyendo cuentas de Facebook.');
  await ui.resetToFeed(deviceId);

  let listed = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 3 && !listed; attempt++) {
    try {
      listed = await accounts.listAccounts(deviceId);
    } catch (e) {
      lastErr = e;
      // Si el teléfono se quedó en la pantalla de inicio de sesión de Meta
      // (pide contraseña), resolverla con el baúl antes de rendirse.
      let loginXml = '';
      try { loginXml = await ui.dump(deviceId, 'login-gate-' + attempt); } catch (e2) {}
      let pwOk = false;
      if (loginXml) {
        const gateTxt = accounts.plain(ui.texts(loginXml).join(' '));
        if (findPasswordField(loginXml) || /contrasena|password|inicia sesion en tu cuenta|log into your meta account|log in to your meta account/i.test(gateTxt)) {
          let who = loginAccountOnScreen(loginXml);
          if (!who) {
            try {
              const cur = await accounts.currentAccount(deviceId, false).catch(() => '');
              if (cur) who = cur;
            } catch (e3) { /* sin nombre */ }
          }
          if (who) {
            log('info', `PASSWORD equipo ${deviceId} cuenta ${who}: pantalla de inicio de sesión; llenando automáticamente`);
            try {
              const r = await tryStoredLogin(deviceId, who, log);
              if (r && r.ok) {
                pwOk = true;
                log('info', `PASSWORD equipo ${deviceId} cuenta ${who}: sesión iniciada; continuando con el lote`);
                await sleep(1500);
              } else if (r && r.reason) {
                log('warn', `PASSWORD equipo ${deviceId} cuenta ${who}: ${r.reason}`);
              }
            } catch (e4) {
              log('warn', `PASSWORD equipo ${deviceId}: fallo el auto-llenado (${e4.message})`);
            }
          }
        }
      }
      if (!pwOk) {
        if (attempt === 0) {
          await ui.resetToFeed(deviceId);
          await sleep(4500);
        } else {
          break;
        }
      }
    }
  }
  if (!listed) throw new Error('No se pudieron leer las cuentas: ' + (lastErr ? lastErr.message : 'error'));

  const allNames = listed.accounts || [];
  if (!allNames.length) throw new Error('No hay cuentas de Facebook en el selector');
  log('info', `Cuentas en Facebook: ${allNames.join(', ')}`);
  log('info', `Facebook ${version || '(versión no confirmada)'}`);
  log('info', `Publicación: ${openUrl}`);
  if (expectedAuthor) log('info', `Autor: ${expectedAuthor}`);

  const matches = name => !only.length ||
    only.some(x => accounts.plain(x) === accounts.plain(name));
  let names = allNames.filter(matches);
  if (!names.length) throw new Error('Ninguna cuenta coincide con la selección');

  const initialAccount = listed.current || names[0];
  const startAccount = names.some(n => accounts.plain(n) === accounts.plain(initialAccount))
    ? initialAccount
    : names[0];

  // Asignación estable: se calcula sobre todas las cuentas del equipo, antes
  // de filtrar los reintentos por onlyAccountsByDevice. Así una cuenta
  // conserva su reacción (Love/Like) aunque se reintente sola.
  let baseOrder = [startAccount, ...allNames.filter(n => accounts.plain(n) !== accounts.plain(startAccount))];
  if (maxAccounts > 0) baseOrder = baseOrder.slice(0, maxAccounts);
  let order = baseOrder.filter(matches);

  const postList = (Array.isArray(o.posts) && o.posts.length)
    ? o.posts
    : [{ url: openUrl, author: expectedAuthor, text: expectedText, fingerprint: expectedFingerprint }];
  const postPlans = postList.map(item => parseReactionPlan(item.reactions) || defaultPlan);
  const reactionByPost = postPlans.map((plan, pi) =>
    assignReactions(plan, baseOrder, postList[pi], o, deviceId));

  // Si el ledger ya cubrió todos los posts de una cuenta, no se cambia de
  // cuenta siquiera: es la mayor ganancia de velocidad al relanzar un lote.
  order = order.filter(name => {
    const sk = skipPairs[accounts.plain(name)];
    if (!sk || !sk.size) return true;
    return postList.some(item => !sk.has(item.url));
  });

  log('info', `Cuenta inicial ${initialAccount}. Orden: ${order.join(', ')}`);
  log('info', `Plan de reacciones: ${postPlans.map((p, i) =>
    `${i + 1}) ${planSummary(p)}`).join(' | ')}`);

  let ok = 0;
  let already = 0;
  let skipped = 0;
  let fail = 0;
  let consecutiveBlocks = 0;
  let stoppedFlag = false;
  const results = [];

  for (let i = 0; i < order.length; i++) {
    // La pausa se aplica entre cuentas: termina la cuenta actual y espera.
    while (state.paused && !state.stop) await sleep(400);
    if (state.stop || stopped()) { stoppedFlag = true; break; }
    throwIfStopped();

    const name = order[i];
    let accountReaction = fallbackReaction;
    const where = `Cuenta ${i + 1}/${order.length} ${name}`;
    setState('run', `${where}: cambiando de cuenta.`);

    let sw;
    try {
      sw = await accounts.switchTo(deviceId, name);
    } catch (e) {
      sw = { ok: false, error: e.message };
    }

    if (!sw.ok) {
      const xml = await ui.dump(deviceId, 'switch-fail');
      const block = sw.block
        ? { kind: sw.block, text: sw.error || 'sesión caducada' }
        : ui.detectBlock(xml);
      const isSession = sw.loggedOut || (block && block.kind === 'session');
      if (isSession) {
        // El usuario pidio esperar a que el escriba la contrasena. No se
        // automatiza nada en esa pantalla; solo se espera a que vuelva el feed.
        // Con CX_FB_SKIP_PASSWORD=1 se omite la cuenta y se cambia a otra.
        if (process.env.CX_FB_SKIP_PASSWORD === '1') {
          log('warn', `PASSWORD equipo ${deviceId} cuenta ${name}: se omite y se cambia de cuenta`);
        } else {
          let logged = false;
          try {
            logged = await reloginSameProfile(deviceId, name, { log, setState, state, stopped });
          } catch (e) {
            log('warn', `RELOGIN equipo ${deviceId} cuenta ${name}: fallo (${e.message})`);
          }
          if (!logged) {
            logged = await waitForManualLogin(deviceId, name, { log, setState, state, stopped });
          }
          if (logged) {
            sw = { ok: true, current: name, manual: true, relogin: true };
          }
        }
      }
      if (!sw.ok) {
        const detail = block
          ? (block.kind === 'session' ? 'sesión caducada, se omite' : block.text)
          : (sw.error || 'No se pudo cambiar de cuenta');
        skipped++;
        results.push({ name, status: 'skip', detail, block: block ? block.kind : 'account' });
        log('warn', `${where}: ${detail}`);

        if (sw.loggedOut || (block && block.kind === 'session')) {
          let backTo = '';
          const recovered = await accounts.pickFromChooser(deviceId, initialAccount).catch(() => false);
          if (recovered) {
            backTo = initialAccount;
          } else {
            // La cuenta inicial tambien puede pedir contraseña: se prueba el
            // selector completo y se sigue con la primera que abra sin pedirla.
            const any = await accounts.recoverAny(deviceId, name).catch(() => '');
            if (any) backTo = any;
          }
          if (!backTo) {
            stoppedFlag = true;
            log('err', 'No se pudo recuperar una cuenta valida; se detiene el equipo');
            break;
          }
          log('warn', `Sesión de ${name} caducada; vuelto a ${backTo}`);
          consecutiveBlocks = 0;
          await ui.resetToFeed(deviceId);
          continue;
        }

        if (block && hardBlock(block.kind)) {
          consecutiveBlocks++;
          if (consecutiveBlocks >= 2) {
            stoppedFlag = true;
            log('warn', 'Dos bloqueos consecutivos: se detiene este equipo');
            break;
          }
        } else {
          consecutiveBlocks = 0;
        }
        await ui.resetToFeed(deviceId);
        continue;
      }
    }

    consecutiveBlocks = 0;
    setState('run', `${where}: abriendo publicación.`);
    // Volver al feed solo si la app no esta al frente. Relanzarla siempre
    // costaba 4-8 s por cuenta; con la app ya abierta no aporta nada y el
    // enlace se abre igual con un intent.
    try {
      const fg0 = await ui.foreground(deviceId);
      if (!/com\.facebook\.katana/.test(fg0.pkg || '')) {
        await ui.resetToFeed(deviceId);
        await sleep(1200);
      } else {
        await sleep(300);
      }
    } catch (e) { /* se intenta igual */ }

    let res;
    if (postList.length) {
      // Una sola sesion de cuenta para TODAS las publicaciones del lote.
      let okPosts = 0;
      let skipPosts = 0;
      let failPosts = 0;
      let hardBlock = null;
      for (let pi = 0; pi < postList.length; pi++) {
        const item = postList[pi];
        const tag = `[${pi + 1}/${postList.length}]`;
        const reaction = reactionByPost[pi].get(name);
        if (!reaction) {
          skipPosts++;
          log('warn', `${where} ${tag}: sin reaccion asignada (omitida)`);
          continue;
        }
        // Par ya confirmado en una pasada anterior: no se vuelve a abrir.
        const covered = skipPairs[accounts.plain(name)];
        if (covered && covered.has(item.url)) {
          okPosts++;
          continue;
        }
        accountReaction = reaction;
        let r;
        try {
          r = await post.applyReaction(deviceId, item.url, reaction,
            item.author ?? expectedAuthor, item.text ?? expectedText,
            item.fingerprint ?? expectedFingerprint);
        } catch (e) {
          r = { status: 'fail', detail: e.message };
        }
        // Si quedó sin verificar, recargar y leer el estado real antes de
        // darla por perdida. No se vuelve a pulsar: solo se lee.
        if (r && r.status === 'unverified') {
          try {
            const v = await post.verifyReactionByReload(deviceId, item.url, reaction,
              item.author ?? expectedAuthor, item.text ?? expectedText,
              item.fingerprint ?? expectedFingerprint);
            if (v && v.confirmed) {
              r = { status: 'ok', reaction, author: r.author, detail: v.detail };
            }
          } catch (e) { /* se queda unverified */ }
        }
        if (r.status === 'ok' || r.status === 'already') {
          okPosts++;
          log('ok', `${where} ${tag}: ${r.detail}`);
        } else if (r.status === 'skip') {
          skipPosts++;
          if (r.block && hardBlock == null) hardBlock = r.block;
          log('warn', `${where} ${tag}: ${r.detail}`);
          if (r.block && hardBlock) break;
        } else {
          failPosts++;
          log('warn', `${where} ${tag}: ${r.detail || 'sin confirmar'}`);
        }
        // No se relanza la app entre publicaciones: la siguiente se abre con
        // un intent de URL (launchUrl), que funciona desde cualquier pantalla.
        // Antes se hacia force-stop + relanzar por cada post (~6-8 s cada uno).
        await sleep(600);
      }
      res = {
        status: okPosts === postList.length ? 'ok' : (okPosts > 0 ? 'partial' : (hardBlock ? 'skip' : 'fail')),
        detail: `${okPosts}/${postList.length} publicaciones`,
        block: hardBlock || undefined,
        author: '',
        reaction: accountReaction
      };
    } else {
      try {
        res = await post.applyReaction(deviceId, openUrl, accountReaction, expectedAuthor, expectedText, expectedFingerprint);
      } catch (e) {
        res = { status: 'fail', detail: e.message, author: '', reaction: accountReaction };
      }
    }

    if (res.status === 'ok') {
      ok++;
      results.push({ name, status: 'ok', detail: res.detail, author: res.author, reaction: accountReaction });
      log('ok', `${where}: ${res.detail}`);
    } else if (res.status === 'already') {
      already++;
      results.push({ name, status: 'already', detail: res.detail, author: res.author, reaction: accountReaction });
      log('ok', `${where}: ya tenía ${accountReaction}`);
    } else if (res.status === 'partial') {
      fail++;
      results.push({ name, status: 'partial', detail: res.detail, author: res.author, reaction: accountReaction });
      log('warn', `${where}: ${res.detail}`);
      consecutiveBlocks = 0;
    } else if (res.status === 'unverified') {
      skipped++;
      results.push({ name, status: 'unverified', detail: res.detail, author: res.author, reaction: accountReaction });
      log('warn', `${where}: ${res.detail} (no verificado)`);
    } else if (res.status === 'skip') {
      skipped++;
      results.push({ name, status: 'skip', detail: res.detail, block: res.block || 'block', reaction: accountReaction });
      log('warn', `${where}: ${res.detail}`);
      if (res.block && hardBlock(res.block)) {
        consecutiveBlocks++;
        if (consecutiveBlocks >= 2) {
          stoppedFlag = true;
          log('warn', 'Dos bloqueos consecutivos: se detiene este equipo');
          break;
        }
      } else {
        consecutiveBlocks = 0;
      }
    } else {
      fail++;
      results.push({ name, status: 'fail', detail: res.detail, author: res.author, reaction: accountReaction });
      log('err', `${where}: ${res.detail}`);
      consecutiveBlocks = 0;
    }

    if (i < order.length - 1) {
      // No se relanza la app entre cuentas: openMenu ya lleva al feed (pestaña
      // Inicio o gesto lateral) y el relanzamiento costaba 4-8 s por cuenta.
      try {
        await sleepStop(paceDelay(pace, 'accountMin', 'accountMax'));
      } catch (e) {
        stoppedFlag = true;
        break;
      }
    }
  }

  if (returnToStart && initialAccount && !stoppedFlag) {
    setState('run', `Volviendo a ${initialAccount}.`);
    let back = { ok: false };
    try {
      const cur = await accounts.currentAccount(deviceId);
      if (accounts.plain(cur) === accounts.plain(initialAccount)) back = { ok: true };
      else back = await accounts.switchTo(deviceId, initialAccount);
    } catch (e) {
      back = { ok: false };
    }
    if (!back.ok) {
      back = { ok: await accounts.pickFromChooser(deviceId, initialAccount).catch(() => false) };
    }
    if (!back.ok) log('warn', `No se pudo volver a ${initialAccount}`);
  }

  const okCount = ok + already;
  const summary = `${okCount} OK, ${skipped} omitidas, ${fail} fallos de ${order.length}`;
  const finalState = fail > 0 ? 'err' : (skipped > 0 ? 'skip' : 'ok');
  setState(finalState, summary);
  log(finalState === 'err' ? 'err' : (finalState === 'skip' ? 'warn' : 'ok'), summary);

  return {
    ok: fail === 0 && !stoppedFlag,
    stopped: stoppedFlag,
    okCount,
    fail,
    skipped,
    summary,
    reactions: postPlans,
    accounts: results
  };
  } finally {
    clearInterval(portraitGuard);
    await ui.forcePortrait(deviceId);
  }
}

module.exports = { runFacebookLoop, findPasswordField, findLoginButton, reloginSameProfile };


