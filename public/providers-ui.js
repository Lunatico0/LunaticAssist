// Sección "Proveedores de IA" de Ajustes, autocontenida: se puede reemplazar entera sin tocar app.js (solo el montaje).
//
// Contrato con app.js:
//   const PV = mountProviders(deps);   // una sola vez, con las dependencias de app.js
//   PV.html()        -> HTML de la sección (va en Ajustes > Proveedores de IA)
//   PV.load()        -> trae GET /api/providers y repinta (se llama después de poner el HTML en el DOM)
//   PV.click(e)      -> atiende un clic de la sección; true si lo atendió
//   PV.providers()   -> la lista cargada (la usa el chat para nombrar al proveedor que falló)
//
// deps: { api, toast, btn, chip, esc, $, $$, openDialog, skeleton, ajField, ajInput, localTime, setSettings,
//         settings, claudeState, setClaude }
//   api(method, path, body)   fetch JSON que tira Error con el mensaje del server
//   localTime(date)           hora local corta (HH:MM)
//   setSettings(settings)     guarda en el estado de la app los ajustes que devolvió el server
//   settings()                los ajustes actuales (opcional: se usa autoFallback)
//   claudeState()             { on, until }: on = el chat empieza por Claude (settings.provider "claude");
//                             until = Date si Claude está sin uso (lo deduce app.js del uso), o null
//   setClaude(on)             guarda settings.provider ("claude" prende, "openai" apaga) y devuelve una promesa
//
// "Agregar otra IA" y "¿Cómo consigo una clave?" abren la guía paso a paso (guia-ia.js), que se monta acá con lo que necesita.
//
// También exporta funciones puras (rowStatus, nowAnswer, probeResult, keyProblem, claudeLimitUntil,
// fallbackNotice) para los tests y para el aviso del chat.
//
// La lista vive en el server (GET /api/providers, con el estado de cada uno). Cada cambio de la lista guarda
// la lista entera con PUT /api/settings { providers }. La clave va aparte: PUT /api/providers/:id/key.
// El valor del input se lee en el momento de guardar y no se guarda en ningún estado ni en localStorage;
// después de guardar no vuelve a pantalla, solo "····" y los últimos 4.

import { mountGuia } from "./guia-ia.js";
import { formatTokens } from "./hoy.js";

const CAP_LABEL = { chat: "Chat", "busqueda-web": "Búsqueda web", imagenes: "Imágenes" };
const CAP_OPTIONAL = ["chat", "busqueda-web", "imagenes"];
const PROV_FIELDS = ["id", "nombre", "tipo", "baseUrl", "model", "apiKeyEnv", "capacidades", "activo"];
const provPlain = (p) => Object.fromEntries(PROV_FIELDS.map((k) => [k, k === "capacidades" ? [...p[k]] : p[k]]));

// Textos de cada proveedor conocido. Nada técnico: ni URL, ni modelo, ni variable.
const KNOWN = {
  gemini: { initials: "G", cost: ["success", "Gratis con límite"], desc: "De Google. Le entra el día entero de una vez y entiende imágenes.", link: "https://aistudio.google.com/apikey" },
  groq: { initials: "Gq", cost: ["success", "Gratis con límite"], desc: "La más rápida para contestar. Buena para cubrir a Claude un rato.", link: "https://console.groq.com/keys" },
  openrouter: { initials: "OR", cost: ["success", "Gratis con límite"], desc: "Una sola clave para muchas IA. Usa solo las gratuitas.", link: "https://openrouter.ai/keys" },
  perplexity: { initials: "P", cost: ["warning", "Paga"], desc: "Busca en internet y cita las fuentes. Cobra por uso: necesita saldo.", link: "https://www.perplexity.ai/settings/api" },
};
const CLAUDE_DESC = "La principal. Conoce tu día, tus sesiones y tus herramientas.";
const CLAUDE_KEY_NOTE = "Usa tu cuenta de Claude. No necesita clave.";
const FALLBACK_WHY = { limite: "sin uso", cuota: "sin cuota por hoy", billing: "sin saldo", auth: "con la clave caída", caido: "no respondió" };
const MIN_KEY = 20;

const hhmm = (v, localTime) => (v ? localTime(new Date(v)) : "");
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/** Estado de una fila: { label, tone }. test = { code, resetsAt } del último Probar (si hubo). */
export function rowStatus(p, { localTime, test } = {}) {
  const st = p.status || {};
  if (!p.activo) return { label: "Apagada", tone: "neutral" };
  if (!st.keySaved && st.keySource !== "env") return { label: "Falta clave", tone: "warning" };
  if (st.reason === "agotado") {
    if (st.exhaustedReason === "billing") return { label: "Sin saldo", tone: "danger" };
    if (st.exhaustedReason === "auth") return { label: "Falta clave", tone: "warning" };
    return { label: st.exhaustedUntil ? `Sin uso hasta ${hhmm(st.exhaustedUntil, localTime)}` : "Sin uso por ahora", tone: "warning" };
  }
  if (test && test.code === "nobalance") return { label: "Sin saldo", tone: "danger" };
  if (test && test.code === "limit") return { label: test.resetsAt ? `Sin uso hasta ${hhmm(test.resetsAt, localTime)}` : "Sin uso por ahora", tone: "warning" };
  return { label: "Lista", tone: "success" };
}

