import "./helpers/profile.mjs";
// Autoscroll del chat: la decisión pura (chatScrollPlan) vive en public/app.js, que no se puede
// importar en Node (toca el DOM al cargar). Se toma el texto de la función y se evalúa sola.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(path.join(ROOT, "public", "app.js"), "utf8");

function load() {
  const start = src.indexOf("function chatScrollPlan(");
  assert.ok(start >= 0, "public/app.js tiene chatScrollPlan");
  // El checkout en Windows trae public/app.js con CRLF (core.autocrlf): el cierre puede ser \n}\n o \r\n}\r\n.
  const close = /\r?\n}\r?\n/g;
  close.lastIndex = start;
  const m = close.exec(src);
  assert.ok(m, "chatScrollPlan tiene su llave de cierre");
  return new Function(`${src.slice(start, m.index + m[0].length)}; return chatScrollPlan;`)();
}

test("chatScrollPlan: al fondo si estabas cerca, si se fuerza, si no había chat o si cambió la conversación", () => {
  const plan = load();
  const near = { top: 900, near: true, convId: "c1", count: 4 };
  assert.equal(plan(near, { convId: "c1", count: 5, force: false }).bottom, true, "cerca del fondo");
  const far = { top: 120, near: false, convId: "c1", count: 4 };
  assert.equal(plan(far, { convId: "c1", count: 5, force: true }).bottom, true, "mandaste vos o abriste la conversación");
  assert.equal(plan(null, { convId: "c1", count: 5, force: false }).bottom, true, "recién entrás al chat");
  assert.equal(plan(far, { convId: "c2", count: 1, force: false }).bottom, true, "cambiaste de conversación");
  for (const r of [plan(near, { convId: "c1", count: 5 }), plan(null, { convId: "c1", count: 5 })]) assert.equal(r.added, 0);
});

test("chatScrollPlan: si subiste a leer, te deja donde estabas y cuenta los mensajes nuevos", () => {
  const plan = load();
  const far = { top: 120, near: false, convId: "c1", count: 4 };
  assert.deepEqual(plan(far, { convId: "c1", count: 6, force: false }), { bottom: false, top: 120, added: 2 });
  assert.deepEqual(plan(far, { convId: "c1", count: 4, force: false }), { bottom: false, top: 120, added: 0 }, "redibujo sin mensajes nuevos");
  assert.equal(plan(far, { convId: "c1", count: 3, force: false }).added, 0, "nunca negativo");
});

test("el umbral de cerca del fondo es 160 px y lo usan el redibujo y el streaming", () => {
  assert.match(src, /const NEAR_BOTTOM = 160;/);
  assert.ok(!/scrollHeight - msgs\.scrollTop - msgs\.clientHeight < 160/.test(src), "el streaming usa isNearBottom, no su propia cuenta");
  assert.match(src, /if \(isNearBottom\(msgs\) \|\| chatSticks\(msgs\)\) msgs\.scrollTop = msgs\.scrollHeight/);
});

test("keepChatBottom: al escribir, si estabas al fondo el scroll vuelve al fondo aunque el navegador lo haya recortado", () => {
  const start = src.indexOf("function keepChatBottom(");
  assert.ok(start >= 0, "public/app.js tiene keepChatBottom");
  const close = /\r?\n}\r?\n/g;
  close.lastIndex = start;
  const m = close.exec(src);
  const keep = new Function("isNearBottom", `${src.slice(start, m.index + m[0].length)}; return keepChatBottom;`)((e) => e.scrollHeight - e.scrollTop - e.clientHeight < 160);
  const el = { scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 };
  keep(el, () => { el.scrollTop = 1380; el.clientHeight = 560; el.scrollHeight = 2000; }); // el recorte lo dejó 60 px arriba
  assert.equal(el.scrollTop, 2000, "vuelve al fondo");
  const far = { scrollHeight: 4000, clientHeight: 600, scrollTop: 500 };
  keep(far, () => { far.clientHeight = 560; });
  assert.equal(far.scrollTop, 500, "leyendo arriba no se mueve (eso lo ajusta anchorChatBottom)");
  let ran = 0; keep(null, () => { ran++; });
  assert.equal(ran, 1, "sin chat igual corre el resize");
  assert.match(src, /const grow = \(\) => keepChatBottom\(msgs,/, "el autosize del cuadro pasa por keepChatBottom");
});

