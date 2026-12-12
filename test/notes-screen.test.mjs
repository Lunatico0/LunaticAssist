import "./helpers/profile.mjs";
// Pantalla Notas (rediseño): modelo de la pantalla (vistas, grupos, filtros), captura "Proyecto:",
// source de las notas y restauración al borrar con Deshacer.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as N from "../lib/notes.mjs";
import { validateAction, applyNotes } from "../lib/actions.mjs";

const NOW = new Date("2026-12-12T15:00:00.000Z");
const dayAgo = (d, extra = {}) => ({ createdAt: new Date(NOW.getTime() - d * 86400000).toISOString(), updatedAt: new Date(NOW.getTime() - d * 86400000).toISOString(), doneAt: null, ...extra });
const note = (id, text, project, days, extra = {}) => ({ id, text, project, ...dayAgo(days, extra) });
const doc = (notes) => ({ version: 1, notes });
const UI = { view: "open", project: null, q: "", order: "old", sel: null };

// ----- source -----
test("makeNote: source por defecto 'chat' y acepta chat, widget y notas", () => {
  assert.equal(N.makeNote({ text: "a" }, { id: "n-1", now: NOW }).source, "chat");
  for (const s of ["chat", "widget", "notas"]) assert.equal(N.makeNote({ text: "a", source: s }, { id: "n-1", now: NOW }).source, s);
});

test("makeNote: un source inválido tira error", () => {
  assert.throws(() => N.makeNote({ text: "a", source: "telegram" }, { id: "n-1", now: NOW }), /source/);
  assert.throws(() => N.makeNote({ text: "a", source: 3 }, { id: "n-1", now: NOW }), /source/);
});

test("validateNotes: source es opcional (notas viejas) pero si está debe ser válido", () => {
  const base = note("n-1", "x", null, 1);
  assert.equal(N.validateNotes(doc([base])).ok, true);
  assert.equal(N.validateNotes(doc([{ ...base, source: "widget" }])).ok, true);
  const bad = N.validateNotes(doc([{ ...base, source: "otro" }]));
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /source/);
});

test("noteSource: una nota vieja sin source cuenta como 'chat'; etiquetas legibles", () => {
  assert.equal(N.noteSource(note("n-1", "x", null, 1)), "chat");
  assert.equal(N.noteSource({ source: "widget" }), "widget");
  assert.equal(N.noteSourceLabel({ source: "chat" }), "desde el chat");
  assert.equal(N.noteSourceLabel({ source: "widget" }), "desde el widget");
  assert.equal(N.noteSourceLabel({ source: "notas" }), "desde Notas");
  assert.equal(N.noteSourceLabel({}), "desde el chat");
  assert.equal(N.noteSourceDetail({ source: "chat" }), "El chat, con nota:");
  assert.equal(N.noteSourceDetail({ source: "widget" }), "El widget");
  assert.equal(N.noteSourceDetail({ source: "notas" }), "Esta pantalla");
});

test("note.add valida source y lo guarda; note.update no lo cambia", () => {
  assert.equal(validateAction({ type: "note.add", text: "a", source: "notas" }).ok, true);
  const bad = validateAction({ type: "note.add", text: "a", source: "otro" });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /source/);
  const r = applyNotes(doc([]), { type: "note.add", text: "a", source: "widget" }, { newId: "n-9", now: NOW });
  assert.equal(r.note.source, "widget");
  assert.equal(applyNotes(doc([]), { type: "note.add", text: "a" }, { newId: "n-9", now: NOW }).note.source, "chat");
});

// ----- borrar con Deshacer -----
test("note.remove: el deshacer es note.restore y devuelve la nota idéntica", () => {
  const n = note("n-1", "Para borrar", "Kiosko", 3, { source: "widget" });
  const r = applyNotes(doc([n]), { type: "note.remove", id: "n-1" });
  assert.equal(r.doc.notes.length, 0);
  assert.equal(r.undo.type, "note.restore");
  assert.equal(validateAction(r.undo, { internal: true }).ok, true);
  assert.equal(validateAction(r.undo).ok, false, "el modelo no puede pedir note.restore");
  const back = applyNotes(r.doc, r.undo);
  assert.deepEqual(back.doc.notes, [n]);
  assert.equal(back.undo.type, "note.remove");
});

// ----- grupos, vistas y orden -----
const SAMPLE = doc([
  note("v1", "Vieja uno", "VelaGo", 13),
  note("v2", "Vieja dos", "VelaHair", 9),
  note("v3", "Justo una semana", "VelaGo", 7),
  note("r1", "Reciente", "Lunatic", 3),
  note("r2", "De hoy sin proyecto", null, 0),
  note("h1", "Hecha reciente", "Lunatic", 5, { doneAt: new Date(NOW.getTime() - 1 * 86400000).toISOString() }),
  note("h2", "Hecha vieja", "VelaGo", 9, { doneAt: new Date(NOW.getTime() - 4 * 86400000).toISOString() }),
]);
const ids = (g) => g.items.map((n) => n.id);