/** Quién contesta ahora y por qué. chain = [{ name, status: { label, tone } }] solo con las prendidas, en orden. */
export function nowAnswer(chain) {
  const first = chain[0];
  const ready = chain.find((x) => x.status.label === "Lista");
  if (!ready) return { name: null, why: "Ninguna está lista: prendé una y guardale la clave." };
  if (ready === first) return { name: ready.name, why: "Es la primera de la lista." };
  return { name: ready.name, why: `${first.name} está ${lower(first.status.label)}, así que contesta la siguiente lista.` };
}

/** Resultado de Probar en palabras simples: { text, tone }. */
export function probeResult(r, name, localTime) {
  switch (r.code) {
    case "ok": return { text: `✓ Anda: contestó en ${(Math.max(0, r.ms || 0) / 1000).toFixed(1).replace(".", ",")} s`, tone: "success" };
    case "nokey": return { text: "Falta la clave: pegala arriba.", tone: "warning" };
    case "badkey": return { text: "La clave no anda: borrala y pegá una nueva.", tone: "danger" };
    case "nobalance": return { text: `Sin saldo: cargá crédito en ${name} o dejala apagada.`, tone: "danger" };
    case "limit": return { text: r.resetsAt ? `Sin uso hasta ${hhmm(r.resetsAt, localTime)}.` : "Sin uso por ahora.", tone: "warning" };
    default: return { text: r.message || "No pude probarla. Probá de nuevo en un rato.", tone: "danger" };
  }
}

/** "" si la clave pegada sirve, o el aviso para mostrar. */
export function keyProblem(key, name) {
  const k = String(key || "").trim();
  if (k.length < MIN_KEY || /\s/.test(k)) return `Esa clave parece incompleta. Copiala entera desde la página de ${name}.`;
  return "";
}

/** Hasta cuándo Claude está sin uso según S.usage ({ status, windows }), o null si anda. */
export function claudeLimitUntil(usage, now = new Date()) {
  if (!usage || !usage.windows) return null;
  let until = null;
  for (const w of Object.values(usage.windows)) {
    if (!w || !w.resetsAt) continue;
    const at = new Date(w.resetsAt);
    if (!(at > now)) continue;
    if (usage.status === "rejected" || w.pct >= 100) if (!until || at > until) until = at;
  }
  return until;
}

/** Aviso en línea cuando el chat cambia de proveedor (evento fallback del server). */
export function fallbackNotice(ev, { prevName = "", localTime = () => "" } = {}) {
  if (!ev.from || ev.from === "claude") return `Contestó ${ev.toName}: Claude sin uso ${ev.resetsAt ? `hasta las ${hhmm(ev.resetsAt, localTime)}` : "por ahora"}.`;
  return `Contestó ${ev.toName}: ${prevName || ev.from} ${FALLBACK_WHY[ev.reason] || "falló"}.`;
}

// ---------- Ajustes reordenada: lógica pura (la testea test/ajustes-screen.test.mjs) ----------
/** Los tres grupos de la columna izquierda. */
export const AJ_GROUPS = [
  { id: "trabaja", label: "Cómo trabaja" },
  { id: "ia", label: "IA y consumo" },
  { id: "info", label: "Información" },
];
/** Las 11 secciones, en el orden de la columna: línea de abajo y etiqueta "Solo lectura". */
export const AJ_SECS = [
  { id: "asistente", label: "Asistente", sub: "Cuándo trabaja solo y cuándo se queda quieto", group: "trabaja", icon: "power", color: "teal" },
  { id: "avisos", label: "Avisos", sub: "Qué te interrumpe y qué espera", group: "trabaja", icon: "alert", color: "amber" },
  { id: "sync", label: "Sincronización", sub: "Calendario, Teams, Outlook y Planner", group: "trabaja", icon: "refresh", color: "green" },
  { id: "proveedores", label: "Proveedores de IA", sub: "Con qué IA hablás en el chat", group: "ia", icon: "sparkle", color: "blue" },
  { id: "modelos", label: "Modelos", sub: "Qué modelo usa cada trabajo", group: "ia", icon: "agents", color: "violet" },
  { id: "uso", label: "Uso y límites", sub: "Topes por día y ahorro", group: "ia", icon: "clock", color: "teal" },
  { id: "gasto", label: "Gasto", sub: "Tokens de los últimos 7 días", group: "ia", icon: "chart", readOnly: true, color: "rose" },
  { id: "github", label: "GitHub", sub: "Qué repos mira", group: "info", icon: "external", readOnly: true, color: "slate" },
  { id: "atajos", label: "Atajos", sub: "Teclas y captura rápida", group: "info", icon: "sliders", readOnly: true, color: "slate" },
  { id: "apariencia", label: "Apariencia", sub: "Tema Noche o Niebla", group: "info", icon: "moon", color: "violet" },
  { id: "acerca", label: "Acerca de", sub: "Versión y servidor", group: "info", icon: "info", readOnly: true, color: "slate" },
];

