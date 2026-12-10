// Gasto de tokens de las sesiones de Claude Code, leído de sus transcripts. Claude Code guarda cada
// sesión en ~/.claude/projects/<carpeta>/<sessionId>.jsonl (y sus subagentes en <sessionId>/subagents/
// agent-*.jsonl); la carpeta pesa GB, así que solo se leen archivos con mtime dentro de la ventana, en
// streaming, y se filtra por texto antes de parsear. Lógica pura (usageEntries, effectiveTokens,
// contextTokens, summarizeSpend, coldSessions, transcriptPath) más dos helpers de I/O (readTranscript,
// scanSpend) con fs inyectable para los tests.
import * as realFs from "node:fs";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import { localDateKey, addDays, zonedToUtc } from "./time.mjs";

// El cache de prompt vence a la hora: si una sesión viva lleva más de COLD_IDLE_MS quieta, el próximo
// mensaje relee TODO el contexto a precio lleno (escritura de cache). Solo importa si el contexto es
// grande, por eso el piso COLD_MIN_CONTEXT.
export const COLD_IDLE_MS = 60 * 60 * 1000;
export const COLD_MIN_CONTEXT = 100000;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Ruta del transcript de una sesión: el cwd con todo lo que no es [a-zA-Z0-9] cambiado por "-". */
export function transcriptPath(projectsDir, cwd, sessionId) {
  return path.join(projectsDir, String(cwd || "").replace(/[^a-zA-Z0-9]/g, "-"), `${sessionId}.jsonl`);
}

/**
 * De líneas de texto de un transcript: { entries, name, cwd }. entries: una por message.id (un mismo
 * mensaje se repite en varias líneas, un bloque de contenido por línea, con el mismo usage); se ignora
 * el modelo "<synthetic>". Sin desglose de cache_creation, todo cuenta como escritura de 5m.
 * name: el último customTitle/agentName. cwd: el de la primera línea que lo tenga.
 */
export function usageEntries(lines) {
  const byId = new Map();
  let name = "", cwd = "", anon = 0;
  for (const raw of lines || []) {
    if (typeof raw !== "string" || !raw) continue;
    const wantsUsage = raw.includes('"usage"');
    const wantsName = raw.includes('"customTitle"') || raw.includes('"agentName"');
    const wantsCwd = !cwd && raw.includes('"cwd"');
    if (!wantsUsage && !wantsName && !wantsCwd) continue;
    let o;
    try { o = JSON.parse(raw); } catch { continue; }
    if (!isObj(o)) continue;
    if (wantsCwd && typeof o.cwd === "string" && o.cwd) cwd = o.cwd;
    if (wantsName) {
      const n = o.customTitle || o.agentName;
      if (typeof n === "string" && n) name = n;
    }
    const m = o.message;
    if (o.type !== "assistant" || !isObj(m) || !isObj(m.usage) || m.model === "<synthetic>") continue;
    const u = m.usage;
    const total = num(u.cache_creation_input_tokens);
    const cc = isObj(u.cache_creation) ? u.cache_creation : null;
    const w1 = cc ? num(cc.ephemeral_1h_input_tokens) : 0;
    const w5 = cc ? num(cc.ephemeral_5m_input_tokens) : total;
    const id = typeof m.id === "string" && m.id ? m.id : `anon-${anon++}`;
    byId.set(id, {
      id, at: typeof o.timestamp === "string" ? o.timestamp : "", model: String(m.model || ""),
      input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens),
      cacheWrite5m: w5, cacheWrite1h: w1,
    });
  }
  return { entries: [...byId.values()], name, cwd };
}

/**
 * Tokens equivalentes a entrada: input + escritura 5m x1.25 + escritura 1h x2 + lectura de cache x0.1 +
 * output x5 (ratios de precio de Anthropic). Solo es comparable dentro de un mismo modelo: no pondera
 * entre modelos (un token de Opus y uno de Haiku suman igual).
 */
