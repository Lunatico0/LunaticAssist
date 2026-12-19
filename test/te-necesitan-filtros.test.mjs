import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isMeetingChange, isEmptyNovedad, noticeText, addNotices, pendingNotices, dropNotices, noticesLine } from "../lib/meetchange.mjs";
import { stuckCheck, resolvedStuckIds } from "../lib/stuck.mjs";
import { Extractor } from "../lib/transcripts.mjs";
import { splitMail } from "../lib/sync.mjs";
import { buildTurnPrompt } from "../lib/chat.mjs";

const NOW = new Date("2026-12-19T15:00:00.000Z");
const ago = (min) => new Date(NOW.getTime() - min * 60000).toISOString();

// ---------- (a) sesiones ----------
test("stuckCheck: una sesión que terminó su turno no está trabada", () => {
  const entry = { name: "demo", lastOutAt: ago(120), lastInAt: null };
  const base = { now: NOW, transcriptMs: NOW.getTime() - 90 * 60000, folderMs: NOW.getTime() - 90 * 60000 };
  assert.equal(stuckCheck(entry, base).stuck, true, "sin la marca, sigue trabada");
  const r = stuckCheck(entry, { ...base, finished: true });
  assert.equal(r.stuck, false);
  assert.match(r.why, /termin/);
  assert.equal(stuckCheck(entry, { ...base, finished: true, pendingTool: { name: "Bash" } }).stuck, true, "con un permiso pendiente sí");
});

test("Extractor.finished: end_turn sin herramientas abiertas; un tool_use nuevo lo anula", () => {
  const ex = new Extractor();
  ex.feed({ type: "assistant", message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "Bash" }] } });
  assert.equal(ex.finished(), false);
  ex.feed({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } });
  ex.feed({ type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "listo" }] } });
  assert.equal(ex.finished(), true);
  ex.feed({ type: "assistant", message: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t2", name: "Edit" }] } });
  assert.equal(ex.finished(), false);
});

test("resolvedStuckIds: cierra la tarjeta si la sesión contestó o se cerró; deja la que sigue esperando", () => {
  const card = (id, from, createdAt) => ({ id, kind: "stuck", status: "open", from, createdAt });
  const queue = { items: [card("a", "uno", ago(60)), card("b", "dos", ago(60)), card("c", "tres", ago(60)), { ...card("d", "uno", ago(60)), status: "resolved" }] };
  const sessions = [
    { name: "Uno", lastOutAt: ago(120), lastInAt: ago(10) },
    { name: "dos", lastOutAt: ago(120), lastInAt: null },
    { name: "tres", lastOutAt: ago(120), lastInAt: null, closedAt: ago(5) },
  ];
  assert.deepEqual(resolvedStuckIds(queue, sessions).sort(), ["a", "c"]);
});

test("stuckTick: cierra las resueltas y pasa finished (código del server)", () => {
  const src = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  assert.match(src, /resolvedStuckIds\(q, sessions\)/);
  assert.match(src, /finished: Boolean\(act && act\.finished\)/);
});

// ---------- (b) novedades vacías ----------
test("isEmptyNovedad: imagen suelta, texto vacío o solo un nombre", () => {
  assert.equal(isEmptyNovedad({ source: "teams", sender: "Ana Torres", text: "" }), true);
  assert.equal(isEmptyNovedad({ source: "teams", sender: "Ana Torres", text: "(image)" }), true);
  assert.equal(isEmptyNovedad({ source: "teams", sender: "Ana Torres", text: "Ana Torres sent an image" }), true);
  assert.equal(isEmptyNovedad({ source: "teams", sender: "Ana Torres", text: "Ana Torres" }), true);
  assert.equal(isEmptyNovedad({ source: "teams", sender: "X", text: "Beto Ruiz" }), true, "un nombre suelto");
  assert.equal(isEmptyNovedad({ source: "teams", sender: "Ana Torres", text: "¿Podés mirar el build?" }), false);
  assert.equal(isEmptyNovedad({ source: "teams", sender: "Ana Torres", text: "Dale" }), false, "una palabra corta es un mensaje");
  assert.equal(isEmptyNovedad({ source: "teams", kind: "calendar", text: "" }), false, "el calendario tiene su flujo");
});

