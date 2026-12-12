// Visor de imágenes del chat: un diálogo modal con zoom, flechas, tira de miniaturas y acciones.
// Reemplaza al viejo installImageZoom. Lo usan todas las imágenes de la app: cualquier a[data-img-zoom].
// La lógica del teclado, el zoom y el orden de la tira es pura (la testea test/visor.test.mjs);
// el DOM va aparte, al final.

export const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3];

/** Paso de zoom: dir 1 sube y -1 baja un nivel de ZOOMS; un valor intermedio salta al vecino. */
export function zoomStep(z, dir) {
  if (dir > 0) return ZOOMS.find((x) => x > z + 1e-9) ?? ZOOMS[ZOOMS.length - 1];
  return [...ZOOMS].reverse().find((x) => x < z - 1e-9) ?? ZOOMS[0];
}

/** "Ajustar" cuando la imagen entra justa; si no, el porcentaje. */
export const zoomLabel = (z) => (Math.abs(z - 1) < 1e-9 ? "Ajustar" : `${Math.round(z * 100)} %`);

/** Siguiente o anterior, dando la vuelta: después de la última va la primera. */
export function stepIndex(i, dir, n) {
  if (!n || n < 2) return 0;
  return (((i + dir) % n) + n) % n;
}

/** La tira de abajo: lo de la conversación en orden y, al final, lo de la bandeja marcado como sin mandar. No toca lo que recibe. */
export function orderViewerItems(sent, tray) {
  return [...(sent || []).map((x) => ({ ...x, pending: false })), ...(tray || []).map((x) => ({ ...x, pending: true }))];
}

/** Quién la mandó, como lo dice la cabecera del visor. */
export function viewerWho(it) {
  if (!it) return "";
  if (it.pending) return "Pegada recién · sin mandar";
  if (it.who === "assistant") return "La mandó el asistente";
  if (it.who === "user") return "La mandaste vos";
  return "";
}

/** Teclado: estado {i, n, zoom, close} y tecla, a estado nuevo. Al pasar a otra imagen vuelve a ajustar. */
export function viewerReduce(s, key) {
  if (key === "Escape") return { ...s, close: true };
  if (key === "ArrowRight" || key === "ArrowLeft") {
    const i = stepIndex(s.i, key === "ArrowRight" ? 1 : -1, s.n);
    return i === s.i ? { ...s } : { ...s, i, zoom: 1 };
  }
  if (key === "+" || key === "=") return { ...s, zoom: zoomStep(s.zoom, 1) };
  if (key === "-" || key === "_") return { ...s, zoom: zoomStep(s.zoom, -1) };
  if (key === "0") return { ...s, zoom: 1 };
  return s;
}