export function effectiveTokens(u) {
  return Math.round(num(u.input) + num(u.cacheWrite5m) * 1.25 + num(u.cacheWrite1h) * 2 + num(u.cacheRead) * 0.1 + num(u.output) * 5);
}

/** Tamaño del contexto que se relee: el último entry por `at` (input + cache leído + cache escrito). 0 si no hay. */
export function contextTokens(entries) {
  let last = null;
  for (const e of entries || []) if (!last || String(e.at) >= String(last.at)) last = e;
  return last ? num(last.input) + num(last.cacheRead) + num(last.cacheWrite5m) + num(last.cacheWrite1h) : 0;
}

const cache = new Map();

/** Lee un transcript en streaming y devuelve { entries, name, cwd }. Cache en memoria por path+mtimeMs+size. */
export async function readTranscript(file, fsDeps = realFs) {
  const st = fsDeps.statSync(file);
  const key = `${file}|${st.mtimeMs}|${st.size}`;
  if (cache.has(key)) return cache.get(key);
  const keep = [];
  let haveCwd = false;
  const stream = fsDeps.createReadStream(file, { encoding: "utf8" });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const l of rl) {
    if (l.includes('"usage"') || l.includes('"customTitle"') || l.includes('"agentName"')) keep.push(l);
    else if (!haveCwd && l.includes('"cwd"')) { keep.push(l); haveCwd = true; }
  }
  const res = usageEntries(keep);
  for (const k of cache.keys()) if (k.startsWith(file + "|")) cache.delete(k);
  cache.set(key, res);
  return res;
}

const lastAtOf = (entries) => entries.reduce((m, e) => (e.at > m ? e.at : m), "");
const baseName = (p) => String(p || "").split(/[\\/]+/).filter(Boolean).pop() || "";

/**
 * Recorre las carpetas de proyecto y devuelve registros { sessionId, project, name, file, lastAt,
 * contextTokens, entries, subagent } de los .jsonl con mtime dentro de la ventana de `days` días locales
 * (incluido hoy). Los subagentes salen como registros aparte con subagent: true y el sessionId de su sesión.
 * project = basename del cwd de la primera línea que lo tenga; si no hay, el nombre de la carpeta.
 */
export async function scanSpend({ projectsDir = path.join(os.homedir(), ".claude", "projects"), now = new Date(), days = 7, fsDeps = realFs } = {}) {
  const startMs = zonedToUtc(addDays(localDateKey(now), -(days - 1))).getTime();
  const inWindow = (f) => { try { return fsDeps.statSync(f).mtimeMs >= startMs; } catch { return false; } };
  const ls = (d) => { try { return fsDeps.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
  const out = [];
  for (const dir of ls(projectsDir)) {
    if (!dir.isDirectory()) continue;
    const folder = path.join(projectsDir, dir.name);
    const mains = new Map();
    for (const f of ls(folder)) {
      if (!f.isFile() || !f.name.endsWith(".jsonl")) continue;
      const file = path.join(folder, f.name);
      if (!inWindow(file)) continue;
      const r = await readTranscript(file, fsDeps);
      const sessionId = f.name.slice(0, -6);
      const rec = { sessionId, project: baseName(r.cwd) || dir.name, name: r.name, file, lastAt: lastAtOf(r.entries), contextTokens: contextTokens(r.entries), entries: r.entries, subagent: false };
      mains.set(sessionId, rec);
      out.push(rec);
    }
    for (const sd of ls(folder)) {
      if (!sd.isDirectory()) continue;
      const subDir = path.join(folder, sd.name, "subagents");
      for (const f of ls(subDir)) {
        if (!f.isFile() || !f.name.endsWith(".jsonl")) continue;
        const file = path.join(subDir, f.name);
        if (!inWindow(file)) continue;
        const r = await readTranscript(file, fsDeps);
        const parent = mains.get(sd.name);
        out.push({
          sessionId: sd.name, project: parent ? parent.project : (baseName(r.cwd) || dir.name), name: parent ? parent.name : "",
          file, lastAt: lastAtOf(r.entries), contextTokens: contextTokens(r.entries), entries: r.entries, subagent: true,
        });
      }
    }
  }
  return out;
}

const zero = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, effective: 0, messages: 0 });
function add(t, e) {
  t.input += e.input; t.output += e.output; t.cacheRead += e.cacheRead;
  t.cacheWrite += e.cacheWrite5m + e.cacheWrite1h; t.effective += effectiveTokens(e); t.messages += 1;
}
const bucket = () => ({ today: zero(), week: zero(), subagents: { today: zero(), week: zero() } });
function addTo(b, e, isToday, inWeek, sub) {
  if (inWeek) { add(b.week, e); if (sub) add(b.subagents.week, e); }
  if (isToday) { add(b.today, e); if (sub) add(b.subagents.today, e); }
}

