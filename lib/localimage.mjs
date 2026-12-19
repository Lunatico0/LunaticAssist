// Imágenes locales que aparecen en el chat (una ruta absoluta o "[Imagen adjunta: <ruta>]").
// El server las sirve de solo lectura con GET /api/local-image?path=...; acá vive la validación:
// solo extensiones de imagen, ruta absoluta sin "..", archivo real (y que de verdad sea una imagen
// por sus bytes) y adentro de una carpeta permitida, también después de resolver enlaces simbólicos.
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { detectImageType, isInside } from "./attachments.mjs";

export const MAX_LOCAL_IMAGE_BYTES = 25 * 1024 * 1024;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const fail = (status, error) => ({ ok: false, status, error });

/** Carpetas desde donde se sirven imágenes: el trabajo, las pegadas en el chat y el temp del usuario. */
export function localImageRoots({ attachDir, tmp, workspace = "E:/Workspace" }) {
  return [workspace, attachDir, tmp].filter(Boolean).map(String);
}

const real = (p) => { try { return realpathSync(p); } catch { return null; } };

/**
 * { ok, path, buf, mime } o { ok: false, status, error }. raw es la ruta tal como vino del cliente.
 * No sigue a ninguna ruta relativa ni con "..": se rechaza antes de tocar el disco.
 */
export async function readLocalImage(raw, roots) {
  if (typeof raw !== "string" || !raw || raw.length > 1024 || raw.includes("\0")) return fail(400, "Ruta inválida.");
  if (!IMAGE_EXT.test(raw)) return fail(415, "Solo se sirven imágenes png, jpg, gif o webp.");
  if (!path.isAbsolute(raw) || raw.split(/[\\/]+/).includes("..")) return fail(400, "La ruta tiene que ser absoluta y sin '..'.");
  const p = real(path.resolve(raw));
  if (!p) return fail(404, "No existe esa imagen.");
  const allowed = (roots || []).map(real).filter(Boolean);
  if (!allowed.some((r) => isInside(r, p))) return fail(403, "Esa carpeta no está permitida.");
  const st = await stat(p).catch(() => null);
  if (!st || !st.isFile()) return fail(404, "No existe esa imagen.");
  if (st.size > MAX_LOCAL_IMAGE_BYTES) return fail(413, "La imagen pasa los 25 MB.");
  const buf = await readFile(p);
  const t = detectImageType(buf);
  if (!t || t.ext === "pdf") return fail(415, "El archivo no es una imagen png, jpg, gif o webp.");
  return { ok: true, path: p, buf, mime: t.mime };
}

/**
 * Para abrir o mostrar en la carpeta un archivo cualquiera que armó el asistente (GET /api/local-file y
 * POST /api/reveal): la misma política que readLocalImage (ruta absoluta sin "..", archivo real, adentro
 * de una raíz permitida también después de resolver enlaces) pero sin mirar la extensión.
 * { ok, path, size, name } o { ok: false, status, error }. No lee el contenido.
 */
export async function resolveLocalFile(raw, roots) {
  if (typeof raw !== "string" || !raw || raw.length > 1024 || raw.includes("\0")) return fail(400, "Ruta inválida.");
  if (!path.isAbsolute(raw) || raw.split(/[\\/]+/).includes("..")) return fail(400, "La ruta tiene que ser absoluta y sin '..'.");
  const p = real(path.resolve(raw));
  if (!p) return fail(404, "No existe ese archivo.");
  const allowed = (roots || []).map(real).filter(Boolean);
  if (!allowed.some((r) => isInside(r, p))) return fail(403, "Esa carpeta no está permitida.");
  const st = await stat(p).catch(() => null);
  if (!st || !st.isFile()) return fail(404, "No existe ese archivo.");
  return { ok: true, path: p, size: st.size, name: path.basename(p) };
}

// ---------- abrir con el programa de Windows ----------
// "Abrir" en la tarjeta de un archivo: lo abre el programa predeterminado de la PC, sin bajar una copia.
// Solo tipos de documento: un .exe, .bat, .ps1, .lnk o parecido se ejecutaría, así que no se abre solo.
const OPEN_EXT = new Set(["html", "htm", "pdf", "txt", "md", "csv", "tsv", "json", "log", "png", "jpg", "jpeg", "gif", "webp", "svg", "docx", "doc", "xlsx", "xls", "pptx", "ppt", "odt", "ods", "odp", "rtf", "mp3", "wav", "mp4", "webm", "zip"]);

/** ¿Es un tipo que se puede abrir sin riesgo con el programa predeterminado? */
export function isOpenableFile(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
  return Boolean(m) && OPEN_EXT.has(m[1].toLowerCase());
}

/**
 * Abre p con el programa predeterminado (solo Windows): rundll32 url.dll,FileProtocolHandler, sin shell
 * ni strings armados. En el server de test no abre nada. execFile inyectable. Devuelve { ok, skipped?, error? }.
 */
export function openWithDefaultProgram(p, { platform = process.platform, execFile, testServer = false } = {}) {
  if (!isOpenableFile(p)) return { ok: false, status: 415, error: "Ese tipo de archivo no se abre solo. Usá Mostrar en la carpeta." };
  if (testServer) return { ok: true, skipped: true };
  if (platform !== "win32") return { ok: false, status: 501, error: "Abrir con el programa de Windows solo anda en Windows." };
  try {
    execFile("rundll32.exe", ["url.dll,FileProtocolHandler", p], { windowsHide: true }, () => {});
    return { ok: true };
  } catch (e) {
    return { ok: false, status: 500, error: `No pude abrir el archivo: ${String((e && e.message) || e).slice(0, 200)}` };
  }
}
