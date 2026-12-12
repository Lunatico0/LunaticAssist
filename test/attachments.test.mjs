import "./helpers/profile.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.ASISTENTE_DATA = mkdtempSync(path.join(tmpdir(), "asis-att-"));
const store = await import("../lib/store.mjs");
const att = await import("../lib/attachments.mjs");
const chat = await import("../lib/chat.mjs");
const { saveConversation, trashConversation, purgeTrash, CHAT_DIR } = store;
const ROOT = path.join(CHAT_DIR, "adjuntos");
const TRASH = path.join(CHAT_DIR, "papelera");

const bytes = (...xs) => Buffer.from(xs);
const PNG = Buffer.concat([bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), Buffer.alloc(32)]);
const JPG = Buffer.concat([bytes(0xff, 0xd8, 0xff, 0xe0), Buffer.alloc(32)]);
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(32)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), bytes(0x24, 0, 0, 0), Buffer.from("WEBP"), Buffer.alloc(32)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(32)]);
const conv = (id) => ({ id, title: `Conv ${id}`, createdAt: "2026-11-19T10:00:00.000Z", claudeSessionId: "11111111-1111-4111-8111-111111111111", claudeStarted: true, messages: [] });

test("validateImage: acepta png, jpg, gif y webp por magic bytes", () => {
  assert.deepEqual(att.validateImage(PNG), { ok: true, ext: "png", mime: "image/png", size: PNG.length });
  assert.equal(att.validateImage(JPG).ext, "jpg");
  assert.equal(att.validateImage(GIF).ext, "gif");
  assert.equal(att.validateImage(Buffer.concat([Buffer.from("GIF87a"), Buffer.alloc(8)])).ext, "gif");
  assert.equal(att.validateImage(WEBP).mime, "image/webp");
});

test("validateImage: lo que no es imagen ni PDF entra como archivo común (sin ext ni mime); solo se rechaza lo vacío", () => {
  for (const b of [
    Buffer.from("hola, soy texto"),
    Buffer.from("%PDF sin guion"),
    Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
    Buffer.concat([Buffer.from("BM"), Buffer.alloc(32)]),
    Buffer.concat([Buffer.from("RIFF"), bytes(0x24, 0, 0, 0), Buffer.from("WAVE"), Buffer.alloc(8)]),
    bytes(0x89, 0x50, 0x4e),
  ]) {
    assert.deepEqual(att.validateImage(b), { ok: true, ext: null, mime: null, size: b.length }, b.toString("latin1").slice(0, 12));
  }
  const vacio = att.validateImage(Buffer.alloc(0));
  assert.equal(vacio.ok, false);
  assert.ok(vacio.error);
});

test("validateImage: máximo 25 MB por archivo", () => {
  assert.equal(att.MAX_ATTACH_BYTES, 25 * 1024 * 1024);
  const big = Buffer.concat([PNG, Buffer.alloc(att.MAX_ATTACH_BYTES - PNG.length + 1)]);
  const r = att.validateImage(big);
  assert.equal(r.ok, false);
  assert.match(r.error, /25 MB/);
  assert.equal(att.validateImage(Buffer.concat([PNG, Buffer.alloc(att.MAX_ATTACH_BYTES - PNG.length)])).ok, true);
});

test("validateAttachment: acepta PDF por magic bytes y deja los nombres viejos como alias", () => {
  assert.deepEqual(att.validateAttachment(PDF), { ok: true, ext: "pdf", mime: "application/pdf", size: PDF.length });
  assert.deepEqual(att.detectAttachmentType(PDF), { ext: "pdf", mime: "application/pdf" });
  assert.equal(att.validateAttachment(PNG).ext, "png");
  assert.equal(att.validateImage, att.validateAttachment);
  assert.equal(att.detectImageType, att.detectAttachmentType);
});

