// Supabase access over its REST API (no dependencies). Server-side only.
// Tests swap in an in-memory version with setDb().

const URL_ = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

async function rest(path, { method = 'GET', body, prefer } = {}) {
  if (!URL_ || !KEY) throw new Error('Supabase not configured');
  const headers = { apikey: KEY, 'Content-Type': 'application/json' };
  if (KEY.startsWith('eyJ')) headers.Authorization = `Bearer ${KEY}`; // legacy JWT keys
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

const enc = encodeURIComponent;

const supabase = {
  async getPerson(phone) {
    const rows = await rest(`people?phone=eq.${enc(phone)}&select=*`);
    return rows[0] || null;
  },
  async upsertPerson(p) {
    const rows = await rest('people?on_conflict=phone', { method: 'POST', body: p, prefer: 'resolution=merge-duplicates,return=representation' });
    return rows[0];
  },
  async logConsent(phone, event, body) {
    await rest('consent_log', { method: 'POST', body: { phone, event, body } });
  },
  async logMessage(direction, phone, body, sid = null) {
    await rest('messages', { method: 'POST', body: { direction, phone, body, sid } });
  },
  async latestOpenAsk(phone) {
    const rows = await rest(`asks?phone=eq.${enc(phone)}&status=eq.sent&order=sent_at.desc&limit=1&select=*`);
    return rows[0] || null;
  },
  async answerAsk(id, status) {
    await rest(`asks?id=eq.${id}`, { method: 'PATCH', body: { status, answered_at: new Date().toISOString() } });
  },
  async createAsk(a) {
    const rows = await rest('asks', { method: 'POST', body: a, prefer: 'return=representation' });
    return rows[0];
  },
};

let current = supabase;
export const db = new Proxy({}, { get: (_, k) => current[k] });
export function setDb(impl) { current = impl || supabase; }

// In-memory stand-in for tests and the local chat.
export function memoryDb() {
  const people = new Map(), asks = [], consent = [], messages = [];
  let id = 0;
  return {
    _state: { people, asks, consent, messages },
    async getPerson(phone) { return people.get(phone) || null; },
    async upsertPerson(p) { const row = { ...(people.get(p.phone) || {}), ...p }; people.set(p.phone, row); return row; },
    async logConsent(phone, event, body) { consent.push({ phone, event, body }); },
    async logMessage(direction, phone, body, sid) { messages.push({ direction, phone, body, sid }); },
    async latestOpenAsk(phone) { return [...asks].reverse().find(a => a.phone === phone && a.status === 'sent') || null; },
    async answerAsk(askId, status) { const a = asks.find(x => x.id === askId); if (a) a.status = status; },
    async createAsk(a) { const row = { id: ++id, status: 'sent', ...a }; asks.push(row); return row; },
  };
}
