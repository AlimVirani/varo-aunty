// Placeholder data for the sandbox phase. Mirrors the demo seed.
// Replace with a database read when persistence lands.

export const TEMPLATES = {
  Thu: ['First dua', 'Tasbih', 'Ginan', 'Firman', 'Second dua'],
  Fri: ['First dua', 'Tasbih', 'Ginan', 'Firman', 'Gatpat dua'],
};

// Role -> assigned person (null = open). One upcoming session per weekday.
export const SESSIONS = {
  Thu: { 'First dua': 'Nadia', 'Tasbih': 'Karim', 'Ginan': null, 'Firman': 'Amin', 'Second dua': null },
  Fri: { 'First dua': null, 'Tasbih': 'Noor', 'Ginan': 'Aly', 'Firman': null, 'Gatpat dua': 'Gulshan' },
};

export function openRoles(day) {
  const s = SESSIONS[day];
  if (!s) return null;
  return Object.entries(s).filter(([, who]) => !who).map(([role]) => role);
}

export function nextDate(day, now = new Date()) {
  const WEEK = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const target = WEEK.indexOf(day);
  if (target < 0) return null;
  const d = new Date(now);
  const diff = (target - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + diff);
  return d;
}

export function dayLabel(day, now = new Date()) {
  const d = nextDate(day, now);
  if (!d) return day;
  const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${day} ${d.getDate()} ${MON[d.getMonth()]}`;
}
