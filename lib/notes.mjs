// Notas de mejora (data/notes.json): ideas de fixes y mejoras chicas que el usuario dicta
// sobre las apps, para proponer. No son tareas ni van por día. Lógica pura: la usan las
// acciones (lib/actions.mjs), el contexto del modelo y la vista Hoy (se sirve en /lib/notes.mjs).
import { localDateKey, shortDate } from "./time.mjs";

export const EMPTY_NOTES = Object.freeze({ version: 1, notes: Object.freeze([]) });
export const NOTE_TEXT_MAX = 1000;
export const NOTE_PROJECT_MAX = 60;
/** De dónde vino la nota: el chat ("nota:"), el widget o la pantalla Notas. Las notas viejas no lo traen: cuentan como "chat". */
export const NOTE_SOURCES = Object.freeze(["chat", "widget", "notas"]);
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isIso = (v) => typeof v === "string" && ISO_RE.test(v) && !Number.isNaN(Date.parse(v));

function cleanText(t) {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  if (!s) throw new Error("La nota necesita texto.");
  if (s.length > NOTE_TEXT_MAX) throw new Error(`El texto de la nota es demasiado largo (máximo ${NOTE_TEXT_MAX}).`);
  return s;
}

/** null, undefined o vacío: sin proyecto. */
function cleanProject(p) {
  if (p === undefined || p === null) return null;
  if (typeof p !== "string") throw new Error("El proyecto de la nota es un texto.");
  const s = p.replace(/\s+/g, " ").trim();
  if (s.length > NOTE_PROJECT_MAX) throw new Error(`El proyecto de la nota es demasiado largo (máximo ${NOTE_PROJECT_MAX}).`);
  return s || null;
}

function cleanSource(v) {
  if (v === undefined || v === null) return "chat";
  if (!NOTE_SOURCES.includes(v)) throw new Error(`El source de la nota es ${NOTE_SOURCES.join(", ")}.`);
  return v;
}

const docOf = (doc) => (doc && Array.isArray(doc.notes) ? doc : { version: 1, notes: [] });

function findIndex(doc, id) {
  const i = doc.notes.findIndex((n) => n.id === id);
  if (i < 0) throw new Error(`No existe la nota ${id}.`);
  return i;
}

/** Nota nueva, abierta. Tira Error con el motivo. */
export function makeNote(input, { id, now = new Date() }) {
  const ts = now.toISOString();
  return { id, text: cleanText(input && input.text), project: cleanProject(input && input.project), source: cleanSource(input && input.source), createdAt: ts, updatedAt: ts, doneAt: null };
}

export function validateNotes(doc) {
  const errors = [];
  if (!isObj(doc)) return { ok: false, errors: ["Las notas no son un objeto."] };
  if (doc.version !== 1) errors.push("version debe ser 1");
  if (!Array.isArray(doc.notes)) return { ok: false, errors: [...errors, "notes debe ser una lista"] };
  const ids = new Set();
  doc.notes.forEach((n, i) => {
    const w = `notes[${i}]`;
    if (!isObj(n)) return errors.push(`${w}: no es un objeto`);
    if (typeof n.id !== "string" || !n.id) errors.push(`${w}.id vacío`);
    else if (ids.has(n.id)) errors.push(`${w}.id repetido`);
    else ids.add(n.id);
    if (typeof n.text !== "string" || !n.text.trim()) errors.push(`${w}.text vacío`);
    if (n.project !== null && typeof n.project !== "string") errors.push(`${w}.project es texto o null`);
    if ("source" in n && !NOTE_SOURCES.includes(n.source)) errors.push(`${w}.source es ${NOTE_SOURCES.join(", ")}`);
    if (!isIso(n.createdAt) || !isIso(n.updatedAt)) errors.push(`${w}: createdAt y updatedAt en ISO UTC con Z`);
    if (n.doneAt !== null && !isIso(n.doneAt)) errors.push(`${w}.doneAt es null o ISO UTC con Z`);
  });
  return { ok: errors.length === 0, errors };
}

/** Cambia solo lo pedido (text, project). project null la deja sin proyecto. */
export function updateNote(doc, id, patch, now = new Date()) {
  const base = docOf(doc);
  const i = findIndex(base, id);
  const before = base.notes[i];
  const after = { ...before };
  if ("text" in patch) after.text = cleanText(patch.text);
  if ("project" in patch) after.project = cleanProject(patch.project);
  after.updatedAt = now.toISOString();
  const notes = base.notes.slice();
  notes[i] = after;
  return { doc: { ...base, notes }, before, after };
}