test("grupos: más de 7 días, esta semana (7 o menos) y hechas; sin grupos vacíos", () => {
  const m = N.notesScreenModel(SAMPLE, { ...UI, view: "all" }, NOW);
  assert.deepEqual(m.groups.map((g) => g.id), ["old", "week", "done"]);
  assert.deepEqual(ids(m.groups[0]), ["v1", "v2"]);
  assert.deepEqual(ids(m.groups[1]), ["v3", "r1", "r2"]);
  assert.deepEqual(ids(m.groups[2]), ["h1", "h2"], "la hecha más reciente primero");
  assert.equal(m.groups[0].name, "Esperan hace más de una semana");
  assert.equal(m.groups[1].name, "Esta semana");
  assert.equal(m.groups[2].name, "Hechas");
  const onlyWeek = N.notesScreenModel(doc([note("a", "x", null, 2)]), UI, NOW);
  assert.deepEqual(onlyWeek.groups.map((g) => g.id), ["week"]);
});

test("vistas: Abiertas no trae hechas, Hechas solo hechas, y los contadores son globales", () => {
  const open = N.notesScreenModel(SAMPLE, UI, NOW);
  assert.deepEqual(open.groups.map((g) => g.id), ["old", "week"]);
  const done = N.notesScreenModel(SAMPLE, { ...UI, view: "done" }, NOW);
  assert.deepEqual(done.groups.map((g) => g.id), ["done"]);
  assert.deepEqual(open.counts, { open: 5, done: 2, all: 7 });
  assert.deepEqual(done.counts, { open: 5, done: 2, all: 7 });
  assert.equal(open.counts.open, N.notesForPanel(SAMPLE).open.length, "igual al contador de la pestaña");
});

test("orden: más viejas primero por defecto; más nuevas invierte; hechas siempre por doneAt desc", () => {
  const oldFirst = N.notesScreenModel(SAMPLE, { ...UI, view: "all" }, NOW);
  assert.deepEqual(ids(oldFirst.groups[1]), ["v3", "r1", "r2"]);
  const newFirst = N.notesScreenModel(SAMPLE, { ...UI, view: "all", order: "new" }, NOW);
  assert.deepEqual(ids(newFirst.groups[0]), ["v2", "v1"]);
  assert.deepEqual(ids(newFirst.groups[1]), ["r2", "r1", "v3"]);
  assert.deepEqual(ids(newFirst.groups[2]), ["h1", "h2"]);
});

test("filtros: vista × proyecto × búsqueda sin acentos ni mayúsculas", () => {
  const all = doc([
    note("a", "Revisar la sincronización de citas", "VelaHair", 2),
    note("b", "Otra cosa de citas", "VelaGo", 2),
    note("c", "Sincronizacion en el widget", null, 2),
    note("d", "Sincronización vieja", "VelaHair", 2, { doneAt: NOW.toISOString() }),
  ]);
  const flat = (m) => m.groups.flatMap((g) => g.items.map((n) => n.id)).sort();
  assert.deepEqual(flat(N.notesScreenModel(all, { ...UI, q: "SINCRONIZACION" }, NOW)), ["a", "c"]);
  assert.deepEqual(flat(N.notesScreenModel(all, { ...UI, q: "sincronización", view: "all" }, NOW)), ["a", "c", "d"]);
  assert.deepEqual(flat(N.notesScreenModel(all, { ...UI, project: "VelaHair", view: "all" }, NOW)), ["a", "d"]);
  assert.deepEqual(flat(N.notesScreenModel(all, { ...UI, project: "velahair", q: "sincronizacion" }, NOW)), ["a"]);
  assert.deepEqual(flat(N.notesScreenModel(all, { ...UI, project: N.NO_PROJECT }, NOW)), ["c"]);
  assert.deepEqual(flat(N.notesScreenModel(all, { ...UI, q: "velago" }, NOW)), ["b"], "busca también en el proyecto");
});

test("vacío: 'filter' si hay notas pero ninguna coincide, 'none' si no hay ninguna", () => {
  assert.equal(N.notesScreenModel(SAMPLE, { ...UI, q: "zzzz" }, NOW).empty, "filter");
  assert.equal(N.notesScreenModel(doc([]), UI, NOW).empty, "none");
  assert.equal(N.notesScreenModel(null, UI, NOW).empty, "none");
  assert.equal(N.notesScreenModel(SAMPLE, UI, NOW).empty, null);
});

test("proyectos: cantidad de abiertas, 'Sin proyecto' al final, un color estable por nombre", () => {
  const m = N.notesScreenModel(SAMPLE, UI, NOW);
  assert.deepEqual(m.projects.map((p) => [p.name, p.open]), [["VelaGo", 2], ["Lunatic", 1], ["VelaHair", 1], [N.NO_PROJECT, 1]]);
  assert.equal(N.projectColorIndex("VelaGo"), N.projectColorIndex("velago"), "sin distinguir mayúsculas");
  assert.equal(N.projectColorIndex("VelaGo"), N.projectColorIndex("VelaGo"));
  const i = N.projectColorIndex("Lunatic");
  assert.ok(Number.isInteger(i) && i >= 0 && i < N.PROJECT_COLORS);
  assert.equal(m.projects.find((p) => p.name === "VelaGo").color, N.projectColorIndex("VelaGo"));
});

