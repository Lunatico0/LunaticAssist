import "./helpers/profile.mjs";
// Rutas /api/feed/* del server: contrato del diseño (docs/teams-feed.md), con la carpeta del feed en un tmp.
import { TEST_PROFILE } from "./helpers/profile.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { localDateKey } from "../lib/time.mjs";
import { createFeedService } from "../lib/feedserver.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function withServer(port, { feedDir = true, extraEnv = {}, seed = null, feedOn = true } = {}, fn) {
  const base = mkdtempSync(path.join(tmpdir(), "asis-feedsrv-"));
  const dir = path.join(base, "teams-commits");
  mkdirSync(dir);
  const archive = path.join(base, "work-commits.txt");
  const data = path.join(base, "data");
  mkdirSync(data);
  if (feedOn) writeFileSync(path.join(data, "settings.json"), JSON.stringify({ feed: true }));
  if (seed) seed({ dir, archive });
  const profile = JSON.parse(readFileSync(TEST_PROFILE, "utf8"));
  profile.feed = { dir: feedDir ? dir : "" };
  const profileFile = path.join(base, "profile.json");
  writeFileSync(profileFile, JSON.stringify(profile));
  const env = { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1", ASISTENTE_PROFILE: profileFile, ASISTENTE_FEED_ARCHIVE: archive, ...extraEnv };
  delete env.ASISTENTE_FEED_DIR;
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = "";
  server.stdout.on("data", (c) => { out += c; });
  server.stderr.on("data", (c) => { out += c; });
  const url = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${url}/api/health`)).ok) break; } catch { /* arranca */ } await new Promise((r) => setTimeout(r, 150)); }
    await fn({ url, dir, archive, data, log: () => out });
  } finally {
    server.kill();
  }
}

const get = async (url, p) => { const r = await fetch(`${url}${p}`); return { status: r.status, body: await r.json() }; };
const post = async (url, p, body) => {
  const r = await fetch(`${url}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json() };
};

const OLD = "2026-01-02";
const store = (entries) => JSON.stringify({ entries });
const entry = (date, title, project = "Kiosko POS") => ({ date, project, title, bullets: ["uno", "dos"], ts: `${date}T10:00:00.000Z` });

