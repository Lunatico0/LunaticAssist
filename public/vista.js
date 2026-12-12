// Vista (6.1): lo puro del visor en el navegador. Cómo se muestra cada tipo, qué es nuevo, las URLs
// de "Ver código" y del vigía, y los textos. El DOM lo arma app.js.

export const VIEW_SIZES = [
  { id: "escritorio", label: "Escritorio", width: "100%" },
  { id: "tablet", label: "Tablet", width: "780px" },
  { id: "celular", label: "Celular", width: "390px" },
];
const VIEW_PREFIX = "/api/view/";
const WATCH_PREFIX = "/api/vista/watch/";

/**
 * Cómo se muestra cada tipo. El iframe nunca lleva allow-same-origin: la página queda con origen
 * opaco y no puede usar la API del asistente. HTML con scripts (para que ande); SVG y Markdown sin.
 * PDF sin sandbox: Chrome no muestra PDF en un iframe con sandbox, y el visor de PDF no corre código de la página.
 */
export function frameFor(kind) {
  if (kind === "html") return { tag: "iframe", sandbox: "allow-scripts" };
  if (kind === "svg" || kind === "md") return { tag: "iframe", sandbox: "" };
  if (kind === "pdf") return { tag: "iframe", sandbox: null };
  if (kind === "image") return { tag: "img", sandbox: null };
  if (kind === "video") return { tag: "video", sandbox: null };
  return null;
}

/** Nuevo: cambió después de "Marcar visto". Sin marca todavía, todo es nuevo. */
export function isNew(file, seenAt) {
  if (!seenAt) return true;
  const t = Date.parse(file && file.mtime);
  return Number.isFinite(t) && t > seenAt;
}
export function vistaCounts(groups, seenAt) {
  let count = 0, newCount = 0;
  for (const g of Array.isArray(groups) ? groups : []) {
    for (const f of g.files || []) { count++; if (isNew(f, seenAt)) newCount++; }
  }
  return { count, newCount };
}

export const rawUrl = (url) => `${url}?raw=1`;
export const watchUrl = (url) => (String(url || "").startsWith(VIEW_PREFIX) ? WATCH_PREFIX + url.slice(VIEW_PREFIX.length) : null);
export const canShowCode = (kind) => kind === "html" || kind === "svg" || kind === "md";

export const askPlaceholder = (session) => `Pedile un cambio a ${session} (ej. el botón en verde)`;
export const sentToast = (session) => `Mandado a ${session} con la ruta del archivo`;

// ---------- 6.2: el HTML como artifact de Claude ----------
/**
 * El chip del enlace. Lo en curso gana (Publicando); después lo que pide atención (Conflicto,
 * Sin sesión, Error) y al final Cambios sin publicar o Publicado. Sin enlace: Solo local.
 */
export function artifactChip(link) {
  if (!link) return { tone: "neutral", label: "Solo local", detail: null };
  const detail = link.detail || null;
  if (link.pending) return { tone: "info", label: "Publicando", detail: null };
  if (link.status === "conflict") return { tone: "warning", label: "Conflicto", detail: detail || "El artifact cambió en claude.ai: no se pisó. Revisalo y sincronizá a mano." };
  if (link.status === "no-session") return { tone: "warning", label: "Sin sesión", detail: detail || "La sesión que hizo el archivo no está activa: no se publicó nada." };
  if (link.status === "error") return { tone: "danger", label: "Error", detail: detail || "No se pudo publicar." };
  if (link.dirty) return { tone: "warning", label: "Cambios sin publicar", detail: link.mode === "manual" ? "La sincronización está en manual: usá Sincronizar ahora." : "Se publica sola en 2 min sin cambios." };
  if (link.url) return { tone: "success", label: "Publicado", detail: null };
  return { tone: "neutral", label: "Solo local", detail: null };
}

/** Por qué el automático no publica ahora. Solo importa en modo auto. */
export function autoHeldText(autoHeld, mode) {
  if (autoHeld !== "saving" || mode !== "auto") return null;
  return "Modo ahorro: el automático está en pausa. Sincronizar ahora sigue andando.";
}

// ---------- pantalla Vista nueva (lista, visor, versiones, artifact, pedidos) ----------
export const VIEW_MAX_BYTES = 5 * 1024 * 1024;
export const VIEW_RANGES = [
  { id: "hoy", label: "Hoy" },
  { id: "semana", label: "Semana" },
  { id: "todo", label: "Todo" },
];
export const DEFAULT_RANGE = "semana";

/** Para buscar: minúsculas y sin tildes. */
export const norm = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const dayNum = (key) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(key || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; };

/** Filtra por período (Hoy, Semana de 7 días, Todo) y por búsqueda. Respeta el orden que llega. */
export function filterFiles(files, { range = DEFAULT_RANGE, q = "", now, dayKey }) {
  const today = dayNum(dayKey(now));
  const needle = norm(q);
  return (Array.isArray(files) ? files : []).filter((f) => {
    if (range !== "todo") {
      const d = dayNum(dayKey(f.mtime));
      if (d === null || today === null) return false;
      const diff = today - d;
      if (range === "hoy" ? diff !== 0 : diff > 6) return false;
    }
    if (!needle) return true;
    return [f.title, f.name, f.project, f.rel, f.path].some((x) => norm(x).includes(needle));
  });
}

