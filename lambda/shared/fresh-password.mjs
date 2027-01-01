/**
 * NH-558: was the password typed in the last 5 minutes? Reads `auth_time` of the sign-in token the gateway has already checked. A renewed
 * session keeps its old auth_time, so only a new password entry passes.
 */
const OLDEST = 300;
const AHEAD = 60;
export function freshPassword(claims, now = Date.now()) {
  const raw = claims?.auth_time;
  if (typeof raw !== 'string' && typeof raw !== 'number') return false;
  if (!/^\d{1,12}$/.test(String(raw))) return false;
  const age = now / 1000 - Number(raw);
  return age <= OLDEST && age >= -AHEAD;
}
