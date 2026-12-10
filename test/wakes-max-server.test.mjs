import "./helpers/profile.mjs";
// Bug 3: con modo ahorro el tope de despertares baja a la mitad (backgroundSettings); la UI tiene que
// mostrar ese tope real, no el configurado. Transcripts aislados en una carpeta temporal vacía.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withServer(port, settings, fn) {
  const data = mkdtempSync(path.join(tmpdir(), "asis-wakemax-"));
  const empty = mkdtempSync(path.join(tmpdir(), "asis-wakemax-tx-"));
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ active: true, workdays: [0, 1, 2, 3, 4, 5, 6], liveChat: false, ...settings }));
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1", ASISTENTE_TRANSCRIPTS: empty, ASISTENTE_CLAUDE_PROJECTS: empty }, stdio: "ignore", windowsHide: true,
  });
  const exited = new Promise((r) => server.on("exit", r));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await sleep(150); }
    await fn(base);
  } finally { server.kill(); await exited; }
}

test("server: con modo ahorro prendido /api/status y /api/closing/summary muestran el tope real (la mitad)", { timeout: 40000 }, async () => {
  await withServer(4695, { autoWakeDailyMax: 75, savingMode: "always" }, async (base) => {
    const st = await (await fetch(`${base}/api/status`)).json();
    assert.equal(st.wakes.max, 37);
    const sum = await (await fetch(`${base}/api/closing/summary`)).json();
    assert.equal(sum.wakes.max, 37);
  });
});

test("server: sin modo ahorro el tope es el configurado", { timeout: 40000 }, async () => {
  await withServer(4696, { autoWakeDailyMax: 75, savingMode: "never" }, async (base) => {
    const st = await (await fetch(`${base}/api/status`)).json();
    assert.equal(st.wakes.max, 75);
  });
});
