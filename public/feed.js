// Feed (Teams commits y Logging off del día). Lo puro va arriba y se testea en Node;
// mountFeed arma la vista con los helpers de app.js inyectados. Los datos van escapados,
// salvo el html que arma el server (ya escapado).
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const REFRESH_MS = 15000;

const toUtc = (iso) => new Date(`${iso}T00:00:00Z`);

/** Suma n días a una fecha AAAA-MM-DD. */
export function shiftDay(iso, n) {
  const d = toUtc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "Hoy, sábado 12 de diciembre", "Ayer, ..." o "martes 1 de diciembre". */
export function dayLabel(iso, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return "";
  const d = toUtc(iso);
  const base = `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`;
  if (iso === today) return `Hoy, ${base}`;
  if (today && iso === shiftDay(today, -1)) return `Ayer, ${base}`;
  return base;
}

/** Texto del estado apagado: el switch de Ajustes manda; si está prendido pero falta la carpeta, se pide configurarla. */
export function feedOffInfo(status) {
  if (status && status.on === false) return { title: "El feed de commits está apagado", text: "Prendelo en Ajustes > Asistente." };
  return { title: "El feed está apagado", text: "Falta configurar la carpeta del feed (<code>profile.feed.dir</code>, o la variable <code>ASISTENTE_FEED_DIR</code>)." };
}
export const countLabel = (n) => (n > 0 ? `${n} commit${n === 1 ? "" : "s"}` : "Sin commits");

/** Qué botones de Commits del día quedan habilitados según lo que contestó la API. */
export function commitButtons(data, today) {
  if (!data) return { copy: false, archive: false, next: false };
  const has = data.count > 0;
  return { copy: has, archive: has && data.source === "buffer", next: !today || data.date < today };
}

export function logoffButtons(data) {
  const ok = !!(data && data.exists);
  return { copy: ok, copyMd: ok };
}

export const logoffNote = (data) => (data && data.exists && data.finalStale ? "El final quedó viejo" : "");

/** Copia con formato (Teams pega negritas y listas); si no se puede, el Markdown como texto. Devuelve "rich" o "text". */
async function copyForTeams({ html, md }, rich) {
  try {
    if (!rich) throw new Error("texto");
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard || !navigator.clipboard.write) throw new Error("sin ClipboardItem");
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([md], { type: "text/plain" }) })]);
    return "rich";
  } catch {
    await navigator.clipboard.writeText(md);
    return "text";
  }
}

/** Envuelve una carga: si llega después de otra más nueva, devuelve latestOnly.STALE y no se pinta. */
export function latestOnly(fn) {
  let seq = 0;
  return async (...args) => {
    const mine = ++seq;
    const out = await fn(...args);
    return mine === seq ? out : latestOnly.STALE;
  };
}
latestOnly.STALE = Symbol("stale");