test("validateAttachment: mensajes de error por vacío y tamaño; cualquier tipo entra", () => {
  assert.deepEqual(att.validateAttachment(Buffer.alloc(0)), { ok: false, status: 400, error: "El adjunto está vacío." });
  assert.equal(att.validateAttachment(Buffer.from("hola, soy texto")).ok, true);
  const big = Buffer.concat([PDF, Buffer.alloc(att.MAX_ATTACH_BYTES - PDF.length + 1)]);
  const r = att.validateAttachment(big);
  assert.equal(r.ok, false);
  assert.equal(r.status, 413);
  assert.equal(r.error, "El archivo pasa los 25 MB.");
  assert.equal(att.validateAttachment(Buffer.concat([PDF, Buffer.alloc(att.MAX_ATTACH_BYTES - PDF.length)])).ok, true);
  assert.equal(att.validateAttachment(Buffer.concat([PNG, Buffer.alloc(att.MAX_ATTACH_BYTES)])).status, 413);
});

test("PDF: resolveAttachment acepta .pdf, contentTypeFor lo sirve y saveAttachment lo guarda", async () => {
  assert.equal(att.resolveAttachment(ROOT, "aaaaaaaa", "1763550000000-0a1b2c3d.pdf"), path.join(ROOT, "aaaaaaaa", "1763550000000-0a1b2c3d.pdf"));
  assert.equal(att.resolveAttachment(ROOT, "aaaaaaaa", "1763550000000-0a1b2c3d.pdf.exe"), null);
  assert.equal(att.contentTypeFor("1-a.pdf"), "application/pdf");
  const a = await att.saveAttachment({ root: ROOT, convId: "pdfpdfpd", buf: PDF });
  assert.match(a.name, /\.pdf$/);
  assert.equal(a.mime, "application/pdf");
  assert.ok(existsSync(a.path));
  const r = await att.collectAttachments(ROOT, "pdfpdfpd", [a.name]);
  assert.deepEqual(r.items, [{ name: a.name, path: a.path, mime: "application/pdf", size: PDF.length }]);
  const txt = await att.saveAttachment({ root: ROOT, convId: "pdfpdfpd", buf: Buffer.from("no soy pdf"), originalName: "notas.txt" });
  assert.match(txt.name, /^\d{13}-[0-9a-f]{8}-notas\.txt$/);
});

test("collectAttachments: mensajes de máximo y de adjunto que no existe", async () => {
  const six = await att.collectAttachments(ROOT, "dddddddd", Array(11).fill("1763550000000-ffffffff.png"));
  assert.equal(six.error, "Máximo 10 adjuntos por mensaje.");
  const no = await att.collectAttachments(ROOT, "dddddddd", ["1763550000000-ffffffff.png"]);
  assert.equal(no.error, "No encontré uno de los adjuntos. Volvé a adjuntarlo.");
});

test("líneas para el modelo y para el alternativo: el PDF lleva su propio rótulo; el tipo sale del mime o de la extensión", () => {
  const img = "C:\\ws\\a\\1-aaaaaaaa.png", pdf = "C:\\ws\\a\\2-bbbbbbbb.pdf", pdf2 = "C:\\ws\\a\\3-cccccccc.pdf";
  const items = [{ path: img, mime: "image/png" }, { path: pdf, mime: "application/pdf" }, { path: pdf2 }];
  assert.equal(att.modelAttachmentLines(items), `[Imagen adjunta: ${img}]\n[PDF adjunto: ${pdf}]\n[PDF adjunto: ${pdf2}]`);
  assert.equal(att.altAttachmentLines(items), `[Imagen adjunta que este proveedor no puede ver: ${img}]\n[PDF adjunto que este proveedor no puede ver: ${pdf}]\n[PDF adjunto que este proveedor no puede ver: ${pdf2}]`);
});

test("resolveAttachment: solo nombres dentro de adjuntos/<conversación>, sin path traversal", () => {
  const ok = att.resolveAttachment(ROOT, "aaaaaaaa", "1763550000000-0a1b2c3d.png");
  assert.equal(ok, path.join(ROOT, "aaaaaaaa", "1763550000000-0a1b2c3d.png"));
  assert.ok(path.isAbsolute(ok));
  for (const name of [
    "../settings.json", "..\\settings.png", "../../x.png", "..", ".", "",
    "sub/../../x.png", "sub\\..\\..\\x.png", "a/b.png", "a\\b.png", "./x.png",
    "C:\\Windows\\win.png", "C:/Windows/win.png", "/etc/passwd.png", "\\\\server\\share\\x.png",
    "x.exe", "x.png.exe", "x.svg", "x", null, undefined, 42,
  ]) assert.equal(att.resolveAttachment(ROOT, "aaaaaaaa", name), null, String(name));
  for (const id of ["..", "../chat", "..\\chat", "aaaa/bbbb", "a", "", "C:\\x\\yyyyyy"]) {
    assert.equal(att.resolveAttachment(ROOT, id, "1763550000000-0a1b2c3d.png"), null, id);
  }
});

