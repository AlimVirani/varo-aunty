// Builds what each audience sees. Pure functions over plain rows, so they are easy to test.
//   public:     released upcoming sessions, each role open or filled. No names.
//   volunteer:  same, plus "mine", their requests, their attendance and their open asks.
//   admin:      everything, plus suggestions with reasons.
import { dayLabel } from './http.js';

const norm = s => String(s || '').trim().toLowerCase();

// What someone needs to be able to do for a role. First dua and Second dua are the same skill: Dua.
export const skill = role => /^(first|second)\s+dua$/i.test(String(role).trim()) ? 'Dua' : String(role).trim();
export const skills = roles => [...new Set((roles || []).map(skill).filter(Boolean))];

export const isAway = (p, date) => Boolean(p?.away_until && date <= p.away_until && (!p.away_from || date >= p.away_from));

// What someone still wants to do soon. A want ends once they've done that varo on or after the day they asked.
// done: [{ role, date, no_show }]
export function activeWants(p, done, today) {
  return Object.entries(p?.want_since || {}).filter(([want, since]) =>
    !done.some(d => skill(d.role) === want && !d.no_show && d.date < today && d.date >= since)).map(([want]) => want);
}

// Are they coming? What they said wins. Otherwise away means no, and having a varo or requesting one means yes.
// clash is set when those disagree: 'away' or 'not coming'.
export function dayStatus({ said = null, away = false, roles = [] }) {
  const status = said || (away ? 'no' : roles.length ? 'yes' : null);
  const clash = status === 'no' && roles.length ? (said === 'no' ? 'not coming' : 'away') : said === 'yes' && away ? 'away' : null;
  return { status, clash };
}