export function mountFeed(main, deps) {
  const { api, esc, btn, panel, pageHeader, empty, skeleton, chip, toast } = deps;
  const st = { status: null, today: null, days: [], day: null, dayData: null, logoff: null, timer: null, busy: false, shown: false };
  const q = (sel) => main.querySelector(sel);

  main.innerHTML = `<div class="feed">${pageHeader({ eyebrow: "Teams", title: "Feed", desc: "Commits y Logging off, listos para pegar en Teams." })}<div id="feed-body">${panel({ body: skeleton(4) })}</div></div>`;

  const off = () => {
    const i = feedOffInfo(st.status);
    q("#feed-body").innerHTML = panel({ body: empty("inbox", i.title, i.text, i.title.includes("commits") ? `<a class="lg-btn lg-btn-glass" data-size="sm" href="#/ajustes"><span>Abrir Ajustes</span></a>` : "") });
  };

  const shell = () => {
    q("#feed-body").innerHTML = `<div class="feed-grid">
      ${panel({ title: "Commits del día", cls: "feed-panel", actions: `<span id="feed-count"></span>`, body: `
        <div class="feed-bar">
          ${btn("Día anterior", { variant: "ghost", size: "sm", icon: "chevronLeft", iconOnly: true, attrs: 'data-feed="prev"' })}
          <input class="lg-input feed-date" type="date" id="feed-date" aria-label="Fecha">
          ${btn("Día siguiente", { variant: "ghost", size: "sm", icon: "chevronRight", iconOnly: true, attrs: 'data-feed="next"' })}
          <span class="muted sm grow" id="feed-daylabel"></span>
          ${btn("Volcar al archivo", { variant: "ghost", size: "sm", attrs: 'data-feed="archive" hidden' })}
          ${btn("Copiar para Teams", { variant: "primary", size: "sm", icon: "copy", attrs: 'data-feed="copy"' })}
        </div>
        <div id="feed-preview"></div>` })}
      ${panel({ title: "Logging off de hoy", cls: "feed-panel", actions: `<span id="feed-lnote"></span>`, body: `
        <div class="feed-bar">
          <span class="muted sm grow" id="feed-lsrc"></span>
          ${btn("Copiar Markdown", { variant: "ghost", size: "sm", attrs: 'data-feed="copy-lmd"' })}
          ${btn("Copiar para Teams", { variant: "primary", size: "sm", icon: "copy", attrs: 'data-feed="copy-l"' })}
        </div>
        <div id="feed-lpreview"></div>` })}
    </div>`;
  };

  const setDis = (name, on) => { const b = q(`[data-feed="${name}"]`); if (b) b.disabled = !on; };

  function paintDay() {
    const d = st.dayData, b = commitButtons(d, st.today);
    q("#feed-date").value = st.day || "";
    q("#feed-date").max = st.today || "";
    q("#feed-daylabel").textContent = dayLabel(st.day, st.today);
    q("#feed-count").innerHTML = d ? chip(d.count > 0 ? "brand" : "neutral", countLabel(d.count)) : "";
    setDis("copy", b.copy); setDis("next", b.next);
    const arch = q('[data-feed="archive"]');
    arch.hidden = !(d && d.source === "buffer"); arch.disabled = !b.archive;
    const box = q("#feed-preview"), sig = `${st.day}|${d ? d.html : ""}`;
    if (box.dataset.sig === sig) return; // sin cambios: no se repinta, el scroll queda
    box.dataset.sig = sig;
    box.innerHTML = d && d.count > 0 ? `<div class="md feed-md">${d.html}</div>` : empty("list", "Sin commits este día", "Elegí otro día con las flechas o el calendario.");
  }

  function paintLogoff() {
    const l = st.logoff, b = logoffButtons(l), note = logoffNote(l);
    setDis("copy-l", b.copy); setDis("copy-lmd", b.copyMd);
    q("#feed-lnote").innerHTML = note ? chip("warning", note) : "";
    q("#feed-lsrc").textContent = l && l.exists && l.updatedAt ? `Guardado ${new Date(l.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
    const box = q("#feed-lpreview"), sig = `${l && l.exists ? "1" : "0"}|${l && l.exists ? l.html : ""}`;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = l && l.exists ? `<div class="md feed-md">${l.html}</div>` : empty("inbox", "Todavía no hay Logging off hoy", "Se carga con <code>node scripts/feed/logoff.mjs --file archivo.md</code>.");
  }

  const fetchDay = latestOnly((date) => api("GET", `/api/feed/day?date=${encodeURIComponent(date)}`));
  async function loadDay(date) {
    st.day = date;
    const data = await fetchDay(date);
    if (data === latestOnly.STALE || !main.isConnected) return; // llegó otra más nueva: esa pinta
    st.dayData = data;
    paintDay();
  }

  async function refresh(first = false) {
    if (st.busy) return;
    st.busy = true;
    try {
      st.status = await api("GET", "/api/feed/status");
      if (!st.status.enabled) { off(); st.shown = false; return; }
      if (!st.shown) { shell(); st.shown = true; }
      st.today = st.status.today;
      const [days, logoff] = await Promise.all([api("GET", "/api/feed/days"), api("GET", "/api/feed/logoff")]);
      st.days = [...(days.days || [])].sort();
      st.logoff = logoff;
      if (!st.day) st.day = [...st.days].reverse().find((d) => d <= st.today) || st.today;
      paintLogoff();
      await loadDay(st.day);
    } catch (e) {
      if (first) { q("#feed-body").innerHTML = panel({ body: empty("alert", "No se pudo cargar el feed", esc(e.message)) }); st.shown = false; }
    } finally { st.busy = false; }
  }

  async function doCopy(data, rich) {
    try {
      const how = await copyForTeams(data, rich);
      toast(!rich ? "Markdown copiado" : how === "text" ? "Copiado como texto plano" : "Copiado, pegalo en Teams");
    } catch (e) { toast(`No se pudo copiar: ${e.message}`, "danger"); }
  }

  async function archive() {
    if (!st.dayData || st.dayData.source !== "buffer") return;
    if (!window.confirm(`¿Volcar el ${st.day} al archivo y sacarlo del buffer?`)) return;
    try {
      const res = await api("POST", "/api/feed/archive", { date: st.day });
      toast(`Volcado: ${res.archived} commits al archivo`);
      await refresh();
    } catch (e) { toast(`No se pudo volcar: ${e.message}`, "danger"); }
  }

  const go = (date) => loadDay(date).catch((x) => toast(x.message, "danger"));
  main.addEventListener("click", (e) => {
    const b = e.target.closest("[data-feed]");
    if (!b || b.disabled) return;
    const a = b.dataset.feed;
    if (a === "prev") go(shiftDay(st.day, -1));
    else if (a === "next") go(shiftDay(st.day, 1));
    else if (a === "copy") doCopy(st.dayData, true);
    else if (a === "archive") archive();
    else if (a === "copy-l") doCopy(st.logoff, true);
    else if (a === "copy-lmd") doCopy(st.logoff, false);
  });
  main.addEventListener("change", (e) => {
    if (e.target.id === "feed-date" && e.target.value) go(e.target.value);
  });

  refresh(true);
  st.timer = setInterval(() => {
    if (!main.isConnected) { clearInterval(st.timer); return; }
    if (typeof document !== "undefined" && document.hidden) return;
    refresh();
  }, REFRESH_MS);
}