test("isInside: separadores mezclados de Windows y rutas ajenas", () => {
  const root = path.resolve(tmpdir(), "raiz", "adjuntos");
  assert.equal(att.isInside(root, path.join(root, "conv", "a.png")), true);
  assert.equal(att.isInside(root, root + "/conv\\a.png"), true);
  assert.equal(att.isInside(root, root + "\\..\\..\\otra\\a.png"), false);
  assert.equal(att.isInside(root, root + "/../adjuntos-falso/a.png"), false);
  assert.equal(att.isInside(root, root + "-falso/a.png"), false);
  assert.equal(att.isInside(root, root), false, "la raíz misma no es un adjunto");
  assert.equal(att.isInside(root, path.resolve(tmpdir(), "otra", "a.png")), false);
});

test("saveAttachment: guarda en adjuntos/<id>/<nombre único>.<ext>, atómico (sin .tmp)", async () => {
  const a = await att.saveAttachment({ root: ROOT, convId: "cccccccc", buf: PNG });
  const b = await att.saveAttachment({ root: ROOT, convId: "cccccccc", buf: PNG });
  assert.notEqual(a.name, b.name);
  assert.match(a.name, /\.png$/);
  assert.equal(a.path, path.join(ROOT, "cccccccc", a.name));
  assert.ok(path.isAbsolute(a.path));
  assert.equal(a.mime, "image/png");
  assert.equal(a.size, PNG.length);
  assert.ok(existsSync(a.path));
  assert.deepEqual(readdirSync(path.join(ROOT, "cccccccc")).filter((f) => f.endsWith(".tmp")), []);
  await assert.rejects(att.saveAttachment({ root: ROOT, convId: "cccccccc", buf: Buffer.alloc(0) }), (e) => e.status === 400);
  await assert.rejects(att.saveAttachment({ root: ROOT, convId: "../x", buf: PNG }), (e) => e.status === 400);
});

test("collectAttachments: máximo 10 por mensaje, solo archivos que existen en esa conversación", async () => {
  assert.equal(att.MAX_ATTACH_PER_MSG, 10);
  const saved = [];
  for (let i = 0; i < 11; i++) saved.push(await att.saveAttachment({ root: ROOT, convId: "dddddddd", buf: i % 2 ? JPG : PNG }));
  const r = await att.collectAttachments(ROOT, "dddddddd", saved.slice(0, 10).map((s) => s.name));
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 10);
  assert.deepEqual(r.items[1], { name: saved[1].name, path: saved[1].path, mime: "image/jpeg", size: JPG.length });
  const six = await att.collectAttachments(ROOT, "dddddddd", saved.map((s) => s.name));
  assert.equal(six.ok, false);
  assert.match(six.error, /10/);
  assert.equal((await att.collectAttachments(ROOT, "dddddddd", ["../x.png"])).ok, false);
  assert.equal((await att.collectAttachments(ROOT, "eeeeeeee", [saved[0].name])).ok, false, "de otra conversación no");
  assert.equal((await att.collectAttachments(ROOT, "dddddddd", ["1763550000000-ffffffff.png"])).ok, false, "no existe");
  assert.deepEqual(await att.collectAttachments(ROOT, "dddddddd", undefined), { ok: true, items: [] });
  assert.equal((await att.collectAttachments(ROOT, "dddddddd", "x.png")).ok, false);
});

test("líneas para el modelo: una por imagen con la ruta ABSOLUTA, sin base64", () => {
  const p1 = "C:\\ws\\acme\\asistente\\data\\chat\\adjuntos\\abc12345\\1-aaaaaaaa.png";
  const p2 = "C:\\ws\\acme\\asistente\\data\\chat\\adjuntos\\abc12345\\2-bbbbbbbb.jpg";
  const items = [{ path: p1, mime: "image/png", size: 10 }, { path: p2, mime: "image/jpeg", size: 20 }];
  assert.equal(att.modelAttachmentLines(items), `[Imagen adjunta: ${p1}]\n[Imagen adjunta: ${p2}]`);
  assert.equal(att.altAttachmentLines(items), `[Imagen adjunta que este proveedor no puede ver: ${p1}]\n[Imagen adjunta que este proveedor no puede ver: ${p2}]`);
  assert.equal(att.modelAttachmentLines([]), "");
  assert.equal(att.modelAttachmentLines(undefined), "");
});

