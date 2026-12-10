import "./helpers/profile.mjs";
// Detección de sesiones vivas (lib/liveness.mjs): lógica pura más los helpers de I/O con run inyectado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseSessionFile, liveSessions, livenessActions, readLiveFiles, readProcStarts } from "../lib/liveness.mjs";

const raw = (o = {}) => ({ pid: 100, sessionId: "abc-1", cwd: "C:\\w", procStart: "999", kind: "interactive", name: "Asistente  IAs", status: "busy", ...o });
const NOW = Date.parse("2026-11-27T12:00:00.000Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const entry = (o = {}) => ({ name: "Asistente IAs", lastInAt: ago(10), lastOutAt: null, closedAt: null, closedBy: null, ...o });

test("parseSessionFile: normaliza lo que importa y devuelve null si es inválido", () => {
  assert.deepEqual(parseSessionFile(raw()), { pid: 100, sessionId: "abc-1", name: "Asistente  IAs", cwd: "C:\\w", procStart: "999", status: "busy" });
  assert.equal(parseSessionFile(null), null);
  assert.equal(parseSessionFile([]), null);
  assert.equal(parseSessionFile(raw({ pid: "x" })), null);
  assert.equal(parseSessionFile(raw({ pid: -1 })), null);
  assert.equal(parseSessionFile(raw({ name: "", sessionId: "" })), null, "sin nombre ni sessionId no hay clave");
  assert.equal(parseSessionFile(raw({ name: undefined })).sessionId, "abc-1", "solo con sessionId sirve");
});

test("liveSessions: viva por nombre y por sessionId, con el nombre normalizado", () => {
  const live = liveSessions([parseSessionFile(raw())], new Map([[100, "999"]]));
  assert.ok(live.has("asistente ias"));
  assert.ok(live.has("abc-1"));
});

test("liveSessions: pid reusado (procStart distinto) o ausente da muerta", () => {
  const f = [parseSessionFile(raw())];
  assert.equal(liveSessions(f, new Map([[100, "555"]])).size, 0, "otro proceso con el mismo pid");
  assert.equal(liveSessions(f, new Map()).size, 0, "el pid ya no existe");
});

test("liveSessions: sin procStart en alguno de los dos lados, alcanza con que el pid responda", () => {
  assert.ok(liveSessions([parseSessionFile(raw({ procStart: undefined }))], new Map([[100, "999"]])).has("abc-1"));
  assert.ok(liveSessions([parseSessionFile(raw())], new Map([[100, null]])).has("abc-1"));
});

test("livenessActions: cierra la que no está viva pasada la gracia, no antes", () => {
  const live = new Set(["otra"]);
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(10) })], live, NOW), { close: ["Asistente IAs"], reopen: [] });
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(2) })], live, NOW), { close: [], reopen: [] }, "dentro de los 3 min");
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(2) })], live, NOW, { graceMs: 0 }), { close: ["Asistente IAs"], reopen: [] });
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(30), lastOutAt: ago(1) })], live, NOW), { close: [], reopen: [] }, "cuenta la actividad más reciente");
});

test("livenessActions: con seen, solo cierra las que alguna vez se vieron vivas en la carpeta", () => {
  const live = new Set();
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(10) })], live, NOW, { seen: new Set() }), { close: [], reopen: [] }, "nunca vista: solo llega por agent-reply");
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(10) })], live, NOW, { seen: new Set(["asistente ias"]) }), { close: ["Asistente IAs"], reopen: [] });
});

test("livenessActions: viva no se cierra; sin actividad registrada se cierra", () => {
  assert.deepEqual(livenessActions([entry()], new Set(["asistente ias"]), NOW), { close: [], reopen: [] });
  assert.deepEqual(livenessActions([entry({ lastInAt: null })], new Set(), NOW), { close: ["Asistente IAs"], reopen: [] });
});

test("livenessActions: cerrada a mano (usuario) nunca se reabre; auto sí al volver a estar viva", () => {
  const live = new Set(["asistente ias"]);
  assert.deepEqual(livenessActions([entry({ closedAt: ago(5), closedBy: "usuario" })], live, NOW), { close: [], reopen: [] });
  assert.deepEqual(livenessActions([entry({ closedAt: ago(5), closedBy: "auto" })], live, NOW), { close: [], reopen: ["Asistente IAs"] });
  assert.deepEqual(livenessActions([entry({ closedAt: ago(5), closedBy: "auto" })], new Set(), NOW), { close: [], reopen: [] }, "sigue muerta");
  assert.deepEqual(livenessActions([entry({ closedAt: ago(500), closedBy: "auto" })], new Set(), NOW), { close: [], reopen: [] }, "una cerrada no se vuelve a cerrar");
});

test("readLiveFiles: lee los json y tolera rotos, a medio escribir y otros archivos", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "asis-live-"));
  writeFileSync(path.join(dir, "100.json"), JSON.stringify(raw()));
  writeFileSync(path.join(dir, "101.json"), '{"pid":101,"sessio');
  writeFileSync(path.join(dir, "102.json"), "[]");
  writeFileSync(path.join(dir, "nota.txt"), "no soy json");
  const files = readLiveFiles(dir);
  assert.equal(files.length, 1);
  assert.equal(files[0].pid, 100);
  assert.equal(readLiveFiles(path.join(dir, "no-existe")), null, "carpeta ausente: null, no [] (ante la duda no cierra)");
});

