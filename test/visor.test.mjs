import { test } from "node:test";
import assert from "node:assert/strict";
import { ZOOMS, stepIndex, zoomStep, zoomLabel, orderViewerItems, viewerReduce, viewerWho } from "../public/visor.js";

test("zoom: los pasos son 50, 75, 100, 150, 200 y 300 %", () => {
  assert.deepEqual(ZOOMS, [0.5, 0.75, 1, 1.5, 2, 3]);
});

test("zoomStep: + sube y - baja un paso, sin pasarse de los extremos; un valor intermedio salta al paso vecino", () => {
  assert.equal(zoomStep(1, 1), 1.5);
  assert.equal(zoomStep(1.5, 1), 2);
  assert.equal(zoomStep(3, 1), 3, "tope en 300 %");
  assert.equal(zoomStep(1, -1), 0.75);
  assert.equal(zoomStep(0.5, -1), 0.5, "piso en 50 %");
  assert.equal(zoomStep(1.2, 1), 1.5);
  assert.equal(zoomStep(1.2, -1), 1);
});

test("zoomLabel: Ajustar en 100 %, el porcentaje en el resto", () => {
  assert.equal(zoomLabel(1), "Ajustar");
  assert.equal(zoomLabel(0.5), "50 %");
  assert.equal(zoomLabel(0.75), "75 %");
  assert.equal(zoomLabel(3), "300 %");
});

test("stepIndex: ← → son circulares", () => {
  assert.equal(stepIndex(0, 1, 5), 1);
  assert.equal(stepIndex(4, 1, 5), 0, "después de la última va la primera");
  assert.equal(stepIndex(0, -1, 5), 4, "antes de la primera va la última");
  assert.equal(stepIndex(2, -1, 5), 1);
  assert.equal(stepIndex(0, 1, 1), 0, "con una sola no se mueve");
  assert.equal(stepIndex(0, 1, 0), 0);
});

test("orderViewerItems: primero las de la conversación en orden y al final las de la bandeja, marcadas como sin mandar", () => {
  const sent = [{ url: "/a", name: "a" }, { url: "/b", name: "b" }];
  const tray = [{ url: "blob:1", name: "c" }];
  const all = orderViewerItems(sent, tray);
  assert.deepEqual(all.map((x) => x.name), ["a", "b", "c"]);
  assert.deepEqual(all.map((x) => Boolean(x.pending)), [false, false, true]);
  assert.deepEqual(orderViewerItems(undefined, undefined), []);
  assert.equal(sent[0].pending, undefined, "no modifica lo que recibe");
});

test("viewerReduce: teclado del visor (flechas, + y -, 0 y Esc)", () => {
  const s0 = { i: 0, n: 3, zoom: 1, close: false };
  assert.deepEqual(viewerReduce(s0, "ArrowRight"), { i: 1, n: 3, zoom: 1, close: false });
  assert.equal(viewerReduce(s0, "ArrowLeft").i, 2, "circular");
  assert.equal(viewerReduce({ ...s0, i: 2 }, "ArrowRight").i, 0, "circular");
  assert.equal(viewerReduce(s0, "ArrowRight").zoom, 1);
  assert.equal(viewerReduce({ ...s0, zoom: 2 }, "ArrowRight").zoom, 1, "al pasar a otra vuelve a ajustar");
  assert.equal(viewerReduce(s0, "+").zoom, 1.5);
  assert.equal(viewerReduce(s0, "=").zoom, 1.5);
  assert.equal(viewerReduce(s0, "-").zoom, 0.75);
  assert.equal(viewerReduce({ ...s0, zoom: 3 }, "0").zoom, 1);
  assert.equal(viewerReduce(s0, "Escape").close, true);
  assert.deepEqual(viewerReduce(s0, "x"), s0, "otras teclas no hacen nada");
  assert.deepEqual(viewerReduce({ i: 0, n: 1, zoom: 1, close: false }, "ArrowRight").i, 0, "con una sola imagen las flechas no mueven");
});

test("viewerWho: quién la mandó, como lo dice la cabecera del visor", () => {
  assert.equal(viewerWho({ who: "user" }), "La mandaste vos");
  assert.equal(viewerWho({ who: "assistant" }), "La mandó el asistente");
  assert.equal(viewerWho({ who: "user", pending: true }), "Pegada recién · sin mandar");
  assert.equal(viewerWho({}), "");
});
