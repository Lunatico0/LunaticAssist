// Teams commits feed: buffer del día (commits.json), Logging off del día (logoff.json) y el archivo
// permanente (work-commits.txt). Portado de teams-commits/store.mjs con la carpeta como parámetro:
// nada de rutas globales, así el server, los CLI y los tests usan la misma lógica.
// Mismo formato de archivos y mismo logoff.lock que el feed viejo, para convivir durante la transición.
import { readFile } from "node:fs/promises";
import {
  existsSync, openSync, writeSync, closeSync, statSync, unlinkSync, readFileSync, writeFileSync,
  renameSync, appendFileSync, readSync, mkdirSync, copyFileSync, readdirSync, rmSync, watch as fsWatch,
} from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

const MONTH_ABBR = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTHS_CAP = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const LOCK_TIMEOUT_MS = 5000;
const LOCK_STALE_MS = 30000;
const BACKUP_KEEP = 14;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** "YYYY-MM-DD" en hora local del sistema (el server y los CLI pasan su propia fecha del perfil). */
export function todayLocal(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Carpeta del feed: env ASISTENTE_FEED_DIR o el perfil (feed.dir). En test, solo una carpeta dentro del temporal.
 * En test solo vale una carpeta dentro del temporal: un test jamás abre los datos reales.
 */
export function resolveFeedDir({ env = process.env, profile = null, test = false } = {}) {
  const dir = env.ASISTENTE_FEED_DIR || (profile && profile.feed && profile.feed.dir) || null;
  if (!dir) return null;
  const abs = path.resolve(dir);
  if (test) {
    const rel = path.relative(path.resolve(tmpdir()), abs);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  }
  return abs;
}

/** work-commits.txt: env ASISTENTE_FEED_ARCHIVE o un nivel arriba de la carpeta del feed. */
export function defaultArchivePath(dir, env = process.env) {
  return env.ASISTENTE_FEED_ARCHIVE ? path.resolve(env.ASISTENTE_FEED_ARCHIVE) : path.join(dir, "..", "work-commits.txt");
}

// ---------- fechas ----------

// "2026-07-08" -> "July 8, 2026"
export function formatHeaderDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS_CAP[m - 1]} ${d}, ${y}`;
}

function iso(y, m, d) {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// Lee un header de fecha en cualquiera de las formas que aparecen en el txt.
// "# July 8, 2026" | "# 07/08" | "07/08/2026" | "**04/03**" | "25/2" (DD/MM)
export function parseHeaderDate(line) {
  const s = line.replace(/^#+\s*/, "").replace(/\*\*/g, "").trim();
  let m = s.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const mo = MONTH_ABBR.indexOf(m[1].toLowerCase().slice(0, 3));
    if (mo >= 0) return iso(+m[3], mo + 1, +m[2]);
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  if (m) {
    const a = +m[1], b = +m[2], y = m[3] ? +m[3] : 2026;
    let mo, d;
    if (a > 12 && b <= 12) { d = a; mo = b; } // DD/MM (ej. "25/2")
    else { mo = a; d = b; }                   // MM/DD (default)
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return iso(y, mo, d);
  }
  return null;
}

// ---------- archivo permanente (parser canónico) ----------

// Parsea work-commits.txt a entries planas con la misma forma que el buffer: { date, project, title, bullets }.
export function parseArchive(text) {
  const entries = [];
  let curDate = null, curProject = null, curCommit = null;
  for (const raw of text.replace(/\r/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) continue;
    if (/^#\s+/.test(line)) {
      const d = parseHeaderDate(line);
      if (d) { curDate = d; curProject = null; curCommit = null; }
      continue;
    }
    if (/^##\s+/.test(line)) {
      curProject = line.replace(/^##\s+/, "").replace(/\*\*/g, "").trim();
      curCommit = null;
      continue;
    }
    if (/^###\s+/.test(line)) {
      curCommit = {
        date: curDate,
        project: curProject || "(sin proyecto)",
        title: line.replace(/^###\s+/, "").replace(/\*\*/g, "").trim(),
        bullets: [],
      };
      if (curDate) entries.push(curCommit);
      continue;
    }
    if (/^-\s+/.test(line) && !/^-{3,}\s*$/.test(line.trim())) {
      if (curCommit) curCommit.bullets.push(line.replace(/^-\s+/, "").trim());
      continue;
    }
    // resto (notas sueltas del final, etc.): se ignora para el display
  }
  return entries;
}

// ---------- agrupación + render ----------

// Clave tolerante: ignora mayúsculas, espacios y guiones ("Kiosko POS" / "Kio-sko  pos").
function normKey(s) {
  return s.trim().toLowerCase().replace(/[\s\-_]+/g, "");
}

export function groupEntries(entries, date) {
  const groups = new Map(); // normKey -> { project, commits }
  for (const e of entries.filter((x) => x.date === date)) {
    const key = normKey(e.project);
    if (!groups.has(key)) groups.set(key, { project: e.project.trim(), commits: [] });
    groups.get(key).commits.push({ title: e.title, bullets: e.bullets });
  }
  return [...groups.values()];
}

export function toMarkdown(date, groups) {
  const lines = [`# ${formatHeaderDate(date)}`, ""];
  for (const g of groups) {
    lines.push(`## ${g.project}`, "");
    for (const c of g.commits) {
      lines.push(`### ${c.title}`, "");
      for (const b of c.bullets) lines.push(`- ${b}`);
      lines.push("");
    }
  }
  return lines.join("\n").trimEnd() + "\n";
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Markdown inline mínimo: `code` y **bold**.
function inlineMd(s) {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

// HTML semántico y limpio: Teams lo mapea a su formato nativo al pegar.
export function toHtml(date, groups) {
  const parts = [`<h1>${escapeHtml(formatHeaderDate(date))}</h1>`];
  for (const g of groups) {
    parts.push(`<h2>${escapeHtml(g.project)}</h2>`);
    for (const c of g.commits) {
      parts.push(`<h3>${inlineMd(c.title)}</h3>`);
      if (c.bullets.length) {
        parts.push("<ul>");
        for (const b of c.bullets) parts.push(`<li>${inlineMd(b)}</li>`);
        parts.push("</ul>");
      }
    }
  }
  return parts.join("\n");
}

// ---------- Logging off: helpers puros ----------

function normalizeMd(s) {
  return String(s).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

// Valida un ítem: un bullet de primer nivel ("- ") y sub-bullets indentados.
export function normalizeItem(md) {
  const lines = normalizeMd(md).split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim());
  if (!lines.length || !/^- \S/.test(lines[0])) {
    throw new Error('The item must start with "- " (one top-level bullet).');
  }
  const bad = lines.slice(1).find((l) => !/^\s/.test(l));
  if (bad) {
    throw new Error(`The item must be ONE top-level bullet; sub-bullets go indented. Offending line: "${bad}"`);
  }
  return lines.join("\n");
}

// El bloque "Next:" de un proyecto. Texto vacío lo borra (devuelve null).
export function normalizeNext(md) {
  const lines = normalizeMd(md).split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim());
  if (!lines.length) return null;
  if (/^- Next:/.test(lines[0])) return lines.join("\n");
  return ["- Next:", ...lines.map((l) => (/^\s/.test(l) ? l : "  " + (/^- /.test(l) ? l : "- " + l)))].join("\n");
}

