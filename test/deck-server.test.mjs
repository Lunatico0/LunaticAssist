import "./helpers/profile.mjs";
// GET /api/deck y el evento SSE "deck" en el server de verdad. Cada server con su puerto y data
// temporal; las conversaciones se arman como archivos antes de arrancar (sin claude).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (min) => `2026-12-01T10:${String(min).padStart(2, "0")}:00.000Z`;
const asst = (min, extra = {}) => ({ id: `a-${min}`, role: "assistant", content: `Contenido ${min}`, summary: `Resumen ${min}`, ts: T(min), status: "ok", ...extra });
const readAtOf = (data) => JSON.parse(readFileSync(path.join(data, "state.json"), "utf8")).deckReadAt;
const user = (min) => ({ id: `u-${min}`, role: "user", content: "hola", ts: T(min) });

function saveConv(data, id, messages) {
  mkdirSync(path.join(data, "chat"), { recursive: true });
  writeFileSync(path.join(data, "chat", `${id}.json`), JSON.stringify({ id, title: id, createdAt: T(0), claudeSessionId: "11111111-1111-4111-8111-111111111111", claudeStarted: true, messages }));
}

async function withServer(port, fn) {
  const data = mkdtempSync(path.join(tmpdir(), "asis-deck-"));
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ active: true, workdays: [0, 1, 2, 3, 4, 5, 6], liveChat: false }));
  // seedReadAt: deja el marcador "leído hasta" en state.json antes de arrancar (sin él, el server lo siembra con "ahora").
  const ctx = { data, saveConv: (id, m) => saveConv(data, id, m), seedReadAt: (ms) => writeFileSync(path.join(data, "state.json"), JSON.stringify({ deckReadAt: ms })) };
  await fn.setup?.(ctx);
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1" }, stdio: "ignore", windowsHide: true,
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await sleep(150); }
    await fn.run({ ...ctx, base });
  } finally {
    const gone = new Promise((r) => server.once("exit", r));
    server.kill();
    await gone;
  }
}

test("GET /api/deck: sin conversaciones es idle y last null", { timeout: 40000 }, async () => {
  await withServer(4631, { run: async ({ base }) => {
    const r = await fetch(`${base}/api/deck`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { version: 1, state: "idle", unanswered: 0, last: null, recent: [] });
  } });
});

test("GET /api/deck: waiting cuenta cada mensaje entrante posterior al marcador y last es el más reciente", { timeout: 40000 }, async () => {
  await withServer(4632, {
    setup: ({ saveConv: save, seedReadAt }) => {
      seedReadAt(Date.parse(T(0)));
      save("conv-aaa", [user(1), asst(2, { suggestions: ["Seguí", "Ver resumen", "Después"] })]);
      save("conv-bbb", [asst(5, { from: "kiosko-0a", wake: true })]);
      save("conv-ccc", [asst(9), user(10)]);
    },
    run: async ({ base }) => {
      const d = await (await fetch(`${base}/api/deck`)).json();
      assert.equal(d.version, 1);
      assert.equal(d.state, "waiting");
      assert.equal(d.unanswered, 3, "cuenta aunque la última de conv-ccc sea del usuario");
      assert.deepEqual(d.last, { conversationId: "conv-ccc", title: "Asistente", summary: "Resumen 9", content: "Contenido 9", suggestions: [], ts: T(9) });
      assert.deepEqual(d.recent.map((r) => r.ts), [T(9), T(5), T(2)], "recent: entrantes de todas las conversaciones, el más nuevo primero");
      assert.deepEqual(d.recent[0], d.last);
    },
  });
});

test("GET /api/deck: idle con todo leído trae el último mensaje del asistente para 'llegó a las HH:MM'", { timeout: 40000 }, async () => {
  await withServer(4633, {
    setup: ({ saveConv: save, seedReadAt }) => { seedReadAt(Date.parse(T(30))); save("conv-aaa", [asst(2), user(3)]); save("conv-bbb", [asst(7), user(8)]); },
    run: async ({ base }) => {
      const d = await (await fetch(`${base}/api/deck`)).json();
      assert.equal(d.state, "idle");
      assert.equal(d.unanswered, 0);
      assert.equal(d.last.conversationId, "conv-bbb");
      assert.equal(d.last.ts, T(7));
    },
  });
});

