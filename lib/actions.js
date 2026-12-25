// Things an admin button does to a slot. Shared by the admin page, the daily check and the /sms simulator.
import { sb, eq } from './sb.js';
import { dayLabel, todayLocal } from './http.js';
import { sendText, texts } from './messaging.js';

export const msgVars = (p, slot, session) => ({ name: p.name, role: slot.role, day: dayLabel(session.date), time: session.time, tonight: session.date === todayLocal() });

// Texting someone who hasn't opted in is reported back, not thrown.
export async function tryText(args) {
  try { return { ...(await sendText(args)), ok: true }; }
  catch (e) { if (e.name === 'ConsentError') return { ok: false, error: e.message }; throw e; }
}

export async function assignSlot(p, slot, session, notify) {
  const now = new Date().toISOString();
  await sb.update('slots', { id: eq(slot.id) }, { assigned_profile_id: p.id, confirmed_at: now, reminded_at: null, no_show: false });
  await sb.update('requests', { slot_id: eq(slot.id), profile_id: eq(p.id), status: 'eq.pending' }, { status: 'approved', decided_at: now });
  return notify ? tryText({ phone: p.phone, body: texts.confirmed(msgVars(p, slot, session)), kind: 'confirmed' }) : null;
}

// kind: ask | dayof. dayof is "still good?" to someone confirmed: automatic that morning, or any time from the admin.
export async function askSlot(p, slot, session, kind = 'ask') {
  const r = await tryText({ phone: p.phone, body: texts[kind](msgVars(p, slot, session)), kind });
  // A newer check replaces one they never answered, so YES has one meaning.
  if (r.ok && kind === 'dayof') await clearChecks(slot.id);
  if (r.ok) await sb.insert('asks', { phone: p.phone, name: p.name, role: slot.role, day: dayLabel(session.date), slot_id: slot.id, profile_id: p.id, kind, sid: r.sid });
  return r;
}

export const clearChecks = slotId => sb.remove('asks', { slot_id: eq(slotId), kind: 'eq.dayof', status: 'eq.sent' });

// Already asked today? Then the automatic check is off for them. An earlier check doesn't count.
export const askedToday = (asks, slot, today = todayLocal()) =>
  asks.some(a => a.kind === 'dayof' && a.slot_id === slot.id && a.profile_id === slot.assigned_profile_id && todayLocal(new Date(a.sent_at)) === today);