const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Hoy, Ayer, "Jueves 10" (la última semana) y "Lunes 30 de noviembre" para más atrás. */
export function dayLabel(key, todayKey) {
  const d = dayNum(key), t = dayNum(todayKey);
  if (d === null || t === null) return String(key || "");
  const diff = t - d;
  if (diff === 0) return "Hoy";
  if (diff === 1) return "Ayer";
  const dt = new Date(d * 86400000);
  const base = `${WEEKDAYS[dt.getUTCDay()]} ${dt.getUTCDate()}`;
  return diff > 1 && diff < 7 ? base : `${base} de ${MONTHS[dt.getUTCMonth()]}`;
}

/** Archivos (ya ordenados del más nuevo al más viejo) agrupados por día. */
export function groupByDay(files, { now, dayKey }) {
  const todayKey = dayKey(now);
  const out = [];
  for (const f of Array.isArray(files) ? files : []) {
    const key = dayKey(f.mtime);
    let g = out[out.length - 1];
    if (!g || g.key !== key) { g = { key, label: dayLabel(key, todayKey), files: [] }; out.push(g); }
    g.files.push(f);
  }
  return out;
}

/** La sesión, con las palabras de la columna "De dónde sale". */
export function sessionState(status) {
  if (status === "te necesita") return "espera tu respuesta";
  if (status === "cerrada") return "cerrada";
  return "activa";
}

/** La versión que quedó publicada: la última guardada hasta la hora de la subida. */
export function publishedVersion(versions, link) {
  const at = link && link.lastPublishedAt;
  if (!Number.isFinite(at)) return null;
  let best = null;
  for (const x of Array.isArray(versions) ? versions : []) if (x.at <= at && (best === null || x.v > best)) best = x.v;
  return best;
}

/**
 * Los seis casos del bloque "Artifact en claude.ai" (6.2). link: lo que da /api/vista/artifacts
 * (o null), latest: la última versión guardada, publishedV: la que está en claude.ai, none: la
 * sesión lo marcó como "no se publica". actions: copy, open, publish, upload.
 */
export function artifactState({ link = null, latest = 1, publishedV = null, none = false, when = null }) {
  if (none) return { key: "none", tone: "neutral", label: "No se publica", detail: "La sesión lo marcó así porque tiene datos de trabajo o del cliente. Se ve solo acá, en tu PC.", switch: null, actions: [] };
  const pv = publishedV ?? latest;
  if (link && link.pending) return { key: "uploading", tone: "info", label: "Subiendo…", detail: `Subiendo la v${latest} a claude.ai.`, switch: null, actions: [] };
  if (!link || !link.url) {
    const detail = link && link.detail ? link.detail : "Se publica solo si lo pedís. Queda privado en tu cuenta hasta que lo compartas desde claude.ai.";
    return { key: "unpublished", tone: "neutral", label: "Sin publicar", detail, switch: { on: false }, actions: ["publish"] };
  }
  const sw = { on: link.mode === "auto" };
  if (link.dirty || link.status === "conflict" || link.status === "error") {
    const detail = link.status === "conflict" || link.status === "error" ? (link.detail || "No se pudo subir la última versión.") : `El archivo cambió después de la última subida. En claude.ai está la v${pv}.`;
    return { key: "stale", tone: "warn", label: `Atrasado · v${pv}`, detail, switch: sw, actions: ["upload", "copy", "open"], uploadLabel: `Subir la v${latest}` };
  }
  if (link.mode === "auto") {
    return { key: "auto", tone: "ok", label: `Al día · v${pv}`, detail: `Cada vez que la sesión guarda el archivo, Lunatic sube la versión nueva.${when ? ` Última subida: ${when}.` : ""}`, switch: sw, actions: ["copy", "open"] };
  }
  return { key: "synced", tone: "ok", label: `Al día · v${pv}`, detail: "El artifact es igual al archivo.", switch: sw, actions: ["copy", "open"] };
}

/** La tira de versiones: una por guardado, más "última"; a la derecha, qué hace Lunatic. */
export function versionStrip(versions, { current = null, time = String }) {
  const vs = Array.isArray(versions) ? versions : [];
  const latest = vs.length ? vs[vs.length - 1].v : null;
  const items = vs.map((x) => ({ v: x.v, label: `v${x.v} ${time(x.at)}`, pressed: current === x.v }));
  items.push({ v: null, label: "última", pressed: current === null });
  return {
    items,
    old: current !== null && current !== latest,
    note: vs.length > 1 ? "Lunatic guarda cada versión que la sesión sobrescribe" : "Se recarga sola cuando la sesión guarda",
  };
}

/** Ejemplo del textarea de "Pedir un cambio" según el tipo. */
export function askExample(kind) {
  if (kind === "html") return "Ej.: el botón en verde y el título más corto";
  if (kind === "md") return "Ej.: sumá una sección de próximos pasos";
  return "Ej.: sumá el paso de la seña";
}

/** Un color estable por proyecto para el punto de la fila. */
export function projectColor(name) {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `hsl(${h} 62% 58%)`;
}

export function fmtSize(n) {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** La extensión para la miniatura (HTML, MD, PNG...). */
export const extLabel = (name) => { const m = /\.([a-z0-9]+)$/i.exec(String(name || "")); return m ? m[1].toUpperCase().slice(0, 4) : "ARCH"; };

/** El ancho del marco solo se elige para HTML. */
export const hasWidths = (kind) => kind === "html";

/** La URL de una versión vieja por el mismo visor aislado. */
export const versionUrl = (url, v) => (v === null || v === undefined ? url : `${url}?v=${v}`);
