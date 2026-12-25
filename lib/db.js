// Data access used by the SMS conversation logic. Tests swap in memoryDb() with setDb().
import { sb, eq, inList } from './sb.js';
import { todayLocal } from './http.js';
import { sessionsWithSlots, activeWants } from './roster.js';

const supabase = {
  async getPerson(phone) { return sb.one('people', { phone: eq(phone) }); },
  async upsertPerson(p) { return (await sb.upsert('people', p, 'phone'))[0]; },
  async logConsent(phone, event, body) { await sb.insert('consent_log', { phone, event, body }); },
  async logMessage(direction, phone, body, sid = null, extra = {}) {
    await sb.insert('messages', { direction, phone, body, sid, ...extra });
  },
  async openAsks(phone) { return sb.select('asks', { phone: eq(phone), status: 'eq.sent', order: 'sent_at.desc', limit: 9 }); },
  // Upcoming days volunteers can see, soonest first.
  async upcoming() {
    const sessions = await sb.select('sessions', { select: 'id,date,title,time', released: 'eq.true', date: `gte.${todayLocal()}`, order: 'date.asc', limit: 30 });
    const slots = sessions.length ? await sb.select('slots', { session_id: inList(sessions.map(s => s.id)) }) : [];
    return sessionsWithSlots(sessions, slots);
  },
  async profiles(phone) { return sb.select('profiles', { phone: eq(phone), active: 'eq.true', order: 'id.asc' }); },
  async createProfile(phone, name) { return (await sb.insert('profiles', { phone, name }))[0]; },
  async setPending(phone, pending) { await sb.update('people', { phone: eq(phone) }, { pending }); },
  async pendingRequests(pid) { return sb.select('requests', { profile_id: eq(pid), status: 'eq.pending' }); },
  async attendance(pid) { return sb.select('attendance', { profile_id: eq(pid), order: 'session_id.desc', limit: 60 }); },
  async setAttendance(session_id, profile_id, status, source = 'app') {
    if (status) await sb.upsert('attendance', { session_id, profile_id, status, source, updated_at: new Date().toISOString() }, 'session_id,profile_id');
    else await sb.remove('attendance', { session_id: eq(session_id), profile_id: eq(profile_id) });
  },
  // A raised hand, not an assignment. Asking for a varo takes back "not coming".
  async request(slot, profile_id) {
    await sb.upsert('requests', { slot_id: slot.id, profile_id, status: 'pending', created_at: new Date().toISOString(), decided_at: null }, 'slot_id,profile_id');
    await sb.remove('attendance', { session_id: eq(slot.session_id), profile_id: eq(profile_id), status: 'eq.no' });
  },
  // Past varos this person was down for.
  async done(pid) {
    const rows = await sb.select('slots', { select: 'role,no_show,sessions(date)', assigned_profile_id: eq(pid) });
    return rows.map(r => ({ role: r.role, no_show: r.no_show, date: r.sessions.date })).filter(r => r.date < todayLocal());
  },
  // wants: the full list. Ones already active keep their date; new ones start today.
  async setWants(p, wants) {
    const today = todayLocal(), active = activeWants(p, await this.done(p.id), today);
    const want_since = Object.fromEntries(wants.map(w => [w, active.includes(w) ? p.want_since[w] : today]));
    await sb.update('profiles', { id: eq(p.id) }, { want_since });
  },
  async answerAsk(id, status) {
    const [a] = await sb.update('asks', { id: eq(id) }, { status, answered_at: new Date().toISOString() });
    await this.dayofReply(a);
  },
  // Can't make it after all: they're not coming, so the day shows a clash. Still good: they're coming.
  async dayofReply(a) {
    const slot = a?.kind === 'dayof' && a.slot_id && a.profile_id ? await sb.one('slots', { id: eq(a.slot_id) }) : null;
    if (slot) await this.setAttendance(slot.session_id, a.profile_id, a.status, 'sms');
  },
  async createAsk(a) { return (await sb.insert('asks', a))[0]; },
};

let current = supabase;
export const db = new Proxy({}, { get: (_, k) => current[k] });
export function setDb(impl) { current = impl || supabase; }

// In-memory stand-in for tests.
export function memoryDb({ sessions = [] } = {}) {
  const people = new Map(), asks = [], consent = [], messages = [], profiles = [], requests = [], attendance = [];
  let id = 0;
  return {
    _state: { people, asks, consent, messages, profiles, requests, attendance },
    async getPerson(phone) { return people.get(phone) || null; },
    async upsertPerson(p) { const row = { ...(people.get(p.phone) || {}), ...p }; people.set(p.phone, row); return row; },
    async logConsent(phone, event, body) { consent.push({ phone, event, body }); },
    async logMessage(direction, phone, body, sid, extra = {}) { messages.push({ direction, phone, body, sid, ...extra }); },
    async openAsks(phone) { return asks.filter(a => a.phone === phone && a.status === 'sent').reverse(); },
    async answerAsk(askId, status) { const a = asks.find(x => x.id === askId); if (a) a.status = status; },
    async createAsk(a) { const row = { id: ++id, status: 'sent', kind: 'ask', ...a }; asks.push(row); return row; },
    async upcoming() { return sessions; },
    async profiles(phone) { return profiles.filter(p => p.phone === phone); },
    async createProfile(phone, name) { const p = { id: ++id, phone, name, want_since: {} }; profiles.push(p); return p; },
    async setPending(phone, pending) { people.get(phone).pending = pending; },
    async pendingRequests(pid) { return requests.filter(r => r.profile_id === pid); },
    async attendance(pid) { return attendance.filter(a => a.profile_id === pid); },
    async setAttendance(session_id, profile_id, status) {
      const i = attendance.findIndex(a => a.session_id === session_id && a.profile_id === profile_id); if (i >= 0) attendance.splice(i, 1);
      if (status) attendance.push({ session_id, profile_id, status });
    },
    async request(slot, profile_id) { requests.push({ slot_id: slot.id, profile_id }); },
    async done() { return []; },
    async setWants(p, wants) { p.want_since = Object.fromEntries(wants.map(w => [w, '2026-01-01'])); },
  };
}
