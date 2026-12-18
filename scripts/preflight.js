'use strict';

// Preflight de los equipos de Facebook: ADB, bateria, vertical, app y
// autocompletado. Uso:
//   node scripts/preflight.js           (solo revisa)
//   node scripts/preflight.js --fix     (corrige vertical y autocompletado)
//   node scripts/preflight.js --limit 1-10
// Sale con codigo 1 si hay un problema critico (equipo apagado, sin
// Facebook, bateria menor a 20 %).

const fs = require('fs');
const path = require('path');
const { findAdb, adbText } = require('../src/core/adb');
const ui = require('../src/facebook/ui');

const ROOT = path.resolve(__dirname, '..');
const MAP = path.join(ROOT, 'devices-map.json');
const REPORT = path.join(__dirname, 'preflight-report.json');
const FIX = process.argv.includes('--fix');

function parseLimit() {
  const i = process.argv.indexOf('--limit');
  const raw = i >= 0 ? String(process.argv[i + 1] || '') : '';
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(raw);
  if (m) return { a: Number(m[1]), b: Number(m[2]) };
  if (/^\d+$/.test(raw)) return { a: Number(raw), b: Number(raw) };
  return { a: 1, b: 20 };
}

async function battery(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'battery']);
    const m = /level:\s*(\d+)/i.exec(out);
    return m ? Number(m[1]) : null;
  } catch (e) { return null; }
}

(async () => {
  await findAdb();
  const map = JSON.parse(fs.readFileSync(MAP, 'utf8'));
  const lim = parseLimit();
  const list = Object.entries(map)
    .filter(([, no]) => Number(no) >= lim.a && Number(no) <= lim.b)
    .sort((a, b) => Number(a[1]) - Number(b[1]));

  const rows = [];
  let critical = 0;
  let warnings = 0;

  for (const [deviceId, no] of list) {
    const row = { no: Number(no), deviceId, issues: [], fixed: [] };
    try {
      const st = await adbText(['-s', deviceId, 'get-state']);
      row.state = /device/.test(st) ? 'device' : (st || 'sin respuesta');
    } catch (e) {
      row.state = 'offline';
      row.issues.push({ level: 'critico', msg: 'sin conexion ADB: ' + e.message });
    }

    if (row.state === 'device') {
      row.battery = await battery(deviceId);
      try { row.rotation = await ui.rotation(deviceId); } catch (e) { row.rotation = null; }
      try { row.facebook = await ui.isInstalled(deviceId); } catch (e) { row.facebook = false; }
      try {
        row.autofill = (await adbText(['-s', deviceId, 'shell', 'settings', 'get', 'secure', 'autofill_service'])).trim();
      } catch (e) { row.autofill = ''; }

      if (!row.facebook) {
        row.issues.push({ level: 'critico', msg: 'Facebook no instalado' });
      }
      if (row.battery != null && row.battery < 20) {
        row.issues.push({ level: 'critico', msg: 'bateria ' + row.battery + '% (cargar antes del lote)' });
      } else if (row.battery != null && row.battery < 50) {
        row.issues.push({ level: 'aviso', msg: 'bateria ' + row.battery + '%' });
      }
      if (row.rotation != null && row.rotation % 2 !== 0) {
        row.issues.push({ level: 'aviso', msg: 'pantalla no vertical (rotacion ' + row.rotation + ')' });
      }
      if (row.autofill && row.autofill !== 'null') {
        row.issues.push({ level: 'aviso', msg: 'autocompletado activo: ' + row.autofill });
      }

      if (FIX) {
        try {
          if (row.rotation != null && row.rotation % 2 !== 0) {
            await ui.forcePortrait(deviceId);
            row.fixed.push('vertical');
          }
          if (row.autofill && row.autofill !== 'null') {
            await adbText(['-s', deviceId, 'shell', 'settings', 'put', 'secure', 'autofill_service', 'null']);
            row.fixed.push('autocompletado');
          }
          if (row.battery != null && row.battery < 50) {
            // Solo avisa: no se puede cargar por software.
          }
        } catch (e) {
          row.issues.push({ level: 'aviso', msg: 'no se pudo corregir: ' + e.message });
        }
      }
    }

    for (const i of row.issues) {
      if (i.level === 'critico') critical++;
      else warnings++;
    }
    rows.push(row);
    const flags = row.issues.map(i => (i.level === 'critico' ? 'CRITICO ' : 'aviso ') + i.msg);
    console.log('#' + row.no + ' ' + deviceId + ' ' + row.state +
      (row.battery != null ? ' bateria=' + row.battery + '%' : '') +
      (row.rotation != null ? ' rot=' + row.rotation : '') +
      (row.facebook === false ? ' SIN FACEBOOK' : '') +
      (row.fixed.length ? ' corregido=' + row.fixed.join(',') : '') +
      (flags.length ? ' | ' + flags.join(' | ') : ' OK'));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    fix: FIX,
    total: rows.length,
    critical,
    warnings,
    rows
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2) + '\n');

  console.log('---');
  console.log('Equipos: ' + rows.length + ' · criticos: ' + critical + ' · avisos: ' + warnings);
  console.log('Reporte: ' + REPORT);
  if (critical) process.exit(1);
})().catch(e => {
  console.error('ERROR preflight: ' + e.message);
  process.exit(1);
});
