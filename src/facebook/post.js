'use strict';

// Facebook: abrir la publicación, leer el estado y aplicar una reacción.
// Soporta la interfaz en inglés y en español.

const ui = require('./ui');
const { sleep } = require('../core/util');
const { adb } = require('../core/adb');

const REACTIONS = ['Like', 'Love', 'Care', 'Haha', 'Wow', 'Sad', 'Angry'];
const REACTION_RE = /^(Like|Love|Care|Haha|Wow|Sad|Angry) button(,|\.)/i;
const COMMENT_RE = /^(Comment|Comentar)$/i;
const REACT_BUTTON_RE = /^(Reaccionar|React)$/i;
// Si la cuenta ya tiene una reaccion distinta, por defecto NO se cambia.
const REPLACE_PRIOR_REACTION = process.env.CX_FB_REACTION_REPLACE === '1';

const ES_LABEL = {
  Like: 'Me gusta',
  Love: 'Me encanta',
  Care: 'Me importa',
  Haha: 'Me divierte',
  Wow: 'Me asombra',
  Sad: 'Me entristece',
  Angry: 'Me enoja'
};

function plain(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const DOCK_ES = new Map(Object.entries(ES_LABEL).map(([k, v]) => [plain(v), k]));

function normalizeReaction(value) {
  const v = String(value || 'like').toLowerCase();
  const found = REACTIONS.find(r => r.toLowerCase() === v);
  return found || 'Like';
}

function isReactionButton(node) {
  return ui.clickable(node) && REACTION_RE.test(ui.desc(node));
}

function isReactButton(node) {
  return ui.clickable(node) && REACT_BUTTON_RE.test(ui.label(node));
}

function isCommentButton(node) {
  if (!ui.clickable(node)) return false;
  return COMMENT_RE.test(ui.label(node)) || COMMENT_RE.test(ui.text(node));
}

function reactionState(node) {
  const d = ui.desc(node);
  const m = REACTION_RE.exec(d);
  if (m && /button,\s*pressed/i.test(d)) return m[1];
  const es = /Botón\s+"?(Me gusta|Me encanta|Me importa|Me divierte|Me asombra|Me entristece|Me enoja)"?[,.]?\s*presionado/i.exec(d);
  if (es) {
    const key = plain(es[1]);
    for (const [k, v] of Object.entries(ES_LABEL)) {
      if (plain(v) === key) return k;
    }
  }
  return null;
}

function authorFromLabel(label) {
  const l = String(label || '');
  let m = /^More options for (.+?)['']s post$/i.exec(l);
  if (m) return m[1];
  m = /^M\u00e1s opciones para la publicaci\u00f3n de (.+)$/i.exec(l) ||
      /^Mas opciones para la publicacion de (.+)$/i.exec(l);
  if (m) return m[1].trim();
  m = /^Publicaci\u00f3n de (.+)$/i.exec(l) ||
      /^Publicacion de (.+)$/i.exec(l);
  if (m) return m[1].trim();
  m = /^Post by (.+)$/i.exec(l);
  if (m) return m[1].trim();
  return '';
}

// En español el botón de reacción no tiene etiqueta: es el botón
// inmediatamente a la izquierda de "Comentar".
// Boton de Like: el que esta inmediatamente a la izquierda de "Comentar".
// No depende del texto del post ni del idioma, y funciona igual en cualquier
// cuenta o modelo de telefono.
// Ancla del post por texto (o autor). Sin ancla NO se toca nada: asi nunca
// se da Like a una publicacion distinta que aparezca en el feed.
function findAnchorNode(xml, expectedText, expectedAuthor) {
  const wantText = plain(expectedText).slice(0, 40);
  const wantAuthor = plain(expectedAuthor);
  let byAuthor = null;
  for (const n of ui.nodes(xml)) {
    const b = ui.bounds(n);
    if (!b) continue;
    const lab = plain(ui.label(n));
    if (wantText && lab.includes(wantText)) return n;
    if (!byAuthor && wantAuthor && lab === wantAuthor) byAuthor = n;
  }
  return byAuthor;
}

function findLikeButton(xml, size, minY) {
  const list = ui.nodes(xml);
  const w = size && size.w ? size.w : 0;
  const h = size && size.h ? size.h : 0;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const lab = (ui.desc(n) + ' ' + ui.label(n)).trim();
    const b = ui.bounds(n);
    if (!b) continue;
    // En la galeria de fotos el Like se llama "Reaccionar" y esta a la
    // derecha de "Comentar". Se acepta directo para no depender del orden.
    if (/^(Reaccionar|Like|Me gusta)\b/i.test(lab) && ui.clickable(n)) {
      if (h && (b.y1 < h * 0.12 || b.y2 > h + 2)) continue;
      if (minY != null && b.y1 < minY - 40) continue;
      return { button: n, comment: null, bounds: b };
    }
    if (!/^(Comentar|Comment)\b/i.test(lab)) continue;
    if (h && (b.y1 < h * 0.12 || b.y2 > h + 2)) continue;
    if (minY != null && b.y1 < minY - 40) continue;
    const left = buttonLeftOfComment(list, i);
    if (left) return { button: left, comment: n, bounds: ui.bounds(left) };
    // Respaldo: usar el ancho del boton de comentar para calcular el de Like.
    if (w) {
      const bw = b.x2 - b.x1;
      const guess = { x1: b.x1 - bw, y1: b.y1, x2: b.x1, y2: b.y2 };
      if (guess.x1 >= 0) {
        const fake = { x1: guess.x1, y1: guess.y1, x2: guess.x2, y2: guess.y2 };
        return { button: null, comment: n, bounds: fake };
      }
    }
  }
  return { button: null, comment: null, bounds: null };
}

function buttonLeftOfComment(list, commentIndex) {
  const comment = list[commentIndex];
  const b = ui.bounds(comment);
  if (!b) return null;

  let best = null;
  let bestX = -1;
  for (let i = commentIndex - 6; i <= commentIndex + 6; i++) {
    if (i < 0 || i >= list.length) continue;
    const n = list[i];
    if (n === comment || !ui.clickable(n)) continue;
    if (ui.attr(n, 'class') !== 'android.widget.Button') continue;
    const nb = ui.bounds(n);
    if (!nb) continue;
    if (Math.abs(nb.y1 - b.y1) > 8 || Math.abs(nb.y2 - b.y2) > 8) continue;
    if (nb.x2 > b.x1 + 8) continue;
    if (nb.x2 > bestX) { bestX = nb.x2; best = n; }
  }
  return best;
}

function targetInfo(xml, expectedAuthor, expectedText) {
  const wantAuthor = plain(expectedAuthor);
  const wantText = plain(expectedText);
  const list = ui.nodes(xml);

  // 1) Por texto de la publicación: no reaccionar a otro post.
  if (wantText) {
    const needle = wantText.slice(0, 40);
    const idx = list.findIndex(n => plain(ui.label(n)).includes(needle));
    if (idx >= 0) {
      let author = '';
      for (let i = 0; i <= idx; i++) {
        const a = authorFromLabel(ui.label(list[i]));
        if (a) author = a;
      }
      const baseAuthor = author || String(expectedAuthor || '');
      // No cruzar al siguiente post: si aparece otro encabezado de autor,
      // se detiene la busqueda.
      for (let i = idx; i < list.length && i < idx + 120; i++) {
        const a = authorFromLabel(ui.label(list[i]));
        if (a && baseAuthor && plain(a) !== plain(baseAuthor)) break;
        if (isReactionButton(list[i])) return { button: list[i], author: baseAuthor };
        if (isCommentButton(list[i])) {
          const left = buttonLeftOfComment(list, i);
          if (left) return { button: left, author: baseAuthor, unlabeled: true };
        }
      }
    }
    return { button: null, author: '', first: null, firstAuthor: '' };
  }

  // 2) Sin texto: por autor o, si no hay autor, el primer botón.
  const authorSeen = !!wantAuthor && list.some(n => plain(ui.label(n)).includes(wantAuthor));
  let author = '';
  let firstButton = null;
  let firstAuthor = '';
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const a = authorFromLabel(ui.label(n));
    if (a) author = a;
    if (isReactionButton(n)) {
      if (!firstButton) { firstButton = n; firstAuthor = author; }
      if (!wantAuthor || plain(author) === wantAuthor || (authorSeen && !author)) {
        return { button: n, author: author || (authorSeen ? String(expectedAuthor || '') : ''), first: firstButton, firstAuthor };
      }
    }
    if (isCommentButton(n)) {
      const left = buttonLeftOfComment(list, i);
      if (left) {
        if (!firstButton) { firstButton = left; firstAuthor = author; }
        if (!wantAuthor || plain(author) === wantAuthor || (authorSeen && !author)) {
          return { button: left, author: author || (authorSeen ? String(expectedAuthor || '') : ''), first: firstButton, firstAuthor, unlabeled: true };
        }
      }
    }
  }
  return {
    button: wantAuthor ? null : firstButton,
    author: wantAuthor ? '' : firstAuthor,
    first: firstButton,
    firstAuthor
  };
}

