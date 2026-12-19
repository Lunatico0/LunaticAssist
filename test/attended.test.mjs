import "./helpers/profile.mjs";
// "Te necesitan" se limpia con el chat: Claude (haiku, una llamada liviana) decide si el turno cubre cada tarjeta.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { candidateItems, attendedPrompt, decideAttended, novedadItems, recentTurns, NOV_PREFIX, ATTENDED_MODEL } from "../lib/attended.mjs";
import { chatSendBody } from "../public/hoy.js";
import { normalizeQueueItem } from "../lib/queue.mjs";

const now = new Date("2026-12-15T15:00:00Z");
const item = (id, extra = {}) => normalizeQueueItem({ from: "Mati", project: "VelaStudio", kind: "teams", title: "Mati escribió en el grupo VelaStudio", text: "Mati pregunta por el deploy del Admin Portal", ...extra }, { id, now });
const turn = { user: "Tengo que consultarle a Mati algo sobre VelaGo, el KDS", assistant: "Anotado: consultarle a Mati por el KDS de VelaGo." };
const fakeRun = (structured, calls = []) => (a) => { calls.push(a); return { promise: Promise.resolve({ result: { ok: true, structured } }) }; };

test("candidateItems: solo tarjetas abiertas que nombran a alguien o algo del turno; no las de sistema", () => {
  const items = [item("q-1"), item("q-2", { from: "Francisco", project: "Otro", title: "Sin respuesta", text: "nada que ver" }), item("q-3", { kind: "stuck" }), { ...item("q-4"), status: "resolved" }];
  assert.deepEqual(candidateItems(items, turn).map((i) => i.id), ["q-1"]);
  assert.deepEqual(candidateItems(items, { user: "hola", assistant: "hola" }), []);
});

test("attendedPrompt: lleva el turno, el texto de cada tarjeta y exige persona, proyecto y tema; ante la duda, queda", () => {
  const p = attendedPrompt(turn, [item("q-1")]);
  assert.match(p, /consultarle a Mati/);
  assert.match(p, /q-1/);
  assert.match(p, /deploy del Admin Portal/);
  assert.match(p, /misma persona/i);
  assert.match(p, /ante la duda/i);
});

test("decideAttended: no llama a Claude sin candidatas y usa sonnet", async () => {
  const calls = [];
  assert.deepEqual(await decideAttended({ items: [item("q-2", { from: "Fran", project: "X", title: "otra cosa", text: "otra cosa" })], turn, run: fakeRun({ covered: [] }, calls) }), []);
  assert.equal(calls.length, 0);
  assert.deepEqual(await decideAttended({ items: [item("q-1")], turn, run: fakeRun({ covered: [] }, calls) }), []);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].args.includes(ATTENDED_MODEL));
  assert.equal(ATTENDED_MODEL, "sonnet");
});

test("decideAttended: solo vale lo que Claude marca con persona, proyecto y tema a la vez, y de una tarjeta candidata", async () => {
  const items = [item("q-1"), item("q-5", { title: "Mati escribió por VelaStudio", text: "otro" })];
  const covered = [
    { id: "q-1", samePerson: true, sameProject: false, sameTopic: true },   // el ejemplo de Patricio: otro proyecto, no se va
    { id: "q-5", samePerson: true, sameProject: true, sameTopic: true },
    { id: "q-fantasma", samePerson: true, sameProject: true, sameTopic: true },
  ];
  assert.deepEqual(await decideAttended({ items, turn: { user: "Mati VelaStudio otro", assistant: "Mati VelaStudio" }, run: fakeRun({ covered }) }), ["q-5"]);
});

test("decideAttended: si Claude falla, devuelve vacío (la tarjeta queda)", async () => {
  const bad = () => ({ promise: Promise.resolve({ limited: true }) });
  assert.deepEqual(await decideAttended({ items: [item("q-1")], turn, run: bad }), []);
  const boom = () => { throw new Error("x"); };
  assert.deepEqual(await decideAttended({ items: [item("q-1")], turn, run: boom }), []);
});

const kc = { id: "n-kc", source: "teams", sender: "KC Lee", chat: "Merchant App", title: "KC Lee", text: "Che, el tip adjust de la propina no me aparece en la merchant app", seen: false };
const kcTurn = { user: "Contestó KC, fijate que creo que se confundió de app, la merchant app es la que hace Mati Hoyos", assistant: "Sí: la propina (tip adjust) de la merchant app la hace Mati Hoyos, no esa app. Le contesto a KC." };

test("novedadItems: solo Teams/Outlook sin ver, con id prefijado y la forma de una tarjeta", () => {
  const doc = { items: [kc, { ...kc, id: "n-2", seen: true }, { ...kc, id: "n-3", source: "calendario" }, { ...kc, id: "n-4", source: "outlook" }] };
  const out = novedadItems(doc);
  assert.deepEqual(out.map((i) => i.id), [NOV_PREFIX + "n-kc", NOV_PREFIX + "n-4"]);
  assert.equal(out[0].from, "KC Lee");
  assert.equal(out[0].status, "open");
});

test("candidateItems: el nombre corto de quien escribe (KC Lee) alcanza para ser candidata", () => {
  const [c] = novedadItems({ items: [kc] });
  assert.deepEqual(candidateItems([c], kcTurn).map((i) => i.id), [NOV_PREFIX + "n-kc"]);
});