test("feed: status, days, day, logoff, archive y flush del contrato", { timeout: 60000 }, async () => {
  await withServer(4741, { seed: ({ dir }) => writeFileSync(path.join(dir, "commits.json"), store([entry(OLD, "viejo")])) }, async ({ url, dir, archive, data, log }) => {
    const today = localDateKey();
    writeFileSync(path.join(dir, "commits.json"), store([entry(OLD, "viejo"), entry(today, "de hoy")]));
    writeFileSync(archive, "# December 10, 2026\n\n## Otro\n\n### del txt\n\n- b\n");
    writeFileSync(path.join(dir, "logoff.json"), JSON.stringify({ date: today, markdown: "## Logging off\n\n- hoy\n", updatedAt: "2026-12-12T10:00:00.000Z" }));

    let r = await get(url, "/api/feed/status");
    assert.equal(r.status, 200, log());
    assert.deepEqual(r.body, { enabled: true, configured: true, on: true, dir, today });

    r = await get(url, "/api/feed/days");
    assert.deepEqual(r.body, { days: [today, "2026-12-10", OLD], today });

    r = await get(url, `/api/feed/day?date=${OLD}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.date, OLD);
    assert.equal(r.body.source, "buffer");
    assert.equal(r.body.count, 1);
    assert.equal(r.body.groups[0].project, "Kiosko POS");
    assert.equal(r.body.md, "# January 2, 2026\n\n## Kiosko POS\n\n### viejo\n\n- uno\n- dos\n");
    assert.match(r.body.html, /^<h1>January 2, 2026<\/h1>\n<h2>Kiosko POS<\/h2>/);

    r = await get(url, "/api/feed/day?date=2026-12-10");
    assert.equal(r.body.source, "archive");
    assert.equal(r.body.count, 1);
    r = await get(url, "/api/feed/day");
    assert.equal(r.body.date, today);
    assert.equal(r.body.count, 1);
    r = await get(url, "/api/feed/day?date=2000-01-01");
    assert.equal(r.body.count, 0);
    assert.deepEqual(r.body.groups, []);

    r = await get(url, "/api/feed/logoff");
    assert.equal(r.status, 200);
    assert.equal(r.body.exists, true);
    assert.equal(r.body.date, today);
    assert.equal(r.body.md, "## Logging off\n\n- hoy\n");
    assert.equal(r.body.html, "<h2>Logging off</h2><ul><li>hoy</li></ul>");
    assert.equal(r.body.updatedAt, "2026-12-12T10:00:00.000Z");
    assert.equal(r.body.hasFinal, true);
    assert.equal(r.body.finalStale, false);

    // Backup del arranque: ya hay copia del día, con lo que había al arrancar.
    assert.match(readFileSync(path.join(data, "feed-backup", today, "commits.json"), "utf8"), /viejo/);
    assert.doesNotMatch(readFileSync(path.join(data, "feed-backup", today, "commits.json"), "utf8"), /de hoy/);

    r = await post(url, "/api/feed/archive", { date: "2000-01-01" });
    assert.equal(r.status, 400);
    assert.equal(r.body.ok, false);
    r = await post(url, "/api/feed/archive", { date: "mal" });
    assert.equal(r.status, 400);
    r = await post(url, "/api/feed/archive", { date: OLD });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, archived: 1 });
    assert.match(readFileSync(archive, "utf8"), /### viejo/);

    // Flush: vuelca lo anterior a hoy y no toca el logoff de hoy.
    const old2 = path.join(dir, "commits.json");
    writeFileSync(old2, store([entry("2026-01-03", "otro viejo"), entry(today, "de hoy")]));
    r = await post(url, "/api/feed/flush");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { archived: [{ date: "2026-01-03", archived: 1 }], logoffCleared: null });
    assert.ok(existsSync(path.join(dir, "logoff.json")));
    assert.match(readFileSync(path.join(dir, "flush.log"), "utf8"), /2026-01-03 → 1 commits volcados/);

    r = await get(url, "/api/feed/nada");
    assert.equal(r.status, 404);
  });
});

test("feed: logoff de otro día se informa como inexistente", { timeout: 60000 }, async () => {
  await withServer(4742, {}, async ({ url, dir }) => {
    writeFileSync(path.join(dir, "logoff.json"), JSON.stringify({ date: "2026-01-01", markdown: "viejo" }));
    const r = await get(url, "/api/feed/logoff");
    assert.equal(r.body.exists, false);
    assert.equal(r.body.md, "");
    assert.equal(r.body.hasFinal, false);
  });
});

test("feed apagado (sin carpeta): 409 en todo menos status, aunque haya variables de entorno viejas", { timeout: 60000 }, async () => {
  const decoy = mkdtempSync(path.join(tmpdir(), "asis-feedsrv-decoy-"));
  await withServer(4743, { feedDir: false, extraEnv: { OLD_FEED: decoy } }, async ({ url }) => {
    let r = await get(url, "/api/feed/status");
    assert.equal(r.status, 200);
    assert.equal(r.body.enabled, false);
    assert.equal(r.body.dir, null);
    for (const p of ["/api/feed/days", "/api/feed/day", "/api/feed/logoff"]) {
      r = await get(url, p);
      assert.equal(r.status, 409, p);
      assert.equal(r.body.enabled, false);
      assert.ok(r.body.error);
    }
    for (const p of ["/api/feed/archive", "/api/feed/flush"]) {
      r = await post(url, p, {});
      assert.equal(r.status, 409, p);
      assert.equal(r.body.enabled, false);
    }
    assert.equal(existsSync(path.join(decoy, "commits.json")), false);
  });
});

test("feed: feed.js y feed.css están en STATIC y se sirven con su tipo si existen", { timeout: 60000 }, async () => {
  const src = readFileSync(path.join(ROOT, "server.mjs"), "utf8");
  assert.ok(src.includes('"/feed.js": ["feed.js", "text/javascript; charset=utf-8"]'));
  assert.ok(src.includes('"/feed.css": ["feed.css", "text/css; charset=utf-8"]'));
  await withServer(4744, {}, async ({ url }) => {
    for (const [file, re] of [["feed.js", /javascript/], ["feed.css", /css/]]) {
      if (!existsSync(path.join(ROOT, "public", file))) continue;
      const r = await fetch(`${url}/${file}`);
      assert.equal(r.status, 200);
      assert.match(r.headers.get("content-type"), re);
    }
  });
});

const OFF_MSG = "El feed de commits está apagado. Prendelo en Ajustes > Asistente > Feed de commits.";
const put = async (url, p, body) => {
  const r = await fetch(`${url}${p}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

test("feed con el switch apagado: 409 con el aviso de Ajustes, y prenderlo anda sin reiniciar", { timeout: 60000 }, async () => {
  await withServer(4745, { feedOn: false, seed: ({ dir }) => writeFileSync(path.join(dir, "commits.json"), store([entry(OLD, "viejo")])) }, async ({ url, dir, data, log }) => {
    const today = localDateKey();
    let r = await get(url, "/api/feed/status");
    assert.equal(r.status, 200, log());
    assert.deepEqual(r.body, { enabled: false, configured: true, on: false, dir, today });
    for (const p of ["/api/feed/days", "/api/feed/day", "/api/feed/logoff"]) {
      r = await get(url, p);
      assert.equal(r.status, 409, p);
      assert.deepEqual(r.body, { error: OFF_MSG, enabled: false, on: false });
    }
    for (const p of ["/api/feed/archive", "/api/feed/flush"]) {
      r = await post(url, p, {});
      assert.equal(r.status, 409, p);
      assert.equal(r.body.error, OFF_MSG);
    }
    assert.equal(existsSync(path.join(data, "feed-backup")), false, "apagado no hace backup");
    assert.match(readFileSync(path.join(dir, "commits.json"), "utf8"), /viejo/, "apagado no toca el buffer");

    r = await put(url, "/api/settings", { feed: true });
    assert.equal(r.status, 200);
    r = await get(url, "/api/feed/status");
    assert.deepEqual(r.body, { enabled: true, configured: true, on: true, dir, today });
    r = await get(url, "/api/feed/days");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { days: [OLD], today });

    await put(url, "/api/settings", { feed: false });
    r = await get(url, "/api/feed/days");
    assert.equal(r.status, 409);
  });
});

test("feed sin ajuste feed (settings sin la clave) cuenta como apagado", { timeout: 60000 }, async () => {
  await withServer(4746, { feedOn: false }, async ({ url, data }) => {
    writeFileSync(path.join(data, "settings.json"), JSON.stringify({ active: true }));
    const r = await get(url, "/api/feed/days");
    assert.equal(r.status, 409);
    assert.equal(r.body.on, false);
  });
});

test("createFeedService: flushTick y backup no hacen nada con isOn false, y sí con true (sin reiniciar)", async () => {
  const base = mkdtempSync(path.join(tmpdir(), "asis-feedsvc-"));
  const dir = path.join(base, "teams-commits");
  mkdirSync(dir);
  const archive = path.join(base, "work-commits.txt");
  const dataDir = path.join(base, "data");
  writeFileSync(path.join(dir, "commits.json"), store([entry(OLD, "viejo"), entry("2026-12-12", "de hoy")]));
  let on = false;
  const svc = createFeedService({
    env: { ASISTENTE_FEED_DIR: dir, ASISTENTE_FEED_ARCHIVE: archive }, profile: {}, test: false, dataDir, today: () => "2026-12-12", isOn: async () => on,
  });
  assert.deepEqual(await svc.state(), { configured: true, on: false, enabled: false });
  assert.equal(await svc.backup(), null);
  assert.equal(await svc.flushTick(), null);
  assert.equal(existsSync(path.join(dataDir, "feed-backup")), false);
  assert.equal(existsSync(archive), false);
  assert.match(readFileSync(path.join(dir, "commits.json"), "utf8"), /viejo/);

  on = true;
  assert.deepEqual(await svc.state(), { configured: true, on: true, enabled: true });
  const r = await svc.flushTick();
  assert.deepEqual(r.archived, [{ date: OLD, archived: 1 }]);
  assert.ok(existsSync(path.join(dataDir, "feed-backup", "2026-12-12", "commits.json")));
  assert.match(readFileSync(archive, "utf8"), /### viejo/);

  const ajena = createFeedService({
    env: { ASISTENTE_FEED_DIR: dir, ASISTENTE_FEED_ARCHIVE: archive }, profile: { feed: { dir: path.join(base, "la-real") } }, test: false,
    dataDir: path.join(base, "data2"), today: () => "2026-12-12", isOn: async () => true,
  });
  await ajena.backup();
  assert.equal(existsSync(path.join(base, "data2", "feed-backup")), false);

  const none = createFeedService({ env: {}, profile: {}, test: false, dataDir, isOn: async () => true });
  assert.deepEqual(await none.state(), { configured: false, on: true, enabled: false });
  assert.equal(await none.flushTick(), null);
});

// ---------- rediseño de la pestaña Feed: month, recent y logoff con estado ----------

test("feed: month cuenta commits por día de un mes, recent da los días hábiles, logoff trae estado", { timeout: 60000 }, async () => {
  await withServer(4747, {}, async ({ url, dir, archive, log }) => {
    const today = localDateKey();
    const ym = today.slice(0, 7);
    writeFileSync(path.join(dir, "commits.json"), store([entry(today, "uno"), entry(today, "dos", "Tienda App"), entry(`${ym}-01`, "primero")]));
    writeFileSync(archive, "# January 5, 2026\n\n## Otro\n\n### del txt\n\n### del txt 2\n");

    let r = await get(url, `/api/feed/month?ym=${ym}`);
    assert.equal(r.status, 200, log());
    assert.equal(r.body[today], 2);
    assert.equal(r.body[`${ym}-01`], 1);
    r = await get(url, "/api/feed/month?ym=2026-01");
    assert.deepEqual(r.body, { "2026-01-05": 2 });
    r = await get(url, "/api/feed/month?ym=2026-13");
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, { error: "ym debe ser AAAA-MM." });
    r = await get(url, "/api/feed/month");
    assert.equal(r.status, 400);

    r = await get(url, "/api/feed/recent?n=6");
    assert.equal(r.status, 200);
    assert.equal(r.body.today, today);
    assert.equal(r.body.days.length, 6);
    for (const d of r.body.days) {
      const wd = new Date(`${d.date}T12:00:00Z`).getUTCDay();
      assert.ok(wd >= 1 && wd <= 5, `${d.date} es hábil`);
    }
    const dates = r.body.days.map((d) => d.date);
    assert.deepEqual(dates, [...dates].sort().reverse(), "más nuevo primero");
    const wdToday = new Date(`${today}T12:00:00Z`).getUTCDay();
    if (wdToday >= 1 && wdToday <= 5) assert.deepEqual(r.body.days[0], { date: today, count: 2, projects: 2 });
    r = await get(url, "/api/feed/recent");
    assert.equal(r.body.days.length, 6, "por defecto 6");
    r = await get(url, "/api/feed/recent?n=500");
    assert.equal(r.body.days.length, 31);
    r = await get(url, "/api/feed/recent?n=0");
    assert.equal(r.body.days.length, 1);

    // logoff vacío (sin archivo) y armando
    r = await get(url, "/api/feed/logoff");
    assert.equal(r.body.state, "vacio");
    assert.equal(r.body.points, 0);
    assert.equal(r.body.html, "");
    writeFileSync(path.join(dir, "logoff.json"), JSON.stringify({
      date: today, markdown: "x", updatedAt: "2026-12-12T10:00:00.000Z",
      projects: [{ name: "Kiosko POS", items: [{ id: "a", md: "- Uno", at: "2026-12-12T10:00:00.000Z" }], next: null }],
      final: null, finalStale: false,
    }));
    r = await get(url, "/api/feed/logoff");
    assert.equal(r.body.state, "armando");
    assert.equal(r.body.points, 1);
    assert.equal(r.body.finalAt, null);
    assert.deepEqual(r.body.after, []);
    assert.equal(r.body.md, "## Logging off\n\n#### Kiosko POS\n\n- Uno\n");
    assert.match(r.body.html, /<h4>Kiosko POS<\/h4>/);
  });
});

test("feed apagado: month y recent dan 409", { timeout: 60000 }, async () => {
  await withServer(4748, { feedDir: false }, async ({ url }) => {
    for (const p of ["/api/feed/month?ym=2026-12", "/api/feed/recent"]) {
      const r = await get(url, p);
      assert.equal(r.status, 409, p);
      assert.equal(r.body.enabled, false);
    }
  });
});

test("createFeedService.watch: sin carpeta devuelve un close vacío, con carpeta avisa", async () => {
  const none = createFeedService({ env: {}, profile: {}, test: false, isOn: async () => true });
  assert.equal(typeof none.watch(() => {}), "function");
  const base = mkdtempSync(path.join(tmpdir(), "asis-feedwatch-"));
  const dir = path.join(base, "teams-commits");
  mkdirSync(dir);
  const svc = createFeedService({ env: { ASISTENTE_FEED_DIR: dir, ASISTENTE_FEED_ARCHIVE: path.join(base, "w.txt") }, profile: {}, test: false, isOn: async () => true });
  let n = 0;
  const close = svc.watch(() => { n++; });
  writeFileSync(path.join(dir, "commits.json"), "{}");
  await new Promise((r) => setTimeout(r, 900));
  close();
  assert.ok(n >= 1);
});
