// Public info for the landing page. No names, ever.
import { route } from '../lib/http.js';
import { sb, inList } from '../lib/sb.js';
import { publicView } from '../lib/roster.js';
import { todayLocal } from '../lib/http.js';

export default route({
  'GET *': async ({ res }) => {
    const today = todayLocal();
    const sessions = await sb.select('sessions', { select: 'id,date,title,time,released', released: 'eq.true', date: `gte.${today}`, order: 'date.asc', limit: 20 });
    const slots = sessions.length ? await sb.select('slots', { select: 'id,session_id,role,position,assigned_profile_id', session_id: inList(sessions.map(s => s.id)) }) : [];
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return { sessions: publicView(sessions, slots, today) };
  },
});
