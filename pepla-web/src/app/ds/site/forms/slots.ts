const DAY = 86_400_000;

/** The next five working days (Monday to Friday) in South African time, today included, as "Tue 17 Nov". */
export function nextWorkingDays(now: number = Date.now(), count = 5): string[] {
  const parts = (t: number) => Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(new Date(t)).map((p) => [p.type, p.value]),
  );
  const days: string[] = [];
  for (let i = 0; days.length < count && i < 14; i++) {
    const p = parts(now + i * DAY);
    if (p['weekday'] === 'Sat' || p['weekday'] === 'Sun') continue;
    days.push(`${p['weekday']} ${p['day']} ${p['month']}`);
  }
  return days;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The kit's check: not empty once trimmed, and an email has the shape name@example.com. No address is ever refused for its domain. */
export function isEmail(value: string): boolean { return EMAIL.test(value.trim()); }