// El boton de Like no expone estado en es-MX: se verifica por el color azul
// del icono (#1877F2). Funciona con cualquier cuenta, pagina o idioma.
async function likeIsBlue(deviceId, b) {
  if (!b) return null;
  try {
    const r = await adb(['-s', deviceId, 'exec-out', 'screencap'], {
      encoding: 'buffer', maxBuffer: 40 * 1024 * 1024, timeout: 45000
    });
    const buf = r.stdout;
    if (!buf || buf.length < 64) return null;
    const w = buf.readUInt32LE(0);
    const h = buf.readUInt32LE(4);
    const need = w * h * 4;
    const off = buf.length >= 16 + need ? 16 : 12;
    if (buf.length < off + need) return null;
    const x1 = Math.max(0, Math.round(b.x1));
    const y1 = Math.max(0, Math.round(b.y1));
    const x2 = Math.min(w, Math.round(b.x2));
    const y2 = Math.min(h, Math.round(b.y2));
    let blue = 0;
    let tot = 0;
    for (let y = y1; y < y2; y += 2) {
      for (let x = x1; x < x2; x += 2) {
        const q = off + (y * w + x) * 4;
        const rr = buf[q], gg = buf[q + 1], bb = buf[q + 2];
        tot++;
        if (bb > 200 && rr < 60 && gg > 100 && gg < 170) blue++;
      }
    }
    return tot ? blue / tot : null;
  } catch (e) {
    return null;
  }
}

function reactionFromText(xml) {
  // El estado "Reaccionaste: Me gusta" suele venir en content-desc, no en text.
  const all = ui.texts(xml).join('\n') + '\n' +
    ui.nodes(xml).map(n => ui.desc(n)).filter(Boolean).join('\n');
  const m = /(?:Reaccionaste|You reacted)[:\s]+([^\n,]+)/i.exec(all);
  if (!m) return null;
  const v = plain(m[1]);
  const map = {
    'me gusta': 'Like', 'me encanta': 'Love', 'me importa': 'Care',
    'me divierte': 'Haha', 'me asombra': 'Wow', 'me entristece': 'Sad', 'me enoja': 'Angry',
    like: 'Like', love: 'Love', care: 'Care', haha: 'Haha', wow: 'Wow', sad: 'Sad', angry: 'Angry'
  };
  return map[v] || null;
}

function dockReactions(xml) {
  const out = new Map();
  for (const n of ui.nodes(xml)) {
    const d = ui.desc(n);
    if (!d || !ui.clickable(n)) continue;
    const en = REACTIONS.find(r => r === d);
    if (en) { out.set(en, n); continue; }
    const es = DOCK_ES.get(plain(d));
    if (es) out.set(es, n);
  }
  return out;
}

function firstActionButton(xml) {
  const list = ui.nodes(xml);
  let author = '';
  // Primero el botón real de reacción (etiquetado o a la izquierda de
  // "Comentar"); "Reaccionar" suele ser el contador y abre otra pantalla.
  for (let i = 0; i < list.length; i++) {
    const a = authorFromLabel(ui.label(list[i]));
    if (a) author = a;
    if (isReactionButton(list[i])) return { button: list[i], unlabeled: false, react: false, author };
    if (isCommentButton(list[i])) {
      const left = buttonLeftOfComment(list, i);
      if (left) return { button: left, unlabeled: true, react: false, author };
    }
  }
  for (let i = 0; i < list.length; i++) {
    if (isReactButton(list[i])) return { button: list[i], unlabeled: false, react: true, author };
  }
  return { button: null, unlabeled: false, react: false, author: '' };
}

