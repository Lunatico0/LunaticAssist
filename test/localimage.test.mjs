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

// Archivos locales de cualquier tipo (los que arma el asistente): /api/local-file y /api/reveal
import { resolveLocalFile } from "../lib/localimage.mjs";

test("resolveLocalFile: acepta cualquier tipo de archivo adentro de una raíz; rechaza traversal, relativas, carpetas y afuera", async () => {
  const { allowed, outside, roots } = setup();
  writeFileSync(path.join(allowed, "informe.xlsx"), "PK");
  writeFileSync(path.join(outside, "secreto.txt"), "no");
  mkdirSync(path.join(allowed, "carpeta"));
  const ok = await resolveLocalFile(path.join(allowed, "informe.xlsx"), roots);
  assert.equal(ok.ok, true);
  assert.equal(ok.size, 2);
  assert.equal(ok.name, "informe.xlsx");
  assert.equal((await resolveLocalFile(path.join(allowed, "notas.txt"), roots)).ok, true);
  assert.equal((await resolveLocalFile(path.join(allowed, "qr.png"), roots)).ok, true, "una imagen también se puede abrir como archivo");
  const st = async (p) => (await resolveLocalFile(p, roots)).status;
  assert.equal(await st(path.join(allowed, "no-esta.xlsx")), 404);
  assert.equal(await st(path.join(allowed, "carpeta")), 404, "una carpeta no es un archivo");
  assert.equal(await st("informe.xlsx"), 400, "relativa");
  assert.equal(await st(`${allowed}${path.sep}..${path.sep}fuera${path.sep}secreto.txt`), 400, "traversal");
  assert.equal(await st(`${allowed}/../fuera/secreto.txt`), 400, "traversal con /");
  assert.equal(await st(path.join(outside, "secreto.txt")), 403, "fuera de las raíces");
  assert.equal(await st(""), 400);
  assert.equal(await st(`${allowed}${path.sep}informe.xlsx\0.txt`), 400, "byte nulo");
  assert.equal((await resolveLocalFile(undefined, roots)).status, 400);
});

test("resolveLocalFile: un enlace simbólico que sale de la raíz no se sigue", async (t) => {
  const { allowed, outside, roots } = setup();
  writeFileSync(path.join(outside, "secreto.txt"), "no");
  try { symlinkSync(path.join(outside, "secreto.txt"), path.join(allowed, "enlace.txt")); } catch { t.skip("sin permiso para crear enlaces simbólicos"); return; }
  assert.equal((await resolveLocalFile(path.join(allowed, "enlace.txt"), roots)).status, 403);
});

