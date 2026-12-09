// Marcador de actividad del navegador: cada interacción con la UI le avisa al server que Patricio
// "leyó" (POST /api/deck/read), con un tope de una vez cada 3 s. Puro: el reloj y el post se inyectan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createActivityMarker, DECK_READ_EVERY_MS } from "../public/deckread.js";

test("la primera actividad postea en el acto", () => {
  let t = 1000, posts = 0;
  const m = createActivityMarker({ post: () => { posts++; }, now: () => t });
  m.activity();
  assert.equal(posts, 1);
});

test("la actividad dentro de la ventana de 3000 ms se ignora; pasada la ventana vuelve a postear", () => {
  let t = 1000, posts = 0;
  const m = createActivityMarker({ post: () => { posts++; }, now: () => t });
  assert.equal(DECK_READ_EVERY_MS, 3000);
  m.activity();
  t += 10; m.activity();
  t += 1500; m.activity();
  t += 1489; m.activity();
  assert.equal(posts, 1, "2999 ms desde el primero");
  t += 1; m.activity();
  assert.equal(posts, 2, "justo a los 3000 ms");
  t += 100; m.activity();
  assert.equal(posts, 2, "la ventana se cuenta desde el último post");
});

test("un post que falla no rompe la actividad", () => {
  let t = 0;
  const m = createActivityMarker({ post: () => { throw new Error("sin red"); }, now: () => t });
  assert.doesNotThrow(() => m.activity());
  t += 3000;
  assert.doesNotThrow(() => m.activity());
});
