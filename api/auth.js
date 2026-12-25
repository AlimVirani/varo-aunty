// Login. GET ?action=status|me   POST ?action=start|verify|bootstrap|logout
import { route, HttpError, normalizePhone, safeEqual } from '../lib/http.js';
import { sb, eq } from '../lib/sb.js';
import { requireUser, sessionPhone, setSession, clearSession, hashCode, newCode } from '../lib/auth.js';
import { messagingMode, sendText, texts } from '../lib/messaging.js';

// Test mode only: a fake volunteer anyone can log in as, with a fixed code.
const TEST_PHONE = '+15555555555', TEST_CODE = '123456';
const isTestLogin = phone => messagingMode() === 'stub' && phone === TEST_PHONE;

const publicProfile = ({ notes, ...p }) => p; // admin notes never go to the volunteer

async function adminCount() {
  return (await sb.select('profiles', { select: 'id', is_admin: 'eq.true', active: 'eq.true' })).length;
}

export default route({
  'GET status': async () => ({ mode: messagingMode(), hasAdmin: (await adminCount()) > 0 }),

  'GET me': async ({ req }) => {
    const u = await requireUser(req);
    return { phone: u.phone, isAdmin: u.isAdmin, profiles: u.profiles.map(publicProfile), mode: messagingMode() };
  },

  'POST start': async ({ body }) => {
    const phone = normalizePhone(body.phone);
    if (!phone) throw new HttpError(400, 'Enter a US mobile number.');
    if (isTestLogin(phone) && !(await sb.one('people', { phone: eq(phone) }))) {
      await sb.insert('people', { phone, status: 'subscribed', subscribed_at: new Date().toISOString() });
    }
    const profiles = await sb.select('profiles', { phone: eq(phone), active: 'eq.true' });
    // No profile yet is fine if they've texted JOIN: they name themselves after logging in.
    if (!profiles.length && (await sb.one('people', { phone: eq(phone) }))?.status !== 'subscribed') {
      throw new HttpError(404, 'Text JOIN first.');
    }

    const isAdmin = profiles.some(p => p.is_admin);
    const code = isTestLogin(phone) && !isAdmin ? TEST_CODE : newCode();
    await sb.upsert('login_codes', { phone, code_hash: hashCode(phone, code), expires_at: new Date(Date.now() + 10 * 60e3).toISOString(), attempts: 0 }, 'phone');

    if (messagingMode() === 'live') {
      await sendText({ phone, body: texts.login(code), kind: 'login', requireConsent: false });
      return { sent: true };
    }
    // Test mode: no texts go out. Volunteers see their code on screen.
    // Admins must use the admin passcode instead, so nobody can open the admin view with just a phone number.
    return isAdmin ? { sent: false, adminPasscode: true } : { sent: false, testCode: code };
  },

  'POST verify': async ({ res, body }) => {
    const phone = normalizePhone(body.phone);
    const code = String(body.code || '').trim();
    if (!phone || !code) throw new HttpError(400, 'Enter the code.');
    const row = await sb.one('login_codes', { phone: eq(phone) });
    if (!row || new Date(row.expires_at) < new Date()) throw new HttpError(400, 'That code expired. Ask for a new one.');
    if (row.attempts >= 5) throw new HttpError(429, 'Too many tries. Ask for a new code.');

    const profiles = await sb.select('profiles', { phone: eq(phone), active: 'eq.true' });
    const isAdmin = profiles.some(p => p.is_admin);
    const ok = (messagingMode() === 'stub' && isAdmin)
      ? Boolean(process.env.ADMIN_SECRET) && safeEqual(code, process.env.ADMIN_SECRET)
      : safeEqual(hashCode(phone, code), row.code_hash);

    if (!ok) {
      await sb.update('login_codes', { phone: eq(phone) }, { attempts: row.attempts + 1 });
      throw new HttpError(400, "That code didn't match.");
    }
    await sb.remove('login_codes', { phone: eq(phone) });
    setSession(res, phone);
    return { ok: true, isAdmin, needsName: !profiles.length };
  },

  // First login after texting JOIN: they tell us their name.
  'POST name': async ({ req, body }) => {
    const phone = sessionPhone(req);
    const name = String(body.name || '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, 'Enter your name.');
    if ((await sb.select('profiles', { phone: eq(phone) })).length) throw new HttpError(409, 'Already set up.');
    if ((await sb.one('people', { phone: eq(phone) }))?.status !== 'subscribed') throw new HttpError(403, 'Text JOIN first.');
    await sb.insert('profiles', { phone, name });
    return { ok: true };
  },

  // First admin only: works while no admin exists, and needs the admin passcode.
  'POST bootstrap': async ({ res, body }) => {
    if ((await adminCount()) > 0) throw new HttpError(403, 'An admin already exists. Log in normally.');
    if (!process.env.ADMIN_SECRET || !safeEqual(String(body.passcode || ''), process.env.ADMIN_SECRET)) throw new HttpError(403, 'Wrong admin passcode.');
    const phone = normalizePhone(body.phone);
    const name = String(body.name || '').trim();
    if (!phone || !name) throw new HttpError(400, 'Enter your name and mobile number.');
    const existing = await sb.one('people', { phone: eq(phone) });
    if (!existing) await sb.insert('people', { phone, status: 'pending' });
    await sb.insert('profiles', { phone, name, is_admin: true });
    setSession(res, phone);
    return { ok: true };
  },

  'POST logout': async ({ res }) => { clearSession(res); return { ok: true }; },
});