function displaySize(xml) {
  const root = /<node[^>]*bounds=["']\[0,0\]\[(\d+),(\d+)\]["']/.exec(String(xml || ''));
  if (!root) return null;
  const rot = /<hierarchy[^>]*rotation="(\d)"/.exec(xml);
  return { w: Number(root[1]), h: Number(root[2]), rotation: rot ? Number(rot[1]) : 0 };
}

function visibleButton(node, xml) {
  const dim = displaySize(xml);
  const c = ui.center(node);
  if (!dim || !c) return false;
  return c.x >= 0 && c.x <= dim.w && c.y >= 0 && c.y <= dim.h;
}

function pickTarget(xml, expectedAuthor, expectedText) {
  const t = targetInfo(xml, expectedAuthor, expectedText);
  if (t.button && visibleButton(t.button, xml)) return t;

  if (expectedAuthor) {
    const byAuthor = targetInfo(xml, expectedAuthor, '');
    if (byAuthor.button && visibleButton(byAuthor.button, xml)) return byAuthor;
  }

  const first = firstActionButton(xml);
  if (first.button && visibleButton(first.button, xml)) {
    if (first.react || (!expectedText && !expectedAuthor)) {
      return { button: first.button, author: first.author || expectedAuthor || '', unlabeled: first.unlabeled, react: !!first.react };
    }
  }
  return { button: null, author: '' };
}

async function dismissOverlays(deviceId) {
  const xml = await ui.dump(deviceId, 'pre-post');
  const overlay = ui.find(xml, n => /^(Dismiss|Cancel|Cancelar)$/i.test(ui.label(n))) ||
    ui.find(xml, n => /^(other accounts|otras cuentas|create facebook page|crear página de facebook)$/i.test(ui.label(n)));
  if (overlay) {
    await ui.back(deviceId);
    await sleep(800);
  }
}

async function revealImmersiveBar(deviceId, xml, expectedAuthor, expectedText) {
  const fg = await ui.foreground(deviceId);
  if (!/ImmersiveActivity|MediaGallery/i.test(fg.activity)) return null;
  const dim = displaySize(xml) || await ui.screenSize(deviceId);
  const gallery = /MediaGallery/i.test(fg.activity);

  if (gallery) {
    // En el álbum, tocar muestra u oculta controles. Nunca deslizar:
    // el swipe cambia de foto o cierra la galería.
    for (let i = 0; i < 4; i++) {
      await ui.tap(deviceId, dim.w / 2, dim.h * 0.5);
      await sleep(1400);
      const after = await ui.dump(deviceId, 'post-immersive' + i);
      const t = pickTarget(after, expectedAuthor, expectedText);
      if (t.button) return { xml: after, target: t };
    }
    return null;
  }

  // Reel/visor: un toque muestra controles sin cambiar de Reel.
  await ui.tap(deviceId, dim.w / 2, dim.h * 0.5);
  await sleep(1500);
  let after = await ui.dump(deviceId, 'post-immersive');
  let t = pickTarget(after, expectedAuthor, expectedText);
  if (t.button) return { xml: after, target: t };
  return null;
}

async function openPost(deviceId, url, expectedAuthor, expectedText) {
  await ui.dismissSystemDialog(deviceId);
  await dismissOverlays(deviceId);
  await ui.launchUrl(deviceId, url);
  await sleep(11000);
  await ui.dismissSystemDialog(deviceId);

  let xml = await ui.dump(deviceId, 'post');
  let target = pickTarget(xml, expectedAuthor, expectedText);
  if (target.button) return { xml, target };

  // Si el enlace abrió el feed, tocar el texto del post para abrir la
  // publicación completa y que aparezca su barra de reacción.
  if (expectedText) {
    const needle = plain(expectedText).slice(0, 30);
    const node = ui.find(xml, n => plain(ui.label(n)).includes(needle) && ui.clickable(n));
    if (node) {
      await ui.tapNode(deviceId, node);
      await sleep(2500);
      const after = await ui.dump(deviceId, 'post-open');
      const t = pickTarget(after, expectedAuthor, expectedText);
      if (t.button) return { xml: after, target: t };
      xml = after;
    }
  }

  const immersive = await revealImmersiveBar(deviceId, xml, expectedAuthor, expectedText);
  if (immersive) return immersive;

  await ui.closeImmersive(deviceId);
  await ui.launchUrl(deviceId, url);
  await sleep(9000);
  await ui.dismissSystemDialog(deviceId);
  xml = await ui.dump(deviceId, 'post2');
  target = pickTarget(xml, expectedAuthor, expectedText);
  if (target.button) return { xml, target };

  const immersive2 = await revealImmersiveBar(deviceId, xml, expectedAuthor, expectedText);
  if (immersive2) return immersive2;

  await ui.closeImmersive(deviceId);

  // Desplazar usando el tamaño real del dump (puede estar en horizontal).
  const dim = displaySize(xml) || await ui.screenSize(deviceId);
  // Pasos cortos y lentos: un gesto largo provoca inercia y puede
  // saltarse la barra de reacción del post.
  for (let i = 0; i < 10; i++) {
    await ui.swipe(deviceId, dim.w / 2, dim.h * 0.74, dim.w / 2, dim.h * 0.56, 650);
    await sleep(1200);
    xml = await ui.dump(deviceId, 'post-scroll');
    target = pickTarget(xml, expectedAuthor, expectedText);
    if (target.button) return { xml, target };
  }
  return { xml, target: { button: null, author: '' } };
}

// Like fiable: ubica la barra por "Comentar", mide el icono en el mismo
// instante y confirma por color. Sirve para cualquier cuenta o telefono.
// Localiza el Like de la publicacion cuyo menu "Mas opciones..." pertenece al
// autor esperado. Ese menu es unico por post y trae el nombre del autor, asi
// que no se puede confundir con un anuncio ni con otro post del feed.
function findLikeByAuthor(xml, author, expectedText, size) {
  const want = plain(author);
  if (!want) return null;
  const list = ui.nodes(xml);
  const wantText = plain(expectedText).slice(0, 40);
  for (let i = 0; i < list.length; i++) {
    const lab = ui.label(list[i]);
    const a = authorFromLabel(lab);
    if (!a || plain(a) !== want) continue;
    const mb = ui.bounds(list[i]);
    if (!mb) continue;
    let textOk = !wantText;
    for (let k = i + 1; k < list.length; k++) {
      const kb = ui.bounds(list[k]);
      if (!kb) continue;
      if (kb.y1 < mb.y1) continue;
      if (kb.y1 - mb.y1 > 1800) break;
      if (!textOk && plain(ui.label(list[k])).includes(wantText)) textOk = true;
      const l2 = (ui.desc(list[k]) + ' ' + ui.label(list[k])).trim();
      if (!/^(Comentar|Comment)\b/i.test(l2)) continue;
      const cb = ui.bounds(list[k]);
      if (!cb || cb.y1 < mb.y2) continue;
      if (size && size.h && (cb.y1 < size.h * 0.05 || cb.y2 > size.h + 2)) continue;
      const left = buttonLeftOfComment(list, k);
      if (left) {
        // Sin coincidencia de texto no se toca: podria ser otro post del
        // mismo autor y se daria Like a la publicacion equivocada.
        if (!textOk) continue;
        return { bounds: ui.bounds(left), comment: list[k], marker: list[i], textOk };
      }
    }
  }
  return null;
}

async function applyLikeReliable(deviceId, postUrl, expectedAuthor, expectedText) {
  const author = String(expectedAuthor || '');
  const xml0 = await ui.dump(deviceId, 'like-pre');
  const b0 = ui.detectBlock(xml0);
  if (b0) return { status: 'skip', reaction: 'Like', author, detail: b0.text, block: b0.kind };

  for (let attempt = 1; attempt <= 3; attempt++) {
    await ui.launchUrl(deviceId, postUrl);
    await sleep(1500);
    // La foto se abre en la galeria (MediaGallery): ahi los controles se
    // ocultan solos y deslizar cambia de foto. Mostrarlos con un toque y
    // no deslizar, para no perder la publicacion correcta.
    let gallery = false;
    try {
      const fg = await ui.foreground(deviceId);
      gallery = /MediaGallery|ImmersiveActivity/i.test(fg.activity || '');
    } catch (e) { /* seguir */ }
    if (gallery) {
      const pre = await ui.dump(deviceId, 'like-gallery-pre');
      if (!/Comentar|Comment/i.test(ui.texts(pre).join(' '))) {
        const dim = displaySize(pre) || await ui.screenSize(deviceId);
        await ui.tap(deviceId, dim.w / 2, dim.h / 2);
        await sleep(1200);
      }
    }

    // 1) Esperar a que el post aparezca (sondeo, sin espera fija).
    let xml = null;
    let size = null;
    let anchor = null;
    for (let k = 0; k < 9 && !anchor; k++) {
      await sleep(2200);
      await ui.dismissSystemDialog(deviceId);
      xml = await ui.dump(deviceId, 'like-open' + attempt + '-' + k);
      size = displaySize(xml) || await ui.screenSize(deviceId);
      const blockK = ui.detectBlock(xml);
      if (blockK) return { status: 'skip', reaction: 'Like', author, detail: blockK.text, block: blockK.kind };
      anchor = findAnchorNode(xml, expectedText, author);
    }
    if (!anchor && !gallery) {
      // El texto del post puede quedar debajo del pliegue. Antes de reabrir
      // el enlace, bajar un poco y volver a buscar el ancla. Si no aparece,
      // no se toca nada: se reintenta la apertura.
      size = size || await ui.screenSize(deviceId).catch(() => null);
      if (size) {
        for (let p = 0; p < 3 && !anchor; p++) {
          await ui.swipe(deviceId, size.w / 2, size.h * 0.75, size.w / 2, size.h * 0.45, 450);
          await sleep(700);
          xml = await ui.dump(deviceId, 'like-find' + attempt + '-' + p);
          size = displaySize(xml) || size;
          anchor = findAnchorNode(xml, expectedText, author);
        }
      }
    }
    if (!anchor) continue; // no se ve el post: se reabre el enlace

    // Si la cuenta ya tiene una reaccion distinta de Like, no se cambia.
    const priorText = reactionFromText(xml);
    if (priorText && priorText !== 'Like' && !REPLACE_PRIOR_REACTION) {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia ' + priorText + '; no se cambia' };
    }

    // 2) Bajar hasta que la barra de acciones quede visible. Si el ancla del
    // autor ya salio de pantalla (posts con album), se toma la primera barra
    // visible: es la del mismo post porque venimos de su encabezado.
    let found = null;
    let sawAnchor = false;
    for (let s = 0; s < 8 && !found; s++) {
      if (findAnchorNode(xml, expectedText, author)) sawAnchor = true;
      found = findLikeByAuthor(xml, author, expectedText, size);
      // Si ya vimos el post correcto al abrir el enlace y su barra de
      // acciones ya esta visible, el primer "Comentar" es el del mismo post.
      // Se usa el boton izquierdo de esa barra (Like) aunque el encabezado
      // haya salido de pantalla por el scroll. Sin haber visto el post
      // correcto antes, no se toca nada.
      if (!found && sawAnchor) {
        const fb = findLikeButton(xml, size, 0);
        if (fb && fb.bounds) {
          found = { bounds: fb.bounds, comment: fb.comment, marker: null, textOk: true, inferred: true };
        }
      }
      if (found) break;
      if (gallery) {
        // En galeria no se desliza: el swipe cambia de foto. Reintentar
        // mostrando los controles y buscar la barra inferior.
        const dim = size || await ui.screenSize(deviceId);
        await ui.tap(deviceId, dim.w / 2, dim.h / 2);
        await sleep(1200);
        xml = await ui.dump(deviceId, 'like-gallery' + attempt);
        size = displaySize(xml) || size;
        found = findLikeByAuthor(xml, author, expectedText, size);
        if (!found && sawAnchor) {
          const fb2 = findLikeButton(xml, size, 0);
          if (fb2 && fb2.bounds) {
            found = { bounds: fb2.bounds, comment: fb2.comment, marker: null, textOk: true, inferred: true };
          }
        }
        break;
      }
      await ui.swipe(deviceId, size.w / 2, size.h * 0.78, size.w / 2, size.h * 0.50, 500);
      await sleep(900);
      xml = await ui.dump(deviceId, 'like-scroll' + attempt + '-' + s);
      size = displaySize(xml) || size;
    }
    if (!found) continue;

    if (reactionFromText(xml) === 'Like') {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (texto)' };
    }
    // Releer el estado ya asentado antes de tocar. Un volcado viejo puede
    // mostrar el boton sin Like aunque la cuenta ya lo tenga puesto.
    await sleep(1200);
    const xmlState = await ui.dump(deviceId, 'like-state');
    if (reactionFromText(xmlState) === 'Like') {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (texto)' };
    }
    const blue0 = await likeIsBlue(deviceId, found.bounds);
    // Umbral bajo: en la barra completa el pulgar azul ocupa poco espacio.
    if (blue0 != null && blue0 > 0.01) {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (icono azul)' };
    }
    // Si no se pudo medir el color, no se toca: pulsar a ciegas puede quitar
    // un Like que ya estaba puesto. Se ignora esta cuenta y se sigue.
    if (blue0 == null) {
      return { status: 'already', reaction: 'Like', author, detail: 'estado no confirmado; no se toca para no quitar Like' };
    }

    const cx = (found.bounds.x1 + found.bounds.x2) / 2;
    const cy = (found.bounds.y1 + found.bounds.y2) / 2;
    await ui.tap(deviceId, cx, cy);
    await sleep(2600);

    const after = await ui.dump(deviceId, 'like-check');
    const byAuthor2 = findLikeByAuthor(after, author, expectedText, size);
    let target2 = byAuthor2;
    if (!target2) {
      // El ancla ya salio de pantalla tras bajar: se usa la barra visible.
      const fb2 = findLikeButton(after, size, 0);
      if (fb2 && fb2.bounds) target2 = { bounds: fb2.bounds };
    }
    if (target2) {
      const blue1 = await likeIsBlue(deviceId, target2.bounds);
      if (blue1 != null && blue1 > 0.04) {
        return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (icono azul)' };
      }
    }
    if (reactionFromText(after) === 'Like') {
      return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada' };
    }
  }
  return { status: 'unverified', reaction: 'Like', author, detail: 'Like no confirmada' };
}

// Abre el selector de reacciones con long-press. Si el árbol no lo expone,
// plan B: dar Like y mantener pulsado el botón ya activo; si aun así falla,
// deshacer el Like para no dejar una reacción a medias.
async function openReactionDock(deviceId, b, tag, relocator) {
  const press = async (bounds) => {
    const cx = Math.round((bounds.x1 + bounds.x2) / 2);
    const cy = Math.round((bounds.y1 + bounds.y2) / 2);
    await ui.longPress(deviceId, cx, cy, 950);
    await sleep(1200);
    let xml = await ui.dump(deviceId, tag + '-dock');
    let dock = dockReactions(xml);
    if (!dock.size) {
      await ui.longPress(deviceId, cx, cy, 1200);
      await sleep(1200);
      xml = await ui.dump(deviceId, tag + '-dock2');
      dock = dockReactions(xml);
    }
    return { xml, dock };
  };

  const first = await press(b);
  if (first.dock.size) return first;

  // Si ya hay una reacción (texto/estado), no se toca.
  if (reactionFromText(first.xml)) return first;

  // Plan B solo para reels y con el botón de Like expuesto y sin pulsar:
  // así no se cambia una reacción previa (Love/Haha) por Like.
  if (!relocator) return first;
  const likeBtn = reelLikeButton(first.xml);
  if (!likeBtn || likeBtn.pressed) return first;
  const blue = await likeIsBlue(deviceId, likeBtn.bounds);
  if (blue == null || blue > 0.02) return first;

  const lb = likeBtn.bounds;
  const cx = Math.round((lb.x1 + lb.x2) / 2);
  const cy = Math.round((lb.y1 + lb.y2) / 2);
  await ui.tap(deviceId, cx, cy);
  await sleep(1300);
  const likeXml = await ui.dump(deviceId, tag + '-like');
  let nb = lb;
  try {
    const fresh = relocator(likeXml);
    if (fresh && fresh.bounds) nb = fresh.bounds;
  } catch (e) { /* se usa la caja original */ }
  const second = await press(nb);
  if (second.dock.size) return Object.assign({}, second, { appliedLike: true });

  // Deshacer el Like que pusimos en el plan B.
  await ui.tap(deviceId,
    Math.round((nb.x1 + nb.x2) / 2),
    Math.round((nb.y1 + nb.y2) / 2));
  await sleep(700);
  return { xml: second.xml, dock: second.dock, undone: true };
}

// Reacciones distintas de Like en Reels: long-press sobre el pulgar abre el
// dock de reacciones; se elige la pedida y se verifica por estado/texto.
async function applyReelReaction(deviceId, postUrl, reactionName, expectedAuthor, expectedText, expectedFingerprint) {
  const reaction = normalizeReaction(reactionName);
  const author = String(expectedAuthor || '');
  for (let attempt = 1; attempt <= 2; attempt++) {
    await ui.resetToFeed(deviceId).catch(() => {});
    await sleep(1200);
    await ui.launchUrl(deviceId, postUrl);
    await sleep(6000);
    await ui.dismissSystemDialog(deviceId);

    let xml = null;
    let matched = false;
    for (let k = 0; k < 8; k++) {
      await sleep(1600);
      xml = await ui.dump(deviceId, 'reel-react-' + attempt + '-' + k);
      const screenText = plain(ui.texts(xml).join(' '));
      if (/elige un perfil|usar otro perfil|crear cuenta nueva|iniciar sesion/i.test(screenText)) {
        return { status: 'skip', reaction, author, detail: 'selector de perfiles; no se toca', block: 'account' };
      }
      if (reelMatches(xml, expectedAuthor, expectedText, expectedFingerprint)) { matched = true; break; }
    }
    if (!matched) continue;

    const prior = reactionFromText(xml);
    if (prior === reaction) {
      return { status: 'already', reaction, author, detail: 'ya tenia ' + reaction };
    }
    if (prior && !REPLACE_PRIOR_REACTION) {
      return { status: 'already', reaction, author, detail: 'ya tenia ' + prior + '; no se cambia' };
    }

    let spot = reelLikeButton(xml) || reelThumb(xml);
    if (!spot) {
      const dim = displaySize(xml) || await ui.screenSize(deviceId);
      await ui.tap(deviceId, dim.w / 2, dim.h / 2);
      await sleep(1300);
      xml = await ui.dump(deviceId, 'reel-react-reveal' + attempt);
      spot = reelLikeButton(xml) || reelThumb(xml);
    }
    if (!spot) continue;

    const b = spot.bounds;
    const dockRes = await openReactionDock(deviceId, b, 'reel' + attempt,
      xml2 => reelLikeButton(xml2) || reelThumb(xml2));
    const dock = dockRes.dock;
    if (!dock.size) {
      await ui.back(deviceId).catch(() => {});
      await sleep(500);
      continue;
    }
    const option = dock.get(reaction);
    if (!option) {
      await ui.back(deviceId).catch(() => {});
      await sleep(500);
      continue;
    }
    await ui.tapNode(deviceId, option);
    await sleep(1800);
    const after = await ui.dump(deviceId, 'reel-after-react' + attempt);
    const textState = reactionFromText(after);
    if (textState === reaction) {
      return { status: 'ok', reaction, author, detail: reaction + ' aplicada' };
    }
    // El resumen de la barra puede mostrar la etiqueta de la reaccion.
    const hay = plain(ui.texts(after).join(' '));
    const label = plain(ES_LABEL[reaction] || '');
    if (label && hay.includes(label)) {
      return { status: 'ok', reaction, author, detail: reaction + ' aplicada (etiqueta visible)' };
    }
    return { status: 'unverified', reaction, author, detail: reaction + ' aplicada (sin verificacion de estado)' };
  }
  return { status: 'fail', reaction, author, detail: 'No se pudo aplicar ' + reaction + ' en el reel' };
}

// Reels y videos: el Like es el pulgar sobre el contador de reacciones.
// Se verifica por el color azul del icono y por el contador.
function reelCount(xml) {
  // "reacción" lleva acento; "reacciones" no. Se busca la raíz para cubrir ambos.
  const m = /(\d[\d.,]*)\s+reacci/i.exec(ui.texts(xml).join(' '));
  return m ? Number(m[1].replace(/[.,]/g, '')) : null;
}

// En Reels el Like no siempre expone el texto "reacciones". El botón real
// tiene content-desc 'Me gusta' y, cuando ya está dado, 'presionado'.
// Ojo: el texto normal trae la instrucción "mantén presionado", que NO
// significa que el Like ya esté puesto.
function likeNodePressed(descText, nodeXml) {
  const d = String(descText || '');
  if (/selected="true"/.test(String(nodeXml || ''))) return true;
  if (/quitar|unlike|ya no me gusta/i.test(d)) return true;
  if (/presionado|pressed/i.test(d) && !/mant[eé]n presionado|press and hold|touch and hold/i.test(d)) return true;
  return false;
}

function reelLikeButton(xml) {
  for (const s of xml.match(/<node[^>]*>/g) || []) {
    if (!/clickable="true"/.test(s)) continue;
    const d = ui.desc(s);
    if (!/me gusta|like/i.test(d)) continue;
    if (/reacciones|reactions|comentarios|comments|compartir|share|guardar|save/i.test(d)) continue;
    const bb = ui.bounds(s);
    if (!bb || !bb.x2 || !bb.y2) continue;
    return {
      bounds: bb,
      pressed: likeNodePressed(d, s),
      desc: d
    };
  }
  return null;
}

// En Reels el pulgar no siempre expone content-desc, pero SI expone
// selected="true" cuando la cuenta ya dio Like. Es la senal mas fiable:
// evitar pulsar a ciegas y quitar Likes que ya estaban puestos.
function reelThumb(xml) {
  const list = [];
  for (const s of xml.match(/<node[^>]*>/g) || []) {
    const b = ui.bounds(s);
    if (!b) continue;
    const d = ui.desc(s);
    const t = ui.text(s);
    list.push({
      b: [b.x1, b.y1, b.x2, b.y2],
      d,
      t,
      node: s,
      clickable: /clickable="true"/.test(s),
      selected: /selected="true"/.test(s)
    });
  }
  const counter = list.find(n =>
    n.clickable &&
    !/me gusta|like/i.test(n.d) &&
    /reacci[oó]n(?:es)?\b|reactions\b/i.test(n.d + ' ' + n.t));
  const comments = list.find(n => n.clickable && /comentarios|comments|comentar|comment/i.test(n.d + ' ' + n.t));
  const anchor = counter || comments;

  // 1) Si la app expone el boton de Like como nodo, se usa su caja exacta.
  if (anchor) {
    let best = null;
    for (const n of list) {
      if (!n.clickable) continue;
      if (!/me gusta|like/i.test(n.d)) continue;
      if (n.b[0] < anchor.b[0] - 60 || n.b[2] > anchor.b[2] + 60) continue;
      if (n.b[3] > anchor.b[1] + 40) continue;
      if (n.b[1] < anchor.b[1] - 260) continue;
      if (!best || n.b[1] > best.b[1]) best = n;
    }
    if (best) {
      return {
        bounds: { x1: best.b[0], y1: best.b[1], x2: best.b[2], y2: best.b[3] },
        selected: best.selected || likeNodePressed(best.d, best.node),
        desc: best.d || 'like-node'
      };
    }

    // 1b) En algunos videos (posts de video vistos en el reproductor) el
    // boton de Like es un nodo clickable SIN content-desc, justo encima del
    // contador de reacciones y en la misma columna. Se usa su caja exacta;
    // con la heuristica de -95 px el toque caia en el borde y fallaba.
    let above = null;
    for (const n of list) {
      if (!n.clickable) continue;
      if (n === counter || n === comments) continue;
      const sameCol = Math.abs(n.b[0] - anchor.b[0]) <= 40 && Math.abs(n.b[2] - anchor.b[2]) <= 40;
      if (!sameCol) continue;
      if (n.b[3] > anchor.b[1] + 40) continue;
      if (n.b[1] < anchor.b[1] - 260) continue;
      if (/coment|comment|compart|share|guardar|save|reacc|reaction|me gusta|like/i.test(n.d + ' ' + n.t)) continue;
      if (!above || n.b[1] > above.b[1]) above = n;
    }
    if (above) {
      return {
        bounds: { x1: above.b[0], y1: above.b[1], x2: above.b[2], y2: above.b[3] },
        selected: above.selected,
        desc: 'fallback-like'
      };
    }
  }

  // 2) En los reels el pulgar real esta ~95 px arriba del contador de
  // reacciones. Se midio en pantalla 1080x2220 con el contador en y=1272.
  if (counter) {
    const cx = Math.round((counter.b[0] + counter.b[2]) / 2);
    const cy = Math.max(1, counter.b[1] - 95);
    return {
      bounds: { x1: cx - 40, y1: cy - 40, x2: cx + 40, y2: cy + 40 },
      selected: false,
      desc: 'fallback-like'
    };
  }

  // 3) Sin contador de reacciones: el Like es el boton completo que esta
  // justo encima de "Comentar" en la barra derecha. Se usa toda la caja
  // (misma altura que Comentar) para que el toque y la medicion de azul
  // caigan en el icono, no en el borde.
  if (comments) {
    const h = Math.max(80, comments.b[3] - comments.b[1]);
    const y2 = comments.b[1];
    const y1 = Math.max(1, y2 - h);
    return {
      bounds: { x1: comments.b[0], y1, x2: comments.b[2], y2 },
      selected: false,
      desc: 'fallback-like'
    };
  }

  // 4) Sin referencias claras no se toca.
  return null;
}

function reelNorm(s) {
  return String(s || '')
    .replace(/&#(\d+);/g, (m, d) => {
      try { return String.fromCodePoint(Number(d)); } catch (e) { return ' '; }
    })
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function reelMatches(xml, expectedAuthor, expectedText, expectedFingerprint) {
  const hay = reelNorm(
    ui.texts(xml).join(' ') + ' ' +
    ui.nodes(xml).map(n => ui.desc(n)).filter(Boolean).join(' ')
  );
  // Si el lote trae una huella explicita, se usa solo esa: es la forma mas
  // segura de distinguir reels que comparten el mismo inicio de texto.
  const fp = reelNorm(expectedFingerprint || '');
  if (fp) return fp.length >= 8 && hay.includes(fp);

  const text = reelNorm(expectedText);
  const author = reelNorm(expectedAuthor);
  // Si hay texto, manda el texto. El autor solo no basta: dos reels del
  // mismo autor se confundirian y se daria Like al equivocado.
  if (text.length >= 10) {
    if (text.length <= 90) return hay.includes(text.slice(0, 70));
    // Para textos largos se usa una parte posterior al prefacio comun.
    // Si el caption visible solo muestra el inicio compartido, no se toca.
    const tail = text.slice(55, 135);
    return tail.length >= 20 && hay.includes(tail);
  }
  // Sin texto util, se acepta el autor solo como ultimo respaldo.
  if (author.length >= 10) return hay.includes(author);
  return false;
}

async function applyReelLike(deviceId, postUrl, expectedAuthor, expectedText, expectedFingerprint) {
  const author = String(expectedAuthor || '');
  for (let attempt = 1; attempt <= 3; attempt++) {
    // Cerrar cualquier modal (historia, compartir, etc.) antes de abrir el
    // reel. Si la app queda en otra pantalla, no aparece el boton de Like.
    await ui.resetToFeed(deviceId).catch(() => {});
    await sleep(1500);
    await ui.launchUrl(deviceId, postUrl);
    await sleep(3500);
    // Pausar el video con un toque en el centro: mientras el video se
    // reproduce, uiautomator suele fallar ("could not get idle state") y en
    // videos cortos la app avanza al siguiente reel antes de poder verificar
    // el texto. Con el video pausado el dump es estable y el Like se aplica.
    try { await ui.tap(deviceId, 540, 900); } catch (e) { /* seguir */ }
    await sleep(1200);
    await ui.dismissSystemDialog(deviceId);
    let xml = null;
    let node = null;
    let btn = null;
    let matched = false;
    for (let k = 0; k < 8; k++) {
      await sleep(1800);
      xml = await ui.dump(deviceId, 'reel-' + attempt + '-' + k);
      const screenText = plain(ui.texts(xml).join(' '));
      if (/elige un perfil|usar otro perfil|crear cuenta nueva|iniciar sesion/i.test(screenText)) {
        return { status: 'skip', reaction: 'Like', author, detail: 'selector de perfiles; no se toca', block: 'account' };
      }
      btn = reelLikeButton(xml);
      node = ui.find(xml, n =>
        /reacci|reaction/i.test(ui.desc(n) + ' ' + ui.text(n)) && !!ui.bounds(n));
      // Seguir esperando hasta que el reel del link este realmente en
      // pantalla. Antes se cortaba al ver cualquier contador de reacciones
      // (por ejemplo, el del feed) y el Like no se aplicaba.
      if (reelMatches(xml, expectedAuthor, expectedText, expectedFingerprint)) { matched = true; break; }
    }
    // No tocar si el reel abierto no coincide con el link enviado.
    if (!matched) continue;
    if (btn) {
      if (btn.pressed) {
        return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (boton presionado)' };
      }
      // Verificar el color del pulgar antes de tocar: si ya esta azul o no
      // se puede medir, no se toca para no quitar un Like existente.
      const blueBtn = await likeIsBlue(deviceId, btn.bounds);
      if (blueBtn != null && blueBtn > 0.02) {
        return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (icono azul)' };
      }
      if (blueBtn == null) {
        return { status: 'already', reaction: 'Like', author, detail: 'estado no confirmado; no se toca para no quitar Like' };
      }
      const bx = Math.round((btn.bounds.x1 + btn.bounds.x2) / 2);
      const by = Math.round((btn.bounds.y1 + btn.bounds.y2) / 2);
      const before = reelCount(xml);
      await ui.tap(deviceId, bx, by);
      await sleep(2600);
      const afterXml = await ui.dump(deviceId, 'reel-button-check' + attempt);
      const btn2 = reelLikeButton(afterXml);
      if (btn2 && btn2.pressed) {
        return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (boton presionado)' };
      }
      const after = reelCount(afterXml);
      if (before != null && after === before + 1) {
        return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (' + before + '->' + after + ')' };
      }
      if (before != null && after === before - 1) {
        await ui.tap(deviceId, bx, by);
        await sleep(2600);
        return { status: 'already', reaction: 'Like', author, detail: 'Like restaurado (se habia quitado por error)' };
      }
      continue;
    }

    const thumb = reelThumb(xml);
    if (thumb) {
      if (thumb.selected) {
        return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (pulgar activo)' };
      }
      // Mismo criterio conservador: si el pulgar ya se ve azul o no se puede
      // medir, se omite sin tocar la pantalla.
      const blueThumb = await likeIsBlue(deviceId, thumb.bounds);
      if (blueThumb != null && blueThumb > 0.02) {
        return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (icono azul)' };
      }
      if (blueThumb == null) {
        return { status: 'already', reaction: 'Like', author, detail: 'estado no confirmado; no se toca para no quitar Like' };
      }
      const bx = Math.round((thumb.bounds.x1 + thumb.bounds.x2) / 2);
      const by = Math.round((thumb.bounds.y1 + thumb.bounds.y2) / 2);
      const before = reelCount(xml);
      await ui.tap(deviceId, bx, by);
      await sleep(2600);
      // En el respaldo por coordenadas no hay nodo que reporte "presionado";
      // se confirma con el color azul del pulgar.
      if (thumb.desc === 'fallback-like') {
        const blueAfter = await likeIsBlue(deviceId, thumb.bounds);
        if (blueAfter != null && blueAfter > 0.02) {
          return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (icono azul)' };
        }
      }
      const afterXml = await ui.dump(deviceId, 'reel-thumb-check' + attempt);
      const thumb2 = reelThumb(afterXml);
      if (thumb2 && thumb2.selected) {
        return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (pulgar activo)' };
      }
      const after = reelCount(afterXml);
      if (before != null && after === before + 1) {
        return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (' + before + '->' + after + ')' };
      }
      if (before != null && after === before - 1) {
        await ui.tap(deviceId, bx, by);
        await sleep(2600);
        return { status: 'already', reaction: 'Like', author, detail: 'Like restaurado (se habia quitado por error)' };
      }
      continue;
    }

    if (!node) continue;
    const b = ui.bounds(node);
    const icon = { x1: b.x1, y1: Math.max(0, b.y1 - 120), x2: b.x2, y2: Math.max(1, b.y1 - 10) };
    if (reactionFromText(xml) === 'Like') {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (texto)' };
    }
    const blue0 = await likeIsBlue(deviceId, icon);
    if (blue0 != null && blue0 > 0.05) {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (icono azul)' };
    }
    // No pulsar si no se pudo medir: un toque a ciegas puede quitar el Like.
    if (blue0 == null) {
      return { status: 'already', reaction: 'Like', author, detail: 'estado no confirmado; no se toca para no quitar Like' };
    }
    const before = reelCount(xml);
    await ui.tap(deviceId, Math.round((b.x1 + b.x2) / 2), b.y1 - 55);
    await sleep(2600);
    const blue1 = await likeIsBlue(deviceId, icon);
    if (blue1 != null && blue1 > 0.05) {
      return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (icono azul)' };
    }
    const after = reelCount(await ui.dump(deviceId, 'reel-check' + attempt));
    if (before != null && after === before + 1) {
      return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (' + before + '->' + after + ')' };
    }
    if (before != null && after === before - 1) {
      // Se quitó un Like que ya estaba; se vuelve a pulsar para restaurarlo.
      await ui.tap(deviceId, Math.round((b.x1 + b.x2) / 2), b.y1 - 55);
      await sleep(2600);
      return { status: 'already', reaction: 'Like', author, detail: 'Like restaurado (se habia quitado por error)' };
    }
  }
  return { status: 'unverified', reaction: 'Like', author, detail: 'Like no confirmada' };
}

// Verificación estricta tras recargar: solo lectura, sin taps. Se usa cuando
// una reacción quedó "unverified" para no perderla ni contarla sin evidencia.
async function verifyReactionByReload(deviceId, postUrl, reactionName, expectedAuthor, expectedText, expectedFingerprint) {
  const reaction = normalizeReaction(reactionName);
  const isReel = /\/reel\/|fb\.watch|\/videos\/|share\/[rv]\//i.test(String(postUrl || ''));
  try {
    await ui.resetToFeed(deviceId);
    await sleep(900);
    await ui.launchUrl(deviceId, postUrl);
    await sleep(5200);
    await ui.dismissSystemDialog(deviceId);
    for (let k = 0; k < 5; k++) {
      await sleep(1300);
      const xml = await ui.dump(deviceId, 'verify-react-' + k);
      if (!xml) continue;
      if (reactionFromText(xml) === reaction) {
        return { confirmed: true, detail: reaction + ' confirmada al recargar' };
      }
      if (isReel) {
        if (!reelMatches(xml, expectedAuthor, expectedText, expectedFingerprint)) continue;
        if (reaction === 'Like') {
          const btn = reelLikeButton(xml);
          if (btn) {
            if (btn.pressed) return { confirmed: true, detail: 'Like confirmado al recargar (boton presionado)' };
            const blue = await likeIsBlue(deviceId, btn.bounds);
            if (blue != null && blue > 0.02) {
              return { confirmed: true, detail: 'Like confirmado al recargar (icono azul)' };
            }
          }
        }
      } else {
        if (expectedAuthor && !hasAuthorHeader(xml, expectedAuthor)) continue;
        if (reaction === 'Like') {
          const dim = displaySize(xml);
          const b = findPostReactionButton(xml, expectedAuthor, expectedText, dim, true);
          if (b) {
            const blue = await likeIsBlue(deviceId, b);
            if (blue != null && blue > 0.02) {
              return { confirmed: true, detail: 'Like confirmado al recargar (icono azul)' };
            }
          }
        }
      }
    }
  } catch (e) { /* sin evidencia */ }
  return { confirmed: false, detail: 'sin evidencia al recargar' };
}

// Respaldo para fotos/stories: cuando el post esta anclado en pantalla pero
// la barra de acciones no expone el boton como "Reaccionar", se toma el
// boton de Like/Me gusta visible o el que esta a la izquierda de Comentar.
function findReactionControl(xml, expectedText, expectedAuthor) {
  const list = ui.nodes(xml);
  const needle = plain(expectedText).slice(0, 40);
  const wantAuthor = plain(expectedAuthor);
  let idx = -1;
  if (wantAuthor) idx = list.findIndex(n => plain(ui.label(n)) === wantAuthor);
  if (idx < 0 && needle) idx = list.findIndex(n => plain(ui.label(n)).includes(needle));
  if (idx < 0) return null;
  let author = '';
  for (let i = 0; i <= idx; i++) {
    const a = authorFromLabel(ui.label(list[i]));
    if (a) author = a;
  }
  const baseAuthor = author || String(expectedAuthor || '');
  const dim = displaySize(xml);
  const h = dim ? dim.h : 0;
  for (let i = idx; i < list.length && i < idx + 120; i++) {
    const a = authorFromLabel(ui.label(list[i]));
    if (a && baseAuthor && plain(a) !== plain(baseAuthor)) break;
    const n = list[i];
    if (!ui.clickable(n)) continue;
    const lab = (ui.desc(n) + ' ' + ui.label(n)).trim();
    if (!/^(Bot\u00f3n\s+)?"?(Me gusta|Reaccionar|Like)\b/i.test(lab)) continue;
    const b = ui.bounds(n);
    if (b && (!h || (b.y1 >= h * 0.12 && b.y2 <= h + 2))) return n;
  }
  for (let i = idx; i < list.length && i < idx + 120; i++) {
    const a = authorFromLabel(ui.label(list[i]));
    if (a && baseAuthor && plain(a) !== plain(baseAuthor)) break;
    const lab = (ui.desc(list[i]) + ' ' + ui.label(list[i])).trim();
    if (!/^(Comentar|Comment)\b/i.test(lab)) continue;
    const left = buttonLeftOfComment(list, i);
    if (left) return left;
  }
  return null;
}

// Busca la barra de reaccion del post correcto: desde el encabezado del
// autor hacia abajo, sin cruzar al siguiente post ni tocar botones de comentarios.
function hasAuthorHeader(xml, author) {
  const want = plain(author);
  if (!want) return false;
  return ui.nodes(xml).some(n => {
    const lab = ui.label(n);
    const a = authorFromLabel(lab);
    return (a && plain(a) === want) || plain(lab) === want;
  });
}

function findPostReactionButton(xml, author, expectedText, dim, allowNoHeader) {
  const list = ui.nodes(xml);
  const want = plain(author);
  const h = dim && dim.h ? dim.h : 0;
  const visible = b => !!(b && (!h || (b.y1 >= h * 0.12 && b.y2 <= h + 2)));
  const likeBounds = n => {
    if (!ui.clickable(n)) return null;
    const lab = (ui.desc(n) + ' ' + ui.label(n)).trim();
    if (/comentario|comment/i.test(lab)) return null;
    if (!/^(Bot\u00f3n\s+)?"?(Me gusta|Reaccionar|Like)\b/i.test(lab)) return null;
    // En la galería de fotos el resumen del extremo derecho también dice
    // "Reaccionar" pero abre la lista de reacciones. El Like real es el botón
    // largo a la izquierda de "Comentar" (long-clickable).
    if (/^Reaccionar$/i.test(lab) && !/long-clickable="true"/.test(n)) return null;
    const b = ui.bounds(n);
    return visible(b) ? b : null;
  };
  const commentBounds = i => {
    const n = list[i];
    const lab = (ui.desc(n) + ' ' + ui.label(n)).trim();
    if (!/^(Comentar|Comment)\b/i.test(lab)) return null;
    const b = ui.bounds(n);
    if (!visible(b)) return null;
    const left = buttonLeftOfComment(list, i);
    if (left) {
      const lb = ui.bounds(left);
      if (visible(lb)) return lb;
    }
    // Respaldo: calcular el ancho del Like con el ancho de Comentar.
    const w = b.x2 - b.x1;
    const g = { x1: b.x1 - w, y1: b.y1, x2: b.x1, y2: b.y2 };
    return g.x1 >= 0 ? g : null;
  };
  let header = -1;
  if (want) {
    for (let i = 0; i < list.length; i++) {
      const lab = ui.label(list[i]);
      const a = authorFromLabel(lab);
      if ((a && plain(a) === want) || plain(lab) === want) { header = i; break; }
    }
  }
  const start = header >= 0 ? header : 0;
  const end = header >= 0 ? Math.min(list.length, header + 220) : list.length;
  const crossesAuthor = i => {
    if (header < 0 || i <= header) return false;
    const a = authorFromLabel(ui.label(list[i]));
    return !!(a && plain(a) !== want);
  };

  // 1) Like real: el botón inmediatamente a la izquierda de "Comentar".
  //    Es el más fiable en el feed y en la galería de fotos, donde el pulgar
  //    no tiene etiqueta y el resumen "Reaccionar" abre la lista.
  if (allowNoHeader || header >= 0) {
    for (let i = start; i < end; i++) {
      if (crossesAuthor(i)) break;
      const lb = commentBounds(i);
      if (lb) return lb;
    }
  }
  if (header < 0 && !allowNoHeader) return null;

  // 2) Etiqueta explícita "Me gusta"/"Like".
  for (let i = start; i < end; i++) {
    if (crossesAuthor(i)) break;
    const lb = likeBounds(list[i]);
    if (lb) return lb;
  }
  return null;
}

// Reacciones no-Like en posts/stories/fotos: scroll corto, anclado por autor.
async function applyPostReaction(deviceId, postUrl, reaction, expectedAuthor, expectedText) {
  const author = String(expectedAuthor || '');
  await ui.dismissSystemDialog(deviceId);
  await sleep(1500);
  await ui.launchUrl(deviceId, postUrl);
  await sleep(6000);
  await ui.dismissSystemDialog(deviceId);
  // La galería de fotos no siempre expone un encabezado estable (a veces
  // muestra el nombre del álbum). Si la app está en el visor de fotos, la URL
  // abierta sirve de ancla y el Like es el pulgar a la izquierda de Comentar.
  let onGallery = false;
  try {
    const fg = await ui.foreground(deviceId);
    onGallery = /mediagallery|photos\./i.test(String((fg && fg.activity) || ''));
  } catch (e) { /* no bloquea */ }
  let xml = null;
  let confirmed = false;
  // Esperar a que el post cargue y su encabezado este en pantalla.
  for (let w = 0; w < 6 && !confirmed; w++) {
    await sleep(1500);
    xml = await ui.dump(deviceId, 'post-react-wait' + w);
    confirmed = hasAuthorHeader(xml, author) || onGallery;
  }
  if (!xml) xml = await ui.dump(deviceId, 'post-react-open');
  let dim = displaySize(xml) || await ui.screenSize(deviceId);
  for (let step = 0; step < 9; step++) {
    if (!confirmed && (hasAuthorHeader(xml, author) || onGallery)) confirmed = true;
    const btn = findPostReactionButton(xml, author, expectedText, dim, confirmed);
    if (btn) {
      const prior = reactionFromText(xml);
      if (prior === reaction) {
        return { status: 'already', reaction, author, detail: 'ya tenia ' + reaction };
      }
      if (prior && !REPLACE_PRIOR_REACTION) {
        return { status: 'already', reaction, author, detail: 'ya tenia ' + prior + '; no se cambia' };
      }
      const b = btn;
      const dockRes = await openReactionDock(deviceId, b, 'post');
      const dock = dockRes.dock;
      if (!dock.size) {
        return { status: 'fail', reaction, author, detail: 'No se abrio el selector de reacciones' };
      }
      const option = dock.get(reaction);
      if (!option) {
        await ui.back(deviceId).catch(() => {});
        return { status: 'fail', reaction, author, detail: 'La reaccion ' + reaction + ' no esta en el selector' };
      }
      await ui.tapNode(deviceId, option);
      await sleep(1800);
      const after = await ui.dump(deviceId, 'post-after-react');
      if (reactionFromText(after) === reaction) {
        return { status: 'ok', reaction, author, detail: reaction + ' aplicada' };
      }
      const hay = plain(ui.texts(after).join(' '));
      const label = plain(ES_LABEL[reaction] || '');
      if (label && hay.includes(label)) {
        return { status: 'ok', reaction, author, detail: reaction + ' aplicada (etiqueta visible)' };
      }
      return { status: 'unverified', reaction, author, detail: reaction + ' aplicada (sin verificacion de estado)' };
    }
    if (!dim) break;
    await ui.swipe(deviceId, Math.round(dim.w / 2), Math.round(dim.h * 0.62),
      Math.round(dim.w / 2), Math.round(dim.h * 0.50), 420);
    await sleep(800);
    xml = await ui.dump(deviceId, 'post-react-scroll' + step);
    dim = displaySize(xml) || dim;
  }
  return { status: 'fail', reaction, author, detail: 'No encontre el boton de reaccion de ' + author };
}

async function applyReaction(deviceId, postUrl, reactionName, expectedAuthor, expectedText, expectedFingerprint) {
  const reaction = normalizeReaction(reactionName);
  const isReel = /\/reel\/|fb\.watch|\/videos\/|share\/[rv]\//i.test(postUrl);
  if (isReel && reaction === 'Like') {
    return applyReelLike(deviceId, postUrl, expectedAuthor, expectedText, expectedFingerprint);
  }
  if (isReel && reaction !== 'Like') {
    return applyReelReaction(deviceId, postUrl, reaction, expectedAuthor, expectedText, expectedFingerprint);
  }
  if (reaction === 'Like') return applyLikeReliable(deviceId, postUrl, expectedAuthor, expectedText);
  // Posts/stories/fotos: ruta dedicada con scroll corto y ancla por autor.
  return applyPostReaction(deviceId, postUrl, reaction, expectedAuthor, expectedText);
  /* istanbul ignore next */
  const anchorText = expectedAuthor ? '' : expectedText;
  let { xml, target } = await openPost(deviceId, postUrl, expectedAuthor, anchorText);
  if (!target.button) {
    const control = findReactionControl(xml, expectedText, expectedAuthor);
    if (control) {
      target = { button: control, author: expectedAuthor || '', unlabeled: true, react: false };
    }
  }

  if (!target.button) {
    const block = ui.detectBlock(xml);
    if (block) return { status: 'skip', reaction, author: '', detail: block.text, block: block.kind };
    const who = expectedAuthor ? ` de ${expectedAuthor}` : '';
    return { status: 'fail', reaction, author: '', detail: `No encontré el botón de reacción${who}` };
  }

  const author = target.author || '';
  const btnBounds = ui.bounds(target.button);
  // Si el icono ya esta azul, la cuenta ya tenia el Like puesto.
  if (reaction === 'Like') {
    await sleep(1200);
    const blue0 = await likeIsBlue(deviceId, btnBounds);
    if (blue0 != null && blue0 > 0.04) {
      return { status: 'already', reaction, author, detail: 'ya tenia ' + reaction + ' (icono azul)' };
    }
  }
  const prior = reactionFromText(xml);
  if (prior && prior !== reaction && !REPLACE_PRIOR_REACTION) {
    return { status: 'already', reaction, author, detail: 'ya tenia ' + prior + '; no se cambia' };
  }
  if (prior === reaction) {
    return { status: 'already', reaction, author, detail: `ya tenía ${reaction}` };
  }
  const state = reactionState(target.button);
  if (state === reaction) {
    return { status: 'already', reaction, author, detail: `ya tenía ${reaction}` };
  }

  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    await ui.longPressNode(deviceId, target.button, 900);
    await sleep(1400);
    let dockXml = await ui.dump(deviceId, 'dock');
    let dock = dockReactions(dockXml);
    if (!dock.size) {
      await ui.longPressNode(deviceId, target.button, 1200);
      await sleep(1300);
      dockXml = await ui.dump(deviceId, 'dock-retry');
      dock = dockReactions(dockXml);
    }
    if (!dock.size) {
      // Para Like no hace falta el menú: el post ya está anclado por
      // autor/texto, así que un toque en su botón aplica la reacción.
      if (reaction === 'Like') {
        await ui.tapNode(deviceId, target.button);
        await sleep(2500);
        if (reaction === 'Like') {
          const blue1 = await likeIsBlue(deviceId, btnBounds);
          if (blue1 != null && blue1 > 0.04) {
            return { status: 'ok', reaction, author, detail: reaction + ' aplicada (icono azul)' };
          }
        }
        const afterTap = await ui.dump(deviceId, 'after-tap');
        const textTap = reactionFromText(afterTap);
        const infoTap = targetInfo(afterTap, author, expectedText);
        let btnTap = infoTap.button;
        if (!btnTap) btnTap = firstActionButton(afterTap).button;
        const stateTap = btnTap ? reactionState(btnTap) : null;
        if (textTap === reaction || stateTap === reaction) {
          return { status: 'ok', reaction, author, detail: reaction + ' aplicada' };
        }
        return { status: 'unverified', reaction, author, detail: reaction + ' aplicada (sin verificación de estado)' };
      }
      lastError = 'No se abrió el selector de reacciones';
      await sleep(600);
      continue;
    }
    const option = dock.get(reaction);
    if (!option) {
      lastError = `La reacción ${reaction} no está en el selector`;
      await ui.back(deviceId);
      await sleep(600);
      continue;
    }
    await ui.tapNode(deviceId, option);
    await sleep(2200);
    if (reaction === 'Like') {
      const blue2 = await likeIsBlue(deviceId, btnBounds);
      if (blue2 != null && blue2 > 0.04) {
        return { status: 'ok', reaction, author, detail: reaction + ' aplicada (icono azul)' };
      }
    }
    const after = await ui.dump(deviceId, 'after-react');
    const textState = reactionFromText(after);
    if (textState === reaction) {
      return { status: 'ok', reaction, author, detail: reaction + ' aplicada' };
    }
    const now = targetInfo(after, author, expectedText);
    let nowButton = now.button;
    if (!nowButton) nowButton = firstActionButton(after).button;
    const nowState = nowButton ? reactionState(nowButton) : null;
    if (nowState === reaction) {
      return { status: 'ok', reaction, author, detail: `${reaction} aplicada` };
    }
    if (!nowState && nowButton) {
      // Interfaz en español: el botón no expone estado; se aplicó la reacción.
      return { status: 'unverified', reaction, author, detail: `${reaction} aplicada (sin verificación de estado)` };
    }
    lastError = 'No se pudo verificar la reacción';
    target.button = nowButton || target.button;
    await sleep(700);
  }

  return { status: 'fail', reaction, author, detail: lastError || 'No se pudo aplicar la reacción' };
}

module.exports = {
  REACTIONS,
  ES_LABEL,
  normalizeReaction,
  isReactionButton,
  reactionState,
  targetInfo,
  openPost,
  applyReaction,
  openReactionDock,
  verifyReactionByReload,
  findPostReactionButton,
  reactionFromText,
  reelMatches,
  reelThumb,
  likeIsBlue
};

