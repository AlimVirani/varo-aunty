// Made-up jamat for trying the site. Everyone has a 555 number, which is never real, so it can all be cleared in one go.
import { sb, eq } from './sb.js';
import { dayLabel, todayLocal } from './http.js';
import { skill, shift } from './roster.js';
import { TEST_USER, TEST_ADMIN, ensureTestAccount } from './testmode.js';

const THU = ['First dua', 'Tasbih', 'Ginan', 'Firman', 'Second dua'], FRI = ['First dua', 'Tasbih', 'Ginan', 'Firman', 'Gatpat dua'];
const F = 'Female', M = 'Male', D = 'Dua', T = 'Tasbih', G = 'Ginan', R = 'Firman', P = 'Gatpat dua';

// name, gender, age, can, share of past varos, chance of yes when asked, usual days, extra
const PEOPLE = [
  ['Amin Merchant', M, '60s', [R, D], 9, .95, 'TF', { notes: 'Always early. Try not to lean on him.' }],
  ['Rahim Manji', M, '60s', [D, P, T, R], 8, .9, 'TF'],
  ['Nadia Karim', F, '40s', [D, P, T], 7, .9, 'TF'],
  ['Karim Panjwani', M, '50s', [T, G], 6, .7, 'T'],
  ['Rozina Thobani', F, '60s', [G], 5, .85, 'TF'],
  ['Noor Ali', F, '50s', [D, P, T], 3, .8, 'F'],
  ['Farah Somani', F, '40s', [D, G], 2, .8, 'F', { want: [G] }],
  ['Aly Jiwani', M, '20s', [G], 2, .8, 'F', { want: [G] }],
  ['Hussein Dhanani', M, '40s', [R, P], 2, .6, 'F', { away: [2, 24] }],
  ['Zahra Karim', F, 'teen', [T, G], 1, .4, 'F', { phoneOf: 'Nadia Karim', want: [G], notes: "On Nadia's phone." }],
  ['Sameer Manji', M, 'teen', [T, D], 1, .8, 'F', { phoneOf: 'Rahim Manji' }],
  ['Gulshan Bhimani', F, '70s+', [D, P, T], 1, .9, 'TF', { status: 'pending', notes: "Doesn't text. Call her." }],
  ['Yasmin Hirani', F, '20s', [D], 0, .9, 'F', { want: [D], notes: 'First timer. Pair with Nadia.' }],
  ['Salima Rajan', F, '30s', [D, G], 1, .25, 'F'],
  ['Imran Lakhani', M, '30s', [R, D], 1, .5, 'T'],
  ['Shaila Virji', F, '30s', [G, T], 1, .75, 'TF'],
  ['Zain Charania', M, '20s', [T, D], 0, .85, 'TF', { want: [T] }],
  ['Alia Momin', F, '20s', [G, T], 0, .9, 'F'],
  ['Nizar Kassam', M, '70s+', [R, D], 2, .7, 'T'],
  ['Parviz Ladak', M, '50s', [P, D], 1, .1, 'F', { silent: true }],
  ['Khadija Noorani', F, '50s', [R], 1, .7, 'TF'],
  ['Arman Sayani', M, 'teen', [T], 0, .8, 'F'],
  ['Laila Gilani', F, '40s', [D, T], 0, .5, ''],
  ['Faisal Dossa', M, '30s', [G], 0, .3, 'F', { status: 'stopped' }],
  ['Munira Jessa', F, '60s', [P, D, R], 2, .85, 'TF', { away: [-3, 9] }],
  ['Rehan Surani', M, '20s', [D, R], 0, .8, 'T', { want: [R] }],
];

// Same data every time.
function dice(seed) { return () => { let t = seed = (seed + 0x6D2B79F5) | 0; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 2 ** 32; }; }

