// CLI que Claude corre después de cada commit para agregar la entrada al feed.
//
//   node add.mjs --project "Kiosko Web" \
//     --title "feat(cart): trigger recalc when coupon changes" \
//     -b "First full-sentence bullet." \
//     -b "Second bullet." \
//     -b "Third bullet."
//
// Opcional: --date YYYY-MM-DD (por defecto, hoy en hora local).
import { openFeed } from "./common.mjs";

function parseArgs(argv) {
  const out = { project: null, title: null, bullets: [], date: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--project") out.project = argv[++i];
    else if (a === "--title") out.title = argv[++i];
    else if (a === "--date") out.date = argv[++i];
    else if (a === "-b" || a === "--bullet") out.bullets.push(argv[++i]);
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(1);
    }
  }
  return out;
}

const USAGE =
  'Usage: node add.mjs --project "Name" --title "feat: ..." -b "bullet 1" -b "bullet 2" -b "bullet 3"';

const args = parseArgs(process.argv.slice(2));

if (!args.project || !args.title) {
  console.error("Missing --project or --title.\n" + USAGE);
  process.exit(1);
}
if (args.bullets.length === 0) {
  console.error("At least one bullet (-b) is required.\n" + USAGE);
  process.exit(1);
}

const store = await (await openFeed()).addEntry(args);
const added = store.entries.at(-1);
const dayCount = store.entries.filter((e) => e.date === added.date).length;
console.log(
  `✓ [${added.date}] ${added.project}: "${added.title}" ` +
    `(${added.bullets.length} bullets), ${dayCount} commit(s) queued for that day.`,
);
