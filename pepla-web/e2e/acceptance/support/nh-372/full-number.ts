/**
 * NH-372 AC-12 (child lock nh-372.2): the "no full ID or account number" check on the real GET /v1/me/details answer.
 *
 * The dev seed (scripts/ci/seed-dev.py employee_item and reset_persona) gives E2E_EMP the mobile 0800000000: ten digits in a row.
 * The answer must show the person their own mobile, so a plain /\d{9,}/ over the whole answer matched that mobile and failed AC-12 on
 * dev (run 49197049738, merge 61dc978). Only that one value, and only where it is the person's own mobile (me.phone), is set aside.
 * Every other part of the answer is still searched for nine or more digits in a row: an ID number, tax number or account number
 * anywhere else (another field, a hidden.* entry, an emergency contact, a new key) still fails, and so does a different ten-digit
 * value in me.phone.
 */
export const SEEDED_MOBILE = '0800000000';
export const FULL_NUMBER = /\d{9,}/;

/** The answer as text, with me.phone left out only when it is exactly the seeded mobile. */
export const answerWithoutSeededMobile = (body: unknown): string => {
  const copy = JSON.parse(JSON.stringify(body ?? null));
  if (copy && typeof copy === 'object' && copy.me && typeof copy.me === 'object' && copy.me.phone === SEEDED_MOBILE) copy.me.phone = '(seeded mobile)';
  return JSON.stringify(copy);
};

/** Each hidden.* entry that carries last4 holds null or exactly four digits, never more. Returns the names that break this. */
export const badLast4 = (body: unknown): string[] => {
  const hidden = (body as { hidden?: Record<string, unknown> } | null)?.hidden;
  if (!hidden || typeof hidden !== 'object') return ['(no hidden part)'];
  return Object.entries(hidden)
    .filter(([, v]) => v && typeof v === 'object' && 'last4' in (v as object))
    .filter(([, v]) => { const l = (v as { last4: unknown }).last4; return !(l === null || (typeof l === 'string' && /^\d{4}$/.test(l))); })
    .map(([k]) => k);
};
