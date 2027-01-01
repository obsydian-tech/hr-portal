import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO } from './support/infra-harness';
import { callOf } from './support/nh-458/calls';
import { A, B, CALLERS, WORLD, bodyOf, company, run, statusOf, step, writes, type Result, type Row } from './support/nh-458/world';
import { FACTORY, HELP_DESK, SHOP, logins } from './support/nh-459/seed';
import { policy } from './support/nh-463/pdf';
import { DOCX, PDF } from './support/nh-463/world';
import { CSV, csv } from './support/nh-464/sheet';
import { drawn } from './support/nh-468/photos';
import { HR, HR_IN_B, LIMIT, MOST, NOW, ONE, ONE_IN_B, TODAY, TWO, always, answerOf, day, had, isCount, limitLines, line, said, seedAt, send, stopped, tally, times, type Run } from './support/nh-505/world';
import type { Ask } from './support/nh-468/photo-world';

/**
 * NH-505 (HD-11 follow-up, red), first part: a daily limit on how many files one person can have checked (AC-1 to AC-8), and the test system's seed (AC-11). Spec
 * onboarding-cards/specs/NH-505.md, sections 3, 4 and 8; what these tests settle where it is silent is in cards/nh-505.md (T-505.n). The pages are in nh-505-page.spec.ts.
 *
 * Every file goes through the real call, `POST /v1/help-desk/uploads/{id}/check`, of the function as the build script makes it. AWS is a stand-in that refuses what the
 * function's role would refuse. Most files here "never arrived": that uses one up too, and is quick. They run once, at 1280, before merge. No AWS, no AI.
 */
test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function itself.'); test.setTimeout(240_000); });

const PHOTO = drawn('small');
const GOOD_SHEET = Buffer.from(csv([['Question', 'Answer', 'Topic'], ['When is payday?', 'On the 25th.', 'Pay']]));
const sheet = (more: Partial<Ask> = {}): Ask => send(HR, 'sheet', GOOD_SHEET, { type: CSV, called: 'Zanele-private.csv', ...more });
const GONE = '409 {"error":"NO_FILE"}';
const all = (r: Run): string[] => r.checked.flatMap((c) => c.answers.map(said));
const last = (r: Run) => r.checked.at(-1)!;
const sum = (list: string[]): Record<string, number> => list.reduce<Record<string, number>>((o, k) => ({ ...o, [k]: (o[k] ?? 0) + 1 }), {});
const fine = (r: Run, more: string[] = []): void => expect([...always(r), ...more], 'what holds for every check').toEqual([]);

// ================================================================================================ AC-1

