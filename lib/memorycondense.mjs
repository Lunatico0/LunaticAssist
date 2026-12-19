// memory.add con un texto largo no falla: una llamada liviana a Claude (haiku) lo condensa a una
// línea de MEMORY_LINE_MAX caracteres. Si la llamada falla, se corta el texto (clipLine): nunca se pierde.
// El one-shot recibe runClaude inyectable, como attended.mjs.
import { buildSyncArgs, runClaude } from "./claude.mjs";
import { getProfile } from "./profile.mjs";
import { MEMORY_LINE_MAX, clipLine } from "./memory.mjs";

const P = getProfile();
export const CONDENSE_MODEL = "haiku";

export const CONDENSE_SCHEMA = {
  type: "object",
  required: ["line"],
  properties: { line: { type: "string", description: `Una sola línea, hasta ${MEMORY_LINE_MAX} caracteres.` } },
};

const ROLE = [
  `Sos un filtro interno del asistente de ${P.user.displayName}. Sin herramientas.`,
  `Condensá el texto a UNA línea de ${MEMORY_LINE_MAX} caracteres como máximo, para guardarla en la memoria de un proyecto.`,
  "Conservá solo la decisión, la persona clave, la convención o lo que no hay que repetir, y que sirva en semanas.",
  "Sin relatos, sin logs, sin links largos, sin lo que ya está en el código o en git. Sin viñeta ni saltos de línea. Mismo idioma del texto.",
].join("\n");

/**
 * { text, condensed, cut? }: el texto como viene si entra en la línea; si no, condensado por Claude y,
 * si eso falla o se pasa, cortado (cut). condensed dice que hubo que resumirlo.
 */
export async function condenseMemoryText(text, { run = runClaude, cwd = P.workspace.cwd, timeoutMs = 60 * 1000 } = {}) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= MEMORY_LINE_MAX) return { text: clean, condensed: false };
  try {
    const args = buildSyncArgs({ schema: CONDENSE_SCHEMA, tools: [], model: CONDENSE_MODEL, systemPrompt: ROLE });
    const res = await run({ args, prompt: `Texto a condensar:\n${clean.slice(0, 8000)}`, cwd, timeoutMs }).promise;
    const r = (res && res.result) || {};
    let s = r.structured;
    if (!s && r.text) { try { s = JSON.parse(r.text); } catch { s = null; } }
    if (!res.limited && !res.timedOut && r.ok && s && typeof s.line === "string") {
      const line = s.line.replace(/\s+/g, " ").replace(/^[-*]\s+/, "").trim();
      if (line) return { text: clipLine(line), condensed: true, cut: line.length > MEMORY_LINE_MAX };
    }
  } catch { /* cae al corte */ }
  return { text: clipLine(clean), condensed: true, cut: true };
}