// ---------- DOM ----------
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtSize = (n) => (typeof n !== "number" || !Number.isFinite(n) ? "" : n >= 1048576 ? `${(n / 1048576).toFixed(1).replace(".", ",")} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/**
 * Abre el visor sobre items[index]. Cada item: { url, name, who, ts, size, pending, path, ... }.
 * actions: { ask(item), remove(item), reveal(item), notify(texto, tono) }. Devuelve { close }.
 * Al cerrar, el foco vuelve a opener (la miniatura que lo abrió).
 */
export function openViewer(items, index, { doc = document, opener = null, actions = {} } = {}) {
  const list = items.slice();
  if (!list.length) return { close() {} };
  let st = { i: Math.max(0, Math.min(index || 0, list.length - 1)), n: list.length, zoom: 1, close: false };
  let panX = 0, panY = 0, drag = null;
  const root = doc.createElement("div");
  root.className = "viewer";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Visor de imágenes");
  root.innerHTML = `<div class="vw-top"><div class="vw-info"><div class="vw-name" data-vw="name"></div><div class="vw-sub" data-vw="sub"></div></div>
    <span class="vw-count" data-vw="count"></span>
    <div class="vw-zoom" role="group" aria-label="Zoom"><button type="button" class="vw-btn" data-vw-zoom="-1" aria-label="Alejar">&minus;</button><span class="vw-pct" data-vw="pct" aria-live="polite"></span><button type="button" class="vw-btn" data-vw-zoom="1" aria-label="Acercar">+</button></div>
    <div class="vw-actions" data-vw="actions"></div>
    <button type="button" class="vw-btn vw-x" data-vw-close aria-label="Cerrar el visor">&times;</button></div>
    <div class="vw-banner" data-vw="banner" hidden>Todavía no la mandaste</div>
    <div class="vw-main"><button type="button" class="vw-nav vw-prev" data-vw-step="-1" aria-label="Anterior">&lsaquo;</button><div class="vw-stage" data-vw="stage"><img class="vw-img" alt="" draggable="false" data-vw="img"></div><button type="button" class="vw-nav vw-next" data-vw-step="1" aria-label="Siguiente">&rsaquo;</button></div>
    <div class="vw-hint" data-vw="hint"></div>
    <div class="vw-strip" data-vw="strip" role="list" aria-label="Imágenes de la conversación"></div>`;
  const q = (k) => root.querySelector(`[data-vw="${k}"]`);
  const img = q("img"), stage = q("stage");
  const cur = () => list[st.i];

  const paint = () => {
    const it = cur();
    q("name").textContent = it.name || "Imagen";
    const dims = img.naturalWidth ? `${img.naturalWidth} × ${img.naturalHeight}` : "";
    q("sub").textContent = [viewerWho(it), it.time, dims, fmtSize(it.size)].filter(Boolean).join(" · ");
    q("count").textContent = list.length > 1 ? `${st.i + 1} de ${list.length}` : "";
    q("pct").textContent = zoomLabel(st.zoom);
    q("banner").hidden = !it.pending;
    img.src = it.url;
    img.alt = it.name || "Imagen";
    img.style.transform = st.zoom === 1 ? "" : `translate(${panX}px, ${panY}px) scale(${st.zoom})`;
    img.dataset.zoomed = st.zoom > 1 ? "1" : "";
    q("hint").textContent = st.zoom > 1 ? "Arrastrá para moverte · 0 para ajustar" : list.length > 1 ? "← → para pasar · + y - para el zoom · Esc para cerrar" : "+ y - para el zoom · Esc para cerrar";
    for (const b of root.querySelectorAll(".vw-nav")) b.hidden = list.length < 2;
    q("strip").hidden = list.length < 2;
    const acts = [];
    if (it.pending) { if (actions.remove) acts.push(["remove", "Quitar del mensaje"]); }
    else {
      if (actions.ask && it.askable) acts.push(["ask", "Preguntar sobre esta"]);
      acts.push(["copy", "Copiar"], ["download", "Descargar"]);
      if (actions.reveal && it.path) acts.push(["reveal", "Mostrar en la carpeta"]);
    }
    q("actions").innerHTML = acts.map(([k, t]) => `<button type="button" class="vw-act" data-vw-act="${k}">${t}</button>`).join("");
    q("strip").innerHTML = list.map((x, k) => `<button type="button" class="vw-th" role="listitem" data-vw-go="${k}"${k === st.i ? ' aria-current="true"' : ""} aria-label="${esc(x.name || "Imagen")}"><img src="${esc(x.url)}" alt="" loading="lazy">${x.pending ? '<span class="vw-tag">Sin mandar</span>' : ""}</button>`).join("");
  };
  const apply = (next) => {
    const moved = next.i !== st.i || next.zoom !== st.zoom;
    if (next.i !== st.i || next.zoom === 1) { panX = 0; panY = 0; }
    st = next;
    if (st.close) return close();
    if (moved) paint();
  };
  img.addEventListener("load", () => { q("sub").textContent = [viewerWho(cur()), cur().time, `${img.naturalWidth} × ${img.naturalHeight}`, fmtSize(cur().size)].filter(Boolean).join(" · "); });

  const copyImage = async () => {
    try {
      const blob = await (await fetch(cur().url)).blob();
      let png = blob;
      if (blob.type !== "image/png") {
        const bmp = await createImageBitmap(blob);
        const c = doc.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        png = await new Promise((res) => c.toBlob(res, "image/png"));
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      if (actions.notify) actions.notify("Imagen copiada", "success");
    } catch { if (actions.notify) actions.notify("No pude copiar la imagen", "danger"); }
  };
  const download = () => {
    const a = doc.createElement("a");
    a.href = cur().url; a.download = cur().name || "imagen";
    doc.body.appendChild(a); a.click(); a.remove();
  };

  const close = () => {
    doc.removeEventListener("keydown", onKey, true);
    root.remove();
    if (opener && opener.isConnected && opener.focus) opener.focus();
  };
  const onKey = (e) => {
    if (e.key === "Tab") {
      const f = [...root.querySelectorAll(FOCUSABLE)].filter((x) => !x.hidden && x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1], active = doc.activeElement;
      if (!root.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      return;
    }
    const next = viewerReduce(st, e.key);
    if (next === st) return;
    e.preventDefault(); e.stopPropagation();
    apply(next);
  };
  root.addEventListener("click", (e) => {
    const t = e.target;
    if (!t.closest) return;
    if (t.closest("[data-vw-close]") || t === root || t === stage || t.closest(".vw-main") === t) return close();
    const go = t.closest("[data-vw-go]");
    if (go) return apply({ ...st, i: +go.dataset.vwGo, zoom: 1 });
    const step = t.closest("[data-vw-step]");
    if (step) return apply(viewerReduce(st, +step.dataset.vwStep > 0 ? "ArrowRight" : "ArrowLeft"));
    const z = t.closest("[data-vw-zoom]");
    if (z) return apply({ ...st, zoom: zoomStep(st.zoom, +z.dataset.vwZoom) });
    const act = t.closest("[data-vw-act]");
    if (!act) return;
    const it = cur(), k = act.dataset.vwAct;
    if (k === "copy") copyImage();
    else if (k === "download") download();
    else if (k === "reveal") actions.reveal(it);
    else if (k === "ask") { close(); actions.ask(it); }
    else if (k === "remove") { actions.remove(it); close(); }
  });
  // Con zoom se arrastra para moverse.
  stage.addEventListener("pointerdown", (e) => { if (st.zoom <= 1) return; drag = { x: e.clientX - panX, y: e.clientY - panY }; stage.setPointerCapture && stage.setPointerCapture(e.pointerId); });
  stage.addEventListener("pointermove", (e) => { if (!drag) return; panX = e.clientX - drag.x; panY = e.clientY - drag.y; img.style.transform = `translate(${panX}px, ${panY}px) scale(${st.zoom})`; });
  for (const ev of ["pointerup", "pointercancel"]) stage.addEventListener(ev, () => { drag = null; });
  stage.addEventListener("wheel", (e) => { e.preventDefault(); apply({ ...st, zoom: zoomStep(st.zoom, e.deltaY < 0 ? 1 : -1) }); }, { passive: false });

  doc.addEventListener("keydown", onKey, true);
  doc.body.appendChild(root);
  paint();
  const x = root.querySelector("[data-vw-close]");
  if (x) x.focus();
  return { close, root };
}

/**
 * Un solo oyente en el documento (captura): un clic en cualquier a[data-img-zoom] abre el visor.
 * options.collect() devuelve las imágenes de la conversación y de la bandeja ({ sent, tray }); si la miniatura
 * no está ahí (Vista, sesiones) se abre sola. options.actions son las acciones del visor.
 */
export function installViewer(doc = document, options = {}) {
  const onClick = (e) => {
    const a = e.target && e.target.closest && e.target.closest("[data-img-zoom]");
    if (!a) return;
    e.preventDefault(); e.stopPropagation();
    const url = a.getAttribute("href");
    const fig = a.closest && a.closest("figure");
    const cap = fig && fig.querySelector && fig.querySelector("figcaption");
    const { sent = [], tray = [] } = (options.collect && options.collect()) || {};
    const all = orderViewerItems(sent, tray);
    let i = all.findIndex((x) => x.url === url);
    if (i < 0) { all.length = 0; all.push({ url, name: (cap && cap.textContent) || "Imagen" }); i = 0; }
    openViewer(all, i, { doc, opener: a, actions: options.actions || {} });
  };
  doc.addEventListener("click", onClick, true);
  return onClick;
}
