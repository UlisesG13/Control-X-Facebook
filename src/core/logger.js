'use strict';

// Registro en memoria y envío por SSE. Sin dependencias.

const fs = require('fs');
const path = require('path');

const CAP = Math.max(500, Number(process.env.CX_LOG_MAX) || 20000);
const LOGFILE = process.env.CX_LOG_FILE
  ? path.resolve(process.env.CX_LOG_FILE)
  : path.join(__dirname, '..', '..', 'scripts', 'fb-live.jsonl');
const logs = [];
let logSeq = 0;
const sseClients = new Set();

// Evitar que el archivo de eventos crezca sin limite entre reinicios.
try {
  if (fs.existsSync(LOGFILE) && fs.statSync(LOGFILE).size > 50 * 1024 * 1024) {
    fs.writeFileSync(LOGFILE, '');
  }
} catch (e) { /* no bloquear */ }

function broadcast(obj) {
  const line = 'data: ' + JSON.stringify(obj) + '\n\n';
  for (const res of sseClients) {
    try { res.write(line); } catch (e) { sseClients.delete(res); }
  }
}

function log(level, msg, extra) {
  const entry = { seq: ++logSeq, t: new Date().toISOString(), level, msg, ...(extra || {}) };
  logs.push(entry);
  if (logs.length > CAP) logs.splice(0, logs.length - CAP);
  console.log(`[${level}] ${msg}`);
  try { fs.appendFileSync(LOGFILE, JSON.stringify(entry) + '\n'); } catch (e) { /* no bloquear */ }
  broadcast({ type: 'log', ...entry });
}

module.exports = { logs, log, broadcast, sseClients };
