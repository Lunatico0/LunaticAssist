import "./helpers/profile.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.ASISTENTE_DATA = mkdtempSync(path.join(tmpdir(), "asis-set-"));
const { saveSettings, getSettings } = await import("../lib/store.mjs");

test("saveSettings guarda la lista de grupos importantes limpia", async () => {
  const r = await saveSettings({ importantGroups: [" Kiosko ", "kiosko", "QA Acme"] });
  assert.equal(r.ok, true, r.errors.join(" "));
  assert.deepEqual((await getSettings()).importantGroups, [{ name: "Kiosko", match: "exacta" }, { name: "QA Acme", match: "exacta" }]);
  assert.equal((await saveSettings({ importantGroups: [{ name: "QA", match: "contiene" }] })).ok, true);
  assert.deepEqual((await getSettings()).importantGroups, [{ name: "QA", match: "contiene" }]);
  assert.equal((await saveSettings({ importantGroups: "Kiosko" })).ok, false);
});

test("saveSettings valida el tope diario (0 a 200, entero)", async () => {
  assert.equal((await saveSettings({ fullReadDailyMax: 5 })).ok, true);
  assert.equal((await getSettings()).fullReadDailyMax, 5);
  assert.equal((await saveSettings({ fullReadDailyMax: 0 })).ok, true, "0 apaga los pedidos");
  assert.equal((await saveSettings({ fullReadDailyMax: -1 })).ok, false);
  assert.equal((await saveSettings({ fullReadDailyMax: 500 })).ok, false);
  assert.equal((await saveSettings({ fullReadDailyMax: "x" })).ok, false);
});

test("saveSettings guarda las personas importantes", async () => {
  assert.equal((await saveSettings({ importantPeople: ["JD Kim", " jd kim ", "Sofia Ruiz"] })).ok, true);
  assert.deepEqual((await getSettings()).importantPeople, ["JD Kim", "Sofia Ruiz"]);
  assert.equal((await saveSettings({ importantPeople: "JD" })).ok, false);
});

test("getSettings migra los ajustes viejos (JD de grupos a personas)", async () => {
  const { writeJsonAtomic } = await import("../lib/store.mjs");
  await writeJsonAtomic("settings.json", { importantGroups: ["Kiosko Testing", "Kiosko", "JD"] });
  const s = await getSettings();
  assert.deepEqual(s.importantGroups, [{ name: "Kiosko Testing", match: "exacta" }, { name: "Kiosko", match: "exacta" }]);
  assert.deepEqual(s.importantPeople, ["JD Kim", "JD"]);
});

test("saveSettings: anticipación de preparación (0 a 1440) y switch del widget", async () => {
  assert.equal((await saveSettings({ prepLeadMinutes: 90, widget: false })).ok, true);
  const s = await getSettings();
  assert.equal(s.prepLeadMinutes, 90);
  assert.equal(s.widget, false);
  assert.equal((await saveSettings({ prepLeadMinutes: -1 })).ok, false);
  assert.equal((await saveSettings({ prepLeadMinutes: 2000 })).ok, false);
});

test("widgetSound: prendido por defecto y se guarda como switch", async () => {
  assert.equal((await getSettings()).widgetSound, true);
  assert.equal((await saveSettings({ widgetSound: false })).ok, true);
  assert.equal((await getSettings()).widgetSound, false);
  assert.equal((await saveSettings({ widgetSound: true })).ok, true);
  assert.equal((await getSettings()).widgetSound, true);
});

test("focusMode: prendido por defecto y se guarda como switch", async () => {
  assert.equal((await getSettings()).focusMode, true);
  assert.equal((await saveSettings({ focusMode: false })).ok, true);
  assert.equal((await getSettings()).focusMode, false);
  assert.equal((await saveSettings({ focusMode: true })).ok, true);
  assert.equal((await getSettings()).focusMode, true);
});