test("readProcStarts: una sola llamada, parsea la salida e ignora la basura", async () => {
  const calls = [];
  const run = async (cmd, args) => { calls.push([cmd, args]); return "100 134402975252163439\r\nbasura sin formato\r\n\r\n200 134402975252163999\r\nx y\r\n"; };
  const m = await readProcStarts([100, 200, 300], { run, platform: "win32" });
  assert.equal(calls.length, 1);
  assert.match(calls[0][1].join(" "), /100,200,300/);
  assert.equal(m.get(100), "134402975252163439");
  assert.equal(m.get(200), "134402975252163999");
  assert.equal(m.has(300), false, "un pid sin proceso no aparece");
  assert.equal(m.size, 2);
});

test("readProcStarts: si run falla devuelve null (no cierra nada) y sin pids no corre nada", async () => {
  assert.equal(await readProcStarts([1], { run: async () => { throw new Error("sin powershell"); }, platform: "win32" }), null);
  let n = 0;
  const m = await readProcStarts([], { run: async () => { n++; return ""; }, platform: "win32" });
  assert.equal(m.size, 0);
  assert.equal(n, 0);
});

test("readProcStarts: fuera de Windows usa kill(pid, 0) con procStart null", async () => {
  const m = await readProcStarts([process.pid, 2 ** 22 + 12345], { platform: "linux" });
  assert.equal(m.has(process.pid), true);
  assert.equal(m.get(process.pid), null);
  assert.equal(m.has(2 ** 22 + 12345), false);
});

test("bug 4: una sesión nunca vista viva que lleva más de 12 h callada y sin proceso también se cierra sola", () => {
  const live = new Set();
  const seen = new Set();
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(60 * 13) })], live, NOW, { seen }), { close: ["Asistente IAs"], reopen: [] });
  // más reciente que el umbral: sigue como estaba (puede ser una sesión que solo contesta por HTTP)
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(60 * 11) })], live, NOW, { seen }), { close: [], reopen: [] });
  // sin ninguna fecha de actividad no hay cómo saber su edad: no se cierra
  assert.deepEqual(livenessActions([entry({ lastInAt: null })], live, NOW, { seen }), { close: [], reopen: [] });
  // viva: nunca
  assert.deepEqual(livenessActions([entry({ lastInAt: ago(60 * 13) })], new Set(["asistente ias"]), NOW, { seen }), { close: [], reopen: [] });
});

test("livenessActions: pedido a un nombre que nunca existió (sin respuesta, sin transcript, sin archivo) se cierra a los 10 min", () => {
  const phantom = (min) => entry({ name: "VelaHair [8f2022]", lastInAt: null, lastOutAt: ago(min) });
  const seen = new Set(), activity = {};
  assert.deepEqual(livenessActions([phantom(9)], new Set(), NOW, { seen, activity }), { close: [], reopen: [] }, "dentro de los 10 min");
  assert.deepEqual(livenessActions([phantom(11)], new Set(), NOW, { seen, activity }), { close: ["VelaHair [8f2022]"], reopen: [] });
  assert.deepEqual(livenessActions([phantom(600)], new Set(), NOW, { seen }), { close: [], reopen: [] }, "sin dato de transcripts no se arriesga (queda la regla de 12 h)");
  assert.deepEqual(livenessActions([phantom(11)], new Set(["vela hair [8f2022]"]), NOW, { seen, activity }), { close: ["VelaHair [8f2022]"], reopen: [] }, "otro nombre vivo no la salva");
});

test("livenessActions: nunca vista pero con transcript: cierra si el proceso no está y el transcript lleva callado más que la gracia", () => {
  const e = entry({ name: "velahair-0912", lastInAt: ago(30), lastOutAt: ago(60) });
  const act = (min) => ({ "velahair-0912": { mtimeMs: NOW - min * 60000, pendingTool: null } });
  assert.deepEqual(livenessActions([e], new Set(), NOW, { seen: new Set(), activity: act(30) }), { close: ["velahair-0912"], reopen: [] });
  assert.deepEqual(livenessActions([e], new Set(), NOW, { seen: new Set(), activity: act(1) }), { close: [], reopen: [] }, "el transcript se movió hace 1 min");
  assert.deepEqual(livenessActions([e], new Set(["velahair-0912"]), NOW, { seen: new Set(), activity: act(300) }), { close: [], reopen: [] }, "viva pero quieta: no se cierra");
});

test("livenessActions: la sesión sin nombre '(8 hex)' está viva si algún sessionId vivo empieza así", () => {
  const e = entry({ name: "codebypittana-asistente (f4773924)", lastInAt: ago(60 * 20), lastOutAt: null });
  const live = new Set(["f4773924-5807-4118-82f2-2ec3bde96818"]);
  assert.deepEqual(livenessActions([e], live, NOW, { seen: new Set(), activity: {} }), { close: [], reopen: [] });
  assert.deepEqual(livenessActions([e], new Set(), NOW, { seen: new Set(), activity: {} }), { close: ["codebypittana-asistente (f4773924)"], reopen: [] }, "13 h callada y sin proceso: cierra");
  const closed = entry({ name: e.name, closedAt: ago(5), closedBy: "auto" });
  assert.deepEqual(livenessActions([closed], live, NOW), { close: [], reopen: [e.name] });
});
