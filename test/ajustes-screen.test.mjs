import "./helpers/profile.mjs";
// Pantalla Ajustes reordenada (AJUSTES-UI.md sección 6). La lógica pura vive en public/providers-ui.js
// (buscador, estados de la columna izquierda, topes de los selectores, modelos, texto de Chat).
// public/app.js no se puede importar en Node: la cobertura de claves mira su texto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_SETTINGS } from "../lib/schedule.mjs";
import { RECOMMENDED_MODELS, MODEL_JOBS, modelFor } from "../lib/models.mjs";
import {
  AJ_SECS, AJ_GROUPS, navAlert, meState, normSearch, searchAjustes, navStatus, STEPPERS, stepValue, modelsChanged, resetModelsPatch,
  chatChain, chatLine, hoursHelp, SETTING_CONTROLS, SETTING_EXEMPT,
} from "../public/providers-ui.js";

const M = { RECOMMENDED_MODELS, MODEL_JOBS, modelFor };
const appSrc = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const provSrc = readFileSync(new URL("../public/providers-ui.js", import.meta.url), "utf8");

test("secciones: tres grupos y las 11 secciones de la spec, en orden", () => {
  assert.deepEqual(AJ_GROUPS.map((g) => g.label), ["Cómo trabaja", "IA y consumo", "Información"]);
  assert.deepEqual(AJ_SECS.map((s) => s.id), ["asistente", "avisos", "sync", "proveedores", "modelos", "uso", "gasto", "github", "atajos", "apariencia", "acerca"]);
  assert.ok(!AJ_SECS.some((s) => s.id === "chat"), "Chat ya no es sección");
  for (const s of AJ_SECS) assert.ok(AJ_GROUPS.some((g) => g.id === s.group), s.id);
});

test("buscador: sin tildes ni mayúsculas, 'como salio' encuentra '¿Cómo salió?'", () => {
  assert.equal(normSearch("¿Cómo salió?"), "¿como salio?");
  const r = searchAjustes("como salio");
  assert.ok(r.some((x) => x.label === "¿Cómo salió?" && x.sec === "avisos"), JSON.stringify(r));
  assert.ok(searchAjustes("PROVEEDORES").some((x) => x.sec === "proveedores"), "por nombre de sección");
  assert.deepEqual(searchAjustes("   "), []);
  assert.deepEqual(searchAjustes("zzzzzz"), []);
  assert.ok(searchAjustes("a").length <= 12, "máximo 12 resultados");
});

test("estado de Asistente: Apagado, Libre hoy o Activo", () => {
  const on = { settings: { active: true }, status: { assistant: { on: true } } };
  assert.deepEqual(navStatus("asistente", on), { text: "Activo", tone: "success" });
  assert.deepEqual(navStatus("asistente", { settings: { active: true }, status: { assistant: { on: false, reason: "no-habil" } } }), { text: "Libre hoy", tone: "warning" });
  assert.deepEqual(navStatus("asistente", { settings: { active: true }, status: { assistant: { on: false, reason: "personal" } } }), { text: "Libre hoy", tone: "warning" });
  assert.deepEqual(navStatus("asistente", { settings: { active: false }, status: { assistant: { on: false, reason: "inactivo" } } }), { text: "Apagado", tone: "danger" });
});

test("estado de Sincronización: Al día o N fallas", () => {
  const job = (ok) => ({ lastResult: { ok, at: "2026-12-12T10:00:00Z" } });
  assert.deepEqual(navStatus("sync", { status: { jobs: { calendar: job(true), inbox: job(true), mail: job(true) } } }), { text: "Al día", tone: "success" });
  assert.deepEqual(navStatus("sync", { status: { jobs: { calendar: job(true), inbox: job(true), mail: job(false) } } }), { text: "1 falla", tone: "warning" });
  assert.deepEqual(navStatus("sync", { status: { jobs: { calendar: job(false), inbox: job(false), mail: job(true) } } }), { text: "2 fallas", tone: "warning" });
  assert.deepEqual(navStatus("sync", { status: { jobs: { calendar: {}, inbox: {}, mail: {} } } }), { text: "Al día", tone: "success" }, "sin corridas no es falla");
});

