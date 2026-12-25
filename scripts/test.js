// Offline checks: grammar, replies, signature, and the webhook handler with a fake request.
import assert from 'node:assert/strict';
import { parse } from '../lib/grammar.js';
import { reply } from '../lib/replies.js';
import { expectedSignature } from '../lib/twilio.js';
import { askFromBody, askFromPayload, ASK_BODY, encodePayload } from '../lib/ask.js';

const now = new Date('2026-12-02T12:00:00'); // a Wednesday
const cases = [
  ['whats free friday', 'free', 'Fri', null],
  ["what's open thu", 'free', 'Thu', null],
  ['free', 'free', null, null],
  ['coming fri', 'coming', 'Fri', null],
  ['I am coming thursday', 'coming', 'Thu', null],
  ['not coming fri', 'notcoming', 'Fri', null],
  ["can't make it thursday", 'notcoming', 'Thu', null],
  ['ginan fri', 'request', 'Fri', 'Ginan'],
  ['can I do first dua on friday', 'request', 'Fri', 'First dua'],
  ['gatpat friday', 'request', 'Fri', 'Gatpat dua'],
  ['tasbih', 'request', null, 'Tasbih'],
  ['yes', 'yes', null, null],
  ['Yes!', 'yes', null, null],
  ['no sorry', 'no', null, null],
  ['my varos', 'mine', null, null],
  ['hi', 'menu', null, null],
  ['Ya Ali Madad', 'menu', null, null],
  ['', 'menu', null, null],
  ['tomorrow', 'free', 'Thu', null],
  ['I want to do ginan soon', 'want', null, 'Ginan'],
  ['asdf qwerty', 'unknown', null, null],
];
for (const [text, intent, day, role] of cases) {
  const p = parse(text, now);
  assert.equal(p.intent, intent, `intent for "${text}": got ${p.intent}`);
  assert.equal(p.day, day, `day for "${text}": got ${p.day}`);
  assert.equal(p.role, role, `role for "${text}": got ${p.role}`);
}
console.log(`grammar ok (${cases.length} cases)`);

assert.match(reply('free fri', null, now).text, /Fri 4 Dec: First dua, Firman/);
assert.match(reply('ginan fri', null, now).text, /already taken/);
assert.match(reply('firman fri', null, now).text, /Request sent/);
assert.match(reply('coming thu', null, now).text, /coming Thu 3 Dec/);
assert.match(reply('hello', null, now).text, /FREE FRI/);
const ask = { name: 'Alim', role: 'First dua', day: 'Fri 4 Dec' };
assert.match(reply('Yes', ask, now).text, /down for First dua on Fri 4 Dec/);
assert.equal(reply('Yes', ask, now).event.type, 'ask_yes');
assert.match(reply('No', ask, now).text, /ask someone else/);
assert.match(reply('yes', null, now).text, /which one/);
console.log('replies ok');

assert.deepEqual(askFromBody(ASK_BODY('Alim', 'First dua', 'Fri 4 Dec')), ask);
assert.deepEqual(askFromPayload(encodePayload('yes', 'Alim', 'First dua', 'Fri 4 Dec')), { answer: 'yes', ...ask });
assert.equal(askFromPayload('{{4}}'), null);
console.log('ask encoding ok');

