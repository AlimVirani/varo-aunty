// Admin-only: send an ask to one person. The admin presses this; nothing calls it on a schedule.
//   POST /api/send   header: x-admin-secret: <ADMIN_SECRET>
//   body: { "to": "+15125551234", "name": "Alim", "role": "First dua", "day": "Fri 5 Dec" }
// With TWILIO_ASK_CONTENT_SID set, sends the quick-reply template (Yes / No buttons).
// Without it, sends plain text asking for YES or NO.
import { sendMessage } from '../lib/twilio.js';
import { ASK_BODY, encodePayload } from '../lib/ask.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).end(); return; }
  const secret = process.env.ADMIN_SECRET;
  if (!secret || req.headers['x-admin-secret'] !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }

  const b = typeof req.body === 'object' && req.body ? req.body : JSON.parse(String(req.body || '{}'));
  const { to, name, role, day } = b;
  if (!to || !name || !role || !day) { res.status(400).json({ error: 'need to, name, role, day' }); return; }

  try {
    const contentSid = process.env.TWILIO_ASK_CONTENT_SID;
    const msg = contentSid
      ? await sendMessage({ to, contentSid, variables: { 1: name, 2: role, 3: day, 4: encodePayload('yes', name, role, day), 5: encodePayload('no', name, role, day) } })
      : await sendMessage({ to, body: ASK_BODY(name, role, day) });
    console.log(JSON.stringify({ at: new Date().toISOString(), event: 'ask_sent', to, name, role, day, sid: msg.sid, template: !!contentSid }));
    res.status(200).json({ ok: true, sid: msg.sid, status: msg.status });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
}
