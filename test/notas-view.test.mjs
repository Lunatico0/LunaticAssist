import "./helpers/profile.mjs";
// Pantalla Notas: lista todas las notas (abiertas y hechas) con Hecha/Reabrir, Editar y Borrar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as NOTES from "../lib/notes.mjs";
import * as T from "../lib/time.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(path.join(ROOT, "public", "app.js"), "utf8").replace(/\r\n/g, "\n");

function pick(name) {
  const m = new RegExp(`\\n(function ${name}\\(.*?\\n})\\n`, "s").exec(app);
  assert.ok(m, `public/app.js tiene ${name}`);
  return m[1];
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const chip = (_t, label) => `<span class="lg-chip">${label}</span>`;
const btn = (label, o = {}) => `<button type="button" class="lg-btn lg-btn-${o.variant || "glass"}" ${o.attrs || ""}>${label}</button>`;
const mk = (id, text, project, doneAt = null) => ({ id, text, project, createdAt: "2026-11-02T12:00:00.000Z", updatedAt: "2026-11-02T12:00:00.000Z", doneAt });
const render = (S) => new Function("NOTES", "S", "esc", "chip", "btn", "T", `${pick("notasHtml")}\nreturn notasHtml();`)(NOTES, S, esc, chip, btn, T);

test("notasHtml: la abierta trae Hecha, Editar y Borrar; la hecha, Reabrir; el proyecto sale como chip", () => {
  const html = render({ notes: { version: 1, notes: [mk("n-1", "Abierta uno", "Kiosko"), mk("n-2", "Hecha dos", null, "2026-11-10T15:00:00.000Z")] } });
  assert.match(html, /data-nota-done="n-1"/);
  assert.match(html, /data-nota-edit="n-1"/);
  assert.match(html, /data-nota-del="n-1"/);
  assert.doesNotMatch(html, /data-nota-reopen="n-1"/);
  assert.match(html, /data-nota-reopen="n-2"/);
  assert.match(html, /data-nota-edit="n-2"/);
  assert.match(html, /data-nota-del="n-2"/);
  assert.doesNotMatch(html, /data-nota-done="n-2"/);
  assert.match(html, /<span class="lg-chip">Kiosko<\/span>/);
  assert.match(html, /Hecha el 10\/11/);
  assert.match(html, />Abiertas</);
  assert.match(html, />Hechas</);
});

test("notasHtml: escapa el texto y muestra el estado vacío de cada sección", () => {
  const html = render({ notes: { version: 1, notes: [mk("n-1", "<img src=x onerror=1>", null)] } });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  assert.match(html, /Todavía no hay notas hechas/);
  const vacio = render({ notes: { version: 1, notes: [] } });
  assert.match(vacio, /No hay notas abiertas/);
});

test("notasHtml: sin notas cargadas avisa que no se pudieron cargar", () => {
  assert.match(render({ notes: null }), /No pude cargar las notas/);
});

test("app.js: la pantalla Notas está en la barra, el título y las vistas, y Mi día enlaza a ella", () => {
  assert.match(app, /\{ to: "notas", label: "Notas", count: /);
  assert.match(app, /TITLES = \{[^}]*notas: "Notas"/);
  assert.match(app, /VIEWS = \{[^}]*notas: renderNotas/);
  assert.match(pick("notesHtml"), /<a class="more" href="#\/notas">Ver todas<\/a>/);
  assert.match(app, /S\.route === "notas"/);
});

test("app.js: Hecha/Reabrir, Editar y Borrar usan los endpoints correctos", () => {
  assert.match(pick("notaDone"), /type: "note\.done"/);
  assert.match(pick("notaDone"), /palUndo\(/);
  assert.match(pick("notaEdit"), /type: "note\.update"/);
  assert.match(pick("notaEdit"), /palUndo\(/);
  const del = pick("notaDelete");
  assert.match(del, /¿Borrar esta nota\?/);
  assert.match(del, /"DELETE", `\/api\/notes\/\$\{encodeURIComponent\(/);
  assert.match(del, /Nota borrada/);
});
