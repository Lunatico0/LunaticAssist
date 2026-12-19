import "./helpers/profile.mjs";
// Estado liviano para el deck (LunaticDeck): GET /api/deck y el evento SSE "deck".
// Lógica pura: sin server, sin disco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeDeck, deckSafe, deckKey, createDeckNotifier } from "../lib/deck.mjs";

const a = (ts, extra = {}) => ({ id: `m-${ts}`, role: "assistant", content: `Contenido ${ts}`, summary: `Resumen ${ts}`, ts, status: "ok", ...extra });
const u = (ts) => ({ id: `u-${ts}`, role: "user", content: "hola", ts });
const conv = (id, messages) => ({ id, title: id, messages });
const at = (iso) => Date.parse(iso);

test("computeDeck idle: sin conversaciones el estado es idle y last null", () => {
  assert.deepEqual(computeDeck([]), { version: 1, state: "idle", unanswered: 0, last: null });
});

test("computeDeck idle: todo leído, last es el último mensaje entrante de cualquier conversación", () => {
  const d = computeDeck([
    conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), u("2026-12-01T10:05:00.000Z")]),
    conv("conv-bbb", [a("2026-12-02T09:00:00.000Z", { suggestions: ["Seguí"] }), u("2026-12-02T09:01:00.000Z")]),
  ], { readAt: at("2026-12-03T00:00:00.000Z") });
  assert.equal(d.state, "idle");
  assert.equal(d.unanswered, 0);
  assert.deepEqual(d.last, { conversationId: "conv-bbb", title: "Asistente", summary: "Resumen 2026-12-02T09:00:00.000Z", content: "Contenido 2026-12-02T09:00:00.000Z", suggestions: ["Seguí"], ts: "2026-12-02T09:00:00.000Z" });
});

test("computeDeck: last.title es Asistente si responde el asistente, y el proyecto si es un aviso de sesión", () => {
  const d = computeDeck([{ id: "c-1", title: "VelaGo Help", messages: [a("2026-12-01T10:00:00.000Z")] }]);
  assert.equal(d.last.title, "Asistente");
  const ag = computeDeck([conv("c-2", [g("2026-12-01T10:00:00.000Z", { project: "LunaticDeck" })])]);
  assert.equal(ag.last.title, "LunaticDeck");
  const sinProj = computeDeck([conv("c-3", [g("2026-12-01T10:00:00.000Z")])]);
  assert.equal(sinProj.last.title, "kiosko-0a");
});

const g = (ts, extra = {}) => ({ id: `g-${ts}`, role: "agent", from: "kiosko-0a", content: `Aviso ${ts}. Detalle.`, ts, delivered: false, ...extra });

test("computeDeck waiting: cuenta cada mensaje entrante de todas las conversaciones; last es el más reciente", () => {
  const d = computeDeck([
    conv("conv-aaa", [u("2026-12-01T10:00:00.000Z"), a("2026-12-01T10:01:00.000Z", { from: "kiosko-0a", wake: true })]),
    conv("conv-bbb", [a("2026-12-02T08:00:00.000Z", { suggestions: ["Uno", "Dos"] })]),
    // Contestada por el usuario, pero igual cuenta: ya no importa quién habló último.
    conv("conv-ccc", [a("2026-12-03T08:00:00.000Z"), u("2026-12-03T08:01:00.000Z")]),
  ]);
  assert.equal(d.state, "waiting");
  assert.equal(d.unanswered, 3);
  assert.equal(d.last.conversationId, "conv-ccc");
});

test("computeDeck: varios mensajes entrantes de una misma conversación cuentan uno por uno", () => {
  const d = computeDeck([conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), a("2026-12-01T10:01:00.000Z"), g("2026-12-01T10:02:00.000Z")])]);
  assert.equal(d.unanswered, 3);
  assert.equal(d.last.ts, "2026-12-01T10:02:00.000Z");
});