// Markdown generado desde los ítems, en el formato del equipo.
export function renderLogoffItems(projects) {
  const blocks = [];
  for (const p of projects) {
    const lines = p.items.map((it) => it.md);
    if (p.next) lines.push(p.next);
    if (lines.length) blocks.push(`#### ${p.name}\n\n${lines.join("\n")}`);
  }
  return ["## Logging off", ...blocks].join("\n\n") + "\n";
}

// Markdown del Logging off a HTML, como lo muestra Teams: headings, bullets anidados, **bold** y `code`.
export function logoffToHtml(markdown) {
  const out = [];
  let depth = 0; // cantidad de <ul> abiertos
  const closeTo = (d) => {
    while (depth > d) { out.push("</li></ul>"); depth--; }
  };
  for (const raw of String(markdown).replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\t/g, "  ").replace(/\s+$/, "");
    if (!line.trim()) continue; // una línea vacía no corta una lista
    const bullet = line.match(/^( *)[-*]\s+(.*)$/);
    if (bullet) {
      const level = Math.floor(bullet[1].length / 2);
      const target = level + 1;
      if (depth > target) { closeTo(target); out.push("</li><li>"); }
      else if (depth === target) out.push("</li><li>");
      else while (depth < target) { out.push("<ul><li>"); depth++; }
      out.push(inlineMd(bullet[2]));
      continue;
    }
    closeTo(0);
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const n = heading[1].length;
      out.push(`<h${n}>${inlineMd(heading[2])}</h${n}>`);
    } else {
      out.push(`<p>${inlineMd(line.trim())}</p>`);
    }
  }
  closeTo(0);
  return out.join("");
}

