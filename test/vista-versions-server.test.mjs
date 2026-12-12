import "./helpers/profile.mjs";
// Vista, versiones en el server: GET /api/vista/versions?path= y /api/view/...?v=n.
import { TEST_PROFILE } from "./helpers/profile.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function withServer(port, fn) {
  const base0 = realpathSync.native(mkdtempSync(path.join(tmpdir(), "asis-vver-")));
  const root = path.join(base0, "root"), web = path.join(root, "web"), fuera = path.join(base0, "fuera");
  mkdirSync(web, { recursive: true });
  mkdirSync(fuera);
  writeFileSync(path.join(fuera, "secreto.html"), "<p>secreto</p>");
  const profile = JSON.parse(readFileSync(TEST_PROFILE, "utf8"));
  profile.workspace.roots = [root];
  const profileFile = path.join(base0, "profile.json");
  writeFileSync(profileFile, JSON.stringify(profile));
  const data = mkdtempSync(path.join(tmpdir(), "asis-vver-data-"));
  writeFileSync(path.join(data, "settings.json"), JSON.stringify({ active: true, workdays: [0, 1, 2, 3, 4, 5, 6] }));
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1", ASISTENTE_PROFILE: profileFile },
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await new Promise((r) => setTimeout(r, 150)); }
    await fn({ base, web, fuera });
  } finally {
    server.kill();
    try { rmSync(base0, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); } catch { /* ya */ }
  }
}

const versions = (base, p) => fetch(`${base}/api/vista/versions?path=${encodeURIComponent(p)}`);

test("server: versiones por archivo, servidas con ?v=n y rutas inválidas rechazadas", { timeout: 40000 }, async () => {
  await withServer(4641, async ({ base, web, fuera }) => {
    const file = path.join(web, "pagina.html");
    writeFileSync(file, "<h1>uno</h1>");
    let r = await versions(base, file);
    assert.equal(r.status, 200);
    let j = await r.json();
    assert.deepEqual(j.versions.map((x) => x.v), [1]);
    assert.deepEqual(j.asks, []);

    // sin cambios: sigue en una
    j = await (await versions(base, file)).json();
    assert.equal(j.versions.length, 1);

    writeFileSync(file, "<h1>dos</h1>");
    j = await (await versions(base, file)).json();
    assert.deepEqual(j.versions.map((x) => x.v), [1, 2]);
    assert.equal(j.latest, 2);

    // servir una versión vieja y la actual
    const url = `${base}/api/view/0/web/pagina.html`;
    r = await fetch(`${url}?v=1`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /uno/);
    assert.match(r.headers.get("content-security-policy") || "", /sandbox/);
    assert.match(await (await fetch(url)).text(), /dos/);

    // la versión que no existe
    assert.equal((await fetch(`${url}?v=99`)).status, 404);
    assert.equal((await fetch(`${url}?v=abc`)).status, 400);

    // si el archivo se borra, la versión guardada sigue sirviéndose
    rmSync(file);
    assert.equal((await fetch(`${url}?v=2`)).status, 200);
    j = await (await versions(base, file)).json();
    assert.deepEqual(j.versions.map((x) => x.v), [1, 2]);
    assert.equal(j.missing, true);

    // path inválido: falta, relativo, fuera de las raíces, tipo no visible, traversal
    assert.equal((await fetch(`${base}/api/vista/versions`)).status, 400);
    assert.equal((await versions(base, "pagina.html")).status, 400);
    assert.ok([400, 403, 404].includes((await versions(base, path.join(fuera, "secreto.html"))).status));
    assert.ok([400, 403, 404].includes((await versions(base, path.join(web, "..", "..", "fuera", "secreto.html"))).status));
    writeFileSync(path.join(web, "x.exe"), "MZ");
    assert.ok([400, 403, 404].includes((await versions(base, path.join(web, "x.exe"))).status));
    // ?v= fuera de las raíces tampoco sirve nada
    assert.notEqual((await fetch(`${base}/api/view/0/..%2F..%2Ffuera%2Fsecreto.html?v=1`)).status, 200);
  });
});
