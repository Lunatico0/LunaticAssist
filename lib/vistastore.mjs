// Vista, pantalla nueva: copias de cada versión de un archivo (5) y pedidos por archivo (6.3).
// Las copias van en <dir>/<hash de la ruta>/<n>.<ext> con un index.json { path, versions: [{ v, at, size, sha256 }] }.
// Lo de los pedidos es puro: recibe y devuelve la lista, el server la guarda en data/vista-asks.json.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, rmSync, statSync, existsSync, renameSync } from "node:fs";
import path from "node:path";

export const VERSIONS_MAX = 20;
export const VERSIONS_MAX_BYTES = 50 * 1024 * 1024;

const win = path.win32;
const keyOf = (p) => win.resolve(String(p || "")).toLowerCase();
const sessKey = (n) => String(n || "").replace(/\s+/g, " ").trim().toLowerCase();

/** Carpeta de un archivo: el hash de su ruta (sin importar mayúsculas ni el tipo de barra). */
export const pathHash = (file) => createHash("sha256").update(keyOf(file)).digest("hex").slice(0, 16);

const extOf = (file) => (path.extname(String(file)).replace(/^\./, "").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin");
const folder = (dir, file) => path.join(dir, pathHash(file));
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function readIndex(dir, file) {
  try {
    const j = JSON.parse(readFileSync(path.join(folder(dir, file), "index.json"), "utf8"));
    const vs = Array.isArray(j && j.versions) ? j.versions : [];
    return vs
      .filter((x) => x && Number.isInteger(x.v) && x.v > 0 && Number.isFinite(x.at) && typeof x.sha256 === "string")
      .map((x) => ({ v: x.v, at: x.at, size: Number.isFinite(x.size) ? x.size : 0, sha256: x.sha256 }))
      .sort((a, b) => a.v - b.v);
  } catch { return []; }
}

function writeIndex(dir, file, versions) {
  const d = folder(dir, file);
  mkdirSync(d, { recursive: true });
  const tmp = path.join(d, "index.json.tmp");
  writeFileSync(tmp, JSON.stringify({ path: win.resolve(String(file)), versions }));
  renameSync(tmp, path.join(d, "index.json"));
}

/** Las versiones guardadas, de la más vieja a la más nueva. */
export function listVersions({ dir, file }) {
  return readIndex(dir, file);
}

/** La copia de la versión v, o null si no existe. */
export function versionFile({ dir, file, v }) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) return null;
  const item = readIndex(dir, file).find((x) => x.v === n);
  if (!item) return null;
  const p = path.join(folder(dir, file), `${n}.${extOf(file)}`);
  return existsSync(p) ? p : null;
}

/**
 * Guarda una versión nueva si el contenido cambió (sha256 distinto al de la última). Poda por
 * cantidad y por bytes dejando siempre la más nueva. { saved, v } con v la última versión.
 */
export function saveVersion({ dir, file, now = Date.now(), maxVersions = VERSIONS_MAX, maxBytes = VERSIONS_MAX_BYTES }) {
  let buf;
  try { if (!statSync(file).isFile()) return { saved: false, v: null }; buf = readFileSync(file); } catch { return { saved: false, v: null }; }
  const versions = readIndex(dir, file);
  const last = versions[versions.length - 1] || null;
  const hash = sha256(buf);
  if (last && last.sha256 === hash) return { saved: false, v: last.v };
  const v = (last ? last.v : 0) + 1;
  const d = folder(dir, file);
  mkdirSync(d, { recursive: true });
  writeFileSync(path.join(d, `${v}.${extOf(file)}`), buf);
  versions.push({ v, at: now, size: buf.length, sha256: hash });
  const total = () => versions.reduce((n, x) => n + x.size, 0);
  while (versions.length > 1 && (versions.length > maxVersions || total() > maxBytes)) {
    const old = versions.shift();
    try { rmSync(path.join(d, `${old.v}.${extOf(file)}`), { force: true }); } catch { /* ya no está */ }
  }
  writeIndex(dir, file, versions);
  return { saved: true, v };
}

// ---------- pedidos ----------
/** Una respuesta de Vista empieza con [Vista]. */
export const isVistaReply = (text) => /^\s*\[vista\]/i.test(String(text || ""));

/** Agrega un pedido en curso; el mismo pedido (ruta, texto, hora y sesión) no se repite. */
export function addAsk(asks, { path: p, text, session = null, at }) {
  const list = Array.isArray(asks) ? asks : [];
  const k = keyOf(p);
  if (list.some((a) => keyOf(a.path) === k && a.text === text && a.at === at && a.session === session)) return list;
  return [...list, { path: p, text, session, at, doneAt: null, version: null }];
}

/** Los pedidos de un archivo, del más nuevo al más viejo. */
export function asksFor(asks, p) {
  const k = keyOf(p);
  return (Array.isArray(asks) ? asks : [])
    .map((a, i) => [a, i])
    .filter(([a]) => keyOf(a.path) === k)
    .sort((x, y) => (y[0].at - x[0].at) || (y[1] - x[1]))
    .map(([a]) => a);
}

/**
 * Una respuesta [Vista] de la sesión cierra sus pedidos abiertos; si trae files, solo los de esos
 * archivos. Solo toca los que siguen en curso, así nada se cierra dos veces.
 */
export function closeAsksByReply(asks, { session, text, files = null, at, versionOf = () => null }) {
  const list = Array.isArray(asks) ? asks : [];
  if (!isVistaReply(text) || !session) return { asks: list, closed: 0 };
  const only = Array.isArray(files) && files.length ? new Set(files.map(keyOf)) : null;
  let closed = 0;
  const out = list.map((a) => {
    if (a.doneAt || sessKey(a.session) !== sessKey(session) || (only && !only.has(keyOf(a.path)))) return a;
    closed++;
    return { ...a, doneAt: at, version: versionOf(a.path) ?? null };
  });
  return { asks: closed ? out : list, closed };
}

/** El archivo cambió (versión nueva guardada en `at`): cierra los pedidos en curso anteriores a ese momento. */
export function closeAsksByChange(asks, { path: p, at, version = null }) {
  const list = Array.isArray(asks) ? asks : [];
  const k = keyOf(p);
  let closed = 0;
  const out = list.map((a) => {
    if (a.doneAt || keyOf(a.path) !== k || !(at > a.at)) return a;
    closed++;
    return { ...a, doneAt: at, version };
  });
  return { asks: closed ? out : list, closed };
}
