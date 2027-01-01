import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { C } from './support/rec-04/callers';
import { K, R, SUB } from './support/rec-15/world';
import { A, B, D, TABLE, aws, body, built, isCardRead, lines, listOnly, logs, play, rowsOf, say, world, type Answer, type Ask } from './support/nh-499/world';

/**
 * NH-499 step 3, lock nh-499: the candidates list loads its code before the first request (amber, standard lane).
 * Spec: /mnt/project-files/onboarding-cards/specs/NH-499.md, AC-1 to AC-4 (spec check round 1, 1 Jan 2027). Choices: cards/nh-499.md.
 *
 * Every test runs the real lambda/getCandidates as the package the build script makes, in a temporary copy (support/nh-499/world.ts). Once, at 1280,
 * before merge: nothing here has a screen width, and nothing is timed. No test on pepla-dev. Nothing calls AWS or any AI.
 *
 * Expected on today's code: the three AC-1 tests are red. AC-2, AC-3 and AC-4 are green on purpose: they hold what must not change.
 */
test.beforeEach(() => test.skip(ON_DEV || test.info().project.name !== 'desktop-1280', 'Runs once, at 1280, before merge: nothing here has a screen width.'));

const REFUSED = { error: 'Forbidden' };
const SECRET = 'SECRET-DETAIL nh499 planted read failure';
const failed = (op: 'Query' | 'GetItem', nth: number) => ({ service: 'dynamodb' as const, ops: [op], nth, name: 'ProvisionedThroughputExceededException', message: SECRET });

const LISTS: { label: string; ask: Ask; company: string }[] = [
  { label: 'a Recruiter, no filter', ask: { who: C.recruiter }, company: A },
  { label: 'a Recruiter, one role, a page of 3', ask: { who: C.recruiter, query: { role_id: R.fleet, limit: '3' } }, company: A },
  { label: 'a hiring manager', ask: { who: C.hmC1 }, company: A },
  { label: 'a Recruiter of company B who names company A in the request', ask: { who: C.recruiterB, query: { tenantId: A, tenant_id: A }, headers: { 'x-tenant-id': A } }, company: B },
];
/** The candidate rows of the world, by id. */
const stored = () => new Map(rowsOf(world(), TABLE.state).filter((r) => r['SK'] === 'SAGA').map((r) => [r['candidateId'] as string, r]));

function refused(label: string, a: Answer | undefined) {
  expect.soft(a?.error, `${label}: the function did not throw (${say(a)})`).toBeUndefined();
  expect.soft([a?.response?.statusCode, body(a)], `${label}: 403`).toEqual([403, REFUSED]);
}
function failedRead(label: string, a: Answer | undefined) {
  expect.soft(a?.error, `${label}: the function did not throw (${say(a)})`).toBeUndefined();
  expect.soft(a?.response, `${label}: today's 500 answer`).toEqual({
    statusCode: 500, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' },
    body: JSON.stringify({ error: 'Something went wrong' }),
  });
  expect.soft(logs(a?.calls ?? []), `${label}: today's one log line, with the error's name only`).toEqual(["getCandidates failed { error: 'ProvisionedThroughputExceededException' }"]);
}

