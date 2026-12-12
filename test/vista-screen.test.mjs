import "./helpers/profile.mjs";
// Vista, pantalla nueva: lo puro de public/vista.js (período, búsqueda, días, estado del artifact, tira).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  VIEW_SIZES, filterFiles, groupByDay, artifactState, versionStrip, norm, publishedVersion, sessionState, VIEW_MAX_BYTES, dayLabel,
} from "../public/vista.js";

const dayKey = (iso) => iso.slice(0, 10);
const NOW = "2026-12-12T15:00:00.000Z"; // sábado
const f = (name, mtime, extra = {}) => ({ path: `C:\\p\\${name}`, name, rel: name, project: "Proyecto", mtime, ...extra });

test("anchos: Escritorio 100%, Tablet 780px, Celular 390px", () => {
  assert.deepEqual(VIEW_SIZES.map((s) => [s.label, s.width]), [["Escritorio", "100%"], ["Tablet", "780px"], ["Celular", "390px"]]);
});

test("búsqueda: sin tildes ni mayúsculas, por título, proyecto y ruta", () => {
  assert.equal(norm("Presupuesto ÁÉÍ"), "presupuesto aei");
  const files = [
    f("Presupuesto.html", "2026-12-12T10:00:00Z", { title: "Presupuesto de María" }),
    f("otro.md", "2026-12-12T09:00:00Z", { project: "Vela Gestión" }),
    f("x.svg", "2026-12-12T08:00:00Z", { rel: "docs\\Logótipo\\x.svg" }),
  ];
  const q = (s) => filterFiles(files, { range: "todo", q: s, now: NOW, dayKey }).map((x) => x.name);
  assert.deepEqual(q("maria"), ["Presupuesto.html"]);
  assert.deepEqual(q("GESTION"), ["otro.md"]);
  assert.deepEqual(q("logotipo"), ["x.svg"]);
  assert.deepEqual(q(""), ["Presupuesto.html", "otro.md", "x.svg"]);
  assert.deepEqual(q("nada"), []);
});

test("período: Hoy, Semana (7 días) y Todo", () => {
  const files = [
    f("hoy.html", "2026-12-12T09:00:00Z"),
    f("ayer.html", "2026-12-11T09:00:00Z"),
    f("hace6.html", "2026-12-06T09:00:00Z"),
    f("hace7.html", "2026-12-05T09:00:00Z"),
    f("viejo.html", "2026-11-01T09:00:00Z"),
  ];
  const r = (range) => filterFiles(files, { range, q: "", now: NOW, dayKey }).map((x) => x.name);
  assert.deepEqual(r("hoy"), ["hoy.html"]);
  assert.deepEqual(r("semana"), ["hoy.html", "ayer.html", "hace6.html"]);
  assert.deepEqual(r("todo"), ["hoy.html", "ayer.html", "hace6.html", "hace7.html", "viejo.html"]);
});

test("días: Hoy, Ayer, nombre y día de la semana, y fecha larga para otra semana", () => {
  assert.equal(dayLabel("2026-12-12", "2026-12-12"), "Hoy");
  assert.equal(dayLabel("2026-12-11", "2026-12-12"), "Ayer");
  assert.equal(dayLabel("2026-12-10", "2026-12-12"), "Jueves 10");
  assert.equal(dayLabel("2026-11-30", "2026-12-12"), "Lunes 30 de noviembre");
  const files = [f("a", "2026-12-12T10:00:00Z"), f("b", "2026-12-12T08:00:00Z"), f("c", "2026-12-10T08:00:00Z")];
  const g = groupByDay(files, { now: NOW, dayKey });
  assert.deepEqual(g.map((x) => [x.label, x.files.length]), [["Hoy", 2], ["Jueves 10", 1]]);
});

const link = (o = {}) => ({ path: "C:\\a.html", url: "https://claude.ai/artifact/x", mode: "auto", dirty: false, status: "published", pending: null, lastPublishedAt: 1000, ...o });

