/**
 * NH-371 (ER-07): the checks HR's edits and job changes share. Pure functions, no AWS. A bad value is reported by field name only.
 * (NH-372's my-details.mjs holds the same phone, email, address and emergency contact rules; this file carries them until it is in.)
 */
export const sastToday = (now = Date.now()) => new Date(now + 2 * 3600 * 1000).toISOString().slice(0, 10);
const CONTROL = /[\u0000-\u001f\u007f]/;
export const isRealDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
/** The same day number `months` back or `years` ahead, clamped to the last day of that month. */
export function shiftDate(day, { months = 0, years = 0 }) {
  const [y, m, d] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) + months + years * 12;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export const dayBefore = (day) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

const text = (v, min, max) => (typeof v === 'string' && !CONTROL.test(v) && v.trim().length >= min && v.trim().length <= max ? v.trim() : undefined);
const phone = (v) => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!/^\+?[\d ]+$/.test(t)) return undefined;
  const n = t.replace(/\D/g, '').length;
  return n >= 9 && n <= 15 ? t : undefined;
};
const email = (v) => (typeof v === 'string' && v.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? v.trim() : undefined);

/** One edit value: returns { ok, value } ; value null clears. */
export function checkEdit(field, v, today) {
  const bad = { ok: false };
  const needed = field === 'first_name' || field === 'last_name';
  if (v === null) return needed ? bad : { ok: true, value: null };
  let out;
  switch (field) {
    case 'first_name': case 'last_name': case 'preferred_name': out = text(v, 1, 100); break;
    case 'date_of_birth': out = isRealDate(v) && v >= '1900-01-01' && v <= today ? v : undefined; break;
    case 'staff_number': out = typeof v === 'string' && /^[A-Za-z0-9 ./-]{1,30}$/.test(v.trim()) && v.trim() !== '' ? v.trim() : undefined; break;
    case 'phone': out = phone(v); break;
    case 'personal_email': out = email(v); break;
    case 'address': out = text(v, 1, 200); break;
    case 'emergency_contact': {
      if (!Array.isArray(v) || v.length > 2) return bad;
      const list = [];
      for (const c of v) {
        if (!c || typeof c !== 'object' || Array.isArray(c)) return bad;
        if (Object.keys(c).some((k) => !['name', 'relationship', 'phone'].includes(k))) return bad;
        const name = text(c.name, 1, 100);
        const ph = phone(c.phone);
        const rel = c.relationship === undefined || c.relationship === null || c.relationship === '' ? '' : text(c.relationship, 0, 50);
        if (name === undefined || ph === undefined || rel === undefined) return bad;
        list.push({ name, relationship: rel, phone: ph });
      }
      out = list; break;
    }
    default: return bad;
  }
  return out === undefined ? bad : { ok: true, value: out };
}
export const EDITABLE = ['first_name', 'last_name', 'preferred_name', 'date_of_birth', 'staff_number', 'phone', 'personal_email', 'address', 'emergency_contact'];
export const displayName = (p) => (typeof p.preferred_name === 'string' && p.preferred_name.trim() !== '' ? p.preferred_name.trim() : [p.first_name, p.last_name].filter(Boolean).join(' '));
