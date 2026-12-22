/**
 * NH-390 (MT-04), moved out for NH-396: the rules for a company's name, country and its first Administrator's names and address.
 * No AWS call lives here, so the public sign-up functions can use the same rules without being able to make a company.
 */
export const COUNTRIES = ['ZA', 'ZW', 'ZM'];
// eslint-disable-next-line no-control-regex
const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]');

export class CompanyRefused extends Error {
  constructor(code, message) { super(message); this.name = 'CompanyRefused'; this.code = code; }
}

/** The input, checked and cleaned; throws CompanyRefused('BAD_INPUT') for anything else. Nothing in it can name a company. */
export function checkInput(input) {
  const bad = (why) => { throw new CompanyRefused('BAD_INPUT', `Not made: ${why}`); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) bad('no details');
  const allowed = ['action', 'name', 'country', 'firstName', 'lastName', 'email', 'createdBy'];
  const extra = Object.keys(input).filter((k) => !allowed.includes(k));
  if (extra.length) bad('unknown field');
  const text = (v, max, what) => {
    const t = typeof v === 'string' ? v.trim() : '';
    if (!t || t.length > max || CONTROL.test(t)) bad(what);
    return t;
  };
  const name = text(input.name, 100, 'company name');
  if (/^\d+$/.test(name)) bad('company name');
  const country = typeof input.country === 'string' ? input.country.trim().toUpperCase() : '';
  if (!COUNTRIES.includes(country)) bad('country');
  const firstName = text(input.firstName, 60, 'first name');
  const lastName = text(input.lastName, 60, 'last name');
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !/^[^\s@,;<>()[\]]+@[^\s@,;<>()[\]]+\.[^\s@,;<>()[\]]+$/.test(email)) bad('email');
  const createdBy = text(input.createdBy, 300, 'who ran it');
  return { name, country, firstName, lastName, email, createdBy };
}
