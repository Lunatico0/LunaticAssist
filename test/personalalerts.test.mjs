import "./helpers/profile.mjs";
// Avisos del calendario personal con condición (lib/personalalerts.mjs): lógica pura, acciones y el tick del server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeCondition, conditionText, checkCondition, nextWorkday, dueConditionalAlerts, postponeEvent, alertKey } from "../lib/personalalerts.mjs";
import { makeEvent, updateEvent, validatePersonal, toCalendarEvents } from "../lib/personal.mjs";
import { validateAction, applyPersonal } from "../lib/actions.mjs";

const COND = { type: "weeklyUsageBelow", value: 85 };
const usage = (pct, resetsAt = "2026-12-12T07:00:00.000Z") => ({ windows: { seven_day: { pct, resetsAt } } });
const NOW = new Date("2026-12-09T13:00:00Z"); // mié 10:00 AR

test("normalizeCondition: weeklyUsageBelow con valor de 1 a 100; vacío es sin condición; lo demás tira Error", () => {
  assert.deepEqual(normalizeCondition(COND), COND);
  assert.deepEqual(normalizeCondition({ type: "weeklyUsageBelow", value: "70" }), { type: "weeklyUsageBelow", value: 70 });
  assert.equal(normalizeCondition(null), null);
  assert.equal(normalizeCondition(undefined), null);
  assert.equal(normalizeCondition(""), null);
  for (const bad of [{ type: "otra", value: 1 }, { type: "weeklyUsageBelow", value: 0 }, { type: "weeklyUsageBelow", value: 101 }, { type: "weeklyUsageBelow" }, { type: "weeklyUsageBelow", value: true }, [], "x"]) {
    assert.throws(() => normalizeCondition(bad), `rechaza ${JSON.stringify(bad)}`);
  }
  assert.equal(conditionText(COND), "Avisa solo si el uso semanal está por debajo de 85 %");
  assert.equal(conditionText(null), "");
});

test("checkCondition: se cumple con el uso por debajo; 85 justo no; semanal reiniciada cuenta 0; sin dato avisa igual", () => {
  assert.deepEqual(checkCondition(COND, usage(60), NOW), { met: true, pct: 60, reason: null });
  const no = checkCondition(COND, usage(85), NOW);
  assert.equal(no.met, false);
  assert.match(no.reason, /uso semanal 85 %, no está por debajo de 85 %/);
  assert.equal(checkCondition(COND, usage(97, "2026-12-09T07:00:00.000Z"), NOW).met, true, "ya se reinició: 0 %");
  assert.deepEqual(checkCondition(COND, null, NOW), { met: true, pct: null, reason: null });
  assert.equal(checkCondition(null, usage(99), NOW).met, true);
});

test("nextWorkday: salta el fin de semana según los días hábiles", () => {
  assert.equal(nextWorkday("2026-12-09", [1, 2, 3, 4, 5]), "2026-12-10");
  assert.equal(nextWorkday("2026-12-11", [1, 2, 3, 4, 5]), "2026-12-14", "vie a lun");
  assert.equal(nextWorkday("2026-12-11", [1, 3]), "2026-12-14");
  assert.equal(nextWorkday("2026-12-14", [1]), "2026-12-21", "un solo día hábil: la semana siguiente");
});

const mk = (extra = {}) => makeEvent({ title: "Correr", start: "2026-12-09T10:00", end: "2026-12-09T11:00", ...extra }, { id: "p1", now: new Date("2026-12-01T12:00:00Z") });

