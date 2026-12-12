// Vista Feed: lo puro (calendario, textos, parser y HTML de Teams, estados del Logging off).
// El DOM lo arma mountFeed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  markLevel, monthCells, shiftMonth, calNav, recentItem, dayHeader, jumpList,
  parseLines, mdToHtml, inlineHtml, logoffView, staleText, dayBody, latestOnly, feedOffInfo,
} from "../public/feed.js";

// Un clon en Windows con autocrlf trae los fixtures en CRLF: se comparan siempre en LF.
const fixture = async (n) => (await readFile(new URL(`./fixtures/feed/${n}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const count = (s, re) => (s.match(re) || []).length;

test("markLevel: 0, 1 a 4, 5 a 9, 10 o mas", () => {
  assert.deepEqual([0, 1, 4, 5, 9, 10, 40].map(markLevel), [0, 1, 1, 2, 2, 3, 3]);
});

test("monthCells: lunes primero, huecos iniciales, fines de semana y futuros apagados", () => {
  // diciembre 2026 arranca un martes: 1 hueco. Hoy es viernes 11.
  const cells = monthCells("2026-12", "2026-12-11", { "2026-12-01": 6, "2026-12-11": 1, "2026-12-05": 3 }, "2026-12-11");
  assert.equal(cells.length, 1 + 31);
  assert.equal(cells[0].blank, true);
  assert.equal(cells[0].off, true);
  const d = (n) => cells[n]; // el dia n esta en el indice n (1 hueco)
  assert.equal(d(1).key, "2026-12-01");
  assert.equal(d(1).lvl, 2);
  assert.equal(d(5).weekend, true);
  assert.equal(d(5).off, true);
  assert.equal(d(5).lvl, 0, "un dia apagado no lleva marca aunque traiga datos");
  assert.equal(d(11).today, true);
  assert.equal(d(11).sel, true);
  assert.equal(d(11).off, false);
  assert.equal(d(14).future, true);
  assert.equal(d(14).off, true);
  assert.equal(d(10).sel, false);
});

test("monthCells: un mes que arranca en lunes no lleva huecos, uno en domingo lleva seis", () => {
  assert.equal(monthCells("2026-06", "2026-12-11", {}, null)[0].blank, false); // 1 de junio 2026 es lunes
  const nov = monthCells("2026-11", "2026-12-11", {}, null); // 1 de noviembre 2026 es domingo
  assert.equal(nov.filter((c) => c.blank).length, 6);
});

test("monthCells: aria en singular, plural, fin de semana, sin commits y futuro", () => {
  const c = monthCells("2026-12", "2026-12-11", { "2026-12-01": 1, "2026-12-02": 4 }, null);
  const by = (k) => c.find((x) => x.key === k).aria;
  assert.equal(by("2026-12-01"), "1 de Diciembre, 1 commit");
  assert.equal(by("2026-12-02"), "2 de Diciembre, 4 commits");
  assert.equal(by("2026-12-03"), "3 de Diciembre, sin commits");
  assert.equal(by("2026-12-05"), "5 de Diciembre, fin de semana");
  assert.equal(by("2026-12-14"), "14 de Diciembre, todavía no llegó");
});

test("shiftMonth: no pasa del mes de hoy y cruza de año hacia atrás", () => {
  assert.equal(shiftMonth("2026-12", 1, "2026-12-11"), "2026-12");
  assert.equal(shiftMonth("2026-11", 1, "2026-12-11"), "2026-12");
  assert.equal(shiftMonth("2026-12", -1, "2026-12-11"), "2026-11");
  assert.equal(shiftMonth("2026-01", -1, "2026-12-11"), "2025-12");
  assert.equal(shiftMonth("2025-12", 1, "2026-12-11"), "2026-01");
});

test("calNav: flechas, Re Pag, Av Pag y Inicio; nunca pasa de hoy", () => {
  const today = "2026-12-11";
  assert.equal(calNav("ArrowLeft", today, "2026-12-08"), "2026-12-07");
  assert.equal(calNav("ArrowRight", today, "2026-12-08"), "2026-12-09");
  assert.equal(calNav("ArrowLeft", today, "2026-12-01"), "2026-11-30", "cruza de mes");
  assert.equal(calNav("ArrowUp", today, "2026-12-09"), "2026-12-02");
  assert.equal(calNav("ArrowDown", today, "2026-12-02"), "2026-12-09");
  assert.equal(calNav("ArrowRight", today, today), today, "no pasa de hoy");
  assert.equal(calNav("ArrowDown", today, "2026-12-08"), today, "el destino futuro se acota a hoy");
  assert.equal(calNav("PageUp", today, "2026-12-11"), "2026-11-11");
  assert.equal(calNav("PageUp", today, "2026-03-31"), "2026-02-28", "acota al largo del mes");
  assert.equal(calNav("PageDown", today, "2026-11-30"), "2026-12-11", "mes siguiente futuro: se acota a hoy");
  assert.equal(calNav("PageDown", today, today), today);
  assert.equal(calNav("Home", today, "2026-10-02"), today);
  assert.equal(calNav("Enter", today, "2026-12-08"), null);
  assert.equal(calNav("a", today, "2026-12-08"), null);
});

test("recentItem: etiqueta con hoy y subtitulo con singulares", () => {
  assert.deepEqual(recentItem({ date: "2026-12-11", count: 4, projects: 4 }, "2026-12-11"), { label: "Viernes 11/12 · hoy", sub: "4 commits · 4 proyectos" });
  assert.deepEqual(recentItem({ date: "2026-12-10", count: 1, projects: ["A"] }, "2026-12-11"), { label: "Jueves 10/12", sub: "1 commit · 1 proyecto" });
  assert.equal(recentItem({ date: "2026-12-09", count: 0, projects: 0 }, "2026-12-11").sub, "Sin commits");
});

test("dayHeader: titulo largo, anio distinto, se suman solos o guardados", () => {
  assert.deepEqual(dayHeader("2026-12-11", "2026-12-11", 4, 4), { title: "Viernes 11 de diciembre", sub: "4 commits en 4 proyectos · se suman solos" });
  assert.deepEqual(dayHeader("2026-12-10", "2026-12-11", 1, 1), { title: "Jueves 10 de diciembre", sub: "1 commit en 1 proyecto · guardados" });
  assert.equal(dayHeader("2025-06-02", "2026-12-11", 2, ["a", "b"]).title, "Lunes 2 de junio de 2025");
  assert.equal(dayHeader("2026-12-09", "2026-12-11", 0, 0).sub, "Sin commits");
});

test("jumpList: id con prefijo p- y lo no alfanumerico a guion", () => {
  const groups = [{ project: "Kiosko POS", commits: [{}, {}] }, { project: "Salon App", commits: [{}] }];
  assert.deepEqual(jumpList(groups), [{ name: "Kiosko POS", n: 2, id: "p-kiosko-pos" }, { name: "Salon App", n: 1, id: "p-salon-app" }]);
});

test("parseLines: todos los tipos de linea, vacias ignoradas, ids solo si se piden", () => {
  const md = "# T\n\n## Kiosko POS\n\n### c\n\n#### h4\n\n- uno\n* dos\n  - sub\n    * sub2\n\ntexto suelto\n";
  assert.deepEqual(parseLines(md, true).map((l) => [l.k, l.t, l.id]), [
    ["h1", "T", ""], ["h2", "Kiosko POS", "p-kiosko-pos"], ["h3", "c", ""], ["h4", "h4", ""],
    ["li", "uno", ""], ["li", "dos", ""], ["li2", "sub", ""], ["li2", "sub2", ""], ["p", "texto suelto", ""],
  ]);
  assert.equal(parseLines("## X y", false)[0].id, "");
});

test("mdToHtml con el logging off de ejemplo: sub-vinetas dentro del li y listas cerradas", async () => {
  const html = mdToHtml(await fixture("logging-off-2026-12-11.md"));
  assert.equal(count(html, /<ul>/g), count(html, /<\/ul>/g));
  assert.equal(count(html, /<li>/g), count(html, /<\/li>/g));
  assert.match(html, /^<h2>Logging off<\/h2><h4>Kiosko POS<\/h4><ul><li>Kiosko 1\.45\.0 sent to QA[^<]*<ul><li>Built from/);
  assert.equal(count(html, /<h4>/g), 3);
  assert.equal(count(html, /<ul><li>[^<]*<ul>/g), 3, "cada punto lleva su sub-lista anidada en el li");
  assert.doesNotMatch(html, /<\/li><ul>/, "la sub-lista nunca queda fuera del li padre");
});

test("mdToHtml con el daily de ejemplo: h1, h2, h3 y listas", async () => {
  const html = mdToHtml(await fixture("daily-updates-2026-12-11.md"));
  assert.equal(count(html, /<h1>/g), 1);
  assert.equal(count(html, /<h2>/g), 4);
  assert.equal(count(html, /<h3>/g), 4);
  assert.equal(count(html, /<ul>/g), 4);
  assert.equal(count(html, /<ul>/g), count(html, /<\/ul>/g));
  assert.equal(count(html, /<li>/g), 3 + 4 + 4 + 3);
  assert.equal(count(html, /<li>/g), count(html, /<\/li>/g));
});

test("mdToHtml: escapa, convierte code y negrita, y cierra listas al final", () => {
  assert.equal(mdToHtml("- a <b> & `x` **y**"), "<ul><li>a &lt;b&gt; &amp; <code>x</code> <strong>y</strong></li></ul>");
  assert.equal(mdToHtml("- a\n  - b\n- c"), "<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>");
  assert.equal(mdToHtml("  - huerfana"), "<ul><li>huerfana</li></ul>");
  assert.equal(inlineHtml("<i> `c`"), "&lt;i&gt; <code>c</code>");
});

test("logoffView: los cuatro estados", () => {
  const at = new Date(2026, 11, 11, 18, 42).toISOString();
  assert.deepEqual(logoffView({ state: "vacio" }), { state: "vacio", chip: "Vacío", tone: "neutral", sub: "Se va armando solo con cada cambio terminado", canCopy: false });
  assert.deepEqual(logoffView({ state: "armando", points: 4 }), { state: "armando", chip: "En armado · 4 puntos", tone: "warning", sub: "Puntos sueltos de las sesiones. Al cierre, tu asistente arma el final.", canCopy: true });
  assert.equal(logoffView({ state: "armando", points: 1 }).chip, "En armado · 1 punto");
  assert.deepEqual(logoffView({ state: "final", finalAt: at }), { state: "final", chip: "Final · 18:42", tone: "success", sub: "Pulido por tu asistente al cierre", canCopy: true });
  assert.equal(logoffView({ state: "final" }).chip, "Final");
  assert.deepEqual(logoffView({ state: "viejo", finalAt: at }), { state: "viejo", chip: "Final viejo", tone: "warning", sub: "Pulido a las 18:42, con puntos nuevos después", canCopy: true });
});

test("staleText: con puntos sumados, en singular y sin lista", () => {
  const at = new Date(2026, 11, 11, 18, 42).toISOString();
  assert.equal(staleText({ finalAt: at, after: [{}, {}] }), "El final quedó viejo. Después de las 18:42 se sumaron 2 puntos que no están en el texto. Pedile a tu asistente que lo vuelva a pulir, o copialo así.");
  assert.equal(staleText({ finalAt: at, after: [{}] }), "El final quedó viejo. Después de las 18:42 se sumó 1 punto que no está en el texto. Pedile a tu asistente que lo vuelva a pulir, o copialo así.");
  assert.equal(staleText({ finalAt: at, after: [] }), "El final quedó viejo. Después de las 18:42 cambiaron puntos que no están en el texto. Pedile a tu asistente que lo vuelva a pulir, o copialo así.");
});

test("dayBody: un dia sin commits arma el estado vacio, sin botones ni chips", () => {
  assert.deepEqual(dayBody({ date: "2026-12-09", count: 0, groups: [], md: "" }), { empty: true, title: "Ese día no hubo commits", text: "No hay nada para copiar.", canCopy: false, jump: [] });
  assert.equal(dayBody(null).empty, true);
  const b = dayBody({ date: "2026-12-11", count: 2, groups: [{ project: "Kiosko POS", commits: [{}, {}] }], md: "# x" });
  assert.equal(b.empty, false);
  assert.equal(b.canCopy, true);
  assert.deepEqual(b.jump, [{ name: "Kiosko POS", n: 2, id: "p-kiosko-pos" }]);
});

test("app.js carga feed.js aparte: si falta (server viejo), el resto de la app sigue andando", async () => {
  const src = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /^import[^\n]*["']\/feed\.js["']/m);
  assert.match(src, /import\(["']\/feed\.js["']\)/);
});

test("latestOnly: una respuesta vieja que llega tarde no pisa a la última", async () => {
  const waits = {};
  const fetchDay = latestOnly((d) => new Promise((r) => { waits[d] = () => r(`datos ${d}`); }));
  const a = fetchDay("2026-12-11");
  const b = fetchDay("2026-12-10");
  waits["2026-12-10"]();
  waits["2026-12-11"]();
  assert.equal(await b, "datos 2026-12-10");
  assert.equal(await a, latestOnly.STALE);
});

test("feedOffInfo: sin carpeta pide configurarla; con el switch apagado manda a Ajustes", () => {
  assert.match(feedOffInfo({ configured: false, on: true, enabled: false }).text, /profile\.feed\.dir/);
  const off = feedOffInfo({ configured: true, on: false, enabled: false });
  assert.equal(off.title, "El feed de commits está apagado");
  assert.match(off.text, /Prendelo en Ajustes > Asistente\./);
  assert.equal(feedOffInfo({ on: false }).title, "El feed de commits está apagado", "el switch manda aunque falte la carpeta");
});

test("app.js: la pestaña Feed solo se pinta con el ajuste prendido, y Ajustes trae el switch", async () => {
  const src = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(src, /TABS\.filter\(\(t\) => t\.to !== "feed" \|\| feedOn\(\)\)\.map/);
  assert.match(src, /ajSwitch\("feed", s\.feed === true, "Feed de commits"/);
  assert.match(src, /El feed de commits está apagado/);
});
