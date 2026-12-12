import "./helpers/profile.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readLocalImage, localImageRoots } from "../lib/localimage.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setup() {
  const base = mkdtempSync(path.join(tmpdir(), "asis-limg-"));
  const allowed = path.join(base, "ok"), outside = path.join(base, "fuera");
  mkdirSync(allowed); mkdirSync(outside);
  writeFileSync(path.join(allowed, "qr.png"), PNG);
  writeFileSync(path.join(allowed, "QR2.JPG"), Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0]));
  writeFileSync(path.join(allowed, "notas.txt"), "hola");
  writeFileSync(path.join(allowed, "falsa.png"), "no soy una imagen");
  writeFileSync(path.join(outside, "secreto.png"), PNG);
  return { allowed, outside, roots: [allowed] };
}

test("readLocalImage: sirve una imagen dentro de una carpeta permitida (extensión sin importar mayúsculas)", async () => {
  const { allowed, roots } = setup();
  const a = await readLocalImage(path.join(allowed, "qr.png"), roots);
  assert.equal(a.ok, true);
  assert.equal(a.mime, "image/png");
  assert.equal((await readLocalImage(path.join(allowed, "QR2.JPG"), roots)).mime, "image/jpeg");
});

test("readLocalImage: rechaza lo que no es imagen, no existe, es relativo, tiene .. o queda afuera", async () => {
  const { allowed, outside, roots } = setup();
  const st = async (p) => (await readLocalImage(p, roots)).status;
  assert.equal(await st(path.join(allowed, "notas.txt")), 415, "extensión");
  assert.equal(await st(path.join(allowed, "falsa.png")), 415, "bytes que no son imagen");
  assert.equal(await st(path.join(allowed, "no-esta.png")), 404);
  assert.equal(await st("qr.png"), 400, "relativa");
  assert.equal(await st(`${allowed}${path.sep}..${path.sep}fuera${path.sep}secreto.png`), 400, "path traversal");
  assert.equal(await st(`${allowed}/../fuera/secreto.png`), 400, "path traversal con /");
  assert.equal(await st(path.join(outside, "secreto.png")), 403, "fuera de las carpetas permitidas");
  assert.equal(await st(allowed + ".png"), 404);
  assert.equal(await st(""), 400);
  assert.equal(await st(`${allowed}${path.sep}qr.png\0.txt`), 400, "byte nulo");
  assert.equal((await readLocalImage(undefined, roots)).status, 400);
});

test("readLocalImage: un enlace simbólico que sale de la carpeta permitida no se sigue", async (t) => {
  const { allowed, outside, roots } = setup();
  try { symlinkSync(path.join(outside, "secreto.png"), path.join(allowed, "enlace.png")); } catch { t.skip("sin permiso para crear enlaces simbólicos"); return; }
  assert.equal((await readLocalImage(path.join(allowed, "enlace.png"), roots)).status, 403);
});

test("localImageRoots: el trabajo, las pegadas del chat y el temp", () => {
  assert.deepEqual(localImageRoots({ attachDir: "C:/d/adjuntos", tmp: "C:/tmp" }), ["E:/Workspace", "C:/d/adjuntos", "C:/tmp"]);
});

test("server: GET /api/local-image sirve la imagen del temp y rechaza el resto", { timeout: 40000 }, async () => {
  const { allowed } = setup(); // dentro del temp del usuario: carpeta permitida
  const data = mkdtempSync(path.join(tmpdir(), "asis-limg-data-"));
  const empty = mkdtempSync(path.join(tmpdir(), "asis-limg-tx-"));
  const port = 4731;
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1", ASISTENTE_TRANSCRIPTS: empty, ASISTENTE_CLAUDE_PROJECTS: empty }, stdio: "ignore", windowsHide: true,
  });
  const exited = new Promise((r) => server.on("exit", r));
  const base = `http://127.0.0.1:${port}`;
  const get = (p) => fetch(`${base}/api/local-image?path=${encodeURIComponent(p)}`);
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await sleep(150); }
    const ok = await get(path.join(allowed, "qr.png"));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/png");
    assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
    assert.equal(Buffer.from(await ok.arrayBuffer()).equals(PNG), true);
    assert.equal((await get(path.join(allowed, "notas.txt"))).status, 415);
    assert.equal((await get(`${allowed}/../fuera/secreto.png`)).status, 400);
    assert.equal((await get("relativa.png")).status, 400);
    assert.equal((await fetch(`${base}/api/local-image`)).status, 400);
  } finally { server.kill(); await exited; }
});
