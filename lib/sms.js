// SMS conversation logic. Pure apart from the db calls, so it is easy to test.
import { db } from './db.js';
import { parse } from './grammar.js';

const TAG = 'varosignup.org:';

// Must match the opt-in message registered with the A2P campaign, word for word.
export const WELCOME =
  "Volunteer Coordination by Savja Holdings LLC: You're signed up for volunteer requests, confirmations and reminders. " +
  'Message frequency varies. Msg & data rates may apply. Reply HELP for help or STOP to opt out. ' +
  'Terms: varosignup.org/terms Privacy: varosignup.org/privacy';

export const NOT_SIGNED_UP =
  `${TAG} To get volunteer texts, reply JOIN. Details: varosignup.org/signup`;

export const askText = ({ name, role, day, time }) =>
  `${TAG} Hi ${name}, can you volunteer for ${role} on ${day}${time ? ` at ${time}` : ''}? Reply YES or NO. Reply STOP to opt out.`;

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

  const { intent } = parse(body);
  if (intent === 'yes' || intent === 'no') {
    const ask = await db.latestOpenAsk(phone);
    if (!ask) return { text: `${TAG} Thanks! There's no open request right now. The admin will text you when one comes up.`, event: 'answer_no_ask' };
    await db.answerAsk(ask.id, intent);
    return intent === 'yes'
      ? { text: `${TAG} Thanks${ask.name ? ` ${ask.name}` : ''}! The admin will confirm ${ask.role} on ${ask.day} with you.`, event: 'ask_yes', ask }
      : { text: `${TAG} No problem, thanks for letting us know.`, event: 'ask_no', ask };
  }

  return { text: `${TAG} Thanks! The admin will text you when there's a volunteer request. Reply YES or NO to requests, HELP for help, STOP to opt out.`, event: 'other' };
}

export async function sendSms(to, body) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_SMS_FROM: from, TWILIO_MESSAGING_SERVICE_SID: svc } = process.env;
  if (!sid || !token || !(from || svc)) throw new Error('Missing env: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SMS_FROM');
  const form = new URLSearchParams({ To: to, Body: body });
  if (svc) form.set('MessagingServiceSid', svc); else form.set('From', from);
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${j.message || JSON.stringify(j)}`);
  return j;
}