/** Estado del Logging off de hoy: "vacio" | "armando" | "final" | "viejo". */
export function logoffStateOf({ points = 0, hasFinal = false, finalStale = false } = {}) {
  if (!hasFinal) return points > 0 ? "armando" : "vacio";
  return finalStale ? "viejo" : "final";
}

/** "2026-12" -> { from: "2026-12-01", to: "2026-12-31" }. */
export function monthRange(ym) {
  const [y, m] = String(ym).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: iso(y, m, 1), to: iso(y, m, last) };
}

// ---------- locks y escritura atómica ----------

// Toma el lock (creación exclusiva), corre fn y lo suelta. Reintenta con backoff corto hasta ~5 s;
// un lock con más de 30 s es de un proceso muerto y se borra.
async function withLock(lockPath, fn) {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const start = Date.now();
  let delay = 10;
  for (;;) {
    try {
      const fd = openSync(lockPath, "wx");
      try { writeSync(fd, token); } finally { closeSync(fd); }
      break;
    } catch (err) {
      if (err.code !== "EEXIST" && err.code !== "EPERM" && err.code !== "EACCES") throw err;
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch { /* lo soltaron entre medio: reintentar */ }
      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new Error(`Could not take ${lockPath} within ${LOCK_TIMEOUT_MS / 1000} s.`);
      }
      await sleep(delay + Math.floor(Math.random() * delay));
      delay = Math.min(delay * 2, 200);
    }
  }
  try {
    return await fn();
  } finally {
    try {
      // Solo se borra si sigue siendo nuestro.
      if (readFileSync(lockPath, "utf8") === token) unlinkSync(lockPath);
    } catch { /* ya no está */ }
  }
}

// tmp + rename, con reintentos: en Windows el rename falla si otro proceso tiene el destino abierto.
async function atomicWriteJson(file, data) {
  const tmp = file + ".tmp";
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, file);
      return;
    } catch (err) {
      if (i >= 20 || !["EPERM", "EBUSY", "EACCES"].includes(err.code)) throw err;
      await sleep(25);
    }
  }
}

