// The one automatic message: a day-of "still good?" check to people already confirmed.
// Runs daily (vercel.json). Skipped when the admin turns it off globally or for that session.
import { safeEqual, todayLocal } from '../lib/http.js';
import { sb, eq, inList } from '../lib/sb.js';
import { askSlot, askedToday } from '../lib/actions.js';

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
    const asks = await sb.select('asks', { kind: 'eq.dayof', slot_id: inList(slots.map(x => x.id)) });
    for (const sl of slots) {
      if (askedToday(asks, sl, today)) continue; // the admin already asked today
      const p = await sb.one('profiles', { id: eq(sl.assigned_profile_id) });
      if (!p?.active) continue;
      try {
        const r = await askSlot(p, sl, s, 'dayof');
        results.push(r.ok ? { slot: sl.id, status: r.status } : { slot: sl.id, error: r.error });
      } catch (e) {
        results.push({ slot: sl.id, error: e.message });
      }
    }
  }
  res.status(200).json({ date: today, results });
}