test.describe('NH-499 The candidates list loads its code before the first request', () => {
  test('AC-1 Everything is loaded before the first request: with the package moved away after loading, the first list is 200 with the right rows', () => {
    for (const { label, ask, company } of LISTS) {
      const [a] = play([ask], { away: true }).answers;
      expect.soft(a?.response?.statusCode, `${label}: 200 (${say(a)})`).toBe(200);
      const ids: string[] = (body(a)?.candidates ?? []).map((c: any) => c.id);
      expect.soft(ids.length, `${label}: there are rows`).toBeGreaterThan(0);
      expect.soft(a?.response?.body, `${label}: the rows and counts the shared list code gives`).toBe(listOnly(ask).response.body);
      const rows = stored();
      for (const id of ids) expect.soft(rows.get(id)?.['tenant_id'], `${label}: ${id} is a candidate of the caller's own company`).toBe(company);
    }
  });

  test('AC-1 With the package moved away after loading, a refusal, a bad filter and a failed read still answer as they should', () => {
    refused('neither role', play([{ who: C.employee }], { away: true }).answers[0]);
    refused('no company', play([{ who: C.recruiterNoCompany }], { away: true }).answers[0]);
    refused('Recruitment off', play([{ who: C.recruiterD }], { away: true }).answers[0]);
    const [bad] = play([{ who: C.recruiter, query: { stage: 'NOPE' } }], { away: true }).answers;
    expect.soft([bad?.response?.statusCode, body(bad)], `a bad filter: 400 (${say(bad)})`).toEqual([400, { error: 'Bad request', code: 'INVALID_FIELD', field: 'stage' }]);
    failedRead('the company\'s rows cannot be read', play([{ who: C.recruiter }], { away: true, fail: failed('Query', 1) }).answers[0]);
  });

  test('AC-1 The function\'s own file loads nothing late: no import() and no require() in index.js', () => {
    const code = readFileSync(join(built().dir, 'index.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
    expect.soft(code.match(/\bimport\s*\([^)]*\)?/g) ?? [], 'import() in index.js').toEqual([]);
    expect.soft(code.match(/\b(require|createRequire)\b\s*\([^)]*\)?/g) ?? [], 'require() in index.js').toEqual([]);
  });

  test('AC-2 The same lists: each caller gets exactly what the shared list code gives for their own company and person', () => {
    const rows = stored();
    for (const { label, ask, company } of LISTS) {
      const [a] = play([ask]).answers;
      expect.soft(a?.response, `${label}: the same status, headers and body (${say(a)})`).toEqual(listOnly(ask).response);
      const ids: string[] = (body(a)?.candidates ?? []).map((c: any) => c.id);
      expect.soft(ids.length, `${label}: there are rows`).toBeGreaterThan(0);
      for (const id of ids) expect.soft(rows.get(id)?.['tenant_id'], `${label}: ${id} is a candidate of the caller's own company`).toBe(company);
      if (ask.who === C.hmC1) for (const id of ids) expect.soft(rows.get(id)?.['hiringManagerId'], `${label}: ${id} is theirs`).toBe(SUB.hmA);
    }
    const all: string[] = body(play([{ who: C.recruiter }]).answers[0]).candidates.map((c: any) => c.id);
    for (const id of [K.a1, K.s2, K.h1]) expect.soft(all, 'a Recruiter sees every hiring manager\'s candidates').toContain(id);
    // A person who moved to the one sign-in pool keeps their own rows: the stored id travels as user_id.
    const moved = play([{ who: C.hmC1, claims: { sub: 'sub-new-pool', user_id: SUB.hmA } }]).answers[0];
    expect.soft(body(moved)?.candidates?.length, 'a hiring manager with a new sign-in still has their rows').toBe(body(play([{ who: C.hmC1 }]).answers[0]).candidates.length);
  });

  test('AC-2 The same refusals, in the same order: the role first, before any AWS call and before the company is read; then the company, then Recruitment, then the person, then the filters', () => {
    for (const [label, ask] of [
      ['an employee', { who: C.employee }], ['HR without the Recruitment tick', { who: C.hrNoTick }], ['an admin only', { who: C.adminOnly }], ['no groups', { who: C.noGroups }],
      ['an employee with a bad filter', { who: C.employee, query: { stage: 'NOPE' } }], ['an employee of a company with Recruitment off', { who: C.employeeD }],
      ['an employee with no company', { who: C.employeeNoCompany }], ['a Recruiter\'s access token', { who: C.recruiter, claims: { token_use: 'access' } }],
    ] as [string, Ask][]) {
      const [a] = play([ask]).answers;
      refused(label, a);
      expect.soft(lines(a?.calls ?? []), `${label}: no AWS call`).toEqual([]);
      const company = a?.claims.indexOf('tenant_id') ?? -1;
      if (company >= 0) expect.soft(a?.claims.indexOf('cognito:groups'), `${label}: the role is looked at before the company (read: ${a?.claims.join(', ')})`).toBeLessThan(company);
    }
    for (const [label, claims] of [['no company', { tenant_id: undefined }], ['a company id that is not one', { tenant_id: 'acme' }]] as const) {
      const [a] = play([{ who: C.recruiter, claims, query: { tenantId: A, stage: 'NOPE' } }]).answers;
      refused(label, a);
      expect.soft(lines(a?.calls ?? []), `${label}: no AWS call`).toEqual([]);
    }
    const cardOnly = (label: string, a: Answer | undefined, company: string) => {
      refused(label, a);
      const calls = aws(a?.calls ?? []);
      expect.soft(calls.length === 1 && isCardRead(calls[0]!, company), `${label}: only the company's own card is read (${lines(calls).join(' | ')})`).toBe(true);
    };
    cardOnly('Recruitment off, with a bad filter', play([{ who: C.recruiterD, query: { stage: 'NOPE' } }]).answers[0], D);
    cardOnly('a sign-in with no person in it, with a bad filter', play([{ who: C.recruiter, claims: { sub: '' }, query: { stage: 'NOPE' } }]).answers[0], A);
    cardOnly('the company\'s card cannot be read', play([{ who: C.recruiter }], { fail: failed('GetItem', 1) }).answers[0], A);
  });

  test('AC-2 A bad filter is the same 400, and a failed read is the same 500 with the same log line, never an error thrown at AWS', () => {
    for (const [field, value] of [['stage', 'NOPE'], ['sla_status', 'LATE'], ['limit', '0'], ['nextToken', 'not-a-token'], ['mine', 'yes']] as const) {
      const [a] = play([{ who: C.recruiter, query: { [field]: value } }]).answers;
      expect.soft([a?.response?.statusCode, body(a)], `${field}=${value}: 400 (${say(a)})`).toEqual([400, { error: 'Bad request', code: 'INVALID_FIELD', field }]);
      expect.soft(aws(a?.calls ?? []).every((c) => isCardRead(c, A)), `${field}=${value}: no candidate is read`).toBe(true);
    }
    failedRead('the company\'s rows cannot be read', play([{ who: C.recruiter }], { fail: failed('Query', 1) }).answers[0]);
    failedRead('a later read fails', play([{ who: C.recruiter }], { fail: failed('Query', 2) }).answers[0]);
    failedRead('a role cannot be read', play([{ who: C.recruiter }], { fail: failed('GetItem', 2) }).answers[0]);
  });

  test('AC-2 One loaded function keeps nothing between people: company A, company B, a hiring manager, an employee and A again each get their own answer, and a failed read does not stick', () => {
    const asks: Ask[] = [{ who: C.recruiter }, { who: C.recruiterB }, { who: C.hmC1 }, { who: C.employee }, { who: C.recruiter }, { who: C.recruiter, query: { role_id: R.fleet } }, { who: C.recruiter }];
    const warm = play(asks).answers;
    expect(warm.length, 'every request was answered').toBe(asks.length);
    asks.forEach((ask, i) => {
      const label = `request ${i + 1}, ${ask.who.name}`;
      if (ask.who === C.employee) { refused(label, warm[i]); expect.soft(lines(warm[i]!.calls), `${label}: no AWS call`).toEqual([]); } else expect.soft(warm[i]?.response, `${label}: as on a fresh start`).toEqual(listOnly(ask).response);
    });
    const [first, second] = play([{ who: C.recruiter }, { who: C.recruiter }], { fail: failed('Query', 1) }).answers;
    failedRead('the first list', first);
    expect.soft(second?.response, 'the list after it').toEqual(listOnly({ who: C.recruiter }).response);
  });

  test('AC-3 The same reads: loading makes no AWS call; a list reads the company\'s own card first, then exactly what the shared list code reads', () => {
    for (const { label, ask, company } of LISTS) {
      const p = play([ask]);
      expect.soft(p.loadError, `${label}: the package loads`).toBeUndefined();
      expect.soft(lines(p.loadCalls), `${label}: no call while loading`).toEqual([]);
      const calls = aws(p.answers[0]?.calls ?? []);
      expect.soft(calls[0] && isCardRead(calls[0], company), `${label}: the company's own card is read first`).toBe(true);
      expect.soft(lines(calls.slice(1)).sort(), `${label}: then the list's own reads, each once, and nothing else`).toEqual(lines(listOnly(ask).calls).sort());
    }
  });

  test('AC-4 The built package starts: made by the build script in a temporary copy, it loads the way AWS loads it, exports handler, and answers 403 to a caller with no role', () => {
    expect(built().printed, 'the build script made the package').toContain('built getCandidates');
    const p = play([{ who: C.employee }]);
    expect(p.loadError, 'the package loads').toBeUndefined();
    expect.soft(p.exported, 'handler is a function').toBe('function');
    refused('a caller with no role', p.answers[0]);
    // The build installs nothing for this function (it has no lock file), and AWS brings only its own packages. The stand-in would answer for some others.
    const outside = [...readFileSync(join(built().dir, 'index.js'), 'utf8').matchAll(/^\s*(?:import\s*|(?:import|export)\b[^'";=]*\bfrom\s*)['"]([^'"]+)['"]/gm)].map((m) => m[1]!).filter((n) => !/^(\.|node:|@aws-sdk\/)/.test(n));
    expect.soft(outside, 'index.js imports no package that AWS does not bring').toEqual([]);
  });
});
