// Adjuntos del chat (archivos de cualquier tipo). Se guardan en data/chat/adjuntos/<conversación>/
// y al modelo le llega solo la ruta absoluta (nada de base64): Claude los abre con
// Read (o con un comando, según el tipo) y los puede pasar a otra sesión por SendMessage con esa misma ruta.
// Acá vive la lógica pura (tipo por magic bytes, tamaño, nombres, rutas seguras);
// server.mjs y chat.mjs solo la usan.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { attachmentCapability, attachmentDisplayName, extOf } from "./attachcap.mjs";

export { attachmentCapability, attachmentDisplayName };

export const MAX_ATTACH_BYTES = 25 * 1024 * 1024;
export const MAX_ATTACH_PER_MSG = 10;

const ID_RE = /^[a-z0-9-]{6,64}$/i; // el mismo de store.mjs
// Solo los nombres que genera uniqueName: <ts>-<8 hex>[-<nombre saneado>].<ext>. Sin barras ni "..".
// Los nombres viejos (<ts>-<8 hex>.<ext>) siguen valiendo.
const NAME_RE = /^\d{10,16}-[0-9a-f]{8}(?:-(?!.*\.\.)[\p{L}\p{N} ._()\-]{1,80})?\.[a-z0-9]{1,10}$/u;
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf" };

const err = (status, message) => Object.assign(new Error(message), { status });
const startsWith = (buf, sig, at = 0) => buf.length >= at + sig.length && sig.every((b, i) => buf[at + i] === b);
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

/** Tipo real por los primeros bytes (no confía en el Content-Type ni en la extensión). null si no es png, jpg, gif, webp ni PDF. */
export function detectAttachmentType(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: "png", mime: MIME.png };
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { ext: "jpg", mime: MIME.jpg };
  if (startsWith(buf, ascii("GIF87a")) || startsWith(buf, ascii("GIF89a"))) return { ext: "gif", mime: MIME.gif };
  if (startsWith(buf, ascii("RIFF")) && startsWith(buf, ascii("WEBP"), 8)) return { ext: "webp", mime: MIME.webp };
  if (startsWith(buf, ascii("%PDF-"))) return { ext: "pdf", mime: MIME.pdf };
  return null;
}
export const detectImageType = detectAttachmentType;

/**
 * { ok, ext, mime, size } o { ok: false, status, error } con un texto para mostrar.
 * Entra cualquier tipo: si no es imagen ni PDF por sus bytes, ext y mime son null.
 */
export function validateAttachment(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, status: 400, error: "El adjunto está vacío." };
  if (buf.length > MAX_ATTACH_BYTES) return { ok: false, status: 413, error: "El archivo pasa los 25 MB." };
  const t = detectAttachmentType(buf);
  return { ok: true, ext: t ? t.ext : null, mime: t ? t.mime : null, size: buf.length };
}
export const validateImage = validateAttachment;

/** Content-Type por la extensión de un nombre ya validado. */
export function contentTypeFor(name) {
  return MIME[path.extname(String(name)).slice(1).toLowerCase()] || null;
}

/**
 * Parte legible y segura de un nombre que manda el cliente: sin carpetas, sin caracteres raros,
 * sin "..", base de hasta 80 caracteres y extensión en minúsculas. { base, ext } (ext "" si no tiene).
 */
export function sanitizeName(original) {
  const n = String(original ?? "").split(/[\\/]/).pop();
  const i = n.lastIndexOf(".");
  const rawBase = i > 0 ? n.slice(0, i) : n;
  const ext = (i > 0 ? n.slice(i + 1) : "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
  const base = rawBase.replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/\.{2,}/g, ".").replace(/^[ .]+|[ .]+$/g, "").slice(0, 80).replace(/[ .]+$/, "");
  return { base: base || "archivo", ext };
}

const IMAGE_OR_PDF = new Set(["png", "jpg", "jpeg", "gif", "webp", "pdf"]);
/** <ts>-<8 hex>-<nombre>.<ext>. ext por los bytes; sin bytes de imagen o PDF, nunca una extensión de imagen o PDF. */
export function uniqueName(ext, original) {
  const { base, ext: own } = sanitizeName(original);
  const e = ext || (own && !IMAGE_OR_PDF.has(own) ? own : "bin");
  return `${Date.now()}-${randomBytes(4).toString("hex")}-${base}.${e}`;
}

