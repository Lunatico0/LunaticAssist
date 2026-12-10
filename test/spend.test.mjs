import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, createReadStream, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  usageEntries, effectiveTokens, contextTokens, readTranscript, scanSpend, summarizeSpend,
  coldSessions, transcriptPath, COLD_IDLE_MS, COLD_MIN_CONTEXT,
} from "../lib/spend.mjs";

const line = (o) => JSON.stringify(o);
const asst = (id, at, usage, extra = {}) => line({
  type: "assistant", timestamp: at, cwd: "E:\\Work\\proj", sessionId: "s1", isSidechain: false,
  message: { id, model: "claude-opus-5-5", usage, ...extra },
});
const U = (input, output, cr, cc, cc5, cc1) => ({
  input_tokens: input, output_tokens: output, cache_read_input_tokens: cr, cache_creation_input_tokens: cc,
  ...(cc5 === undefined ? {} : { cache_creation: { ephemeral_5m_input_tokens: cc5, ephemeral_1h_input_tokens: cc1 } }),
});
const T0 = "2026-12-09T12:00:00.000Z";

test("usageEntries deduplica por message.id", () => {
  const r = usageEntries([asst("m1", T0, U(1, 2, 3, 4, 4, 0)), asst("m1", T0, U(1, 2, 3, 4, 4, 0)), asst("m2", T0, U(5, 6, 0, 0, 0, 0))]);
  assert.equal(r.entries.length, 2);
});

test("usageEntries separa 5m y 1h, y sin desglose todo cuenta como 5m", () => {
  const r = usageEntries([asst("m1", T0, U(1, 2, 3, 10, 6, 4)), asst("m2", T0, U(1, 2, 3, 10))]);
  assert.deepEqual([r.entries[0].cacheWrite5m, r.entries[0].cacheWrite1h], [6, 4]);
  assert.deepEqual([r.entries[1].cacheWrite5m, r.entries[1].cacheWrite1h], [10, 0]);
  assert.equal(r.entries[0].cacheRead, 3);
  assert.equal(r.entries[0].model, "claude-opus-5-5");
  assert.equal(r.entries[0].at, T0);
});

test("usageEntries ignora synthetic", () => {
  const r = usageEntries([asst("m1", T0, U(1, 2, 3, 4), { model: "<synthetic>" })]);
  assert.equal(r.entries.length, 0);
});

test("usageEntries toma el nombre (el ultimo) y el cwd de la primera linea que lo tiene", () => {
  const r = usageEntries([
    line({ type: "custom-title", customTitle: "uno", cwd: "E:\\A\\primero" }),
    asst("m1", T0, U(1, 1, 0, 0)),
    line({ type: "agent-name", agentName: "dos" }),
  ]);
  assert.equal(r.name, "dos");
  assert.equal(r.cwd, "E:\\A\\primero");
  assert.equal(usageEntries([line({ customTitle: "solo" })]).name, "solo");
});

test("contextTokens toma el ultimo por at", () => {
  const r = usageEntries([
    asst("m2", "2026-12-09T13:00:00.000Z", U(10, 1, 100, 5, 3, 2)),
    asst("m1", "2026-12-09T10:00:00.000Z", U(1, 1, 1, 1)),
  ]);
  assert.equal(contextTokens(r.entries), 10 + 100 + 3 + 2);
  assert.equal(contextTokens([]), 0);
});

test("effectiveTokens aplica los ratios", () => {
  assert.equal(effectiveTokens({ input: 100, output: 10, cacheRead: 1000, cacheWrite5m: 200, cacheWrite1h: 100 }), Math.round(100 + 250 + 200 + 100 + 50));
});

test("transcriptPath", () => {
  assert.equal(transcriptPath("/p", "E:\\Workspace\\CodeByPittana\\asistente", "abc"), path.join("/p", "E--Workspace-CodeByPittana-asistente", "abc.jsonl"));
});

const mk = (id, at, input, output, model = "claude-opus-5-5") => ({ id, at, model, input, output, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });
const NOW = new Date("2026-12-09T15:00:00.000Z");