/** Cada clave de settings y la sección donde está su control. */
export const SETTING_CONTROLS = {
  active: "asistente", workdays: "asistente", vacationUntil: "asistente", openTime: "asistente", closeTime: "asistente", prepLeadMinutes: "asistente", feed: "asistente",
  provider: "proveedores", autoFallback: "proveedores", providers: "proveedores",
  models: "modelos", sessionEffort: "modelos",
  usageAlertPct: "uso", dailyUsagePct: "uso", savingMode: "uso", coldPolicy: "uso", liveChat: "uso", autoWakeDailyMax: "uso", fullReadDailyMax: "uso",
  importantPeople: "avisos", importantGroups: "avisos", widget: "avisos", widgetSound: "avisos", teamsBubble: "avisos", focusMode: "avisos", debriefPrompt: "avisos", briefDailyMax: "avisos",
  plannerTasks: "sync", theme: "apariencia",
};
/** Claves sin control a propósito: alias viejos de models, el proveedor OpenAI viejo (hoy es parte de providers) y una versión interna. */
export const SETTING_EXEMPT = ["claudeModel", "syncModel", "wakeModel", "openai", "importanceVersion"];

/** [sección, etiqueta] de cada ajuste que busca el buscador. */
export const AJ_INDEX = [
  ["asistente", "Asistente activo"], ["asistente", "Sin trabajo hoy"], ["asistente", "Días hábiles"], ["asistente", "Hora de inicio"], ["asistente", "Hora de cierre"],
  ["asistente", "De vacaciones hasta"], ["asistente", "Anticipación de la preparación"], ["asistente", "Probar el aviso de cierre"], ["asistente", "Feed de commits"],
  ["avisos", "Personas importantes"], ["avisos", "Grupos importantes"], ["avisos", "Widget de escritorio"], ["avisos", "Sonido del widget"],
  ["avisos", "Burbuja para avisos de Teams"], ["avisos", "Modo foco"], ["avisos", "¿Cómo salió?"], ["avisos", "Briefs con Teams por día"],
  ["sync", "Calendario"], ["sync", "Menciones en Teams"], ["sync", "Mails de Outlook"], ["sync", "Sincronizar todo"], ["sync", "Vigía de notificaciones"], ["sync", "Tareas de Planner"],
  ["proveedores", "Chat"], ["proveedores", "Pasar sola a la siguiente"], ["proveedores", "Orden de los proveedores"], ["proveedores", "Poner la clave"],
  ["modelos", "Modelo de Chat"], ["modelos", "Lectura de Teams y Outlook"], ["modelos", "Despertar sesión"], ["modelos", "Brief de reunión"], ["modelos", "Modelo de ¿Cómo salió?"],
  ["modelos", "Repaso del viernes"], ["modelos", "Sesiones de proyecto"], ["modelos", "Esfuerzo de las sesiones de proyecto"], ["modelos", "Volver a lo recomendado"],
  ["uso", "Esta semana"], ["uso", "Avisarme desde"], ["uso", "Presupuesto por día"], ["uso", "Modo ahorro"], ["uso", "Conversación fría"],
  ["uso", "Proceso vivo del chat"], ["uso", "Despertares automáticos por día"], ["uso", "Lecturas completas por día"],
  ["gasto", "Hoy"], ["gasto", "Últimos 7 días"], ["gasto", "Por proyecto"], ["gasto", "Por modelo"], ["gasto", "Por sesión"],
  ["github", "Repos que se vigilan"],
  ["atajos", "Paleta y búsqueda"], ["atajos", "Abrir la burbuja del widget"], ["atajos", "Captura rápida"],
  ["apariencia", "Tema Noche"], ["apariencia", "Tema Niebla"],
  ["acerca", "Versión"], ["acerca", "Servidor"], ["acerca", "Copiar estos datos"],
];

/** Para buscar: minúsculas y sin tildes. */
export const normSearch = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Hasta 12 ajustes que coinciden con q por su nombre o por el de su sección: [{ sec, label, secLabel }]. */
export function searchAjustes(q, max = 12) {
  const n = normSearch(q);
  if (!n) return [];
  const secLabel = Object.fromEntries(AJ_SECS.map((s) => [s.id, s.label]));
  const out = [];
  for (const [sec, label] of AJ_INDEX) {
    if (normSearch(label).includes(n) || normSearch(secLabel[sec]).includes(n)) out.push({ sec, label, secLabel: secLabel[sec] });
    if (out.length >= max) break;
  }
  return out;
}

/** Topes de cada selector − valor +: clave que guarda, mínimo, máximo y paso. */
export const STEPPERS = {
  prep: { key: "prepLeadMinutes", min: 5, max: 240, step: 5 },
  warn: { key: "usageAlertPct", min: 50, max: 100, step: 5 },
  daily: { key: "dailyUsagePct", min: 5, max: 100, step: 1 },
  wake: { key: "autoWakeDailyMax", min: 0, max: 100, step: 1 },
  reads: { key: "fullReadDailyMax", min: 0, max: 50, step: 1 },
  briefs: { key: "briefDailyMax", min: 0, max: 20, step: 1 },
};
/** El valor que sigue al tocar − (dir -1) o + (dir 1): un paso, siempre dentro de mínimo y máximo. */
export function stepValue(id, current, dir) {
  const { min, max, step } = STEPPERS[id];
  const n = Number.isFinite(Number(current)) ? Number(current) : min;
  return Math.min(max, Math.max(min, n + dir * step));
}

/** M = { RECOMMENDED_MODELS, MODEL_JOBS, modelFor } de lib/models.mjs (se pasa para no importarlo desde acá). */
export function modelsChanged(settings, M) {
  const s = settings || {};
  if (s.sessionEffort && s.sessionEffort !== "medium") return true;
  return M.MODEL_JOBS.some((job) => M.modelFor(s, job) !== M.RECOMMENDED_MODELS[job]);
}
/** Lo que guarda "Volver a lo recomendado". */
export const resetModelsPatch = (M) => ({ models: { ...M.RECOMMENDED_MODELS }, sessionEffort: "medium" });