test("SSE deck: sale event: deck con el mismo JSON solo cuando cambia, y no se repite", { timeout: 40000 }, async () => {
  await withServer(4634, {
    setup: ({ saveConv: save, seedReadAt }) => { seedReadAt(Date.parse(T(0))); save("conv-aaa", [user(1), asst(2)]); },
    run: async ({ base }) => {
      const ctrl = new AbortController();
      let sse = "";
      const res = await fetch(`${base}/api/events`, { signal: ctrl.signal });
      (async () => { try { for await (const c of res.body) sse += Buffer.from(c).toString("utf8"); } catch { /* cortado */ } })();
      const deckEvents = () => sse.split("\n\n").filter((f) => f.startsWith("event: deck\n")).map((f) => JSON.parse(f.split("\n").find((l) => l.startsWith("data:")).slice(5)));
      const note = () => fetch(`${base}/api/actions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: { type: "note.add", text: "Una nota", project: "Acme" } }) });
      try {
        await sleep(300);
        // data-changed sin cambio en las conversaciones: no hay evento deck.
        assert.equal((await note()).status, 200);
        assert.equal((await note()).status, 200);
        await sleep(400);
        assert.equal(deckEvents().length, 0, "nada cambió");
        // Patricio toca la UI: waiting pasa a idle, un solo evento aunque haya varios data-changed.
        const rd = await fetch(`${base}/api/deck/read`, { method: "POST" });
        assert.equal(rd.status, 200);
        await note();
        await sleep(400);
        await note();
        await sleep(400);
        const evs = deckEvents();
        assert.equal(evs.length, 1, JSON.stringify(evs));
        assert.deepEqual(evs[0], await (await fetch(`${base}/api/deck`)).json());
        assert.equal(evs[0].state, "idle");
        assert.equal(evs[0].unanswered, 0);
      } finally {
        ctrl.abort();
      }
    },
  });
});

test("GET /api/deck: sin deckReadAt en state.json el primer GET da 0 aunque haya mensajes viejos, y el server lo siembra", { timeout: 40000 }, async () => {
  await withServer(4635, {
    setup: ({ saveConv: save }) => { save("conv-aaa", [asst(1), asst(2)]); save("conv-bbb", [user(3), asst(4)]); },
    run: async ({ base, data }) => {
      const before = Date.now();
      const d = await (await fetch(`${base}/api/deck`)).json();
      assert.equal(d.unanswered, 0);
      assert.equal(d.state, "idle");
      assert.equal(d.last.ts, T(4), "last cae al último entrante");
      assert.ok(Number.isFinite(readAtOf(data)) && readAtOf(data) <= before + 5000 && readAtOf(data) > Date.parse(T(4)), "sembrado con ahora");
    },
  });
});

test("GET /api/deck: con deckReadAt sembrado cuenta solo los mensajes posteriores, varios por conversación", { timeout: 40000 }, async () => {
  await withServer(4636, {
    setup: ({ saveConv: save, seedReadAt }) => { seedReadAt(Date.parse(T(3))); save("conv-aaa", [asst(2), asst(4), user(5), asst(6)]); },
    run: async ({ base }) => {
      const d = await (await fetch(`${base}/api/deck`)).json();
      assert.equal(d.unanswered, 2);
      assert.equal(d.state, "waiting");
      assert.equal(d.last.ts, T(6));
    },
  });
});

test("POST /api/deck/read: deja unanswered en 0, responde { readAt } y nunca lo mueve hacia atrás", { timeout: 40000 }, async () => {
  await withServer(4637, {
    setup: ({ saveConv: save, seedReadAt }) => { seedReadAt(Date.parse(T(0))); save("conv-aaa", [asst(2), asst(3)]); },
    run: async ({ base, data }) => {
      assert.equal((await (await fetch(`${base}/api/deck`)).json()).unanswered, 2);
      const before = Date.now();
      const r = await fetch(`${base}/api/deck/read`, { method: "POST" });
      assert.equal(r.status, 200);
      const { readAt } = await r.json();
      assert.ok(readAt >= before && readAt <= Date.now());
      assert.equal(readAtOf(data), readAt);
      assert.equal((await (await fetch(`${base}/api/deck`)).json()).unanswered, 0);
      const r2 = await (await fetch(`${base}/api/deck/read`, { method: "POST" })).json();
      assert.ok(r2.readAt >= readAt, "no retrocede");
    },
  });
});

test("POST /api/chat/:id/send con from deck marca leído: Patricio contestó desde el deck", { timeout: 40000 }, async () => {
  await withServer(4638, {
    setup: ({ saveConv: save, seedReadAt }) => { seedReadAt(Date.parse(T(0))); save("conv-aaa", [asst(2), asst(3)]); },
    run: async ({ base, data }) => {
      assert.equal((await (await fetch(`${base}/api/deck`)).json()).unanswered, 2);
      const r = await fetch(`${base}/api/chat/conv-aaa/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Dale, seguí", from: "deck" }) });
      await r.text();
      assert.ok(readAtOf(data) > Date.parse(T(3)), "el marcador se movió");
      assert.equal((await (await fetch(`${base}/api/deck`)).json()).unanswered, 0);
    },
  });
});

test("POST /api/chat/:id/send sin from deck no mueve el marcador", { timeout: 40000 }, async () => {
  await withServer(4639, {
    setup: ({ saveConv: save, seedReadAt }) => { seedReadAt(Date.parse(T(0))); save("conv-aaa", [asst(2), asst(3)]); },
    run: async ({ base, data }) => {
      const r = await fetch(`${base}/api/chat/conv-aaa/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "hola", from: "app" }) });
      await r.text();
      assert.equal(readAtOf(data), Date.parse(T(0)));
    },
  });
});
