// Admin-only: text one signed-up person a volunteer request. The admin presses this;
// nothing calls it on a schedule.
//   POST /api/ask   header: x-admin-secret: <ADMIN_SECRET>
//   body: { "to": "+15125551234", "name": "Alim", "role": "Ginan", "day": "Fri 9 Jan", "time": "7:30 PM" }
import { db } from '../lib/db.js';
import { askText, sendSms } from '../lib/sms.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).end(); return; }
  const secret = process.env.ADMIN_SECRET;
  if (!secret || req.headers['x-admin-secret'] !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }

  const b = typeof req.body === 'object' && req.body ? req.body : JSON.parse(String(req.body || '{}'));
  const { to, name, role, day, time } = b;
  if (!to || !name || !role || !day) { res.status(400).json({ error: 'need to, name, role, day' }); return; }

  try {
    const person = await db.getPerson(to);
    if (person?.status !== 'subscribed') { res.status(409).json({ error: 'not signed up (they need to text JOIN first)' }); return; }
    const text = askText({ name, role, day, time });
    const msg = await sendSms(to, text);
    const ask = await db.createAsk({ phone: to, name, role, day, sid: msg.sid });
    await db.logMessage('out', to, text, msg.sid);
    res.status(200).json({ ok: true, ask: ask.id, sid: msg.sid, status: msg.status });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
}
