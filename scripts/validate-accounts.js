'use strict';

// Valida los nombres reales de las cuentas de cada equipo contra el baul de
// contrasenas (incluyendo alias). Uso:
//   node scripts/validate-accounts.js
//   node scripts/validate-accounts.js --limit 1-10
// Requiere que Facebook este abierto y con sesion en cada equipo.
// Escribe scripts/validation-accounts.json

const fs = require('fs');
const path = require('path');
const { findAdb, adbText } = require('../src/core/adb');
const { sleep } = require('../src/core/util');
const accounts = require('../src/facebook/accounts');
const passwords = require('../src/facebook/passwords');

const ROOT = path.resolve(__dirname, '..');
const MAP = path.join(ROOT, 'devices-map.json');
const OUT = path.join(__dirname, 'validation-accounts.json');
const RESET = process.argv.includes('--reset');
const DEVICE_TIMEOUT = Math.max(10000, Number(process.env.CX_VALIDATE_TIMEOUT_MS || 60000));

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('tiempo agotado (' + label + ')')), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

function jaccard(a, b) {
  const A = new Set(a.split(' ').filter(Boolean));
  const B = new Set(b.split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

function parseLimit() {
  const i = process.argv.indexOf('--limit');
  const raw = i >= 0 ? String(process.argv[i + 1] || '') : '';
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(raw);
  if (m) return { a: Number(m[1]), b: Number(m[2]) };
  if (/^\d+$/.test(raw)) return { a: Number(raw), b: Number(raw) };
  return { a: 1, b: 20 };
}

function bestMatch(name, entries) {
  const n = norm(name);
  let best = null;
  for (const e of entries) {
    const candidates = [e.name, ...(e.aliases || [])];
    for (const c of candidates) {
      const cn = norm(c);
      if (!cn) continue;
      let score = 0;
      let why = '';
      if (cn === n) {
        score = 100;
        why = 'exacto';
      } else if (cn.includes(n) || n.includes(cn)) {
        const shorter = Math.min(cn.length, n.length);
        if (shorter >= 5) { score = 70 + shorter / 100; why = 'contiene'; }
      }
      if (!score) {
        const d = levenshtein(cn, n);
        const maxLen = Math.max(cn.length, n.length);
        if (d <= 2 && maxLen >= 6) {
          score = 60 - d * 5 + Math.min(20, maxLen / 5);
          why = 'distancia ' + d;
        } else {
          const j = jaccard(cn, n);
          if (j >= 0.6) {
            score = 40 + j * 20;
            why = 'palabras ' + Math.round(j * 100) + '%';
          }
        }
      }
      if (score && (!best || score > best.score)) {
        best = { entry: e.name, alias: cn !== norm(e.name) ? c : '', score, why };
      }
    }
  }
  return best;
}

(async () => {
  await findAdb();
  const map = JSON.parse(fs.readFileSync(MAP, 'utf8'));
  const lim = parseLimit();
  const list = Object.entries(map)
    .filter(([, no]) => Number(no) >= lim.a && Number(no) <= lim.b)
    .sort((a, b) => Number(a[1]) - Number(b[1]));

  const entries = passwords.listEntries();
  const devices = [];
  const seen = new Map();

  for (const [deviceId, no] of list) {
    process.stdout.write('#' + no + ' ' + deviceId + ' ... ');
    const row = { no: Number(no), deviceId, current: '', accounts: [], opened: false, error: '' };
    try {
      if (RESET) {
        try {
          await withTimeout((async () => {
            await adbText(['-s', deviceId, 'shell', 'am', 'force-stop', 'com.facebook.katana']);
            await sleep(1200);
            await adbText(['-s', deviceId, 'shell', 'am', 'start', '-f', '0x10008000', '-n',
              'com.facebook.katana/com.facebook.katana.activity.FbMainTabActivity']);
            await sleep(6500);
          })(), 25000, 'reinicio');
        } catch (e) {
          row.error = 'reset: ' + e.message;
        }
      }
      const r = await withTimeout(accounts.listAccounts(deviceId), DEVICE_TIMEOUT, 'lectura');
      row.current = r.current || '';
      row.accounts = Array.isArray(r.accounts) ? r.accounts : [];
      row.opened = !!r.opened;
      console.log(row.accounts.length + ' cuenta(s), actual=' + (row.current || '?') +
        (row.opened ? '' : ' (selector no abierto)') + (row.error ? ' | ' + row.error : ''));
    } catch (e) {
      row.error = e.message;
      console.log('ERROR: ' + e.message);
    }
    for (const name of row.accounts) {
      const key = norm(name);
      if (!key) continue;
      if (!seen.has(key)) seen.set(key, []);
      seen.get(key).push(Number(no));
    }
    devices.push(row);
    await sleep(400);
  }

  const missing = [];
  const suggestions = [];
  const usedVault = new Set();

  for (const d of devices) {
    for (const name of d.accounts) {
      const m = bestMatch(name, entries);
      if (m && m.score >= 99.5) {
        usedVault.add(norm(m.entry));
      } else if (m && m.score >= 45) {
        suggestions.push({ no: d.no, deviceId: d.deviceId, account: name, vault: m.entry, why: m.why });
      } else {
        missing.push({ no: d.no, deviceId: d.deviceId, account: name });
      }
    }
  }

  const duplicates = [];
  for (const [key, nos] of seen.entries()) {
    if (nos.length > 1) duplicates.push({ account: key, devices: nos });
  }

  const unused = entries.filter(e => !usedVault.has(norm(e.name)))
    .map(e => ({ name: e.name, hasPassword: e.hasPassword }));

  const unreadable = devices.filter(d => !d.accounts.length && (d.error || !d.opened))
    .map(d => ({ no: d.no, deviceId: d.deviceId, error: d.error || 'sin cuentas legibles' }));

  const report = {
    generatedAt: new Date().toISOString(),
    totalDevices: devices.length,
    vaultEntries: entries.length,
    devices,
    missing,
    suggestions,
    duplicates,
    unusedVault: unused,
    unreadable
  };
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');

  console.log('\n=== RESUMEN ===');
  console.log('Equipos leidos: ' + devices.length + ' · cuentas en equipos: ' +
    devices.reduce((n, d) => n + d.accounts.length, 0));
  console.log('Cuentas del baul: ' + entries.length + ' · usadas: ' + usedVault.size +
    ' · sin equipo: ' + unused.length);
  console.log('Sin contrasena: ' + missing.length);
  for (const x of missing) console.log('  #' + x.no + ' ' + x.account);
  console.log('Posibles coincidencias: ' + suggestions.length);
  for (const x of suggestions) console.log('  #' + x.no + ' ' + x.account + ' -> ' + x.vault + ' (' + x.why + ')');
  console.log('Duplicadas entre equipos: ' + duplicates.length);
  for (const x of duplicates) console.log('  ' + x.account + ': #' + x.devices.join(', #'));
  console.log('Equipos con problema de lectura: ' + unreadable.length);
  for (const x of unreadable) console.log('  #' + x.no + ' ' + x.error);
  console.log('Reporte: ' + OUT);
  process.exit(0);
})().catch(e => {
  console.error('ERROR validate-accounts: ' + e.message);
  process.exit(1);
});
