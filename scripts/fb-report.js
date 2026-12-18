'use strict';

// Genera un registro legible de la corrida actual:
// - Likes nuevos y Likes que ya existian por publicacion.
// - Cuentas que no dieron Like (con el motivo).
// - Cuentas que pidieron contrasena (omitidas o esperando).
//
// Uso: node scripts/fb-report.js [archivo-de-publicaciones.json]
// Por defecto lee scripts/fb-batch-current.json.

const fs = require('fs');
const path = require('path');

const scripts = __dirname;
const queueFile = process.argv[2] || path.join(scripts, 'fb-batch-current.json');
const base = process.env.CX_BASE || 'http://127.0.0.1:8788';

function uniqueBy(list, keyFn) {
  const map = new Map();
  for (const x of list) map.set(keyFn(x), x);
  return [...map.values()];
}

(async () => {
  const posts = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  const n = posts.length;
  const res = await fetch(base + '/api/log?since=0');
  const data = await res.json();
  const entries = data.entries || [];

  const per = posts.map((p, i) => ({
    index: i + 1,
    url: p.url,
    applied: new Set(),
    already: new Set(),
    fail: new Map(),
    other: new Map(),
    password: []
  }));
  const passwords = [];
  const sessionSkips = [];

  for (const e of entries) {
    const msg = String(e.msg || '');
    const no = e.no != null ? e.no : '';

    // Resultado por publicacion: "Cuenta 1/10 Nombre [2/3]: detalle"
    const rm = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]:\s*(.+)$/.exec(msg);
    if (rm && Number(rm[3]) === n) {
      const account = rm[1].trim();
      const idx = Number(rm[2]) - 1;
      const detail = rm[4].trim();
      const row = per[idx];
      if (row) {
        if (/Like aplicada/i.test(detail)) row.applied.add(account);
        else if (/ya tenia Like/i.test(detail)) row.already.add(account);
        else if (/Like no confirmada/i.test(detail)) row.fail.set(account, { no, account, detail });
        else row.other.set(account, { no, account, detail });
      }
    }

    // Avisos de contrasena
    const pm = /PASSWORD equipo (.+?) cuenta (.+?):\s*(.+)$/i.exec(msg);
    if (pm) {
      passwords.push({
        no,
        device: pm[1].trim(),
        account: pm[2].trim(),
        detail: pm[3].trim()
      });
    }

    // Cuentas omitidas por sesion / selector (sin resultado [k/n])
    const sm = /Cuenta \d+\/\d+ (.+?):\s*(sesi[oó]n caducada[^$]*|sin selector de cuentas|cuenta no encontrada|No encontr[eé] el men[uú] de Facebook|no se pudo verificar el cambio)$/i.exec(msg);
    if (sm) {
      sessionSkips.push({ no, account: sm[1].trim(), detail: sm[2].trim() });
    }
  }

  const out = [];
  out.push('## Registro de la automatización');
  out.push('');
  out.push('Publicaciones: **' + n + '**');
  out.push('');
  out.push('| # | Publicación | Likes nuevos | Ya tenían Like | Total confirmados | No dieron Like |');
  out.push('|---|---|---:|---:|---:|---:|');
  for (const r of per) {
    const total = new Set([...r.applied, ...r.already]).size;
    out.push('| ' + r.index + ' | ' + r.url + ' | ' + r.applied.size + ' | ' + r.already.size + ' | ' + total + ' | ' + r.fail.size + ' |');
  }
  out.push('');

  const failAll = uniqueBy(per.flatMap((r, i) => [...r.fail.values()].map(f => ({ ...f, post: i + 1 }))), x => x.post + '|' + x.no + '|' + x.account + '|' + x.detail);
  out.push('### Cuentas que no dieron Like (' + failAll.length + ')');
  if (!failAll.length) out.push('- Ninguna.');
  else for (const f of failAll) out.push('- Post ' + f.post + ' · #' + f.no + ' **' + f.account + '** — ' + f.detail);
  out.push('');

  const passAll = uniqueBy(passwords, x => x.no + '|' + x.account + '|' + x.detail);
  out.push('### Cuentas que pidieron contraseña (' + passAll.length + ')');
  if (!passAll.length) out.push('- Ninguna.');
  else for (const p of passAll) out.push('- #' + p.no + ' **' + p.account + '** — ' + p.detail);
  out.push('');

  const sessionAll = uniqueBy(sessionSkips, x => x.no + '|' + x.account + '|' + x.detail);
  if (sessionAll.length) {
    out.push('### Cuentas omitidas por sesión/selector (' + sessionAll.length + ')');
    for (const s of sessionAll) out.push('- #' + s.no + ' **' + s.account + '** — ' + s.detail);
    out.push('');
  }

  const otherAll = uniqueBy(per.flatMap((r, i) => [...r.other.values()].map(o => ({ ...o, post: i + 1 }))), x => x.post + '|' + x.no + '|' + x.account + '|' + x.detail);
  if (otherAll.length) {
    out.push('### Otros avisos (' + otherAll.length + ')');
    for (const o of otherAll) out.push('- Post ' + o.post + ' · #' + o.no + ' **' + o.account + '** — ' + o.detail);
    out.push('');
  }

  console.log(out.join('\n'));
})().catch(e => {
  console.error('ERROR: ' + e.message);
  process.exit(1);
});
