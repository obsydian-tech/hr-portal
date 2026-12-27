import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  IP_SECRET, MAIL, NOW, TENANTS, codeOf, form, later, newCards, noteKey, noteOf, rowsOf, userOf, world as world396,
} from './support/nh-396/world';
import {
  ENV_TURNSTILE, REPO, ROUTE, SECRET_ARN, SECRET_KEY, VERIFY_URL, after, call, confirm, confirmsAtOnce, http, secretReads, start, withSecret,
  type Answer, type Run, type World,
} from './support/nh-441/world';
import { NH441_NEW_LINE } from './support/nh-441-older/permission-line';

/**
 * NH-441 (NH-396 step A leftovers, red), lock nh-441. Spec: onboarding-cards/specs/NH-441.md (spec check round 1 passed on condition,
 * F-1 to F-3 written into the spec). Contract the tests pin beyond the spec's words: cards/nh-441.md (T-441.x).
 *
 * AC-1 to AC-6 run the real handlers (lambda/signUpStart, lambda/signUpConfirm and, for a right code, lambda/selfSignUpCompany) in a fresh
 * Node process against NH-396's fake AWS, copied to support/nh-441/fake-aws with what this card needs added (the person check provider's
 * answer, requests in flight together, a read barrier, Postmark's client options). AC-7 reads the tree and runs the pins and permission
 * checks on the pull request that brings the card in. They run once, at 1280, before merge. AC-8 is the one dev test (the real public routes
 * and the real conditional write); it calls no real person check (dev runs TEST mode and holds no secret).
 * Every company, person, address and secret is invented test data. Nothing reaches AWS, Cloudflare, Postmark or any AI. The clock is
 * Monday 21 Dec 2026 08:00 UTC (10:00 in South Africa) unless a test moves it; South African midnight after it is 21 Dec 22:00 UTC.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 4) => test.setTimeout(n * 60_000);
const say = (r: Run): string => `${r.status} ${String(r.raw).slice(0, 300)}${r.error ? ` threw ${r.error.name}: ${r.error.message.slice(0, 400)}` : ''}${r.logs.length ? ` | ${r.logs.slice(-3).join(' | ').slice(0, 300)}` : ''}`;
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const at = (w: World, now: string): World => ({ ...w, now });
const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');
const LOCKED = { status: 429, body: { status: 'locked' } };
const WRONG = (left: number) => ({ status: 400, body: { status: 'wrong', triesLeft: left } });
const SENT = { status: 202, body: { status: 'sent' } };
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const UTC = (hhmm: string, d = '2026-12-21') => `${d}T${hhmm}:00.000Z`;
const MIDNIGHT = '2026-12-21T22:00:00.000Z'; // 00:00 SAST on 22 Dec
const ms = (iso: string) => Date.parse(iso);
const n = (v: unknown) => Number(v ?? 0);
const writesOf = (r: Run) => r.calls.filter((c) => c.service === 'dynamodb' && /^(PutItem|UpdateItem|DeleteItem|BatchWriteItem|TransactWriteItems)$/.test(String(c.op)) && !c.failed);
const cognitoWrites = (r: Run) => r.calls.filter((c) => c.service === 'cognito' && c.op !== 'AdminGetUser');
const errorLines = (r: Run) => r.calls.filter((c) => c.service === 'log' && /error/i.test(String(c.level)));
const plainNote = (w: { tables: World['tables'] }, email: string) => noteOf(w, email) ?? {};

/** A refused request: no table, pool or email changed, no write, no Cognito write. */
function nothingDone(what: string, r: Run, before: World): void {
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(JSON.stringify(r.tables), `${what}: every table is as before`).toBe(JSON.stringify(before.tables));
  expect.soft(JSON.stringify(r.cognito.users), `${what}: the pool is as before`).toBe(JSON.stringify(before.cognito.users));
  expect.soft(writesOf(r).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what}: no write`).toEqual([]);
  expect.soft(cognitoWrites(r).map((c) => c.op), `${what}: no Cognito call but a read`).toEqual([]);
  expect.soft(r.mails.length, `${what}: no email`).toBe(0);
}

/** A start for `email` at `now` (TEST mode, a good form); the world after it and the code from its email ('' if none). */
function started(email: string, w: World, now: string, env = {}, ask = {}): { run: Run; w: World; code: string } {
  const run = start(form({ email }), at(w, now), env, ask);
  return { run, w: after(run, now, w), code: codeOf(run as any) };
}
/** `k` confirms one after the other in one warm process, each at its own time. */
function confirms(email: string, codes: string[], w: World, times: string[]): Run {
  return call(ROUTE.confirm, codes.map((code, i) => ({ body: { email, code }, at: times[i] ?? times[times.length - 1] })), at(w, times[0]!));
}
/** A start at `startAt`, then five wrong codes one minute later (the fifth locks): the lock round of D-441.7. */
function lockRound(email: string, w: World, startAt: string): { w: World; code: string; start: Run; tries: Run; lockAt: string } {
  const st = started(email, w, startAt);
  const lockAt = later(60, startAt);
  const wrong = wrongOf(st.code || '123456');
  const tries = confirms(email, [wrong, wrong, wrong, wrong, wrong], st.w, [lockAt]);
  return { w: after(tries, lockAt, w), code: st.code, start: st.run, tries, lockAt };
}
/** The world with the note of `email` replaced by `change(note)` (a raw DynamoDB row). */
function withNote(w: World, email: string, change: (row: Record<string, any>) => Record<string, any>): World {
  const rows = rowsOf(w).map((r) => (r['pk']?.S === noteKey(email) ? change(structuredClone(r)) : r));
  return { ...w, tables: { ...w.tables, [TENANTS]: rows } };
}
/** The tables of `w` with the note of `email` changed: for world.landBeforeOp (another caller's writes landing first). */
const tablesWith = (w: World, email: string, change: (row: Record<string, any>) => Record<string, any>) => ({ [TENANTS]: rowsOf(withNote(w, email, change)) });

// ---------------------------------------------------------------- helpers for AC-7 (files only)
const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function gitOk(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
function permissions(cwd: string, base: string): { status: number; out: string } {
  try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

test.describe('NH-441: the real person check, the try counted first, a daily ceiling, header and timeout fixes (runs the handlers, at 1280)', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 The real check: in TURNSTILE mode the secret is read once (GetSecretValue on the set ARN, its value trimmed) and sent with the answer to the siteverify address with no remoteip; only a 200 JSON reply with success true passes; a warm function reads the secret once; a failed read is not kept; the secret is in nothing but the provider\'s body', () => {
    once(); T(3);
    const w = withSecret(world396());
    // (a) a passing check
    const ok = start(form({ check: 'nh441-check-answer-ok' }), { ...w, turnstile: { body: { success: true } } }, ENV_TURNSTILE);
    expect.soft({ status: ok.status, body: ok.body }, `a passing check: 202 sent (${say(ok)})`).toEqual(SENT);
    expect.soft(plainNote(after(ok, NOW), MAIL.one)['state'], 'the note is written (state CODE)').toBe('CODE');
    expect.soft(ok.mails.length, 'the code email is sent').toBe(1);
    expect.soft(secretReads(ok).map((c) => [c.op, c.secretId]), 'exactly one GetSecretValue, on the set ARN, at the current version').toEqual([['GetSecretValue AWSCURRENT', SECRET_ARN]]);
    const h = http(ok);
    expect.soft(h.map((c) => [c.op, c.url]), 'one POST to the siteverify address').toEqual([[`POST ${VERIFY_URL}`, VERIFY_URL]]);
    expect.soft(Object.keys(h[0]?.form ?? {}).sort(), 'the form holds secret and response only (no remoteip)').toEqual(['response', 'secret']);
    expect.soft(h[0]?.form?.secret, 'secret = the stored value, trimmed').toBe(SECRET_KEY);
    expect.soft(h[0]?.form?.response, 'response = the form\'s check').toBe('nh441-check-answer-ok');
    // (b) every other reply fails, and nothing is done
    const replies: [string, Answer][] = [
      ['success false', { body: { success: false } }],
      ['a 500 (even saying success)', { status: 500, body: { success: true } }],
      ['a body that is not JSON', { body: '<html>busy</html>' }],
      ['a network error', { network: true }],
      ['a reply after 3.5 seconds', { delayMs: 3500, body: { success: true } }],
    ];
    for (const [what, reply] of replies) {
      const ww: World = { ...w, turnstile: reply };
      const r = start(form({ check: 'nh441-check-answer' }), ww, ENV_TURNSTILE);
      expect.soft({ status: r.status, body: r.body }, `${what}: 403 CHECK_FAILED (${say(r)})`).toEqual({ status: 403, body: { error: 'CHECK_FAILED' } });
      expect.soft(http(r).length, `${what}: the provider was asked`).toBe(1);
      nothingDone(what, r, ww);
    }
    // (c) one warm function, two requests: one read
    const two = call(ROUTE.start, [{ body: form({ email: MAIL.one, check: 'a1' }) }, { body: form({ email: MAIL.two, check: 'a2' }) }], { ...w, turnstile: { body: { success: true } } }, ENV_TURNSTILE);
    expect.soft(two.bodies, `two starts in one warm function both pass (${say(two)})`).toEqual([SENT, SENT]);
    expect.soft(secretReads(two).length, 'the secret is read once for both').toBe(1);
    // (d) a failed read is not kept: the next request reads again
    const again = call(ROUTE.start, [{ body: form({ email: MAIL.one, check: 'a1' }) }, { body: form({ email: MAIL.two, check: 'a2' }) }],
      { ...w, turnstile: { body: { success: true } }, secretFail: 'throttled', secretFailTimes: 1 }, ENV_TURNSTILE);
    expect.soft(again.bodies, `a failed read then a good one: 500, then 202 (${say(again)})`).toEqual([{ status: 500, body: { error: 'Something went wrong' } }, SENT]);
    expect.soft(secretReads(again).length, 'the second request read the secret again').toBe(2);
    expect.soft(noteOf(after(again, NOW), MAIL.one), 'the first request wrote nothing').toBeUndefined();
    expect.soft(plainNote(after(again, NOW), MAIL.two)['state'], 'the second wrote its note').toBe('CODE');
    expect.soft(again.mails.map((m) => m.To), 'one email, to the second').toEqual([MAIL.two]);
    // (e) the secret is in nothing but the provider's body
    for (const [what, r] of [['a pass', ok], ['two in one function', two], ['a failed read then a good one', again]] as const) {
      const rest = JSON.stringify({ calls: r.calls.filter((c) => c.service !== 'http'), tables: r.tables, responses: r.responses }) + r.all;
      expect.soft(rest.includes(SECRET_KEY), `${what}: the secret is in no log, note, answer or other call`).toBe(false);
      const bare = JSON.stringify(http(r).map((c) => ({ ...c, form: { ...c.form, secret: undefined } })));
      expect.soft(bare.includes(SECRET_KEY), `${what}: the provider call holds the secret only as its "secret" field`).toBe(false);
    }
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 A failed secret read (none, denied, throttled, timeout, binary only, empty, blank): 500 Something went wrong, one error line "Person check secret unreadable" with errorName and nothing secret or personal, no fetch, no write, no Cognito call, no email; TEST mode never reads a secret', () => {
    once(); T(3);
    const base = { ...world396(), turnstile: { body: { success: true } } } as World;
    const cases: [string, World][] = [
      ['no such secret', { ...base, secrets: {} }],
      ['access denied', { ...withSecret(base), secretFail: 'denied' }],
      ['throttled', { ...withSecret(base), secretFail: 'throttled' }],
      ['a timeout', { ...withSecret(base), secretFail: 'timeout' }],
      ['a binary-only secret', withSecret(base, null)],
      ['an empty string', withSecret(base, '')],
      ['a blank string', withSecret(base, '  \n\t ')],
    ];
    for (const [what, w] of cases) {
      const r = start(form(), w, ENV_TURNSTILE);
      expect.soft({ status: r.status, body: r.body }, `${what}: 500 (${say(r)})`).toEqual({ status: 500, body: { error: 'Something went wrong' } });
      expect.soft(secretReads(r).length, `${what}: the secret was asked for`).toBeGreaterThanOrEqual(1);
      expect.soft(http(r).length, `${what}: no fetch`).toBe(0);
      nothingDone(what, r, w);
      const errs = errorLines(r);
      expect.soft(errs.length, `${what}: exactly one error log line (${r.logs.join(' | ').slice(0, 400)})`).toBe(1);
      const text = JSON.stringify(errs);
      expect.soft(String(errs[0]?.message ?? ''), `${what}: the line is "Person check secret unreadable"`).toContain('Person check secret unreadable');
      expect.soft(typeof errs[0]?.extra?.[0]?.errorName === 'string' && errs[0].extra[0].errorName.length > 0, `${what}: the line holds errorName`).toBe(true);
      for (const bad of [SECRET_KEY, SECRET_ARN, 'naleko-turnstile', MAIL.one, 'Mary', 'Dlamini', '198.51.100.96', 'test-pass']) {
        expect.soft(text.includes(bad), `${what}: the error line holds no secret, ARN, address or name ("${bad}")`).toBe(false);
      }
    }
    // TEST mode: no Secrets Manager call, even with the ARN set
    for (const [what, env] of [['TEST mode', {}], ['TEST mode with an ARN set', { TURNSTILE_SECRET_ARN: SECRET_ARN }]] as const) {
      const r = start(form(), withSecret(world396()), env);
      expect.soft({ status: r.status, body: r.body }, `${what}: 202 sent (${say(r)})`).toEqual(SENT);
      expect.soft(secretReads(r).length, `${what}: no Secrets Manager call`).toBe(0);
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 The answer cap and the wait: a check of 2,049 characters is 403 with no secret read and no fetch, 2,048 reaches the provider; the provider\'s wait is 3 seconds (2.5 s passes, 3.5 s fails, a provider that never answers ends in 403 near 3 s)', () => {
    once(); T(3);
    const w = { ...withSecret(world396()), turnstile: { body: { success: true } } } as World;
    const long = start(form({ check: 'x'.repeat(2049) }), w, ENV_TURNSTILE);
    expect.soft({ status: long.status, body: long.body }, `2,049 characters: 403 (${say(long)})`).toEqual({ status: 403, body: { error: 'CHECK_FAILED' } });
    expect.soft([secretReads(long).length, http(long).length], '2,049 characters: no secret read, no fetch').toEqual([0, 0]);
    nothingDone('2,049 characters', long, w);
    const testLong = start(form({ check: 'x'.repeat(2049) }), withSecret(world396()));
    expect.soft(testLong.status, 'TEST mode keeps its rule: only test-pass passes').toBe(403);
    const edge = start(form({ check: 'y'.repeat(2048) }), w, ENV_TURNSTILE);
    expect.soft({ status: edge.status, body: edge.body }, `2,048 characters: reaches the provider and passes (${say(edge)})`).toEqual(SENT);
    expect.soft(http(edge).map((c) => c.form?.response?.length), 'the whole answer is sent').toEqual([2048]);
    // The wait: measured in real time (the provider answers after a real delay; only the clock the handler reads is set).
    const fast = start(form(), { ...w, turnstile: { delayMs: 2500, body: { success: true } } }, ENV_TURNSTILE);
    expect.soft(fast.status, `a reply at 2.5 s passes (${say(fast)})`).toBe(202);
    const slow = start(form(), { ...w, turnstile: { delayMs: 3500, body: { success: true } } }, ENV_TURNSTILE);
    expect.soft(slow.status, `a reply at 3.5 s fails (${say(slow)})`).toBe(403);
    const never = start(form(), { ...w, turnstile: { never: true } }, ENV_TURNSTILE);
    expect.soft({ status: never.status, body: never.body }, `a provider that never answers: 403 (${say(never)})`).toEqual({ status: 403, body: { error: 'CHECK_FAILED' } });
    expect.soft(http(never).map((c) => c.signal), 'the provider call carries a signal that ends the wait').toEqual([true]);
    const took = never.elapsedMs[0] ?? 0;
    expect.soft(took >= 2900 && took <= 4500, `it ends within the 3 s budget (took ${Math.round(took)} ms)`).toBe(true);
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 The try is counted before the code is compared: a try that lands on a full note is refused without a compare (wrong or right code); ten at once count at most five; one at a time nothing changes; after a lock ends ten at once count at most five and a late reset does not remove a newer lock; a fifth try whose lock write failed is locked by the next confirm', () => {
    once(); T(5);
    const t0 = NOW;
    const t1 = later(60, t0);
    // (a) and (b): the note read had 0 tries; five tries from other callers land before this request's first write.
    const st = started(MAIL.one, world396(), t0);
    expect.soft(st.code, 'the start sent a code').toMatch(/^\d{6}$/);
    const full = tablesWith(st.w, MAIL.one, (r) => ({ ...r, tries: { N: '5' } }));
    const a = confirm({ email: MAIL.one, code: wrongOf(st.code) }, { ...at(st.w, t1), landBeforeOp: { op: 'UpdateItem', nth: 1, tables: full } });
    expect.soft({ status: a.status, body: a.body }, `(a) a wrong code on a note that filled up: 429 locked (${say(a)})`).toEqual(LOCKED);
    expect.soft(n(plainNote(after(a, t1), MAIL.one)['tries']), '(a) the note\'s tries stay 5 (not 6)').toBe(5);
    const b = confirm({ email: MAIL.one, code: st.code }, { ...at(st.w, t1), landBeforeOp: { op: 'UpdateItem', nth: 1, tables: full } });
    expect.soft({ status: b.status, body: b.body }, `(b) the right code on a note that filled up: 429 locked (${say(b)})`).toEqual(LOCKED);
    expect.soft(newCards(after(b, t1)), '(b) no company').toEqual([]);
    expect.soft(userOf(after(b, t1), MAIL.one), '(b) no sign-in').toBeUndefined();
    expect.soft(b.calls.filter((c) => c.service === 'lambda'), '(b) selfSignUpCompany is not asked').toEqual([]);
    expect.soft(plainNote(after(b, t1), MAIL.one)['state'], '(b) the note is still CODE').toBe('CODE');
    // (c) ten confirms whose reads all come before any write; the right code is the seventh.
    const ten = Array.from({ length: 10 }, (_v, i) => ({ email: MAIL.one, code: i === 6 ? st.code : wrongOf(st.code) }));
    const c = confirmsAtOnce(ten, at(st.w, t1));
    const cw = after(c, t1);
    const statuses = c.bodies.map((x) => x.status);
    expect.soft(statuses.filter((s) => s === 201 || s === 410), `(c) no answer is 201 or 410 (${JSON.stringify(c.bodies)})`).toEqual([]);
    expect.soft(statuses.filter((s) => s === 400).length, '(c) at most four "wrong" answers (five tries counted, the fifth locks)').toBeLessThanOrEqual(4);
    expect.soft(n(plainNote(cw, MAIL.one)['tries']), '(c) the note ends with tries 5').toBe(5);
    expect.soft(Boolean(plainNote(cw, MAIL.one)['locked_until']), '(c) the note ends locked').toBe(true);
    expect.soft([newCards(cw), userOf(cw, MAIL.one)], '(c) no company, no sign-in').toEqual([[], undefined]);
    // (d) one at a time nothing changes
    const d1 = confirms(MAIL.one, [wrongOf(st.code), wrongOf(st.code), wrongOf(st.code), wrongOf(st.code)], st.w, [t1]);
    expect.soft(d1.bodies, `(d) four wrong codes: 4, 3, 2, 1 left (${say(d1)})`).toEqual([WRONG(4), WRONG(3), WRONG(2), WRONG(1)]);
    const d2 = confirm({ email: MAIL.one, code: st.code }, after(d1, t1));
    expect.soft(d2.status, `(d) the right code on the fifth try still makes the company (${say(d2)})`).toBe(201);
    expect.soft(newCards(after(d2, t1)).length, '(d) one company').toBe(1);
    const d3 = confirms(MAIL.one, [wrongOf(st.code), wrongOf(st.code), wrongOf(st.code), wrongOf(st.code), wrongOf(st.code), st.code], st.w, [t1]);
    expect.soft(d3.bodies, '(d) five wrong codes lock; the right code then is refused').toEqual([WRONG(4), WRONG(3), WRONG(2), WRONG(1), LOCKED, LOCKED]);
    const back = started(MAIL.one, after(d3, t1), later(17 * 60, t1));
    expect.soft(back.code, '(d) after the lock a start sends a code').toMatch(/^\d{6}$/);
    const d4 = confirm({ email: MAIL.one, code: wrongOf(back.code) }, at(back.w, later(18 * 60, t1)));
    expect.soft({ status: d4.status, body: d4.body }, '(d) a lock ended gives five tries back: 4 left').toEqual(WRONG(4));
    const bad = confirm({ email: MAIL.one, code: '12ab56' }, at(st.w, t1));
    expect.soft(bad.status, '(d) invalid input: 400').toBe(400);
    expect.soft(JSON.stringify(after(bad, t1).tables), '(d) invalid input counts no try').toBe(JSON.stringify(st.w.tables));
    // (e) after a lock ends: a note whose lock ended and whose code is still good (the hook), ten at once.
    const ended = withNote(st.w, MAIL.one, (r) => ({ ...r, tries: { N: '5' }, locked_until: { S: later(-60, t1) }, locks_day: { S: '2026-12-21' }, locks_today: { N: '1' } }));
    const e = confirmsAtOnce(Array.from({ length: 10 }, () => ({ email: MAIL.one, code: wrongOf(st.code) })), at(ended, t1));
    const ew = after(e, t1);
    expect.soft(e.bodies.filter((x) => x.status === 400).length, `(e) at most five compares: at most four "wrong" answers (${JSON.stringify(e.bodies)})`).toBeLessThanOrEqual(4);
    expect.soft(e.bodies.filter((x) => x.status === 400 || x.status === 429).length, '(e) every answer is wrong or locked').toBe(10);
    expect.soft(n(plainNote(ew, MAIL.one)['tries']), '(e) the note ends with tries 5').toBe(5);
    expect.soft(ms(String(plainNote(ew, MAIL.one)['locked_until'] ?? '')) > ms(t1), '(e) the note ends locked').toBe(true);
    const newer = later(14 * 60, t1);
    const relocked = tablesWith(ended, MAIL.one, (r) => ({ ...r, tries: { N: '5' }, locked_until: { S: newer }, locks_today: { N: '2' } }));
    const late = confirm({ email: MAIL.one, code: wrongOf(st.code) }, { ...at(ended, t1), landBeforeOp: { op: 'UpdateItem', nth: 1, tables: relocked } });
    const lw = plainNote(after(late, t1), MAIL.one);
    expect.soft({ status: late.status, body: late.body }, `(e) a request that read the ended lock, after another locked again: 429 (${say(late)})`).toEqual(LOCKED);
    expect.soft([lw['locked_until'], n(lw['locks_today']), n(lw['tries'])], '(e) the newer lock and its count stand').toEqual([newer, 2, 5]);
    // (f) the fifth try's lock write fails once
    const f1 = call(ROUTE.confirm, Array.from({ length: 5 }, () => ({ body: { email: MAIL.one, code: wrongOf(st.code) } })), { ...at(st.w, t1), failUpdate: [{ sets: 'locked_until', times: 1 }] });
    const fw = after(f1, t1);
    expect.soft([500, 429], `(f) the fifth try whose lock write failed: 500 or 429 (${JSON.stringify(f1.bodies)})`).toContain(f1.bodies[4]?.status);
    expect.soft([n(plainNote(fw, MAIL.one)['tries']), plainNote(fw, MAIL.one)['locked_until'] ?? null], '(f) then the note has tries 5 and no lock').toEqual([5, null]);
    const f2 = confirm({ email: MAIL.one, code: wrongOf(st.code) }, at(fw, later(30, t1)));
    const f2w = plainNote(after(f2, later(30, t1)), MAIL.one);
    expect.soft({ status: f2.status, body: f2.body }, `(f) the next confirm: 429 (${say(f2)})`).toEqual(LOCKED);
    expect.soft([Boolean(f2w['locked_until']), n(f2w['locks_today']), f2w['locks_day']], '(f) the note is now locked, lock count +1').toEqual([true, 1, '2026-12-21']);
    const f3 = started(MAIL.one, after(f2, later(30, t1)), later(17 * 60, t1));
    expect.soft(f3.code, '(f) when that lock ends a start sends a code').toMatch(/^\d{6}$/);
    const f4 = confirm({ email: MAIL.one, code: wrongOf(f3.code) }, at(f3.w, later(18 * 60, t1)));
    expect.soft({ status: f4.status, body: f4.body }, '(f) and five tries are back').toEqual(WRONG(4));
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 The daily ceiling: the first two locks of a South African day last 15 minutes, the third until the next 00:00 SAST (never less than 15 minutes); a new day starts the count again; the count survives a start, two locks at once count one, a late reset leaves the third lock; another address is not affected; a known address counts the same; no new answer field', () => {
    once(); T(6);
    const L1 = lockRound(MAIL.one, world396(), UTC('08:00'));
    expect.soft(L1.tries.bodies, `lock 1: four wrong then locked (${say(L1.tries)})`).toEqual([WRONG(4), WRONG(3), WRONG(2), WRONG(1), LOCKED]);
    const n1 = plainNote(L1.w, MAIL.one);
    expect.soft([n1['locked_until'], n1['locks_day'], n(n1['locks_today'])], 'lock 1 lasts 15 minutes, lock count 1 for 21 Dec').toEqual([UTC('08:16'), '2026-12-21', 1]);
    const L2 = lockRound(MAIL.one, L1.w, UTC('08:17'));
    expect.soft(L2.code, 'after lock 1 ends a start sends a code').toMatch(/^\d{6}$/);
    const afterStart = plainNote(after(L2.start, UTC('08:17')), MAIL.one);
    expect.soft([afterStart['locks_day'], n(afterStart['locks_today'])], 'the lock count survives the start\'s rewrite of the note').toEqual(['2026-12-21', 1]);
    const n2 = plainNote(L2.w, MAIL.one);
    expect.soft([n2['locked_until'], n(n2['locks_today'])], 'lock 2 lasts 15 minutes, lock count 2').toEqual([UTC('08:33'), 2]);
    const L3 = lockRound(MAIL.one, L2.w, UTC('08:34'));
    expect.soft(L3.code, 'after lock 2 ends a start sends a code').toMatch(/^\d{6}$/);
    expect.soft(L3.tries.bodies, 'lock 3: the same answers as any lock').toEqual([WRONG(4), WRONG(3), WRONG(2), WRONG(1), LOCKED]);
    const n3 = plainNote(L3.w, MAIL.one);
    expect.soft([n3['locked_until'], n(n3['locks_today'])], 'lock 3 lasts until 00:00 SAST (22:00 UTC), lock count 3').toEqual([MIDNIGHT, 3]);
    // Until midnight: a start sends nothing and makes no new code; a confirm with any code, even the last right one, is locked.
    for (const t of [UTC('09:00'), UTC('15:30'), UTC('21:59')]) {
      const s = start(form({ email: MAIL.one }), at(L3.w, t));
      expect.soft({ status: s.status, body: s.body }, `a start at ${t}: 202 sent (${say(s)})`).toEqual(SENT);
      expect.soft(s.mails.length, `a start at ${t}: no email`).toBe(0);
      expect.soft(plainNote(after(s, t), MAIL.one)['code_hash'], `a start at ${t}: no new code`).toBe(n3['code_hash']);
      const c = confirm({ email: MAIL.one, code: L3.code }, at(L3.w, t));
      expect.soft({ status: c.status, body: c.body }, `a confirm at ${t}, the right code of the last code: locked`).toEqual(LOCKED);
    }
    // After 00:00 SAST: a code, five tries, and the next lock is the new day's first (15 minutes).
    const next = lockRound(MAIL.one, L3.w, '2026-12-21T22:00:30.000Z');
    expect.soft(next.code, 'after 00:00 SAST a start sends a code').toMatch(/^\d{6}$/);
    expect.soft(next.tries.bodies, 'five tries are back').toEqual([WRONG(4), WRONG(3), WRONG(2), WRONG(1), LOCKED]);
    const nn = plainNote(next.w, MAIL.one);
    expect.soft([nn['locked_until'], nn['locks_day'], n(nn['locks_today'])], 'the new day\'s first lock: 15 minutes, count 1 for 22 Dec').toEqual(['2026-12-21T22:16:30.000Z', '2026-12-22', 1]);
    // A third lock at 23:55 SAST lasts 15 minutes, not 5.
    const e1 = lockRound(MAIL.two, world396(), UTC('20:00'));
    const e2 = lockRound(MAIL.two, e1.w, UTC('20:17'));
    const e3 = lockRound(MAIL.two, e2.w, UTC('21:54'));
    const ne = plainNote(e3.w, MAIL.two);
    expect.soft([ne['locked_until'], n(ne['locks_today'])], 'a third lock at 23:55 SAST lasts until 00:10 SAST (15 minutes)').toEqual(['2026-12-21T22:10:00.000Z', 3]);
    // Two confirms locking at once count one lock.
    const four = lockRound(MAIL.three, world396(), UTC('08:00'));
    const st4 = started(MAIL.three, world396(), UTC('08:00'));
    const tries4 = confirms(MAIL.three, [wrongOf(st4.code), wrongOf(st4.code), wrongOf(st4.code), wrongOf(st4.code)], st4.w, [UTC('08:01')]);
    const pair = confirmsAtOnce([{ email: MAIL.three, code: wrongOf(st4.code) }, { email: MAIL.three, code: wrongOf(st4.code) }], after(tries4, UTC('08:01')));
    const np = plainNote(after(pair, UTC('08:01')), MAIL.three);
    expect.soft(pair.bodies, `two at once on the fifth try: both locked (${JSON.stringify(pair.bodies)})`).toEqual([LOCKED, LOCKED]);
    expect.soft([Boolean(np['locked_until']), n(np['locks_today'])], 'two confirms locking at once count one lock').toEqual([true, 1]);
    expect.soft(n(plainNote(four.w, MAIL.three)['locks_today']), 'one at a time also counts one').toBe(1);
    // A confirm that read the ended second lock and resets after the third lock is set leaves the third lock and its count.
    const lock3 = tablesWith(L2.w, MAIL.one, (r) => ({ ...r, locked_until: { S: MIDNIGHT }, locks_today: { N: '3' }, tries: { N: '5' } }));
    const lateR = confirm({ email: MAIL.one, code: wrongOf(L2.code) }, { ...at(L2.w, UTC('08:34')), landBeforeOp: { op: 'UpdateItem', nth: 1, tables: lock3 } });
    const nl = plainNote(after(lateR, UTC('08:34')), MAIL.one);
    expect.soft([nl['locked_until'], n(nl['locks_today'])], `a late reset leaves the third lock and its count (${say(lateR)})`).toEqual([MIDNIGHT, 3]);
    // Another address is not affected.
    const other = started(MAIL.four, L3.w, UTC('09:00'));
    const otherC = confirm({ email: MAIL.four, code: other.code }, at(other.w, UTC('09:01')));
    expect.soft(otherC.status, `another address signs up while the first is locked until midnight (${say(otherC)})`).toBe(201);
    // A known address counts locks the same way.
    const k1 = lockRound(MAIL.knownBox, world396(), UTC('08:00'));
    const k2 = lockRound(MAIL.knownBox, k1.w, UTC('08:17'));
    const k3 = lockRound(MAIL.knownBox, k2.w, UTC('08:34'));
    expect.soft(plainNote(k1.w, MAIL.knownBox)['state'], 'the known address has a KNOWN note').toBe('KNOWN');
    expect.soft(k3.tries.bodies, 'a known address: the same answers').toEqual([WRONG(4), WRONG(3), WRONG(2), WRONG(1), LOCKED]);
    const nk = plainNote(k3.w, MAIL.knownBox);
    expect.soft([n(plainNote(k1.w, MAIL.knownBox)['locks_today']), nk['locked_until'], n(nk['locks_today'])], 'a known address: the third lock lasts until midnight').toEqual([1, MIDNIGHT, 3]);
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Every answer of both public routes carries Cache-Control no-store with today\'s Content-Type and CORS; IPv6 connections count per /64 (IPv4 counts and keys as on develop, ::ffff: mapped to its IPv4, a zone ignored, no address kept); the Postmark client in signUpStart waits 10 seconds', () => {
    once(); T(5);
    const w = world396();
    // (a) headers on every answer
    const st = started(MAIL.one, w, NOW);
    const runs: [string, Run][] = [
      ['start 202', st.run],
      ['start 400', start({ ...form(), extra: 1 }, w)],
      ['start 403', start(form({ check: 'fail' }), w)],
      ['start 404 (door closed)', start(form(), w, { SELF_SIGN_UP: undefined })],
      ['start 500', start(form(), { ...w, cognitoFail: ['AdminGetUser'] } as World)],
      ['confirm 404 (door closed)', confirm({ email: MAIL.one, code: st.code }, st.w, { SELF_SIGN_UP: undefined })],
      ['confirm 400 input', confirm({ email: MAIL.one, code: 'abc' }, st.w)],
      ['confirm 410', confirm({ email: MAIL.two, code: '123456' }, st.w)],
      ['confirm 400 wrong', confirm({ email: MAIL.one, code: wrongOf(st.code) }, st.w)],
      ['confirm 201', confirm({ email: MAIL.one, code: st.code }, st.w)],
    ];
    const locked = confirms(MAIL.one, Array(6).fill(wrongOf(st.code)), st.w, [later(60)]);
    runs.push(['confirm 429', locked]);
    const many = call(ROUTE.start, Array.from({ length: 11 }, () => ({ body: form() })), w);
    runs.push(['start 429 (connection count)', many]);
    const statusSeen = runs.map(([what, r]) => `${what}: ${r.status}`);
    expect.soft(statusSeen, 'each answer is the one named').toEqual(runs.map(([what]) => `${what}: ${/(\d{3})/.exec(what)![1]}`));
    for (const [what, r] of runs) for (const x of r.responses) expect.soft(x?.headers, `${what}: the headers`).toEqual(HEADERS);
    // (b) IPv6 per /64
    const NET = ['2001:db8::1', '2001:DB8::2', '2001:0db8:0000:0000:0000:0000:0000:0003', '2001:db8:0:0:ffff::9', '2001:db8::a:b', '2001:Db8:0::4',
      '2001:db8:0:0:1:2:3:4', '2001:0DB8:0:0:FFFF::10', '2001:db8::abcd:ef01', '2001:db8:0:0::5', '2001:db8::6'];
    const v6 = call(ROUTE.start, NET.map((ip) => ({ body: form(), ip })), w);
    expect.soft(v6.bodies.map((x) => x.status), `eleven starts from one /64: the eleventh is 429 (${JSON.stringify(v6.bodies.slice(-2))})`).toEqual([...Array(10).fill(202), 429]);
    expect.soft(v6.bodies[10]?.body, 'TOO_MANY').toEqual({ error: 'TOO_MANY' });
    const hour = NOW.slice(0, 13);
    const keyOf = (conn: string) => `SIGNUPIP#${sha(`${IP_SECRET}:${conn}`)}#${hour}`;
    const ipRows = (r: Run) => rowsOf(after(r, NOW)).filter((x) => String(x['pk']?.S ?? '').startsWith('SIGNUPIP#')).map((x) => [x['pk']?.S, n(x['n']?.N)]);
    expect.soft(ipRows(v6), 'one count row, keyed by the /64 written in full (2001:0db8:0000:0000::/64)').toEqual([[keyOf('2001:0db8:0000:0000::/64'), 10]]);
    const apart = call(ROUTE.start, [...NET.slice(0, 10), '2001:db8:0:1::1'].map((ip) => ({ body: form(), ip })), w);
    expect.soft(apart.bodies.map((x) => x.status), 'a different /64 counts apart').toEqual(Array(11).fill(202));
    const v4 = call(ROUTE.start, [...Array(10).fill('198.51.100.7'), '::ffff:198.51.100.7'].map((ip) => ({ body: form(), ip })), w);
    expect.soft(v4.bodies.map((x) => x.status), '::ffff:198.51.100.7 counts with 198.51.100.7').toEqual([...Array(10).fill(202), 429]);
    expect.soft(ipRows(v4), 'an IPv4 address\'s count row has the same key as on develop').toEqual([[keyOf('198.51.100.7'), 10]]);
    const zone = call(ROUTE.start, [...Array(10).fill('fe80::1%eth0'), 'fe80::1'].map((ip) => ({ body: form(), ip })), w);
    expect.soft(zone.bodies.map((x) => x.status), 'a zone suffix is ignored').toEqual([...Array(10).fill(202), 429]);
    for (const [what, r] of [['one /64', v6], ['two /64s', apart], ['IPv4 and mapped', v4], ['a zone', zone]] as const) {
      const kept = JSON.stringify({ tables: r.tables, logs: r.logs, responses: r.responses }).toLowerCase();
      for (const bit of ['2001:db8', '2001:0db8', '198.51.100.7', 'fe80', '::/64', 'eth0']) expect.soft(kept.includes(bit), `${what}: no row, log or answer holds "${bit}"`).toBe(false);
    }
    // (c) the Postmark client's wait
    const clients = st.run.calls.filter((c) => c.service === 'postmark-client');
    expect.soft(clients.map((c) => c.options?.timeout), 'signUpStart makes its Postmark client with a 10-second timeout').toEqual([10]);
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 Code only: on the pull request that brings the card in, nothing in infra/, talent-flow-infra/, lambda/selfSignUpCompany or the functions\' package files changed; the pins check passes (allow/nh-441.json); check-permissions.py --mode enforce passes and shows signUpStart\'s one secret read', () => {
    once(); T(6);
    const base = baseCommit();
    if (gitOk(base, 'pepla-web/e2e/acceptance/nh-441.spec.ts') && gitOk(base, 'lambda/shared/person-check.mjs') && /GetSecretValueCommand/.test(git('show', `${base}:lambda/shared/person-check.mjs`))) {
      test.info().annotations.push({ type: 'note', description: 'The card is on the base already: nothing to judge here.' });
      return;
    }
    const changed = git('diff', '--name-only', base, '--', 'infra', 'talent-flow-infra', 'lambda/selfSignUpCompany', 'lambda/signUpStart/package.json', 'lambda/signUpConfirm/package.json', 'lambda/package.json').trim();
    expect.soft(changed, 'no file in infra/, talent-flow-infra/, lambda/selfSignUpCompany or a package file changed').toBe('');
    let pins = '';
    try { pins = execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 }); } catch (e) {
      const err = e as { stdout?: string; stderr?: string };
      pins = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    }
    expect.soft(pins, 'the pins check passes').toMatch(/ok: every guarded change is declared exactly/);
    const mine = permissions(REPO, base);
    expect.soft(mine.status, `check-permissions.py --mode enforce passes:\n${mine.out.slice(-1200)}`).toBe(0);
    expect.soft(mine.out.split('\n').filter((l) => /^(MISSING|KEY MISSING)\b/i.test(l.trim()) && /signUp(Start|Confirm)/.test(l)), 'no missing or key-missing line for signUpStart or signUpConfirm').toEqual([]);
    // The secret read is there, from one call site in the shared person check (the line allow/nh-441.json declares).
    const reads = mine.out.split('\n').filter((l) => /secretsmanager:GetSecretValue/.test(l) && /\bsignUp(Start|Confirm)\b/.test(l)).map((l) => l.replace(/:\d+\)/, ')').replace(/\s+/g, ' ').trim());
    expect.soft(reads, 'signUpStart reads the person check secret from one call site in lambda/shared/person-check.mjs').toEqual([NH441_NEW_LINE]);
  });
});