// Plain rows with array positions in place of ids. Pure, so it can be tested.
export function buildDemo(today) {
  const rnd = dice(7), wd = d => new Date(d + 'T12:00:00Z').getUTCDay();
  const people = PEOPLE.map(([name, gender, age_band, can, share, yes, usual, x = {}], i) => ({
    name, gender, age_band, can, share, yes, usual, silent: x.silent, status: x.status || 'subscribed', notes: x.notes || null,
    phone: `+1555555${String(2000 + (x.phoneOf ? PEOPLE.findIndex(p => p[0] === x.phoneOf) : i))}`,
    away_from: x.away ? shift(today, x.away[0]) : null, away_until: x.away ? shift(today, x.away[1]) : null,
    want_since: Object.fromEntries((x.want || []).map(w => [w, shift(today, -6)])),
  }));
  const sessions = [], slots = [], asks = [], attendance = [], requests = [];
  const add = (date, past) => {
    const thu = wd(date) === 4;
    sessions.push({ date, title: thu ? 'Thursday' : 'Friday', time: '7:30 PM', released: true, day_of_check: true, demo: true, past });
    const s = sessions.length - 1;
    (thu ? THU : FRI).forEach((role, position) => slots.push({ s, role, position, who: null, no_show: false }));
    return s;
  };
  const awayOn = (p, d) => p.away_until && d >= p.away_from && d <= p.away_until;
  const comes = (p, d) => p.usual.includes(wd(d) === 4 ? 'T' : 'F');

  for (let n = -84; n < 0; n++) { // the last 12 weeks
    const date = shift(today, n); if (![4, 5].includes(wd(date))) continue;
    const s = add(date, true), used = new Set();
    for (const sl of slots.filter(x => x.s === s)) {
      const pool = people.map((p, i) => ({ p, i })).filter(({ p, i }) => p.share && !used.has(i) && p.can.includes(skill(sl.role)) && !awayOn(p, date));
      // Now and then someone says no or doesn't answer first.
      for (const { p, i } of people.map((p, i) => ({ p, i })).filter(({ p }) => p.can.includes(skill(sl.role)) && p.yes < .55)) if (rnd() < .12) {
        asks.push({ i, slot: slots.indexOf(sl), status: rnd() < p.yes ? 'yes' : p.silent || rnd() < .4 ? 'sent' : 'no', sent: shift(date, -3) });
      }
      let roll = rnd() * pool.reduce((a, x) => a + x.p.share, 0);
      const pick = pool.find(x => (roll -= x.p.share) <= 0) || pool[0]; if (!pick) continue;
      sl.who = pick.i; used.add(pick.i); sl.no_show = pick.p.yes < .6 && rnd() < .3;
      if (rnd() < .75) asks.push({ i: pick.i, slot: slots.indexOf(sl), status: 'yes', sent: shift(date, -4) });
    }
    people.forEach((p, i) => { if (used.has(i) || (comes(p, date) && rnd() < .8)) attendance.push({ s, i, status: 'yes' }); });
  }
  const up = [];
  for (let n = 0; up.length < 8; n++) { const d = shift(today, n); if ([4, 5].includes(wd(d))) up.push(add(d, false)); }
  const idx = name => people.findIndex(p => p.name === name);
  const slotOf = (k, role) => slots.findIndex(x => x.s === up[k] && x.role === role);
  const fill = (k, role, name) => { const sl = slots[slotOf(k, role)]; if (sl) sl.who = idx(name); };
  const ask = (k, role, name, status) => { const j = slotOf(k, role); if (j >= 0) asks.push({ i: idx(name), slot: j, status, sent: shift(today, -1) }); };
  const req = (k, role, name) => { const j = slotOf(k, role); if (j >= 0) requests.push({ i: idx(name), slot: j }); };
  const said = (k, name, status) => attendance.push({ s: up[k], i: idx(name), status });

  // Days count from today, whichever of Thursday or Friday comes first.
  fill(0, 'First dua', 'Rahim Manji'); fill(0, 'Tasbih', 'Karim Panjwani'); fill(0, 'Firman', 'Amin Merchant'); fill(0, 'Ginan', 'Rozina Thobani');
  said(0, 'Karim Panjwani', 'no');                                             // confirmed, then not coming
  fill(1, 'Firman', 'Amin Merchant'); fill(1, 'Tasbih', 'Nadia Karim');
  req(1, 'Ginan', 'Aly Jiwani'); ask(1, 'Ginan', 'Shaila Virji', 'yes'); ask(1, 'Ginan', 'Salima Rajan', 'no');
  ask(1, 'Second dua', 'Parviz Ladak', 'sent'); ask(1, 'Gatpat dua', 'Parviz Ladak', 'sent');
  fill(2, 'First dua', 'Noor Ali'); ask(2, 'First dua', 'Yasmin Hirani', 'yes'); // said yes, not used
  req(2, 'Firman', 'Hussein Dhanani');                                         // requested while away
  req(2, 'Tasbih', 'Zain Charania'); req(3, 'First dua', 'Yasmin Hirani');
  ask(3, 'Tasbih', 'Noor Ali', 'sent'); fill(4, 'Firman', 'Nizar Kassam');
  for (const [n, st] of [['Farah Somani', 'yes'], ['Alia Momin', 'yes'], ['Zain Charania', 'yes'], ['Rahim Manji', 'no']]) said(1, n, st);
  for (const [n, st] of [['Aly Jiwani', 'yes'], ['Farah Somani', 'yes'], ['Arman Sayani', 'yes'], ['Imran Lakhani', 'no']]) said(2, n, st);
  return { people, sessions, slots, asks, attendance, requests, up };
}

