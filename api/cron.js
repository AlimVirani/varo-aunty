// The one automatic message: a day-of "still good?" check to people already confirmed.
// Runs daily (vercel.json). Skipped when the admin turns it off globally or for that session.
import { safeEqual, todayLocal, dayLabel } from '../lib/http.js';
import { sb, eq, inList } from '../lib/sb.js';
import { sendText, texts } from '../lib/messaging.js';

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(req.headers.authorization || '', `Bearer ${secret}`)) { res.status(401).json({ error: 'unauthorized' }); return; }

  const setting = await sb.one('settings', { key: eq('day_of_check') });
  if (setting && setting.value === false) { res.status(200).json({ skipped: 'turned off' }); return; }

  const today = todayLocal();
  const sessions = await sb.select('sessions', { date: eq(today), day_of_check: 'eq.true' });
  const results = [];
  for (const s of sessions) {
    const slots = await sb.select('slots', { session_id: eq(s.id), assigned_profile_id: 'not.is.null' });
    if (!slots.length) continue;
    const already = new Set((await sb.select('asks', { select: 'slot_id', kind: 'eq.dayof', slot_id: inList(slots.map(x => x.id)) })).map(a => a.slot_id));
    for (const sl of slots) {
      if (already.has(sl.id)) continue;
      const p = await sb.one('profiles', { id: eq(sl.assigned_profile_id) });
      if (!p?.active) continue;
      try {
        const r = await sendText({ phone: p.phone, body: texts.dayof({ name: p.name, role: sl.role, time: s.time }), kind: 'dayof' });
        await sb.insert('asks', { phone: p.phone, name: p.name, role: sl.role, day: dayLabel(s.date), slot_id: sl.id, profile_id: p.id, kind: 'dayof', sid: r.sid });
        results.push({ slot: sl.id, status: r.status });
      } catch (e) {
        results.push({ slot: sl.id, error: e.message });
      }
    }
  }
  res.status(200).json({ date: today, results });
}