test("postponeEvent: pasa al siguiente día hábil a la misma hora y deja registro con el motivo", () => {
  const ev = mk({ condition: COND });
  assert.deepEqual(ev.condition, COND);
  const doc = { version: 1, events: [ev] };
  const r = postponeEvent(doc, "p1", { reason: "uso semanal 90 %, no está por debajo de 85 %", pct: 90, workdays: [1, 2, 3, 4, 5], now: NOW });
  assert.equal(r.after.start, "2026-12-10T13:00:00.000Z", "jue 10:00 AR");
  assert.equal(r.after.end, "2026-12-10T14:00:00.000Z", "misma duración");
  assert.equal(r.after.postponed.length, 1);
  assert.deepEqual(r.after.postponed[0], { at: NOW.toISOString(), from: ev.start, to: r.after.start, reason: "uso semanal 90 %, no está por debajo de 85 %", weeklyPct: 90 });
  assert.deepEqual(r.after.condition, COND, "la condición queda");
  assert.equal(doc.events[0].start, ev.start, "no muta");
  assert.equal(validatePersonal(r.doc).ok, true);
  // Un viernes pasa al lunes; y un segundo aplazamiento suma al registro.
  const fri = mk({ condition: COND, start: "2026-12-11T10:00", end: "2026-12-11T11:00" });
  const f = postponeEvent({ version: 1, events: [fri] }, "p1", { reason: "x", workdays: [1, 2, 3, 4, 5], now: new Date("2026-12-11T13:00:00Z") });
  assert.equal(f.after.start, "2026-12-14T13:00:00.000Z");
  const again = postponeEvent(f.doc, "p1", { reason: "y", workdays: [1, 2, 3, 4, 5], now: new Date("2026-12-14T13:00:00Z") });
  assert.equal(again.after.postponed.length, 2);
  assert.equal(again.after.start, "2026-12-15T13:00:00.000Z");
  assert.throws(() => postponeEvent(doc, "nada", { reason: "x", now: NOW }), /No existe/);
});

test("postponeEvent: un evento viejo nunca se reagenda a una fecha pasada", () => {
  const old = mk({ condition: COND, start: "2026-12-01T10:00", end: "2026-12-01T11:00" });
  const r = postponeEvent({ version: 1, events: [old] }, "p1", { reason: "x", workdays: [1, 2, 3, 4, 5], now: NOW });
  assert.equal(r.after.start, "2026-12-10T13:00:00.000Z");
});

test("dueConditionalAlerts: solo con condición, empezados, sin terminar, sin aviso hecho y que no sean de foco", () => {
  const live = mk({ condition: COND, start: "2026-12-09T09:30", end: "2026-12-09T11:00" });
  const doc = { version: 1, events: [
    live,
    { ...mk({ condition: COND, start: "2026-12-09T11:00", end: "2026-12-09T12:00" }), id: "futuro" },
    { ...mk({ condition: COND, start: "2026-12-09T08:00", end: "2026-12-09T09:00" }), id: "pasado" },
    { ...mk({ start: "2026-12-09T09:30", end: "2026-12-09T11:00" }), id: "sin-cond" },
    { ...mk({ condition: COND, focus: true, start: "2026-12-09T09:30", end: "2026-12-09T11:00" }), id: "foco" },
  ] };
  assert.deepEqual(dueConditionalAlerts(doc, NOW, new Set()).map((e) => e.id), ["p1"]);
  assert.deepEqual(dueConditionalAlerts(doc, NOW, new Set([alertKey(live)])), [], "ya avisado");
});

test("eventos personales: condition en makeEvent, updateEvent (null la saca), validatePersonal y toCalendarEvents", () => {
  assert.equal("condition" in mk(), false);
  assert.throws(() => mk({ condition: { type: "weeklyUsageBelow", value: 500 } }), /1 a 100/);
  const ev = mk();
  const withC = updateEvent({ version: 1, events: [ev] }, "p1", { condition: COND });
  assert.deepEqual(withC.after.condition, COND);
  const without = updateEvent(withC.doc, "p1", { condition: null });
  assert.equal("condition" in without.after, false);
  assert.equal(validatePersonal({ version: 1, events: [{ ...ev, condition: { type: "x", value: 1 } }] }).ok, false);
  assert.equal(validatePersonal({ version: 1, events: [{ ...ev, condition: COND, postponed: [] }] }).ok, true);
  assert.deepEqual(toCalendarEvents({ version: 1, events: [withC.after] })[0].condition, COND);
});