test("buildTurnPrompt: Claude recibe las rutas al final del turno; el alternativo, el aviso de que no las ve", () => {
  const p = path.join(ROOT, "abc12345", "1-aaaaaaaa.png");
  const now = new Date("2026-11-19T15:00:00Z");
  const c = chat.buildTurnPrompt({ now, convId: "abc12345", text: "¿Qué dice esto?", attachments: [{ path: p }] });
  const lines = c.split("\n");
  assert.match(lines[0], /^\[Ahora: .*\] \[Conversación abc12345\]$/);
  assert.equal(lines[1], "¿Qué dice esto?");
  assert.equal(lines[lines.length - 1], `[Imagen adjunta: ${p}]`);
  assert.doesNotMatch(c, /base64/);
  const o = chat.buildTurnPrompt({ now, convId: "abc12345", text: "¿Qué dice esto?", attachments: [{ path: p }], provider: "openai" });
  assert.equal(o.split("\n").pop(), `[Imagen adjunta que este proveedor no puede ver: ${p}]`);
  const solo = chat.buildTurnPrompt({ now, convId: "abc12345", text: "", attachments: [{ path: p }] });
  assert.deepEqual(solo.split("\n").slice(1), [`[Imagen adjunta: ${p}]`], "solo imágenes, sin línea vacía");
  const sin = chat.buildTurnPrompt({ now, convId: "abc12345", text: "hola", pending: [{ from: "kioskoone-d8", project: "Kiosko", content: "listo" }] });
  assert.match(sin, /\[Respuestas de sesiones que llegaron:\n- kioskoone-d8 \(Kiosko\): listo\]\nhola$/);
});

