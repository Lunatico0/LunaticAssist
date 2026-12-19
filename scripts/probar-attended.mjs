// Prueba manual con el modelo de verdad (gasta llamadas a Claude). No escribe nada en data/.
// Corre N veces el caso real de KC: el turno "abrí la de kiosko y KDS" con sus 2 turnos previos.
// Pasa si cierra SIEMPRE la novedad de KC Lee "customer app" y NUNCA una de [DevX].
// Uso: node scripts/probar-attended.mjs [veces] [convId] [textoDelTurno]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decideAttended, novedadItems, recentTurns, NOV_PREFIX } from "../lib/attended.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const N = Number(process.argv[2]) || 5;
const convId = process.argv[3] || "75a5d7c4-ebeb-4e4f-b083-e0a65e20398c";
const needle = process.argv[4] || "abrí la de kiosko";
const TARGET = NOV_PREFIX + "uia-1797430804214-263862";

const conv = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "chat", `${convId}.json`), "utf8"));
const at = conv.messages.findIndex((m) => m.role === "user" && m.content.includes(needle));
if (at < 0) { console.error("No encontré el turno."); process.exit(2); }
const rt = recentTurns(conv.messages.slice(0, at + 2));
const nov = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "novedades.json"), "utf8"));
// Como estaban antes del turno: todas sin ver (en memoria, el archivo no se toca).
const items = novedadItems({ items: nov.items.map((n) => ({ ...n, seen: false })) });
console.log(`Turno: "${rt.turn.user.slice(0, 80)}" | previos: ${rt.prev.length} | tarjetas: ${items.length}`);

let okTarget = 0, devx = 0;
for (let i = 1; i <= N; i++) {
  const ids = await decideAttended({ items, turn: rt.turn, prev: rt.prev, log: (l) => console.log(`  [${i}] ${l}`) });
  const t = ids.includes(TARGET);
  const bad = ids.filter((id) => (items.find((x) => x.id === id) || {}).project === "[DevX]");
  if (t) okTarget++;
  devx += bad.length;
  console.log(`corrida ${i}: cerró ${ids.length ? ids.join(", ") : "ninguna"} | KC customer app: ${t ? "SI" : "NO"} | [DevX] cerradas: ${bad.length}`);
}
console.log(`\nResultado: KC customer app ${okTarget}/${N}, [DevX] cerradas ${devx}. ${okTarget === N && devx === 0 ? "PASA" : "FALLA"}`);
process.exit(okTarget === N && devx === 0 ? 0 : 1);
