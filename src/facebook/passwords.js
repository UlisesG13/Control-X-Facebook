'use strict';

// Almacen local de contraseñas de Facebook.
// - Cifrado AES-256-GCM con una clave local (scripts/.fb-passwords.key).
// - Nunca se escribe la contraseña en logs.
// - La clave y el baul se restringen al usuario de Windows cuando es posible.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DIR = path.resolve(__dirname, '..', '..', 'scripts');
const VAULT = path.join(DIR, 'fb-passwords.enc.json');
const KEY = path.join(DIR, '.fb-passwords.key');
const ALG = 'aes-256-gcm';

let cache = { mtimeMs: -1, map: {} };

function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function protect(file) {
  if (process.platform !== 'win32') return;
  try {
    execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:F`], { stdio: 'ignore' });
  } catch (e) { /* sin ACL, el archivo sigue cifrado */ }
}

function key() {
  if (!fs.existsSync(KEY)) {
    fs.writeFileSync(KEY, crypto.randomBytes(32).toString('base64') + '\n', { mode: 0o600 });
    protect(KEY);
  }
  const b = Buffer.from(fs.readFileSync(KEY, 'utf8').trim(), 'base64');
  if (b.length !== 32) throw new Error('Clave local de contraseñas inválida');
  return b;
}

function readVault() {
  if (!fs.existsSync(VAULT)) return {};
  const j = JSON.parse(fs.readFileSync(VAULT, 'utf8'));
  if (!j || !j.iv || !j.tag || !j.data) return {};
  const d = crypto.createDecipheriv(ALG, key(), Buffer.from(j.iv, 'base64'));
  d.setAuthTag(Buffer.from(j.tag, 'base64'));
  const txt = Buffer.concat([d.update(Buffer.from(j.data, 'base64')), d.final()]).toString('utf8');
  const obj = JSON.parse(txt || '{}');
  return (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
}

function writeVault(map) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv(ALG, key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(map), 'utf8'), c.final()]);
  const out = {
    version: 1,
    iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'),
    data: data.toString('base64')
  };
  fs.writeFileSync(VAULT, JSON.stringify(out, null, 2) + '\n', { mode: 0o600 });
  protect(VAULT);
  cache = { mtimeMs: -1, map: {} };
}

function load() {
  try {
    if (!fs.existsSync(VAULT)) {
      cache = { mtimeMs: -1, map: {} };
      return cache.map;
    }
    const st = fs.statSync(VAULT);
    if (st.mtimeMs !== cache.mtimeMs) cache = { mtimeMs: st.mtimeMs, map: readVault() };
  } catch (e) {
    cache = { mtimeMs: -1, map: {} };
  }
  return cache.map;
}

function getPassword(name) {
  const want = normName(name);
  if (!want) return '';
  const map = load();
  for (const [k, v] of Object.entries(map)) {
    if (normName(k) === want) {
      if (v && typeof v === 'object') return String(v.password == null ? '' : v.password);
      return String(v == null ? '' : v);
    }
    if (v && typeof v === 'object' && Array.isArray(v.aliases)) {
      if (v.aliases.some(a => normName(a) === want)) {
        return String(v.password == null ? '' : v.password);
      }
    }
  }
  return '';
}

function setPassword(name, password, email, aliases) {
  const keyName = String(name || '').trim();
  if (!keyName) throw new Error('Nombre de cuenta vacío');
  const map = load();
  let previous = null;
  for (const k of Object.keys(map)) {
    if (normName(k) === normName(keyName)) { previous = map[k]; delete map[k]; }
    else if (map[k] && typeof map[k] === 'object' && Array.isArray(map[k].aliases)) {
      if (map[k].aliases.some(a => normName(a) === normName(keyName))) {
        previous = map[k];
        delete map[k];
      }
    }
  }
  let mail = String(email || '').trim();
  if (!mail && previous && typeof previous === 'object' && previous.email) {
    mail = String(previous.email);
  }
  const list = [];
  const add = (a) => {
    const s = String(a || '').trim();
    if (!s) return;
    if (normName(s) === normName(keyName)) return;
    if (!list.some(x => normName(x) === normName(s))) list.push(s);
  };
  if (Array.isArray(aliases)) for (const a of aliases) add(a);
  if (previous && typeof previous === 'object' && Array.isArray(previous.aliases)) {
    for (const a of previous.aliases) add(a);
  }
  map[keyName] = (mail || list.length)
    ? { password: String(password == null ? '' : password), email: mail, aliases: list }
    : String(password == null ? '' : password);
  writeVault(map);
}

function removePassword(name) {
  const want = normName(name);
  const map = load();
  let removed = false;
  for (const k of Object.keys(map)) {
    const v = map[k];
    const hit = normName(k) === want ||
      (v && typeof v === 'object' && Array.isArray(v.aliases) && v.aliases.some(a => normName(a) === want));
    if (hit) { delete map[k]; removed = true; }
  }
  if (removed) writeVault(map);
  return removed;
}

function listAccounts() {
  return Object.keys(load()).filter(k => !String(k).startsWith('__')).sort((a, b) => a.localeCompare(b, 'es'));
}

function listEntries() {
  return Object.entries(load())
    .filter(([name]) => !String(name).startsWith('__'))
    .map(([name, v]) => ({
      name,
      email: (v && typeof v === 'object' && v.email) ? String(v.email) : '',
      aliases: (v && typeof v === 'object' && Array.isArray(v.aliases)) ? v.aliases.map(String) : [],
      hasPassword: !!(v && (typeof v !== 'object' || v.password))
    })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

// Contraseñas candidatas: cuando la guardada para una cuenta no es aceptada,
// el flujo prueba estas alternativas y guarda la que funcione.
function getCandidates() {
  try {
    const map = load();
    const v = map.__candidates__;
    if (!v) return [];
    const arr = Array.isArray(v) ? v : (Array.isArray(v.candidates) ? v.candidates : []);
    return arr.map(x => String(x == null ? '' : x)).filter(Boolean);
  } catch (e) { return []; }
}

function setCandidates(list) {
  const map = load();
  const out = [];
  for (const p of (Array.isArray(list) ? list : [])) {
    const s = String(p == null ? '' : p);
    if (s && !out.includes(s)) out.push(s);
  }
  map.__candidates__ = { candidates: out };
  writeVault(map);
}

module.exports = {
  getPassword,
  setPassword,
  removePassword,
  listAccounts,
  listEntries,
  getCandidates,
  setCandidates,
  normName,
  VAULT,
  KEY
};
