import "./helpers/profile.mjs";
// GET /api/spend: gasto de los transcripts de Claude Code, con la carpeta apuntada por
// ASISTENTE_CLAUDE_PROJECTS (solo en un server de test).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("server: GET /api/spend suma el gasto de hoy y de la semana por sesión", { timeout: 30000 }, async () => {
  const port = 4694;
  const data = mkdtempSync(path.join(tmpdir(), "asis-spend-"));
  const projects = mkdtempSync(path.join(tmpdir(), "asis-spend-proj-"));
  const folder = path.join(projects, "E--Work-proj");
  mkdirSync(folder);
  const at = new Date().toISOString();
  const line = (o) => JSON.stringify(o);
  writeFileSync(path.join(folder, "sess-1.jsonl"), [
    line({ type: "custom-title", customTitle: "mi-sesion", cwd: "E:/Work/proj" }),
    line({ type: "assistant", timestamp: at, message: { id: "m1", model: "claude-opus-5-5", usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 400 } } }),
  ].join("\n") + "\n");
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1", ASISTENTE_CLAUDE_PROJECTS: projects }, stdio: "ignore", windowsHide: true,
  });
  const exited = new Promise((r) => server.on("exit", r));
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await new Promise((r) => setTimeout(r, 150)); }
    const r = await fetch(`${base}/api/spend`);
    assert.equal(r.status, 200);
    const j = await r.json();
    // 10 + 400 x 1,25 + 1000 x 0,1 + 20 x 5 = 710
    assert.equal(j.today.effective, 710);
    assert.equal(j.week.effective, 710);
    assert.equal(j.bySession.length, 1);
    assert.equal(j.bySession[0].name, "mi-sesion");
    assert.equal(j.bySession[0].project, "proj");
    assert.equal(j.bySession[0].contextTokens, 1410);
    assert.equal(j.byProject[0].project, "proj");
    assert.equal(j.byModel[0].model, "claude-opus-5-5");
  } finally {
    server.kill();
    await exited;
  }
});