test("candidateItems: palabras cortas o genéricas que no son el nombre no abren la puerta", () => {
  const [c] = novedadItems({ items: [{ ...kc, sender: "Ana de la Rosa", chat: "X", title: "Ana de la Rosa", text: "nada" }] });
  assert.deepEqual(candidateItems([c], { user: "voy a ver de la cosa y de la otra", assistant: "ok" }), []);
  // una palabra corta del texto (no del remitente) tampoco cuenta
  const [d] = novedadItems({ items: [{ ...kc, sender: "Zoe", chat: "G", title: "Zoe", text: "kc lee tip" }] });
  assert.deepEqual(candidateItems([d], kcTurn), []);
});

test("decideAttended: el caso real de KC Lee, la novedad entra al filtro y se devuelve su id si Claude la cubre", async () => {
  const calls = [];
  const items = novedadItems({ items: [kc] });
  const covered = [{ id: NOV_PREFIX + "n-kc", samePerson: true, sameProject: true, sameTopic: true }];
  assert.deepEqual(await decideAttended({ items, turn: kcTurn, run: fakeRun({ covered }, calls) }), [NOV_PREFIX + "n-kc"]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /KC Lee/);
  assert.match(calls[0].prompt, /tip adjust/);
  // ante la duda (Claude no la marca) queda
  assert.deepEqual(await decideAttended({ items, turn: kcTurn, run: fakeRun({ covered: [] }) }), []);
});

test("recentTurns: junta los últimos 3 turnos, el último con la respuesta recién terminada", () => {
  const m = (role, content) => ({ role, content });
  const msgs = [m("user", "u1"), m("assistant", "a1"), m("user", "u2"), m("assistant", "a2"), m("user", "u3"), m("assistant", "a3"), m("user", "u4")];
  const r = recentTurns(msgs, "a4 nueva");
  assert.deepEqual(r.prev, [{ user: "u2", assistant: "a2" }, { user: "u3", assistant: "a3" }]);
  assert.deepEqual(r.turn, { user: "u4", assistant: "a4 nueva" });
  assert.equal(recentTurns([], "x"), null);
  assert.deepEqual(recentTurns([m("user", "solo")], null).turn, { user: "solo", assistant: "" });
});

test("attendedPrompt: con turnos previos los incluye recortados y antes del último; el modelo ve que cubierta es haber tratado ese mensaje", () => {
  const prev = [{ user: "x".repeat(2000) + " previo-uno", assistant: "resumen de KC" }, { user: "u2", assistant: "a2" }];
  const p = attendedPrompt(turn, [item("q-1")], prev);
  assert.ok(p.indexOf("Turnos anteriores") < p.indexOf("Último turno"));
  assert.match(p, /resumen de KC/);
  assert.doesNotMatch(p, /previo-uno/); // recortado
  assert.doesNotMatch(attendedPrompt(turn, [item("q-1")]), /Turnos anteriores/);
  const calls = [];
  decideAttended({ items: [item("q-1")], turn, prev, run: fakeRun({ covered: [] }, calls), log() {} });
  const sys = calls[0].args.join(" ");
  assert.match(sys, /ya trató ESE mensaje/);
  assert.match(sys, /otro idioma/);
  assert.match(sys, /sin grupo/);
});

test("decideAttended: loguea cuántas candidatas, cuáles cerró, o el error", async () => {
  const lines = [];
  const log = (l) => lines.push(l);
  await decideAttended({ items: [item("q-2", { from: "Fran", project: "X", title: "otra", text: "otra" })], turn, run: fakeRun({ covered: [] }), log });
  assert.match(lines.at(-1), /sin candidatas/);
  await decideAttended({ items: [item("q-1")], turn, run: fakeRun({ covered: [{ id: "q-1", samePerson: true, sameProject: true, sameTopic: true }] }), log });
  assert.match(lines.at(-1), /1 candidatas.*q-1.*cerró q-1/);
  await decideAttended({ items: [item("q-1")], turn, run: fakeRun({ covered: [] }), log });
  assert.match(lines.at(-1), /cerró ninguna/);
  await decideAttended({ items: [item("q-1")], turn, run: () => { throw new Error("boom"); }, log });
  assert.match(lines.at(-1), /error: boom/);
  await decideAttended({ items: [item("q-1")], turn, run: () => ({ promise: Promise.resolve({ timedOut: true }) }), log });
  assert.match(lines.at(-1), /timeout/);
  await decideAttended({ items: [item("q-1")], turn, run: () => ({ promise: Promise.resolve({ result: { ok: false } }) }), log });
  assert.match(lines.at(-1), /respuesta inválida/);
});

test("Preguntarle al asistente: el id de la tarjeta viaja en el POST y el server la cierra directo, sin IA", () => {
  assert.deepEqual(chatSendBody({ text: "hola", closes: "nov:abc" }), { text: "hola", closes: "nov:abc" });
  assert.deepEqual(chatSendBody({ text: "hola" }), { text: "hola" });
  assert.deepEqual(chatSendBody({ text: "hola", closes: "" }), { text: "hola" });
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(app.includes('"nov:" + n.id);'));
  const srv = fs.readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  const fn = srv.slice(srv.indexOf("async function closeAttendedFor"), srv.indexOf("let queueSeq"));
  assert.ok(fn.indexOf("closes") < fn.indexOf("decideAttended"));
  assert.ok(fn.indexOf('typeof closes === "string"') < fn.indexOf("} else {") && fn.indexOf("} else {") < fn.indexOf("decideAttended"));
});
