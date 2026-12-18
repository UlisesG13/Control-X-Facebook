'use strict';

// Ayuda para guardar contraseñas de Facebook en el baúl local cifrado.
//
//   node scripts/fb-password.js set "Nombre de la cuenta"
//   node scripts/fb-password.js list
//   node scripts/fb-password.js remove "Nombre de la cuenta"
//   node scripts/fb-password.js pending
//   node scripts/fb-password.js import archivo.txt
//
// La contraseña se pide de forma oculta y nunca se imprime.

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const passwords = require('../src/facebook/passwords');

const BASE = __dirname;
const LIVE = path.join(BASE, 'fb-password-live.json');
const MAP = path.join(BASE, '..', 'devices-map.json');

function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return def; }
}

let RL = null;
const LINES = [];
const WAITERS = [];

function getRl() {
  if (RL) return RL;
  RL = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: !!process.stdin.isTTY
  });
  if (process.stdin.isTTY) {
    const orig = RL._writeToOutput.bind(RL);
    RL._writeToOutput = (s) => {
      if (s.includes('\n') || s.includes('\r')) orig(s);
    };
  }
  RL.on('line', (line) => {
    if (WAITERS.length) WAITERS.shift()(line);
    else LINES.push(line);
  });
  RL.on('SIGINT', () => {
    try { RL.close(); } catch (e) {}
    process.exit(130);
  });
  return RL;
}

function nextLine() {
  return new Promise((resolve) => {
    if (LINES.length) resolve(LINES.shift());
    else WAITERS.push(resolve);
  });
}

function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin || !process.stdin.readable) {
      reject(new Error('No hay entrada de consola disponible'));
      return;
    }
    process.stdout.write(prompt);
    getRl();
    nextLine().then((answer) => {
      process.stdout.write('\n');
      resolve(answer);
    }, reject);
  });
}

async function saveOne(name, email) {
  const n = String(name || '').trim();
  if (!n) { console.log('Falta el nombre de la cuenta.'); return false; }
  if (passwords.getPassword(n)) {
    console.log(`Ya hay una contraseña guardada para: ${n}`);
    console.log('Si quieres cambiarla, usa: node scripts/fb-password.js remove "' + n + '"');
    return false;
  }
  const p1 = await askHidden(`Contraseña para ${n}: `);
  if (!p1) { console.log('Contraseña vacía; no se guardó.'); return false; }
  const p2 = await askHidden('Repite la contraseña: ');
  if (p1 !== p2) { console.log('No coinciden; no se guardó.'); return false; }
  passwords.setPassword(n, p1, email);
  console.log(`Guardada para: ${n}${email ? ' (' + email + ')' : ''}`);
  return true;
}

function list() {
  const a = passwords.listEntries();
  if (!a.length) {
    console.log('No hay contraseñas guardadas.');
    console.log('Agrega una con: node scripts/fb-password.js set "Nombre de la cuenta"');
    return;
  }
  console.log(`Cuentas con contraseña guardada (${a.length}):`);
  for (const e of a) {
    const extra = e.aliases && e.aliases.length ? '  (alias: ' + e.aliases.join(', ') + ')' : '';
    console.log('  - ' + e.name + (e.email ? '  <' + e.email + '>' : '') + extra);
  }
}

async function pending() {
  const live = readJson(LIVE, {}) || {};
  const map = readJson(MAP, {}) || {};
  const seen = new Set();
  const rows = [];
  for (const e of Object.values(live)) {
    if (!e || e.status !== 'waiting' || !e.account) continue;
    const k = passwords.normName(e.account);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push({
      account: e.account,
      device: map[String(e.deviceId)] || '?',
      deviceId: e.deviceId,
      stored: !!passwords.getPassword(e.account)
    });
  }
  if (!rows.length) {
    console.log('No hay cuentas esperando contraseña en este momento.');
    console.log('Puedes guardar una igual con: node scripts/fb-password.js set "Nombre de la cuenta"');
    return;
  }
  console.log('Cuentas esperando contraseña:');
  for (const r of rows) {
    console.log(`  Equipo #${r.device} (${r.deviceId}) - ${r.account}${r.stored ? ' [YA GUARDADA]' : ''}`);
  }
  console.log('');
  for (const r of rows) {
    if (r.stored) {
      console.log(`La cuenta ${r.account} ya tiene contraseña guardada; el sistema la usará en unos segundos.`);
      continue;
    }
    console.log(`--- ${r.account} (equipo #${r.device}) ---`);
    await saveOne(r.account);
  }
}

