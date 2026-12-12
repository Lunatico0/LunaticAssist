import "./helpers/profile.mjs";
// Pantalla Sesiones rediseñada (SESIONES-UI.md sección 8). La lógica pura vive en public/sesiones-ui.js
// (grupos, barra de contexto, pedidos pendientes, motivo de "te necesita", pestañas, línea de tiempo).
// public/app.js no se puede importar en Node: la cobertura de la pantalla mira su texto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  GROUPS, CONTEXT_WINDOW, CONTEXT_WARN_PCT, RESUMEN_BREAKPOINT,
  splitSessions, groupSessions, stateView, contextView, needReason, sesTabsFor, tabForWidth,
  resolvePending, closedView, dayTimeline, msgView,
} from "../public/sesiones-ui.js";

const appSrc = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const cssSrc = readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
const uiSrc = readFileSync(new URL("../public/sesiones-ui.js", import.meta.url), "utf8");

const s = (name, state, lastOutAt, extra = {}) => ({ name, state, lastOutAt, lastInAt: null, closedAt: null, closedBy: null, ...extra });

test("grupos: Te necesitan, Respondieron, Trabajando y En espera, en ese orden, y los vacíos no salen", () => {
  assert.deepEqual(GROUPS.map((g) => g.label), ["Te necesitan", "Respondieron", "Trabajando", "En espera"]);
  const list = [
    s("a-esp", "en espera", "2026-12-12T10:00:00Z"),
    s("b-trab", "trabajando", "2026-12-12T11:00:00Z"),
    s("c-need", "te necesita", "2026-12-12T09:00:00Z"),
    s("d-inact", "inactiva", "2026-12-10T09:00:00Z"),
  ];
  const g = groupSessions(list);
  assert.deepEqual(g.map((x) => x.label), ["Te necesitan", "Trabajando", "En espera"], "Respondieron está vacío y se oculta");
  assert.deepEqual(g[2].items.map((x) => x.name), ["a-esp", "d-inact"], "inactiva va con En espera");
  assert.deepEqual(groupSessions([]), []);
});

test("grupos: dentro de cada uno, de la más reciente a la más vieja; las cerradas no entran", () => {
  const list = [
    s("vieja", "trabajando", "2026-12-12T08:00:00Z"),
    s("nueva", "trabajando", "2026-12-12T12:00:00Z"),
    s("media", "trabajando", "2026-12-12T10:00:00Z", { lastInAt: "2026-12-12T10:30:00Z" }),
    s("cerrada", "cerrada", "2026-12-12T13:00:00Z", { closedAt: "2026-12-12T13:00:00Z", closedBy: "usuario" }),
  ];
  const g = groupSessions(list);
  assert.equal(g.length, 1);
  assert.deepEqual(g[0].items.map((x) => x.name), ["nueva", "media", "vieja"]);
  const sp = splitSessions(list);
  assert.equal(sp.open.length, 3);
  assert.deepEqual(sp.closed.map((x) => x.name), ["cerrada"]);
});

test("punto de estado: need, replied, working, idle, inactive y closed", () => {
  assert.deepEqual(["te necesita", "respondió", "trabajando", "en espera", "inactiva", "cerrada"].map((x) => stateView(x).s), ["need", "replied", "working", "idle", "inactive", "closed"]);
  assert.equal(stateView("te necesita").label, "Te necesita");
  assert.equal(stateView("respondió").tone, "info");
  assert.equal(stateView("trabajando").tone, "success");
  assert.equal(stateView("te necesita").tone, "warning");
  assert.equal(stateView("algo raro").s, "idle", "desconocido cae en gris");
});

test("pedido pendiente: se resuelve al llegar la respuesta de la sesión", () => {
  const me = "lunatic";
  const thread = (msgs) => ({ name: "acme", msgs, waiting: false, lastFromMe: false, session: null });
  const pending = { acme: { at: "2026-12-12T10:00:00.000Z", text: "¿Cómo va?" } };
  // Sin respuesta todavía: el pedido sigue pendiente y se ve en el hilo.
  const r1 = resolvePending([thread([])], pending, me, null);
  assert.equal(r1.pending.acme.text, "¿Cómo va?");
  assert.ok(r1.threads[0].msgs.some((m) => m.pending), "se ve el pedido sin respuesta");
  // Llega la respuesta: el pedido se olvida.
  const answer = { from: "acme", to: me, body: "Listo", ts: "2026-12-12T10:05:00.000Z" };
  const r2 = resolvePending([thread([answer])], pending, me, null);
  assert.equal(r2.pending.acme, undefined);
  assert.ok(!r2.threads[0].msgs.some((m) => m.pending));
  // Pero mientras todavía se está mandando (asking), no se olvida.
  const r3 = resolvePending([thread([answer])], pending, me, "acme");
  assert.ok(r3.pending.acme, "se queda mientras el asistente lo manda");
  // No muta el mapa que recibe.
  assert.ok(pending.acme);
});

