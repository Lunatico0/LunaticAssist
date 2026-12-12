// Feed: solo lectura y copia (commits del día y Logging off de hoy, listos para Teams).
// Lo puro va arriba y se testea en Node; mountFeed arma la vista con los helpers de app.js inyectados.
// Todo texto que viene de la API se escapa al pintarlo. `md` es el markdown exacto a copiar: no se rearma.
const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const REFRESH_MS = 60000;
const COPIED_MS = 2500;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n) => String(n).padStart(2, "0");
const toUtc = (iso) => new Date(`${iso}T00:00:00Z`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const sizeOf = (x) => (Array.isArray(x) ? x.length : Number(x) || 0);
const ymOf = (iso) => iso.slice(0, 7);
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addDays = (iso, n) => { const d = toUtc(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isWeekend = (iso) => { const w = toUtc(iso).getUTCDay(); return w === 0 || w === 6; };

/** Nivel de la marca del calendario: 0 nada, 1 de 1 a 4, 2 de 5 a 9, 3 de 10 o más. */
export function markLevel(n) {
  return n >= 10 ? 3 : n >= 5 ? 2 : n >= 1 ? 1 : 0;
}

/** Celdas del mes "AAAA-MM", lunes primero, con huecos iniciales (blank). Apagados: sábado, domingo y futuro. */
export function monthCells(ym, today, counts, selected) {
  const [y, m] = ym.split("-").map(Number);
  const lead = (toUtc(`${ym}-01`).getUTCDay() + 6) % 7;
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push({ n: "", key: "", blank: true, off: true, weekend: false, future: false, today: false, sel: false, lvl: 0, aria: "" });
  const mes = cap(MESES[m - 1]);
  for (let n = 1; n <= daysIn(y, m); n++) {
    const key = `${ym}-${pad(n)}`;
    const weekend = isWeekend(key), future = key > today, off = weekend || future;
    const c = Number((counts || {})[key]) || 0;
    const aria = `${n} de ${mes}, ${off ? (weekend ? "fin de semana" : "todavía no llegó") : c ? plural(c, "commit", "commits") : "sin commits"}`;
    cells.push({ n, key, blank: false, off, weekend, future, today: key === today, sel: key === selected, lvl: off ? 0 : markLevel(c), aria });
  }
  return cells;
}

/** Mes anterior o siguiente ("AAAA-MM"); nunca pasa del mes de hoy. */
export function shiftMonth(ym, delta, today) {
  const [y, m] = ym.split("-").map(Number);
  const [ty, tm] = ymOf(today).split("-").map(Number);
  const idx = Math.min(y * 12 + (m - 1) + delta, ty * 12 + (tm - 1));
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

/**
 * Teclado del calendario. Flechas: ±1 día y ±7; Re Pág y Av Pág: mes anterior y siguiente con el mismo
 * número de día (acotado al largo del mes); Inicio: hoy. Un destino futuro se acota a hoy (no devuelve null).
 * Devuelve la fecha nueva o null si la tecla no aplica.
 */
export function calNav(key, today, focusKey) {
  let out;
  if (key === "Home") out = today;
  else if (key === "ArrowLeft") out = addDays(focusKey, -1);
  else if (key === "ArrowRight") out = addDays(focusKey, 1);
  else if (key === "ArrowUp") out = addDays(focusKey, -7);
  else if (key === "ArrowDown") out = addDays(focusKey, 7);
  else if (key === "PageUp" || key === "PageDown") {
    const [y, m, d] = focusKey.split("-").map(Number);
    const idx = y * 12 + (m - 1) + (key === "PageUp" ? -1 : 1);
    const ny = Math.floor(idx / 12), nm = (idx % 12) + 1;
    out = `${ny}-${pad(nm)}-${pad(Math.min(d, daysIn(ny, nm)))}`;
  } else return null;
  return out > today ? today : out;
}

/** Texto de un día de "Últimos días": { label: "Viernes 11/12 · hoy", sub: "4 commits · 4 proyectos" }. */
export function recentItem({ date, count, projects }, today) {
  const d = toUtc(date);
  const label = `${DIAS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}${date === today ? " · hoy" : ""}`;
  const n = Number(count) || 0;
  return { label, sub: n ? `${plural(n, "commit", "commits")} · ${plural(sizeOf(projects), "proyecto", "proyectos")}` : "Sin commits" };
}

/** Encabezado del día elegido. `projects` puede ser la cantidad o la lista. */
export function dayHeader(date, today, count, projects) {
  const d = toUtc(date);
  const title = `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}${date.slice(0, 4) !== today.slice(0, 4) ? ` de ${date.slice(0, 4)}` : ""}`;
  const n = Number(count) || 0;
  const sub = n ? `${plural(n, "commit", "commits")} en ${plural(sizeOf(projects), "proyecto", "proyectos")} · ${date === today ? "se suman solos" : "guardados"}` : "Sin commits";
  return { title, sub };
}

const slug = (name) => `p-${String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

/** Chips de salto, uno por proyecto: nombre, cantidad de commits e id del h2 de la vista previa. */
export function jumpList(groups) {
  return (groups || []).map((g) => ({ name: g.project, n: (g.commits || []).length, id: slug(g.project) }));
}

/** Las líneas del markdown como tipos de la vista previa. Vacías se ignoran; los h2 llevan id si withIds. */
export function parseLines(md, withIds) {
  const out = [];
  for (const ln of String(md || "").split("\n")) {
    if (!ln.trim()) continue;
    let m;
    if ((m = /^####\s+(.*)$/.exec(ln))) out.push({ k: "h4", t: m[1], id: "" });
    else if ((m = /^###\s+(.*)$/.exec(ln))) out.push({ k: "h3", t: m[1], id: "" });
    else if ((m = /^##\s+(.*)$/.exec(ln))) out.push({ k: "h2", t: m[1], id: withIds ? slug(m[1]) : "" });
    else if ((m = /^#\s+(.*)$/.exec(ln))) out.push({ k: "h1", t: m[1], id: "" });
    else if ((m = /^\s{2,}[-*]\s+(.*)$/.exec(ln))) out.push({ k: "li2", t: m[1], id: "" });
    else if ((m = /^[-*]\s+(.*)$/.exec(ln))) out.push({ k: "li", t: m[1], id: "" });
    else out.push({ k: "p", t: ln.trim(), id: "" });
  }
  return out;
}

const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Texto escapado con `code` y **negrita** inline. */
export function inlineHtml(s) {
  let out = "", last = 0, m;
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  const text = String(s);
  while ((m = re.exec(text))) {
    out += escHtml(text.slice(last, m.index));
    out += m[1] !== undefined ? `<code>${escHtml(m[1])}</code>` : `<strong>${escHtml(m[2])}</strong>`;
    last = m.index + m[0].length;
  }
  return out + escHtml(text.slice(last));
}

/** HTML para "Copiar para Teams": h1 a h4, listas, y las sub-listas anidadas dentro del li padre. Cierra todo. */
export function mdToHtml(md) {
  let out = "", st = 0; // 0 sin lista, 1 lista abierta con un li abierto, 2 sub-lista abierta dentro de ese li
  const closeAll = () => { if (st === 2) out += "</ul></li></ul>"; else if (st === 1) out += "</li></ul>"; st = 0; };
  for (const l of parseLines(md, false)) {
    const sub = l.k === "li2" && st > 0;
    if (l.k === "li" || (l.k === "li2" && !sub)) {
      if (st === 2) out += "</ul></li>"; else if (st === 1) out += "</li>"; else out += "<ul>";
      out += `<li>${inlineHtml(l.t)}`;
      st = 1;
    } else if (sub) {
      if (st === 1) { out += "<ul>"; st = 2; }
      out += `<li>${inlineHtml(l.t)}</li>`;
    } else {
      closeAll();
      const tag = { h1: "h1", h2: "h2", h3: "h3", h4: "h4" }[l.k] || "p";
      out += `<${tag}>${inlineHtml(l.t)}</${tag}>`;
    }
  }
  closeAll();
  return out;
}

const hhmm = (iso) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : "";
};

/** Chip, tono, bajada y botones del Logging off según su estado. */
export function logoffView(data) {
  const state = data && data.state;
  if (state === "armando") {
    return { state, chip: `En armado · ${plural(Number(data.points) || 0, "punto", "puntos")}`, tone: "warning", sub: "Puntos sueltos de las sesiones. Al cierre, tu asistente arma el final.", canCopy: true };
  }
  if (state === "final") {
    const t = hhmm(data.finalAt);
    return { state, chip: t ? `Final · ${t}` : "Final", tone: "success", sub: "Pulido por tu asistente al cierre", canCopy: true };
  }
  if (state === "viejo") {
    const t = hhmm(data.finalAt);
    return { state, chip: "Final viejo", tone: "warning", sub: `Pulido ${t ? `a las ${t}` : "al cierre"}, con puntos nuevos después`, canCopy: true };
  }
  return { state: "vacio", chip: "Vacío", tone: "neutral", sub: "Se va armando solo con cada cambio terminado", canCopy: false };
}

/** Aviso del final viejo. */
export function staleText(data) {
  const t = hhmm(data && data.finalAt), n = ((data && data.after) || []).length;
  const when = t ? `Después de las ${t}` : "Después del final";
  const what = n ? (n === 1 ? "se sumó 1 punto que no está" : `se sumaron ${n} puntos que no están`) : "cambiaron puntos que no están";
  return `El final quedó viejo. ${when} ${what} en el texto. Pedile a tu asistente que lo vuelva a pulir, o copialo así.`;
}

/** Qué muestra el centro: el estado vacío (sin botones ni chips) o los commits con sus chips de salto. */
export function dayBody(data) {
  if (!data || !(data.count > 0)) return { empty: true, title: "Ese día no hubo commits", text: "No hay nada para copiar.", canCopy: false, jump: [] };
  return { empty: false, canCopy: true, jump: jumpList(data.groups) };
}

/** Texto del estado apagado: el switch de Ajustes manda; si está prendido pero falta la carpeta, se pide configurarla. */
export function feedOffInfo(status) {
  if (status && status.on === false) return { title: "El feed de commits está apagado", text: "Prendelo en Ajustes > Asistente." };
  return { title: "El feed está apagado", text: "Falta configurar la carpeta del feed (<code>profile.feed.dir</code>, o la variable <code>ASISTENTE_FEED_DIR</code>)." };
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

// ---------- vista ----------

export function mountFeed(main, deps) {
  const { api, esc, icon, empty, skeleton, chip, toast, panel } = deps;
  const st = {
    status: null, today: "", month: "", selected: "", focusKey: "", counts: {}, recent: [], day: null, logoff: null,
    sig: {}, timers: {}, built: false, busy: false, fallback: null,
  };
  document.body.dataset.fit = "1";
  const q = (sel) => main.querySelector(sel);

  main.innerHTML = `<div class="fd-body"><section class="lg-glass fd-col fd-center" aria-busy="true"><div class="fd-pad">${skeleton(4)}</div></section></div>`;

  // ---- esqueleto ----
  const emptyBox = (ic, title, text) => `<div class="fd-empty"><span class="fd-empty-ic">${icon(ic)}</span><span class="strong fd-empty-t">${esc(title)}</span><span class="fd-empty-x">${esc(text)}</span></div>`;
  const copyRow = (which) => `<div class="fd-copyrow"><span class="fd-copied" role="status" data-copied="${which}" hidden>✓ Copiado</span><span class="fd-btns" data-btns="${which}"></span></div>`;
  const btnsHtml = (which) => `<button type="button" class="lg-btn lg-btn-ghost" data-size="sm" data-copy="${which}:md"><span>Copiar Markdown</span></button><button type="button" class="lg-btn lg-btn-primary" data-copy="${which}:rich"><span>Copiar para Teams</span></button>`;

  function build() {
    main.innerHTML = `<div class="fd-body">
      <aside class="lg-glass fd-col fd-days" aria-label="Días">
        <div class="fd-days-head"><h1 class="ptitle">Feed</h1><p class="xs muted fd-tag">Tus commits, listos para Teams</p></div>
        <div class="fd-cal">
          <div class="fd-calh">
            <button type="button" class="fd-nav" data-month="-1" aria-label="Mes anterior">${icon("chevronLeft", 16)}</button>
            <span class="fd-m" id="fd-month" aria-live="polite"></span>
            <button type="button" class="fd-nav" data-month="1" aria-label="Mes siguiente">${icon("chevronRight", 16)}</button>
          </div>
          <div class="fd-grid7" role="group" id="fd-wd-grid">
            <span class="fd-wd" aria-hidden="true">L</span><span class="fd-wd" aria-hidden="true">M</span><span class="fd-wd" aria-hidden="true">M</span><span class="fd-wd" aria-hidden="true">J</span><span class="fd-wd" aria-hidden="true">V</span><span class="fd-wd" aria-hidden="true">S</span><span class="fd-wd" aria-hidden="true">D</span>
            <span class="fd-cells" id="fd-cells"></span>
          </div>
          <div class="fd-legend xs muted"><span>Más marca, más commits</span><button type="button" class="fd-more" data-today>Ir a hoy</button></div>
        </div>
        <div class="fd-sc fd-recent">
          <p class="eyebrow fd-eyebrow">Últimos días</p>
          <div id="fd-recent" class="fd-recent-list"></div>
          <p class="xs muted fd-note">Los commits se guardan para siempre: elegí cualquier día en el calendario. Sábados y domingos no hay feed.</p>
        </div>
      </aside>
      <section class="lg-glass fd-col fd-center" aria-labelledby="fd-feed-h">
        <div class="fd-ph">
          <div class="fd-ph-t"><h2 id="fd-feed-h"></h2><span class="xs muted" id="fd-feed-sub"></span></div>
          ${copyRow("feed")}
        </div>
        <nav class="fd-jump" id="fd-jump" aria-label="Ir a un proyecto" hidden></nav>
        <div class="fd-sc fd-pv" id="fd-pv"></div>
      </section>
      <section class="lg-glass fd-col fd-right" aria-labelledby="fd-lo-h">
        <div class="fd-ph">
          <div class="fd-ph-t"><h2 id="fd-lo-h" class="fd-nowrap">Logging off de hoy</h2><span class="fd-lo-line" id="fd-lo-line"></span></div>
          ${copyRow("lo")}
        </div>
        <div class="fd-sc fd-pv" id="fd-lo"></div>
      </section>
    </div>`;
    st.sig = {};
    st.built = true;
  }

  // Repinta una zona solo si cambió su firma; devuelve true si la pintó.
  const paintIf = (name, sig, el, html) => {
    if (st.sig[name] === sig) return false;
    st.sig[name] = sig;
    const keep = el.contains(document.activeElement) ? document.activeElement.dataset.key || document.activeElement.dataset.date : null;
    el.innerHTML = html;
    if (keep) { const b = el.querySelector(`[data-key="${keep}"],[data-date="${keep}"]`); if (b) b.focus({ preventScroll: true }); }
    return true;
  };

  function paintCal() {
    const month = st.month, counts = st.counts[month] || {};
    const [y, m] = month.split("-").map(Number);
    const cells = monthCells(month, st.today, counts, st.selected);
    const inMonth = (k) => k && ymOf(k) === month && !cells.find((c) => c.key === k).blank;
    const roving = inMonth(st.focusKey) ? st.focusKey : inMonth(st.selected) ? st.selected : inMonth(st.today) ? st.today : cells.find((c) => !c.blank).key;
    const label = `${cap(MESES[m - 1])} ${y}`;
    q("#fd-month").textContent = label;
    q("#fd-wd-grid").setAttribute("aria-label", label);
    q('[data-month="1"]').disabled = month >= ymOf(st.today);
    const html = cells.map((c) => c.blank
      ? `<span class="fd-cd" data-blank="true" aria-hidden="true"></span>`
      : `<button type="button" class="fd-cd" data-key="${c.key}" aria-pressed="${c.sel}" aria-label="${esc(c.aria)}" data-off="${c.off}"${c.off ? ' aria-disabled="true"' : ""} data-today="${c.today}" data-lvl="${c.lvl}" tabindex="${c.key === roving ? 0 : -1}">${c.n}<i aria-hidden="true"></i></button>`).join("");
    paintIf("cal", JSON.stringify([month, st.selected, roving, st.today, counts]), q("#fd-cells"), html);
  }

  function paintRecent() {
    const html = st.recent.map((d) => { const it = recentItem(d, st.today); return `<button type="button" class="fd-dayi" data-date="${d.date}" aria-current="${d.date === st.selected}"><span class="sm strong">${esc(it.label)}</span><span class="xs muted">${esc(it.sub)}</span></button>`; }).join("");
    paintIf("recent", JSON.stringify([st.recent, st.selected, st.today]), q("#fd-recent"), html);
  }

  const previewHtml = (md, withIds, label) => `<div class="fd-pvwrap"><div class="fd-tm-card" aria-label="${esc(label)}">${parseLines(md, withIds).map((l) => `<div class="fd-tl" data-k="${l.k}"${l.id ? ` id="${esc(l.id)}"` : ""}>${inlineHtml(l.t)}</div>`).join("")}</div></div>`;

  function paintBtns(which, can) {
    const box = q(`[data-btns="${which}"]`);
    const sig = `btn-${which}`;
    if (st.sig[sig] === can) return;
    st.sig[sig] = can;
    box.innerHTML = can ? btnsHtml(which) : "";
  }

  function paintDay() {
    const d = st.day;
    if (!d) return;
    const body = dayBody(d);
    const head = dayHeader(d.date, st.today, d.count, (d.groups || []).length);
    q("#fd-feed-h").textContent = head.title;
    q("#fd-feed-sub").textContent = head.sub;
    paintBtns("feed", body.canCopy);
    const jump = q("#fd-jump");
    jump.hidden = body.empty;
    paintIf("jump", JSON.stringify(body.jump), jump, body.jump.map((j) => `<button type="button" class="lg-chip fd-chip" data-tone="neutral" data-jump="${esc(j.id)}">${esc(j.name)} · ${j.n}</button>`).join(""));
    const html = body.empty ? emptyBox("inbox", body.title, body.text) : previewHtml(d.md, true, "Vista previa de los commits en Teams");
    paintIf("pv", `${d.date}|${d.md}`, q("#fd-pv"), html);
  }

  function paintLogoff() {
    const l = st.logoff;
    if (!l) return;
    const v = logoffView(l);
    q("#fd-lo-line").innerHTML = `${chip(v.tone, v.chip)}<span class="xs muted ellipsis">${esc(v.sub)}</span>`;
    paintBtns("lo", v.canCopy);
    let html;
    if (v.state === "vacio") html = emptyBox("clock", "Todavía no hay nada hoy", "Cada cambio que tus sesiones terminan suma un punto acá. Al cierre, tu asistente los junta en el final.");
    else {
      const stale = v.state === "viejo";
      const after = stale ? (l.after || []) : [];
      html = `${stale ? `<div class="fd-stale" role="status">${icon("alert", 16)}<span><strong>El final quedó viejo.</strong> ${esc(staleText(l).replace(/^El final quedó viejo\. /, ""))}</span></div>` : ""}${previewHtml(l.md, false, "Vista previa del Logging off en Teams")}${after.length ? `<div class="fd-after"><strong>Sumados después del final</strong><ul>${after.map((a) => `<li>${esc(a.project)} · ${esc(a.text)}</li>`).join("")}</ul></div>` : ""}`;
    }
    paintIf("lo", JSON.stringify([l.state, l.md, l.after, l.finalAt]), q("#fd-lo"), html);
  }

  function paintOff() {
    const i = feedOffInfo(st.status);
    st.built = false;
    main.innerHTML = `<div class="fd-body fd-off">${panel({ body: empty("inbox", i.title, i.text, i.title.includes("commits") ? `<a class="lg-btn lg-btn-glass" data-size="sm" href="#/ajustes"><span>Abrir Ajustes</span></a>` : "") })}</div>`;
  }

  // ---- datos ----
  const fetchDay = latestOnly((date) => api("GET", `/api/feed/day?date=${encodeURIComponent(date)}`));
  async function loadDay(date) {
    const data = await fetchDay(date);
    if (data === latestOnly.STALE || !main.isConnected || date !== st.selected) return;
    st.day = data;
    paintDay();
  }

  async function loadMonth(ym, force) {
    if (st.counts[ym] && !force) return;
    try { st.counts[ym] = (await api("GET", `/api/feed/month?ym=${ym}`)) || {}; } catch { st.counts[ym] = st.counts[ym] || {}; }
    if (main.isConnected && st.built && ym === st.month) paintCal();
  }

  async function refresh(first) {
    if (st.busy) return;
    st.busy = true;
    try {
      st.status = await api("GET", "/api/feed/status");
      if (!main.isConnected) return;
      if (!st.status.enabled) { paintOff(); return; }
      st.today = st.status.today;
      const [recent, logoff] = await Promise.all([api("GET", "/api/feed/recent?n=6"), api("GET", "/api/feed/logoff")]);
      if (!main.isConnected) return;
      st.recent = recent.days || [];
      st.logoff = logoff;
      if (!st.built) {
        build();
        st.selected = !isWeekend(st.today) ? st.today : (st.recent[0] && st.recent[0].date) || st.today;
        st.month = ymOf(st.selected);
        st.focusKey = st.selected;
      }
      paintCal(); paintRecent(); paintLogoff();
      const months = new Set([st.month, ymOf(st.today)]);
      await Promise.all([...months].map((ym) => loadMonth(ym, true)));
      await loadDay(st.selected);
    } catch (e) {
      if (first || !st.built) { st.built = false; main.innerHTML = `<div class="fd-body fd-off">${panel({ body: empty("alert", "No se pudo cargar el feed", esc(e.message)) })}</div>`; }
    } finally { st.busy = false; }
  }

  // ---- acciones ----
  function select(date) {
    st.selected = date; st.focusKey = date; st.month = ymOf(date);
    clearFallback();
    paintCal(); paintRecent();
    loadMonth(st.month);
    loadDay(date).catch((e) => toast(e.message, "danger"));
  }

  function goMonth(delta) {
    st.month = shiftMonth(st.month, delta, st.today);
    st.focusKey = "";
    paintCal();
    loadMonth(st.month);
  }

  function clearFallback() { if (st.fallback) { st.fallback.remove(); st.fallback = null; } }

  function showCopied(which) {
    const el = q(`[data-copied="${which}"]`);
    if (!el) return;
    el.hidden = false;
    clearTimeout(st.timers[which]);
    st.timers[which] = setTimeout(() => { el.hidden = true; }, COPIED_MS);
  }

  async function doCopy(which, rich) {
    const data = which === "feed" ? st.day : st.logoff;
    const md = (data && data.md) || "";
    if (!md) return;
    clearFallback();
    try {
      if (rich && typeof ClipboardItem !== "undefined" && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([mdToHtml(md)], { type: "text/html" }), "text/plain": new Blob([md], { type: "text/plain" }) })]);
        toast("Copiado con formato: pegalo en Teams");
      } else {
        await navigator.clipboard.writeText(md);
        toast(rich ? "Copiado como Markdown: este navegador no copia con formato" : "Markdown copiado");
      }
      showCopied(which);
    } catch (e) {
      toast(`No se pudo copiar (${(e && e.message) || "sin permiso"}). Copialo con Ctrl+C.`, "danger");
      const ta = document.createElement("textarea");
      ta.className = "fd-fallback"; ta.readOnly = true; ta.value = md; ta.setAttribute("aria-label", "Markdown para copiar con Ctrl+C");
      main.appendChild(ta);
      st.fallback = ta;
      ta.focus(); ta.select();
    }
  }

  function jumpTo(id) {
    const el = main.querySelector(`#${CSS.escape(id)}`);
    if (!el) return;
    const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
  }

  main.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t || !main.contains(t)) return;
    if (t.dataset.key) { if (t.dataset.off !== "true") select(t.dataset.key); return; }
    if (t.dataset.date) { select(t.dataset.date); return; }
    if (t.dataset.month) { if (!t.disabled) goMonth(Number(t.dataset.month)); return; }
    if (t.hasAttribute("data-today")) { select(st.today); return; }
    if (t.dataset.jump) { jumpTo(t.dataset.jump); return; }
    if (t.dataset.copy) { const [which, kind] = t.dataset.copy.split(":"); doCopy(which, kind === "rich"); }
  });

  main.addEventListener("keydown", (e) => {
    const t = e.target.closest && e.target.closest(".fd-cd[data-key]");
    if (!t || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = calNav(e.key, st.today, t.dataset.key);
    if (!to) return;
    e.preventDefault();
    st.focusKey = to;
    const ym = ymOf(to);
    if (ym !== st.month) { st.month = ym; loadMonth(ym); }
    paintCal();
    const b = q(`[data-key="${to}"]`);
    if (b) b.focus();
  });

  // ---- refrescos: evento del server y respaldo cada 60 s ----
  const stop = () => { window.removeEventListener("feed-change", onChange); clearInterval(st.timers.poll); };
  function onChange() {
    if (!main.isConnected) { stop(); return; }
    refresh();
  }
  window.addEventListener("feed-change", onChange);
  st.timers.poll = setInterval(() => {
    if (!main.isConnected) { stop(); return; }
    if (document.hidden) return;
    refresh();
  }, REFRESH_MS);

  refresh(true);
}