test("artifact: los seis casos de la tabla", () => {
  const none = artifactState({ none: true, latest: 3 });
  assert.equal(none.key, "none");
  assert.equal(none.label, "No se publica");
  assert.equal(none.tone, "neutral");
  assert.deepEqual(none.actions, []);
  assert.equal(none.switch, null);

  const auto = artifactState({ link: link(), latest: 4, publishedV: 4 });
  assert.equal(auto.key, "auto");
  assert.equal(auto.label, "Al día · v4");
  assert.equal(auto.tone, "ok");
  assert.deepEqual(auto.switch, { on: true });
  assert.deepEqual(auto.actions, ["copy", "open"]);

  const unp = artifactState({ link: null, latest: 4 });
  assert.equal(unp.key, "unpublished");
  assert.equal(unp.label, "Sin publicar");
  assert.equal(unp.tone, "neutral");
  assert.deepEqual(unp.switch, { on: false });
  assert.deepEqual(unp.actions, ["publish"]);

  const stale = artifactState({ link: link({ dirty: true, mode: "manual" }), latest: 5, publishedV: 4 });
  assert.equal(stale.key, "stale");
  assert.equal(stale.label, "Atrasado · v4");
  assert.equal(stale.tone, "warn");
  assert.deepEqual(stale.actions, ["upload", "copy", "open"]);
  assert.equal(stale.uploadLabel, "Subir la v5");

  const same = artifactState({ link: link({ mode: "manual" }), latest: 4, publishedV: 4 });
  assert.equal(same.key, "synced");
  assert.equal(same.label, "Al día · v4");
  assert.equal(same.detail, "El artifact es igual al archivo.");
  assert.deepEqual(same.switch, { on: false });
  assert.deepEqual(same.actions, ["copy", "open"]);

  const up = artifactState({ link: link({ pending: { at: 1, hash: "h" } }), latest: 5, publishedV: 4 });
  assert.equal(up.key, "uploading");
  assert.equal(up.label, "Subiendo…");
  assert.equal(up.detail, "Subiendo la v5 a claude.ai.");
  assert.deepEqual(up.actions, []);
  assert.equal(up.switch, null);
});

test("artifact: la versión publicada es la última guardada hasta la hora de la subida", () => {
  const vs = [{ v: 1, at: 100 }, { v: 2, at: 200 }, { v: 3, at: 300 }];
  assert.equal(publishedVersion(vs, { lastPublishedAt: 250 }), 2);
  assert.equal(publishedVersion(vs, { lastPublishedAt: 50 }), null);
  assert.equal(publishedVersion(vs, null), null);
});

test("tira de versiones: orden, última y textos de la derecha", () => {
  const T = (at) => new Date(at).toISOString().slice(11, 16);
  const vs = [{ v: 12, at: Date.UTC(2026, 11, 12, 10, 58) }, { v: 13, at: Date.UTC(2026, 11, 12, 11, 42) }, { v: 14, at: Date.UTC(2026, 11, 12, 12, 41) }];
  const s = versionStrip(vs, { current: null, time: T });
  assert.deepEqual(s.items.map((x) => x.label), ["v12 10:58", "v13 11:42", "v14 12:41", "última"]);
  assert.deepEqual(s.items.map((x) => x.pressed), [false, false, false, true]);
  assert.equal(s.note, "Lunatic guarda cada versión que la sesión sobrescribe");
  const old = versionStrip(vs, { current: 13, time: T });
  assert.deepEqual(old.items.map((x) => x.pressed), [false, true, false, false]);
  assert.equal(old.old, true);
  const one = versionStrip([vs[0]], { current: null, time: T });
  assert.equal(one.note, "Se recarga sola cuando la sesión guarda");
});

test("estado de la sesión: activa, espera tu respuesta, cerrada", () => {
  assert.equal(sessionState("te necesita"), "espera tu respuesta");
  assert.equal(sessionState("cerrada"), "cerrada");
  assert.equal(sessionState("trabajando"), "activa");
  assert.equal(sessionState(undefined), "activa");
});

test("tope de 5 MB para mostrar", () => {
  assert.equal(VIEW_MAX_BYTES, 5 * 1024 * 1024);
});

test("vista.js no importa nada de ../lib/", () => {
  assert.doesNotMatch(readFileSync(new URL("../public/vista.js", import.meta.url), "utf8"), /from\s+["']\.\.\/lib/);
});
