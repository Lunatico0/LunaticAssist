// Marcador de actividad: cualquier interacción con la UI (foco, scroll, clic, tecla) le avisa al server
// que Patricio "leyó" (POST /api/deck/read, que mueve el marcador del deck). Puro y sin imports: lo usa
// app.js en el navegador y los tests en Node, con post y now inyectados.
export const DECK_READ_EVERY_MS = 3000;

/**
 * Devuelve { activity }. activity() llama a post() como mucho una vez cada DECK_READ_EVERY_MS: la primera
 * actividad postea en el acto y las que caen dentro de la ventana se ignoran. Un post que falla no rompe nada.
 */
export function createActivityMarker({ post, now = Date.now }) {
  let last = null;
  return {
    activity() {
      const t = now();
      if (last !== null && t - last < DECK_READ_EVERY_MS) return;
      last = t;
      try { Promise.resolve(post()).catch(() => {}); } catch { /* sin red: se reintenta en la próxima actividad */ }
    },
  };
}