test("barra de contexto: amarilla desde el 75 %, no antes", () => {
  assert.equal(CONTEXT_WARN_PCT, 75);
  const at = (pct) => contextView((CONTEXT_WINDOW * pct) / 100);
  assert.equal(at(74).warn, false);
  assert.equal(at(74).tone, "ok");
  assert.equal(at(75).warn, true, "el límite ya es amarillo");
  assert.equal(at(75).tone, "warn");
  assert.equal(at(100).pct, 100);
  assert.equal(contextView(CONTEXT_WINDOW * 3).pct, 100, "tope en 100");
  assert.match(at(80).text, /Casi llena: el próximo pedido grande conviene en una sesión nueva con resumen\./);
  assert.equal(at(10).text, "", "sin aviso por debajo del límite");
  assert.equal(contextView(null).pct, null, "sin dato no inventa un porcentaje");
  assert.equal(contextView(0).pct, 0);
  assert.equal(contextView(150000, 200000).pct, 75);
});

test("te necesita: permiso o pregunta según la tarjeta de la cola", () => {
  const stuckPerm = { kind: "stuck", title: "acme espera que apruebes un permiso", text: "Quedó esperando que apruebes Bash en su terminal", createdAt: "2026-12-12T10:00:00Z", id: "q1" };
  const stuckQuiet = { kind: "stuck", title: "acme no da señales hace 50 min", text: "x", createdAt: "2026-12-12T10:00:00Z", id: "q2" };
  const ask = { kind: "question", title: "¿Publico?", text: "¿Publico la versión?", createdAt: "2026-12-12T11:00:00Z", id: "q3" };
  assert.equal(needReason([stuckPerm]).kind, "permission");
  assert.equal(needReason([stuckPerm]).itemId, "q1");
  assert.equal(needReason([stuckQuiet]).kind, "stuck");
  assert.equal(needReason([ask]).kind, "question");
  assert.equal(needReason([ask]).text, "¿Publico la versión?");
  assert.equal(needReason([ask, stuckPerm]).kind, "permission", "el permiso gana: bloquea a la sesión");
  assert.equal(needReason([]), null);
  assert.equal(needReason(null), null);
});

test("pestañas: Resumen es la cuarta solo por debajo de 1280 px", () => {
  assert.equal(RESUMEN_BREAKPOINT, 1280);
  const wide = sesTabsFor(1600, "Acme");
  assert.deepEqual(wide.map((t) => t.value), ["conversacion", "cambios", "memoria", "vista"]);
  assert.equal(wide[2].label, "Memoria de Acme");
  const narrow = sesTabsFor(1100, "Acme");
  assert.deepEqual(narrow.map((t) => t.value), ["conversacion", "cambios", "memoria", "vista", "resumen"]);
  assert.equal(narrow[4].label, "Resumen");
  assert.equal(sesTabsFor(1279, null)[2].label, "Memoria del proyecto");
  assert.equal(sesTabsFor(1280, null).length, 4, "en 1280 ya hay tres columnas");
  assert.equal(tabForWidth("resumen", 1600), "conversacion", "si se ensancha, Resumen vuelve a Conversación");
  assert.equal(tabForWidth("resumen", 1100), "resumen");
  assert.equal(tabForWidth("raro", 1100), "conversacion");
  assert.equal(tabForWidth("cambios", 1100), "cambios");
});

test("cerrada: el texto respeta quién la cerró", () => {
  const byUser = closedView({ closedAt: "2026-12-12T10:00:00Z", closedBy: "usuario" });
  assert.equal(byUser.by, "usuario");
  assert.equal(byUser.text, "La cerraste. Si le pedís algo o te escribe, se reabre sola.");
  const auto = closedView({ closedAt: "2026-12-12T10:00:00Z", closedBy: "auto" });
  assert.equal(auto.by, "auto");
  assert.match(auto.text, /se cerró sola/i);
  assert.match(auto.text, /se reabre sola/);
  assert.equal(closedView({ closedAt: "2026-12-12T10:00:00Z" }).by, "usuario", "sin closedBy cuenta como a mano");
  assert.equal(closedView({ closedAt: null }), null);
});

test("Hoy: línea de tiempo con apertura, mensajes, commits y CI del día", () => {
  const now = new Date("2026-12-12T15:00:00Z");
  const tl = dayTimeline({
    session: { name: "acme", openedBy: "asistente", lastOutAt: "2026-12-12T12:00:00Z", lastInAt: "2026-12-12T13:00:00Z" },
    msgs: [
      { from: "lunatic", to: "acme", body: "Revisá", ts: "2026-12-12T12:00:00Z" },
      { from: "acme", to: "lunatic", body: "¿Publico?", ts: "2026-12-12T13:00:00Z", question: true },
      { from: "acme", to: "lunatic", body: "ayer", ts: "2026-12-11T13:00:00Z" },
    ],
    commits: [{ hash: "abc1234", subject: "fix", at: "2026-12-12T14:00:00Z" }, { hash: "old", subject: "viejo", at: "2026-12-12T11:00:00Z" }],
    ci: [{ result: "success", title: "PR 88", at: "2026-12-12T14:30:00Z" }],
    me: "lunatic", now, isToday: (iso) => iso.startsWith("2026-12-12"),
  });
  const texts = tl.map((x) => x.text);
  assert.ok(texts.includes("La abrió el asistente"));
  assert.ok(texts.some((t) => /Primer commit/.test(t)), "el commit más temprano es el primero");
  assert.ok(texts.some((t) => /CI en verde/.test(t)));
  assert.ok(!texts.some((t) => /ayer/.test(t)), "lo de ayer no entra");
  const times = tl.map((x) => x.at);
  assert.deepEqual([...times].sort(), times, "de la más vieja a la más nueva");
  assert.deepEqual(dayTimeline({ session: null, msgs: [], commits: [], ci: [], me: "x", now, isToday: () => true }), []);
});