/** Marca o desmarca. Marcar una ya hecha no le cambia la fecha; at fuerza la fecha (deshacer). */
export function setNoteDone(doc, id, done, now = new Date(), { at = null } = {}) {
  const base = docOf(doc);
  const i = findIndex(base, id);
  const before = base.notes[i];
  const doneAt = done ? (at || before.doneAt || now.toISOString()) : null;
  const after = doneAt === before.doneAt ? before : { ...before, doneAt, updatedAt: now.toISOString() };
  const notes = base.notes.slice();
  notes[i] = after;
  return { doc: { ...base, notes }, before, after };
}

export function removeNote(doc, id) {
  const base = docOf(doc);
  const removed = base.notes[findIndex(base, id)];
  return { doc: { ...base, notes: base.notes.filter((n) => n.id !== id) }, removed };
}

export function restoreNote(doc, note) {
  const base = docOf(doc);
  if (base.notes.some((n) => n.id === note.id)) throw new Error("Esa nota ya existe.");
  return { ...base, notes: [...base.notes, note] };
}

const byCreated = (a, b) => String(a.createdAt).localeCompare(String(b.createdAt));

/**
 * Lo que muestra la vista Hoy: todas las abiertas y las hechas HOY (zona del perfil), la más
 * vieja primero. Una hecha queda en su lugar (tachada) y desaparece al día siguiente.
 */
export function visibleNotes(doc, now = new Date()) {
  const today = localDateKey(now);
  return docOf(doc).notes
    .filter((n) => !n.doneAt || localDateKey(new Date(n.doneAt)) === today)
    .sort(byCreated);
}

/**
 * Lo que muestra la pantalla Notas: abiertas (la más vieja primero) y hechas (la hecha más
 * reciente primero). Tolera un doc null.
 */
export function notesForPanel(doc) {
  const all = docOf(doc).notes;
  return {
    open: all.filter((n) => !n.doneAt).sort(byCreated),
    done: all.filter((n) => n.doneAt).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt))),
  };
}

const dayNumber = (key) => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 86400000;

/** "desde hoy", "desde ayer", "desde hace N días" (hasta 13) o "desde el D/MM". */
export function noteAgeLabel(note, now = new Date()) {
  const key = localDateKey(new Date(note.createdAt));
  const days = dayNumber(localDateKey(now)) - dayNumber(key);
  if (days <= 0) return "desde hoy";
  if (days === 1) return "desde ayer";
  if (days < 14) return `desde hace ${days} días`;
  return `desde el ${shortDate(key)}`;
}

// ----- pantalla Notas -----
export const NO_PROJECT = "Sin proyecto";
/** Cantidad de colores de la paleta categórica con que se pintan los proyectos. */
export const PROJECT_COLORS = 5;
export const NOTE_STALE_DAYS = 7;

/** Minúsculas, sin acentos y con espacios colapsados: para comparar nombres y buscar. */
export const foldText = (s) => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

export const noteSource = (n) => (n && NOTE_SOURCES.includes(n.source) ? n.source : "chat");
const SOURCE_LABEL = { chat: "desde el chat", widget: "desde el widget", notas: "desde Notas" };
const SOURCE_DETAIL = { chat: "El chat, con nota:", widget: "El widget", notas: "Esta pantalla" };
export const noteSourceLabel = (n) => SOURCE_LABEL[noteSource(n)];
export const noteSourceDetail = (n) => SOURCE_DETAIL[noteSource(n)];

/** Días enteros desde que se creó la nota (zona del perfil). */
export function noteAgeDays(note, now = new Date()) {
  return dayNumber(localDateKey(now)) - dayNumber(localDateKey(new Date(note.createdAt)));
}

