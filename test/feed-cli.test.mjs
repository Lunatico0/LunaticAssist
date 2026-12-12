import "./helpers/profile.mjs";
// CLI del feed (scripts/feed/*.mjs): se lanzan como proceso con la carpeta en un tmp.
import { TEST_PROFILE } from "./helpers/profile.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { localDateKey } from "../lib/time.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = (name) => path.join(ROOT, "scripts", "feed", name);

function setup({ feedOn = true } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), "asis-feedcli-"));
  const dir = path.join(base, "teams-commits");
  mkdirSync(dir);
  const env = { ...process.env, ASISTENTE_FEED_DIR: dir, ASISTENTE_PROFILE: TEST_PROFILE, ASISTENTE_FEED_ARCHIVE: path.join(base, "work-commits.txt"), ASISTENTE_DATA: path.join(base, "data") };
  mkdirSync(env.ASISTENTE_DATA);
  if (feedOn) writeFileSync(path.join(env.ASISTENTE_DATA, "settings.json"), JSON.stringify({ feed: true }));
  return { base, dir, env, archive: env.ASISTENTE_FEED_ARCHIVE };
}
const run = (name, args, env) => spawnSync(process.execPath, [CLI(name), ...args], { env, encoding: "utf8", windowsHide: true });
const today = () => localDateKey();

test("add.mjs agrega la entrada y cuenta los commits del día (coma, no raya larga)", () => {
  const { dir, env } = setup();
  let r = run("add.mjs", ["--project", "Kiosko POS", "--title", "feat: x", "-b", "uno", "--bullet", "dos"], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^✓ \[\d{4}-\d{2}-\d{2}\] Kiosko POS: "feat: x" \(2 bullets\), 1 commit\(s\) queued for that day\.\n$/);
  assert.ok(!r.stdout.includes("—"));
  r = run("add.mjs", ["--project", "P", "--title", "t", "-b", "b", "--date", "2026-01-02"], env);
  assert.match(r.stdout, /\[2026-01-02\] P: "t" \(1 bullets\), 1 commit\(s\) queued/);
  const store = JSON.parse(readFileSync(path.join(dir, "commits.json"), "utf8"));
  assert.equal(store.entries.length, 2);
  assert.equal(store.entries[0].date.length, 10);
});

test("add.mjs: errores de uso y exit codes", () => {
  const { env } = setup();
  let r = run("add.mjs", ["--bogus"], env);
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), "Unknown argument: --bogus");
  r = run("add.mjs", ["--project", "P"], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Missing --project or --title\.\nUsage: node add\.mjs /);
  r = run("add.mjs", ["--project", "P", "--title", "t"], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^At least one bullet \(-b\) is required\./);
});

test("sin carpeta del feed: error claro y exit 1", () => {
  const { env } = setup();
  delete env.ASISTENTE_FEED_DIR;
  const r = run("add.mjs", ["--project", "P", "--title", "t", "-b", "b"], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /feed folder/i);
  assert.match(r.stderr, /ASISTENTE_FEED_DIR/);
});

test("logoff.mjs: --add, --next, --show, --remove, --flush", () => {
  const { dir, env } = setup();
  let r = run("logoff.mjs", ["--add", "--project", "Kiosko Web", "--id", "a", "--text", "- Uno\n  - sub"], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^✓ \[\d{4}-\d{2}-\d{2}\] Kiosko Web: item "a" added\.\n$/);
  r = run("logoff.mjs", ["--add", "--project", "kiosko web", "--id", "a", "--text", "- Uno v2"], env);
  assert.match(r.stdout, /item "a" updated in place\./);
  r = run("logoff.mjs", ["--next", "--project", "Kiosko Web", "--text", "Deploy"], env);
  assert.match(r.stdout, /Kiosko Web: Next set\.$/m);
  r = run("logoff.mjs", ["--show"], env);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "## Logging off\n\n#### Kiosko Web\n\n- Uno v2\n- Next:\n  - Deploy\n");
  r = run("logoff.mjs", ["--remove", "--project", "Kiosko Web", "--id", "nope"], env);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'Nothing to remove: no item "nope" in Kiosko Web today.');
  r = run("logoff.mjs", ["--remove", "--project", "Kiosko Web", "--id", "a"], env);
  assert.match(r.stdout, /item "a" removed\./);
  r = run("logoff.mjs", ["--next", "--project", "Kiosko Web", "--text", ""], env);
  assert.match(r.stdout, /Next cleared\./);
  run("logoff.mjs", ["--add", "--project", "Kiosko Web", "--id", "b", "--text", "- Otro"], env);
  r = run("logoff.mjs", ["--flush"], env);
  assert.equal(r.stdout.trim(), "✓ Logging off cleared.");
  assert.equal(existsSync(path.join(dir, "logoff.json")), false);
  r = run("logoff.mjs", ["--flush"], env);
  assert.equal(r.stdout.trim(), "Nothing to clear.");
  r = run("logoff.mjs", ["--show"], env);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr.trim(), "No Logging off items for today.");
});

test("logoff.mjs: final, aviso de final viejo y --file", () => {
  const { base, env } = setup();
  const file = path.join(base, "final.md");
  writeFileSync(file, "﻿## Logging off\n\n- pulido\n");
  let r = run("logoff.mjs", ["--file", file], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^✓ \[\d{4}-\d{2}-\d{2}\] Final Logging off saved \(3 lines\)\. It replaces any previous final\.\n$/);
  r = run("logoff.mjs", ["--add", "--project", "P", "--id", "x", "--text", "- nuevo"], env);
  assert.match(r.stdout, /added\. The final Logging off is now stale until the next polish\.\n$/);
  r = run("logoff.mjs", ["--show"], env);
  assert.equal(r.stderr.trim(), "(a final exists but is stale)");
  r = run("logoff.mjs", ["--text", "## Otro", "--date", "2026-01-05"], env);
  assert.match(r.stdout, /\[2026-01-05\] Final Logging off saved \(1 lines\)/);
});

