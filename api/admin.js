// Admin API. Every change here is an admin pressing a button.
//   GET  ?action=all
//   POST ?action=<see handlers>
import { route, HttpError, normalizePhone, todayLocal, dayLabel } from '../lib/http.js';
import { sb, eq, inList } from '../lib/sb.js';
import { requireAdmin } from '../lib/auth.js';
import { sessionsWithSlots, history, suggest, shift, skill, skills, isAway, dayStatus, activeWants, overdue, regulars, balance, fairness, yesWords } from '../lib/roster.js';
import { messagingMode, texts } from '../lib/messaging.js';
import { handleInbound } from '../lib/sms.js';
import { db } from '../lib/db.js';
import { msgVars, tryText, assignSlot, askSlot, clearChecks, askedToday } from '../lib/actions.js';
import { isFake, isTestPhone } from '../lib/testmode.js';
import { fillDemo, clearDemo } from '../lib/demo.js';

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
const stubOnly = () => { if (messagingMode() !== 'stub') throw new HttpError(400, 'Only available in test mode.'); };

export default route({
  'GET all': async ({ req }) => {
    const me = await requireAdmin(req);
    const today = todayLocal();
    const since = shift(today, -365);
    const [sessions, slots, profiles, people, requests, asks, attendance, templates, settings, messages] = await Promise.all([
      sb.select('sessions', { date: `gte.${since}`, order: 'date.asc' }),
      sb.select('slots', { order: 'id.desc' }),
      sb.select('profiles', { order: 'name.asc' }),
      sb.select('people'),
      sb.select('requests', { status: 'eq.pending', order: 'created_at.asc' }),
      sb.select('asks', { order: 'sent_at.desc' }),
      sb.select('attendance', { order: 'session_id.desc' }),
      sb.select('day_templates', { order: 'sort.asc' }),
      sb.select('settings'),
      sb.select('messages', { order: 'at.desc', limit: 150 }),
    ]);
    const hist = history({ sessions, slots, asks }, today);
    const all = sessionsWithSlots(sessions, slots);
    const shown = all.filter(s => s.date >= shift(today, -7));
    const usual = regulars({ sessions, attendance }, today);
    const active = profiles.filter(p => p.active), byId = new Map(profiles.map(p => [p.id, p]));

    // What each person still wants, and whether they're already down for it.
    const wants = new Map(), booked = new Map();
    for (const p of active) {
      const mine = all.flatMap(s => s.slots.filter(sl => sl.assigned_profile_id === p.id).map(sl => ({ role: sl.role, date: s.date, no_show: sl.no_show })));
      booked.set(p.id, skills(mine.filter(m => m.date >= today).map(m => m.role)));
      wants.set(p.id, activeWants(p, mine, today).filter(w => !booked.get(p.id).includes(w)));
    }

    for (const s of shown) {
      const pend = sl => requests.filter(r => r.slot_id === sl.id).map(r => r.profile_id);
      const said = new Map(attendance.filter(a => a.session_id === s.id).map(a => [a.profile_id, a.status]));
      const wd = usual.get(new Date(s.date + 'T12:00:00Z').getUTCDay()) || new Set();
      // Where each person stands that day, including away and clashes.
      s.attendance = active.map(p => {
        const roles = s.slots.filter(sl => sl.assigned_profile_id === p.id || (!sl.assigned_profile_id && pend(sl).includes(p.id))).map(sl => sl.role);
        return { profile_id: p.id, ...dayStatus({ said: said.get(p.id), away: isAway(p, s.date), roles }), usual: wd.has(p.id) };
      }).filter(a => a.status || a.usual);
      s.balance = balance(s.slots.map(sl => byId.get(sl.assigned_profile_id)).filter(Boolean));
      const known = s.attendance.filter(a => a.status).map(a => ({ session_id: s.id, profile_id: a.profile_id, status: a.status }));
      for (const sl of s.slots) {
        sl.requests = pend(sl);
        sl.asks = asks.filter(a => a.slot_id === sl.id).map(a => ({ id: a.id, profile_id: a.profile_id, status: a.status, kind: a.kind, closed: a.closed }));
        // Will the morning check still go out to this person? (It runs by 11 AM.)
        sl.autoCheck = Boolean(sl.assigned_profile_id) && s.day_of_check && !settings.some(x => x.key === 'day_of_check' && x.value === false)
          && (s.date > today || (s.date === today && new Date().getUTCHours() < 17)) && !askedToday(asks, sl, today);
        sl.suggestions = !sl.assigned_profile_id && s.date >= today
          ? suggest({ session: s, slot: sl, profiles, people, requests, attendance: known, asks, sessionSlots: s.slots, hist, wants, usual: wd })
          : [];
      }
    }

    const consent = new Map(people.map(p => [p.phone, p.status]));
    const peek = isTestPhone(me.phone); // the shared test login never sees real login codes
    return {
      me: { phone: me.phone, names: me.profiles.map(p => p.name) },
      today, mode: messagingMode(),
      sessions: shown,
      fairness: fairness(active, hist),
      profiles: profiles.map(p => {
        const h = hist.get(p.id);
        return {
          ...p, can: skills(p.can), want: wants.get(p.id) || [], away: Boolean(p.away_until && p.away_until >= today),
          consent: consent.get(p.phone) || 'pending', count90: h?.count90 || 0, asked: h?.asked || 0, yes: h?.yes || 0, no: h?.no || 0, noReply: h?.noReply || 0,
          credit: h?.credit || 0, noShows: h?.noShows || 0, words: yesWords(h), overdue: overdue(p, h, today),
        };
      }),
      newSignups: people.filter(pp => !profiles.some(p => p.phone === pp.phone)).map(pp => ({ phone: pp.phone, status: pp.status, subscribed_at: pp.subscribed_at })),
      templates,
      roleNames: skills([...templates.flatMap(t => t.roles), ...profiles.flatMap(p => p.can || [])]),
      settings: Object.fromEntries(settings.map(s => [s.key, s.value])),
      messages: messages.map(m => peek && m.kind === 'login' && !isFake(m.phone) ? { ...m, body: m.body.replace(/\d{6}/, '••••••') } : m),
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
    const text = await assignSlot(p, slot, session, body.notify);
    await log(me.phone, 'assign', { slot_id: slot.id, profile_id: p.id, notify: Boolean(body.notify) });
    return { ok: true, text };
  },

  'POST unassign': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const { slot, session } = await slotContext(body.slot_id);
    if (!slot.assigned_profile_id) return { ok: true };
    const p = await profile(slot.assigned_profile_id);
    await sb.update('slots', { id: eq(slot.id) }, { assigned_profile_id: null, confirmed_at: null, reminded_at: null });
    await clearChecks(slot.id);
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
      const r = await askSlot(p, slot, session);
      results.push({ name: p.name, ...r });
    }
    await log(me.phone, 'ask', { slot_id: slot.id, profile_ids: ids });
    return { results };
  },

  // "Still good?" to whoever is confirmed. Sent on the day, it replaces the automatic one.
  'POST check': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const { slot, session } = await slotContext(body.slot_id);
    if (!slot.assigned_profile_id) throw new HttpError(409, 'Nobody is confirmed yet.');
    if (session.date < todayLocal()) throw new HttpError(400, 'That day has passed.');
    const p = await profile(slot.assigned_profile_id);
    const text = await askSlot(p, slot, session, 'dayof');
    await log(me.phone, 'check', { slot_id: slot.id, profile_id: p.id });
    return { ok: true, text, name: p.name };
  },

  // The slot went to someone else: thank a person who said yes or asked for it. They stay "owed one".
  'POST thank': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const { slot, session } = await slotContext(body.slot_id);
    const p = await profile(body.profile_id);
    await sb.update('asks', { slot_id: eq(slot.id), profile_id: eq(p.id) }, { closed: true });
    await sb.update('requests', { slot_id: eq(slot.id), profile_id: eq(p.id), status: 'eq.pending' }, { status: 'declined', decided_at: now() });
    await log(me.phone, 'thank', { slot_id: slot.id, profile_id: p.id });
    return { ok: true, text: await tryText({ phone: p.phone, body: texts.released(msgVars(p, slot, session)), kind: 'released' }) };
  },

  // Remind everyone confirmed for a day, once each.
  'POST remind': async ({ req, body }) => {
    const me = await requireAdmin(req);
    const session = await sb.one('sessions', { id: eq(Number(body.session_id)) });
    if (!session) throw new HttpError(404, 'Day not found.');
    const results = [];
    for (const slot of await sb.select('slots', { session_id: eq(session.id), assigned_profile_id: 'not.is.null', reminded_at: 'is.null' })) {
      const p = await profile(slot.assigned_profile_id);
      const r = await tryText({ phone: p.phone, body: texts.reminder(msgVars(p, slot, session)), kind: 'reminder' });
      if (r.ok) await sb.update('slots', { id: eq(slot.id) }, { reminded_at: now() });
      results.push({ name: p.name, ...r });
    }
    await log(me.phone, 'remind', { session_id: session.id });
    return { results };
  },

  'POST no_show': async ({ req, body }) => {
    const me = await requireAdmin(req);
    await sb.update('slots', { id: eq(Number(body.slot_id)) }, { no_show: Boolean(body.no_show) });
    await log(me.phone, 'no_show', body);
    return { ok: true };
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
      away_from: body.away_until ? body.away_from || null : null, away_until: body.away_until || null,
      is_admin: Boolean(body.is_admin), active: body.active !== false,
    };
    if (row.away_from && row.away_until < row.away_from) throw new HttpError(400, 'Away ends before it starts.');
    const current = body.id ? await profile(body.id) : null;
    // The test login is shared, so it can't hand out admin.
    if (isTestPhone(me.phone) && row.is_admin !== Boolean(current?.is_admin)) throw new HttpError(403, "Test Admin can't change who is an admin.");
    if (current) {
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

  'POST demo_fill': async ({ req }) => { await requireAdmin(req); stubOnly(); return fillDemo(); },
  'POST demo_clear': async ({ req }) => { await requireAdmin(req); await clearDemo(); return { ok: true }; },

  // ---- Test mode only: pretend a phone texted the number ----
  'POST simulate_inbound': async ({ req, body }) => {
    await requireAdmin(req);
    stubOnly();
    const phone = normalizePhone(body.phone);
    const text = String(body.body || '').trim();
    if (!phone || !text) throw new HttpError(400, 'Enter a phone number and a message.');
    const out = await handleInbound(phone, text);
    await db.logMessage('in', phone, text, null, { status: 'received', kind: 'simulated' });
    if (out.text) await db.logMessage('out', phone, out.text, null, { status: 'stub', kind: 'reply' });
    return { reply: out.text, event: out.event };
  },
});
