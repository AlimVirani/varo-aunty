import { parse } from './grammar.js';
import { TEMPLATES, openRoles, dayLabel } from './data.js';

const MENU = [
  'Varo Aunty here. Reply with one of these:',
  '',
  'FREE FRI  - what varos are open this Friday',
  'COMING THU  - tell the admin you are coming',
  'NOT COMING FRI  - tell the admin you are not',
  'GINAN FRI  - ask for a varo',
  'MY VAROS  - what you are confirmed for',
  '',
  'The admin confirms everything. Nothing is assigned until she says so.',
].join('\n');

// Returns { text } for a plain reply.
// `ask` is { name, role, day } when the inbound was a button tap on an ask, else null.
export function reply(inbound, ask = null, now = new Date()) {
  const p = parse(inbound, now);

  if (ask && (p.intent === 'yes' || p.intent === 'no')) {
    return p.intent === 'yes'
      ? { text: `Great, thank you. You are down for ${ask.role} on ${ask.day}. The admin will confirm and you will get a reminder that day.`, event: { type: 'ask_yes', ...ask } }
      : { text: `No problem, thanks for letting us know. The admin will ask someone else.`, event: { type: 'ask_no', ...ask } };
  }

  switch (p.intent) {
    case 'yes':
    case 'no':
      return { text: `Got it. If this was about a varo, reply with the role and day so I know which one, for example "YES GINAN FRI".`, event: { type: 'bare_' + p.intent } };

    case 'free': {
      const days = p.day ? [p.day] : Object.keys(TEMPLATES);
      const lines = [];
      for (const d of days) {
        const open = openRoles(d);
        if (!open) { lines.push(`No session set up for ${d} yet.`); continue; }
        lines.push(open.length ? `${dayLabel(d, now)}: ${open.join(', ')}` : `${dayLabel(d, now)}: all filled`);
      }
      lines.push('', 'Reply with a role and day to ask for one, for example "GINAN FRI".');
      return { text: lines.join('\n'), event: { type: 'free', day: p.day } };
    }

    case 'coming':
      if (!p.day) return { text: 'Which day? Reply "COMING THU" or "COMING FRI".' };
      return { text: `Noted, you are coming ${dayLabel(p.day, now)}. The admin can see it.`, event: { type: 'attendance', day: p.day, status: 'yes' } };

    case 'notcoming':
      if (!p.day) return { text: 'Which day? Reply "NOT COMING THU" or "NOT COMING FRI".' };
      return { text: `Noted, not coming ${dayLabel(p.day, now)}. Thanks for saying.`, event: { type: 'attendance', day: p.day, status: 'no' } };

    case 'request': {
      if (!p.day) return { text: `Which day for ${p.role}? Reply "${p.role.toUpperCase()} THU" or "${p.role.toUpperCase()} FRI".` };
      const open = openRoles(p.day);
      if (!open) return { text: `No session set up for ${p.day} yet.` };
      if (!open.includes(p.role)) return { text: `${p.role} on ${dayLabel(p.day, now)} is already taken. Open right now: ${open.join(', ') || 'nothing'}.` };
      return { text: `Request sent: ${p.role} on ${dayLabel(p.day, now)}. The admin decides and will confirm with you.`, event: { type: 'request', role: p.role, day: p.day } };
    }

    case 'mine':
      return { text: 'You are not confirmed for anything upcoming. Reply "FREE FRI" to see what is open.', event: { type: 'mine' } };

    case 'menu':
    default:
      return { text: MENU, event: { type: 'menu' } };
  }
}
