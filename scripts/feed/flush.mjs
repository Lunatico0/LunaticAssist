// Volcado idempotente por fecha: mueve al work-commits.txt TODO día del buffer anterior a hoy y lo
// limpia del buffer; deja el de hoy intacto. También borra el Logging off de un día anterior.
// Seguro de correr cualquier cantidad de veces. Imprime las líneas del flush; el .bat las redirige a
// flush.log (por eso acá no se escribe el log). Antes de volcar, copia el backup diario.
import path from "node:path";
import { openFeed } from "./common.mjs";
import { DATA_DIR } from "../../lib/store.mjs";

const feed = await openFeed({ backupRoot: path.join(DATA_DIR, "feed-backup") });
try { feed.ensureDailyBackup(); } catch (err) { console.error(`backup: ${err.message}`); }
const { lines } = await feed.flushFeed(feed.today(), { writeLog: false });
for (const l of lines) console.log(l);
