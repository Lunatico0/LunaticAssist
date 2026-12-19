import "./helpers/profile.mjs";
// inbox.setStatus sin nada en "Para responder": marca vista la novedad de Te necesitan, o avisa suave (sin error en rojo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const DATA = mkdtempSync(path.join(tmpdir(), "asis-inbox-miss-"));
process.env.ASISTENTE_DATA = DATA;
writeFileSync(path.join(DATA, "inbox.json"), JSON.stringify({ version: 1, items: [] }));
const { applyAction, onInboxMiss } = await import("../lib/actions-io.mjs");
const { markNovedadesSeenFor } = await import("../lib/actions.mjs");

const doc = { version: 1, items: [{ id: "n1", source: "teams", sender: "Matias Hoyos", title: "Matias Hoyos", seen: false }] };
const act = { type: "inbox.setStatus", from: "Matias Hoyos", status: "respondido" };

test("setStatus sin inbox pero con novedad en Te necesitan: la marca vista, sin error", async () => {
  let cur = doc;
  onInboxMiss(async (from) => { const r = markNovedadesSeenFor(cur, from); cur = r.doc; return r.ids.length; });
  const r = await applyAction(act, { log: () => {} });
  assert.equal(r.ok, true, r.error);
  assert.match(r.summary, /vista en Te necesitan/);
  assert.equal(cur.items[0].seen, true);
});

test("setStatus sin nada en ningún lado: no es error, solo un aviso suave", async () => {
  onInboxMiss(async () => 0);
  const r = await applyAction({ ...act, from: "Nadie Conocido" }, { log: () => {} });
  assert.equal(r.ok, true, r.error);
  assert.match(r.summary, /Nada pendiente de Nadie Conocido/);
});

test("setStatus por id inexistente sigue siendo error", async () => {
  onInboxMiss(async () => 1);
  const r = await applyAction({ type: "inbox.setStatus", id: "zzz", status: "respondido" }, { log: () => {} });
  assert.equal(r.ok, false);
});
