// Markdown básico para el chat: escapa todo el HTML y después arma títulos,
// listas, tablas, reglas, bloques de código, citas (mensajes para mandar), énfasis,
// código y links seguros.
// Módulo compartido: lo usa la UI y lo prueban los tests de node.

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function inline(text) {
  // Lo que no tiene que tocar el énfasis (código, tags de links, URLs sueltas) se guarda en un
  // placeholder y vuelve al final: un _ o un * dentro de una URL no la rompe.
  const keep = [];
  const hold = (html) => { keep.push(html); return `\u0000${keep.length - 1}\u0000`; };
  let s = esc(String(text).replace(/\u0000/g, "")).replace(/`([^`]+)`/g, (_, c) => hold(`<code>${c}</code>`));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    // Deshace esc (lo que ya escapó el texto) para volver a escapar una sola vez en el href.
    const u = url.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    if (!/^(https?:|mailto:)/i.test(u)) return label;
    // Solo las etiquetas se protegen: el texto del link sigue pudiendo llevar énfasis.
    return `${hold(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">`)}${label}${hold("</a>")}`;
  });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, (m, pre, url) => `${pre}${hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)}`);
  s = s.replace(/\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, "$1<strong>$2</strong>");
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^\p{L}\p{N}_])_([^_\s](?:[^_]*[^_\s])?)_(?![\p{L}\p{N}_])/gu, "$1<em>$2</em>");
  s = s.replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<del>$1</del>");
  const back = (str) => str.replace(/\u0000(\d+)\u0000/g, (_, i) => back(keep[+i]));
  return back(s);
}

// Cita (blockquote): líneas que empiezan con ">", con o sin espacio; ">" sola separa párrafos.
const QUOTE = /^ {0,3}>/;
const unquote = (line) => line.replace(/^ {0,3}> ?/, "");

// Cercas de código: ``` o ~~~ con hasta 3 espacios de sangría. Cierra solo la del mismo carácter.
// codeBlocks, quoteBlocks y render usan estas dos funciones, así los índices de los botones coinciden.
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
function openFence(line) {
  const m = FENCE.exec(line);
  return m ? { ch: m[1][0], len: m[1].length, info: m[2].trim() } : null;
}
function closesFence(line, f) {
  const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return Boolean(m) && m[1][0] === f.ch && m[1].length >= f.len;
}
/** Desde la línea de apertura i: { body, next } con el cuerpo y la línea siguiente a la cerca de cierre. */
function readFence(lines, i, f) {
  const body = [];
  i++;
  while (i < lines.length && !closesFence(lines[i], f)) body.push(lines[i++]);
  return { body, next: i + 1 };
}

// Fila de tabla: separa por | sin contar los \| ni el pipe inicial o final.
function cells(line) {
  const t = line.trim();
  const out = [];
  let cur = "";
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if (c === "\\" && t[k + 1] === "|") { cur += "|"; k++; }
    else if (c === "|") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  if (t.startsWith("|")) out.shift();
  if (t.endsWith("|") && !t.endsWith("\\|")) out.pop();
  return out.map((c) => c.trim());
}

// Separador de tabla: celdas de guiones con ":" opcional en los bordes, y al menos un "|".
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const isTableStart = (lines, i) => i + 1 < lines.length && lines[i].includes("|") && lines[i + 1].includes("|") && TABLE_SEP.test(lines[i + 1]);
const alignOf = (c) => (/^:-+:$/.test(c) ? "center" : /^:-+$/.test(c) ? "left" : /^-+:$/.test(c) ? "right" : "");

const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LI = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const indentOf = (s) => /^\s*/.exec(s)[0].replace(/\t/g, "    ").length;

/** Texto exacto de cada bloque de código (sin la cerca ni el lenguaje), en orden. Es lo que copia "Copiar". */
export function codeBlocks(src) {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (let i = 0; i < lines.length;) {
    const f = openFence(lines[i]);
    if (!f) { i++; continue; }
    const r = readFence(lines, i, f);
    out.push(r.body.join("\n"));
    i = r.next;
  }
  return out;
}

