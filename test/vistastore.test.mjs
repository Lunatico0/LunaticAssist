import "./helpers/profile.mjs";
// Vista, pantalla nueva: versiones por archivo (5) y pedidos por archivo (6.3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  saveVersion, listVersions, versionFile, pathHash, addAsk, closeAsksByReply, closeAsksByChange, asksFor,
  VERSIONS_MAX, VERSIONS_MAX_BYTES, isVistaReply,
} from "../lib/vistastore.mjs";

function setup() {
  const base = mkdtempSync(path.join(tmpdir(), "vsto-"));
  const dir = path.join(base, "vista-versions");
  const file = path.join(base, "pagina.html");
  mkdirSync(dir, { recursive: true });
  return { base, dir, file, done: () => rmSync(base, { recursive: true, force: true }) };
}

test("versiones: guarda la primera y una nueva cuando cambia", () => {
  const t = setup();
  writeFileSync(t.file, "uno");
  const a = saveVersion({ dir: t.dir, file: t.file, now: 1000 });
  assert.equal(a.saved, true);
  assert.equal(a.v, 1);
  writeFileSync(t.file, "dos");
  const b = saveVersion({ dir: t.dir, file: t.file, now: 2000 });
  assert.equal(b.saved, true);
  assert.equal(b.v, 2);
  const list = listVersions({ dir: t.dir, file: t.file });
  assert.deepEqual(list.map((x) => [x.v, x.at, x.size]), [[1, 1000, 3], [2, 2000, 3]]);
  assert.match(list[0].sha256, /^[0-9a-f]{64}$/);
  assert.ok(existsSync(path.join(t.dir, pathHash(t.file), "2.html")));
  t.done();
});

test("versiones: no duplica si el sha256 es igual al de la anterior", () => {
  const t = setup();
  writeFileSync(t.file, "igual");
  saveVersion({ dir: t.dir, file: t.file, now: 1 });
  const again = saveVersion({ dir: t.dir, file: t.file, now: 2 });
  assert.equal(again.saved, false);
  assert.equal(again.v, 1);
  assert.equal(listVersions({ dir: t.dir, file: t.file }).length, 1);
  // volver al contenido de la v1 después de otro cambio SÍ es una versión nueva
  writeFileSync(t.file, "otro");
  saveVersion({ dir: t.dir, file: t.file, now: 3 });
  writeFileSync(t.file, "igual");
  assert.equal(saveVersion({ dir: t.dir, file: t.file, now: 4 }).v, 3);
  t.done();
});

test("versiones: tope de 20, se borran las más viejas", () => {
  const t = setup();
  assert.equal(VERSIONS_MAX, 20);
  for (let i = 1; i <= 23; i++) { writeFileSync(t.file, `v${i}`); saveVersion({ dir: t.dir, file: t.file, now: i * 10 }); }
  const list = listVersions({ dir: t.dir, file: t.file });
  assert.equal(list.length, 20);
  assert.equal(list[0].v, 4);
  assert.equal(list[19].v, 23);
  const files = readdirSync(path.join(t.dir, pathHash(t.file))).filter((n) => n !== "index.json");
  assert.equal(files.length, 20);
  assert.equal(versionFile({ dir: t.dir, file: t.file, v: 3 }), null);
  assert.ok(versionFile({ dir: t.dir, file: t.file, v: 23 }));
  t.done();
});

test("versiones: tope de bytes, se borran las más viejas pero queda la última", () => {
  const t = setup();
  assert.equal(VERSIONS_MAX_BYTES, 50 * 1024 * 1024);
  for (let i = 1; i <= 4; i++) { writeFileSync(t.file, `${i}`.repeat(10)); saveVersion({ dir: t.dir, file: t.file, now: i, maxBytes: 25 }); }
  const list = listVersions({ dir: t.dir, file: t.file });
  assert.deepEqual(list.map((x) => x.v), [3, 4]);
  // un archivo que solo ya pasa el tope: se guarda igual la última y nada más
  writeFileSync(t.file, "z".repeat(40));
  saveVersion({ dir: t.dir, file: t.file, now: 9, maxBytes: 25 });
  assert.deepEqual(listVersions({ dir: t.dir, file: t.file }).map((x) => x.v), [5]);
  t.done();
});

test("versiones: archivo que no existe no guarda nada", () => {
  const t = setup();
  const r = saveVersion({ dir: t.dir, file: path.join(t.base, "no.html"), now: 1 });
  assert.equal(r.saved, false);
  assert.deepEqual(listVersions({ dir: t.dir, file: path.join(t.base, "no.html") }), []);
  t.done();
});

