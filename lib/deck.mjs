// Estado liviano para LunaticDeck: GET /api/deck y el evento SSE "deck". Sin costos ni nada de
// lo que arma /api/chat por conversación: solo recorre los mensajes que ya están en la cache.
import { summaryOf } from "./summary.mjs";

const msgTime = (m) => {
  const t = Date.parse(m && m.ts);
  return Number.isFinite(t) ? t : 0;
};

// Mensajes que le llegan a Patricio: respuestas del asistente y avisos de sesiones de Claude Code.
// summaryOf ya cae a la primera oración del content cuando no hay línea RESUMEN, así que sirve igual para los dos.
const isIncoming = (m) => Boolean(m) && (m.role === "assistant" || m.role === "agent");

const lastOf = (conv, msg) => ({
  conversationId: conv.id,
  title: msg.role === "agent" ? String(msg.project || msg.from || "").trim() : "Asistente",
  summary: summaryOf(msg) || "",
  content: msg.content || "",
  suggestions: Array.isArray(msg.suggestions) ? [...msg.suggestions] : [],
  ts: msg.ts || null,
});

/**
 * Qué ve el deck. unanswered: cantidad de MENSAJES entrantes (role "assistant", o "agent" por un aviso de
 * una sesión de Claude Code, ver appendAgentReply en lib/chat.mjs) de TODAS las conversaciones con ts mayor
 * que readAt, el marcador "leído hasta" (epoch ms) que mueve cualquier interacción de Patricio con la UI.
 * Ya no importa quién habló último en la conversación. Con readAt null cuenta todos los entrantes; un
 * mensaje sin ts válido nunca cuenta cuando hay marcador.
 * state: waiting (hay sin leer) > thinking (algo está respondiendo) > idle.
 * last: el más reciente entre los sin leer; si no hay, el último entrante de cualquier conversación;
 * null si no hay ninguno.
 */
export function computeDeck(conversations, { thinking = false, readAt = null } = {}) {
  const mark = Number.isFinite(readAt) ? readAt : null;
  let unanswered = 0;
  let pending = null; // { conv, msg } el más reciente entre los sin leer
  let any = null; // { conv, msg } el último entrante en cualquier conversación
  for (const conv of conversations || []) {
    for (const msg of (conv && conv.messages) || []) {
      if (!isIncoming(msg)) continue;
      if (!any || msgTime(msg) >= msgTime(any.msg)) any = { conv, msg };
      if (mark === null || msgTime(msg) > mark) {
        unanswered++;
        if (!pending || msgTime(msg) >= msgTime(pending.msg)) pending = { conv, msg };
      }
    }
  }
  const pick = pending || any;
  return {
    version: 1,
    state: unanswered > 0 ? "waiting" : thinking ? "thinking" : "idle",
    unanswered,
    last: pick ? lastOf(pick.conv, pick.msg) : null,
  };
}

/**
 * Igual que computeDeck pero con la carga de conversaciones: si algo falla, state "error".
 * opts.thinking y opts.readAt aceptan un valor o una función (sync o async) que lo devuelve.
 */
export async function deckSafe(load, opts = {}) {
  try {
    const thinking = typeof opts.thinking === "function" ? Boolean(opts.thinking()) : Boolean(opts.thinking);
    const readAt = typeof opts.readAt === "function" ? await opts.readAt() : opts.readAt;
    return computeDeck(await load(), { thinking, readAt: readAt ?? null });
  } catch {
    return { version: 1, state: "error", unanswered: 0, last: null };
  }
}

/** Lo que, si cambia, hay que avisarle al deck. */
export const deckKey = (d) => `${d.state}|${d.unanswered}|${d.last ? `${d.last.conversationId}|${d.last.ts}` : ""}`;

/**
 * Avisa por emit(deck) solo cuando cambia state, unanswered o last.conversationId/ts. Sin timers:
 * el server llama a refresh() en los puntos donde ya emite chat-updated, agent-reply, data-changed y
 * cuando mueve el marcador de lectura. readAt (valor o función) es el marcador "leído hasta".
 * Las llamadas se encadenan, así dos refresh seguidos no emiten lo mismo dos veces.
 * baseline() toma el estado actual como ya conocido, sin emitir.
 */
export function createDeckNotifier({ load, thinking = () => false, readAt = null, emit }) {
  let key = null;
  let chain = Promise.resolve();
  const step = (silent) => {
    chain = chain.catch(() => {}).then(async () => {
      const d = await deckSafe(load, { thinking, readAt });
      const k = deckKey(d);
      if (k === key) return;
      key = k;
      if (!silent) emit(d);
    });
    return chain;
  };
  return { refresh: () => step(false), baseline: () => step(true) };
}
