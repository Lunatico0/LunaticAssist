import "./helpers/profile.mjs";
// Nueva sesión (SESIONES-UI.md sección 5): modelo y esfuerzo validados, nombre con sufijo -2, -3 si ya
// existe, y cerrar y reabrir respetando closedBy. Lógica pura de lib/opensession.mjs y lib/sessions.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseOpenRequest } from "../lib/opensession.mjs";
import { uniqueSessionName, applySessionEvent, listSessions, EMPTY_SESSIONS } from "../lib/sessions.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (h) => `2026-12-12T${String(h).padStart(2, "0")}:00:00.000Z`;

test("uniqueSessionName: sin choque queda igual, con choque suma -2, -3 (sin mirar mayúsculas)", () => {
  assert.equal(uniqueSessionName("acme", []), "acme");
  assert.equal(uniqueSessionName("acme", ["otra"]), "acme");
  assert.equal(uniqueSessionName("acme", ["acme"]), "acme-2");
  assert.equal(uniqueSessionName("acme", ["acme", "acme-2"]), "acme-3");
  assert.equal(uniqueSessionName("Acme", ["acme"]), "Acme-2", "misma clave que el registro");
  assert.equal(uniqueSessionName("acme", ["acme", "acme-3"]), "acme-2", "rellena el hueco");
  assert.equal(uniqueSessionName("  acme  ", ["acme"]), "acme-2");
});

test("parseOpenRequest: project y text obligatorios, modelo y esfuerzo de lista cerrada", () => {
  assert.deepEqual(parseOpenRequest({ project: " Acme ", text: " Hacé algo " }), { ok: true, project: "Acme", text: "Hacé algo", model: null, effort: null });
  assert.deepEqual(parseOpenRequest({ project: "Acme", text: "x", model: "opus", effort: "high" }), { ok: true, project: "Acme", text: "x", model: "opus", effort: "high" });
  assert.equal(parseOpenRequest({ project: "Acme" }).ok, false);
  assert.equal(parseOpenRequest({ text: "x" }).ok, false);
  assert.match(parseOpenRequest({ project: "Acme", text: "x", model: "gpt" }).error, /model/);
  assert.match(parseOpenRequest({ project: "Acme", text: "x", effort: "extremo" }).error, /effort/);
  assert.equal(parseOpenRequest(null).ok, false);
  assert.equal(parseOpenRequest({ project: "Acme", text: "x", model: "" }).model, null, "vacío es sin elegir");
});

test("cerrar y reabrir respetan closedBy; la actividad nueva la reabre sola", () => {
  let idx = applySessionEvent(EMPTY_SESSIONS, { type: "open", name: "acme", openedBy: "usuario", at: at(8) });
  idx = applySessionEvent(idx, { type: "close", name: "acme", by: "usuario", at: at(9) });
  let e = listSessions(idx, null, new Date(at(10)))[0];
  assert.equal(e.state, "cerrada");
  assert.equal(e.closedBy, "usuario");
  // Cerrada sola (liveness): queda como "auto".
  idx = applySessionEvent(idx, { type: "reopen", name: "acme", at: at(10) });
  e = listSessions(idx, null, new Date(at(10)))[0];
  assert.equal(e.closedAt, null);
  assert.equal(e.closedBy, null);
  idx = applySessionEvent(idx, { type: "close", name: "acme", by: "auto", at: at(11) });
  assert.equal(listSessions(idx, null, new Date(at(12)))[0].closedBy, "auto");
  // Actividad posterior: se reabre sola y borra quién la cerró.
  idx = applySessionEvent(idx, { type: "in", name: "acme", summary: "Volví", at: at(13) });
  e = listSessions(idx, null, new Date(at(13)))[0];
  assert.equal(e.closedAt, null);
  assert.equal(e.closedBy, null);
  assert.equal(e.state, "respondió");
  // Una actividad más vieja que el cierre no la reabre.
  idx = applySessionEvent(idx, { type: "close", name: "acme", by: "usuario", at: at(14) });
  idx = applySessionEvent(idx, { type: "in", name: "acme", summary: "viejo", at: at(12) });
  assert.equal(listSessions(idx, null, new Date(at(15)))[0].state, "cerrada");
});

test("el registro guarda modelo y esfuerzo de la sesión abierta", () => {
  const idx = applySessionEvent(EMPTY_SESSIONS, { type: "open", name: "acme", openedBy: "usuario", model: "opus", effort: "high", at: at(8) });
  const e = listSessions(idx, null, new Date(at(9)))[0];
  assert.equal(e.model, "opus");
  assert.equal(e.effort, "high");
  const bad = applySessionEvent(EMPTY_SESSIONS, { type: "open", name: "x", openedBy: "usuario", model: "gpt", at: at(8) });
  assert.equal(listSessions(bad, null, new Date(at(9)))[0].model, null, "un modelo fuera de la lista no se guarda");
});

test("server: POST /api/sessions/open rechaza un modelo o esfuerzo inválido con 400", { timeout: 30000 }, async () => {
  const port = 4598;
  const data = mkdtempSync(path.join(tmpdir(), "asis-open-"));
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ active: true, workdays: [0, 1, 2, 3, 4, 5, 6] }));
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1" }, stdio: "ignore", windowsHide: true,
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await new Promise((r) => setTimeout(r, 150)); }
    const post = (body) => fetch(`${base}/api/sessions/open`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const bad = await post({ project: "Acme", text: "x", model: "gpt" });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /model/);
    const bad2 = await post({ project: "Acme", text: "x", effort: "extremo" });
    assert.equal(bad2.status, 400);
    assert.match((await bad2.json()).error, /effort/);
    assert.equal((await post({ project: "Acme" })).status, 400);
    // Traer su terminal por nombre de sesión (no hace falta un ítem de la cola); en el server de prueba no abre nada.
    const f = await fetch(`${base}/api/sessions/acme/focus`, { method: "POST" });
    assert.equal(f.status, 200);
    assert.equal((await f.json()).skipped, true);
    assert.equal((await fetch(`${base}/api/sessions/${"x".repeat(101)}/focus`, { method: "POST" })).status, 400);
  } finally {
    server.kill();
  }
});

test("el registro guarda cuándo se abrió la sesión (openedAt)", () => {
  const idx = applySessionEvent(EMPTY_SESSIONS, { type: "open", name: "acme", openedBy: "usuario", at: at(8) });
  assert.equal(listSessions(idx, null, new Date(at(9)))[0].openedAt, at(8));
});