/**
 * Markdown interno de cada cita (blockquote), sin los ">", en orden. Es lo que copia
 * "Copiar para Teams". Un ">" dentro de un bloque de código no cuenta.
 */
export function quoteBlocks(src) {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const f = openFence(lines[i]);
    if (f) { i = readFence(lines, i, f).next - 1; continue; }
    if (!QUOTE.test(lines[i])) continue;
    const body = [];
    while (i < lines.length && QUOTE.test(lines[i])) body.push(unquote(lines[i++]));
    i--;
    out.push(body.join("\n"));
  }
  return out;
}

/**
 * Lo que va al portapapeles al copiar una cita: HTML simple y autocontenido (sin clases,
 * estilos ni botones), que Teams pega con formato, y el markdown limpio como texto plano.
 */
export function quoteClipboard(md) {
  const text = String(md || "");
  return { html: render(text, true), text };
}

export function renderMarkdown(src) {
  return render(src, false);
}

// ---------- listas: un solo parser para viñetas y numeradas, anidadas por sangría ----------

function itemHtml(it) {
  const parts = it.text.split("\n");
  parts[0] = parts[0].replace(/^\[( |x|X)\]\s+/, (m, c) => (c === " " ? "☐ " : "☑ "));
  return parts.map(inline).join("<br>");
}

// Una lista del mismo tipo desde `from`: los ítems más sangrados que el primero van como sublista del anterior.
function oneList(items, from, to) {
  const base = items[from].ind, ordered = items[from].ordered;
  let html = "", j = from;
  while (j < to && (j === from || items[j].ordered === ordered)) {
    let k = j + 1;
    while (k < to && items[k].ind > base) k++;
    html += `<li>${itemHtml(items[j])}${k > j + 1 ? listsHtml(items, j + 1, k) : ""}</li>`;
    j = k;
  }
  const tag = ordered ? "ol" : "ul";
  const start = ordered && items[from].num !== 1 ? ` start="${items[from].num}"` : "";
  return { html: `<${tag}${start}>${html}</${tag}>`, next: j };
}

// Si el tipo cambia en el mismo nivel (viñeta después de número), empieza otra lista.
function listsHtml(items, from, to) {
  let html = "", j = from;
  while (j < to) {
    const r = oneList(items, j, to);
    html += r.html;
    j = r.next;
  }
  return html;
}

/** Desde la línea i (un ítem): { items, next }. Une líneas de continuación y deja pasar blancos entre ítems del mismo tipo. */
function readList(lines, i) {
  const items = [];
  const isItem = (line) => LI.test(line) && !HR.test(line);
  while (i < lines.length) {
    const line = lines[i];
    if (isItem(line)) {
      const m = LI.exec(line);
      const ordered = /\d/.test(m[2]);
      items.push({ ind: indentOf(m[1]), ordered, num: ordered ? parseInt(m[2], 10) : 0, text: m[3] });
      i++;
      continue;
    }
    if (!line.trim()) {
      let j = i;
      while (j < lines.length && !lines[j].trim()) j++;
      if (j < lines.length && isItem(lines[j])) {
        const m = LI.exec(lines[j]);
        const ind = indentOf(m[1]), ordered = /\d/.test(m[2]);
        if (items.some((it) => it.ind === ind && it.ordered === ordered)) { i = j; continue; }
      }
      break;
    }
    const last = items[items.length - 1];
    if (last && indentOf(line) > last.ind && !openFence(line)) { last.text += `\n${line.trim()}`; i++; continue; }
    break;
  }
  return { items, next: i };
}

// Bloque ```markdown (o md): se copia con formato para Teams, como una cita.
const RICH_INFO = /^(markdown|md)$/i;