test("summarizeSpend separa hoy y semana, suma subagentes y los informa aparte", () => {
  const scanned = [
    { sessionId: "s1", project: "proj", name: "uno", lastAt: T0, contextTokens: 5, entries: [mk("a", "2026-12-09T12:00:00.000Z", 100, 0), mk("b", "2026-12-06T12:00:00.000Z", 50, 0), mk("old", "2026-11-20T12:00:00.000Z", 999, 0)] },
    { sessionId: "s1", project: "proj", subagent: true, entries: [mk("c", "2026-12-09T12:00:00.000Z", 10, 0, "claude-haiku-4-5")] },
    { sessionId: "s2", project: "otro", name: "dos", lastAt: T0, contextTokens: 1, entries: [mk("d", "2026-12-09T12:00:00.000Z", 1, 0)] },
  ];
  const s = summarizeSpend(scanned, NOW);
  assert.equal(s.today.effective, 111);
  assert.equal(s.week.effective, 161);
  assert.equal(s.week.messages, 4);
  const p = s.byProject.find((x) => x.project === "proj");
  assert.equal(p.today.effective, 110);
  assert.equal(p.week.effective, 160);
  assert.equal(p.subagents.today.effective, 10);
  const se = s.bySession.find((x) => x.sessionId === "s1");
  assert.equal(se.name, "uno");
  assert.equal(se.week.effective, 160);
  assert.equal(se.subagents.week.effective, 10);
  assert.equal(s.bySession[0].sessionId, "s1");
  assert.deepEqual(s.byModel.map((m) => m.model).sort(), ["claude-haiku-4-5", "claude-opus-5-5"]);
});

test("coldSessions filtra por idle, tamano y vivas", () => {
  const nowMs = Date.parse("2026-12-09T15:00:00.000Z");
  const rec = (sessionId, lastAt, ctx, extra = {}) => ({ sessionId, name: sessionId, lastAt, contextTokens: ctx, entries: [], ...extra });
  const scanned = [
    rec("fria", "2026-12-09T12:00:00.000Z", 300000),
    rec("fresca", "2026-12-09T14:50:00.000Z", 300000),
    rec("chica", "2026-12-09T12:00:00.000Z", 1000),
    rec("muerta", "2026-12-09T12:00:00.000Z", 300000),
    rec("fria2", "2026-12-09T13:00:00.000Z", 500000),
  ];
  const live = [{ sessionId: "fria", name: "Fria" }, { sessionId: "fresca" }, { sessionId: "chica" }, { sessionId: "fria2", name: "Otra" }];
  const r = coldSessions(live, scanned, nowMs);
  assert.deepEqual(r.map((x) => x.sessionId), ["fria2", "fria"]);
  assert.equal(r[1].idleMin, 180);
  assert.equal(r[1].name, "Fria");
  assert.equal(COLD_IDLE_MS, 3600000);
  assert.equal(COLD_MIN_CONTEXT, 100000);
});

function fixtureDir() {
  const root = mkdtempSync(path.join(tmpdir(), "spend-"));
  const dir = path.join(root, "E--Work-proj");
  mkdirSync(path.join(dir, "s1", "subagents"), { recursive: true });
  writeFileSync(path.join(dir, "s1.jsonl"), [asst("m1", T0, U(10, 5, 0, 0)), asst("m1", T0, U(10, 5, 0, 0)), line({ customTitle: "Mi sesion" })].join("\n") + "\n");
  writeFileSync(path.join(dir, "s1", "subagents", "agent-a1.jsonl"), asst("x1", T0, U(7, 1, 0, 0)) + "\n");
  writeFileSync(path.join(dir, "viejo.jsonl"), asst("v1", "2026-10-01T12:00:00.000Z", U(1, 1, 0, 0)) + "\n");
  const old = new Date("2026-10-01T12:00:00Z");
  utimesSync(path.join(dir, "viejo.jsonl"), old, old);
  const fresh = new Date("2026-12-09T14:00:00Z");
  utimesSync(path.join(dir, "s1.jsonl"), fresh, fresh);
  utimesSync(path.join(dir, "s1", "subagents", "agent-a1.jsonl"), fresh, fresh);
  return root;
}

test("scanSpend ignora mtime viejo y encuentra subagentes", async () => {
  const root = fixtureDir();
  const r = await scanSpend({ projectsDir: root, now: NOW, days: 7 });
  assert.equal(r.length, 2);
  const main = r.find((x) => !x.subagent);
  const sub = r.find((x) => x.subagent);
  assert.equal(main.sessionId, "s1");
  assert.equal(main.project, "proj");
  assert.equal(main.name, "Mi sesion");
  assert.equal(main.entries.length, 1);
  assert.equal(main.lastAt, T0);
  assert.equal(main.contextTokens, 10);
  assert.equal(sub.sessionId, "s1");
  assert.equal(sub.entries[0].input, 7);
});

test("readTranscript no relee si mtime y size no cambian", async () => {
  const root = fixtureDir();
  const file = path.join(root, "E--Work-proj", "s1.jsonl");
  let opens = 0;
  const fsDeps = { createReadStream: (...a) => { opens++; return createReadStream(...a); }, readdirSync, statSync };
  await readTranscript(file, fsDeps);
  await readTranscript(file, fsDeps);
  assert.equal(opens, 1);
  const later = new Date(Date.now() + 5000);
  utimesSync(file, later, later);
  await readTranscript(file, fsDeps);
  assert.equal(opens, 2);
});
