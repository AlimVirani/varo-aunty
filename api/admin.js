// Admin API. Every change here is an admin pressing a button.
//   GET  ?action=all
//   POST ?action=<see handlers>
import { route, HttpError, normalizePhone, todayLocal, dayLabel } from '../lib/http.js';
import { sb, eq, inList } from '../lib/sb.js';
import { requireAdmin } from '../lib/auth.js';
import { sessionsWithSlots, history, suggest, shift, skill, skills } from '../lib/roster.js';
import { messagingMode, sendText, texts } from '../lib/messaging.js';
import { handleInbound } from '../lib/sms.js';
import { db } from '../lib/db.js';

const now = () => new Date().toISOString();
const log = (actor, type, data) => sb.insert('events', { actor, type, data });
const cleanRoles = arr => [...new Set((Array.isArray(arr) ? arr : String(arr || '').split(',')).map(s => String(s).trim()).filter(Boolean))].slice(0, 30);

async function slotContext(slotId) {
  const slot = await sb.one('slots', { id: eq(Number(slotId)) });
  if (!slot) throw new HttpError(404, 'Slot not found.');
  const session = await sb.one('sessions', { id: eq(slot.session_id) });
  return { slot, session };
}
async function profile(id) {
  const p = await sb.one('profiles', { id: eq(Number(id)) });
  if (!p) throw new HttpError(404, 'Person not found.');
  return p;
}
const msgVars = (p, slot, session) => ({ name: p.name, role: slot.role, day: dayLabel(session.date), time: session.time });

async function tryText(args) {
  try { return { ...(await sendText(args)), ok: true }; }
  catch (e) { if (e.name === 'ConsentError') return { ok: false, error: e.message }; throw e; }
}

