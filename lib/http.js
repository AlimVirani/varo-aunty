// Small helpers shared by the API routes.
import crypto from 'node:crypto';

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = typeof req.body === 'string' ? req.body : '';
  if (!raw && req[Symbol.asyncIterator]) for await (const c of req) raw += c;
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function route(handlers) {
  return async (req, res) => {
    try {
      const action = (req.query?.action || new URL(req.url, 'http://x').searchParams.get('action') || '').trim();
      const fn = handlers[`${req.method} ${action}`] || handlers[`${req.method} *`];
      if (!fn) throw new HttpError(404, 'Unknown action');
      const body = req.method === 'GET' ? {} : await readJson(req);
      const out = await fn({ req, res, body, action });
      if (!res.writableEnded) res.status(200).json(out ?? { ok: true });
    } catch (e) {
      const status = e.status || (e.name === 'ConsentError' ? 409 : 500);
      if (status >= 500) console.error(e);
      res.status(status).json({ error: status >= 500 ? 'Something went wrong.' : e.message });
    }
  };
}

// US numbers only: +1XXXXXXXXXX or null.
export function normalizePhone(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  if (d.length !== 10 || /^[01]/.test(d)) return null;
  return '+1' + d;
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// "2026-01-09" -> "Fri 9 Jan"
export function dayLabel(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  return d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '').replace(/(\w+) (\w+) (\d+)/, '$1 $3 $2');
}

// Today's date in Austin, as YYYY-MM-DD.
export function todayLocal(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}