test("ROLE: mirar las imágenes con Read y pasarlas a otra sesión por SendMessage con la ruta", () => {
  for (const r of [chat.ROLE, chat.roleLive("asistente-abc1")]) {
    assert.match(r, /\[Imagen adjunta: /);
    assert.match(r, /Read/);
    assert.match(r, /SendMessage[^\n]*ruta absoluta/);
    assert.match(r, /[Nn]unca inventes/);
    assert.doesNotMatch(r, /[\u2013\u2014]/);
  }
});

test("al borrar del todo la conversación se borran sus adjuntos; en la papelera quedan", async () => {
  await saveConversation(conv("ffffffff"));
  await saveConversation(conv("gggggggg"));
  const a = await att.saveAttachment({ root: ROOT, convId: "ffffffff", buf: PNG });
  const b = await att.saveAttachment({ root: ROOT, convId: "gggggggg", buf: GIF });
  await trashConversation("ffffffff", new Date("2026-11-19T12:00:00Z"));
  await att.purgeOrphanAttachments(ROOT, { chatDir: CHAT_DIR, trashDir: TRASH });
  assert.ok(existsSync(a.path), "en la papelera se puede deshacer: los adjuntos quedan");
  assert.equal(await purgeTrash(new Date("2026-11-19T12:03:00Z"), 120000), 1);
  const n = await att.purgeOrphanAttachments(ROOT, { chatDir: CHAT_DIR, trashDir: TRASH });
  assert.ok(n >= 1);
  assert.equal(existsSync(path.join(ROOT, "ffffffff")), false);
  assert.ok(existsSync(b.path), "los de otra conversación no se tocan");
  // Carpetas raras dentro de adjuntos (que no son ids) no se tocan.
  mkdirSync(path.join(ROOT, "no es id"), { recursive: true });
  writeFileSync(path.join(ROOT, "suelto.txt"), "x");
  await att.purgeOrphanAttachments(ROOT, { chatDir: CHAT_DIR, trashDir: TRASH });
  assert.ok(existsSync(path.join(ROOT, "no es id")));
  assert.ok(existsSync(path.join(ROOT, "suelto.txt")));
  assert.equal(await att.purgeOrphanAttachments(path.join(ROOT, "no-existe"), { chatDir: CHAT_DIR, trashDir: TRASH }), 0);
});

test("contentTypeFor: el Content-Type sale de la extensión del nombre ya validado", () => {
  assert.equal(att.contentTypeFor("1-a.png"), "image/png");
  assert.equal(att.contentTypeFor("1-a.jpg"), "image/jpeg");
  assert.equal(att.contentTypeFor("1-a.jpeg"), "image/jpeg");
  assert.equal(att.contentTypeFor("1-a.gif"), "image/gif");
  assert.equal(att.contentTypeFor("1-a.webp"), "image/webp");
  assert.equal(att.contentTypeFor("1-a.svg"), null);
});

test("endpoints: subir, servir, rechazar tipo falso, origen ajeno y traversal; /send valida los adjuntos", { timeout: 60000 }, async () => {
  const { spawn } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const port = 4597;
  const data = mkdtempSync(path.join(tmpdir(), "asis-att-srv-"));
  const server = spawn(process.execPath, [path.join(APP, "server.mjs")], {
    env: { ...process.env, ASISTENTE_PORT: String(port), ASISTENTE_DATA: data, ASISTENTE_NO_DESKTOP: "1" }, stdio: "ignore", windowsHide: true,
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* arranca */ } await new Promise((r) => setTimeout(r, 150)); }
    const conv = await (await fetch(`${base}/api/chat/new`, { method: "POST" })).json();
    const up = (body, headers = {}, id = conv.id) => fetch(`${base}/api/chat/${id}/attachments`, { method: "POST", headers: { "Content-Type": "image/png", ...headers }, body });

    const r = await up(PNG);
    assert.equal(r.status, 200);
    const a = await r.json();
    assert.equal(a.path, path.join(data, "chat", "adjuntos", conv.id, a.name));
    assert.equal(a.url, `/api/chat/${conv.id}/attachments/${a.name}`);
    const g = await fetch(base + a.url);
    assert.equal(g.status, 200);
    assert.equal(g.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await g.arrayBuffer()), PNG);

    const txtUp = await up(Buffer.from("<svg onload=alert(1)>"), { "X-File-Name": encodeURIComponent("informe final.svg") });
    assert.equal(txtUp.status, 200, "cualquier tipo entra");
    const tj = await txtUp.json();
    assert.match(tj.name, /^\d{13}-[0-9a-f]{8}-informe final\.svg$/);
    assert.equal(tj.originalName, "informe final.svg");
    assert.equal(tj.cap, "ve");
    assert.equal(tj.label, "Lo lee");
    const tg = await fetch(`${base}/api/chat/${conv.id}/attachments/${encodeURIComponent(tj.name)}`);
    assert.equal(tg.status, 200);
    assert.match(tg.headers.get("content-disposition"), /^attachment/);
    assert.equal(tg.headers.get("x-content-type-options"), "nosniff");
    assert.match(tg.headers.get("content-type"), /^application\/octet-stream/);
    assert.equal(g.headers.get("content-disposition"), null, "la imagen va inline");
    const upPdf = await (await up(PDF, { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent("falsa.png") })).json();
    assert.match(upPdf.name, /\.pdf$/, "los bytes mandan: un png con bytes de PDF es PDF");
    assert.equal(upPdf.cap, "ve");
    assert.equal((await up(PNG, { Origin: "http://evil.example" })).status, 403);
    assert.equal((await up(PNG, {}, "no-existe-123")).status, 404);
    for (const bad of ["..%2F..%2Fsettings.json", "..%5C..%5Csettings.json", "%2E%2E", "x.svg"]) {
      assert.equal((await fetch(`${base}/api/chat/${conv.id}/attachments/${bad}`)).status, 404, bad);
    }

    const send = (body) => fetch(`${base}/api/chat/${conv.id}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await send({ text: "" })).status, 400, "sin texto ni imágenes");
    assert.equal((await send({ text: "", attachments: ["../x.png"] })).status, 400);
    assert.equal((await send({ text: "hola", attachments: Array(11).fill(a.name) })).status, 400, "más de 10");
  } finally {
    server.kill();
  }
});

test("attachmentCapability: cada fila de la tabla, mayúsculas en la extensión y sin extensión", () => {
  const c = (n) => att.attachmentCapability(n);
  for (const n of ["a.png", "a.jpg", "a.jpeg", "a.gif", "a.webp"]) assert.deepEqual([c(n).cap, c(n).label], ["ve", "La ve"], n);
  assert.deepEqual([c("a.pdf").cap, c("a.pdf").label], ["ve", "Lo lee"]);
  for (const n of ["a.txt", "a.md", "a.csv", "a.json", "a.log", "a.js", "a.ts", "a.tsx", "a.html", "a.css", "a.xml", "a.yml", "a.sql", "a.py", "a.ps1", "a.ipynb"]) assert.deepEqual([c(n).cap, c(n).label], ["ve", "Lo lee"], n);
  for (const n of ["a.docx", "a.odt", "a.rtf", "a.epub"]) assert.deepEqual([c(n).cap, c(n).label], ["comando", "Lo convierte"], n);
  for (const n of ["a.xlsx", "a.xls", "a.pptx"]) assert.deepEqual([c(n).cap, c(n).label], ["comando", "Lo abre con un script"], n);
  assert.deepEqual([c("a.zip").cap, c("a.zip").label], ["comando", "Lo descomprime"]);
  for (const n of ["a.7z", "a.rar"]) assert.deepEqual([c(n).cap, c(n).label], ["comando", "Necesita 7-Zip"], n);
  assert.deepEqual([c("a.heic").cap, c("a.heic").label], ["comando", "La convierte"]);
  for (const n of ["a.mp3", "a.m4a", "a.wav", "a.ogg", "a.opus"]) assert.deepEqual([c(n).cap, c(n).label], ["no", "No lo escucha"], n);
  for (const n of ["a.mp4", "a.mov", "a.avi", "a.mkv", "a.webm"]) assert.deepEqual([c(n).cap, c(n).label], ["no", "No lo ve"], n);
  for (const n of ["a.exe", "a.msi", "a.dll", "a.iso", "sinextension", ""]) assert.deepEqual([c(n).cap, c(n).label], ["no", "No lo abre"], n);
  assert.equal(c("FOTO.PNG").cap, "ve");
  assert.equal(c("Planilla.XLSX").cap, "comando");
  assert.equal(c("Makefile").cap, "no");
  assert.equal(typeof c("a.pdf").hint, "string");
  assert.match(c("a.pdf").hint, /20 páginas/);
});

test("modelAttachmentLines: el texto de cada nivel", () => {
  const dir = "C:\\ws\\a\\";
  const it = (n, mime) => ({ name: n, path: dir + n, mime });
  const L = (...x) => att.modelAttachmentLines(x);
  assert.equal(L(it("1-aaaaaaaa.png", "image/png")), `[Imagen adjunta: ${dir}1-aaaaaaaa.png]`);
  assert.equal(L(it("1-aaaaaaaa-doc.pdf", "application/pdf")), `[PDF adjunto: ${dir}1-aaaaaaaa-doc.pdf]`);
  assert.equal(L(it("1-aaaaaaaa-notas.txt")), `[Archivo de texto adjunto: ${dir}1-aaaaaaaa-notas.txt]`);
  assert.equal(L(it("1-aaaaaaaa-plan.xlsx")), `[Archivo adjunto (.xlsx): ${dir}1-aaaaaaaa-plan.xlsx. Read no lo abre: leelo con un comando o un script, sin modificar el original.]`);
  assert.equal(L(it("1-aaaaaaaa-todo.zip")), `[Archivo adjunto (.zip): ${dir}1-aaaaaaaa-todo.zip. Read no lo abre: descomprimilo en una carpeta temporal y leé lo de adentro.]`);
  assert.equal(L(it("1-aaaaaaaa-voz.m4a")), `[Archivo adjunto (.m4a): ${dir}1-aaaaaaaa-voz.m4a. No lo podés escuchar ni ver: decilo y no inventes su contenido.]`);
  assert.match(L(it("1-aaaaaaaa-x.exe")), /^\[Archivo adjunto \(\.exe\): .*No lo podés escuchar ni ver/);
  assert.equal(L(it("1-aaaaaaaa.png", "image/png"), it("1-bbbbbbbb-voz.m4a")).split("\n").length, 2);
  assert.equal(att.altAttachmentLines([it("1-aaaaaaaa-voz.m4a")]), `[Archivo adjunto que este proveedor no puede ver: ${dir}1-aaaaaaaa-voz.m4a]`);
});

test("saveAttachment: el nombre original se sanea y queda adentro de la carpeta de la conversación", async () => {
  const hostile = [
    ["../../x.exe", "x", "exe"],
    ["..\\..\\y.EXE", "y", "exe"],
    ["a<b>:c|d?.TXT", "a_b__c_d_", "txt"],
    ["con\u0000nulo\u0007.md", "con_nulo_", "md"],
    ["Informe  final (v2).docx", "Informe  final \\(v2\\)", "docx"],
    ["..", "archivo", "bin"],
    ["", "archivo", "bin"],
    ["sin-extension", "sin-extension", "bin"],
  ];
  for (const [orig, base, ext] of hostile) {
    const a = await att.saveAttachment({ root: ROOT, convId: "ssssssss", buf: Buffer.from("datos"), originalName: orig });
    assert.match(a.name, new RegExp(`^\\d{13}-[0-9a-f]{8}-${base}\\.${ext}$`), orig);
    assert.equal(a.path, path.join(ROOT, "ssssssss", a.name), orig);
    assert.ok(existsSync(a.path), orig);
    assert.equal(att.resolveAttachment(ROOT, "ssssssss", a.name), a.path, orig);
  }
  const largo = await att.saveAttachment({ root: ROOT, convId: "ssssssss", buf: Buffer.from("datos"), originalName: "n".repeat(300) + ".txt" });
  assert.ok(largo.name.length <= 13 + 1 + 8 + 1 + 80 + 1 + 10, "nombre acotado");
  assert.match(largo.name, /\.txt$/);
  const may = await att.saveAttachment({ root: ROOT, convId: "ssssssss", buf: Buffer.from("datos"), originalName: "Foto.TXT" });
  assert.match(may.name, /-Foto\.txt$/, "extensión en minúsculas, el nombre conserva su forma");
  assert.equal(may.originalName, "Foto.TXT");
});

test("saveAttachment: los bytes deciden el tipo, no la extensión", async () => {
  const png = await att.saveAttachment({ root: ROOT, convId: "tttttttt", buf: PDF, originalName: "foto.png" });
  assert.match(png.name, /-foto\.pdf$/);
  assert.equal(png.mime, "application/pdf");
  assert.equal(png.cap, "ve");
  const falsa = await att.saveAttachment({ root: ROOT, convId: "tttttttt", buf: Buffer.from("soy texto"), originalName: "foto.png" });
  assert.match(falsa.name, /-foto\.bin$/, "una extensión de imagen sin bytes de imagen se guarda como archivo común");
  assert.equal(falsa.mime, null);
  assert.equal(falsa.cap, "no");
  const real = await att.saveAttachment({ root: ROOT, convId: "tttttttt", buf: PNG, originalName: "captura.jpg" });
  assert.match(real.name, /-captura\.png$/);
  assert.equal(real.cap, "ve");
  assert.equal(real.label, "La ve");
  const xl = await att.saveAttachment({ root: ROOT, convId: "tttttttt", buf: Buffer.from("PK"), originalName: "plan.xlsx" });
  assert.deepEqual([xl.cap, xl.label, xl.originalName], ["comando", "Lo abre con un script", "plan.xlsx"]);
});

test("resolveAttachment: acepta los nombres nuevos y los viejos, rechaza traversal y extensiones raras", () => {
  const ok = (n) => assert.equal(att.resolveAttachment(ROOT, "aaaaaaaa", n), path.join(ROOT, "aaaaaaaa", n), n);
  const no = (n) => assert.equal(att.resolveAttachment(ROOT, "aaaaaaaa", n), null, n);
  ok("1763550000000-0a1b2c3d.png");
  ok("1763550000000-0a1b2c3d-informe final.xlsx");
  ok("1763550000000-0a1b2c3d-Año 2026 (v2).docx");
  no("1763550000000-0a1b2c3d-..\\x.exe");
  no("1763550000000-0a1b2c3d-../x.exe");
  no("1763550000000-0a1b2c3d-a..b.exe");
  no("1763550000000-0a1b2c3d-x.");
  no("1763550000000-0a1b2c3d-x.e/x");
  no("..\\1763550000000-0a1b2c3d.png");
  no("x.exe");
});
