import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from './support/infra-harness';
import { ON_DEV, expect, test } from './support/fixtures';
import { runPinsCheck } from './support/nh-413/pins-check';
import { isNh375Policy } from './support/nh-375-older/grants';
import { NH423_NEW_LINE, nh423Landing, nh423MoveProblems } from './support/nh-423/permission-line';
import { policyLines } from './support/rec-04/iam';
import {
  ADD, CHECK, CORE, HR_A, NOW, active, after, awsCalls, call, dynamo, line, pid, pk, personIdFor, queued, retried, rowsBody, rowsOf, save, uploadItem, world,
  type Line, type Run, type World,
} from './support/nh-375/world';

/**
 * NH-423 · upload staff step A leftovers (NH-375 build and security reviews), lock nh-423. Spec: onboarding-cards/specs/NH-423.md, AC-1 to AC-11;
 * the contract the tests pin beyond the spec's words: cards/nh-423.md. Red (an IAM line on a role that writes personal records).
 *
 * AC-1 to AC-8 run the real lambda/peopleUpload and lambda/peopleUploadSave once per call in a fresh Node process against nh-375's fake AWS
 * (support/nh-375/world.ts; nothing new in the fake: world.cancelTransactItem, world.cancelUnreadable and world.fail are nh-375's). AC-9 reads the
 * Terraform and the saver's calls. AC-10 runs only on the pull request that brings the key limit in. AC-11 is no new dev test: nh-375 AC-A14
 * (pepla-dev, desktop, once) saves through the narrowed role, and its first green dev run after the merge is the dev proof (D-423.6).
 * Nothing reaches AWS or any AI. They run once, at 1280, before merge.
 *
 * Expected on today's develop: AC-1 to AC-5, AC-7 and AC-9 fail; AC-6, AC-8 and AC-10 pass (AC-6 and AC-8 guard what the fix must keep).
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs handlers, reads files or runs a script.');
const T = (n = 3) => test.setTimeout(n * 60_000);

const clean = (n: number, from = 1): Line[] => Array.from({ length: n }, (_x, i) => line(from + i, { job_title: 'Baker', department: 'Kitchen', location: 'Rosebank', work_type: 'Permanent' }));
const PEOPLE = (): World => world(active({ id: pid(1) }));
const started = (n: number, w: World = PEOPLE()): Run => call(ADD, rowsBody(clean(n)), w, HR_A);
const uid = (r: Run): string => r.body.upload_id as string;
const msg = (r: Run, i = 0) => ({ body: queued(r)[i]!.body, group: uid(r), id: `nh423-m${i + 1}` });
const people = (r: Run | World, id: string): number => rowsOf(r).filter((x) => x['kind']?.S === 'PROFILE' && x['upload_id']?.S === id).length;
/** What the count says about an upload that nothing was counted for. */
const counted = (r: Run, id: string) => { const u = uploadItem(r, id); return [u?.saved ?? 0, u?.failed ?? 0, [...(u?.failed_rows ?? [])], u?.done_batches ?? null, u?.status]; };
const NOT_COUNTED = [0, 0, [], null, 'SAVING'];

