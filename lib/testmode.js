// Fake accounts for trying the site. They only work while MESSAGING_MODE is not "live".
import { sb, eq } from './sb.js';

export const TEST_USER = '+15555555555', TEST_ADMIN = '+15555551234', TEST_CODE = '123456';
export const isTestPhone = phone => phone === TEST_USER || phone === TEST_ADMIN;
// Area code 555 is never a real phone, so nothing is ever sent to it.
export const isFake = phone => /^\+1555/.test(phone || '');

export async function ensureTestAccount(phone) {
  if (!(await sb.one('people', { phone: eq(phone) }))) await sb.insert('people', { phone, status: 'subscribed', subscribed_at: new Date().toISOString() });
  const [p] = await sb.select('profiles', { phone: eq(phone), order: 'id.asc', limit: 1 });
  return p || (await sb.insert('profiles', phone === TEST_ADMIN
    ? { phone, name: 'Test Admin', is_admin: true }
    : { phone, name: 'Test User', can: ['Dua', 'Tasbih', 'Ginan'] }))[0];
}