function remove(name) {
  const ok = passwords.removePassword(name);
  console.log(ok ? `Contraseña eliminada para: ${name}` : `No había contraseña guardada para: ${name}`);
}

function readTextFile(file) {
  const buf = fs.readFileSync(file);
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
    return buf.slice(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
    const b = Buffer.from(buf.slice(2));
    for (let i = 0; i + 1 < b.length; i += 2) {
      const t = b[i]; b[i] = b[i + 1]; b[i + 1] = t;
    }
    return b.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
    return buf.slice(3).toString('utf8');
  }
  return buf.toString('utf8');
}

function importFile(file) {
  if (!file) { console.log('Falta la ruta del archivo.'); return; }
  const txt = readTextFile(file);
  let count = 0;
  let withEmail = 0;
  let skipped = 0;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/^\uFEFF/, '').trim();
    if (!line || line.startsWith('#')) continue;
    let parts;
    if (line.includes('\t')) parts = line.split('\t');
    else if (line.includes('|')) parts = line.split('|');
    else if (line.includes(';')) parts = line.split(';');
    else { skipped++; continue; }
    parts = parts.map(s => s.trim());
    if (parts.length < 2) { skipped++; continue; }
    const first = passwords.normName(parts[0]);
    const last = passwords.normName(parts[parts.length - 1]);
    if (/^(nombre|name|cuenta|account|perfil|profile)$/.test(first) &&
        /^(contrasena|password|clave|pass)$/.test(last)) continue;

    let name = parts[0];
    let email = '';
    let pw = '';
    if (parts.length === 2) {
      pw = parts[1];
    } else {
      const second = parts[1] || '';
      const third = parts[2] || '';
      if (second.includes('@') && !third.includes('@')) {
        email = second;
        pw = parts.slice(2).join('\t');
      } else if (third.includes('@') && !second.includes('@')) {
        pw = second;
        email = third;
      } else {
        email = second;
        pw = parts.slice(2).join('\t');
      }
    }
    name = String(name || '').trim();
    email = String(email || '').trim();
    pw = String(pw || '');
    if (!name || !pw) { skipped++; continue; }
    passwords.setPassword(name, pw, email);
    count++;
    if (email) withEmail++;
  }
  console.log(`Importadas ${count} contraseñas${withEmail ? ' (con correo: ' + withEmail + ')' : ''}.`);
  if (skipped) console.log(`Líneas omitidas: ${skipped}. Revisa que estén separadas por tabulador.`);
  console.log('Borra el archivo de importación cuando termines.');
  console.log('Revisa los nombres con: node scripts/fb-password.js list');
}

function help() {
  console.log('Uso:');
  console.log('  node scripts/fb-password.js set "Nombre exacto de la cuenta"');
  console.log('  node scripts/fb-password.js list');
  console.log('  node scripts/fb-password.js remove "Nombre exacto de la cuenta"');
  console.log('  node scripts/fb-password.js pending');
  console.log('  node scripts/fb-password.js import archivo.txt');
  console.log('');
  console.log('Archivos: scripts/fb-passwords.enc.json y scripts/.fb-passwords.key');
  console.log('No los compartas: juntos permiten descifrar las contraseñas.');
}

async function main() {
  const cmd = String(process.argv[2] || '').toLowerCase();
  const arg = process.argv.slice(3).join(' ').trim();
  if (cmd === 'set') { await saveOne(arg); return; }
  if (cmd === 'list') { list(); return; }
  if (cmd === 'remove' || cmd === 'delete') { remove(arg); return; }
  if (cmd === 'pending') { await pending(); return; }
  if (cmd === 'import') { importFile(arg); return; }
  help();
}

if (require.main === module) {
  main()
    .catch(e => { console.error('ERROR: ' + e.message); process.exitCode = 1; })
    .finally(() => { if (RL) { try { RL.close(); } catch (e) {} } });
}
