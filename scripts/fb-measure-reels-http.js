'use strict';
// Mide Likes reales de los reels de la cola activa por HTTP (og:title), sin usar ADB.
// Rapido para revisar reels antes de detenerlos; para posts/story usar fb-monitor-150.js.
// Uso: node scripts\fb-measure-reels-http.js
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const Q = path.join(__dirname, 'fb-queue.json');
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function dec(v) {
  return String(v || '').replace(/&#x([0-9a-f]+);/gi, (x, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ' '; } })
    .replace(/&#(\d+);/g, (x, d) => { try { return String.fromCodePoint(Number(d)); } catch (e) { return ' '; } })
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").trim();
}
function parseNum(raw, suf) {
  let n;
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) n = Number(raw.replace(/[.,]/g, ''));
  else n = Number(raw.replace(',', '.'));
  const s = String(suf || '').toLowerCase();
  if (s === 'mil' || s === 'k') n *= 1000;
  if (s === 'm') n *= 1000000;
  return Math.round(n);
}
function parseReelTitle(title) {
  const s = String(title || '');
  if (!s) return null;
  const m = /([\d][\d.,]*)\s*(mil|k|M)?\s*reacciones?\b/i.exec(s);
  if (m) return { likes: parseNum(m[1], m[2]), txt: m[0] };
  if (/reacciones?\b/i.test(s)) return null;
  return { likes: 0, nota: 'sin contador en og:title' };
}
function meta(html, prop) {
  const re = new RegExp('<meta[^>]+property=["\']' + prop + '["\'][^>]+content=["\']([^"\']*)["\']', 'i');
  const m = re.exec(html || '');
  return m ? dec(m[1]) : '';
}
function curlOnce(url, ua) {
  return new Promise((resolve) => {
    execFile('curl.exe', ['-sL', '--max-time', '20', '--compressed', '-H', 'accept-language: es-MX,es;q=0.9', '-H', 'user-agent: ' + ua, '-w', '\n===HTTP===%{http_code}', url], { maxBuffer: 24 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      const raw = String(stdout || '');
      const i = raw.lastIndexOf('===HTTP===');
      const html = i >= 0 ? raw.slice(0, i) : raw;
      const code = i >= 0 ? Number(raw.slice(i + 10).trim()) : 0;
      if (code && code !== 200) return resolve({ likes: null, err: 'HTTP ' + code });
      const title = meta(html, 'og:title');
      const desc = meta(html, 'og:description');
      const r = parseReelTitle(title) || parseReelTitle(desc);
      if (!r) return resolve({ likes: null, err: 'sin og:title util: ' + title.slice(0, 80) });
      resolve({ likes: r.likes, txt: r.txt || r.nota || '' });
    });
  });
}
async function curlReel(url) {
  const uas = ['facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'];
  let last = { likes: null, err: 'sin intentos' };
  for (let a = 0; a < uas.length; a++) {
    const r = await curlOnce(url, uas[a]);
    if (r.likes != null) return r;
    last = r; await sleep(1000);
  }
  return last;
}
(async () => {
  const q = JSON.parse(fs.readFileSync(Q, 'utf8'));
  const reels = q.filter(p => /\/reel\//i.test(p.url));
  if (!reels.length) { console.log('No hay reels en la cola activa.'); return; }
  await Promise.all(reels.map(async p => {
    const r = await curlReel(p.url);
    console.log((r.likes == null ? '?' : r.likes) + ' | ' + (p.author || '') + ' | ' + p.url + ' | ' + (r.likes == null ? r.err : r.txt));
  }));
  console.log('hora', new Date().toISOString());
})();