test("la pantalla en app.js: tres columnas, tablist, aviso .need, diálogo y atajos de la spec", () => {
  assert.match(appSrc, /from "\/sesiones-ui\.js"/);
  for (const pat of [/class="sb"/, /role="tablist"/, /class="need"/, /role="status"/, /role="dialog"/, /aria-modal="true"/, /Nueva sesión/, /Aprobar en su terminal/, /Recordarle/, /Contestarle/, /Cómo trabaja/, /Abiertas/, /Cerradas/, /Traer su terminal/, /Usa Claude/, /Lo mandó el asistente · esperando respuesta/, /typing/, /tope de/]) {
    assert.match(appSrc, pat, String(pat));
  }
  assert.match(appSrc, /ctrlKey/, "Ctrl + 1 a 4 y Ctrl + Enter");
  assert.match(appSrc, /\/api\/sessions\/open/);
  assert.match(appSrc, /openedBy|model:/);
  assert.doesNotMatch(appSrc, /open-pop/, "el popover viejo se reemplazó por el diálogo");
});

test("estilos: columnas 310 y 340, el resumen se oculta bajo 1280 y la barra de contexto tiene su tono", () => {
  assert.match(cssSrc, /\.sb\b/);
  assert.match(cssSrc, /310px/);
  assert.match(cssSrc, /340px/);
  assert.match(cssSrc, /max-width:\s*1279px/);
  assert.match(cssSrc, /\.sd\[data-s="need"\]/);
  assert.match(cssSrc, /\.need\b/);
  assert.match(cssSrc, /\.ctx-bar/);
});

test("sin guiones largos ni medios en el módulo nuevo", () => {
  assert.doesNotMatch(uiSrc, /[\u2013\u2014]/);
});

test("dayTimeline: la apertura usa openedAt si es de hoy, y alcanza sola", () => {
  const isToday = (iso) => iso.startsWith("2026-12-12");
  const t = dayTimeline({ session: { openedBy: "usuario", openedAt: "2026-12-12T08:00:00.000Z" }, msgs: [{ ts: "2026-12-12T09:00:00.000Z", from: "acme", body: "listo" }], isToday });
  assert.equal(t[0].at, "2026-12-12T08:00:00.000Z");
  assert.equal(t[0].text, "La abriste vos");
  const solo = dayTimeline({ session: { openedBy: "asistente", openedAt: "2026-12-12T08:00:00.000Z" }, isToday });
  assert.equal(solo.length, 1);
  const vieja = dayTimeline({ session: { openedBy: "asistente", openedAt: "2026-12-10T08:00:00.000Z" }, isToday });
  assert.equal(vieja.length, 0, "abierta otro día y sin hechos hoy: nada que mostrar");
});

test("msgView: quién habla, de qué lado va y la etiqueta de receta", () => {
  const me = "lunatic";
  const req = msgView({ from: "lunatic", to: "acme", body: "Receta: Revisar PR", pending: true }, me);
  assert.deepEqual({ mine: req.mine, author: req.author, pending: req.pending, recipe: req.recipe }, { mine: true, author: "Vos", pending: true, recipe: "Revisar PR" });
  const sent = msgView({ from: "lunatic", to: "acme", body: "Pedile a acme: x" }, me);
  assert.deepEqual({ mine: sent.mine, author: sent.author, pending: sent.pending, recipe: sent.recipe }, { mine: true, author: "Lunatic", pending: false, recipe: null });
  const back = msgView({ from: "acme", to: "lunatic", body: "listo" }, me);
  assert.deepEqual({ mine: back.mine, author: back.author }, { mine: false, author: "acme" });
  assert.equal(msgView({ from: "asistente (inbox)", to: "acme", body: "x" }, me).mine, true);
});

test("pestañas: el clic se resuelve por delegación en sesClick, porque la tira se repinta y pierde los listeners", () => {
  const click = appSrc.slice(appSrc.indexOf("function sesClick(e)"));
  assert.match(click.slice(0, 400), /closest\("\[data-sestab\]"\)/);
  assert.doesNotMatch(appSrc, /tl\.addEventListener\("click"/);
});
