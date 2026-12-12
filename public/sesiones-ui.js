// Lógica pura de la pantalla Sesiones (SESIONES-UI.md): grupos por lo que te necesitan, punto de estado,
// barra de contexto, pedidos pendientes, motivo de "te necesita", pestañas según el ancho y línea de tiempo.
// Sin DOM y sin imports de ../lib/ (el navegador no los sirve): la prueba es test/sesiones-screen.test.mjs.
import { applyPending } from "./hoy.js";

/** Los grupos de la lista de Abiertas, en orden. inactiva va con En espera. */
export const GROUPS = Object.freeze([
  { id: "need", label: "Te necesitan", states: ["te necesita"] },
  { id: "replied", label: "Respondieron", states: ["respondió"] },
  { id: "working", label: "Trabajando", states: ["trabajando"] },
  { id: "waiting", label: "En espera", states: ["en espera", "inactiva"] },
]);

// La ventana de contexto de la sesión: la spec no la define, así que es una constante (ver el reporte).
export const CONTEXT_WINDOW = 200000;
export const CONTEXT_WARN_PCT = 75;
// Por debajo de este ancho el resumen baja como cuarta pestaña.
export const RESUMEN_BREAKPOINT = 1280;

const ms = (iso) => (iso ? Date.parse(iso) : NaN);
/** Última actividad de una sesión del registro (ms), o 0 sin ninguna. */
export function lastActivityMs(s) {
  const t = [ms(s && s.lastInAt), ms(s && s.lastOutAt)].filter((n) => !Number.isNaN(n));
  return t.length ? Math.max(...t) : 0;
}
const isClosed = (s) => Boolean(s && (s.state === "cerrada" || s.closedAt));
const byRecent = (a, b) => lastActivityMs(b) - lastActivityMs(a) || String(a.name).localeCompare(String(b.name));

/** Abiertas y Cerradas (estas, por cierre más reciente). */
export function splitSessions(list) {
  const all = Array.isArray(list) ? list : [];
  const open = all.filter((s) => !isClosed(s)).sort(byRecent);
  const closed = all.filter(isClosed).sort((a, b) => ms(b.closedAt) - ms(a.closedAt) || byRecent(a, b));
  return { open, closed };
}

/** Los grupos con algo adentro, cada uno de la más reciente a la más vieja. Las cerradas no entran. */
export function groupSessions(list) {
  const { open } = splitSessions(list);
  return GROUPS.map((g) => ({ id: g.id, label: g.label, items: open.filter((s) => g.states.includes(s.state)) })).filter((g) => g.items.length);
}

const STATES = {
  "te necesita": { s: "need", label: "Te necesita", tone: "warning" },
  "respondió": { s: "replied", label: "Respondió", tone: "info" },
  trabajando: { s: "working", label: "Trabajando", tone: "success" },
  "en espera": { s: "idle", label: "En espera", tone: "neutral" },
  inactiva: { s: "inactive", label: "Inactiva", tone: "neutral" },
  cerrada: { s: "closed", label: "Cerrada", tone: "neutral" },
};
/** Punto (data-s), texto y tono del chip de un estado del registro. Desconocido: gris. */
export function stateView(state) {
  return STATES[state] || STATES["en espera"];
}

/**
 * Barra de contexto: pct (0 a 100, null sin dato) y tono. Desde el 75 % (incluido) es amarilla y avisa.
 * tokens: contexto actual de la sesión (/api/spend, bySession.contextTokens).
 */
export function contextView(tokens, windowSize = CONTEXT_WINDOW) {
  if (!Number.isFinite(tokens) || tokens < 0 || !(windowSize > 0)) return { pct: null, tone: "none", warn: false, text: "" };
  const raw = Math.min(100, (tokens / windowSize) * 100);
  const warn = raw >= CONTEXT_WARN_PCT;
  return {
    pct: Math.round(raw), tone: warn ? "warn" : "ok", warn,
    text: warn ? "Casi llena: el próximo pedido grande conviene en una sesión nueva con resumen." : "",
  };
}

/**
 * Por qué te necesita una sesión, de sus ítems abiertos en la cola. Gana el permiso (la sesión está frenada),
 * después la pregunta; una trabada sin permiso o cualquier otro ítem queda como "stuck" u "other".
 * Devuelve { kind: "permission"|"question"|"stuck"|"other", itemId, at, title, text, tool } o null.
 */
export function needReason(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return null;
  const pick = (f) => list.find(f);
  const perm = pick((i) => i.kind === "stuck" && /permiso/i.test(String(i.title || "")));
  const q = pick((i) => i.kind === "question" || i.kind === "decision");
  const stuck = pick((i) => i.kind === "stuck");
  const it = perm || q || stuck || list[0];
  const kind = perm ? "permission" : q ? "question" : stuck ? "stuck" : "other";
  const tool = perm ? ((/apruebes\s+(\S+)\s+en su terminal/i.exec(String(perm.text || "")) || [])[1] || null) : null;
  return { kind, itemId: it.id || null, at: it.createdAt || null, title: String(it.title || ""), text: String(it.text || ""), tool };
}