export async function clearDemo() {
  await sb.remove('sessions', { demo: 'eq.true' }); // slots, requests and attendance go with them
  const fake = 'like.+1555555*';
  await sb.remove('asks', { phone: fake });
  await sb.remove('messages', { phone: fake });
  for (const t of ['profiles', 'consent_log', 'people']) await sb.remove(t, { phone: 'like.+15555552*' }); // not Test User or Test Admin
  await sb.update('people', { phone: eq(TEST_USER) }, { status: 'subscribed', pending: null });
}

export async function fillDemo() {
  await clearDemo();
  const today = todayLocal(), d = buildDemo(today), at = date => `${date}T18:00:00Z`;
  const me = await ensureTestAccount(TEST_USER); await ensureTestAccount(TEST_ADMIN);

  await sb.insert('people', [...new Map(d.people.map(p => [p.phone, { phone: p.phone, status: p.status, subscribed_at: p.status === 'pending' ? null : at(shift(today, -90)), stopped_at: p.status === 'stopped' ? at(shift(today, -20)) : null }])).values()]);
  const rows = await sb.insert('profiles', d.people.map(({ phone, name, gender, age_band, can, notes, away_from, away_until, want_since }) => ({ phone, name, gender, age_band, can, notes, away_from, away_until, want_since })));
  const pid = new Map(rows.map(r => [r.name, r.id])), who = i => pid.get(d.people[i].name);
  const ses = new Map((await sb.insert('sessions', d.sessions.map(({ past, ...s }) => s))).map(s => [s.date, s.id]));
  const sid = i => ses.get(d.sessions[i].date);

  // Test User: a ginan 9 weeks ago, and First dua next Thursday.
  const thu = d.up.find((s, k) => k && d.sessions[s].title === 'Thursday');
  const mine = [d.slots.findIndex(x => x.role === 'Ginan' && d.sessions[x.s].date >= shift(today, -65)), d.slots.findIndex(x => x.s === thu && x.role === 'First dua')];
  const key = x => `${x.session_id}|${x.role}`;
  const slotRows = d.slots.map((x, j) => ({ session_id: sid(x.s), role: x.role, position: x.position, no_show: mine.includes(j) ? false : x.no_show, assigned_profile_id: mine.includes(j) ? me.id : x.who === null ? null : who(x.who), confirmed_at: mine.includes(j) || x.who !== null ? at(shift(d.sessions[x.s].date, -3)) : null }));
  const slotId = new Map((await sb.insert('slots', slotRows)).map(r => [key(r), r.id]));
  const slot = j => slotId.get(key(slotRows[j]));

  await sb.insert('asks', d.asks.map(a => { const p = d.people[a.i], sl = d.slots[a.slot]; return { phone: p.phone, name: p.name, role: sl.role, day: dayLabel(d.sessions[sl.s].date), slot_id: slot(a.slot), profile_id: who(a.i), kind: 'ask', status: a.status, sent_at: at(a.sent), answered_at: a.status === 'sent' ? null : at(a.sent) }; }));
  await sb.insert('attendance', d.attendance.map(a => ({ session_id: sid(a.s), profile_id: who(a.i), status: a.status, source: 'demo' })));
  await sb.insert('requests', d.requests.map(r => ({ slot_id: slot(r.slot), profile_id: who(r.i) })));
  return { people: d.people.length, days: d.sessions.length };
}
