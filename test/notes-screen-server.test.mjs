import "./helpers/profile.mjs";
// Pantalla Notas, lado server: note.add con source, borrar con Deshacer y plan.add desde la UI.
// Server de prueba en otro puerto y con un data dir temporal (nunca data/ real).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function withServer(port, fn) {
  const data = mkdtempSync(path.join(tmpdir(), "asis-notes-screen-"));
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1" }, stdio: "ignore", windowsHide: true,
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await new Promise((r) => setTimeout(r, 150)); }
    await fn(base, data);
  } finally { server.kill(); }
}
const post = (base, p, body) => fetch(`${base}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("POST /api/actions: note.add guarda source y devuelve la nota; un source inválido da 400", { timeout: 30000 }, async () => {
  await withServer(4770, async (base, data) => {
    let r = await post(base, "/api/actions", { action: { type: "note.add", text: "Desde Notas", project: "VelaHair", source: "notas" } });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.note.source, "notas");
    assert.equal(j.note.project, "VelaHair");
    assert.ok(j.note.id);
    const saved = JSON.parse(readFileSync(path.join(data, "notes.json"), "utf8"));
    assert.equal(saved.notes[0].source, "notas");
    r = await post(base, "/api/actions", { action: { type: "note.add", text: "x", source: "otro" } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /source/);
  });
});

test("DELETE /api/notes/:id devuelve undoId y deshacer restaura la nota idéntica", { timeout: 30000 }, async () => {
  await withServer(4771, async (base) => {
    const added = await (await post(base, "/api/actions", { action: { type: "note.add", text: "Para borrar", project: "Kiosko", source: "widget" } })).json();
    const before = await (await fetch(`${base}/api/notes`)).json();
    let r = await fetch(`${base}/api/notes/${added.note.id}`, { method: "DELETE" });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.ok(j.undoId, "trae el id para deshacer");
    assert.deepEqual((await (await fetch(`${base}/api/notes`)).json()).notes, []);
    r = await post(base, `/api/actions/${j.undoId}/undo`, {});
    assert.equal(r.status, 200);
    assert.deepEqual(await (await fetch(`${base}/api/notes`)).json(), before);
    r = await fetch(`${base}/api/notes/n-inexistente`, { method: "DELETE" });
    assert.equal(r.status, 404);
  });
});

test("POST /api/actions: plan.add se puede pedir desde la pantalla (pasar al plan) y se deshace", { timeout: 30000 }, async () => {
  await withServer(4772, async (base, data) => {
    const r = await post(base, "/api/actions", { action: { type: "plan.add", date: "2026-12-14", text: "VelaHair: algo" } });
    assert.equal(r.status, 200);
    const j = await r.json();
    const plan = JSON.parse(readFileSync(path.join(data, "plan.json"), "utf8"));
    assert.equal(plan.days["2026-12-14"].length, 1);
    assert.ok(j.undoId);
    assert.equal((await post(base, `/api/actions/${j.undoId}/undo`, {})).status, 200);
  });
});