test("acciones personal.add y personal.update aceptan condition, la validan y el deshacer la devuelve", () => {
  assert.equal(validateAction({ type: "personal.add", title: "Gym", start: "2026-12-09T19:00", end: "2026-12-09T20:00", condition: COND }).ok, true);
  assert.equal(validateAction({ type: "personal.add", title: "Gym", start: "2026-12-09T19:00", end: "2026-12-09T20:00", condition: { type: "otra", value: 1 } }).ok, false);
  assert.equal(validateAction({ type: "personal.update", id: "p1", condition: COND }).ok, true, "solo condition ya es un cambio");
  assert.equal(validateAction({ type: "personal.update", id: "p1", condition: null }).ok, true);
  assert.equal(validateAction({ type: "personal.update", id: "p1", condition: { type: "weeklyUsageBelow", value: 0 } }).ok, false);
  const added = applyPersonal({ version: 1, events: [] }, { type: "personal.add", title: "Gym", start: "2026-12-09T19:00", end: "2026-12-09T20:00", condition: COND }, { newId: "g1" });
  assert.deepEqual(added.event.condition, COND);
  const upd = applyPersonal(added.doc, { type: "personal.update", id: "g1", condition: null }, {});
  assert.equal("condition" in upd.event, false);
  assert.deepEqual(upd.undo.condition, COND, "el deshacer devuelve la condición");
  const back = applyPersonal(upd.doc, upd.undo, {});
  assert.deepEqual(back.event.condition, COND);
});

// ---------- el tick del server ----------
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString();

test("server: el tick avisa si se cumple la condición y reagenda (con registro) si no", { timeout: 40000 }, async () => {
  const data = mkdtempSync(path.join(tmpdir(), "asis-personal-alerts-"));
  const now = Date.now();
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ active: true, workdays: [0, 1, 2, 3, 4, 5, 6], liveChat: false, widget: false }));
  writeFileSync(path.join(data, "state.json"), JSON.stringify({ usage: { status: "allowed", at: iso(now - 60000), windows: {
    five_hour: { pct: 10, resetsAt: iso(now + 2 * 3600000), at: iso(now - 60000) },
    seven_day: { pct: 90, resetsAt: iso(now + 3 * 86400000), at: iso(now - 60000) },
  } } }));
  const ev = (id, value) => ({ id, title: id, start: iso(now - 60000), end: iso(now + 3600000), notes: "", createdBy: "user", createdAt: iso(now - 86400000), updatedAt: iso(now - 86400000), condition: { type: "weeklyUsageBelow", value } });
  writeFileSync(path.join(data, "personal.json"), JSON.stringify({ version: 1, events: [ev("cumple", 95), ev("no-cumple", 85)] }));
  const env = { ...process.env, ASISTENTE_PORT: "4736", ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1", ASISTENTE_SCHEDULER: "1", ASISTENTE_FAKE_CLAUDE: process.execPath };
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], { env, stdio: "ignore", windowsHide: true });
  try {
    const read = (name) => (existsSync(path.join(data, name)) ? JSON.parse(readFileSync(path.join(data, name), "utf8")) : null);
    let doc = null;
    for (let i = 0; i < 80; i++) { doc = read("personal.json"); if (doc && doc.events.find((e) => e.id === "no-cumple").postponed) break; await sleep(150); }
    const moved = doc.events.find((e) => e.id === "no-cumple");
    assert.ok(moved.postponed && moved.postponed.length === 1, "quedó el registro de que se pospuso");
    assert.match(moved.postponed[0].reason, /uso semanal 90 %, no está por debajo de 85 %/);
    assert.ok(Date.parse(moved.start) > now + 20 * 3600000 && Date.parse(moved.start) < now + 28 * 3600000, "al día siguiente a la misma hora");
    assert.equal(Date.parse(moved.end) - Date.parse(moved.start), 3660000, "misma duración");
    const ok = doc.events.find((e) => e.id === "cumple");
    assert.equal(ok.postponed, undefined, "el que cumple no se mueve");
    let st = null;
    for (let i = 0; i < 40; i++) { st = read("state.json"); if (st && st.personalAlerted && st.personalAlerted.length) break; await sleep(100); }
    assert.deepEqual(st.personalAlerted, [`cumple@${ok.start}`], "el aviso del que cumple quedó hecho");
  } finally {
    server.kill();
  }
});