// plain: sin botones ni clases (el contenido de una cita y el HTML que se copia).
function render(src, plain) {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0, nBlock = 0, nQuote = 0;
  // Líneas que cortan un párrafo.
  const startsBlock = (k) => openFence(lines[k]) || HEADING.test(lines[k]) || HR.test(lines[k]) || LI.test(lines[k]) || QUOTE.test(lines[k]) || isTableStart(lines, k);
  while (i < lines.length) {
    const line = lines[i];
    const f = openFence(line);
    if (f) {
      const rich = RICH_INFO.test(f.info);
      const r = readFence(lines, i, f);
      i = r.next;
      if (plain) { out.push(`<pre><code>${esc(r.body.join("\n"))}</code></pre>`); continue; }
      const button = rich
        ? `<button type="button" class="copy-code" data-copy-code="${nBlock}" data-rich="1" aria-label="Copiar el bloque ${nBlock + 1} para pegarlo en Teams con formato">Copiar para Teams</button>`
        : `<button type="button" class="copy-code" data-copy-code="${nBlock}" aria-label="Copiar el bloque ${nBlock + 1}">Copiar</button>`;
      out.push(`<div class="code-wrap">${button}<pre><code>${esc(r.body.join("\n"))}</code></pre></div>`);
      nBlock++;
      continue;
    }
    if (QUOTE.test(line)) {
      const body = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(unquote(lines[i++]));
      const inner = render(body.join("\n"), true);
      if (plain) { out.push(`<blockquote>${inner}</blockquote>`); continue; }
      out.push(`<div class="quote-card"><button type="button" class="copy-quote" data-copy-quote="${nQuote}" aria-label="Copiar el mensaje ${nQuote + 1} para pegarlo en Teams con formato">Copiar para Teams</button><div class="quote-body">${inner}</div></div>`);
      nQuote++;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const lv = Math.min(h[1].length + 1, 4);
      out.push(`<h${lv}>${inline(h[2].replace(/\s+#+\s*$/, "").trim())}</h${lv}>`);
      i++;
      continue;
    }
    if (HR.test(line)) { out.push("<hr>"); i++; continue; }
    if (isTableStart(lines, i)) {
      const head = cells(line);
      const aligns = cells(lines[i + 1]).map(alignOf);
      const attr = (k) => (aligns[k] ? ` align="${aligns[k]}"` : "");
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|") && !QUOTE.test(lines[i])) {
        const r = cells(lines[i++]);
        while (r.length < head.length) r.push("");
        rows.push(r);
      }
      out.push(`<table><thead><tr>${head.map((c, k) => `<th${attr(k)}>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, k) => `<td${attr(k)}>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      continue;
    }
    if (LI.test(line)) {
      const r = readList(lines, i);
      i = r.next;
      out.push(listsHtml(r.items, 0, r.items.length));
      if (!plain) {
        const txt = r.items.map((it) => it.text).join("\n");
        const figs = imageFigures(localImagePaths(txt)); if (figs) out.push(figs);
        const files = fileCards(localFilePaths(txt)); if (files) out.push(files);
      }
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(i)) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    const figs = plain ? "" : imageFigures(localImagePaths(para.join("\n")));
    const shown = figs ? para.map(stripImageTags).filter((l) => l.trim()) : para;
    if (shown.length) out.push(`<p>${shown.map(inline).join("<br>")}</p>`);
    if (figs) out.push(figs);
    const files = plain ? "" : fileCards(localFilePaths(para.join("\n")));
    if (files) out.push(files);
  }
  return out.join("");
}

// ---------- imágenes locales (rutas absolutas a un png, jpg, jpeg, gif o webp) ----------
const IMG_EXT = "(?:png|jpe?g|gif|webp)";
// "[Imagen adjunta: <ruta>]" admite espacios en la ruta; una ruta suelta de Windows (C:\... o C:/...) no.
const IMG_TAGGED = new RegExp(`\\[Imagen adjunta:\\s*([A-Za-z]:[\\\\/][^\\]\\n]*?\\.${IMG_EXT})\\s*\\]`, "gi");
const IMG_BARE = new RegExp(`(?<![A-Za-z0-9])[A-Za-z]:[\\\\/][^\\s"'<>|?*\\]\\[\`]+?\\.${IMG_EXT}(?![A-Za-z0-9_])`, "gi");

/** Rutas absolutas de imágenes en el texto (en orden, sin repetir). Solo busca; el server decide si las sirve. */
/** Saca la marca "[Imagen adjunta: ...]" de una línea: la miniatura ya la muestra. */
export function stripImageTags(text) {
  return String(text || "").replace(IMG_TAGGED, "").replace(/[ \t]+$/, "");
}

export function localImagePaths(text) {
  const s = String(text || "");
  const found = [];
  const add = (p) => { const t = p.trim(); if (t && !found.includes(t)) found.push(t); };
  for (const m of s.matchAll(IMG_TAGGED)) add(m[1]);
  for (const m of s.replace(IMG_TAGGED, " ").matchAll(IMG_BARE)) add(m[0]);
  return found;
}

/** Una miniatura que se agranda al hacer clic, con el nombre o la ruta chica en una línea. extra: HTML que va sobre la miniatura (ej. el botón de quitar). */
export function imageFigure(url, caption, { alt = "Imagen", extra = "" } = {}) {
  return `<figure class="md-img"><a href="${esc(url)}" data-img-zoom title="Agrandar la imagen"><img src="${esc(url)}" alt="${esc(alt)}" loading="lazy"></a>${extra}<figcaption class="mono" title="${esc(caption)}">${esc(caption)}</figcaption></figure>`;
}

/** Miniaturas de rutas locales con la ruta chica debajo. Cadena vacía si no hay rutas. */
export function imageFigures(paths) {
  if (!paths || !paths.length) return "";
  return `<div class="md-imgs">${paths.map((p) => imageFigure(`/api/local-image?path=${encodeURIComponent(p)}`, p)).join("")}</div>`;
}

/** Saca los bloques ```asistente-action (completos o a medio escribir) del texto visible. */
export function stripActionBlocks(text) {
  return String(text || "")
    .replace(/```asistente-action[\s\S]*?```\n?/g, "")
    .replace(/```asistente-?a?c?t?i?o?n?[\s\S]*$/, "")
    .replace(/```a?s?i?s?t?e?n?t?e?$/, (m) => (m.length > 3 ? "" : m));
}

// ---------- archivos locales (rutas absolutas de Windows a cualquier archivo que no sea imagen) ----------
const FILE_BARE = /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>|?*\]\[`]+/g;
const IMG_FILE = /\.(?:png|jpe?g|gif|webp)$/i;

/**
 * Rutas absolutas de archivos (cualquier extensión salvo imágenes) en el texto, en orden y sin repetir.
 * Sin relativas ni URLs, sin carpetas (sin extensión) y sin el punto o la coma con que cierra la oración.
 * Solo busca; el server decide si las sirve y la tarjeta mira si el archivo existe.
 */
export function localFilePaths(text) {
  const s = String(text || "").replace(IMG_TAGGED, " ");
  const found = [];
  for (const m of s.matchAll(FILE_BARE)) {
    const t = m[0].replace(/[.,;:!)]+$/, "");
    if (!/\.[A-Za-z0-9]{1,10}$/.test(t) || IMG_FILE.test(t) || found.includes(t)) continue;
    found.push(t);
  }
  return found;
}

/** Tarjeta de un archivo que armó el asistente: tipo, nombre, quién lo armó, Abrir y Mostrar en la carpeta. La hidrata app.js (tamaño, o "Ya no está en la carpeta"). */
export function fileCard(p) {
  const name = String(p).split(/[\\/]/).pop();
  const ext = (name.includes(".") ? name.split(".").pop() : "").slice(0, 4).toUpperCase();
  return `<div class="fcard" data-local-file="${esc(p)}"><span class="fico">${esc(ext || "FILE")}</span><div class="fmeta"><div class="fname" title="${esc(p)}">${esc(name)}</div><div class="fsub"><span data-file-size></span>Lo armó el asistente</div></div><div class="fact"><button type="button" class="btn sm" data-file-open>Abrir</button><button type="button" class="btn sm" data-file-reveal>Mostrar en la carpeta</button></div></div>`;
}

/** Tarjetas de archivos locales debajo del texto. Cadena vacía si no hay rutas. */
export function fileCards(paths) {
  if (!paths || !paths.length) return "";
  return `<div class="md-files">${paths.map(fileCard).join("")}</div>`;
}
