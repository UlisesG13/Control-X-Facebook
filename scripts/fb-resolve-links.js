'use strict';
// Resuelve links de Facebook (share/r, share/p, share/v, fb.watch, etc.) a su
// URL canonica y muestra autor/texto. Solo consulta; no modifica la cola.
// Uso: node scripts\fb-resolve-links.js "https://www.facebook.com/share/..." [...]
const path = require('path');
const { resolveFacebookUrl } = require(path.join(__dirname, '..', 'src', 'facebook', 'url'));
(async () => {
  const urls = process.argv.slice(2);
  if (!urls.length) {
    console.log('Uso: node scripts\\fb-resolve-links.js <link> [<link> ...]');
    process.exit(1);
  }
  const out = await Promise.all(urls.map(async (u) => {
    try {
      return { input: u, ...(await resolveFacebookUrl(u)) };
    } catch (e) {
      return { input: u, error: e.message };
    }
  }));
  console.log(JSON.stringify(out, null, 2));
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
