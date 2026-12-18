'use strict';
const fs = require('fs');
const base = 'C:/AI Engine/control-x/scripts/';
const bridge = 'C:/Users/PC/.local/share/opencode/shell/7391bded956bf7e47666d819cf293a0724b2bb59/sh_250e492e3001VIAvp20X0AQe0O.out';
const batch = JSON.parse(fs.readFileSync(base + 'fb-batch-current.json', 'utf8'));
const state = JSON.parse(fs.readFileSync(base + 'fb-state.json', 'utf8'));
const text = fs.readFileSync(bridge, 'utf8');

for (let i = 0; i < batch.length; i++) {
  const u = batch[i].url;
  const n = (state.confirmed[u] || []).length;
  let idx = -1, pos = 0;
  while ((pos = text.indexOf(u, pos)) !== -1) { idx = pos; pos += u.length; }
  let visible = '?';
  if (idx >= 0) {
    const after = text.slice(idx, idx + 2000);
    const m = /Autor:\s*([\d.,]+)\s*reacciones/i.exec(after);
    if (m) visible = m[1];
  }
  console.log((i + 1) + '\tconfirmados=' + n + '\treacciones_visibles=' + visible + '\t' + u);
}