test("computeDeck readAt: los mensajes con ts menor o igual al marcador no cuentan", () => {
  const convs = [conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), a("2026-12-01T10:01:00.000Z"), a("2026-12-01T10:02:00.000Z")])];
  assert.equal(computeDeck(convs, { readAt: at("2026-12-01T10:01:00.000Z") }).unanswered, 1, "el igual queda leído");
  const all = computeDeck(convs, { readAt: at("2026-12-01T10:02:00.000Z") });
  assert.equal(all.unanswered, 0);
  assert.equal(all.state, "idle");
});

test("computeDeck readAt: cuenta aunque el último mensaje de la conversación sea del usuario", () => {
  const d = computeDeck([conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), u("2026-12-01T10:01:00.000Z")])], { readAt: at("2026-12-01T09:00:00.000Z") });
  assert.equal(d.unanswered, 1);
  assert.equal(d.state, "waiting");
});

test("computeDeck readAt null: cuenta todos los entrantes; con marcador numérico, el mensaje sin ts nunca cuenta", () => {
  const convs = [conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), { id: "x", role: "assistant", content: "sin ts" }])];
  assert.equal(computeDeck(convs, { readAt: null }).unanswered, 2);
  assert.equal(computeDeck(convs).unanswered, 2);
  assert.equal(computeDeck(convs, { readAt: 0 }).unanswered, 1);
});

test("computeDeck readAt: last es el no leído más reciente; sin no leídos, el último entrante", () => {
  const convs = [
    conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), a("2026-12-01T10:05:00.000Z")]),
    conv("conv-bbb", [a("2026-12-01T10:03:00.000Z")]),
  ];
  assert.equal(computeDeck(convs, { readAt: at("2026-12-01T10:02:00.000Z") }).last.ts, "2026-12-01T10:05:00.000Z");
  const read = computeDeck(convs, { readAt: at("2026-12-01T11:00:00.000Z") });
  assert.equal(read.unanswered, 0);
  assert.equal(read.last.conversationId, "conv-aaa");
  assert.equal(read.last.ts, "2026-12-01T10:05:00.000Z");
});

test("computeDeck thinking: respondiendo y sin pendientes es thinking; con pendientes gana waiting", () => {
  const answered = [conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), u("2026-12-01T10:01:00.000Z")])];
  assert.equal(computeDeck(answered, { thinking: true, readAt: at("2026-12-02T00:00:00.000Z") }).state, "thinking");
  const pending = [conv("conv-aaa", [a("2026-12-01T10:00:00.000Z")])];
  assert.equal(computeDeck(pending, { thinking: true }).state, "waiting");
});

test("computeDeck: sin summary guardado usa el derivado del contenido y suggestions es siempre una lista", () => {
  const d = computeDeck([conv("conv-aaa", [{ id: "x", role: "assistant", content: "Terminé la etapa 3. Detalle largo.", ts: "2026-12-01T10:00:00.000Z" }])]);
  assert.equal(d.last.summary, "Terminé la etapa 3.");
  assert.deepEqual(d.last.suggestions, []);
});

test("deckSafe error: si el cálculo falla, state error", async () => {
  const d = await deckSafe(async () => { throw new Error("disco"); });
  assert.deepEqual(d, { version: 1, state: "error", unanswered: 0, last: null });
});

test("deckSafe readAt: acepta número, null, función sync y async; si la función falla, state error", async () => {
  const load = async () => [conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), a("2026-12-01T10:10:00.000Z")])];
  const mid = at("2026-12-01T10:05:00.000Z");
  assert.equal((await deckSafe(load, { readAt: mid })).unanswered, 1);
  assert.equal((await deckSafe(load, { readAt: null })).unanswered, 2);
  assert.equal((await deckSafe(load, { readAt: () => mid })).unanswered, 1);
  assert.equal((await deckSafe(load, { readAt: async () => mid })).unanswered, 1);
  assert.equal((await deckSafe(load, { readAt: () => { throw new Error("state"); } })).state, "error");
});

