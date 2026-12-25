// Phone-based login. A household (phone) logs in, then acts as one of its profiles.
// Session = signed cookie { phone, exp }. Admin rights are checked live from the database.
import crypto from 'node:crypto';
import { sb, eq } from './sb.js';
import { HttpError, safeEqual } from './http.js';
import { messagingMode } from './messaging.js';
import { isTestPhone } from './testmode.js';

const COOKIE = 'va_session';
const DAYS = 90;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error('Missing env: SESSION_SECRET');
  return s;
}

const b64 = buf => Buffer.from(buf).toString('base64url');
const sign = data => b64(crypto.createHmac('sha256', secret()).update(data).digest());

export function makeToken(phone, now = Date.now()) {
  const data = b64(JSON.stringify({ phone, exp: now + DAYS * 864e5 }));
  return `${data}.${sign(data)}`;
}

export function readToken(token, now = Date.now()) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  if (!safeEqual(sig, sign(data))) return null;
  try {
    const p = JSON.parse(Buffer.from(data, 'base64url').toString());
    return p.exp > now ? p : null;
  } catch { return null; }
}

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(([k]) => k).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

export function setSession(res, phone) {
  res.setHeader('Set-Cookie', `${COOKIE}=${makeToken(phone)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DAYS * 86400}`);
}
export function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
}

// The logged-in phone, even before it has a profile. Throws 401.
export function sessionPhone(req) {
  const s = readToken(cookies(req)[COOKIE]);
  if (!s) throw new HttpError(401, 'Please log in.');
  return s.phone;
}

// Returns { phone, profiles, isAdmin } or throws 401.
export async function requireUser(req) {
  const s = readToken(cookies(req)[COOKIE]);
  // Test logins die the moment texting goes live.
  if (!s || (isTestPhone(s.phone) && messagingMode() === 'live')) throw new HttpError(401, 'Please log in.');
  const profiles = await sb.select('profiles', { phone: eq(s.phone), active: 'eq.true', order: 'id.asc' });
  if (!profiles.length) throw new HttpError(401, 'Please log in.');
  return { phone: s.phone, profiles, isAdmin: profiles.some(p => p.is_admin) };
}

export async function requireAdmin(req) {
  const u = await requireUser(req);
  if (!u.isAdmin) throw new HttpError(403, 'Admins only.');
  return u;
}

// The profile a volunteer is acting as must belong to their phone.
export function ownProfile(user, profileId) {
  const p = user.profiles.find(x => String(x.id) === String(profileId));
  if (!p) throw new HttpError(403, 'That profile is not on your phone.');
  return p;
}

export function hashCode(phone, code) {
  return crypto.createHmac('sha256', secret()).update(`${phone}:${code}`).digest('hex');
}

export function newCode() {
  return String(crypto.randomInt(0, 1e6)).padStart(6, '0');
}