const TABS = ["conversacion", "cambios", "memoria", "vista", "resumen"];
/** Las pestañas del hilo según el ancho: Resumen es la cuarta solo por debajo de 1280 px. */
export function sesTabsFor(width, project) {
  const tabs = [
    { value: "conversacion", label: "Conversación" },
    { value: "cambios", label: "Cambios" },
    { value: "memoria", label: project ? `Memoria de ${project}` : "Memoria del proyecto" },
    { value: "vista", label: "Vista" },
  ];
  if (width < RESUMEN_BREAKPOINT) tabs.push({ value: "resumen", label: "Resumen" });
  return tabs;
}
/** La pestaña a mostrar: una desconocida cae en Conversación, y Resumen solo existe en pantalla angosta. */
export function tabForWidth(tab, width) {
  if (!TABS.includes(tab)) return "conversacion";
  if (tab === "resumen" && !(width < RESUMEN_BREAKPOINT)) return "conversacion";
  return tab;
}

/**
 * Pedidos pendientes de "Pedir": a cada hilo con pedido se le suma el mensaje pendiente; cuando la sesión ya
 * contestó (y el asistente no lo está mandando todavía) el pedido se olvida. No muta lo que recibe.
 * Devuelve { threads, pending }.
 */
export function resolvePending(threads, pending, me, asking = null) {
  const next = { ...(pending || {}) };
  const out = (threads || []).map((t) => {
    const p = next[t.name];
    if (!p) return t;
    const x = applyPending(t, p, me);
    if (x.answered && asking !== t.name) delete next[t.name];
    return x;
  });
  return { threads: out, pending: next };
}

/** Cómo se ve una sesión cerrada, según quién la cerró; null si está abierta. */
export function closedView(s) {
  if (!s || !s.closedAt) return null;
  const by = s.closedBy === "auto" ? "auto" : "usuario";
  return {
    by,
    text: by === "auto"
      ? "Se cerró sola al ver que su terminal ya no estaba. Si le pedís algo o te escribe, se reabre sola."
      : "La cerraste. Si le pedís algo o te escribe, se reabre sola.",
  };
}

const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}...` : t; };
/**
 * Línea de tiempo de "Hoy" (de la más vieja a la más nueva): los mensajes de hoy, los commits y las corridas de
 * CI. La apertura va primero si se sabe quién abrió la sesión (el registro no guarda la hora: se pone con el
 * primer hecho del día, salvo que el registro traiga openedAt de hoy). isToday(iso): si esa fecha es de hoy. Devuelve [{ at, text, tone }].
 */
export function dayTimeline({ session, msgs = [], commits = [], ci = [], me = "", isToday = () => true } = {}) {
  const ev = [];
  for (const m of msgs || []) {
    if (!m || !m.ts || !isToday(m.ts)) continue;
    if (m.from === me || m.from === "asistente (inbox)") ev.push({ at: m.ts, text: `Le pediste: ${clip(m.body, 80)}`, tone: "brand" });
    else {
      const q = m.question === true || /\?\s*$/.test(String(m.body || "").trim());
      ev.push({ at: m.ts, text: q ? "Respondió con una pregunta" : "Respondió", tone: q ? "warning" : "info" });
    }
  }
  const today = (commits || []).filter((c) => c && c.at && isToday(c.at)).sort((a, b) => ms(a.at) - ms(b.at));
  today.forEach((c, i) => ev.push({ at: c.at, text: `${i === 0 ? "Primer commit" : "Commit"}: ${clip(c.subject, 70)}`, tone: "success" }));
  for (const r of ci || []) {
    if (!r || !r.at || !isToday(r.at)) continue;
    const what = r.result === "success" ? "CI en verde" : r.result === "failure" ? "CI en rojo" : "CI corriendo";
    ev.push({ at: r.at, text: `${what}${r.title ? ` en ${clip(r.title, 50)}` : ""}`, tone: r.result === "success" ? "success" : r.result === "failure" ? "danger" : "info" });
  }
  ev.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const openedToday = Boolean(session && session.openedAt && isToday(session.openedAt));
  if ((ev.length || openedToday) && session && session.openedBy) {
    ev.unshift({ at: openedToday ? session.openedAt : ev[0].at, text: session.openedBy === "usuario" ? "La abriste vos" : "La abrió el asistente", tone: "neutral" });
  }
  return ev;
}

/**
 * Un mensaje del hilo: de qué lado va (los del asistente a la derecha), quién habla y si es un pedido tuyo
 * sin mandar todavía (pending, "Vos") o una receta ("Receta: X" va aparte, como etiqueta). El registro no
 * distingue "Vos, desde Vista": se ve como Lunatic (ver el reporte).
 */
export function msgView(m, me) {
  const mine = Boolean(m) && (m.from === me || m.from === "asistente (inbox)");
  const pending = Boolean(m && m.pending);
  const rec = /^Receta:\s*(.+)$/i.exec(String((m && m.body) || "").trim());
  return { mine, pending, author: mine ? (pending ? "Vos" : "Lunatic") : String((m && m.from) || ""), recipe: rec ? rec[1] : null };
}
