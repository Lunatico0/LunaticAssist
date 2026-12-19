// "Te necesitan" se limpia con el chat: después de un turno, una llamada liviana a Claude (sonnet)
// decide si lo hablado ya cubre ESA tarjeta, con marcadores concretos (misma persona, mismo proyecto
// o grupo y mismo tema). Nunca por un nombre suelto. Ante la duda, la tarjeta queda.
// Lo que arma el texto y filtra es puro; el one-shot recibe runClaude inyectable.
import { buildSyncArgs, runClaude } from "./claude.mjs";
import { getProfile } from "./profile.mjs";

const P = getProfile();
const WORKSPACE = P.workspace.cwd;
const USER = P.user.displayName;

export const ATTENDED_MODEL = "sonnet";
/** Cuántos turnos anteriores (además del último) ve el modelo. */
export const CONTEXT_TURNS = 2;
/** Tarjetas de sistema (sesión fría o trabada, CI): no se cierran por hablar en el chat. */
const SKIP_KINDS = new Set(["cold", "stuck", "github"]);
const MAX_ITEMS = 8;

export const ATTENDED_SCHEMA = {
  type: "object",
  required: ["covered"],
  properties: {
    covered: {
      type: "array",
      description: "Solo las tarjetas que la conversación ya cubre. Vacío si hay duda.",
      items: {
        type: "object",
        required: ["id", "samePerson", "sameProject", "sameTopic"],
        properties: {
          id: { type: "string" },
          samePerson: { type: "boolean", description: "La conversación habla de la misma persona que la tarjeta." },
          sameProject: { type: "boolean", description: "Y del mismo proyecto o grupo (no otro distinto)." },
          sameTopic: { type: "boolean", description: "Y del mismo tema o pedido concreto." },
        },
      },
    },
  },
};

const ROLE = [
  `Sos un filtro interno del asistente de ${USER}. Sin herramientas.`,
  "Te paso lo que se habló en un turno del chat y las tarjetas abiertas de 'Te necesitan'. Decidí cuáles ya quedaron cubiertas por esa conversación.",
  "Cubierta = la conversación ya trató ESE mensaje concreto de la tarjeta: lo leyó, lo resumió o lo respondió, aunque el resumen esté en otro idioma o con otras palabras.",
  "Tiene que cumplirse además: misma persona, mismo chat o grupo (un chat privado sin grupo NO es lo mismo que un grupo como [DevX]) y mismo tema o pedido concreto.",
  "Nombrar a la misma persona no alcanza: Mati por el grupo VelaStudio y Mati por VelaGo son cosas distintas; otro mensaje de la misma persona en otro chat tampoco queda cubierto.",
  "Mirá los turnos anteriores y el último: el resumen puede estar en cualquiera. Si el mensaje de la tarjeta se trató de verdad, marcala; si no, NO.",
].join("\n");