test("server: GET /api/local-file descarga el archivo y POST /api/reveal valida la ruta", { timeout: 40000 }, async () => {
  const { allowed, outside } = setup(); // dentro del temp del usuario: carpeta permitida
  writeFileSync(path.join(allowed, "informe.html"), "<script>alert(1)</script>");
  writeFileSync(path.join(outside, "x.txt"), "x");
  const data = mkdtempSync(path.join(tmpdir(), "asis-lf-data-"));
  const empty = mkdtempSync(path.join(tmpdir(), "asis-lf-tx-"));
  const port = 4732;
  const server = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1", ASISTENTE_TRANSCRIPTS: empty, ASISTENTE_CLAUDE_PROJECTS: empty }, stdio: "ignore", windowsHide: true,
  });
  const exited = new Promise((r) => server.on("exit", r));
  const base = `http://127.0.0.1:${port}`;
  const get = (p) => fetch(`${base}/api/local-file?path=${encodeURIComponent(p)}`);
  const reveal = (p, headers = {}) => fetch(`${base}/api/reveal`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ path: p }) });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await sleep(150); }
    const ok = await get(path.join(allowed, "informe.html"));
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-disposition"), /^attachment; filename\*=UTF-8''informe\.html/);
    assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
    assert.equal(ok.headers.get("content-type"), "application/octet-stream");
    assert.equal(await ok.text(), "<script>alert(1)</script>");
    assert.equal((await get(path.join(allowed, "qr.png"))).headers.get("content-type"), "application/octet-stream");
    assert.equal((await get(`${allowed}/../fuera/x.txt`)).status, 400, "traversal");
    assert.equal((await get(path.join(outside, "x.txt"))).status, 200, "el temp entero es una raíz permitida");
    assert.equal((await get("C:\\Windows\\win.ini")).status, 403, "afuera de las raíces");
    assert.equal((await get("relativa.txt")).status, 400);
    assert.equal((await get(path.join(allowed, "no-esta.txt"))).status, 404);
    assert.equal((await fetch(`${base}/api/local-file`)).status, 400);
    const info = await fetch(`${base}/api/local-file?info=1&path=${encodeURIComponent(path.join(allowed, "informe.html"))}`);
    assert.equal(info.status, 200);
    assert.match(info.headers.get("content-type"), /application\/json/);
    assert.deepEqual(await info.json(), { ok: true, name: "informe.html", size: 25 }, "info=1 no baja el archivo, solo dice si está y cuánto pesa");
    assert.equal((await fetch(`${base}/api/local-file?info=1&path=${encodeURIComponent(path.join(allowed, "no-esta.txt"))}`)).status, 404);
    assert.equal((await fetch(`${base}/api/local-file?info=1&path=${encodeURIComponent("C:\\Windows\\win.ini")}`)).status, 403);

    const r = await reveal(path.join(allowed, "informe.html"));
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal((await reveal(`${allowed}/../fuera/x.txt`)).status, 400, "traversal");
    assert.equal((await reveal("C:\\Windows\\win.ini")).status, 403);
    assert.equal((await reveal("relativa.txt")).status, 400);
    assert.equal((await reveal(path.join(allowed, "no-esta.txt"))).status, 404);
    assert.equal((await reveal(path.join(allowed, "informe.html"), { Origin: "http://evil.example" })).status, 403);
    assert.equal((await fetch(`${base}/api/reveal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 400);
  } finally { server.kill(); await exited; }
});

import { isOpenableFile, openWithDefaultProgram } from "../lib/localimage.mjs";

test("isOpenableFile: documentos sí; ejecutables y scripts no", () => {
  for (const n of ["informe.html", "A.HTM", "guia.pdf", "datos.xlsx", "nota.txt", "foto.png"]) assert.equal(isOpenableFile(n), true, n);
  for (const n of ["setup.exe", "run.bat", "x.cmd", "s.ps1", "a.lnk", "m.msi", "j.js", "sin_extension", "", null]) assert.equal(isOpenableFile(n), false, String(n));
});

test("openWithDefaultProgram: abre el .html con el programa de Windows, sin shell ni descarga", () => {
  const calls = [];
  const execFile = (...a) => calls.push(a);
  const r = openWithDefaultProgram("C:/Users/x/Desktop/guia.html", { platform: "win32", execFile, testServer: false });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "rundll32.exe");
  assert.deepEqual(calls[0][1], ["url.dll,FileProtocolHandler", "C:/Users/x/Desktop/guia.html"]);
});

test("openWithDefaultProgram: no abre ejecutables, ni en el server de test, ni fuera de Windows", () => {
  const calls = [];
  const execFile = (...a) => calls.push(a);
  assert.equal(openWithDefaultProgram("C:/a/setup.exe", { platform: "win32", execFile }).status, 415);
  assert.equal(openWithDefaultProgram("C:/a/guia.html", { platform: "win32", execFile, testServer: true }).skipped, true);
  assert.equal(openWithDefaultProgram("/a/guia.html", { platform: "linux", execFile }).ok, false);
  assert.equal(calls.length, 0);
});

test("Abrir de la tarjeta de archivo llama a /api/open-local en vez de bajar una copia (código)", async () => {
  const { readFileSync } = await import("node:fs");
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const i = app.indexOf('closest("[data-file-open]")');
  assert.ok(i > 0);
  const block = app.slice(i, i + 400);
  assert.match(block, /\/api\/open-local/);
  assert.doesNotMatch(block, /\.download\s*=|a\.click\(\)/);
  const srv = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  assert.match(srv, /pathname === "\/api\/open-local"/);
  assert.match(srv, /openWithDefaultProgram\(r\.path/);
});
