/**
 * NH-391 (MT-05): the company details an Administrator reads and edits on the company card (TENANT#<id> / PROFILE).
 * The five fields, their checks and words (W-391.10), the answer shape and the history lines the page shows.
 * Imports nothing at all: never create-company.mjs (it loads postmark, which manageCompany does not ship).
 */
export const DETAIL_FIELDS = ['name', 'country', 'registration_number', 'address', 'size'];
/** The countries a company can be in. Kept equal to create-company.mjs COUNTRIES by nh-391 AC-A12 (D-391.17). */
export const DETAIL_COUNTRIES = ['ZA', 'ZW', 'ZM'];
/** NH-392: the company colour is one more field of the same save. Its verdict and shades are made by brand-colour.mjs, never sent. */
export const SAVE_FIELDS = [...DETAIL_FIELDS, 'colour'];
export const COLOUR_WORDS = 'Enter 6 characters, like 00668D';
export const SIZES = ['MICRO', 'SMALL', 'MEDIUM', 'LARGE'];
export const HISTORY_LIMIT = 50;
// A line break, tab or any other control character.
// eslint-disable-next-line no-control-regex
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]');

export const WORDS = {
  nameEmpty: 'Enter the company name.',
  nameLong: 'Use 100 characters or fewer',
  nameBad: 'Check the company name',
  country: 'Choose a country',
  regLong: 'Use 40 characters or fewer',
  regBad: 'Check the registration number',
  addressLong: 'Use 200 characters or fewer',
  addressBad: 'Check the address',
  size: 'Choose a range.',
};

const refuse = (body) => ({ refusal: { status: 400, body } });
const blank = (v) => v === null || (typeof v === 'string' && v.trim() === '');

// One text field that may be cleared: trimmed, at most `max` characters counted after trimming, no control characters.
function optionalText(raw, max, tooLong, bad) {
  if (blank(raw)) return { value: null };
  if (CONTROL.test(raw)) return { problem: bad };
  const text = raw.trim();
  return text.length > max ? { problem: tooLong } : { value: text };
}

function checkField(field, raw) {
  if (field === 'name') {
    if (blank(raw)) return { problem: WORDS.nameEmpty };
    if (CONTROL.test(raw)) return { problem: WORDS.nameBad };
    const text = raw.trim().replace(/\s+/g, ' ');
    if (text.length > 100) return { problem: WORDS.nameLong };
    return /^\d+$/.test(text) ? { problem: WORDS.nameBad } : { value: text };
  }
  if (field === 'country') {
    const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    return DETAIL_COUNTRIES.includes(code) ? { value: code } : { problem: WORDS.country };
  }
  if (field === 'registration_number') return optionalText(raw, 40, WORDS.regLong, WORDS.regBad);
  if (field === 'address') return optionalText(raw, 200, WORDS.addressLong, WORDS.addressBad);
  if (field === 'colour') {
    if (blank(raw)) return { value: null };
    const hex = raw.trim().replace(/^#/, '').toUpperCase();
    return /^[0-9A-F]{6}$/.test(hex) ? { value: hex } : { problem: COLOUR_WORDS };
  }
  // size: exact code; null or '' clears it
  if (raw === null || raw === '') return { value: null };
  return SIZES.includes(raw) ? { value: raw } : { problem: WORDS.size };
}

/**
 * The body checked in the fixed order of D-391.16. Answers { refusal: { status, body } } or
 * { version, changes: { field: value } } where a null value clears the field. Reads and writes nothing.
 */
export function checkBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return refuse({ error: 'BAD_VALUE', field: null });
  const other = Object.keys(body).filter((k) => k !== 'version' && !SAVE_FIELDS.includes(k)).sort();
  if (other.length) return refuse({ error: 'NOT_ALLOWED', fields: other });
  const { version } = body;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return refuse({ error: 'BAD_VALUE', field: 'version' });
  const present = SAVE_FIELDS.filter((f) => Object.prototype.hasOwnProperty.call(body, f));
  if (!present.length) return refuse({ error: 'Unknown field' });
  const wrongType = present.find((f) => body[f] !== null && typeof body[f] !== 'string');
  if (wrongType) return refuse({ error: 'BAD_VALUE', field: wrongType });

  const problems = {};
  const changes = {};
  for (const field of present) {
    const out = checkField(field, body[field]);
    if (out.problem) problems[field] = out.problem;
    else changes[field] = out.value;
  }
  if (Object.keys(problems).length) return refuse({ problems });
  return { version, changes };
}

/** The five fields as the card holds them (null for one it does not hold). */
export function detailsOf(card) {
  const out = {};
  for (const f of DETAIL_FIELDS) out[f] = typeof card?.[f] === 'string' && card[f] !== '' ? card[f] : null;
  return out;
}

/** The card's version: its details_version, or 0 when it has none. */
export function versionOf(card) {
  const n = Number(card?.details_version);
  return card?.details_version !== undefined && Number.isInteger(n) && n >= 0 ? n : 0;
}

/** One history row as the GET answers it, or null for a kind the page does not show. `names` maps a sub to a name. */
export function historyLine(row, names) {
  if (row?.kind === 'DETAILS') {
    const changes = Array.isArray(row.changes) ? row.changes.map((c) => ({ field: c.field, from: c.from ?? null, to: c.to ?? null })) : [];
    return { kind: 'DETAILS', at: row.at, who: names[row.by] ?? null, changes };
  }
  if (row?.kind === 'CREATED') return { kind: 'CREATED', at: row.at, how: row.how ?? null };
  return null;
}
