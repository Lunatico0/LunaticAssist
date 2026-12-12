// CLI del Logging off del día. Funciona con el server apagado: escribe directo en logoff.json (bajo
// logoff.lock, así varias sesiones pueden escribir a la vez). Nunca toca commits.json.
//
// Durante el día, un ítem por cambio terminado:
//   node logoff.mjs --add --project "Kiosko POS" --id "rewards-points" --file item.md
//   node logoff.mjs --add --project "Kiosko POS" --id "rewards-points" --text "- Rewards shows points.
//     - Checked on staging."
//   node logoff.mjs --next --project "Kiosko POS" --text "- Next:
//     - Deploy to staging."
//   node logoff.mjs --remove --project "Kiosko POS" --id "rewards-points"
//   node logoff.mjs --show        (imprime lo generado de los ítems de hoy)
//   node logoff.mjs --flush       (borra todo; el primer --add de un día nuevo lo hace solo)
//
// Al final del día, el Logging off pulido (reemplaza lo que muestra la pestaña):
//   node logoff.mjs --file "C:\ruta\logoff.md"
//   node logoff.mjs --text "## Logging off ..."
//   Opcional: --date YYYY-MM-DD (por defecto, hoy en hora local).
// Un --add, --next o --remove después del final lo marca viejo (finalStale) y la
// pestaña vuelve a mostrar lo generado de los ítems hasta el próximo final.
import { readFile } from "node:fs/promises";
import { openFeed } from "./common.mjs";

const USAGE = `Usage:
  node logoff.mjs --add --project "<name>" --id "<change-id>" (--text "<md>" | --file <md>)
  node logoff.mjs --next --project "<name>" (--text "<md>" | --file <md>)   (empty text clears it)
  node logoff.mjs --remove --project "<name>" --id "<change-id>"
  node logoff.mjs --show
  node logoff.mjs --flush
  node logoff.mjs (--file <md> | --text "<md>") [--date YYYY-MM-DD]   (final, polished)`;

const MODES = ["--add", "--next", "--remove", "--show", "--flush"];

function fail(msg) {
  console.error(msg + "\n" + USAGE);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { mode: null, file: null, text: null, date: null, project: null, id: null };
  const value = (i, a) => {
    if (i >= argv.length) fail(`${a} needs a value.`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (MODES.includes(a)) {
      if (out.mode) fail(`Pass only one of ${MODES.join(", ")}.`);
      out.mode = a.slice(2);
    } else if (a === "--file") out.file = value(++i, a);
    else if (a === "--text") out.text = value(++i, a);
    else if (a === "--date") out.date = value(++i, a);
    else if (a === "--project") out.project = value(++i, a);
    else if (a === "--id") out.id = value(++i, a);
    else fail(`Unknown argument: ${a}`);
  }
  return out;
}

async function readContent(args) {
  if ((args.file == null) === (args.text == null)) fail("Pass exactly one of --file or --text.");
  if (args.text != null) return args.text;
  try {
    return await readFile(args.file, "utf8");
  } catch (err) {
    fail(`Cannot read ${args.file}: ${err.message}`);
  }
}

function need(args, key) {
  if (!args[key] || !args[key].trim()) fail(`--${key} is required.`);
}

const args = parseArgs(process.argv.slice(2));
if (args.mode && args.mode !== "final" && args.date) fail("--date only goes with the final (--file / --text).");

const feed = await openFeed();

try {
  switch (args.mode) {
    case "add": {
      need(args, "project");
      need(args, "id");
      const md = await readContent(args);
      const r = await feed.addLogoffItem({ project: args.project, id: args.id.trim(), md });
      const stale = r.state.final ? " The final Logging off is now stale until the next polish." : "";
      console.log(`✓ [${r.state.date}] ${r.project}: item "${args.id.trim()}" ${r.replaced ? "updated in place" : "added"}.${stale}`);
      break;
    }
    case "next": {
      need(args, "project");
      const md = await readContent(args);
      const r = await feed.setLogoffNext({ project: args.project, md });
      console.log(`✓ [${r.state.date}] ${r.project}: Next ${md.trim() ? "set" : "cleared"}.`);
      break;
    }
    case "remove": {
      need(args, "project");
      need(args, "id");
      const r = await feed.removeLogoffItem({ project: args.project, id: args.id.trim() });
      console.log(r.removed
        ? `✓ [${r.state.date}] ${args.project}: item "${args.id.trim()}" removed.`
        : `Nothing to remove: no item "${args.id.trim()}" in ${args.project} today.`);
      break;
    }
    case "show": {
      const r = feed.showLogoff();
      if (!r || !r.markdown) {
        console.error("No Logging off items for today.");
        break;
      }
      if (r.hasFinal) console.error(r.finalStale ? "(a final exists but is stale)" : "(a final exists and is current)");
      process.stdout.write(r.markdown);
      break;
    }
    case "flush": {
      const existed = await feed.flushLogoff();
      console.log(existed ? "✓ Logging off cleared." : "Nothing to clear.");
      break;
    }
    default: {
      if (args.project || args.id) fail("--project and --id go with --add, --next or --remove.");
      if (args.date && !/^\d{4}-\d{2}-\d{2}$/.test(args.date)) fail("--date must be YYYY-MM-DD.");
      let markdown = await readContent(args);
      markdown = markdown.replace(/^\uFEFF/, "");
      if (!markdown.trim()) fail("The Logging off is empty.");
      const saved = await feed.writeLogoff(markdown, args.date);
      const lines = saved.markdown.trimEnd().split("\n").length;
      console.log(`✓ [${saved.date}] Final Logging off saved (${lines} lines). It replaces any previous final.`);
    }
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
