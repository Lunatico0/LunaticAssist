// Ruido de "Te necesitan" (lógica pura). Dos cosas que no deben ser tarjeta:
//  - un cambio de reunión (movida, cancelada, otro horario, invitación actualizada): el aviso se le
//    pasa al asistente y lo cuenta en una línea en su próxima respuesta (lines + dropNotices);
//  - una novedad vacía (una imagen suelta, solo un nombre): no dice nada, no se muestra.
// El aviso vive en el estado (state.meetingNotices) hasta que un turno del chat llega al modelo.

const NOTICE_MAX = 30;
const NOTICE_AGE_MS = 3 * 86400000;
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 3).trimEnd() + "..." : s);
const plain = (s) => oneLine(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Asuntos de Outlook: "Canceled: Daily", "Updated invitation: ...", "Invitación actualizada: ...".
const SUBJECT_RE = /^(canceled|cancelled|cancelada|cancelado|updated invitation|updated event|updated|invitacion actualizada|evento actualizado|actualizada|actualizado|rescheduled|reprogramada|reprogramado|new time proposed|nueva hora propuesta)\b\s*:/;
const MEETING_WORD = /\b(reunion|meeting|invitacion|invitation|evento|event|llamada|call|calendar|calendario|daily|standup|sync|demo|retro|planning)\b/;
const CHANGE_WORD = /\b(cancel\w*|reprogram\w*|reschedul\w*|postpone\w*|pospuest\w*|aplazad\w*|se movio|movid[oa]s?|moved|nuevo horario|new time|time changed|cambio (?:de |el |la )?(?:horario|hora)|cambiaron (?:el |la )?(?:horario|hora)|actualiz\w+ (?:la |el )?(?:invitacion|reunion|evento)|(?:invitacion|reunion|evento) actualizad[oa]|updated (?:the )?(?:invitation|meeting|event))\b/;

/**
 * ¿Es el aviso de un cambio de reunión? Mira el asunto, el título y el texto del mail o de la
 * novedad: { subject?, title?, body?, text? }.
 */
export function isMeetingChange(n) {
  if (!n) return false;
  const fields = [n.subject, n.title, n.body, n.text].map(plain).filter(Boolean);
  if (!fields.length) return false;
  if (fields.some((f) => SUBJECT_RE.test(f))) return true;
  const all = fields.join(" \n ");
  return MEETING_WORD.test(all) && CHANGE_WORD.test(all);
}

const GENERIC_ONLY = /^(?:.{0,60}\s)?(?:sent (?:a|an) (?:message|image|file|attachment|photo|gif|sticker|video|voice message)|envio (?:un|una) (?:mensaje|imagen|archivo|adjunto|foto|gif|sticker|video|audio)|te envio (?:un|una) [a-z ]+|\(image\)|\(imagen\)|imagen|image|foto|archivo adjunto|attachment)\.?$/;

/**
 * ¿La novedad no trae nada que leer? Texto vacío, una imagen o archivo suelto, o solo un nombre
 * (el del remitente, el del chat o el título). Los de calendario no entran: tienen su propio flujo.
 */
export function isEmptyNovedad(n) {
  if (!n || n.kind === "calendar" || n.source === "calendario") return false;
  const text = plain(n.text || n.body);
  if (!text) return true;
  if (GENERIC_ONLY.test(text)) return true;
  const names = [n.sender, n.chat, n.title].map(plain).filter(Boolean);
  if (names.includes(text)) return true;
  // Un nombre suelto que el parser no pudo separar: dos o tres palabras con mayúscula inicial y nada más.
  return /^[A-ZÁÉÍÓÚÑÜ][\p{L}'.-]*(?: [A-ZÁÉÍÓÚÑÜ][\p{L}'.-]*){1,2}$/u.test(oneLine(n.text || n.body)) && !/[.!?:,;0-9]/.test(text);
}

/** La línea corta del aviso: quién lo mandó y de qué reunión se trata. */
export function noticeText(n) {
  const who = oneLine(n.sender || n.from || "");
  const what = oneLine(n.subject || n.title || "");
  const body = oneLine(n.text || n.body || "");
  const main = what && body && !plain(body).includes(plain(what)) ? `${what}: ${body}` : what || body;
  return clip(who && main ? `${who}: ${main}` : who || main, 200);
}

/** Suma avisos nuevos (sin repetir por id), los más viejos de tres días caen y quedan a lo sumo 30. */
export function addNotices(state, added, now = new Date()) {
  const prev = Array.isArray(state && state.meetingNotices) ? state.meetingNotices : [];
  const seen = new Set(prev.map((x) => x.id));
  const merged = [...prev];
  for (const a of added || []) {
    if (!a || !a.id || seen.has(a.id) || !oneLine(a.text)) continue;
    seen.add(a.id);
    merged.push({ id: String(a.id), text: clip(oneLine(a.text), 200), at: a.at || now.toISOString() });
  }
  const fresh = merged.filter((x) => !(now.getTime() - Date.parse(x.at) > NOTICE_AGE_MS));
  return { ...(state || {}), meetingNotices: fresh.slice(-NOTICE_MAX) };
}

/** Los avisos que esperan para el próximo turno del chat. */
export function pendingNotices(state, now = new Date()) {
  const list = Array.isArray(state && state.meetingNotices) ? state.meetingNotices : [];
  return list.filter((x) => x && x.id && x.text && !(now.getTime() - Date.parse(x.at) > NOTICE_AGE_MS));
}

/** El estado sin los avisos con esos ids (ya se los dio el turno al modelo). */
export function dropNotices(state, ids) {
  const set = new Set(ids || []);
  const prev = Array.isArray(state && state.meetingNotices) ? state.meetingNotices : [];
  return { ...(state || {}), meetingNotices: prev.filter((x) => !set.has(x.id)) };
}

/** La línea del prompt del turno. Vacía sin avisos. */
export function noticesLine(list, user = "el usuario") {
  if (!list || !list.length) return "";
  return `[Cambios de reuniones que llegaron por mail o Teams (no son tarjetas). Contáselos a ${user} en una sola línea al empezar tu respuesta:\n${list.map((x) => `- ${x.text}`).join("\n")}]`;
}
