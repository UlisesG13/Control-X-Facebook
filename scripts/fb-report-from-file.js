'use strict';
const fs = require('fs');
const path = require('path');

const base = 'C:/AI Engine/control-x';
const logFile = process.argv[2];
const postsFile = process.argv[3] || path.join(base, 'scripts', 'fb-batch-current.json');
const posts = JSON.parse(fs.readFileSync(postsFile, 'utf8'));
const devmap = JSON.parse(fs.readFileSync(path.join(base, 'devices-map.json'), 'utf8'));
const n = posts.length;

const per = posts.map(p => ({ url: p.url, applied: new Set(), already: new Set(), fail: new Map() }));
const passwords = new Map();
const sessions = new Map();

for (const line of fs.readFileSync(logFile, 'utf8').split(/\r?\n/)) {
  let m = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]:\s*(.+)$/.exec(line);
  if (m && Number(m[3]) === n) {
    const acct = m[1].trim();
    const idx = Number(m[2]) - 1;
    const detail = m[4].trim();
    if (per[idx]) {
      if (/Like aplicada/i.test(detail)) per[idx].applied.add(acct);
      else if (/ya tenia Like/i.test(detail)) per[idx].already.add(acct);
      else if (/Like no confirmada/i.test(detail)) per[idx].fail.set(acct, detail);
    }
  }
  const pm = /PASSWORD equipo (.+?) cuenta (.+?):\s*(.+)$/.exec(line);
  if (pm) {
    const ip = pm[1].trim();
    const no = devmap[ip] || '?';
    passwords.set(no + '|' + pm[2].trim(), { no, account: pm[2].trim(), detail: pm[3].trim() });
  }
  const sm = /Cuenta \d+\/\d+ (.+?):\s*(sesi[oó]n caducada.*|sin selector.*|No encontr[eé].*|no se pudo verificar.*)$/.exec(line);
  if (sm) sessions.set(sm[1].trim(), { account: sm[1].trim(), detail: sm[2].trim() });
}

const out = [];
out.push('# Registro de la automatización');
out.push('');
out.push('| # | Publicación | Likes nuevos | Ya tenían Like | Total confirmado | No dieron Like |');
out.push('|---|---|---:|---:|---:|---:|');
for (let i = 0; i < per.length; i++) {
  const r = per[i];
  const total = new Set([...r.applied, ...r.already]).size;
  out.push(`| ${i + 1} | ${r.url} | ${r.applied.size} | ${r.already.size} | ${total} | ${r.fail.size} |`);
}
out.push('');
out.push('## Cuentas que pidieron contraseña (' + passwords.size + ')');
for (const p of passwords.values()) out.push(`- #${p.no} **${p.account}** — ${p.detail}`);
out.push('');
out.push('## Cuentas que no dieron Like (' + [...per].reduce((a, r) => a + r.fail.size, 0) + ')');
for (let i = 0; i < per.length; i++) {
  for (const [acct, detail] of per[i].fail) out.push(`- Post ${i + 1} · **${acct}** — ${detail}`);
}
out.push('');
out.push('## Cuentas omitidas por sesión/selector (' + sessions.size + ')');
for (const s of sessions.values()) out.push(`- **${s.account}** — ${s.detail}`);

const text = out.join('\n') + '\n';
fs.writeFileSync(path.join(base, 'scripts', 'fb-report-last.md'), text);
console.log(text);
