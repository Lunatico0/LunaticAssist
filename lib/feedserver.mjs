// Teams commits feed dentro del server: rutas /api/feed/* y el flush automático.
// Apagado por defecto: ajuste feed (Ajustes > Asistente > Feed de commits). Los datos se leen en el lugar (carpeta del feed), el server no los mueve. Contrato: docs/teams-feed.md.
import path from "node:path";
import { createFeed, resolveFeedDir, backupAllowed, defaultArchivePath, groupEntries, toMarkdown, toHtml, logoffToHtml } from "./feed.mjs";
import { getProfile } from "./profile.mjs";
import { localDateKey } from "./time.mjs";
import { DATA_DIR, getSettings } from "./store.mjs";
import { isTestServer } from "./claude.mjs";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Los n días hábiles (lunes a viernes) más recientes hasta `today` inclusive, del más nuevo al más viejo.
function businessDaysBack(today, n) {
  const [y, m, d] = today.split("-").map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d));
  const out = [];
  while (out.length < n) {
    const wd = cur.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() - 1);
  }
  return out;
}

/**
 * Feed de esta instancia. Sin carpeta (feed.enabled false) la vista queda apagada.
 * En un server de test ASISTENTE_FEED_ARCHIVE no cuenta y la carpeta tiene que estar en el temporal: nunca tocan los datos reales.
 */
export function createFeedService({
  env = process.env, profile = getProfile(), test = isTestServer(env), dataDir = DATA_DIR, today = () => localDateKey(),
  isOn = async () => (await getSettings()).feed === true,
} = {}) {
  const dir = resolveFeedDir({ env, profile, test });
  const feed = dir
    ? createFeed({ dir, archivePath: defaultArchivePath(dir, test ? {} : env), backupRoot: backupAllowed(dir, profile) ? path.join(dataDir, "feed-backup") : null, today })
    : null;

  // El switch (ajuste feed) se lee en cada uso: prender o apagar anda sin reiniciar el server.
  async function state() {
    const configured = Boolean(feed);
    let on = false;
    try { on = Boolean(await isOn()); } catch { on = false; }
    return { configured, on, enabled: configured && on };
  }

  // Backup del día (una vez por día); un fallo de copia no frena el feed. Apagado no hace nada.
  async function backup() {
    if (!feed || !(await state()).on) return null;
    try { return feed.ensureDailyBackup(today()); } catch (err) { console.error("feed backup:", err.message || err); return null; }
  }

  // Flush automático: vuelca los días anteriores a hoy y borra el Logging off viejo. Silencioso si no hubo nada.
  async function flushTick() {
    if (!feed || !(await state()).on) return null;
    try {
      await backup();
      return await feed.flushFeed(today(), { quiet: true });
    } catch (err) {
      console.error("feed flush:", err.message || err);
      return null;
    }
  }

  // Avisa cuando cambian los archivos del feed. Sin feed no hay nada que mirar.
  function watch(onChange) {
    return feed ? feed.watch(onChange) : () => {};
  }

  return { dir, feed, today, state, backup, flushTick, watch };
}

function send(res, code, data) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

async function readBody(req, limit = 100_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("Pedido demasiado grande."), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error("JSON inválido."), { status: 400 }); }
}

/** Atiende /api/feed/*. Devuelve true si la ruta era del feed (respondió), false si no. */
export async function handleFeedApi(req, res, url, svc) {
  const route = url.pathname;
  if (!route.startsWith("/api/feed/")) return false;
  const m = req.method;
  try {
    if (m === "GET" && route === "/api/feed/status") {
      send(res, 200, { ...(await svc.state()), dir: svc.dir, today: svc.today() });
      return true;
    }
    const known = (m === "GET" && ["/api/feed/days", "/api/feed/day", "/api/feed/logoff", "/api/feed/month", "/api/feed/recent"].includes(route))
      || (m === "POST" && ["/api/feed/archive", "/api/feed/flush"].includes(route));
    if (!known) {
      send(res, 404, { error: "Ruta del feed no encontrada." });
      return true;
    }
    const st = await svc.state();
    if (!st.on) {
      send(res, 409, { error: "El feed de commits está apagado. Prendelo en Ajustes > Asistente > Feed de commits.", enabled: false, on: false });
      return true;
    }
    if (!svc.feed) {
      send(res, 409, { error: "El feed está apagado: falta la carpeta (ASISTENTE_FEED_DIR o feed.dir del perfil).", enabled: false });
      return true;
    }
    const feed = svc.feed;
    const today = svc.today();

    if (route === "/api/feed/days") {
      send(res, 200, { days: await feed.allDays(), today });
    } else if (route === "/api/feed/day") {
      const date = url.searchParams.get("date") || today;
      if (!DATE_RE.test(date)) { send(res, 400, { error: "date debe ser AAAA-MM-DD." }); return true; }
      const { entries, source } = await feed.entriesForDate(date);
      const groups = groupEntries(entries, date);
      send(res, 200, {
        date, source, groups, html: toHtml(date, groups), md: toMarkdown(date, groups),
        count: groups.reduce((n, g) => n + g.commits.length, 0),
      });
    } else if (route === "/api/feed/month") {
      const ym = url.searchParams.get("ym") || "";
      if (!YM_RE.test(ym)) { send(res, 400, { error: "ym debe ser AAAA-MM." }); return true; }
      send(res, 200, await feed.monthCounts(ym));
    } else if (route === "/api/feed/recent") {
      const raw = Number.parseInt(url.searchParams.get("n") || "6", 10);
      const n = Math.min(31, Math.max(1, Number.isFinite(raw) ? raw : 6));
      const dates = businessDaysBack(today, n);
      const sums = await feed.daySummaries(dates[dates.length - 1], dates[0]);
      send(res, 200, { today, days: dates.map((date) => ({ date, count: sums[date]?.count || 0, projects: sums[date]?.projects || 0 })) });
    } else if (route === "/api/feed/logoff") {
      const st = feed.getLogoffState();
      send(res, 200, {
        date: st.date, today, exists: st.exists, md: st.md, html: st.md ? logoffToHtml(st.md) : "",
        updatedAt: st.updatedAt, hasFinal: st.hasFinal, finalStale: st.finalStale,
        state: st.state, points: st.points, finalAt: st.finalAt, after: st.after,
      });
    } else if (route === "/api/feed/archive") {
      const body = await readBody(req);
      const date = body && body.date ? String(body.date) : today;
      if (!DATE_RE.test(date)) { send(res, 400, { ok: false, error: "date debe ser AAAA-MM-DD." }); return true; }
      await svc.backup();
      const r = await feed.archiveDay(date);
      if (r.ok) send(res, 200, r);
      else send(res, 400, { ...r, error: "Ese día no tiene entradas en el buffer." });
    } else {
      await svc.backup();
      const { archived, logoffCleared } = await feed.flushFeed(today);
      send(res, 200, { archived, logoffCleared });
    }
  } catch (err) {
    send(res, err.status || 500, { error: String((err && err.message) || err) });
  }
  return true;
}