test("estados del resto: Proveedores, Modelos, Uso, Gasto, GitHub, Acerca de; Avisos, Atajos y Apariencia sin estado", () => {
  assert.deepEqual(navStatus("proveedores", { chatName: "Claude" }), { text: "Claude", tone: "neutral" });
  assert.deepEqual(navStatus("proveedores", { chatName: null }), { text: "Ninguna", tone: "warning" });
  assert.equal(navStatus("modelos", { settings: {}, M }), null, "recomendado: sin marca");
  assert.deepEqual(navStatus("modelos", { settings: { models: { chat: "opus" } }, M }), { text: "Cambiado", tone: "warning" });
  assert.deepEqual(navStatus("uso", { weeklyPct: 42 }), { text: "42 %", tone: "neutral" });
  assert.equal(navStatus("uso", { weeklyPct: null }), null);
  assert.deepEqual(navStatus("gasto", { todayTokens: 12345 }), { text: "12,3 k", tone: "neutral" });
  assert.deepEqual(navStatus("github", { repos: 3, ghOk: true }), { text: "3 repos", tone: "success" });
  assert.deepEqual(navStatus("github", { repos: 1, ghOk: true }), { text: "1 repo", tone: "success" });
  assert.deepEqual(navStatus("github", { repos: 0, ghOk: false }), { text: "0 repos", tone: "warning" });
  assert.deepEqual(navStatus("acerca", { status: { version: "1.0.0" } }), { text: "1.0.0", tone: "neutral" });
  for (const id of ["avisos", "atajos", "apariencia"]) assert.equal(navStatus(id, {}), null, id);
});

test("topes de cada selector: respetan mínimo y máximo y avanzan de a su paso", () => {
  assert.deepEqual(Object.keys(STEPPERS).sort(), ["briefs", "daily", "prep", "reads", "wake", "warn"]);
  const lim = (id) => [STEPPERS[id].min, STEPPERS[id].max, STEPPERS[id].step];
  assert.deepEqual(lim("prep"), [5, 240, 5]);
  assert.deepEqual(lim("warn"), [50, 100, 5]);
  assert.deepEqual(lim("daily"), [5, 100, 1]);
  assert.deepEqual(lim("wake"), [0, 100, 1]);
  assert.deepEqual(lim("reads"), [0, 50, 1]);
  assert.deepEqual(lim("briefs"), [0, 20, 1]);
  assert.equal(STEPPERS.prep.key, "prepLeadMinutes");
  assert.equal(STEPPERS.warn.key, "usageAlertPct");
  assert.equal(STEPPERS.daily.key, "dailyUsagePct");
  assert.equal(STEPPERS.wake.key, "autoWakeDailyMax");
  assert.equal(STEPPERS.reads.key, "fullReadDailyMax");
  assert.equal(STEPPERS.briefs.key, "briefDailyMax");
  for (const [id, s] of Object.entries(STEPPERS)) {
    assert.equal(stepValue(id, s.max, 1), s.max, `${id} no pasa del máximo`);
    assert.equal(stepValue(id, s.min, -1), s.min, `${id} no baja del mínimo`);
    assert.equal(stepValue(id, s.min, 1), s.min + s.step, `${id} sube de a un paso`);
  }
  assert.equal(stepValue("prep", 15, 1), 20);
  assert.equal(stepValue("warn", 80, -1), 75);
  assert.equal(stepValue("wake", 0, -1), 0);
  // Los valores reales guardados (120 min, 20 lecturas, 75 despertares) entran en el rango; uno fuera del tope se acota al tocar.
  assert.equal(stepValue("prep", 120, -1), 115);
  assert.equal(stepValue("prep", 300, -1), 240);
  assert.equal(stepValue("reads", 20, 1), 21);
  assert.equal(stepValue("wake", 75, 1), 76);
  assert.ok(STEPPERS.prep.max >= 120 && STEPPERS.reads.max >= 20 && STEPPERS.wake.max >= 75);
});

