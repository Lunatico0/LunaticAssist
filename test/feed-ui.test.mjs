// Vista Feed: lo puro (fechas, botones habilitados, textos). El DOM lo arma mountFeed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shiftDay, dayLabel, countLabel, commitButtons, logoffButtons, logoffNote } from "../public/feed.js";

test("shiftDay: suma y resta días, cruza mes y año", () => {
  assert.equal(shiftDay("2026-12-12", -1), "2026-12-11");
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2026-03-01", -1), "2026-02-28");
  assert.equal(shiftDay("2028-03-01", -1), "2028-02-29");
  assert.equal(shiftDay("2026-12-12", 0), "2026-12-12");
});

test("dayLabel: Hoy, Ayer o el día en español", () => {
  assert.equal(dayLabel("2026-12-12", "2026-12-12"), "Hoy, sábado 12 de diciembre");
  assert.equal(dayLabel("2026-12-11", "2026-12-12"), "Ayer, viernes 11 de diciembre");
  assert.equal(dayLabel("2026-12-01", "2026-12-12"), "martes 1 de diciembre");
  assert.equal(dayLabel("", "2026-12-12"), "");
});

test("countLabel: singular y plural", () => {
  assert.equal(countLabel(0), "Sin commits");
  assert.equal(countLabel(1), "1 commit");
  assert.equal(countLabel(5), "5 commits");
});

test("commitButtons: copiar con commits, volcar solo del buffer, siguiente nunca pasa de hoy", () => {
  const b = commitButtons({ date: "2026-12-12", count: 3, source: "buffer" }, "2026-12-12");
  assert.deepEqual(b, { copy: true, archive: true, next: false });
  assert.deepEqual(commitButtons({ date: "2026-12-10", count: 2, source: "archive" }, "2026-12-12"), { copy: true, archive: false, next: true });
  assert.deepEqual(commitButtons({ date: "2026-12-10", count: 0, source: "buffer" }, "2026-12-12"), { copy: false, archive: false, next: true });
  assert.deepEqual(commitButtons(null, "2026-12-12"), { copy: false, archive: false, next: false });
});

test("logoffButtons y logoffNote", () => {
  assert.deepEqual(logoffButtons({ exists: true }), { copy: true, copyMd: true });
  assert.deepEqual(logoffButtons({ exists: false }), { copy: false, copyMd: false });
  assert.deepEqual(logoffButtons(null), { copy: false, copyMd: false });
  assert.equal(logoffNote({ exists: true, finalStale: true }), "El final quedó viejo");
  assert.equal(logoffNote({ exists: true, finalStale: false }), "");
  assert.equal(logoffNote({ exists: false, finalStale: true }), "");
});

test("app.js carga feed.js aparte: si falta (server viejo), el resto de la app sigue andando", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /^import[^\n]*["']\/feed\.js["']/m);
  assert.match(src, /import\(["']\/feed\.js["']\)/);
});

test("latestOnly: una respuesta vieja que llega tarde no pisa a la última (flechas rápidas)", async () => {
  const { latestOnly } = await import("../public/feed.js");
  const waits = {};
  const fetchDay = latestOnly((d) => new Promise((r) => { waits[d] = () => r(`datos ${d}`); }));
  const a = fetchDay("2026-12-11");
  const b = fetchDay("2026-12-10");
  waits["2026-12-10"]();
  waits["2026-12-11"]();
  assert.equal(await b, "datos 2026-12-10");
  assert.equal(await a, latestOnly.STALE);
});

test("feedOffInfo: sin carpeta pide configurarla; con el switch apagado manda a Ajustes", async () => {
  const { feedOffInfo } = await import("../public/feed.js");
  assert.match(feedOffInfo({ configured: false, on: true, enabled: false }).text, /profile\.feed\.dir/);
  const off = feedOffInfo({ configured: true, on: false, enabled: false });
  assert.equal(off.title, "El feed de commits está apagado");
  assert.match(off.text, /Prendelo en Ajustes > Asistente\./);
  assert.equal(feedOffInfo({ on: false }).title, "El feed de commits está apagado", "el switch manda aunque falte la carpeta");
});

test("app.js: la pestaña Feed solo se pinta con el ajuste prendido, y Ajustes trae el switch", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(src, /TABS\.filter\(\(t\) => t\.to !== "feed" \|\| feedOn\(\)\)\.map/);
  assert.match(src, /ajSwitch\("feed", s\.feed === true, "Feed de commits"/);
  assert.match(src, /El feed de commits está apagado/);
});