test("briefDailyMax: 6 por defecto; entero de 0 a 50", async () => {
  const { DEFAULT_SETTINGS } = await import("../lib/schedule.mjs");
  assert.equal(DEFAULT_SETTINGS.briefDailyMax, 6);
  assert.equal((await getSettings()).briefDailyMax, 6);
  assert.equal((await saveSettings({ briefDailyMax: 3 })).ok, true);
  assert.equal((await getSettings()).briefDailyMax, 3);
  assert.equal((await saveSettings({ briefDailyMax: 0 })).ok, true, "0 apaga la llamada a Teams");
  for (const v of [-1, 51, 2.5, "x", null]) assert.equal((await saveSettings({ briefDailyMax: v })).ok, false, String(v));
  assert.match((await saveSettings({ briefDailyMax: 99 })).errors.join(" "), /brief/i);
  assert.equal((await getSettings()).briefDailyMax, 0, "un valor inválido no pisa el guardado");
  await saveSettings({ briefDailyMax: 6 });
});

test("debriefPrompt: prendido por defecto y se guarda como switch", async () => {
  assert.equal((await getSettings()).debriefPrompt, true);
  assert.equal((await saveSettings({ debriefPrompt: false })).ok, true);
  assert.equal((await getSettings()).debriefPrompt, false);
  assert.equal((await saveSettings({ debriefPrompt: true })).ok, true);
  assert.equal((await getSettings()).debriefPrompt, true);
});

test("coldPolicy: esperar por defecto; solo esperar o preguntar", async () => {
  assert.equal((await getSettings()).coldPolicy, "esperar");
  assert.equal((await saveSettings({ coldPolicy: "preguntar" })).ok, true);
  assert.equal((await getSettings()).coldPolicy, "preguntar");
  const bad = await saveSettings({ coldPolicy: "siempre" });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /conversación fría/);
});

test("savingMode: automático por defecto; solo auto, always o never", async () => {
  const { DEFAULT_SETTINGS } = await import("../lib/schedule.mjs");
  assert.equal(DEFAULT_SETTINGS.savingMode, "auto");
  assert.equal((await getSettings()).savingMode, "auto");
  for (const v of ["always", "never", "auto"]) {
    assert.equal((await saveSettings({ savingMode: v })).ok, true, v);
    assert.equal((await getSettings()).savingMode, v);
  }
  assert.equal((await saveSettings({ savingMode: "never" })).ok, true);
  for (const v of ["siempre", "", null, 1]) assert.equal((await saveSettings({ savingMode: v })).ok, false, String(v));
  assert.match((await saveSettings({ savingMode: "x" })).errors.join(" "), /ahorro/i);
  assert.equal((await getSettings()).savingMode, "never", "un valor inválido no pisa el guardado");
  await saveSettings({ savingMode: "auto" });
});

test("usageAlertPct: 80 por defecto; entero de 50 a 100", async () => {
  assert.equal((await getSettings()).usageAlertPct, 80);
  assert.equal((await saveSettings({ usageAlertPct: 90 })).ok, true);
  assert.equal((await getSettings()).usageAlertPct, 90);
  for (const v of [49, 101, 85.5, "x"]) assert.equal((await saveSettings({ usageAlertPct: v })).ok, false, String(v));
  assert.match((await saveSettings({ usageAlertPct: 10 })).errors.join(" "), /aviso de uso/);
});

test("dailyUsagePct: null (automático) por defecto; entero de 1 a 100 o vacío para volver a automático", async () => {
  assert.equal((await getSettings()).dailyUsagePct, null);
  assert.equal((await saveSettings({ dailyUsagePct: 25 })).ok, true);
  assert.equal((await getSettings()).dailyUsagePct, 25);
  assert.equal((await saveSettings({ dailyUsagePct: "" })).ok, true);
  assert.equal((await getSettings()).dailyUsagePct, null);
  for (const v of [0, 101, 2.5, "x"]) assert.equal((await saveSettings({ dailyUsagePct: v })).ok, false, String(v));
  assert.match((await saveSettings({ dailyUsagePct: 0 })).errors.join(" "), /uso diario/);
});

