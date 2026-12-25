// Volunteer actions. Every action names the profile it acts as, and that profile must be on the caller's phone.
//   GET  ?action=view&profile=ID
//   POST ?action=attend|request|withdraw|answer|add_profile|update_profile
//   GET ?action=texts, POST ?action=text|sim: the /sms phone simulator (test mode only)
import { route, HttpError, todayLocal } from '../lib/http.js';
import { sb, eq, inList } from '../lib/sb.js';
import { requireUser, ownProfile } from '../lib/auth.js';
import { volunteerView, skills, activeWants } from '../lib/roster.js';
import { db } from '../lib/db.js';
import { messagingMode } from '../lib/messaging.js';
import { handleInbound, keyword } from '../lib/sms.js';
import { assignSlot, askSlot } from '../lib/actions.js';
import { TEST_USER, ensureTestAccount } from '../lib/testmode.js';

const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

// The simulator is Test User's phone. Test User or an admin can use it.
async function simPhone(req) {
  const u = await requireUser(req);
  if (messagingMode() !== 'stub') throw new HttpError(404, 'Only in test mode.');
  if (u.phone !== TEST_USER && !u.isAdmin) throw new HttpError(403, 'Log in as Test User.');
  await ensureTestAccount(TEST_USER);
  return TEST_USER;
}
// What Twilio itself answers to its own keywords.
const TWILIO = {
  stop: 'You have successfully been unsubscribed. You will not receive any more messages from this number. Reply START to resubscribe.',
  start: 'You have successfully been re-subscribed to messages from this number. Reply HELP for help. Reply STOP to unsubscribe. Msg&Data Rates May Apply.',
  help: 'Reply STOP to unsubscribe. Msg&Data Rates May Apply.',
};

const cleanRoles = can => skills(Array.isArray(can) ? can : []).slice(0, 30);

async function load(profileIds) {
  const today = todayLocal();
  const sessions = await sb.select('sessions', { select: 'id,date,title,time,released', released: 'eq.true', date: `gte.${today}`, order: 'date.asc', limit: 30 });
  const ids = sessions.map(s => s.id);
  const [slots, requests, attendance, asks, templates] = await Promise.all([
    ids.length ? sb.select('slots', { select: 'id,session_id,role,position,assigned_profile_id', session_id: inList(ids) }) : [],
    sb.select('requests', { profile_id: inList(profileIds), status: 'eq.pending' }),
    ids.length ? sb.select('attendance', { profile_id: inList(profileIds), session_id: inList(ids) }) : [],
    sb.select('asks', { select: 'id,profile_id,role,day,kind,status', profile_id: inList(profileIds), status: 'eq.sent' }),
    sb.select('day_templates', { select: 'roles' }),
  ]);
  return { today, sessions, slots, requests, attendance, asks, roleNames: skills(templates.flatMap(t => t.roles)) };
}

async function slotFor(slotId) {
  const slot = await sb.one('slots', { id: eq(Number(slotId)) });
  if (!slot) throw new HttpError(404, 'That varo no longer exists.');
  const session = await sb.one('sessions', { id: eq(slot.session_id) });
  if (!session?.released || session.date < todayLocal()) throw new HttpError(400, 'That day is not open.');
  return { slot, session };
}

