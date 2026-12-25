// Web signup form handler. Stores the person and whether they agreed to texts.
// Texts go out only if the consent box was checked.
import { redis, storeConfigured } from '../lib/store.js';

export const CONSENT_TEXT =
  'I agree to receive recurring automated volunteer texts from Volunteer Coordination by Savja Holdings LLC ' +
  'at the number provided. Consent is not a condition of volunteering. Message frequency varies. ' +
  'Message and data rates may apply. Reply HELP for help or STOP to opt out.';

export const WELCOME_TEXT =
  "Volunteer Coordination by Savja Holdings LLC: You're signed up for volunteer requests, confirmations and reminders. " +
  'Message frequency varies. Msg & data rates may apply. Reply HELP for help or STOP to opt out. ' +
  'Terms: varosignup.org/terms Privacy: varosignup.org/privacy';

// US numbers only: returns +1XXXXXXXXXX or null.
export function normalizeUS(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  if (d.length !== 10 || /^[01]/.test(d)) return null;
  return '+1' + d;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = typeof req.body === 'string' ? req.body : '';
  if (!raw) for await (const c of req) raw += c;
  const type = req.headers['content-type'] || '';
  if (type.includes('application/json')) return JSON.parse(raw || '{}');
  return Object.fromEntries(new URLSearchParams(raw));
}

async function sendSms(to, body) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_SMS_FROM: from } = process.env;
  if (!sid || !token || !from) return { skipped: 'sms not configured' };
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ From: from, To: to, Body: body }),
  });
  const j = await r.json();
  return r.ok ? { sid: j.sid } : { error: `${r.status} ${j.message || ''}`.trim() };
}

function reply(req, res, status, result) {
  const wantsJson = (req.headers.accept || '').includes('application/json');
  if (wantsJson) return res.status(status).json(result);
  res.statusCode = 303;
  res.setHeader('Location', `/signup/?result=${result.ok ? 'ok' : 'error'}#form`);
  res.end();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'POST only' });
  }

  let body;
  try { body = await readBody(req); } catch { return reply(req, res, 400, { ok: false, error: 'Bad request' }); }

  if (body.website) return reply(req, res, 200, { ok: true }); // honeypot: bots fill hidden fields

  const name = String(body.name || '').trim().slice(0, 80);
  const phone = normalizeUS(body.phone);
  const smsConsent = body.sms_consent === 'yes' || body.sms_consent === true || body.sms_consent === 'on';

  if (!name || !phone) return reply(req, res, 400, { ok: false, error: 'Enter your name and a US mobile number.' });
  if (!storeConfigured()) return reply(req, res, 503, { ok: false, error: 'Signup is not open yet.' });

  const now = new Date().toISOString();
  const record = {
    name, phone, source: 'web',
    smsConsent: smsConsent ? 'yes' : 'no',
    consentText: smsConsent ? CONSENT_TEXT : '',
    consentAt: smsConsent ? now : '',
    ip: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    updatedAt: now,
  };

  try {
    await redis('HSET', `person:${phone}`, ...Object.entries(record).flat());
    await redis('SADD', 'people', phone);
    await redis('LPUSH', 'consent-log', JSON.stringify({ ...record, event: smsConsent ? 'web-optin' : 'web-no-sms' }));
  } catch (e) {
    console.error('signup store failed', e.message);
    return reply(req, res, 500, { ok: false, error: 'Something went wrong. Please try again.' });
  }

  if (smsConsent) {
    const sent = await sendSms(phone, WELCOME_TEXT);
    console.log('signup welcome', phone.slice(-4), JSON.stringify(sent));
  }

  return reply(req, res, 200, { ok: true });
}