/** true si p queda ADENTRO de root (no la raíz misma). En Windows compara sin mayúsculas. */
export function isInside(root, p) {
  const norm = (x) => (process.platform === "win32" ? path.resolve(x).toLowerCase() : path.resolve(x));
  const rel = path.relative(norm(root), norm(String(p)));
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Ruta absoluta de un adjunto, o null si el id o el nombre no son válidos o se escapan de adjuntos/. */
export function resolveAttachment(root, convId, name) {
  if (typeof convId !== "string" || !ID_RE.test(convId)) return null;
  if (typeof name !== "string" || !NAME_RE.test(name)) return null;
  const p = path.join(path.resolve(root), convId, name);
  return isInside(path.join(path.resolve(root), convId), p) ? p : null;
}

/** Valida y guarda un adjunto (cualquier tipo) con escritura atómica (tmp + rename). Devuelve el descriptor. */
export async function saveAttachment({ root, convId, buf, originalName }) {
  if (typeof convId !== "string" || !ID_RE.test(convId)) throw err(400, "id de conversación inválido");
  const v = validateAttachment(buf);
  if (!v.ok) throw err(v.status, v.error);
  const name = uniqueName(v.ext, originalName);
  const p = resolveAttachment(root, convId, name);
  if (!p) throw err(400, "nombre inválido");
  await mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  await writeFile(tmp, buf);
  try { await rename(tmp, p); } catch (e) { await unlink(tmp).catch(() => {}); throw e; }
  const { cap, label } = attachmentCapability(name);
  return { name, path: p, mime: v.mime, size: v.size, cap, label, originalName: String(originalName || "").split(/[\\/]/).pop() || attachmentDisplayName(name) };
}

/**
 * Lo que el cliente manda en /send (nombres de adjuntos ya subidos) a descriptores
 * verificados: de esa conversación, existentes y como máximo 10.
 */
export async function collectAttachments(root, convId, names) {
  if (names === undefined || names === null) return { ok: true, items: [] };
  if (!Array.isArray(names)) return { ok: false, error: "Adjuntos inválidos." };
  if (names.length > MAX_ATTACH_PER_MSG) return { ok: false, error: `Máximo ${MAX_ATTACH_PER_MSG} adjuntos por mensaje.` };
  const items = [];
  for (const name of names) {
    const p = resolveAttachment(root, convId, name);
    if (!p) return { ok: false, error: "Adjunto inválido." };
    const st = await stat(p).catch(() => null);
    if (!st || !st.isFile()) return { ok: false, error: "No encontré uno de los adjuntos. Volvé a adjuntarlo." };
    items.push({ name, path: p, mime: contentTypeFor(name), size: st.size });
  }
  return { ok: true, items };
}

/** El tipo de un adjunto sale de su mime o, si falta, de la extensión del nombre o la ruta. */
export const isPdfAttachment = (a) => {
  const mime = a && a.mime ? String(a.mime) : contentTypeFor(String((a && (a.name || a.path)) || ""));
  return mime === MIME.pdf;
};

const attName = (a) => String((a && (a.name || a.path)) || "");
export const isImageAttachment = (a) => {
  const mime = a && a.mime ? String(a.mime) : contentTypeFor(attName(a));
  return Boolean(mime) && mime.startsWith("image/");
};

/** Una línea por adjunto, al final del turno, con la ruta y (si Read no lo abre) qué hacer según el nivel. */
export function modelAttachmentLines(items) {
  return (items || [])
    .map((a) => {
      if (isPdfAttachment(a)) return `[PDF adjunto: ${a.path}]`;
      if (isImageAttachment(a)) return `[Imagen adjunta: ${a.path}]`;
      const name = attName(a), ext = extOf(name), { cap } = attachmentCapability(name);
      if (cap === "ve") return `[Archivo de texto adjunto: ${a.path}]`;
      const tag = `[Archivo adjunto (${ext ? "." + ext : "sin extensión"}): ${a.path}.`;
      if (cap === "comando") {
        const how = ["zip", "7z", "rar"].includes(ext) ? "descomprimilo en una carpeta temporal y leé lo de adentro" : ext === "heic" ? "convertila a png con un comando y mirala" : "leelo con un comando o un script, sin modificar el original";
        return `${tag} Read no lo abre: ${how}.]`;
      }
      return `${tag} No lo podés escuchar ni ver: decilo y no inventes su contenido.]`;
    })
    .join("\n");
}

/** Lo mismo para el proveedor alternativo, que no tiene herramientas: sabe que existen, no los ve. */
export function altAttachmentLines(items) {
  return (items || [])
    .map((a) => {
      if (isPdfAttachment(a)) return `[PDF adjunto que este proveedor no puede ver: ${a.path}]`;
      if (isImageAttachment(a)) return `[Imagen adjunta que este proveedor no puede ver: ${a.path}]`;
      return `[Archivo adjunto que este proveedor no puede ver: ${a.path}]`;
    })
    .join("\n");
}

/**
 * Borra las carpetas de adjuntos cuya conversación ya no está ni en chat/ ni en la
 * papelera (se purgó del todo). Mientras está en la papelera se puede deshacer: quedan.
 * Solo toca carpetas con nombre de id. Devuelve cuántas borró.
 */
export async function purgeOrphanAttachments(root, { chatDir, trashDir }) {
  if (!existsSync(root)) return 0;
  let n = 0;
  for (const d of await readdir(root, { withFileTypes: true })) {
    if (!d.isDirectory() || !ID_RE.test(d.name)) continue;
    if (existsSync(path.join(chatDir, `${d.name}.json`)) || existsSync(path.join(trashDir, `${d.name}.json`))) continue;
    await rm(path.join(root, d.name), { recursive: true, force: true });
    n++;
  }
  return n;
}