test("logoff.mjs: errores de uso y exit codes", () => {
  const { env } = setup();
  const usage = /Usage:\n {2}node logoff\.mjs --add/;
  let r = run("logoff.mjs", ["--bogus"], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Unknown argument: --bogus\n/);
  assert.match(r.stderr, usage);
  r = run("logoff.mjs", ["--add", "--flush"], env);
  assert.match(r.stderr, /^Pass only one of --add, --next, --remove, --show, --flush\./);
  r = run("logoff.mjs", ["--add", "--project", "P", "--text", "- x"], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^--id is required\./);
  r = run("logoff.mjs", ["--add", "--project", "P", "--id", "x"], env);
  assert.match(r.stderr, /^Pass exactly one of --file or --text\./);
  r = run("logoff.mjs", ["--add", "--project", "P", "--id", "x", "--text", "sin bullet"], env);
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), 'The item must start with "- " (one top-level bullet).');
  r = run("logoff.mjs", ["--show", "--date", "2026-01-01"], env);
  assert.match(r.stderr, /^--date only goes with the final/);
  r = run("logoff.mjs", ["--text", "x", "--date", "mal"], env);
  assert.match(r.stderr, /^--date must be YYYY-MM-DD\./);
  r = run("logoff.mjs", ["--text", "   "], env);
  assert.match(r.stderr, /^The Logging off is empty\./);
  r = run("logoff.mjs", ["--file", "/no/existe.md"], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^Cannot read \/no\/existe\.md: /);
  r = run("logoff.mjs", ["--text"], env);
  assert.match(r.stderr, /^--text needs a value\./);
});

test("flush.mjs: vuelca días viejos, imprime las líneas de siempre y no toca flush.log (lo hace el .bat)", () => {
  const { dir, env, archive } = setup();
  run("add.mjs", ["--project", "P", "--title", "viejo", "-b", "b", "--date", "2020-01-02"], env);
  run("add.mjs", ["--project", "P", "--title", "hoy", "-b", "b"], env);
  let r = run("flush.mjs", [], env);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.match(lines[0], /^\[flush \d{4}-\d{2}-\d{2}\] 2020-01-02 → 1 commits volcados$/);
  assert.match(lines[1], /Logging off: nada viejo que borrar\.$/);
  assert.match(readFileSync(archive, "utf8"), /### viejo/);
  assert.equal(existsSync(path.join(dir, "flush.log")), false);
  const store = JSON.parse(readFileSync(path.join(dir, "commits.json"), "utf8"));
  assert.deepEqual(store.entries.map((e) => e.title), ["hoy"]);
  r = run("flush.mjs", [], env);
  assert.match(r.stdout, /nada que volcar \(buffer sin días anteriores a hoy\)\./);
  assert.ok(existsSync(path.join(env.ASISTENTE_DATA, "feed-backup", today())));
});

test("flush.mjs sobre una carpeta que no es la del perfil (un shim de prueba) no escribe el backup del asistente", () => {
  const { base, env } = setup();
  const profile = JSON.parse(readFileSync(TEST_PROFILE, "utf8"));
  profile.feed = { dir: path.join(base, "la-real") };
  const profileFile = path.join(base, "profile.json");
  writeFileSync(profileFile, JSON.stringify(profile));
  const r = run("flush.mjs", [], { ...env, ASISTENTE_PROFILE: profileFile });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(path.join(env.ASISTENTE_DATA, "feed-backup")), false);
});

const OFF_CLI = "Teams commits feed is off. Turn it on in the assistant: Ajustes > Asistente > Feed de commits.";

test("con el switch apagado (sin ajuste o feed:false) los tres CLI avisan por stderr, salen con 0 y no escriben nada", () => {
  for (const settings of [null, { feed: false }]) {
    const { dir, env } = setup({ feedOn: false });
    if (settings) writeFileSync(path.join(env.ASISTENTE_DATA, "settings.json"), JSON.stringify(settings));
    const runs = [
      ["add.mjs", ["--project", "P", "--title", "t", "-b", "b"]],
      ["logoff.mjs", ["--add", "--project", "P", "--id", "x", "--text", "- uno"]],
      ["flush.mjs", []],
    ];
    for (const [name, args] of runs) {
      const r = run(name, args, env);
      assert.equal(r.status, 0, `${name}: ${r.stderr}`);
      assert.equal(r.stderr.trim(), OFF_CLI, name);
      assert.equal(r.stdout, "", name);
    }
    assert.equal(existsSync(path.join(dir, "commits.json")), false);
    assert.equal(existsSync(path.join(dir, "logoff.json")), false);
    assert.equal(existsSync(path.join(env.ASISTENTE_DATA, "feed-backup")), false);
  }
});

test("add.mjs apagado no cambia un commits.json que ya existía; prenderlo en settings.json lo habilita sin más", () => {
  const { dir, env } = setup({ feedOn: false });
  const file = path.join(dir, "commits.json");
  writeFileSync(file, JSON.stringify({ entries: [] }));
  const before = readFileSync(file, "utf8");
  let r = run("add.mjs", ["--project", "P", "--title", "t", "-b", "b"], env);
  assert.equal(r.status, 0);
  assert.equal(readFileSync(file, "utf8"), before);
  writeFileSync(path.join(env.ASISTENTE_DATA, "settings.json"), JSON.stringify({ feed: true }));
  r = run("add.mjs", ["--project", "P", "--title", "t", "-b", "b"], env);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).entries.length, 1);
});