/** Quiénes contestan el chat, en orden: Claude (si es el principal) y los proveedores prendidos con clave. */
export function chatChain(settings, providers) {
  const names = [];
  if ((settings || {}).provider !== "openai") names.push("Claude");
  for (const p of providers || []) {
    const st = p.status || {};
    if (p.activo && (st.keySaved || st.keySource === "env")) names.push(p.nombre);
  }
  return names;
}
/** El texto de la tarjeta Chat. */
export function chatLine(chain, autoFallback) {
  if (!chain.length) return "No hay ninguna IA prendida con clave: el chat no va a contestar.";
  const first = `Hoy el chat lo contesta ${chain[0]}.`;
  return chain.length > 1 && autoFallback ? `${first} Si se queda sin uso, sigue ${chain[1]}.` : first;
}

/** Resumen del horario: "Arranca a las 09:00 y te pregunta el cierre a las 18:00, de lunes a viernes." */
export function hoursHelp(s) {
  const days = [...new Set((s && s.workdays) || [])];
  const lv = days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d));
  const when = lv ? "de lunes a viernes" : days.length === 1 ? "1 día por semana" : `${days.length} días por semana`;
  return `Arranca a las ${(s && s.openTime) || "09:00"} y te pregunta el cierre a las ${(s && s.closeTime) || "18:00"}, ${when}.`;
}

/** Estado a la derecha de cada sección: { text, tone } o null. ctx trae lo que ya tiene la app cargado. */
export function navStatus(id, ctx = {}) {
  const st = ctx.status || {};
  switch (id) {
    case "asistente": {
      if (!(ctx.settings || {}).active) return { text: "Apagado", tone: "danger" };
      if (st.assistant && st.assistant.on === false) return { text: "Libre hoy", tone: "warning" };
      return { text: "Activo", tone: "success" };
    }
    case "sync": {
      const n = Object.values(st.jobs || {}).filter((j) => j && j.lastResult && j.lastResult.ok === false).length;
      return n ? { text: `${n} ${n === 1 ? "falla" : "fallas"}`, tone: "warning" } : { text: "Al día", tone: "success" };
    }
    case "proveedores": return ctx.chatName ? { text: ctx.chatName, tone: "neutral" } : { text: "Ninguna", tone: "warning" };
    case "modelos": return modelsChanged(ctx.settings, ctx.M) ? { text: "Cambiado", tone: "warning" } : null;
    case "uso": return typeof ctx.weeklyPct === "number" ? { text: `${ctx.weeklyPct} %`, tone: "neutral" } : null;
    case "gasto": { const t = formatTokens(ctx.todayTokens); return t ? { text: t, tone: "neutral" } : null; }
    case "github": return typeof ctx.repos === "number" ? { text: `${ctx.repos} ${ctx.repos === 1 ? "repo" : "repos"}`, tone: ctx.ghOk ? "success" : "warning" } : null;
    case "acerca": return st.version ? { text: String(st.version), tone: "neutral" } : null;
    default: return null;
  }
}

/** Etiqueta de la columna izquierda: solo cuando hay algo para resolver (si no, nada). */
export function navAlert(id, ctx = {}) {
  const st = ctx.status || {};
  switch (id) {
    case "asistente": {
      if (!(ctx.settings || {}).active) return { text: "Apagado", tone: "danger" };
      if (st.assistant && st.assistant.on === false) return { text: "Libre hoy", tone: "warning" };
      return null;
    }
    case "sync": {
      const n = Object.values(st.jobs || {}).filter((j) => j && j.lastResult && j.lastResult.ok === false).length;
      return n ? { text: `${n} ${n === 1 ? "falla" : "fallas"}`, tone: "warning" } : null;
    }
    case "proveedores": return ctx.missingKey > 0 ? { text: "Sin clave", tone: "warning" } : null;
    default: return null;
  }
}

/** Estado de Lunatic arriba de la columna: punto y frase. */
export function meState(ctx = {}) {
  const a = navStatus("asistente", ctx);
  return { tone: a.tone, text: a.text === "Activo" ? "Activo y trabajando" : a.text === "Libre hoy" ? "Libre hoy, sin trabajo" : "Apagado" };
}

function provSlug(nombre, taken) {
  const base = String(nombre || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/g, "") || "proveedor";
  let id = base, n = 2;
  while (taken.includes(id)) id = `${base}-${n++}`;
  return id;
}

