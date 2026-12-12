import "./helpers/profile.mjs";
// Pantalla Notas (rediseño): filtros, lista agrupada, detalle y atajos. Los builders de HTML
// de public/app.js se prueban sacándolos del archivo (no hay DOM en los tests).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as NOTES from "../lib/notes.mjs";
import * as T from "../lib/time.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(path.join(ROOT, "public", "app.js"), "utf8").replace(/\r\n/g, "\n");
const css = readFileSync(path.join(ROOT, "public", "app.css"), "utf8");

function pick(name) {
  const m = new RegExp(`\\n((?:async )?function ${name}\\(.*?\\n})\\n`, "s").exec(app);
  assert.ok(m, `public/app.js tiene ${name}`);
  return m[1];
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const chip = (tone, label) => `<span class="lg-chip" data-tone="${tone}">${label}</span>`;
const btn = (label, o = {}) => `<button type="button" class="lg-btn lg-btn-${o.variant || "glass"}" ${o.attrs || ""}>${label}</button>`;
const icon = (n) => `<svg data-i="${n}"></svg>`;
const segmented = (name, options, value) => `<div data-seg="${name}" data-value="${value}"></div>`;
const skeleton = () => `<span class="lg-skel"></span>`;
const NOW = new Date("2026-12-12T12:00:00.000Z");
const mk = (id, text, project, createdAt, doneAt = null, source = "chat") => ({ id, text, project, createdAt, updatedAt: createdAt, doneAt, source });
const DOC = { version: 1, notes: [
  mk("n-1", "Arreglar el widget <b>", "Lunatic", "2026-11-20T12:00:00.000Z"),
  mk("n-2", "Pantalla nueva de notas", "VelaHair", "2026-12-10T12:00:00.000Z", null, "notas"),
  mk("n-3", "Algo suelto", null, "2026-12-11T12:00:00.000Z", null, "widget"),
  mk("n-4", "Ya hecha", "Lunatic", "2026-11-01T12:00:00.000Z", "2026-12-01T12:00:00.000Z"),
] };
const nextWd = () => ({ key: "2026-12-14", label: "el lunes" });
const mkState = (nt = {}, extra = {}) => ({ notes: DOC, sessions: [], nt: { view: "open", project: null, q: "", order: "old", sel: null, draft: "", loading: false, ...nt }, ...extra });
const build = (S, fn, ...args) => new Function("NOTES", "S", "esc", "chip", "btn", "icon", "segmented", "skeleton", "T", "nextWd", `${pick("nbPlural")}\n${pick("notasCardHtml")}\n${pick(fn)}\nreturn ${fn};`)(NOTES, S, esc, chip, btn, icon, segmented, skeleton, T, nextWd)(...args);
const model = (S) => NOTES.notesScreenModel(S.notes, S.nt, NOW);

test("filtros: vistas con conteo y aria-current, proyectos con punto y conteo, pie con la ayuda de nota:", () => {
  const S = mkState({ project: "Lunatic" });
  const html = build(S, "notasFiltersHtml", model(S));
  assert.match(html, /Mejoras y cosas al margen/);
  assert.match(html, /data-nview="open"[^>]*aria-current="true"/);
  assert.doesNotMatch(html, /data-nview="done"[^>]*aria-current/);
  assert.match(html, /data-nview="all"/);
  assert.match(html, /3 notas abiertas/);
  assert.match(html, /data-nproj="Lunatic"[^>]*aria-current="true"/);
  assert.match(html, /data-nproj="VelaHair"/);
  assert.match(html, /class="pdot" data-c="\d"/);
  assert.match(html, /data-nproj=""[^>]*>[\s\S]*Sin proyecto/);
  assert.ok(html.indexOf("Sin proyecto") > html.indexOf("VelaHair"), "Sin proyecto va último");
  assert.match(html, /<code>nota:<\/code>/);
  assert.match(html, /no contesta/);
});

test("lista: grupos con contador, tarjetas botón con aria-current, texto escapado, chip, edad y origen", () => {
  const S = mkState({ sel: "n-2" });
  const html = build(S, "notasListHtml", model(S));
  assert.match(html, /Esperan hace más de una semana/);
  assert.match(html, /Esta semana/);
  assert.doesNotMatch(html, />Hechas</, "la vista Abiertas no muestra el grupo Hechas");
  assert.match(html, /<button type="button" class="nb-card"[^>]*data-nid="n-2"[^>]*aria-current="true"/);
  assert.doesNotMatch(html, /data-nid="n-1"[^>]*aria-current/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /&lt;b&gt;/);
  assert.match(html, /desde Notas/);
  assert.match(html, /desde el widget/);
  assert.match(html, /desde el chat/);
  assert.match(html, /VelaHair/);
});

test("lista: Hechas en vista Todas, tachadas con data-done; la edad de las abiertas sale de noteAgeLabel", () => {
  const S = mkState({ view: "all" });
  const html = build(S, "notasListHtml", model(S));
  assert.match(html, />Hechas</);
  assert.match(html, /data-nid="n-4"[^>]*data-done/);
  assert.doesNotMatch(html, /data-nid="n-1"[^>]*data-done/);
});

test("lista: estados vacíos con su texto", () => {
  const sin = mkState({}, { notes: { version: 1, notes: [] } });
  assert.match(build(sin, "notasListHtml", model(sin)), /Todavía no hay notas\. Escribí <code>nota:<\/code> en el chat o usá el campo de arriba\./);
  const filtro = mkState({ q: "zzz" });
  assert.match(build(filtro, "notasListHtml", model(filtro)), /No hay notas con ese filtro\./);
});

test("lista: cargando muestra 4 tarjetas esqueleto", () => {
  const S = mkState({ loading: true }, { notes: null });
  const html = build(S, "notasListHtml", NOTES.notesScreenModel(null, S.nt, NOW));
  assert.equal((html.match(/lg-skel/g) || []).length, 4);
});

test("detalle: sin selección, el texto de ayuda", () => {
  const S = mkState();
  assert.match(build(S, "notasDetailHtml", model(S)), /Elegí una nota para verla entera, cambiarle el proyecto o hacer algo con ella\./);
});

test("detalle: estado, proyectos con aria-pressed, textarea con tope, tres acciones con costo, datos y pie", () => {
  const S = mkState({ sel: "n-2" });
  const html = build(S, "notasDetailHtml", model(S));
  assert.match(html, /data-tone="brand">Abierta/);
  assert.match(html, /data-nproject-set="VelaHair"[^>]*aria-pressed="true"/);
  assert.match(html, /data-nproject-set="Lunatic"[^>]*aria-pressed="false"/);
  assert.match(html, /data-nproject-set=""[^>]*aria-pressed="false"[^>]*>Sin proyecto/);
  assert.match(html, /<textarea[^>]*id="nb-text"[^>]*maxlength="1000"/);
  assert.match(html, /Se guarda solo\./);
  assert.doesNotMatch(html, /nb-count/, "el contador aparece desde 900 caracteres");
  assert.match(html, /data-nact="propose"[\s\S]*Proponerla en el chat[\s\S]*Usa Claude/);
  assert.match(html, /data-nact="plan"[\s\S]*Pasarla al plan del lunes[\s\S]*Sin Claude/);
  assert.match(html, /data-nact="session"[\s\S]*Mandarla a una sesión[\s\S]*Usa Claude/);
  assert.match(html, /Esta pantalla/);
  assert.match(html, /La ve como mejora pendiente de VelaHair/);
  assert.match(html, /data-ndone="n-2"[^>]*>[\s\S]*Marcar hecha/);
  assert.match(html, /data-ndel="n-2"/);
});

test("detalle: nota hecha dice Hecha, Volver a abrir y que Claude ya no la ve", () => {
  const S = mkState({ view: "all", sel: "n-4" });
  const html = build(S, "notasDetailHtml", model(S));
  assert.match(html, /data-tone="success">Hecha/);
  assert.match(html, /Volver a abrir/);
  assert.match(html, /Ya no la ve: está hecha/);
});

test("detalle: con una sesión del proyecto, la acción dice a cuál; contador desde 900", () => {
  const largo = { version: 1, notes: [mk("n-9", "x".repeat(950), "VelaHair", "2026-12-10T12:00:00.000Z")] };
  const S = mkState({ sel: "n-9" }, { notes: largo, sessions: [{ name: "hair-1", project: "VelaHair", state: "en espera" }] });
  const html = build(S, "notasDetailHtml", model(S));
  assert.match(html, /hair-1/);
  assert.match(html, /nb-count[^>]*>950 \/ 1000/);
});

test("aviso de proyecto: chip cuando el texto empieza con 'Nombre: '", () => {
  const S = mkState();
  assert.match(build(S, "notasHintHtml", "VelaHair: algo nuevo"), /Proyecto: VelaHair/);
  assert.equal(build(S, "notasHintHtml", "algo nuevo"), "");
});

test("app.js: la pantalla usa el modelo de lib, source notas, Deshacer y los atajos del diseño", () => {
  assert.match(app, /\{ to: "notas", label: "Notas", count: /);
  assert.match(app, /VIEWS = \{[^}]*notas: renderNotas/);
  assert.match(app, /S\.route === "notas"/);
  assert.match(pick("notasSave"), /source: "notas"/);
  assert.match(pick("notasSave"), /Nota guardada/);
  assert.match(pick("notasDoneToggle"), /type: "note\.done"/);
  assert.match(pick("notasDoneToggle"), /palUndo\(/);
  const del = pick("notasDelete");
  assert.match(del, /"DELETE", `\/api\/notes\/\$\{encodeURIComponent\(/);
  assert.match(del, /palUndo\(/);
  assert.match(pick("notasPlan"), /type: "plan\.add"/);
  assert.match(pick("notasSetProject"), /type: "note\.update"/);
  assert.match(pick("notasAutosave"), /type: "note\.update"/);
  const keys = pick("notasKeydown");
  for (const k of ['"/"', '"n"', '"ArrowDown"', '"ArrowUp"', '"h"', '"Delete"']) assert.ok(keys.includes(k), `atajo ${k}`);
});

test("css: la pantalla usa solo tokens (sin colores fijos) y define el panel, el scroll y el detalle como panel bajo 1280px", () => {
  const block = css.split("/* ---- Notas (rediseño) ---- */")[1] || "";
  assert.ok(block.length > 500, "bloque de estilos de Notas");
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(block, /\.nb-det/);
  assert.match(block, /@media \(max-width: 1279px\)/);
  assert.match(block, /mask-image/);
});
