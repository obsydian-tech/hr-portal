/** NH-396 A: what the three self sign-up functions share. No company is made or read here, and no AWS call. */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { CompanyRefused, checkInput } from './company-input.mjs';
import { reservedIn } from './reserved-names.mjs';

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const CODE_MS = 15 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
export const MAX_TRIES = 5;

export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
/** The waiting note's key: one note per address, found only by the hash of the lower-cased address. */
export const noteKeyOf = (email) => `SIGNUP#${sha256(String(email).toLowerCase())}`;
/** The day in South Africa (UTC+2, no summer time), as YYYY-MM-DD. */
export const sastDay = (ms) => new Date(ms + 2 * HOUR_MS).toISOString().slice(0, 10);
/** NH-441 D-441.7: the third lock in one South African day lasts until the next 00:00 SAST. */
export const DAY_LOCKS = 3;
/** The next 00:00 in South Africa after `ms` (UTC+2, no summer time), in ms. */
export const nextSastMidnight = (ms) => Date.parse(`${sastDay(ms + DAY_MS)}T00:00:00.000Z`) - 2 * HOUR_MS;

/**
 * NH-441 D-441.9: what one connection is. IPv4 as it is; an IPv4-mapped IPv6 address as its IPv4; any other IPv6 address as its /64
 * (the first four groups, in full, lower case, plus ::/64); a zone suffix is dropped first; anything else as it is.
 */
export function connectionOf(ip) {
  const raw = String(ip ?? '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(raw)) return raw;
  const noZone = raw.split('%')[0].toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(noZone);
  if (mapped) return mapped[1];
  if (!noZone.includes(':') || !/^[0-9a-f:]+$/.test(noZone)) return raw;
  const halves = noZone.split('::');
  if (halves.length > 2) return raw;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if ([...left, ...right].some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return raw;
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return raw;
  const groups = [...left, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...right].map((g) => g.padStart(4, '0'));
  return `${groups.slice(0, 4).join(':')}::/64`;
}
export const newCode = () => String(randomInt(0, 1000000)).padStart(6, '0');
export const newSalt = () => randomBytes(16).toString('hex');
export const hashCode = (salt, code) => sha256(`${salt}:${code}`);
/** Constant-time compare of two hashes. */
export function sameHash(a, b) {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

export function need(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing setting ${name}`);
  return value;
}
export function oneOf(name, allowed) {
  const value = need(name);
  if (!allowed.includes(value)) throw new Error(`Setting ${name} must be one of ${allowed.join(', ')}`);
  return value;
}
/** The door: only the exact word OPEN opens it. Missing or anything else is closed. */
export const doorOpen = () => process.env.SELF_SIGN_UP === 'OPEN';
export function capOf(name, fallback) {
  const n = Number(process.env[name] ?? fallback);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export const START_KEYS = ['companyName', 'country', 'name', 'email', 'terms', 'check'];

/** The sign-up form, checked with the shared piece's own rules. Returns { v } (cleaned) or { field } (the first bad key). */
export function checkStart(body) {
  for (const key of Object.keys(body)) if (!START_KEYS.includes(key)) return { field: key };
  for (const key of START_KEYS) if (!(key in body)) return { field: key };
  if (body.terms !== true) return { field: 'terms' };
  // "Your name" is one field: split at the last space (D-396.16).
  const full = typeof body.name === 'string' ? body.name.trim() : '';
  const at = full.lastIndexOf(' ');
  if (at < 1) return { field: 'name' };
  try {
    const v = checkInput({
      action: 'create', name: body.companyName, country: body.country, firstName: full.slice(0, at).trim(), lastName: full.slice(at + 1).trim(),
      email: body.email, createdBy: 'self-sign-up',
    });
    if (reservedIn(v.name).length) return { field: 'companyName', error: 'NAME_RESERVED' };
    return { v };
  } catch (e) {
    if (!(e instanceof CompanyRefused)) throw e;
    const why = String(e.message);
    if (/company name/.test(why)) return { field: 'companyName' };
    if (/country/.test(why)) return { field: 'country' };
    if (/email/.test(why)) return { field: 'email' };
    return { field: 'name' };
  }
}

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
export const answer = (statusCode, body) => ({ statusCode, headers: HEADERS, body: JSON.stringify(body) });

/** The JSON body of a public request, or null when it is missing or not a JSON object. */
export function bodyOf(event) {
  if (!event?.body) return null;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