/** Índice estable (0 a PROJECT_COLORS-1) del color de un proyecto: hash del nombre sin mayúsculas ni acentos. */
export function projectColorIndex(name) {
  let h = 5381;
  for (const ch of foldText(name)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return h % PROJECT_COLORS;
}

const projKey = (p) => foldText(p || NO_PROJECT);
const projOf = (n) => n.project || NO_PROJECT;

/** Proyectos de las notas con su cantidad de abiertas: más abiertas primero, "Sin proyecto" al final. */
function projectList(all) {
  const map = new Map();
  for (const n of all) {
    const name = projOf(n), k = projKey(name);
    const cur = map.get(k) || { name, key: k, open: 0, color: projectColorIndex(name) };
    if (!n.doneAt) cur.open += 1;
    map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => (a.name === NO_PROJECT) - (b.name === NO_PROJECT) || b.open - a.open || a.name.localeCompare(b.name, "es"));
}

/**
 * Todo lo que pinta la pantalla Notas. ui: { view: "open"|"done"|"all", project: nombre|null,
 * q, order: "old"|"new", sel: id|null }. Los contadores de las vistas no dependen de los filtros.
 * empty: "none" (no hay notas), "filter" (ninguna coincide) o null.
 */
export function notesScreenModel(doc, ui = {}, now = new Date()) {
  const all = docOf(doc).notes;
  const { view = "open", project = null, q = "", order = "old", sel = null } = ui;
  const counts = { open: all.filter((n) => !n.doneAt).length, done: all.filter((n) => n.doneAt).length, all: all.length };
  const pk = project ? projKey(project) : null, query = foldText(q);
  const shown = all.filter((n) => {
    if (view === "open" && n.doneAt) return false;
    if (view === "done" && !n.doneAt) return false;
    if (pk && projKey(projOf(n)) !== pk) return false;
    if (query && !foldText(`${n.text} ${n.project || ""}`).includes(query)) return false;
    return true;
  });
  const byAge = (a, b) => (order === "new" ? -1 : 1) * byCreated(a, b);
  const open = shown.filter((n) => !n.doneAt).sort(byAge);
  const groups = [
    { id: "old", name: "Esperan hace más de una semana", items: open.filter((n) => noteAgeDays(n, now) > NOTE_STALE_DAYS) },
    { id: "week", name: "Esta semana", items: open.filter((n) => noteAgeDays(n, now) <= NOTE_STALE_DAYS) },
    { id: "done", name: "Hechas", items: shown.filter((n) => n.doneAt).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt))) },
  ].filter((g) => g.items.length);
  return {
    counts, projects: projectList(all), groups,
    total: shown.length,
    empty: all.length === 0 ? "none" : shown.length === 0 ? "filter" : null,
    sel: (sel && all.find((n) => n.id === sel)) || null,
  };
}

const CAPTURE_PREFIX = /^([A-Za-zÁÉÍÓÚÜáéíóúüñÑ ]{2,30}):\s+([\s\S]*\S)$/;
/** "Proyecto: texto" al principio de lo que se escribe: { project, text, existing } o null. Usa el proyecto existente si el nombre coincide sin mayúsculas ni acentos. */
export function parseNoteCapture(raw, projects = []) {
  const m = CAPTURE_PREFIX.exec(String(raw ?? "").trim());
  if (!m) return null;
  const typed = m[1].replace(/\s+/g, " ").trim();
  if (typed.length < 2) return null;
  const found = projects.find((p) => projKey(p) === projKey(typed));
  return { project: found || typed, text: m[2].trim(), existing: Boolean(found) };
}

/** Qué dice el botón "pasar al plan" y su toast, según el próximo día hábil ({ key, label } de nextWorkday). */
export function notePlanTarget(next) {
  const label = (next && next.label) || "más adelante";
  const date = (next && next.key) || null;
  const of = label.startsWith("el ") ? `del ${label.slice(3)}` : label === "mañana" ? "de mañana" : label;
  return { title: `Pasarla al plan ${of}`, toast: `Sumada al plan ${of}`, date };
}

/** La sesión no cerrada del proyecto de la nota (la primera de la lista, que viene con la más activa arriba), o null. */
export function noteSessionFor(note, sessions) {
  if (!note || !note.project || !Array.isArray(sessions)) return null;
  const k = projKey(note.project);
  return sessions.find((s) => s.state !== "cerrada" && s.project && projKey(s.project) === k) || null;
}

/** Texto que "Proponerla en el chat" deja para mandar: lleva el id de la nota. */
export const noteProposeText = (note) => `Proponé esta mejora (nota ${note.id}): ${String(note.text).replace(/\s+/g, " ").trim()}`;

/** Lo que Claude ve de la nota (fila "Para Claude" del detalle). */
export function noteContextLabel(note) {
  if (note.doneAt) return "Ya no la ve: está hecha";
  return `La ve como mejora pendiente${note.project ? ` de ${note.project}` : ""}`;
}

const clip = (s, n) => (s.length > n ? s.slice(0, n - 3).trimEnd() + "..." : s);

/** Notas abiertas para el contexto del modelo: una línea compacta por nota, con su id. "" si no hay. */
export function openNotesPrompt(doc) {
  const open = docOf(doc).notes.filter((n) => !n.doneAt).sort(byCreated);
  if (!open.length) return "";
  return ["Notas de mejora abiertas (id [proyecto]: texto):", ...open.map((n) => `- ${n.id}${n.project ? ` [${clip(n.project, 60)}]` : ""}: ${clip(n.text, 160)}`)].join("\n");
}