// Twilio's documented example
const sig = expectedSignature('https://mycompany.com/myapp.php?foo=1&bar=2',
  { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' }, '12345');
assert.equal(sig, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=' /* verified against twilio@5 getExpectedTwilioSignature */);
console.log('signature ok');

// Handler with a fake request (validation skipped)
process.env.SKIP_TWILIO_VALIDATION = '1';
const { default: handler } = await import('../api/whatsapp.js');
const fake = (body) => {
  const res = { headers: {}, code: 0, out: '', setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, send(s) { this.out = s; return this; }, json(o) { this.out = JSON.stringify(o); return this; }, end() {} };
  return [{ method: 'POST', url: '/api/whatsapp', headers: { host: 'x' }, body }, res];
};
let [req, res] = fake({ From: 'whatsapp:+15125550000', Body: 'free fri' });
await handler(req, res);
assert.equal(res.code, 200); assert.match(res.out, /<Message>/); assert.match(res.out, /First dua, Firman/);
[req, res] = fake({ From: 'whatsapp:+15125550000', Body: 'Yes', ButtonText: 'Yes', ButtonPayload: encodePayload('yes', 'Alim', 'First dua', 'Fri 4 Dec') });
await handler(req, res);
assert.match(res.out, /down for First dua on Fri 4 Dec/);
[req, res] = fake({ From: 'whatsapp:+15125550000', Body: 'Ginan <b>fri</b> & stuff' });
await handler(req, res);
assert.doesNotMatch(res.out, /<b>/);
console.log('handler ok');

// SMS flow against an in-memory db
const { setDb, memoryDb } = await import('../lib/db.js');
const { handleInbound, WELCOME, NOT_SIGNED_UP, askText } = await import('../lib/sms.js');
const mem = memoryDb(); setDb(mem);
const P = '+15125550111';
assert.equal((await handleInbound(P, 'hello')).text, NOT_SIGNED_UP);
assert.equal((await handleInbound(P, ' join ')).text, WELCOME);
assert.equal(mem._state.people.get(P).status, 'subscribed');
assert.match((await handleInbound(P, 'yes')).text, /no open request/);
await mem.createAsk({ phone: P, name: 'Alim', role: 'Ginan', day: 'Fri 9 Jan' });
let r = await handleInbound(P, 'Yes!');
assert.equal(r.event, 'ask_yes'); assert.match(r.text, /confirm Ginan on Fri 9 Jan/);
assert.equal(mem._state.asks[0].status, 'yes');
await mem.createAsk({ phone: P, name: 'Alim', role: 'Tasbih', day: 'Thu 8 Jan' });
assert.equal((await handleInbound(P, 'no sorry')).event, 'ask_no');
assert.equal((await handleInbound(P, 'HELP')).text, null);
assert.equal((await handleInbound(P, 'Stop')).text, null);
assert.equal(mem._state.people.get(P).status, 'stopped');
assert.equal((await handleInbound(P, 'yes')).event, 'start');
assert.equal(mem._state.people.get(P).status, 'subscribed');
assert.deepEqual(mem._state.consent.map(c => c.event), ['join', 'stop', 'start']);
assert.equal(WELCOME, "Volunteer Coordination by Savja Holdings LLC: You're signed up for volunteer requests, confirmations and reminders. Message frequency varies. Msg & data rates may apply. Reply HELP for help or STOP to opt out. Terms: varosignup.org/terms Privacy: varosignup.org/privacy");
assert.match(askText({ name: 'A', role: 'Ginan', day: 'Fri 9 Jan', time: '7:30 PM' }), /Ginan on Fri 9 Jan at 7:30 PM\? Reply YES or NO/);

// The whole conversation, one shared phone
{
  const day = (id, date, label, roles) => ({ id, date, label, title: '', slots: roles.map(([role, who], i) => ({ id: id * 10 + i, session_id: id, role, assigned_profile_id: who || null })) });
  const m = memoryDb({ sessions: [day(1, '2099-01-08', 'Thu 8 Jan', [['First dua', 99], ['Second dua'], ['Ginan', 99]]), day(2, '2099-01-09', 'Fri 9 Jan', [['Ginan'], ['Firman']])] }); setDb(m);
  const Q = '+15125550333', t = async x => (await handleInbound(Q, x));
  await t('JOIN');
  assert.equal((await t('ginan fri')).event, 'ask_name');
  assert.match((await t('Nadia K')).text, /Requested Ginan Fri 9 Jan for Nadia K/);
  assert.equal(m._state.requests.length, 1);
  assert.match((await t("what's free fri")).text, /Open Fri 9 Jan: Ginan and Firman/);
  assert.match((await t('ginan thu')).text, /taken Thu 8 Jan/);
  assert.match((await t('dua thu')).text, /Requested Second dua/);
  assert.match((await t('first dua thu')).text, /taken/);
  assert.match((await t('firman 9 jan')).text, /Requested Firman Fri 9 Jan/);
  assert.match((await t('coming january 8th')).text, /coming Thu 8 Jan/);
  assert.match((await t('firman 20 feb')).text, /Nothing is posted/);
  m._state.requests.pop();
  assert.match((await t('ginan')).text, /open Fri 9 Jan/);
  assert.match((await t('I want to do ginan soon')).text, /wants Ginan soon/);
  assert.match((await t('not coming fri')).text, /not coming Fri 9 Jan\. You had requested Ginan/);
  await m.createProfile(Q, 'Zahra K');
  assert.equal((await t('coming fri')).event, 'ask_who');
  assert.match((await t('zahra')).text, /Zahra K is coming Fri/);
  assert.match((await t('my varos')).text, /Zahra K:/); // still about Zahra
  assert.match((await t('nadia coming fri')).text, /Nadia K is coming/);
  assert.match((await t('my varos nadia')).text, /Nadia K: Requested: Second dua Thu 8 Jan; Ginan Fri 9 Jan\. Wants soon: Ginan/);
  const [n, z] = m._state.profiles;
  await m.createAsk({ phone: Q, name: 'Nadia K', profile_id: n.id, role: 'Firman', day: 'Fri 9 Jan' });
  await m.createAsk({ phone: Q, name: 'Zahra K', profile_id: z.id, role: 'Ginan', day: 'Fri 9 Jan' });
  assert.equal((await t('yes')).event, 'which_ask');
  assert.equal((await t('yes 2')).ask.name, 'Nadia K');
  assert.equal((await t('no')).ask.name, 'Zahra K');
  assert.equal((await t('blah')).event, 'unknown');
}
console.log('sms flow ok');

// "Still good?" checks: only one sent today, to the person who has it now, turns off the automatic one
{
  const { askedToday } = await import('../lib/actions.js');
  const { texts } = await import('../lib/messaging.js');
  const slot = { id: 5, assigned_profile_id: 7 }, a = { kind: 'dayof', slot_id: 5, profile_id: 7, sent_at: '2026-12-31T14:00:00Z' };
  assert.equal(askedToday([a], slot, '2026-12-31'), true);
  assert.equal(askedToday([{ ...a, sent_at: '2026-12-29T14:00:00Z' }], slot, '2026-12-31'), false);
  assert.equal(askedToday([{ ...a, sent_at: '2027-01-01T03:00:00Z' }], slot, '2026-12-31'), true); // 9 PM in Austin
  assert.equal(askedToday([{ ...a, profile_id: 8 }], slot, '2026-12-31'), false);
  assert.equal(askedToday([{ ...a, kind: 'ask' }], slot, '2026-12-31'), false);
  assert.match(texts.dayof({ name: 'A', role: 'Ginan', day: 'Thu 31 Dec', time: '7:30 PM' }), /still good for Ginan on Thu 31 Dec at 7:30 PM\?/);
  assert.match(texts.dayof({ name: 'A', role: 'Ginan', day: 'Thu 31 Dec', tonight: true }), /still good for Ginan tonight\?/);
}
console.log('checks ok');

// SMS webhook handler
const { default: smsHandler } = await import('../api/sms.js');
[req, res] = fake({ From: '+15125550222', Body: 'JOIN', MessageSid: 'SM1' });
req.url = '/api/sms';
await smsHandler(req, res);
assert.equal(res.code, 200); assert.match(res.out, /signed up for volunteer requests/); assert.match(res.out, /Msg &amp; data/);
[req, res] = fake({ From: '+15125550222', Body: 'STOP' });
await smsHandler(req, res);
assert.match(res.out, /<Response\/>/);
console.log('sms handler ok');

// Roster views
const R = await import('../lib/roster.js');
const today = '2026-01-07';
const sessions = [
  { id: 1, date: '2026-01-09', title: 'Friday', time: '7:30 PM', released: true },
  { id: 2, date: '2026-01-15', title: 'Thursday', released: false },
  { id: 3, date: '2025-12-12', title: 'Old Friday', released: true },
];
const slots = [
  { id: 10, session_id: 1, role: 'Ginan', position: 2, assigned_profile_id: null },
  { id: 11, session_id: 1, role: 'First dua', position: 0, assigned_profile_id: 7 },
  { id: 12, session_id: 1, role: 'Tasbih', position: 1, assigned_profile_id: 8 },
  { id: 20, session_id: 2, role: 'Ginan', position: 0, assigned_profile_id: null },
  { id: 30, session_id: 3, role: 'Ginan', position: 0, assigned_profile_id: 9 },
];
const pub = R.publicView(sessions, slots, today);
assert.equal(pub.length, 1);
assert.deepEqual(pub[0].roles.map(r => r.role), ['First dua', 'Tasbih', 'Ginan']);
assert.ok(!JSON.stringify(pub).includes('assigned'));
const vol = R.volunteerView({ sessions, slots, requests: [{ slot_id: 10, profile_id: 7, status: 'pending' }], attendance: [{ session_id: 1, profile_id: 7, status: 'yes' }], asks: [{ id: 5, profile_id: 7, status: 'sent', role: 'Ginan', day: 'Fri 9 Jan', kind: 'ask' }, { id: 6, profile_id: 8, status: 'sent' }] }, 7, today);
assert.deepEqual(vol.sessions[0].roles.map(r => r.state), ['mine', 'full', 'open']);
assert.equal(vol.sessions[0].roles[2].requested, true);
assert.equal(vol.sessions[0].coming, 'yes');
assert.deepEqual(vol.asks.map(a => a.id), [5]);
const profiles = [
  { id: 7, name: 'Nadia', phone: '+1', can: ['Ginan', 'First dua'], active: true },
  { id: 8, name: 'Karim', phone: '+2', can: ['ginan'], active: true },
  { id: 9, name: 'Aly', phone: '+3', can: ['Ginan'], active: true },
  { id: 10, name: 'Noor', phone: '+4', can: ['Ginan'], active: true, away_until: '2026-01-20' },
  { id: 11, name: 'Amin', phone: '+5', can: ['Ginan'], active: true },
  { id: 12, name: 'Zara', phone: '+6', can: ['Tasbih'], active: true },
];
const people = [{ phone: '+3', status: 'subscribed' }, { phone: '+5', status: 'subscribed' }];
const asks = [];
const hist = R.history({ sessions, slots, asks }, today);
assert.equal(hist.get(9).last.ginan, '2025-12-12');
const sug = R.suggest({ session: { ...sessions[0], id: 1 }, slot: slots[0], profiles, people, requests: [{ slot_id: 10, profile_id: 11, status: 'pending' }], attendance: [{ session_id: 1, profile_id: 9, status: 'no' }], asks, sessionSlots: slots.filter(x => x.session_id === 1), hist });
assert.deepEqual(sug.map(x => x.name), []); // 7,8 busy; 9 not coming; 10 away; 11 already requested; 12 can't
assert.ok(R.suggest({ session: sessions[0], slot: slots[0], profiles: [{ id: 12, name: 'Zara', phone: '+6', can: [], active: true }], wants: new Map([[12, ['Ginan']]]), people, requests: [], attendance: [], asks, sessionSlots: [], hist })[0].reasons.includes('wants Ginan soon'));
assert.equal(R.isAway({ away_from: '2026-01-05', away_until: '2026-01-10' }, '2026-01-04'), false);
assert.equal(R.isAway({ away_from: '2026-01-05', away_until: '2026-01-10' }, '2026-01-10'), true);
assert.deepEqual(R.dayStatus({ roles: ['Ginan'] }), { status: 'yes', clash: null });
assert.deepEqual(R.dayStatus({ away: true }), { status: 'no', clash: null });
assert.deepEqual(R.dayStatus({ away: true, roles: ['Ginan'] }), { status: 'no', clash: 'away' });
assert.deepEqual(R.dayStatus({ said: 'no', roles: ['Ginan'] }), { status: 'no', clash: 'not coming' });
assert.deepEqual(R.dayStatus({ said: 'yes', away: true }), { status: 'yes', clash: 'away' });
const wp = { want_since: { Ginan: '2026-01-01', Dua: '2026-01-01' } };
assert.deepEqual(R.activeWants(wp, [{ role: 'First dua', date: '2026-01-02' }, { role: 'Ginan', date: '2025-12-20' }], '2026-01-07'), ['Ginan']); // did a dua since asking
assert.deepEqual(R.activeWants(wp, [{ role: 'First dua', date: '2026-01-07' }], '2026-01-07'), ['Ginan', 'Dua']); // not over until the day passes
assert.equal(R.balance([{ gender: 'Male', age_band: '20s' }, { gender: 'Male' }]), 'all men');
assert.deepEqual(R.skills(['First dua', 'Tasbih', 'Second dua', 'Gatpat dua']), ['Dua', 'Tasbih', 'Gatpat dua']);
console.log('roster ok');

// Fake data makes sense
{
  const { buildDemo } = await import('../lib/demo.js');
  for (const t of ['2026-12-25', '2026-12-27', '2026-12-31']) {
    const d = buildDemo(t);
    assert.equal(d.up.length, 8); assert.ok(d.attendance.length < 900 && d.asks.length < 900);
    assert.ok(d.slots.every(x => x.who === null || d.people[x.who].can.includes(R.skill(x.role))), 'only people who can do it');
    assert.ok([...d.asks, ...d.requests, ...d.attendance].every(x => d.people[x.i]));
    assert.equal(new Set(d.attendance.map(a => a.s + '|' + a.i)).size, d.attendance.length, 'one attendance row each');
    assert.equal(new Set(d.requests.map(a => a.slot + '|' + a.i)).size, d.requests.length);
  }
}
console.log('demo ok');

// Login tokens
process.env.SESSION_SECRET = 'test-secret';
const A = await import('../lib/auth.js');
const tok = A.makeToken('+15125550123', 1000);
assert.equal(A.readToken(tok, 2000).phone, '+15125550123');
assert.equal(A.readToken(tok.slice(0, -2) + 'xx', 2000), null);
assert.equal(A.readToken(tok, 1000 + 91 * 864e5), null);
assert.match(A.newCode(), /^\d{6}$/);
console.log('auth ok');

// Messaging consent + stub
const M = await import('../lib/messaging.js');
const mem2 = memoryDb(); setDb(mem2);
await mem2.upsertPerson({ phone: '+15125550999', status: 'pending' });
await assert.rejects(M.sendText({ phone: '+15125550999', body: 'hi' }), /JOIN/);
await mem2.upsertPerson({ phone: '+15125550999', status: 'subscribed' });
assert.equal((await M.sendText({ phone: '+15125550999', body: 'hi', kind: 'ask' })).status, 'stub');
assert.equal(mem2._state.messages.at(-1).status, 'stub');
await mem2.upsertPerson({ phone: '+15125550999', status: 'stopped' });
await assert.rejects(M.sendText({ phone: '+15125550999', body: 'code', requireConsent: false }), /STOP/);
console.log('messaging ok');
console.log('ALL OK');
