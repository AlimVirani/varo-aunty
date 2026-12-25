// Builds what each audience sees. Pure functions over plain rows, so they are easy to test.
//   public:     released upcoming sessions, each role open or filled. No names.
//   volunteer:  same, plus "mine", their requests, their attendance and their open asks.
//   admin:      everything, plus suggestions with reasons.
import { dayLabel } from './http.js';

const norm = s => String(s || '').trim().toLowerCase();

// What someone needs to be able to do for a role. First dua and Second dua are the same skill: Dua.
export const skill = role => /^(first|second)\s+dua$/i.test(String(role).trim()) ? 'Dua' : String(role).trim();
export const skills = roles => [...new Set((roles || []).map(skill).filter(Boolean))];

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

export function volunteerView({ sessions, slots, requests, attendance, asks }, profileId, today) {
  const pid = Number(profileId);
  const myRequests = new Map(requests.filter(r => r.profile_id === pid && r.status === 'pending').map(r => [r.slot_id, r]));
  const myAttendance = new Map(attendance.filter(a => a.profile_id === pid).map(a => [a.session_id, a.status]));
  const list = sessionsWithSlots(sessions.filter(s => s.released && s.date >= today), slots).map(s => ({
    id: s.id, date: s.date, label: s.label, title: s.title, time: s.time,
    coming: myAttendance.get(s.id) || null,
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
  const h = new Map();
  const get = id => { if (!h.has(id)) h.set(id, { last: {}, count90: 0, asked: 0, yes: 0, no: 0, noReply: 0 }); return h.get(id); };
  const cutoff90 = shift(today, -90);
  for (const sl of slots) {
    const d = date.get(sl.session_id);
    if (!sl.assigned_profile_id || !d || d >= today) continue;
    const x = get(sl.assigned_profile_id), r = norm(skill(sl.role));
    if (!x.last[r] || x.last[r] < d) x.last[r] = d;
    if (d >= cutoff90) x.count90++;
  }
  for (const a of asks) {
    if (!a.profile_id || a.kind === 'dayof') continue;
    const x = get(a.profile_id);
    x.asked++;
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

// Top people to ask for one open slot, each with plain-language reasons. Advisory only.
export function suggest({ session, slot, profiles, people, requests, attendance, asks, sessionSlots, hist, limit = 3 }) {
  const role = norm(skill(slot.role));
  const consent = new Map(people.map(p => [p.phone, p.status]));
  const busy = new Set(sessionSlots.filter(s => s.assigned_profile_id).map(s => s.assigned_profile_id));
  const askedHere = new Set(asks.filter(a => a.slot_id === slot.id && a.status !== 'no').map(a => a.profile_id));
  const requested = new Set(requests.filter(r => r.slot_id === slot.id && r.status === 'pending').map(r => r.profile_id));
  const att = new Map(attendance.filter(a => a.session_id === session.id).map(a => [a.profile_id, a.status]));

  const out = [];
  for (const p of profiles) {
    const wants = (p.want || []).some(c => norm(skill(c)) === role);
    if (!p.active || !(wants || (p.can || []).some(c => norm(skill(c)) === role))) continue;
    if (p.away_until && p.away_until >= session.date) continue;
    if (att.get(p.id) === 'no' || busy.has(p.id) || askedHere.has(p.id)) continue;

    const h = hist.get(p.id) || { last: {}, count90: 0, asked: 0, yes: 0, no: 0, noReply: 0 };
    let score = 0; const reasons = [];
    if (requested.has(p.id)) { score += 6; reasons.push('asked for it'); }
    if (wants) { score += 5; reasons.push(`wants ${skill(slot.role)} soon`); }
    if (att.get(p.id) === 'yes') { score += 3; reasons.push('coming'); }
    const last = h.last[role];
    if (!last) { score += 2; reasons.push(`never done ${skill(slot.role)}`); }
    else { const w = weeksBetween(last, session.date); score += Math.min(w / 2, 4); reasons.push(`last did it ${w} week${w === 1 ? '' : 's'} ago`); }
    if (h.asked < 3) reasons.push('not asked much yet');
    else {
      const rate = h.yes / h.asked;
      if (rate >= 0.6) { score += 2; reasons.push('usually says yes'); }
      else if (rate >= 0.3) { score += 1; reasons.push('sometimes says yes'); }
      else if (h.noReply > h.no) { score -= 1; reasons.push('often no reply'); }
      else { score -= 1; reasons.push('often says no'); }
    }
    if (h.count90 === 0) { score += 1; reasons.push('no varos in 90 days'); }
    const textable = consent.get(p.phone) === 'subscribed';
    if (!textable) { score -= 0.5; reasons.push("can't be texted yet"); }
    out.push({ profile_id: p.id, name: p.name, score, reasons, textable });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, limit);
}