test("modelFor: wake por defecto es el recomendado (haiku); se guarda y se valida en settings.models", async () => {
  const { modelFor, RECOMMENDED_MODELS } = await import("../lib/models.mjs");
  assert.equal(RECOMMENDED_MODELS.wake, "haiku");
  assert.equal(modelFor(await getSettings(), "wake"), "haiku");
  assert.equal((await saveSettings({ models: { wake: "sonnet" } })).ok, true);
  assert.equal(modelFor(await getSettings(), "wake"), "sonnet");
  const bad = await saveSettings({ models: { wake: "sonnet; rm" } });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /Modelo inválido/);
  assert.equal(modelFor(await getSettings(), "wake"), "sonnet");
});

test("getSettings migra settings.openai a providers y los de fábrica salen sin clave", async () => {
  const { writeJsonAtomic } = await import("../lib/store.mjs");
  await writeJsonAtomic("settings.json", { openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-x", apiKeyEnv: "OPENAI_API_KEY" } });
  const s = await getSettings();
  assert.deepEqual(s.providers.map((p) => p.id), ["gemini", "groq", "openrouter", "perplexity", "alternativo"]);
  assert.equal(s.providers.at(-1).model, "gpt-x");
  assert.deepEqual(s.openai, { baseUrl: "https://api.openai.com/v1", model: "gpt-x", apiKeyEnv: "OPENAI_API_KEY" }, "settings.openai se deja como está");
  for (const p of s.providers) assert.ok(!("apiKey" in p));
  await writeJsonAtomic("settings.json", {});
});

test("saveSettings guarda providers válidos, rechaza inválidos y limpia el agotado de los que cambian", async () => {
  const { exhaustion } = await import("../lib/providers.mjs");
  const base = (await getSettings()).providers;
  const edited = base.map((p) => (p.id === "groq" ? { ...p, model: "otro-modelo" } : p));
  exhaustion.mark("groq", Date.now() + 3600000, "limite");
  exhaustion.mark("openrouter", Date.now() + 3600000, "limite");
  const ok = await saveSettings({ providers: edited });
  assert.equal(ok.ok, true, ok.errors.join(" "));
  assert.equal((await getSettings()).providers.find((p) => p.id === "groq").model, "otro-modelo");
  assert.equal(exhaustion.get("groq", Date.now()), null, "cambió: se limpia");
  assert.ok(exhaustion.get("openrouter", Date.now()), "no cambió: sigue agotado");
  exhaustion.clearAll();

  const bad = await saveSettings({ providers: [{ ...edited[0], apiKeyEnv: "AIzaSyDxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" }] });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /parece una clave/);
  assert.equal((await getSettings()).providers.length, base.length, "un patch inválido no pisa lo guardado");
  assert.equal((await saveSettings({ providers: "x" })).ok, false);

  const withKey = await saveSettings({ providers: [{ ...edited[0], apiKey: "SECRETO" }] });
  assert.equal(withKey.ok, true);
  const raw = JSON.parse((await import("node:fs")).readFileSync(path.join(process.env.ASISTENTE_DATA, "settings.json"), "utf8"));
  assert.doesNotMatch(JSON.stringify(raw), /SECRETO/, "ninguna clave llega al disco");
  assert.equal((await saveSettings({ providers: base })).ok, true);
});

test("el campo legado openai vacío por defecto y guardar con baseUrl vacía vale", async () => {
  const { writeJsonAtomic } = await import("../lib/store.mjs");
  await writeJsonAtomic("settings.json", {});
  const s = await getSettings();
  assert.deepEqual(s.openai, { baseUrl: "", model: "", apiKeyEnv: "" });
  assert.deepEqual(s.providers.map((p) => p.id), ["gemini", "groq", "openrouter", "perplexity"]);
  const r = await saveSettings({ openai: { baseUrl: "", model: "", apiKeyEnv: "" } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  await writeJsonAtomic("settings.json", {});
});

test("sessionEffort: medium por defecto; acepta low, medium, high y rechaza lo demás", async () => {
  assert.equal((await getSettings()).sessionEffort, "medium");
  for (const v of ["low", "high", "medium"]) {
    assert.equal((await saveSettings({ sessionEffort: v })).ok, true, v);
    assert.equal((await getSettings()).sessionEffort, v);
  }
  for (const v of ["max", "xhigh", "", null, 3]) assert.equal((await saveSettings({ sessionEffort: v })).ok, false, String(v));
  assert.match((await saveSettings({ sessionEffort: "max" })).errors.join(" "), /esfuerzo/i);
  assert.equal((await getSettings()).sessionEffort, "medium");
});

test("feed (Feed de commits): apagado por defecto, guarda true/false y rechaza lo que no es booleano", async () => {
  const { DEFAULT_SETTINGS } = await import("../lib/schedule.mjs");
  assert.equal(DEFAULT_SETTINGS.feed, false);
  assert.equal((await getSettings()).feed, false);
  assert.equal((await saveSettings({ feed: true })).ok, true);
  assert.equal((await getSettings()).feed, true);
  assert.equal((await saveSettings({ feed: false })).ok, true);
  assert.equal((await getSettings()).feed, false);
  await saveSettings({ feed: true });
  for (const bad of ["si", 1, null, "true"]) {
    const r = await saveSettings({ feed: bad });
    assert.equal(r.ok, false, String(bad));
    assert.deepEqual(r.errors, ["El feed de commits es sí o no."]);
  }
  assert.equal((await getSettings()).feed, true, "lo inválido no pisa");
});

test("saveSettings guarda hiddenProviders sin tocar las claves ni la lista, y rechaza quitar uno prendido con clave", async () => {
  const custom = { id: "mia", nombre: "Mia", tipo: "openai-compatible", baseUrl: "https://mia.test/v1", model: "m", apiKeyEnv: "", capacidades: ["chat"], activo: false };
  const cur = (await getSettings()).providers;
  assert.equal((await saveSettings({ providers: [...cur.filter((x) => x.id !== "mia"), custom] })).ok, true);
  const r = await saveSettings({ hiddenProviders: ["mia", "mia"] });
  assert.equal(r.ok, true, r.errors.join(" "));
  const s = await getSettings();
  assert.deepEqual(s.hiddenProviders, ["mia"], "sin repetidos");
  assert.ok(s.providers.some((x) => x.id === "mia"), "la lista de proveedores sigue completa");
  assert.equal((await saveSettings({ hiddenProviders: ["mia"].concat("no mal") })).ok, false);
  assert.equal((await saveSettings({ hiddenProviders: "mia" })).ok, false);
  assert.equal((await saveSettings({ hiddenProviders: [] })).ok, true);
  assert.deepEqual((await getSettings()).hiddenProviders, []);
  // Prendido y con clave (guardada en settings no existe: se usa la variable de entorno).
  process.env.MIA_KEY_TEST = "clave-de-prueba";
  const on = { ...custom, id: "mia", activo: true, apiKeyEnv: "MIA_KEY_TEST" };
  assert.equal((await saveSettings({ providers: [...cur.filter((x) => x.id !== "mia"), on] })).ok, true);
  const bad = await saveSettings({ hiddenProviders: ["mia"] });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(" "), /apagala antes/);
  // Apagarlo y quitarlo en el mismo guardado sí vale.
  const both = await saveSettings({ providers: [...cur.filter((x) => x.id !== "mia"), { ...on, activo: false }], hiddenProviders: ["mia"] });
  assert.equal(both.ok, true, both.errors.join(" "));
  delete process.env.MIA_KEY_TEST;
});