// Última parte del archivo (solo la cola: work-commits.txt pesa MB).
function readTail(file, bytes) {
  const fd = openSync(file, "r");
  try {
    const size = statSync(file).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** Misma carpeta (en Windows sin distinguir mayúsculas). */
export function sameFeedDir(a, b) {
  if (!a || !b) return false;
  const x = path.resolve(a), y = path.resolve(b);
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/**
 * El backup diario del asistente es de la carpeta configurada (feed.dir del perfil). Una carpeta
 * distinta (un shim de prueba, un ASISTENTE_FEED_DIR a mano) no lo escribe: pisaría el real.
 * Sin feed.dir en el perfil, la carpeta sale del env y vale esa.
 */
export function backupAllowed(dir, profile) {
  const conf = profile && profile.feed && profile.feed.dir;
  return !conf || sameFeedDir(conf, dir);
}

// ---------- el feed de una carpeta ----------

/**
 * Operaciones del feed sobre una carpeta. today: función que da la fecha local "YYYY-MM-DD".
 * archivePath: work-commits.txt. backupRoot: donde van las copias diarias (sin él no hay backup).
 */
export function createFeed({ dir, archivePath, backupRoot = null, today = todayLocal } = {}) {
  if (!dir) throw new Error("createFeed needs a dir.");
  const archive = archivePath || defaultArchivePath(dir);
  const storePath = path.join(dir, "commits.json");
  const commitsLock = path.join(dir, "commits.lock");
  const logoffPath = path.join(dir, "logoff.json");
  const logoffLock = path.join(dir, "logoff.lock");
  const flushLogPath = path.join(dir, "flush.log");

  // ---------- buffer (commits.json) ----------

  async function readStore() {
    if (!existsSync(storePath)) return { entries: [] };
    try {
      const data = JSON.parse((await readFile(storePath, "utf8")) || "{}");
      return { entries: Array.isArray(data.entries) ? data.entries : [] };
    } catch {
      return { entries: [] };
    }
  }

  const writeStore = (store) => atomicWriteJson(storePath, store);

  async function addEntry({ project, title, bullets, date, ts }) {
    return withLock(commitsLock, async () => {
      const store = await readStore();
      store.entries.push({
        date: date || today(),
        project: String(project).trim(),
        title: String(title).trim(),
        bullets: (bullets || []).map((b) => String(b).trim()).filter(Boolean),
        ts: ts || new Date().toISOString(),
      });
      await writeStore(store);
      return store;
    });
  }

  // ---------- archivo permanente ----------

  // El archivo real pesa MB: se re-parsea solo si cambió su mtime o su tamaño.
  let archiveCache = null; // { key, entries }

  async function readArchiveEntries() {
    if (!existsSync(archive)) { archiveCache = null; return []; }
    try {
      const st = statSync(archive);
      const key = `${st.mtimeMs}:${st.size}`;
      if (archiveCache && archiveCache.key === key) return archiveCache.entries;
      const entries = parseArchive(await readFile(archive, "utf8"));
      archiveCache = { key, entries };
      return entries;
    } catch {
      return [];
    }
  }

  // Todos los días con datos (buffer + archivo), más nuevos primero.
  async function allDays() {
    const buf = (await readStore()).entries.map((e) => e.date);
    const arc = (await readArchiveEntries()).map((e) => e.date);
    return [...new Set([...buf, ...arc])].sort().reverse();
  }

  // Entradas de un día. El buffer gana (más fresco); si el día no está, se lee del archivo.
  async function entriesForDate(date) {
    const buf = (await readStore()).entries.filter((e) => e.date === date);
    if (buf.length) return { entries: buf, source: "buffer" };
    return { entries: (await readArchiveEntries()).filter((e) => e.date === date), source: "archive" };
  }

  // Commits y proyectos por día entre from y to (inclusive); solo días con commits.
  // Misma regla que entriesForDate: si el día está en el buffer gana el buffer.
  async function daySummaries(from, to) {
    const inRange = (d) => typeof d === "string" && d >= from && d <= to;
    const buf = (await readStore()).entries.filter((e) => inRange(e.date));
    const bufDays = new Set(buf.map((e) => e.date));
    const arc = (await readArchiveEntries()).filter((e) => inRange(e.date) && !bufDays.has(e.date));
    const acc = new Map(); // fecha -> { count, keys }
    for (const e of [...buf, ...arc]) {
      if (!acc.has(e.date)) acc.set(e.date, { count: 0, keys: new Set() });
      const a = acc.get(e.date);
      a.count++;
      a.keys.add(normKey(String(e.project || "")));
    }
    const out = {};
    for (const d of [...acc.keys()].sort()) out[d] = { count: acc.get(d).count, projects: acc.get(d).keys.size };
    return out;
  }

  // { "2026-12-01": 6, ... } de un mes, solo días con commits.
  async function monthCounts(ym) {
    const { from, to } = monthRange(ym);
    const sums = await daySummaries(from, to);
    const out = {};
    for (const d of Object.keys(sums)) if (sums[d].count > 0) out[d] = sums[d].count;
    return out;
  }

  // Vuelca el MD del día al archivo y limpia ese día del buffer. Idempotente por día: si el archivo ya
  // termina con ese mismo bloque (otro flush corrió a la vez), no lo repite.
  async function archiveDay(date) {
    return withLock(commitsLock, async () => {
      const store = await readStore();
      const groups = groupEntries(store.entries, date);
      if (!groups.length) return { ok: false, reason: "no-entries" };
      const block = toMarkdown(date, groups);
      const archived = groups.reduce((n, g) => n + g.commits.length, 0);
      let already = false;
      if (existsSync(archive)) {
        const want = block.trimEnd();
        const tail = readTail(archive, Buffer.byteLength(want) + 16).replace(/\r\n?/g, "\n").trimEnd();
        already = tail.endsWith(want);
      }
      if (!already) appendFileSync(archive, "\n\n" + block, "utf8");
      store.entries = store.entries.filter((e) => e.date !== date);
      await writeStore(store);
      return { ok: true, archived };
    });
  }

  // ---------- Logging off del día (logoff.json) ----------
  // Existe solo el del día actual. Un día nuevo arranca vacío. Nunca toca commits.json.
  // Forma: { date, markdown, updatedAt, projects: [{ name, items: [{ id, md }], next }], final, finalStale }.
  // Varias sesiones escriben a la vez: toda escritura va bajo logoff.lock y se graba atómica.

  const emptyDay = (date) => ({ date, markdown: "", updatedAt: null, projects: [], final: null, finalStale: false, finalAt: null });

  // Un archivo viejo (solo markdown, sin projects) se toma como un final ya cargado.
  function readLogoffStateSync() {
    if (!existsSync(logoffPath)) return null;
    try {
      const data = JSON.parse(readFileSync(logoffPath, "utf8") || "null");
      if (!data || typeof data.date !== "string") return null;
      const legacy = !Array.isArray(data.projects);
      return {
        date: data.date,
        markdown: typeof data.markdown === "string" ? data.markdown : "",
        updatedAt: data.updatedAt || null,
        projects: legacy ? [] : data.projects,
        final: legacy ? (typeof data.markdown === "string" ? data.markdown : null) : (data.final ?? null),
        finalStale: legacy ? false : !!data.finalStale,
        finalAt: typeof data.finalAt === "string" ? data.finalAt : null,
      };
    } catch {
      return null;
    }
  }

  const hasItems = (state) => state.projects.some((p) => p.items.length || p.next);

  // Recalcula `markdown` y graba; si no queda nada (sin ítems ni final), borra el archivo.
  async function saveState(state) {
    state.projects = state.projects.filter((p) => p.items.length || p.next);
    if (!state.projects.length && !state.final) {
      try { unlinkSync(logoffPath); } catch { /* no estaba */ }
      return { ...state, markdown: "" };
    }
    if (state.final && (!state.finalStale || !state.projects.length)) state.markdown = state.final;
    else state.markdown = renderLogoffItems(state.projects);
    state.updatedAt = new Date().toISOString();
    await atomicWriteJson(logoffPath, {
      date: state.date,
      markdown: state.markdown,
      updatedAt: state.updatedAt,
      projects: state.projects,
      final: state.final,
      finalStale: state.finalStale,
      finalAt: state.finalAt || null,
    });
    return state;
  }

  function loadDay(date) {
    const saved = readLogoffStateSync();
    return saved && saved.date === date ? saved : emptyDay(date);
  }

  function findProject(state, name, create) {
    const key = normKey(name);
    let p = state.projects.find((x) => normKey(x.name) === key);
    if (!p && create) {
      p = { name: String(name).trim(), items: [], next: null };
      state.projects.push(p);
    }
    return p;
  }

  // Upsert de un ítem: mismo id lo reemplaza en su lugar, id nuevo va al final.
  async function addLogoffItem({ project, id, md }) {
    const item = normalizeItem(md);
    return withLock(logoffLock, async () => {
      const state = loadDay(today());
      const p = findProject(state, project, true);
      const i = p.items.findIndex((x) => x.id === id);
      const replaced = i >= 0;
      const at = new Date().toISOString();
      if (replaced) p.items[i] = { id, md: item, at };
      else p.items.push({ id, md: item, at });
      if (state.final) state.finalStale = true;
      return { state: await saveState(state), replaced, project: p.name };
    });
  }

  async function setLogoffNext({ project, md }) {
    const next = normalizeNext(md);
    return withLock(logoffLock, async () => {
      const state = loadDay(today());
      const p = findProject(state, project, next != null);
      if (p) p.next = next;
      if (state.final && p) state.finalStale = true;
      return { state: await saveState(state), project: p ? p.name : String(project).trim() };
    });
  }

  async function removeLogoffItem({ project, id }) {
    return withLock(logoffLock, async () => {
      const state = loadDay(today());
      const p = findProject(state, project, false);
      const i = p ? p.items.findIndex((x) => x.id === id) : -1;
      if (i < 0) return { state, removed: false };
      p.items.splice(i, 1);
      if (state.final) state.finalStale = true;
      return { state: await saveState(state), removed: true };
    });
  }

  // Lo generado de los ítems de hoy (para el agente que pule); null si no hay nada de hoy.
  function showLogoff() {
    const saved = readLogoffStateSync();
    if (!saved || saved.date !== today()) return null;
    return {
      markdown: hasItems(saved) ? renderLogoffItems(saved.projects) : null,
      hasFinal: !!saved.final,
      finalStale: saved.finalStale,
    };
  }

  // Lo que muestra la vista: el Logging off de hoy (final si está al día, si no lo de los ítems).
  function getLogoffState() {
    const date = today();
    const saved = readLogoffStateSync();
    if (!saved || saved.date !== date) {
      return {
        date, today: date, exists: false, md: "", markdown: "", updatedAt: null, hasFinal: false, finalStale: false,
        state: "vacio", points: 0, finalAt: null, final: null, after: [],
      };
    }
    const points = saved.projects.reduce((n, p) => n + p.items.length, 0);
    const hasFinal = !!saved.final;
    const state = logoffStateOf({ points, hasFinal, finalStale: saved.finalStale });
    let md = "";
    if (hasFinal) md = saved.final;
    else if (state === "armando") md = renderLogoffItems(saved.projects);
    // Ítems posteriores al final (sin `at` cuentan como anteriores; sin finalAt, todo ítem con `at` es posterior).
    const after = [];
    if (state === "viejo") {
      for (const p of saved.projects) {
        for (const it of p.items) {
          if (!it.at || (saved.finalAt && !(it.at > saved.finalAt))) continue;
          after.push({ project: p.name, text: String(it.md).split("\n")[0].replace(/^- /, "") });
        }
      }
    }
    return {
      date: saved.date, today: date, exists: true, md, markdown: saved.markdown,
      updatedAt: saved.updatedAt, hasFinal, finalStale: saved.finalStale,
      state, points, finalAt: saved.finalAt, final: hasFinal ? saved.final : null, after,
    };
  }

  async function flushLogoff() {
    return withLock(logoffLock, async () => {
      const existed = existsSync(logoffPath);
      try { unlinkSync(logoffPath); } catch { /* no estaba */ }
      return existed;
    });
  }

  // Borra el Logging off solo si es de un día anterior a hoy; nunca el de hoy. Devuelve la fecha o null.
  async function flushStaleLogoff(day = today()) {
    return withLock(logoffLock, async () => {
      if (!existsSync(logoffPath)) return null;
      let date = null;
      try {
        date = JSON.parse((await readFile(logoffPath, "utf8")) || "null")?.date ?? null;
      } catch { /* ilegible: se trata como viejo */ }
      if (typeof date === "string" && date >= day) return null;
      try { unlinkSync(logoffPath); } catch { /* ya no estaba */ }
      return date ?? "unknown";
    });
  }

  // Guarda el Logging off FINAL (pulido). Conserva los ítems del mismo día; un día distinto arranca de cero.
  async function writeLogoff(markdown, date) {
    return withLock(logoffLock, async () => {
      const state = loadDay(date || today());
      state.final = normalizeMd(markdown).trimEnd() + "\n";
      state.finalStale = false;
      state.finalAt = new Date().toISOString();
      return saveState(state);
    });
  }

  // ---------- flush (volcado de días viejos) ----------

  /**
   * Vuelca todo día del buffer anterior a `day` y borra el Logging off de un día anterior. Seguro de
   * correr cuantas veces sea. Las líneas son las del flush viejo; se agregan a flush.log salvo
   * writeLog: false (el CLI las imprime y el .bat las redirige). quiet: no escribe si no hubo nada.
   */
  async function flushFeed(day = today(), { writeLog = true, quiet = false } = {}) {
    const lines = [];
    const archived = [];
    const { entries } = await readStore();
    const staleDays = [...new Set(entries.map((e) => e.date))].filter((d) => d < day).sort();
    if (staleDays.length === 0) {
      lines.push(`[flush ${day}] nada que volcar (buffer sin días anteriores a hoy).`);
    } else {
      for (const d of staleDays) {
        const r = await archiveDay(d);
        if (r.ok) archived.push({ date: d, archived: r.archived });
        lines.push(`[flush ${day}] ${d} → ${r.ok ? r.archived + " commits volcados" : "sin datos"}`);
      }
    }
    const logoffCleared = await flushStaleLogoff(day);
    lines.push(
      logoffCleared
        ? `[flush ${day}] Logging off del ${logoffCleared} borrado.`
        : `[flush ${day}] Logging off: nada viejo que borrar.`,
    );
    const idle = !archived.length && !logoffCleared && staleDays.length === 0;
    if (writeLog && !(quiet && idle)) appendFileSync(flushLogPath, lines.join("\n") + "\n", "utf8");
    return { archived, logoffCleared, lines };
  }

  // ---------- backup diario ----------

  // Una vez por día copia commits.json, logoff.json y work-commits.txt (los que existan) a
  // <backupRoot>/<day>/ con source.json (la carpeta de origen), y deja solo los 14 más nuevos.
  // Si la copia del día vino de otra carpeta o no tiene marca (datos de prueba), la rehace.
  function ensureDailyBackup(day = today()) {
    if (!backupRoot) return { created: false, reason: "no-backup-root" };
    const dest = path.join(backupRoot, day);
    const marker = path.join(dest, "source.json");
    if (existsSync(dest)) {
      let src = null;
      try { src = JSON.parse(readFileSync(marker, "utf8")).dir; } catch { src = null; }
      if (sameFeedDir(src, dir)) return { created: false };
      rmSync(dest, { recursive: true, force: true });
    }
    mkdirSync(dest, { recursive: true });
    const copied = [];
    for (const [src, name] of [[storePath, "commits.json"], [logoffPath, "logoff.json"], [archive, "work-commits.txt"]]) {
      if (!existsSync(src)) continue;
      copyFileSync(src, path.join(dest, name));
      copied.push(name);
    }
    writeFileSync(marker, JSON.stringify({ dir: path.resolve(dir) }) + "\n", "utf8");
    const old = readdirSync(backupRoot).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort().slice(0, -BACKUP_KEEP);
    for (const n of old) rmSync(path.join(backupRoot, n), { recursive: true, force: true });
    return { created: true, copied, removed: old };
  }

  // ---------- cambios en los archivos ----------

  // Avisa (con debounce de 300 ms) cuando cambia commits* o logoff* (menos los .lock). Devuelve close().
  function watch(onChange) {
    let watcher = null;
    let timer = null;
    try {
      watcher = fsWatch(dir, (_evt, name) => {
        const n = name == null ? "" : String(name);
        if (n && !(n.startsWith("commits") || n.startsWith("logoff"))) return;
        if (n.endsWith(".lock")) return;
        clearTimeout(timer);
        timer = setTimeout(() => { try { onChange(); } catch { /* el aviso no frena al watcher */ } }, 300);
        if (timer.unref) timer.unref();
      });
      watcher.on("error", () => {});
      if (watcher.unref) watcher.unref();
    } catch {
      return () => {};
    }
    return () => { clearTimeout(timer); try { watcher.close(); } catch { /* ya cerrado */ } };
  }

  return {
    dir, archivePath: archive, today,
    readStore, addEntry, readArchiveEntries, allDays, entriesForDate, daySummaries, monthCounts, watch, archiveDay,
    addLogoffItem, setLogoffNext, removeLogoffItem, showLogoff, getLogoffState, flushLogoff, flushStaleLogoff, writeLogoff,
    flushFeed, ensureDailyBackup,
  };
}
