// Renderer de markdown del chat: tablas, encabezados, reglas, listas, énfasis y cercas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown, codeBlocks, quoteBlocks } from "../public/md.js";

// a. tablas
test("tabla sin pipe inicial ni final, con alineación, \\| literal y filas cortas", () => {
  const h = renderMarkdown("a | b\n:--|--:\nx \\| y | 2\nz |");
  assert.match(h, /<table><thead><tr><th align="left">a<\/th><th align="right">b<\/th><\/tr><\/thead>/);
  assert.match(h, /<td align="left">x \| y<\/td><td align="right">2<\/td>/);
  assert.match(h, /<td align="left">z<\/td><td align="right"><\/td>/, "la fila corta se completa con celdas vacías");
});

test("tabla: alineación centro y el párrafo corta antes de la tabla", () => {
  const h = renderMarkdown("texto antes\n| a | b | c |\n|:---|:-:|---:|\n| 1 | 2 | 3 |");
  assert.match(h, /^<p>texto antes<\/p><table>/);
  assert.match(h, /<th align="left">a<\/th><th align="center">b<\/th><th align="right">c<\/th>/);
  assert.match(h, /<td align="center">2<\/td>/);
  assert.doesNotMatch(h, /style=/);
  assert.match(renderMarkdown("| a | b |\n|---|---|\n| 1 | 2 |"), /<th>a<\/th><th>b<\/th>/, "sin alineación no lleva atributo");
});

// b. encabezados
test("encabezados h5 y h6 y # de cierre opcional", () => {
  assert.equal(renderMarkdown("##### Cinco\n\n###### Seis ######\n\n# Uno #"), "<h4>Cinco</h4><h4>Seis</h4><h2>Uno</h2>");
});

// c. regla horizontal
test("hr con ---, * * *, ___ y corta un párrafo", () => {
  assert.equal(renderMarkdown("a\n---\nb"), "<p>a</p><hr><p>b</p>");
  assert.equal(renderMarkdown("* * *"), "<hr>");
  assert.equal(renderMarkdown("___"), "<hr>");
  assert.equal(renderMarkdown("- - -"), "<hr>");
  assert.equal(renderMarkdown("- a\n- b"), "<ul><li>a</li><li>b</li></ul>", "una lista normal no es hr");
});

// d. listas
test("ol con start cuando el primer número no es 1, y también con 1)", () => {
  assert.equal(renderMarkdown("3. a\n4. b"), '<ol start="3"><li>a</li><li>b</li></ol>');
  assert.equal(renderMarkdown("1) a\n2) b"), "<ol><li>a</li><li>b</li></ol>");
  assert.equal(renderMarkdown("+ a\n+ b"), "<ul><li>a</li><li>b</li></ul>");
});

test("líneas en blanco entre ítems del mismo tipo no parten la lista", () => {
  const h = renderMarkdown("1. a\n\n2. b\n\n3. c");
  assert.equal(h, "<ol><li>a</li><li>b</li><li>c</li></ol>");
  assert.equal(renderMarkdown("- a\n\n- b"), "<ul><li>a</li><li>b</li></ul>");
  assert.equal(renderMarkdown("- a\n\n1. b"), "<ul><li>a</li></ul><ol><li>b</li></ol>", "otro tipo de lista sí la parte");
});

test("anidado mixto: numerada con viñetas adentro y al revés", () => {
  assert.equal(renderMarkdown("1. uno\n   - sub a\n   - sub b\n2. dos"), "<ol><li>uno<ul><li>sub a</li><li>sub b</li></ul></li><li>dos</li></ol>");
  assert.equal(renderMarkdown("- a\n  1. x\n  2. y"), "<ul><li>a<ol><li>x</li><li>y</li></ol></li></ul>");
});

test("task list y líneas de continuación sangradas", () => {
  assert.equal(renderMarkdown("- [ ] x\n- [x] y"), "<ul><li>☐ x</li><li>☑ y</li></ul>");
  assert.equal(renderMarkdown("- uno\n  sigue\n- dos"), "<ul><li>uno<br>sigue</li><li>dos</li></ul>");
});

// e. inline
test("énfasis: ***x***, ** con * adentro, __x__ y ~~x~~", () => {
  assert.equal(renderMarkdown("***x***"), "<p><strong><em>x</em></strong></p>");
  assert.equal(renderMarkdown("**a *b* c**"), "<p><strong>a <em>b</em> c</strong></p>");
  assert.equal(renderMarkdown("__x__"), "<p><strong>x</strong></p>");
  assert.equal(renderMarkdown("~~x~~"), "<p><del>x</del></p>");
});

test("_x_ es cursiva solo si no está pegado a letras o números; snake_case no se toca", () => {
  assert.equal(renderMarkdown("_x_ y"), "<p><em>x</em> y</p>");
  assert.equal(renderMarkdown("mi_variable_larga y snake_case_name"), "<p>mi_variable_larga y snake_case_name</p>");
  assert.equal(renderMarkdown("a_b_c"), "<p>a_b_c</p>");
});

