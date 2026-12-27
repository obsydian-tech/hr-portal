import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { blocks, stripComments, tfFiles } from './support/infra-harness';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { httpEvent, jwtAuthorizer } from './support/ten-02/lambda-harness';
import {
  REPO, A, APP, B, POOL, ENV_COMPANY, ENV_CONFIRM, FILE, FORM, IP_SECRET, MAIL, NALEKO_NOTICE, NAME, NOW, ROUTE, STRONG, TENANTS, INVITES, TERMS, TEST_PASS,
  after, at, awsCalls, call, callsOf, cardsOf, codeOf, company, confirm, confirmedNote, cognitoOps, day, eventOf, form, hashOf, later, lookup, made, newCards, noteKey, noteOf,
  plain, rawNote, redeem, rowsOf, runFile, type Env, rowsWith, sameTables, sameUsers, start, started, userOf, world, writes, type Call, type Run, type World,
} from './support/nh-396/world';
import {
  run as runCap, createEvent as capCreateEvent, person as capPerson, ENV as CAP_ENV, TABLE_NAMES as CAP_TABLES, mails as capMails, bodyOf as capBody, statusOf as capStatus,
} from './support/nh-396-cap/world'; // step B's harness (lock nh-396-cap): the invitation limit and the reply address, run on a company sign-up made

/**
 * NH-396 (MT-10) step A, lock nh-396: self sign-up on the server (signUpStart, signUpConfirm, selfSignUpCompany). Spec:
 * onboarding-cards/specs/NH-396.md section "Step A (lock nh-396)", AC-A1 to AC-A18 (spec check passed after round 2). Contract the tests pin
 * beyond the spec's words (the answers' shapes, the event selfSignUpCompany takes, the note's field names, the words W-396.8 and W-396.15):
 * cards/nh-396.md (T-396A.x).
 *
 * AC-A1 to AC-A16 run the real handlers once per call in a fresh Node process against a fake AWS (support/nh-396/world.ts): the company
 * list with its keys and conditions, the sign-in pool, the invites table, Postmark that records every message, a set clock; signUpConfirm's
 * call to selfSignUpCompany runs the real handler in the same process with that function's own settings. AC-A18 reads the Terraform, the
 * API description, the walk rows and the packages and runs the pins and permission checks on the pull request that brings the card in.
 * Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge. AC-A17 is the one dev test (the real public routes, roles,
 * the encrypted company list and AdminGetUser); it makes no company (D-396.22).
 * Every company, person and address is invented test data; the ones that get an email are @blackhole.postmarkapp.com. The clock is
 * 21 Dec 2026 08:00 UTC (10:00 in South Africa) unless a test moves it.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 4) => test.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${String(r.raw).slice(0, 300)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 500)}` : ''}${r.logs.length ? ` | ${r.logs.slice(-3).join(' | ').slice(0, 300)}` : ''}`;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const TENANT_ID = /^ten_[0-9a-z]{26}$/;
const HEX = /^[0-9a-f]{16,}$/i;
/** A time or a number of seconds or milliseconds, as milliseconds since 1970 (the spec says "15 minutes on", not how it is stored). */
const whenMs = (v: unknown): number => {
  if (typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v))) { const n = Number(v); return n > 1e11 ? n : n * 1000; }
  return Date.parse(String(v));
};
const ms = (iso: string) => Date.parse(iso);
const mailTo = (r: Run, i = 0): string => String(r.mails[i]?.To ?? '');
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const asBody = (r: Run) => ({ status: r.status, body: r.body });
/** A made-up address that is a blackhole one: each test run of a loop gets its own. */
const box = (n: number | string) => `person${n}.nh396@blackhole.postmarkapp.com`;
const plainRows = (w: { tables: Record<string, any[]> }, prefix: string) => rowsWith(w, prefix).map(plain);
const SAST = (hhmm: string, d = '2026-12-21') => `${d}T${hhmm}:00.000Z`;