export default route({
  'GET all': async ({ req }) => {
    const me = await requireAdmin(req);
    const today = todayLocal();
    const [sessions, slots, profiles, people, requests, asks, attendance, templates, settings, messages] = await Promise.all([
      sb.select('sessions', { order: 'date.asc' }),
      sb.select('slots'),
      sb.select('profiles', { order: 'name.asc' }),
      sb.select('people'),
      sb.select('requests', { order: 'created_at.desc', limit: 1000 }),
      sb.select('asks', { order: 'sent_at.desc', limit: 2000 }),
      sb.select('attendance'),
      sb.select('day_templates', { order: 'sort.asc' }),
      sb.select('settings'),
      sb.select('messages', { order: 'at.desc', limit: 150 }),
    ]);
    const hist = history({ sessions, slots, asks }, today);
    const all = sessionsWithSlots(sessions, slots);
    const upcoming = all.filter(s => s.date >= shift(today, -7));

    for (const s of upcoming) {
      for (const sl of s.slots) {
        sl.requests = requests.filter(r => r.slot_id === sl.id && r.status === 'pending').map(r => r.profile_id);
        sl.asks = asks.filter(a => a.slot_id === sl.id).map(a => ({ id: a.id, profile_id: a.profile_id, status: a.status, kind: a.kind, sent_at: a.sent_at }));
        sl.suggestions = !sl.assigned_profile_id && s.date >= today
          ? suggest({ session: s, slot: sl, profiles, people, requests, attendance, asks, sessionSlots: s.slots, hist })
          : [];
      }
      s.attendance = attendance.filter(a => a.session_id === s.id).map(a => ({ profile_id: a.profile_id, status: a.status }));
    }

    const consent = new Map(people.map(p => [p.phone, p.status]));
    return {
      me: { phone: me.phone, names: me.profiles.map(p => p.name) },
      today, mode: messagingMode(),
      sessions: upcoming,
      profiles: profiles.map(p => {
        const h = hist.get(p.id);
        return { ...p, can: skills(p.can), want: skills(p.want), consent: consent.get(p.phone) || 'pending', count90: h?.count90 || 0, asked: h?.asked || 0, yes: h?.yes || 0, last: h ? Object.values(h.last).sort().pop() || null : null };
      }),
      newSignups: people.filter(pp => !profiles.some(p => p.phone === pp.phone)).map(pp => ({ phone: pp.phone, status: pp.status, subscribed_at: pp.subscribed_at })),
      templates,
      roleNames: skills([...templates.flatMap(t => t.roles), ...profiles.flatMap(p => [...(p.can || []), ...(p.want || [])])]),
      settings: Object.fromEntries(settings.map(s => [s.key, s.value])),
      messages,
    };
  },

  // ---- Sessions ----
  'POST session_create': async ({ req, body }) => {
    const me = await requireAdmin(req);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) throw new HttpError(400, 'Pick a date.');
    const title = String(body.title || '').trim() || 'Session';
    const [session] = await sb.insert('sessions', { date: body.date, title, time: String(body.time || '').trim() || null, released: false });
    let roles = cleanRoles(body.roles);
    if (!roles.length && body.template_id) roles = (await sb.one('day_templates', { id: eq(Number(body.template_id)) }))?.roles || [];
    if (roles.length) await sb.insert('slots', roles.map((role, i) => ({ session_id: session.id, role, position: i })));
    await log(me.phone, 'session_create', { id: session.id });
    return { id: session.id };
  },

  'POST session_update': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const patch = {};
    for (const k of ['title', 'time', 'notes']) if (body[k] !== undefined) patch[k] = String(body[k] || '').trim() || (k === 'title' ? 'Session' : null);
    if (body.date !== undefined) { if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date)) throw new HttpError(400, 'Bad date.'); patch.date = body.date; }
    for (const k of ['released', 'day_of_check']) if (body[k] !== undefined) patch[k] = Boolean(body[k]);
    await sb.update('sessions', { id: eq(Number(body.id)) }, patch);
    await log(me.phone, 'session_update', { id: body.id, ...patch });
    return { ok: true };
  },

  'POST session_delete': async ({ req, body }) => {
    const me = await requireAdmin(req);
    await sb.remove('sessions', { id: eq(Number(body.id)) });
    await log(me.phone, 'session_delete', { id: body.id });
    return { ok: true };
  },

  'POST slot_add': async ({ req, body }) => {
    await requireAdmin(req);
    const role = String(body.role || '').trim();
    if (!role) throw new HttpError(400, 'Name the role.');
    const existing = await sb.select('slots', { select: 'position', session_id: eq(Number(body.session_id)) });
    await sb.insert('slots', { session_id: Number(body.session_id), role, position: existing.length });
    return { ok: true };
  },

  'POST slot_remove': async ({ req, body }) => {
    await requireAdmin(req);
    await sb.remove('slots', { id: eq(Number(body.id)) });
    return { ok: true };
  },

  // ---- Filling slots ----
  'POST assign': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const { slot, session } = await slotContext(body.slot_id);
    const p = await profile(body.profile_id);
    await sb.update('slots', { id: eq(slot.id) }, { assigned_profile_id: p.id, confirmed_at: now() });
    await sb.update('requests', { slot_id: eq(slot.id), profile_id: eq(p.id), status: 'eq.pending' }, { status: 'approved', decided_at: now() });
    if (skills(p.want).includes(skill(slot.role))) await sb.update('profiles', { id: eq(p.id) }, { want: skills(p.want).filter(w => w !== skill(slot.role)) });
    await log(me.phone, 'assign', { slot_id: slot.id, profile_id: p.id, notify: Boolean(body.notify) });
    const text = body.notify ? await tryText({ phone: p.phone, body: texts.confirmed(msgVars(p, slot, session)), kind: 'confirmed' }) : null;
    return { ok: true, text };
  },

  'POST unassign': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const { slot, session } = await slotContext(body.slot_id);
    if (!slot.assigned_profile_id) return { ok: true };
    const p = await profile(slot.assigned_profile_id);
    await sb.update('slots', { id: eq(slot.id) }, { assigned_profile_id: null, confirmed_at: null });
    await log(me.phone, 'unassign', { slot_id: slot.id, profile_id: p.id, notify: Boolean(body.notify) });
    const text = body.notify ? await tryText({ phone: p.phone, body: texts.released(msgVars(p, slot, session)), kind: 'released' }) : null;
    return { ok: true, text };
  },

  'POST request_decline': async ({ req, body }) => {
    const me = await requireAdmin(req);
    await sb.update('requests', { slot_id: eq(Number(body.slot_id)), profile_id: eq(Number(body.profile_id)), status: 'eq.pending' }, { status: 'declined', decided_at: now() });
    await log(me.phone, 'request_decline', body);
    return { ok: true };
  },

  // Text one or more people asking them to do a slot.
  'POST ask': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const { slot, session } = await slotContext(body.slot_id);
    const ids = (Array.isArray(body.profile_ids) ? body.profile_ids : [body.profile_id]).filter(Boolean);
    if (!ids.length) throw new HttpError(400, 'Pick someone to ask.');
    const results = [];
    for (const id of ids) {
      const p = await profile(id);
      const r = await tryText({ phone: p.phone, body: texts.ask(msgVars(p, slot, session)), kind: 'ask' });
      if (r.ok) await sb.insert('asks', { phone: p.phone, name: p.name, role: slot.role, day: dayLabel(session.date), slot_id: slot.id, profile_id: p.id, kind: 'ask', sid: r.sid });
      results.push({ name: p.name, ...r });
    }
    await log(me.phone, 'ask', { slot_id: slot.id, profile_ids: ids });
    return { results };
  },

  // Record a reply the admin got some other way (phone call, in person).
  'POST ask_record': async ({ req, body }) => {
    const me = await requireAdmin(req);
    if (!['yes', 'no'].includes(body.reply)) throw new HttpError(400, 'yes or no');
    await sb.update('asks', { id: eq(Number(body.ask_id)) }, { status: body.reply, answered_at: now() });
    await log(me.phone, 'ask_record', body);
    return { ok: true };
  },

  // ---- People ----
  'POST profile_save': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const phone = normalizePhone(body.phone);
    const name = String(body.name || '').trim();
    if (!phone || !name) throw new HttpError(400, 'Name and a US mobile number are required.');
    if (!(await sb.one('people', { phone: eq(phone) }))) await sb.insert('people', { phone, status: 'pending' });
    const row = {
      phone, name,
      gender: body.gender || null, age_band: body.age_band || null,
      can: skills(cleanRoles(body.can)), notes: String(body.notes || '').trim() || null,
      away_until: body.away_until || null,
      is_admin: Boolean(body.is_admin), active: body.active !== false,
    };
    if (body.id) {
      const current = await profile(body.id);
      if (current.is_admin && (!row.is_admin || !row.active)) {
        const admins = await sb.select('profiles', { select: 'id', is_admin: 'eq.true', active: 'eq.true' });
        if (admins.length <= 1) throw new HttpError(400, 'There has to be at least one admin.');
      }
      await sb.update('profiles', { id: eq(Number(body.id)) }, row);
    } else {
      await sb.insert('profiles', row);
    }
    await log(me.phone, 'profile_save', { id: body.id || null, phone });
    return { ok: true };
  },

  // ---- Templates and settings ----
  'POST template_save': async ({ req, body }) => {
    await requireAdmin(req);
    const name = String(body.name || '').trim();
    if (!name) throw new HttpError(400, 'Name the template.');
    const row = { name, roles: cleanRoles(body.roles), sort: Number(body.sort) || 0 };
    if (body.id) await sb.update('day_templates', { id: eq(Number(body.id)) }, row);
    else await sb.insert('day_templates', row);
    return { ok: true };
  },

  'POST template_delete': async ({ req, body }) => {
    await requireAdmin(req);
    await sb.remove('day_templates', { id: eq(Number(body.id)) });
    return { ok: true };
  },

  'POST settings_save': async ({ req, body }) => {
    const me = await requireAdmin(req);
    if (body.day_of_check !== undefined) await sb.upsert('settings', { key: 'day_of_check', value: Boolean(body.day_of_check) }, 'key');
    await log(me.phone, 'settings_save', body);
    return { ok: true };
  },

  // ---- Test mode only: pretend a phone texted the number ----
  'POST simulate_inbound': async ({ req, body }) => {
    await requireAdmin(req);
    if (messagingMode() !== 'stub') throw new HttpError(400, 'Only available in test mode.');
    const phone = normalizePhone(body.phone);
    const text = String(body.body || '').trim();
    if (!phone || !text) throw new HttpError(400, 'Enter a phone number and a message.');
    const out = await handleInbound(phone, text);
    await db.logMessage('in', phone, text, null, { status: 'received', kind: 'simulated' });
    if (out.text) await db.logMessage('out', phone, out.text, null, { status: 'stub', kind: 'reply' });
    return { reply: out.text, event: out.event };
  },
});
