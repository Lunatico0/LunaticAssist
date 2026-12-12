import "./helpers/profile.mjs";
// Núcleo del Teams feed (lib/feed.mjs): todo en carpetas temporales, nunca la carpeta real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createFeed, resolveFeedDir, groupEntries, toMarkdown, toHtml, logoffToHtml, parseArchive,
  formatHeaderDate, parseHeaderDate, normalizeItem, normalizeNext, todayLocal,
  backupAllowed,
} from "../lib/feed.mjs";

const TODAY = "2026-12-12";

function setup(opts = {}) {
  const base = mkdtempSync(path.join(tmpdir(), "asis-feed-"));
  const dir = path.join(base, "teams-commits");
  mkdirSync(dir);
  const archivePath = path.join(base, "work-commits.txt");
  const backupRoot = path.join(base, "backup");
  const feed = createFeed({ dir, archivePath, backupRoot, today: () => TODAY, ...opts });
  return { base, dir, archivePath, backupRoot, feed };
}
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

test("addEntry guarda el formato de commits.json y devuelve el store", async () => {
  const { feed, dir } = setup();
  const store = await feed.addEntry({ project: " Kiosko POS ", title: " fix: algo ", bullets: ["uno ", "", " dos"], ts: "2026-12-12T10:00:00.000Z" });
  assert.equal(store.entries.length, 1);
  assert.deepEqual(readJson(path.join(dir, "commits.json")), {
    entries: [{ date: TODAY, project: "Kiosko POS", title: "fix: algo", bullets: ["uno", "dos"], ts: "2026-12-12T10:00:00.000Z" }],
  });
  assert.ok(readFileSync(path.join(dir, "commits.json"), "utf8").endsWith("}\n"));
  assert.equal(existsSync(path.join(dir, "commits.lock")), false);
  assert.equal(existsSync(path.join(dir, "commits.json.tmp")), false);
  await feed.addEntry({ project: "X", title: "t", bullets: ["b"], date: "2026-12-01" });
  assert.equal((await feed.readStore()).entries.at(-1).date, "2026-12-01");
});

test("readStore tolera archivo faltante o roto", async () => {
  const { feed, dir } = setup();
  assert.deepEqual(await feed.readStore(), { entries: [] });
  writeFileSync(path.join(dir, "commits.json"), "{roto");
  assert.deepEqual(await feed.readStore(), { entries: [] });
  writeFileSync(path.join(dir, "commits.json"), JSON.stringify({ entries: "no" }));
  assert.deepEqual(await feed.readStore(), { entries: [] });
});

test("groupEntries junta variantes del proyecto; toMarkdown y toHtml tienen el formato de siempre", () => {
  const entries = [
    { date: "2026-07-08", project: "Kiosko POS", title: "feat: **a** `b`", bullets: ["uno <x>", "dos"] },
    { date: "2026-07-08", project: "Kio-sko  pos", title: "fix: c", bullets: [] },
    { date: "2026-07-09", project: "Otro", title: "z", bullets: ["q"] },
  ];
  const groups = groupEntries(entries, "2026-07-08");
  assert.equal(groups.length, 1);
  assert.equal(groups[0].project, "Kiosko POS");
  assert.equal(groups[0].commits.length, 2);
  assert.equal(
    toMarkdown("2026-07-08", groups),
    "# July 8, 2026\n\n## Kiosko POS\n\n### feat: **a** `b`\n\n- uno <x>\n- dos\n\n### fix: c\n\n".trimEnd() + "\n",
  );
  assert.equal(
    toHtml("2026-07-08", groups),
    "<h1>July 8, 2026</h1>\n<h2>Kiosko POS</h2>\n<h3>feat: <strong>a</strong> <code>b</code></h3>\n<ul>\n<li>uno &lt;x&gt;</li>\n<li>dos</li>\n</ul>\n<h3>fix: c</h3>",
  );
});