const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const words = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
const GENERIC = new Set(["teams", "outlook", "planner", "github", "asistente", "lunatic", "sistema", "para", "como", "pero", "porque", "sobre", "desde", "hasta", "esta", "este", "esto", "tiene", "hace", "sigue", "sin"]);
const NAME_STOP = new Set(["de", "la", "el", "en", "un", "una", "los", "las", "del", "por", "con", "que", "se", "te", "me", "mi", "su", "al", "lo", "no", "si", "ya", "es", "a", "y", "o", "the", "and", "for"]);
const oneLine =(s) => String(s || "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 3).trimEnd() + "..." : s);

const turnText = (turn) => `${(turn && turn.user) || ""}\n${(turn && turn.assistant) || ""}`;

/** Las tarjetas abiertas (no de sistema) que nombran a alguien o algo del turno. Es solo el filtro de costo: decide Claude. */
export function candidateItems(items, turn) {
  const seen = new Set(words(turnText(turn)));
  const has = (w) => w.length >= 4 && !GENERIC.has(w) && seen.has(w);
  // El nombre de quien escribe vale aunque sea corto ("KC", "Lee"): no es una palabra suelta del tema.
  const hasName = (w) => w.length >= 2 && !GENERIC.has(w) && !NAME_STOP.has(w) && seen.has(w);
  return (items || []).filter((it) => it && it.status === "open" && !SKIP_KINDS.has(it.kind))
    .filter((it) => words(it.from).some(hasName) || [...words(it.project), ...words(it.title)].some(has))
    .slice(0, MAX_ITEMS);
}

export const NOV_PREFIX = "nov:";

/** Las novedades de Teams y Outlook sin ver, con la forma de una tarjeta (id con prefijo para no chocar con la cola). */
export function novedadItems(doc) {
  return ((doc && doc.items) || [])
    .filter((n) => n && !n.seen && (n.source === "teams" || n.source === "outlook") && n.id)
    .map((n) => ({
      id: NOV_PREFIX + n.id, status: "open", kind: n.source,
      from: n.sender || n.title || "", project: n.chat || "", title: n.title || "",
      text: (n.full && n.full.status === "ok" && n.full.text) || n.text || n.body || "",
    }));
}

const turnLines = (t, n) => [`${USER}: ${clip(oneLine(t && t.user), n)}`, `Asistente: ${clip(oneLine(t && t.assistant), n)}`];

/** Prompt del one-shot: los últimos turnos (prev, más viejos primero, recortados) y el texto de cada tarjeta candidata. */
export function attendedPrompt(turn, items, prev = []) {
  const cards = items.map((it) => [
    `- id: ${it.id}`,
    `  de: ${it.from}${it.project ? ` (proyecto o grupo: ${it.project})` : ""}`,
    it.title ? `  título: ${oneLine(it.title)}` : null,
    `  texto: ${clip(oneLine(it.detail ? `${it.text} ${it.detail}` : it.text), 400)}`,
  ].filter(Boolean).join("\n")).join("\n");
  const before = (prev || []).slice(-CONTEXT_TURNS);
  return [
    ...(before.length ? ["Turnos anteriores de la conversación:", ...before.flatMap((t) => turnLines(t, 700)), ""] : []),
    "Último turno:",
    ...turnLines(turn, 1500),
    "",
    "Tarjetas abiertas:",
    cards,
    "",
    "Devolvé en covered solo las tarjetas cuyo mensaje concreto ya se trató, con misma persona, mismo chat o grupo y mismo tema. Ante la duda, devolvé vacío.",
  ].join("\n");
}

/**
 * Los ids de las tarjetas que el turno ya cubre. Sin candidatas no llama a Claude. Si algo falla,
 * devuelve [] (las tarjetas quedan). Un id solo vale si es de una candidata y Claude marcó las tres.
 */
export async function decideAttended({ items, turn, prev = [], run = runClaude, cwd = WORKSPACE, timeoutMs = 60 * 1000, log = console.log }) {
  const say = (m) => { try { log(`te-necesitan: ${m}`); } catch { /* el log nunca rompe */ } };
  const cands = candidateItems(items, turn);
  if (!cands.length) { say("sin candidatas, no se llama a Claude"); return []; }
  const args = buildSyncArgs({ schema: ATTENDED_SCHEMA, tools: [], model: ATTENDED_MODEL, systemPrompt: ROLE });
  let res;
  try {
    res = await run({ args, prompt: attendedPrompt(turn, cands, prev), cwd, timeoutMs }).promise;
  } catch (e) { say(`${cands.length} candidatas, error: ${(e && e.message) || e}`); return []; }
  if (!res || res.limited || res.timedOut) { say(`${cands.length} candidatas, ${res && res.timedOut ? "timeout" : "límite de uso o sin respuesta"}`); return []; }
  const r = res.result || {};
  let s = r.structured;
  if (!s && r.text) { try { s = JSON.parse(r.text); } catch { s = null; } }
  if (!r.ok || !s || !Array.isArray(s.covered)) { say(`${cands.length} candidatas, respuesta inválida${r.error ? ": " + r.error : ""}`); return []; }
  const ok = new Set(cands.map((i) => i.id));
  const out = [...new Set(s.covered.filter((c) => c && ok.has(c.id) && c.samePerson === true && c.sameProject === true && c.sameTopic === true).map((c) => c.id))];
  say(`${cands.length} candidatas (${cands.map((c) => c.id).join(", ")}), cerró ${out.length ? out.join(", ") : "ninguna"}`);
  return out;
}

/**
 * Los últimos n turnos (usuario + respuesta) de una conversación. El último lleva assistantText si se
 * pasa (la respuesta recién terminada). Devuelve { turn, prev } con prev más viejo primero; null sin turnos.
 */
export function recentTurns(messages, assistantText, n = CONTEXT_TURNS + 1) {
  const turns = [];
  for (const m of messages || []) {
    if (!m) continue;
    if (m.role === "user") turns.push({ user: m.content || "", assistant: "" });
    else if (m.role === "assistant" && turns.length) { const t = turns[turns.length - 1]; t.assistant = t.assistant ? `${t.assistant}\n${m.content || ""}` : m.content || ""; }
  }
  if (!turns.length) return null;
  if (assistantText) turns[turns.length - 1].assistant = assistantText;
  const last = turns.slice(-n);
  return { turn: last[last.length - 1], prev: last.slice(0, -1) };
}