export default route({
  'GET view': async ({ req }) => {
    const u = await requireUser(req);
    const url = new URL(req.url, 'http://x');
    const profile = ownProfile(u, url.searchParams.get('profile') || u.profiles[0].id);
    const [data, done] = await Promise.all([load(u.profiles.map(p => p.id)), db.done(profile.id)]);
    return {
      today: data.today, sim: messagingMode() === 'stub' && u.phone === TEST_USER,
      profile: { id: profile.id, name: profile.name, can: skills(profile.can), want: activeWants(profile, done, data.today), away_from: profile.away_from, away_until: profile.away_until },
      household: u.profiles.map(p => ({ id: p.id, name: p.name })),
      roleNames: data.roleNames,
      ...volunteerView({ ...data, profile }, profile.id, data.today),
    };
  },

  'POST attend': async ({ req, body }) => {
    const u = await requireUser(req); const p = ownProfile(u, body.profile_id);
    const session = await sb.one('sessions', { id: eq(Number(body.session_id)) });
    if (!session?.released) throw new HttpError(404, 'That day is not open.');
    await db.setAttendance(session.id, p.id, ['yes', 'no'].includes(body.status) ? body.status : null);
    return { ok: true };
  },

  // A request is a raised hand, not an assignment. The admin decides.
  'POST request': async ({ req, body }) => {
    const u = await requireUser(req); const p = ownProfile(u, body.profile_id);
    const { slot } = await slotFor(body.slot_id);
    if (slot.assigned_profile_id) throw new HttpError(409, 'That varo is already filled.');
    await db.request(slot, p.id);
    await sb.insert('events', { actor: u.phone, type: 'request', data: { slot_id: slot.id, profile_id: p.id } });
    return { ok: true };
  },

  'POST withdraw': async ({ req, body }) => {
    const u = await requireUser(req); const p = ownProfile(u, body.profile_id);
    await sb.update('requests', { slot_id: eq(Number(body.slot_id)), profile_id: eq(p.id), status: 'eq.pending' }, { status: 'withdrawn', decided_at: new Date().toISOString() });
    return { ok: true };
  },

  'POST answer': async ({ req, body }) => {
    const u = await requireUser(req); const p = ownProfile(u, body.profile_id);
    if (!['yes', 'no'].includes(body.reply)) throw new HttpError(400, 'Reply yes or no.');
    const rows = await sb.update('asks', { id: eq(Number(body.ask_id)), profile_id: eq(p.id), status: 'eq.sent' }, { status: body.reply, answered_at: new Date().toISOString() });
    if (!rows.length) throw new HttpError(404, 'That request was already answered.');
    await db.dayofReply(rows[0]);
    await sb.insert('events', { actor: u.phone, type: 'ask_answer', data: { ask_id: rows[0].id, reply: body.reply, source: 'app' } });
    return { ok: true };
  },

  // Add someone else on this phone (a teen, a parent).
  'POST add_profile': async ({ req, body }) => {
    const u = await requireUser(req);
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, 'Enter a name.');
    if (u.profiles.length >= 10) throw new HttpError(400, 'That is a lot of people on one phone. Ask the admin.');
    const [row] = await sb.insert('profiles', { phone: u.phone, name, can: cleanRoles(body.can) });
    return { id: row.id };
  },

  'POST update_profile': async ({ req, body }) => {
    const u = await requireUser(req); const p = ownProfile(u, body.profile_id);
    const patch = {};
    if (body.name !== undefined) { const n = String(body.name).trim().slice(0, 60); if (!n) throw new HttpError(400, 'Name cannot be empty.'); patch.name = n; }
    if (body.can !== undefined) patch.can = cleanRoles(body.can);
    if (body.away_from !== undefined || body.away_until !== undefined) {
      const from = body.away_from || null, until = body.away_until || null;
      if (Boolean(from) !== Boolean(until) || (from && !(isDate(from) && isDate(until)))) throw new HttpError(400, 'Pick both dates.');
      if (from && until < from) throw new HttpError(400, 'The end is before the start.');
      patch.away_from = from; patch.away_until = until;
    }
    if (body.want !== undefined) await db.setWants(p, cleanRoles(body.want));
    if (!Object.keys(patch).length) return { ok: true };
    await sb.update('profiles', { id: eq(p.id) }, patch);
    return { ok: true };
  },

  // ---- /sms: Test User's phone ----
  'GET texts': async ({ req }) => {
    const phone = await simPhone(req);
    const rows = await sb.select('messages', { phone: eq(phone), order: 'id.desc', limit: 80 });
    return { phone, messages: rows.reverse().map(m => ({ id: m.id, me: m.direction === 'in', body: m.body, at: m.at })) };
  },

  'POST text': async ({ req, body }) => {
    const phone = await simPhone(req), text = String(body.body || '').trim().slice(0, 500);
    if (!text) throw new HttpError(400, 'Type something.');
    await db.logMessage('in', phone, text, null, { status: 'received', kind: 'simulated' });
    const out = await handleInbound(phone, text);
    const answer = out.text || TWILIO[out.event];
    if (answer) await db.logMessage('out', phone, answer, null, { status: 'stub', kind: out.text ? 'reply' : 'twilio' });
    return { event: out.event };
  },

  // Stand in for the admin pressing a button: ask | confirm | dayof
  'POST sim': async ({ req, body }) => {
    const phone = await simPhone(req);
    const profiles = await db.profiles(phone), days = await db.upcoming();
    const slots = days.flatMap(s => s.slots.map(slot => ({ slot, session: s })));
    const asks = await sb.select('asks', { phone: eq(phone), order: 'sent_at.desc', limit: 100 });
    const by = id => profiles.find(p => p.id === id);
    let r;
    if (body.step === 'ask') {
      const p = profiles[0], can = skills(p.can);
      const x = slots.find(({ slot, session }) => !slot.assigned_profile_id && can.includes(skills([slot.role])[0]) && !session.slots.some(o => o.assigned_profile_id === p.id) && !asks.some(a => a.slot_id === slot.id && a.profile_id === p.id));
      if (!x) throw new HttpError(409, 'Nothing left to ask about.');
      r = await askSlot(p, x.slot, x.session);
    } else if (body.step === 'confirm') {
      const open = slots.filter(({ slot }) => !slot.assigned_profile_id);
      const yes = asks.find(a => a.kind === 'ask' && a.status === 'yes' && open.some(x => x.slot.id === a.slot_id));
      const req_ = yes || (await sb.select('requests', { profile_id: inList(profiles.map(p => p.id)), status: 'eq.pending', order: 'created_at.desc' })).find(q => open.some(x => x.slot.id === q.slot_id));
      if (!req_) throw new HttpError(409, 'Nothing to confirm. Say YES to an ask or request one first.');
      const x = open.find(o => o.slot.id === req_.slot_id);
      r = await assignSlot(by(req_.profile_id), x.slot, x.session, true);
    } else if (body.step === 'dayof') {
      const x = slots.find(({ slot }) => by(slot.assigned_profile_id));
      if (!x) throw new HttpError(409, 'Not confirmed for anything yet.');
      r = await askSlot(by(x.slot.assigned_profile_id), x.slot, x.session, 'dayof');
    } else throw new HttpError(400, 'Unknown step.');
    if (!r.ok) throw new HttpError(409, r.error);
    return { ok: true };
  },
});