test("las URLs y los links no se rompen con _ ni * adentro", () => {
  const bare = renderMarkdown("mirá https://ex.com/a_b_/c_d y https://ex.com/a*b*c fin");
  assert.match(bare, /<a href="https:\/\/ex\.com\/a_b_\/c_d" target="_blank" rel="noopener noreferrer">https:\/\/ex\.com\/a_b_\/c_d<\/a>/);
  assert.match(bare, /<a href="https:\/\/ex\.com\/a\*b\*c"/);
  assert.doesNotMatch(bare, /<em>/);
  const link = renderMarkdown("[x](https://ex.com/_a_/_b_)");
  assert.match(link, /<a href="https:\/\/ex\.com\/_a_\/_b_" target="_blank" rel="noopener noreferrer">x<\/a>/);
  const link2 = renderMarkdown("[doc](https://ex.com/a*b*c) y **negrita**");
  assert.match(link2, /<a href="https:\/\/ex\.com\/a\*b\*c" target="_blank" rel="noopener noreferrer">doc<\/a>/);
  assert.match(link2, /<strong>negrita<\/strong>/);
});

// f. cercas
test("cerca ~~~ con hasta 3 espacios de sangría; solo la cierra el mismo carácter", () => {
  const h = renderMarkdown("~~~\ncódigo ``` adentro\n~~~");
  assert.match(h, /<pre><code>código ``` adentro<\/code><\/pre>/);
  assert.deepEqual(codeBlocks("~~~\na\n```\nb\n~~~"), ["a\n```\nb"]);
  assert.deepEqual(codeBlocks("   ```\nx\n   ```"), ["x"]);
  assert.match(renderMarkdown("   ~~~\nx\n~~~"), /<pre><code>x<\/code><\/pre>/);
});

test("codeBlocks y quoteBlocks usan la misma detección de cerca que render", () => {
  const src = "~~~\nuno\n~~~\n\n```js\ndos\n```\n\n~~~\n> no es cita\n~~~\n\n> sí es cita";
  const h = renderMarkdown(src);
  assert.deepEqual(codeBlocks(src), ["uno", "dos", "> no es cita"]);
  assert.equal((h.match(/data-copy-code=/g) || []).length, 3);
  assert.match(h, /data-copy-code="2"/);
  assert.deepEqual(quoteBlocks(src), ["sí es cita"]);
  assert.equal((h.match(/data-copy-quote=/g) || []).length, 1);
});

// imágenes locales
import { localImagePaths, imageFigures } from "../public/md.js";
test("localImagePaths: línea [Imagen adjunta: ...] (con espacios) y rutas sueltas de Windows, sin repetir", () => {
  const t = String.raw`[Imagen adjunta: E:\Workspace\Mi Carpeta\qr hair.png]` + "\nTambién `E:/Workspace/x/a.JPG` y " + String.raw`E:\tmp\b.webp` + ", de nuevo E:/Workspace/x/a.JPG.";
  assert.deepEqual(localImagePaths(t), [String.raw`E:\Workspace\Mi Carpeta\qr hair.png`, "E:/Workspace/x/a.JPG", String.raw`E:\tmp\b.webp`]);
  assert.deepEqual(localImagePaths("sin imágenes, ni " + String.raw`E:\a\notas.txt` + " ni https://x.com/a.png"), []);
});
test("renderMarkdown: una ruta de imagen muestra la miniatura con la ruta chica; en citas y código no", () => {
  const h = renderMarkdown("Probá este QR:\n" + String.raw`[Imagen adjunta: E:\Workspace\qr.png]`);
  assert.match(h, /<img src="\/api\/local-image\?path=E%3A%5CWorkspace%5Cqr\.png"/);
  assert.match(h, /data-img-zoom/);
  assert.match(h, /<figcaption class="mono" title="E:\\Workspace\\qr\.png">E:\\Workspace\\qr\.png<\/figcaption>/);
  assert.match(renderMarkdown("- QR: E:/Workspace/a.gif"), /<ul>.*<\/ul><div class="md-imgs">/);
  assert.doesNotMatch(renderMarkdown("```\nE:/Workspace/a.png\n```"), /md-img/);
  assert.doesNotMatch(renderMarkdown("> E:/Workspace/a.png"), /<img/);
  assert.equal(imageFigures([]), "");
});

import { stripImageTags, installImageZoom } from "../public/md.js";
test("la línea [Imagen adjunta: ...] no queda como texto: solo la miniatura y la ruta chica", () => {
  const solo = renderMarkdown(String.raw`[Imagen adjunta: E:\Workspace\qr.png]`);
  assert.doesNotMatch(solo, /Imagen adjunta/);
  assert.doesNotMatch(solo, /<p>/, "sin texto restante no queda un párrafo vacío");
  const con = renderMarkdown("Probá este QR:\n" + String.raw`[Imagen adjunta: E:\Workspace\qr.png]` + "\nfin");
  assert.match(con, /<p>Probá este QR:<br>fin<\/p>/);
  assert.doesNotMatch(con, /Imagen adjunta/);
  assert.match(con, /<figcaption class="mono" title="E:\\Workspace\\qr\.png">E:\\Workspace\\qr\.png<\/figcaption>/);
  assert.equal(stripImageTags(String.raw`a [Imagen adjunta: E:\x\y.png]  `), "a");
  assert.match(renderMarkdown("```\n[Imagen adjunta: E:/a.png]\n```"), /Imagen adjunta/, "en código se deja tal cual");
});

test("el enlace de la miniatura no abre pestaña ni ventana: lo toma el visor", () => {
  assert.doesNotMatch(renderMarkdown("E:/Workspace/a.png"), /target=/);
});

test("installImageZoom: un clic en la miniatura, aunque nazca después, abre el visor; clic o Esc lo cierran", () => {
  const listeners = {};
  const body = { kids: [], appendChild(n) { this.kids.push(n); n.remove = () => { this.kids = this.kids.filter((k) => k !== n); }; } };
  const mk = (tag) => ({ tag, attrs: {}, kids: [], className: "", setAttribute(k, v) { this.attrs[k] = v; }, appendChild(n) { this.kids.push(n); }, addEventListener(t, f) { (this.l ||= {})[t] = f; } });
  const doc = { body, createElement: mk, addEventListener(t, f, cap) { (listeners[t] ||= []).push({ f, cap }); }, removeEventListener(t, f) { listeners[t] = (listeners[t] || []).filter((x) => x.f !== f); } };
  installImageZoom(doc);
  const click = listeners.click.find((x) => x.cap);
  assert.ok(click, "el oyente de clic va en captura sobre el documento");
  let prevented = false;
  const link = { getAttribute: () => "/api/local-image?path=E%3A%2Fa.png" };
  const target = { closest: (sel) => (sel === "[data-img-zoom]" ? link : null) };
  click.f({ target, preventDefault() { prevented = true; }, stopPropagation() {} });
  assert.ok(prevented);
  assert.equal(body.kids.length, 1);
  assert.equal(body.kids[0].className, "img-lightbox");
  assert.equal(body.kids[0].kids[0].src, "/api/local-image?path=E%3A%2Fa.png");
  const esc = listeners.keydown[0].f;
  esc({ key: "Escape", stopPropagation() {} });
  assert.equal(body.kids.length, 0, "Esc cierra");
  click.f({ target, preventDefault() {}, stopPropagation() {} });
  body.kids[0].l.click();
  assert.equal(body.kids.length, 0, "el clic en el visor cierra");
  const other = { closest: () => null };
  click.f({ target: other, preventDefault() { throw new Error("no debía"); }, stopPropagation() {} });
  assert.equal(body.kids.length, 0, "un clic en otra cosa no hace nada");
});

import { imageFigure } from "../public/md.js";
import { readFileSync } from "node:fs";
test("imageFigure: un solo componente para adjuntos, vista previa, generadas y rutas locales; el botón de quitar queda fuera del enlace", () => {
  const h = imageFigure("blob:http://x/1", "foto.png", { alt: "foto", extra: '<button data-att-remove="0">x</button>' });
  assert.match(h, /^<figure class="md-img"><a href="blob:http:\/\/x\/1" data-img-zoom title="Agrandar la imagen"><img src="blob:http:\/\/x\/1" alt="foto" loading="lazy"><\/a><button data-att-remove="0">x<\/button><figcaption class="mono" title="foto\.png">foto\.png<\/figcaption><\/figure>$/);
  assert.doesNotMatch(h, /<a[^>]*>(?:(?!<\/a>)[^])*<button/, "el botón no está dentro del enlace: quitar no abre el visor");
  assert.match(imageFigure("/u", "a<b>.png"), /title="a&lt;b&gt;\.png"/, "escapa el nombre");
  assert.match(imageFigures(["E:/a.png"]), /^<div class="md-imgs"><figure class="md-img">/);
});
test("app.js no conserva miniaturas ni visores sueltos: todo pasa por imageFigure", () => {
  const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
  for (const old of ["msg-gen", "att-thumb", 'class="msg-att"']) { assert.ok(!src.includes(old), "quedó " + old + " en app.js"); assert.ok(!new RegExp("\\." + old.replace(/class="|"/g, "") + "[ {:]").test(css), "quedó " + old + " en el css"); }
  assert.equal((src.match(/imageFigure\(/g) || []).length >= 3, true, "vista previa, adjuntos y generadas usan el componente");
  assert.ok(!/<a [^`]*target="_blank"[^`]*><img/.test(src), "ninguna miniatura abre otra pestaña");
});