/** A refused or ignored request did nothing: every table and the pool as before, no email, no Cognito or other write. */
function nothingDone(what: string, r: Run, before: World): void {
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(sameTables(after(r), before), `${what}: every table is as before`).toBe(true);
  expect.soft(sameUsers(after(r), before), `${what}: the pool is as before`).toBe(true);
  expect.soft(writes(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what}: no write`).toEqual([]);
  expect.soft(cognitoOps(r).filter((o) => o !== 'AdminGetUser'), `${what}: no Cognito call but a read`).toEqual([]);
  expect.soft(r.mails.length, `${what}: no email`).toBe(0);
}
/** Every table is exactly as before except rows whose key starts with one of `prefixes` (the notes and counts). */
function onlyKeys(what: string, r: Run, before: World, prefixes: string[]): void {
  const strip = (w: { tables: Record<string, any[]> }) => JSON.stringify(Object.fromEntries(Object.entries(w.tables).map(([t, rows]) => [t, rows.filter((x) => !prefixes.some((p) => String(x['pk']?.S ?? '').startsWith(p)))])));
  expect.soft(strip(after(r)), `${what}: nothing written but ${prefixes.join(', ')} rows`).toBe(strip(before));
  expect.soft(sameUsers(after(r), before), `${what}: the pool is as before`).toBe(true);
}
/** The shape of a run's own calls: service, operation, table and the kind of key (the part of the key before the first #). */
const shape = (cs: Call[]): string[] => cs.filter((c) => c.service !== 'log' && c.service !== 'step' && c.service !== 'run').map((c) => {
  const keyOf = (i: any): string => String(i?.Key?.pk?.S ?? i?.Item?.pk?.S ?? '').split('#')[0]!;
  if (c.service === 'dynamodb' && c.op === 'TransactWriteItems') return `dynamodb TransactWriteItems ${(c.input?.TransactItems ?? []).map((t: any) => keyOf(Object.values(t)[0])).join('+')}`;
  return `${c.service} ${c.op ?? ''} ${c.input?.TableName ?? ''} ${c.service === 'dynamodb' ? keyOf(c.input) : ''}`.trim();
});
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
let rainbow: Set<string> | undefined;
/** sha256 of every six-digit code: a code stored with a plain, unsalted hash is found here. */
const isPlainCodeHash = (v: unknown): boolean => {
  if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) return false;
  if (!rainbow) { rainbow = new Set(); for (let i = 0; i < 1_000_000; i++) rainbow.add(sha(String(i).padStart(6, '0'))); }
  return rainbow.has(v);
};


// ---------------------------------------------------------------- helpers for AC-A18 (files only)
const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
function landedAt(base: string, file: string): boolean { return gitOk(base, `pepla-web/e2e/acceptance/${file}`); }
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}

test.describe('NH-396 step A: self sign-up on the server (runs the handlers once per call, at 1280)', () => {
  // ================================================================================================================ AC-A1
  test('AC-A1 Start, new address: 202 { status: "sent" }; one note in state CODE holding the code only as a salted hash, the code good for 15 minutes and the note for a day, the terms version from the setting and the time; one code email with a 6-digit code to that address; no company, card, Member row, sign-in or invite row', () => {
    once(); T();
    const w0 = world();
    const r = start(form(), w0);
    expect(r.error, `the handler ran (${say(r)})`).toBeUndefined();
    expect([r.status, r.body], `202 sent (${say(r)})`).toEqual([202, { status: 'sent' }]);
    expect.soft(r.headers['content-type'] ?? r.headers['Content-Type'], 'the answer is JSON').toMatch(/application\/json/);
    const code = codeOf(r);
    expect(code, 'the one email holds one 6-digit code, in its text and its HTML').toMatch(/^\d{6}$/);
    expect.soft(r.mails.length, 'one email in all').toBe(1);
    expect.soft(mailTo(r), 'to the address that was typed').toBe(MAIL.one);
    // W-396.8 (drawn, to confirm by Iggie; sent only to test addresses until he says yes).
    expect.soft(r.mails[0]?.Subject, 'W-396.8 subject').toBe('Your code to create your company account');
    expect.soft(r.mails[0]?.TextBody, 'W-396.8 "Your code is {code}"').toContain(`Your code is ${code}`);
    expect.soft(r.mails[0]?.TextBody, 'W-396.8 the 15 minutes line').toContain('It works for 15 minutes. If you did not ask for this, ignore this email.');
    expect.soft(r.mails[0]?.HtmlBody, 'W-396.8 the HTML has the same line').toContain(`Your code is ${code}`);
    expect.soft(JSON.stringify(r.mails[0]), 'no link in the code email (nothing to click)').not.toMatch(/https?:\/\//);
    // The note.
    const w1 = after(r);
    const note = noteOf(w1, MAIL.one);
    expect(note, `one note at SIGNUP#<sha256 of the lower-cased email> (${rowsOf(w1).map((x) => x['pk']?.S).join(', ')})`).toBeTruthy();
    expect.soft([note!['pk'], note!['sk']], 'the note\'s key is SIGNUP#<hash> / PENDING').toEqual([noteKey(MAIL.one), 'PENDING']);
    expect.soft(note!['state'], 'state CODE').toBe('CODE');
    expect.soft(whenMs(note!['code_expires']) - ms(NOW), 'the code works for 15 minutes').toBe(15 * 60 * 1000);
    const exp = Number(note!['expires_at']);
    expect.soft(Number.isFinite(exp) && typeof rawNote(w1, MAIL.one)!['expires_at']?.N === 'string', 'expires_at is a number (DynamoDB removes by it)').toBe(true);
    expect.soft(exp - ms(NOW) / 1000, 'the note is for removal a day on').toBeGreaterThanOrEqual(24 * 3600);
    expect.soft(exp - ms(NOW) / 1000, 'and not much later').toBeLessThanOrEqual(24 * 3600 + 600);
    const values = Object.entries(note!).filter(([k]) => k !== 'pk' && k !== 'sk').map(([k, v]) => [k, String(v)] as const);
    expect.soft(values.some(([, v]) => v === TERMS), 'the terms version of the setting is on the note').toBe(true);
    expect.soft(values.some(([, v]) => whenMs(v) === ms(NOW) && /[T:]/.test(v)), 'and the time it was ticked').toBe(true);
    // The code is never stored: not in clear, not as a plain hash; a salted hash is there.
    expect.soft(values.filter(([, v]) => v === code || (!HEX.test(v) && v.includes(code))).map(([k]) => k), 'no field holds the code in clear').toEqual([]);
    expect.soft(values.filter(([, v]) => isPlainCodeHash(v)).map(([k]) => k), 'no field holds a plain SHA-256 of a 6-digit code (the hash is salted)').toEqual([]);
    expect.soft(values.filter(([, v]) => HEX.test(v)).length, 'a salt and a hash are there (two long hex values)').toBeGreaterThanOrEqual(2);
    expect.soft(JSON.stringify(rowsOf(w1).filter((x) => x['pk']?.S !== noteKey(MAIL.one) && !String(x['pk']?.S).startsWith('SIGNUP'))), 'the code is on no other row').not.toContain(code);
    // Nothing of a company.
    expect.soft(newCards(w1), 'no company card').toEqual([]);
    expect.soft(rowsOf(w1).filter((x) => String(x['pk']?.S).startsWith('USER#')).length, 'no Member row beyond the seeded ones').toBe(rowsOf(w0).filter((x) => String(x['pk']?.S).startsWith('USER#')).length);
    expect.soft(rowsOf(w1, INVITES).length, 'no invite row').toBe(rowsOf(w0, INVITES).length);
    expect.soft(sameUsers(w1, w0), 'no sign-in made').toBe(true);
    expect.soft(cognitoOps(r), 'the only Cognito call is the read that asks whether the address has an account').toEqual(['AdminGetUser']);
    expect.soft(r.raw, 'the answer holds no code').not.toContain(code);
    // The address is trimmed and lower-cased for the note's key; the spec gives only the lower-cased form.
    const upper = start(form({ email: MAIL.two.toUpperCase().replace('BLACKHOLE.POSTMARKAPP.COM', 'blackhole.postmarkapp.com') }), world());
    expect.soft(noteOf(after(upper), MAIL.two) !== undefined, 'an upper-case address finds the lower-case note').toBe(true);
  });

  // ================================================================================================================ AC-A2
  test('AC-A2 Start, known address: the same status and body as a new one; a note in state KNOWN; one "already" email and no code email; the connection count, the day\'s email count and the note\'s codes-this-hour written exactly as for a new address; the same calls in the same order; confirm on it is a wrong code (tries, lock) and never makes a company', () => {
    once(); T(6);
    const known = world();
    const fresh = world();
    fresh.cognito.users = fresh.cognito.users.filter((u) => u.username !== MAIL.knownBox);
    fresh.tables[TENANTS] = fresh.tables[TENANTS]!.filter((x) => x['pk']?.S !== 'USER#sub-box-a');
    const k = start(form({ email: MAIL.knownBox }), known);
    const n = start(form({ email: MAIL.knownBox }), fresh);
    expect.soft([asBody(k), k.headers], 'the answer is the same, status, body and headers').toEqual([asBody(n), n.headers]);
    expect.soft(k.body, '202 sent').toEqual({ status: 'sent' });
    const note = noteOf(after(k), MAIL.knownBox);
    expect.soft(note?.['state'], 'state KNOWN').toBe('KNOWN');
    expect.soft(noteOf(after(n), MAIL.knownBox)?.['state'], '(the same address, new: state CODE)').toBe('CODE');
    // One email, the "already" one: no code in it. W-396.15 (drawn, to confirm by Iggie).
    expect.soft(k.mails.length, 'one email').toBe(1);
    expect.soft(mailTo(k), 'to the address').toBe(MAIL.knownBox);
    expect.soft(codeOf(k), 'no code in it').toBe('');
    expect.soft(`${k.mails[0]?.TextBody} ${k.mails[0]?.HtmlBody}`, 'no six-digit number at all').not.toMatch(/\b\d{6}\b/);
    expect.soft(k.mails[0]?.Subject, 'W-396.15 subject').toBe('You already have an account');
    expect.soft(k.mails[0]?.TextBody, 'W-396.15 words').toContain('Someone asked to create a company account with this email. You already have an account, so we did not make a new one. Sign in, or reset your password if you have forgotten it.');
    expect.soft(String(k.mails[0]?.HtmlBody), 'W-396.15 the Sign in button goes to the sign-in page').toMatch(new RegExp(`<a [^>]*href="${APP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sign-in"[^>]*>\\s*Sign in\\s*</a>`));
    // The same writes and reads in the same order; the same counts; the same note fields.
    expect.soft(shape(k.calls), 'the same calls, in the same order, as for a new address').toEqual(shape(n.calls));
    expect.soft(sameJson(plainRows(after(k), 'SIGNUPIP#'), plainRows(after(n), 'SIGNUPIP#')), 'the connection count is the same').toBe(true);
    expect.soft(sameJson(plainRows(after(k), 'SIGNUPDAY#'), plainRows(after(n), 'SIGNUPDAY#')), 'the day\'s count is the same').toBe(true);
    expect.soft(plainRows(after(k), 'SIGNUPDAY#').length >= 1 && plainRows(after(k), 'SIGNUPIP#').length >= 1, 'and both were written').toBe(true);
    const keep = (x: Record<string, any> | undefined) => Object.keys(x ?? {}).sort();
    expect.soft(keep(note), 'the note has the same fields').toEqual(keep(noteOf(after(n), MAIL.knownBox)));
    const codesField = Object.keys(note ?? {}).filter((f) => noteOf(after(k), MAIL.knownBox)![f] === noteOf(after(n), MAIL.knownBox)![f] && /code|hour|sent/i.test(f) && !/hash|salt|expires/i.test(f));
    expect.soft(codesField.length, 'the note\'s codes-this-hour is written the same (a field that counts this hour\'s codes holds the same value)').toBeGreaterThanOrEqual(1);
    // D-396.5: a known address's note holds a hash "nobody holds": no six-digit code makes it. Tried for the usual ways of salting, and only
    // when the same ways find the real code of the new address's note (so the search cannot pass by looking in the wrong place).
    const sha = (t: string) => createHash('sha256').update(t).digest('hex');
    const ways = [(s: string, c: string) => `${s}:${c}`, (s: string, c: string) => `${s}${c}`, (s: string, c: string) => `${c}${s}`, (s: string, c: string) => `${c}:${s}`];
    const hexes = (x: Record<string, any> | undefined) => Object.values(x ?? {}).map(String).filter((v) => HEX.test(v));
    const makes = (hs: string[], c: string) => hs.some((s) => hs.some((h) => h !== s && ways.some((w) => sha(w(s, c)) === h)));
    if (makes(hexes(noteOf(after(n), MAIL.knownBox)), codeOf(n))) {
      const hk = hexes(note);
      let found = '';
      for (let i = 0; i < 1_000_000 && !found; i++) { const c = String(i).padStart(6, '0'); if (makes(hk, c)) found = c; }
      expect.soft(found, 'a known address\'s note holds a hash that no six-digit code makes').toBe('');
    }
    expect.soft(cognitoOps(k), 'only the read').toEqual(['AdminGetUser']);
    expect.soft(newCards(after(k)), 'no company').toEqual([]);
    expect.soft(rowsOf(after(k), INVITES).length, 'no invite row').toBe(rowsOf(known, INVITES).length);
    // Confirm on the known note: five wrong tries answer as on a new address, then the lock; the right code does not exist.
    const wrong = (codeNow: string) => (codeNow === '111111' ? '222222' : '111111');
    const real = codeOf(n);
    const tries = (w: World, c: string) => call(ROUTE.confirm, Array.from({ length: 7 }, () => ({ body: { email: MAIL.knownBox, code: c } })), w);
    const onKnown = tries(after(k), '111111');
    const onFresh = tries(after(n), wrong(real));
    expect.soft(onKnown.responses.map((x) => [x.statusCode, x.body]), 'wrong tries on a known address answer exactly as on a new one (4, 3, 2, 1 left, then locked, locked, locked)').toEqual(onFresh.responses.map((x) => [x.statusCode, x.body]));
    expect.soft(onKnown.responses.map((x) => x.statusCode), 'the statuses').toEqual([400, 400, 400, 400, 429, 429, 429]);
    expect.soft(onKnown.responses.slice(0, 4).map((x) => JSON.parse(x.body)), 'tries left').toEqual([{ status: 'wrong', triesLeft: 4 }, { status: 'wrong', triesLeft: 3 }, { status: 'wrong', triesLeft: 2 }, { status: 'wrong', triesLeft: 1 }]);
    expect.soft(JSON.parse(onKnown.responses[4].body), 'locked').toEqual({ status: 'locked' });
    expect.soft(newCards(after(onKnown)), 'no company ever').toEqual([]);
    expect.soft(cognitoOps(onKnown).filter((o) => o !== 'AdminGetUser'), 'no sign-in made or changed').toEqual([]);
    expect.soft(sameUsers(after(onKnown), known), 'the pool is as before').toBe(true);
    // A known note never matches a right code: even a code that matches a new note's hash does nothing on it.
    const ok = confirm({ email: MAIL.knownBox, code: real }, after(k));
    expect.soft([ok.status, newCards(after(ok)).length, JSON.stringify(ok.body).includes('token')], 'a known address with any code never gets a company or a token').toEqual([400, 0, false]);
  });

  // ================================================================================================================ AC-A3
  test('AC-A3 Input: exactly the keys companyName, country, name, email, terms, check; any other key, a missing one, terms not true, a country outside ZA, ZW, ZM, a company name or name breaking the shared rules, a one-word name, a malformed or multiple email: 400 BAD_INPUT naming the field, nothing written, no email; tenant_id, tenantId, company and termsVersion are refused and never read', () => {
    once(); T(8);
    const w = world();
    const bad = (what: string, body: unknown, field?: string, raw = false): void => {
      const r = raw ? call(ROUTE.start, { rawBody: String(body) }, w) : start(body, w);
      expect.soft(r.status, `${what}: 400 (${say(r)})`).toBe(400);
      expect.soft(r.body?.error, `${what}: BAD_INPUT`).toBe('BAD_INPUT');
      if (field) expect.soft(r.body?.field, `${what}: names the field ${field}`).toBe(field);
      nothingDone(what, r, w);
    };
    bad('terms false', form({ terms: false }), 'terms');
    bad('terms the word true', form({ terms: 'true' }), 'terms');
    bad('terms 1', form({ terms: 1 }), 'terms');
    bad('country outside the three', form({ country: 'NA' }), 'country');
    bad('country in words', form({ country: 'South Africa' }), 'country');
    bad('country empty', form({ country: '' }), 'country');
    bad('company name empty', form({ companyName: '' }), 'companyName');
    bad('company name spaces', form({ companyName: '   ' }), 'companyName');
    bad('company name 101 characters', form({ companyName: 'x'.repeat(101) }), 'companyName');
    bad('company name only digits', form({ companyName: '2026' }), 'companyName');
    bad('company name with a line break', form({ companyName: 'Line\nBreak Ltd' }), 'companyName');
    bad('company name not text', form({ companyName: 42 }), 'companyName');
    bad('one-word name', form({ name: 'Mary' }), 'name');
    bad('name empty', form({ name: '' }), 'name');
    bad('name with a line break', form({ name: 'Mary\nDlamini' }), 'name');
    bad('first part 61 characters', form({ name: `${'a'.repeat(61)} Dlamini` }), 'name');
    bad('last part 61 characters', form({ name: `Mary ${'b'.repeat(61)}` }), 'name');
    bad('name not text', form({ name: ['Mary', 'Dlamini'] }), 'name');
    bad('email empty', form({ email: '' }), 'email');
    bad('email with no @', form({ email: 'mary.dlamini' }), 'email');
    bad('email with no dot after @', form({ email: 'mary@dlamini' }), 'email');
    bad('two emails with a comma', form({ email: `${MAIL.one}, ${MAIL.two}` }), 'email');
    bad('two emails with a semicolon', form({ email: `${MAIL.one};${MAIL.two}` }), 'email');
    bad('email with angle brackets', form({ email: `Mary <${MAIL.one}>` }), 'email');
    bad('email 255 characters', form({ email: `${'a'.repeat(240)}@blackhole.postmarkapp.com` }), 'email');
    bad('email not text', form({ email: [MAIL.one] }), 'email');
    // Keys: any other, or a missing one. Fields that name a company are refused whatever they hold, and never read.
    for (const extra of ['tenant_id', 'tenantId', 'company', 'termsVersion', 'terms_version', 'how', 'invite_limit', 'createdBy', 'tenantID']) {
      bad(`the extra key ${extra} (a company id)`, form({ [extra]: A }));
      bad(`the extra key ${extra} (a number)`, form({ [extra]: 20 }));
    }
    bad('the extra key tenant_id with company B\'s id', form({ tenant_id: B }));
    for (const gone of ['companyName', 'country', 'name', 'email', 'terms']) {
      const f = form(); delete f[gone];
      bad(`the key ${gone} missing`, f);
    }
    bad('no body', undefined);
    bad('a body that is not JSON', '{not json', undefined, true);
    bad('a body that is a list', [form()]);
    bad('a body that is text', 'hello');
    // A good form with spaces round the typed words is accepted and stored trimmed; the name splits at the last space.
    const ok = start(form({ companyName: '  Dlamini Logistics  ', name: '  Anna Maria van der Berg  ', country: 'ZW' }), w);
    expect.soft([ok.status, ok.body], `a good form with spaces round the words (${say(ok)})`).toEqual([202, { status: 'sent' }]);
    const note = noteOf(after(ok), MAIL.one) ?? {};
    const vals = Object.values(note).map(String);
    expect.soft(vals, 'the company name is stored trimmed').toContain('Dlamini Logistics');
    expect.soft(vals, 'the first name is everything before the last space').toContain('Anna Maria van der');
    expect.soft(vals, 'the last name is the last word').toContain('Berg');
    expect.soft(vals, 'the country is the code').toContain('ZW');
    // Company names with every kind of letter are fine; the 100-character limit is inclusive.
    for (const [what, f] of [['100 characters', { companyName: 'y'.repeat(100) }], ['accents', { companyName: 'Café Ñandú & Söhne (Pty) Ltd' }], ['60 and 60 characters name', { name: `${'a'.repeat(60)} ${'b'.repeat(60)}` }]] as const) {
      const r = start(form(f), world());
      expect.soft(r.status, `${what}: accepted (${say(r)})`).toBe(202);
    }
  });

  // ================================================================================================================ AC-A3b
  test('AC-A3b Confirm input: exactly the keys email and code; code is 6 digits; anything else is 400 BAD_INPUT with nothing written and no try counted; the note is found only by SIGNUP#<sha256 of the lower-cased email>', () => {
    once(); T(6);
    const s = started(MAIL.one);
    const w = s.w;
    const bad = (what: string, body: unknown, raw = false): void => {
      const r = raw ? call(ROUTE.confirm, { rawBody: String(body) }, w) : confirm(body, w);
      expect.soft([r.status, r.body?.error], `${what}: 400 BAD_INPUT (${say(r)})`).toEqual([400, 'BAD_INPUT']);
      nothingDone(what, r, w);
    };
    bad('a code of 5 digits', { email: MAIL.one, code: '12345' });
    bad('a code of 7 digits', { email: MAIL.one, code: '1234567' });
    bad('a code with a letter', { email: MAIL.one, code: '12345a' });
    bad('a code with a space', { email: MAIL.one, code: '123 456' });
    bad('a code as a number', { email: MAIL.one, code: 123456 });
    bad('a code of 6 digits and a line break', { email: MAIL.one, code: '123456\n' });
    bad('no code', { email: MAIL.one });
    bad('no email', { code: s.code });
    bad('an extra key', { email: MAIL.one, code: s.code, terms: true });
    bad('an extra key that names a company', { email: MAIL.one, code: s.code, tenant_id: A });
    bad('an extra key that names a note', { email: MAIL.one, code: s.code, pk: noteKey(MAIL.one) });
    bad('an extra key that names a note key', { email: MAIL.one, code: s.code, noteKey: noteKey(MAIL.one) });
    bad('an email that is a list', { email: [MAIL.one], code: s.code });
    bad('no body', undefined);
    bad('a body that is not JSON', 'oops', true);
    // No try was counted by any of them: the next right code still works, and a wrong one says 4 tries left (not fewer).
    const one = confirm({ email: MAIL.one, code: s.code === '111111' ? '222222' : '111111' }, w);
    expect.soft([one.status, one.body], 'the first wrong try after all of them leaves 4').toEqual([400, { status: 'wrong', triesLeft: 4 }]);
    // The note is found by the lower-cased address only: the same address in other letters finds it; another address does not.
    const upper = confirm({ email: MAIL.one.toUpperCase(), code: s.code }, at(w, later(60)));
    expect.soft([upper.status, upper.body?.status], 'the address in capitals finds the same note').toEqual([201, 'created']);
    const other = confirm({ email: MAIL.two, code: s.code }, w);
    expect.soft([other.status, other.body], 'an address with no note: expired').toEqual([410, { status: 'expired' }]);
    nothingDone('an address with no note', other, w);
  });

  // ================================================================================================================ AC-A4
  test('AC-A4 Person check: a failing or missing check is 403 CHECK_FAILED, asked first (no read, write, Cognito call or email); TEST mode passes only test-pass; the function refuses to start with TEST when ENVIRONMENT is prod, and with an unknown mode', () => {
    once(); T(6);
    const w = world();
    for (const [what, check] of [['fail', 'fail'], ['empty', ''], ['upper case', 'TEST-PASS'], ['with a space', 'test-pass '], ['the word true', true], ['a number', 1], ['a list', ['test-pass']], ['null', null]] as const) {
      const r = start(form({ check }), w);
      expect.soft([r.status, r.body], `check ${what}: 403 CHECK_FAILED (${say(r)})`).toEqual([403, { error: 'CHECK_FAILED' }]);
      expect.soft(awsCalls(r).map((c) => `${c.service} ${c.op}`), `check ${what}: no read, write, Cognito call or email`).toEqual([]);
      expect.soft(sameTables(after(r), w), `check ${what}: nothing written`).toBe(true);
    }
    // A known address with a failing check is told nothing more (the same 403, no read to find out).
    const k = start(form({ check: 'fail', email: MAIL.knownBox }), w);
    expect.soft([k.status, k.body, awsCalls(k).length], 'a known address with a failing check: the same 403, no call').toEqual([403, { error: 'CHECK_FAILED' }, 0]);
    // The check is asked before the form is read: a good check with a bad form is 400, a bad check with a good form is 403.
    expect.soft(start(form({ terms: false }), w).status, 'a good check, a bad form: 400').toBe(400);
    // The check key missing is refused and nothing is touched (403 CHECK_FAILED or 400 BAD_INPUT: the spec says both; see cards/nh-396.md).
    const f = form(); delete f['check'];
    const missing = start(f, w);
    expect.soft([[400, 403].includes(missing.status ?? 0), awsCalls(missing).length], 'no check key: refused, no call').toEqual([true, 0]);
    // The right answer passes and the person check is the only thing that decides.
    const good = start(form({ check: TEST_PASS }), w);
    expect.soft(good.status, 'test-pass passes').toBe(202);
    // Settings: TEST in prod, an unknown mode, and no mode all refuse to start (the handler throws on load), with no call made.
    for (const [what, env] of [
      ['TEST with ENVIRONMENT prod', { ENVIRONMENT: 'prod', PERSON_CHECK_MODE: 'TEST' }], ['an unknown mode', { PERSON_CHECK_MODE: 'OFF' }], ['no mode', { PERSON_CHECK_MODE: undefined }],
      ['a lower-case mode', { PERSON_CHECK_MODE: 'test' }],
    ] as const) {
      const r = start(form(), w, env);
      expect.soft(r.error, `${what}: the function refuses to start`).toBeTruthy();
      expect.soft([r.response === undefined, awsCalls(r).length], `${what}: no answer and no call`).toEqual([true, 0]);
    }
    // TEST in dev, in prod only with the real provider: with TURNSTILE and a provider that cannot be reached, nobody passes and nothing is written.
    const ts = start(form({ check: 'some-answer' }), w, { PERSON_CHECK_MODE: 'TURNSTILE', ENVIRONMENT: 'prod', TURNSTILE_SECRET_ARN: 'arn:aws:secretsmanager:af-south-1:424556617428:secret:nh396-fake' });
    expect.soft(ts.status === 202, `a provider that cannot be reached does not let anyone through (${say(ts)})`).toBe(false);
    expect.soft(writes(ts).length + ts.mails.length, 'and nothing is written or sent').toBe(0);
    expect.soft(newCards(after(ts)), 'no company').toEqual([]);
    // The word TEST-PASS or any other answer on a prod TEST start never works, because it does not start.
    expect.soft(start(form(), w, { ENVIRONMENT: 'prod', PERSON_CHECK_MODE: 'TEST' }).status, 'prod with TEST: no 202').not.toBe(202);
  });

  // ================================================================================================================ AC-A5
  test('AC-A5 The code: a right one inside 15 minutes makes the company; a wrong one counts a try (4 left, 3, 2, 1) and the fifth locks the address for 15 minutes, refusing even the right code and sending no new code; an old, missing or expired code is "expired"; a new start replaces the code (the old one is wrong) and does not give the tries back; the lock ending does; two requests at once lose no try and undo no lock', () => {
    once(); T(8);
    const nx = (r: Run, w: World, secs = 0): World => ({ ...after(r), now: later(secs, w.now) });
    const wrongOf = (code: string): string => (code === '000000' ? '111111' : '000000');
    const st = started();
    expect(st.code, 'the code email holds one six-digit code').toMatch(/^\d{6}$/);
    // On time: 899 seconds on is still inside the 15 minutes.
    const onTime = confirm({ email: MAIL.one, code: st.code }, at(st.w, later(899, st.w.now)));
    expect.soft([onTime.status, onTime.body?.status, newCards(after(onTime)).length], `a right code 14 min 59 s on makes the company (${say(onTime)})`).toEqual([201, 'created', 1]);
    // Late: 901 seconds on, the code has run out. 410 expired, no company, no token.
    const late = confirm({ email: MAIL.one, code: st.code }, at(st.w, later(901, st.w.now)));
    expect.soft([late.status, late.body], `a right code 15 min 1 s on is expired (${say(late)})`).toEqual([410, { status: 'expired' }]);
    expect.soft([newCards(after(late)).length, userOf(after(late), MAIL.one), late.mails.length], 'and makes nothing').toEqual([0, undefined, 0]);
    // The address with no note (never asked, or the note is gone): expired, and nothing written.
    const none = confirm({ email: MAIL.two, code: '123456' }, world());
    expect.soft([none.status, none.body], 'no note: expired').toEqual([410, { status: 'expired' }]);
    expect.soft(writes(none).length, 'no note: nothing written').toBe(0);
    // The note still in the table two days on (the table removes expired rows late): still expired, never accepted.
    const lag = confirm({ email: MAIL.one, code: st.code }, at(st.w, later(2 * 86400, st.w.now)));
    expect.soft([lag.status, lag.body, newCards(after(lag)).length], 'a note two days old that the table has not yet removed is expired').toEqual([410, { status: 'expired' }, 0]);
    // The address is read the way a person types it: capitals do not matter.
    const caps = confirm({ email: MAIL.one.toUpperCase(), code: st.code }, at(st.w, later(60, st.w.now)));
    expect.soft(caps.status, `the same address in capitals finds the same note (${say(caps)})`).toBe(201);

    // Five wrong tries.
    const bad = wrongOf(st.code);
    let w = st.w;
    for (const left of [4, 3, 2, 1]) {
      const r = confirm({ email: MAIL.one, code: bad }, w);
      expect.soft([r.status, r.body], `wrong try: ${left} left (${say(r)})`).toEqual([400, { status: 'wrong', triesLeft: left }]);
      expect.soft([newCards(after(r)).length, r.mails.length], 'a wrong code makes nothing and sends nothing').toEqual([0, 0]);
      w = nx(r, w, 10);
    }
    const fifth = confirm({ email: MAIL.one, code: bad }, w);
    expect.soft([fifth.status, fifth.body], `the fifth wrong try locks the address (${say(fifth)})`).toEqual([429, { status: 'locked' }]);
    const lockedAt = w.now!;
    w = nx(fifth, w, 10);
    const lockedNote = noteOf(w, MAIL.one)!;
    expect.soft(lockedNote['state'], 'the note still waits for a code').toBe('CODE');
    const lockMs = whenMs(lockedNote['locked_until']) - ms(lockedAt);
    expect.soft(lockMs, `locked for 15 minutes from the fifth try (${lockMs} ms)`).toBeGreaterThanOrEqual(14 * 60_000);
    expect.soft(lockMs).toBeLessThanOrEqual(16 * 60_000);
    // The right code while locked is refused, and so is a new start's code (none is sent).
    const rightLocked = confirm({ email: MAIL.one, code: st.code }, w);
    expect.soft([rightLocked.status, rightLocked.body, newCards(after(rightLocked)).length], `the right code while locked is refused (${say(rightLocked)})`).toEqual([429, { status: 'locked' }, 0]);
    const restart = start(form(), w);
    expect.soft([restart.status, restart.body, restart.mails.length], `a new start while locked: the same answer and no code (${say(restart)})`).toEqual([202, { status: 'sent' }, 0]);
    expect.soft(JSON.stringify(rawNote(after(restart), MAIL.one)), 'and the note is as it was').toBe(JSON.stringify(rawNote(w, MAIL.one)));
    // The lock ends 15 minutes on: a new start sends a code, the tries are back to five, the right code works.
    const free = at(after(rightLocked), later(901, lockedAt));
    const again = started(MAIL.one, free);
    expect.soft(again.run.mails.length, 'after the lock a new start sends a code').toBe(1);
    const afterLock = confirm({ email: MAIL.one, code: wrongOf(again.code) }, nx(again.run, again.w, 5));
    expect.soft([afterLock.status, afterLock.body], 'the lock ending gave the five tries back').toEqual([400, { status: 'wrong', triesLeft: 4 }]);
    const good = confirm({ email: MAIL.one, code: again.code }, nx(afterLock, again.w, 10));
    expect.soft(good.status, `and the new code works (${say(good)})`).toBe(201);

    // A new code replaces the old one, and does not give the tries back.
    const s2 = started(MAIL.two);
    let v = s2.w;
    for (const left of [4, 3]) { const r = confirm({ email: MAIL.two, code: wrongOf(s2.code) }, v); expect.soft(r.body?.triesLeft, `wrong try ${left}`).toBe(left); v = nx(r, v, 10); }
    const s3 = started(MAIL.two, { ...v, now: later(30, v.now) });
    expect.soft(s3.run.mails.length, 'the new start sends a new code').toBe(1);
    expect.soft(s3.code, 'a new code').not.toBe('');
    if (s3.code !== s2.code) {
      const old = confirm({ email: MAIL.two, code: s2.code }, nx(s3.run, s3.w, 5));
      expect.soft([old.status, old.body], `the old code is now just a wrong one, and the earlier tries still count (${say(old)})`).toEqual([400, { status: 'wrong', triesLeft: 2 }]);
      expect.soft(newCards(after(old)).length, 'the old code makes nothing').toBe(0);
      const fresh = confirm({ email: MAIL.two, code: s3.code }, nx(old, s3.w, 10));
      expect.soft(fresh.status, `the new code works (${say(fresh)})`).toBe(201);
    }
    // A known address is a wrong code every time, even with the "right" digits of the already-email: no company, tries and lock as for a new one.
    const k = started(MAIL.knownBox);
    expect.soft(k.code, 'a known address gets no code in its email').toBe('');
    let kw = k.w;
    for (const left of [4, 3, 2, 1]) { const r = confirm({ email: MAIL.knownBox, code: '123456' }, kw); expect.soft([r.status, r.body], `known address, wrong try: ${left} left`).toEqual([400, { status: 'wrong', triesLeft: left }]); kw = nx(r, kw, 10); }
    const kLocked = confirm({ email: MAIL.knownBox, code: '123456' }, kw);
    expect.soft([kLocked.status, kLocked.body], 'known address: the fifth try locks it too').toEqual([429, { status: 'locked' }]);

    // Two requests at once (found in the first lock check): another caller's tries or lock land between this caller's read of the note and its
    // write. A try is never lost, a lock is never undone, and a right code never wins over a lock set by another caller first.
    {
      const s4 = started();
      const four = structuredClone(rawNote(s4.w, MAIL.one)!);
      four['tries'] = { N: '4' };
      const r1 = confirm({ email: MAIL.one, code: wrongOf(s4.code) }, { ...at(s4.w, later(30, s4.w.now)), raceBeforeWrite: { table: TENANTS, match: { pk: { S: noteKey(MAIL.one) } }, replace: four } });
      const n1 = noteOf(after(r1), MAIL.one)!;
      expect.soft(Number(n1['tries'] ?? 0), `four wrong tries of another caller, then this one's: none is lost (${say(r1)})`).toBeGreaterThanOrEqual(5);
      expect.soft([r1.status, r1.body], 'and this caller is told the address is locked, not that it has tries left').toEqual([429, { status: 'locked' }]);
      expect.soft(n1['locked_until'], 'the fifth try (counted across both) locks the address').toBeTruthy();

      const locked = structuredClone(rawNote(s4.w, MAIL.one)!);
      locked['tries'] = { N: '5' }; locked['locked_until'] = { S: later(30 + 900, s4.w.now) };
      const r2 = confirm({ email: MAIL.one, code: s4.code }, { ...at(s4.w, later(30, s4.w.now)), raceBeforeWrite: { table: TENANTS, match: { pk: { S: noteKey(MAIL.one) } }, replace: locked } });
      expect.soft([r2.status === 201, newCards(after(r2)).length, userOf(after(r2), MAIL.one)], `the right code, but another caller's fifth wrong try locked the note first: nothing made (${say(r2)})`).toEqual([false, 0, undefined]);
      expect.soft(noteOf(after(r2), MAIL.one)?.['locked_until'], 'and the lock stands').toBeTruthy();

      const w5 = structuredClone(s4.w) as World;
      w5.tables[TENANTS]!.find((x) => x['pk']?.S === noteKey(MAIL.one))!['tries'] = { N: '4' };
      const landed = structuredClone(w5.tables);
      const ln = landed[TENANTS]!.find((x) => x['pk']?.S === noteKey(MAIL.one))!;
      ln['tries'] = { N: '5' }; ln['locked_until'] = { S: later(60 + 900, s4.w.now) };
      const r3 = start(form(), { ...at(w5, later(60, s4.w.now)), landBeforeOp: { op: 'PutItem', table: TENANTS, tables: landed } });
      const n3 = noteOf(after(r3), MAIL.one)!;
      expect.soft([r3.status, r3.body], `a new start in the middle of it is answered as always (${say(r3)})`).toEqual([202, { status: 'sent' }]);
      expect.soft([Number(n3['tries']), Boolean(n3['locked_until']), r3.mails.length], 'a new start whose read came before another caller\'s fifth try: the tries and the lock stand, no code is sent').toEqual([5, true, 0]);
    }
  });

  // ================================================================================================================ AC-A6
  test('AC-A6 Limits: 3 codes an hour to one address; 10 starts an hour from one connection (the connection address, never a header the sender writes), known addresses included; a stored connection count that is not the address; the day\'s emails and companies capped by the setting, the day ending at South African midnight; a refusal writes and sends nothing and a hit cap is logged; two requests at once never pass a cap', () => {
    once(); T(10);
    // 3 codes an hour to one address (new and known alike); a fourth is answered as always and sends nothing; an hour on it sends again.
    for (const email of [MAIL.one, MAIL.knownBox]) {
      let cur = at(world(), NOW); const sentOf: number[] = []; const stat: unknown[] = [];
      for (let i = 0; i < 4; i++) { const r = start(form({ email }), at(cur, later(60 * i))); stat.push([r.status, r.body]); sentOf.push(r.mails.length); cur = after(r); }
      expect.soft(stat, `${email}: all four answered 202 sent`).toEqual([[202, { status: 'sent' }], [202, { status: 'sent' }], [202, { status: 'sent' }], [202, { status: 'sent' }]]);
      expect.soft(sentOf, `${email}: three emails in the hour, the fourth none`).toEqual([1, 1, 1, 0]);
      const next = start(form({ email }), at(cur, later(3660)));
      expect.soft(next.mails.length, `${email}: an hour after the first, a code is sent again`).toBe(1);
    }
    // 10 starts an hour from one connection.
    const ip = '203.0.113.9';
    const asks = (n: number, over: (i: number) => Partial<{ ip: string; at: string; headers: Record<string, string>; email: string }> = () => ({})) => Array.from({ length: n }, (_, i) => {
      const o = over(i);
      return { body: form({ email: o.email ?? box(i) }), ip: o.ip ?? ip, ...(o.at ? { at: o.at } : {}), ...(o.headers ? { headers: o.headers } : {}) };
    });
    const codes = (r: Run) => r.responses.map((x: any) => x?.statusCode);
    const eleven = call(ROUTE.start, asks(11));
    expect.soft(codes(eleven), `ten starts from one connection go through, the eleventh is refused (${say(eleven)})`).toEqual([...Array(10).fill(202), 429]);
    expect.soft(JSON.parse(eleven.responses[10].body), 'the eleventh: TOO_MANY').toEqual({ error: 'TOO_MANY' });
    expect.soft(eleven.mails.length, 'ten emails, none for the eleventh').toBe(10);
    expect.soft(noteOf(after(eleven), box(10)), 'the eleventh left no note').toBeUndefined();
    // A known address is refused the same way, and the answer does not tell known from new.
    const known = call(ROUTE.start, [...asks(10), { body: form({ email: MAIL.knownBox }), ip }]);
    expect.soft([codes(known)[10], JSON.parse(known.responses[10].body)], 'a known address over the connection limit gets the same TOO_MANY').toEqual([429, { error: 'TOO_MANY' }]);
    // A header the sender writes does not give a new count; another connection has its own; the next hour starts again.
    const spoof = call(ROUTE.start, asks(11, (i) => ({ headers: { 'x-forwarded-for': `10.1.1.${i}`, 'x-real-ip': `10.2.2.${i}`, forwarded: `for=10.3.3.${i}` } })));
    expect.soft(codes(spoof)[10], 'a changing X-Forwarded-For does not reset the count').toBe(429);
    const other = call(ROUTE.start, asks(11, (i) => (i === 10 ? { ip: '203.0.113.77' } : {})));
    expect.soft(codes(other)[10], 'a second connection address is counted on its own').toBe(202);
    const nextHour = call(ROUTE.start, asks(11, (i) => (i === 10 ? { at: later(3700) } : {})));
    expect.soft(codes(nextHour)[10], 'an hour on, the same connection may start again').toBe(202);
    // What is stored for the connection: a keyed hash, never the address; it goes by itself in a few hours.
    const rows = rowsWith(after(eleven), 'SIGNUPIP#');
    expect.soft(rows.length, 'one count row for the one connection').toBe(1);
    const pk = String(rows[0]?.['pk']?.S ?? '');
    expect.soft(pk, 'SIGNUPIP#<64 hex>#<the hour>').toMatch(/^SIGNUPIP#[0-9a-f]{64}#.+$/);
    expect.soft(pk, 'not the address').not.toContain(ip);
    expect.soft(pk, 'not a plain hash of the address').not.toContain(sha(ip));
    const exp = Number(plain(rows[0])['expires_at']);
    const nowS = Date.parse(NOW) / 1000;
    expect.soft([exp >= nowS + 3600, exp <= nowS + 3 * 3600], 'the row goes by itself one to three hours on').toEqual([true, true]);
    const otherSecret = call(ROUTE.start, asks(1), world(), { SIGN_UP_IP_SECRET: 'a-different-secret-nh396' });
    expect.soft(String(rowsWith(after(otherSecret), 'SIGNUPIP#')[0]?.['pk']?.S), 'the secret is part of what is hashed').not.toBe(pk);
    expect.soft(JSON.stringify(after(eleven).tables), 'the secret itself is stored nowhere').not.toContain(IP_SECRET);

    // The day's email cap (setting), counted for codes and "already" emails together, the day ending at 00:00 in South Africa.
    const cap = { SIGN_UP_DAILY_EMAILS: '3' };
    let cur = at(world(), '2026-12-21T21:20:00.000Z');
    const results: Run[] = [];
    for (const email of [MAIL.one, MAIL.knownBox, MAIL.two]) { const r = start(form({ email }), cur, cap); results.push(r); cur = at(after(r), later(60, cur.now)); }
    expect.soft(results.map((r) => [r.status, r.mails.length]), 'a new, a known and a new address: three emails, all answered').toEqual([[202, 1], [202, 1], [202, 1]]);
    const row = rowsWith(cur, 'SIGNUPDAY#').find((r) => r['pk']?.S === 'SIGNUPDAY#2026-12-21');
    expect.soft(Number(plain(row)['emails']), 'the day\'s count of emails: three').toBe(3);
    const full = start(form({ email: MAIL.three }), at(cur, '2026-12-21T21:30:00.000Z'), cap);
    expect.soft([full.status, full.body, full.mails.length], `the fourth email of the day is not sent: 503 CLOSED_TODAY (${say(full)})`).toEqual([503, { error: 'CLOSED_TODAY' }, 0]);
    expect.soft(full.logs.join(' | '), 'the cap being hit is logged').toContain('Sign-up cap reached');
    expect.soft(noteOf(after(full), MAIL.three), 'no note is kept for the refused one').toBeUndefined();
    const fullKnown = start(form({ email: MAIL.known }), at(cur, '2026-12-21T21:31:00.000Z'), cap);
    expect.soft([fullKnown.status, fullKnown.body], 'a known address meets the same cap').toEqual([503, { error: 'CLOSED_TODAY' }]);
    expect.soft(JSON.stringify(full.logs), 'the log has no address').not.toContain(MAIL.three);
    const tomorrow = start(form({ email: MAIL.three }), at(cur, '2026-12-21T22:05:00.000Z'), cap);
    expect.soft([tomorrow.status, tomorrow.mails.length], 'at 00:05 South African time the new day has its own count').toEqual([202, 1]);
    expect.soft(rowsWith(after(tomorrow), 'SIGNUPDAY#').map((r) => r['pk']?.S).sort(), 'one count per day').toEqual(['SIGNUPDAY#2026-12-21', 'SIGNUPDAY#2026-12-22']);

    // The day's company cap (setting), kept where the company is made: the second company of a day of 1 is refused, nothing made.
    const sA = started(MAIL.one); const sB = started(MAIL.two, sA.w, { companyName: 'Second Freight', name: 'John Baker' });
    const c1 = confirm({ email: MAIL.one, code: sA.code }, at(sB.w, later(60, sB.w.now)), {}, { SIGN_UP_DAILY_COMPANIES: '1' });
    expect.soft([c1.status, newCards(after(c1)).length], `the first company of the day is made (${say(c1)})`).toEqual([201, 1]);
    const c2 = confirm({ email: MAIL.two, code: sB.code }, at(after(c1), later(120, sB.w.now)), {}, { SIGN_UP_DAILY_COMPANIES: '1' });
    expect.soft([c2.status, c2.body], `the second is refused (${say(c2)})`).toEqual([503, { error: 'CLOSED_TODAY' }]);
    expect.soft([newCards(after(c2)).length, userOf(after(c2), MAIL.two), c2.mails.length, rowsOf(after(c2), INVITES).filter((r) => r['kind']?.S === 'company-admin').length], 'no second company, no sign-in, no email, one first link only').toEqual([1, undefined, 0, 1]);
    expect.soft(c2.logs.join(' | '), 'the cap being hit is logged').toContain('Sign-up cap reached');

    // Two requests at once: another caller takes the last slot of a count just before this caller writes that count. The cap still holds.
    const s1 = start(form({ email: MAIL.two }), world(), { SIGN_UP_DAILY_EMAILS: '2' });
    const dayRow = (w: World) => structuredClone(rowsWith(w, 'SIGNUPDAY#')[0]!);
    const ipRow = (w: World) => structuredClone(rowsWith(w, 'SIGNUPIP#')[0]!);
    const lastEmail = start(form(), { ...after(s1), raceBeforeWrite: { table: TENANTS, beforeKey: dayRow(after(s1))['pk']!.S, match: { pk: dayRow(after(s1))['pk'] }, replace: { ...dayRow(after(s1)), emails: { N: '2' } } } }, { SIGN_UP_DAILY_EMAILS: '2' });
    expect.soft([lastEmail.status, lastEmail.body, lastEmail.mails.length, Number(plain(rowsWith(after(lastEmail), 'SIGNUPDAY#')[0])['emails'])], `another caller took the day's last email first: 503, no email, the count stays 2 (${say(lastEmail)})`).toEqual([503, { error: 'CLOSED_TODAY' }, 0, 2]);
    const nine = after(start(form({ email: MAIL.three }), world(), {}, { ip }));
    const nineRow = ipRow(nine); nineRow['n'] = { N: '9' };
    nine.tables[TENANTS] = nine.tables[TENANTS]!.map((x) => (x['pk']?.S === nineRow['pk']?.S ? nineRow : x));
    const lastIp = start(form(), { ...nine, raceBeforeWrite: { table: TENANTS, beforeKey: nineRow['pk']!.S, match: { pk: nineRow['pk'] }, replace: { ...nineRow, n: { N: '10' } } } }, {}, { ip });
    expect.soft([lastIp.status, lastIp.body, lastIp.mails.length], `another caller made the connection's tenth start first: the eleventh is refused (${say(lastIp)})`).toEqual([429, { error: 'TOO_MANY' }, 0]);
    const cn = confirmedNote();
    const w19 = structuredClone(cn.w) as World;
    const d19 = { ...(rowsWith(w19, 'SIGNUPDAY#')[0] ?? { pk: { S: 'SIGNUPDAY#2026-12-21' }, sk: { S: 'COUNT' } }), companies: { N: '19' } };
    w19.tables[TENANTS] = [...w19.tables[TENANTS]!.filter((x) => x['pk']?.S !== d19['pk']?.S), d19];
    const lastCompany = runFile(FILE.company, { noteKey: noteKey(MAIL.one) }, { ...w19, raceBeforeWrite: { table: TENANTS, beforeKey: d19['pk']!.S, match: { pk: d19['pk'] }, replace: { ...d19, companies: { N: '20' } } } }, ENV_COMPANY);
    expect.soft([newCards(after(lastCompany)).length, Number(plain(rowsWith(after(lastCompany), 'SIGNUPDAY#')[0])['companies']), userOf(after(lastCompany), MAIL.one)], `another caller made the day's twentieth company first: no 21st (${JSON.stringify(lastCompany.response)})`).toEqual([0, 20, undefined]);
  });

  // ================================================================================================================ AC-A7
  test('AC-A7 A right code makes the company from the note alone: a new random id; the card (name, country, ACTIVE, how self-sign-up, invite limit 20, the terms version and the time of the start, no modules, not founding); the Member row; one CREATED history line; the four starting departments; one sign-in in the groups admin and hr_staff with no password; a 7-day first-Administrator link row holding only the hash; no email to the Administrator; one notice to Naleko\'s test address; the note used; the limit of 20 invitations takes hold from the first one (the card read consistently) and the reply-address email is refused until Naleko lifts it', () => {
    once(); T(10);
    const m = made();
    expect.soft(m.s.status, 'the start was answered').toBe(202);
    expect.soft([m.c.status, m.c.body?.status, TOKEN.test(String(m.c.body?.token))], `201 created with the link's token in the answer (${say(m.c)})`).toEqual([201, 'created', true]);
    expect.soft(Object.keys(m.c.body ?? {}).sort(), 'the answer holds the status and the token and nothing else').toEqual(['status', 'token']);
    const cards = newCards(m.w);
    expect.soft(cards, 'one new company').toHaveLength(1);
    const card = cards[0]!;
    const id = String(card['tenant_id']);
    expect.soft(id, 'a new random id').toMatch(TENANT_ID);
    expect.soft(card, 'the card').toMatchObject({ pk: `TENANT#${id}`, sk: 'PROFILE', name: 'Dlamini Logistics', country: 'ZA', status: 'ACTIVE', how: 'self-sign-up', created_by: 'self-sign-up', terms_version: TERMS });
    expect.soft(Number(card['invite_limit']), 'the invite limit is 20').toBe(20);
    const rawCard = rowsOf(m.w).find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'PROFILE')!;
    expect.soft(rawCard?.['invite_limit'], 'stored as a number, as step B\'s takeInviteSlot reads it (a text 20 would mean no limit; step B security review N-2)').toEqual({ N: '20' });
    expect.soft(whenMs(card['terms_accepted_at']), 'terms accepted: the time of the start').toBe(Date.parse(NOW));
    expect.soft(whenMs(card['created_at']), 'created: the time of the confirm').toBe(Date.parse(later(120)));
    expect.soft([card['modules'], card['founding']], 'no modules and not founding').toEqual([undefined, undefined]);
    expect.soft(Object.keys(card).filter((k) => /email|first_name|last_name|code|salt|hash|token/i.test(k)), 'the card holds no person, address or code').toEqual([]);
    // The sign-in.
    const user = userOf(m.w, MAIL.one)!;
    expect.soft(user, 'one sign-in at the address').toBeTruthy();
    expect.soft([user.status, [...user.groups].sort(), user.password], 'unconfirmed, in exactly admin and hr_staff, no password set').toEqual(['FORCE_CHANGE_PASSWORD', ['admin', 'hr_staff'], undefined]);
    expect.soft([user.attributes['given_name'], user.attributes['family_name'], user.attributes['email']], 'named as typed').toEqual(['Mary', 'Dlamini', MAIL.one]);
    expect.soft(m.w.cognito.users.length, 'one sign-in more than before').toBe(world().cognito.users.length + 1);
    // The rows of the company.
    const mine = rowsOf(m.w).filter((r) => r['pk']?.S === `TENANT#${id}` || r['sk']?.S === `TENANT#${id}`).map((r) => `${r['pk']?.S} | ${String(r['sk']?.S).replace(/^(HISTORY#).*/, '$1')}`).sort();
    expect.soft(mine, 'the card, the history line, the departments and the Member row').toEqual([`TENANT#${id} | DEPARTMENTS`, `TENANT#${id} | HISTORY#`, `TENANT#${id} | PROFILE`, `USER#${user.sub} | TENANT#${id}`].sort());
    const hist = rowsOf(m.w).filter((r) => r['pk']?.S === `TENANT#${id}` && String(r['sk']?.S).startsWith('HISTORY#')).map(plain);
    expect.soft(hist, 'one CREATED line').toHaveLength(1);
    expect.soft(hist[0], 'who, how, when and the terms').toMatchObject({ kind: 'CREATED', by: 'self-sign-up', how: 'self-sign-up', terms_version: TERMS, admin_sub: user.sub });
    expect.soft(JSON.stringify(hist), 'the history holds no name or address').not.toMatch(/Dlamini|Mary|nh396@blackhole/);
    const deps = rowsOf(m.w).find((r) => r['pk']?.S === `TENANT#${id}` && r['sk']?.S === 'DEPARTMENTS')!;
    expect.soft((deps?.['items'] as any)?.L?.length ?? (deps ? JSON.stringify(deps).match(/"name"/g)?.length : 0), 'the four starting departments').toBe(4);
    // The first link: one row, only the hash of the token, 7 days.
    const links = rowsOf(m.w, INVITES).filter((r) => r['kind']?.S === 'company-admin');
    expect.soft(links, 'one first-Administrator row').toHaveLength(1);
    const link = plain(links[0]);
    expect.soft(link, 'for this company and this sign-in').toMatchObject({ tenant_id: id, sub: user.sub, token_hash: hashOf(m.token), email: MAIL.one, first_name: 'Mary' });
    expect.soft(Object.keys(link).filter((k) => k === 'token'), 'the token itself is not kept').toEqual([]);
    expect.soft(JSON.stringify(m.w.tables), 'the token is in no row').not.toContain(m.token);
    expect.soft(ms(String(link['expires_at'])) - ms(String(link['created_at'])), 'the link lasts 7 days').toBe(7 * 86400_000);
    expect.soft(ms(String(link['created_at'])), 'made at the confirm').toBe(Date.parse(later(120)));
    // The emails of the confirm: none to the Administrator, one notice to Naleko's test address.
    expect.soft(m.c.mails.length, 'one email in all at the confirm').toBe(1);
    const notice = m.c.mails[0]!;
    expect.soft(String(notice.To), 'the notice goes to the test address only').toMatch(/@blackhole\.postmarkapp\.com$/);
    expect.soft([String(notice.To).includes(MAIL.one), String(notice.To).includes(NALEKO_NOTICE), notice.Cc ?? '', notice.Bcc ?? ''], 'not the Administrator, not Naleko\'s own address in test mode').toEqual([false, false, '', '']);
    const text = JSON.stringify(notice);
    for (const part of ['Dlamini Logistics', id, 'Mary Dlamini', MAIL.one]) expect.soft(text, `the notice names ${part}`).toContain(part);
    expect.soft(text, 'the notice says which country').toMatch(/ZA|South Africa/);
    expect.soft(text, 'and no code, no token').not.toMatch(new RegExp(`${m.token}|${m.code}`));
    expect.soft(m.c.mails.filter((x) => String(x.To).includes('mary.dlamini')), 'nothing goes to the Administrator').toEqual([]);
    // The note is used.
    expect.soft(noteOf(m.w, MAIL.one)?.['state'], 'the note is used').toBe('USED');
    // One call to selfSignUpCompany, from the confirm, and it carries the note key and nothing else.
    const invokes = m.c.calls.filter((c) => c.service === 'lambda');
    expect.soft(invokes.map((c) => [c.fn, JSON.stringify(c.payload)]), 'one Invoke of selfSignUpCompany with only the note key').toEqual([['selfSignUpCompany', JSON.stringify({ noteKey: noteKey(MAIL.one) })]]);
    // Two companies of the same name are two companies (the name is not a key), each its own id.
    const second = made(MAIL.two, m.w);
    expect.soft(newCards(second.w).map((c) => c['tenant_id']).sort().filter((x, i, a) => a.indexOf(x) === i), 'a second sign-up makes a second company with its own id').toHaveLength(2);
    const sameName = made(MAIL.three, m.w, { name: 'Ayanda Zulu' });
    expect.soft(newCards(sameName.w).filter((c) => c['name'] === 'Dlamini Logistics'), 'the same company name twice: two companies').toHaveLength(2);
    // The notice in Naleko mode goes to Naleko's own address; the company name is written safely in the HTML part.
    const st4 = started(MAIL.four, world(), { companyName: 'Smith & Sons (Pty) Ltd' });
    const liveC = confirm({ email: MAIL.four, code: st4.code }, at(st4.w, later(120, st4.w.now)), {}, { SIGN_UP_NOTICE_MODE: 'NALEKO' });
    expect.soft(liveC.status, `confirm with the notice mode NALEKO (${say(liveC)})`).toBe(201);
    expect.soft(liveC.mails.map((x) => x.To), 'NALEKO mode: the notice goes to the setting\'s address').toEqual([NALEKO_NOTICE]);
    expect.soft(String(liveC.mails[0]?.HtmlBody), 'the HTML part writes the & safely').toContain('Smith &amp; Sons');
    const st5 = started(MAIL.three, world(), { name: 'Mary <a href="https://evil.example">Dlamini</a>' });
    const liveP = confirm({ email: MAIL.three, code: st5.code }, at(st5.w, later(120, st5.w.now)), {}, { SIGN_UP_NOTICE_MODE: 'NALEKO' });
    expect.soft(liveP.status, `a typed name with a tag in it (${say(liveP)})`).toBe(201);
    expect.soft(String(liveP.mails[0]?.HtmlBody), 'a typed person\'s name is written safely in the notice too: no live tag or link').not.toMatch(/<a href="https:\/\/evil/);

    // The limit takes hold on the new company (step B security review N-1 and N-2): its Administrator registers 21 people on its first day; 20 go
    // through and the 21st is refused with INVITE_LIMIT, and every read of the card for the limit is a consistent read (a company made a second
    // ago is never read as "no card, so no limit").
    const done = redeem(m.token, STRONG, m.w);
    const sub = userOf(after(done), MAIL.one)!.sub!;
    const capWorld = { tables: { ...Object.fromEntries(CAP_TABLES.map((t) => [t, [] as any[]])), ...structuredClone(after(done).tables) }, cognito: structuredClone(after(done).cognito), now: later(300) };
    const asAdmin = (e: any): any => {
      const c = e.requestContext.authorizer.jwt.claims;
      Object.assign(c, { sub, 'cognito:username': sub, email: MAIL.one, given_name: 'Mary', family_name: 'Dlamini', 'cognito:groups': '[admin hr_staff]', tenant_id: id });
      return e;
    };
    const regs = runCap(join(REPO, 'lambda', 'createEmployee', 'index.mjs'), Array.from({ length: 21 }, (_, i) => asAdmin(capCreateEvent('hrA', capPerson(`n${i}`, 'dlamini-nh396.example'), { key: `nh396-a7-${i}` }))), capWorld as any, CAP_ENV);
    expect.soft(regs.responses.map(capStatus), `20 registrations on the first day go through, the 21st is refused (${regs.error?.message ?? ''} ${JSON.stringify(regs.responses.slice(-1))})`).toEqual([...Array(20).fill(201), 429]);
    expect.soft(capBody(regs.responses[20]), 'the 21st: INVITE_LIMIT').toEqual({ error: 'INVITE_LIMIT' });
    const cardReads = regs.calls.filter((c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && c.input?.Key?.pk?.S === `TENANT#${id}` && c.input?.Key?.sk?.S === 'PROFILE' && /invite_limit/.test(String(c.input?.ProjectionExpression ?? 'invite_limit')));
    expect.soft(cardReads.length, 'the card is read for the limit on each registration').toBeGreaterThanOrEqual(21);
    expect.soft(cardReads.filter((c: any) => c.input?.ConsistentRead !== true).length, 'every read of the card for the limit is a consistent read').toBe(0);

    // While Naleko has not met the company, it cannot send the reply-address confirmation (step B security review L1: that email goes to any
    // address with the company's typed name, outside the 20 a day). Refused with nothing written and no email; a company with no limit still can.
    const replyEnv = { ...CAP_ENV, REPLY_CONFIRM_EMAIL_MODE: 'TEST_ADDRESS' };
    const replyPut = (tenant: string, as: (e: any) => any) => {
      const e = as(capCreateEvent('hrA', { address: 'replies.nh396@blackhole.postmarkapp.com' }));
      e.routeKey = 'PUT /v1/admin/company/reply-address'; e.requestContext.routeKey = e.routeKey; e.requestContext.http.method = 'PUT';
      e.rawPath = '/v1/admin/company/reply-address'; e.requestContext.http.path = e.rawPath;
      e.requestContext.authorizer.jwt.claims['tenant_id'] = tenant;
      return runCap(join(REPO, 'lambda', 'companyReplyAddress', 'index.mjs'), e, capWorld as any, replyEnv);
    };
    const limitedReply = replyPut(id, asAdmin);
    expect.soft([capStatus(limitedReply.response), capBody(limitedReply.response)], `a company not yet met: the reply address is refused (${limitedReply.error?.message ?? ''})`).toEqual([409, { error: 'LIMITED' }]);
    expect.soft([capMails(limitedReply.calls).length, JSON.stringify(limitedReply.tables) === JSON.stringify(capWorld.tables)], 'no email and nothing written').toEqual([0, true]);
    const asA = (e: any): any => { Object.assign(e.requestContext.authorizer.jwt.claims, { 'cognito:groups': '[admin hr_staff]', given_name: 'Thandi', family_name: 'Mokoena' }); return e; };
    const openReply = replyPut(A, asA);
    expect.soft([capStatus(openReply.response), capMails(openReply.calls).length], `a company with no limit still gets its confirmation email (${String(openReply.response?.body).slice(0, 200)})`).toEqual([200, 1]);
  });

  // ================================================================================================================ AC-A8
  test('AC-A8 Once only: a second confirm with the same code, two confirms at once, and another caller winning the note between the read and the claim each make one company at most; selfSignUpCompany takes nothing from its event but the note key and works only on a note confirmed in the last 5 minutes', () => {
    once(); T(8);
    const st = started();
    const body = { email: MAIL.one, code: st.code };
    const first = confirm(body, at(st.w, later(60, st.w.now)));
    expect.soft(first.status, 'the first confirm makes it').toBe(201);
    const second = confirm(body, { ...after(first), now: later(120, st.w.now) });
    expect.soft([second.status === 201, second.body?.token, newCards(after(second)).length], `the second confirm makes nothing and gives no token (${say(second)})`).toEqual([false, undefined, 1]);
    expect.soft(second.calls.filter((c) => c.service === 'lambda').length, 'and does not even ask for a company').toBe(0);
    expect.soft(second.mails.length, 'no second notice').toBe(0);
    // Two confirms in one warm process.
    const pair = call(ROUTE.confirm, [{ body }, { body }], at(st.w, later(60, st.w.now)));
    expect.soft(pair.responses.map((x: any) => x?.statusCode).filter((c) => c === 201), `two confirms at once: one company (${say(pair)})`).toHaveLength(1);
    expect.soft(newCards(after(pair)).length, 'one company').toBe(1);
    expect.soft(rowsOf(after(pair), INVITES).filter((r) => r['kind']?.S === 'company-admin').length, 'one link').toBe(1);
    // Another caller wins the note between this one's read and its write: this one makes nothing.
    const lost = confirm(body, at(st.w, later(60, st.w.now)), {}, {}, {});
    const used = JSON.parse(JSON.stringify(rawNote(st.w, MAIL.one))); used['state'] = { S: 'USED' };
    const raced = runFile(FILE.confirm, eventOf(ROUTE.confirm, { body }), { ...at(st.w, later(60, st.w.now)), raceBeforeWrite: { table: TENANTS, match: { pk: { S: noteKey(MAIL.one) } }, replace: used } } as World, ENV_CONFIRM);
    expect.soft([raced.status === 201, newCards(after(raced)).length, userOf(after(raced), MAIL.one)], `the note won by another caller: nothing made (${say(raced)})`).toEqual([false, 0, undefined]);
    expect.soft(lost.status, 'the same confirm without the race makes it').toBe(201);

    // selfSignUpCompany, asked directly.
    const cn = confirmedNote();
    const key = noteKey(MAIL.one);
    const ask = (event: unknown, w: World = cn.w, env: Env = {}) => company(event, w, env);
    const good = ask({ noteKey: key });
    expect.soft([good.response?.ok, TOKEN.test(String(good.response?.token)), newCards(after(good)).length], `a note confirmed 2 minutes ago: the company is made (${say(good)})`).toEqual([true, true, 1]);
    const again = ask({ noteKey: key }, after(good, cn.w.now));
    expect.soft([again.response?.ok === true, newCards(after(again)).length], 'asked again for the same note: nothing more').toEqual([false, 1]);
    // Anything but a CONFIRMED note, and anything else in the event, makes nothing and writes nothing.
    const waiting = started().w;
    const early = ask({ noteKey: key }, waiting);
    expect.soft([early.response?.ok === true, sameTables(after(early), waiting), newCards(after(early)).length], 'a note still waiting for its code (CODE): nothing changes').toEqual([false, true, 0]);
    const knownNote = started(MAIL.knownBox);
    const kn = ask({ noteKey: noteKey(MAIL.knownBox) }, knownNote.w);
    expect.soft([kn.response?.ok === true, sameTables(after(kn), knownNote.w), newCards(after(kn)).length, cognitoOps(kn).filter((o) => o !== 'AdminGetUser')], 'a KNOWN note: nothing changes').toEqual([false, true, 0, []]);
    const staleAt = later(6 * 60, cn.confirmAt);
    const stale = ask({ noteKey: key }, at(cn.w, staleAt));
    expect.soft([stale.response?.ok === true, newCards(after(stale)).length, userOf(after(stale), MAIL.one)], 'confirmed 6 minutes ago: too old').toEqual([false, 0, undefined]);
    const fresh = ask({ noteKey: key }, at(cn.w, later(4 * 60, cn.confirmAt)));
    expect.soft(fresh.response?.ok, 'confirmed 4 minutes ago: still fine').toBe(true);
    for (const [what, ev] of [
      ['a name', { noteKey: key, name: 'Intruder Co' }], ['a company id', { noteKey: key, tenantId: A }], ['an email', { noteKey: key, email: 'x@y.example' }], ['a country', { noteKey: key, country: 'ZW' }],
      ['an HTTP request', eventOf(ROUTE.confirm, { body: { noteKey: key } })], ['a body', { body: JSON.stringify({ noteKey: key }) }], ['no key', {}], ['an empty key', { noteKey: '' }], ['a key of another kind', { noteKey: `TENANT#${A}` }],
      ['a key of a user row', { noteKey: 'USER#sub-hr-a' }], ['a key of a count', { noteKey: 'SIGNUPDAY#2026-12-21' }], ['null', null], ['a text', key],
    ] as const) {
      const r = ask(ev as unknown);
      expect.soft([r.response?.ok === true, newCards(after(r)).length, sameTables(after(r), cn.w)], `${what}: refused, nothing made or written (${say(r)})`).toEqual([false, 0, true]);
      expect.soft(sameUsers(after(r), cn.w), `${what}: no sign-in`).toBe(true);
    }
    // The note claimed by another caller just before this one's write: refused.
    const claimed = JSON.parse(JSON.stringify(rawNote(cn.w, MAIL.one))); claimed['state'] = { S: 'USED' };
    const rc = runFile(FILE.company, { noteKey: key }, { ...cn.w, raceBeforeWrite: { table: TENANTS, match: { pk: { S: key } }, replace: claimed } } as World, ENV_COMPANY);
    expect.soft([rc.response?.ok === true, newCards(after(rc)).length, userOf(after(rc), MAIL.one)], 'the note claimed by another caller first: nothing made').toEqual([false, 0, undefined]);
  });

  // ================================================================================================================ AC-A9
  test('AC-A9 Failures leave nothing usable: a failed write of the company deletes the sign-in it just made (by its id) and makes no company; a failed first link leaves the company with no password and gives no token; an address that has a sign-in by confirm time makes nothing and touches nothing; a failed notice changes nothing; a failed company function is the general failure; no answer carries the error\'s words', () => {
    once(); T(8);
    const BOOM = `boom ${MAIL.one} Dlamini Logistics`;
    const answerClean = (r: Run, what: string) => {
      expect.soft(r.raw, `${what}: the answer holds no error words, name or address`).not.toMatch(/boom|Dlamini|nh396@|Exception|stack/i);
      expect.soft(r.body?.token, `${what}: no token`).toBeUndefined();
    };
    const st = started();
    const go = (over: Record<string, unknown> = {}, env: Env = {}) => confirm({ email: MAIL.one, code: st.code }, { ...at(st.w, later(60, st.w.now)), ...over } as World, env);
    // The company's write fails.
    const f1 = go({ fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: BOOM } });
    expect.soft([f1.status, f1.body], `a failed company write: the general failure (${say(f1)})`).toEqual([500, { error: 'Something went wrong' }]);
    answerClean(f1, 'company write');
    expect.soft([newCards(after(f1)).length, userOf(after(f1), MAIL.one), rowsOf(after(f1), INVITES).filter((r) => r['kind']?.S === 'company-admin').length], 'no company, no sign-in left, no link').toEqual([0, undefined, 0]);
    // The step that puts the new sign-in into its groups fails: the same, nothing is left (the sign-in made a moment before is deleted).
    const fg = go({ cognitoFail: ['AdminAddUserToGroup'] });
    expect.soft([fg.status, fg.body], `a failed group step: the general failure (${say(fg)})`).toEqual([500, { error: 'Something went wrong' }]);
    answerClean(fg, 'group step');
    expect.soft([newCards(after(fg)).length, userOf(after(fg), MAIL.one)], 'a failed group step: no company and no sign-in left').toEqual([0, undefined]);
    const del = f1.calls.filter((c) => c.service === 'cognito' && c.op === 'AdminDeleteUser');
    expect.soft(del.map((c) => String(c.input?.Username).includes('@')), 'the sign-in it made was deleted by its id, not by address').toEqual([false]);
    expect.soft(JSON.stringify(f1.logs), 'the log holds neither the address nor the company name').not.toMatch(/nh396@|Dlamini/);
    expect.soft(f1.mails.length, 'no email').toBe(0);
    // The first link's write fails: the company stays, no password was ever set, no token, nothing deleted.
    const f2 = go({ fail: { service: 'dynamodb', ops: ['PutItem'], table: INVITES, message: BOOM } });
    expect.soft([f2.status, f2.body], `a failed first link: the general failure (${say(f2)})`).toEqual([500, { error: 'Something went wrong' }]);
    answerClean(f2, 'first link');
    const u2 = userOf(after(f2), MAIL.one);
    expect.soft([newCards(after(f2)).length, u2?.status, u2?.password], 'the company stays, its Administrator has no password').toEqual([1, 'FORCE_CHANGE_PASSWORD', undefined]);
    expect.soft(f2.calls.filter((c) => c.service === 'cognito' && c.op === 'AdminDeleteUser').length, 'nothing is deleted').toBe(0);
    expect.soft(rowsOf(after(f2), INVITES).filter((r) => r['kind']?.S === 'company-admin').length, 'no link row').toBe(0);
    // The function itself fails or times out: the general failure.
    for (const mode of ['function-error', 'timeout', 'missing']) {
      const r = go({ lambdaFail: mode });
      expect.soft([r.status, r.body], `selfSignUpCompany ${mode}: the general failure (${say(r)})`).toEqual([500, { error: 'Something went wrong' }]);
      answerClean(r, mode);
    }
    // The address got a sign-in between the start and the confirm (another route made it): nothing is made, nothing of theirs is touched.
    for (const [what, over] of [['an existing sign-in', 'exists'], ['AdminCreateUser says it exists', 'race']] as const) {
      const w2 = structuredClone(at(st.w, later(60, st.w.now)));
      if (over === 'exists') w2.cognito.users.push({ username: MAIL.one, sub: 'sub-existing-1', attributes: { email: MAIL.one, given_name: 'Old', family_name: 'Hand' }, groups: ['employee'], status: 'CONFIRMED', password: 'x', created: '2026-10-01T08:00:00.000Z' });
      const r = confirm({ email: MAIL.one, code: st.code }, over === 'race' ? { ...w2, existsOnCreate: true } as World : w2);
      expect.soft([r.status === 201, r.body?.token, newCards(after(r)).length], `${what}: no company, no token (${say(r)})`).toEqual([false, undefined, 0]);
      expect.soft(r.calls.filter((c) => c.service === 'cognito' && c.op === 'AdminDeleteUser').length, `${what}: nobody's sign-in is deleted`).toBe(0);
      expect.soft(JSON.stringify(userOf(after(r), MAIL.one)), `${what}: the existing sign-in is as it was`).toBe(JSON.stringify(userOf(w2, MAIL.one)));
      expect.soft(rowsOf(after(r), INVITES).filter((x) => x['kind']?.S === 'company-admin').length, `${what}: no link`).toBe(0);
      expect.soft(r.mails.length, `${what}: no email`).toBe(0);
    }
    // The notice cannot be sent: the company still stands, the answer is the success, and the failure is logged without the address.
    const f3 = go({ postmarkFail: true });
    expect.soft([f3.status, f3.body?.status, newCards(after(f3)).length], `a failed notice does not undo the company (${say(f3)})`).toEqual([201, 'created', 1]);
    expect.soft(f3.calls.some((c) => c.service === 'log' && /error/i.test(String(c.level))), 'the failed notice is logged as an error').toBe(true);
    expect.soft(JSON.stringify(f3.logs), 'with no address or name').not.toMatch(/nh396@|Dlamini/);
    // Whatever the failure, the note is never left able to make a second company.
    const again = confirm({ email: MAIL.one, code: st.code }, at(after(f2), later(120, st.w.now)));
    expect.soft([again.status === 201, newCards(after(again)).length], 'after a failure the same code does not make a second company').toEqual([false, 1]);
  });

  // ================================================================================================================ AC-A10
  test('AC-A10 The returned token is a working first-Administrator link: lookupInvite answers ok with the new company\'s name; redeemInvite sets the password (204) once; a second use is "used"', () => {
    once(); T(6);
    const m = made();
    const l = lookup(m.token, m.w);
    expect.soft([l.status, l.body], `the lookup (${say(l)})`).toEqual([200, { status: 'ok', kind: 'company-admin', company: 'Dlamini Logistics', firstName: 'Mary', email: MAIL.one }]);
    expect.soft(l.raw, 'it shows no id and no sub').not.toMatch(/ten_|sub-|tenant/);
    const bad = lookup(m.token.slice(0, -1) + (m.token.endsWith('A') ? 'B' : 'A'), m.w);
    expect.soft(bad.body, 'a token that is not it').toEqual({ status: 'invalid' });
    const r = redeem(m.token, STRONG, m.w);
    expect.soft(r.status, `the password is set (${say(r)})`).toBe(204);
    const u = userOf(after(r), MAIL.one)!;
    expect.soft([u.status, u.password], 'the sign-in is now confirmed with that password').toEqual(['CONFIRMED', STRONG]);
    const used = lookup(m.token, after(r));
    expect.soft(used.body, 'the link is used').toEqual({ status: 'used', kind: 'company-admin', company: 'Dlamini Logistics' });
    const twice = redeem(m.token, 'Another-pass-9!z', after(r));
    expect.soft([twice.status, twice.body], 'a second redeem').toEqual([410, { status: 'used' }]);
    expect.soft(userOf(after(twice), MAIL.one)?.password, 'and the password is not changed').toBe(STRONG);
    // The link of one company never opens another.
    const m2 = made(MAIL.two, m.w, { companyName: 'Second Freight', name: 'John Baker' });
    expect.soft(lookup(m.token, m2.w).body, 'the first company\'s link still names the first company').toMatchObject({ company: 'Dlamini Logistics' });
    expect.soft(lookup(m2.token, m2.w).body, 'the second\'s names the second').toMatchObject({ company: 'Second Freight', email: MAIL.two });
  });

  // ================================================================================================================ AC-A11
  test('AC-A11 Company B walk: the new company\'s Administrator sees nothing of companies A, B or the others, and they cannot see the new company', () => {
    once(); T(6);
    const m = made();
    const done = redeem(m.token, STRONG, m.w);
    const w = after(done);
    const id = String(newCards(w)[0]!['tenant_id']);
    const sub = userOf(w, MAIL.one)!.sub!;
    const asNew = { sub, email: MAIL.one, email_verified: 'true', token_use: 'id', 'cognito:groups': '[admin hr_staff]', tenant_id: id };
    const as = (file: string, claims: Record<string, unknown>, route: string, path: string, pathp?: Record<string, string>) => {
      const e: any = httpEvent({ authorizer: jwtAuthorizer(claims), path: pathp });
      e.routeKey = route; e.requestContext.routeKey = route; e.requestContext.http.method = route.split(' ')[0]; e.requestContext.http.path = path; e.rawPath = path;
      return runFile(join(REPO, 'lambda', file, 'index.mjs'), e, w, { TENANTS_TABLE: TENANTS, COGNITO_POOL_ID: POOL, LEGACY_TENANT_ID: A, EMPLOYEES_TABLE: 'employees' });
    };
    const mine = as('getCompanyModules', asNew, 'GET /v1/company', '/v1/company');
    expect.soft([mine.status, mine.body], `the new company reads its own card, not yet met (${say(mine)})`).toEqual([200, { name: 'Dlamini Logistics', paused: false, limited: true }]);
    const mods = as('getCompanyModules', asNew, 'GET /v1/company/modules', '/v1/company/modules');
    expect.soft([mods.status, mods.body], 'the new company has no modules').toEqual([200, { modules: [] }]);
    const people = as('getEmployees', asNew, 'GET /v1/employees', '/v1/employees');
    expect.soft(people.status, `the People list answers (${say(people)})`).toBe(200);
    expect.soft(people.raw, 'it holds none of A\'s or B\'s people').not.toMatch(/John|Smith|emp-a-0001|company-a\.example|company-b\.example/);
    const person = as('getEmployee', asNew, 'GET /v1/employees/{id}', '/v1/employees/emp-a-0001', { id: 'emp-a-0001' });
    expect.soft(person.status, 'company A\'s person by id: not found').toBe(404);
    for (const [who, tenant, name] of [['a', A, NAME.A], ['b', B, NAME.B]] as const) {
      const claims = { sub: `sub-hr-${who}`, email: `x@company-${who}.example`, token_use: 'id', 'cognito:groups': '[admin hr_staff]', tenant_id: tenant };
      const c = as('getCompanyModules', claims, 'GET /v1/company', '/v1/company');
      expect.soft(c.body, `company ${who.toUpperCase()} reads its own card`).toMatchObject({ name });
      const l = as('getEmployees', claims, 'GET /v1/employees', '/v1/employees');
      expect.soft(l.raw + c.raw, `company ${who.toUpperCase()}: nothing of the new company in what it reads`).not.toMatch(/Dlamini|Mary|nh396@/);
      expect.soft(as('getEmployee', claims, 'GET /v1/employees/{id}', `/v1/employees/${sub}`, { id: sub }).status, `company ${who.toUpperCase()}: the new Administrator by id: not found`).toBe(404);
    }
  });

  // ================================================================================================================ AC-A12
  test('AC-A12 What the public functions touch: only SIGNUP#, SIGNUPIP# and SIGNUPDAY# rows, no scan or query, no Cognito call but AdminGetUser, no call to any function but selfSignUpCompany (and none from start)', () => {
    once(); T(8);
    const ALLOWED = /^(SIGNUP#|SIGNUPIP#|SIGNUPDAY#)/;
    const check = (what: string, calls: Call[], opts: { invokes?: boolean } = {}) => {
      const db = calls.filter((c) => c.service === 'dynamodb');
      expect.soft(db.map((c) => String(c.op)).filter((o) => !/^(GetItem|PutItem|UpdateItem)$/.test(o)), `${what}: only GetItem, PutItem and UpdateItem`).toEqual([]);
      expect.soft(db.map((c) => String(c.input?.Key?.pk?.S ?? c.input?.Item?.pk?.S ?? '')).filter((k) => !ALLOWED.test(k)), `${what}: only waiting notes and counts`).toEqual([]);
      expect.soft(db.map((c) => String(c.input?.TableName)).filter((t) => t !== TENANTS), `${what}: only the company list`).toEqual([]);
      expect.soft(calls.filter((c) => c.service === 'cognito').map((c) => String(c.op)).filter((o) => o !== 'AdminGetUser'), `${what}: Cognito only for AdminGetUser`).toEqual([]);
      const other = calls.filter((c) => !['dynamodb', 'cognito', 'postmark', 'log', 'step', 'run', 'lambda'].includes(c.service));
      expect.soft(other.map((c) => `${c.service} ${c.op}`), `${what}: no other service`).toEqual([]);
      const inv = calls.filter((c) => c.service === 'lambda');
      if (opts.invokes) expect.soft(inv.map((c) => c.fn), `${what}: only selfSignUpCompany is called`).toEqual(inv.map(() => 'selfSignUpCompany'));
      else expect.soft(inv.length, `${what}: no function is called`).toBe(0);
    };
    const scenarios: [string, Run][] = [];
    const nu = started(); scenarios.push(['start, new address', nu.run]);
    scenarios.push(['start, known address', start(form({ email: MAIL.knownBox }))]);
    scenarios.push(['start, check failed', start(form({ check: 'fail' }))]);
    scenarios.push(['start, bad form', start(form({ terms: false }))]);
    scenarios.push(['start, day cap', start(form(), world(), { SIGN_UP_DAILY_EMAILS: '0' })]);
    scenarios.push(['start, door closed', start(form(), world(), { SELF_SIGN_UP: 'CLOSED' })]);
    for (const [what, r] of scenarios) check(what, awsCalls(r));
    const wrong = confirm({ email: MAIL.one, code: nu.code === '000000' ? '111111' : '000000' }, at(nu.w, later(10, nu.w.now)));
    check('confirm, wrong code', awsCalls(wrong), { invokes: false });
    const right = confirm({ email: MAIL.one, code: nu.code }, at(nu.w, later(10, nu.w.now)));
    check('confirm, right code (its own calls)', callsOf(right, 'confirm').filter((c) => c.service !== 'run'), { invokes: true });
    const inv = right.calls.filter((c) => c.service === 'lambda');
    expect.soft(inv.map((c) => [c.fn, c.type ?? c.invocationType ?? 'RequestResponse']), 'it asks selfSignUpCompany once and waits for the answer').toEqual([['selfSignUpCompany', 'RequestResponse']]);
    check('confirm, no note', awsCalls(confirm({ email: MAIL.two, code: '123456' })));
    check('confirm, door closed', awsCalls(confirm({ email: MAIL.one, code: nu.code }, at(nu.w, later(10, nu.w.now)), { SELF_SIGN_UP: 'CLOSED' })));
    const stubbed = confirm({ email: MAIL.one, code: nu.code }, { ...at(nu.w, later(10, nu.w.now)), lambdaStub: { selfSignUpCompany: { ok: true, token: 'x'.repeat(43) } } } as World);
    expect.soft([stubbed.status, stubbed.body], 'the confirm gives the company function\'s token as it is').toEqual([201, { status: 'created', token: 'x'.repeat(43) }]);
    check('confirm with a stand-in company function', awsCalls(stubbed), { invokes: true });
  });

  // ================================================================================================================ AC-A13
  test('AC-A13 The door: with SELF_SIGN_UP not OPEN (CLOSED or missing) both routes answer 404 { error: "Not found" } and do nothing, whatever the body, even a right code', () => {
    once(); T(6);
    const st = started();
    for (const [what, env] of [['CLOSED', { SELF_SIGN_UP: 'CLOSED' }], ['missing', { SELF_SIGN_UP: undefined }]] as const) {
      for (const [route, run] of [
        ['start', start(form(), world(), env as Env)],
        ['start with a failing check', start(form({ check: 'fail' }), world(), env as Env)],
        ['start with no body', start(undefined, world(), env as Env)],
        ['confirm with the right code', confirm({ email: MAIL.one, code: st.code }, at(st.w, later(10, st.w.now)), env as Env)],
        ['confirm with a bad body', confirm({ nope: 1 }, world(), env as Env)],
      ] as const) {
        expect.soft([run.status, run.body], `door ${what}, ${route}: 404 Not found (${say(run)})`).toEqual([404, { error: 'Not found' }]);
        expect.soft([awsCalls(run).length, run.mails.length], `door ${what}, ${route}: no call and no email`).toEqual([0, 0]);
      }
    }
    const open = start(form(), world());
    expect.soft(open.status, 'the door OPEN answers').toBe(202);
  });

  // ================================================================================================================ AC-A14
  test('AC-A14 Email modes: in TEST_ADDRESS mode an email goes only to a blackhole address (any other address gets the same answer and no email); REAL sends to the address; the notice mode is TEST_ADDRESS or NALEKO; a missing or unknown mode refuses to start', () => {
    once(); T(6);
    // New outside address.
    const testNew = start(form({ email: MAIL.outside }));
    expect.soft([testNew.status, testNew.body, testNew.mails.length], `test mode, an address that is not a blackhole one: the same answer, no email (${say(testNew)})`).toEqual([202, { status: 'sent' }, 0]);
    const live = start(form({ email: MAIL.outside }), world(), { SIGN_UP_EMAIL_MODE: 'REAL' });
    expect.soft([live.status, live.mails.length, mailTo(live)], `REAL: the code goes to the address (${say(live)})`).toEqual([202, 1, MAIL.outside]);
    expect.soft(codeOf(live), 'with a six-digit code').toMatch(/^\d{6}$/);
    // Known outside address.
    const wk = world(); wk.cognito.users.push({ username: MAIL.outside, sub: 'sub-outside', attributes: { email: MAIL.outside }, groups: ['hr_staff'], status: 'CONFIRMED', password: 'x', created: '2026-10-01T08:00:00.000Z' });
    const knownTest = start(form({ email: MAIL.outside }), wk);
    expect.soft([knownTest.status, knownTest.body, knownTest.mails.length], 'test mode, a known address that is not a blackhole one: the same answer, no email').toEqual([202, { status: 'sent' }, 0]);
    const knownLive = start(form({ email: MAIL.outside }), wk, { SIGN_UP_EMAIL_MODE: 'REAL' });
    expect.soft([knownLive.mails.length, mailTo(knownLive), codeOf(knownLive)], 'REAL, a known address: the "already" email, to the address, with no code').toEqual([1, MAIL.outside, '']);
    // A blackhole address in test mode gets it.
    expect.soft(mailTo(start(form())), 'test mode, a blackhole address: the email goes to it').toBe(MAIL.one);
    // A look-alike is not a blackhole address.
    for (const email of ['mary@blackhole.postmarkapp.com.evil.example', 'mary@evilblackhole.postmarkapp.com', 'mary@blackhole.postmarkapp.com@x.example']) {
      const r = start(form({ email }));
      expect.soft(r.mails.length, `${email}: not a blackhole address, no email`).toBe(0);
    }
    // Settings that are missing or unknown: the start function does not start.
    for (const [what, env] of [['no email mode', { SIGN_UP_EMAIL_MODE: undefined }], ['an unknown email mode', { SIGN_UP_EMAIL_MODE: 'LIVE' }], ['a lower-case email mode', { SIGN_UP_EMAIL_MODE: 'real' }], ['an empty email mode', { SIGN_UP_EMAIL_MODE: '' }]] as const) {
      const r = start(form(), world(), env as Env);
      expect.soft([r.error !== undefined, r.response === undefined, awsCalls(r).length, r.mails.length], `${what}: refuses to start`).toEqual([true, true, 0, 0]);
    }
    // The notice mode.
    const st = started();
    const conf = (envCompany: Env) => confirm({ email: MAIL.one, code: st.code }, at(st.w, later(60, st.w.now)), {}, envCompany);
    const nalekoMode = conf({ SIGN_UP_NOTICE_MODE: 'NALEKO' });
    expect.soft(nalekoMode.mails.map((x) => x.To), 'NALEKO: the notice goes to the setting\'s address').toEqual([NALEKO_NOTICE]);
    const testMode = conf({});
    expect.soft(testMode.mails.map((x) => String(x.To).endsWith('@blackhole.postmarkapp.com')), 'TEST_ADDRESS: only a blackhole address').toEqual([true]);
    for (const [what, env] of [['no notice mode', { SIGN_UP_NOTICE_MODE: undefined }], ['an unknown notice mode', { SIGN_UP_NOTICE_MODE: 'ADMIN' }], ['a lower-case notice mode', { SIGN_UP_NOTICE_MODE: 'naleko' }]] as const) {
      const r = conf(env as Env);
      expect.soft(newCards(after(r)).length, `${what}: the company function refuses to start and makes nothing (${say(r)})`).toBe(0);
      expect.soft(r.status === 201, `${what}: no success answer`).toBe(false);
    }
  });

  // ================================================================================================================ AC-A15
  test('AC-A15 The dev test code: only with SIGN_UP_TEST_CODE "true", only for a new blackhole address; the code in the answer is the code in the email', () => {
    once(); T(6);
    const on = { SIGN_UP_TEST_CODE: 'true' };
    const r = start(form(), world(), on);
    expect.soft(r.status, 'answered').toBe(202);
    expect.soft(r.body, 'the answer has the code of the email').toEqual({ status: 'sent', code: codeOf(r) });
    expect.soft(codeOf(r), 'a six-digit code').toMatch(/^\d{6}$/);
    for (const [what, run] of [
      ['a known blackhole address', start(form({ email: MAIL.knownBox }), world(), on)],
      ['an address that is not a blackhole one (test mode)', start(form({ email: MAIL.outside }), world(), on)],
      ['an address that is not a blackhole one (REAL)', start(form({ email: MAIL.outside }), world(), { ...on, SIGN_UP_EMAIL_MODE: 'REAL' })],
      ['the setting false', start(form(), world(), { SIGN_UP_TEST_CODE: 'false' })],
      ['the setting missing', start(form(), world(), { SIGN_UP_TEST_CODE: undefined })],
      ['the setting TRUE', start(form(), world(), { SIGN_UP_TEST_CODE: 'TRUE' })],
      ['the setting 1', start(form(), world(), { SIGN_UP_TEST_CODE: '1' })],
      ['the setting empty', start(form(), world(), { SIGN_UP_TEST_CODE: '' })],
    ] as const) {
      expect.soft([run.status, run.body, 'code' in (run.body ?? {})], `${what}: 202 sent and no code in the answer (${say(run)})`).toEqual([202, { status: 'sent' }, false]);
    }
    // The code in the answer is the stored one: it makes the company.
    const m = confirm({ email: MAIL.one, code: String(r.body?.code) }, at(after(r), later(60)));
    expect.soft(m.status, `the answer's code works (${say(m)})`).toBe(201);
    // The failing check and the bad form never give a code.
    expect.soft(JSON.stringify(start(form({ check: 'fail' }), world(), on).body), 'a failed check: no code').not.toMatch(/\d{6}/);
    // In a state that is not a new code (the hourly limit hit), no code is shown.
    let cur = world();
    let last: Run | undefined;
    for (let i = 0; i < 4; i++) { last = start(form(), at(cur, later(60 * i)), on); cur = after(last); }
    expect.soft('code' in (last!.body ?? {}), 'the fourth start in the hour sent nothing and shows no code').toBe(false);
  });

  // ================================================================================================================ AC-A16
  test('AC-A16 What is kept and told: no code, token, connection address, check answer or secret in any log, note, history or answer (but the token once in the confirm answer and the dev code once in a dev start answer); no address or name in a log, even when a failure\'s own message holds them', () => {
    once(); T(8);
    const BOOM = `boom ${MAIL.one} Mary Dlamini Dlamini Logistics 198.51.100.96`;
    const st = started(MAIL.one, world(), {}, {}, { ip: '198.51.100.96' });
    const runs: Run[] = [st.run];
    const wrongRun = confirm({ email: MAIL.one, code: st.code === '000000' ? '111111' : '000000' }, at(st.w, later(5, st.w.now)));
    runs.push(wrongRun);
    const ok = confirm({ email: MAIL.one, code: st.code }, at(st.w, later(60, st.w.now)), {}, {}, { ip: '198.51.100.96' });
    runs.push(ok);
    runs.push(confirm({ email: MAIL.one, code: st.code }, { ...at(st.w, later(60, st.w.now)), fail: { service: 'dynamodb', ops: ['TransactWriteItems'], message: BOOM } } as World));
    runs.push(start(form(), { ...world(), fail: { service: 'dynamodb', ops: ['PutItem'], message: BOOM } } as World));
    runs.push(start(form(), { ...world(), fail: { service: 'dynamodb', ops: ['GetItem'], message: BOOM } } as World));
    runs.push(start(form({ check: 'fail' })));
    // The day's cap: one start fills a cap of one, the next (from the same connection) is refused and logged.
    const capped = started(MAIL.two, world(), {}, { SIGN_UP_DAILY_EMAILS: '1' }, { ip: '198.51.100.96' });
    runs.push(capped.run);
    const refused = start(form({ email: MAIL.knownBox }), capped.w, { SIGN_UP_DAILY_EMAILS: '1' }, { ip: '198.51.100.96' });
    expect.soft(refused.status, 'the day\'s cap is reached (the log lines below are the cap\'s)').toBe(503);
    runs.push(refused);
    runs.push(confirm({ email: MAIL.one, code: st.code }, { ...at(st.w, later(60, st.w.now)), postmarkFail: true } as World));
    runs.push(confirm({ email: MAIL.one, code: st.code }, { ...at(st.w, later(60, st.w.now)), fail: { service: 'dynamodb', ops: ['GetItem'], message: BOOM } } as World));
    const token = String(ok.body?.token);
    const logs = runs.flatMap((r) => r.logs).join('\n');
    const answers = runs.filter((r) => r !== ok).map((r) => r.raw).join('\n');
    const rows = JSON.stringify(after(ok).tables);
    const wrongNotes = JSON.stringify(rowsWith(after(st.run), 'SIGNUP'));
    for (const [what, secret] of [['the code', st.code], ['the token', token], ['the connection address', '198.51.100.96'], ['the check answer', TEST_PASS], ['the IP secret', IP_SECRET]] as const) {
      expect.soft(logs, `${what} is in no log`).not.toContain(secret);
      expect.soft(answers, `${what} is in no answer (but the token's own)`).not.toContain(secret);
    }
    expect.soft(rows, 'the code is stored only as a hash (not in clear in any row)').not.toContain(`"${st.code}"`);
    expect.soft(wrongNotes, 'no row holds the connection address, the check answer or the secret').not.toMatch(new RegExp(`198\\.51\\.100\\.96|${TEST_PASS}|${IP_SECRET}`));
    expect.soft(rows, 'the token is in no row (only its hash)').not.toContain(token);
    expect.soft(rows, 'the IP secret is in no row').not.toContain(IP_SECRET);
    expect.soft(logs, 'no address or name in any log').not.toMatch(/nh396@blackhole|mary\.dlamini|Mary|Dlamini|Dlamini Logistics/i);
    expect.soft(logs, 'the injected failure\'s words are not copied into a log').not.toMatch(/boom/);
    // A run's console output holds the same.
    expect.soft(runs.map((r) => r.all).join('\n'), 'nothing printed beyond the logs carries the code or the token').not.toMatch(new RegExp(`${st.code}|${token}`));
    // The failure answers carry no words of the failure.
    expect.soft(runs.slice(3, 6).map((r) => r.raw).join('\n'), 'no failure answer carries the error\'s words').not.toMatch(/boom|Dlamini|nh396@/);
  });

  // ================================================================================================================ AC-A18
  test('AC-A18 Permissions exact: three functions with their own roles holding exactly the step A lines (declared); the key lists; two public routes with the invite throttles and no route or web address for selfSignUpCompany; the door closed and the test modes off by default everywhere; the IP secret made by Terraform; API description, walk rows, log groups; each function loads only what it ships; the pins and permission checks pass', () => {
    once(); T(10);
    const all = blocks(tfFiles(), 'resource');
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const TEN = 'aws_dynamodb_table.tenants.arn';
    const keysOf = (line: string): string => line.replace(/\{"ForAllValues:StringLike":\{"dynamodb:LeadingKeys":\[([^\]]*)\]\}\}/, (_m, l: string) => `LeadingKeys(${l.split(',').map((x) => x.trim()).sort().join(',')})`);
    const fnBlock = (fnName: string) => all.find((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`function_name\\s*=\\s*"${fnName}"`).test(b.body));
    const roleOf = (fnName: string): { label: string; fb: string; lines: string[]; fnLabel: string } => {
      const fn = fnBlock(fnName);
      expect(fn, `a function named ${fnName}`).toBeTruthy();
      const fb = stripComments(fn!.body);
      const label = /role\s*=\s*aws_iam_role\.([\w-]+)\.arn/.exec(fb)?.[1] ?? '';
      expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_function' && new RegExp(`aws_iam_role\\.${label}\\.arn`).test(b.body)).length, `${fnName}: no other function uses its role`).toBe(1);
      expect.soft(new RegExp(`name\\s*=\\s*"naleko-${fnName}-role"`).test(stripComments(all.find((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === label)?.body ?? '')), `${fnName}: its own role naleko-${fnName}-role`).toBe(true);
      const owners = Object.keys(iam.owners).filter((k) => /aws_iam_role_policy(_attachment)?\./.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`role = aws_iam_role\\.${label}\\.(name|id)`).test(l)));
      expect(owners.length, `${fnName}: one policy on the role (${owners.join(', ')})`).toBe(1);
      const lines = (iam.owners[owners[0]!].lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)).map(keysOf).sort();
      expect.soft(/runtime\s*=\s*"nodejs22\.x"/.test(fb) && /"x86_64"/.test(fb), `${fnName}: Node 22, x86_64`).toBe(true);
      expect.soft(/TENANTS_TABLE\s*=\s*aws_dynamodb_table\.tenants\.name/.test(fb), `${fnName}: TENANTS_TABLE is the company list`).toBe(true);
      expect.soft(/reserved_concurrent_executions/.test(fb), `${fnName}: no reserved concurrency (dev's account limit)`).toBe(false);
      expect.soft(Object.keys(iam.owners).filter((k) => /policy|attachment/.test(k) && !/aws_iam_role_policy\./.test(k) && (iam.owners[k].lines ?? []).some((l: string) => new RegExp(`aws_iam_role\\.${label}\\.(name|id)`).test(l))), `${fnName}: no other policy or attachment on the role`).toEqual([]);
      return { label, fb, lines, fnLabel: fn!.labels[1]! };
    };
    const logs = (fn: string, group = true) => [...(group ? ['CreateLogGroup'] : []), 'CreateLogStream', 'PutLogEvents'].map((a) => `Allow logs:${a} arn:aws:logs:\${var.aws_region}:\${var.aws_account_id}:log-group:/aws/lambda/${fn}:* null`);
    const XRAY = ['Allow xray:PutTelemetryRecords * null', 'Allow xray:PutTraceSegments * null'];
    const POOLARN = 'aws_cognito_user_pool.naleko_dev.arn';
    const lk = (...k: string[]) => `LeadingKeys(${k.map((x) => `"${x}"`).sort().join(',')})`;
    const same = (what: string, got: string[], want: string[]) => {
      expect.soft(got.filter((l) => !want.includes(l)), `${what}: no line beyond the step A lines`).toEqual([]);
      expect.soft(want.filter((l) => !got.includes(l)), `${what}: every step A line is there`).toEqual([]);
    };
    // signUpStart: the three kinds of row, the pool read, the person check's secret.
    const start = roleOf('signUpStart');
    const startWant = [...['GetItem', 'PutItem', 'UpdateItem'].map((a) => `Allow dynamodb:${a} ${TEN} ${lk('SIGNUP#*', 'SIGNUPIP#*', 'SIGNUPDAY#*')}`), `Allow cognito-idp:AdminGetUser ${POOLARN} null`, ...logs('signUpStart'), ...XRAY];
    const secret = start.lines.filter((l) => /^Allow secretsmanager:GetSecretValue /.test(l));
    expect.soft(secret.length, 'signUpStart: one line on the person check secret').toBe(1);
    same('signUpStart', start.lines.filter((l) => !/^Allow secretsmanager:/.test(l)), startWant);
    expect.soft(secret[0] ?? '', 'the secret line names one secret (no wildcard)').toMatch(/^Allow secretsmanager:GetSecretValue \S+ null$/);
    expect.soft(secret[0] ?? '', 'no wildcard in it').not.toMatch(/\*/);
    // selfSignUpCompany: the company function's lines, and UpdateItem on the note and the count.
    const company = roleOf('selfSignUpCompany');
    const creator = roleOf('createCompany');
    const asCompany = (l: string) => l.split('/aws/lambda/createCompany:').join('/aws/lambda/selfSignUpCompany:');
    const companyWant = [...creator.lines.map(asCompany), `Allow dynamodb:UpdateItem ${TEN} ${lk('SIGNUP#*', 'SIGNUPDAY#*')}`];
    same('selfSignUpCompany (createCompany\'s lines plus the note and count update)', company.lines, companyWant);
    expect.soft(company.lines.filter((l) => /DeleteItem|Scan|BatchWrite/.test(l)), 'selfSignUpCompany: no DeleteItem, Scan or BatchWrite').toEqual([]);
    // signUpConfirm: read and update the note and the count, and ask selfSignUpCompany only.
    const confirmR = roleOf('signUpConfirm');
    const confirmWant = [...['GetItem', 'UpdateItem'].map((a) => `Allow dynamodb:${a} ${TEN} ${lk('SIGNUP#*', 'SIGNUPDAY#*')}`), `Allow lambda:InvokeFunction aws_lambda_function.${company.fnLabel}.arn null`, ...logs('signUpConfirm'), ...XRAY];
    same('signUpConfirm', confirmR.lines, confirmWant);
    // Nothing else may invoke selfSignUpCompany.
    const invokers = Object.entries(iam.owners).filter(([, o]) => ((o as { lines?: string[] }).lines ?? []).some((l) => /lambda:InvokeFunction/.test(l) && l.includes(`aws_lambda_function.${company.fnLabel}.`))).map(([k]) => k);
    expect.soft(invokers.length, `only signUpConfirm's policy may invoke selfSignUpCompany (${invokers.join(', ')})`).toBe(1);
    // The key: read list for the two public functions; encrypt list for the company function (as createCompany).
    const kms = Object.entries(iam.owners).find(([k]) => /module\.kms_pii$/.test(k))?.[1] as { lines?: string[] } | undefined;
    const listOf = (name: string) => (kms?.lines ?? []).find((l) => l.startsWith(`${name} = [`)) ?? '';
    const count = (list: string, label: string) => list.split(',').filter((x) => x.replace(/[[\]\s]/g, '').endsWith(`aws_iam_role.${label}.arn`)).length;
    for (const r of [start, confirmR]) {
      expect.soft(count(listOf('dynamodb_read_role_arns'), r.label), `${r.label}: once on the key's read list`).toBe(1);
      expect.soft(count(listOf('allowed_role_arns'), r.label), `${r.label}: not on the key's encrypt list`).toBe(0);
    }
    expect.soft([count(listOf('allowed_role_arns'), company.label), count(listOf('dynamodb_read_role_arns'), company.label)], 'selfSignUpCompany: once on the encrypt list (as createCompany), not on the read list').toEqual([1, 0]);
    expect.soft(count(listOf('allowed_role_arns'), creator.label), 'createCompany stays on the encrypt list').toBe(1);
    // Log groups, no function URL or event source.
    const cw = stripComments(readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8'));
    for (const fn of ['signUpStart', 'signUpConfirm', 'selfSignUpCompany']) {
      expect.soft(cw.match(new RegExp(`"/aws/lambda/${fn}"`, 'g'))?.length ?? 0, `${fn}: its log group on the list in cloudwatch.tf, once`).toBe(1);
      const label = roleOf(fn).fnLabel;
      expect.soft(all.filter((b) => /^(aws_lambda_function_url|aws_lambda_event_source_mapping)$/.test(b.labels[0]!) && b.body.includes(`aws_lambda_function.${label}`)).length, `${fn}: no function URL or event source`).toBe(0);
    }
    // Time limits.
    expect.soft([/\btimeout\s*=\s*29\b/.test(confirmR.fb), /\btimeout\s*=\s*25\b/.test(company.fb)], 'signUpConfirm waits 29 seconds, selfSignUpCompany 25').toEqual([true, true]);
    expect.soft(Number(/\btimeout\s*=\s*(\d+)/.exec(start.fb)?.[1] ?? '99') <= 29, 'signUpStart: at most the API\'s 29 seconds').toBe(true);
    // Routes: two public ones, one each; none for selfSignUpCompany; no sign-in on them.
    const integOf = (fnLabel: string) => all.filter((b) => b.labels[0] === 'aws_apigatewayv2_integration' && b.body.includes(`aws_lambda_function.${fnLabel}.invoke_arn`));
    const routesTo = (fnLabel: string) => {
      const ig = integOf(fnLabel);
      return all.filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && ig.some((i) => b.body.includes(`aws_apigatewayv2_integration.${i.labels[1]}.id`))).map((b) => ({ key: /route_key\s*=\s*"([^"]+)"/.exec(b.body)?.[1], body: stripComments(b.body), label: b.labels[1]! }));
    };
    const rs = routesTo(start.fnLabel);
    const rc = routesTo(confirmR.fnLabel);
    expect.soft(rs.map((r) => r.key), 'signUpStart: exactly its one route').toEqual([ROUTE.start]);
    expect.soft(rc.map((r) => r.key), 'signUpConfirm: exactly its one route').toEqual([ROUTE.confirm]);
    for (const r of [...rs, ...rc]) expect.soft(/api_id\s*=\s*aws_apigatewayv2_api\.employees_api\.id/.test(r.body) && !/authorization_type\s*=\s*"(JWT|CUSTOM|AWS_IAM)"/.test(r.body) && !/authorizer_id/.test(r.body), `${r.key}: employees API, no sign-in`).toBe(true);
    expect.soft(routesTo(company.fnLabel), 'selfSignUpCompany: no route at all').toEqual([]);
    expect.soft(integOf(company.fnLabel).length, 'selfSignUpCompany: no API integration').toBe(0);
    for (const [n, r] of [['signUpStart', start], ['signUpConfirm', confirmR]] as const) {
      const perms = all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${r.fnLabel}.`));
      expect.soft(perms.length === 1 && /source_arn\s*=\s*"\$\{aws_apigatewayv2_api\.employees_api\.execution_arn\}\//.test(perms[0]!.body), `${n}: one invoke permission, the employees API only`).toBe(true);
    }
    expect.soft(all.filter((b) => b.labels[0] === 'aws_lambda_permission' && b.body.includes(`aws_lambda_function.${company.fnLabel}.`)).length, 'selfSignUpCompany: no invoke permission for any service').toBe(0);
    const stage = stripComments(all.find((b) => b.labels[0] === 'aws_apigatewayv2_stage' && b.labels[1] === 'employees_api_default')?.body ?? '').replace(/\s+/g, ' ');
    for (const k of [ROUTE.start, ROUTE.confirm]) expect.soft(new RegExp(`route_settings \\{ route_key = "${k.replace(/[/]/g, '\\/')}" throttling_burst_limit = 10 throttling_rate_limit = 5 \\}`).test(stage), `${k}: throttled 10 burst, 5 a second`).toBe(true);
    const dep = /depends_on = \[([^\]]*)\]/.exec(stage)?.[1] ?? '';
    for (const r of [...rs, ...rc]) expect.soft(dep.includes(`aws_apigatewayv2_route.${r.label}`), `the stage waits for ${r.key}'s route`).toBe(true);
    // Settings.
    const has = (fb: string, k: string) => new RegExp(`\\b${k}\\s*=`).test(fb);
    for (const k of ['TENANTS_TABLE', 'COGNITO_POOL_ID', 'SELF_SIGN_UP', 'PERSON_CHECK_MODE', 'SIGN_UP_EMAIL_MODE', 'SIGN_UP_TEST_CODE', 'SIGN_UP_DAILY_EMAILS', 'SIGN_UP_TERMS_VERSION', 'SIGN_UP_IP_SECRET', 'ENVIRONMENT', 'APP_URL', 'POSTMARK_API_TOKEN', 'POSTMARK_SENDER_EMAIL']) expect.soft(has(start.fb, k), `signUpStart: setting ${k}`).toBe(true);
    for (const k of ['TENANTS_TABLE', 'SELF_SIGN_UP', 'ENVIRONMENT']) expect.soft(has(confirmR.fb, k), `signUpConfirm: setting ${k}`).toBe(true);
    for (const k of ['TENANTS_TABLE', 'COGNITO_POOL_ID', 'INVITES_TABLE', 'APP_URL', 'POSTMARK_API_TOKEN', 'POSTMARK_SENDER_EMAIL', 'SIGN_UP_NOTICE_MODE', 'SIGN_UP_NOTICE_EMAIL', 'SIGN_UP_DAILY_COMPANIES', 'ENVIRONMENT']) expect.soft(has(company.fb, k), `selfSignUpCompany: setting ${k}`).toBe(true);
    for (const [n, r] of [['signUpStart', start], ['signUpConfirm', confirmR], ['selfSignUpCompany', company]] as const) expect.soft(has(r.fb, 'LEGACY_TENANT_ID'), `${n}: no LEGACY_TENANT_ID`).toBe(false);
    expect.soft(has(company.fb, 'COMPANY_ADMIN_TEST_LINK'), 'selfSignUpCompany: no test link setting (the token goes back in the answer by design)').toBe(false);
    expect.soft(/POSTMARK/.test(confirmR.fb), 'signUpConfirm sends no email').toBe(false);
    // The settings that must be safe by default, everywhere: the variable behind each setting, its default, and who sets it.
    const tfText = tfFiles().map((f) => readFileSync(f, 'utf8')).join('\n');
    const varOf = (fb: string, setting: string): { name?: string; def?: string; expr: string } => {
      const expr = new RegExp(`\\b${setting}\\s*=\\s*([^\\n]+)`).exec(fb)?.[1]?.trim() ?? '';
      const name = /\bvar\.(\w+)/.exec(expr)?.[1];
      const body = name ? new RegExp(`variable\\s+"${name}"\\s*\\{([\\s\\S]*?)\\n\\}`).exec(tfText)?.[1] ?? '' : '';
      return { name, def: /default\s*=\s*([^\n]+)/.exec(body)?.[1]?.trim().replace(/^"|"$/g, ''), expr };
    };
    const door = varOf(start.fb, 'SELF_SIGN_UP');
    expect.soft(door.def, `the door is CLOSED by default (${door.expr})`).toBe('CLOSED');
    expect.soft(varOf(confirmR.fb, 'SELF_SIGN_UP').name, 'the same door for signUpConfirm').toBe(door.name);
    expect.soft(varOf(company.fb, 'SELF_SIGN_UP').name ?? door.name, 'and for selfSignUpCompany, if it has one').toBe(door.name);
    expect.soft(varOf(start.fb, 'SIGN_UP_EMAIL_MODE').def, 'email mode TEST_ADDRESS by default').toBe('TEST_ADDRESS');
    expect.soft(varOf(company.fb, 'SIGN_UP_NOTICE_MODE').def, 'notice mode TEST_ADDRESS by default').toBe('TEST_ADDRESS');
    expect.soft(varOf(start.fb, 'PERSON_CHECK_MODE').def === 'TEST', 'the person check is not TEST by default').toBe(false);
    expect.soft(/^"?(true)"?\s*:|var\.\w+\s*\?\s*"true"/.test(varOf(start.fb, 'SIGN_UP_TEST_CODE').expr) || varOf(start.fb, 'SIGN_UP_TEST_CODE').expr === '"true"', 'the test code is a setting, not a fixed "true"').toBe(/var\./.test(varOf(start.fb, 'SIGN_UP_TEST_CODE').expr));
    const codeVar = varOf(start.fb, 'SIGN_UP_TEST_CODE').name;
    expect.soft(codeVar ? new RegExp(`variable\\s+"${codeVar}"\\s*\\{[^}]*?default\\s*=\\s*false`).test(tfText) : false, 'the test code is off by default').toBe(true);
    const tfvars = ['infra/env', 'infra'].flatMap((d) => (existsSync(join(REPO, d)) ? readdirSync(join(REPO, d)).filter((f) => f.endsWith('.tfvars')).map((f) => join(REPO, d, f)) : []));
    const setTo = (t: string, name: string | undefined, v: string) => (name ? new RegExp(`^\\s*${name}\\s*=\\s*"?${v}"?\\s*(#.*)?$`, 'mi').test(t) : false);
    const modeNames = [varOf(start.fb, 'SIGN_UP_EMAIL_MODE').name, varOf(company.fb, 'SIGN_UP_NOTICE_MODE').name];
    for (const f of tfvars) {
      const t = readFileSync(f, 'utf8');
      const isDev = /(^|\/)dev\.tfvars$/.test(f);
      expect.soft(setTo(t, door.name, 'OPEN'), `${relative(REPO, f)}: the door is opened on pepla-dev only`).toBe(isDev);
      expect.soft([setTo(t, modeNames[0], 'REAL'), setTo(t, modeNames[1], 'NALEKO')], `${relative(REPO, f)}: no real emails`).toEqual([false, false]);
      if (!isDev) expect.soft([setTo(t, varOf(start.fb, 'PERSON_CHECK_MODE').name, 'TEST'), setTo(t, codeVar, 'true')], `${relative(REPO, f)}: the test person check and the test code are for dev only`).toEqual([false, false]);
    }
    const dev = readFileSync(join(REPO, 'infra', 'env', 'dev.tfvars'), 'utf8');
    expect.soft([setTo(dev, door.name, 'OPEN'), setTo(dev, varOf(start.fb, 'PERSON_CHECK_MODE').name, 'TEST'), setTo(dev, codeVar, 'true')], 'dev.tfvars: the door open, the test person check and the test code on (the dev test)').toEqual([true, true, true]);
    for (const wf of readdirSync(join(REPO, '.github', 'workflows'))) {
      const t = readFileSync(join(REPO, '.github', 'workflows', wf), 'utf8');
      expect.soft(/self_sign_up\s*=\s*OPEN|SELF_SIGN_UP\s*[:=]\s*["']?OPEN|sign_up_email_mode\s*=\s*REAL|sign_up_notice_mode\s*=\s*NALEKO|person_check_mode\s*=\s*TEST/i.test(t), `${wf} opens nothing and turns nothing on`).toBe(false);
    }
    // The connection secret: made by Terraform, never written in the repository.
    const rp = all.find((b) => b.labels[0] === 'random_password');
    expect.soft(Boolean(rp), 'a random_password resource makes the connection secret').toBe(true);
    expect.soft(new RegExp(`SIGN_UP_IP_SECRET\\s*=\\s*random_password\\.${rp?.labels[1] ?? '?'}\\.result`).test(start.fb), 'signUpStart gets it as SIGN_UP_IP_SECRET').toBe(true);
    expect.soft(/\bSIGN_UP_IP_SECRET\s*=\s*"/.test(tfText), 'no written secret').toBe(false);
    expect.soft(/hashicorp\/random/.test(stripComments(readFileSync(join(REPO, 'infra', 'provider.tf'), 'utf8'))), 'the random provider is required').toBe(true);
    expect.soft(/provider "registry\.terraform\.io\/hashicorp\/random"/.test(readFileSync(join(REPO, 'infra', '.terraform.lock.hcl'), 'utf8')), 'and is in the provider lock file').toBe(true);
    // API description, public list, walk rows.
    const api = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    for (const k of [ROUTE.start, ROUTE.confirm]) {
      const [m, p] = k.split(' ') as [string, string];
      const o = api?.paths?.[p]?.[m.toLowerCase()];
      expect.soft([o?.security, o?.['x-tenant'], o?.['x-roles']], `OpenAPI ${k}: public, company from the stored record`).toEqual([[], 'stored-record', []]);
    }
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8'));
    for (const k of [ROUTE.start, ROUTE.confirm]) expect.soft(walk[k]?.kind, `walk row for ${k}: stored`).toBe('stored');
    let routesCheck = { status: 0, out: '' };
    try { routesCheck.out = execFileSync('node', [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs'), '--root', REPO], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { const x = e as { status?: number; stdout?: string; stderr?: string }; routesCheck = { status: x.status ?? 1, out: `${x.stdout ?? ''}${x.stderr ?? ''}` }; }
    expect.soft(routesCheck.status, `routes-match-openapi passes:\n${routesCheck.out.slice(-600)}`).toBe(0);
    // Packages: each function loads only @aws-sdk/*, node:* and what it ships; the two that send email ship postmark with a lock file.
    const fnFile = (n: string) => join(REPO, 'lambda', n, 'index.mjs');
    for (const [fn, mail] of [['signUpStart', true], ['signUpConfirm', false], ['selfSignUpCompany', true]] as const) {
      const folder = dirname(fnFile(fn));
      const pkgFile = join(folder, 'package.json');
      expect(existsSync(pkgFile), `lambda/${fn}/package.json`).toBe(true);
      const deps = (JSON.parse(readFileSync(pkgFile, 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {};
      if (Object.keys(deps).length) {
        expect.soft(existsSync(join(folder, 'package-lock.json')), `lambda/${fn} has packages, so it has a package-lock.json`).toBe(true);
        const lock = existsSync(join(folder, 'package-lock.json')) ? JSON.parse(readFileSync(join(folder, 'package-lock.json'), 'utf8')) : {};
        for (const n of Object.keys(deps)) expect.soft(Boolean(lock?.packages?.[`node_modules/${n}`]?.version), `the lock file holds ${n}`).toBe(true);
      }
      const seen = new Set<string>();
      const bare = new Set<string>();
      const follow = (f: string): void => {
        if (seen.has(f)) return;
        seen.add(f);
        const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)) {
          const spec = m[1]!;
          if (spec.startsWith('.')) {
            let p = resolve(dirname(f), spec);
            if (!existsSync(p) && existsSync(`${p}.mjs`)) p = `${p}.mjs`;
            if (!existsSync(p) && existsSync(`${p}.js`)) p = `${p}.js`;
            expect.soft(p.startsWith(join(REPO, 'lambda') + '/') && existsSync(p), `${relative(REPO, f)} imports ${spec}, inside lambda/`).toBe(true);
            if (existsSync(p)) follow(p);
          } else bare.add(spec);
        }
      };
      follow(fnFile(fn));
      const name = (b: string) => b.split('/').slice(0, b.startsWith('@') ? 2 : 1).join('/');
      expect.soft([...bare].filter((b) => !b.startsWith('node:') && !b.startsWith('@aws-sdk/') && !b.startsWith('@aws-lambda-powertools/') && !(name(b) in deps)), `${fn}: no package it does not ship (the AWS SDK and Powertools come with the runtime and layer)`).toEqual([]);
      expect.soft([...bare].some((b) => /postmark/.test(b)), `${fn}: ${mail ? 'sends' : 'does not send'} email`).toBe(mail);
      if (mail) expect.soft('postmark' in deps, `${fn} ships postmark`).toBe(true);
      const text = [...seen].filter((f) => /\.m?js$/.test(f)).map((f) => ({ f, t: readFileSync(f, 'utf8') }));
      expect.soft(text.filter((x) => /\bScanCommand\b|\.scan\(|Operation: 'Scan'/.test(x.t)).map((x) => relative(REPO, x.f)), `${fn}: no Scan anywhere it loads`).toEqual([]);
      if (fn !== 'selfSignUpCompany') {
        expect.soft(text.filter((x) => /AdminCreateUser|AdminDeleteUser|AdminAddUserToGroup|TransactWriteItems|QueryCommand|DeleteItem/.test(x.t)).map((x) => relative(REPO, x.f)), `${fn}: loads nothing that creates a sign-in, deletes, queries or writes in a transaction`).toEqual([]);
        expect.soft(text.filter((x) => /create-company|membership\.mjs|invite\.mjs/.test(x.f)).map((x) => relative(REPO, x.f)), `${fn}: does not load the company-making piece`).toEqual([]);
      }
    }
    // AdminDeleteUser is reached only through the shared piece's undo, never in a new function's own folder.
    for (const fn of ['signUpStart', 'signUpConfirm', 'selfSignUpCompany']) {
      const src = readdirSync(join(REPO, 'lambda', fn)).filter((f) => /\.m?js$/.test(f)).map((f) => readFileSync(join(REPO, 'lambda', fn, f), 'utf8')).join('\n');
      expect.soft(/AdminDeleteUser/.test(src), `${fn}: no AdminDeleteUser of its own`).toBe(false);
    }
    // The input rules the form uses are the company piece's own rules (one set of rules; the public functions load a file with no AWS call).
    const rules = join(REPO, 'lambda', 'shared', 'company-input.mjs');
    const ruleFiles = readdirSync(join(REPO, 'lambda', 'shared')).filter((f) => /^(company-input|company-rules|create-company-input)\.mjs$/.test(f));
    expect.soft(existsSync(rules) || ruleFiles.length > 0, 'the rules for a company name, country and person are in a shared file with no AWS call (the public functions may not load create-company.mjs)').toBe(true);
    // On the pull request that brings the card in: API CORS unchanged, the public list gains exactly two routes, the declaration matches, the checks pass.
    const base = baseCommit();
    if (landedAt(base, 'nh-396.spec.ts') && gitOk(base, 'lambda/signUpStart/index.mjs')) return;
    const cors = (text: string) => { const m = /resource\s+"aws_apigatewayv2_api"\s+"employees_api"\s*\{[\s\S]*?cors_configuration\s*\{([\s\S]*?)\n\s*\}/.exec(stripComments(text)); return m?.[1]?.replace(/\s+/g, ' ').trim() ?? ''; };
    expect.soft(cors(readFileSync(join(REPO, 'infra', 'apigateway.tf'), 'utf8')), 'API CORS unchanged (no new header)').toBe(cors(git('show', `${base}:infra/apigateway.tf`)));
    const publicOf = (t: string): string[] => [...(/const PUBLIC\s*=\s*\[([^\]]*)\]/.exec(t)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]!);
    const pubNow = publicOf(readFileSync(join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs'), 'utf8'));
    const pubWas = publicOf(git('show', `${base}:scripts/ci/routes-match-openapi.mjs`));
    expect.soft(pubNow.filter((r) => !pubWas.includes(r)).sort(), 'the no-sign-in list gains exactly the two sign-up routes').toEqual([ROUTE.confirm, ROUTE.start].sort());
    expect.soft(pubWas.filter((r) => !pubNow.includes(r)), 'and loses none').toEqual([]);
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-396.json'), 'utf8')) as { card: string };
    expect(declared.card, 'the declaration is the card\'s').toBe('nh-396');
    const pins = execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    expect(pins, 'every guarded change is declared exactly').toMatch(/ok: every guarded change is declared exactly/);
    let check = { status: 0, out: '' };
    try { check.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      check = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(check.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${check.out.slice(-1200)}`).toBe(0);
  });
});

// ================================================================================================================ AC-A17 (the one dev test)
test('AC-A17 @pepla-dev The real public routes, roles, the encrypted company list and AdminGetUser: a start with a seeded login\'s address and a start with a fresh blackhole address both answer 202 sent (the fresh one with the dev code); a wrong code answers wrong with 4 left; a start with the check fail answers 403; no company is made', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(4 * 60_000);
  const seeded = process.env['E2E_HR_C_EMAIL'] ?? '';
  expect(seeded, 'E2E_HR_C_EMAIL (hr-c, a seeded login of the walk company C) is set').toBeTruthy();
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const apiUrl = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(apiUrl, 'environment.ts names employeesApiUrl').toBeTruthy();
  const post = async (path: string, data: unknown) => {
    const r = await page.request.fetch(`${apiUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, data });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const fresh = `e2e.run-nh396-${Date.now()}@blackhole.postmarkapp.com`;
  const f = (email: string, over: Record<string, unknown> = {}) => ({ companyName: 'E2E Sign-up Test Co', country: 'ZA', name: 'Ella Test', email, terms: true, check: 'test-pass', ...over });
  const known = await post('/v1/sign-up/start', f(seeded));
  expect.soft([known.status, known.body?.status, 'code' in (known.body ?? {})], `a seeded login's address: 202 sent and no code (${known.text.slice(0, 300)})`).toEqual([202, 'sent', false]);
  const newOne = await post('/v1/sign-up/start', f(fresh));
  expect.soft([newOne.status, newOne.body?.status], `a fresh address: 202 sent (${newOne.text.slice(0, 300)})`).toEqual([202, 'sent']);
  expect.soft(String(newOne.body?.code ?? ''), 'with the dev code').toMatch(/^\d{6}$/);
  const real = String(newOne.body?.code ?? '');
  const wrong = await post('/v1/sign-up/confirm', { email: fresh, code: real === '000000' ? '111111' : '000000' });
  expect.soft([wrong.status, wrong.body], `a wrong code: 4 tries left (${wrong.text.slice(0, 300)})`).toEqual([400, { status: 'wrong', triesLeft: 4 }]);
  const refused = await post('/v1/sign-up/start', f(`e2e.run-nh396-no-${Date.now()}@blackhole.postmarkapp.com`, { check: 'fail' }));
  expect.soft([refused.status, refused.body], `the check fail: 403 (${refused.text.slice(0, 300)})`).toEqual([403, { error: 'CHECK_FAILED' }]);
  const shape = await post('/v1/sign-up/start', f(fresh, { extra: 1 }));
  expect.soft(shape.status, 'a form with an extra key: 400').toBe(400);
});