test("fechas: formatHeaderDate y parseHeaderDate", () => {
  assert.equal(formatHeaderDate("2026-07-08"), "July 8, 2026");
  assert.equal(parseHeaderDate("# July 8, 2026"), "2026-07-08");
  assert.equal(parseHeaderDate("# Jun. 3 2026"), "2026-06-03");
  assert.equal(parseHeaderDate("**04/03**"), "2026-04-03");
  assert.equal(parseHeaderDate("25/2"), "2026-02-25");
  assert.equal(parseHeaderDate("hola"), null);
  assert.match(todayLocal(), /^\d{4}-\d{2}-\d{2}$/);
});

test("parseArchive lee el formato canónico del txt", () => {
  const txt = "# December 10, 2026\n\n## Kiosko POS\n\n### feat: a\n\n- uno\n- dos\n\n### fix: b\n\n\n# December 11, 2026\n\n## Otro\n\n### z\n\n- q\n";
  const e = parseArchive(txt);
  assert.equal(e.length, 3);
  assert.deepEqual(e[0], { date: "2026-12-10", project: "Kiosko POS", title: "feat: a", bullets: ["uno", "dos"] });
  assert.equal(e[2].date, "2026-12-11");
});

test("allDays y entriesForDate mezclan buffer y archivo (gana el buffer)", async () => {
  const { feed, archivePath } = setup();
  writeFileSync(archivePath, "# December 10, 2026\n\n## P\n\n### viejo\n\n- b\n");
  await feed.addEntry({ project: "P", title: "nuevo", bullets: ["x"], date: "2026-12-12" });
  await feed.addEntry({ project: "P", title: "buf10", bullets: ["x"], date: "2026-12-10" });
  assert.deepEqual(await feed.allDays(), ["2026-12-12", "2026-12-10"]);
  assert.equal((await feed.entriesForDate("2026-12-10")).entries[0].title, "buf10");
  assert.equal((await feed.entriesForDate("2026-12-09")).entries.length, 0);
});

test("varios addEntry concurrentes no pierden entradas", async () => {
  const { feed } = setup();
  await Promise.all(Array.from({ length: 12 }, (_, i) => feed.addEntry({ project: "P", title: `t${i}`, bullets: ["b"] })));
  const titles = (await feed.readStore()).entries.map((e) => e.title).sort();
  assert.equal(titles.length, 12);
  assert.equal(new Set(titles).size, 12);
});

test("logoff: add, replace, next, remove, show", async () => {
  const { feed, dir } = setup();
  let r = await feed.addLogoffItem({ project: "Kiosko Web", id: "a", md: "- Uno\n  - sub" });
  assert.equal(r.replaced, false);
  assert.equal(r.state.date, TODAY);
  r = await feed.addLogoffItem({ project: "kiosko web", id: "a", md: "- Uno v2" });
  assert.equal(r.replaced, true);
  assert.equal(r.project, "Kiosko Web");
  await feed.addLogoffItem({ project: "Kiosko Web", id: "b", md: "- Dos" });
  await feed.setLogoffNext({ project: "Kiosko Web", md: "Deploy" });
  const shown = feed.showLogoff();
  assert.equal(shown.markdown, "## Logging off\n\n#### Kiosko Web\n\n- Uno v2\n- Dos\n- Next:\n  - Deploy\n");
  assert.equal(shown.hasFinal, false);
  const rm = await feed.removeLogoffItem({ project: "Kiosko Web", id: "zzz" });
  assert.equal(rm.removed, false);
  assert.equal((await feed.removeLogoffItem({ project: "Kiosko Web", id: "a" })).removed, true);
  assert.equal(readJson(path.join(dir, "logoff.json")).projects[0].items.length, 1);
  assert.equal(existsSync(path.join(dir, "logoff.lock")), false);
  await assert.rejects(() => feed.addLogoffItem({ project: "P", id: "x", md: "sin bullet" }), /must start with "- "/);
});

