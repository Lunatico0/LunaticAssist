import "./helpers/profile.mjs";
// Recarga del chat abierto ante chat-updated: la decisión pura (reloadsOpenChat) vive en public/app.js, que no se
// puede importar en Node (toca el DOM al cargar). Se toma el texto de la función y se evalúa sola.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(path.join(ROOT, "public", "app.js"), "utf8");

function load() {
  const start = src.indexOf("function reloadsOpenChat(");
  assert.ok(start >= 0, "public/app.js tiene reloadsOpenChat");
  const close = /\r?\n}\r?\n/g;
  close.lastIndex = start;
  const m = close.exec(src);
  assert.ok(m, "reloadsOpenChat tiene su llave de cierre");
  return new Function(`${src.slice(start, m.index + m[0].length)}; return reloadsOpenChat;`)();
}

const open = { streaming: false, conv: { id: "c1" } };

test("reloadsOpenChat: lo que llega de afuera de la app (widget, sesión, LunaticDeck) recarga la conversación abierta", () => {
  const reloads = load();
  for (const from of ["widget", "agent", "deck"]) {
    assert.equal(reloads({ convId: "c1", from }, open), true, from);
  }
});

test("reloadsOpenChat: lo que mandó la propia app, otra conversación o un stream en curso no recargan", () => {
  const reloads = load();
  assert.equal(reloads({ convId: "c1", from: "app" }, open), false, "la app ya lo muestra al streamear");
  assert.equal(reloads({ convId: "c2", from: "deck" }, open), false, "otra conversación");
  assert.equal(reloads({ convId: "c1", from: "deck" }, { streaming: true, conv: { id: "c1" } }), false, "streaming");
  assert.equal(reloads({ convId: "c1", from: "deck" }, { streaming: false, conv: null }), false, "sin conversación abierta");
});