test("deckKey: cambia con state, unanswered y last.conversationId o ts, y con nada más", () => {
  const base = computeDeck([conv("conv-aaa", [a("2026-12-01T10:00:00.000Z")])]);
  const same = computeDeck([conv("conv-aaa", [a("2026-12-01T10:00:00.000Z", { content: "otro", suggestions: ["x"] })])]);
  assert.equal(deckKey(base), deckKey(same));
  assert.equal(deckKey(base), deckKey(computeDeck([conv("conv-aaa", [a("2026-12-01T10:00:00.000Z")])], { thinking: true })), "con pendientes gana waiting: misma clave");
  assert.notEqual(deckKey(base), deckKey(computeDeck([conv("conv-aaa", [a("2026-12-01T10:00:00.000Z")])], { readAt: at("2026-12-01T10:30:00.000Z") })), "al leer cambia");
  assert.notEqual(deckKey(base), deckKey(computeDeck([conv("conv-aaa", [a("2026-12-01T10:00:01.000Z")])])), "otro ts");
  assert.notEqual(deckKey(base), deckKey(computeDeck([conv("conv-bbb", [a("2026-12-01T10:00:00.000Z")])])), "otra conversación");
});

test("createDeckNotifier: emite solo cuando cambia y nunca repite lo mismo", async () => {
  let convs = [conv("conv-aaa", [a("2026-12-01T10:00:00.000Z")])];
  let thinking = false;
  let readAt = at("2026-12-01T09:00:00.000Z");
  const out = [];
  const n = createDeckNotifier({ load: async () => convs, thinking: () => thinking, readAt: () => readAt, emit: (d) => out.push(d) });
  await n.baseline();
  await n.refresh();
  await n.refresh();
  assert.equal(out.length, 0, "nada cambió desde la base");
  readAt = at("2026-12-01T10:02:00.000Z");
  await Promise.all([n.refresh(), n.refresh(), n.refresh()]);
  assert.equal(out.length, 1);
  assert.equal(out[0].state, "idle");
  thinking = true;
  await n.refresh();
  await n.refresh();
  assert.equal(out.length, 2);
  assert.equal(out[1].state, "thinking");
  convs = [conv("conv-aaa", [a("2026-12-01T10:00:00.000Z"), u("2026-12-01T10:02:00.000Z"), a("2026-12-01T10:03:00.000Z")])];
  await n.refresh();
  assert.equal(out.length, 3);
  assert.equal(out[2].state, "waiting");
  assert.equal(out[2].unanswered, 1);
  assert.equal(out[2].last.ts, "2026-12-01T10:03:00.000Z");
});

test("computeDeck: un aviso de sesión (role agent) cuenta como sin leer", () => {
  const d = computeDeck([conv("conv-aaa", [u("2026-12-01T10:00:00.000Z"), g("2026-12-01T10:01:00.000Z")])]);
  assert.equal(d.unanswered, 1);
  assert.equal(d.state, "waiting");
  assert.equal(d.last.conversationId, "conv-aaa");
  assert.equal(d.last.summary, "Aviso 2026-12-01T10:01:00.000Z.");
  assert.deepEqual(d.last.suggestions, []);
});

test("computeDeck: un aviso de sesión anterior al marcador ya no cuenta", () => {
  const d = computeDeck([conv("conv-aaa", [g("2026-12-01T10:01:00.000Z"), u("2026-12-01T10:02:00.000Z")])], { readAt: at("2026-12-01T10:03:00.000Z") });
  assert.equal(d.unanswered, 0);
  assert.equal(d.state, "idle");
  assert.equal(d.last.conversationId, "conv-aaa", "el fallback any incluye los avisos");
});

test("computeDeck: last es el más reciente entre avisos y respuestas del asistente sin leer", () => {
  const d = computeDeck([
    conv("conv-aaa", [a("2026-12-01T10:00:00.000Z")]),
    conv("conv-bbb", [g("2026-12-01T11:00:00.000Z")]),
  ]);
  assert.equal(d.unanswered, 2);
  assert.equal(d.last.conversationId, "conv-bbb");
});
