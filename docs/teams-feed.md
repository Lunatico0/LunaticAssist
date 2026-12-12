# Teams commits feed dentro del asistente

Antes: un server aparte (`teams-commits/server.mjs`, puerto 4517) más una tarea programada
(`TeamsCommitFeed-Flush`, 8:00 y al iniciar sesión). Ahora: todo lo hace el server del asistente.

## Datos: se leen en el lugar

- Los datos NO se mudan. Siguen en la carpeta del feed (`commits.json`, `logoff.json`,
  `flush.log`) y el archivo permanente sigue en `..\work-commits.txt` (o env `ASISTENTE_FEED_ARCHIVE`).
  Así el server viejo, el nuevo y los CLI ven lo mismo durante la transición.
- Carpeta: env `ASISTENTE_FEED_DIR`, si no `profile.feed.dir` (un server de test solo abre
  carpetas dentro del temporal). Sin carpeta, el feed queda apagado y la vista lo dice.
- Backup: una vez por día (al arrancar y antes de cualquier volcado) copia `commits.json`,
  `logoff.json` y `work-commits.txt` a `data/feed-backup/AAAA-MM-DD/`. Se guardan los últimos 14.

## Código

- `lib/feed.mjs`: el núcleo, portado de `store.mjs` con la carpeta como parámetro. Mismo
  formato de archivos, mismo `logoff.lock`. Mejoras: `commits.json` también va bajo lock
  (`commits.lock`) y se graba atómico, y el volcado no duplica un día que ya está al final del
  archivo (por si el flush viejo corrió a la vez).
- `scripts/feed/add.mjs`, `logoff.mjs`, `flush.mjs`: los mismos CLI, mismos flags y misma
  salida (única diferencia: la raya larga de `add.mjs` pasa a coma).
- Los CLI escriben directo al archivo, no por HTTP: archivo más lock ya es atómico entre
  procesos, anda con el asistente apagado y no hay dos caminos de escritura que mantener.
  La vista se refresca sola cada 15 s mientras está abierta.

## Server

- `GET /api/feed/status` `{ enabled, dir, today }`
- `GET /api/feed/days` `{ days, today }`
- `GET /api/feed/day?date=` `{ date, source, groups, html, md, count }`
- `GET /api/feed/logoff` `{ date, today, exists, md, html, updatedAt, hasFinal, finalStale, state, points, finalAt, after }`:
  `state` es `vacio | armando | final | viejo`; `points` son los ítems de primer nivel (sin los bloques Next);
  `finalAt` es la hora del final (null en archivos viejos); `after` (solo en `viejo`) son los ítems `{ project, text }`
  posteriores al final. `md` es el final en `final` y `viejo`, lo armado de los ítems en `armando`, y "" en `vacio`.
  Cada ítem de `logoff.json` guarda `at` (ISO) y el archivo guarda `finalAt`.
- `GET /api/feed/month?ym=AAAA-MM` `{ "2026-12-01": 6, ... }`: commits por día del mes, solo días con commits (400 si `ym` es inválido).
- `GET /api/feed/recent?n=6` `{ today, days: [{ date, count, projects }] }`: los n días hábiles más recientes (n de 1 a 31), del más nuevo al más viejo.
- Evento `{ type: "feed" }` por el canal SSE cuando cambia `commits*` o `logoff*` en la carpeta del feed (debounce de 300 ms).
- `POST /api/feed/archive {date}` `{ ok, archived }` (400 sin entradas)
- `POST /api/feed/flush` `{ archived: [{date, archived}], logoffCleared }`
- Feed apagado: 409 `{ error, enabled: false }` (salvo status).
- Flush automático (solo en modo auto): 60 s después de arrancar y cada 10 min. Vuelca los días
  anteriores a hoy y borra el Logging off de un día anterior; nunca toca el de hoy. Escribe en
  `flush.log` con el mismo formato.

## UI

Pestaña **Feed** (`#/feed`), con los componentes de Lunatic Glass:
- Commits del día: flechas y selector de fecha, "Copiar para Teams" (HTML con formato y Markdown
  de respaldo), "Volcar al archivo" (solo si el día sale del buffer).
- Logging off de hoy: vista previa, "Copiar para Teams", "Copiar Markdown", aviso si el final
  quedó viejo.
- Código en `public/feed.js` y `public/feed.css`; `app.js` solo lo engancha.

## Switch

El feed viene APAGADO por defecto. Se prende en Ajustes > Asistente > Feed de commits (ajuste `feed`, booleano en `data/settings.json`). Se lee en cada uso, así que prender o apagar anda sin reiniciar el server.

- Apagado, la pestaña Feed no se ve (la ruta `#/feed` muestra un aviso con link a Ajustes), no corre el flush automático ni el backup diario, y `/api/feed/*` responde 409 `{ error, enabled: false, on: false }` (salvo `GET /api/feed/status`, que devuelve `{ enabled, configured, on, dir, today }`).
- Los CLI de `scripts/feed` (add, logoff, flush) imprimen en stderr "Teams commits feed is off. Turn it on in the assistant: Ajustes > Asistente > Feed de commits.", salen con código 0 y no escriben nada.
- `enabled` es `configured && on`: `configured` es que haya carpeta del feed, `on` es el switch.

## Pasarse (lo hace el usuario)

`scripts/feed/pasarse.ps1` deja la carpeta vieja como solo datos: guarda copia de `add.mjs`,
`logoff.mjs`, `flush.bat` y `start.bat` en `respaldo-pre-asistente/`, y los reemplaza por shims
que llaman a los CLI del asistente (los comandos `node "<carpeta del feed>\..."` no cambian; la carpeta sale de `-Dir` o de env
`ASISTENTE_FEED_DIR`).
La tarea programada se saca aparte con `scripts/feed/sacar-tarea.ps1` (la deshabilita; con
`-Borrar` la borra). Volver atrás: `scripts/feed/volver.ps1` restaura el respaldo.

Esta PC bloquea los `.ps1`: correrlos con `powershell -ExecutionPolicy Bypass -File <script>.ps1`.
Antes, reiniciar el asistente de verdad: `start.bat` no reinicia un server que ya corre (solo abre el
navegador), así que primero hay que cortar el proceso viejo.