test("selección: la elegida se resuelve si existe; si fue borrada, sel es null", () => {
  assert.equal(N.notesScreenModel(SAMPLE, { ...UI, sel: "r1" }, NOW).sel.id, "r1");
  assert.equal(N.notesScreenModel(SAMPLE, { ...UI, sel: "borrada" }, NOW).sel, null);
});

test("tarjeta: la antigüedad sale de noteAgeLabel", () => {
  const m = N.notesScreenModel(SAMPLE, UI, NOW);
  assert.equal(N.noteAgeLabel(m.groups[0].items[0], NOW), "desde hace 13 días");
});

// ----- captura "Proyecto:" -----
test("parseNoteCapture: 'Nombre: texto' separa el proyecto; sin prefijo devuelve null", () => {
  assert.deepEqual(N.parseNoteCapture("VelaHair: el detalle no muestra la tarjeta", []), { project: "VelaHair", text: "el detalle no muestra la tarjeta", existing: false });
  assert.equal(N.parseNoteCapture("Sin prefijo, solo texto", []), null);
  assert.equal(N.parseNoteCapture("Dos puntos:sin espacio", []), null, "los dos puntos van seguidos de un espacio");
  assert.equal(N.parseNoteCapture("A: muy corto", []), null, "2 a 30 letras");
  assert.equal(N.parseNoteCapture(`${"x".repeat(31)}: largo`, []), null);
  assert.equal(N.parseNoteCapture("Proyecto 3: con número", []), null, "solo letras y espacios");
  assert.equal(N.parseNoteCapture("Lunatic Battery: avisar al 100", [])?.project, "Lunatic Battery");
  assert.equal(N.parseNoteCapture("VelaHair:   ", []), null, "sin texto después no es captura");
});

test("parseNoteCapture: si coincide con un proyecto existente (sin mayúsculas ni acentos) usa el existente", () => {
  assert.deepEqual(N.parseNoteCapture("velahair: algo", ["VelaGo", "VelaHair"]), { project: "VelaHair", text: "algo", existing: true });
  assert.deepEqual(N.parseNoteCapture("Reunión: algo", ["Reunion"]), { project: "Reunion", text: "algo", existing: true });
  assert.equal(N.parseNoteCapture("Nuevo: algo", ["VelaGo"]).existing, false);
});

// ----- acciones de la pantalla -----
test("notePlanTarget: 'del lunes' o 'de mañana' según el próximo día hábil", () => {
  assert.deepEqual(N.notePlanTarget({ key: "2026-12-14", label: "el lunes" }), { title: "Pasarla al plan del lunes", toast: "Sumada al plan del lunes", date: "2026-12-14" });
  assert.deepEqual(N.notePlanTarget({ key: "2026-12-13", label: "mañana" }), { title: "Pasarla al plan de mañana", toast: "Sumada al plan de mañana", date: "2026-12-13" });
  assert.equal(N.notePlanTarget({ key: null, label: "más adelante" }).date, null);
});

test("noteSessionFor: la sesión abierta del proyecto de la nota (sin mayúsculas ni acentos); cerradas no", () => {
  const sessions = [
    { name: "go-1", project: "VelaGo", state: "cerrada" },
    { name: "hair-1", project: "VelaHair", state: "en espera" },
    { name: "go-2", project: "velago", state: "trabajando" },
  ];
  assert.equal(N.noteSessionFor({ project: "VelaGo" }, sessions).name, "go-2");
  assert.equal(N.noteSessionFor({ project: "VELAHAIR" }, sessions).name, "hair-1");
  assert.equal(N.noteSessionFor({ project: "Lunatic" }, sessions), null);
  assert.equal(N.noteSessionFor({ project: null }, sessions), null);
  assert.equal(N.noteSessionFor({ project: "VelaGo" }, null), null);
});

test("noteProposeText: lleva el id de la nota", () => {
  assert.equal(N.noteProposeText({ id: "n-4", text: "Arreglar   el widget" }), "Proponé esta mejora (nota n-4): Arreglar el widget");
});

test("noteContextLabel: lo que Claude ve de la nota", () => {
  assert.equal(N.noteContextLabel({ project: "VelaGo", doneAt: null }), "La ve como mejora pendiente de VelaGo");
  assert.equal(N.noteContextLabel({ project: null, doneAt: null }), "La ve como mejora pendiente");
  assert.equal(N.noteContextLabel({ project: "VelaGo", doneAt: "2026-12-01T10:00:00.000Z" }), "Ya no la ve: está hecha");
});
