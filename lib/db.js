// Data access used by the SMS conversation logic. Tests swap in memoryDb() with setDb().
import { sb, eq } from './sb.js';

const supabase = {
  async getPerson(phone) { return sb.one('people', { phone: eq(phone) }); },
  async upsertPerson(p) { return (await sb.upsert('people', p, 'phone'))[0]; },
  async logConsent(phone, event, body) { await sb.insert('consent_log', { phone, event, body }); },
  async logMessage(direction, phone, body, sid = null, extra = {}) {
    await sb.insert('messages', { direction, phone, body, sid, ...extra });
  },
  async latestOpenAsk(phone) {
    return sb.one('asks', { phone: eq(phone), status: 'eq.sent', order: 'sent_at.desc' });
  },
  async answerAsk(id, status) {
    await sb.update('asks', { id: eq(id) }, { status, answered_at: new Date().toISOString() });
  },
  async createAsk(a) { return (await sb.insert('asks', a))[0]; },
};

let current = supabase;
export const db = new Proxy({}, { get: (_, k) => current[k] });
export function setDb(impl) { current = impl || supabase; }

// In-memory stand-in for tests.
export function memoryDb() {
  const people = new Map(), asks = [], consent = [], messages = [];
  let id = 0;
  return {
    _state: { people, asks, consent, messages },
    async getPerson(phone) { return people.get(phone) || null; },
    async upsertPerson(p) { const row = { ...(people.get(p.phone) || {}), ...p }; people.set(p.phone, row); return row; },
    async logConsent(phone, event, body) { consent.push({ phone, event, body }); },
    async logMessage(direction, phone, body, sid, extra = {}) { messages.push({ direction, phone, body, sid, ...extra }); },
    async latestOpenAsk(phone) { return [...asks].reverse().find(a => a.phone === phone && a.status === 'sent') || null; },
    async answerAsk(askId, status) { const a = asks.find(x => x.id === askId); if (a) a.status = status; },
    async createAsk(a) { const row = { id: ++id, status: 'sent', kind: 'ask', ...a }; asks.push(row); return row; },
  };
}