/**
 * Totales de gasto. today: mismo día local que now; week: los últimos 7 días locales incluido hoy. Los
 * subagentes suman al total de su sesión y proyecto, y además se informan aparte en subagents. Todo
 * ordenado por effective de la semana, descendente. Sesiones y proyectos sin gasto en la semana no salen.
 */
export function summarizeSpend(scanned, now = new Date()) {
  const todayKey = localDateKey(now), weekFrom = addDays(todayKey, -6);
  const total = bucket();
  const projects = new Map(), sessions = new Map(), models = new Map();
  for (const rec of scanned || []) {
    const sub = Boolean(rec.subagent);
    for (const e of rec.entries || []) {
      const t = Date.parse(e.at);
      if (Number.isNaN(t)) continue;
      const k = localDateKey(new Date(t));
      const isToday = k === todayKey, inWeek = k >= weekFrom && k <= todayKey;
      if (!inWeek) continue;
      addTo(total, e, isToday, inWeek, false);
      if (!projects.has(rec.project)) projects.set(rec.project, { project: rec.project, ...bucket() });
      addTo(projects.get(rec.project), e, isToday, inWeek, sub);
      if (!sessions.has(rec.sessionId)) sessions.set(rec.sessionId, { sessionId: rec.sessionId, name: "", project: rec.project, lastAt: "", contextTokens: 0, ...bucket() });
      addTo(sessions.get(rec.sessionId), e, isToday, inWeek, sub);
      if (!models.has(e.model)) models.set(e.model, { model: e.model, ...bucket() });
      addTo(models.get(e.model), e, isToday, inWeek, false);
    }
    if (!sub && sessions.has(rec.sessionId)) {
      const s = sessions.get(rec.sessionId);
      s.name = rec.name || s.name; s.lastAt = rec.lastAt; s.contextTokens = rec.contextTokens;
    }
  }
  const byWeek = (a, b) => b.week.effective - a.week.effective;
  return {
    today: total.today, week: total.week,
    byProject: [...projects.values()].sort(byWeek),
    bySession: [...sessions.values()].sort(byWeek),
    byModel: [...models.values()].sort(byWeek).map(({ model, today, week }) => ({ model, today, week })),
  };
}

/**
 * Sesiones vivas con el cache de prompt vencido: lastAt más viejo que idleMs y contexto >= minContext.
 * liveFiles: salida de parseSessionFile (match por sessionId). Ordenadas por contextTokens, descendente.
 */
export function coldSessions(liveFiles, scannedSessions, nowMs, { idleMs = COLD_IDLE_MS, minContext = COLD_MIN_CONTEXT } = {}) {
  const byId = new Map();
  for (const s of scannedSessions || []) if (!s.subagent) byId.set(s.sessionId, s);
  const out = [];
  for (const f of liveFiles || []) {
    const s = f && f.sessionId ? byId.get(f.sessionId) : null;
    if (!s) continue;
    const last = Date.parse(s.lastAt);
    if (Number.isNaN(last) || nowMs - last <= idleMs || s.contextTokens < minContext) continue;
    out.push({ name: f.name || s.name || "", sessionId: s.sessionId, idleMin: Math.floor((nowMs - last) / 60000), contextTokens: s.contextTokens });
  }
  return out.sort((a, b) => b.contextTokens - a.contextTokens);
}
