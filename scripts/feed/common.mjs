// Lo común de los CLI del feed: carpeta (env ASISTENTE_FEED_DIR o perfil), fecha local del perfil.
// Escriben directo a los archivos (bajo lock), sin pasar por el server.
import { createFeed, resolveFeedDir, backupAllowed } from "../../lib/feed.mjs";
import { getProfile } from "../../lib/profile.mjs";
import { localDateKey } from "../../lib/time.mjs";
import { getSettings } from "../../lib/store.mjs";

// Apagado (ajuste feed, Ajustes > Asistente > Feed de commits): avisa y sale con 0 sin escribir nada.
export async function openFeed({ backupRoot = null } = {}) {
  if ((await getSettings()).feed !== true) {
    console.error("Teams commits feed is off. Turn it on in the assistant: Ajustes > Asistente > Feed de commits.");
    process.exit(0);
  }
  const profile = getProfile();
  const dir = resolveFeedDir({ env: process.env, profile, test: false });
  if (!dir) {
    console.error("No feed folder set. Set ASISTENTE_FEED_DIR or feed.dir in profile.json.");
    process.exit(1);
  }
  // El backup es solo de la carpeta configurada: una de prueba no pisa el del día.
  return createFeed({ dir, backupRoot: backupAllowed(dir, profile) ? backupRoot : null, today: () => localDateKey() });
}
