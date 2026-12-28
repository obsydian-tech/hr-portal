import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { asNh403Invitation } from './support/nh-403-older/invitation'; // child lock nh-403.1
import { runPinsCheck } from './support/nh-413/pins-check';
import { runSeedAt } from './support/nh-396-cap/seed-at';
import { devEnv } from './support/ten-02/dev';
import {
  A as SEED_A, B as SEED_B, C as SEED_C, TENANTS as SEED_TENANTS, clone, employeesOf, login, memberRows, runLoader, runSeed, subOf, tenantOfRow, tenantRows,
} from './support/nh-389/world';
import {
  A, B, CREATE_FN, DAY, HELPER, L, LB, LIMIT, LIMIT_ANSWER, MODULES_FN, NAME, PAUSED_ANSWER, PROD_TENANTS, REPO, RESEND_FN, SCRIPT, TENANTS,
  WRITE_OP, after, awsCalls, bodyOf, card, cardIn, cognitoCalls, companyEvent, countOf, countersIn, counter, createEvent, employee, events, historyIn, logLines, mails,
  modulesEvent, person, resendEvent, run, rows, say, script, statusOf, world, type Call, type Run, type Who, type World,
} from './support/nh-396-cap/world';

/**
 * NH-396 (MT-10) step B, lock nh-396-cap: the invitation limit (20 a day) of a company Naleko has not met, the "my company" flag and the
 * guided lift script. Spec: onboarding-cards/specs/NH-396.md, section "Step B (lock nh-396-cap)", AC-B1 to AC-B10 (spec check passed after
 * round 2). Contract the tests pin beyond the spec's words: cards/nh-396-cap.md (T-396B.x).
 *
 * AC-B1 to AC-B7 and AC-B9 run the real code (createEmployee, resendInvite, getCompanyModules, scripts/tenancy/lift-invite-limit.mjs) once
 * per call in a fresh Node process against a fake AWS (support/nh-396-cap/world.ts). AC-B8 reads the Terraform and the declaration and, on
 * the pull request that brings the card in, runs the pins and permission checks. AC-B10's seed check runs scripts/ci/seed-dev.py and the
 * logins loader against NH-389's fake boto3. Nothing reaches AWS, Postmark or any AI. They run once, at 1280, before merge.
 * AC-B10 @pepla-dev is the one dev test of step B (the real UpdateItem grant, the encrypted table and the seeded card).
 * Every company, person and address is invented test data. No user-facing words are tested beyond the spec's codes and W-396.16.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers or reads files.');
const T = (n = 3) => test.setTimeout(n * 60_000);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

/** The slot: an UpdateItem on the company list's TENANT#<id> / INVITES#<day> row. */
const isSlot = (c: Call) => c.service === 'dynamodb' && c.op === 'UpdateItem' && c.input?.TableName === TENANTS && /^INVITES#/.test(String(c.input?.Key?.sk?.S ?? ''));
const statuses = (r: Run) => r.responses.map(statusOf);
const creates = (who: Who, from: number, count: number, o: Parameters<typeof createEvent>[2] = {}) => Array.from({ length: count }, (_x, i) => createEvent(who, person(from + i), o));
const resends = (who: Who, ids: string[], o: Parameters<typeof resendEvent>[2] = {}) => ids.map((id) => resendEvent(who, id, o));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** A refused invitation did nothing: every table and the pool as before, no other write than a refused slot, no pool call, email or event. */
function nothingDone(what: string, r: Run, before: World): void {
  expect.soft(r.error, `${what}: the handler did not throw (${r.error?.message})`).toBeUndefined();
  expect.soft(same(r.tables, before.tables), `${what}: every table is as before (no employee row, no invite row, no count)`).toBe(true);
  expect.soft(same(r.cognito?.users ?? [], before.cognito?.users ?? []), `${what}: the pool is as before`).toBe(true);
  expect.soft(r.calls.filter((c) => c.service === 'dynamodb' && WRITE_OP.test(c.op ?? '') && !isSlot(c)).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what}: no write but the refused count`).toEqual([]);
  expect.soft(cognitoCalls(r.calls).map((c) => c.op), `${what}: no Cognito call`).toEqual([]);
  expect.soft(mails(r.calls).length, `${what}: no email`).toBe(0);
  expect.soft(events(r.calls).map((c) => `${c.service} ${c.op ?? ''}`), `${what}: no event, workflow or message`).toEqual([]);
}
const refusedFull = (what: string, res: any, r: Run) => expect.soft([statusOf(res), bodyOf(res)], `${what}: 429 INVITE_LIMIT (${say(res, r)})`).toEqual([429, LIMIT_ANSWER]);
/** Employees of company L waiting for their first sign-in, so resend has someone to send to. */
const EMP_L = [1, 2, 3, 4].map((i) => employee(`emp-0396-l-${i}`, L, `ayanda.resend${i}@kestrel-nh396.example`));
const EMP_LB = [employee('emp-0396-lb-1', LB, 'nomsa.dube@umoya-nh396.example')];
const EMP_A = [employee('emp-0396-a-1', A, 'kagiso.molefe@sunbird-nh396.example')];
const EMP_B = [employee('emp-0396-b-1', B, 'zanele.nkosi@baobab-nh396.example')];
const ALL_EMP = [...EMP_L, ...EMP_LB, ...EMP_A, ...EMP_B];

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 });
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
function atBase(base: string, path: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:${path}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}
/** The pull request that brings step B in: the base has no lambda/shared/invite-limit.mjs, this tree has it. */
const landing = (base: string): boolean => !atBase(base, 'lambda/shared/invite-limit.mjs') && existsSync(HELPER);
/** The base's lambda/ folder (the code as it was before this change), unpacked in a temporary folder. */
function baseLambda(base: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nh-396-cap-base-'));
  execFileSync('sh', ['-c', `git archive ${base} lambda/shared lambda/createEmployee lambda/resendInvite lambda/getCompanyModules | tar -x -C "${dir}"`], { cwd: REPO, stdio: 'pipe', maxBuffer: 256 * 1024 * 1024 });
  return join(dir, 'lambda');
}
/** Random parts of an answer, a row or an email (ids, tokens, hashes) replaced, so two runs of the same requests can be compared. */
const masked = (x: unknown): string => JSON.stringify(x)
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
  .replace(/\b[0-9a-f]{64}\b/g, '<hash>')
  .replace(/[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, '<token>')
  .replace(/\b[0-9A-HJKMNP-TV-Z]{26}\b/g, '<ulid>');
/** Child lock nh-396-cap.2 (NH-489): how a stored request key is spelled after its company is nh-489.spec.ts AC-8's. Nothing else is left out. */
const keySpellingAside = (t: Run['tables']): Run['tables'] => ({
  ...t, 'naleko-idempotency-keys': (t['naleko-idempotency-keys'] ?? []).map((r) => ({ ...r, idempotencyKey: { S: String(r['idempotencyKey']?.S).replace(/^(TENANT#[^#]+#).+$/, '$1<key>') } })),
});

test.describe('NH-396 step B · invitation limit for a company Naleko has not met (server)', () => {
  // ================================================================================================================ AC-B1
  test('AC-B1 Limit counts: with invite_limit 20, twenty invitations in one South Africa day (registers and resends mixed) succeed; the 21st of either is 429 INVITE_LIMIT with no employee row, Cognito call, invite row, event or email; the next South Africa day starts at 0; the limit is the card\'s own number', () => {
    once(); T(8);
    const w0 = world({ employees: ALL_EMP });
    const ids = EMP_L.map((e) => e['employee_id']!.S as string);
    // 12 registrations, then 8 resends (two per waiting employee): 20.
    const r1 = run(CREATE_FN, creates('hrL', 1, 12), w0);
    expect(statuses(r1), `twelve registrations answer 201 (${say(r1.response, r1)})`).toEqual(Array(12).fill(201));
    expect.soft(mails(r1.calls).length, 'twelve invitation emails').toBe(12);
    const r2 = run(RESEND_FN, resends('hrL', [...ids, ...ids]), after(r1, w0));
    expect(statuses(r2), `eight resends answer 200 (${say(r2.response, r2)})`).toEqual(Array(8).fill(200));
    expect.soft(mails(r2.calls).length, 'eight invitation emails').toBe(8);
    expect(countOf(r2.tables, L, DAY), 'the day\'s count is 20 (TENANT#<L> / INVITES#2026-12-21)').toBe(20);
    const mine = countersIn(r2.tables).filter((c) => c['pk'] === `TENANT#${L}`);
    expect.soft(mine.map((c) => c['sk']), 'one count row for the day, keyed by the South Africa day').toEqual([`INVITES#${DAY}`]);
    expect.soft(mine[0]?.['tenant_id'], 'the count row carries tenant_id, the caller\'s company (tenancy rule: stampTenant on every row written)').toBe(L);
    const exp = Number(mine[0]?.['expires_at']);
    const now = Date.parse('2026-12-21T08:00:00.000Z') / 1000;
    expect.soft(Number.isInteger(exp) && exp >= now + 86400 && exp <= now + 3 * 86400, `expires_at is a number about two days on (${mine[0]?.['expires_at']})`).toBe(true);
    const raw = (r2.tables[TENANTS] ?? []).find((x: any) => x?.pk?.S === `TENANT#${L}` && x?.sk?.S === `INVITES#${DAY}`) as any;
    expect.soft(Object.keys(raw?.expires_at ?? {}), 'expires_at is stored as a DynamoDB Number (N), or the table\'s TTL never removes the row').toEqual(['N']);
    expect.soft(Object.keys(raw?.n ?? {}), 'n is stored as a DynamoDB Number (N)').toEqual(['N']);
    // The 21st, as a registration and as a resend, and three more in one warm process.
    const full = after(r2, w0);
    const r3 = run(CREATE_FN, createEvent('hrL', person(21)), full);
    refusedFull('the 21st registration', r3.response, r3);
    nothingDone('the 21st registration', r3, full);
    const r4 = run(RESEND_FN, resendEvent('hrL', ids[0]!), full);
    refusedFull('the 21st as a resend', r4.response, r4);
    nothingDone('the 21st as a resend', r4, full);
    const r5 = run(CREATE_FN, [...creates('hrL', 22, 2)], full);
    expect.soft(r5.responses.map((x) => [statusOf(x), bodyOf(x)]), 'more registrations the same day: 429 each').toEqual(Array(2).fill([429, LIMIT_ANSWER]));
    nothingDone('more registrations the same day', r5, full);
    const r6 = run(RESEND_FN, resends('hrL', [ids[1]!, ids[2]!]), full);
    expect.soft(r6.responses.map((x) => [statusOf(x), bodyOf(x)]), 'more resends the same day: 429 each').toEqual(Array(2).fill([429, LIMIT_ANSWER]));
    nothingDone('more resends the same day', r6, full);
    // Two requests at the same moment at 19: another request takes the 20th slot between this one's card read and its count write
    // (raceBeforeWrite; the slot is the first write to the company list, AC-B3). The count is one conditional write, so this one is
    // refused and the 21st invitation is never sent. A read-then-write count would answer 201 with the count at 21.
    for (const [what, fn, ev] of [['a registration', CREATE_FN, createEvent('hrL', person(701))], ['a resend', RESEND_FN, resendEvent('hrL', ids[0]!)]] as const) {
      const rw: World = { ...world({ rows: [counter(L, DAY, 19)], employees: ALL_EMP }), raceBeforeWrite: { table: TENANTS, match: { pk: { S: `TENANT#${L}` }, sk: { S: `INVITES#${DAY}` } }, replace: counter(L, DAY, 20) } };
      const x = run(fn, ev, rw);
      expect.soft([statusOf(x.response), bodyOf(x.response)], `${what} at 19 while another takes the 20th slot: 429 INVITE_LIMIT (${say(x.response, x)})`).toEqual([429, LIMIT_ANSWER]);
      expect.soft(countOf(x.tables, L, DAY), `${what} at 19 while another takes the 20th slot: the count stays 20`).toBe(20);
      expect.soft(x.calls.filter((c) => c.service === 'dynamodb' && WRITE_OP.test(c.op ?? '') && !isSlot(c)).map((c) => `${c.op} ${c.input?.TableName ?? ''}`), `${what} in the race: no write but the refused count`).toEqual([]);
      expect.soft([cognitoCalls(x.calls).length, mails(x.calls).length], `${what} in the race: no Cognito call, no email`).toEqual([0, 0]);
    }
    // 23:59 in South Africa is still the same day; 00:30 the next day (22:30 UTC, still 21 Dec in UTC) starts at 0.
    const late = run(CREATE_FN, [createEvent('hrL', person(24), { at: '2026-12-21T21:59:00.000Z' })], full);
    refusedFull('at 23:59 South Africa time', late.response, late);
    nothingDone('at 23:59 South Africa time', late, full);
    const next = run(CREATE_FN, [createEvent('hrL', person(25), { at: '2026-12-21T22:30:00.000Z' })], full);
    expect(statusOf(next.response), `00:30 South Africa time the next day: 201 (${say(next.response, next)})`).toBe(201);
    expect.soft(countOf(next.tables, L, '2026-12-22'), 'the new day\'s count is 1').toBe(1);
    expect.soft(countOf(next.tables, L, DAY), 'the old day\'s count stays 20').toBe(20);
    const nextResend = run(RESEND_FN, [resendEvent('hrL', ids[0]!, { at: '2026-12-21T22:31:00.000Z' })], after(next, full));
    expect.soft(statusOf(nextResend.response), 'a resend the next day: 200').toBe(200);
    expect.soft(countOf(nextResend.tables, L, '2026-12-22'), 'and the new day\'s count is 2').toBe(2);
    // The limit is the card's number, not a fixed 20.
    const w2 = world({ cards: [card(L, { limit: LIMIT }), card(LB, { limit: 2 }), card(A), card(B)], employees: ALL_EMP });
    const small = run(CREATE_FN, creates('hrLB', 31, 3), w2);
    expect.soft(small.responses.map((x) => [statusOf(x), bodyOf(x)]), 'a card with invite_limit 2: two 201, then 429 INVITE_LIMIT')
      .toEqual([[201, expect.anything()], [201, expect.anything()], [429, LIMIT_ANSWER]]);
    expect.soft(countOf(small.tables, LB, DAY), 'its count stops at 2').toBe(2);
  });

  // ================================================================================================================ AC-B2
  test('AC-B2 No limit: a card with no invite_limit (every company today, a lifted one too) is never refused and no count row is written, while a limited company at its limit is', () => {
    once(); T(6);
    const w = world({ rows: [counter(L, DAY, 20)], employees: ALL_EMP });
    // Control: in the same world company L (limited, at its limit) is refused, so the limit is working while A is not refused.
    const control = run(CREATE_FN, createEvent('hrL', person(100)), w);
    refusedFull('control: company L at its limit', control.response, control);
    const r1 = run(CREATE_FN, creates('hrA', 101, 22), w);
    expect(statuses(r1), `22 registrations of a company with no limit: 201 each (${say(r1.response, r1)})`).toEqual(Array(22).fill(201));
    const r2 = run(RESEND_FN, resends('hrA', Array(3).fill('emp-0396-a-1')), after(r1, w));
    expect(statuses(r2), `three resends: 200 each (${say(r2.response, r2)})`).toEqual(Array(3).fill(200));
    for (const [what, r] of [['registrations', r1], ['resends', r2]] as const) {
      expect.soft(countersIn(r.tables).filter((c) => c['pk'] === `TENANT#${A}`), `${what}: no count row for the company`).toEqual([]);
      expect.soft(r.calls.filter((c) => c.service === 'dynamodb' && c.op === 'UpdateItem' && c.input?.TableName === TENANTS).length, `${what}: no UpdateItem on the company list`).toBe(0);
    }
    // A card whose limit was lifted (met_at set, no invite_limit) with an old full count of the day: not refused, the old row untouched.
    const lifted = world({ cards: [card(L, { extra: { met_at: { S: '2026-12-21T07:00:00.000Z' } } }), card(LB, { limit: LIMIT }), card(A), card(B)], rows: [counter(L, DAY, 20)], employees: ALL_EMP });
    const r3 = run(CREATE_FN, creates('hrL', 131, 2), lifted);
    expect.soft(statuses(r3), 'a lifted company: 201').toEqual([201, 201]);
    const r4 = run(RESEND_FN, resendEvent('hrL', 'emp-0396-l-1'), lifted);
    expect.soft(statusOf(r4.response), 'and its resend: 200').toBe(200);
    for (const r of [r3, r4]) expect.soft(countOf(r.tables, L, DAY), 'the old count row is not touched').toBe(20);
  });

  // ================================================================================================================ AC-B3
  test('AC-B3 Order: the slot is taken after requireTenant, refuseWhilePaused and the input checks and before any other write, Cognito call or email; a paused company gets "Company paused" and takes no slot; a replayed Idempotency-Key takes no second slot', () => {
    once(); T(6);
    const fullW = world({ rows: [counter(L, DAY, 20)], employees: ALL_EMP });
    const halfW = world({ rows: [counter(L, DAY, 5)], employees: ALL_EMP });
    // Paused: "Company paused", never INVITE_LIMIT, and no slot.
    for (const [what, w] of [['at the limit', fullW], ['under the limit', halfW]] as const) {
      const c = run(CREATE_FN, createEvent('hrL', person(201), { paused: true }), w);
      expect.soft([statusOf(c.response), bodyOf(c.response)], `paused, ${what}: register is 403 Company paused`).toEqual([403, PAUSED_ANSWER]);
      const r = run(RESEND_FN, resendEvent('hrL', 'emp-0396-l-1', { paused: true }), w);
      expect.soft([statusOf(r.response), bodyOf(r.response)], `paused, ${what}: resend is 403 Company paused`).toEqual([403, PAUSED_ANSWER]);
      for (const x of [c, r]) {
        expect.soft(awsCalls(x.calls).map((k) => `${k.service} ${k.op ?? ''}`), `paused, ${what}: no AWS call`).toEqual([]);
        expect.soft(same(x.tables, w.tables), `paused, ${what}: nothing changed`).toBe(true);
      }
    }
    // Input checks first: a bad body or a caller who is not HR is answered as today, takes no slot, even at the limit.
    const bad: [string, unknown][] = [
      ['an address that is not an email', { ...person(202), email: 'not-an-email' }], ['no first name', { ...person(203), first_name: '' }],
      ['a body that is not JSON', '{"first_name": '], ['a list', [person(204)]],
    ];
    for (const [what, body] of bad) {
      for (const [where, w] of [['at the limit', fullW], ['under the limit', halfW]] as const) {
        const r = run(CREATE_FN, createEvent('hrL', body), w);
        expect.soft(statusOf(r.response), `${what}, ${where}: 400 (${say(r.response, r)})`).toBe(400);
        expect.soft(r.calls.filter(isSlot).length, `${what}, ${where}: no slot taken`).toBe(0);
        expect.soft(same(r.tables, w.tables), `${what}, ${where}: nothing changed`).toBe(true);
      }
    }
    for (const [where, w] of [['at the limit', fullW], ['under the limit', halfW]] as const) {
      const c = run(CREATE_FN, createEvent('hrL', person(205), { groups: ['employee'] }), w);
      const r = run(RESEND_FN, resendEvent('hrL', 'emp-0396-l-1', { groups: ['manager'] }), w);
      for (const [what, x] of [['register by a non-HR caller', c], ['resend by a non-HR caller', r]] as const) {
        expect.soft(statusOf(x.response), `${what}, ${where}: 403`).toBe(403);
        expect.soft(x.calls.filter(isSlot).length, `${what}, ${where}: no slot taken`).toBe(0);
        expect.soft(countOf(x.tables, L, DAY), `${what}, ${where}: the count is as before`).toBe(countOf(w.tables, L, DAY));
      }
    }
    // Resend of an employee of another company, or of none: 404 as today and no slot (the slot comes after ownsRow).
    for (const id of ['emp-0396-b-1', 'emp-0396-none']) {
      const r = run(RESEND_FN, resendEvent('hrL', id), halfW);
      expect.soft(statusOf(r.response), `resend of ${id} by company L: 404`).toBe(404);
      expect.soft(countOf(r.tables, L, DAY), `resend of ${id}: the count stays 5`).toBe(5);
    }
    // Before any other write, Cognito call or email: the slot is the first write of the run, and every pool call, employee or invite
    // write, event and email comes after it.
    const order = (what: string, r: Run) => {
      const at = r.calls.findIndex(isSlot);
      expect(at, `${what}: a slot was taken (${say(r.response, r)})`).toBeGreaterThanOrEqual(0);
      const firstWrite = r.calls.findIndex((c) => c.service === 'dynamodb' && WRITE_OP.test(c.op ?? '') && c.input?.TableName !== 'naleko-idempotency-keys');
      expect.soft(firstWrite, `${what}: the slot is the first write`).toBe(at);
      const later = r.calls.map((c, i) => ({ c, i })).filter(({ c }) => c.service === 'cognito' || c.service === 'postmark' || c.service === 'events' || c.service === 'sfn' || c.service === 'kms');
      expect.soft(later.filter(({ i }) => i < at).map(({ c }) => `${c.service} ${c.op ?? ''}`), `${what}: no Cognito call, email, event or KMS call before the slot`).toEqual([]);
      expect.soft(countOf(r.tables, L, DAY), `${what}: the count is 6`).toBe(6);
    };
    order('register', run(CREATE_FN, createEvent('hrL', person(206)), halfW));
    order('resend', run(RESEND_FN, resendEvent('hrL', 'emp-0396-l-2'), halfW));
    // A replay with the same Idempotency-Key: the saved answer, no second slot (in one warm process, and in a new one).
    const key = 'f0e10396-0000-4000-8000-000000000001';
    const twice = run(CREATE_FN, [createEvent('hrL', person(207), { key }), createEvent('hrL', person(207), { key })], halfW);
    expect(statuses(twice), `the request and its replay: 201 both (${say(twice.response, twice)})`).toEqual([201, 201]);
    expect.soft(twice.responses[1]?.body, 'the replay is the saved answer').toBe(twice.responses[0]?.body);
    expect.soft(countOf(twice.tables, L, DAY), 'one slot for the two').toBe(6);
    const third = run(CREATE_FN, createEvent('hrL', person(207), { key }), after(twice, halfW));
    expect.soft([statusOf(third.response), third.response?.body], 'a replay in a new process: the saved answer').toEqual([201, twice.responses[0]?.body]);
    expect.soft(countOf(third.tables, L, DAY), 'still one slot').toBe(6);
    expect.soft(cognitoCalls(third.calls).length + mails(third.calls).length, 'the replay calls neither Cognito nor Postmark').toBe(0);
  });

  // ================================================================================================================ AC-B4
  test('AC-B4 Fails closed: when the card cannot be read, register answers today\'s general failure (500) and resend its (502 failed); nothing is written or sent; a log line names the company and no line holds an email or a name', () => {
    once(); T(4);
    const FAIL = { service: 'dynamodb', ops: ['GetItem'], table: TENANTS, pk: 'TENANT#', message: 'fake: the company list is not answering' };
    for (const [who, company] of [['hrL', L], ['hrA', A]] as const) {
      const w: World = { ...world({ rows: [counter(L, DAY, 5)], employees: ALL_EMP }), fail: FAIL };
      const body = person(301, 'thembeka-nh396.example');
      const c = run(CREATE_FN, createEvent(who, { ...body, first_name: 'Thembeka', last_name: 'Ngcobo' }), w);
      expect.soft(statusOf(c.response), `register, company ${company === L ? 'L (limited)' : 'A (no limit)'}: 500 (${say(c.response, c)})`).toBe(500);
      const empId = company === L ? 'emp-0396-l-1' : 'emp-0396-a-1';
      const r = run(RESEND_FN, resendEvent(who, empId), w);
      expect.soft([statusOf(r.response), bodyOf(r.response)], `resend, company ${company === L ? 'L' : 'A'}: 502 { status: "failed" } (${say(r.response, r)})`).toEqual([502, { status: 'failed' }]);
      for (const [what, x] of [['register', c], ['resend', r]] as const) {
        expect.soft(x.calls.filter((k) => k.service === 'dynamodb' && WRITE_OP.test(k.op ?? '')).map((k) => `${k.op} ${k.input?.TableName}`), `${what}: no write`).toEqual([]);
        expect.soft(cognitoCalls(x.calls).map((k) => k.op), `${what}: no Cognito call`).toEqual([]);
        expect.soft(mails(x.calls).length, `${what}: no email`).toBe(0);
        expect.soft(events(x.calls).length, `${what}: no event or workflow`).toBe(0);
        expect.soft(same(x.tables, w.tables), `${what}: nothing changed`).toBe(true);
        const logs = logLines(x.calls);
        expect.soft(logs.some((l) => l.includes(company)), `${what}: a log line names the company (${logs.join(' | ').slice(0, 600)})`).toBe(true);
        expect.soft(logs.filter((l) => EMAIL.test(l) || /Thembeka|Ngcobo|Ayanda|Zulu/.test(l)), `${what}: no log line holds an email or a name`).toEqual([]);
      }
    }
  });

  // ================================================================================================================ AC-B5
  test('AC-B5 Company B walk: one company\'s invitations never count against another\'s limit; the count row is always the signed-in caller\'s company, whatever the body, query or headers say', () => {
    once(); T(6);
    const w = world({ rows: [counter(L, DAY, 19)], employees: ALL_EMP });
    const b1 = run(CREATE_FN, creates('hrLB', 501, 3), w);
    expect(statuses(b1), 'company LB registers three: 201').toEqual([201, 201, 201]);
    expect.soft([countOf(b1.tables, L, DAY), countOf(b1.tables, LB, DAY)], 'LB counts 3; L stays 19').toEqual([19, 3]);
    const a1 = run(CREATE_FN, creates('hrA', 511, 2), after(b1, w));
    expect.soft(statuses(a1), 'company A (no limit) registers: 201').toEqual([201, 201]);
    expect.soft([countOf(a1.tables, L, DAY), countOf(a1.tables, LB, DAY)], 'A counts against nobody').toEqual([19, 3]);
    const l1 = run(CREATE_FN, createEvent('hrL', person(521)), after(a1, w));
    expect.soft(statusOf(l1.response), 'L\'s 20th: 201').toBe(201);
    const fullW = after(l1, w);
    expect.soft([countOf(fullW.tables, L, DAY), countOf(fullW.tables, LB, DAY)], 'L 20, LB 3').toEqual([20, 3]);
    // L is full: L is refused, LB and A are not.
    const l2 = run(CREATE_FN, createEvent('hrL', person(522)), fullW);
    refusedFull('L\'s 21st', l2.response, l2);
    const b2 = run(RESEND_FN, resendEvent('hrLB', 'emp-0396-lb-1'), fullW);
    expect.soft(statusOf(b2.response), 'LB is not refused while L is full').toBe(200);
    expect.soft([countOf(b2.tables, L, DAY), countOf(b2.tables, LB, DAY)], 'LB counts 4; L stays 20').toEqual([20, 4]);
    const a2 = run(RESEND_FN, resendEvent('hrA', 'emp-0396-a-1'), fullW);
    expect.soft(statusOf(a2.response), 'A is not refused while L is full').toBe(200);
    // A request that names another company in the body, the query or a header: the count is still the caller's.
    const lie = { headers: { 'x-tenant-id': LB, tenant_id: LB }, query: { tenant_id: LB, tenantId: LB } };
    const l3 = run(CREATE_FN, createEvent('hrL', { ...person(523), tenant_id: LB, tenantId: LB, company: LB }, lie), fullW);
    expect.soft(statusOf(l3.response) === 429 || statusOf(l3.response) === 400, `L naming LB in the request is not let through (${say(l3.response, l3)})`).toBe(true);
    expect.soft([countOf(l3.tables, L, DAY), countOf(l3.tables, LB, DAY)], 'and no count moves').toEqual([20, 3]);
    const l4 = run(RESEND_FN, resendEvent('hrL', 'emp-0396-l-1', lie), fullW);
    refusedFull('L\'s resend naming LB', l4.response, l4);
    const b3 = run(CREATE_FN, createEvent('hrLB', { ...person(524), tenant_id: L }, { headers: { 'x-tenant-id': L }, query: { tenant_id: L } }), fullW);
    expect.soft(statusOf(b3.response) === 201 || statusOf(b3.response) === 400, `LB naming L in the request (${say(b3.response, b3)})`).toBe(true);
    expect.soft(countOf(b3.tables, L, DAY), 'L\'s count never moves for LB').toBe(20);
    // Resend of another company's employee: 404 and no count moves for either.
    const x1 = run(RESEND_FN, resendEvent('hrLB', 'emp-0396-l-1'), fullW);
    expect.soft(statusOf(x1.response), 'LB resending L\'s employee: 404').toBe(404);
    expect.soft([countOf(x1.tables, L, DAY), countOf(x1.tables, LB, DAY)], 'no count moves').toEqual([20, 3]);
    // Every count row written in this test is keyed by the caller's company.
    for (const r of [b1, a1, l1, b2, a2, l3, b3]) {
      const slots = r.calls.filter(isSlot).map((c) => String(c.input?.Key?.pk?.S));
      expect.soft(slots.every((pk) => pk === `TENANT#${L}` || pk === `TENANT#${LB}`), `count rows only for the limited companies (${slots.join(', ')})`).toBe(true);
    }
    expect.soft(a1.calls.filter(isSlot).length + a2.calls.filter(isSlot).length, 'company A (no limit) takes no slot').toBe(0);
    expect.soft(b1.calls.filter(isSlot).every((c) => c.input?.Key?.pk?.S === `TENANT#${LB}`) && b3.calls.filter(isSlot).every((c) => c.input?.Key?.pk?.S === `TENANT#${LB}`), 'LB\'s slots are on LB').toBe(true);
    expect.soft(l1.calls.filter(isSlot).every((c) => c.input?.Key?.pk?.S === `TENANT#${L}`) && l3.calls.filter(isSlot).every((c) => c.input?.Key?.pk?.S === `TENANT#${L}`), 'L\'s slots are on L').toBe(true);
  });

  // ================================================================================================================ AC-B6
  const DEV = '424556617428';
  const PROD = '937137806477';
  const OPERATOR = `arn:aws:sts::${DEV}:assumed-role/naleko-operator/nh396-operator`;
  const sts = (account = DEV, arn = OPERATOR) => ({ Account: account, Arn: arn, UserId: 'AROANH396:operator' });
  const CREATED = (id: string) => ({ pk: { S: `TENANT#${id}` }, sk: { S: 'HISTORY#2026-12-01T08:00:00.000Z#01JCREATED0000000000000396' }, tenant_id: { S: id }, kind: { S: 'CREATED' }, how: { S: 'self-sign-up' }, at: { S: '2026-12-01T08:00:00.000Z' } });
  /** The company list the script runs on (in `table`): L limited and at its day's limit, A with no limit. Plus everything a handler needs. */
  function liftWorld(table = TENANTS, account = DEV, arn = OPERATOR): World {
    const w = world({ rows: [counter(L, DAY, 20), CREATED(L)], employees: ALL_EMP });
    const companyRows = w.tables[TENANTS]!;
    w.tables[TENANTS] = table === TENANTS ? companyRows : [];
    w.tables[PROD_TENANTS] = table === PROD_TENANTS ? companyRows : [];
    return { ...w, sts: sts(account, arn) };
  }
  const liftArgs = (tenant = L, env = 'dev', ...more: string[]) => ['--env', env, '--tenant', tenant, ...more];
  const sayScript = (r: { code: number; out: string }) => `exit ${r.code}: ${r.out.slice(-700)}`;
  const writesOf = (calls: Call[]) => calls.filter((c) => c.service === 'dynamodb' && (WRITE_OP.test(c.op ?? '') || /^Delete/.test(c.op ?? '')));

  test('AC-B6 Lift script: a dry run writes nothing; --apply and "yes" remove invite_limit, set met_at and write one LIMIT_LIFTED history row in one transaction, then the 21st invitation succeeds; unknown company, no limit, wrong account, any answer but "yes" (prod: and "prod") write nothing; no delete; no output line holds an email', () => {
    once(); T(8);
    expect(existsSync(SCRIPT), 'scripts/tenancy/lift-invite-limit.mjs exists').toBe(true);
    const before = liftWorld();
    const dry = script(liftArgs(), before);
    expect.soft(dry.code, `the dry run ends well (${sayScript(dry)})`).toBe(0);
    expect.soft(dry.lines.some((l) => l === `Company: ${NAME[L]}`), 'the dry run shows "Company: <name>" (W-396.16)').toBe(true);
    expect.soft(dry.lines.some((l) => /^Met on: \S/.test(l)), 'and "Met on: <date>" (W-396.16)').toBe(true);
    expect.soft(dry.calls.filter((c) => c.service === 'sts').length, 'the account is asked').toBeGreaterThanOrEqual(1);
    expect.soft(writesOf(dry.calls).map((c) => c.op), 'the dry run makes no write').toEqual([]);
    expect.soft(same(dry.tables, before.tables), 'the dry run changes nothing').toBe(true);

    const started = Date.now();
    const done = script(liftArgs(L, 'dev', '--apply'), before, 'yes\n');
    expect(done.code, `--apply with "yes" ends well (${sayScript(done)})`).toBe(0);
    expect.soft(done.out.includes('Go ahead? (yes/no)'), 'it asks "Go ahead? (yes/no)" (W-396.16)').toBe(true);
    expect.soft(done.lines[done.lines.length - 1], 'it ends with "Done. No daily limit for <name>." (W-396.16)').toBe(`Done. No daily limit for ${NAME[L]}.`);
    const was = cardIn(before.tables, L)!;
    const now = cardIn(done.tables, L)!;
    expect.soft(now['invite_limit'], 'invite_limit is gone').toBeUndefined();
    const met = Date.parse(String(now['met_at']));
    expect.soft(typeof now['met_at'] === 'string' && met >= started - 60_000 && met <= Date.now() + 60_000, `met_at is the time of the run (${now['met_at']})`).toBe(true);
    const rest = (c: Record<string, any>) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'invite_limit' && k !== 'met_at'));
    expect.soft(rest(now), 'nothing else on the card changes (modules included)').toEqual(rest(was));
    const added = historyIn(done.tables, L).filter((h) => !historyIn(before.tables, L).some((o) => o['sk'] === h['sk']));
    expect(added.length, 'one new history row').toBe(1);
    expect.soft(added[0]!['kind'], 'kind LIMIT_LIFTED').toBe('LIMIT_LIFTED');
    expect.soft(added[0]!['tenant_id'], 'the history row carries tenant_id, the company lifted (tenancy rule: stampTenant on every row written)').toBe(L);
    expect.soft(String(added[0]!['by'] ?? ''), 'by: the caller\'s AWS identity').toContain('nh396-operator');
    expect.soft(Date.parse(String(added[0]!['at'])) >= started - 60_000, 'at: the time of the run').toBe(true);
    const w = writesOf(done.calls);
    expect.soft(w.map((c) => c.op), 'one write: one transaction').toEqual(['TransactWriteItems']);
    expect.soft((w[0]?.input?.TransactItems ?? []).length, 'the card change and the history row together').toBe(2);
    const otherRows = (t: typeof before.tables) => rows(t, TENANTS).filter((r) => !(r['pk'] === `TENANT#${L}` && (r['sk'] === 'PROFILE' || String(r['sk']).startsWith('HISTORY#'))));
    expect.soft(same(otherRows(done.tables), otherRows(before.tables)), 'no other row changes (the day\'s count included)').toBe(true);
    // Then the 21st invitation of the day succeeds.
    const lifted: World = { ...before, tables: done.tables };
    const c = run(CREATE_FN, createEvent('hrL', person(601)), lifted);
    expect.soft(statusOf(c.response), `after the lift the 21st registration: 201 (${say(c.response, c)})`).toBe(201);
    const r = run(RESEND_FN, resendEvent('hrL', 'emp-0396-l-1'), lifted);
    expect.soft(statusOf(r.response), 'and a resend: 200').toBe(200);
    // A warm Lambda sees the lift too: the card is read on every call (D-396.18, one GetItem of the card per call), never kept in the
    // process. In one warm process at 19, the first invitation takes the 20th slot and the lift lands just before that write
    // (raceBeforeWrite swaps the card for a lifted one); the next invitation in the same process must go out.
    const liftedCard = card(L, { extra: { met_at: { S: '2026-12-21T07:59:00.000Z' } } });
    for (const [what, fn, evs, ok] of [
      ['registrations', CREATE_FN, [createEvent('hrL', person(801)), createEvent('hrL', person(802))], 201],
      ['resends', RESEND_FN, resends('hrL', ['emp-0396-l-1', 'emp-0396-l-2']), 200],
    ] as const) {
      const warmW: World = { ...world({ rows: [counter(L, DAY, 19)], employees: ALL_EMP }), raceBeforeWrite: { table: TENANTS, match: { pk: { S: `TENANT#${L}` }, sk: { S: 'PROFILE' } }, replace: liftedCard } };
      const x = run(fn, [...evs], warmW);
      expect.soft(statuses(x), `two ${what} in one warm process, lifted between them: both go out (${say(x.response, x)})`).toEqual([ok, ok]);
    }

    // A session name that is an email address: no output line holds it, nor does the history row.
    const mailArn = `arn:aws:sts::${DEV}:assumed-role/AWSReservedSSO_Admin_0396/iggie.operator@obsydian-test.example`;
    const viaMail = script(liftArgs(L, 'dev', '--apply'), liftWorld(TENANTS, DEV, mailArn), 'yes\n');
    expect.soft(viaMail.code, `a run as an SSO session (${sayScript(viaMail)})`).toBe(0);
    for (const x of [dry, done, viaMail]) expect.soft(x.lines.filter((l) => EMAIL.test(l)), 'no output line holds an email').toEqual([]);
    const hm = historyIn(viaMail.tables, L).find((h) => h['kind'] === 'LIMIT_LIFTED');
    expect.soft(EMAIL.test(JSON.stringify(hm ?? {})), 'the history row holds no email').toBe(false);

    // Refused with no write.
    const refusals: [string, string[], World, string][] = [
      ['an unknown company', liftArgs('ten_nnnn0396nnnnnnnnnnnnnnnnnn', 'dev', '--apply'), liftWorld(), 'yes\n'],
      ['a company with no limit', liftArgs(A, 'dev', '--apply'), liftWorld(), 'yes\n'],
      ['--env prod on the dev account', liftArgs(L, 'prod', '--apply'), liftWorld(PROD_TENANTS, DEV), 'yes\nprod\n'],
      ['--env dev on the prod account', liftArgs(L, 'dev', '--apply'), liftWorld(TENANTS, PROD, `arn:aws:sts::${PROD}:assumed-role/naleko-operator/nh396-operator`), 'yes\n'],
      ['an account that is neither', liftArgs(L, 'dev', '--apply'), liftWorld(TENANTS, '111122223333', 'arn:aws:sts::111122223333:assumed-role/x/nh396-operator'), 'yes\n'],
      ['a tenant that is not a company id', liftArgs('TENANT#L', 'dev', '--apply'), liftWorld(), 'yes\n'],
    ];
    for (const [what, args, w, stdin] of refusals) {
      const x = script(args, w, stdin);
      expect.soft(x.code, `${what}: refused (${sayScript(x)})`).not.toBe(0);
      expect.soft(writesOf(x.calls).map((k) => k.op), `${what}: no write`).toEqual([]);
      expect.soft(same(x.tables, w.tables), `${what}: nothing changed`).toBe(true);
      expect.soft(x.lines.filter((l) => EMAIL.test(l)), `${what}: no output line holds an email`).toEqual([]);
    }
    const answers: [string, string[], World, string][] = [
      ['answer "no"', liftArgs(L, 'dev', '--apply'), liftWorld(), 'no\n'],
      ['answer "y"', liftArgs(L, 'dev', '--apply'), liftWorld(), 'y\n'],
      ['no answer', liftArgs(L, 'dev', '--apply'), liftWorld(), ''],
      ['prod: "yes" but not "prod"', liftArgs(L, 'prod', '--apply'), liftWorld(PROD_TENANTS, PROD, `arn:aws:sts::${PROD}:assumed-role/naleko-operator/nh396-operator`), 'yes\nyes\n'],
    ];
    for (const [what, args, w, stdin] of answers) {
      const x = script(args, w, stdin);
      expect.soft(writesOf(x.calls).map((k) => k.op), `${what}: no write (${sayScript(x)})`).toEqual([]);
      expect.soft(same(x.tables, w.tables), `${what}: nothing changed`).toBe(true);
    }
    // Prod with "yes" and "prod": the prod list changes, the dev list does not.
    const prodW = liftWorld(PROD_TENANTS, PROD, `arn:aws:sts::${PROD}:assumed-role/naleko-operator/nh396-operator`);
    const prod = script(liftArgs(L, 'prod', '--apply'), prodW, 'yes\nprod\n');
    expect.soft(prod.code, `prod with "yes" and "prod" (${sayScript(prod)})`).toBe(0);
    expect.soft(cardIn(prod.tables, L, PROD_TENANTS)?.['invite_limit'], 'prod: invite_limit gone').toBeUndefined();
    expect.soft(prod.tables[TENANTS], 'prod run: the dev list is untouched').toEqual([]);
    // Another operator lifts it between the read and the write: nothing is written.
    const raceW: World = { ...liftWorld(), raceBeforeWrite: { table: TENANTS, match: { pk: { S: `TENANT#${L}` }, sk: { S: 'PROFILE' } }, replace: { ...card(L), met_at: { S: '2026-12-21T07:59:00.000Z' } } } };
    const race = script(liftArgs(L, 'dev', '--apply'), raceW, 'yes\n');
    expect.soft(historyIn(race.tables, L).filter((h) => h['kind'] === 'LIMIT_LIFTED').length, `lifted by someone else meanwhile: no history row (${sayScript(race)})`).toBe(0);
    expect.soft(cardIn(race.tables, L)?.['met_at'], 'and the other lift stands').toBe('2026-12-21T07:59:00.000Z');
    for (const x of [dry, done, viaMail, prod, race]) expect.soft(x.calls.filter((k) => /Delete/.test(k.op ?? '')).length, 'no delete call').toBe(0);
  });

  // ================================================================================================================ AC-B7
  test('AC-B7 "My company": limited: true only when the card has invite_limit; otherwise the answer is byte for byte as before (and the modules answer never changes)', () => {
    once(); T(4);
    const base = baseCommit();
    const oldFn = join(baseLambda(base), 'getCompanyModules', 'index.mjs');
    const colour = {
      colour: { S: '00668D' }, colour_use: { S: 'everywhere' }, logo_id: { S: 'a0a0a0a0b1b1b1b1c2c2c2c2d3d3d3d3' },
      colour_shades: { M: {
        light: { M: { header: { S: '00668D' }, header_text: { S: 'FFFFFF' }, bold: { S: '00668D' }, hovered: { S: '005575' }, pressed: { S: '00435C' } } },
        dark: { M: { header: { S: '3B8DB6' }, header_text: { S: '0B1B24' }, bold: { S: '3B8DB6' }, hovered: { S: '5AA2C6' }, pressed: { S: '7AB6D4' } } },
      } },
    };
    const cases: [string, any, boolean][] = [
      ['a plain card', card(L), false], ['a card with colour and logo', card(L, { extra: colour }), false], ['a paused card', card(L, { status: 'PAUSED' }), false],
      ['a lifted card (met_at, no limit)', card(L, { extra: { met_at: { S: '2026-12-21T07:00:00.000Z' } } }), false],
      ['a limited card', card(L, { limit: 20 }), true], ['a limited card with colour and logo', card(L, { limit: 20, extra: colour }), true],
      ['a limited, paused card', card(L, { limit: 20, status: 'PAUSED' }), true], ['a card with invite_limit 5', card(L, { limit: 5 }), true],
    ];
    for (const [what, c, limited] of cases) {
      const w = world({ cards: [c, card(A)] });
      const now = run(MODULES_FN, companyEvent('hrL'), w);
      const was = run(oldFn, companyEvent('hrL'), w);
      expect(statusOf(now.response), `${what}: 200 (${say(now.response, now)})`).toBe(200);
      expect.soft(now.response?.headers, `${what}: the same headers as before`).toEqual(was.response?.headers);
      if (limited) expect.soft(bodyOf(now.response), `${what}: the answer as before plus limited: true`).toEqual({ ...bodyOf(was.response), limited: true });
      else expect.soft(now.response?.body, `${what}: byte for byte as before (no limited)`).toBe(was.response?.body);
      const mods = run(MODULES_FN, modulesEvent('hrL'), w);
      const modsWas = run(oldFn, modulesEvent('hrL'), w);
      expect.soft(mods.response?.body, `${what}: GET /v1/company/modules byte for byte as before`).toBe(modsWas.response?.body);
    }
    // Company A's caller never sees L's flag.
    const a = run(MODULES_FN, companyEvent('hrA'), world());
    expect.soft(bodyOf(a.response)?.limited, 'company A (no limit) has no limited').toBeUndefined();
  });

  // ================================================================================================================ AC-B8
  test('AC-B8 Permissions: create_employee and resend_invite each gain exactly one line, dynamodb:UpdateItem on the company list with LeadingKeys TENANT#*, declared in allow/nh-396-cap.json; no other role, policy or key line changes; the pins and permission checks pass', () => {
    once(); T(10);
    const LINE = 'Allow dynamodb:UpdateItem aws_dynamodb_table.tenants.arn {"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*"]}}';
    const POLICIES = ['infra/aws_iam_role_policy.create_employee', 'infra/aws_iam_role_policy.resend_invite'];
    const pins = (...a: string[]) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...a], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const iam = pins();
    for (const p of POLICIES) {
      const lines: string[] = (iam.owners[p]?.lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l));
      expect(lines.length, `${p} is read`).toBeGreaterThan(0);
      expect.soft(lines.filter((l) => /\bdynamodb:UpdateItem\b/.test(l) && /aws_dynamodb_table\.tenants\.arn/.test(l)), `${p}: exactly one UpdateItem line on the company list, limited to TENANT#*`).toEqual([LINE]);
      expect.soft(lines.filter((l) => /aws_dynamodb_table\.tenants\.arn/.test(l) && /\b(dynamodb:\*|DeleteItem|BatchWriteItem|Scan)\b/.test(l)), `${p}: no delete, batch write, scan or wildcard on the company list`).toEqual([]);
    }
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-396-cap.json'), 'utf8')) as { card: string; iam: { role: string; line: string }[]; files?: unknown[] };
    expect(declared.card, 'allow/nh-396-cap.json is the card\'s').toBe('nh-396-cap');
    expect.soft(declared.iam.map((x) => `${x.role} ${x.line}`).sort(), 'the declaration holds exactly the two lines').toEqual(POLICIES.map((p) => `${p} ${LINE}`).sort());
    expect.soft(declared.files ?? [], 'no file diff declared (no kms.tf change)').toEqual([]);
    const base = baseCommit();
    if (!landing(base)) return;
    const was = pins('--at', base);
    const changed = [...new Set([...Object.keys(was.owners), ...Object.keys(iam.owners)])].filter((k) => JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(iam.owners[k] ?? null));
    expect.soft(changed.sort(), 'only the two policies change (no role, function, route, permission or key line)').toEqual([...POLICIES].sort());
    for (const p of POLICIES) {
      const before: string[] = [...(was.owners[p]?.lines ?? [])].sort();
      const after: string[] = [...(iam.owners[p]?.lines ?? [])];
      const i = after.indexOf(LINE);
      expect.soft(i >= 0 ? [...after.slice(0, i), ...after.slice(i + 1)].sort() : after.sort(), `${p}: everything else as before`).toEqual(before);
    }
    const check = runPinsCheck(REPO);
    expect(check.timedOut, `the pins check ran to the end (${check.ms} ms)`).toBe(false);
    expect([check.status, check.output.match(/ok: every guarded change is declared exactly/)?.[0]], `every guarded change is declared exactly:\n${check.output.slice(-1200)}`).toEqual([0, 'ok: every guarded change is declared exactly']);
    let perm = { status: 0, out: '' };
    try { perm.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      perm = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect(perm.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${perm.out.slice(-1200)}`).toBe(0);
  });

  // ================================================================================================================ AC-B9
  test('AC-B9 Unchanged: for a company with no limit, register and resend answer, write, call and email exactly as before (the one extra read of the card aside)', () => {
    once(); T(6);
    expect(existsSync(HELPER), 'lambda/shared/invite-limit.mjs exists (spec D-396.18)').toBe(true);
    const base = baseCommit();
    const old = baseLambda(base);
    // Child lock nh-396-cap.3 (NH-490): these people registered in full, so their workflow has started and wrote its ARN on the row, as it does in its first step.
    const started = (r: Row): Row => ({ ...r, sfn_execution_arn: { S: `arn:aws:states:af-south-1:424556617428:execution:nh396:onboarding-${r['employee_id']?.S}` } });
    const w = world({ employees: [...ALL_EMP, employee('emp-0396-a-2', A, 'lerato.mokoena@sunbird-nh396.example', 'DOCUMENTS')].map(started) });
    const key = 'f0e10396-0000-4000-8000-000000000009';
    const createEvents = [createEvent('hrA', person(901)), createEvent('hrA', person(902), { key }), createEvent('hrA', person(902), { key }), createEvent('hrA', person(901)), createEvent('hrA', { ...person(903), email: 'nope' })];
    const resendEvents = [resendEvent('hrA', 'emp-0396-a-1'), resendEvent('hrA', 'emp-0396-a-1'), resendEvent('hrA', 'emp-0396-a-2'), resendEvent('hrA', 'emp-0396-none'), resendEvent('hrA', 'emp-0396-l-1')];
    const cardRead = (c: Call) => c.service === 'dynamodb' && c.op === 'GetItem' && c.input?.TableName === TENANTS && c.input?.Key?.sk?.S === 'PROFILE';
    const plainCalls = (r: Run) => awsCalls(r.calls).filter((c) => !cardRead(c)).map((c) => `${c.service} ${c.op ?? ''} ${c.input?.TableName ?? ''}`.trim());
    // Child lock nh-396-cap.3 (NH-490): Register saves the person and their record in one write (and the person alone if that fails), where there were
    // two writes before; that save is read as one step, wherever it falls in the order. Every other call stays in its place.
    const SAVE = ['dynamodb PutItem employees', 'dynamodb TransactWriteItems'];
    const callsOf = (r: Run) => {
      const all = plainCalls(r), out: string[] = [];
      for (let i = 0; i < all.length; i++) {
        if (!SAVE.includes(all[i]!)) { out.push(all[i]!); continue; }
        out.push('<the save>');
        if (SAVE.includes(all[i + 1] ?? '') && all[i + 1] !== all[i]) i++;
      }
      return out;
    };
    // Child lock nh-403.1: develop's emails are read with NH-403's sender, subject and one line less (nh-403.spec.ts AC-1, AC-3); the rest as before.
    const mailsOf = (r: Run, before = false) => mails(r.calls).map((m) => ({ To: m.message?.To, From: m.message?.From, Subject: m.message?.Subject, Text: m.message?.TextBody })).map((m) => masked(before ? asNh403Invitation(m) : m));
    for (const [what, fn, evs] of [['register', 'createEmployee', createEvents], ['resend', 'resendInvite', resendEvents]] as const) {
      const now = run(fn === 'createEmployee' ? CREATE_FN : RESEND_FN, evs, w);
      const was = run(join(old, fn, 'index.mjs'), evs, w);
      expect.soft(now.responses.map((x) => [statusOf(x), masked(x?.body)]), `${what}: every answer as before`).toEqual(was.responses.map((x) => [statusOf(x), masked(x?.body)]));
      expect.soft(callsOf(now), `${what}: the same calls in the same order, the card read aside`).toEqual(callsOf(was));
      expect.soft(mailsOf(now), `${what}: the same emails`).toEqual(mailsOf(was, true));
      expect.soft(masked(keySpellingAside(now.tables)), `${what}: the same rows written`).toBe(masked(keySpellingAside(was.tables)));
      expect.soft(masked(now.cognito), `${what}: the same pool`).toBe(masked(was.cognito));
    }
  });

  // ================================================================================================================ AC-B10 (seed, before merge)
  test('AC-B10 Seed for the dev test: company E (limited) with its own fixed id, invite_limit 20, the hr-limited and employee-limited logins as its members, one invited employee at a blackhole address, and today\'s and tomorrow\'s (South Africa) counts set to 20 on every run; A, B, C and D unchanged; the logins are loaded', () => {
    once(); T(6);
    const sastDay = (ms: number) => new Date(ms + 2 * 3600_000).toISOString().slice(0, 10);
    const t0 = Date.now();
    const first = runSeed();
    const t1 = Date.now();
    expect(first.code, `the seed runs (${(first.stdout + first.stderr).slice(-600)})`).toBe(0);
    const limitedCards = tenantRows(first).filter((r) => r['sk']?.S === 'PROFILE' && r['invite_limit'] !== undefined);
    expect(limitedCards.length, 'one seeded company card has invite_limit').toBe(1);
    const E = String(limitedCards[0]!['tenant_id']?.S ?? '');
    expect.soft(E, 'company E has a company id').toMatch(/^ten_[0-9a-z]{26}$/);
    const seedText = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
    expect.soft(seedText.includes(`"${E}"`), 'its id is fixed in seed-dev.py').toBe(true);
    const paused = /^PAUSED_TENANT_ID\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(seedText)?.[1];
    expect.soft([SEED_A, SEED_B, SEED_C, paused].includes(E), 'its own id (not A, B, C or D)').toBe(false);
    const run2 = (o: typeof first) => {
      const cardE = tenantRows(o).find((r) => r['pk']?.S === `TENANT#${E}` && r['sk']?.S === 'PROFILE');
      return {
        limit: cardE?.['invite_limit']?.N, status: cardE?.['status']?.S,
        members: memberRows(o).filter((m) => m.tenant === E).map((m) => m.sub).sort(),
        people: employeesOf(o).filter((e) => tenantOfRow(e) === E).map((e) => ({ stage: e['stage']?.S, email: e['email']?.S })),
        counts: Object.fromEntries(tenantRows(o).filter((r) => r['pk']?.S === `TENANT#${E}` && /^INVITES#/.test(String(r['sk']?.S))).map((r) => [String(r['sk']!.S), Number(r['n']?.N)])),
      };
    };
    const days = (a: number, b: number) => [...new Set([sastDay(a), sastDay(b)])];
    const check = (what: string, o: typeof first, a: number, b: number) => {
      const e = run2(o);
      expect.soft([e.limit, e.status], `${what}: company E's card has invite_limit 20 and is ACTIVE`).toEqual(['20', 'ACTIVE']);
      expect.soft(e.members, `${what}: the hr-limited and employee-limited logins are its members`).toEqual([subOf('employee-limited'), subOf('hr-limited')].sort());
      expect.soft(e.people, `${what}: one invited employee, at the employee-limited login's blackhole address`).toEqual([{ stage: 'INVITED', email: login('employee-limited') }]);
      const today = days(a, b).some((d) => e.counts[`INVITES#${d}`] === 20);
      const tomorrow = days(a + 86400_000, b + 86400_000).some((d) => e.counts[`INVITES#${d}`] === 20);
      expect.soft([today, tomorrow], `${what}: today's and tomorrow's counts are 20 (${JSON.stringify(e.counts)})`).toEqual([true, true]);
      const others = tenantRows(o).filter((r) => r['pk']?.S !== `TENANT#${E}`);
      expect.soft(others.filter((r) => r['invite_limit'] !== undefined || /^INVITES#/.test(String(r['sk']?.S))).map((r) => r['pk']?.S), `${what}: no other company has a limit or a count`).toEqual([]);
    };
    check('first run', first, t0, t1);
    // Someone used invitations and a test lifted the limit between runs: the next run puts both back.
    const used = clone(first.world);
    used.tables[SEED_TENANTS] = (used.tables[SEED_TENANTS] ?? []).map((r: any) => {
      if (r.pk?.S === `TENANT#${E}` && r.sk?.S === 'PROFILE') { const { invite_limit: _x, ...restOf } = r; return { ...restOf, met_at: { S: '2026-12-20T10:00:00Z' } }; }
      if (r.pk?.S === `TENANT#${E}` && /^INVITES#/.test(String(r.sk?.S))) return { ...r, n: { N: '3' } };
      return r;
    });
    const s0 = Date.now();
    const second = runSeed(used);
    const s1 = Date.now();
    expect(second.code, 'the seed runs again').toBe(0);
    check('a run after a lift and some invitations', second, s0, s1);
    // At 23:00 UTC it is already the next day in South Africa: the counts are for the South Africa days, not the UTC ones.
    const late = Math.floor(Date.now() / 86400_000) * 86400_000 + 23 * 3600_000;
    const third = runSeedAt(late);
    expect(third.code, 'the seed runs at 23:00 UTC').toBe(0);
    const lateCounts = run2(third).counts;
    expect.soft(Object.keys(lateCounts).sort(), `at 23:00 UTC the counted days are the South Africa days (${JSON.stringify(lateCounts)})`).toEqual([`INVITES#${sastDay(late)}`, `INVITES#${sastDay(late + 86400_000)}`]);
    const hrUser = (second.cognito.users.naleko as Record<string, { groups: string[] }>)[login('hr-limited')];
    expect.soft(hrUser?.groups ?? [], 'the hr-limited login is HR').toContain('hr_staff');
    // The two logins are handed to the dev run.
    const loaded = runLoader();
    expect.soft(loaded.code, 'the logins loader runs').toBe(0);
    for (const k of ['E2E_HR_LIMITED_EMAIL', 'E2E_HR_LIMITED_PASSWORD', 'E2E_EMP_LIMITED_EMAIL', 'E2E_EMP_LIMITED_PASSWORD']) expect.soft(Object.keys(loaded.env), `the loader sets ${k}`).toContain(k);
    expect.soft([loaded.env['E2E_HR_LIMITED_EMAIL'], loaded.env['E2E_EMP_LIMITED_EMAIL']], 'from the hr-limited and employee-limited secrets').toEqual([login('hr-limited'), login('employee-limited')]);
  });
});

// ================================================================================================================== AC-B10 on pepla-dev
test('AC-B10 @pepla-dev Company E\'s HR resends the seeded employee\'s link: 429 INVITE_LIMIT and no new link on a re-read; company A\'s HR is not refused by the limit', async ({ page }, testInfo) => {
  test.skip(!ON_DEV, 'Runs on pepla-dev only: it needs the real UpdateItem grant, the encrypted table and the seeded card.');
  test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once per dev run, at desktop.');
  test.setTimeout(5 * 60_000);
  const env = (k: string): string => process.env[k] ?? '';
  const logins = { limited: { email: env('E2E_HR_LIMITED_EMAIL'), password: env('E2E_HR_LIMITED_PASSWORD') }, hrA: { email: env('E2E_HR_EMAIL'), password: env('E2E_HR_PASSWORD') } };
  for (const [k, v] of Object.entries(logins)) expect(v.email && v.password, `the ${k} login is loaded (load-e2e-logins.py)`).toBeTruthy();
  const invited = env('E2E_EMP_LIMITED_EMAIL');
  expect(invited, 'the employee-limited address is loaded').toBeTruthy();
  const { api, clientId, region } = devEnv();
  const tokenOf = async (l: { email: string; password: string }): Promise<string> => {
    const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
      data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
    });
    expect(r.status(), `${l.email.split('@')[0]} signs in at Cognito`).toBe(200);
    return ((await r.json()) as any).AuthenticationResult.IdToken as string;
  };
  const send = async (token: string, method: string, path: string, data?: unknown) => {
    const r = await page.request.fetch(`${api}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(data === undefined ? {} : { data }) });
    const text = await r.text().catch(() => '');
    let body: any = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status(), body, text };
  };
  const e = await tokenOf(logins.limited);
  const found = await send(e, 'GET', `/v1/employees/by-email?email=${encodeURIComponent(invited)}`);
  expect(found.status, `company E's HR finds the seeded employee (${found.text.slice(0, 200)})`).toBe(200);
  const id = String(found.body?.employee_id ?? '');
  expect(id, 'the seeded employee of company E').toBeTruthy();
  const before = await send(e, 'GET', `/v1/employees/${encodeURIComponent(id)}/invite`);
  expect(before.status, 'the invite reads 200').toBe(200);
  const resend = await send(e, 'POST', `/v1/employees/${encodeURIComponent(id)}/invite`);
  expect.soft([resend.status, resend.body], `resend at the limit: 429 INVITE_LIMIT (${resend.text.slice(0, 200)})`).toEqual([429, LIMIT_ANSWER]);
  const again = await send(e, 'GET', `/v1/employees/${encodeURIComponent(id)}/invite`);
  expect.soft(again.text, 'no new link: the invite reads the same').toBe(before.text);
  // Company A has no limit: registering a run-only test address is not refused (scripts/ci/cleanup-dev-e2e.py removes it after the run).
  const a = await tokenOf(logins.hrA);
  const email = `e2e.run-nh396cap-${Date.now()}-${Math.floor(Math.random() * 1e4)}@blackhole.postmarkapp.com`;
  const created = await send(a, 'POST', '/v1/employees', { first_name: 'Zanele', last_name: 'Unlimited', email, phone: '082 000 0396', department: 'Operations', job_title: 'Test starter', planned_start_date: '2027-01-11' });
  expect.soft(created.status, `company A's HR registers: 201, not the limit (${created.text.slice(0, 200)})`).toBe(201);
});
