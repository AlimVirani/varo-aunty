// Deterministic parser for inbound WhatsApp text. No model calls.
// Returns { intent, day, role } where any field may be null.

const DAYS = [
  [/\b(thu|thur|thurs|thursday)\b/, 'Thu'],
  [/\b(fri|friday)\b/, 'Fri'],
  [/\b(sat|saturday)\b/, 'Sat'],
  [/\b(sun|sunday)\b/, 'Sun'],
  [/\b(mon|monday)\b/, 'Mon'],
  [/\b(tue|tues|tuesday)\b/, 'Tue'],
  [/\b(wed|weds|wednesday)\b/, 'Wed'],
];
const WEEK = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

const ROLES = [
  [/\b(gatpat|gat ?pat)\b/, 'Gatpat dua'],
  [/\b(second|2nd) ?dua\b/, 'Second dua'],
  [/\b(first|1st) ?dua\b/, 'First dua'],
  [/\btasbih\b/, 'Tasbih'],
  [/\bginan\b/, 'Ginan'],
  [/\bfirman\b/, 'Firman'],
  [/\bdua\b/, 'First dua'],
];

export function normalize(s) {
  return String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function parse(raw, now = new Date()) {
  const t = normalize(raw);
  const out = { intent: null, day: null, role: null, text: t };
  if (!t) { out.intent = 'menu'; return out; }

  for (const [re, d] of DAYS) if (re.test(t)) { out.day = d; break; }
  if (!out.day && /\btoday\b/.test(t)) out.day = WEEK[now.getDay()];
  if (!out.day && /\b(tomorrow|tmrw|tmw)\b/.test(t)) out.day = WEEK[(now.getDay() + 1) % 7];

  for (const [re, r] of ROLES) if (re.test(t)) { out.role = r; break; }

  if (out.role && /\b(soon|any ?day|any ?time|sometime)\b/.test(t)) out.intent = 'want';
  else if (/\b(not coming|can't come|cant come|cant make|can't make|won't be|wont be|not going|out of town|away)\b/.test(t)) out.intent = 'notcoming';
  else if (/\b(coming|going|i'm in|im in|will be there|be there|attending)\b/.test(t)) out.intent = 'coming';
  else if (/^(help|menu|hi|hello|hey|start|salaam|salam|ya ali madad|yam)\b/.test(t)) out.intent = 'menu';
  else if (/^(yes|y|yeah|yep|yup|sure|ok|okay|ji|haan|inshallah|i can|can do|count me in)\b/.test(t)) out.intent = 'yes';
  else if (/^(no|n|nope|nah|sorry|can't|cant|cannot|not this time|busy)\b/.test(t)) out.intent = 'no';
  else if (/\b(free|open|available|what's|whats|what|which|any|needed|need)\b/.test(t)) out.intent = 'free';
  else if (/\b(my|mine|me)\b/.test(t) && /\b(varo|varos|slot|slots|duty|duties|roles?|confirmed|down for)\b/.test(t)) out.intent = 'mine';
  else if (out.role && out.day) out.intent = 'request';
  else if (out.role) out.intent = 'request';
  else if (out.day) out.intent = 'free';
  else out.intent = 'unknown';

  return out;
}
