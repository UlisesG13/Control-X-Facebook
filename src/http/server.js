'use strict';

// Servidor HTTP dual: panel de X en 8787 y panel de Facebook en 8788.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec } = require('child_process');
const { WSAPI_URL, loadDevicesConfig, PANEL_X_PORT, PANEL_FB_PORT } = require('../core/config');
const { findAdb } = require('../core/adb');
const { forcePortrait } = require('../core/orientation');
const { Wsapi } = require('../core/wsapi');
const {
  setAdbPath, setWsapi, setDevicesConfig, getAdbPath, getDevicesConfig, getWsapi
} = require('../core/appstate');
const { handler, json } = require('./api');
const { state } = require('../core/state');

function startServer(port, panel) {
  const server = http.createServer((req, res) => {
    handler(req, res, panel).catch(e => {
      try { json(res, 500, { ok: false, error: e.message }); } catch (x) {}
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', e => { e.port = port; reject(e); });
    server.once('listening', () => resolve(server));
    server.listen(port, '127.0.0.1');
  });
}

async function main() {
  const noOpen = process.argv.includes('--no-open');

  // Marca de versión: permite saber qué código está corriendo de verdad.
  try {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex').slice(0, 12);
    console.log(` puente.js ${hash} · ${new Date().toISOString()}`);
  } catch (e) { /* sin marca */ }

  setAdbPath(await findAdb());
  setWsapi(new Wsapi(WSAPI_URL));
  setDevicesConfig(loadDevicesConfig());
  console.log(` devices.json: ${Object.keys(getDevicesConfig().devices).length} dispositivo(s) configurado(s)`);

  let xServer;
  let fbServer;

  // Rol por PC: "x" (solo 8787), "facebook" (solo 8788) o "both".
  const roleRaw = String(process.env.CX_ROLE || 'both').toLowerCase();
  const role = ['x', 'facebook', 'both'].includes(roleRaw) ? roleRaw : 'both';
  const targets = role === 'both'
    ? [{ port: PANEL_X_PORT, panel: 'x', label: 'X' }, { port: PANEL_FB_PORT, panel: 'fb', label: 'Facebook' }]
    : role === 'x'
      ? [{ port: PANEL_X_PORT, panel: 'x', label: 'X' }]
      : [{ port: PANEL_FB_PORT, panel: 'fb', label: 'Facebook' }];

  const servers = [];
  try {
    for (const t of targets) {
      const server = await startServer(t.port, t.panel);
      servers.push({ ...t, server });
    }
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.error(`El puerto ${e.port} ya está ocupado. Cierra la otra instancia del puente y vuelve a intentar.`);
      process.exit(1);
    }
    throw e;
  }

  console.log('==============================================');
  console.log(` Puente listo · rol: ${role}`);
  for (const s of servers) console.log(` Panel ${s.label}: http://127.0.0.1:${s.port}/`);
  console.log(' adb:            ' + getAdbPath());
  console.log('==============================================');
  console.log('Deja esta ventana abierta mientras uses el panel.');

  // Mantener los equipos en vertical cuando el puente está en reposo.
  // Durante un lote cada equipo tiene su propio guardián; no duplicamos ADB.
  let enforcing = false;
  const enforcePortrait = async () => {
    if (state.running) return;
    if (enforcing) return;
    enforcing = true;
    try {
      const ws = getWsapi();
      if (!ws) return;
      const list = await ws.devices();
      const conf = getDevicesConfig();
      const ready = list.filter(d => {
        const cfg = conf.devices[String(d.no)] || conf.devices[d.deviceId];
        // En reposo se refuerzan tanto X como Facebook. Facebook vuelve a
        // activar la auto-rotación al abrirse, por eso no basta el ajuste
        // inicial: el guardián lo corrige cada pocos segundos.
        return cfg && (cfg.platform === 'x' || cfg.platform === 'facebook');
      });
      for (let i = 0; i < ready.length; i += 5) {
        await Promise.all(ready.slice(i, i + 5).map(d => forcePortrait(d.deviceId).catch(() => {})));
      }
    } catch (e) {
      /* CXT no disponible */
    } finally {
      enforcing = false;
    }
  };
  setTimeout(enforcePortrait, 10000);
  setInterval(enforcePortrait, 15000);
  console.log(' Bloqueo vertical: X y Facebook en reposo, cada 15 s (los lotes usan su guardián)');

  // El dispositivo 01 reportó giros al abrir Facebook. La app reactiva la
  // auto-rotación; se refuerza cada 5 s, incluso durante un lote.
  let device1 = '';
  try {
    const map = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'devices-map.json'), 'utf8'));
    for (const [id, no] of Object.entries(map)) {
      if (Number(no) === 1) { device1 = id; break; }
    }
  } catch (e) { /* sin mapa */ }
  if (device1) {
    setInterval(() => { forcePortrait(device1).catch(() => {}); }, 5000);
    console.log(` Bloqueo vertical reforzado para el equipo #1 (${device1}) cada 5 s`);
  }

  if (!noOpen) {
    servers.forEach((s, i) => {
      setTimeout(() => { try { exec(`start "" "http://127.0.0.1:${s.port}/"`); } catch (e) {} }, i * 700);
    });
  }

  process.on('SIGINT', () => {
    console.log('\nCerrando…');
    for (const s of servers) {
      try { s.server.close(); } catch (e) {}
    }
    process.exit(0);
  });
}

module.exports = { main };