test("'Volver a lo recomendado': todos los modelos en RECOMMENDED_MODELS y esfuerzo medio", () => {
  assert.equal(modelsChanged({ models: {} }, M), false);
  assert.equal(modelsChanged({ models: { ...RECOMMENDED_MODELS } }, M), false);
  assert.equal(modelsChanged({ models: { chat: "opus" } }, M), true);
  assert.equal(modelsChanged({ models: {}, sessionEffort: "high" }, M), true);
  assert.equal(modelsChanged({ models: {}, claudeModel: "opus" }, M), true, "el alias viejo también cuenta");
  const patch = resetModelsPatch(M);
  assert.deepEqual(patch.models, { ...RECOMMENDED_MODELS });
  assert.deepEqual(Object.keys(patch.models).sort(), [...MODEL_JOBS].sort());
  assert.equal(patch.sessionEffort, "medium");
  assert.ok(appSrc.includes("resetModelsPatch("), "app.js usa el patch");
});

test("texto de Chat con 0, 1 y 2 proveedores prendidos con clave", () => {
  const prov = (id, nombre, activo, key) => ({ id, nombre, activo, status: { keySaved: key } });
  const none = chatChain({ provider: "openai", autoFallback: true }, [prov("gemini", "Gemini", true, false), prov("groq", "Groq", false, true)]);
  assert.deepEqual(none, []);
  assert.equal(chatLine(none, true), "No hay ninguna IA prendida con clave: el chat no va a contestar.");
  const one = chatChain({ provider: "claude", autoFallback: true }, []);
  assert.deepEqual(one, ["Claude"]);
  assert.equal(chatLine(one, true), "Hoy el chat lo contesta Claude.");
  const two = chatChain({ provider: "claude", autoFallback: true }, [prov("gemini", "Gemini", true, true), prov("groq", "Groq", true, false)]);
  assert.deepEqual(two, ["Claude", "Gemini"], "sin clave no cuenta");
  assert.equal(chatLine(two, true), "Hoy el chat lo contesta Claude. Si se queda sin uso, sigue Gemini.");
  assert.equal(chatLine(two, false), "Hoy el chat lo contesta Claude.", "sin pasar sola no promete la siguiente");
  const fromGemini = chatChain({ provider: "openai", autoFallback: true }, [prov("gemini", "Gemini", true, true), prov("groq", "Groq", true, true)]);
  assert.equal(chatLine(fromGemini, true), "Hoy el chat lo contesta Gemini. Si se queda sin uso, sigue Groq.");
});

