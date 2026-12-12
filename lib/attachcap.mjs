// Qué puede hacer Claude Code con cada tipo de archivo adjunto. Módulo puro (sin imports de node):
// lo usan el server (para el prompt) y el navegador (para las etiquetas), por eso se sirve en /lib/attachcap.mjs.
//   ve: Read lo abre directo. comando: Read lo rechaza, hay que convertirlo o abrirlo con un script.
//   no: no se puede escuchar, ver ni abrir.

const set = (s) => new Set(s.split(/\s+/).filter(Boolean));
const IMAGES = set("png jpg jpeg gif webp");
const TEXT = set("txt md markdown csv tsv json jsonl log js mjs cjs jsx ts tsx html htm css scss xml yml yaml sql py ps1 psm1 sh bat cmd toml ini cfg conf env java kt kts c h cpp hpp cs go rs rb php swift dart lua r vue svelte svg gradle properties gitignore dockerfile");
const CONVERT = set("docx odt rtf epub");
const SCRIPT = set("xlsx xls pptx");
const ZIP = set("zip");
const SEVENZ = set("7z rar");
const AUDIO = set("mp3 m4a wav ogg opus");
const VIDEO = set("mp4 mov avi mkv webm");

/** Extensión en minúsculas, sin punto ("" si no tiene). */
export function extOf(name) {
  const base = String(name || "").split(/[\\/]/).pop();
  const i = base.lastIndexOf(".");
  return i > 0 || (i === 0 && base.length > 1) ? base.slice(i + 1).toLowerCase() : "";
}

/** { cap: "ve" | "comando" | "no", label, hint } según la extensión del nombre. */
export function attachmentCapability(name) {
  const ext = extOf(name);
  if (IMAGES.has(ext)) return { cap: "ve", label: "La ve", hint: "Claude la ve como imagen. Las muy grandes las achica antes." };
  if (ext === "pdf") return { cap: "ve", label: "Lo lee", hint: "Claude lo lee. Con más de 10 páginas, lo lee de a 20 páginas (necesita pdftoppm)." };
  if (ext === "ipynb") return { cap: "ve", label: "Lo lee", hint: "Claude lo lee: celdas y salidas." };
  if (TEXT.has(ext)) return { cap: "ve", label: "Lo lee", hint: "Claude lo lee entero hasta 256 KB; más grande, por partes." };
  if (CONVERT.has(ext)) return { cap: "comando", label: "Lo convierte", hint: "Read no lo abre: Claude lo convierte con un comando." };
  if (SCRIPT.has(ext)) return { cap: "comando", label: "Lo abre con un script", hint: "Read no lo abre: Claude lo lee con un script, sin modificar el original." };
  if (ZIP.has(ext)) return { cap: "comando", label: "Lo descomprime", hint: "Claude lo descomprime en una carpeta temporal y lee lo de adentro." };
  if (SEVENZ.has(ext)) return { cap: "comando", label: "Necesita 7-Zip", hint: "Como un zip, pero necesita 7-Zip instalado." };
  if (ext === "heic") return { cap: "comando", label: "La convierte", hint: "Claude la pasa a png para verla." };
  if (AUDIO.has(ext)) return { cap: "no", label: "No lo escucha", hint: "Claude no puede escuchar audio." };
  if (VIDEO.has(ext)) return { cap: "no", label: "No lo ve", hint: "Claude no puede ver videos." };
  return { cap: "no", label: "No lo abre", hint: "Claude no puede abrir este tipo de archivo." };
}

/** El nombre legible de un adjunto guardado (<ts>-<8 hex>[-<nombre>].<ext>): lo que va después del prefijo. */
export function attachmentDisplayName(stored) {
  const s = String(stored || "");
  const m = /^\d{10,16}-[0-9a-f]{8}(?:-(.+))?(\.[^.]+)$/.exec(s);
  if (!m) return s;
  return m[1] ? `${m[1]}${m[2]}` : s;
}