export function mountProviders(deps) {
  const { api, toast, btn, chip, esc, $, $$, openDialog, skeleton, ajField, ajInput, localTime, setSettings } = deps;
  const settings = () => (deps.settings ? deps.settings() : null) || {};
  const claudeState = () => (deps.claudeState ? deps.claudeState() : null) || { on: true, until: null };
  let provData = null, provLoading = false, provAgain = false;
  const results = new Map();   // id -> { text, tone, code, resetsAt } del último Probar
  const testing = new Set();   // ids con un Probar en curso
  let confirmDel = null;       // id con la confirmación de borrar clave abierta

  const list = () => (provData ? provData.providers : []);
  const hiddenIds = () => new Set((provData && provData.hiddenProviders) || []);
  /** Los que se ven en la lista: todos menos los que se quitaron (siguen en settings, con su clave). */
  const shown = () => { const h = hiddenIds(); return list().filter((p) => !h.has(p.id)); };
  /** Se puede quitar si está apagado o no tiene clave (guardada ni de entorno). */
  const removable = (p) => !p.activo || (!(p.status || {}).keySaved && (p.status || {}).keySource !== "env");
  const statusOf = (p) => rowStatus(p, { localTime, test: results.get(p.id) });
  const arrowBtn = (glyph, label, attrs, disabled) => `<button type="button" class="lg-btn lg-btn-ghost" data-size="sm" data-icon-only aria-label="${esc(label)}" title="${esc(label)}" ${attrs}${disabled ? " disabled" : ""}>${glyph}</button>`;
  const switchBtn = (on, label, attrs) => `<button type="button" class="switch" role="switch" aria-checked="${Boolean(on)}" aria-label="${esc(label)}" ${attrs}></button>`;

  function chainHtml(items, answer) {
    const dots = items.map((x) => `<span class="strong xs"><span class="dot" data-tone="${x.status.tone}"></span>${esc(x.name)}</span>`).join(`<span class="arrow" aria-hidden="true">→</span>`);
    return `<div class="pv pv-now"><div class="pv-top"><div class="grow"><p class="xs muted">Ahora responde</p><p class="strong" id="prov-now-name">${esc(answer.name || "Ninguna")}</p><p class="xs muted">${esc(answer.why)}</p></div></div>
      ${items.length ? `<div class="chain" aria-label="Orden en que se prueban">${dots}</div>` : ""}
      <div class="setting"><div><span class="strong" id="l-prov-auto">Pasar sola a la siguiente</span><p>Si la que está respondiendo se queda sin uso, sigo con la siguiente de la lista sin preguntarte. Apagado, te pregunto antes.</p></div>${switchBtn(settings().autoFallback, "Pasar sola a la siguiente", 'data-prov-auto aria-labelledby="l-prov-auto"')}</div></div>`;
  }

  function claudeRowHtml(c, nowId) {
    const st = !c.on ? { label: "Apagada", tone: "neutral" } : c.until ? { label: `Sin uso hasta ${localTime(c.until)}`, tone: "warning" } : { label: "Lista", tone: "success" };
    return `<div class="pv prov-row" data-on="${c.on}" data-now="${nowId === "claude"}" data-prov-row="claude">
      <div class="pv-top"><span class="ord">1</span><span class="av" aria-hidden="true">C</span>
        <div class="grow"><div class="row"><span class="strong">Claude</span>${chip("brand", "Incluida en tu plan", { icon: "dot" })}</div><p class="xs muted">${esc(CLAUDE_DESC)}</p></div>
        ${chip(st.tone, st.label, { icon: "dot" })}${switchBtn(c.on, c.on ? "Apagar Claude" : "Prender Claude", "data-prov-claude")}</div>
      <p class="xs muted">${esc(CLAUDE_KEY_NOTE)}</p></div>`;
  }

  function keyHtml(p, known) {
    const st = p.status || {};
    const id = esc(p.id), name = esc(p.nombre);
    if (st.keySaved) {
      if (confirmDel === p.id) {
        return `<div class="saved" role="group" aria-label="Borrar la clave de ${name}"><span>¿Borrar la clave de ${name}?</span>${btn("Cancelar", { variant: "ghost", size: "sm", attrs: `data-prov-key-cancel="${id}"` })}${btn("Sí, borrar", { variant: "danger", size: "sm", attrs: `data-prov-key-yes="${id}"` })}</div>`;
      }
      return `<div class="saved"><span>Clave guardada <span class="mono">····${esc(st.keyLast4 || "")}</span></span>${btn("Borrar", { variant: "ghost", size: "sm", attrs: `data-prov-key-del="${id}" aria-label="Borrar la clave de ${name}"` })}</div>`;
    }
    const get = (known && known.link ? `<a class="get" href="${esc(known.link)}" target="_blank" rel="noopener">Conseguir clave</a>` : "") + `<button type="button" class="get gi-how" data-prov-guide="${id}">¿Cómo consigo una clave?</button>`;
    const help = known ? `Tocá "Conseguir clave", creala en la página de ${name}, copiala y pegala acá. Se guarda una sola vez y no se vuelve a mostrar.` : `Pegá la clave de ${name} acá. Se guarda una sola vez y no se vuelve a mostrar.`;
    return `<div class="keybox"><div class="row between gi-keyhead"><label class="strong" for="key-${id}">Clave de ${name}</label><span class="gi-getlinks">${get}</span></div>
      <div class="key-row"><input type="password" id="key-${id}" class="aj-in mono prov-key-in" autocomplete="off" spellcheck="false" placeholder="Pegá la clave acá" aria-label="Clave de ${name}" aria-describedby="key-${id}-e" data-prov-key-input="${id}">${btn("Guardar", { variant: "primary", size: "sm", attrs: `data-prov-key-save="${id}"` })}${btn("Borrar", { variant: "ghost", size: "sm", attrs: `data-prov-key-clear="${id}"` })}</div>
      <p class="field-err" id="key-${id}-e" role="alert" hidden></p><p class="xs muted">${esc(help)}</p></div>`;
  }

  function provRowHtml(p, i, n, isFirstReady) {
    const known = KNOWN[p.id] || null;
    const id = esc(p.id);
    const status = statusOf(p);
    const res = results.get(p.id);
    const caps = (p.capacidades || []).filter((c) => CAP_OPTIONAL.includes(c)).map((c) => chip("neutral", CAP_LABEL[c], { icon: "dot" })).join("");
    return `<div class="pv prov-row" data-on="${Boolean(p.activo)}" data-now="${isFirstReady}" data-prov-row="${id}">
      <div class="pv-top"><span class="ord" title="Lugar en la lista">${i + 2}</span><span class="av" aria-hidden="true">${esc(known ? known.initials : (p.nombre || "?").slice(0, 2))}</span>
        <div class="grow"><div class="row"><span class="strong">${esc(p.nombre)}</span>${known ? chip(known.cost[0], known.cost[1], { icon: "dot" }) : ""}</div>${known ? `<p class="xs muted">${esc(known.desc)}</p>` : ""}</div>
        ${chip(status.tone, status.label, { icon: "dot" })}
        ${switchBtn(p.activo, `${p.activo ? "Apagar" : "Prender"} ${p.nombre}`, `data-prov-switch="${id}"`)}</div>
      ${caps ? `<div class="tags" aria-label="Para qué sirve">${caps}</div>` : ""}
      ${keyHtml(p, known)}
      <div class="saved">${btn(testing.has(p.id) ? "Probando…" : "Probar", { variant: "glass", size: "sm", attrs: `data-prov-test="${id}"${testing.has(p.id) ? " disabled aria-busy=\"true\"" : ""}` })}
        <span class="res" role="status"${res ? ` data-tone="${res.tone}"` : ""}>${res ? esc(res.text) : ""}</span>
        ${known ? "" : btn("Avanzado", { variant: "ghost", size: "sm", attrs: `data-prov-edit="${id}"` })}
        ${removable(p) ? btn("Quitar de la lista", { variant: "ghost", size: "sm", attrs: `data-prov-remove="${id}" aria-label="Quitar ${esc(p.nombre)} de la lista"` }) : btn("Quitar de la lista", { variant: "ghost", size: "sm", attrs: `data-prov-remove-no="${id}" disabled title="Apagala antes para poder quitarla de la lista"` })}
        <div class="mv">${arrowBtn("↑", `Subir ${p.nombre}`, `data-prov-up="${id}"`, i === 0)}${arrowBtn("↓", `Bajar ${p.nombre}`, `data-prov-down="${id}"`, i === n - 1)}</div></div></div>`;
  }

  function bodyHtml() {
    if (!provData) return skeleton(3);
    const ps = shown(), c = claudeState();
    const items = [];
    if (c.on) items.push({ id: "claude", name: "Claude", status: c.until ? { label: `Sin uso hasta ${localTime(c.until)}`, tone: "warning" } : { label: "Lista", tone: "success" } });
    for (const p of ps) if (p.activo) items.push({ id: p.id, name: p.nombre, status: statusOf(p) });
    const answer = nowAnswer(items);
    const nowId = (items.find((x) => x.name === answer.name) || {}).id;
    return `${chainHtml(items, answer)}
      <div class="prov-list" role="list">${claudeRowHtml(c, nowId)}${ps.map((p, i) => `${provRowHtml(p, i, ps.length, nowId === p.id)}`).join("")}</div>
      <div>${btn("Agregar otra IA", { variant: "glass", size: "sm", icon: "plus", attrs: "data-prov-add" })}</div>
      <p class="help">Las claves se guardan solo en esta PC y nunca se vuelven a mostrar. Si una deja de andar, borrala y pegá una nueva.</p>`;
  }

  function html() {
    return `<div id="prov-list" class="prov-wrap">${bodyHtml()}</div>`;
  }

  /** Repinta desde lo que ya hay, sin pedirle nada al server y sin perder el foco. */
  function paint() {
    const box = $("#prov-list");
    if (!box) return;
    const a = typeof document !== "undefined" ? document.activeElement : null;
    const fa = a && [...(a.attributes || [])].find((x) => x.name.startsWith("data-prov-"));
    box.innerHTML = bodyHtml();
    // Enter en el campo de la clave la guarda (una sola vez por caja: la caja se recrea al repintar Ajustes).
    if (!box.dataset.keys) {
      box.dataset.keys = "1";
      box.addEventListener("keydown", (e) => {
        const input = e.target.closest && e.target.closest("[data-prov-key-input]");
        if (e.key !== "Enter" || !input) return;
        e.preventDefault();
        keySave(input.dataset.provKeyInput);
      });
    }
    if (fa) { const el = $(`[${fa.name}="${CSS.escape(fa.value)}"]`, box); if (el && !el.disabled) el.focus(); }
  }

  /** Trae la lista con su estado y repinta. */
  async function load() {
    if (provLoading) { provAgain = true; return; }
    provLoading = true;
    try { provData = await api("GET", "/api/providers"); }
    catch (e) { toast(e.message, "danger"); }
    provLoading = false;
    if (provAgain) { provAgain = false; return load(); }
    paint();
  }

  /** Guarda la lista entera. true si se guardó. */
  async function saveProviders(next, message, extra = {}) {
    let ok = false;
    try {
      setSettings(await api("PUT", "/api/settings", { providers: next.map(provPlain), ...extra }));
      ok = true;
      toast(message || "Ajustes guardados");
    } catch (e) { toast(e.message, "danger"); }
    await load();
    return ok;
  }

  /** Datos de un proveedor propio: nombre, base URL y modelo. Para "Agregar otra IA" y "Avanzado". */
  function provDialog(existing) {
    const editing = Boolean(existing);
    const cur = existing || { nombre: "", tipo: "openai-compatible", baseUrl: "", model: "", apiKeyEnv: "", capacidades: ["chat"], activo: true };
    const d = openDialog({
      title: editing ? "Ajustes avanzados" : "Agregar otra IA", icon: "sliders", wide: true,
      body: `<form id="prov-form" class="col" style="gap:var(--space-3)" novalidate>
      ${ajField("pd-nombre", "Nombre", ajInput("pd-nombre", cur.nombre, { attrs: 'maxlength="60" required' }))}
      ${ajField("pd-base", "Dirección del servicio (base URL)", ajInput("pd-base", cur.baseUrl, { mono: true, placeholder: "https://api.ejemplo.com/v1" }))}
      ${ajField("pd-model", "Modelo", ajInput("pd-model", cur.model, { mono: true }))}
      <p class="field-err" id="pd-err" role="alert" hidden></p>
    </form>`,
      actions: `${editing ? btn("Quitar de la lista", { variant: "danger", icon: "trash", attrs: "data-remove" }) : ""}${btn("Cancelar", { variant: "ghost", attrs: "data-close" })}${btn(editing ? "Guardar" : "Agregar", { variant: "primary", attrs: "data-yes" })}`,
    });
    const el = d.el, f = $("#prov-form", el);
    const submit = async () => {
      const err = $("#pd-err", el);
      const nombre = $("#pd-nombre", el).value.trim();
      const msg = !nombre ? "Poné un nombre." : "";
      err.hidden = !msg; err.textContent = msg;
      if (msg) return;
      const cur2 = list().map(provPlain);
      const item = { ...cur, id: editing ? existing.id : provSlug(nombre, cur2.map((x) => x.id)), nombre, baseUrl: $("#pd-base", el).value.trim(), model: $("#pd-model", el).value.trim() };
      const next = editing ? cur2.map((x) => (x.id === existing.id ? provPlain(item) : x)) : [...cur2, provPlain(item)];
      const yes = $("[data-yes]", el);
      yes.disabled = true;
      if (await saveProviders(next)) d.close(); else yes.disabled = false;
    };
    f.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
    $("[data-close]", el).addEventListener("click", d.close);
    $("[data-yes]", el).addEventListener("click", submit);
    const rm = $("[data-remove]", el);
    if (rm) rm.addEventListener("click", async () => { d.close(); await saveProviders(list().filter((x) => x.id !== existing.id), `${existing.nombre} salió de la lista`); });
    setTimeout(() => $("#pd-nombre", el).focus(), 60);
  }

  /** POST /api/providers/:id/test. Deja el resultado en la fila y devuelve la respuesta cruda (la usa también la guía). */
  async function probe(p) {
    let r;
    try {
      r = await api("POST", `/api/providers/${encodeURIComponent(p.id)}/test`);
      results.set(p.id, { ...probeResult(r, p.nombre, localTime), code: r.code, resetsAt: r.resetsAt });
    } catch (e) {
      r = { ok: false, code: "error", message: e.message || "No pude probarla." };
      results.set(p.id, { text: r.message, tone: "danger", code: "error" });
    }
    return r;
  }

  async function provTest(p) {
    testing.add(p.id);
    paint();
    await probe(p);
    testing.delete(p.id);
    await load();
  }

  /** Guarda la clave pegada. El valor se lee acá, va al server y se limpia del campo; no se guarda en ningún estado. */
  async function keySave(id) {
    const p = list().find((x) => x.id === id);
    const input = $(`[data-prov-key-input="${CSS.escape(id)}"]`);
    if (!p || !input) return;
    const err = $(`#key-${CSS.escape(id)}-e`);
    const bad = keyProblem(input.value, p.nombre);
    input.setAttribute("aria-invalid", String(Boolean(bad)));
    if (err) { err.hidden = !bad; err.textContent = bad; }
    if (bad) { input.focus(); return; }
    const save = $(`[data-prov-key-save="${CSS.escape(id)}"]`);
    if (save) save.disabled = true;
    try {
      await api("PUT", `/api/providers/${encodeURIComponent(id)}/key`, { key: input.value.trim() });
    } catch (e) {
      toast(e.message, "danger");
      if (save) save.disabled = false;
      return;
    }
    input.value = "";
    results.delete(id);
    toast(`Clave de ${p.nombre} guardada`);
    await load();
  }

  async function keyDelete(p) {
    confirmDel = null;
    try { await api("DELETE", `/api/providers/${encodeURIComponent(p.id)}/key`); results.delete(p.id); toast(`Clave de ${p.nombre} borrada`); }
    catch (e) { toast(e.message, "danger"); }
    await load();
  }

  /** Crea (o actualiza, con existingId) una IA propia desde la guía. Devuelve su id, o null si no se guardó. */
  async function addCustom({ nombre, baseUrl, model }, existingId) {
    const cur2 = list().map(provPlain);
    const old = existingId ? cur2.find((x) => x.id === existingId) : null;
    const base = old || { tipo: "openai-compatible", apiKeyEnv: "", capacidades: ["chat"], activo: true };
    const id = old ? old.id : provSlug(nombre, cur2.map((x) => x.id));
    const item = provPlain({ ...base, id, nombre, baseUrl, model });
    const next = old ? cur2.map((x) => (x.id === id ? item : x)) : [...cur2, item];
    return (await saveProviders(next)) ? id : null;
  }

  /** Vuelve a la lista uno que se había quitado (al agregarlo de nuevo o pegarle una clave desde la guía). */
  async function restore(id) {
    if (!hiddenIds().has(id)) return;
    try { setSettings(await api("PUT", "/api/settings", { hiddenProviders: [...hiddenIds()].filter((h) => h !== id) })); } catch (e) { toast(e.message, "danger"); }
    await load();
  }

  /** Saca de la lista a uno apagado o sin clave: lo apaga y lo esconde, sin borrar ninguna clave. */
  function removeFromList(p) {
    return saveProviders(list().map((x) => (x.id === p.id ? { ...x, activo: false } : x)), `${p.nombre} salió de la lista. Volvés a tenerla con "Agregar otra IA"`, { hiddenProviders: [...hiddenIds(), p.id] });
  }

  const guia = mountGuia({
    ...deps, list, settings, load, probe, addCustom, known: KNOWN, probeResult, keyProblem,
    activate: (id) => { const p = list().find((x) => x.id === id); return saveProviders(list().map((x) => (x.id === id ? { ...x, activo: true } : x)), `${p ? p.nombre : "La IA"} prendida`, { hiddenProviders: [...hiddenIds()].filter((h) => h !== id) }); },
    setAutoFallback: async (on) => { setSettings(await api("PUT", "/api/settings", { autoFallback: on })); paint(); },
    onKeyChanged: (id) => { results.delete(id); restore(id); },
  });

  /** Clics de la sección. true si lo atendió. */
  function click(e) {
    const by = (id) => list().find((p) => p.id === id);
    const t = (sel) => e.target.closest(sel);
    if (t("[data-prov-add]")) { guia.open(); return true; }
    const gd = t("[data-prov-guide]");
    if (gd) { guia.open(gd.dataset.provGuide); return true; }
    const ks = t("[data-prov-key-save]");
    if (ks) { keySave(ks.dataset.provKeySave); return true; }
    const kc = t("[data-prov-key-clear]");
    if (kc) { const i = $(`[data-prov-key-input="${CSS.escape(kc.dataset.provKeyClear)}"]`); if (i) { i.value = ""; i.removeAttribute("aria-invalid"); i.focus(); const er = $(`#key-${CSS.escape(kc.dataset.provKeyClear)}-e`); if (er) { er.hidden = true; er.textContent = ""; } } return true; }
    const kd = t("[data-prov-key-del]");
    if (kd) { confirmDel = kd.dataset.provKeyDel; paint(); return true; }
    const kn = t("[data-prov-key-cancel]");
    if (kn) { confirmDel = null; paint(); return true; }
    const ky = t("[data-prov-key-yes]");
    if (ky) { const p = by(ky.dataset.provKeyYes); if (p) keyDelete(p); return true; }
    if (t("[data-prov-auto]")) {
      const on = !settings().autoFallback;
      api("PUT", "/api/settings", { autoFallback: on }).then((s) => { setSettings(s); toast(on ? "Paso sola a la siguiente" : "Te voy a preguntar antes de cambiar de IA"); paint(); }).catch((er) => toast(er.message, "danger"));
      return true;
    }
    if (t("[data-prov-claude]")) {
      const on = !claudeState().on;
      Promise.resolve(deps.setClaude && deps.setClaude(on)).then(() => { toast(on ? "Claude prendida" : "Claude apagada"); paint(); }).catch((er) => toast(er.message, "danger"));
      return true;
    }
    const sw = t("[data-prov-switch]");
    if (sw) { const p = by(sw.dataset.provSwitch); if (p) saveProviders(list().map((x) => (x.id === p.id ? { ...x, activo: !x.activo } : x)), `${p.nombre} ${p.activo ? "apagada" : "prendida"}`); return true; }
    const mv = t("[data-prov-up], [data-prov-down]");
    if (mv) {
      const up = mv.hasAttribute("data-prov-up"), id = up ? mv.dataset.provUp : mv.dataset.provDown;
      const ps = shown(), i = ps.findIndex((p) => p.id === id), j = up ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < ps.length) {
        // Se intercambian de lugar en la lista completa (los quitados quedan donde estaban).
        const all = [...list()], a = all.findIndex((p) => p.id === ps[i].id), b = all.findIndex((p) => p.id === ps[j].id);
        [all[a], all[b]] = [all[b], all[a]];
        saveProviders(all, `${ps[i].nombre} ${up ? "subió" : "bajó"} al lugar ${j + 2}`);
      }
      return true;
    }
    const rmv = t("[data-prov-remove]");
    if (rmv) { const p = by(rmv.dataset.provRemove); if (p && removable(p)) removeFromList(p); return true; }
    const ed = t("[data-prov-edit]");
    if (ed) { const p = by(ed.dataset.provEdit); if (p) provDialog(p); return true; }
    const ts = t("[data-prov-test]");
    if (ts) { const p = by(ts.dataset.provTest); if (p && !testing.has(p.id)) provTest(p); return true; }
    return false;
  }

  return { html, click, load, providers: () => list() };
}
