// An "ask" is the admin asking one person to do one role on one day.
// Until there is a database, the ask details travel inside the message itself:
// the quick-reply button ids carry them, and as a fallback the original
// message body is parsed back.

export const ASK_BODY = (name, role, day) => `Hi ${name}, can you do ${role} on ${day}? Reply YES or NO.`;

const BODY_RE = /^Hi (.+?), can you do (.+?) on (.+?)\?/;

export function askFromBody(body) {
  const m = BODY_RE.exec(String(body || ''));
  return m ? { name: m[1], role: m[2], day: m[3] } : null;
}

// Button ids look like: yes|Alim|First dua|Fri 5 Dec
export function askFromPayload(payload) {
  if (!payload || !payload.includes('|')) return null;
  const [answer, name, role, day] = String(payload).split('|');
  if (!name || !role || !day) return null;
  return { answer, name, role, day };
}

export function encodePayload(answer, name, role, day) {
  return [answer, name, role, day].map(s => String(s).replace(/\|/g, '/')).join('|');
}
