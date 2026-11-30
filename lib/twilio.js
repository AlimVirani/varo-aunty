import crypto from 'node:crypto';

const SID = process.env.TWILIO_ACCOUNT_SID;
const TOKEN = process.env.TWILIO_AUTH_TOKEN;
const FROM = process.env.TWILIO_WHATSAPP_FROM; // e.g. whatsapp:+14155238886 (sandbox)

function auth() {
  return 'Basic ' + Buffer.from(`${SID}:${TOKEN}`).toString('base64');
}

export function assertConfigured() {
  const missing = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM'].filter(k => !process.env[k]);
  if (missing.length) throw new Error('Missing env: ' + missing.join(', '));
}

export function toWhatsApp(number) {
  const n = String(number).trim();
  return n.startsWith('whatsapp:') ? n : 'whatsapp:' + n;
}

// Send a plain text message, or a Content template when contentSid is given.
export async function sendMessage({ to, body, contentSid, variables }) {
  assertConfigured();
  const form = new URLSearchParams({ From: FROM, To: toWhatsApp(to) });
  if (contentSid) {
    form.set('ContentSid', contentSid);
    if (variables) form.set('ContentVariables', JSON.stringify(variables));
  } else {
    form.set('Body', body);
  }
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: auth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${j.message || JSON.stringify(j)}`);
  return j;
}

export async function fetchMessage(sid) {
  assertConfigured();
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages/${sid}.json`, { headers: { Authorization: auth() } });
  if (!r.ok) return null;
  return r.json();
}

// Twilio request signature: base64(HMAC-SHA1(token, url + sorted(key+value)...))
export function expectedSignature(url, params, token = TOKEN) {
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join('');
  return crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
}

export function validSignature(req, params) {
  if (process.env.SKIP_TWILIO_VALIDATION === '1') return true;
  if (!TOKEN) return false;
  const sig = req.headers['x-twilio-signature'];
  if (!sig) return false;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = `${proto}://${host}${req.url}`;
  const want = expectedSignature(url, params);
  const a = Buffer.from(want), b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function twiml(text) {
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  return text ? `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${esc(text)}</Message></Response>` : `<?xml version="1.0" encoding="UTF-8"?><Response/>`;
}