test("cobertura: ninguna clave de settings se queda sin su control en Ajustes (incluido el switch del feed)", () => {
  const start = appSrc.indexOf("// ---------- vista: Ajustes ----------");
  const end = appSrc.indexOf("// ---------- cierre del día ----------");
  assert.ok(start > 0 && end > start, "bloque de Ajustes en app.js");
  const block = appSrc.slice(start, end) + provSrc;
  const keys = Object.keys(DEFAULT_SETTINGS);
  for (const k of keys) assert.ok(k in SETTING_CONTROLS || SETTING_EXEMPT.includes(k), `${k} sin control ni excepción`);
  for (const k of ["providers", "claudeModel", "syncModel", "wakeModel"]) assert.ok(k in SETTING_CONTROLS || SETTING_EXEMPT.includes(k), k);
  for (const [k, sec] of Object.entries(SETTING_CONTROLS)) {
    assert.ok(AJ_SECS.some((s) => s.id === sec), `${k}: sección ${sec}`);
    assert.ok(new RegExp(`\\b${k}\\b`).test(block), `${k} no aparece en el código de Ajustes`);
  }
  for (const k of SETTING_EXEMPT) assert.ok(!(k in SETTING_CONTROLS), `${k} no puede estar en las dos listas`);
  assert.equal(SETTING_CONTROLS.feed, "asistente");
  assert.match(appSrc, /ajSwitch\("feed", s\.feed === true, "Feed de commits"/);
});

test("app.js: los textos de Ajustes no llevan guiones largos ni medios", () => {
  const start = appSrc.indexOf("// ---------- vista: Ajustes ----------");
  const end = appSrc.indexOf("// ---------- cierre del día ----------");
  assert.ok(!/[—–]/.test(appSrc.slice(start, end)));
  assert.ok(!/[—–]/.test(provSrc));
});

test("resumen del horario: lunes a viernes o N días por semana", () => {
  assert.equal(hoursHelp({ workdays: [1, 2, 3, 4, 5], openTime: "09:00", closeTime: "18:00" }), "Arranca a las 09:00 y te pregunta el cierre a las 18:00, de lunes a viernes.");
  assert.equal(hoursHelp({ workdays: [1, 2, 3], openTime: "08:30", closeTime: "17:00" }), "Arranca a las 08:30 y te pregunta el cierre a las 17:00, 3 días por semana.");
  assert.match(hoursHelp({ workdays: [6], openTime: "09:00", closeTime: "18:00" }), /1 día por semana.$/);
});

test("barras del gasto: la columna del número tiene ancho fijo para que todas las pistas midan lo mismo", () => {
  const css = readFileSync(new URL("../public/app.css", import.meta.url), "utf8");
  const bar = css.match(/\.bar \{[^}]*\}/)[0];
  assert.match(bar, /grid-template-columns:[^;]*\s\d+(\.\d+)?ch;/);
  const nm = css.match(/\.nm \{[^}]*\}/)[0];
  assert.match(nm, /tabular-nums/);
  assert.match(nm, /text-align: right/);
});

test("Modelos: la fila de sesiones ofrece Automático y el reset la deja en auto", () => {
  assert.ok(appSrc.includes("SESSION_MODEL_CHOICES"), "app.js define las opciones de sesión");
  assert.ok(appSrc.includes('SESSION_MODEL_CHOICES = [{ value: "auto", label: "Automático" }, ...MODEL_CHOICES]'), "Automático primero");
  assert.equal(resetModelsPatch(M).models.session, "auto");
  assert.equal(modelsChanged({ models: {} }, M), false, "sin guardar nada: es auto, no cambiado");
  assert.equal(modelsChanged({ models: { session: "sonnet" } }, M), true);
});

test("navAlert: etiqueta solo cuando hay algo para resolver", () => {
  const job = (ok) => ({ lastResult: { ok } });
  assert.equal(navAlert("asistente", { settings: { active: true }, status: {} }), null);
  assert.deepEqual(navAlert("asistente", { settings: { active: false } }), { text: "Apagado", tone: "danger" });
  assert.deepEqual(navAlert("asistente", { settings: { active: true }, status: { assistant: { on: false } } }), { text: "Libre hoy", tone: "warning" });
  assert.equal(navAlert("sync", { status: { jobs: { mail: job(true) } } }), null);
  assert.deepEqual(navAlert("sync", { status: { jobs: { mail: job(false), cal: job(false) } } }), { text: "2 fallas", tone: "warning" });
  assert.deepEqual(navAlert("proveedores", { missingKey: 1 }), { text: "Sin clave", tone: "warning" });
  assert.equal(navAlert("proveedores", { missingKey: 0 }), null);
  for (const id of ["modelos", "uso", "gasto", "github", "acerca"]) assert.equal(navAlert(id, { settings: { active: true }, weeklyPct: 50, repos: 2 }), null, id);
});

test("meState y colores de sección", () => {
  assert.equal(meState({ settings: { active: true }, status: {} }).tone, "success");
  assert.equal(meState({ settings: { active: false } }).tone, "danger");
  assert.equal(meState({ settings: { active: true }, status: { assistant: { on: false } } }).tone, "warning");
  for (const s of AJ_SECS) assert.match(s.color, /^(teal|amber|green|blue|violet|rose|slate)$/, s.id);
});
