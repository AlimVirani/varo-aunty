// Minimal Supabase (PostgREST) client over fetch. Server-side only: uses the service key.
const URL_ = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

export function sbConfigured() { return Boolean(URL_ && KEY); }

async function call(path, { method = 'GET', body, prefer } = {}) {
  if (!sbConfigured()) throw new Error('Supabase not configured');
  const headers = { apikey: KEY, 'Content-Type': 'application/json' };
  if (KEY.startsWith('eyJ')) headers.Authorization = `Bearer ${KEY}`;
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

// params: { select: '*', date: 'gte.2026-01-01', order: 'date.asc', limit: 10 }
const qs = (params = {}) => Object.entries(params)
  .filter(([, v]) => v !== undefined && v !== null)
  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

export const sb = {
  select: (table, params = {}) => call(`${table}?${qs({ select: '*', ...params })}`),
  one: async (table, params = {}) => (await call(`${table}?${qs({ select: '*', ...params, limit: 1 })}`))[0] || null,
  insert: (table, rows) => call(table, { method: 'POST', body: rows, prefer: 'return=representation' }),
  upsert: (table, rows, onConflict) => call(`${table}?${qs({ on_conflict: onConflict })}`, { method: 'POST', body: rows, prefer: 'resolution=merge-duplicates,return=representation' }),
  update: (table, filter, patch) => call(`${table}?${qs(filter)}`, { method: 'PATCH', body: patch, prefer: 'return=representation' }),
  remove: (table, filter) => call(`${table}?${qs(filter)}`, { method: 'DELETE', prefer: 'return=representation' }),
};

// Helpers for PostgREST filter values.
export const eq = v => `eq.${v}`;
export const inList = arr => `in.(${arr.map(v => `"${String(v).replace(/"/g, '')}"`).join(',')})`;
