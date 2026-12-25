// Volunteer actions. Every action names the profile it acts as, and that profile must be on the caller's phone.
//   GET  ?action=view&profile=ID
//   POST ?action=attend|request|withdraw|answer|add_profile|update_profile
import { route, HttpError, todayLocal } from '../lib/http.js';
import { sb, eq, inList } from '../lib/sb.js';
import { requireUser, ownProfile } from '../lib/auth.js';
import { volunteerView, skills } from '../lib/roster.js';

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
    const data = await load(u.profiles.map(p => p.id));
    return {
      profile: { id: profile.id, name: profile.name, can: skills(profile.can), want: skills(profile.want), away_until: profile.away_until },
      household: u.profiles.map(p => ({ id: p.id, name: p.name, can: skills(p.can), away_until: p.away_until })),
      roleNames: data.roleNames,
      ...volunteerView(data, profile.id, data.today),
    };
  },

  'POST attend': async ({ req, body }) => {
    const u = await requireUser(req); const p = ownProfile(u, body.profile_id);
    const session = await sb.one('sessions', { id: eq(Number(body.session_id)) });
    if (!session?.released) throw new HttpError(404, 'That day is not open.');
    if (body.status === 'yes' || body.status === 'no') {
      await sb.upsert('attendance', { session_id: session.id, profile_id: p.id, status: body.status, source: 'app', updated_at: new Date().toISOString() }, 'session_id,profile_id');
    } else {
      await sb.remove('attendance', { session_id: eq(session.id), profile_id: eq(p.id) });
    }
    return { ok: true };
  },

  // A request is a raised hand, not an assignment. The admin decides.
  'POST request': async ({ req, body }) => {
    const u = await requireUser(req); const p = ownProfile(u, body.profile_id);
    const { slot } = await slotFor(body.slot_id);
    if (slot.assigned_profile_id) throw new HttpError(409, 'That varo is already filled.');
    await sb.upsert('requests', { slot_id: slot.id, profile_id: p.id, status: 'pending', created_at: new Date().toISOString(), decided_at: null }, 'slot_id,profile_id');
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
    if (body.want !== undefined) patch.want = cleanRoles(body.want); // "I want to do this soon", any day
    if (body.away_until !== undefined) patch.away_until = body.away_until || null;
    await sb.update('profiles', { id: eq(p.id) }, patch);
    return { ok: true };
  },
});
