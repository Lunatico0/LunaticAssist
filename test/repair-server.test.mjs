import "./helpers/profile.mjs";
// "Reparar y reintentar": POST /api/chat/:id/repair deja la conversación en una sesión nueva
// (con el arranque liviano) y devuelve el último mensaje del usuario para reenviarlo. No llama a claude.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("server: /api/chat/:id/repair rota la sesión y devuelve el último mensaje del usuario; sin conversación, 404", { timeout: 40000 }, async () => {
  const port = 4597;
  const data = mkdtempSync(path.join(tmpdir(), "asis-repair-"));
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ active: true, workdays: [0, 1, 2, 3, 4, 5, 6] }));
  const convId = "6c87e7f2-0000-4000-8000-000000000001";
  const oldSession = "6c87e7f2-1b6f-4277-b1cf-36a4d76c47fa";
  mkdirSync(path.join(data, "chat"), { recursive: true });
  writeFileSync(path.join(data, "chat", `${convId}.json`), JSON.stringify({
    id: convId, title: "Trabada", createdAt: "2026-12-09T10:00:00.000Z", claudeSessionId: oldSession, claudeStarted: true, claudeCostTotal: 2,
    messages: [
      { id: "u1", role: "user", content: "hacé el informe", ts: "2026-12-09T10:00:00.000Z" },
      { id: "a1", role: "assistant", status: "error", provider: "claude", errorKind: "stuck", error: "trabada", content: "", ts: "2026-12-09T10:06:00.000Z" },
    ],
  }));
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  let out = "";
  server.stdout.on("data", (c) => { out += c; });
  server.stderr.on("data", (c) => { out += c; });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await new Promise((r) => setTimeout(r, 150)); }
    const r = await fetch(`${base}/api/chat/${convId}/repair`, { method: "POST" });
    assert.equal(r.status, 200, out);
    assert.deepEqual(await r.json(), { text: "hacé el informe" });
    const c = await (await fetch(`${base}/api/chat/${convId}`)).json();
    assert.notEqual(c.claudeSessionId, oldSession, "sesión nueva");
    assert.equal(c.claudeStarted, false);
    assert.equal(c.lightResume.from, oldSession);
    assert.equal(c.messages.length, 2, "el historial queda igual");
    assert.doesNotMatch(out, /claude: bloqueado/, "no llamó a claude");

    const missing = await fetch(`${base}/api/chat/00000000-0000-4000-8000-000000000000/repair`, { method: "POST" });
    assert.equal(missing.status, 404);
  } finally {
    server.kill();
  }
});
