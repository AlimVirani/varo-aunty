// All outbound texts go through here.
// MESSAGING_MODE=live sends through Twilio. Anything else is "stub": the text is logged, not sent.
// Texts only go to households that opted in (texted JOIN), except login codes they asked for.
import { db } from './db.js';
import { isFake } from './testmode.js';

export const TAG = 'varosignup.org:';

export function messagingMode() {
  return process.env.MESSAGING_MODE === 'live' ? 'live' : 'stub';
}

export class ConsentError extends Error { constructor(m) { super(m); this.name = 'ConsentError'; } }

export async function sendText({ phone, body, kind = 'other', requireConsent = true }) {
  const person = await db.getPerson(phone);
  if (person?.status === 'stopped') throw new ConsentError('They replied STOP, so they cannot be texted.');
  if (requireConsent && person?.status !== 'subscribed') throw new ConsentError('They have not texted JOIN yet, so they cannot be texted.');

  if (messagingMode() === 'stub' || isFake(phone)) {
    await db.logMessage('out', phone, body, null, { status: 'stub', kind });
    return { status: 'stub', sid: null };
  }
  try {
    const msg = await twilioSend(phone, body);
    await db.logMessage('out', phone, body, msg.sid, { status: 'sent', kind });
    return { status: 'sent', sid: msg.sid };
  } catch (e) {
    await db.logMessage('out', phone, body, null, { status: 'failed', kind });
    throw e;
  }
}

async function twilioSend(to, body) {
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

// Message wording. Every message names the person, since one phone can cover a household.
export const texts = {
  ask: ({ name, role, day, time }) => `${TAG} Hi ${name}, can you volunteer for ${role} on ${day}${time ? ` at ${time}` : ''}? Reply YES or NO. Reply STOP to opt out.`,
  confirmed: ({ name, role, day, time }) => `${TAG} ${name}, you're confirmed for ${role} on ${day}${time ? ` at ${time}` : ''}. Thank you!`,
  released: ({ name, role, day }) => `${TAG} ${name}, you're no longer needed for ${role} on ${day}. Thank you for offering!`,
  dayof: ({ name, role, day, time, tonight }) => `${TAG} Hi ${name}, still good for ${role} ${tonight ? 'tonight' : `on ${day}`}${time ? ` at ${time}` : ''}? Reply YES or NO.`,
  reminder: ({ name, role, day, time }) => `${TAG} Reminder: ${name}, you have ${role} on ${day}${time ? ` at ${time}` : ''}. Thank you!`,
  login: code => `${TAG} Your login code is ${code}. It expires in 10 minutes.`,
};