test("versiones: la ruta en otra capitalización es el mismo archivo", () => {
  assert.equal(pathHash("C:\\Docs\\A.html"), pathHash("c:/docs/a.html"));
  assert.notEqual(pathHash("C:\\Docs\\A.html"), pathHash("C:\\Docs\\B.html"));
});

// ---------- pedidos ----------
test("pedidos: addAsk agrega en curso y no repite el mismo pedido", () => {
  let asks = [];
  asks = addAsk(asks, { path: "C:\\a.html", text: "botón verde", session: "s1", at: 100 });
  asks = addAsk(asks, { path: "C:\\a.html", text: "botón verde", session: "s1", at: 100 });
  assert.equal(asks.length, 1);
  assert.deepEqual(asks[0], { path: "C:\\a.html", text: "botón verde", session: "s1", at: 100, doneAt: null, version: null });
  asks = addAsk(asks, { path: "C:\\a.html", text: "otro", session: "s1", at: 200 });
  assert.deepEqual(asksFor(asks, "c:/a.html").map((x) => x.text), ["otro", "botón verde"]);
});

test("pedidos: la respuesta [Vista] de esa sesión los pasa a Hecho, una sola vez", () => {
  let asks = addAsk([], { path: "C:\\a.html", text: "x", session: "s1", at: 100 });
  asks = addAsk(asks, { path: "C:\\b.html", text: "y", session: "s2", at: 110 });
  const r1 = closeAsksByReply(asks, { session: "s1", text: "[Vista] listo", at: 500, versionOf: () => 4 });
  assert.equal(r1.closed, 1);
  assert.equal(r1.asks[0].doneAt, 500);
  assert.equal(r1.asks[0].version, 4);
  assert.equal(r1.asks[1].doneAt, null);
  const r2 = closeAsksByReply(r1.asks, { session: "s1", text: "[Vista] otra vez", at: 900, versionOf: () => 5 });
  assert.equal(r2.closed, 0);
  assert.equal(r2.asks[0].doneAt, 500);
  assert.equal(r2.asks[0].version, 4);
});

test("pedidos: sin prefijo [Vista] o de otra sesión no cierra nada", () => {
  const asks = addAsk([], { path: "C:\\a.html", text: "x", session: "s1", at: 100 });
  assert.equal(closeAsksByReply(asks, { session: "s1", text: "listo", at: 5 }).closed, 0);
  assert.equal(closeAsksByReply(asks, { session: "s2", text: "[Vista] listo", at: 5 }).closed, 0);
  assert.equal(isVistaReply("[Vista] hecho"), true);
  assert.equal(isVistaReply("  [vista] hecho"), true);
  assert.equal(isVistaReply("hecho [Vista]"), false);
});

test("pedidos: si la respuesta trae files, solo cierra los de esos archivos", () => {
  let asks = addAsk([], { path: "C:\\a.html", text: "x", session: "s1", at: 100 });
  asks = addAsk(asks, { path: "C:\\b.html", text: "y", session: "s1", at: 110 });
  const r = closeAsksByReply(asks, { session: "s1", text: "[Vista] hecho", files: ["c:/b.html"], at: 500, versionOf: () => 2 });
  assert.equal(r.closed, 1);
  assert.equal(r.asks[0].doneAt, null);
  assert.equal(r.asks[1].doneAt, 500);
});

test("pedidos: un cambio del archivo posterior al pedido lo pasa a Hecho, uno anterior no", () => {
  const asks = addAsk([], { path: "C:\\a.html", text: "x", session: "s1", at: 100 });
  assert.equal(closeAsksByChange(asks, { path: "C:\\a.html", at: 90, version: 1 }).closed, 0);
  assert.equal(closeAsksByChange(asks, { path: "C:\\z.html", at: 900, version: 1 }).closed, 0);
  const r = closeAsksByChange(asks, { path: "c:/a.html", at: 300, version: 2 });
  assert.equal(r.closed, 1);
  assert.equal(r.asks[0].doneAt, 300);
  assert.equal(r.asks[0].version, 2);
  // lo que pase primero: ya hecho por el cambio, la respuesta no lo vuelve a cerrar ni lo cambia
  const r2 = closeAsksByReply(r.asks, { session: "s1", text: "[Vista] ok", at: 800, versionOf: () => 9 });
  assert.equal(r2.closed, 0);
  assert.equal(r2.asks[0].doneAt, 300);
  assert.equal(r2.asks[0].version, 2);
});
