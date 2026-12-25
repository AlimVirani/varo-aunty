// Twilio inbound webhook for SMS. In Twilio, set the number's (or Messaging Service's)
// "A message comes in" webhook to:  https://varosignup.org/api/sms  (HTTP POST)
import { validSignature, twiml } from '../lib/twilio.js';
import { handleInbound } from '../lib/sms.js';
import { db } from '../lib/db.js';

export default async function handler(req, res) {
  if (req.method === 'GET') { res.status(200).json({ ok: true, service: 'varo-aunty sms webhook' }); return; }
  if (req.method !== 'POST') { res.status(405).end(); return; }

  const params = typeof req.body === 'object' && req.body ? req.body : Object.fromEntries(new URLSearchParams(String(req.body || '')));
  if (!validSignature(req, params)) { res.status(403).send('bad signature'); return; }

  const phone = params.From || '';
  const body = params.Body || '';
  let out = { text: null, event: 'error' };
  try {
    out = await handleInbound(phone, body);
    await db.logMessage('in', phone, body, params.MessageSid || null);
    if (out.text) await db.logMessage('out', phone, out.text);
  } catch (e) {
    console.error('sms handler failed', e.message);
  }
  console.log(JSON.stringify({ at: new Date().toISOString(), channel: 'sms', from: phone.slice(-4), event: out.event }));

  res.setHeader('Content-Type', 'text/xml');
  res.status(200).send(twiml(out.text));
}