test("logoff: final, finalStale y flushLogoff", async () => {
  const { feed, dir } = setup();
  await feed.addLogoffItem({ project: "P", id: "a", md: "- Uno" });
  const saved = await feed.writeLogoff("﻿## Logging off\r\n\r\n- pulido".replace(/^﻿/, ""));
  assert.equal(saved.markdown, "## Logging off\n\n- pulido\n");
  let st = feed.getLogoffState();
  assert.equal(st.hasFinal, true);
  assert.equal(st.finalStale, false);
  assert.equal(st.markdown, "## Logging off\n\n- pulido\n");
  await feed.addLogoffItem({ project: "P", id: "b", md: "- Dos" });
  st = feed.getLogoffState();
  assert.equal(st.finalStale, true);
  assert.match(st.markdown, /- Dos/);
  assert.equal(await feed.flushLogoff(), true);
  assert.equal(existsSync(path.join(dir, "logoff.json")), false);
  assert.equal(await feed.flushLogoff(), false);
});

test("logoff legacy (solo markdown) cuenta como final cargado", async () => {
  const { feed, dir } = setup();
  writeFileSync(path.join(dir, "logoff.json"), JSON.stringify({ date: TODAY, markdown: "## Logging off\n\n- viejo\n", updatedAt: "x" }));
  const st = feed.getLogoffState();
  assert.equal(st.exists, true);
  assert.equal(st.hasFinal, true);
  assert.equal(st.finalStale, false);
  assert.equal(st.markdown, "## Logging off\n\n- viejo\n");
  const r = await feed.addLogoffItem({ project: "P", id: "a", md: "- nuevo" });
  assert.equal(r.state.finalStale, true);
});

test("logoff de otro día: getLogoffState dice que no existe y un add arranca de cero", async () => {
  const { feed, dir } = setup();
  writeFileSync(path.join(dir, "logoff.json"), JSON.stringify({ date: "2026-12-11", markdown: "x", projects: [{ name: "P", items: [{ id: "a", md: "- a" }], next: null }], final: null, finalStale: false }));
  assert.equal(feed.getLogoffState().exists, false);
  assert.equal(feed.showLogoff(), null);
  const r = await feed.addLogoffItem({ project: "Q", id: "z", md: "- z" });
  assert.equal(r.state.projects.length, 1);
  assert.equal(r.state.date, TODAY);
});

test("normalizeItem, normalizeNext y logoffToHtml", () => {
  assert.equal(normalizeItem("- a\n\n  - b  \n"), "- a\n  - b");
  assert.throws(() => normalizeItem("- a\nb"), /ONE top-level bullet/);
  assert.equal(normalizeNext(""), null);
  assert.equal(normalizeNext("- Next:\n  - x"), "- Next:\n  - x");
  assert.equal(normalizeNext("a\nb"), "- Next:\n  - a\n  - b");
  assert.equal(
    logoffToHtml("## Logging off\n\n#### P\n\n- uno **b**\n  - sub `c`\n- dos"),
    "<h2>Logging off</h2><h4>P</h4><ul><li>uno <strong>b</strong><ul><li>sub <code>c</code></li></ul></li><li>dos</li></ul>",
  );
});

test("archiveDay vuelca el día, lo saca del buffer y no repite un bloque ya al final", async () => {
  const { feed, archivePath, dir } = setup();
  await feed.addEntry({ project: "P", title: "t1", bullets: ["b1"], date: "2026-12-10" });
  await feed.addEntry({ project: "P", title: "t2", bullets: ["b2"], date: "2026-12-11" });
  writeFileSync(archivePath, "# December 1, 2026\n\n## P\n\n### previo\n\n- x\n");
  const r = await feed.archiveDay("2026-12-10");
  assert.deepEqual(r, { ok: true, archived: 1 });
  const txt = readFileSync(archivePath, "utf8");
  assert.ok(txt.endsWith("\n\n# December 10, 2026\n\n## P\n\n### t1\n\n- b1\n"));
  assert.deepEqual((await feed.readStore()).entries.map((e) => e.title), ["t2"]);
  assert.deepEqual(await feed.archiveDay("2026-12-10"), { ok: false, reason: "no-entries" });
  // El mismo bloque ya está al final (flush viejo corrió a la vez): se limpia el buffer sin duplicar.
  await feed.addEntry({ project: "P", title: "t1", bullets: ["b1"], date: "2026-12-10" });
  const r2 = await feed.archiveDay("2026-12-10");
  assert.equal(r2.ok, true);
  assert.equal(readFileSync(archivePath, "utf8"), txt);
  assert.deepEqual((await feed.readStore()).entries.map((e) => e.title), ["t2"]);
  assert.equal(existsSync(path.join(dir, "commits.lock")), false);
});