export function sessionsWithSlots(sessions, slots) {
  const bySession = new Map(sessions.map(s => [s.id, { ...s, label: dayLabel(s.date), slots: [] }]));
  for (const sl of [...slots].sort((a, b) => a.position - b.position || a.id - b.id)) bySession.get(sl.session_id)?.slots.push(sl);
  return [...bySession.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
}

export function publicView(sessions, slots, today) {
  return sessionsWithSlots(sessions.filter(s => s.released && s.date >= today), slots).map(s => ({
    id: s.id, date: s.date, label: s.label, title: s.title, time: s.time,
    roles: s.slots.map(sl => ({ role: sl.role, filled: Boolean(sl.assigned_profile_id) })),
  }));
}

export function volunteerView({ sessions, slots, requests, attendance, asks, profile }, profileId, today) {
  const pid = Number(profileId);
  const myRequests = new Map(requests.filter(r => r.profile_id === pid && r.status === 'pending').map(r => [r.slot_id, r]));
  const myAttendance = new Map(attendance.filter(a => a.profile_id === pid).map(a => [a.session_id, a.status]));
  const mine = s => {
    const confirmed = s.slots.filter(sl => sl.assigned_profile_id === pid).map(sl => sl.role);
    const asked = s.slots.filter(sl => !sl.assigned_profile_id && myRequests.has(sl.id)).map(sl => sl.role);
    const away = isAway(profile, s.date);
    const { status, clash } = dayStatus({ said: myAttendance.get(s.id), away, roles: [...confirmed, ...asked] });
    const what = confirmed.length ? `You're confirmed for ${confirmed.join(' and ')}` : asked.length ? `You requested ${asked.join(' and ')}` : 'You said coming';
    return { coming: status, away, conflict: clash ? `${what}, but you're ${clash}.` : null };
  };
  const list = sessionsWithSlots(sessions.filter(s => s.released && s.date >= today), slots).map(s => ({
    id: s.id, date: s.date, label: s.label, title: s.title, time: s.time,
    ...mine(s),
    roles: s.slots.map(sl => ({
      slot_id: sl.id, role: sl.role,
      state: sl.assigned_profile_id === pid ? 'mine' : sl.assigned_profile_id ? 'full' : 'open',
      requested: myRequests.has(sl.id),
    })),
  }));
  const openAsks = asks.filter(a => a.profile_id === pid && a.status === 'sent').map(a => ({ id: a.id, role: a.role, day: a.day, kind: a.kind }));
  return { sessions: list, asks: openAsks };
}

// History per profile from past assignments and asks.
export function history({ sessions, slots, asks }, today) {
  const date = new Map(sessions.map(s => [s.id, s.date]));
  const filledBy = new Map(slots.map(s => [s.id, s.assigned_profile_id]));
  const h = new Map();
  const get = id => { if (!h.has(id)) h.set(id, { last: {}, count90: 0, asked: 0, yes: 0, no: 0, noReply: 0, credit: 0, noShows: 0 }); return h.get(id); };
  const cutoff90 = shift(today, -90);
  for (const sl of slots) {
    const d = date.get(sl.session_id);
    if (!sl.assigned_profile_id || !d || d >= today) continue;
    if (sl.no_show) { get(sl.assigned_profile_id).noShows++; continue; }
    const x = get(sl.assigned_profile_id), r = norm(skill(sl.role));
    if (!x.last[r] || x.last[r] < d) x.last[r] = d;
    if (d >= cutoff90) x.count90++;
  }
  for (const a of asks) {
    if (!a.profile_id || a.kind === 'dayof') continue;
    const x = get(a.profile_id);
    x.asked++;
    // Said yes but someone else got it: they're owed one.
    if (a.status === 'yes' && filledBy.get(a.slot_id) && filledBy.get(a.slot_id) !== a.profile_id && (a.sent_at || '') >= cutoff90) x.credit++;
    if (a.status === 'yes') x.yes++; else if (a.status === 'no') x.no++; else if (a.sent_at && a.sent_at.slice(0, 10) < shift(today, -2)) x.noReply++;
  }
  return h;
}

export function shift(iso, days) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const weeksBetween = (a, b) => Math.floor((new Date(b) - new Date(a)) / (7 * 864e5));

export function yesWords(h) {
  if (!h || h.asked < 3) return 'not asked much yet';
  const rate = h.yes / h.asked;
  if (rate >= 0.6) return 'usually says yes';
  if (rate >= 0.3) return 'sometimes says yes';
  return h.noReply > h.no ? 'often no reply' : 'often says no';
}

// Roles they can do but haven't in 8+ weeks: [{ role, weeks }], weeks null = never.
export function overdue(p, h, today, weeks = 8) {
  return skills(p.can).map(role => { const last = h?.last[norm(role)]; return { role, weeks: last ? weeksBetween(last, today) : null }; })
    .filter(x => x.weeks === null || x.weeks >= weeks);
}

const weekday = iso => new Date(iso + 'T12:00:00Z').getUTCDay();
// Who usually comes on each weekday: said yes to at least 2 past days, and to half of the last 6 they could have.
export function regulars({ sessions, attendance }, today) {
  const out = new Map(); // weekday -> Set(profile_id)
  for (const wd of new Set(sessions.map(s => weekday(s.date)))) {
    const last = sessions.filter(s => s.date < today && weekday(s.date) === wd).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map(s => s.id);
    const n = new Map();
    for (const a of attendance) if (a.status === 'yes' && last.includes(a.session_id)) n.set(a.profile_id, (n.get(a.profile_id) || 0) + 1);
    out.set(wd, new Set([...n].filter(([, c]) => c >= 2 && c >= last.length / 2).map(([id]) => id)));
  }
  return out;
}

// A gentle nudge when a day is lopsided. Never blocks anything.
export function balance(assigned) {
  const n = assigned.length; if (n < 2) return null;
  const men = assigned.filter(p => p.gender === 'Male').length, women = assigned.filter(p => p.gender === 'Female').length;
  const notes = [];
  if (men === n) notes.push('all men'); else if (women === n) notes.push('all women');
  else if (men / n >= 0.75) notes.push(`${men} of ${n} are men`); else if (women / n >= 0.75) notes.push(`${women} of ${n} are women`);
  if (n >= 3 && assigned.every(p => p.age_band && !['teen', '20s'].includes(p.age_band))) notes.push('no one under 30');
  return notes.join(', ') || null;
}

// Last 90 days at a glance.
export function fairness(profiles, hist) {
  const did = profiles.map(p => ({ p, n: hist.get(p.id)?.count90 || 0 })).filter(x => x.n);
  const sum = xs => xs.reduce((a, x) => a + x.n, 0), total = sum(did), pct = xs => total ? Math.round(sum(xs) / total * 100) : 0;
  return {
    total, people: did.length,
    top5: pct([...did].sort((a, b) => b.n - a.n).slice(0, 5)),
    women: pct(did.filter(x => x.p.gender === 'Female')),
    young: pct(did.filter(x => ['teen', '20s'].includes(x.p.age_band))),
  };
}

// Top people to ask for one open slot, each with plain-language reasons. Advisory only.
// wants: Map(profile_id -> active wants). usual: Set of profile ids who usually come on this weekday.
export function suggest({ session, slot, profiles, people, requests, attendance, asks, sessionSlots, hist, wants = new Map(), usual = new Set(), limit = 3 }) {
  const need = skill(slot.role), role = norm(need);
  const consent = new Map(people.map(p => [p.phone, p.status]));
  const busy = new Set(sessionSlots.filter(s => s.assigned_profile_id).map(s => s.assigned_profile_id));
  const askedHere = new Set(asks.filter(a => a.slot_id === slot.id).map(a => a.profile_id));
  const requested = new Set(requests.filter(r => r.slot_id === slot.id && r.status === 'pending').map(r => r.profile_id));
  const att = new Map(attendance.filter(a => a.session_id === session.id).map(a => [a.profile_id, a.status]));

  const out = [];
  for (const p of profiles) {
    const wanted = (wants.get(p.id) || []).some(w => norm(w) === role);
    if (!p.active || !(wanted || (p.can || []).some(c => norm(skill(c)) === role))) continue;
    // Requests are listed on their own, so they aren't repeated here.
    if (isAway(p, session.date) || att.get(p.id) === 'no' || busy.has(p.id) || askedHere.has(p.id) || requested.has(p.id)) continue;

    const h = hist.get(p.id) || { last: {}, count90: 0, asked: 0, yes: 0, no: 0, noReply: 0, credit: 0, noShows: 0 };
    let score = 0; const reasons = [];
    if (wanted) { score += 5; reasons.push(`wants ${need} soon`); }
    if (att.get(p.id) === 'yes') { score += 3; reasons.push('coming'); }
    else if (usual.has(p.id)) { score += 1.5; reasons.push(`usually comes ${session.label ? session.label.slice(0, 3) : 'this day'}`); }
    const last = h.last[role];
    if (!last) { score += 2; reasons.push(`never done ${need}`); }
    else { const w = weeksBetween(last, session.date); score += Math.min(w / 3, 4); reasons.push(w < 1 ? `did ${need} this week` : `${w} week${w === 1 ? '' : 's'} since ${need}`); }
    if (h.credit) { score += 2; reasons.push('said yes before, not used'); }
    const words = yesWords(h);
    score += { 'usually says yes': 2, 'sometimes says yes': 1, 'often no reply': -1.5, 'often says no': -1.5 }[words] || 0;
    reasons.push(words);
    if (h.count90 === 0) { score += 1; reasons.push('no varos in 90 days'); } else score -= Math.min(h.count90 * 0.6, 4);
    if (h.noShows) { score -= h.noShows; reasons.push(`${h.noShows} no-show${h.noShows > 1 ? 's' : ''}`); }
    const textable = consent.get(p.phone) === 'subscribed';
    if (!textable) { score -= 0.5; }
    out.push({ profile_id: p.id, name: p.name, score, reasons: textable ? reasons.slice(0, 4) : [...reasons.slice(0, 4), "can't be texted"], textable });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