test.describe('AC-1 The limit', () => {
  test('AC-1 The 20th file for a question is checked, the 21st is stopped: nothing fetched, its row as it was', async () => {
    const r = await day([...times(18, () => send(ONE, 'question')), send(ONE, 'question', Buffer.from('nothing')), send(ONE, 'question', PHOTO), send(ONE, 'question', PHOTO), send(ONE, 'question')]);
    expect(all(r)).toEqual([...Array(18).fill(GONE), 'WRONG_KIND', 'READY', LIMIT(20), LIMIT(20)].map((w, i) => (i === 18 ? expect.stringMatching(/^(WRONG_KIND|BROKEN)$/) : w)));
    fine(r, r.checked.slice(20).flatMap((c) => stopped(c, 20)));
    expect(r.checked.map((c) => tally(c)), 'one more each time, and no more after the limit').toEqual([...times(20, () => send(ONE, 'question')).map((_x, i) => [line(ONE, 'files-own', i + 1)]), [line(ONE, 'files-own', 20)], [line(ONE, 'files-own', 20)]]);
  });

  test("AC-1 HR's replies, documents and spreadsheets together: the 100th is checked, the next of each is stopped", async () => {
    const kinds = ['reply', 'document', 'sheet'];
    const pdf = policy();
    const r = await day([
      ...times(97, (i) => send(HR, kinds[i % 3]!, null, i % 3 === 2 ? { type: CSV } : {})), send(HR, 'reply', PHOTO), send(HR, 'document', pdf, { type: PDF }), sheet(),
      send(HR, 'reply', PHOTO), send(HR, 'document', pdf, { type: PDF }), sheet(),
    ]);
    expect(all(r)).toEqual([...Array(97).fill(GONE), 'READY', 'READY', 'READY', LIMIT(100), LIMIT(100), LIMIT(100)]);
    fine(r, r.checked.slice(100).flatMap((c) => stopped(c, 100)));
    expect(tally(last(r)), 'one count for all three').toEqual([line(HR, 'files-hr', 100)]);
  });

  test('AC-1 Somebody named to answer has 100 for replies as well; HR has 20 for their own questions', async () => {
    const r = await day([send(CALLERS.named, 'reply'), send(CALLERS.named, 'reply'), send(HR, 'question'), send(HR, 'question')], [had(CALLERS.named, 'files-hr', 99), had(HR, 'files-own', 19)]);
    expect(all(r)).toEqual([GONE, LIMIT(100), GONE, LIMIT(20)]);
    fine(r);
  });

  test('AC-1 At the limit no program is started, whatever lies there', async () => {
    const r = await day([send(ONE, 'question', PHOTO), send(ONE, 'question', policy(), { type: PDF }), send(HR, 'reply', PHOTO), send(HR, 'document', policy(), { type: PDF }), sheet()], [had(ONE, 'files-own', 20), had(HR, 'files-hr', 100)]);
    fine(r, r.checked.flatMap((c, i) => stopped(c, i < 2 ? 20 : 100)));
    expect(r.programs).toBe(0);
  });

  test('AC-1 The 429 is in the description of the call, and in the types the page is built with', () => {
    const api = readFileSync(join(REPO, 'api/openapi.yaml'), 'utf8');
    const call = api.slice(api.indexOf('\n  /v1/help-desk/uploads/{id}/check:')).split(/\n  \/v1\//)[1]!;
    expect(call).toMatch(/\n\s+'?"?429'?"?:/);
    const types = readFileSync(join(REPO, 'pepla-web/src/app/core/api/openapi.d.ts'), 'utf8');
    expect(types.slice(types.indexOf('\n    POST_v1_help_desk_uploads_id_check: {')).split(/\n    \};/)[0]).toMatch(/\n\s+429: \{/);
  });
});

// ================================================================================================ AC-2 and AC-3

test('AC-2 At the same moment: with 19 counted, five at once give one that is done and four that are stopped', async () => {
  const five = await day(times(5, () => send(ONE, 'question')), [had(ONE, 'files-own', 19)], 5);
  expect(sum(all(five)), 'five files').toEqual({ [GONE]: 1, [LIMIT(20)]: 4 });
  expect(tally(last(five))).toEqual([line(ONE, 'files-own', 20)]);
  const same = await day([sheet({ together: 5 })], [had(HR, 'files-hr', 99)]);
  expect(sum(all(same)), 'one spreadsheet, five times').toEqual({ READY: 1, [LIMIT(100)]: 4 });
  expect(tally(last(same))).toEqual([line(HR, 'files-hr', 100)]);
  const first = await day(times(25, () => send(ONE, 'question')), [], 25);
  expect(sum(all(first)), 'nobody has a count yet').toEqual({ [GONE]: 20, [LIMIT(20)]: 5 });
  fine(five); fine(same); fine(first);
});

test.describe('AC-3 The same upload again', () => {
  test('AC-3 A spreadsheet checked over and over: each time counts, and the 101st is stopped', async () => {
    const r = await day([sheet({ again: 3 }), sheet({ again: 7 })], [had(HR, 'files-hr', 95)]);
    expect(r.checked.map((c) => c.answers.map(said))).toEqual([['READY', 'READY', 'READY'], ['READY', 'READY', ...Array(5).fill(LIMIT(100))]]);
    expect(r.checked.map(tally)).toEqual([[line(HR, 'files-hr', 98)], [line(HR, 'files-hr', 100)]]);
    fine(r, last(r).answers.slice(2).flatMap((a) => stopped(last(r), 100, a)));
  });

  test('AC-3 One waiting upload checked twice at once counts two; a file that never arrived counts, each time it is asked for', async () => {
    const r = await day([send(ONE, 'question', PHOTO, { together: 2 }), send(ONE, 'question', null, { again: 2 })]);
    expect(all(r)).toEqual(['READY', 'READY', GONE, GONE]);
    expect(r.checked.map(tally)).toEqual([[line(ONE, 'files-own', 2)], [line(ONE, 'files-own', 4)]]);
    fine(r);
  });

  test('AC-3 An upload that was checked before gives the same answer and is not counted, at the limit too', async () => {
    const bad = Buffer.from('%PDF-1.4 no more than this');
    const r = await day([send(ONE, 'question', PHOTO, { again: 3 }), send(ONE, 'question', bad, { type: PDF, again: 3 }), send(HR, 'document', bad, { type: PDF, again: 2 }), send(HR, 'reply', PHOTO, { again: 2 })], [had(ONE, 'files-own', 18), had(HR, 'files-hr', 98)]);
    for (const c of r.checked) { expect(c.answers[0]!.value!.statusCode, c.ask.name).toBe(200); expect(new Set(c.answers.map((a) => a.value!.body)).size, `${c.ask.name}: the same each time`).toBe(1); }
    expect(r.checked.map((c) => answerOf(c.answers[0]!).state)).toEqual(['READY', 'REFUSED', 'REFUSED', 'READY']);
    expect(r.checked.flatMap((c) => c.answers.slice(1).flatMap((a) => a.calls.filter((k) => k.write || k.service === 's3'))), 'an old answer writes and fetches nothing').toEqual([]);
    expect(tally(last(r)), 'four files opened, four counted').toEqual([line(ONE, 'files-own', 20), line(HR, 'files-hr', 100)]);
    fine(r);
  });
});

// ================================================================================================ AC-4

test.describe('AC-4 Only this person', () => {
  const FULL = [had(ONE, 'files-own', 20), had(HR, 'files-hr', 100)];
  test('AC-4 A colleague, the same sign-in in company B and the other kind of file are not stopped, and the full counts do not move', async () => {
    const r = await day([send(ONE, 'question'), send(TWO, 'question'), send(ONE_IN_B, 'question'), send(HR, 'question'), send(ONE, 'reply'), send(HR, 'sheet'), send(CALLERS.hrAdmin, 'sheet'), send(HR_IN_B, 'document')], FULL);
    expect(all(r)).toEqual([LIMIT(20), GONE, GONE, GONE, GONE, LIMIT(100), GONE, GONE]);
    expect(tally(last(r))).toEqual([
      line(ONE, 'files-own', 20), line(HR, 'files-hr', 100), line(TWO, 'files-own', 1), line(ONE_IN_B, 'files-own', 1), line(HR, 'files-own', 1), line(ONE, 'files-hr', 1), line(CALLERS.hrAdmin, 'files-hr', 1), line(HR_IN_B, 'files-hr', 1),
    ].sort());
    fine(r);
  });

  test("AC-4 Somebody else's try at a person's upload: 404, and nothing is counted for either, below the limit and at it", async () => {
    const other = { claims: { sub: TWO.sub } }; const otherCompany = { claims: { tenant_id: B } };
    for (const rows of [[], FULL]) {
      const r = await day([send(ONE, 'question', PHOTO, { send: other, again: 2 }), send(ONE, 'question', PHOTO, { send: otherCompany }), send(HR, 'document', PHOTO, { send: other }), sheet({ send: otherCompany })], rows);
      for (const c of r.checked) { expect(c.answers.map((a) => a.value?.statusCode), c.ask.name).toEqual(c.answers.map(() => 404)); expect(c.answers.flatMap((a) => a.calls.filter((k) => k.write || k.service === 's3')), c.ask.name).toEqual([]); expect(c.row['state']).toBe('WAITING'); }
      expect(tally(last(r))).toEqual(rows.length ? [line(ONE, 'files-own', 20), line(HR, 'files-hr', 100)] : []);
      fine(r);
    }
  });
});

// ================================================================================================ AC-5

test('AC-5 The next day starts at midnight in South Africa, not in London, and not with the day the file was sent up', async () => {
  const at = (now: string) => send(ONE, 'question', null, { now, row: { created_at: '2027-01-08T21:30:00.000Z' } });
  const r = await day([at('2027-01-08T21:59:59.000Z'), at('2027-01-08T22:00:00.000Z'), at('2027-01-08T23:59:59.000Z'), at('2027-01-09T00:00:00.000Z')], [had(ONE, 'files-own', 19), had(ONE, 'files-own', 20, '2027-01-07')]);
  const old = line(ONE, 'files-own', 20, '2027-01-07');
  expect(all(r)).toEqual([GONE, GONE, GONE, GONE]);
  expect(tally(r.checked[0]), 'a second before midnight: still the 8th').toEqual([old, line(ONE, 'files-own', 20)]);
  expect(tally(last(r)), 'from midnight: the 9th').toEqual([old, line(ONE, 'files-own', 20), line(ONE, 'files-own', 3, '2027-01-09')]);
  const full = await day([at('2027-01-08T21:59:59.000Z'), at('2027-01-08T22:00:00.000Z')], [had(ONE, 'files-own', 20)]);
  expect(all(full), 'at the limit').toEqual([LIMIT(20), GONE]);
  for (const c of last(r).counts!) expect(c['expires_at'] as number * 1000, `${c.sk} lives past the end of its day`).toBeGreaterThan(Date.parse(`${c.sk.split('#')[1]}T22:00:00.000Z`));
  fine(r); fine(full);
});

// ================================================================================================ AC-6

test.describe('AC-6 What is not counted, and what is not believed', () => {
  const CHECK = callOf('POST', '/uploads/{id}/check');
  const up = (more: Record<string, unknown> = {}): Row => ({ ...WORLD.tables.help_desk.find((r) => r.sk === 'UP#up-1' && r['tenant_id'] === A)!, ...more });
  const counted = (r: Result) => writes(r).filter((c) => isCount({ op: c.op, key: c.input.Key })).length;

  test('AC-6 Each refusal that comes first counts nothing', () => {
    const put = (row: Row) => ({ put: { help_desk: [row] } });
    const ago = (ms: number) => new Date(Date.parse(NOW) - ms).toISOString();
    const cases: [string, number, ReturnType<typeof step>][] = [
      ['no company', 403, step(CHECK, { ...ONE, tenant: null })], ['not an id token', 403, step(CHECK, { ...ONE, claims: { token_use: 'access' } })],
      ['a paused company', 403, step(CHECK, { ...ONE, claims: { company_paused: 'true' } })], ['no help desk', 403, step(CHECK, ONE, {}, { put: { tenants: [company(A, { modules: ['onboarding'] })] } })],
      ["somebody else's", 404, step(CHECK, TWO)], ['no such upload', 404, step(CHECK, ONE, { id: 'up-none' })], ['a day old', 409, step(CHECK, ONE, {}, put(up({ created_at: ago(86_400_001) })))], ['a day old, for a question', 409, step(CHECK, ONE, {}, put(up({ for: 'question', created_at: ago(90_000_000) })))],
      ['a purpose nobody knows', 501, step(CHECK, ONE, {}, put(up({ for: 'holiday' })))],
    ];
    const r = run(cases.map(([, , s]) => s));
    expect(r.map((x, i) => [cases[i]![0], statusOf(x), writes(x).length])).toEqual(cases.map(([what, status]) => [what, status, 0]));
    expect(bodyOf(r[6]!)).toEqual({ error: 'UPLOAD_GONE' });
    const [good] = run([step(CHECK, ONE)]);
    expect([statusOf(good!), counted(good!)], 'and the same upload, in time, by its maker, is counted once').toEqual([200, 1]);
  });

  test('AC-6 The purpose is the one on the upload, the person and the company are the ones signed in, and the day is today, whatever the request says', async () => {
    const lie = { for: 'document', kind: 'files-hr', purpose: 'document', sub: TWO.sub, maker_sub: TWO.sub, person: TWO.sub, tenant_id: B, tenantId: B, day: '2026-01-01', date: '2026-01-01', now: '2026-01-01T00:00:00.000Z', limit: 1000, n: 0 };
    const text = Object.fromEntries(Object.entries(lie).map(([k, v]) => [k, String(v)]));
    const lies = { body: lie, query: text, headers: { ...text, date: 'Thu, 01 Jan 2026 00:00:00 GMT', 'x-tenant-id': B } };
    const r = await day([send(ONE, 'question', null, { send: lies, again: 2 }), send(HR, 'sheet', null, { send: { ...lies, body: { ...lie, for: 'question', kind: 'files-own' } } })], [had(ONE, 'files-own', 19)]);
    expect(all(r)).toEqual([GONE, LIMIT(20), GONE]);
    expect(tally(last(r))).toEqual([line(ONE, 'files-own', 20), line(HR, 'files-hr', 1)]);
    fine(r);
  });
});

// ================================================================================================ AC-7 and AC-8

test.describe('AC-7 Faults', () => {
  test('AC-7 The count cannot be written: the call fails with its one line, and the file is not opened', async () => {
    const names = ['InternalServerError', 'ProvisionedThroughputExceededException', 'ThrottlingException', 'AccessDeniedException', 'TransactionConflictException', 'ResourceNotFoundException', 'TimeoutError'];
    const r = await day(names.map((name) => send(ONE, 'question', PHOTO, { name, fail: { op: 'UpdateItem', name, has: 'COUNT#' } })));
    for (const c of r.checked) {
      const a = c.answers[0]!;
      expect(a.threw ?? said(a), c.ask.name).toMatch(new RegExp(`^${c.ask.name}`));
      expect(a.calls.filter((k) => k.service === 's3' || (k.write && !isCount(k))), `${c.ask.name}: not opened`).toEqual([]);
      expect(c.row['state']).toBe('WAITING');
    }
    expect(r.programs).toBe(0);
    expect(tally(last(r))).toEqual([]);
    const lines = r.printed.split('\n').filter((l) => l.trim());
    expect(lines.map((l) => JSON.parse(l).message), 'the usual one line for each').toEqual(names.map(() => 'HELP_DESK_FAILED'));
    expect(r.printed).not.toContain('on purpose');
    expect(always(r).filter((x) => !x.startsWith('AccessDeniedException'))).toEqual([]);
  });

  test('AC-7 A check that fails after the count leaves it counted', async () => {
    const r = await day([['GetObject', 'InternalError'], ['PutObject', 'SlowDown'], ['TransactWriteItems', 'InternalServerError']].map(([op, name]) => send(ONE, 'question', PHOTO, { name: op!, fail: { op: op!, name: name! } })));
    expect(r.checked.map((c, i) => [c.ask.name, !!c.answers[0]!.threw, c.row['state'], tally(c)[0], i])).toEqual(['GetObject', 'PutObject', 'TransactWriteItems'].map((op, i) => [op, true, 'WAITING', line(ONE, 'files-own', i + 1), i]));
    fine(r);
  });
});

test('AC-8 What is kept and logged: the row has five fields and no more; the log line names the company and the kind, and nobody', async () => {
  const r = await day([send(ONE, 'question'), sheet(), send(ONE, 'question', PHOTO), sheet()], [had(ONE, 'files-own', 19), had(HR, 'files-hr', 99)]);
  expect(all(r)).toEqual([GONE, 'READY', LIMIT(20), LIMIT(100)]);
  const fresh = await day([send(TWO, 'question', PHOTO), send(TWO, 'question', policy(), { type: PDF }), send(TWO, 'question', Buffer.from('x'), { type: DOCX }), sheet()]);
  const now = Date.parse(NOW) / 1000;
  const row = (by: typeof ONE, kind: string, n: number) => ({ pk: `TENANT#${A}#UPLOADS`, sk: `COUNT#${TODAY}#${by.sub}#${kind}`, tenant_id: A, n, expires_at: expect.any(Number) });
  const rows = last(fresh).counts!;
  expect(rows.sort((a, b) => (a.sk < b.sk ? -1 : 1))).toEqual([row(TWO, 'files-own', 3), row(HR, 'files-hr', 1)].sort((a, b) => (a.sk < b.sk ? -1 : 1)));
  for (const c of rows) { const e = c['expires_at'] as number; expect(Number.isInteger(e)).toBe(true); expect(e - now, 'two days from now').toBeGreaterThanOrEqual(172_799); expect(e - now).toBeLessThan(172_800 + 120); }
  expect(limitLines(fresh), 'no line while there is room').toEqual([]);
  const lines = limitLines(r);
  expect(lines).toHaveLength(2);
  lines.forEach((l, i) => { expect(l.message).toBe('HELP_DESK_FILE_LIMIT'); expect(Object.values(l)).toContain(A); expect(Object.values(l)).toContain(Object.keys(MOST)[i]); });
  fine(r); fine(fresh);
});

// ================================================================================================ AC-11

test("AC-11 The test system's seed clears today's and yesterday's counts of the made-up sign-ins, and no other row; twice, the same", () => {
  const S = (v: string) => ({ S: v });
  const at = '2027-01-08T22:30:00.000Z'; // half past midnight on the 9th in South Africa, still the 8th in London
  const count = (tenant: string, sub: string, d: string, kind: string) => ({ pk: S(`TENANT#${tenant}#UPLOADS`), sk: S(`COUNT#${d}#${sub}#${kind}`), tenant_id: S(tenant), n: { N: '20' }, expires_at: { N: '1799999999' } });
  const mine = logins().map((l) => ({ tenant: l.tenant, sub: `sub-pepla-e2e-${l.login}@blackhole.postmarkapp.com` }));
  const kinds = Object.keys(MOST);
  const gone = mine.flatMap((m) => ['2027-01-09', '2027-01-08'].flatMap((d) => kinds.map((k) => count(m.tenant, m.sub, d, k))));
  const other = [SHOP, FACTORY].map((c) => c.tenant);
  const stay = [
    ...mine.flatMap((m) => kinds.map((k) => count(m.tenant, m.sub, '2027-01-07', k))), ...other.flatMap((t) => kinds.map((k) => count(t, 'sub-somebody-else', '2027-01-09', k))),
    ...kinds.map((k) => count(A, mine[0]!.sub, '2027-01-09', k)), count(SHOP.tenant, `${mine[0]!.sub}x`, '2027-01-09', 'files-own'),
    ...mine.map((m, i) => ({ pk: S(`TENANT#${m.tenant}#UPLOADS`), sk: S(`UP#upl_planted${i}`), tenant_id: S(m.tenant), maker_sub: S(m.sub), state: S('WAITING') })),
  ];
  expect(mine).toHaveLength(6);
  const uploads = (t: Record<string, any[]>) => (t[HELP_DESK] ?? []).filter((r) => /#UPLOADS$/.test(r.pk.S)).map((r) => JSON.stringify(Object.entries(r).sort())).sort();
  const want = stay.map((r) => JSON.stringify(Object.entries(r).sort())).sort();
  const one = seedAt(at, { [HELP_DESK]: [...gone, ...stay] } as never);
  expect(one.code, one.stderr.slice(-400)).toBe(0);
  expect(uploads(one.tables as never)).toEqual(want);
  const two = seedAt(at, one.tables);
  expect(two.code).toBe(0);
  expect(uploads(two.tables as never)).toEqual(want);
});