test("archiveDay crea el archivo si no existe", async () => {
  const { feed, archivePath } = setup();
  await feed.addEntry({ project: "P", title: "t", bullets: ["b"], date: "2026-12-10" });
  await feed.archiveDay("2026-12-10");
  assert.equal(readFileSync(archivePath, "utf8"), "\n\n# December 10, 2026\n\n## P\n\n### t\n\n- b\n");
});

test("flushFeed vuelca solo días anteriores a hoy, borra el logoff de ayer, nunca el de hoy, y escribe flush.log", async () => {
  const { feed, dir, archivePath } = setup();
  await feed.addEntry({ project: "P", title: "ayer", bullets: ["b"], date: "2026-12-11" });
  await feed.addEntry({ project: "P", title: "hoy", bullets: ["b"], date: TODAY });
  writeFileSync(path.join(dir, "logoff.json"), JSON.stringify({ date: "2026-12-11", markdown: "x" }));
  const r = await feed.flushFeed(TODAY);
  assert.deepEqual(r.archived, [{ date: "2026-12-11", archived: 1 }]);
  assert.equal(r.logoffCleared, "2026-12-11");
  assert.deepEqual((await feed.readStore()).entries.map((e) => e.title), ["hoy"]);
  assert.match(readFileSync(archivePath, "utf8"), /### ayer/);
  assert.equal(existsSync(path.join(dir, "logoff.json")), false);
  assert.equal(
    readFileSync(path.join(dir, "flush.log"), "utf8"),
    `[flush ${TODAY}] 2026-12-11 → 1 commits volcados\n[flush ${TODAY}] Logging off del 2026-12-11 borrado.\n`,
  );
  // Segunda vez: nada que hacer; el logoff de hoy no se toca.
  await feed.addLogoffItem({ project: "P", id: "a", md: "- hoy" });
  const r2 = await feed.flushFeed(TODAY);
  assert.deepEqual(r2.archived, []);
  assert.equal(r2.logoffCleared, null);
  assert.equal(existsSync(path.join(dir, "logoff.json")), true);
  const log = readFileSync(path.join(dir, "flush.log"), "utf8");
  assert.ok(log.endsWith(`[flush ${TODAY}] nada que volcar (buffer sin días anteriores a hoy).\n[flush ${TODAY}] Logging off: nada viejo que borrar.\n`));
});

test("flushFeed: writeLog false no toca flush.log; quiet no escribe si no hubo nada", async () => {
  const { feed, dir } = setup();
  await feed.flushFeed(TODAY, { writeLog: false });
  assert.equal(existsSync(path.join(dir, "flush.log")), false);
  await feed.flushFeed(TODAY, { quiet: true });
  assert.equal(existsSync(path.join(dir, "flush.log")), false);
  await feed.addEntry({ project: "P", title: "a", bullets: ["b"], date: "2026-12-01" });
  await feed.flushFeed(TODAY, { quiet: true });
  assert.match(readFileSync(path.join(dir, "flush.log"), "utf8"), /2026-12-01 → 1 commits volcados/);
});

test("ensureDailyBackup rehace la copia del día si la que hay vino de otra carpeta o no tiene marca (datos de prueba)", () => {
  const { feed, dir, backupRoot } = setup();
  writeFileSync(path.join(dir, "commits.json"), '{"entries":["real"]}\n');
  const day = path.join(backupRoot, TODAY);
  mkdirSync(day, { recursive: true });
  writeFileSync(path.join(day, "commits.json"), '{"entries":["prueba"]}\n');
  assert.equal(feed.ensureDailyBackup(TODAY).created, true);
  assert.equal(readFileSync(path.join(day, "commits.json"), "utf8"), '{"entries":["real"]}\n');
  writeFileSync(path.join(day, "source.json"), JSON.stringify({ dir: path.join(dir, "..", "otra") }));
  writeFileSync(path.join(day, "commits.json"), '{"entries":["otra"]}\n');
  assert.equal(feed.ensureDailyBackup(TODAY).created, true);
  assert.equal(readFileSync(path.join(day, "commits.json"), "utf8"), '{"entries":["real"]}\n');
  assert.equal(feed.ensureDailyBackup(TODAY).created, false);
});

test("backupAllowed: solo la carpeta configurada en el perfil (o cualquiera si el perfil no fija una)", () => {
  const conf = path.join(tmpdir(), "feed-real");
  assert.equal(backupAllowed(conf, { feed: { dir: conf } }), true);
  assert.equal(backupAllowed(conf + path.sep + ".", { feed: { dir: conf } }), true);
  assert.equal(backupAllowed(path.join(tmpdir(), "otra"), { feed: { dir: conf } }), false);
  assert.equal(backupAllowed(path.join(tmpdir(), "otra"), { feed: { dir: "" } }), true);
  assert.equal(backupAllowed(path.join(tmpdir(), "otra"), {}), true);
});

test("ensureDailyBackup copia lo que existe una vez por día y deja los 14 más nuevos", () => {
  const { feed, dir, archivePath, backupRoot } = setup();
  writeFileSync(path.join(dir, "commits.json"), '{"entries":[]}\n');
  writeFileSync(archivePath, "# December 1, 2026\n");
  const r = feed.ensureDailyBackup(TODAY);
  assert.equal(r.created, true);
  assert.deepEqual(readdirSync(path.join(backupRoot, TODAY)).sort(), ["commits.json", "source.json", "work-commits.txt"]);
  writeFileSync(path.join(dir, "commits.json"), '{"entries":[1]}\n');
  assert.equal(feed.ensureDailyBackup(TODAY).created, false);
  assert.equal(readFileSync(path.join(backupRoot, TODAY, "commits.json"), "utf8"), '{"entries":[]}\n');
  for (let d = 1; d <= 20; d++) mkdirSync(path.join(backupRoot, `2026-11-${String(d).padStart(2, "0")}`));
  feed.ensureDailyBackup("2026-12-13");
  const left = readdirSync(backupRoot).sort();
  assert.equal(left.length, 14);
  assert.equal(left.at(-1), "2026-12-13");
  assert.equal(left[0], "2026-11-09");
});

test("resolveFeedDir: env y perfil; una variable vieja no cuenta", () => {
  const profile = { feed: { dir: "/p/feed" } };
  assert.equal(resolveFeedDir({ env: { ASISTENTE_FEED_DIR: "/e/feed", OLD_FEED: "/v" }, profile, test: false }), path.resolve("/e/feed"));
  assert.equal(resolveFeedDir({ env: { OLD_FEED: "/v" }, profile, test: false }), path.resolve("/p/feed"));
  assert.equal(resolveFeedDir({ env: { OLD_FEED: "/v" }, profile: { feed: { dir: "" } }, test: false }), null);
  assert.equal(resolveFeedDir({ env: {}, profile: { feed: { dir: "" } }, test: true }), null);
  assert.equal(resolveFeedDir({ env: {}, profile: {}, test: false }), null);
});

test("resolveFeedDir: en test, una carpeta fuera del temporal no se abre (datos reales)", () => {
  const real = path.resolve("C:/datos/teams-commits");
  assert.equal(resolveFeedDir({ env: { ASISTENTE_FEED_DIR: real }, profile: {}, test: true }), null);
  assert.equal(resolveFeedDir({ env: {}, profile: { feed: { dir: real } }, test: true }), null);
  const tmp = path.join(tmpdir(), "asis-feed-x");
  assert.equal(resolveFeedDir({ env: {}, profile: { feed: { dir: tmp } }, test: true }), tmp);
});

// ---------- rediseño de la pestaña Feed: resúmenes, estado del logoff y watch ----------

import { monthRange, logoffStateOf } from "../lib/feed.mjs";
import { utimesSync } from "node:fs";

const bufEntry = (date, project, title = "t") => ({ date, project, title, bullets: [], ts: `${date}T10:00:00.000Z` });

test("monthRange da el primer y último día del mes", () => {
  assert.deepEqual(monthRange("2026-12"), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(monthRange("2026-02"), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(monthRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
});

test("monthCounts: buffer y archivo, gana el buffer, días sin commits ausentes", async () => {
  const { feed, dir, archivePath } = setup();
  writeFileSync(path.join(dir, "commits.json"), JSON.stringify({ entries: [
    bufEntry("2026-12-10", "Kiosko POS"), bufEntry("2026-12-10", "Tienda App"), bufEntry("2026-12-11", "Kiosko POS"),
  ] }));
  writeFileSync(archivePath, [
    "# December 10, 2026", "", "## Otro", "", "### del txt 1", "", "### del txt 2", "", "### del txt 3", "",
    "# December 3, 2026", "", "## Otro", "", "### a", "", "### b", "",
    "# November 30, 2026", "", "## Otro", "", "### fuera del mes", "",
  ].join("\n"));
  assert.deepEqual(await feed.monthCounts("2026-12"), { "2026-12-03": 2, "2026-12-10": 2, "2026-12-11": 1 });
  assert.deepEqual(await feed.monthCounts("2026-10"), {});
});

test("daySummaries cuenta proyectos con la clave tolerante", async () => {
  const { feed, dir } = setup();
  writeFileSync(path.join(dir, "commits.json"), JSON.stringify({ entries: [
    bufEntry("2026-12-10", "Kiosko POS"), bufEntry("2026-12-10", "Kio-sko  pos"), bufEntry("2026-12-10", "Tienda App"),
    bufEntry("2026-12-09", "Tienda App"), bufEntry("2026-12-20", "Tienda App"),
  ] }));
  assert.deepEqual(await feed.daySummaries("2026-12-09", "2026-12-10"), {
    "2026-12-09": { count: 1, projects: 1 },
    "2026-12-10": { count: 3, projects: 2 },
  });
});

test("el archivo se cachea por mtime y tamaño: reescribirlo cambia el resultado", async () => {
  const { feed, archivePath } = setup();
  writeFileSync(archivePath, "# December 3, 2026\n\n## P\n\n### a\n");
  assert.deepEqual(await feed.monthCounts("2026-12"), { "2026-12-03": 1 });
  const first = await feed.readArchiveEntries();
  assert.equal(await feed.readArchiveEntries(), first, "sin cambios devuelve el mismo parseo");
  writeFileSync(archivePath, "# December 3, 2026\n\n## P\n\n### a\n\n### b\n\n### c\n");
  assert.deepEqual(await feed.monthCounts("2026-12"), { "2026-12-03": 3 });
  // mismo tamaño, otro mtime: también se relee
  writeFileSync(archivePath, "# December 4, 2026\n\n## P\n\n### a\n\n### b\n\n### c\n");
  const t = new Date(Date.now() + 5000);
  utimesSync(archivePath, t, t);
  assert.deepEqual(await feed.monthCounts("2026-12"), { "2026-12-04": 3 });
});

test("logoffStateOf: los cuatro casos", () => {
  assert.equal(logoffStateOf({ points: 0, hasFinal: false, finalStale: false }), "vacio");
  assert.equal(logoffStateOf({ points: 2, hasFinal: false, finalStale: false }), "armando");
  assert.equal(logoffStateOf({ points: 2, hasFinal: true, finalStale: false }), "final");
  assert.equal(logoffStateOf({ points: 2, hasFinal: true, finalStale: true }), "viejo");
});

test("getLogoffState: vacío, armando, final y viejo con horas", async () => {
  const { feed, dir } = setup();
  let st = feed.getLogoffState();
  assert.equal(st.state, "vacio");
  assert.equal(st.points, 0);
  assert.equal(st.md, "");
  assert.equal(st.finalAt, null);
  assert.equal(st.final, null);

  await feed.addLogoffItem({ project: "Kiosko POS", id: "a", md: "- Uno\n  - sub" });
  await feed.addLogoffItem({ project: "Tienda App", id: "b", md: "- Dos" });
  await feed.setLogoffNext({ project: "Tienda App", md: "Deploy" });
  st = feed.getLogoffState();
  assert.equal(st.state, "armando");
  assert.equal(st.points, 2, "el bloque Next no cuenta");
  assert.equal(st.md, "## Logging off\n\n#### Kiosko POS\n\n- Uno\n  - sub\n\n#### Tienda App\n\n- Dos\n- Next:\n  - Deploy\n");
  assert.equal(st.hasFinal, false);
  const file = path.join(dir, "logoff.json");
  assert.match(readJson(file).projects[0].items[0].at, /^\d{4}-\d{2}-\d{2}T/);

  // Reemplazar un ítem le renueva `at`.
  const raw = readJson(file);
  raw.projects[0].items[0].at = "2020-01-01T00:00:00.000Z";
  writeFileSync(file, JSON.stringify(raw));
  await feed.addLogoffItem({ project: "Kiosko POS", id: "a", md: "- Uno v2" });
  assert.notEqual(readJson(file).projects[0].items[0].at, "2020-01-01T00:00:00.000Z");

  await feed.writeLogoff("## Logging off\n\n- pulido\n");
  st = feed.getLogoffState();
  assert.equal(st.state, "final");
  assert.equal(st.md, "## Logging off\n\n- pulido\n");
  assert.equal(st.final, "## Logging off\n\n- pulido\n");
  assert.match(st.finalAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(readJson(file).finalAt, st.finalAt);
  assert.deepEqual(st.after, []);

  // Viejo: un ítem anterior al final, uno sin `at` (cuenta como anterior) y uno posterior.
  await feed.addLogoffItem({ project: "Tienda App", id: "c", md: "- Tres\n  - detalle" });
  const r2 = readJson(file);
  r2.finalAt = "2026-12-12T18:00:00.000Z";
  r2.projects[0].items[0].at = "2026-12-12T17:00:00.000Z";
  delete r2.projects[1].items.find((i) => i.id === "b").at;
  r2.projects[1].items.find((i) => i.id === "c").at = "2026-12-12T19:00:00.000Z";
  writeFileSync(file, JSON.stringify(r2));
  st = feed.getLogoffState();
  assert.equal(st.state, "viejo");
  assert.equal(st.md, "## Logging off\n\n- pulido\n", "en viejo, md es el final");
  assert.equal(st.points, 3);
  assert.deepEqual(st.after, [{ project: "Tienda App", text: "Tres" }]);
});

test("getLogoffState: archivo viejo sin finalAt ni at", () => {
  const { feed, dir } = setup();
  writeFileSync(path.join(dir, "logoff.json"), JSON.stringify({ date: TODAY, markdown: "## Logging off\n\n- viejo\n", updatedAt: "x" }));
  const st = feed.getLogoffState();
  assert.equal(st.state, "final");
  assert.equal(st.finalAt, null);
  assert.equal(st.points, 0);
});

test("watch avisa al cambiar commits.json y logoff.json, no por un .lock ni por otro archivo", async () => {
  const { feed, dir } = setup();
  let n = 0;
  const close = feed.watch(() => { n++; });
  try {
    writeFileSync(path.join(dir, "commits.lock"), "x");
    writeFileSync(path.join(dir, "flush.log"), "x");
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(n, 0);
    writeFileSync(path.join(dir, "commits.json"), "{}");
    await new Promise((r) => setTimeout(r, 900));
    assert.ok(n >= 1, "commits.json avisa");
    const before = n;
    writeFileSync(path.join(dir, "logoff.json"), "{}");
    await new Promise((r) => setTimeout(r, 900));
    assert.ok(n > before, "logoff.json avisa");
  } finally {
    close();
  }
  const after = n;
  writeFileSync(path.join(dir, "commits.json"), "{ }");
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(n, after, "cerrado no avisa");
});

test("watch sobre una carpeta que no existe no tira y devuelve un close", () => {
  const { base } = setup();
  const feed = createFeed({ dir: path.join(base, "no-existe"), today: () => TODAY });
  const close = feed.watch(() => {});
  assert.equal(typeof close, "function");
  close();
});