test.describe('NH-423 · upload staff step A leftovers', () => {
  // ------------------------------------------------------------------------------------------------ AC-1
  test('AC-1 Check: two rows with the same row number are 400 BAD_BODY before any read or write; the same body with the numbers made different is 200', () => {
    once(); T(4);
    const w = PEOPLE();
    const twice: Line[][] = [
      [line(1), line(2), line(1, { email: 'other.one@sunbird-test.example' })],
      [line(1), line(2), line(2, { email: 'other.two@sunbird-test.example' }), line(3)],
      [line(7), line(7)],
    ];
    for (const rows of twice) {
      const r = call(CHECK, rowsBody(rows), w, HR_A);
      expect.soft([r.status, r.body?.error], `rows ${rows.map((x) => x['row']).join(',')}: 400 BAD_BODY`).toEqual([400, 'BAD_BODY']);
      expect.soft(awsCalls(r), 'refused before any read or write').toEqual([]);
    }
    const numbered = call(CHECK, rowsBody([line(1), line(2), line(3, { email: 'other.one@sunbird-test.example' })]), w, HR_A);
    expect.soft([numbered.status, numbered.body?.ready, numbered.body?.total], 'the same rows with different numbers: 200, ready').toEqual([200, true, 3]);
    const gap = call(CHECK, rowsBody([line(5), line(900, { email: 'other.one@sunbird-test.example' })]), w, HR_A);
    expect.soft([gap.status, gap.body?.ready], 'row numbers need not run from 1 or be in order').toEqual([200, true]);
  });

  // ------------------------------------------------------------------------------------------------ AC-2
  test('AC-2 Add: the same body is 400 BAD_BODY; nothing is queued and no UPLOAD or CURRENT item is written', () => {
    once(); T(4);
    const w = PEOPLE();
    for (const rows of [[line(1), line(2), line(1, { email: 'other.one@sunbird-test.example' })], [line(4), line(4)]]) {
      const r = call(ADD, rowsBody(rows), w, HR_A);
      expect.soft([r.status, r.body?.error], 'add: 400 BAD_BODY').toEqual([400, 'BAD_BODY']);
      expect.soft(awsCalls(r), 'no read, no write, no message').toEqual([]);
      expect.soft(queued(r), 'nothing queued').toEqual([]);
      expect.soft(JSON.stringify(r.tables) === JSON.stringify(w.tables), 'the tables are exactly as they were: no UPLOAD item and no CURRENT item').toBe(true);
    }
    const ok = call(ADD, rowsBody([line(1), line(2), line(3, { email: 'other.one@sunbird-test.example' })]), w, HR_A);
    expect.soft([ok.status, queued(ok).length], 'the same rows with different numbers are queued').toEqual([202, 1]);
  });

  // ------------------------------------------------------------------------------------------------ AC-3
  test('AC-3 A row number repeated far apart (row 1 and row 1000 of a 1,000-row body) is caught; 1,000 rows with no repeat still pass the body rules', () => {
    once(); T(4);
    const w = PEOPLE();
    const body = [...clean(999), line(1, { email: 'far.apart@sunbird-test.example' })]; // 1,000 rows; the last one is numbered 1
    for (const route of [CHECK, ADD]) {
      const r = call(route, rowsBody(body), w, HR_A);
      expect.soft([r.status, r.body?.error], `${route}: 400 BAD_BODY`).toEqual([400, 'BAD_BODY']);
      expect.soft(awsCalls(r), `${route}: no read or write`).toEqual([]);
    }
    const fine = call(CHECK, rowsBody(clean(1000).reverse()), w, HR_A); // 1,000 rows, numbered 1000 down to 1
    expect.soft([fine.status, fine.body?.total, fine.body?.ready], '1,000 rows with no repeat: 200, 1,000 rows, ready').toEqual([200, 1000, true]);
    const tooMany = call(CHECK, rowsBody([...clean(1000), line(1001)]), w, HR_A);
    expect.soft([tooMany.status, tooMany.body?.error], 'the limit is unchanged: 1,001 rows is TOO_MANY_ROWS').toEqual([400, 'TOO_MANY_ROWS']);
  });

  // ------------------------------------------------------------------------------------------------ AC-4
  test('AC-4 Saver: a cancelled transaction that gives a throttling or clash code hands the message back and counts nothing; sending it again with no fault saves every row once and counts once, however often it is sent', () => {
    once(); T(8);
    for (const code of ['ThrottlingError', 'TransactionConflict', 'ProvisionedThroughputExceeded']) {
      const r = started(30); // two batches: 25 people and 5
      const m = msg(r);
      const hit = save([m], { ...after(r), extra: { cancelTransactItem: { index: 0, code } } });
      expect.soft(retried(hit), `${code}: the message is handed back to the queue`).toEqual([m.id]);
      expect.soft(counted(hit, uid(r)), `${code}: saved, failed, failed_rows and done_batches unchanged (the upload is still SAVING)`).toEqual(NOT_COUNTED);
      const again = save([m], { tables: hit.tables, users: [] });
      expect.soft(retried(again), `${code}: the second try goes through`).toEqual([]);
      expect.soft([uploadItem(again, uid(r))?.saved, uploadItem(again, uid(r))?.failed, uploadItem(again, uid(r))?.status, people(again, uid(r))], `${code}: the second try saves the 25 once and counts the batch once (the upload waits for its other batch)`).toEqual([25, 0, 'SAVING', 25]);
      const third = save([m], { tables: again.tables, users: [] });
      expect.soft([uploadItem(third, uid(r))?.saved, uploadItem(third, uid(r))?.failed, people(third, uid(r))], `${code}: a third send of the same message counts nothing more`).toEqual([25, 0, 25]);
      const rest = save([msg(r, 1)], { tables: third.tables, users: [] });
      expect.soft([uploadItem(rest, uid(r))?.saved, uploadItem(rest, uid(r))?.failed, uploadItem(rest, uid(r))?.status, people(rest, uid(r))], `${code}: the other batch finishes the upload with 30 saved`).toEqual([30, 0, 'SAVED', 30]);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-5
  test('AC-5 Saver: a cancel whose reasons cannot be judged (no list, an empty list, an entry with no code, an unknown code, one throttled entry among None) hands the message back; only None and ValidationError keeps today\'s path', () => {
    once(); T(8);
    const cases: [string, Record<string, unknown>][] = [
      ['no CancellationReasons', {}],
      ['an empty list', { reasons: [] }],
      ['an entry with no code', { reasons: ['None', null] }],
      ['the unknown code ItemCollectionSizeLimitExceeded', { reasons: ['ItemCollectionSizeLimitExceeded'] }],
      ['one throttled entry among None', { reasons: ['None', 'ThrottlingError', 'None'] }],
    ];
    for (const [label, unreadable] of cases) {
      const r = started(10);
      const m = msg(r);
      const hit = save([m], { ...after(r), extra: { cancelUnreadable: unreadable } });
      expect.soft(retried(hit), `${label}: handed back`).toEqual([m.id]);
      expect.soft(counted(hit, uid(r)), `${label}: nothing counted`).toEqual(NOT_COUNTED);
    }
    // Reasons that are only None and ValidationError are readable: today's path (nobody saved this row, so it is a failed row).
    const r = started(10);
    const m = msg(r);
    const readable = save([m], { ...after(r), extra: { cancelUnreadable: { reasons: ['None', 'ValidationError'] } } });
    expect.soft(retried(readable), 'None and ValidationError: not handed back').toEqual([]);
    expect.soft([uploadItem(readable, uid(r))?.saved, uploadItem(readable, uid(r))?.failed, uploadItem(readable, uid(r))?.failed_rows, uploadItem(readable, uid(r))?.status], 'row 1 is a failed row, the other nine are saved').toEqual([9, 1, [1], 'SAVED_WITH_PROBLEMS']);
  });

  // ------------------------------------------------------------------------------------------------ AC-6
  test('AC-6 Saver: ConditionalCheckFailed because another upload\'s person sits at the key is still a failed row, and the rest of the batch is saved', () => {
    once(); T(6);
    const r = started(3);
    const id = uid(r);
    const key = personIdFor(id, 2, NOW);
    const planted = world([...active({ id: pid(1) }), ...active({ id: key, email: 'someone.else@sunbird-test.example' })]);
    const mixed = save([msg(r)], { tables: { ...after(r).tables, [CORE]: [...after(r).tables[CORE]!, ...planted.tables[CORE]!.filter((x) => x['pk']!.S!.endsWith(key))] }, users: [] });
    expect.soft(retried(mixed), 'no retry asked').toEqual([]);
    expect.soft([uploadItem(mixed, id)?.saved, uploadItem(mixed, id)?.failed, uploadItem(mixed, id)?.failed_rows, uploadItem(mixed, id)?.status], 'row 2 failed, 2 saved, SAVED_WITH_PROBLEMS').toEqual([2, 1, [2], 'SAVED_WITH_PROBLEMS']);
    // The code itself, given by the fake for the first person: a readable reason, nobody of this upload at the key: a failed row.
    const r2 = started(4);
    const cond = save([msg(r2)], { ...after(r2), extra: { cancelTransactItem: { index: 0, code: 'ConditionalCheckFailed' } } });
    expect.soft(retried(cond), 'ConditionalCheckFailed: no retry').toEqual([]);
    expect.soft([uploadItem(cond, uid(r2))?.saved, uploadItem(cond, uid(r2))?.failed, uploadItem(cond, uid(r2))?.failed_rows], 'row 1 failed, three saved').toEqual([3, 1, [1]]);
  });

  // ------------------------------------------------------------------------------------------------ AC-7
  test('AC-7 Saver: when the "already saved by this upload?" look-up itself fails, the message is handed back and nothing is counted; the retry without the fault counts the batch once', () => {
    once(); T(6);
    const r = started(10);
    const id = uid(r);
    const m = msg(r);
    // Crash after the people were saved and before the count (as nh-375 AC-A9): the people are in, the batch is not counted.
    const crash = save([m], { ...after(r), extra: { fail: { service: 'dynamodb', ops: ['UpdateItem'], nth: 1, message: 'the count failed' } } });
    expect.soft([retried(crash), people(crash, id), uploadItem(crash, id)?.saved ?? 0], 'the count failed: handed back, ten people in, none counted').toEqual([[m.id], 10, 0]);
    // The retry: row 1's transaction is cancelled (ConditionalCheckFailed, the person is there) and the look-up (the 2nd GetItem of the message) is throttled.
    const lookup = save([m], { tables: crash.tables, users: [], extra: { fail: { service: 'dynamodb', ops: ['GetItem'], nth: 2, message: 'Rate exceeded', name: 'ThrottlingException' } } });
    const gets = dynamo(lookup).filter((c) => c.op === 'GetItem');
    expect.soft(gets[1]?.input?.Key?.pk?.S, 'the throttled call was the look-up of row 1\'s person').toBe(pk(personIdFor(id, 1, NOW)));
    expect.soft(retried(lookup), 'the message is handed back').toEqual([m.id]);
    expect.soft([uploadItem(lookup, id)?.saved ?? 0, uploadItem(lookup, id)?.failed ?? 0, uploadItem(lookup, id)?.done_batches ?? null, uploadItem(lookup, id)?.status], 'nothing is counted: not a failed row').toEqual([0, 0, null, 'SAVING']);
    const done = save([m], { tables: lookup.tables, users: [] });
    expect.soft(retried(done), 'the retry without the fault goes through').toEqual([]);
    expect.soft([uploadItem(done, id)?.saved, uploadItem(done, id)?.failed, uploadItem(done, id)?.status, people(done, id)], 'counted once: 10 saved, none failed, SAVED, ten people').toEqual([10, 0, 'SAVED', 10]);
  });

  // ------------------------------------------------------------------------------------------------ AC-8
  test('AC-8 Saver: a real rule failure is still a failed row and the rest of the batch is saved (a row whose checks fail; a ValidationException on one row\'s transaction)', () => {
    once(); T(6);
    const r = started(10);
    const m = msg(r);
    m.body.rows[1].values.first_name = 'x'.repeat(101); // row 2 fails its checks
    // Transactions run for the rows that pass: rows 1, 3, 4 ...: the third is row 4.
    const hit = save([m], { ...after(r), extra: { fail: { service: 'dynamodb', ops: ['TransactWriteItems'], nth: 3, message: 'Invalid request', name: 'ValidationException' } } });
    expect.soft(retried(hit), 'no retry asked').toEqual([]);
    expect.soft([uploadItem(hit, uid(r))?.saved, uploadItem(hit, uid(r))?.failed, [...(uploadItem(hit, uid(r))?.failed_rows ?? [])].sort((a: number, b: number) => a - b), uploadItem(hit, uid(r))?.status], 'rows 2 and 4 failed, eight saved').toEqual([8, 2, [2, 4], 'SAVED_WITH_PROBLEMS']);
    expect.soft(people(hit, uid(r)), 'eight people are in').toBe(8);
  });

  // ------------------------------------------------------------------------------------------------ AC-9
  test('AC-9 Role: peopleUploadSave\'s policy holds exactly its lines, its three dynamodb lines carry exactly the key limit (two patterns, ForAllValues:StringLike, dynamodb:LeadingKeys), and every key the saver reads or writes matches one of them', () => {
    once(); T(8);
    const key = 'infra/people_upload_save';
    const pairs = policyLines()[key]?.pairs;
    expect.soft(isNh375Policy(key, pairs), 'the policy holds exactly nh-375\'s lines for this role, the three dynamodb lines with the key limit and every other line unchanged').toBe(true);
    const iam = JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const lines = (iam.owners['infra/aws_iam_role_policy.people_upload_save']?.lines ?? []).filter((l: string) => /^(Allow|Deny) /.test(l)) as string[];
    const db = lines.filter((l) => /^Allow dynamodb:/.test(l));
    expect.soft(db.map((l) => l.split(' ').slice(0, 3).join(' ')).sort(), 'GetItem, PutItem and UpdateItem on the people table, and nothing more of dynamodb').toEqual(['GetItem', 'PutItem', 'UpdateItem'].map((a) => `Allow dynamodb:${a} aws_dynamodb_table.core_people.arn`));
    expect.soft(db.map((l) => l.split(' ').slice(3).join(' ')), 'each carries exactly the key limit: two patterns, ForAllValues:StringLike, dynamodb:LeadingKeys').toEqual(db.map(() => '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*#PERSON#*","TENANT#*#UPLOAD#*"]}}'));

    // Every key the saver touches in the nh-375 runs matches one of the two patterns (read from the fake's call log).
    const patterns = ['TENANT#*#PERSON#*', 'TENANT#*#UPLOAD#*'].map((p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`));
    const keysOf = (r: Run): string[] => {
      const out: string[] = [];
      for (const c of dynamo(r)) {
        const i = c.input ?? {};
        if (c.op === 'TransactWriteItems') for (const it of i.TransactItems ?? []) { const x = it.Put ?? it.Update ?? it.Delete ?? it.ConditionCheck ?? {}; out.push((x.Item ?? x.Key)?.pk?.S ?? '(no key)'); }
        else if (c.op === 'PutItem') out.push(i.Item?.pk?.S ?? '(no key)');
        else out.push(i.Key?.pk?.S ?? `(${c.op} with no key)`);
      }
      return out;
    };
    const runs: Run[] = [];
    const a = call(ADD, rowsBody([line(1, { manager_email: 'ayanda.001@sunbird-test.example' }), line(2, { manager_email: 'thabo.1@sunbird-test.example' }), ...clean(3, 3)]), world(active({ id: pid(1), email: 'ayanda.001@sunbird-test.example' })), HR_A);
    const first = save([msg(a)], after(a));
    runs.push(first, save([msg(a)], { tables: first.tables, users: [] })); // and the same message again: the look-up path
    const b = started(10);
    const crash = save([msg(b)], { ...after(b), extra: { fail: { service: 'dynamodb', ops: ['UpdateItem'], nth: 1, message: 'the count failed' } } });
    runs.push(crash, save([msg(b)], { tables: crash.tables, users: [] }));
    const seen = runs.flatMap(keysOf);
    expect.soft(seen.length > 40, `the saver's calls were read (${seen.length} keys)`).toBe(true);
    expect.soft(seen.filter((k) => !patterns.some((re) => re.test(k))), 'every key it reads or writes matches TENANT#*#PERSON#* or TENANT#*#UPLOAD#*').toEqual([]);
    expect.soft(seen.some((k) => /#PERSON#/.test(k)) && seen.some((k) => /#UPLOAD#/.test(k)), 'both kinds were seen').toBe(true);
    expect.soft(runs.map((r) => r.error?.message ?? '').filter(Boolean), 'the runs ended cleanly').toEqual([]);
    expect.soft(runs.flatMap((r) => awsCalls(r)).filter((c) => c.service === 'dynamodb' && /Delete|Batch|Scan|Query/.test(String(c.op))), 'no delete, batch, scan or query').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-10
  test('AC-10 On the pull request that brings the key limit in: allow/nh-423.json holds exactly the three iam lines and the one permission line, the pins check passes, the permission check moves by that one line only, and nothing else in infra/ changed', () => {
    once(); T(12);
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-423.json'), 'utf8')) as { card: string; iam: { role: string; line: string }[]; permission_lines: string[] };
    const COND = '{"ForAllValues:StringLike":{"dynamodb:LeadingKeys":["TENANT#*#PERSON#*","TENANT#*#UPLOAD#*"]}}';
    expect.soft(declared.card, 'the declaration is the card\'s').toBe('nh-423');
    expect.soft(declared.iam, 'exactly three iam lines, all on peopleUploadSave\'s policy').toEqual(['GetItem', 'PutItem', 'UpdateItem'].map((a) => ({ role: 'infra/aws_iam_role_policy.people_upload_save', line: `Allow dynamodb:${a} aws_dynamodb_table.core_people.arn ${COND}` })));
    expect.soft(declared.permission_lines, 'exactly one permission line, single-spaced, no place').toEqual(['could not judge peopleUploadSave dynamodb:GetItem table/naleko-people-dev-core-people a condition on the statement is not understood']);

    const base = baseCommit();
    if (!nh423Landing(REPO, base)) return; // not the pull request that brings the limit in
    const pins = (...a: string[]) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...a], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const was = pins('--at', base);
    const now = pins();
    const changed = [...new Set([...Object.keys(was.owners), ...Object.keys(now.owners)])].filter((k) => JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(now.owners[k] ?? null));
    expect.soft(changed, 'only peopleUploadSave\'s policy changed (no other role, policy, route, permission or key list)').toEqual(['infra/aws_iam_role_policy.people_upload_save']);
    const files = git('diff', '--name-only', `${base}`, 'HEAD', '--', 'infra', 'talent-flow-infra').split('\n').filter(Boolean);
    expect.soft(files, 'nothing else in infra/ or talent-flow-infra/ changed').toEqual(['infra/people-upload.tf']);
    const removed = git('diff', '-U0', `${base}`, 'HEAD', '--', 'infra/people-upload.tf').split('\n').filter((l) => /^-[^-]/.test(l));
    expect.soft(removed, 'and in that file no line was taken away').toEqual([]);

    const check = runPinsCheck(REPO);
    expect(check.timedOut, `the pins check ran to the end (${check.ms} ms)`).toBe(false);
    expect([check.status, check.output.match(/ok: every guarded change is declared exactly/)?.[0]], `every guarded change is declared exactly:\n${check.output.slice(-1200)}`).toEqual([0, 'ok: every guarded change is declared exactly']);

    const run = (cwd: string) => {
      try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const mine = run(REPO);
    expect(mine.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${mine.out.slice(-1200)}`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-423-base-'));
    try {
      git('worktree', 'add', '--detach', '--quiet', dir, base);
      const before = run(dir);
      expect.soft(nh423MoveProblems(before.out, mine.out), 'the permission check equals develop\'s, moved only by the one line').toEqual([]);
      expect.soft(mine.out.split('\n').filter((l) => /could not judge peopleUploadSave\b/.test(l)).map((l) => l.replace(/(\.m?[jt]s):\d+\)/, '$1)').replace(/\s+/g, ' ').trim()).includes(NH423_NEW_LINE), 'the new line names peopleUploadSave\'s GetItem').toBe(true);
    } finally {
      try { git('worktree', 'remove', '--force', dir); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });
});

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