// ---------------------------------------------------------------- AC-8 (the one dev test)

test('AC-8 @pepla-dev The real public routes carry Cache-Control no-store, and count-first works on the real table: a fresh blackhole start, then a wrong code answers 4 left and a second wrong code 3 left; no real person check is called', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: the other criteria hold the rest before merge.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(4 * 60_000);
  const envText = readFileSync(join(__dirname, '..', '..', 'src', 'environments', 'environment.ts'), 'utf8');
  const apiUrl = /employeesApiUrl\s*:\s*['"]([^'"]+)['"]/.exec(envText)?.[1]?.replace(/\/+$/, '');
  expect(apiUrl, 'environment.ts names employeesApiUrl').toBeTruthy();
  const post = async (path: string, data: unknown) => {
    const r = await page.request.fetch(`${apiUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, data });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text, cache: r.headers()['cache-control'] ?? '' };
  };
  const fresh = `e2e.run-nh441-${Date.now()}@blackhole.postmarkapp.com`;
  const s = await post('/v1/sign-up/start', { companyName: 'E2E Sign-up Test Co', country: 'ZA', name: 'Ella Test', email: fresh, terms: true, check: 'test-pass' });
  expect.soft([s.status, s.body?.status], `a fresh address: 202 sent (${s.text.slice(0, 300)})`).toEqual([202, 'sent']);
  expect.soft(s.cache, 'the start answer carries Cache-Control: no-store').toBe('no-store');
  const real = String(s.body?.code ?? '');
  expect.soft(real, 'with the dev code').toMatch(/^\d{6}$/);
  const wrong = real === '000000' ? '111111' : '000000';
  const w1 = await post('/v1/sign-up/confirm', { email: fresh, code: wrong });
  expect.soft([w1.status, w1.body], `a wrong code: 4 left (${w1.text.slice(0, 300)})`).toEqual([400, { status: 'wrong', triesLeft: 4 }]);
  expect.soft(w1.cache, 'the confirm answer carries Cache-Control: no-store').toBe('no-store');
  const w2 = await post('/v1/sign-up/confirm', { email: fresh, code: wrong });
  expect.soft([w2.status, w2.body], `a second wrong code: 3 left (${w2.text.slice(0, 300)})`).toEqual([400, { status: 'wrong', triesLeft: 3 }]);
  const refused = await post('/v1/sign-up/start', { companyName: 'E2E Sign-up Test Co', country: 'ZA', name: 'Ella Test', email: fresh, terms: true, check: 'fail' });
  expect.soft([refused.status, refused.cache], 'a refusal carries it too').toEqual([403, 'no-store']);
});
