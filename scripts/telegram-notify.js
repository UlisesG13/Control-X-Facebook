'use strict';

// Notificador local para Telegram. Lee las credenciales del .env del bot
// (nunca las escribe en el código ni las imprime).
//
// Uso:
//   node scripts/telegram-notify.js "mensaje"
//   node scripts/telegram-notify.js --file "C:\ruta\reporte.md" "mensaje opcional"

const fs = require('fs');
const path = require('path');
const os = require('os');

function readEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[m[1]] = v;
  }
  return out;
}

const envFile = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'opencode-telegram-bot', '.env');
const env = readEnv(envFile);
const token = process.env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_ALLOWED_USER_ID || env.TELEGRAM_ALLOWED_USER_ID;

if (!token || !chatId) {
  console.error('ERROR: faltan TELEGRAM_BOT_TOKEN o TELEGRAM_ALLOWED_USER_ID');
  process.exit(1);
}

const args = process.argv.slice(2);
let file = null;
let text = '';

if (args[0] === '--file') {
  file = args[1];
  text = args.slice(2).join(' ').trim();
} else {
  text = args.join(' ').trim();
}

(async () => {
  if (file) {
    const abs = path.resolve(file);
    if (!fs.existsSync(abs)) throw new Error('No existe el archivo: ' + abs);
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (text) form.append('caption', text.slice(0, 1024));
    form.append('document', new Blob([fs.readFileSync(abs)]), path.basename(abs));
    const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
    const j = await r.json();
    if (!j.ok) throw new Error(j.description || 'sendDocument falló');
    console.log('ok documento');
    return;
  }

  if (!text) text = 'Notificación de OpenCode';
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chatId), text: text.slice(0, 4096) })
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'sendMessage falló');
  console.log('ok mensaje');
})().catch(e => {
  console.error('ERROR: ' + e.message);
  process.exit(1);
});
