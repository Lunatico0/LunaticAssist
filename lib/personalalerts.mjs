// Avisos del calendario personal con condición opcional (data/personal.json). Lógica pura, sin IO.
// Un evento puede llevar condition: { type: "weeklyUsageBelow", value: 85 } (value: 1 a 100). A la hora del
// aviso el server mira el uso semanal de state.json: si se cumple avisa normal; si no, no avisa y reagenda el
// evento al siguiente día hábil a la misma hora, dejando el registro en event.postponed.
import { localDateKey, localTime, zonedToUtc, addDays, weekdayOf } from "./time.mjs";

export const CONDITION_TYPES = Object.freeze(["weeklyUsageBelow"]);
const MAX_POSTPONED = 20;
const MAX_SKIP_DAYS = 14;

/** Condición válida o Error. null, undefined y "" significan sin condición (devuelve null). */
export function normalizeCondition(c) {
  if (c === null || c === undefined || c === "") return null;
  if (typeof c !== "object" || Array.isArray(c)) throw new Error("La condición tiene que ser un objeto {type, value}.");
  if (!CONDITION_TYPES.includes(c.type)) throw new Error(`Condición desconocida: ${CONDITION_TYPES.join(", ")}.`);
  const n = Number(c.value);
  if (c.value === null || c.value === "" || typeof c.value === "boolean" || !Number.isFinite(n) || n < 1 || n > 100) throw new Error("El valor de la condición tiene que ser un número de 1 a 100 (% del uso semanal).");
  return { type: c.type, value: n };
}

/** Texto simple de la condición, para la UI y los registros. */
export function conditionText(c) {
  if (!c || c.type !== "weeklyUsageBelow") return "";
  return `Avisa solo si el uso semanal está por debajo de ${c.value} %`;
}

/**
 * ¿Se cumple la condición con el uso de state.json? usage: state.usage ({ windows: { seven_day: { pct, resetsAt } } }).
 * Una semanal ya reiniciada (su resetsAt pasó) cuenta como 0 %. Sin dato de uso no se puede comprobar:
 * met true con pct null, para no perder el aviso. Sin condición: met true.
 */
export function checkCondition(cond, usage, now = new Date()) {
  if (!cond) return { met: true, pct: null, reason: null };
  const w = usage && usage.windows && usage.windows.seven_day;
  if (!w || !Number.isFinite(w.pct)) return { met: true, pct: null, reason: null };
  const pct = w.resetsAt && now >= new Date(w.resetsAt) ? 0 : w.pct;
  if (cond.type === "weeklyUsageBelow") {
    const met = pct < cond.value;
    return { met, pct, reason: met ? null : `uso semanal ${pct} %, no está por debajo de ${cond.value} %` };
  }
  return { met: true, pct: null, reason: null };
}

/** Siguiente día hábil (workdays: 0 domingo a 6 sábado) después de dateKey. Sin días hábiles, el día siguiente. */
export function nextWorkday(dateKey, workdays) {
  const days = Array.isArray(workdays) && workdays.length ? workdays : null;
  let k = addDays(dateKey, 1);
  for (let i = 0; days && i < 7 && !days.includes(weekdayOf(k)); i++) k = addDays(k, 1);
  return k;
}

/** Clave del aviso de un evento: id y horario de inicio (un evento reagendado vuelve a avisar en su nueva hora). */
export const alertKey = (ev) => `${ev.id}@${ev.start}`;

/**
 * Eventos con condición a los que ya les toca el aviso: empezaron (start <= now), no terminaron y todavía no tienen
 * aviso hecho (alerted: Set de alertKey). Los de foco y los que ya pasaron quedan afuera.
 */
export function dueConditionalAlerts(doc, now, alerted = new Set()) {
  const t = now.getTime();
  return ((doc && doc.events) || []).filter((e) => e && e.condition && !e.focus
    && Date.parse(e.start) <= t && t < Date.parse(e.end) && !alerted.has(alertKey(e)));
}

/**
 * Reagenda el evento al siguiente día hábil a la misma hora (y la misma duración) y anota en postponed por qué.
 * Si el evento cruza de día, la fecha de inicio es la que cuenta. No muta: devuelve { doc, before, after }.
 */
export function postponeEvent(doc, id, { reason, pct = null, workdays, now = new Date() }) {
  const i = (doc.events || []).findIndex((e) => e.id === id);
  if (i < 0) throw new Error(`No existe el evento personal ${id}.`);
  const before = doc.events[i];
  const s = new Date(before.start);
  const dur = Date.parse(before.end) - Date.parse(before.start);
  const startKey = localDateKey(s);
  const when = localTime(s);
  // Siempre a partir del día de hoy: nunca se reagenda a una fecha que ya pasó.
  let k = nextWorkday(startKey, workdays);
  for (let g = 0; k <= localDateKey(now) && g < MAX_SKIP_DAYS; g++) k = nextWorkday(k, workdays);
  const start = zonedToUtc(k, when).toISOString();
  const end = new Date(Date.parse(start) + dur).toISOString();
  const entry = { at: now.toISOString(), from: before.start, to: start, reason: reason || "no se cumple la condición", ...(pct !== null ? { weeklyPct: pct } : {}) };
  const after = { ...before, start, end, postponed: [...(before.postponed || []), entry].slice(-MAX_POSTPONED), updatedAt: now.toISOString() };
  const events = doc.events.slice();
  events[i] = after;
  return { doc: { ...doc, events }, before, after };
}
