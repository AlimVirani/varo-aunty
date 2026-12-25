// SMS conversation logic. Pure apart from the db calls, so it is easy to test.
import { db } from './db.js';
import { parse } from './grammar.js';
import { TAG, texts } from './messaging.js';
import { todayLocal, dayLabel } from './http.js';
import { skill, isAway, activeWants } from './roster.js';

// Must match the opt-in message registered with the A2P campaign, word for word.
export const WELCOME =
  "Volunteer Coordination by Savja Holdings LLC: You're signed up for volunteer requests, confirmations and reminders. " +
  'Message frequency varies. Msg & data rates may apply. Reply HELP for help or STOP to opt out. ' +
  'Terms: varosignup.org/terms Privacy: varosignup.org/privacy';

export const NOT_SIGNED_UP =
  `${TAG} To get volunteer texts, reply JOIN. Details: varosignup.org/signup`;

export const askText = texts.ask;

// Twilio's standard keywords. Twilio itself answers STOP/START/HELP, so we only record them.
const OPT_OUT = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'REVOKE']);
const OPT_IN = new Set(['START', 'UNSTOP']);
const HELP = new Set(['HELP', 'INFO']);
const JOIN = new Set(['JOIN']);

export function keyword(body) {
  return String(body || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
}

// Returns { text } — text is null when we should not reply (Twilio replies, or nothing to say).
export async function handleInbound(phone, body) {
  const kw = keyword(body);
  const now = new Date().toISOString();
  const person = await db.getPerson(phone);
  const subscribed = person?.status === 'subscribed';

  if (OPT_OUT.has(kw)) {
    await db.upsertPerson({ phone, status: 'stopped', stopped_at: now });
    await db.logConsent(phone, 'stop', body);
    return { text: null, event: 'stop' };
  }

  if (HELP.has(kw)) return { text: null, event: 'help' };

  // YES from someone who had opted out is also a Twilio re-subscribe keyword.
  if (OPT_IN.has(kw) || (kw === 'YES' && person?.status === 'stopped')) {
    await db.upsertPerson({ phone, status: 'subscribed', subscribed_at: now });
    await db.logConsent(phone, 'start', body);
    return { text: null, event: 'start' };
  }

  if (JOIN.has(kw)) {
    await db.upsertPerson({ phone, status: 'subscribed', subscribed_at: now });
    await db.logConsent(phone, 'join', body);
    return { text: WELCOME, event: 'join' };
  }

  if (!subscribed) return { text: NOT_SIGNED_UP, event: 'not_signed_up' };

  return converse(phone, body, person);
}

const say = (text, event, extra = {}) => ({ text: `${TAG} ${text}`, event, ...extra });
export const MENU = 'You can text: FREE FRI, GINAN FRI, GINAN SOON, COMING FRI, NOT COMING FRI, MY VAROS.';
const words = s => String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
const dow = s => s.label.slice(0, 3);
const list = xs => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

// Someone named in a text: full name first, then first name if only one person here has it.
function named(profiles, body) {
  const t = ` ${words(body).join(' ')} `;
  const full = profiles.find(p => t.includes(` ${words(p.name).join(' ')} `));
  if (full) return full;
  const hits = profiles.filter(p => t.includes(` ${words(p.name)[0]} `));
  return hits.length === 1 ? hits[0] : null;
}

async function converse(phone, body, person) {
  const today = todayLocal();
  const read = text => parse(text, new Date(`${today}T12:00:00`));
  let profiles = await db.profiles(phone);
  let who = named(profiles, body);

  // Were we waiting on an answer? Good for an hour.
  const waiting = person.pending && Date.now() - new Date(person.pending.at) < 36e5 ? person.pending : null;
  if (waiting?.need) await db.setPending(phone, null);
  if (waiting?.need === 'name' && !profiles.length && ['unknown', 'free'].includes(read(body).intent) && words(body).length <= 5) {
    who = await db.createProfile(phone, String(body).trim().slice(0, 60));
    profiles = [who]; body = waiting.body;
  } else if (waiting?.need === 'who' && who && words(body).length <= words(who.name).length) body = waiting.body;

  const { intent, day, role } = read(body);

  if (intent === 'yes' || intent === 'no') return answer(phone, body, intent, who);
  if (intent === 'menu') return say(MENU, 'menu');
  if (intent === 'unknown') return say(`Sorry, I didn't get that. ${MENU}`, 'unknown');

  const days = await db.upcoming();
  // "8 Jan" or "Jan 8" beats "Fri", which means the next one.
  const m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(body);
  const date = m ? `${Number(m[1] || m[4])} ${(m[2] || m[3]).toLowerCase()}` : null;
  const target = date ? days.find(s => s.label.slice(4).toLowerCase() === date) : day ? days.find(s => dow(s) === day) : null;
  if ((date || day) && !target) return say(`Nothing is posted for ${date ? `${m[1] || m[4]} ${(m[2] || m[3])}` : day} yet.`, 'no_day');
  const open = s => s.slots.filter(sl => !sl.assigned_profile_id).map(sl => sl.role);

  if (intent === 'free') {
    if (target) return open(target).length
      ? say(`Open ${target.label}: ${list(open(target))}. To ask for one, text e.g. ${skill(open(target)[0]).toUpperCase()} ${dow(target).toUpperCase()}.`, 'free')
      : say(`${target.label} is full.`, 'free');
    const some = days.filter(s => open(s).length).slice(0, 2);
    return some.length ? say(`Open ${some.map(s => `${s.label}: ${list(open(s))}`).join('. ')}. To ask for one, text e.g. ${skill(open(some[0])[0]).toUpperCase()} ${dow(some[0]).toUpperCase()}.`, 'free') : say('Nothing is open right now.', 'free');
  }

  // Everything below is about one person, so we need to know who. On a shared phone, stay with
  // whoever they last named for an hour; every reply says the name.
  if (!who) who = profiles.length === 1 ? profiles[0] : profiles.find(p => p.id === waiting?.who) || null;
  if (!who) {
    const need = profiles.length ? 'who' : 'name';
    await db.setPending(phone, { need, body, at: new Date().toISOString() });
    return need === 'who' ? say(`Who is this for? Reply with a name: ${profiles.map(p => p.name).join(', ')}.`, 'ask_who') : say("First, what's your name?", 'ask_name');
  }

  if (profiles.length > 1) await db.setPending(phone, { who: who.id, at: new Date().toISOString() });
  const [requests, said] = await Promise.all([db.pendingRequests(who.id), db.attendance(who.id)]);
  const asked = s => s.slots.filter(sl => !sl.assigned_profile_id && requests.some(r => r.slot_id === sl.id)).map(sl => sl.role);
  const has = s => s.slots.filter(sl => sl.assigned_profile_id === who.id).map(sl => sl.role);

  if (intent === 'mine') {
    const sure = days.filter(s => has(s).length).map(s => `${list(has(s))} ${s.label}`);
    const maybe = days.filter(s => asked(s).length).map(s => `${list(asked(s))} ${s.label}`);
    const wants = activeWants(who, await db.done(who.id), today);
    const bits = [sure.length && `Confirmed: ${sure.join('; ')}.`, maybe.length && `Requested: ${maybe.join('; ')}.`, wants.length && `Wants soon: ${list(wants)}.`].filter(Boolean);
    return say(`${who.name}: ${bits.join(' ') || 'nothing yet. Text FREE to see what is open.'}`, 'mine');
  }

  if (intent === 'want') {
    const w = skill(role), wants = activeWants(who, await db.done(who.id), today);
    await db.setWants(who, [...new Set([...wants, w])]);
    return say(`Got it. The admin will see that ${who.name} wants ${w} soon.`, 'want');
  }

  if (intent === 'coming' || intent === 'notcoming') {
    const verb = intent === 'coming' ? 'COMING' : 'NOT COMING';
    if (!target) return say(`Which day? Text e.g. ${verb} ${days[0] ? dow(days[0]).toUpperCase() : 'FRI'}.`, 'which_day');
    await db.setAttendance(target.id, who.id, intent === 'coming' ? 'yes' : 'no', 'sms');
    if (intent === 'coming') return say(`Thanks, ${who.name} is coming ${target.label}.${open(target).length ? ` Still open: ${list(open(target))}.` : ''}`, 'coming');
    const clash = has(target).length ? ` You're confirmed for ${list(has(target))} that day, so the admin will follow up.` : asked(target).length ? ` You had requested ${list(asked(target))} that day. The admin will see you can't.` : '';
    return say(`Thanks, ${who.name} is not coming ${target.label}.${clash}`, 'notcoming');
  }

  // A request. "Dua" on its own means either first or second.
  const either = role === 'First dua' && !/\b(first|1st)\b/i.test(body);
  const fits = sl => either ? skill(sl.role) === 'Dua' : sl.role.toLowerCase() === role.toLowerCase();
  const label = either ? 'Dua' : role;
  if (!target) {
    const on = days.filter(s => s.slots.some(sl => fits(sl) && !sl.assigned_profile_id)).slice(0, 3);
    return on.length
      ? say(`${label} is open ${list(on.map(s => s.label))}. Text ${label.toUpperCase()} ${on.at(-1).label.slice(4).toUpperCase()}, or ${skill(role).toUpperCase()} SOON for any day.`, 'which_day')
      : say(`${label} isn't open right now. Text ${skill(role).toUpperCase()} SOON and the admin will know you want it.`, 'which_day');
  }
  if (target.slots.some(sl => fits(sl) && sl.assigned_profile_id === who.id)) return say(`${who.name} is already confirmed for ${label} ${target.label}.`, 'already');
  const slot = target.slots.find(sl => fits(sl) && !sl.assigned_profile_id);
  if (!slot) return say(`${label} is taken ${target.label}.${open(target).length ? ` Still open: ${list(open(target))}.` : ''}`, 'taken');
  await db.request(slot, who.id);
  return say(`Requested ${slot.role} ${target.label} for ${who.name}. The admin will confirm.${isAway(who, target.date) ? " Note: you're marked away that day." : ''}`, 'request');
}

// YES or NO to something the admin asked.
async function answer(phone, body, intent, who) {
  let asks = await db.openAsks(phone);
  if (!asks.length) return say("Thanks! There's no open request right now. The admin will text you when one comes up.", 'answer_no_ask');
  const pick = Number(/\b([1-9])\b/.exec(body)?.[1]);
  if (pick && asks[pick - 1]) asks = [asks[pick - 1]];
  else if (who && asks.some(a => a.profile_id === who.id)) asks = asks.filter(a => a.profile_id === who.id);
  if (asks.length > 1) {
    const w = intent.toUpperCase();
    return say(`Which one? Reply ${w} 1${asks.length === 2 ? ' or' : ','} ${w} 2${asks.length > 2 ? ' and so on' : ''}. ${asks.map((a, i) => `${i + 1}) ${a.name}, ${a.role} ${a.day}`).join(' ')}`, 'which_ask');
  }
  const [ask] = asks, name = ask.name ? ` ${ask.name}` : '';
  await db.answerAsk(ask.id, intent);
  if (ask.kind === 'dayof') return intent === 'yes' ? say(`Thanks${name}, see you ${ask.day === dayLabel(todayLocal()) ? 'tonight' : ask.day}!`, 'dayof_yes', { ask }) : say('Thanks for letting us know. The admin will follow up.', 'dayof_no', { ask });
  return intent === 'yes' ? say(`Thanks${name}! The admin will confirm ${ask.role} on ${ask.day} with you.`, 'ask_yes', { ask }) : say('No problem, thanks for letting us know.', 'ask_no', { ask });
}