// anchorChatBottom: el cuadro y la bandeja crecen abajo y no tapan lo último que veías.
function loadAnchor() {
  const start = src.indexOf("function anchorChatBottom(");
  assert.ok(start >= 0, "public/app.js tiene anchorChatBottom");
  const close = /\r?\n}\r?\n/g;
  close.lastIndex = start;
  const m = close.exec(src);
  assert.ok(m, "anchorChatBottom tiene su llave de cierre");
  const body = src.slice(start, m.index + m[0].length);
  return new Function("ResizeObserver", "isNearBottom", `let chatAnchor = null; ${body}; return anchorChatBottom;`);
}
function fakeMsgs({ scrollHeight, clientHeight, scrollTop }) {
  const listeners = {};
  return { scrollHeight, clientHeight, scrollTop, addEventListener(t, f) { listeners[t] = f; }, fire(t) { listeners[t] && listeners[t](); } };
}
function setup(m) {
  let cb = null;
  class RO { constructor(f) { cb = f; } observe() {} disconnect() {} }
  const near = (e) => e.scrollHeight - e.scrollTop - e.clientHeight < 160;
  loadAnchor()(RO, near)(m);
  return { resize(h) { m.clientHeight = h; cb(); } };
}

test("anchorChatBottom: al fondo, achicar 120 px deja el scroll al fondo", () => {
  const m = fakeMsgs({ scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
  const t = setup(m);
  t.resize(480);
  assert.equal(m.scrollTop, 2000);
});

test("anchorChatBottom: leyendo más arriba, achicar 120 px suma 120 al scroll y agrandar resta", () => {
  const m = fakeMsgs({ scrollHeight: 4000, clientHeight: 600, scrollTop: 1000 });
  const t = setup(m);
  t.resize(480);
  assert.equal(m.scrollTop, 1120);
  t.resize(600);
  assert.equal(m.scrollTop, 1000);
});

test("anchorChatBottom: si el alto no cambia no toca el scroll; al subir a leer deja de seguir el fondo", () => {
  const m = fakeMsgs({ scrollHeight: 4000, clientHeight: 600, scrollTop: 3400 });
  const t = setup(m);
  t.resize(600);
  assert.equal(m.scrollTop, 3400);
  m.scrollTop = 500; m.fire("scroll");
  t.resize(500);
  assert.equal(m.scrollTop, 600);
});

// stickChatBottom: al mandar, el chat queda pegado al fondo aunque el contenido crezca después
// (imágenes lazy que cargan tras el redibujo), salvo que el usuario scrollee a mano.
function loadStick() {
  const start = src.indexOf("function stickChatBottom(");
  assert.ok(start >= 0, "public/app.js tiene stickChatBottom");
  const close = /\r?\n}\r?\n/g;
  close.lastIndex = start;
  const m = close.exec(src);
  assert.ok(m, "stickChatBottom tiene su llave de cierre");
  return new Function(`${src.slice(start, m.index + m[0].length)}; return stickChatBottom;`)();
}
function fakeStickMsgs(o) {
  const l = {};
  return { ...o, addEventListener(t, f) { (l[t] ||= []).push(f); }, fire(t) { (l[t] || []).forEach((f) => f()); } };
}

test("stickChatBottom: si después de enviar crece el contenido (carga una imagen), vuelve al fondo", () => {
  const stick = loadStick();
  const m = fakeStickMsgs({ scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
  stick(m);
  m.scrollHeight = 2190; // la imagen lazy cargó y empujó el contenido 190 px
  m.fire("load");
  assert.equal(m.scrollTop, 2190, "pegado al fondo otra vez");
});

test("stickChatBottom: si el usuario scrollea a mano (rueda, toque, teclas, barra) deja de seguir", () => {
  const stick = loadStick();
  for (const ev of ["wheel", "touchmove", "keydown", "pointerdown"]) {
    const m = fakeStickMsgs({ scrollHeight: 2000, clientHeight: 600, scrollTop: 1400 });
    stick(m);
    m.fire(ev);
    m.scrollTop = 800; m.scrollHeight = 2190;
    m.fire("load");
    assert.equal(m.scrollTop, 800, `${ev}: no lo arrastra al fondo`);
  }
});

test("las tarjetas de archivo, al hidratarse (tamaño o 'Ya no está'), repegan el chat al fondo si va pegado", () => {
  const start = src.indexOf("function hydrateFileCards(");
  assert.ok(start >= 0, "public/app.js tiene hydrateFileCards");
  const end = src.indexOf("function observeFileCards(", start);
  const body = src.slice(start, end);
  assert.match(body, /c\.closest\("#msgs"\)/, "busca el chat de la tarjeta");
  assert.match(body, /if \(msgs && chatSticks\(msgs\)\) msgs\.scrollTop = msgs\.scrollHeight/, "repega al fondo tras cambiar el texto");
  assert.ok(!/sz\.textContent = `\$\{fmtBytes\(j\.size\)\} · `; return;/.test(body), "ya no sale antes de repegar");
});

test("el redibujo y el streaming usan stickChatBottom", () => {
  assert.match(src, /chatStick = plan\.bottom \? stickChatBottom\(msgs\) : null/, "renderChat lo arma cuando baja al fondo");
  assert.match(src, /isNearBottom\(msgs\) \|\| chatSticks\(msgs\)/, "el streaming sigue al fondo mientras está pegado");
});