// ---------- (c) cambios de reunión ----------
test("isMeetingChange: movidas, canceladas, otro horario e invitaciones actualizadas", () => {
  for (const subject of ["Canceled: Daily 10:00", "Cancelada: Revisión semanal", "Updated invitation: Planning", "Invitación actualizada: Demo con el cliente", "Rescheduled: Retro"]) {
    assert.equal(isMeetingChange({ subject }), true, subject);
  }
  assert.equal(isMeetingChange({ title: "Ana Torres", body: "Se movió la reunión de hoy a las 16" }), true);
  assert.equal(isMeetingChange({ title: "Ana Torres", body: "The meeting has been rescheduled to 4 PM" }), true);
  assert.equal(isMeetingChange({ title: "Ana Torres", body: "Nuevo horario para la daily: 10:30" }), true);
});

test("isMeetingChange: un mensaje común no es un cambio de reunión", () => {
  assert.equal(isMeetingChange({ title: "Ana Torres", body: "¿Podés mirar el build?" }), false);
  assert.equal(isMeetingChange({ subject: "Factura de diciembre", text: "Adjunto la factura" }), false);
  assert.equal(isMeetingChange({ title: "Ana Torres", body: "Cancelé el pedido del hosting" }), false, "cancelar algo que no es una reunión");
  assert.equal(isMeetingChange(null), false);
});

test("noticeText: quién y de qué reunión, en una línea", () => {
  assert.equal(noticeText({ sender: "Ana Torres", subject: "Canceled: Daily 10:00", text: "" }), "Ana Torres: Canceled: Daily 10:00");
  assert.ok(noticeText({ sender: "A", subject: "x".repeat(400) }).length <= 200);
});

test("avisos: se suman sin repetir, esperan al turno y se sacan cuando el modelo los recibió", () => {
  let st = addNotices({ otra: 1 }, [{ id: "mail-1", text: "Ana: Canceled: Daily" }, { id: "mail-1", text: "repetido" }, { id: "nov-2", text: "Beto: movió la demo" }], NOW);
  assert.equal(st.otra, 1, "no pisa el resto del estado");
  assert.deepEqual(pendingNotices(st, NOW).map((x) => x.id), ["mail-1", "nov-2"]);
  assert.deepEqual(pendingNotices(addNotices(st, [{ id: "old", text: "viejo", at: ago(60 * 24 * 4) }], NOW), NOW).map((x) => x.id), ["mail-1", "nov-2"], "uno de hace 4 días se descarta");
  st = dropNotices(st, ["mail-1"]);
  assert.deepEqual(pendingNotices(st, NOW).map((x) => x.id), ["nov-2"]);
  assert.equal(noticesLine([], "Patricio"), "");
});

test("buildTurnPrompt: lleva los avisos de reuniones como una línea para el asistente", () => {
  const p = buildTurnPrompt({ now: NOW, convId: "c1", text: "hola", notices: [{ id: "m", text: "Ana Torres: Canceled: Daily 10:00" }] });
  assert.match(p, /Cambios de reuniones/);
  assert.match(p, /- Ana Torres: Canceled: Daily 10:00/);
  assert.doesNotMatch(buildTurnPrompt({ now: NOW, convId: "c1", text: "hola" }), /Cambios de reuniones/);
});

test("splitMail: un mail de cambio de reunión no es tarjeta y queda como aviso", () => {
  const out = splitMail({ mails: [
    { id: "1", from: "Ana Torres", subject: "Canceled: Daily 10:00", text: "La daily se canceló", direct: true, date: "2026-12-19T12:00:00Z" },
    { id: "2", from: "Beto Ruiz", subject: "Presupuesto", text: "Necesito tu OK", direct: true },
  ] });
  assert.deepEqual(out.mails.map((m) => m.id), ["mail-2"]);
  assert.equal(out.meetingChanges.length, 1);
  assert.equal(out.meetingChanges[0].id, "mail-1");
  assert.match(out.meetingChanges[0].text, /Ana Torres: Canceled: Daily/);
  assert.ok(out.discarded.includes("1"));
});

test("onNovedad y sendChat usan los filtros (código del server)", () => {
  const srv = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  assert.match(srv, /isMeetingChange\(\{ title: n\.title/);
  assert.match(srv, /if \(quiet\) item\.seen = true/);
  assert.match(srv, /if \(!quiet\) notifyWidget/);
  const chat = readFileSync(new URL("../lib/chat.mjs", import.meta.url), "utf8");
  assert.match(chat, /pendingNotices\(stateNow, now\)/);
  assert.match(chat, /dropNotices\(s, told\)/);
});
